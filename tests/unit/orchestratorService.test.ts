import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentEnvironmentSlot, GeneratedPlanTaskInput } from '@shared/types';
import * as executableResolver from '@main/platform/executableResolver';
import { AccountManager } from '@main/services/agent/accountManager';
import type { AgentEnvironmentManager } from '@main/services/agent/agentEnvironmentManager';
import { ProviderRegistry } from '@main/services/agent/providerRegistry';
import {
  ExecutionManager,
  type HeadlessChildProcess,
  type HeadlessSpawnFn,
} from '@main/services/orchestration/executionManager';
import {
  OrchestratorService,
  type TaskDispatchContext,
  type TaskDispatchOutcome,
  type TaskDispatcher,
} from '@main/services/orchestration/orchestratorService';
import { RoleRegistry } from '@main/services/orchestration/roleRegistry';
import { TaskRouter } from '@main/services/orchestration/taskRouter';
import { WorkflowManager } from '@main/services/orchestration/workflowManager';
import { ProjectFileService } from '@main/services/project/projectFileService';
import { ProjectGitService } from '@main/services/project/projectGitService';
import { ProjectWorkspaceService } from '@main/services/project/projectWorkspaceService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-orch-'));
  tempDirs.push(dir);
  return dir;
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

async function createTestHarness(options?: {
  slotsOverride?: (projectId: string, repoDir: string) => AgentEnvironmentSlot[];
  dispatcher?: TaskDispatcher;
  onWorkflowSettled?: (workflow: import('@shared/types').WorkflowRecord) => void;
}) {
  const dir = await makeTempDir();
  const repoDir = path.join(dir, 'repo');
  await fs.mkdir(repoDir, { recursive: true });
  await fs.writeFile(path.join(repoDir, 'package.json'), '{"name":"repo"}\n', 'utf8');

  const fileService = new ProjectFileService();
  const gitService = new ProjectGitService(fileService);
  const workspaceService = ProjectWorkspaceService.createFromDirectory(dir, gitService);
  const project = await workspaceService.add({ rootPath: repoDir, name: 'TestRepo' });

  const defaultSlots: AgentEnvironmentSlot[] = [
    {
      id: `${project.id}::antigravity`,
      projectId: project.id,
      providerId: 'antigravity',
      displayName: 'Antigravity',
      defaultRoleLabel: 'Builder',
      workingDirectory: repoDir,
      terminalId: null,
      version: '1.5.27',
      executablePath: '/opt/homebrew/bin/agy',
      installState: 'installed',
      authState: 'authenticated',
      authMethod: 'unknown',
      authCheckedAt: new Date().toISOString(),
      terminalState: 'not_created',
      executionState: 'idle',
      modelVerificationState: 'unverified',
      readiness: { authRequirement: 'required', launchEligible: true },
      diagnosticWarning: null,
      detail: 'Authenticated',
      updatedAt: new Date().toISOString(),
    },
    {
      id: `${project.id}::codex`,
      projectId: project.id,
      providerId: 'codex',
      displayName: 'Codex CLI',
      defaultRoleLabel: 'Researcher',
      workingDirectory: repoDir,
      terminalId: null,
      version: '0.174.0',
      executablePath: '/opt/homebrew/bin/codex',
      installState: 'installed',
      authState: 'authenticated',
      authMethod: 'chatgpt',
      authCheckedAt: new Date().toISOString(),
      terminalState: 'not_created',
      executionState: 'idle',
      modelVerificationState: 'unverified',
      readiness: { authRequirement: 'required', launchEligible: true },
      diagnosticWarning: null,
      detail: 'Logged in using ChatGPT',
      updatedAt: new Date().toISOString(),
    },
    {
      id: `${project.id}::opencode`,
      projectId: project.id,
      providerId: 'opencode',
      displayName: 'OpenCode',
      defaultRoleLabel: 'Review & Docs',
      workingDirectory: repoDir,
      terminalId: null,
      version: '2.4.5',
      executablePath: '/opt/homebrew/bin/opencode',
      installState: 'installed',
      authState: 'unknown',
      authMethod: 'unknown',
      authCheckedAt: new Date().toISOString(),
      terminalState: 'not_created',
      executionState: 'idle',
      modelVerificationState: 'unverified',
      readiness: { authRequirement: 'optional', launchEligible: true },
      diagnosticWarning: null,
      detail: 'Ready',
      updatedAt: new Date().toISOString(),
    },
  ];

  const slots = options?.slotsOverride ? options.slotsOverride(project.id, repoDir) : defaultSlots;
  const fakeEnvManager = {
    ensureProjectEnvironments: vi.fn(async () => slots),
  } as unknown as AgentEnvironmentManager;

  const roleRegistry = new RoleRegistry();
  const workflowManager = new WorkflowManager({ storageDir: dir, roleRegistry });
  const taskRouter = new TaskRouter();
  const providerRegistry = ProviderRegistry.createDefault();

  const orchestrator = new OrchestratorService({
    workflowManager,
    roleRegistry,
    taskRouter,
    projectWorkspaceService: workspaceService,
    agentEnvironmentManager: fakeEnvManager,
    providerRegistry,
    dispatcher: options?.dispatcher,
    onWorkflowSettled: options?.onWorkflowSettled,
  });

  return {
    dir,
    project,
    workflowManager,
    roleRegistry,
    orchestrator,
    workspaceService,
    fakeEnvManager,
    defaultSlots,
  };
}

function makeTask(
  id: string,
  overrides: Partial<GeneratedPlanTaskInput> = {},
): GeneratedPlanTaskInput {
  return {
    id,
    title: `Task ${id}`,
    description: `Execute ${id}`,
    roleId: 'researcher',
    priority: 'medium',
    dependencies: [],
    acceptanceCriteria: ['Done'],
    writeAccessRequired: false,
    ...overrides,
  };
}

describe('OrchestratorService', () => {
  it('refuses starting an unapproved workflow', async () => {
    const { project, workflowManager, orchestrator } = await createTestHarness({
      dispatcher: { dispatch: async () => ({ status: 'completed' }) },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Unapproved',
      objective: 'Test approval gate',
      tasks: [makeTask('t1')],
    });

    await expect(orchestrator.startWorkflow(wf.id)).rejects.toThrow(/approval/i);
  });

  it('executes a multi-task DAG in topological order and generates a completion report', async () => {
    const order: string[] = [];
    const { project, workflowManager, orchestrator } = await createTestHarness({
      dispatcher: {
        dispatch: async (ctx) => {
          order.push(ctx.task.id);
          return { status: 'completed' };
        },
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'DAG Order',
      objective: 'Research -> Build -> Review',
      tasks: [
        makeTask('t-review', {
          roleId: 'reviewer',
          dependencies: ['t-build'],
        }),
        makeTask('t-research', {
          roleId: 'researcher',
          dependencies: [],
        }),
        makeTask('t-build', {
          roleId: 'developer',
          dependencies: ['t-research'],
          writeAccessRequired: true,
        }),
      ],
    });

    await workflowManager.approveWorkflow(wf.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });
    await orchestrator.startWorkflow(wf.id);
    const done = await orchestrator.waitForWorkflowCompletion(wf.id);

    expect(order).toEqual(['t-research', 't-build', 't-review']);
    expect(done.status).toBe('completed');
    expect(done.finalReport?.outcome).toBe('completed');
    expect(done.finalReport?.completedTaskIds).toEqual(['t-review', 't-research', 't-build']);
  });

  it('runs independent read-only tasks in parallel up to maxConcurrency', async () => {
    let active = 0;
    let maxObserved = 0;
    const gates = new Map<string, ReturnType<typeof createDeferred<TaskDispatchOutcome>>>();
    gates.set('r1', createDeferred());
    gates.set('r2', createDeferred());
    gates.set('r3', createDeferred());

    const { project, workflowManager, orchestrator } = await createTestHarness({
      dispatcher: {
        dispatch: async (ctx) => {
          active += 1;
          maxObserved = Math.max(maxObserved, active);
          const res = await gates.get(ctx.task.id)!.promise;
          active -= 1;
          return res;
        },
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Parallel Read',
      objective: 'Run read-only tasks in parallel',
      executionSettings: { maxConcurrency: 2 },
      tasks: [makeTask('r1'), makeTask('r2'), makeTask('r3')],
    });

    await workflowManager.approveWorkflow(wf.id);
    await orchestrator.startWorkflow(wf.id);

    // r1 and r2 should both be running concurrently; r3 queued until one finishes
    await vi.waitFor(() => expect(active).toBe(2));
    expect(maxObserved).toBe(2);

    gates.get('r1')!.resolve({ status: 'completed' });
    await vi.waitFor(() => expect(active).toBeGreaterThanOrEqual(1));
    gates.get('r2')!.resolve({ status: 'completed' });
    gates.get('r3')!.resolve({ status: 'completed' });

    const done = await orchestrator.waitForWorkflowCompletion(wf.id);
    expect(done.status).toBe('completed');
    expect(maxObserved).toBe(2);
  });

  it('enforces max 1 concurrent write task per project within a workflow and across workflows', async () => {
    let activeWrites = 0;
    let maxActiveWrites = 0;
    const w1 = createDeferred<TaskDispatchOutcome>();
    const w2 = createDeferred<TaskDispatchOutcome>();
    const r1 = createDeferred<TaskDispatchOutcome>();
    const gates = new Map<string, ReturnType<typeof createDeferred<TaskDispatchOutcome>>>([
      ['w1', w1],
      ['w2', w2],
      ['r1', r1],
    ]);

    const { project, workflowManager, orchestrator } = await createTestHarness({
      dispatcher: {
        dispatch: async (ctx) => {
          if (ctx.task.writeAccessRequired) {
            activeWrites += 1;
            maxActiveWrites = Math.max(maxActiveWrites, activeWrites);
          }
          try {
            return await gates.get(ctx.task.id)!.promise;
          } finally {
            if (ctx.task.writeAccessRequired) {
              activeWrites -= 1;
            }
          }
        },
      },
    });

    const wfA = await workflowManager.createManual({
      projectId: project.id,
      title: 'Workflow A',
      objective: 'Write 1 + Read 1',
      executionSettings: { maxConcurrency: 3 },
      tasks: [
        makeTask('w1', { roleId: 'developer', writeAccessRequired: true }),
        makeTask('r1', { roleId: 'researcher', writeAccessRequired: false }),
      ],
    });
    const wfB = await workflowManager.createManual({
      projectId: project.id,
      title: 'Workflow B',
      objective: 'Write 2 on same project',
      executionSettings: { maxConcurrency: 2 },
      tasks: [makeTask('w2', { roleId: 'developer', writeAccessRequired: true })],
    });

    await workflowManager.approveWorkflow(wfA.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });
    await workflowManager.approveWorkflow(wfB.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });

    await orchestrator.startWorkflow(wfA.id);
    await orchestrator.startWorkflow(wfB.id);

    // w1 and r1 run concurrently, while w2 on the same project must wait for w1
    await vi.waitFor(() => expect(activeWrites).toBe(1));
    expect(maxActiveWrites).toBe(1);

    r1.resolve({ status: 'completed' });
    w1.resolve({ status: 'completed' });

    await vi.waitFor(() => expect(maxActiveWrites).toBe(1));
    w2.resolve({ status: 'completed' });

    const [doneA, doneB] = await Promise.all([
      orchestrator.waitForWorkflowCompletion(wfA.id),
      orchestrator.waitForWorkflowCompletion(wfB.id),
    ]);
    expect(doneA.status).toBe('completed');
    expect(doneB.status).toBe('completed');
    expect(maxActiveWrites).toBe(1);
  });

  it('gates dependent write tasks on explicit approval and prevents duplicate dispatch', async () => {
    const dispatched: string[] = [];
    const { project, workflowManager, orchestrator } = await createTestHarness({
      dispatcher: {
        dispatch: async (ctx) => {
          dispatched.push(ctx.task.id);
          return { status: 'completed' };
        },
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Write Approval Gate',
      objective: 'Pause before write task until approved',
      tasks: [
        makeTask('t-read', { roleId: 'researcher', writeAccessRequired: false }),
        makeTask('t-write', {
          roleId: 'developer',
          dependencies: ['t-read'],
          writeAccessRequired: true,
        }),
      ],
    });

    await workflowManager.approveWorkflow(wf.id, { allowWriteActions: false });
    const idlePromise = orchestrator.waitForWorkflowIdle(wf.id);
    await orchestrator.startWorkflow(wf.id);
    // Repeated startWorkflow while running must not duplicate-dispatch
    await orchestrator.startWorkflow(wf.id);

    const idleWf = await idlePromise;
    expect(dispatched).toEqual(['t-read']);
    expect(idleWf.status).toBe('running');
    expect(idleWf.tasks[1]?.status).toBe('awaiting_approval');

    await orchestrator.approveAndContinueTask(wf.id, 't-write');
    const done = await orchestrator.waitForWorkflowCompletion(wf.id);
    expect(dispatched).toEqual(['t-read', 't-write']);
    expect(done.status).toBe('completed');
  });

  it('propagates upstream failure to blocked dependents and handles cancellation (including mid-evaluation)', async () => {
    const { project, workflowManager, orchestrator } = await createTestHarness({
      dispatcher: {
        dispatch: async (ctx) => {
          if (ctx.task.id === 't1') {
            return { status: 'failed', error: 'Test failure' };
          }
          return { status: 'completed' };
        },
      },
    });

    const wfFail = await workflowManager.createManual({
      projectId: project.id,
      title: 'Failure Propagation',
      objective: 'Block downstream task when upstream fails',
      tasks: [
        makeTask('t1'),
        makeTask('t2', { dependencies: ['t1'] }),
      ],
    });
    await workflowManager.approveWorkflow(wfFail.id);
    await orchestrator.startWorkflow(wfFail.id);
    const failedWf = await orchestrator.waitForWorkflowCompletion(wfFail.id);
    expect(failedWf.status).toBe('failed');
    expect(failedWf.tasks[1]?.status).toBe('blocked');
    expect(failedWf.finalReport?.blockedTaskIds).toEqual(['t2']);

    // Mid-evaluation cancellation exercises evaluating -> cancelled
    const evalStarted = createDeferred<void>();
    const evalGate = createDeferred<{ verdict: 'completed' }>();
    const evalOrch = await createTestHarness({
      dispatcher: { dispatch: async () => ({ status: 'completed' }) },
    });
    evalOrch.orchestrator.setEvaluator({
      evaluate: async () => {
        evalStarted.resolve();
        return evalGate.promise;
      },
    });

    const wfCancel = await evalOrch.workflowManager.createManual({
      projectId: evalOrch.project.id,
      title: 'Cancel During Evaluation',
      objective: 'Test evaluating -> cancelled transition',
      tasks: [makeTask('t-eval')],
    });
    await evalOrch.workflowManager.approveWorkflow(wfCancel.id);
    await evalOrch.orchestrator.startWorkflow(wfCancel.id);
    await evalStarted.promise;

    const cancelled = await evalOrch.orchestrator.cancelWorkflow(wfCancel.id, 'User stopped');
    evalGate.resolve({ verdict: 'completed' });
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.tasks[0]?.status).toBe('cancelled');
  });

  it('enforces task timeouts, pause/resume, and blocks unroutable tasks when no provider is eligible', async () => {
    vi.useFakeTimers();
    const { project, workflowManager, orchestrator } = await createTestHarness({
      dispatcher: {
        dispatch: (ctx) =>
          new Promise((_, reject) => {
            ctx.signal.addEventListener('abort', () => {
              reject(new Error('Aborted due to timeout'));
            });
          }),
      },
    });

    const wfTimeout = await workflowManager.createManual({
      projectId: project.id,
      title: 'Timeout Test',
      objective: 'Verify bounded timeout',
      executionSettings: { defaultTimeoutMs: 10000 },
      tasks: [makeTask('t-slow')],
    });
    await workflowManager.approveWorkflow(wfTimeout.id);
    await orchestrator.startWorkflow(wfTimeout.id);
    await vi.advanceTimersByTimeAsync(10050);
    const timedOutWf = await orchestrator.waitForWorkflowCompletion(wfTimeout.id);
    expect(timedOutWf.status).toBe('failed');
    expect(timedOutWf.tasks[0]?.status).toBe('failed');
    expect(timedOutWf.tasks[0]?.error).toMatch(/timed out/i);

    vi.useRealTimers();

    // Pause & resume
    const gate = createDeferred<TaskDispatchOutcome>();
    const pr = await createTestHarness({
      dispatcher: {
        dispatch: async (ctx) => (ctx.task.id === 'p1' ? gate.promise : { status: 'completed' }),
      },
    });
    const wfPause = await pr.workflowManager.createManual({
      projectId: pr.project.id,
      title: 'Pause Resume',
      objective: 'Pause before p2 starts',
      tasks: [makeTask('p1'), makeTask('p2', { dependencies: ['p1'] })],
    });
    await pr.workflowManager.approveWorkflow(wfPause.id);
    await pr.orchestrator.startWorkflow(wfPause.id);
    await pr.orchestrator.pauseWorkflow(wfPause.id);
    gate.resolve({ status: 'completed' });

    await vi.waitFor(async () => {
      const mid = await pr.workflowManager.getOrThrow(wfPause.id);
      expect(mid.tasks[0]?.status).toBe('completed');
    });
    const midPaused = await pr.workflowManager.getOrThrow(wfPause.id);
    expect(midPaused.status).toBe('paused');
    expect(midPaused.tasks[1]?.status).toBe('pending');

    await pr.orchestrator.resumeWorkflow(wfPause.id);
    const resumedDone = await pr.orchestrator.waitForWorkflowCompletion(wfPause.id);
    expect(resumedDone.status).toBe('completed');

    // Unroutable tasks (all providers missing/unauthenticated) -> blocked
    const unroutableDispatch = vi.fn(async () => ({ status: 'completed' as const }));
    const blockedHarness = await createTestHarness({
      slotsOverride: (pid, repoDir) => [
        {
          id: `${pid}::codex`,
          projectId: pid,
          providerId: 'codex',
          displayName: 'Codex CLI',
          defaultRoleLabel: 'Researcher',
          workingDirectory: repoDir,
          terminalId: null,
          version: null,
          executablePath: null,
          installState: 'missing',
          authState: 'unknown',
          authMethod: null,
          authCheckedAt: null,
          terminalState: 'not_created',
          executionState: 'idle',
          modelVerificationState: 'unverified',
          readiness: { authRequirement: 'required', launchEligible: false },
          diagnosticWarning: null,
          detail: 'Missing',
          updatedAt: new Date().toISOString(),
        },
      ],
      dispatcher: { dispatch: unroutableDispatch },
    });
    const wfBlocked = await blockedHarness.workflowManager.createManual({
      projectId: blockedHarness.project.id,
      title: 'Unroutable',
      objective: 'Block honestly',
      tasks: [makeTask('b1')],
    });
    await blockedHarness.workflowManager.approveWorkflow(wfBlocked.id);
    await blockedHarness.orchestrator.startWorkflow(wfBlocked.id);
    const blockedDone = await blockedHarness.orchestrator.waitForWorkflowCompletion(wfBlocked.id);
    expect(unroutableDispatch).not.toHaveBeenCalled();
    expect(blockedDone.status).toBe('failed');
    expect(blockedDone.tasks[0]?.status).toBe('blocked');
  });

  // --- Hardening Regression Tests ---

  it('Fix A: wakes waiting sibling workflow on same project when write reservation is released early without disrupting other projects', async () => {
    const dispatched: string[] = [];
    const { dir, project, workflowManager, orchestrator, workspaceService, fakeEnvManager, defaultSlots } =
      await createTestHarness({
        dispatcher: {
          dispatch: async (ctx) => {
            dispatched.push(`${ctx.workflow.title}:${ctx.task.id}`);
            return { status: 'completed' };
          },
        },
      });

    // Create a second independent project to verify cross-project isolation
    const otherRepoDir = path.join(dir, 'other-repo');
    await fs.mkdir(otherRepoDir, { recursive: true });
    await fs.writeFile(path.join(otherRepoDir, 'package.json'), '{"name":"other"}\n', 'utf8');
    const otherProject = await workspaceService.add({ rootPath: otherRepoDir, name: 'OtherRepo' });

    const envGate = createDeferred<AgentEnvironmentSlot[]>();
    let envCalls = 0;
    (fakeEnvManager.ensureProjectEnvironments as ReturnType<typeof vi.fn>).mockImplementation(
      async (proj: { id: string }) => {
        envCalls += 1;
        if (proj.id === project.id && envCalls === 1) {
          return envGate.promise;
        }
        return defaultSlots;
      },
    );

    const wfA = await workflowManager.createManual({
      projectId: project.id,
      title: 'WF-A',
      objective: 'Write task fails environment setup',
      tasks: [makeTask('wA', { roleId: 'developer', writeAccessRequired: true })],
    });
    const wfB = await workflowManager.createManual({
      projectId: project.id,
      title: 'WF-B',
      objective: 'Waiting write task on same project',
      tasks: [makeTask('wB', { roleId: 'developer', writeAccessRequired: true })],
    });
    const wfOther = await workflowManager.createManual({
      projectId: otherProject.id,
      title: 'WF-Other',
      objective: 'Write task on different project',
      tasks: [makeTask('wOther', { roleId: 'developer', writeAccessRequired: true })],
    });

    await workflowManager.approveWorkflow(wfA.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });
    await workflowManager.approveWorkflow(wfB.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });
    await workflowManager.approveWorkflow(wfOther.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });

    // Start WF-A (acquires project write lock synchronously, then awaits envGate)
    const startA = orchestrator.startWorkflow(wfA.id);
    await vi.waitFor(() => expect(envCalls).toBe(1));

    // Start WF-B on same project (must queue behind WF-A's write reservation)
    await orchestrator.startWorkflow(wfB.id);
    // Start WF-Other on different project (must run immediately without waiting for WF-A)
    await orchestrator.startWorkflow(wfOther.id);
    const doneOther = await orchestrator.waitForWorkflowCompletion(wfOther.id);
    expect(doneOther.status).toBe('completed');
    expect(dispatched).toEqual(['WF-Other:wOther']);

    // Now fail WF-A's environment setup -> early lock release must wake WF-B
    envGate.reject(new Error('Simulated environment failure'));
    await startA;

    const [doneA, doneB] = await Promise.all([
      orchestrator.waitForWorkflowCompletion(wfA.id),
      orchestrator.waitForWorkflowCompletion(wfB.id),
    ]);
    expect(doneA.status).toBe('failed');
    expect(doneB.status).toBe('completed');
    expect(dispatched).toEqual(['WF-Other:wOther', 'WF-B:wB']);

    // Also verify early release when task becomes unroutable after acquiring write lock
    const unroutableEnvGate = createDeferred<AgentEnvironmentSlot[]>();
    let phase2Calls = 0;
    (fakeEnvManager.ensureProjectEnvironments as ReturnType<typeof vi.fn>).mockImplementation(
      async () => {
        phase2Calls += 1;
        if (phase2Calls === 1) {
          return unroutableEnvGate.promise;
        }
        return defaultSlots;
      },
    );

    const wfUnroutable = await workflowManager.createManual({
      projectId: project.id,
      title: 'WF-Unroutable',
      objective: 'Early release on unroutable',
      tasks: [makeTask('wU', { roleId: 'developer', writeAccessRequired: true })],
    });
    const wfWaiting = await workflowManager.createManual({
      projectId: project.id,
      title: 'WF-Waiting',
      objective: 'Woken after unroutable release',
      tasks: [makeTask('wWait', { roleId: 'developer', writeAccessRequired: true })],
    });
    await workflowManager.approveWorkflow(wfUnroutable.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });
    await workflowManager.approveWorkflow(wfWaiting.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });

    const startU = orchestrator.startWorkflow(wfUnroutable.id);
    await vi.waitFor(() => expect(phase2Calls).toBe(1));
    await orchestrator.startWorkflow(wfWaiting.id);

    unroutableEnvGate.resolve([]); // No providers -> unroutable
    await startU;

    const [doneU, doneWait] = await Promise.all([
      orchestrator.waitForWorkflowCompletion(wfUnroutable.id),
      orchestrator.waitForWorkflowCompletion(wfWaiting.id),
    ]);
    expect(doneU.status).toBe('failed');
    expect(doneU.tasks[0]?.status).toBe('blocked');
    expect(doneWait.status).toBe('completed');
    expect(dispatched).toContain('WF-Waiting:wWait');
  });

  it('Fix B: handles concurrent task completion during cancelWorkflow and idempotent start/resume/cancel', async () => {
    const t1Started = createDeferred<void>();
    const t1Gate = createDeferred<TaskDispatchOutcome>();
    const t2Started = createDeferred<void>();
    const t2Gate = createDeferred<TaskDispatchOutcome>();
    const settledEvents: string[] = [];

    const { project, workflowManager, orchestrator } = await createTestHarness({
      onWorkflowSettled: (wf) => settledEvents.push(`${wf.id}:${wf.status}`),
      dispatcher: {
        dispatch: async (ctx) => {
          if (ctx.task.id === 't1') {
            t1Started.resolve();
            return t1Gate.promise;
          }
          if (ctx.task.id === 't2') {
            t2Started.resolve();
            return t2Gate.promise;
          }
          return { status: 'completed' };
        },
      },
    });

    // 1. One task completes concurrently while another task is being cancelled
    const wfRace = await workflowManager.createManual({
      projectId: project.id,
      title: 'Cancel Race',
      objective: 'Complete t1 while cancelling t2',
      executionSettings: { maxConcurrency: 2 },
      tasks: [makeTask('t1'), makeTask('t2')],
    });
    await workflowManager.approveWorkflow(wfRace.id);
    await orchestrator.startWorkflow(wfRace.id);
    await Promise.all([t1Started.promise, t2Started.promise]);

    const completionWaiter = orchestrator.waitForWorkflowCompletion(wfRace.id);
    t1Gate.resolve({ status: 'completed' });
    await vi.waitFor(async () => {
      const mid = await workflowManager.getOrThrow(wfRace.id);
      expect(mid.tasks.find((t) => t.id === 't1')?.status).toBe('completed');
    });

    // 2. Concurrent cancelWorkflow() calls
    const [cancel1, cancel2] = await Promise.all([
      orchestrator.cancelWorkflow(wfRace.id, 'User aborted'),
      orchestrator.cancelWorkflow(wfRace.id, 'User aborted again'),
    ]);
    t2Gate.resolve({ status: 'cancelled' });

    const waited = await completionWaiter;
    expect(cancel1.status).toBe('cancelled');
    expect(cancel2.status).toBe('cancelled');
    expect(waited.status).toBe('cancelled');
    expect(cancel1.tasks.find((t) => t.id === 't1')?.status).toBe('completed');
    expect(cancel1.tasks.find((t) => t.id === 't2')?.status).toBe('cancelled');
    expect(cancel1.finalReport?.completedTaskIds).toEqual(['t1']);
    expect(settledEvents.filter((e) => e.startsWith(wfRace.id))).toHaveLength(1);

    // 3. Concurrent startWorkflow() calls -> single dispatch & single workflow_started event
    const dispatchCounts = new Map<string, number>();
    const startHarness = await createTestHarness({
      dispatcher: {
        dispatch: async (ctx) => {
          dispatchCounts.set(ctx.task.id, (dispatchCounts.get(ctx.task.id) ?? 0) + 1);
          return { status: 'completed' };
        },
      },
    });
    const wfStart = await startHarness.workflowManager.createManual({
      projectId: startHarness.project.id,
      title: 'Concurrent Start',
      objective: 'Idempotent startWorkflow',
      tasks: [makeTask('s1')],
    });
    await startHarness.workflowManager.approveWorkflow(wfStart.id);
    const [sRes1, sRes2] = await Promise.all([
      startHarness.orchestrator.startWorkflow(wfStart.id),
      startHarness.orchestrator.startWorkflow(wfStart.id),
    ]);
    const sDone = await startHarness.orchestrator.waitForWorkflowCompletion(wfStart.id);
    expect(sRes1.id).toBe(wfStart.id);
    expect(sRes2.id).toBe(wfStart.id);
    expect(sDone.status).toBe('completed');
    expect(dispatchCounts.get('s1')).toBe(1);
    expect(sDone.history.filter((e) => e.type === 'workflow_started')).toHaveLength(1);
    await expect(startHarness.orchestrator.startWorkflow(wfStart.id)).rejects.toThrow();

    // 4. Concurrent resumeWorkflow() calls -> single dispatch & single workflow_resumed event
    const p1Gate = createDeferred<TaskDispatchOutcome>();
    const resumeCounts = new Map<string, number>();
    const resumeHarness = await createTestHarness({
      dispatcher: {
        dispatch: async (ctx) => {
          resumeCounts.set(ctx.task.id, (resumeCounts.get(ctx.task.id) ?? 0) + 1);
          if (ctx.task.id === 'p1') return p1Gate.promise;
          return { status: 'completed' };
        },
      },
    });
    const wfResume = await resumeHarness.workflowManager.createManual({
      projectId: resumeHarness.project.id,
      title: 'Concurrent Resume',
      objective: 'Idempotent resumeWorkflow',
      tasks: [makeTask('p1'), makeTask('p2', { dependencies: ['p1'] })],
    });
    await resumeHarness.workflowManager.approveWorkflow(wfResume.id);
    await expect(resumeHarness.orchestrator.resumeWorkflow(wfResume.id)).rejects.toThrow();

    await resumeHarness.orchestrator.startWorkflow(wfResume.id);
    await resumeHarness.orchestrator.pauseWorkflow(wfResume.id);
    p1Gate.resolve({ status: 'completed' });
    await vi.waitFor(async () => {
      const mid = await resumeHarness.workflowManager.getOrThrow(wfResume.id);
      expect(mid.tasks[0]?.status).toBe('completed');
    });

    await Promise.all([
      resumeHarness.orchestrator.resumeWorkflow(wfResume.id),
      resumeHarness.orchestrator.resumeWorkflow(wfResume.id),
    ]);
    const rDone = await resumeHarness.orchestrator.waitForWorkflowCompletion(wfResume.id);
    expect(rDone.status).toBe('completed');
    expect(resumeCounts.get('p2')).toBe(1);
    expect(rDone.history.filter((e) => e.type === 'workflow_resumed')).toHaveLength(1);
    await expect(resumeHarness.orchestrator.resumeWorkflow(wfResume.id)).rejects.toThrow();

    // 5. Cancellation while dispatch setup is awaiting ensureProjectEnvironments()
    const setupEnvGate = createDeferred<AgentEnvironmentSlot[]>();
    const setupDispatch = vi.fn(async () => ({ status: 'completed' as const }));
    const setupHarness = await createTestHarness({ dispatcher: { dispatch: setupDispatch } });
    (setupHarness.fakeEnvManager.ensureProjectEnvironments as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => setupEnvGate.promise,
    );

    const wfSetupCancel = await setupHarness.workflowManager.createManual({
      projectId: setupHarness.project.id,
      title: 'Cancel During Setup',
      objective: 'Cancel while awaiting env setup',
      tasks: [makeTask('setup-w', { roleId: 'developer', writeAccessRequired: true })],
    });
    const wfSibling = await setupHarness.workflowManager.createManual({
      projectId: setupHarness.project.id,
      title: 'Sibling After Setup Cancel',
      objective: 'Verify write lock released on setup cancel',
      tasks: [makeTask('sib-w', { roleId: 'developer', writeAccessRequired: true })],
    });
    await setupHarness.workflowManager.approveWorkflow(wfSetupCancel.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });
    await setupHarness.workflowManager.approveWorkflow(wfSibling.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });

    const startSetup = setupHarness.orchestrator.startWorkflow(wfSetupCancel.id);
    await vi.waitFor(() =>
      expect(setupHarness.fakeEnvManager.ensureProjectEnvironments).toHaveBeenCalledTimes(1),
    );
    await setupHarness.orchestrator.startWorkflow(wfSibling.id);

    const cancelDuringSetup = setupHarness.orchestrator.cancelWorkflow(
      wfSetupCancel.id,
      'Cancelled during setup',
    );
    setupEnvGate.resolve(setupHarness.defaultSlots);
    const [cancelledSetup] = await Promise.all([cancelDuringSetup, startSetup]);

    expect(cancelledSetup.status).toBe('cancelled');
    expect(cancelledSetup.tasks[0]?.status).toBe('cancelled');
    const siblingDone = await setupHarness.orchestrator.waitForWorkflowCompletion(wfSibling.id);
    expect(siblingDone.status).toBe('completed');
    expect(setupDispatch).toHaveBeenCalledTimes(1);
  });

  it('Fix C: avoids infinite scheduler spin for revision_required, orphaned, and non-schedulable tasks while preserving normal completion', async () => {
    const { project, workflowManager, orchestrator } = await createTestHarness({
      dispatcher: { dispatch: async () => ({ status: 'completed' }) },
    });
    const getOrThrowSpy = vi.spyOn(workflowManager, 'getOrThrow');

    // 1. Downstream pending task with upstream revision_required task
    const wfRev = await workflowManager.createManual({
      projectId: project.id,
      title: 'Revision Required',
      objective: 'Stop cleanly on revision_required',
      tasks: [makeTask('rev-1'), makeTask('rev-2', { dependencies: ['rev-1'] })],
    });
    await workflowManager.approveWorkflow(wfRev.id);
    await workflowManager.transitionWorkflowStatus(wfRev.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wfRev.id, 'rev-1', 'ready');
    await workflowManager.transitionTaskStatus(wfRev.id, 'rev-1', 'assigned');
    await workflowManager.transitionTaskStatus(wfRev.id, 'rev-1', 'running');
    await workflowManager.transitionTaskStatus(wfRev.id, 'rev-1', 'evaluating');
    await workflowManager.transitionTaskStatus(wfRev.id, 'rev-1', 'revision_required');

    getOrThrowSpy.mockClear();
    const idleRev = orchestrator.waitForWorkflowIdle(wfRev.id);
    await orchestrator.scheduleWorkflow(wfRev.id);
    const settledIdleRev = await idleRev;
    expect(settledIdleRev.status).toBe('running');
    expect(settledIdleRev.tasks[1]?.status).toBe('pending');
    expect(getOrThrowSpy.mock.calls.length).toBeLessThanOrEqual(5);

    // 2. Orphaned assigned / running / evaluating tasks (no in-flight tracking)
    for (const orphanStatus of ['assigned', 'running', 'evaluating'] as const) {
      const wfOrphan = await workflowManager.createManual({
        projectId: project.id,
        title: `Orphan ${orphanStatus}`,
        objective: 'Stop cleanly on orphaned task',
        tasks: [makeTask('orph-1'), makeTask('orph-2', { dependencies: ['orph-1'] })],
      });
      await workflowManager.approveWorkflow(wfOrphan.id);
      await workflowManager.transitionWorkflowStatus(wfOrphan.id, 'running', 'Start');
      await workflowManager.transitionTaskStatus(wfOrphan.id, 'orph-1', 'ready');
      await workflowManager.transitionTaskStatus(wfOrphan.id, 'orph-1', 'assigned');
      if (orphanStatus === 'running' || orphanStatus === 'evaluating') {
        await workflowManager.transitionTaskStatus(wfOrphan.id, 'orph-1', 'running');
      }
      if (orphanStatus === 'evaluating') {
        await workflowManager.transitionTaskStatus(wfOrphan.id, 'orph-1', 'evaluating');
      }

      getOrThrowSpy.mockClear();
      const idleOrphan = orchestrator.waitForWorkflowIdle(wfOrphan.id);
      await orchestrator.scheduleWorkflow(wfOrphan.id);
      const afterOrphan = await idleOrphan;
      expect(afterOrphan.status).toBe('running');
      expect(afterOrphan.tasks[0]?.status).toBe(orphanStatus);
      expect(getOrThrowSpy.mock.calls.length).toBeLessThanOrEqual(5);
    }

    // 3. Workflow with no schedulable tasks (awaiting_approval / revision_required)
    const wfNoSched = await workflowManager.createManual({
      projectId: project.id,
      title: 'No Schedulable',
      objective: 'No-op tick exits cleanly',
      tasks: [makeTask('ns-1', { roleId: 'developer', writeAccessRequired: true })],
    });
    await workflowManager.approveWorkflow(wfNoSched.id, { allowWriteActions: false });
    await workflowManager.transitionWorkflowStatus(wfNoSched.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wfNoSched.id, 'ns-1', 'awaiting_approval');

    getOrThrowSpy.mockClear();
    await orchestrator.scheduleWorkflow(wfNoSched.id);
    expect(getOrThrowSpy.mock.calls.length).toBeLessThanOrEqual(5);

    // 4. Normal scheduling after genuine task completion event
    const wfNormal = await workflowManager.createManual({
      projectId: project.id,
      title: 'Normal Recovery After Revision',
      objective: 'Downstream runs once upstream completes',
      tasks: [makeTask('n1'), makeTask('n2', { dependencies: ['n1'] })],
    });
    await workflowManager.approveWorkflow(wfNormal.id);
    await orchestrator.startWorkflow(wfNormal.id);
    const doneNormal = await orchestrator.waitForWorkflowCompletion(wfNormal.id);
    expect(doneNormal.status).toBe('completed');
    expect(doneNormal.tasks.every((t) => t.status === 'completed')).toBe(true);
  });

  it('Fix D: enforces per-task write approval without contradiction or unapproved write dispatch', async () => {
    const dispatched: Array<{ id: string; writeAccessApproved: boolean }> = [];
    const { project, workflowManager, orchestrator } = await createTestHarness({
      dispatcher: {
        dispatch: async (ctx) => {
          dispatched.push({ id: ctx.task.id, writeAccessApproved: ctx.writeAccessApproved });
          return { status: 'completed' };
        },
      },
    });

    // Per-task approval for w1 while allowWriteActions: false; w2 remains gated
    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Selective Write Approval',
      objective: 'Run w1 immediately, gate w2 until approveAndContinueTask',
      tasks: [
        makeTask('w1', { roleId: 'developer', writeAccessRequired: true }),
        makeTask('w2', { roleId: 'developer', writeAccessRequired: true, dependencies: ['w1'] }),
      ],
    });

    await workflowManager.approveWorkflow(wf.id, {
      allowWriteActions: false,
      approveWriteTaskIds: ['w1'],
    });
    const idlePromise = orchestrator.waitForWorkflowIdle(wf.id);
    await orchestrator.startWorkflow(wf.id);
    const idleWf = await idlePromise;

    expect(dispatched).toEqual([{ id: 'w1', writeAccessApproved: true }]);
    expect(idleWf.tasks[1]?.status).toBe('awaiting_approval');

    await orchestrator.approveAndContinueTask(wf.id, 'w2');
    const done = await orchestrator.waitForWorkflowCompletion(wf.id);
    expect(done.status).toBe('completed');
    expect(dispatched).toEqual([
      { id: 'w1', writeAccessApproved: true },
      { id: 'w2', writeAccessApproved: true },
    ]);

    // allowWriteActions: true WITHOUT approveAllWriteTasks still gates unapproved write tasks
    const dispatched2: string[] = [];
    const h2 = await createTestHarness({
      dispatcher: {
        dispatch: async (ctx) => {
          dispatched2.push(ctx.task.id);
          return { status: 'completed' };
        },
      },
    });
    const wf2 = await h2.workflowManager.createManual({
      projectId: h2.project.id,
      title: 'No Bulk Write Bypass',
      objective: 'Verify allowWriteActions alone does not bypass per-task approval',
      tasks: [makeTask('w-gated', { roleId: 'developer', writeAccessRequired: true })],
    });
    await h2.workflowManager.approveWorkflow(wf2.id, { allowWriteActions: true });
    // Even if manually moved to ready, scheduler must demote to awaiting_approval and not dispatch
    await h2.workflowManager.transitionTaskStatus(wf2.id, 'w-gated', 'ready');

    const idle2 = h2.orchestrator.waitForWorkflowIdle(wf2.id);
    await h2.orchestrator.startWorkflow(wf2.id);
    const paused2 = await idle2;
    expect(dispatched2).toEqual([]);
    expect(paused2.tasks[0]?.status).toBe('awaiting_approval');
  });

  it('Fix E: waitForWorkflowCompletion handles registration race, terminal workflows, unknown IDs, and multiple waiters', async () => {
    const { project, workflowManager, orchestrator } = await createTestHarness({
      dispatcher: { dispatch: async () => ({ status: 'completed' }) },
    });

    // 1. Unknown workflow ID rejects cleanly without unhandled promise rejection
    await expect(orchestrator.waitForWorkflowCompletion('unknown-workflow-id')).rejects.toThrow(
      /not found/i,
    );

    // 2. Completion-registration race: workflow finishes while initial getOrThrow is in flight
    const wfRace = await workflowManager.createManual({
      projectId: project.id,
      title: 'Completion Waiter Race',
      objective: 'Verify pre-registered waiter catches completion during initial read',
      tasks: [makeTask('t1')],
    });
    await workflowManager.approveWorkflow(wfRace.id);
    await workflowManager.transitionWorkflowStatus(wfRace.id, 'running', 'Start');

    const staleRunningSnapshot = await workflowManager.getOrThrow(wfRace.id);
    const readGate = createDeferred<typeof staleRunningSnapshot>();
    const origGetOrThrow = workflowManager.getOrThrow.bind(workflowManager);
    const spy = vi.spyOn(workflowManager, 'getOrThrow').mockImplementationOnce(() => readGate.promise);

    const waiterPromise = orchestrator.waitForWorkflowCompletion(wfRace.id);
    spy.mockRestore();

    // Complete workflow while waiter's initial read is still pending
    await orchestrator.scheduleWorkflow(wfRace.id);
    await vi.waitFor(async () => {
      const completedSnapshot = await origGetOrThrow(wfRace.id);
      expect(completedSnapshot.status).toBe('completed');
    });

    // Now resolve the stale 'running' snapshot — waiter must already have resolved cleanly
    readGate.resolve(staleRunningSnapshot);
    const resolved = await waiterPromise;
    expect(resolved.status).toBe('completed');

    // 3. Already-terminal workflow resolves immediately
    const immediate = await orchestrator.waitForWorkflowCompletion(wfRace.id);
    expect(immediate.status).toBe('completed');

    // 4. Multiple concurrent waiters resolve exactly once on normal completion and cancellation
    const gate = createDeferred<TaskDispatchOutcome>();
    const h2 = await createTestHarness({
      dispatcher: { dispatch: async () => gate.promise },
    });
    const wfMulti = await h2.workflowManager.createManual({
      projectId: h2.project.id,
      title: 'Multi Waiter',
      objective: 'Resolve all waiters once',
      tasks: [makeTask('m1')],
    });
    await h2.workflowManager.approveWorkflow(wfMulti.id);
    await h2.orchestrator.startWorkflow(wfMulti.id);

    const w1 = h2.orchestrator.waitForWorkflowCompletion(wfMulti.id);
    const w2 = h2.orchestrator.waitForWorkflowCompletion(wfMulti.id);
    await h2.orchestrator.cancelWorkflow(wfMulti.id, 'Stop');
    gate.resolve({ status: 'cancelled' });

    const [r1, r2] = await Promise.all([w1, w2]);
    expect(r1.status).toBe('cancelled');
    expect(r2.status).toBe('cancelled');
  });

  it('Milestone 3: integrates AccountManager, TaskRouter, and ExecutionManager end-to-end across DAG, approvals, cancellation, and reports', async () => {
    const dir = await makeTempDir();
    const repoDir = path.join(dir, 'repo');
    await fs.mkdir(repoDir, { recursive: true });
    await fs.writeFile(path.join(repoDir, 'package.json'), '{"name":"repo"}\n', 'utf8');

    const fileService = new ProjectFileService();
    const gitService = new ProjectGitService(fileService);
    const workspaceService = ProjectWorkspaceService.createFromDirectory(dir, gitService);
    const project = await workspaceService.add({ rootPath: repoDir, name: 'ExecInteg' });

    vi.spyOn(executableResolver, 'resolveExecutable').mockImplementation(
      async (bin) => `/opt/homebrew/bin/${bin}`,
    );

    const accountManager = AccountManager.createFromDirectory(dir);
    const ocProfileDir = path.join(dir, 'oc-isolated');
    const ocAccount = await accountManager.add({
      providerId: 'opencode',
      label: 'OpenCode Isolated',
      authMode: 'cli-profile-dir',
      profilePath: ocProfileDir,
    });
    // Non-isolated Codex account must NOT be auto-selected by resolveAccountIdsByProvider
    await accountManager.add({
      providerId: 'codex',
      label: 'Codex Default',
      authMode: 'cli-managed',
    });

    const providerRegistry = ProviderRegistry.createDefault();
    const roleRegistry = new RoleRegistry();
    const workflowManager = new WorkflowManager({ storageDir: dir, roleRegistry });
    const taskRouter = new TaskRouter();

    const spawnRecords: Array<{
      cmd: string;
      args: readonly string[];
      envXdg?: string;
    }> = [];
    const activeMockChildren = new Map<string, EventEmitter & { stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; kill: () => boolean; pid: number }>();

    const spawnProcess: HeadlessSpawnFn = (cmd, args, opts) => {
      const emitter = new EventEmitter() as EventEmitter & {
        pid: number;
        stdin: PassThrough;
        stdout: PassThrough;
        stderr: PassThrough;
        kill: () => boolean;
      };
      emitter.pid = 55000 + spawnRecords.length;
      emitter.stdin = new PassThrough();
      emitter.stdout = new PassThrough();
      emitter.stderr = new PassThrough();
      emitter.kill = () => true;

      spawnRecords.push({
        cmd,
        args,
        envXdg: opts.env?.XDG_DATA_HOME,
      });

      if (args.some((a) => a.includes('HOLD_FOR_CANCEL'))) {
        activeMockChildren.set('cancel', emitter);
      } else {
        queueMicrotask(() => {
          if (cmd.endsWith('/opencode')) {
            emitter.stdout.write('{"type":"step_start","sessionID":"ses_integ"}\n');
            emitter.stdout.write('{"type":"text","sessionID":"ses_integ","part":{"type":"text","text":"Reviewed ok"}}\n');
            emitter.stdout.write('{"type":"step_finish","sessionID":"ses_integ","part":{"reason":"stop","tokens":{"input":10,"output":4}}}\n');
          } else {
            emitter.stdout.write('{"type":"thread.started","thread_id":"th_integ"}\n');
            emitter.stdout.write('{"type":"item.completed","item":{"type":"agent_message","text":"Codex step complete"}}\n');
            emitter.stdout.write('{"type":"turn.completed","usage":{"input_tokens":12,"output_tokens":3}}\n');
          }
          emitter.stdout.end();
          emitter.stderr.end();
          emitter.emit('close', 0, null);
        });
      }

      return emitter as unknown as HeadlessChildProcess;
    };

    const executionManager = new ExecutionManager({
      providerRegistry,
      accountManager,
      workflowManager,
      spawnProcess,
      processOps: { isAlive: () => false, terminateTree: async () => {} },
    });

    const slots: AgentEnvironmentSlot[] = [
      {
        id: `${project.id}::codex`,
        projectId: project.id,
        providerId: 'codex',
        displayName: 'Codex CLI',
        defaultRoleLabel: 'Researcher',
        workingDirectory: repoDir,
        terminalId: null,
        version: '0.175.0',
        executablePath: '/opt/homebrew/bin/codex',
        installState: 'installed',
        authState: 'authenticated',
        authMethod: 'chatgpt',
        authCheckedAt: new Date().toISOString(),
        terminalState: 'not_created',
        executionState: 'idle',
        modelVerificationState: 'unverified',
        readiness: { authRequirement: 'required', launchEligible: true },
        diagnosticWarning: null,
        detail: 'Ready',
        updatedAt: new Date().toISOString(),
      },
      {
        id: `${project.id}::opencode`,
        projectId: project.id,
        providerId: 'opencode',
        displayName: 'OpenCode',
        defaultRoleLabel: 'Review & Docs',
        workingDirectory: repoDir,
        terminalId: null,
        version: '2.4.5',
        executablePath: '/opt/homebrew/bin/opencode',
        installState: 'installed',
        authState: 'authenticated',
        authMethod: 'cli_managed',
        authCheckedAt: new Date().toISOString(),
        terminalState: 'not_created',
        executionState: 'idle',
        modelVerificationState: 'unverified',
        readiness: { authRequirement: 'optional', launchEligible: true },
        diagnosticWarning: null,
        detail: 'Ready',
        updatedAt: new Date().toISOString(),
      },
    ];

    const fakeEnvManager = {
      ensureProjectEnvironments: vi.fn(async () => slots),
    } as unknown as AgentEnvironmentManager;

    const orchestrator = new OrchestratorService({
      workflowManager,
      roleRegistry,
      taskRouter,
      projectWorkspaceService: workspaceService,
      agentEnvironmentManager: fakeEnvManager,
      providerRegistry,
      accountManager,
      dispatcher: executionManager,
    });

    // 1. Full DAG: t-read (codex cli-default) -> t-write (codex workspace-write, gated) -> t-review (opencode isolated XDG)
    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Milestone 3 DAG',
      objective: 'End-to-end headless execution',
      tasks: [
        makeTask('t-read', { roleId: 'researcher', recommendedProviderId: 'codex' }),
        makeTask('t-write', {
          roleId: 'developer',
          dependencies: ['t-read'],
          writeAccessRequired: true,
          recommendedProviderId: 'codex',
        }),
        makeTask('t-review', {
          roleId: 'reviewer',
          dependencies: ['t-write'],
          recommendedProviderId: 'opencode',
        }),
      ],
    });

    await workflowManager.approveWorkflow(wf.id, { allowWriteActions: false });
    const idlePromise = orchestrator.waitForWorkflowIdle(wf.id);
    await orchestrator.startWorkflow(wf.id);
    const idleWf = await idlePromise;

    expect(idleWf.tasks[0]?.status).toBe('completed');
    expect(idleWf.tasks[0]?.assignedAccountId).toBeNull();
    expect(idleWf.tasks[0]?.report?.summary).toBe('Codex step complete');
    expect(idleWf.tasks[1]?.status).toBe('awaiting_approval');

    await orchestrator.approveAndContinueTask(wf.id, 't-write');
    const doneWf = await orchestrator.waitForWorkflowCompletion(wf.id);
    expect(doneWf.status).toBe('completed');
    expect(doneWf.tasks[1]?.report?.summary).toBe('Codex step complete');
    expect(doneWf.tasks[2]?.assignedAccountId).toBe(ocAccount.id);
    expect(doneWf.tasks[2]?.report?.summary).toBe('Reviewed ok');
    expect(doneWf.finalReport?.completedTaskIds).toEqual(['t-read', 't-write', 't-review']);
    expect(spawnRecords[1]?.args).toContain('workspace-write');
    expect(spawnRecords[2]?.envXdg).toBe(path.join(ocProfileDir, 'data'));

    // 2. Cancellation during headless execution aborts child and settles cancelled
    const wfCancel = await workflowManager.createManual({
      projectId: project.id,
      title: 'Cancel Headless',
      objective: 'HOLD_FOR_CANCEL',
      tasks: [
        makeTask('c1', {
          description: 'HOLD_FOR_CANCEL',
          roleId: 'reviewer',
          recommendedProviderId: 'opencode',
        }),
      ],
    });
    await workflowManager.approveWorkflow(wfCancel.id);
    await orchestrator.startWorkflow(wfCancel.id);
    await vi.waitFor(() => expect(activeMockChildren.has('cancel')).toBe(true));

    const cancelled = await orchestrator.cancelWorkflow(wfCancel.id, 'User stopped');
    activeMockChildren.get('cancel')?.emit('close', null, 'SIGTERM');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.tasks[0]?.status).toBe('cancelled');
  });

  it('Milestone 3 hardening: persists executionRunId/nativeSessionId & timeout reports, isolates single-task cancelTask, and blocks unsupported assignedAccountId', async () => {
    const dir = await makeTempDir();
    const repoDir = path.join(dir, 'repo');
    await fs.mkdir(repoDir, { recursive: true });
    await fs.writeFile(path.join(repoDir, 'package.json'), '{"name":"repo"}\n', 'utf8');

    const fileService = new ProjectFileService();
    const gitService = new ProjectGitService(fileService);
    const workspaceService = ProjectWorkspaceService.createFromDirectory(dir, gitService);
    const project = await workspaceService.add({ rootPath: repoDir, name: 'M3Harden' });

    vi.spyOn(executableResolver, 'resolveExecutable').mockImplementation(
      async (bin) => `/opt/homebrew/bin/${bin}`,
    );

    const accountManager = AccountManager.createFromDirectory(dir);
    const codexUnsupportedAcct = await accountManager.add({
      providerId: 'codex',
      label: 'Codex Unsupported Isolation',
      authMode: 'cli-profile-dir',
      profilePath: path.join(dir, 'codex-prof'),
    });

    const providerRegistry = ProviderRegistry.createDefault();
    const roleRegistry = new RoleRegistry();
    const workflowManager = new WorkflowManager({ storageDir: dir, roleRegistry });
    const taskRouter = new TaskRouter();

    const childrenByMarker = new Map<
      string,
      EventEmitter & { pid: number; stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: () => boolean }
    >();
    let nextPid = 60000;
    const spawnProcess: HeadlessSpawnFn = (_cmd, args) => {
      const child = new EventEmitter() as EventEmitter & {
        pid: number;
        stdin: PassThrough;
        stdout: PassThrough;
        stderr: PassThrough;
        kill: () => boolean;
      };
      nextPid += 1;
      child.pid = nextPid;
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => true;

      let stdinData = '';
      child.stdin.on('data', (chunk: Buffer) => {
        stdinData += chunk.toString('utf8');
      });
      child.stdin.on('finish', () => {
        const marker = stdinData || args.join(' ');
        if (marker.includes('TASK_MARKER_TIMEOUT')) {
          childrenByMarker.set('timeout', child);
          child.stdout.write('{"type":"thread.started","thread_id":"th-timeout"}\n');
          child.stdout.write('{"type":"item.completed","item":{"type":"agent_message","text":"Partial before timeout"}}\n');
        } else if (marker.includes('TASK_MARKER_CANCEL_1')) {
          childrenByMarker.set('cancel1', child);
          child.stdout.write('{"type":"thread.started","thread_id":"th-c1"}\n');
        } else if (marker.includes('TASK_MARKER_KEEP_2')) {
          childrenByMarker.set('keep2', child);
          child.stdout.write('{"type":"thread.started","thread_id":"th-k2"}\n');
        } else if (marker.includes('TASK_MARKER_FAIL')) {
          child.stdout.write('{"type":"thread.started","thread_id":"th-fail"}\n');
          child.stdout.write('{"type":"turn.failed","error":{"message":"Provider failed cleanly"}}\n');
          child.stdout.end();
          child.emit('close', 1, null);
        } else {
          child.stdout.write('{"type":"thread.started","thread_id":"th-ok"}\n');
          child.stdout.write('{"type":"item.completed","item":{"type":"agent_message","text":"Done ok"}}\n');
          child.stdout.write('{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":2}}\n');
          child.stdout.end();
          child.emit('close', 0, null);
        }
      });

      return child as unknown as HeadlessChildProcess;
    };

    const executionManager = new ExecutionManager({
      providerRegistry,
      accountManager,
      workflowManager,
      gracePeriodMs: 25,
      spawnProcess,
      processOps: {
        isAlive: () => false,
        terminateTree: async (pid, sig) => {
          for (const ch of childrenByMarker.values()) {
            if (ch.pid === pid) {
              ch.emit('close', null, sig ?? 'SIGTERM');
            }
          }
        },
      },
    });

    const slots: AgentEnvironmentSlot[] = [
      {
        id: `${project.id}::codex`,
        projectId: project.id,
        providerId: 'codex',
        displayName: 'Codex CLI',
        defaultRoleLabel: 'Researcher',
        workingDirectory: repoDir,
        terminalId: null,
        version: '0.175.0',
        executablePath: '/opt/homebrew/bin/codex',
        installState: 'installed',
        authState: 'authenticated',
        authMethod: 'chatgpt',
        authCheckedAt: new Date().toISOString(),
        terminalState: 'not_created',
        executionState: 'idle',
        modelVerificationState: 'unverified',
        readiness: { authRequirement: 'required', launchEligible: true },
        diagnosticWarning: null,
        detail: 'Ready',
        updatedAt: new Date().toISOString(),
      },
    ];

    const fakeEnvManager = {
      ensureProjectEnvironments: vi.fn(async () => slots),
    } as unknown as AgentEnvironmentManager;

    const orchestrator = new OrchestratorService({
      workflowManager,
      roleRegistry,
      taskRouter,
      projectWorkspaceService: workspaceService,
      agentEnvironmentManager: fakeEnvManager,
      providerRegistry,
      accountManager,
      dispatcher: executionManager,
    });

    // 1. Success + Failure metadata persistence (executionRunId + nativeSessionId)
    const wfMeta = await workflowManager.createManual({
      projectId: project.id,
      title: 'Metadata Persistence',
      objective: 'Persist run/session IDs on success and failure',
      tasks: [
        makeTask('m-ok', { recommendedProviderId: 'codex' }),
        makeTask('m-fail', { description: 'TASK_MARKER_FAIL', recommendedProviderId: 'codex' }),
      ],
    });
    await workflowManager.approveWorkflow(wfMeta.id);
    await orchestrator.startWorkflow(wfMeta.id);
    const doneMeta = await orchestrator.waitForWorkflowCompletion(wfMeta.id);
    expect(doneMeta.status).toBe('failed');
    expect(doneMeta.tasks[0]?.executionRunId).toBeTruthy();
    expect(doneMeta.tasks[0]?.nativeSessionId).toBe('th-ok');
    expect(doneMeta.tasks[1]?.executionRunId).toBeTruthy();
    expect(doneMeta.tasks[1]?.nativeSessionId).toBe('th-fail');

    // 2. Timeout through OrchestratorService + ExecutionManager preserves partial report & metadata
    vi.useFakeTimers();
    const wfTimeout = await workflowManager.createManual({
      projectId: project.id,
      title: 'Headless Timeout',
      objective: 'Timeout preserves partial report',
      executionSettings: { defaultTimeoutMs: 10_000 },
      tasks: [makeTask('t-to', { description: 'TASK_MARKER_TIMEOUT', recommendedProviderId: 'codex' })],
    });
    await workflowManager.approveWorkflow(wfTimeout.id);
    await orchestrator.startWorkflow(wfTimeout.id);
    await vi.waitFor(() => expect(childrenByMarker.has('timeout')).toBe(true));
    await vi.advanceTimersByTimeAsync(10_050);
    const timedOutWf = await orchestrator.waitForWorkflowCompletion(wfTimeout.id);
    expect(timedOutWf.status).toBe('failed');
    expect(timedOutWf.tasks[0]?.status).toBe('failed');
    expect(timedOutWf.tasks[0]?.executionRunId).toBeTruthy();
    expect(timedOutWf.tasks[0]?.nativeSessionId).toBe('th-timeout');
    expect(timedOutWf.tasks[0]?.report?.rawOutputExcerpt).toContain('Partial before timeout');
    vi.useRealTimers();

    // 3. cancelTask() cancels only the targeted running process without harming sibling process
    const wfSelectiveCancel = await workflowManager.createManual({
      projectId: project.id,
      title: 'Selective Task Cancel',
      objective: 'Cancel c1 while k2 completes',
      executionSettings: { maxConcurrency: 2 },
      tasks: [
        makeTask('c1', { description: 'TASK_MARKER_CANCEL_1', recommendedProviderId: 'codex' }),
        makeTask('k2', { description: 'TASK_MARKER_KEEP_2', recommendedProviderId: 'codex' }),
      ],
    });
    await workflowManager.approveWorkflow(wfSelectiveCancel.id);
    await orchestrator.startWorkflow(wfSelectiveCancel.id);
    await vi.waitFor(() =>
      expect(childrenByMarker.has('cancel1') && childrenByMarker.has('keep2')).toBe(true),
    );

    await orchestrator.cancelTask(wfSelectiveCancel.id, 'c1', 'Stop only c1');
    const keep2Child = childrenByMarker.get('keep2')!;
    keep2Child.stdout.write('{"type":"item.completed","item":{"type":"agent_message","text":"Keep2 done"}}\n');
    keep2Child.stdout.write('{"type":"turn.completed","usage":{"input_tokens":3,"output_tokens":1}}\n');
    keep2Child.stdout.end();
    keep2Child.emit('close', 0, null);

    const selectiveDone = await orchestrator.waitForWorkflowCompletion(wfSelectiveCancel.id);
    expect(selectiveDone.tasks.find((t) => t.id === 'c1')?.status).toBe('cancelled');
    expect(selectiveDone.tasks.find((t) => t.id === 'k2')?.status).toBe('completed');
    expect(selectiveDone.tasks.find((t) => t.id === 'k2')?.report?.summary).toBe('Keep2 done');

    // 4. Unsupported explicit assignedAccountId blocks cleanly without spawning
    const wfUnsupportedAcct = await workflowManager.createManual({
      projectId: project.id,
      title: 'Unsupported Explicit Account',
      objective: 'Reject unverified Codex account isolation',
      tasks: [makeTask('ua-1', { recommendedProviderId: 'codex' })],
    });
    // Set explicit assignedAccountId on the task before running
    await workflowManager.assignTask(wfUnsupportedAcct.id, 'ua-1', {
      providerId: 'codex',
      accountId: codexUnsupportedAcct.id,
      reason: 'User requested specific account',
    });
    await workflowManager.approveWorkflow(wfUnsupportedAcct.id);
    await orchestrator.startWorkflow(wfUnsupportedAcct.id);
    const uaDone = await orchestrator.waitForWorkflowCompletion(wfUnsupportedAcct.id);
    expect(uaDone.status).toBe('failed');
    expect(uaDone.tasks[0]?.status).toBe('blocked');
    expect(uaDone.tasks[0]?.assignedAccountId).toBe(codexUnsupportedAcct.id);
  });
});
