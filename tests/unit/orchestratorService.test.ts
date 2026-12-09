import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentEnvironmentSlot, GeneratedPlanTaskInput } from '@shared/types';
import type { AgentEnvironmentManager } from '@main/services/agent/agentEnvironmentManager';
import { ProviderRegistry } from '@main/services/agent/providerRegistry';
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
  });

  return { dir, project, workflowManager, roleRegistry, orchestrator };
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
});
