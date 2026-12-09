import type {
  AgentReport,
  AgentRoleDefinition,
  OrchestratedTask,
  ProviderId,
  TaskEvaluationRecord,
  TaskPriority,
  WorkflowFinalReport,
  WorkflowRecord,
} from '@shared/types';
import type { AgentEnvironmentManager } from '../agent/agentEnvironmentManager';
import type { ProviderRegistry } from '../agent/providerRegistry';
import { AppLogger } from '../logging/logger';
import type { ProjectWorkspaceService } from '../project/projectWorkspaceService';
import { validateTaskDependencyGraph } from './orchestrationSchemas';
import type { RoleRegistry } from './roleRegistry';
import { TaskRouter } from './taskRouter';
import type { WorkflowManager } from './workflowManager';

export interface TaskDispatchContext {
  workflow: WorkflowRecord;
  task: OrchestratedTask;
  role: AgentRoleDefinition;
  providerId: ProviderId;
  accountId: string | null;
  projectRootPath: string;
  writeAccessApproved: boolean;
  signal: AbortSignal;
}

export interface TaskDispatchOutcome {
  status: 'completed' | 'failed' | 'blocked' | 'cancelled';
  report?: AgentReport | null;
  error?: string | null;
}

export interface TaskDispatcher {
  dispatch(context: TaskDispatchContext): Promise<TaskDispatchOutcome>;
}

export interface TaskOutcomeEvaluation {
  verdict: 'completed' | 'failed' | 'blocked' | 'cancelled';
  evaluation?: TaskEvaluationRecord | null;
  error?: string | null;
}

export interface TaskOutcomeEvaluator {
  evaluate(
    context: TaskDispatchContext,
    outcome: TaskDispatchOutcome,
  ): Promise<TaskOutcomeEvaluation>;
}

export interface OrchestratorServiceDependencies {
  workflowManager: WorkflowManager;
  roleRegistry: RoleRegistry;
  taskRouter: TaskRouter;
  projectWorkspaceService: ProjectWorkspaceService;
  agentEnvironmentManager: AgentEnvironmentManager;
  providerRegistry: ProviderRegistry;
  dispatcher?: TaskDispatcher;
  evaluator?: TaskOutcomeEvaluator;
  onWorkflowSettled?: (workflow: WorkflowRecord) => void;
}

const PRIORITY_RANK: Record<TaskPriority, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const TERMINAL_OR_BLOCKING_DEPS = new Set(['failed', 'cancelled', 'blocked']);

/**
 * Deterministic workflow scheduler and execution coordinator.
 * Enforces DAG dependencies, explicit approval gates, maxConcurrency, and
 * a hard limit of 1 concurrent write-capable task per project.
 */
export class OrchestratorService {
  private readonly logger = new AppLogger('orchestration:engine');
  private readonly inFlightTaskKeys = new Set<string>();
  private readonly activeWriteTaskByProject = new Map<string, string>();
  private readonly activeProviderCounts = new Map<ProviderId, number>();
  private readonly activeWorkflowProjects = new Map<string, string>();
  private readonly taskControllers = new Map<string, AbortController>();
  private readonly taskTimeouts = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly schedulingState = new Map<string, { running: boolean; rerun: boolean }>();
  private readonly completionWaiters = new Map<string, Array<() => void>>();
  private readonly idleWaiters = new Map<string, Array<() => void>>();

  private dispatcher: TaskDispatcher | null;
  private evaluator: TaskOutcomeEvaluator | null;

  constructor(private readonly deps: OrchestratorServiceDependencies) {
    this.dispatcher = deps.dispatcher ?? null;
    this.evaluator = deps.evaluator ?? null;
  }

  setDispatcher(dispatcher: TaskDispatcher): void {
    this.dispatcher = dispatcher;
  }

  setEvaluator(evaluator: TaskOutcomeEvaluator): void {
    this.evaluator = evaluator;
  }

  private taskKey(workflowId: string, taskId: string): string {
    return `${workflowId}::${taskId}`;
  }

  private countInFlightForWorkflow(workflowId: string): number {
    const prefix = `${workflowId}::`;
    let count = 0;
    for (const key of this.inFlightTaskKeys) {
      if (key.startsWith(prefix)) {
        count += 1;
      }
    }
    return count;
  }

  private incrementProviderCount(providerId: ProviderId): void {
    this.activeProviderCounts.set(providerId, (this.activeProviderCounts.get(providerId) ?? 0) + 1);
  }

  private decrementProviderCount(providerId: ProviderId): void {
    const next = (this.activeProviderCounts.get(providerId) ?? 1) - 1;
    if (next <= 0) {
      this.activeProviderCounts.delete(providerId);
    } else {
      this.activeProviderCounts.set(providerId, next);
    }
  }

  async startWorkflow(workflowId: string): Promise<WorkflowRecord> {
    if (!this.dispatcher) {
      throw new Error('Cannot start workflow without a registered TaskDispatcher.');
    }

    const workflow = await this.deps.workflowManager.getOrThrow(workflowId);
    const dag = validateTaskDependencyGraph(workflow.tasks);
    if (!dag.valid) {
      throw new Error(`Workflow failed DAG validation: ${dag.errors.join('; ')}`);
    }

    if (workflow.executionSettings.requireApprovalBeforeRun && !workflow.approvedAt) {
      throw new Error(
        `Workflow "${workflow.title}" requires explicit user approval before execution.`,
      );
    }

    let current = workflow;
    if (workflow.status === 'awaiting_approval' || workflow.status === 'paused') {
      current = await this.deps.workflowManager.transitionWorkflowStatus(
        workflowId,
        'running',
        workflow.status === 'paused' ? 'Workflow resumed.' : 'Workflow execution started.',
      );
    } else if (workflow.status !== 'running') {
      throw new Error(`Cannot start workflow in status "${workflow.status}".`);
    }

    this.activeWorkflowProjects.set(workflow.id, workflow.projectId);
    await this.scheduleWorkflow(workflowId);
    return this.deps.workflowManager.getOrThrow(workflowId);
  }

  async approveAndContinueTask(workflowId: string, taskId: string): Promise<WorkflowRecord> {
    const updated = await this.deps.workflowManager.approveTask(workflowId, taskId);
    if (updated.status === 'running') {
      await this.scheduleWorkflow(workflowId);
    }
    return this.deps.workflowManager.getOrThrow(workflowId);
  }

  async pauseWorkflow(workflowId: string): Promise<WorkflowRecord> {
    const updated = await this.deps.workflowManager.transitionWorkflowStatus(
      workflowId,
      'paused',
      'Workflow paused by user; in-flight tasks will finish cleanly.',
    );
    return updated;
  }

  async resumeWorkflow(workflowId: string): Promise<WorkflowRecord> {
    if (!this.dispatcher) {
      throw new Error('Cannot resume workflow without a registered TaskDispatcher.');
    }
    const wf = await this.deps.workflowManager.getOrThrow(workflowId);
    if (wf.status === 'running') {
      await this.scheduleWorkflow(workflowId);
      return this.deps.workflowManager.getOrThrow(workflowId);
    }
    const resumed = await this.deps.workflowManager.transitionWorkflowStatus(
      workflowId,
      'running',
      'Workflow resumed.',
    );
    this.activeWorkflowProjects.set(resumed.id, resumed.projectId);
    await this.scheduleWorkflow(workflowId);
    return this.deps.workflowManager.getOrThrow(workflowId);
  }

  async cancelWorkflow(workflowId: string, reason = 'Cancelled by user.'): Promise<WorkflowRecord> {
    const prefix = `${workflowId}::`;
    for (const [key, controller] of this.taskControllers.entries()) {
      if (key.startsWith(prefix)) {
        controller.abort(reason);
      }
    }
    for (const [key, timer] of this.taskTimeouts.entries()) {
      if (key.startsWith(prefix)) {
        clearTimeout(timer);
        this.taskTimeouts.delete(key);
      }
    }

    const wf = await this.deps.workflowManager.getOrThrow(workflowId);
    for (const task of wf.tasks) {
      if (
        task.status !== 'completed' &&
        task.status !== 'failed' &&
        task.status !== 'cancelled'
      ) {
        await this.deps.workflowManager.transitionTaskStatus(workflowId, task.id, 'cancelled', {
          reason,
        });
      }
    }

    const refreshed = await this.deps.workflowManager.getOrThrow(workflowId);
    const report = this.buildFinalReport(refreshed, 'cancelled', reason);
    await this.deps.workflowManager.setFinalReport(workflowId, report);

    let finalWorkflow = refreshed;
    if (
      refreshed.status !== 'completed' &&
      refreshed.status !== 'failed' &&
      refreshed.status !== 'cancelled'
    ) {
      finalWorkflow = await this.deps.workflowManager.transitionWorkflowStatus(
        workflowId,
        'cancelled',
        reason,
      );
    }

    this.activeWorkflowProjects.delete(workflowId);
    this.resolveWaiters(this.idleWaiters, workflowId);
    this.resolveWaiters(this.completionWaiters, workflowId);
    this.deps.onWorkflowSettled?.(finalWorkflow);
    return finalWorkflow;
  }

  async cancelTask(
    workflowId: string,
    taskId: string,
    reason = 'Task cancelled by user.',
  ): Promise<WorkflowRecord> {
    const key = this.taskKey(workflowId, taskId);
    const controller = this.taskControllers.get(key);
    if (controller) {
      controller.abort(reason);
    }
    const timer = this.taskTimeouts.get(key);
    if (timer) {
      clearTimeout(timer);
      this.taskTimeouts.delete(key);
    }

    const wf = await this.deps.workflowManager.getOrThrow(workflowId);
    const task = wf.tasks.find((t) => t.id === taskId);
    if (
      task &&
      task.status !== 'completed' &&
      task.status !== 'failed' &&
      task.status !== 'cancelled'
    ) {
      await this.deps.workflowManager.transitionTaskStatus(workflowId, taskId, 'cancelled', {
        reason,
      });
    }

    if (wf.status === 'running') {
      await this.scheduleWorkflow(workflowId);
    }
    return this.deps.workflowManager.getOrThrow(workflowId);
  }

  async retryTask(workflowId: string, taskId: string, reason: string): Promise<WorkflowRecord> {
    await this.deps.workflowManager.incrementTaskRetry(workflowId, taskId, reason);
    await this.deps.workflowManager.transitionTaskStatus(workflowId, taskId, 'ready', {
      reason: `Retry scheduled: ${reason}`,
      error: null,
    });
    const wf = await this.deps.workflowManager.getOrThrow(workflowId);
    if (wf.status === 'failed') {
      await this.deps.workflowManager.transitionWorkflowStatus(
        workflowId,
        'running',
        `Workflow reopened for task "${taskId}" retry.`,
      );
    }
    this.activeWorkflowProjects.set(wf.id, wf.projectId);
    await this.scheduleWorkflow(workflowId);
    return this.deps.workflowManager.getOrThrow(workflowId);
  }

  waitForWorkflowCompletion(workflowId: string): Promise<WorkflowRecord> {
    return new Promise((resolve) => {
      const check = async () => {
        const wf = await this.deps.workflowManager.getOrThrow(workflowId);
        if (wf.status === 'completed' || wf.status === 'failed' || wf.status === 'cancelled') {
          resolve(wf);
          return;
        }
        const list = this.completionWaiters.get(workflowId) ?? [];
        list.push(() => {
          void this.deps.workflowManager.getOrThrow(workflowId).then(resolve);
        });
        this.completionWaiters.set(workflowId, list);
      };
      void check();
    });
  }

  waitForWorkflowIdle(workflowId: string): Promise<WorkflowRecord> {
    return new Promise((resolve) => {
      const list = this.idleWaiters.get(workflowId) ?? [];
      list.push(() => {
        void this.deps.workflowManager.getOrThrow(workflowId).then(resolve);
      });
      this.idleWaiters.set(workflowId, list);
    });
  }

  disposeAll(): void {
    for (const controller of this.taskControllers.values()) {
      controller.abort('Orchestrator disposed');
    }
    this.taskControllers.clear();
    for (const timer of this.taskTimeouts.values()) {
      clearTimeout(timer);
    }
    this.taskTimeouts.clear();
    this.inFlightTaskKeys.clear();
    this.activeWriteTaskByProject.clear();
    this.activeProviderCounts.clear();
    this.activeWorkflowProjects.clear();
  }

  private resolveWaiters(map: Map<string, Array<() => void>>, workflowId: string): void {
    const waiters = map.get(workflowId);
    if (!waiters || waiters.length === 0) {
      return;
    }
    map.delete(workflowId);
    for (const fn of waiters) {
      fn();
    }
  }

  async scheduleWorkflow(workflowId: string): Promise<void> {
    const state = this.schedulingState.get(workflowId);
    if (state?.running) {
      state.rerun = true;
      return;
    }

    const entry = { running: true, rerun: false };
    this.schedulingState.set(workflowId, entry);

    try {
      do {
        entry.rerun = false;
        await this.runSchedulingTick(workflowId);
      } while (entry.rerun);
    } finally {
      this.schedulingState.delete(workflowId);
    }
  }

  private async runSchedulingTick(workflowId: string): Promise<void> {
    let wf = await this.deps.workflowManager.getOrThrow(workflowId);
    if (wf.status !== 'running') {
      return;
    }

    const dag = validateTaskDependencyGraph(wf.tasks);
    if (!dag.valid) {
      throw new Error(`Workflow DAG became invalid: ${dag.errors.join('; ')}`);
    }
    const topoIndex = new Map<string, number>();
    dag.topologicalOrder.forEach((id, index) => topoIndex.set(id, index));

    // Step A: Propagate upstream failure/block/cancel to pending or awaiting_approval tasks
    for (const task of wf.tasks) {
      if (task.status !== 'pending' && task.status !== 'awaiting_approval') {
        continue;
      }
      const failedDep = task.dependencies.find((depId) => {
        const dep = wf.tasks.find((t) => t.id === depId);
        return dep && TERMINAL_OR_BLOCKING_DEPS.has(dep.status);
      });
      if (failedDep) {
        wf = await this.deps.workflowManager.transitionTaskStatus(workflowId, task.id, 'blocked', {
          reason: `Blocked because dependency "${failedDep}" did not complete.`,
        });
      }
    }

    // Step B: Promote pending tasks whose dependencies are all completed
    for (const task of wf.tasks) {
      if (task.status !== 'pending') {
        continue;
      }
      const allDepsCompleted = task.dependencies.every((depId) => {
        const dep = wf.tasks.find((t) => t.id === depId);
        return dep?.status === 'completed';
      });
      if (!allDepsCompleted) {
        continue;
      }

      const needsWriteApproval =
        task.writeAccessRequired &&
        (task.requiresApproval || !wf.executionSettings.allowWriteActions);

      if (needsWriteApproval) {
        wf = await this.deps.workflowManager.transitionTaskStatus(
          workflowId,
          task.id,
          'awaiting_approval',
          {
            reason: `Write-capable task "${task.title}" requires explicit approval before execution.`,
          },
        );
      } else {
        wf = await this.deps.workflowManager.transitionTaskStatus(workflowId, task.id, 'ready', {
          reason: `All dependencies satisfied; task "${task.title}" is ready.`,
        });
      }
    }

    // Step C: Sort runnable ready tasks deterministically
    const readyTasks = wf.tasks
      .filter((t) => t.status === 'ready' && !this.inFlightTaskKeys.has(this.taskKey(workflowId, t.id)))
      .sort((a, b) => {
        const pDiff = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
        if (pDiff !== 0) return pDiff;
        const tDiff = (topoIndex.get(a.id) ?? 0) - (topoIndex.get(b.id) ?? 0);
        if (tDiff !== 0) return tDiff;
        return a.id.localeCompare(b.id);
      });

    // Step D: Dispatch up to maxConcurrency while enforcing 1 concurrent write task per project
    let activeForWorkflow = this.countInFlightForWorkflow(workflowId);
    const project = await this.deps.projectWorkspaceService.getProjectOrThrow(wf.projectId);

    for (const task of readyTasks) {
      if (activeForWorkflow >= wf.executionSettings.maxConcurrency) {
        break;
      }

      const key = this.taskKey(workflowId, task.id);
      if (this.inFlightTaskKeys.has(key)) {
        continue;
      }

      if (task.writeAccessRequired && this.activeWriteTaskByProject.has(wf.projectId)) {
        continue;
      }

      // Reserve slots synchronously before any await to prevent race conditions
      this.inFlightTaskKeys.add(key);
      if (task.writeAccessRequired) {
        this.activeWriteTaskByProject.set(wf.projectId, key);
      }
      activeForWorkflow += 1;

      let assignedProvider: ProviderId | null = null;
      try {
        const latestWf = await this.deps.workflowManager.getOrThrow(workflowId);
        if (latestWf.status !== 'running') {
          this.releaseTaskReservations(key, wf.projectId, null);
          activeForWorkflow -= 1;
          break;
        }

        const role = this.deps.roleRegistry.getOrThrow(task.roleId);
        const slots = await this.deps.agentEnvironmentManager.ensureProjectEnvironments(project);
        const candidates = TaskRouter.buildCandidatesFromEnvironments(
          slots,
          this.deps.providerRegistry,
          this.activeProviderCounts,
        );
        const decision = this.deps.taskRouter.routeTask(task, role, candidates);

        if (!decision.routed || !decision.providerId) {
          this.releaseTaskReservations(key, wf.projectId, null);
          activeForWorkflow -= 1;
          wf = await this.deps.workflowManager.transitionTaskStatus(
            workflowId,
            task.id,
            'blocked',
            { reason: decision.reason },
          );
          continue;
        }

        assignedProvider = decision.providerId;
        this.incrementProviderCount(assignedProvider);

        await this.deps.workflowManager.assignTask(workflowId, task.id, {
          providerId: assignedProvider,
          accountId: decision.accountId,
          reason: decision.reason,
        });
        await this.deps.workflowManager.transitionTaskStatus(workflowId, task.id, 'assigned', {
          reason: `Assigned to ${assignedProvider}.`,
        });
        wf = await this.deps.workflowManager.transitionTaskStatus(workflowId, task.id, 'running', {
          reason: `Dispatched to ${assignedProvider}.`,
        });

        const runningTask = wf.tasks.find((t) => t.id === task.id)!;
        const dispatchContextBase = {
          workflow: wf,
          task: runningTask,
          role,
          providerId: assignedProvider,
          accountId: decision.accountId,
          projectRootPath: project.rootPath,
          writeAccessApproved: task.writeAccessRequired && !task.requiresApproval,
        };

        void this.executeDispatchedTask(key, dispatchContextBase);
      } catch (error) {
        this.releaseTaskReservations(key, wf.projectId, assignedProvider);
        activeForWorkflow -= 1;
        this.logger.error('Failed to dispatch task', {
          workflowId,
          taskId: task.id,
          error: error instanceof Error ? error.message : String(error),
        });
        const currentTask = (await this.deps.workflowManager.getOrThrow(workflowId)).tasks.find(
          (t) => t.id === task.id,
        );
        if (currentTask && currentTask.status !== 'failed' && currentTask.status !== 'cancelled') {
          await this.deps.workflowManager.transitionTaskStatus(workflowId, task.id, 'failed', {
            error: error instanceof Error ? error.message : String(error),
            reason: 'Task dispatch failed.',
          });
        }
      }
    }

    // Step E: Settlement check
    const settledCheckWf = await this.deps.workflowManager.getOrThrow(workflowId);
    if (settledCheckWf.status !== 'running') {
      return;
    }

    const remainingInFlight = this.countInFlightForWorkflow(workflowId);
    if (remainingInFlight > 0) {
      return;
    }

    const hasWaitingApproval = settledCheckWf.tasks.some((t) => t.status === 'awaiting_approval');
    if (hasWaitingApproval) {
      this.resolveWaiters(this.idleWaiters, workflowId);
      return;
    }

    const hasReadyWaitingOnProjectWriteLock = settledCheckWf.tasks.some(
      (t) =>
        t.status === 'ready' &&
        t.writeAccessRequired &&
        this.activeWriteTaskByProject.has(settledCheckWf.projectId),
    );
    if (hasReadyWaitingOnProjectWriteLock) {
      return;
    }

    const hasPendingOrReady = settledCheckWf.tasks.some(
      (t) => t.status === 'pending' || t.status === 'ready',
    );
    if (hasPendingOrReady) {
      const state = this.schedulingState.get(workflowId);
      if (state) {
        state.rerun = true;
      }
      return;
    }

    // All tasks are settled (completed, failed, blocked, cancelled)
    const allCompleted = settledCheckWf.tasks.every((t) => t.status === 'completed');
    const someCompleted = settledCheckWf.tasks.some((t) => t.status === 'completed');
    const outcome = allCompleted ? 'completed' : someCompleted ? 'partial' : 'failed';
    const finalReport = this.buildFinalReport(settledCheckWf, outcome);
    await this.deps.workflowManager.setFinalReport(workflowId, finalReport);

    const terminalStatus = allCompleted ? 'completed' : 'failed';
    const finalWf = await this.deps.workflowManager.transitionWorkflowStatus(
      workflowId,
      terminalStatus,
      finalReport.summary,
    );
    this.activeWorkflowProjects.delete(workflowId);
    this.resolveWaiters(this.idleWaiters, workflowId);
    this.resolveWaiters(this.completionWaiters, workflowId);
    this.deps.onWorkflowSettled?.(finalWf);
  }

  private releaseTaskReservations(
    taskKey: string,
    projectId: string,
    providerId: ProviderId | null,
  ): void {
    this.inFlightTaskKeys.delete(taskKey);
    if (this.activeWriteTaskByProject.get(projectId) === taskKey) {
      this.activeWriteTaskByProject.delete(projectId);
    }
    if (providerId) {
      this.decrementProviderCount(providerId);
    }
  }

  private async executeDispatchedTask(
    taskKey: string,
    baseContext: Omit<TaskDispatchContext, 'signal'>,
  ): Promise<void> {
    const { workflow, task, providerId } = baseContext;
    const controller = new AbortController();
    this.taskControllers.set(taskKey, controller);

    let timedOut = false;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      controller.abort(`Task "${task.id}" timed out after ${workflow.executionSettings.defaultTimeoutMs}ms`);
    }, workflow.executionSettings.defaultTimeoutMs);
    this.taskTimeouts.set(taskKey, timeoutTimer);

    const heldProjectWriteLock = this.activeWriteTaskByProject.get(workflow.projectId) === taskKey;

    try {
      const context: TaskDispatchContext = { ...baseContext, signal: controller.signal };
      const outcome = await this.dispatcher!.dispatch(context);

      clearTimeout(timeoutTimer);
      this.taskTimeouts.delete(taskKey);

      const latestBeforeEval = await this.deps.workflowManager.getOrThrow(workflow.id);
      const currentTask = latestBeforeEval.tasks.find((t) => t.id === task.id);
      if (!currentTask || currentTask.status === 'cancelled') {
        return;
      }

      if (timedOut) {
        await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'failed', {
          error: `Task timed out after ${workflow.executionSettings.defaultTimeoutMs}ms`,
          reason: 'Task execution timed out.',
        });
        return;
      }

      if (controller.signal.aborted || outcome.status === 'cancelled') {
        await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'cancelled', {
          reason: outcome.error ?? 'Task cancelled during execution.',
        });
        return;
      }

      if (outcome.report) {
        await this.deps.workflowManager.recordTaskReport(workflow.id, task.id, outcome.report);
      }

      await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'evaluating', {
        reason: `Evaluating outcome from ${providerId}.`,
      });

      let finalVerdict: TaskOutcomeEvaluation = {
        verdict: outcome.status,
        error: outcome.error ?? null,
      };

      if (this.evaluator) {
        finalVerdict = await this.evaluator.evaluate(context, outcome);
      }

      const latestAfterEval = await this.deps.workflowManager.getOrThrow(workflow.id);
      const evalTask = latestAfterEval.tasks.find((t) => t.id === task.id);
      if (!evalTask || evalTask.status === 'cancelled') {
        return;
      }

      if (controller.signal.aborted) {
        await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'cancelled', {
          reason: 'Task cancelled during evaluation.',
        });
        return;
      }

      if (finalVerdict.evaluation) {
        await this.deps.workflowManager.recordTaskEvaluation(
          workflow.id,
          task.id,
          finalVerdict.evaluation,
        );
      }

      await this.deps.workflowManager.transitionTaskStatus(
        workflow.id,
        task.id,
        finalVerdict.verdict,
        {
          error: finalVerdict.error ?? null,
          reason: `Task settled as ${finalVerdict.verdict}.`,
        },
      );
    } catch (error) {
      clearTimeout(timeoutTimer);
      this.taskTimeouts.delete(taskKey);

      const latest = await this.deps.workflowManager.getOrThrow(workflow.id);
      const currentTask = latest.tasks.find((t) => t.id === task.id);
      if (!currentTask || currentTask.status === 'cancelled' || currentTask.status === 'failed') {
        return;
      }

      if (controller.signal.aborted && !timedOut) {
        await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'cancelled', {
          reason: 'Task aborted.',
        });
      } else {
        await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'failed', {
          error: timedOut
            ? `Task timed out after ${workflow.executionSettings.defaultTimeoutMs}ms`
            : error instanceof Error
              ? error.message
              : String(error),
          reason: timedOut ? 'Task execution timed out.' : 'Task execution threw an error.',
        });
      }
    } finally {
      clearTimeout(timeoutTimer);
      this.taskTimeouts.delete(taskKey);
      this.taskControllers.delete(taskKey);
      this.releaseTaskReservations(taskKey, workflow.projectId, providerId);

      await this.scheduleWorkflow(workflow.id);

      if (heldProjectWriteLock) {
        for (const [otherWorkflowId, otherProjectId] of this.activeWorkflowProjects.entries()) {
          if (otherWorkflowId !== workflow.id && otherProjectId === workflow.projectId) {
            await this.scheduleWorkflow(otherWorkflowId);
          }
        }
      }
    }
  }

  private buildFinalReport(
    workflow: WorkflowRecord,
    outcome: WorkflowFinalReport['outcome'],
    overrideSummary?: string,
  ): WorkflowFinalReport {
    const completedTaskIds: string[] = [];
    const failedTaskIds: string[] = [];
    const blockedTaskIds: string[] = [];
    const providersUsed = new Set<ProviderId>();
    const filesModified = new Set<string>();
    const remainingIssues: string[] = [];

    for (const task of workflow.tasks) {
      if (task.assignedProviderId) {
        providersUsed.add(task.assignedProviderId);
      }
      if (task.report) {
        for (const file of task.report.filesModified) {
          filesModified.add(file);
        }
      }
      if (task.status === 'completed') {
        completedTaskIds.push(task.id);
      } else if (task.status === 'failed') {
        failedTaskIds.push(task.id);
        remainingIssues.push(`${task.id}: ${task.error ?? 'Failed'}`);
      } else if (task.status === 'blocked') {
        blockedTaskIds.push(task.id);
        remainingIssues.push(`${task.id}: Blocked`);
      } else if (task.status === 'cancelled') {
        remainingIssues.push(`${task.id}: Cancelled`);
      }
    }

    const summary =
      overrideSummary ??
      `Workflow "${workflow.title}" ${outcome}: ${completedTaskIds.length}/${workflow.tasks.length} task(s) completed, ${failedTaskIds.length} failed, ${blockedTaskIds.length} blocked.`;

    return {
      workflowId: workflow.id,
      outcome,
      summary,
      completedTaskIds,
      failedTaskIds,
      blockedTaskIds,
      providersUsed: Array.from(providersUsed),
      filesModified: Array.from(filesModified),
      remainingIssues,
      generatedAt: new Date().toISOString(),
    };
  }
}
