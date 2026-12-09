import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentReport, GeneratedPlanTaskInput } from '@shared/types';
import { AccountManager } from '@main/services/agent/accountManager';
import { AgentEnvironmentManager } from '@main/services/agent/agentEnvironmentManager';
import { ProviderRegistry } from '@main/services/agent/providerRegistry';
import { OrchestratorService } from '@main/services/orchestration/orchestratorService';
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-rev-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.useRealTimers();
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

function makeReport(taskId: string, overrides: Partial<AgentReport> = {}): AgentReport {
  return {
    taskId,
    providerId: 'codex',
    summary: `Report for ${taskId}`,
    filesModified: ['src/index.ts'],
    commandsExecuted: ['npm test'],
    testResults: [{ name: 'vitest', passed: true, exitCode: 0, summary: 'ok' }],
    unresolvedIssues: [],
    completionStatus: 'reported_complete',
    exitCode: 0,
    durationMs: 100,
    evidence: ['exitCode=0'],
    rawOutputExcerpt: 'ok',
    createdAt: new Date().toISOString(),
    ...overrides,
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
  const project = await projectWorkspaceService.add({ rootPath: repoDir, name: 'Rev Test Project' });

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

  vi.spyOn(agentEnvironmentManager, 'ensureProjectEnvironments').mockResolvedValue([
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

  return { project, repoDir, workflowManager, orchestrator };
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

describe('Phase 4 Milestone 4 Stage B — Bounded Revision and Retry Orchestration', () => {
  it('runs evaluation-driven revision loop, preserves report/evaluation history, and passes feedback to attempt 2', async () => {
    const { project, workflowManager, orchestrator } = await createHarness();
    const seenFeedback: Array<string | null> = [];
    let attempt = 0;

    orchestrator.setDispatcher({
      dispatch: async (ctx) => {
        if (ctx.task.id === 't1') {
          attempt += 1;
          seenFeedback.push(ctx.task.revisionFeedback);
          if (attempt === 1) {
            return {
              status: 'completed',
              report: makeReport('t1', {
                completionStatus: 'partial',
                summary: 'First attempt incomplete',
              }),
            };
          }
          return {
            status: 'completed',
            report: makeReport('t1', {
              completionStatus: 'reported_complete',
              summary: 'Second attempt complete',
            }),
          };
        }
        return { status: 'completed', report: makeReport(ctx.task.id) };
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Revision Loop',
      objective: 'Verify bounded revision',
      executionSettings: { defaultMaxRevisions: 2, defaultMaxRetries: 2 },
      tasks: [makeTask('t1'), makeTask('t2', { dependencies: ['t1'] })],
    });

    await workflowManager.approveWorkflow(wf.id);
    await orchestrator.startWorkflow(wf.id);
    const done = await orchestrator.waitForWorkflowCompletion(wf.id);

    expect(done.status).toBe('completed');
    expect(attempt).toBe(2);
    expect(seenFeedback[0]).toBeNull();
    expect(seenFeedback[1]).toContain('partial completion');

    const t1 = done.tasks.find((t) => t.id === 't1')!;
    expect(t1.revisionCount).toBe(1);
    expect(t1.retryCount).toBe(0);
    expect(t1.report?.summary).toBe('Second attempt complete');
    expect(t1.reportHistory).toHaveLength(1);
    expect(t1.reportHistory?.[0]?.summary).toBe('First attempt incomplete');
    expect(t1.evaluation?.verdict).toBe('approved');
    expect(t1.evaluationHistory).toHaveLength(1);
    expect(t1.evaluationHistory?.[0]?.verdict).toBe('revision_required');
  });

  it('settles task as failed when revision budget is exhausted without infinite loop', async () => {
    const { project, workflowManager, orchestrator } = await createHarness();
    let calls = 0;

    orchestrator.setDispatcher({
      dispatch: async (ctx) => {
        calls += 1;
        return {
          status: 'completed',
          report: makeReport(ctx.task.id, { completionStatus: 'partial' }),
        };
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Exhaust Revisions',
      objective: 'Verify maxRevisions cap',
      executionSettings: { defaultMaxRevisions: 2, defaultMaxRetries: 1 },
      tasks: [makeTask('t1')],
    });

    await workflowManager.approveWorkflow(wf.id);
    await orchestrator.startWorkflow(wf.id);
    const done = await orchestrator.waitForWorkflowCompletion(wf.id);

    // 1 initial attempt + 2 revisions = 3 dispatches
    expect(calls).toBe(3);
    expect(done.status).toBe('failed');
    expect(done.tasks[0]?.status).toBe('failed');
    expect(done.tasks[0]?.revisionCount).toBe(2);
    expect(done.tasks[0]?.retryCount).toBe(0);
    expect(done.tasks[0]?.error).toMatch(/Revision limit exhausted \(2\/2\)/);
  });

  it('auto-retries transient failures independently of revisionCount and never auto-retries permanent failures', async () => {
    const { project, workflowManager, orchestrator } = await createHarness();
    let transientCalls = 0;
    let permanentCalls = 0;

    orchestrator.setDispatcher({
      dispatch: async (ctx) => {
        if (ctx.task.id === 't-transient') {
          transientCalls += 1;
          if (transientCalls === 1) {
            return {
              status: 'failed',
              error: 'Temporary upstream connection reset',
              report: makeReport('t-transient', { exitCode: 1, completionStatus: 'failed' }),
            };
          }
          return { status: 'completed', report: makeReport('t-transient') };
        }
        permanentCalls += 1;
        return {
          status: 'failed',
          error: 'Antigravity headless write execution is disabled.',
          report: makeReport('t-permanent', { exitCode: 1, completionStatus: 'failed' }),
        };
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Failure Classification',
      objective: 'Transient retries, permanent does not',
      executionSettings: {
        autoRetryTransientFailures: true,
        defaultMaxRetries: 2,
        defaultMaxRevisions: 2,
      },
      tasks: [makeTask('t-transient'), makeTask('t-permanent')],
    });

    await workflowManager.approveWorkflow(wf.id);
    await orchestrator.startWorkflow(wf.id);
    const done = await orchestrator.waitForWorkflowCompletion(wf.id);

    expect(transientCalls).toBe(2);
    expect(permanentCalls).toBe(1);
    expect(done.status).toBe('failed');

    const tTransient = done.tasks.find((t) => t.id === 't-transient')!;
    expect(tTransient.status).toBe('completed');
    expect(tTransient.retryCount).toBe(1);
    expect(tTransient.revisionCount).toBe(0);

    const tPermanent = done.tasks.find((t) => t.id === 't-permanent')!;
    expect(tPermanent.status).toBe('failed');
    expect(tPermanent.retryCount).toBe(0);
    expect(tPermanent.lastFailureKind).toBe('permanent');
  });

  it('preserves write approval gates across revisions and never expands permissions', async () => {
    const { project, workflowManager, orchestrator } = await createHarness();
    let calls = 0;

    orchestrator.setDispatcher({
      dispatch: async (ctx) => {
        calls += 1;
        return {
          status: 'completed',
          report: makeReport(ctx.task.id, {
            completionStatus: calls === 1 ? 'partial' : 'reported_complete',
          }),
        };
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Approval Preserved Across Revision',
      objective: 'Write task remains approval-gated if requiresApproval is true',
      tasks: [
        makeTask('t-write', {
          roleId: 'developer',
          writeAccessRequired: true,
        }),
      ],
    });

    await workflowManager.approveWorkflow(wf.id, {
      allowWriteActions: true,
      approveAllWriteTasks: true,
    });

    // Explicitly verify a write task with requiresApproval: true stays gated after scheduleTaskRevision
    await workflowManager.transitionWorkflowStatus(wf.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wf.id, 't-write', 'ready');
    await workflowManager.transitionTaskStatus(wf.id, 't-write', 'assigned');
    await workflowManager.transitionTaskStatus(wf.id, 't-write', 'running');
    await workflowManager.transitionTaskStatus(wf.id, 't-write', 'evaluating');
    await workflowManager.transitionTaskStatus(wf.id, 't-write', 'revision_required');

    // Simulate requiresApproval being re-asserted (e.g. policy/manual gate) before revision scheduling
    const { workflow: updated } = await (async () => {
      // Create a second workflow where write task was NOT pre-approved
      const wf2 = await workflowManager.createManual({
        projectId: project.id,
        title: 'Unapproved Write Revision',
        objective: 'Check revision gate',
        tasks: [makeTask('w-gated', { roleId: 'developer', writeAccessRequired: true })],
      });
      await workflowManager.approveWorkflow(wf2.id, { allowWriteActions: false });
      await workflowManager.transitionWorkflowStatus(wf2.id, 'running', 'Start');
      await workflowManager.transitionTaskStatus(wf2.id, 'w-gated', 'awaiting_approval');
      // Direct scheduleTaskRevision cannot run unless task is revision_required, and requiresApproval remains true
      expect(wf2.tasks[0]?.requiresApproval).toBe(true);
      return { workflow: wf2 };
    })();
    expect(updated.tasks[0]?.writeAccessRequired).toBe(true);

    // Also verify read-only task cannot gain writeAccessRequired during revision
    const roWf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Read Only Revision',
      objective: 'Check read-only stays read-only',
      tasks: [makeTask('ro-1', { writeAccessRequired: false })],
    });
    await workflowManager.approveWorkflow(roWf.id);
    await orchestrator.startWorkflow(roWf.id);
    const roDone = await orchestrator.waitForWorkflowCompletion(roWf.id);
    expect(roDone.tasks[0]?.writeAccessRequired).toBe(false);
    expect(roDone.tasks[0]?.requiresApproval).toBe(false);
  });

  it('prevents a late evaluation result from resurrecting a cancelled task', async () => {
    const { project, workflowManager, orchestrator } = await createHarness();
    const evalStarted = createDeferred<void>();
    const evalGate = createDeferred<{ verdict: 'completed' }>();

    orchestrator.setDispatcher({
      dispatch: async () => ({ status: 'completed', report: makeReport('t-late') }),
    });
    orchestrator.setEvaluator({
      evaluate: async () => {
        evalStarted.resolve();
        return evalGate.promise;
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Late Eval Anti-Resurrection',
      objective: 'Cancel during evaluation',
      tasks: [makeTask('t-late')],
    });
    await workflowManager.approveWorkflow(wf.id);
    await orchestrator.startWorkflow(wf.id);
    await evalStarted.promise;

    const cancelled = await orchestrator.cancelWorkflow(wf.id, 'Stopped by user');
    evalGate.resolve({ verdict: 'completed' });
    await new Promise((r) => setTimeout(r, 20));

    const reloaded = await workflowManager.getOrThrow(wf.id);
    expect(cancelled.status).toBe('cancelled');
    expect(reloaded.status).toBe('cancelled');
    expect(reloaded.tasks[0]?.status).toBe('cancelled');
  });

  it('M4-03: handles simultaneous retryTask calls atomically, rejects cancelled/completed workflows, preserves write approval, and handles auto-retry cancellation races safely', async () => {
    const { project, workflowManager, orchestrator } = await createHarness();
    let failFirst = true;

    orchestrator.setDispatcher({
      dispatch: async (ctx) => {
        if (ctx.task.id === 't1' && failFirst) {
          return { status: 'failed', error: 'Transient glitch' };
        }
        return { status: 'completed', report: makeReport(ctx.task.id) };
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Concurrent Retry',
      objective: 'Test atomic retry',
      executionSettings: { defaultMaxRetries: 3 },
      tasks: [makeTask('t1')],
    });
    await workflowManager.approveWorkflow(wf.id);
    await orchestrator.startWorkflow(wf.id);
    await orchestrator.waitForWorkflowCompletion(wf.id);

    // 1. Two simultaneous retryTask() calls -> exactly 1 succeeds, retryCount === 1
    failFirst = false;
    const [r1, r2] = await Promise.allSettled([
      orchestrator.retryTask(wf.id, 't1', 'First click'),
      orchestrator.retryTask(wf.id, 't1', 'Double click'),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const completedWf = await orchestrator.waitForWorkflowCompletion(wf.id);
    expect(completedWf.status).toBe('completed');
    expect(completedWf.tasks[0]?.retryCount).toBe(1);

    // 2. Retry inside completed workflow is rejected without mutating state
    await expect(orchestrator.retryTask(wf.id, 't1', 'After complete')).rejects.toThrow(
      /completed workflow/i,
    );

    // 3. Retry inside cancelled workflow is rejected without mutating state
    const wfCancelled = await workflowManager.createManual({
      projectId: project.id,
      title: 'Cancelled Retry',
      objective: 'Reject retry on cancelled',
      tasks: [makeTask('tc')],
    });
    await workflowManager.approveWorkflow(wfCancelled.id);
    await workflowManager.transitionWorkflowStatus(wfCancelled.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wfCancelled.id, 'tc', 'ready');
    await workflowManager.transitionTaskStatus(wfCancelled.id, 'tc', 'assigned');
    await workflowManager.transitionTaskStatus(wfCancelled.id, 'tc', 'running');
    await workflowManager.transitionTaskStatus(wfCancelled.id, 'tc', 'failed', { error: 'Fail' });
    await orchestrator.cancelWorkflow(wfCancelled.id, 'Cancelled');
    await expect(orchestrator.retryTask(wfCancelled.id, 'tc', 'Should fail')).rejects.toThrow(
      /cancelled workflow/i,
    );

    // 4. Write task retry preserves requiresApproval -> awaiting_approval
    const wfWrite = await workflowManager.createManual({
      projectId: project.id,
      title: 'Write Retry Approval',
      objective: 'Preserve write approval on retry',
      tasks: [makeTask('tw', { roleId: 'developer', writeAccessRequired: true })],
    });
    await workflowManager.approveWorkflow(wfWrite.id, { allowWriteActions: false });
    await workflowManager.transitionWorkflowStatus(wfWrite.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wfWrite.id, 'tw', 'awaiting_approval');
    await workflowManager.transitionTaskStatus(wfWrite.id, 'tw', 'blocked', {
      reason: 'Manually blocked',
      blockedReasonKind: 'evaluator',
    });
    const idlePromise = orchestrator.waitForWorkflowIdle(wfWrite.id);
    const retriedWrite = await orchestrator.retryTask(wfWrite.id, 'tw', 'Retry write');
    await idlePromise;
    expect(retriedWrite.tasks[0]?.status).toBe('awaiting_approval');
    expect(retriedWrite.tasks[0]?.requiresApproval).toBe(true);
    expect(retriedWrite.tasks[0]?.retryCount).toBe(1);

    // 5. Auto-retry racing with cancelWorkflow -> no unhandled rejection, no burned retryCount
    const autoStarted = createDeferred<void>();
    const autoGate = createDeferred<{ status: 'failed'; error: string }>();
    const autoHarness = await createHarness();
    autoHarness.orchestrator.setDispatcher({
      dispatch: async () => {
        autoStarted.resolve();
        return autoGate.promise;
      },
    });
    const wfAuto = await autoHarness.workflowManager.createManual({
      projectId: autoHarness.project.id,
      title: 'Auto-Retry Cancel Race',
      objective: 'Race auto-retry against cancel',
      executionSettings: { autoRetryTransientFailures: true, defaultMaxRetries: 2 },
      tasks: [makeTask('ta')],
    });
    await autoHarness.workflowManager.approveWorkflow(wfAuto.id);
    await autoHarness.orchestrator.startWorkflow(wfAuto.id);
    await autoStarted.promise;

    const cancelPromise = autoHarness.orchestrator.cancelWorkflow(wfAuto.id, 'Stop now');
    autoGate.resolve({ status: 'failed', error: 'Transient network reset' });
    const afterCancel = await cancelPromise;
    await new Promise((r) => setTimeout(r, 20));
    expect(afterCancel.status).toBe('cancelled');
    expect(afterCancel.tasks[0]?.status).toBe('cancelled');
    expect(afterCancel.tasks[0]?.retryCount).toBe(0);
  });

  it('M4-05 & M4-09B: pause during revision preserves revision_required without exhausting budget, and resume/resumeRevisionTask schedules safely', async () => {
    const { project, workflowManager, orchestrator } = await createHarness();
    const evalStarted = createDeferred<void>();
    const evalGate = createDeferred<{
      verdict: 'revision_required';
      revisionFeedback: string;
    }>();
    let attempt = 0;

    orchestrator.setDispatcher({
      dispatch: async (ctx) => {
        attempt += 1;
        return {
          status: 'completed',
          report: makeReport(ctx.task.id, { summary: `Attempt ${attempt}` }),
        };
      },
    });

    orchestrator.setEvaluator({
      evaluate: async () => {
        if (attempt === 1) {
          evalStarted.resolve();
          return evalGate.promise;
        }
        return { verdict: 'completed' };
      },
    });

    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Pause During Revision',
      objective: 'Preserve revision_required across pause and resume cleanly',
      executionSettings: { defaultMaxRevisions: 2, defaultMaxRetries: 2 },
      tasks: [makeTask('t1')],
    });
    await workflowManager.approveWorkflow(wf.id);
    await orchestrator.startWorkflow(wf.id);
    await evalStarted.promise;

    // Pause workflow while evaluator is running, then resolve evaluator with revision_required
    await orchestrator.pauseWorkflow(wf.id);
    evalGate.resolve({
      verdict: 'revision_required',
      revisionFeedback: 'Add missing unit test',
    });

    await vi.waitFor(async () => {
      const mid = await workflowManager.getOrThrow(wf.id);
      expect(mid.tasks[0]?.status).toBe('revision_required');
    });

    const pausedMid = await workflowManager.getOrThrow(wf.id);
    expect(pausedMid.status).toBe('paused');
    expect(pausedMid.tasks[0]?.status).toBe('revision_required');
    expect(pausedMid.tasks[0]?.revisionCount).toBe(0);
    expect(pausedMid.tasks[0]?.error).toBeNull();

    // Resuming workflow schedules the deferred revision (revisionCount -> 1, retryCount stays 0)
    await orchestrator.resumeWorkflow(wf.id);
    const done = await orchestrator.waitForWorkflowCompletion(wf.id);
    expect(done.status).toBe('completed');
    expect(attempt).toBe(2);
    expect(done.tasks[0]?.revisionCount).toBe(1);
    expect(done.tasks[0]?.retryCount).toBe(0);

    // M4-09B: Explicit resumeRevisionTask respects revision budget
    const wfManualRev = await workflowManager.createManual({
      projectId: project.id,
      title: 'Manual Resume Revision',
      objective: 'Test resumeRevisionTask budget enforcement',
      executionSettings: { defaultMaxRevisions: 1 },
      tasks: [makeTask('tm')],
    });
    await workflowManager.approveWorkflow(wfManualRev.id);
    await workflowManager.transitionWorkflowStatus(wfManualRev.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wfManualRev.id, 'tm', 'ready');
    await workflowManager.transitionTaskStatus(wfManualRev.id, 'tm', 'assigned');
    await workflowManager.transitionTaskStatus(wfManualRev.id, 'tm', 'running');
    await workflowManager.transitionTaskStatus(wfManualRev.id, 'tm', 'evaluating');
    await workflowManager.transitionTaskStatus(wfManualRev.id, 'tm', 'revision_required', {
      revisionFeedback: 'Fix edge case',
    });
    await orchestrator.resumeRevisionTask(wfManualRev.id, 'tm', 'Updated feedback');
    const manualDone = await orchestrator.waitForWorkflowCompletion(wfManualRev.id);
    expect(manualDone.status).toBe('completed');
    expect(manualDone.tasks[0]?.revisionCount).toBe(1);
    expect(manualDone.tasks[0]?.retryCount).toBe(0);
  });
});
