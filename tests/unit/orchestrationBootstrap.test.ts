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

  it('M5.1-02A: honors custom short disposeAsync(graceMs) on a SIGTERM-ignoring child without being preempted by default gracePeriodMs', async () => {
    const storageDir = await makeTempDir();
    const repoA = path.join(storageDir, 'repo-a');
    await fs.mkdir(repoA, { recursive: true });

    const preferencesService = PreferencesService.createFromDirectory(storageDir);
    const accountManager = AccountManager.createFromDirectory(storageDir);
    const fileService = new ProjectFileService();
    const gitService = new ProjectGitService(fileService);
    const projectWorkspaceService = ProjectWorkspaceService.createFromDirectory(storageDir, gitService);
    const projectA = await projectWorkspaceService.add({ rootPath: repoA, name: 'GraceRepo' });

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
      headlessExecution: { readOnly: true, write: true, accountIsolation: 'cli-default-only' },
    };
    const sigtermIgnoringRegistry = {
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
                  'process.on("SIGTERM", () => {}); process.stdout.write(JSON.stringify({type:"thread.started",thread_id:"t"})+"\\n"); setInterval(() => {}, 1000);',
                ],
              }),
            }
          : null,
      list: () => [],
    } as unknown as ProviderRegistry;

    const runtime = createOrchestrationRuntime({
      storageDir,
      preferencesService,
      accountManager,
      providerRegistry: sigtermIgnoringRegistry,
      agentEnvironmentManager: createFakeEnvironmentManager(() => [projectA.id]),
      projectWorkspaceService,
      projectFileService: fileService,
      projectGitService: gitService,
      gracePeriodMs: 5000,
    });

    const wf = await runtime.workflowManager.persistDraftWorkflow(
      buildManualDraftWorkflow({
        projectId: projectA.id,
        title: 'Ignore SIGTERM',
        objective: 'Honor custom graceMs',
        tasks: [
          {
            id: 't1',
            title: 'Ignore SIGTERM',
            description: 'Stay alive until SIGKILL',
            roleId: 'researcher',
            priority: 'medium',
            dependencies: [],
            acceptanceCriteria: ['Done'],
            writeAccessRequired: false,
          },
        ],
      }),
    );
    await runtime.workflowManager.approveWorkflow(wf.id);
    await runtime.orchestratorService.startWorkflow(wf.id);

    await vi.waitFor(
      () => {
        expect(runtime.executionManager.listActiveRuns()).toHaveLength(1);
      },
      { timeout: 5000 },
    );

    const startMs = Date.now();
    const disposeResult = await runtime.disposeAsync(120);
    const elapsedMs = Date.now() - startMs;

    expect(elapsedMs).toBeLessThan(2000);
    expect(disposeResult.persistenceDrained).toBe(true);
    expect(disposeResult.timedOut).toBe(false);
    expect(runtime.executionManager.listActiveRuns()).toHaveLength(0);
    expect(runtime.getState()).toBe('disposed');
  });

  it('M5.1-02B: drains delayed WorkflowManager persistence writes within budget and reports timeout honestly when deadline expires', async () => {
    const h1 = await setupTestHarness();
    let releaseFirstWrite!: () => void;
    const delayedWrite = new Promise<void>((resolve) => {
      releaseFirstWrite = resolve;
    });

    // Inject a delayed locked write on Project A.
    const lockPromise = (
      h1.runtime.workflowManager as unknown as {
        withProjectLock: <T>(projectId: string, fn: () => Promise<T>) => Promise<T>;
      }
    ).withProjectLock(h1.projectA.id, async () => {
      await delayedWrite;
    });

    let settledBeforeRelease = false;
    const disposePromise = h1.runtime
      .disposeAsync(100, { persistenceDrainMs: 600 })
      .then((res) => {
        settledBeforeRelease = true;
        return res;
      });

    await new Promise((r) => setTimeout(r, 30));
    expect(settledBeforeRelease).toBe(false);

    releaseFirstWrite();
    const res1 = await disposePromise;
    await lockPromise;
    expect(res1).toEqual({
      persistenceDrained: true,
      timedOut: false,
      pendingPersistenceCount: 0,
      failedPersistenceCount: 0,
    });

    // Now test bounded timeout when a write hangs past persistenceDrainMs.
    const h2 = await setupTestHarness();
    let releaseHungWrite!: () => void;
    const hungWrite = new Promise<void>((resolve) => {
      releaseHungWrite = resolve;
    });
    const hungLock = (
      h2.runtime.workflowManager as unknown as {
        withProjectLock: <T>(projectId: string, fn: () => Promise<T>) => Promise<T>;
      }
    ).withProjectLock(h2.projectA.id, async () => {
      await hungWrite;
    });

    const res2 = await h2.runtime.disposeAsync(50, { persistenceDrainMs: 60 });
    expect(res2.persistenceDrained).toBe(false);
    expect(res2.timedOut).toBe(true);
    expect(res2.pendingPersistenceCount).toBeGreaterThanOrEqual(1);

    releaseHungWrite();
    await hungLock;
  });

  it('M5.1-03: retries initialize() after transient role/preference failures, isolates recovery errors, prevents recovery after disposeAsync(), and supports repeated disposal', async () => {
    const h = await setupTestHarness();

    const loadSpy = vi.spyOn(h.runtime.roleRegistry, 'load');
    loadSpy.mockRejectedValueOnce(new Error('Transient role load failure'));
    await expect(h.runtime.initialize()).rejects.toThrow('Transient role load failure');
    expect(h.runtime.getState()).toBe('idle');

    const prefsSpy = vi.spyOn(h.preferencesService, 'get');
    prefsSpy.mockRejectedValueOnce(new Error('Transient prefs read failure'));
    await expect(h.runtime.initialize()).rejects.toThrow('Transient prefs read failure');
    expect(h.runtime.getState()).toBe('idle');

    // Subsequent initialize() succeeds cleanly.
    const okInit = await h.runtime.initialize();
    expect(okInit.recoveryError).toBeNull();
    expect(h.runtime.getState()).toBe('ready');

    // Unexpected RecoveryService throw is isolated safely.
    const hErr = await setupTestHarness();
    vi.spyOn(hErr.runtime.recoveryService, 'reconcileOnStartup').mockRejectedValueOnce(
      new Error('Unexpected recovery crash with sk-ant-api03-secret123456'),
    );
    const isolated = await hErr.runtime.initialize();
    expect(isolated.recoveryError).toContain('[REDACTED]');
    expect(isolated.recoveryError).not.toContain('sk-ant-api03-secret123456');
    expect(hErr.runtime.getState()).toBe('ready');
    await hErr.runtime.disposeAsync();

    // Disposal racing suspended roleRegistry.load() prevents RecoveryService.reconcileOnStartup() from running.
    const hRace = await setupTestHarness();
    let releaseRoleLoad!: () => void;
    vi.spyOn(hRace.runtime.roleRegistry, 'load').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseRoleLoad = () => resolve([]);
        }),
    );
    const reconcileSpy = vi.spyOn(hRace.runtime.recoveryService, 'reconcileOnStartup');
    const initRacePromise = hRace.runtime.initialize();
    await new Promise((r) => setTimeout(r, 15));

    const [disposeA, disposeB] = await Promise.all([
      hRace.runtime.disposeAsync(),
      hRace.runtime.disposeAsync(),
    ]);
    expect(disposeA).toEqual(disposeB);

    releaseRoleLoad();
    const raceInitResult = await initRacePromise;
    expect(reconcileSpy).not.toHaveBeenCalled();
    expect(raceInitResult.recoveryError).toMatch(/disposing or disposed/i);
    expect(hRace.runtime.getState()).toBe('disposed');
  });

  it('M5.1-04: persistDraftWorkflow() enforces draft/approval invariants while accepting valid read-only and approval-gated write drafts', async () => {
    const h = await setupTestHarness();

    const validReadOnly = buildManualDraftWorkflow({
      projectId: h.projectA.id,
      title: 'Valid Read Draft',
      objective: 'Read only',
      tasks: [
        {
          id: 't1',
          title: 'Inspect',
          description: 'Read',
          roleId: 'researcher',
          priority: 'medium',
          dependencies: [],
          acceptanceCriteria: ['Done'],
          writeAccessRequired: false,
        },
      ],
    });
    await expect(h.runtime.workflowManager.persistDraftWorkflow(validReadOnly)).resolves.toMatchObject({
      id: validReadOnly.id,
    });

    const validWrite = buildManualDraftWorkflow({
      projectId: h.projectA.id,
      title: 'Valid Write Draft',
      objective: 'Write gated',
      tasks: [
        {
          id: 't1',
          title: 'Edit',
          description: 'Write',
          roleId: 'developer',
          priority: 'medium',
          dependencies: [],
          acceptanceCriteria: ['Done'],
          writeAccessRequired: true,
        },
      ],
    });
    await expect(h.runtime.workflowManager.persistDraftWorkflow(validWrite)).resolves.toMatchObject({
      id: validWrite.id,
    });

    const makeInvalidBase = () =>
      buildManualDraftWorkflow({
        projectId: h.projectA.id,
        title: 'Invalid Draft',
        objective: 'Should reject',
        tasks: [
          {
            id: 't1',
            title: 'Write',
            description: 'Write',
            roleId: 'developer',
            priority: 'medium',
            dependencies: [],
            acceptanceCriteria: ['Done'],
            writeAccessRequired: true,
          },
        ],
      });

    // Rejects non-pending task
    const nonPending = makeInvalidBase();
    nonPending.tasks[0]!.status = 'running';
    await expect(h.runtime.workflowManager.persistDraftWorkflow(nonPending)).rejects.toThrow(
      /must be in "pending" status/i,
    );

    // Rejects pre-approved draft
    const preApproved = makeInvalidBase();
    preApproved.approvedAt = new Date().toISOString();
    await expect(h.runtime.workflowManager.persistDraftWorkflow(preApproved)).rejects.toThrow(
      /approvedAt/i,
    );

    // Rejects allowWriteActions: true on unapproved draft
    const writeEnabled = makeInvalidBase();
    writeEnabled.executionSettings.allowWriteActions = true;
    await expect(h.runtime.workflowManager.persistDraftWorkflow(writeEnabled)).rejects.toThrow(
      /allowWriteActions/i,
    );

    // Rejects write task with requiresApproval: false
    const bypassApproval = makeInvalidBase();
    bypassApproval.tasks[0]!.requiresApproval = false;
    await expect(h.runtime.workflowManager.persistDraftWorkflow(bypassApproval)).rejects.toThrow(
      /requiresApproval: true/i,
    );

    await h.runtime.disposeAsync();
  });

  it('M5.1-06: cancelProjectWorkflows cancels draft/awaiting/paused/running workflows, preserves terminal & other projects, races start/resume safely, and throws on failure', async () => {
    const h = await setupTestHarness();

    const makeSingleTaskDraft = (projectId: string, title: string) =>
      buildManualDraftWorkflow({
        projectId,
        title,
        objective: title,
        tasks: [
          {
            id: 't1',
            title: 'Task 1',
            description: 'Work',
            roleId: 'researcher',
            priority: 'medium',
            dependencies: [],
            acceptanceCriteria: ['Done'],
            writeAccessRequired: false,
          },
        ],
      });

    const wfDraft = await h.runtime.workflowManager.persistDraftWorkflow({
      ...makeSingleTaskDraft(h.projectA.id, 'Draft'),
      status: 'draft',
    });
    const wfAwaiting = await h.runtime.workflowManager.persistDraftWorkflow(
      makeSingleTaskDraft(h.projectA.id, 'Awaiting'),
    );
    const wfPaused = await h.runtime.workflowManager.persistDraftWorkflow(
      makeSingleTaskDraft(h.projectA.id, 'Paused'),
    );
    await h.runtime.workflowManager.approveWorkflow(wfPaused.id);
    await h.runtime.workflowManager.transitionWorkflowStatus(wfPaused.id, 'running', 'Start');
    await h.runtime.workflowManager.transitionWorkflowStatus(wfPaused.id, 'paused', 'Pause');

    const wfCompleted = await h.runtime.workflowManager.persistDraftWorkflow(
      makeSingleTaskDraft(h.projectA.id, 'Completed'),
    );
    await h.runtime.workflowManager.approveWorkflow(wfCompleted.id);
    await h.runtime.workflowManager.transitionWorkflowStatus(wfCompleted.id, 'running', 'Start');
    await h.runtime.workflowManager.transitionTaskStatus(wfCompleted.id, 't1', 'ready');
    await h.runtime.workflowManager.transitionTaskStatus(wfCompleted.id, 't1', 'assigned');
    await h.runtime.workflowManager.transitionTaskStatus(wfCompleted.id, 't1', 'running');
    await h.runtime.workflowManager.transitionTaskStatus(wfCompleted.id, 't1', 'evaluating');
    await h.runtime.workflowManager.transitionTaskStatus(wfCompleted.id, 't1', 'completed');
    await h.runtime.workflowManager.settleWorkflow(wfCompleted.id, 'completed', (w) => ({
      workflowId: w.id,
      outcome: 'completed',
      summary: 'Done',
      completedTaskIds: ['t1'],
      failedTaskIds: [],
      blockedTaskIds: [],
      providersUsed: ['codex'],
      filesModified: [],
      remainingIssues: [],
      generatedAt: new Date().toISOString(),
    }));

    const wfOther = await h.runtime.workflowManager.persistDraftWorkflow(
      makeSingleTaskDraft(h.projectB.id, 'Other Project'),
    );

    // Race cancelProjectWorkflows against startWorkflow and resumeWorkflow.
    const startRace = h.runtime.orchestratorService.startWorkflow(wfAwaiting.id).catch(() => null);
    const resumeRace = h.runtime.orchestratorService.resumeWorkflow(wfPaused.id).catch(() => null);
    const cancelled = await h.runtime.orchestratorService.cancelProjectWorkflows(
      h.projectA.id,
      'Project removed',
    );
    await Promise.all([startRace, resumeRace]);

    const cancelledIds = cancelled.map((w) => w.id).sort();
    expect(cancelledIds).toEqual([wfDraft.id, wfAwaiting.id, wfPaused.id].sort());
    for (const id of [wfDraft.id, wfAwaiting.id, wfPaused.id]) {
      expect((await h.runtime.workflowManager.getOrThrow(id)).status).toBe('cancelled');
    }
    expect((await h.runtime.workflowManager.getOrThrow(wfCompleted.id)).status).toBe('completed');
    expect((await h.runtime.workflowManager.getOrThrow(wfOther.id)).status).toBe(
      'awaiting_approval',
    );

    // Repeated cancellation is safe and idempotent.
    await expect(
      h.runtime.orchestratorService.cancelProjectWorkflows(h.projectA.id, 'Repeat'),
    ).resolves.toEqual([]);

    // Failure during cancellation throws so PROJECT_REMOVE aborts before deleting project.
    vi.spyOn(h.runtime.workflowManager, 'listByProject').mockRejectedValueOnce(
      new Error('Corrupt project file'),
    );
    await expect(
      h.runtime.orchestratorService.cancelProjectWorkflows(h.projectA.id, 'Fail'),
    ).rejects.toThrow('Corrupt project file');

    await h.runtime.disposeAsync(250);
  });

  it('M5.1.1-02: single-flights overlapping cancelProjectWorkflows, blocks pre-mutation retries/revisions/approvals, and cancels active runs even when listByProject fails', async () => {
    const h = await setupTestHarness();
    const makeSingleTaskDraft = (projectId: string, title: string, writeAccessRequired = false) =>
      buildManualDraftWorkflow({
        projectId,
        title,
        objective: 'Cancel race hardening',
        tasks: [
          {
            id: 't1',
            title: 'Task 1',
            description: 'Work',
            roleId: 'researcher',
            priority: 'medium',
            dependencies: [],
            acceptanceCriteria: ['Done'],
            writeAccessRequired,
          },
        ],
      });

    const wfRunning = await h.runtime.workflowManager.persistDraftWorkflow(
      makeSingleTaskDraft(h.projectA.id, 'Active Running'),
    );
    await h.runtime.workflowManager.approveWorkflow(wfRunning.id);
    await h.runtime.orchestratorService.startWorkflow(wfRunning.id);

    await vi.waitFor(
      () => {
        expect(h.runtime.executionManager.listActiveRuns()).toHaveLength(1);
      },
      { timeout: 5000 },
    );

    const wfFailed = await h.runtime.workflowManager.persistDraftWorkflow(
      makeSingleTaskDraft(h.projectA.id, 'Failed For Retry', true),
    );
    await h.runtime.workflowManager.approveWorkflow(wfFailed.id, {
      approveWriteTaskIds: ['t1'],
    });
    await h.runtime.workflowManager.transitionWorkflowStatus(wfFailed.id, 'running', 'Start');
    await h.runtime.workflowManager.transitionTaskStatus(wfFailed.id, 't1', 'ready');
    await h.runtime.workflowManager.transitionTaskStatus(wfFailed.id, 't1', 'assigned');
    await h.runtime.workflowManager.transitionTaskStatus(wfFailed.id, 't1', 'running');
    await h.runtime.workflowManager.transitionTaskStatus(wfFailed.id, 't1', 'failed', {
      error: 'Simulated failure',
    });

    // Hold cancelWorkflow behind a deferred barrier so two cancelProjectWorkflows calls overlap.
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    const origCancelWorkflow = h.runtime.workflowManager.cancelWorkflow.bind(
      h.runtime.workflowManager,
    );
    let gatedOnce = false;
    const cancelSpy = vi
      .spyOn(h.runtime.workflowManager, 'cancelWorkflow')
      .mockImplementation(async (wfId, reason, buildReport) => {
        if (!gatedOnce) {
          gatedOnce = true;
          await barrier;
        }
        return origCancelWorkflow(wfId, reason, buildReport);
      });

    const cancelCall1 = h.runtime.orchestratorService.cancelProjectWorkflows(
      h.projectA.id,
      'Project removal 1',
    );
    const cancelCall2 = h.runtime.orchestratorService.cancelProjectWorkflows(
      h.projectA.id,
      'Project removal 2',
    );

    // Wait until cancelCall1 is parked inside the barrier.
    await vi.waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    });

    // While project cancellation is in progress, mutating operations must be rejected BEFORE mutating persisted state.
    await expect(
      h.runtime.orchestratorService.retryTask(wfFailed.id, 't1', 'Late retry'),
    ).rejects.toThrow(/being cancelled/i);
    await expect(
      h.runtime.orchestratorService.resumeRevisionTask(wfFailed.id, 't1', 'Late revision'),
    ).rejects.toThrow(/being cancelled/i);
    await expect(
      h.runtime.orchestratorService.approveAndContinueTask(wfFailed.id, 't1'),
    ).rejects.toThrow(/being cancelled/i);

    const failedSnapshotDuringCancel = await h.runtime.workflowManager.getOrThrow(wfFailed.id);
    expect(failedSnapshotDuringCancel.tasks[0]!.retryCount).toBe(0);
    expect(failedSnapshotDuringCancel.tasks[0]!.status).toBe('failed');

    releaseBarrier();
    const [res1, res2] = await Promise.all([cancelCall1, cancelCall2]);
    expect(res1.map((w) => w.id).sort()).toEqual([wfFailed.id, wfRunning.id].sort());
    expect(res2.map((w) => w.id).sort()).toEqual([wfFailed.id, wfRunning.id].sort());
    cancelSpy.mockRestore();

    // Now test listByProject failure while an active child process is running: must still terminate the child AND reject.
    const wfRunning2 = await h.runtime.workflowManager.persistDraftWorkflow(
      makeSingleTaskDraft(h.projectA.id, 'Active During List Error'),
    );
    await h.runtime.workflowManager.approveWorkflow(wfRunning2.id);
    await h.runtime.orchestratorService.startWorkflow(wfRunning2.id);
    await vi.waitFor(
      () => {
        expect(h.runtime.executionManager.listActiveRuns()).toHaveLength(1);
      },
      { timeout: 5000 },
    );

    vi.spyOn(h.runtime.workflowManager, 'listByProject').mockRejectedValueOnce(
      new Error('Corrupt workflows JSON'),
    );
    await expect(
      h.runtime.orchestratorService.cancelProjectWorkflows(h.projectA.id, 'Corrupt list test'),
    ).rejects.toThrow('Corrupt workflows JSON');

    expect(h.runtime.executionManager.listActiveRuns()).toHaveLength(0);
    expect((await h.runtime.workflowManager.getOrThrow(wfRunning2.id)).status).toBe('cancelled');

    await h.runtime.disposeAsync(250);
  });

  it('M5.1.1-03: logs scrubbed warnings on ExecutionManager persistence failures and reports failedCount on drain', async () => {
    const h = await setupTestHarness();
    const secret = 'sk-ant-api03-persistsecret123456';
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const metaSpy = vi
      .spyOn(h.runtime.workflowManager, 'updateTaskExecutionMetadata')
      .mockRejectedValue(new Error(`Disk write failed for ${secret}`));

    const wf = await h.runtime.workflowManager.persistDraftWorkflow(
      buildManualDraftWorkflow({
        projectId: h.projectA.id,
        title: 'Persistence Failure Visibility',
        objective: 'Observe rejected persistence',
        tasks: [
          {
            id: 't1',
            title: 'Task 1',
            description: 'Run',
            roleId: 'researcher',
            priority: 'medium',
            dependencies: [],
            acceptanceCriteria: ['Done'],
            writeAccessRequired: false,
          },
        ],
      }),
    );

    await h.runtime.workflowManager.approveWorkflow(wf.id);
    await h.runtime.orchestratorService.startWorkflow(wf.id);

    await vi.waitFor(
      () => {
        expect(metaSpy).toHaveBeenCalled();
        expect(h.runtime.executionManager.listActiveRuns()).toHaveLength(1);
      },
      { timeout: 5000 },
    );

    const disposeResult = await h.runtime.disposeAsync(250, { persistenceDrainMs: 500 });
    expect(disposeResult.persistenceDrained).toBe(true);
    expect(disposeResult.failedPersistenceCount).toBeGreaterThanOrEqual(1);

    const warnLines = warnSpy.mock.calls.map((args) => args.join(' '));
    const persistenceWarn = warnLines.find((line) =>
      line.includes('Execution persistence operation failed'),
    );
    expect(persistenceWarn).toBeDefined();
    expect(persistenceWarn).not.toContain(secret);
    expect(persistenceWarn).toContain('[REDACTED]');

    warnSpy.mockRestore();
  });
});
