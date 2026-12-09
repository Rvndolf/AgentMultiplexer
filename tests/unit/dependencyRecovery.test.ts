import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentReport, GeneratedPlanTaskInput } from '@shared/types';
import { AccountManager } from '@main/services/agent/accountManager';
import { AgentEnvironmentManager } from '@main/services/agent/agentEnvironmentManager';
import { ProviderRegistry } from '@main/services/agent/providerRegistry';
import {
  OrchestratorService,
  type TaskDispatchOutcome,
} from '@main/services/orchestration/orchestratorService';
import { ResultEvaluator } from '@main/services/orchestration/resultEvaluator';
import { RoleRegistry } from '@main/services/orchestration/roleRegistry';
import { TaskRouter } from '@main/services/orchestration/taskRouter';
import { WorkflowManager } from '@main/services/orchestration/workflowManager';
import { PreferencesService } from '@main/services/persistence/preferencesService';
import { ProjectFileService } from '@main/services/project/projectFileService';
import { ProjectGitService } from '@main/services/project/projectGitService';
import { ProjectWorkspaceService } from '@main/services/project/projectWorkspaceService';
import { TerminalManager } from '@main/services/terminal/terminalManager';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-dep-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeReport(taskId: string): AgentReport {
  return {
    taskId,
    providerId: 'codex',
    summary: `Completed ${taskId}`,
    filesModified: ['src/file.ts'],
    commandsExecuted: ['npm test'],
    testResults: [{ name: 'vitest', passed: true, exitCode: 0, summary: 'ok' }],
    unresolvedIssues: [],
    completionStatus: 'reported_complete',
    exitCode: 0,
    durationMs: 50,
    evidence: ['exitCode=0'],
    rawOutputExcerpt: 'ok',
    createdAt: new Date().toISOString(),
  };
}

async function createHarness() {
  const dir = await makeTempDir();
  const repoDir = path.join(dir, 'repo');
  await fs.mkdir(repoDir, { recursive: true });
  await fs.writeFile(path.join(repoDir, 'package.json'), '{"name":"repo"}\n', 'utf8');

  const fileService = new ProjectFileService();
  const gitService = new ProjectGitService(fileService);
  const projectWorkspaceService = ProjectWorkspaceService.createFromDirectory(dir, gitService);
  const project = await projectWorkspaceService.add({ rootPath: repoDir, name: 'Dep Recovery' });

  const roleRegistry = new RoleRegistry();
  const workflowManager = new WorkflowManager({ storageDir: dir, roleRegistry });
  const providerRegistry = ProviderRegistry.createDefault();
  const preferencesService = PreferencesService.createFromDirectory(dir);
  const accountManager = AccountManager.createFromDirectory(dir);
  const terminalManager = new TerminalManager(preferencesService, {
    onData: () => undefined,
    onExit: () => undefined,
    onStatus: () => undefined,
  });
  const agentEnvironmentManager = new AgentEnvironmentManager({
    providerRegistry,
    terminalManager,
    preferencesService,
    accountManager,
  });

  const envSpy = vi.spyOn(agentEnvironmentManager, 'ensureProjectEnvironments').mockResolvedValue([
    {
      id: `${project.id}::codex`,
      projectId: project.id,
      providerId: 'codex',
      displayName: 'Codex CLI',
      defaultRoleLabel: 'Developer',
      workingDirectory: repoDir,
      terminalId: null,
      version: '1.0.0',
      executablePath: '/usr/local/bin/codex',
      installState: 'installed',
      authState: 'authenticated',
      authMethod: 'chatgpt',
      authCheckedAt: new Date().toISOString(),
      terminalState: 'not_created',
      executionState: 'idle',
      modelVerificationState: 'unverified',
      readiness: { authRequirement: 'required', launchEligible: true },
      diagnosticWarning: null,
      detail: 'Authenticated',
      updatedAt: new Date().toISOString(),
    },
  ]);

  const orchestrator = new OrchestratorService({
    workflowManager,
    roleRegistry,
    taskRouter: new TaskRouter(),
    projectWorkspaceService,
    agentEnvironmentManager,
    providerRegistry,
    accountManager,
    evaluator: new ResultEvaluator(),
  });

  return { project, workflowManager, orchestrator, envSpy };
}

function makeTask(id: string, overrides: Partial<GeneratedPlanTaskInput> = {}): GeneratedPlanTaskInput {
  return {
    id,
    title: `Task ${id}`,
    description: `Execute ${id}`,
    roleId: 'researcher',
    priority: 'medium',
    dependencies: [],
    acceptanceCriteria: ['Complete cleanly'],
    writeAccessRequired: false,
    ...overrides,
  };
}

describe('Phase 4 Milestone 4 Stage C — Dependency Recovery & Downstream Unblocking', () => {
  it('transitively unblocks blocked downstream tasks (A -> B -> C) when failed dependency A is retried and succeeds', async () => {
    const { project, workflowManager, orchestrator } = await createHarness();
    let failA = true;
    const executed: string[] = [];

    orchestrator.setDispatcher({
      dispatch: async (ctx) => {
        executed.push(ctx.task.id);
        if (ctx.task.id === 'A' && failA) {
          return { status: 'failed', error: 'Initial failure on A' };
        }
        return { status: 'completed', report: makeReport(ctx.task.id) };
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Transitive Unblock',
      objective: 'Retry A and unblock B -> C',
      tasks: [
        makeTask('A'),
        makeTask('B', { dependencies: ['A'] }),
        makeTask('C', { dependencies: ['B'] }),
      ],
    });
    await workflowManager.approveWorkflow(wf.id);
    await orchestrator.startWorkflow(wf.id);
    const failedWf = await orchestrator.waitForWorkflowCompletion(wf.id);

    expect(failedWf.status).toBe('failed');
    expect(failedWf.tasks.find((t) => t.id === 'A')?.status).toBe('failed');
    expect(failedWf.tasks.find((t) => t.id === 'B')?.status).toBe('blocked');
    expect(failedWf.tasks.find((t) => t.id === 'C')?.status).toBe('blocked');

    failA = false;
    await orchestrator.retryTask(wf.id, 'A', 'Fixed upstream issue');
    const recovered = await orchestrator.waitForWorkflowCompletion(wf.id);

    expect(recovered.status).toBe('completed');
    expect(recovered.finalReport?.outcome).toBe('completed');
    expect(recovered.finalReport?.blockedTaskIds).toEqual([]);
    expect(executed).toEqual(['A', 'A', 'B', 'C']);
  });

  it('handles diamond DAG (A -> B, A -> C, [B, C] -> D) and multi-parent partial recovery safely', async () => {
    const { project, workflowManager, orchestrator } = await createHarness();
    let failA = true;
    let failC = true;
    const executed: string[] = [];

    orchestrator.setDispatcher({
      dispatch: async (ctx) => {
        executed.push(ctx.task.id);
        if (ctx.task.id === 'A' && failA) {
          return { status: 'failed', error: 'A failed' };
        }
        if (ctx.task.id === 'C' && failC) {
          return { status: 'failed', error: 'C failed' };
        }
        return { status: 'completed', report: makeReport(ctx.task.id) };
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Diamond Recovery',
      objective: 'Diamond dependency check',
      tasks: [
        makeTask('A'),
        makeTask('B', { dependencies: ['A'] }),
        makeTask('C', { dependencies: ['A'] }),
        makeTask('D', { dependencies: ['B', 'C'] }),
      ],
    });
    await workflowManager.approveWorkflow(wf.id);
    await orchestrator.startWorkflow(wf.id);
    const firstFail = await orchestrator.waitForWorkflowCompletion(wf.id);
    expect(firstFail.status).toBe('failed');
    expect(firstFail.tasks.find((t) => t.id === 'D')?.status).toBe('blocked');

    // Retry A while C still fails -> B completes, C fails, D must remain blocked!
    failA = false;
    await orchestrator.retryTask(wf.id, 'A', 'Retry A');
    const secondFail = await orchestrator.waitForWorkflowCompletion(wf.id);
    expect(secondFail.status).toBe('failed');
    expect(secondFail.tasks.find((t) => t.id === 'B')?.status).toBe('completed');
    expect(secondFail.tasks.find((t) => t.id === 'C')?.status).toBe('failed');
    expect(secondFail.tasks.find((t) => t.id === 'D')?.status).toBe('blocked');
    expect(executed).not.toContain('D');

    // Now retry C -> D unblocks and completes!
    failC = false;
    await orchestrator.retryTask(wf.id, 'C', 'Retry C');
    const finalDone = await orchestrator.waitForWorkflowCompletion(wf.id);
    expect(finalDone.status).toBe('completed');
    expect(finalDone.tasks.find((t) => t.id === 'D')?.status).toBe('completed');
  });

  it('preserves awaiting_approval on unblocked downstream write tasks and stops cleanly on routing-blocked tasks', async () => {
    const { project, workflowManager, orchestrator, envSpy } = await createHarness();
    let failA = true;
    const dispatched: string[] = [];

    orchestrator.setDispatcher({
      dispatch: async (ctx) => {
        dispatched.push(ctx.task.id);
        if (ctx.task.id === 'A' && failA) {
          return { status: 'failed', error: 'A failed' };
        }
        return { status: 'completed', report: makeReport(ctx.task.id) };
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Write Approval Preserved on Unblock',
      objective: 'Ensure unblocked write task still requires approval',
      tasks: [
        makeTask('A'),
        makeTask('B-write', {
          roleId: 'developer',
          dependencies: ['A'],
          writeAccessRequired: true,
        }),
      ],
    });
    await workflowManager.approveWorkflow(wf.id, { allowWriteActions: false });
    await orchestrator.startWorkflow(wf.id);
    await orchestrator.waitForWorkflowCompletion(wf.id);

    failA = false;
    const idlePromise = orchestrator.waitForWorkflowIdle(wf.id);
    await orchestrator.retryTask(wf.id, 'A', 'Retry A');
    const idle = await idlePromise;

    expect(idle.tasks.find((t) => t.id === 'A')?.status).toBe('completed');
    expect(idle.tasks.find((t) => t.id === 'B-write')?.status).toBe('awaiting_approval');
    expect(dispatched).not.toContain('B-write');

    await orchestrator.approveAndContinueTask(wf.id, 'B-write');
    const done = await orchestrator.waitForWorkflowCompletion(wf.id);
    expect(done.status).toBe('completed');

    // Routing-blocked task does not spin or auto-unblock
    envSpy.mockResolvedValueOnce([]);
    const wfRoute = await workflowManager.createManual({
      projectId: project.id,
      title: 'Routing Blocked',
      objective: 'No providers available',
      tasks: [makeTask('R1')],
    });
    await workflowManager.approveWorkflow(wfRoute.id);
    await orchestrator.startWorkflow(wfRoute.id);
    const routeDone = await orchestrator.waitForWorkflowCompletion(wfRoute.id);
    expect(routeDone.status).toBe('failed');
    expect(routeDone.tasks[0]?.status).toBe('blocked');
    expect(routeDone.tasks[0]?.blockedReasonKind).toBe('routing');
  });

  it('enforces maxConcurrentWriteTasks=1 across projects when an unblocked write task resumes', async () => {
    const { project, workflowManager, orchestrator } = await createHarness();
    let activeWrites = 0;
    let maxActiveWrites = 0;
    let failA = true;
    const wOtherGate = createDeferred<TaskDispatchOutcome>();

    orchestrator.setDispatcher({
      dispatch: async (ctx) => {
        if (ctx.task.writeAccessRequired) {
          activeWrites += 1;
          maxActiveWrites = Math.max(maxActiveWrites, activeWrites);
        }
        try {
          if (ctx.task.id === 'A' && failA) {
            return { status: 'failed', error: 'A failed' };
          }
          if (ctx.task.id === 'W-other') {
            return await wOtherGate.promise;
          }
          return { status: 'completed', report: makeReport(ctx.task.id) };
        } finally {
          if (ctx.task.writeAccessRequired) {
            activeWrites -= 1;
          }
        }
      },
    });

    const wf1 = await workflowManager.createManual({
      projectId: project.id,
      title: 'WF1',
      objective: 'A -> W1',
      tasks: [
        makeTask('A'),
        makeTask('W1', { roleId: 'developer', dependencies: ['A'], writeAccessRequired: true }),
      ],
    });
    const wf2 = await workflowManager.createManual({
      projectId: project.id,
      title: 'WF2',
      objective: 'W-other',
      tasks: [
        makeTask('W-other', { roleId: 'developer', writeAccessRequired: true }),
      ],
    });

    await workflowManager.approveWorkflow(wf1.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });
    await workflowManager.approveWorkflow(wf2.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });

    await orchestrator.startWorkflow(wf1.id);
    await orchestrator.waitForWorkflowCompletion(wf1.id);

    // Start wf2 holding the project write lock, then retry A in wf1
    await orchestrator.startWorkflow(wf2.id);
    await vi.waitFor(() => expect(activeWrites).toBe(1));

    failA = false;
    await orchestrator.retryTask(wf1.id, 'A', 'Retry A while W-other holds write lock');
    await vi.waitFor(async () => {
      const mid = await workflowManager.getOrThrow(wf1.id);
      expect(mid.tasks.find((t) => t.id === 'A')?.status).toBe('completed');
      expect(mid.tasks.find((t) => t.id === 'W1')?.status).toBe('ready');
    });
    expect(maxActiveWrites).toBe(1);

    wOtherGate.resolve({ status: 'completed', report: makeReport('W-other') });
    const [done1, done2] = await Promise.all([
      orchestrator.waitForWorkflowCompletion(wf1.id),
      orchestrator.waitForWorkflowCompletion(wf2.id),
    ]);
    expect(done1.status).toBe('completed');
    expect(done2.status).toBe('completed');
    expect(maxActiveWrites).toBe(1);
  });
});
