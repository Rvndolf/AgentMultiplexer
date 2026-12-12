import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type {
  AgentEnvironmentSlot,
  CoordinatorAvailability,
  CoordinatorStatusSnapshot,
  CoordinatorUsageSummary,
  IpcResult,
  OrchestrationExecutionEventBatch,
  ProviderCapabilities,
  WorkflowRecord,
  WorkflowRoutingPreview,
} from '@shared/types';

type IpcHandlerFn = (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>;

const { registeredHandlers } = vi.hoisted(() => ({
  registeredHandlers: new Map<string, IpcHandlerFn>(),
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: IpcHandlerFn) => {
      registeredHandlers.set(channel, handler);
    }),
  },
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: vi.fn(async (s: string) => Buffer.from(`enc:${s}`, 'utf8')),
    decryptStringAsync: vi.fn(async (buf: Buffer) => ({
      shouldReEncrypt: false,
      result: buf.toString('utf8').replace(/^enc:/, ''),
    })),
    getSelectedStorageBackend: vi.fn(() => 'macos_keychain'),
  },
}));

import { createOrchestrationRuntime } from '@main/bootstrap/createOrchestrationRuntime';
import { registerCoordinatorHandlers } from '@main/ipc/coordinatorHandlers';
import { registerOrchestrationHandlers } from '@main/ipc/orchestrationHandlers';
import { AgentActivityService } from '@main/services/activity/agentActivityService';
import { AccountManager } from '@main/services/agent/accountManager';
import type { AgentEnvironmentManager } from '@main/services/agent/agentEnvironmentManager';
import type { ProviderRegistry } from '@main/services/agent/providerRegistry';
import { ChatSessionService } from '@main/services/chat/chatSessionService';
import {
  AnthropicCoordinator,
  type AnthropicClientLike,
} from '@main/services/coordinator/anthropicCoordinator';
import { CoordinatorUsageService } from '@main/services/coordinator/coordinatorUsageService';
import { PreferencesService } from '@main/services/persistence/preferencesService';
import { ProjectFileService } from '@main/services/project/projectFileService';
import { ProjectGitService } from '@main/services/project/projectGitService';
import { ProjectWorkspaceService } from '@main/services/project/projectWorkspaceService';
import {
  CredentialVaultService,
  type SafeStorageAdapter,
} from '@main/services/security/credentialVaultService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-m56-e2e-'));
  tempDirs.push(dir);
  return dir;
}

function createFakeSafeStorage(): SafeStorageAdapter {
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

describe('Phase 4 Milestone 5.6 — End-to-End Orchestration Runtime Integration', () => {
  beforeEach(() => {
    registeredHandlers.clear();
  });

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function buildStack(options: {
    storageDir: string;
    childScript: string;
    autoResumeWorkflows?: boolean;
  }) {
    const repoA = path.join(options.storageDir, 'repo-a');
    const repoB = path.join(options.storageDir, 'repo-b');
    await fs.mkdir(repoA, { recursive: true });
    await fs.mkdir(repoB, { recursive: true });

    const preferencesService = PreferencesService.createFromDirectory(options.storageDir);
    if (options.autoResumeWorkflows !== undefined) {
      await preferencesService.update({
        orchestration: {
          maxConcurrency: 2,
          maxConcurrentWriteTasks: 1,
          defaultMaxRetries: 2,
          defaultTimeoutMs: 300000,
          requireApprovalBeforeRun: true,
          allowOpenCodeAutoApprove: false,
          autoResumeWorkflows: options.autoResumeWorkflows,
        },
      });
    }

    const accountManager = AccountManager.createFromDirectory(options.storageDir);
    const projectFileService = new ProjectFileService();
    const projectGitService = new ProjectGitService(projectFileService);
    const projectWorkspaceService = ProjectWorkspaceService.createFromDirectory(
      options.storageDir,
      projectGitService,
    );

    const existingProjects = (await projectWorkspaceService.list()).projects;
    const projectA =
      existingProjects.find((p) => p.name === 'RepoA') ??
      (await projectWorkspaceService.add({ rootPath: repoA, name: 'RepoA' }));
    const projectB =
      existingProjects.find((p) => p.name === 'RepoB') ??
      (await projectWorkspaceService.add({ rootPath: repoB, name: 'RepoB' }));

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

    const providerRegistry = {
      get: (id: string) =>
        id === 'codex'
          ? {
              id: 'codex',
              displayName: 'Codex CLI',
              defaultRoleLabel: 'Researcher',
              getCapabilities: () => caps,
              buildHeadlessSpec: () => ({
                executable: process.execPath,
                args: ['-e', options.childScript],
              }),
            }
          : null,
      list: () => [],
    } as unknown as ProviderRegistry;

    const makeSlot = (projectId: string, dir: string): AgentEnvironmentSlot => ({
      id: `${projectId}::codex`,
      projectId,
      providerId: 'codex',
      displayName: 'Codex CLI',
      defaultRoleLabel: 'Researcher',
      workingDirectory: dir,
      terminalId: null,
      version: '0.1.0',
      executablePath: 'codex',
      installState: 'installed',
      authState: 'authenticated',
      authMethod: 'chatgpt',
      authCheckedAt: new Date().toISOString(),
      terminalState: 'not_created',
      modelVerificationState: 'unverified',
      executionState: 'idle',
      detail: 'Ready',
      diagnosticWarning: null,
      readiness: {
        authRequirement: 'required',
        builtInOrLocalModelsAvailable: false,
        envVarConfigDetected: false,
        launchEligible: true,
      },
      updatedAt: new Date().toISOString(),
    });

    const agentEnvironmentManager = {
      ensureProjectEnvironments: async (p: { id: string; rootPath: string }) => [
        makeSlot(p.id, p.rootPath),
      ],
      list: () => [],
      releaseProject: () => {},
      handleTerminalExit: () => {},
      disposeAll: () => {},
    } as unknown as AgentEnvironmentManager;

    const agentActivityService = new AgentActivityService(undefined, 0);
    const chatSessionService = new ChatSessionService({
      storageDir: options.storageDir,
      projectWorkspaceService,
      agentEnvironmentManager,
      agentActivityService,
    });

    const credentialVault = new CredentialVaultService(
      path.join(options.storageDir, 'credentials.enc.json'),
      createFakeSafeStorage(),
      'darwin',
      {},
    );
    const usageService = CoordinatorUsageService.createFromDirectory(options.storageDir);

    const mockClient: AnthropicClientLike = {
      models: { list: vi.fn(async () => ({ data: [] })) },
      messages: {
        create: vi.fn(async (params: Record<string, unknown>) => {
          const tools = (params.tools as Array<{ name: string }>) ?? [];
          const toolName = tools[0]?.name ?? '';
          if (toolName === 'submit_workflow_plan') {
            return {
              content: [
                {
                  type: 'tool_use',
                  name: 'submit_workflow_plan',
                  input: {
                    title: 'E2E Feature Plan',
                    summary: 'Two-step research and write workflow.',
                    risks: ['Verify write approval gate'],
                    tasks: [
                      {
                        id: 't1',
                        title: 'Inspect files',
                        description: 'Read codebase',
                        roleId: 'researcher',
                        priority: 'medium',
                        dependencies: [],
                        acceptanceCriteria: ['Inspect complete'],
                        writeAccessRequired: false,
                      },
                      {
                        id: 't2',
                        title: 'Apply change',
                        description: 'Modify target file',
                        roleId: 'developer',
                        priority: 'high',
                        dependencies: ['t1'],
                        acceptanceCriteria: ['Change applied'],
                        writeAccessRequired: true,
                      },
                    ],
                  },
                },
              ],
              usage: { input_tokens: 150, output_tokens: 80 },
            };
          }
          return {
            content: [
              {
                type: 'tool_use',
                name: 'submit_task_evaluation',
                input: {
                  verdict: 'approved',
                  summary: 'All criteria satisfied.',
                  criteriaResults: [
                    {
                      criterion: 'Task acceptance met',
                      met: true,
                      status: 'met',
                      evidence: 'Child process completed cleanly with exit code 0.',
                    },
                  ],
                  revisionFeedback: null,
                },
              },
            ],
            usage: { input_tokens: 90, output_tokens: 40 },
          };
        }),
      },
    };

    const anthropic = new AnthropicCoordinator({
      credentialVault,
      preferencesService,
      usageService,
      createClient: () => mockClient,
    });

    const runtime = createOrchestrationRuntime({
      storageDir: options.storageDir,
      preferencesService,
      accountManager,
      providerRegistry,
      agentEnvironmentManager,
      projectWorkspaceService,
      projectFileService,
      projectGitService,
      agentActivityService,
      credentialVault,
      usageService,
      coordinatorProviders: [anthropic],
      workflowThrottleMs: 0,
      executionBatchMs: 0,
    });

    const initResult = await runtime.initialize();

    registeredHandlers.clear();
    registerCoordinatorHandlers({
      coordinatorRegistry: runtime.coordinatorRegistry,
      credentialVault: runtime.credentialVault,
      usageService: runtime.usageService,
      preferencesService,
    });
    registerOrchestrationHandlers({
      projectWorkspaceService,
      roleRegistry: runtime.roleRegistry,
      workflowManager: runtime.workflowManager,
      coordinatorAgentService: runtime.coordinatorAgentService,
      orchestratorService: runtime.orchestratorService,
      eventBridge: runtime.eventBridge,
      chatSessionService,
    });

    const invoke = async <T>(channel: string, payload?: unknown): Promise<IpcResult<T>> => {
      const handler = registeredHandlers.get(channel);
      if (!handler) {
        throw new Error(`No handler registered for ${channel}`);
      }
      return (await handler({}, payload)) as IpcResult<T>;
    };

    return {
      runtime,
      initResult,
      projectA,
      projectB,
      chatSessionService,
      invoke,
    };
  }

  it('executes full Coordinator BYOK -> draft -> routing preview -> approval -> real child execution -> evaluation -> report', async () => {
    const storageDir = await makeTempDir();
    const childScript =
      'process.stdout.write(JSON.stringify({type:"thread.started",thread_id:"e2e-thread"})+"\\n"+JSON.stringify({type:"item.completed",item:{id:"m1",type:"agent_message",text:"Completed cleanly"}})+"\\n"+JSON.stringify({type:"turn.completed",usage:{input_tokens:12,output_tokens:6}})+"\\n");';

    const { runtime, projectA, chatSessionService, invoke } = await buildStack({
      storageDir,
      childScript,
    });

    const workflowUpdates: WorkflowRecord[] = [];
    const execBatches: OrchestrationExecutionEventBatch[] = [];
    const unsubWf = runtime.eventBridge.onWorkflowUpdated((wf) => workflowUpdates.push(wf));
    const unsubExec = runtime.eventBridge.onExecutionEventBatch((b) => execBatches.push(b));

    const apiKey = 'sk-ant-api03-e2ecredential123456';
    const setKeyRes = await invoke<CoordinatorStatusSnapshot>(
      IPC_CHANNELS.COORDINATOR_SET_API_KEY,
      { apiKey, persistence: 'encrypted_disk' },
    );
    expect(setKeyRes.ok).toBe(true);
    expect(JSON.stringify(setKeyRes)).not.toContain(apiKey);

    const vaultDisk = await fs.readFile(path.join(storageDir, 'credentials.enc.json'), 'utf8');
    expect(vaultDisk).not.toContain(apiKey);

    const connRes = await invoke<CoordinatorAvailability>(IPC_CHANNELS.COORDINATOR_TEST_CONNECTION);
    expect(connRes.ok).toBe(true);
    if (connRes.ok) {
      expect(connRes.data.available).toBe(true);
    }

    const draftRes = await invoke<WorkflowRecord>(IPC_CHANNELS.ORCHESTRATION_GENERATE_DRAFT, {
      projectId: projectA.id,
      objective: 'Inspect and update feature module',
      recordInChat: true,
    });
    expect(draftRes.ok).toBe(true);
    if (!draftRes.ok) return;
    const wf = draftRes.data;
    expect(wf.tasks).toHaveLength(2);
    expect(wf.tasks[1]!.requiresApproval).toBe(true);

    // Chat thread stores only workflowId reference
    const thread = await chatSessionService.getThread(projectA.id);
    expect(thread.messages.some((m) => m.workflowId === wf.id)).toBe(true);

    const previewRes = await invoke<WorkflowRoutingPreview>(
      IPC_CHANNELS.ORCHESTRATION_PREVIEW_ROUTING,
      { projectId: projectA.id, workflowId: wf.id },
    );
    expect(previewRes.ok).toBe(true);
    if (previewRes.ok) {
      expect(previewRes.data.tasks.every((t) => t.routed && t.providerId === 'codex')).toBe(true);
    }

    const approveRes = await invoke<WorkflowRecord>(IPC_CHANNELS.ORCHESTRATION_APPROVE_WORKFLOW, {
      projectId: projectA.id,
      workflowId: wf.id,
      allowWriteActions: true,
      approveWriteTaskIds: ['t2'],
    });
    expect(approveRes.ok).toBe(true);

    const startRes = await invoke<WorkflowRecord>(IPC_CHANNELS.ORCHESTRATION_START_WORKFLOW, {
      projectId: projectA.id,
      workflowId: wf.id,
    });
    expect(startRes.ok).toBe(true);

    const settled = await runtime.orchestratorService.waitForWorkflowCompletion(wf.id);
    expect(settled.status).toBe('completed');
    expect(settled.finalReport?.outcome).toBe('completed');
    expect(settled.tasks.every((t) => t.status === 'completed')).toBe(true);
    expect(workflowUpdates.length).toBeGreaterThan(0);
    expect(execBatches.length).toBeGreaterThan(0);
    expect(JSON.stringify(workflowUpdates)).not.toContain(apiKey);
    expect(JSON.stringify(execBatches)).not.toContain(apiKey);

    const usageRes = await invoke<CoordinatorUsageSummary>(
      IPC_CHANNELS.COORDINATOR_GET_USAGE_SUMMARY,
      'anthropic',
    );
    expect(usageRes.ok).toBe(true);
    if (usageRes.ok) {
      expect(usageRes.data.totalRequests).toBeGreaterThanOrEqual(4); // test + plan + 2 evals
    }

    unsubWf();
    unsubExec();
    await runtime.disposeAsync(250);
  }, 15000);

  it('supports manual workflows without credentials, multi-project isolation, pause/resume, shutdown, and restart recovery', async () => {
    const storageDir = await makeTempDir();
    const longScript =
      'process.stdout.write(JSON.stringify({type:"thread.started",thread_id:"long-thread"})+"\\n"); setInterval(() => {}, 1000);';

    const stack1 = await buildStack({ storageDir, childScript: longScript });

    // Create manual workflows in Project A and Project B without any Anthropic key
    const wfARes = await stack1.invoke<WorkflowRecord>(
      IPC_CHANNELS.ORCHESTRATION_CREATE_MANUAL_DRAFT,
      {
        projectId: stack1.projectA.id,
        title: 'Manual Project A',
        objective: 'Run long read task',
        tasks: [
          {
            id: 'ta',
            title: 'Read A',
            description: 'Inspect A',
            roleId: 'researcher',
            priority: 'medium',
            dependencies: [],
            acceptanceCriteria: ['Inspected A'],
            writeAccessRequired: false,
          },
          {
            id: 'tb',
            title: 'Write A (unapproved)',
            description: 'Edit A',
            roleId: 'developer',
            priority: 'medium',
            dependencies: ['ta'],
            acceptanceCriteria: ['Edited A'],
            writeAccessRequired: true,
          },
        ],
      },
    );
    expect(wfARes.ok).toBe(true);
    if (!wfARes.ok) return;
    const wfA = wfARes.data;

    // Project B cannot read or mutate Project A's workflow
    const crossRead = await stack1.invoke(IPC_CHANNELS.ORCHESTRATION_GET_WORKFLOW, {
      projectId: stack1.projectB.id,
      workflowId: wfA.id,
    });
    expect(crossRead.ok).toBe(false);

    // Approve read-only only (tb stays requiresApproval: true) and start
    await stack1.invoke(IPC_CHANNELS.ORCHESTRATION_APPROVE_WORKFLOW, {
      projectId: stack1.projectA.id,
      workflowId: wfA.id,
      allowWriteActions: false,
    });
    await stack1.invoke(IPC_CHANNELS.ORCHESTRATION_START_WORKFLOW, {
      projectId: stack1.projectA.id,
      workflowId: wfA.id,
    });

    await vi.waitFor(
      () => {
        expect(stack1.runtime.executionManager.listActiveRuns()).toHaveLength(1);
      },
      { timeout: 5000 },
    );

    // Pause and resume
    const paused = await stack1.invoke<WorkflowRecord>(IPC_CHANNELS.ORCHESTRATION_PAUSE_WORKFLOW, {
      projectId: stack1.projectA.id,
      workflowId: wfA.id,
    });
    expect(paused.ok).toBe(true);
    if (paused.ok) expect(paused.data.status).toBe('paused');

    const resumed = await stack1.invoke<WorkflowRecord>(IPC_CHANNELS.ORCHESTRATION_RESUME_WORKFLOW, {
      projectId: stack1.projectA.id,
      workflowId: wfA.id,
    });
    expect(resumed.ok).toBe(true);
    if (resumed.ok) expect(resumed.data.status).toBe('running');

    // Graceful shutdown while child is active preserves recoverable state
    const disposeRes = await stack1.runtime.disposeAsync(250);
    expect(disposeRes.persistenceDrained).toBe(true);
    expect(stack1.runtime.executionManager.listActiveRuns()).toHaveLength(0);

    // Simulated restart: fresh runtime reconciles interrupted workflow without auto-approving tb
    const stack2 = await buildStack({
      storageDir,
      childScript: longScript,
      autoResumeWorkflows: false,
    });
    expect(stack2.initResult.recoverySummary.reconciledWorkflows).toBe(1);
    expect(stack2.initResult.recoverySummary.resumedWorkflowIds).toEqual([]);
    expect(stack2.initResult.recoverySummary.reports[0]?.newStatus).toBe('paused');
    expect(stack2.initResult.recoverySummary.reports[0]?.resumed).toBe(false);

    const recoveredWf = await stack2.runtime.workflowManager.getOrThrow(wfA.id);
    expect(recoveredWf.status).toBe('paused');
    expect(recoveredWf.tasks[0]!.executionRunId).toBeNull();
    expect(recoveredWf.tasks[1]!.requiresApproval).toBe(true);

    await stack2.runtime.disposeAsync(250);
  }, 15000);
});
