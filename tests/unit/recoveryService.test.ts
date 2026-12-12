import crypto from 'node:crypto';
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
import { RecoveryService } from '@main/services/orchestration/recoveryService';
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-rec-'));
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

function makeReport(taskId: string, summary = `Completed ${taskId}`): AgentReport {
  return {
    taskId,
    providerId: 'codex',
    summary,
    filesModified: ['src/index.ts'],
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

async function createRestartableEnv(existingDir?: string) {
  const dir = existingDir ?? (await makeTempDir());
  const repoDir = path.join(dir, 'repo');
  await fs.mkdir(repoDir, { recursive: true });
  await fs.writeFile(path.join(repoDir, 'package.json'), '{"name":"repo"}\n', 'utf8');

  const fileService = new ProjectFileService();
  const gitService = new ProjectGitService(fileService);
  const projectWorkspaceService = ProjectWorkspaceService.createFromDirectory(dir, gitService);
  const existingProjects = (await projectWorkspaceService.list()).projects;
  const project =
    existingProjects[0] ??
    (await projectWorkspaceService.add({ rootPath: repoDir, name: 'Recovery Repo' }));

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

  const recovery = new RecoveryService({
    workflowManager,
    orchestratorService: orchestrator,
  });

  return { dir, project, workflowManager, orchestrator, recovery };
}

describe('Phase 4 Milestone 4 Stage D — Persisted Workflow Recovery After Restart', () => {
  it('leaves terminal and draft/awaiting_approval workflows untouched on startup', async () => {
    const { dir, project, workflowManager } = await createRestartableEnv();

    const wfDraft = await workflowManager.createManual({
      projectId: project.id,
      title: 'Awaiting',
      objective: 'Stay awaiting',
      tasks: [makeTask('t1')],
    });
    const wfCancelled = await workflowManager.createManual({
      projectId: project.id,
      title: 'Cancelled',
      objective: 'Stay cancelled',
      tasks: [makeTask('t1')],
    });
    await workflowManager.cancelWorkflow(wfCancelled.id, 'User cancelled', (w) => ({
      workflowId: w.id,
      outcome: 'cancelled',
      summary: 'Cancelled',
      completedTaskIds: [],
      failedTaskIds: [],
      blockedTaskIds: [],
      providersUsed: [],
      filesModified: [],
      remainingIssues: [],
      generatedAt: new Date().toISOString(),
    }));

    // Simulate app restart with fresh instances
    const restarted = await createRestartableEnv(dir);
    const summary = await restarted.recovery.reconcileOnStartup();

    expect(summary.scannedWorkflows).toBe(2);
    expect(summary.reconciledWorkflows).toBe(0);
    expect((await restarted.workflowManager.getOrThrow(wfDraft.id)).status).toBe('awaiting_approval');
    expect((await restarted.workflowManager.getOrThrow(wfCancelled.id)).status).toBe('cancelled');
  });

  it('reconciles an interrupted active workflow idempotently, clears stale run/session IDs, and resumes cleanly', async () => {
    const { dir, project, workflowManager } = await createRestartableEnv();
    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Crash Recovery',
      objective: 'Recover interrupted t2 and run t3',
      executionSettings: { defaultMaxRetries: 2 },
      tasks: [
        makeTask('t1'),
        makeTask('t2', { dependencies: ['t1'] }),
        makeTask('t3', { dependencies: ['t2'] }),
      ],
    });

    await workflowManager.approveWorkflow(wf.id);
    await workflowManager.transitionWorkflowStatus(wf.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'ready');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'assigned');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'running');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'evaluating');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'completed');
    await workflowManager.recordTaskReport(wf.id, 't1', makeReport('t1', 't1 preserved'));

    await workflowManager.transitionTaskStatus(wf.id, 't2', 'ready');
    await workflowManager.transitionTaskStatus(wf.id, 't2', 'assigned');
    await workflowManager.transitionTaskStatus(wf.id, 't2', 'running', {
      executionRunId: 'stale-run-99',
      nativeSessionId: 'stale-session-99',
    });
    await workflowManager.recordTaskReport(wf.id, 't2', makeReport('t2', 'partial before crash'));

    // Simulate restart
    const restarted = await createRestartableEnv(dir);
    const executed: string[] = [];
    restarted.orchestrator.setDispatcher({
      dispatch: async (ctx) => {
        executed.push(ctx.task.id);
        return { status: 'completed', report: makeReport(ctx.task.id) };
      },
    });

    const firstPass = await restarted.recovery.reconcileOnStartup();
    expect(firstPass.reconciledWorkflows).toBe(1);
    expect(firstPass.resumedWorkflowIds).toEqual([]);

    const afterRec = await restarted.workflowManager.getOrThrow(wf.id);
    expect(afterRec.status).toBe('paused');
    expect(afterRec.recoveredAt).toBeTruthy();

    const t1 = afterRec.tasks.find((t) => t.id === 't1')!;
    expect(t1.status).toBe('completed');
    expect(t1.report?.summary).toBe('t1 preserved');

    const t2 = afterRec.tasks.find((t) => t.id === 't2')!;
    expect(t2.status).toBe('ready');
    expect(t2.retryCount).toBe(1);
    expect(t2.executionRunId).toBeNull();
    expect(t2.nativeSessionId).toBeNull();
    expect(t2.lastFailureKind).toBe('interrupted');
    expect(t2.report?.completionStatus).toBe('failed');
    expect(t2.report?.summary).toMatch(/interrupted/i);
    expect(t2.reportHistory).toHaveLength(1);
    expect(t2.reportHistory?.[0]?.summary).toBe('partial before crash');

    // Second startup reconciliation pass must be strictly idempotent
    const secondPass = await restarted.recovery.reconcileOnStartup();
    expect(secondPass.reconciledWorkflows).toBe(0);
    const afterSecond = await restarted.workflowManager.getOrThrow(wf.id);
    expect(afterSecond.tasks.find((t) => t.id === 't2')?.retryCount).toBe(1);

    // Explicit resume runs t2 (fresh) and t3, then completes
    await restarted.orchestrator.resumeWorkflow(wf.id);
    const done = await restarted.orchestrator.waitForWorkflowCompletion(wf.id);
    expect(done.status).toBe('completed');
    expect(executed).toEqual(['t2', 't3']);
  });

  it('settles interrupted workflow as failed when retry budget is exhausted and blocks dependents', async () => {
    const { dir, project, workflowManager } = await createRestartableEnv();
    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Budget Exhausted Crash',
      objective: 'Fail when retry budget is 0',
      executionSettings: { defaultMaxRetries: 0 },
      tasks: [makeTask('t1'), makeTask('t2', { dependencies: ['t1'] })],
    });
    await workflowManager.approveWorkflow(wf.id);
    await workflowManager.transitionWorkflowStatus(wf.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'ready');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'assigned');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'running');

    const restarted = await createRestartableEnv(dir);
    const summary = await restarted.recovery.reconcileOnStartup();
    expect(summary.reconciledWorkflows).toBe(1);

    const settled = await restarted.workflowManager.getOrThrow(wf.id);
    expect(settled.status).toBe('failed');
    expect(settled.tasks.find((t) => t.id === 't1')?.status).toBe('failed');
    expect(settled.tasks.find((t) => t.id === 't2')?.status).toBe('blocked');
    expect(settled.finalReport?.outcome).toBe('failed');
  });

  it('never auto-approves write tasks and never auto-resumes explicitly paused workflows', async () => {
    const { dir, project, workflowManager } = await createRestartableEnv();

    // 1. Running workflow with write task awaiting_approval + interrupted read task
    const wfWrite = await workflowManager.createManual({
      projectId: project.id,
      title: 'Write Approval Preserved',
      objective: 'Keep write task gated',
      tasks: [
        makeTask('r1'),
        makeTask('w1', { roleId: 'developer', writeAccessRequired: true }),
      ],
    });
    await workflowManager.approveWorkflow(wfWrite.id, { allowWriteActions: false });
    await workflowManager.transitionWorkflowStatus(wfWrite.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wfWrite.id, 'r1', 'ready');
    await workflowManager.transitionTaskStatus(wfWrite.id, 'r1', 'assigned');
    await workflowManager.transitionTaskStatus(wfWrite.id, 'r1', 'running');
    await workflowManager.transitionTaskStatus(wfWrite.id, 'w1', 'awaiting_approval');

    // 2. Paused workflow that had an orphaned running task
    const wfPaused = await workflowManager.createManual({
      projectId: project.id,
      title: 'Paused With Orphan',
      objective: 'Stay paused',
      tasks: [makeTask('p1'), makeTask('p2', { dependencies: ['p1'] })],
    });
    await workflowManager.approveWorkflow(wfPaused.id);
    await workflowManager.transitionWorkflowStatus(wfPaused.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wfPaused.id, 'p1', 'ready');
    await workflowManager.transitionTaskStatus(wfPaused.id, 'p1', 'assigned');
    await workflowManager.transitionTaskStatus(wfPaused.id, 'p1', 'running');
    await workflowManager.transitionWorkflowStatus(wfPaused.id, 'paused', 'User paused');

    const restarted = await createRestartableEnv(dir);
    restarted.orchestrator.setDispatcher({
      dispatch: async (ctx) => ({ status: 'completed', report: makeReport(ctx.task.id) }),
    });
    await restarted.recovery.reconcileOnStartup({ autoResumeWorkflows: true });

    const recWrite = await restarted.workflowManager.getOrThrow(wfWrite.id);
    expect(recWrite.tasks.find((t) => t.id === 'w1')?.status).toBe('awaiting_approval');
    expect(recWrite.tasks.find((t) => t.id === 'w1')?.requiresApproval).toBe(true);

    // Repeat reconcileOnStartup({ autoResumeWorkflows: true }) on already-recovered workflow waiting on approval must be a no-op
    const repeatPass = await restarted.recovery.reconcileOnStartup({ autoResumeWorkflows: true });
    expect(repeatPass.reconciledWorkflows).toBe(0);

    const recPaused = await restarted.workflowManager.getOrThrow(wfPaused.id);
    expect(recPaused.status).toBe('paused');
    expect(recPaused.tasks.find((t) => t.id === 'p1')?.status).toBe('ready');
    expect(recPaused.tasks.find((t) => t.id === 'p1')?.retryCount).toBe(1);
  });

  it('auto-resumes safely when autoResumeWorkflows=true without duplicating live in-flight tasks on repeat call', async () => {
    const { dir, project, workflowManager } = await createRestartableEnv();
    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Auto Resume',
      objective: 'Resume automatically',
      tasks: [makeTask('t1')],
    });
    await workflowManager.approveWorkflow(wf.id);
    await workflowManager.transitionWorkflowStatus(wf.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'ready');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'assigned');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'running');

    const restarted = await createRestartableEnv(dir);
    const started = createDeferred<void>();
    const gate = createDeferred<TaskDispatchOutcome>();
    let dispatchCount = 0;

    restarted.orchestrator.setDispatcher({
      dispatch: async () => {
        dispatchCount += 1;
        started.resolve();
        return gate.promise;
      },
    });

    const first = await restarted.recovery.reconcileOnStartup({ autoResumeWorkflows: true });
    expect(first.reconciledWorkflows).toBe(1);
    expect(first.resumedWorkflowIds).toEqual([wf.id]);

    await started.promise;
    expect(dispatchCount).toBe(1);

    // Calling reconcileOnStartup again while t1 is live in-flight must NOT interrupt or duplicate it
    const second = await restarted.recovery.reconcileOnStartup({ autoResumeWorkflows: true });
    expect(second.reconciledWorkflows).toBe(0);
    expect(dispatchCount).toBe(1);

    gate.resolve({ status: 'completed', report: makeReport('t1') });
    const done = await restarted.orchestrator.waitForWorkflowCompletion(wf.id);
    expect(done.status).toBe('completed');
    expect(dispatchCount).toBe(1);
  });

  it('migrates and recovers a persisted v1 active workflow on disk without data loss', async () => {
    const { dir, project } = await createRestartableEnv();
    const wfId = crypto.randomUUID();
    const now = new Date().toISOString();
    const workflowsDir = path.join(dir, 'workflows');
    await fs.mkdir(workflowsDir, { recursive: true });

    await fs.writeFile(
      path.join(workflowsDir, `${project.id}.json`),
      JSON.stringify({
        schemaVersion: 1,
        data: [
          {
            schemaVersion: 1,
            id: wfId,
            projectId: project.id,
            title: 'Legacy Active v1',
            objective: 'Migrate and recover',
            status: 'running',
            mode: 'manual',
            coordinatorProviderId: null,
            coordinatorModelId: null,
            executionSettings: {
              maxConcurrency: 2,
              maxConcurrentWriteTasks: 1,
              defaultMaxRetries: 2,
              defaultTimeoutMs: 60000,
              requireApprovalBeforeRun: true,
              allowWriteActions: false,
              allowOpenCodeAutoApprove: false,
            },
            tasks: [
              {
                id: 't1',
                workflowId: wfId,
                projectId: project.id,
                title: 'Interrupted v1 Task',
                description: 'Was evaluating',
                roleId: 'researcher',
                priority: 'high',
                status: 'evaluating',
                dependencies: [],
                acceptanceCriteria: ['Done'],
                requiresApproval: false,
                writeAccessRequired: false,
                assignedProviderId: 'codex',
                assignedAccountId: null,
                assignmentReason: 'Test',
                executionRunId: 'v1-run',
                associatedTerminalId: null,
                nativeSessionId: 'v1-session',
                retryCount: 0,
                maxRetries: 2,
                revisionFeedback: null,
                report: null,
                evaluation: null,
                error: null,
                logs: [],
                createdAt: now,
                startedAt: now,
                completedAt: null,
              },
            ],
            risks: [],
            planSummary: 'v1 plan',
            finalReport: null,
            history: [],
            createdAt: now,
            updatedAt: now,
            approvedAt: now,
            completedAt: null,
          },
        ],
      }),
      'utf8',
    );

    const restarted = await createRestartableEnv(dir);
    const summary = await restarted.recovery.reconcileOnStartup();
    expect(summary.reconciledWorkflows).toBe(1);

    const recovered = await restarted.workflowManager.getOrThrow(wfId);
    expect(recovered.schemaVersion).toBe(2);
    expect(recovered.status).toBe('paused');
    expect(recovered.tasks[0]?.status).toBe('ready');
    expect(recovered.tasks[0]?.retryCount).toBe(1);
    expect(recovered.tasks[0]?.executionRunId).toBeNull();
    expect(recovered.tasks[0]?.nativeSessionId).toBeNull();
  });

  it('M4-04: resumes a crashed-during-reconciliation workflow on next startup without duplicating disk mutations or recovery events', async () => {
    const { dir, project, workflowManager } = await createRestartableEnv();
    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Crash During Reconciliation',
      objective: 'Resume ready task after crash between write and dispatch',
      tasks: [makeTask('t1')],
    });
    await workflowManager.approveWorkflow(wf.id);
    await workflowManager.transitionWorkflowStatus(wf.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'ready');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'assigned');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'running');

    // Startup #1: writes reconciled state to disk, then fails/crashes before dispatch
    const startup1 = await createRestartableEnv(dir);
    vi.spyOn(startup1.orchestrator, 'resumeRecoveredWorkflow').mockRejectedValueOnce(
      new Error('Simulated crash before dispatch'),
    );
    const firstSummary = await startup1.recovery.reconcileOnStartup({
      autoResumeWorkflows: true,
    });
    expect(firstSummary.reconciledWorkflows).toBe(1);
    expect(firstSummary.resumedWorkflowIds).toEqual([]);

    const mid = await startup1.workflowManager.getOrThrow(wf.id);
    expect(mid.status).toBe('running');
    expect(mid.tasks[0]?.status).toBe('ready');
    expect(mid.tasks[0]?.retryCount).toBe(1);
    const initialRecoveredEvents = mid.history.filter((e) => e.type === 'workflow_recovered').length;
    expect(initialRecoveredEvents).toBe(1);

    // Startup #2: must detect needsResume=true, resume without mutating disk or adding duplicate events
    const startup2 = await createRestartableEnv(dir);
    const started = createDeferred<void>();
    const gate = createDeferred<TaskDispatchOutcome>();
    let dispatches = 0;
    startup2.orchestrator.setDispatcher({
      dispatch: async () => {
        dispatches += 1;
        started.resolve();
        return gate.promise;
      },
    });

    const secondSummary = await startup2.recovery.reconcileOnStartup({
      autoResumeWorkflows: true,
    });
    expect(secondSummary.reconciledWorkflows).toBe(0);
    expect(secondSummary.resumedWorkflowIds).toEqual([wf.id]);
    await started.promise;
    expect(dispatches).toBe(1);

    // Startup #3 while live in-flight must not duplicate execution or events
    const thirdSummary = await startup2.recovery.reconcileOnStartup({
      autoResumeWorkflows: true,
    });
    expect(thirdSummary.reconciledWorkflows).toBe(0);
    expect(thirdSummary.resumedWorkflowIds).toEqual([]);
    expect(dispatches).toBe(1);

    gate.resolve({ status: 'completed', report: makeReport('t1') });
    const done = await startup2.orchestrator.waitForWorkflowCompletion(wf.id);
    expect(done.status).toBe('completed');
    expect(done.tasks[0]?.retryCount).toBe(1);
    expect(done.history.filter((e) => e.type === 'workflow_recovered')).toHaveLength(1);
  });

  it('M4-08B & M4-09A: coalesces concurrent reconcileOnStartup calls, clears rejected single-flight state, and attributes null providerId honestly', async () => {
    const { dir, project, workflowManager } = await createRestartableEnv();
    const wf = await workflowManager.createManual({
      projectId: project.id,
      title: 'Null Provider Attribution',
      objective: 'Do not fabricate codex when assignedProviderId is null',
      tasks: [makeTask('t1')],
    });
    await workflowManager.approveWorkflow(wf.id);
    await workflowManager.transitionWorkflowStatus(wf.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'ready');
    await workflowManager.transitionTaskStatus(wf.id, 't1', 'assigned');

    const restarted = await createRestartableEnv(dir);
    const listAllSpy = vi.spyOn(restarted.workflowManager, 'listAllWithDiagnostics');

    // Simulate transient error first -> must reject and clear inFlightReconcile
    listAllSpy.mockRejectedValueOnce(new Error('Disk temporarily unavailable'));
    await expect(restarted.recovery.reconcileOnStartup()).rejects.toThrow(
      'Disk temporarily unavailable',
    );

    // Concurrent calls after failure share single-flight listAll() and succeed
    listAllSpy.mockClear();
    const [sumA, sumB] = await Promise.all([
      restarted.recovery.reconcileOnStartup(),
      restarted.recovery.reconcileOnStartup(),
    ]);
    expect(listAllSpy).toHaveBeenCalledTimes(1);
    expect(sumA).toEqual(sumB);

    const reconciled = await restarted.workflowManager.getOrThrow(wf.id);
    const report = reconciled.tasks[0]?.report;
    expect(report?.providerId).toBe('unknown');
    expect(report?.evidence).toContain('providerAttributed=false');
  });

  it('M4.1-02 & M4.1-04: isolates corrupt/future-version projects while recovering healthy projects and reports accurate resumed status on cancel race', async () => {
    const { dir, project, workflowManager } = await createRestartableEnv();
    const wfHealthy = await workflowManager.createManual({
      projectId: project.id,
      title: 'Healthy Interrupted',
      objective: 'Recover despite corrupt sibling project',
      tasks: [makeTask('t1')],
    });
    await workflowManager.approveWorkflow(wfHealthy.id);
    await workflowManager.transitionWorkflowStatus(wfHealthy.id, 'running', 'Start');
    await workflowManager.transitionTaskStatus(wfHealthy.id, 't1', 'ready');
    await workflowManager.transitionTaskStatus(wfHealthy.id, 't1', 'assigned');
    await workflowManager.transitionTaskStatus(wfHealthy.id, 't1', 'running');

    // Add corrupt Project A and future-schema Project C beside healthy project
    const workflowsDir = path.join(dir, 'workflows');
    const corruptProj = `aaa-corrupt-${crypto.randomUUID()}`;
    const futureProj = `zzz-future-${crypto.randomUUID()}`;
    const corruptBytes = '{not-valid-json';
    const futureBytes = JSON.stringify({ schemaVersion: 99, data: [] });
    await fs.writeFile(path.join(workflowsDir, `${corruptProj}.json`), corruptBytes, 'utf8');
    await fs.writeFile(path.join(workflowsDir, `${futureProj}.json`), futureBytes, 'utf8');

    const restarted = await createRestartableEnv(dir);
    const summary = await restarted.recovery.reconcileOnStartup();

    expect(summary.reconciledWorkflows).toBe(1);
    expect(summary.skippedCorruptFiles).toHaveLength(2);
    expect(summary.warnings).toHaveLength(2);
    expect((await restarted.workflowManager.getOrThrow(wfHealthy.id)).status).toBe('paused');
    // Corrupt and future-version files remain untouched on disk
    expect(await fs.readFile(path.join(workflowsDir, `${corruptProj}.json`), 'utf8')).toBe(
      corruptBytes,
    );
    expect(await fs.readFile(path.join(workflowsDir, `${futureProj}.json`), 'utf8')).toBe(
      futureBytes,
    );

    // M4.1-04: Cancellation between reconciliation and resumeRecoveredWorkflow() must report resumed: false
    const { dir: dir2, project: proj2, workflowManager: wm2 } = await createRestartableEnv();
    const wfRace = await wm2.createManual({
      projectId: proj2.id,
      title: 'Cancel Before Resume',
      objective: 'Accurate resumed reporting',
      tasks: [makeTask('t1')],
    });
    await wm2.approveWorkflow(wfRace.id);
    await wm2.transitionWorkflowStatus(wfRace.id, 'running', 'Start');
    await wm2.transitionTaskStatus(wfRace.id, 't1', 'ready');
    await wm2.transitionTaskStatus(wfRace.id, 't1', 'assigned');
    await wm2.transitionTaskStatus(wfRace.id, 't1', 'running');

    const raceEnv = await createRestartableEnv(dir2);
    raceEnv.orchestrator.setDispatcher({
      dispatch: async (ctx) => ({ status: 'completed', report: makeReport(ctx.task.id) }),
    });
    const origResume = raceEnv.orchestrator.resumeRecoveredWorkflow.bind(raceEnv.orchestrator);
    vi.spyOn(raceEnv.orchestrator, 'resumeRecoveredWorkflow').mockImplementation(async (id) => {
      await raceEnv.orchestrator.cancelWorkflow(id, 'Cancelled right before resume');
      return origResume(id);
    });

    const raceSummary = await raceEnv.recovery.reconcileOnStartup({ autoResumeWorkflows: true });
    expect(raceSummary.resumedWorkflowIds).toEqual([]);
    const raceReport = raceSummary.reports.find((r) => r.workflowId === wfRace.id);
    expect(raceReport?.resumed).toBe(false);
    expect((await raceEnv.workflowManager.getOrThrow(wfRace.id)).status).toBe('cancelled');
  });
});
