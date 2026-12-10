import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type {
  AgentEnvironmentSlot,
  IpcResult,
  ProviderCapabilities,
  WorkflowRecord,
  WorkflowRoutingPreview,
} from '@shared/types';

type IpcHandlerFn = (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>;

const { registeredHandlers, ipcInvokeCalls, ipcOnCalls } = vi.hoisted(() => ({
  registeredHandlers: new Map<string, IpcHandlerFn>(),
  ipcInvokeCalls: [] as Array<{ channel: string; args: unknown[] }>,
  ipcOnCalls: [] as string[],
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: IpcHandlerFn) => {
      registeredHandlers.set(channel, handler);
    }),
  },
  ipcRenderer: {
    invoke: vi.fn(async (channel: string, ...args: unknown[]) => {
      ipcInvokeCalls.push({ channel, args });
      return { ok: true, data: null };
    }),
    on: vi.fn((channel: string) => {
      ipcOnCalls.push(channel);
    }),
    removeListener: vi.fn(),
  },
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: vi.fn(async (s: string) => Buffer.from(s, 'utf8')),
    decryptStringAsync: vi.fn(async (buf: Buffer) => ({
      shouldReEncrypt: false,
      result: buf.toString('utf8'),
    })),
    getSelectedStorageBackend: vi.fn(() => 'macos_keychain'),
  },
}));

import { createOrchestrationRuntime } from '@main/bootstrap/createOrchestrationRuntime';
import { registerOrchestrationHandlers } from '@main/ipc/orchestrationHandlers';
import { AgentActivityService } from '@main/services/activity/agentActivityService';
import { AccountManager } from '@main/services/agent/accountManager';
import type { AgentEnvironmentManager } from '@main/services/agent/agentEnvironmentManager';
import type { ProviderRegistry } from '@main/services/agent/providerRegistry';
import { ChatSessionService } from '@main/services/chat/chatSessionService';
import { PreferencesService } from '@main/services/persistence/preferencesService';
import { ProjectFileService } from '@main/services/project/projectFileService';
import { ProjectGitService } from '@main/services/project/projectGitService';
import { ProjectWorkspaceService } from '@main/services/project/projectWorkspaceService';
import { createAgentMultiplexerApi } from '../../src/preload/api';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-orch-ipc-'));
  tempDirs.push(dir);
  return dir;
}

describe('Phase 4 Milestone 5.2 — Orchestration IPC Handlers & Preload Contract', () => {
  beforeEach(() => {
    registeredHandlers.clear();
    ipcInvokeCalls.length = 0;
    ipcOnCalls.length = 0;
  });

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function setup() {
    const dir = await makeTempDir();
    const repoA = path.join(dir, 'repo-a');
    const repoB = path.join(dir, 'repo-b');
    await fs.mkdir(repoA, { recursive: true });
    await fs.mkdir(repoB, { recursive: true });

    const preferencesService = PreferencesService.createFromDirectory(dir);
    const accountManager = AccountManager.createFromDirectory(dir);
    const projectFileService = new ProjectFileService();
    const projectGitService = new ProjectGitService(projectFileService);
    const projectWorkspaceService = ProjectWorkspaceService.createFromDirectory(
      dir,
      projectGitService,
    );
    const projectA = await projectWorkspaceService.add({ rootPath: repoA, name: 'RepoA' });
    const projectB = await projectWorkspaceService.add({ rootPath: repoB, name: 'RepoB' });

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
                args: [
                  '-e',
                  'process.stdout.write(JSON.stringify({type:"thread.started",thread_id:"t"})+"\\n"+JSON.stringify({type:"item.completed",item:{id:"m1",type:"agent_message",text:"Done"}})+"\\n"+JSON.stringify({type:"turn.completed",usage:{input_tokens:1,output_tokens:1}})+"\\n");',
                ],
              }),
            }
          : null,
      list: () => [],
    } as unknown as ProviderRegistry;

    const makeSlot = (projectId: string): AgentEnvironmentSlot => ({
      id: `${projectId}::codex`,
      projectId,
      providerId: 'codex',
      displayName: 'Codex CLI',
      defaultRoleLabel: 'Researcher',
      workingDirectory: projectId === projectA.id ? repoA : repoB,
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
      ensureProjectEnvironments: async (p: { id: string }) => [makeSlot(p.id)],
      list: () => [],
      releaseProject: () => {},
      handleTerminalExit: () => {},
      disposeAll: () => {},
    } as unknown as AgentEnvironmentManager;

    const agentActivityService = new AgentActivityService(undefined, 0);
    const chatSessionService = new ChatSessionService({
      storageDir: dir,
      projectWorkspaceService,
      agentEnvironmentManager,
      agentActivityService,
    });

    const runtime = createOrchestrationRuntime({
      storageDir: dir,
      preferencesService,
      accountManager,
      providerRegistry,
      agentEnvironmentManager,
      projectWorkspaceService,
      projectFileService,
      projectGitService,
      agentActivityService,
      workflowThrottleMs: 0,
      executionBatchMs: 0,
    });

    await runtime.initialize();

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

    return { runtime, projectA, projectB, chatSessionService, invoke };
  }

  it('validates strict Zod payloads, enforces project ownership, and integrates chat references and routing previews', async () => {
    const { runtime, projectA, projectB, chatSessionService, invoke } = await setup();

    // Invalid UUID and strict unknown keys are rejected
    const badList = await invoke(IPC_CHANNELS.ORCHESTRATION_LIST_WORKFLOWS, 'not-a-uuid');
    expect(badList.ok).toBe(false);
    if (!badList.ok) {
      expect(badList.error.code).toBe('INVALID_IPC_PAYLOAD');
    }

    const badDraft = await invoke(IPC_CHANNELS.ORCHESTRATION_GENERATE_DRAFT, {
      projectId: projectA.id,
      objective: 'Test',
      unexpectedField: 123,
    });
    expect(badDraft.ok).toBe(false);
    if (!badDraft.ok) {
      expect(badDraft.error.code).toBe('INVALID_IPC_PAYLOAD');
    }

    // Create manual draft with chat reference
    const created = await invoke<WorkflowRecord>(IPC_CHANNELS.ORCHESTRATION_CREATE_MANUAL_DRAFT, {
      projectId: projectA.id,
      title: 'Manual IPC Workflow',
      objective: 'Inspect codebase and report findings',
      recordInChat: true,
      tasks: [
        {
          id: 't1',
          title: 'Read files',
          description: 'Inspect',
          roleId: 'researcher',
          priority: 'medium',
          dependencies: [],
          acceptanceCriteria: ['Summary returned'],
          writeAccessRequired: false,
        },
        {
          id: 't2',
          title: 'Edit file',
          description: 'Modify',
          roleId: 'developer',
          priority: 'medium',
          dependencies: ['t1'],
          acceptanceCriteria: ['File updated'],
          writeAccessRequired: true,
        },
      ],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const wf = created.data;

    // Chat thread stores only workflowId reference
    const thread = await chatSessionService.getThread(projectA.id);
    expect(thread.messages.some((m) => m.workflowId === wf.id)).toBe(true);

    // Cross-project ownership enforcement: projectB cannot read/approve/start/discard projectA's workflow
    for (const [channel, payload] of [
      [IPC_CHANNELS.ORCHESTRATION_GET_WORKFLOW, { projectId: projectB.id, workflowId: wf.id }],
      [IPC_CHANNELS.ORCHESTRATION_PREVIEW_ROUTING, { projectId: projectB.id, workflowId: wf.id }],
      [IPC_CHANNELS.ORCHESTRATION_APPROVE_WORKFLOW, { projectId: projectB.id, workflowId: wf.id }],
      [IPC_CHANNELS.ORCHESTRATION_START_WORKFLOW, { projectId: projectB.id, workflowId: wf.id }],
      [IPC_CHANNELS.ORCHESTRATION_DISCARD_DRAFT, { projectId: projectB.id, workflowId: wf.id }],
    ] as const) {
      const denied = await invoke(channel, payload);
      expect(denied.ok).toBe(false);
    }

    // Routing preview returns deterministic decisions
    const preview = await invoke<WorkflowRoutingPreview>(
      IPC_CHANNELS.ORCHESTRATION_PREVIEW_ROUTING,
      { projectId: projectA.id, workflowId: wf.id },
    );
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.data.tasks).toHaveLength(2);
      expect(preview.data.tasks[0]!.routed).toBe(true);
      expect(preview.data.tasks[0]!.providerId).toBe('codex');
    }

    // Conflicting write approval options are rejected
    const conflictApprove = await invoke(IPC_CHANNELS.ORCHESTRATION_APPROVE_WORKFLOW, {
      projectId: projectA.id,
      workflowId: wf.id,
      approveAllWriteTasks: true,
      allowWriteActions: false,
    });
    expect(conflictApprove.ok).toBe(false);

    // Approve read-only + explicit write task t2, start, and settle/cancel cleanly
    const approved = await invoke<WorkflowRecord>(IPC_CHANNELS.ORCHESTRATION_APPROVE_WORKFLOW, {
      projectId: projectA.id,
      workflowId: wf.id,
      allowWriteActions: true,
      approveWriteTaskIds: ['t2'],
    });
    expect(approved.ok).toBe(true);

    const started = await invoke<WorkflowRecord>(IPC_CHANNELS.ORCHESTRATION_START_WORKFLOW, {
      projectId: projectA.id,
      workflowId: wf.id,
    });
    expect(started.ok).toBe(true);

    // Cannot discard a non-draft/running workflow
    const discardRunning = await invoke(IPC_CHANNELS.ORCHESTRATION_DISCARD_DRAFT, {
      projectId: projectA.id,
      workflowId: wf.id,
    });
    expect(discardRunning.ok).toBe(false);

    const cancelled = await invoke<WorkflowRecord>(IPC_CHANNELS.ORCHESTRATION_CANCEL_WORKFLOW, {
      projectId: projectA.id,
      workflowId: wf.id,
      reason: 'Stop test',
    });
    expect(cancelled.ok).toBe(true);

    // Discard works on a fresh draft workflow
    const draft2 = await invoke<WorkflowRecord>(IPC_CHANNELS.ORCHESTRATION_CREATE_MANUAL_DRAFT, {
      projectId: projectA.id,
      title: 'Discardable Draft',
      objective: 'Discard me',
      tasks: [
        {
          id: 'd1',
          title: 'Read',
          description: 'Read',
          roleId: 'researcher',
          priority: 'low',
          dependencies: [],
          acceptanceCriteria: ['Done'],
          writeAccessRequired: false,
        },
      ],
    });
    expect(draft2.ok).toBe(true);
    if (draft2.ok) {
      const discarded = await invoke<void>(IPC_CHANNELS.ORCHESTRATION_DISCARD_DRAFT, {
        projectId: projectA.id,
        workflowId: draft2.data.id,
      });
      expect(discarded.ok).toBe(true);
    }

    const roles = await invoke<Array<{ id: string }>>(IPC_CHANNELS.ORCHESTRATION_LIST_ROLES);
    expect(roles.ok).toBe(true);
    if (roles.ok) {
      expect(roles.data.length).toBeGreaterThanOrEqual(6);
    }

    const recovery = await invoke(IPC_CHANNELS.ORCHESTRATION_GET_RECOVERY_SUMMARY);
    expect(recovery.ok).toBe(true);

    await runtime.disposeAsync(250);
  });

  it('exposes coordinator and orchestration namespaces on preload API without leaking credentials or Node primitives', async () => {
    const api = createAgentMultiplexerApi();
    expect(api.coordinator).toBeDefined();
    expect(api.orchestration).toBeDefined();

    const secret = 'sk-ant-api03-preloadsecret123456';
    await api.coordinator!.setApiKey({
      apiKey: secret,
      persistence: 'session_memory',
    });
    await api.orchestration!.listWorkflows(crypto.randomUUID());
    const unsub = api.orchestration!.onWorkflowUpdated(() => {});
    unsub();

    expect(ipcInvokeCalls.some((c) => c.channel === IPC_CHANNELS.COORDINATOR_SET_API_KEY)).toBe(
      true,
    );
    expect(ipcInvokeCalls.some((c) => c.channel === IPC_CHANNELS.ORCHESTRATION_LIST_WORKFLOWS)).toBe(
      true,
    );
    expect(ipcOnCalls).toContain(IPC_CHANNELS.ORCHESTRATION_WORKFLOW_UPDATED);
    expect((api as unknown as Record<string, unknown>).ipcRenderer).toBeUndefined();
  });
});
