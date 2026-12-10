import type {
  AgentEnvironmentSlot,
  AgentReport,
  AgentRoleDefinition,
  OrchestratedTask,
  ProviderId,
  TaskEvaluationRecord,
  TaskFailureKind,
  TaskPriority,
  WorkflowFinalReport,
  WorkflowRecord,
  WorkflowRoutingPreview,
  WorkflowTaskStatus,
} from '@shared/types';
import type { AccountManager } from '../agent/accountManager';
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
  workingDirectory?: string;
  writeAccessApproved: boolean;
  signal: AbortSignal;
}

export interface TaskDispatchOutcome {
  status: 'completed' | 'failed' | 'blocked' | 'cancelled';
  report?: AgentReport | null;
  error?: string | null;
  executionRunId?: string | null;
  nativeSessionId?: string | null;
}

export interface TaskDispatcher {
  dispatch(context: TaskDispatchContext): Promise<TaskDispatchOutcome>;
}

export interface TaskOutcomeEvaluation {
  verdict: 'completed' | 'revision_required' | 'failed' | 'blocked' | 'cancelled';
  evaluation?: TaskEvaluationRecord | null;
  revisionFeedback?: string | null;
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
  accountManager?: AccountManager;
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
const SETTLED_TASK_STATUSES = new Set<WorkflowTaskStatus>([
  'completed',
  'failed',
  'blocked',
  'cancelled',
]);

const PERMANENT_FAILURE_PATTERNS = [
  /requires explicit approval/i,
  /write access/i,
  /write-capable task/i,
  /not approved/i,
  /approval required/i,
  /headless write execution is disabled/i,
  /unsupported_write/i,
  /does not support headless/i,
  /unsupported headless/i,
  /account selection/i,
  /unsupported account/i,
  /account not found/i,
  /not authenticated/i,
  /not installed/i,
  /executable not found/i,
  /missing_credentials/i,
  /invalid_credentials/i,
  /\bunauthorized\b/i,
  /\bforbidden\b/i,
  /escapes project root/i,
  /does not exist/i,
  /not a directory/i,
  /unsupported windows script/i,
];

/**
 * Classifies an execution failure deterministically so permanent capability,
 * approval, authentication, and security errors are never auto-retried.
 */
export function classifyExecutionFailure(params: {
  status?: TaskDispatchOutcome['status'];
  error?: string | null;
  timedOut?: boolean;
  aborted?: boolean;
}): TaskFailureKind {
  if ((params.aborted && !params.timedOut) || params.status === 'cancelled') {
    return 'cancelled';
  }
  if (params.timedOut) {
    return 'timeout';
  }
  const msg = params.error ?? '';
  if (PERMANENT_FAILURE_PATTERNS.some((pattern) => pattern.test(msg))) {
    return 'permanent';
  }
  return 'transient';
}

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
  private readonly completionWaiters = new Map<
    string,
    Array<(workflow?: WorkflowRecord) => void>
  >();
  private readonly idleWaiters = new Map<string, Array<(workflow?: WorkflowRecord) => void>>();
  private readonly pendingProjectWakeups = new Map<string, Set<string>>();
  private readonly cancellingWorkflows = new Set<string>();
  private readonly cancellingProjects = new Set<string>();
  private readonly inFlightProjectCancels = new Map<string, Promise<WorkflowRecord[]>>();
  private readonly inFlightStarts = new Map<string, Promise<WorkflowRecord>>();
  private readonly inFlightResumes = new Map<string, Promise<WorkflowRecord>>();
  private shuttingDown = false;

  private dispatcher: TaskDispatcher | null;
  private evaluator: TaskOutcomeEvaluator | null;

  constructor(private readonly deps: OrchestratorServiceDependencies) {
    this.dispatcher = deps.dispatcher ?? null;
    this.evaluator = deps.evaluator ?? null;
  }

  get isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  /**
   * Idempotently begins graceful application shutdown: stops new scheduling/dispatch,
   * clears timers/wakeups, and aborts active task controllers while preserving
   * persisted running state for startup RecoveryService reconciliation.
   */
  beginShutdown(options: { abortControllers?: boolean } = {}): void {
    const abortControllers = options.abortControllers ?? true;
    if (!this.shuttingDown) {
      this.shuttingDown = true;
      for (const timer of this.taskTimeouts.values()) {
        clearTimeout(timer);
      }
      this.taskTimeouts.clear();
      this.pendingProjectWakeups.clear();
    }
    if (abortControllers) {
      for (const controller of this.taskControllers.values()) {
        controller.abort('Application shutting down');
      }
    }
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

  private normalizeProjectKey(projectId: string): string {
    return projectId.trim();
  }

  private isProjectCancelling(projectId: string): boolean {
    return this.cancellingProjects.has(this.normalizeProjectKey(projectId));
  }

  isTaskInFlight(workflowId: string, taskId: string): boolean {
    return this.inFlightTaskKeys.has(this.taskKey(workflowId, taskId));
  }

  /**
   * Resumes scheduling for a persisted workflow that was reconciled into
   * 'running' state after application restart.
   */
  async resumeRecoveredWorkflow(workflowId: string): Promise<WorkflowRecord> {
    if (this.shuttingDown) {
      throw new Error('Orchestrator is shutting down.');
    }
    if (!this.dispatcher) {
      throw new Error('Cannot resume recovered workflow without a registered TaskDispatcher.');
    }
    const current = await this.deps.workflowManager.getOrThrow(workflowId);
    if (current.status !== 'running') {
      return current;
    }
    if (!this.cancellingWorkflows.has(workflowId) && !this.isProjectCancelling(current.projectId)) {
      this.activeWorkflowProjects.set(current.id, current.projectId);
      await this.scheduleWorkflow(workflowId);
    }
    return this.deps.workflowManager.getOrThrow(workflowId);
  }

  async previewWorkflowRouting(
    projectId: string,
    workflowId: string,
  ): Promise<WorkflowRoutingPreview> {
    const project = await this.deps.projectWorkspaceService.getProjectOrThrow(projectId);
    const workflow = await this.deps.workflowManager.get(project.id, workflowId);
    if (!workflow) {
      throw new Error(`Workflow "${workflowId}" not found for project "${project.id}".`);
    }

    const slots = await this.deps.agentEnvironmentManager.ensureProjectEnvironments(project);
    const accountIdsByProvider = await this.resolveAccountIdsByProvider(slots);
    const candidates = TaskRouter.buildCandidatesFromEnvironments(
      slots,
      this.deps.providerRegistry,
      this.activeProviderCounts,
      accountIdsByProvider,
    );

    const tasks = workflow.tasks.map((task) => {
      const role =
        this.deps.roleRegistry.get(task.roleId) ??
        this.deps.roleRegistry.getOrThrow('developer');
      const decision = this.deps.taskRouter.routeTask(task, role, candidates);
      return {
        taskId: task.id,
        roleId: task.roleId,
        writeAccessRequired: task.writeAccessRequired,
        routed: decision.routed,
        providerId: decision.providerId,
        accountId: decision.accountId,
        reason: decision.reason,
        considered: decision.considered,
      };
    });

    return {
      workflowId: workflow.id,
      projectId: workflow.projectId,
      generatedAt: new Date().toISOString(),
      tasks,
    };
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
    if (this.shuttingDown) {
      throw new Error('Orchestrator is shutting down.');
    }
    if (!this.dispatcher) {
      throw new Error('Cannot start workflow without a registered TaskDispatcher.');
    }

    const existingStart = this.inFlightStarts.get(workflowId);
    if (existingStart) {
      return existingStart;
    }

    const startPromise = (async () => {
      const workflow = await this.deps.workflowManager.getOrThrow(workflowId);
      if (this.isProjectCancelling(workflow.projectId)) {
        throw new Error(
          `Cannot start workflow "${workflowId}" while project "${workflow.projectId}" is being cancelled.`,
        );
      }
      const dag = validateTaskDependencyGraph(workflow.tasks);
      if (!dag.valid) {
        throw new Error(`Workflow failed DAG validation: ${dag.errors.join('; ')}`);
      }

      const { workflow: current } = await this.deps.workflowManager.ensureWorkflowRunning(
        workflowId,
        {
          allowedFromStatuses: ['awaiting_approval', 'paused'],
          requireApproved: true,
          messageForStatus: (fromStatus) =>
            fromStatus === 'paused' ? 'Workflow resumed.' : 'Workflow execution started.',
        },
      );

      if (
        !this.cancellingWorkflows.has(workflowId) &&
        !this.isProjectCancelling(current.projectId) &&
        !this.shuttingDown
      ) {
        this.activeWorkflowProjects.set(current.id, current.projectId);
        await this.scheduleWorkflow(workflowId);
      }
      return this.deps.workflowManager.getOrThrow(workflowId);
    })().finally(() => {
      this.inFlightStarts.delete(workflowId);
    });

    this.inFlightStarts.set(workflowId, startPromise);
    return startPromise;
  }

  async approveAndContinueTask(workflowId: string, taskId: string): Promise<WorkflowRecord> {
    if (this.shuttingDown) {
      throw new Error('Orchestrator is shutting down.');
    }
    if (this.cancellingWorkflows.has(workflowId)) {
      throw new Error(
        `Cannot approve task "${taskId}" while workflow "${workflowId}" is cancelling.`,
      );
    }
    const existing = await this.deps.workflowManager.getOrThrow(workflowId);
    if (this.isProjectCancelling(existing.projectId)) {
      throw new Error(
        `Cannot approve task "${taskId}" while project "${existing.projectId}" is being cancelled.`,
      );
    }
    const updated = await this.deps.workflowManager.approveTask(workflowId, taskId);
    if (updated.status === 'running' && !this.isProjectCancelling(updated.projectId)) {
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
    if (this.shuttingDown) {
      throw new Error('Orchestrator is shutting down.');
    }
    if (!this.dispatcher) {
      throw new Error('Cannot resume workflow without a registered TaskDispatcher.');
    }

    const existingResume = this.inFlightResumes.get(workflowId);
    if (existingResume) {
      return existingResume;
    }

    const resumePromise = (async () => {
      const existing = await this.deps.workflowManager.getOrThrow(workflowId);
      if (this.isProjectCancelling(existing.projectId)) {
        throw new Error(
          `Cannot resume workflow "${workflowId}" while project "${existing.projectId}" is being cancelled.`,
        );
      }
      const { workflow: resumed } = await this.deps.workflowManager.ensureWorkflowRunning(
        workflowId,
        {
          allowedFromStatuses: ['paused'],
          requireApproved: true,
          messageForStatus: () => 'Workflow resumed.',
        },
      );

      if (
        !this.cancellingWorkflows.has(workflowId) &&
        !this.isProjectCancelling(resumed.projectId) &&
        !this.shuttingDown
      ) {
        this.activeWorkflowProjects.set(resumed.id, resumed.projectId);
        await this.deps.workflowManager.resumeDeferredRevisions(workflowId);
        await this.scheduleWorkflow(workflowId);
      }
      return this.deps.workflowManager.getOrThrow(workflowId);
    })().finally(() => {
      this.inFlightResumes.delete(workflowId);
    });

    this.inFlightResumes.set(workflowId, resumePromise);
    return resumePromise;
  }

  private abortWorkflowTasks(workflowId: string, reason: string): void {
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
  }

  async cancelWorkflow(workflowId: string, reason = 'Cancelled by user.'): Promise<WorkflowRecord> {
    this.cancellingWorkflows.add(workflowId);
    try {
      this.abortWorkflowTasks(workflowId, reason);

      const { workflow: finalWorkflow, transitioned } =
        await this.deps.workflowManager.cancelWorkflow(workflowId, reason, (wf) =>
          this.buildFinalReport(wf, 'cancelled', reason),
        );

      // Abort any task controller registered while the project lock was awaited
      this.abortWorkflowTasks(workflowId, reason);

      this.activeWorkflowProjects.delete(workflowId);
      this.resolveWaiters(this.idleWaiters, workflowId, finalWorkflow);
      this.resolveWaiters(this.completionWaiters, workflowId, finalWorkflow);
      if (transitioned) {
        this.deps.onWorkflowSettled?.(finalWorkflow);
      }
      return finalWorkflow;
    } finally {
      this.cancellingWorkflows.delete(workflowId);
    }
  }

  async cancelTask(
    workflowId: string,
    taskId: string,
    reason = 'Task cancelled by user.',
  ): Promise<WorkflowRecord> {
    const key = this.taskKey(workflowId, taskId);
    const abortAndClear = (): void => {
      const controller = this.taskControllers.get(key);
      if (controller) {
        controller.abort(reason);
      }
      const timer = this.taskTimeouts.get(key);
      if (timer) {
        clearTimeout(timer);
        this.taskTimeouts.delete(key);
      }
    };

    abortAndClear();
    const { workflow } = await this.deps.workflowManager.cancelTask(workflowId, taskId, reason);
    abortAndClear();

    if (workflow.status === 'running' && !this.isProjectCancelling(workflow.projectId)) {
      await this.scheduleWorkflow(workflowId);
    }
    return this.deps.workflowManager.getOrThrow(workflowId);
  }

  async cancelProjectWorkflows(
    projectId: string,
    reason = 'Project workflows cancelled.',
  ): Promise<WorkflowRecord[]> {
    const projectKey = this.normalizeProjectKey(projectId);
    const existingCancel = this.inFlightProjectCancels.get(projectKey);
    if (existingCancel) {
      return existingCancel;
    }

    const NON_TERMINAL_STATUSES = new Set([
      'draft',
      'awaiting_approval',
      'running',
      'paused',
    ]);

    this.cancellingProjects.add(projectKey);
    let cancelPromise: Promise<WorkflowRecord[]> | null = null;
    cancelPromise = (async () => {
      const cancelledById = new Map<string, WorkflowRecord>();
      const errorSet = new Set<string>();

      const collectTargets = async (): Promise<Set<string>> => {
        const ids = new Set<string>();
        for (const [workflowId, activeProjectId] of this.activeWorkflowProjects.entries()) {
          if (this.normalizeProjectKey(activeProjectId) === projectKey) {
            ids.add(workflowId);
          }
        }
        for (const inFlightId of [
          ...this.inFlightStarts.keys(),
          ...this.inFlightResumes.keys(),
        ]) {
          try {
            const wf = await this.deps.workflowManager.getById(inFlightId);
            if (
              wf &&
              this.normalizeProjectKey(wf.projectId) === projectKey &&
              NON_TERMINAL_STATUSES.has(wf.status)
            ) {
              ids.add(wf.id);
            }
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            this.logger.warn('Failed to inspect in-flight workflow during project cancellation', {
              projectId,
              workflowId: inFlightId,
              error: msg,
            });
            errorSet.add(`${inFlightId}: ${msg}`);
            const activeProj = this.activeWorkflowProjects.get(inFlightId);
            if (activeProj && this.normalizeProjectKey(activeProj) === projectKey) {
              ids.add(inFlightId);
            }
          }
        }
        try {
          const persisted = await this.deps.workflowManager.listByProject(projectId);
          for (const wf of persisted) {
            if (NON_TERMINAL_STATUSES.has(wf.status)) {
              ids.add(wf.id);
            }
          }
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          this.logger.warn('Failed to list persisted workflows during project cancellation', {
            projectId,
            error: msg,
          });
          errorSet.add(`listByProject: ${msg}`);
        }
        return ids;
      };

      try {
        // Up to two passes so any concurrent start/resume racing before cancellingProjects took effect is caught.
        for (let pass = 0; pass < 2; pass++) {
          const targetIds = await collectTargets();
          const inFlightWaiters: Array<Promise<unknown>> = [];
          for (const workflowId of targetIds) {
            const startPromise = this.inFlightStarts.get(workflowId);
            if (startPromise) inFlightWaiters.push(startPromise);
            const resumePromise = this.inFlightResumes.get(workflowId);
            if (resumePromise) inFlightWaiters.push(resumePromise);
          }

          let cancelledAny = false;
          for (const workflowId of targetIds) {
            try {
              const wf = await this.cancelWorkflow(workflowId, reason);
              cancelledById.set(wf.id, wf);
              cancelledAny = true;
            } catch (error) {
              const msg = error instanceof Error ? error.message : String(error);
              this.logger.warn('Failed to cancel project workflow', {
                projectId,
                workflowId,
                error: msg,
              });
              errorSet.add(`${workflowId}: ${msg}`);
            }
          }

          if (inFlightWaiters.length > 0) {
            await Promise.allSettled(inFlightWaiters);
            continue;
          }
          if (!cancelledAny) {
            break;
          }
        }

        if (errorSet.size > 0) {
          const errors = Array.from(errorSet);
          throw new Error(
            `Failed to cancel ${errors.length} workflow(s) for project "${projectId}": ${errors.join('; ')}`,
          );
        }

        return Array.from(cancelledById.values());
      } finally {
        this.cancellingProjects.delete(projectKey);
        if (this.inFlightProjectCancels.get(projectKey) === cancelPromise) {
          this.inFlightProjectCancels.delete(projectKey);
        }
      }
    })();

    this.inFlightProjectCancels.set(projectKey, cancelPromise);
    return cancelPromise;
  }

  async retryTask(workflowId: string, taskId: string, reason: string): Promise<WorkflowRecord> {
    if (this.shuttingDown) {
      throw new Error('Orchestrator is shutting down.');
    }
    if (this.cancellingWorkflows.has(workflowId)) {
      throw new Error(`Cannot retry task "${taskId}" while workflow "${workflowId}" is cancelling.`);
    }
    const existing = await this.deps.workflowManager.getOrThrow(workflowId);
    if (this.isProjectCancelling(existing.projectId)) {
      throw new Error(
        `Cannot retry task "${taskId}" while project "${existing.projectId}" is being cancelled.`,
      );
    }

    const outcome = await this.deps.workflowManager.retryTaskAtomic(workflowId, taskId, {
      reason,
      auto: false,
    });
    if (!outcome.retried) {
      throw new Error(outcome.message);
    }

    if (
      outcome.workflow.status === 'running' &&
      !this.cancellingWorkflows.has(workflowId) &&
      !this.isProjectCancelling(outcome.workflow.projectId)
    ) {
      this.activeWorkflowProjects.set(outcome.workflow.id, outcome.workflow.projectId);
      await this.scheduleWorkflow(workflowId);
    }
    return this.deps.workflowManager.getOrThrow(workflowId);
  }

  /**
   * Explicitly resumes a task sitting in 'revision_required' (for example after
   * a pause or manual intervention) while respecting revision budgets and approvals.
   */
  async resumeRevisionTask(
    workflowId: string,
    taskId: string,
    revisionFeedback?: string,
  ): Promise<WorkflowRecord> {
    if (this.shuttingDown) {
      throw new Error('Orchestrator is shutting down.');
    }
    if (this.cancellingWorkflows.has(workflowId)) {
      throw new Error(
        `Cannot resume revision for task "${taskId}" while workflow "${workflowId}" is cancelling.`,
      );
    }
    const existing = await this.deps.workflowManager.getOrThrow(workflowId);
    if (this.isProjectCancelling(existing.projectId)) {
      throw new Error(
        `Cannot resume revision for task "${taskId}" while project "${existing.projectId}" is being cancelled.`,
      );
    }

    const res = await this.deps.workflowManager.scheduleTaskRevision(
      workflowId,
      taskId,
      revisionFeedback,
    );
    if (!res.scheduled) {
      if (res.reason === 'budget_exhausted') {
        throw new Error(`Revision budget exhausted for task "${taskId}".`);
      }
      if (res.reason === 'workflow_not_running') {
        throw new Error(
          `Cannot resume revision for task "${taskId}" while workflow status is "${res.workflow.status}".`,
        );
      }
      throw new Error(
        `Cannot resume revision for task "${taskId}" from status "${res.nextStatus}".`,
      );
    }

    if (
      !this.shuttingDown &&
      !this.cancellingWorkflows.has(workflowId) &&
      !this.isProjectCancelling(res.workflow.projectId)
    ) {
      this.activeWorkflowProjects.set(res.workflow.id, res.workflow.projectId);
      await this.scheduleWorkflow(workflowId);
    }
    return this.deps.workflowManager.getOrThrow(workflowId);
  }

  waitForWorkflowCompletion(workflowId: string): Promise<WorkflowRecord> {
    return new Promise((resolve, reject) => {
      let settled = false;

      const settleResolve = (workflow: WorkflowRecord): void => {
        if (settled) return;
        settled = true;
        this.removeWaiter(this.completionWaiters, workflowId, waiter);
        resolve(workflow);
      };

      const settleReject = (error: unknown): void => {
        if (settled) return;
        settled = true;
        this.removeWaiter(this.completionWaiters, workflowId, waiter);
        reject(error);
      };

      const waiter = (workflow?: WorkflowRecord): void => {
        if (workflow) {
          settleResolve(workflow);
          return;
        }
        void this.deps.workflowManager.getOrThrow(workflowId).then(settleResolve, settleReject);
      };

      // Register waiter synchronously before reading state so completion cannot be missed
      const list = this.completionWaiters.get(workflowId) ?? [];
      list.push(waiter);
      this.completionWaiters.set(workflowId, list);

      void this.deps.workflowManager.getOrThrow(workflowId).then((wf) => {
        if (wf.status === 'completed' || wf.status === 'failed' || wf.status === 'cancelled') {
          settleResolve(wf);
        }
      }, settleReject);
    });
  }

  waitForWorkflowIdle(workflowId: string): Promise<WorkflowRecord> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const waiter = (workflow?: WorkflowRecord): void => {
        if (settled) return;
        settled = true;
        this.removeWaiter(this.idleWaiters, workflowId, waiter);
        if (workflow) {
          resolve(workflow);
          return;
        }
        void this.deps.workflowManager.getOrThrow(workflowId).then(resolve, reject);
      };

      const list = this.idleWaiters.get(workflowId) ?? [];
      list.push(waiter);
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
    this.pendingProjectWakeups.clear();
    this.cancellingWorkflows.clear();
    this.inFlightStarts.clear();
    this.inFlightResumes.clear();
  }

  private removeWaiter(
    map: Map<string, Array<(workflow?: WorkflowRecord) => void>>,
    workflowId: string,
    waiter: (workflow?: WorkflowRecord) => void,
  ): void {
    const waiters = map.get(workflowId);
    if (!waiters) {
      return;
    }
    const next = waiters.filter((fn) => fn !== waiter);
    if (next.length === 0) {
      map.delete(workflowId);
    } else {
      map.set(workflowId, next);
    }
  }

  private resolveWaiters(
    map: Map<string, Array<(workflow?: WorkflowRecord) => void>>,
    workflowId: string,
    workflow?: WorkflowRecord,
  ): void {
    const waiters = map.get(workflowId);
    if (!waiters || waiters.length === 0) {
      return;
    }
    map.delete(workflowId);
    for (const fn of waiters) {
      fn(workflow);
    }
  }

  async scheduleWorkflow(workflowId: string): Promise<void> {
    if (this.shuttingDown) {
      return;
    }
    const state = this.schedulingState.get(workflowId);
    if (state?.running) {
      state.rerun = true;
      return;
    }

    const entry = { running: true, rerun: false };
    this.schedulingState.set(workflowId, entry);

    try {
      do {
        if (this.shuttingDown) {
          break;
        }
        entry.rerun = false;
        await this.runSchedulingTick(workflowId);
      } while (entry.rerun && !this.shuttingDown);
    } finally {
      this.schedulingState.delete(workflowId);
    }
  }

  private async resolveAccountIdsByProvider(
    slots: ReadonlyArray<AgentEnvironmentSlot>,
  ): Promise<Map<ProviderId, string | null>> {
    const result = new Map<ProviderId, string | null>();
    if (!this.deps.accountManager) {
      return result;
    }

    const allAccounts = await this.deps.accountManager.list();
    for (const slot of slots) {
      if (result.has(slot.providerId)) {
        continue;
      }
      const candidates = allAccounts.filter(
        (acct) =>
          acct.providerId === slot.providerId &&
          (acct.availability === 'available' || acct.availability === 'unknown') &&
          this.deps.accountManager!.evaluateHeadlessAccountSelection(acct).supported,
      );
      const preferred =
        candidates.find((acct) => acct.availability === 'available') ?? candidates[0] ?? null;
      result.set(slot.providerId, preferred ? preferred.id : null);
    }
    return result;
  }

  private async runSchedulingTick(workflowId: string): Promise<void> {
    if (this.shuttingDown) {
      return;
    }
    let wf = await this.deps.workflowManager.getOrThrow(workflowId);
    if (
      wf.status !== 'running' ||
      this.cancellingWorkflows.has(workflowId) ||
      this.isProjectCancelling(wf.projectId) ||
      this.shuttingDown
    ) {
      return;
    }

    const dag = validateTaskDependencyGraph(wf.tasks);
    if (!dag.valid) {
      throw new Error(`Workflow DAG became invalid: ${dag.errors.join('; ')}`);
    }
    const topoIndex = new Map<string, number>();
    dag.topologicalOrder.forEach((id, index) => topoIndex.set(id, index));

    let madeCascadingProgress = false;

    // Step A0: Unblock dependency-blocked tasks whose upstream dependencies have all completed
    const { workflow: unblockedWf, unblockedTaskIds } =
      await this.deps.workflowManager.unblockDependencyTasks(workflowId);
    if (unblockedTaskIds.length > 0) {
      wf = unblockedWf;
      madeCascadingProgress = true;
    }

    // Step A: Propagate upstream failure/block/cancel in topological order
    for (const taskId of dag.topologicalOrder) {
      const task = wf.tasks.find((t) => t.id === taskId);
      if (!task || (task.status !== 'pending' && task.status !== 'awaiting_approval')) {
        continue;
      }
      const failedDep = task.dependencies.find((depId) => {
        const dep = wf.tasks.find((t) => t.id === depId);
        return dep && TERMINAL_OR_BLOCKING_DEPS.has(dep.status);
      });
      if (failedDep) {
        wf = await this.deps.workflowManager.transitionTaskStatus(workflowId, task.id, 'blocked', {
          reason: `Blocked because dependency "${failedDep}" did not complete.`,
          blockedReasonKind: 'dependency',
        });
        madeCascadingProgress = true;
      }
    }

    // Step B: Enforce approval gates & promote pending tasks whose dependencies are all completed
    for (const taskId of dag.topologicalOrder) {
      const task = wf.tasks.find((t) => t.id === taskId);
      if (!task) {
        continue;
      }

      if (task.status === 'ready' && task.writeAccessRequired && task.requiresApproval) {
        wf = await this.deps.workflowManager.transitionTaskStatus(
          workflowId,
          task.id,
          'awaiting_approval',
          {
            reason: `Write-capable task "${task.title}" requires explicit approval before execution.`,
          },
        );
        madeCascadingProgress = true;
        continue;
      }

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

      const needsWriteApproval = task.writeAccessRequired && task.requiresApproval;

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
      madeCascadingProgress = true;
    }

    // Step C: Sort runnable ready tasks deterministically
    const readyTasks = wf.tasks
      .filter(
        (t) =>
          t.status === 'ready' &&
          !this.inFlightTaskKeys.has(this.taskKey(workflowId, t.id)) &&
          !(t.writeAccessRequired && t.requiresApproval),
      )
      .sort((a, b) => {
        const pDiff = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
        if (pDiff !== 0) return pDiff;
        const tDiff = (topoIndex.get(a.id) ?? 0) - (topoIndex.get(b.id) ?? 0);
        if (tDiff !== 0) return tDiff;
        return a.id.localeCompare(b.id);
      });

    // Step D: Dispatch up to maxConcurrency while enforcing 1 concurrent write task per project
    let activeForWorkflow = this.countInFlightForWorkflow(workflowId);
    let releasedProjectWriteLock = false;
    const tickProjectId = wf.projectId;
    const project = await this.deps.projectWorkspaceService.getProjectOrThrow(tickProjectId);

    try {
      for (const task of readyTasks) {
        if (this.cancellingWorkflows.has(workflowId)) {
          break;
        }
        if (activeForWorkflow >= wf.executionSettings.maxConcurrency) {
          break;
        }

        const key = this.taskKey(workflowId, task.id);
        if (this.inFlightTaskKeys.has(key)) {
          continue;
        }

        if (task.writeAccessRequired && this.activeWriteTaskByProject.has(tickProjectId)) {
          continue;
        }

        // Reserve slots synchronously before any await to prevent race conditions
        this.inFlightTaskKeys.add(key);
        if (task.writeAccessRequired) {
          this.activeWriteTaskByProject.set(tickProjectId, key);
        }
        activeForWorkflow += 1;

        let assignedProvider: ProviderId | null = null;
        try {
          const latestWf = await this.deps.workflowManager.getOrThrow(workflowId);
          if (latestWf.status !== 'running' || this.cancellingWorkflows.has(workflowId)) {
            releasedProjectWriteLock =
              this.releaseTaskReservations(key, tickProjectId, null) || releasedProjectWriteLock;
            activeForWorkflow -= 1;
            break;
          }
          const latestTask = latestWf.tasks.find((t) => t.id === task.id);
          if (
            !latestTask ||
            latestTask.status !== 'ready' ||
            (latestTask.writeAccessRequired && latestTask.requiresApproval)
          ) {
            releasedProjectWriteLock =
              this.releaseTaskReservations(key, tickProjectId, null) || releasedProjectWriteLock;
            activeForWorkflow -= 1;
            continue;
          }

          const role = this.deps.roleRegistry.getOrThrow(latestTask.roleId);
          const slots = await this.deps.agentEnvironmentManager.ensureProjectEnvironments(project);

          const postEnvWf = await this.deps.workflowManager.getOrThrow(workflowId);
          if (postEnvWf.status !== 'running' || this.cancellingWorkflows.has(workflowId)) {
            releasedProjectWriteLock =
              this.releaseTaskReservations(key, tickProjectId, null) || releasedProjectWriteLock;
            activeForWorkflow -= 1;
            break;
          }
          const postEnvTask = postEnvWf.tasks.find((t) => t.id === task.id);
          if (
            !postEnvTask ||
            postEnvTask.status !== 'ready' ||
            (postEnvTask.writeAccessRequired && postEnvTask.requiresApproval)
          ) {
            releasedProjectWriteLock =
              this.releaseTaskReservations(key, tickProjectId, null) || releasedProjectWriteLock;
            activeForWorkflow -= 1;
            continue;
          }

          const accountIdsByProvider = await this.resolveAccountIdsByProvider(slots);
          const candidates = TaskRouter.buildCandidatesFromEnvironments(
            slots,
            this.deps.providerRegistry,
            this.activeProviderCounts,
            accountIdsByProvider,
          );
          const decision = this.deps.taskRouter.routeTask(postEnvTask, role, candidates);

          if (!decision.routed || !decision.providerId) {
            releasedProjectWriteLock =
              this.releaseTaskReservations(key, tickProjectId, null) || releasedProjectWriteLock;
            activeForWorkflow -= 1;
            wf = await this.deps.workflowManager.transitionTaskStatus(
              workflowId,
              task.id,
              'blocked',
              { reason: decision.reason, blockedReasonKind: 'routing' },
            );
            madeCascadingProgress = true;
            continue;
          }

          if (this.shuttingDown || this.cancellingWorkflows.has(workflowId)) {
            releasedProjectWriteLock =
              this.releaseTaskReservations(key, tickProjectId, null) || releasedProjectWriteLock;
            activeForWorkflow -= 1;
            break;
          }

          assignedProvider = decision.providerId;
          const effectiveAccountId = postEnvTask.assignedAccountId ?? decision.accountId;
          this.incrementProviderCount(assignedProvider);

          await this.deps.workflowManager.assignTask(workflowId, task.id, {
            providerId: assignedProvider,
            accountId: effectiveAccountId,
            reason: decision.reason,
          });
          await this.deps.workflowManager.transitionTaskStatus(workflowId, task.id, 'assigned', {
            reason: `Assigned to ${assignedProvider}.`,
          });
          wf = await this.deps.workflowManager.transitionTaskStatus(workflowId, task.id, 'running', {
            reason: `Dispatched to ${assignedProvider}.`,
          });

          if (this.cancellingWorkflows.has(workflowId) || this.shuttingDown) {
            releasedProjectWriteLock =
              this.releaseTaskReservations(key, tickProjectId, assignedProvider) ||
              releasedProjectWriteLock;
            activeForWorkflow -= 1;
            break;
          }

          const runningTask = wf.tasks.find((t) => t.id === task.id)!;
          const dispatchContextBase = {
            workflow: wf,
            task: runningTask,
            role,
            providerId: assignedProvider,
            accountId: effectiveAccountId,
            projectRootPath: project.rootPath,
            writeAccessApproved: runningTask.writeAccessRequired && !runningTask.requiresApproval,
          };

          void this.executeDispatchedTask(key, dispatchContextBase);
        } catch (error) {
          releasedProjectWriteLock =
            this.releaseTaskReservations(key, tickProjectId, assignedProvider) ||
            releasedProjectWriteLock;
          activeForWorkflow -= 1;

          const latestOnError = await this.deps.workflowManager.getOrThrow(workflowId);
          const currentTask = latestOnError.tasks.find((t) => t.id === task.id);
          if (
            latestOnError.status !== 'running' ||
            this.cancellingWorkflows.has(workflowId) ||
            !currentTask ||
            currentTask.status === 'cancelled' ||
            currentTask.status === 'failed' ||
            currentTask.status === 'completed'
          ) {
            if (latestOnError.status !== 'running' || this.cancellingWorkflows.has(workflowId)) {
              break;
            }
            continue;
          }

          this.logger.error('Failed to dispatch task', {
            workflowId,
            taskId: task.id,
            error: error instanceof Error ? error.message : String(error),
          });
          const fallbackStatus =
            currentTask.status === 'assigned' ||
            currentTask.status === 'running' ||
            currentTask.status === 'evaluating'
              ? 'failed'
              : 'blocked';
          await this.deps.workflowManager.transitionTaskStatus(
            workflowId,
            task.id,
            fallbackStatus,
            {
              error: error instanceof Error ? error.message : String(error),
              reason: 'Task dispatch failed.',
            },
          );
          madeCascadingProgress = true;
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

      if (settledCheckWf.tasks.every((t) => SETTLED_TASK_STATUSES.has(t.status))) {
        const allCompleted = settledCheckWf.tasks.every((t) => t.status === 'completed');
        const someCompleted = settledCheckWf.tasks.some((t) => t.status === 'completed');
        const outcome = allCompleted ? 'completed' : someCompleted ? 'partial' : 'failed';
        const terminalStatus = allCompleted ? 'completed' : 'failed';
        const { workflow: finalWf, settled } = await this.deps.workflowManager.settleWorkflow(
          workflowId,
          terminalStatus,
          (w) => this.buildFinalReport(w, outcome),
        );
        if (settled) {
          this.activeWorkflowProjects.delete(workflowId);
          this.resolveWaiters(this.idleWaiters, workflowId, finalWf);
          this.resolveWaiters(this.completionWaiters, workflowId, finalWf);
          this.deps.onWorkflowSettled?.(finalWf);
        }
        return;
      }

      if (madeCascadingProgress) {
        const state = this.schedulingState.get(workflowId);
        if (state) {
          state.rerun = true;
        }
        return;
      }

      const hasReadyWaitingOnProjectWriteLock = settledCheckWf.tasks.some(
        (t) =>
          t.status === 'ready' &&
          t.writeAccessRequired &&
          !t.requiresApproval &&
          this.activeWriteTaskByProject.has(settledCheckWf.projectId),
      );
      if (hasReadyWaitingOnProjectWriteLock) {
        return;
      }

      const hasWaitingApproval = settledCheckWf.tasks.some(
        (t) => t.status === 'awaiting_approval',
      );
      if (!hasWaitingApproval) {
        this.logger.warn('Workflow scheduling stopped with no schedulable tasks', {
          workflowId,
          taskStatuses: settledCheckWf.tasks.map((t) => ({ id: t.id, status: t.status })),
        });
      }
      this.resolveWaiters(this.idleWaiters, workflowId, settledCheckWf);
    } finally {
      if (releasedProjectWriteLock) {
        this.scheduleSiblingProjectWakeup(tickProjectId, workflowId);
      }
    }
  }

  private releaseTaskReservations(
    taskKey: string,
    projectId: string,
    providerId: ProviderId | null,
  ): boolean {
    this.inFlightTaskKeys.delete(taskKey);
    let releasedProjectWriteLock = false;
    if (this.activeWriteTaskByProject.get(projectId) === taskKey) {
      this.activeWriteTaskByProject.delete(projectId);
      releasedProjectWriteLock = true;
    }
    if (providerId) {
      this.decrementProviderCount(providerId);
    }
    return releasedProjectWriteLock;
  }

  private scheduleSiblingProjectWakeup(projectId: string, excludeWorkflowId: string): void {
    if (this.activeWriteTaskByProject.has(projectId)) {
      return;
    }
    const siblingIds: string[] = [];
    for (const [otherWorkflowId, otherProjectId] of this.activeWorkflowProjects.entries()) {
      if (otherWorkflowId !== excludeWorkflowId && otherProjectId === projectId) {
        siblingIds.push(otherWorkflowId);
      }
    }
    if (siblingIds.length === 0) {
      return;
    }

    let pending = this.pendingProjectWakeups.get(projectId);
    const shouldScheduleFlush = !pending;
    if (!pending) {
      pending = new Set<string>();
      this.pendingProjectWakeups.set(projectId, pending);
    }
    for (const id of siblingIds) {
      pending.add(id);
    }

    if (shouldScheduleFlush) {
      void Promise.resolve().then(() => this.flushProjectWakeup(projectId));
    }
  }

  private async flushProjectWakeup(projectId: string): Promise<void> {
    const targets = this.pendingProjectWakeups.get(projectId);
    if (!targets || targets.size === 0) {
      this.pendingProjectWakeups.delete(projectId);
      return;
    }
    this.pendingProjectWakeups.delete(projectId);

    for (const workflowId of targets) {
      if (this.activeWriteTaskByProject.has(projectId)) {
        break;
      }
      if (this.activeWorkflowProjects.get(workflowId) !== projectId) {
        continue;
      }
      try {
        await this.scheduleWorkflow(workflowId);
      } catch (error) {
        this.logger.error('Failed to wake sibling workflow on project write-lock release', {
          projectId,
          workflowId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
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

    try {
      if (this.cancellingWorkflows.has(workflow.id) || this.shuttingDown) {
        controller.abort(this.shuttingDown ? 'Application shutting down' : 'Workflow cancellation in progress.');
        return;
      }

      const context: TaskDispatchContext = { ...baseContext, signal: controller.signal };
      const outcome = await this.dispatcher!.dispatch(context);

      clearTimeout(timeoutTimer);
      this.taskTimeouts.delete(taskKey);

      if (this.shuttingDown) {
        return;
      }

      const latestBeforeEval = await this.deps.workflowManager.getOrThrow(workflow.id);
      const currentTask = latestBeforeEval.tasks.find((t) => t.id === task.id);
      if (!currentTask || currentTask.status === 'cancelled') {
        return;
      }

      const metadataOpts = {
        ...(outcome.executionRunId !== undefined ? { executionRunId: outcome.executionRunId } : {}),
        ...(outcome.nativeSessionId !== undefined ? { nativeSessionId: outcome.nativeSessionId } : {}),
      };

      if (timedOut) {
        if (outcome.report) {
          await this.deps.workflowManager.recordTaskReport(workflow.id, task.id, outcome.report);
        }
        await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'failed', {
          error: `Task timed out after ${workflow.executionSettings.defaultTimeoutMs}ms`,
          reason: 'Task execution timed out.',
          lastFailureKind: 'timeout',
          ...metadataOpts,
        });
        return;
      }

      if (controller.signal.aborted || outcome.status === 'cancelled') {
        if (outcome.report) {
          await this.deps.workflowManager.recordTaskReport(workflow.id, task.id, outcome.report);
        }
        await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'cancelled', {
          reason: outcome.error ?? 'Task cancelled during execution.',
          lastFailureKind: 'cancelled',
          ...metadataOpts,
        });
        return;
      }

      if (outcome.report) {
        await this.deps.workflowManager.recordTaskReport(workflow.id, task.id, outcome.report);
      }

      await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'evaluating', {
        reason: `Evaluating outcome from ${providerId}.`,
        ...metadataOpts,
      });

      let finalVerdict: TaskOutcomeEvaluation = {
        verdict: outcome.status,
        error: outcome.error ?? null,
      };

      if (this.evaluator) {
        finalVerdict = await this.evaluator.evaluate(context, outcome);
      }

      if (this.shuttingDown) {
        return;
      }

      const latestAfterEval = await this.deps.workflowManager.getOrThrow(workflow.id);
      const evalTask = latestAfterEval.tasks.find((t) => t.id === task.id);
      if (
        !evalTask ||
        evalTask.status !== 'evaluating' ||
        timedOut ||
        this.cancellingWorkflows.has(workflow.id)
      ) {
        return;
      }

      if (controller.signal.aborted) {
        await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'cancelled', {
          reason: 'Task cancelled during evaluation.',
          lastFailureKind: 'cancelled',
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

      if (finalVerdict.verdict === 'revision_required') {
        const feedback =
          finalVerdict.revisionFeedback ??
          finalVerdict.evaluation?.revisionFeedback ??
          finalVerdict.evaluation?.summary ??
          finalVerdict.error ??
          'Revision required by evaluation.';

        await this.deps.workflowManager.transitionTaskStatus(
          workflow.id,
          task.id,
          'revision_required',
          {
            revisionFeedback: feedback,
            error: finalVerdict.error ?? null,
            reason: 'Evaluation requested revision.',
          },
        );

        if (!this.cancellingWorkflows.has(workflow.id) && !controller.signal.aborted) {
          const revResult = await this.deps.workflowManager.scheduleTaskRevision(
            workflow.id,
            task.id,
            feedback,
          );
          if (!revResult.scheduled && revResult.reason === 'budget_exhausted') {
            const latestRevTask = revResult.workflow.tasks.find((t) => t.id === task.id);
            const revCount = latestRevTask?.revisionCount ?? 0;
            const maxRev =
              latestRevTask?.maxRevisions ??
              revResult.workflow.executionSettings.defaultMaxRevisions ??
              2;
            await this.deps.workflowManager.transitionTaskStatus(
              workflow.id,
              task.id,
              'failed',
              {
                error: `Revision limit exhausted (${revCount}/${maxRev}): ${
                  finalVerdict.evaluation?.summary ?? feedback
                }`.slice(0, 4000),
                reason: `Revision budget exhausted (${revCount}/${maxRev}).`,
                lastFailureKind: 'permanent',
              },
            );
          }
        }
        return;
      }

      if (finalVerdict.verdict === 'failed') {
        const failureKind = classifyExecutionFailure({
          status: outcome.status,
          error: finalVerdict.error ?? outcome.error,
          timedOut,
          aborted: controller.signal.aborted,
        });
        await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'failed', {
          error: finalVerdict.error ?? outcome.error ?? 'Task execution failed.',
          reason: `Task settled as failed (${failureKind}).`,
          lastFailureKind: failureKind,
        });

        await this.maybeAutoRetryTransientFailure(
          workflow.id,
          task.id,
          failureKind,
          finalVerdict.error ?? outcome.error ?? 'Transient execution failure',
          controller.signal,
        );
        return;
      }

      await this.deps.workflowManager.transitionTaskStatus(
        workflow.id,
        task.id,
        finalVerdict.verdict,
        {
          error: finalVerdict.error ?? null,
          reason: `Task settled as ${finalVerdict.verdict}.`,
          ...(finalVerdict.verdict === 'blocked' ? { blockedReasonKind: 'evaluator' } : {}),
        },
      );
    } catch (error) {
      clearTimeout(timeoutTimer);
      this.taskTimeouts.delete(taskKey);

      if (this.shuttingDown) {
        return;
      }

      const latest = await this.deps.workflowManager.getOrThrow(workflow.id);
      const currentTask = latest.tasks.find((t) => t.id === task.id);
      if (
        !currentTask ||
        currentTask.status === 'cancelled' ||
        currentTask.status === 'failed' ||
        currentTask.status === 'completed'
      ) {
        return;
      }

      if (controller.signal.aborted && !timedOut) {
        await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'cancelled', {
          reason: 'Task aborted.',
          lastFailureKind: 'cancelled',
        });
      } else {
        const errorMessage = timedOut
          ? `Task timed out after ${workflow.executionSettings.defaultTimeoutMs}ms`
          : error instanceof Error
            ? error.message
            : String(error);
        const failureKind = classifyExecutionFailure({
          status: 'failed',
          error: errorMessage,
          timedOut,
          aborted: controller.signal.aborted,
        });
        await this.deps.workflowManager.transitionTaskStatus(workflow.id, task.id, 'failed', {
          error: errorMessage,
          reason: timedOut ? 'Task execution timed out.' : 'Task execution threw an error.',
          lastFailureKind: failureKind,
        });
        await this.maybeAutoRetryTransientFailure(
          workflow.id,
          task.id,
          failureKind,
          errorMessage,
          controller.signal,
        );
      }
    } finally {
      clearTimeout(timeoutTimer);
      this.taskTimeouts.delete(taskKey);
      this.taskControllers.delete(taskKey);
      const releasedProjectWriteLock = this.releaseTaskReservations(
        taskKey,
        workflow.projectId,
        providerId,
      );

      if (!this.shuttingDown) {
        await this.scheduleWorkflow(workflow.id);

        if (releasedProjectWriteLock) {
          this.scheduleSiblingProjectWakeup(workflow.projectId, workflow.id);
        }
      }
    }
  }

  private async maybeAutoRetryTransientFailure(
    workflowId: string,
    taskId: string,
    failureKind: TaskFailureKind,
    reason: string,
    signal: AbortSignal,
  ): Promise<void> {
    if (
      failureKind !== 'transient' ||
      signal.aborted ||
      this.cancellingWorkflows.has(workflowId)
    ) {
      return;
    }

    try {
      await this.deps.workflowManager.retryTaskAtomic(workflowId, taskId, {
        reason: `Auto-retry after transient failure: ${reason}`,
        auto: true,
        expectedFailureKind: failureKind,
      });
    } catch (error) {
      this.logger.warn('Automatic transient retry failed safely', {
        workflowId,
        taskId,
        error: error instanceof Error ? error.message : String(error),
      });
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
