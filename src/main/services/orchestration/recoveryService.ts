import crypto from 'node:crypto';
import type {
  AgentReport,
  ProviderId,
  StartupRecoverySummary,
  TaskRecoveryActionRecord,
  WorkflowEvent,
  WorkflowEventType,
  WorkflowFinalReport,
  WorkflowRecord,
  WorkflowRecoveryPolicy,
  WorkflowRecoveryReport,
  WorkflowStatus,
  WorkflowTaskStatus,
} from '@shared/types';
import { AppLogger } from '../logging/logger';
import {
  agentReportSchema,
  assertValidTaskTransition,
  validateTaskDependencyGraph,
  workflowFinalReportSchema,
} from './orchestrationSchemas';
import type { OrchestratorService } from './orchestratorService';
import type { WorkflowManager } from './workflowManager';

export const DEFAULT_WORKFLOW_RECOVERY_POLICY: WorkflowRecoveryPolicy = {
  interruptedTaskAction: 'requeue_if_retryable',
  autoResumeWorkflows: false,
};

const INTERRUPTED_TASK_STATUSES = new Set<WorkflowTaskStatus>([
  'assigned',
  'running',
  'evaluating',
]);

const SETTLED_TASK_STATUSES = new Set<WorkflowTaskStatus>([
  'completed',
  'failed',
  'blocked',
  'cancelled',
]);

const TERMINAL_OR_INACTIVE_WORKFLOW_STATUSES = new Set<WorkflowStatus>([
  'completed',
  'failed',
  'cancelled',
  'draft',
  'awaiting_approval',
]);

export interface RecoveryServiceDependencies {
  workflowManager: WorkflowManager;
  orchestratorService?: Pick<
    OrchestratorService,
    'isTaskInFlight' | 'resumeRecoveredWorkflow' | 'scheduleWorkflow'
  >;
  defaultPolicy?: Partial<WorkflowRecoveryPolicy>;
}

function appendRecoveryEvent(
  workflow: WorkflowRecord,
  type: WorkflowEventType,
  message: string,
  taskId: string | null = null,
  metadata?: Record<string, unknown>,
): void {
  const event: WorkflowEvent = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    type,
    taskId,
    message,
    ...(metadata ? { metadata } : {}),
  };
  workflow.history = [...workflow.history, event].slice(-2000);
}

function buildRecoveryFinalReport(
  workflow: WorkflowRecord,
  outcome: WorkflowFinalReport['outcome'],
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

  return workflowFinalReportSchema.parse({
    workflowId: workflow.id,
    outcome,
    summary: `Workflow "${workflow.title}" ${outcome} after startup recovery: ${completedTaskIds.length}/${workflow.tasks.length} task(s) completed, ${failedTaskIds.length} failed, ${blockedTaskIds.length} blocked.`,
    completedTaskIds,
    failedTaskIds,
    blockedTaskIds,
    providersUsed: Array.from(providersUsed),
    filesModified: Array.from(filesModified),
    remainingIssues,
    generatedAt: new Date().toISOString(),
  }) as WorkflowFinalReport;
}

/**
 * Safely reconciles persisted workflows after application restart or crash.
 * Never assumes old child processes are still alive, never auto-approves
 * write tasks, and remains strictly idempotent across repeated invocations.
 */
export class RecoveryService {
  private readonly logger = new AppLogger('orchestration:recovery');
  private readonly defaultPolicy: WorkflowRecoveryPolicy;
  private inFlightReconcile: Promise<StartupRecoverySummary> | null = null;

  constructor(private readonly deps: RecoveryServiceDependencies) {
    this.defaultPolicy = {
      ...DEFAULT_WORKFLOW_RECOVERY_POLICY,
      ...deps.defaultPolicy,
    };
  }

  async reconcileOnStartup(
    policyOverride?: Partial<WorkflowRecoveryPolicy>,
  ): Promise<StartupRecoverySummary> {
    if (this.inFlightReconcile) {
      return this.inFlightReconcile;
    }

    const promise = this.runReconcileOnStartup(policyOverride).finally(() => {
      if (this.inFlightReconcile === promise) {
        this.inFlightReconcile = null;
      }
    });
    this.inFlightReconcile = promise;
    return promise;
  }

  private async runReconcileOnStartup(
    policyOverride?: Partial<WorkflowRecoveryPolicy>,
  ): Promise<StartupRecoverySummary> {
    const policy: WorkflowRecoveryPolicy = {
      ...this.defaultPolicy,
      ...policyOverride,
    };

    const { workflows: allWorkflows, skippedFiles } =
      await this.deps.workflowManager.listAllWithDiagnostics();
    const warnings = skippedFiles.map(
      (f) => `Skipped unreadable project workflow file "${f.fileName}" (${f.failureKind}): ${f.message}`,
    );
    const reports: WorkflowRecoveryReport[] = [];
    const resumedWorkflowIds: string[] = [];
    let reconciledWorkflows = 0;

    for (const candidate of allWorkflows) {
      if (TERMINAL_OR_INACTIVE_WORKFLOW_STATUSES.has(candidate.status)) {
        reports.push({
          workflowId: candidate.id,
          projectId: candidate.projectId,
          previousStatus: candidate.status,
          newStatus: candidate.status,
          reconciled: false,
          needsResume: false,
          resumed: false,
          taskActions: [],
          summary: `Skipped ${candidate.status} workflow.`,
          recoveredAt: new Date().toISOString(),
        });
        continue;
      }

      const { workflow: reconciledWf, report } =
        await this.deps.workflowManager.reconcilePersistedWorkflow(
          candidate.id,
          (wf) => this.reconcileWorkflowDraft(wf, policy),
        );

      if (!report) {
        continue;
      }

      if (report.reconciled) {
        reconciledWorkflows += 1;
      }

      if (
        report.needsResume &&
        policy.autoResumeWorkflows &&
        reconciledWf.status === 'running' &&
        this.deps.orchestratorService
      ) {
        try {
          const resumedWf = await this.deps.orchestratorService.resumeRecoveredWorkflow(
            reconciledWf.id,
          );
          if (resumedWf.status === 'running') {
            report.resumed = true;
            resumedWorkflowIds.push(reconciledWf.id);
          }
        } catch (error) {
          this.logger.warn('Failed to auto-resume recovered workflow', {
            workflowId: reconciledWf.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      reports.push(report);
    }

    return {
      scannedWorkflows: allWorkflows.length,
      reconciledWorkflows,
      resumedWorkflowIds,
      reports,
      ...(skippedFiles.length > 0 ? { skippedCorruptFiles: skippedFiles } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  private hasRunnableTask(wf: WorkflowRecord): boolean {
    return wf.tasks.some((t) => {
      if (t.status === 'ready') {
        return !(t.writeAccessRequired && t.requiresApproval);
      }
      if (t.status === 'pending') {
        return t.dependencies.every((depId) => {
          const dep = wf.tasks.find((d) => d.id === depId);
          return dep?.status === 'completed';
        });
      }
      if (
        t.status === 'blocked' &&
        t.blockedReasonKind === 'dependency' &&
        t.dependencies.length > 0
      ) {
        return t.dependencies.every((depId) => {
          const dep = wf.tasks.find((d) => d.id === depId);
          return dep?.status === 'completed';
        });
      }
      return false;
    });
  }

  private reconcileWorkflowDraft(
    wf: WorkflowRecord,
    policy: WorkflowRecoveryPolicy,
  ): WorkflowRecoveryReport {
    const now = new Date().toISOString();
    const previousStatus = wf.status;
    const taskActions: TaskRecoveryActionRecord[] = [];
    let mutated = false;

    if (TERMINAL_OR_INACTIVE_WORKFLOW_STATUSES.has(wf.status)) {
      return {
        workflowId: wf.id,
        projectId: wf.projectId,
        previousStatus,
        newStatus: wf.status,
        reconciled: false,
        resumed: false,
        taskActions: [],
        summary: `Skipped ${wf.status} workflow.`,
        recoveredAt: now,
      };
    }

    const hasOrphanedActiveTask = wf.tasks.some(
      (t) =>
        INTERRUPTED_TASK_STATUSES.has(t.status) &&
        !(this.deps.orchestratorService?.isTaskInFlight(wf.id, t.id) ?? false),
    );

    if (wf.status === 'paused' && !hasOrphanedActiveTask) {
      return {
        workflowId: wf.id,
        projectId: wf.projectId,
        previousStatus,
        newStatus: wf.status,
        reconciled: false,
        resumed: false,
        taskActions: [],
        summary: 'Paused workflow has no orphaned executing tasks; no reconciliation needed.',
        recoveredAt: now,
      };
    }

    const hasLiveInFlightTask = wf.tasks.some(
      (t) =>
        INTERRUPTED_TASK_STATUSES.has(t.status) &&
        (this.deps.orchestratorService?.isTaskInFlight(wf.id, t.id) ?? false),
    );

    // If workflow is already running with live tasks and no orphaned tasks, do not mutate
    if (wf.status === 'running' && hasLiveInFlightTask && !hasOrphanedActiveTask) {
      return {
        workflowId: wf.id,
        projectId: wf.projectId,
        previousStatus,
        newStatus: wf.status,
        reconciled: false,
        resumed: false,
        taskActions: [],
        summary: 'Workflow already has live in-flight tasks; skipped.',
        recoveredAt: now,
      };
    }

    for (const task of wf.tasks) {
      if (SETTLED_TASK_STATUSES.has(task.status)) {
        taskActions.push({
          taskId: task.id,
          previousStatus: task.status,
          newStatus: task.status,
          action: 'preserved_terminal',
          reason: `Preserved ${task.status} task.`,
        });
        continue;
      }

      if (task.status === 'awaiting_approval') {
        taskActions.push({
          taskId: task.id,
          previousStatus: task.status,
          newStatus: task.status,
          action: 'kept_awaiting_approval',
          reason: 'Preserved awaiting_approval gate; never auto-approved.',
        });
        continue;
      }

      if (task.status === 'ready' && task.writeAccessRequired && task.requiresApproval) {
        assertValidTaskTransition(task.id, task.status, 'awaiting_approval');
        task.status = 'awaiting_approval';
        mutated = true;
        appendRecoveryEvent(
          wf,
          'task_transition',
          `Re-gated unapproved write task "${task.title}" to awaiting_approval during recovery.`,
          task.id,
          { from: 'ready', to: 'awaiting_approval' },
        );
        taskActions.push({
          taskId: task.id,
          previousStatus: 'ready',
          newStatus: 'awaiting_approval',
          action: 'kept_awaiting_approval',
          reason: 'Write-capable task requires explicit approval.',
        });
        continue;
      }

      if (task.status === 'pending' || task.status === 'ready' || task.status === 'revision_required') {
        taskActions.push({
          taskId: task.id,
          previousStatus: task.status,
          newStatus: task.status,
          action: 'preserved_waiting',
          reason: `Preserved ${task.status} task.`,
        });
        continue;
      }

      // task.status is assigned | running | evaluating
      const isLive = this.deps.orchestratorService?.isTaskInFlight(wf.id, task.id) ?? false;
      if (isLive) {
        taskActions.push({
          taskId: task.id,
          previousStatus: task.status,
          newStatus: task.status,
          action: 'preserved_waiting',
          reason: 'Task is actively in-flight in current process.',
        });
        continue;
      }

      const prevTaskStatus = task.status;
      const prevRunId = task.executionRunId;
      const prevSessionId = task.nativeSessionId;

      if (task.report) {
        task.reportHistory = [...(task.reportHistory ?? []), task.report].slice(-20);
      }

      const interruptedMessage =
        `Execution was interrupted while in "${prevTaskStatus}" state due to application shutdown or crash. ` +
        `Native process reattachment is not supported; a fresh execution context is required.`;

      const interruptedReport = agentReportSchema.parse({
        taskId: task.id,
        providerId: task.assignedProviderId ?? 'unknown',
        summary: interruptedMessage,
        filesModified: [],
        commandsExecuted: [],
        testResults: [],
        unresolvedIssues: [interruptedMessage],
        completionStatus: 'failed',
        exitCode: null,
        durationMs: 0,
        evidence: [
          `interruptedFromStatus=${prevTaskStatus}`,
          ...(task.assignedProviderId ? [] : ['providerAttributed=false']),
          ...(prevRunId ? [`previousExecutionRunId=${prevRunId}`] : []),
          ...(prevSessionId ? [`previousNativeSessionId=${prevSessionId}`] : []),
        ],
        rawOutputExcerpt: interruptedMessage,
        createdAt: now,
      }) as AgentReport;

      task.report = interruptedReport;
      task.executionRunId = null;
      task.nativeSessionId = null;
      task.associatedTerminalId = null;
      task.lastFailureKind = 'interrupted';

      assertValidTaskTransition(task.id, prevTaskStatus, 'failed');
      task.status = 'failed';
      mutated = true;
      appendRecoveryEvent(
        wf,
        'task_transition',
        interruptedMessage,
        task.id,
        { from: prevTaskStatus, to: 'failed', interrupted: true },
      );

      const allDepsCompleted = task.dependencies.every((depId) => {
        const dep = wf.tasks.find((t) => t.id === depId);
        return dep?.status === 'completed';
      });

      const canRequeue =
        policy.interruptedTaskAction === 'requeue_if_retryable' &&
        task.retryCount < task.maxRetries &&
        allDepsCompleted;

      if (canRequeue) {
        task.retryCount += 1;
        const targetStatus: WorkflowTaskStatus =
          task.writeAccessRequired && task.requiresApproval ? 'awaiting_approval' : 'ready';
        assertValidTaskTransition(task.id, 'failed', targetStatus);
        task.status = targetStatus;
        task.error = null;
        task.completedAt = null;
        appendRecoveryEvent(
          wf,
          'task_retry',
          `Crash recovery scheduled fresh attempt ${task.retryCount}/${task.maxRetries} for "${task.title}" -> ${targetStatus}.`,
          task.id,
          { retryCount: task.retryCount, maxRetries: task.maxRetries, targetStatus },
        );
        taskActions.push({
          taskId: task.id,
          previousStatus: prevTaskStatus,
          newStatus: targetStatus,
          action: targetStatus === 'awaiting_approval' ? 'kept_awaiting_approval' : 'requeued_fresh',
          reason:
            targetStatus === 'awaiting_approval'
              ? 'Requeued after interruption; awaiting explicit write approval.'
              : `Requeued for fresh execution (${task.retryCount}/${task.maxRetries}).`,
        });
      } else {
        task.completedAt = now;
        task.error = interruptedMessage;
        const exhausted = task.retryCount >= task.maxRetries;
        taskActions.push({
          taskId: task.id,
          previousStatus: prevTaskStatus,
          newStatus: 'failed',
          action: exhausted ? 'marked_failed_budget_exhausted' : 'marked_failed_policy',
          reason: exhausted
            ? `Retry budget exhausted (${task.retryCount}/${task.maxRetries}).`
            : `Marked failed per recovery policy (${policy.interruptedTaskAction}).`,
        });
      }
    }

    // Propagate any newly failed tasks to pending/awaiting_approval dependents
    const dag = validateTaskDependencyGraph(wf.tasks);
    if (dag.valid) {
      for (const taskId of dag.topologicalOrder) {
        const task = wf.tasks.find((t) => t.id === taskId);
        if (!task || (task.status !== 'pending' && task.status !== 'awaiting_approval')) {
          continue;
        }
        const failedDep = task.dependencies.find((depId) => {
          const dep = wf.tasks.find((t) => t.id === depId);
          return (
            dep &&
            (dep.status === 'failed' || dep.status === 'blocked' || dep.status === 'cancelled')
          );
        });
        if (failedDep) {
          const prev = task.status;
          assertValidTaskTransition(task.id, prev, 'blocked');
          task.status = 'blocked';
          task.blockedReasonKind = 'dependency';
          task.completedAt = now;
          mutated = true;
          appendRecoveryEvent(
            wf,
            'task_transition',
            `Blocked because dependency "${failedDep}" failed or was interrupted.`,
            task.id,
            { from: prev, to: 'blocked' },
          );
          taskActions.push({
            taskId: task.id,
            previousStatus: prev,
            newStatus: 'blocked',
            action: 'blocked_by_dependency',
            reason: `Blocked by interrupted/failed dependency "${failedDep}".`,
          });
        }
      }
    }

    const allSettled = wf.tasks.every((t) => SETTLED_TASK_STATUSES.has(t.status));
    if (allSettled) {
      const allCompleted = wf.tasks.every((t) => t.status === 'completed');
      const someCompleted = wf.tasks.some((t) => t.status === 'completed');
      const outcome: WorkflowFinalReport['outcome'] = allCompleted
        ? 'completed'
        : someCompleted
          ? 'partial'
          : 'failed';
      const terminalStatus: WorkflowStatus = allCompleted ? 'completed' : 'failed';

      wf.finalReport = buildRecoveryFinalReport(wf, outcome);
      wf.status = terminalStatus;
      wf.completedAt = now;
      wf.recoveredAt = now;
      mutated = true;
      appendRecoveryEvent(wf, 'workflow_recovered', wf.finalReport.summary);
      appendRecoveryEvent(
        wf,
        terminalStatus === 'completed' ? 'workflow_completed' : 'workflow_failed',
        wf.finalReport.summary,
      );
    } else if (wf.status === 'paused') {
      // Never auto-resume an explicitly paused workflow
      wf.recoveredAt = now;
      if (mutated) {
        appendRecoveryEvent(
          wf,
          'workflow_recovered',
          'Reconciled interrupted tasks on paused workflow; workflow remains paused.',
        );
      }
    } else if (
      !policy.autoResumeWorkflows ||
      policy.interruptedTaskAction === 'pause_workflow' ||
      !this.deps.orchestratorService
    ) {
      wf.status = 'paused';
      wf.recoveredAt = now;
      mutated = true;
      appendRecoveryEvent(
        wf,
        'workflow_recovered',
        'Workflow reconciled after application restart and paused pending explicit resume.',
      );
    } else if (!mutated && wf.recoveredAt) {
      const needsResume =
        wf.status === 'running' &&
        policy.autoResumeWorkflows &&
        Boolean(this.deps.orchestratorService) &&
        !hasLiveInFlightTask &&
        this.hasRunnableTask(wf);
      return {
        workflowId: wf.id,
        projectId: wf.projectId,
        previousStatus,
        newStatus: wf.status,
        reconciled: false,
        needsResume,
        resumed: false,
        taskActions,
        summary: `Workflow "${wf.title}" was already recovered; skipped disk mutation.`,
        recoveredAt: wf.recoveredAt,
      };
    } else {
      wf.recoveredAt = now;
      mutated = true;
      appendRecoveryEvent(
        wf,
        'workflow_recovered',
        'Workflow reconciled after application restart and queued for automatic resume.',
      );
    }

    const needsResume =
      wf.status === 'running' &&
      policy.autoResumeWorkflows &&
      Boolean(this.deps.orchestratorService) &&
      !hasLiveInFlightTask &&
      this.hasRunnableTask(wf);

    return {
      workflowId: wf.id,
      projectId: wf.projectId,
      previousStatus,
      newStatus: wf.status,
      reconciled: mutated,
      needsResume,
      resumed: false,
      taskActions,
      summary: `Reconciled workflow "${wf.title}" (${previousStatus} -> ${wf.status}).`,
      recoveredAt: now,
    };
  }
}
