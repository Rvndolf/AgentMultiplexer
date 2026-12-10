import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentEnvironmentSlot, ProviderCapabilities } from '@shared/types';
import { createOrchestrationRuntime } from '@main/bootstrap/createOrchestrationRuntime';
import { AgentActivityService } from '@main/services/activity/agentActivityService';
import { AccountManager } from '@main/services/agent/accountManager';
import { AgentEnvironmentManager } from '@main/services/agent/agentEnvironmentManager';
import { ProviderRegistry } from '@main/services/agent/providerRegistry';
import { ShutdownManager } from '@main/services/lifecycle/shutdownManager';
import { buildManualDraftWorkflow } from '@main/services/orchestration/orchestrationSchemas';
import { PreferencesService } from '@main/services/persistence/preferencesService';
import { ProjectFileService } from '@main/services/project/projectFileService';
import { ProjectGitService } from '@main/services/project/projectGitService';
import { ProjectWorkspaceService } from '@main/services/project/projectWorkspaceService';
import type { SafeStorageAdapter } from '@main/services/security/credentialVaultService';
import { CredentialVaultService } from '@main/services/security/credentialVaultService';
import type { TerminalManager } from '@main/services/terminal/terminalManager';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-m51-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

function createMockSafeStorage(): SafeStorageAdapter {
  return {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (plainText) => Buffer.from(`enc:${plainText}`, 'utf8'),
    decryptStringAsync: async (encrypted) => ({
      shouldReEncrypt: false,
      result: encrypted.toString('utf8').replace(/^enc:/, ''),
    }),
    getSelectedStorageBackend: () => 'macos_keychain',
  };
}

function createFakeEnvironmentManager(
  projectWorkspaceIds: () => string[],
): AgentEnvironmentManager {
  const makeSlot = (projectId: string): AgentEnvironmentSlot => ({
    id: `${projectId}::codex`,
    projectId,
    providerId: 'codex',
    displayName: 'Codex CLI',
    defaultRoleLabel: 'Researcher',
    workingDirectory: '/tmp/repo',
    terminalId: null,
    version: '0.1.0',
    executablePath: 'codex',
    installState: 'installed',
    authState: 'authenticated',
    authMethod: 'chatgpt',
    authCheckedAt: new Date().toISOString(),
    terminalState: 'not_created',
    executionState: 'idle',
    modelVerificationState: 'unverified',
    detail: 'Ready',
    diagnosticWarning: null,
    readiness: {
      authRequirement: 'required',
      thirdPartyIntegrations: 'configured',
      builtInOrLocalModelsAvailable: false,
      envVarConfigDetected: false,
      launchEligible: true,
    },
    updatedAt: new Date().toISOString(),
  });

  return {
    ensureProjectEnvironments: async (project: { id: string }) => [makeSlot(project.id)],
    list: (projectId?: string) => {
      if (projectId) {
        return [makeSlot(projectId)];
      }
      return projectWorkspaceIds().map(makeSlot);
    },
  } as unknown as AgentEnvironmentManager;
}

function createFakeProviderRegistry(): ProviderRegistry {
  const caps: ProviderCapabilities = {
    supportsInteractivePty: true,
    supportsHeadlessJson: true,
    supportsAcp: false,
    supportsAccountProfiles: false,
    supportsAuthLoginCommand: false,
    supportsConversationDiscovery: false,
    supportsNativeResume: true,
    supportsCrossAccountResume: 'unsupported',
    supportsMcpConfig: false,
    supportsModelSelection: false,
    supportsAvailabilityReporting: true,
    headlessExecution: {
      readOnly: true,
      write: true,
      accountIsolation: 'cli-default-only',
    },
  };

  return {
    get: (providerId: string) =>
      providerId === 'codex'
        ? {
            id: 'codex',
            displayName: 'Codex CLI',
            defaultRoleLabel: 'Researcher',
            getCapabilities: () => caps,
            buildHeadlessSpec: () => ({
              executable: process.execPath,
              args: [
                '-e',
                // Long-running local child process that stays alive until SIGTERM, emitting valid Codex JSONL start first.
                [
                  'process.stdout.write(JSON.stringify({type:"thread.started",thread_id:"local-thread"})+"\\n");',
                  'setInterval(() => {}, 1000);',
                ].join(''),
              ],
            }),
          }
        : null,
    list: () => [],
  } as unknown as ProviderRegistry;
}

async function setupTestHarness() {
  const storageDir = await makeTempDir();
  const repoA = path.join(storageDir, 'repo-a');
  const repoB = path.join(storageDir, 'repo-b');
  await fs.mkdir(repoA, { recursive: true });
  await fs.mkdir(repoB, { recursive: true });

  const preferencesService = PreferencesService.createFromDirectory(storageDir);
  const accountManager = AccountManager.createFromDirectory(storageDir);
  const fileService = new ProjectFileService();
  const gitService = new ProjectGitService(fileService);
  const projectWorkspaceService = ProjectWorkspaceService.createFromDirectory(
    storageDir,
    gitService,
  );
  const projectA = await projectWorkspaceService.add({ rootPath: repoA, name: 'RepoA' });
  const projectB = await projectWorkspaceService.add({ rootPath: repoB, name: 'RepoB' });

  const providerRegistry = createFakeProviderRegistry();
  const agentEnvironmentManager = createFakeEnvironmentManager(() => [projectA.id, projectB.id]);
  const agentActivityService = new AgentActivityService(undefined, 0);
  const credentialVault = new CredentialVaultService(
    path.join(storageDir, 'credentials.enc.json'),
    createMockSafeStorage(),
  );

  const runtime = createOrchestrationRuntime({
    storageDir,
    preferencesService,
    accountManager,
    providerRegistry,
    agentEnvironmentManager,
    projectWorkspaceService,
    projectFileService: fileService,
    projectGitService: gitService,
    agentActivityService,
    credentialVault,
    gracePeriodMs: 300,
    workflowThrottleMs: 0,
    executionBatchMs: 0,
  });

  return {
    storageDir,
    preferencesService,
    accountManager,
    providerRegistry,
    agentEnvironmentManager,
    projectWorkspaceService,
    fileService,
    gitService,
    agentActivityService,
    projectA,
    projectB,
    runtime,
  };
}

describe('Phase 4 Milestone 5.1 — Main-Process Orchestration Bootstrap & Lifecycle', () => {
  it('constructs all orchestration services deterministically, defaults autoResumeWorkflows to false, and initializes idempotently', async () => {
    const h = await setupTestHarness();

    const prefs = await h.preferencesService.get();
    expect(prefs.orchestration?.autoResumeWorkflows).toBe(false);

    expect(h.runtime.coordinatorRegistry.get('anthropic')).not.toBeNull();
    expect(h.runtime.roleRegistry.list().length).toBeGreaterThanOrEqual(6);

    const [init1, init2] = await Promise.all([h.runtime.initialize(), h.runtime.initialize()]);
    expect(init1).toEqual(init2);
    expect(init1.recoveryError).toBeNull();
    expect(init1.recoverySummary.scannedWorkflows).toBe(0);
    expect(h.runtime.eventBridge.getLastRecoverySummary()).toEqual(init1.recoverySummary);

    await h.runtime.disposeAsync();
  });

  it('isolates corrupt project workflow files during startup recovery and never auto-approves write tasks', async () => {
    const h = await setupTestHarness();

    // Persist an interrupted running workflow with a write task requiring approval in Project A.
    const wf = buildManualDraftWorkflow({
      projectId: h.projectA.id,
      title: 'Interrupted Write Workflow',
      objective: 'Test startup recovery isolation',
      tasks: [
        {
          id: 't-read',
          title: 'Interrupted read task',
          description: 'Read codebase',
          roleId: 'researcher',
          priority: 'high',
          dependencies: [],
          acceptanceCriteria: ['Done'],
          writeAccessRequired: false,
        },
        {
          id: 't-write',
          title: 'Unapproved write task',
          description: 'Modify file',
          roleId: 'developer',
          priority: 'medium',
          dependencies: ['t-read'],
          acceptanceCriteria: ['Edited'],
          writeAccessRequired: true,
        },
      ],
    });
    const persisted = await h.runtime.workflowManager.persistDraftWorkflow(wf);
    await h.runtime.workflowManager.approveWorkflow(persisted.id, { allowWriteActions: false });
    await h.runtime.workflowManager.transitionWorkflowStatus(persisted.id, 'running', 'Start');
    await h.runtime.workflowManager.transitionTaskStatus(persisted.id, 't-read', 'ready');
    await h.runtime.workflowManager.transitionTaskStatus(persisted.id, 't-read', 'assigned');
    await h.runtime.workflowManager.transitionTaskStatus(persisted.id, 't-read', 'running');

    // Add a corrupt workflow file for an unrelated project.
    const corruptFile = path.join(h.storageDir, 'workflows', `${crypto.randomUUID()}.json`);
    const corruptBytes = '{corrupt-json-preserve-me';
    await fs.writeFile(corruptFile, corruptBytes, 'utf8');

    await h.preferencesService.update({
      orchestration: {
        maxConcurrency: 2,
        maxConcurrentWriteTasks: 1,
        defaultMaxRetries: 2,
        defaultTimeoutMs: 60000,
        requireApprovalBeforeRun: true,
        allowOpenCodeAutoApprove: false,
        autoResumeWorkflows: true,
      },
    });

    // Fresh runtime simulating restart.
    const restarted = createOrchestrationRuntime({
      storageDir: h.storageDir,
      preferencesService: h.preferencesService,
      accountManager: h.accountManager,
      providerRegistry: h.providerRegistry,
      agentEnvironmentManager: h.agentEnvironmentManager,
      projectWorkspaceService: h.projectWorkspaceService,
      projectFileService: h.fileService,
      projectGitService: h.gitService,
      agentActivityService: h.agentActivityService,
    });

    const { recoverySummary, recoveryError } = await restarted.initialize();
    expect(recoveryError).toBeNull();
    expect(recoverySummary.reconciledWorkflows).toBe(1);
    expect(recoverySummary.skippedCorruptFiles).toHaveLength(1);
    expect(await fs.readFile(corruptFile, 'utf8')).toBe(corruptBytes);

    const recoveredWf = await restarted.workflowManager.getOrThrow(persisted.id);
    const writeTask = recoveredWf.tasks.find((t) => t.id === 't-write')!;
    expect(writeTask.writeAccessRequired).toBe(true);
    expect(writeTask.requiresApproval).toBe(true);

    await restarted.disposeAsync();
  });

  it('rejects duplicate IDs and invalid non-draft statuses in WorkflowManager.persistDraftWorkflow()', async () => {
    const h = await setupTestHarness();
    const draft = buildManualDraftWorkflow({
      projectId: h.projectA.id,
      title: 'Draft Check',
      objective: 'Verify persistDraftWorkflow guards',
      tasks: [
        {
          id: 't1',
          title: 'Task 1',
          description: 'Read',
          roleId: 'researcher',
          priority: 'medium',
          dependencies: [],
          acceptanceCriteria: ['Done'],
          writeAccessRequired: false,
        },
      ],
    });

    await h.runtime.workflowManager.persistDraftWorkflow(draft);
    await expect(h.runtime.workflowManager.persistDraftWorkflow(draft)).rejects.toThrow(
      /Duplicate workflow ID/i,
    );

    await expect(
      h.runtime.workflowManager.persistDraftWorkflow({
        ...draft,
        id: crypto.randomUUID(),
        status: 'running',
      }),
    ).rejects.toThrow(/Cannot persist workflow/i);

    await h.runtime.disposeAsync();
  });

  it('terminates active headless processes on ShutdownManager shutdown, blocks new dispatch, preserves recoverable state, and leaves interactive PTYs untouched', async () => {
    const h = await setupTestHarness();

    const draft = buildManualDraftWorkflow({
      projectId: h.projectA.id,
      title: 'Shutdown Test Workflow',
      objective: 'Run long child process and shutdown cleanly',
      tasks: [
        {
          id: 't1',
          title: 'Long running task',
          description: 'Wait for termination',
          roleId: 'researcher',
          priority: 'medium',
          dependencies: [],
          acceptanceCriteria: ['Done'],
          writeAccessRequired: false,
        },
      ],
    });
    const wf = await h.runtime.workflowManager.persistDraftWorkflow(draft);
    await h.runtime.workflowManager.approveWorkflow(wf.id);
    await h.runtime.orchestratorService.startWorkflow(wf.id);

    // Wait until child process is actively registered in ExecutionManager.
    await vi.waitFor(
      () => {
        expect(h.runtime.executionManager.listActiveRuns()).toHaveLength(1);
        expect(h.runtime.executionManager.listActiveRuns()[0]!.pid).toBeTypeOf('number');
      },
      { timeout: 5000 },
    );

    const terminalDisposeSpy = vi.fn(async () => {});
    const fakeTerminalManager = { disposeAllAsync: terminalDisposeSpy } as unknown as TerminalManager;
    const exitSpy = vi.fn();

    const shutdownManager = new ShutdownManager({
      stopWatchers: () => {},
      disposeOrchestrationAsync: async () => {
        await h.runtime.disposeAsync(250);
      },
      disposeTerminalsAsync: async () => {
        await fakeTerminalManager.disposeAllAsync(1500);
      },
      exitApp: exitSpy,
    });

    // Idempotent concurrent shutdown calls.
    await Promise.all([
      shutdownManager.shutdown('before-quit', 0),
      shutdownManager.shutdown('SIGTERM', 0),
    ]);

    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(terminalDisposeSpy).toHaveBeenCalledTimes(1);
    expect(h.runtime.executionManager.listActiveRuns()).toHaveLength(0);
    expect(h.runtime.orchestratorService.isShuttingDown).toBe(true);

    // Orchestrator rejects new starts after shutdown begins.
    await expect(h.runtime.orchestratorService.startWorkflow(wf.id)).rejects.toThrow(
      /shutting down/i,
    );

    // Persisted workflow was NOT fabricated as completed; it remains recoverable by RecoveryService.
    const persistedAfterShutdown = await h.runtime.workflowManager.getOrThrow(wf.id);
    expect(persistedAfterShutdown.status).toBe('running');
    expect(persistedAfterShutdown.tasks[0]!.status).toBe('running');
  });

  it('cancelProjectWorkflows cancels only the target project while preserving unrelated projects', async () => {
    const h = await setupTestHarness();

    const wfA = await h.runtime.workflowManager.persistDraftWorkflow(
      buildManualDraftWorkflow({
        projectId: h.projectA.id,
        title: 'Project A Workflow',
        objective: 'Cancel me',
        tasks: [
          {
            id: 'ta',
            title: 'Task A',
            description: 'Run A',
            roleId: 'researcher',
            priority: 'medium',
            dependencies: [],
            acceptanceCriteria: ['Done'],
            writeAccessRequired: false,
          },
        ],
      }),
    );
    const wfB = await h.runtime.workflowManager.persistDraftWorkflow(
      buildManualDraftWorkflow({
        projectId: h.projectB.id,
        title: 'Project B Workflow',
        objective: 'Keep running',
        tasks: [
          {
            id: 'tb',
            title: 'Task B',
            description: 'Run B',
            roleId: 'researcher',
            priority: 'medium',
            dependencies: [],
            acceptanceCriteria: ['Done'],
            writeAccessRequired: false,
          },
        ],
      }),
    );

    await h.runtime.workflowManager.approveWorkflow(wfA.id);
    await h.runtime.workflowManager.approveWorkflow(wfB.id);
    await h.runtime.orchestratorService.startWorkflow(wfA.id);
    await h.runtime.orchestratorService.startWorkflow(wfB.id);

    await vi.waitFor(
      () => {
        expect(h.runtime.executionManager.listActiveRuns()).toHaveLength(2);
      },
      { timeout: 5000 },
    );

    const cancelled = await h.runtime.orchestratorService.cancelProjectWorkflows(
      h.projectA.id,
      'Project A removed',
    );
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]!.id).toBe(wfA.id);
    expect(cancelled[0]!.status).toBe('cancelled');

    const freshB = await h.runtime.workflowManager.getOrThrow(wfB.id);
    expect(freshB.status).toBe('running');

    await h.runtime.disposeAsync(250);
  });
});
