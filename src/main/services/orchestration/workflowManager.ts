import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type {
  AgentReport,
  CoordinatorProviderId,
  GeneratedPlanPayload,
  GeneratedPlanTaskInput,
  OrchestratedTask,
  ProviderId,
  SkippedProjectWorkflowFile,
  TaskBlockedReasonKind,
  TaskEvaluationRecord,
  TaskExecutionLogEntry,
  TaskFailureKind,
  WorkflowEvent,
  WorkflowEventType,
  WorkflowExecutionSettings,
  WorkflowFileLoadFailureKind,
  WorkflowFinalReport,
  WorkflowRecord,
  WorkflowRecoveryReport,
  WorkflowStatus,
  WorkflowTaskStatus,
} from '@shared/types';
import { AppLogger, scrubSensitiveStrings } from '../logging/logger';
import {
  JsonStorageRepository,
  PersistenceCorruptFileError,
  PersistenceMigrationError,
  UnsupportedSchemaVersionError,
} from '../persistence/jsonRepository';
import {
  CURRENT_WORKFLOW_SCHEMA_VERSION,
  agentReportSchema,
  assertValidTaskTransition,
  buildDraftWorkflowFromPlan,
  buildManualDraftWorkflow,
  generatedPlanSchema,
  migrateWorkflowListWithQuarantine,
  taskEvaluationRecordSchema,
  taskExecutionLogEntrySchema,
  validateGeneratedPlan,
  validateTaskDependencyGraph,
  workflowFinalReportSchema,
  workflowRecordSchema,
} from './orchestrationSchemas';
import type { RoleRegistry } from './roleRegistry';

const workflowListSchema = z.array(workflowRecordSchema);
const MAX_WORKFLOW_HISTORY = 2000;
const MAX_TASK_LOGS = 500;

export const VALID_WORKFLOW_TRANSITIONS: Record<WorkflowStatus, readonly WorkflowStatus[]> = {
  draft: ['awaiting_approval', 'cancelled'],
  awaiting_approval: ['running', 'cancelled'],
  running: ['paused', 'completed', 'failed', 'cancelled'],
  paused: ['running', 'failed', 'cancelled'],
  completed: [],
  failed: ['running', 'cancelled'],
  cancelled: [],
};

export class InvalidWorkflowTransitionError extends Error {
  constructor(
    public readonly workflowId: string,
    public readonly fromStatus: WorkflowStatus,
    public readonly toStatus: WorkflowStatus,
  ) {
    super(`Invalid workflow state transition for "${workflowId}": ${fromStatus} -> ${toStatus}`);
    this.name = 'InvalidWorkflowTransitionError';
  }
}

export interface WorkflowManagerDependencies {
  storageDir: string;
  roleRegistry?: RoleRegistry;
  onWorkflowUpdated?: (workflow: WorkflowRecord) => void;
}

export interface ApproveWorkflowOptions {
  allowWriteActions?: boolean;
  approveWriteTaskIds?: string[];
  approveAllWriteTasks?: boolean;
  approvedBy?: string;
}

export interface AtomicRetryOptions {
  reason: string;
  auto?: boolean;
  expectedFailureKind?: TaskFailureKind;
}

export type AtomicRetryReason =
  | 'retried'
  | 'workflow_terminal'
  | 'workflow_not_running'
  | 'auto_retry_disabled'
  | 'task_not_found'
  | 'invalid_task_status'
  | 'unexpected_failure_kind'
  | 'incomplete_dependencies'
  | 'budget_exhausted';

export interface AtomicRetryOutcome {
  workflow: WorkflowRecord;
  retried: boolean;
  reason: AtomicRetryReason;
  message: string;
  nextStatus: WorkflowTaskStatus | null;
}

export type ScheduleRevisionReason =
  | 'scheduled'
  | 'budget_exhausted'
  | 'workflow_not_running'
  | 'invalid_task_status';

/**
 * Deterministic workflow persistence, lifecycle, and state-transition authority.
 * Serializes read-modify-write operations per project to prevent concurrent races.
 */
export class WorkflowManager {
  private readonly logger = new AppLogger('orchestration:workflows');
  private readonly repos = new Map<string, JsonStorageRepository<WorkflowRecord[]>>();
  private readonly projectLocks = new Map<string, Promise<unknown>>();
  private readonly workflowProjectIndex = new Map<string, string>();

  constructor(private readonly deps: WorkflowManagerDependencies) {}

  private workflowsDir(): string {
    return path.join(this.deps.storageDir, 'workflows');
  }

  private quarantineDir(): string {
    return path.join(this.workflowsDir(), 'quarantine');
  }

  private normalizeProjectKey(projectId: string): string {
    const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId) {
      throw new Error(`Invalid projectId: "${projectId}"`);
    }
    return safeId;
  }

  private isLegitimateWorkflowFileName(entryName: string): boolean {
    if (
      !entryName.endsWith('.json') ||
      entryName.startsWith('.') ||
      entryName.includes('.quarantine.') ||
      entryName.includes('.tmp')
    ) {
      return false;
    }
    const stem = entryName.slice(0, -'.json'.length);
    return /^[a-zA-Z0-9_-]+$/.test(stem);
  }

  private async listProjectWorkflowFileNames(): Promise<string[]> {
    const entries = await fs
      .readdir(this.workflowsDir(), { withFileTypes: true })
      .catch(() => []);
    return entries
      .filter((entry) => entry.isFile() && this.isLegitimateWorkflowFileName(entry.name))
      .map((entry) => entry.name)
      .sort();
  }

  private classifyLoadError(error: unknown): WorkflowFileLoadFailureKind {
    if (error instanceof UnsupportedSchemaVersionError) {
      return 'unsupported_schema_version';
    }
    if (error instanceof PersistenceMigrationError) {
      return 'migration_failed';
    }
    if (error instanceof PersistenceCorruptFileError) {
      return 'corrupt_file';
    }
    return 'read_error';
  }

  private getRepository(projectId: string): JsonStorageRepository<WorkflowRecord[]> {
    const safeId = this.normalizeProjectKey(projectId);
    const existing = this.repos.get(safeId);
    if (existing) {
      return existing;
    }
    const filePath = path.join(this.workflowsDir(), `${safeId}.json`);
    const repo = new JsonStorageRepository<WorkflowRecord[]>(
      filePath,
      workflowListSchema,
      () => [],
      CURRENT_WORKFLOW_SCHEMA_VERSION,
      migrateWorkflowListWithQuarantine,
      { preserveOnError: true, quarantineDir: this.quarantineDir() },
    );
    this.repos.set(safeId, repo);
    return repo;
  }

  private withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const lockKey = this.normalizeProjectKey(projectId);
    const previous = this.projectLocks.get(lockKey) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(fn);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    this.projectLocks.set(lockKey, tail);
    void tail.finally(() => {
      if (this.projectLocks.get(lockKey) === tail) {
        this.projectLocks.delete(lockKey);
      }
    });
    return next;
  }

  async drainPendingWrites(
    timeoutMs = 500,
  ): Promise<{ drained: boolean; pendingCount: number }> {
    const budgetMs = Math.max(0, timeoutMs);
    const deadline = Date.now() + budgetMs;

    while (this.projectLocks.size > 0) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        return { drained: false, pendingCount: this.projectLocks.size };
      }
      const snapshot = Array.from(this.projectLocks.values());
      let timer: ReturnType<typeof setTimeout> | null = null;
      let timedOut = false;
      try {
        await Promise.race([
          Promise.allSettled(snapshot),
          new Promise<void>((resolve) => {
            timer = setTimeout(() => {
              timedOut = true;
              resolve();
            }, remainingMs);
            timer.unref?.();
          }),
        ]);
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
      if (timedOut) {
        return { drained: this.projectLocks.size === 0, pendingCount: this.projectLocks.size };
      }
    }

    return { drained: true, pendingCount: 0 };
  }

  private cloneWorkflow(record: WorkflowRecord): WorkflowRecord {
    return structuredClone(record);
  }

  private appendEvent(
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
    workflow.history = [...workflow.history, event].slice(-MAX_WORKFLOW_HISTORY);
  }

  private assertValidRoles(tasks: ReadonlyArray<Pick<GeneratedPlanTaskInput, 'id' | 'roleId'>>): void {
    if (!this.deps.roleRegistry) {
      return;
    }
    for (const task of tasks) {
      if (!this.deps.roleRegistry.has(task.roleId)) {
        throw new Error(`Task "${task.id}" references unknown role "${task.roleId}".`);
      }
    }
  }

  private async resolveProjectIdForWorkflow(workflowId: string): Promise<string | null> {
    const indexed = this.workflowProjectIndex.get(workflowId);
    if (indexed) {
      return indexed;
    }

    const projectFiles = await this.listProjectWorkflowFileNames();
    for (const entry of projectFiles) {
      const safeProjectId = entry.slice(0, -'.json'.length);
      try {
        const list = await this.withProjectLock(safeProjectId, () =>
          this.getRepository(safeProjectId).load(),
        );
        for (const wf of list) {
          this.workflowProjectIndex.set(wf.id, wf.projectId);
          if (wf.id === workflowId) {
            return wf.projectId;
          }
        }
      } catch (error) {
        const message = scrubSensitiveStrings(
          error instanceof Error ? error.message : String(error),
        );
        this.logger.warn('Skipped unreadable project workflow file during workflow lookup', {
          fileName: entry,
          projectId: safeProjectId,
          failureKind: this.classifyLoadError(error),
          error: message,
        });
      }
    }
    return null;
  }

  private async mutateWorkflow<T>(
    workflowId: string,
    mutator: (workflow: WorkflowRecord) => T | Promise<T>,
  ): Promise<{ workflow: WorkflowRecord; result: T }> {
    const projectId = await this.resolveProjectIdForWorkflow(workflowId);
    if (!projectId) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    return this.withProjectLock(projectId, async () => {
      const repo = this.getRepository(projectId);
      const list = await repo.load();
      const idx = list.findIndex((w) => w.id === workflowId);
      if (idx < 0) {
        throw new Error(`Workflow not found: ${workflowId}`);
      }
      const draft = this.cloneWorkflow(list[idx]!);
      const result = await mutator(draft);
      draft.updatedAt = new Date().toISOString();
      const validated = workflowRecordSchema.parse(draft);
      const nextList = [...list];
      nextList[idx] = validated;
      await repo.save(nextList);
      this.workflowProjectIndex.set(validated.id, validated.projectId);
      const cloned = this.cloneWorkflow(validated);
      this.deps.onWorkflowUpdated?.(cloned);
      return { workflow: cloned, result };
    });
  }

  async createFromPlan(params: {
    projectId: string;
    objective: string;
    plan: GeneratedPlanPayload;
    mode: 'coordinator' | 'manual';
    coordinatorProviderId: CoordinatorProviderId | null;
    coordinatorModelId: string | null;
    executionSettings?: Partial<WorkflowExecutionSettings>;
  }): Promise<WorkflowRecord> {
    const validation = validateGeneratedPlan(params.plan);
    if (!validation.ok) {
      throw new Error(`Invalid workflow plan: ${validation.errors.join('; ')}`);
    }
    this.assertValidRoles(validation.plan.tasks);

    const record = buildDraftWorkflowFromPlan(params);
    return this.withProjectLock(params.projectId, async () => {
      const repo = this.getRepository(params.projectId);
      const current = await repo.load();
      await repo.save([...current, record]);
      this.workflowProjectIndex.set(record.id, record.projectId);
      const cloned = this.cloneWorkflow(record);
      this.deps.onWorkflowUpdated?.(cloned);
      this.logger.info('Created persisted workflow draft', {
        workflowId: record.id,
        projectId: record.projectId,
        taskCount: record.tasks.length,
      });
      return cloned;
    });
  }

  async createManual(params: {
    projectId: string;
    title: string;
    objective: string;
    summary?: string;
    tasks: GeneratedPlanTaskInput[];
    risks?: string[];
    executionSettings?: Partial<WorkflowExecutionSettings>;
  }): Promise<WorkflowRecord> {
    this.assertValidRoles(params.tasks);
    const record = buildManualDraftWorkflow(params);
    return this.withProjectLock(params.projectId, async () => {
      const repo = this.getRepository(params.projectId);
      const current = await repo.load();
      await repo.save([...current, record]);
      this.workflowProjectIndex.set(record.id, record.projectId);
      const cloned = this.cloneWorkflow(record);
      this.deps.onWorkflowUpdated?.(cloned);
      return cloned;
    });
  }

  /**
   * Atomically validates and persists a pre-built draft workflow record (e.g. from
   * CoordinatorAgentService.generateDraftWorkflowPlan) without duplicating workflow IDs.
   */
  async persistDraftWorkflow(draftRecord: WorkflowRecord): Promise<WorkflowRecord> {
    const validated = workflowRecordSchema.parse(draftRecord);
    if (validated.status !== 'draft' && validated.status !== 'awaiting_approval') {
      throw new Error(
        `Cannot persist workflow "${validated.id}" as draft from status "${validated.status}".`,
      );
    }
    if (validated.approvedAt !== null) {
      throw new Error(
        `Cannot persist draft workflow "${validated.id}" with approvedAt already set.`,
      );
    }
    if (validated.completedAt !== null) {
      throw new Error(
        `Cannot persist draft workflow "${validated.id}" with completedAt already set.`,
      );
    }
    if (validated.executionSettings.allowWriteActions) {
      throw new Error(
        `Cannot persist unapproved draft workflow "${validated.id}" with allowWriteActions enabled.`,
      );
    }
    for (const task of validated.tasks) {
      if (task.workflowId !== validated.id || task.projectId !== validated.projectId) {
        throw new Error(
          `Task "${task.id}" workflowId/projectId mismatch in draft "${validated.id}".`,
        );
      }
      if (task.status !== 'pending') {
        throw new Error(
          `Cannot persist draft workflow "${validated.id}": task "${task.id}" must be in "pending" status (found "${task.status}").`,
        );
      }
      if (task.writeAccessRequired && !task.requiresApproval) {
        throw new Error(
          `Cannot persist draft workflow "${validated.id}": write task "${task.id}" must have requiresApproval: true.`,
        );
      }
    }
    const dag = validateTaskDependencyGraph(validated.tasks);
    if (!dag.valid) {
      throw new Error(`Invalid workflow plan: ${dag.errors.join('; ')}`);
    }
    this.assertValidRoles(validated.tasks);

    if (this.workflowProjectIndex.has(validated.id)) {
      throw new Error(`Duplicate workflow ID "${validated.id}".`);
    }

    return this.withProjectLock(validated.projectId, async () => {
      const repo = this.getRepository(validated.projectId);
      const current = await repo.load();
      if (current.some((w) => w.id === validated.id)) {
        throw new Error(`Duplicate workflow ID "${validated.id}".`);
      }
      await repo.save([...current, validated]);
      this.workflowProjectIndex.set(validated.id, validated.projectId);
      const cloned = this.cloneWorkflow(validated);
      this.deps.onWorkflowUpdated?.(cloned);
      this.logger.info('Persisted draft workflow', {
        workflowId: validated.id,
        projectId: validated.projectId,
        taskCount: validated.tasks.length,
      });
      return cloned;
    });
  }

  async listByProject(projectId: string): Promise<WorkflowRecord[]> {
    return this.withProjectLock(projectId, async () => {
      const list = await this.getRepository(projectId).load();
      for (const wf of list) {
        this.workflowProjectIndex.set(wf.id, wf.projectId);
      }
      return list.map((wf) => this.cloneWorkflow(wf));
    });
  }

  async listAllWithDiagnostics(): Promise<{
    workflows: WorkflowRecord[];
    skippedFiles: SkippedProjectWorkflowFile[];
  }> {
    const projectFiles = await this.listProjectWorkflowFileNames();
    const workflows: WorkflowRecord[] = [];
    const skippedFiles: SkippedProjectWorkflowFile[] = [];

    for (const entry of projectFiles) {
      const safeProjectId = entry.slice(0, -'.json'.length);
      try {
        const list = await this.listByProject(safeProjectId);
        workflows.push(...list);
      } catch (error) {
        const failureKind = this.classifyLoadError(error);
        const message = scrubSensitiveStrings(
          error instanceof Error ? error.message : String(error),
        ).slice(0, 500);
        this.logger.warn('Skipped unreadable project workflow file during cross-project scan', {
          fileName: entry,
          projectId: safeProjectId,
          failureKind,
          error: message,
        });
        skippedFiles.push({
          projectId: safeProjectId,
          fileName: entry,
          failureKind,
          message,
        });
      }
    }

    return { workflows, skippedFiles };
  }

  async listAll(): Promise<WorkflowRecord[]> {
    const { workflows } = await this.listAllWithDiagnostics();
    return workflows;
  }

  async get(projectId: string, workflowId: string): Promise<WorkflowRecord | null> {
    return this.withProjectLock(projectId, async () => {
      const list = await this.getRepository(projectId).load();
      const found = list.find((w) => w.id === workflowId) ?? null;
      if (found) {
        this.workflowProjectIndex.set(found.id, found.projectId);
        return this.cloneWorkflow(found);
      }
      return null;
    });
  }

  async getById(workflowId: string): Promise<WorkflowRecord | null> {
    const projectId = await this.resolveProjectIdForWorkflow(workflowId);
    if (!projectId) {
      return null;
    }
    return this.get(projectId, workflowId);
  }

  async getOrThrow(workflowId: string): Promise<WorkflowRecord> {
    const wf = await this.getById(workflowId);
    if (!wf) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }
    return wf;
  }

  async discardDraftWorkflow(projectId: string, workflowId: string): Promise<void> {
    await this.withProjectLock(projectId, async () => {
      const repo = this.getRepository(projectId);
      const list = await repo.load();
      const index = list.findIndex((w) => w.id === workflowId);
      if (index < 0) {
        throw new Error(`Workflow "${workflowId}" not found for project "${projectId}".`);
      }
      const target = list[index]!;
      if (target.projectId !== projectId) {
        throw new Error(`Workflow "${workflowId}" does not belong to project "${projectId}".`);
      }
      if (target.status !== 'draft' && target.status !== 'awaiting_approval') {
        throw new Error(`Cannot discard workflow in status "${target.status}".`);
      }
      const next = [...list.slice(0, index), ...list.slice(index + 1)];
      await repo.save(next);
      this.workflowProjectIndex.delete(workflowId);
      this.logger.info('Discarded draft workflow', {
        workflowId,
        projectId,
        previousStatus: target.status,
      });
    });
  }

  async updateDraftPlan(
    workflowId: string,
    updates: {
      title?: string;
      planSummary?: string | null;
      tasks?: GeneratedPlanTaskInput[];
      risks?: string[];
      executionSettings?: Partial<WorkflowExecutionSettings>;
    },
  ): Promise<WorkflowRecord> {
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      if (wf.status !== 'draft' && wf.status !== 'awaiting_approval') {
        throw new Error(`Cannot edit workflow plan while status is "${wf.status}".`);
      }

      if (updates.tasks) {
        const candidatePlan = generatedPlanSchema.parse({
          title: updates.title ?? wf.title,
          summary: updates.planSummary ?? wf.planSummary ?? wf.objective,
          tasks: updates.tasks,
          risks: updates.risks ?? wf.risks,
        });
        const dag = validateTaskDependencyGraph(candidatePlan.tasks);
        if (!dag.valid) {
          throw new Error(`Updated plan failed DAG validation: ${dag.errors.join('; ')}`);
        }
        this.assertValidRoles(candidatePlan.tasks);

        const settings: WorkflowExecutionSettings = {
          ...wf.executionSettings,
          ...updates.executionSettings,
          maxConcurrentWriteTasks: 1,
        };
        const now = new Date().toISOString();
        wf.title = candidatePlan.title;
        wf.planSummary = candidatePlan.summary;
        wf.risks = [...candidatePlan.risks];
        wf.executionSettings = settings;
        wf.tasks = candidatePlan.tasks.map((t) => ({
          id: t.id,
          workflowId: wf.id,
          projectId: wf.projectId,
          title: t.title,
          description: t.description,
          roleId: t.roleId,
          priority: t.priority,
          status: 'pending',
          dependencies: [...t.dependencies],
          acceptanceCriteria: [...t.acceptanceCriteria],
          structuredCriteria: t.structuredCriteria
            ? t.structuredCriteria.map((c) => ({ ...c }))
            : [],
          requiresApproval: t.writeAccessRequired,
          writeAccessRequired: t.writeAccessRequired,
          assignedProviderId: t.recommendedProviderId ?? null,
          assignedAccountId: null,
          assignmentReason: t.recommendedProviderId ? 'Configured in workflow plan' : null,
          executionRunId: null,
          associatedTerminalId: null,
          nativeSessionId: null,
          retryCount: 0,
          maxRetries: settings.defaultMaxRetries,
          revisionCount: 0,
          maxRevisions: settings.defaultMaxRevisions ?? 2,
          revisionFeedback: null,
          report: null,
          reportHistory: [],
          evaluation: null,
          evaluationHistory: [],
          lastFailureKind: null,
          blockedReasonKind: null,
          error: null,
          logs: [],
          createdAt: now,
          startedAt: null,
          completedAt: null,
        }));
      } else {
        if (updates.title !== undefined) wf.title = updates.title.trim();
        if (updates.planSummary !== undefined) wf.planSummary = updates.planSummary;
        if (updates.risks !== undefined) wf.risks = [...updates.risks];
        if (updates.executionSettings) {
          wf.executionSettings = {
            ...wf.executionSettings,
            ...updates.executionSettings,
            maxConcurrentWriteTasks: 1,
          };
        }
      }

      this.appendEvent(wf, 'plan_validated', 'Workflow draft plan updated and re-validated.');
    });
    return workflow;
  }

  async approveWorkflow(
    workflowId: string,
    options: ApproveWorkflowOptions = {},
  ): Promise<WorkflowRecord> {
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      if (wf.status !== 'draft' && wf.status !== 'awaiting_approval') {
        throw new Error(`Cannot approve workflow in status "${wf.status}".`);
      }

      if (options.approveAllWriteTasks === true && options.allowWriteActions !== true) {
        throw new Error(
          'Conflicting approval options: approveAllWriteTasks requires allowWriteActions: true.',
        );
      }

      const taskIds = new Set(wf.tasks.map((t) => t.id));
      const unknownWriteIds = (options.approveWriteTaskIds ?? []).filter((id) => !taskIds.has(id));
      if (unknownWriteIds.length > 0) {
        throw new Error(
          `Unknown task ID(s) in approveWriteTaskIds: ${unknownWriteIds.join(', ')}`,
        );
      }

      const now = new Date().toISOString();
      wf.approvedAt = now;
      if (wf.status === 'draft') {
        wf.status = 'awaiting_approval';
      }

      if (options.allowWriteActions !== undefined) {
        wf.executionSettings = {
          ...wf.executionSettings,
          allowWriteActions: options.allowWriteActions,
          maxConcurrentWriteTasks: 1,
        };
      }

      const explicitWriteIds = new Set(options.approveWriteTaskIds ?? []);
      const approveAllWrites =
        options.approveAllWriteTasks === true && options.allowWriteActions === true;

      for (const task of wf.tasks) {
        if (!task.writeAccessRequired) {
          task.requiresApproval = false;
          continue;
        }
        if (approveAllWrites || explicitWriteIds.has(task.id)) {
          task.requiresApproval = false;
        }
      }

      const approvalScope = approveAllWrites
        ? 'all write tasks approved'
        : explicitWriteIds.size > 0
          ? `per-task write approval (${Array.from(explicitWriteIds).join(', ')})`
          : 'read-only / per-task write gating';

      this.appendEvent(
        wf,
        'workflow_approved',
        `Workflow approved${options.approvedBy ? ` by ${options.approvedBy}` : ''} (${approvalScope}).`,
      );
    });
    return workflow;
  }

  async approveTask(workflowId: string, taskId: string): Promise<WorkflowRecord> {
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      if (wf.status === 'completed' || wf.status === 'failed' || wf.status === 'cancelled') {
        throw new Error(
          `Cannot approve task "${taskId}" on terminal workflow in status "${wf.status}".`,
        );
      }

      const task = wf.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task "${taskId}" not found in workflow "${workflowId}".`);
      }
      if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') {
        throw new Error(`Cannot approve task "${taskId}" in terminal status "${task.status}".`);
      }

      task.requiresApproval = false;

      const depsCompleted = task.dependencies.every((depId) => {
        const dep = wf.tasks.find((t) => t.id === depId);
        return dep?.status === 'completed';
      });

      if (task.status === 'awaiting_approval') {
        const nextStatus: WorkflowTaskStatus = depsCompleted ? 'ready' : 'pending';
        assertValidTaskTransition(task.id, task.status, nextStatus);
        task.status = nextStatus;
        this.appendEvent(
          wf,
          'task_transition',
          `Task "${task.title}" approved and moved to ${nextStatus}.`,
          task.id,
          { from: 'awaiting_approval', to: nextStatus },
        );
      } else {
        this.appendEvent(
          wf,
          'workflow_approved',
          `Task "${task.title}" write access pre-approved (current status: ${task.status}).`,
          task.id,
        );
      }
    });
    return workflow;
  }

  async transitionWorkflowStatus(
    workflowId: string,
    toStatus: WorkflowStatus,
    message: string,
    metadata?: Record<string, unknown>,
  ): Promise<WorkflowRecord> {
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      const allowed = VALID_WORKFLOW_TRANSITIONS[wf.status];
      if (!allowed.includes(toStatus)) {
        throw new InvalidWorkflowTransitionError(wf.id, wf.status, toStatus);
      }

      const fromStatus = wf.status;
      wf.status = toStatus;
      if (toStatus === 'running' && fromStatus === 'failed') {
        wf.completedAt = null;
        wf.finalReport = null;
      }
      if (toStatus === 'completed' || toStatus === 'failed' || toStatus === 'cancelled') {
        wf.completedAt = new Date().toISOString();
      }

      const eventTypeMap: Partial<Record<WorkflowStatus, WorkflowEventType>> = {
        running: fromStatus === 'paused' ? 'workflow_resumed' : 'workflow_started',
        paused: 'workflow_paused',
        completed: 'workflow_completed',
        failed: 'workflow_failed',
        cancelled: 'workflow_cancelled',
      };
      const eventType = eventTypeMap[toStatus] ?? 'task_transition';
      this.appendEvent(wf, eventType, message, null, metadata);
    });
    return workflow;
  }

  async transitionTaskStatus(
    workflowId: string,
    taskId: string,
    toStatus: WorkflowTaskStatus,
    options?: {
      reason?: string;
      error?: string | null;
      revisionFeedback?: string | null;
      executionRunId?: string | null;
      associatedTerminalId?: string | null;
      nativeSessionId?: string | null;
      lastFailureKind?: TaskFailureKind | null;
      blockedReasonKind?: TaskBlockedReasonKind | null;
    },
  ): Promise<WorkflowRecord> {
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      const task = wf.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task "${taskId}" not found in workflow "${workflowId}".`);
      }

      assertValidTaskTransition(task.id, task.status, toStatus);

      if (toStatus === 'ready' || toStatus === 'assigned' || toStatus === 'running') {
        const incompleteDeps = task.dependencies.filter((depId) => {
          const dep = wf.tasks.find((t) => t.id === depId);
          return dep?.status !== 'completed';
        });
        if (incompleteDeps.length > 0) {
          throw new Error(
            `Cannot transition task "${task.id}" to "${toStatus}" while dependencies remain incomplete: ${incompleteDeps.join(', ')}`,
          );
        }
      }

      if (
        (toStatus === 'assigned' || toStatus === 'running') &&
        task.writeAccessRequired &&
        task.requiresApproval
      ) {
        throw new Error(
          `Cannot execute write-capable task "${task.id}" before explicit approval is granted.`,
        );
      }

      const fromStatus = task.status;
      task.status = toStatus;
      const now = new Date().toISOString();
      if (toStatus === 'running' && !task.startedAt) {
        task.startedAt = now;
      }
      if (toStatus === 'completed' || toStatus === 'failed' || toStatus === 'cancelled') {
        task.completedAt = now;
      }
      if (options?.error !== undefined) {
        task.error = options.error;
      }
      if (options?.revisionFeedback !== undefined) {
        task.revisionFeedback = options.revisionFeedback;
      }
      if (options?.executionRunId !== undefined) {
        task.executionRunId = options.executionRunId;
      }
      if (options?.associatedTerminalId !== undefined) {
        task.associatedTerminalId = options.associatedTerminalId;
      }
      if (options?.nativeSessionId !== undefined) {
        task.nativeSessionId = options.nativeSessionId;
      }
      if (options?.lastFailureKind !== undefined) {
        task.lastFailureKind = options.lastFailureKind;
      }
      if (options?.blockedReasonKind !== undefined) {
        task.blockedReasonKind = options.blockedReasonKind;
      } else if (fromStatus === 'blocked' && toStatus !== 'blocked') {
        task.blockedReasonKind = null;
      }

      this.appendEvent(
        wf,
        'task_transition',
        options?.reason ?? `Task "${task.title}" moved from ${fromStatus} to ${toStatus}.`,
        task.id,
        { from: fromStatus, to: toStatus },
      );
    });
    return workflow;
  }

  async assignTask(
    workflowId: string,
    taskId: string,
    assignment: {
      providerId: ProviderId;
      accountId: string | null;
      reason: string;
    },
  ): Promise<WorkflowRecord> {
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      if (wf.status === 'completed' || wf.status === 'cancelled') {
        throw new Error(`Cannot assign task "${taskId}" on terminal workflow in status "${wf.status}".`);
      }
      const task = wf.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task "${taskId}" not found in workflow "${workflowId}".`);
      }
      if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') {
        throw new Error(`Cannot assign task "${taskId}" in terminal status "${task.status}".`);
      }
      task.assignedProviderId = assignment.providerId;
      task.assignedAccountId = assignment.accountId;
      task.assignmentReason = assignment.reason;
      this.appendEvent(
        wf,
        'task_assigned',
        `Assigned task "${task.title}" to ${assignment.providerId}: ${assignment.reason}`,
        task.id,
        { providerId: assignment.providerId, accountId: assignment.accountId },
      );
    });
    return workflow;
  }

  /**
   * Atomically transitions an eligible workflow into 'running', or returns the
   * current record idempotently if it is already running.
   */
  async ensureWorkflowRunning(
    workflowId: string,
    options: {
      allowedFromStatuses: readonly WorkflowStatus[];
      messageForStatus: (fromStatus: WorkflowStatus) => string;
      requireApproved?: boolean;
    },
  ): Promise<{ workflow: WorkflowRecord; transitioned: boolean }> {
    const projectId = await this.resolveProjectIdForWorkflow(workflowId);
    if (!projectId) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    return this.withProjectLock(projectId, async () => {
      const repo = this.getRepository(projectId);
      const list = await repo.load();
      const idx = list.findIndex((w) => w.id === workflowId);
      if (idx < 0) {
        throw new Error(`Workflow not found: ${workflowId}`);
      }
      const existing = list[idx]!;
      if (existing.status === 'running') {
        return { workflow: this.cloneWorkflow(existing), transitioned: false };
      }

      if (
        options.requireApproved &&
        existing.executionSettings.requireApprovalBeforeRun &&
        !existing.approvedAt
      ) {
        throw new Error(
          `Workflow "${existing.title}" requires explicit user approval before execution.`,
        );
      }

      if (
        !options.allowedFromStatuses.includes(existing.status) ||
        !VALID_WORKFLOW_TRANSITIONS[existing.status].includes('running')
      ) {
        throw new InvalidWorkflowTransitionError(existing.id, existing.status, 'running');
      }

      const draft = this.cloneWorkflow(existing);
      const fromStatus = draft.status;
      draft.status = 'running';
      draft.updatedAt = new Date().toISOString();
      this.appendEvent(
        draft,
        fromStatus === 'paused' ? 'workflow_resumed' : 'workflow_started',
        options.messageForStatus(fromStatus),
      );
      const validated = workflowRecordSchema.parse(draft);
      const nextList = [...list];
      nextList[idx] = validated;
      await repo.save(nextList);
      this.workflowProjectIndex.set(validated.id, validated.projectId);
      const cloned = this.cloneWorkflow(validated);
      this.deps.onWorkflowUpdated?.(cloned);
      return { workflow: cloned, transitioned: true };
    });
  }

  /**
   * Atomically cancels all non-terminal tasks, builds the final report, and
   * transitions the workflow to 'cancelled' under a single project lock.
   */
  async cancelWorkflow(
    workflowId: string,
    reason: string,
    buildFinalReport: (workflow: WorkflowRecord) => WorkflowFinalReport,
  ): Promise<{ workflow: WorkflowRecord; transitioned: boolean }> {
    const projectId = await this.resolveProjectIdForWorkflow(workflowId);
    if (!projectId) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    return this.withProjectLock(projectId, async () => {
      const repo = this.getRepository(projectId);
      const list = await repo.load();
      const idx = list.findIndex((w) => w.id === workflowId);
      if (idx < 0) {
        throw new Error(`Workflow not found: ${workflowId}`);
      }
      const existing = list[idx]!;
      if (existing.status === 'completed' || existing.status === 'cancelled') {
        return { workflow: this.cloneWorkflow(existing), transitioned: false };
      }

      if (!VALID_WORKFLOW_TRANSITIONS[existing.status].includes('cancelled')) {
        throw new InvalidWorkflowTransitionError(existing.id, existing.status, 'cancelled');
      }

      const draft = this.cloneWorkflow(existing);
      const now = new Date().toISOString();
      for (const task of draft.tasks) {
        if (
          task.status !== 'completed' &&
          task.status !== 'failed' &&
          task.status !== 'cancelled'
        ) {
          assertValidTaskTransition(task.id, task.status, 'cancelled');
          const fromStatus = task.status;
          task.status = 'cancelled';
          task.completedAt = now;
          this.appendEvent(draft, 'task_transition', reason, task.id, {
            from: fromStatus,
            to: 'cancelled',
          });
        }
      }

      draft.finalReport = workflowFinalReportSchema.parse(
        buildFinalReport(this.cloneWorkflow(draft)),
      ) as WorkflowFinalReport;
      draft.status = 'cancelled';
      draft.completedAt = now;
      draft.updatedAt = now;
      this.appendEvent(draft, 'workflow_cancelled', reason);

      const validated = workflowRecordSchema.parse(draft);
      const nextList = [...list];
      nextList[idx] = validated;
      await repo.save(nextList);
      this.workflowProjectIndex.set(validated.id, validated.projectId);
      const cloned = this.cloneWorkflow(validated);
      this.deps.onWorkflowUpdated?.(cloned);
      return { workflow: cloned, transitioned: true };
    });
  }

  /**
   * Atomically cancels a single task if it is not already in a terminal state.
   */
  async cancelTask(
    workflowId: string,
    taskId: string,
    reason: string,
  ): Promise<{ workflow: WorkflowRecord; cancelled: boolean }> {
    const projectId = await this.resolveProjectIdForWorkflow(workflowId);
    if (!projectId) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    return this.withProjectLock(projectId, async () => {
      const repo = this.getRepository(projectId);
      const list = await repo.load();
      const idx = list.findIndex((w) => w.id === workflowId);
      if (idx < 0) {
        throw new Error(`Workflow not found: ${workflowId}`);
      }
      const existing = list[idx]!;
      const existingTask = existing.tasks.find((t) => t.id === taskId);
      if (!existingTask) {
        throw new Error(`Task "${taskId}" not found in workflow "${workflowId}".`);
      }
      if (
        existingTask.status === 'completed' ||
        existingTask.status === 'failed' ||
        existingTask.status === 'cancelled'
      ) {
        return { workflow: this.cloneWorkflow(existing), cancelled: false };
      }

      const draft = this.cloneWorkflow(existing);
      const task = draft.tasks.find((t) => t.id === taskId)!;
      assertValidTaskTransition(task.id, task.status, 'cancelled');
      const fromStatus = task.status;
      const now = new Date().toISOString();
      task.status = 'cancelled';
      task.completedAt = now;
      draft.updatedAt = now;
      this.appendEvent(draft, 'task_transition', reason, task.id, {
        from: fromStatus,
        to: 'cancelled',
      });

      const validated = workflowRecordSchema.parse(draft);
      const nextList = [...list];
      nextList[idx] = validated;
      await repo.save(nextList);
      this.workflowProjectIndex.set(validated.id, validated.projectId);
      const cloned = this.cloneWorkflow(validated);
      this.deps.onWorkflowUpdated?.(cloned);
      return { workflow: cloned, cancelled: true };
    });
  }

  /**
   * Atomically settles a running workflow into 'completed' or 'failed' with its final report.
   */
  async settleWorkflow(
    workflowId: string,
    terminalStatus: 'completed' | 'failed',
    buildFinalReport: (workflow: WorkflowRecord) => WorkflowFinalReport,
  ): Promise<{ workflow: WorkflowRecord; settled: boolean }> {
    const projectId = await this.resolveProjectIdForWorkflow(workflowId);
    if (!projectId) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    return this.withProjectLock(projectId, async () => {
      const repo = this.getRepository(projectId);
      const list = await repo.load();
      const idx = list.findIndex((w) => w.id === workflowId);
      if (idx < 0) {
        throw new Error(`Workflow not found: ${workflowId}`);
      }
      const existing = list[idx]!;
      if (existing.status !== 'running') {
        return { workflow: this.cloneWorkflow(existing), settled: false };
      }

      if (!VALID_WORKFLOW_TRANSITIONS[existing.status].includes(terminalStatus)) {
        throw new InvalidWorkflowTransitionError(existing.id, existing.status, terminalStatus);
      }

      const draft = this.cloneWorkflow(existing);
      const now = new Date().toISOString();
      draft.finalReport = workflowFinalReportSchema.parse(
        buildFinalReport(this.cloneWorkflow(draft)),
      ) as WorkflowFinalReport;
      draft.status = terminalStatus;
      draft.completedAt = now;
      draft.updatedAt = now;
      this.appendEvent(
        draft,
        terminalStatus === 'completed' ? 'workflow_completed' : 'workflow_failed',
        draft.finalReport.summary,
      );

      const validated = workflowRecordSchema.parse(draft);
      const nextList = [...list];
      nextList[idx] = validated;
      await repo.save(nextList);
      this.workflowProjectIndex.set(validated.id, validated.projectId);
      const cloned = this.cloneWorkflow(validated);
      this.deps.onWorkflowUpdated?.(cloned);
      return { workflow: cloned, settled: true };
    });
  }

  async appendTaskLog(
    workflowId: string,
    taskId: string,
    entry: TaskExecutionLogEntry,
  ): Promise<WorkflowRecord> {
    const validated = taskExecutionLogEntrySchema.parse(entry);
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      const task = wf.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task "${taskId}" not found in workflow "${workflowId}".`);
      }
      task.logs = [...task.logs, validated].slice(-MAX_TASK_LOGS);
    });
    return workflow;
  }

  async updateTaskExecutionMetadata(
    workflowId: string,
    taskId: string,
    metadata: {
      executionRunId?: string | null;
      nativeSessionId?: string | null;
      associatedTerminalId?: string | null;
    },
  ): Promise<WorkflowRecord> {
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      const task = wf.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task "${taskId}" not found in workflow "${workflowId}".`);
      }
      if (metadata.executionRunId !== undefined) {
        task.executionRunId = metadata.executionRunId;
      }
      if (metadata.nativeSessionId !== undefined) {
        task.nativeSessionId = metadata.nativeSessionId;
      }
      if (metadata.associatedTerminalId !== undefined) {
        task.associatedTerminalId = metadata.associatedTerminalId;
      }
    });
    return workflow;
  }

  async recordTaskReport(
    workflowId: string,
    taskId: string,
    report: AgentReport,
  ): Promise<WorkflowRecord> {
    const validated = agentReportSchema.parse(report) as AgentReport;
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      const task = wf.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task "${taskId}" not found in workflow "${workflowId}".`);
      }
      if (task.report) {
        task.reportHistory = [...(task.reportHistory ?? []), task.report].slice(-20);
      }
      task.report = validated;
    });
    return workflow;
  }

  async recordTaskEvaluation(
    workflowId: string,
    taskId: string,
    evaluation: TaskEvaluationRecord,
  ): Promise<WorkflowRecord> {
    const validated = taskEvaluationRecordSchema.parse(evaluation) as TaskEvaluationRecord;
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      const task = wf.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task "${taskId}" not found in workflow "${workflowId}".`);
      }
      if (task.evaluation) {
        task.evaluationHistory = [...(task.evaluationHistory ?? []), task.evaluation].slice(-20);
      }
      task.evaluation = validated;
      this.appendEvent(
        wf,
        'task_evaluated',
        `Evaluated task "${task.title}": ${validated.verdict} (${validated.evaluatedBy}).`,
        task.id,
        {
          verdict: validated.verdict,
          ...(validated.outcomeClass ? { outcomeClass: validated.outcomeClass } : {}),
        },
      );
    });
    return workflow;
  }

  async incrementTaskRetry(
    workflowId: string,
    taskId: string,
    reason: string,
    options?: { failureKind?: TaskFailureKind | null },
  ): Promise<WorkflowRecord> {
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      const task = wf.tasks.find((t) => t.id === taskId);
      if (!task) {
        throw new Error(`Task "${taskId}" not found in workflow "${workflowId}".`);
      }
      if (task.retryCount >= task.maxRetries) {
        throw new Error(
          `Task "${task.id}" has exhausted its retry budget (${task.retryCount}/${task.maxRetries}).`,
        );
      }
      task.retryCount += 1;
      task.error = null;
      task.executionRunId = null;
      task.nativeSessionId = null;
      task.completedAt = null;
      task.blockedReasonKind = null;
      if (options?.failureKind !== undefined) {
        task.lastFailureKind = options.failureKind;
      }
      this.appendEvent(
        wf,
        'task_retry',
        `Scheduled retry ${task.retryCount}/${task.maxRetries} for "${task.title}": ${reason}`,
        task.id,
        { retryCount: task.retryCount, maxRetries: task.maxRetries },
      );
    });
    return workflow;
  }

  /**
   * Atomically validates eligibility, increments retryCount once, transitions
   * the task (preserving write-approval gates), and reopens a failed workflow
   * when appropriate — all under a single project lock.
   */
  async retryTaskAtomic(
    workflowId: string,
    taskId: string,
    options: AtomicRetryOptions,
  ): Promise<AtomicRetryOutcome> {
    const projectId = await this.resolveProjectIdForWorkflow(workflowId);
    if (!projectId) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    return this.withProjectLock(projectId, async () => {
      const repo = this.getRepository(projectId);
      const list = await repo.load();
      const idx = list.findIndex((w) => w.id === workflowId);
      if (idx < 0) {
        throw new Error(`Workflow not found: ${workflowId}`);
      }

      const existing = list[idx]!;
      const task = existing.tasks.find((t) => t.id === taskId);
      if (!task) {
        return {
          workflow: this.cloneWorkflow(existing),
          retried: false,
          reason: 'task_not_found',
          message: `Task "${taskId}" not found in workflow "${workflowId}".`,
          nextStatus: null,
        };
      }

      if (existing.status === 'completed' || existing.status === 'cancelled') {
        return {
          workflow: this.cloneWorkflow(existing),
          retried: false,
          reason: 'workflow_terminal',
          message: `Cannot retry task "${taskId}" on ${existing.status} workflow.`,
          nextStatus: task.status,
        };
      }

      if (options.auto) {
        if (existing.status !== 'running') {
          return {
            workflow: this.cloneWorkflow(existing),
            retried: false,
            reason: 'workflow_not_running',
            message: `Auto-retry skipped because workflow status is "${existing.status}".`,
            nextStatus: task.status,
          };
        }
        if (existing.executionSettings.autoRetryTransientFailures !== true) {
          return {
            workflow: this.cloneWorkflow(existing),
            retried: false,
            reason: 'auto_retry_disabled',
            message: 'Automatic transient retry is disabled for this workflow.',
            nextStatus: task.status,
          };
        }
        if (task.status !== 'failed') {
          return {
            workflow: this.cloneWorkflow(existing),
            retried: false,
            reason: 'invalid_task_status',
            message: `Auto-retry skipped because task status is "${task.status}".`,
            nextStatus: task.status,
          };
        }
        if (
          options.expectedFailureKind &&
          task.lastFailureKind !== options.expectedFailureKind
        ) {
          return {
            workflow: this.cloneWorkflow(existing),
            retried: false,
            reason: 'unexpected_failure_kind',
            message: `Auto-retry skipped because failure kind is "${task.lastFailureKind ?? 'null'}".`,
            nextStatus: task.status,
          };
        }
      } else if (task.status !== 'failed' && task.status !== 'blocked') {
        return {
          workflow: this.cloneWorkflow(existing),
          retried: false,
          reason: 'invalid_task_status',
          message: `Cannot retry task "${taskId}" from status "${task.status}".`,
          nextStatus: task.status,
        };
      }

      const incompleteDeps = task.dependencies.filter((depId) => {
        const dep = existing.tasks.find((t) => t.id === depId);
        return dep?.status !== 'completed';
      });
      if (incompleteDeps.length > 0) {
        return {
          workflow: this.cloneWorkflow(existing),
          retried: false,
          reason: 'incomplete_dependencies',
          message: `Cannot retry task "${taskId}" while dependencies remain incomplete: ${incompleteDeps.join(', ')}`,
          nextStatus: task.status,
        };
      }

      if (task.retryCount >= task.maxRetries) {
        return {
          workflow: this.cloneWorkflow(existing),
          retried: false,
          reason: 'budget_exhausted',
          message: `Task "${task.id}" has exhausted its retry budget (${task.retryCount}/${task.maxRetries}).`,
          nextStatus: task.status,
        };
      }

      const nextStatus: WorkflowTaskStatus =
        task.writeAccessRequired && task.requiresApproval ? 'awaiting_approval' : 'ready';
      assertValidTaskTransition(task.id, task.status, nextStatus);

      const draft = this.cloneWorkflow(existing);
      const draftTask = draft.tasks.find((t) => t.id === taskId)!;
      const fromTaskStatus = draftTask.status;

      draftTask.retryCount += 1;
      draftTask.status = nextStatus;
      draftTask.error = null;
      draftTask.executionRunId = null;
      draftTask.nativeSessionId = null;
      draftTask.completedAt = null;
      draftTask.blockedReasonKind = null;
      draftTask.lastFailureKind = null;

      this.appendEvent(
        draft,
        'task_retry',
        `Scheduled retry ${draftTask.retryCount}/${draftTask.maxRetries} for "${draftTask.title}": ${options.reason}`,
        draftTask.id,
        { retryCount: draftTask.retryCount, maxRetries: draftTask.maxRetries, auto: Boolean(options.auto) },
      );
      this.appendEvent(
        draft,
        'task_transition',
        `Retry scheduled: ${options.reason}`,
        draftTask.id,
        { from: fromTaskStatus, to: nextStatus },
      );

      if (!options.auto && draft.status === 'failed') {
        if (!VALID_WORKFLOW_TRANSITIONS.failed.includes('running')) {
          throw new InvalidWorkflowTransitionError(draft.id, draft.status, 'running');
        }
        draft.status = 'running';
        draft.completedAt = null;
        draft.finalReport = null;
        this.appendEvent(
          draft,
          'workflow_started',
          `Workflow reopened for task "${taskId}" retry.`,
        );
      }

      draft.updatedAt = new Date().toISOString();
      const validated = workflowRecordSchema.parse(draft);
      const nextList = [...list];
      nextList[idx] = validated;
      await repo.save(nextList);
      this.workflowProjectIndex.set(validated.id, validated.projectId);
      const cloned = this.cloneWorkflow(validated);
      this.deps.onWorkflowUpdated?.(cloned);

      return {
        workflow: cloned,
        retried: true,
        reason: 'retried',
        message: `Retry ${draftTask.retryCount}/${draftTask.maxRetries} scheduled -> ${nextStatus}.`,
        nextStatus,
      };
    });
  }

  /**
   * Atomically schedules a bounded evaluation-driven revision for a task in
   * 'revision_required' state without altering approval gates or write permissions.
   */
  async scheduleTaskRevision(
    workflowId: string,
    taskId: string,
    revisionFeedback?: string,
  ): Promise<{
    workflow: WorkflowRecord;
    scheduled: boolean;
    reason: ScheduleRevisionReason;
    nextStatus: WorkflowTaskStatus;
  }> {
    const projectId = await this.resolveProjectIdForWorkflow(workflowId);
    if (!projectId) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    return this.withProjectLock(projectId, async () => {
      const repo = this.getRepository(projectId);
      const list = await repo.load();
      const idx = list.findIndex((w) => w.id === workflowId);
      if (idx < 0) {
        throw new Error(`Workflow not found: ${workflowId}`);
      }
      const existing = list[idx]!;
      const existingTask = existing.tasks.find((t) => t.id === taskId);
      if (!existingTask) {
        throw new Error(`Task "${taskId}" not found in workflow "${workflowId}".`);
      }

      if (existingTask.status !== 'revision_required') {
        return {
          workflow: this.cloneWorkflow(existing),
          scheduled: false,
          reason: 'invalid_task_status',
          nextStatus: existingTask.status,
        };
      }
      if (existing.status !== 'running') {
        return {
          workflow: this.cloneWorkflow(existing),
          scheduled: false,
          reason: 'workflow_not_running',
          nextStatus: existingTask.status,
        };
      }

      const currentRevisions = existingTask.revisionCount ?? 0;
      const maxRevisions =
        existingTask.maxRevisions ?? existing.executionSettings.defaultMaxRevisions ?? 2;
      if (currentRevisions >= maxRevisions) {
        return {
          workflow: this.cloneWorkflow(existing),
          scheduled: false,
          reason: 'budget_exhausted',
          nextStatus: existingTask.status,
        };
      }

      const draft = this.cloneWorkflow(existing);
      const task = draft.tasks.find((t) => t.id === taskId)!;
      const nextRevision = currentRevisions + 1;
      const depsCompleted = task.dependencies.every((depId) => {
        const dep = draft.tasks.find((t) => t.id === depId);
        return dep?.status === 'completed';
      });
      const nextStatus: WorkflowTaskStatus =
        task.writeAccessRequired && task.requiresApproval
          ? 'awaiting_approval'
          : depsCompleted
            ? 'ready'
            : 'pending';

      assertValidTaskTransition(task.id, task.status, nextStatus);

      task.revisionCount = nextRevision;
      if (revisionFeedback !== undefined) {
        task.revisionFeedback = revisionFeedback.slice(0, 4000);
      }
      task.error = null;
      task.executionRunId = null;
      task.nativeSessionId = null;
      task.completedAt = null;
      task.blockedReasonKind = null;
      task.status = nextStatus;

      this.appendEvent(
        draft,
        'task_revision_requested',
        `Scheduled revision ${nextRevision}/${maxRevisions} for "${task.title}" -> ${nextStatus}.`,
        task.id,
        { revisionCount: nextRevision, maxRevisions, nextStatus },
      );

      draft.updatedAt = new Date().toISOString();
      const validated = workflowRecordSchema.parse(draft);
      const nextList = [...list];
      nextList[idx] = validated;
      await repo.save(nextList);
      this.workflowProjectIndex.set(validated.id, validated.projectId);
      const cloned = this.cloneWorkflow(validated);
      this.deps.onWorkflowUpdated?.(cloned);

      return {
        workflow: cloned,
        scheduled: true,
        reason: 'scheduled',
        nextStatus,
      };
    });
  }

  /**
   * Atomically transitions any tasks left in 'revision_required' (e.g., deferred
   * when a workflow was paused mid-evaluation) once the workflow is running again.
   */
  async resumeDeferredRevisions(
    workflowId: string,
  ): Promise<{ workflow: WorkflowRecord; scheduledTaskIds: string[]; exhaustedTaskIds: string[] }> {
    const projectId = await this.resolveProjectIdForWorkflow(workflowId);
    if (!projectId) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    return this.withProjectLock(projectId, async () => {
      const repo = this.getRepository(projectId);
      const list = await repo.load();
      const idx = list.findIndex((w) => w.id === workflowId);
      if (idx < 0) {
        throw new Error(`Workflow not found: ${workflowId}`);
      }
      const existing = list[idx]!;
      if (existing.status !== 'running') {
        return {
          workflow: this.cloneWorkflow(existing),
          scheduledTaskIds: [],
          exhaustedTaskIds: [],
        };
      }

      const draft = this.cloneWorkflow(existing);
      const scheduledTaskIds: string[] = [];
      const exhaustedTaskIds: string[] = [];
      const now = new Date().toISOString();

      for (const task of draft.tasks) {
        if (task.status !== 'revision_required') {
          continue;
        }
        const currentRevisions = task.revisionCount ?? 0;
        const maxRevisions =
          task.maxRevisions ?? draft.executionSettings.defaultMaxRevisions ?? 2;
        if (currentRevisions >= maxRevisions) {
          assertValidTaskTransition(task.id, task.status, 'failed');
          task.status = 'failed';
          task.completedAt = now;
          task.lastFailureKind = 'permanent';
          task.error = `Revision limit exhausted (${currentRevisions}/${maxRevisions}).`;
          exhaustedTaskIds.push(task.id);
          this.appendEvent(
            draft,
            'task_transition',
            `Revision budget exhausted (${currentRevisions}/${maxRevisions}) on resume.`,
            task.id,
            { from: 'revision_required', to: 'failed' },
          );
          continue;
        }

        const nextRevision = currentRevisions + 1;
        const depsCompleted = task.dependencies.every((depId) => {
          const dep = draft.tasks.find((t) => t.id === depId);
          return dep?.status === 'completed';
        });
        const nextStatus: WorkflowTaskStatus =
          task.writeAccessRequired && task.requiresApproval
            ? 'awaiting_approval'
            : depsCompleted
              ? 'ready'
              : 'pending';

        assertValidTaskTransition(task.id, task.status, nextStatus);
        task.revisionCount = nextRevision;
        task.error = null;
        task.executionRunId = null;
        task.nativeSessionId = null;
        task.completedAt = null;
        task.blockedReasonKind = null;
        task.status = nextStatus;
        scheduledTaskIds.push(task.id);
        this.appendEvent(
          draft,
          'task_revision_requested',
          `Resumed deferred revision ${nextRevision}/${maxRevisions} for "${task.title}" -> ${nextStatus}.`,
          task.id,
          { revisionCount: nextRevision, maxRevisions, nextStatus },
        );
      }

      if (scheduledTaskIds.length === 0 && exhaustedTaskIds.length === 0) {
        return {
          workflow: this.cloneWorkflow(existing),
          scheduledTaskIds: [],
          exhaustedTaskIds: [],
        };
      }

      draft.updatedAt = now;
      const validated = workflowRecordSchema.parse(draft);
      const nextList = [...list];
      nextList[idx] = validated;
      await repo.save(nextList);
      this.workflowProjectIndex.set(validated.id, validated.projectId);
      const cloned = this.cloneWorkflow(validated);
      this.deps.onWorkflowUpdated?.(cloned);
      return { workflow: cloned, scheduledTaskIds, exhaustedTaskIds };
    });
  }

  /**
   * Atomically unblocks tasks whose blockedReasonKind is 'dependency' once all
   * of their upstream dependencies have reached 'completed', preserving DAG order.
   */
  async unblockDependencyTasks(
    workflowId: string,
  ): Promise<{ workflow: WorkflowRecord; unblockedTaskIds: string[] }> {
    const projectId = await this.resolveProjectIdForWorkflow(workflowId);
    if (!projectId) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    return this.withProjectLock(projectId, async () => {
      const repo = this.getRepository(projectId);
      const list = await repo.load();
      const idx = list.findIndex((w) => w.id === workflowId);
      if (idx < 0) {
        throw new Error(`Workflow not found: ${workflowId}`);
      }
      const existing = list[idx]!;
      const dag = validateTaskDependencyGraph(existing.tasks);
      if (!dag.valid) {
        throw new Error(`Workflow DAG is invalid: ${dag.errors.join('; ')}`);
      }

      const draft = this.cloneWorkflow(existing);
      const unblockedTaskIds: string[] = [];

      for (const taskId of dag.topologicalOrder) {
        const task = draft.tasks.find((t) => t.id === taskId);
        if (
          !task ||
          task.status !== 'blocked' ||
          task.blockedReasonKind !== 'dependency' ||
          task.dependencies.length === 0
        ) {
          continue;
        }

        const allDepsCompleted = task.dependencies.every((depId) => {
          const dep = draft.tasks.find((t) => t.id === depId);
          return dep?.status === 'completed';
        });
        if (!allDepsCompleted) {
          continue;
        }

        assertValidTaskTransition(task.id, task.status, 'pending');
        task.status = 'pending';
        task.blockedReasonKind = null;
        task.error = null;
        task.completedAt = null;
        unblockedTaskIds.push(task.id);
        this.appendEvent(
          draft,
          'task_unblocked',
          `Dependencies satisfied; unblocked "${task.title}" to pending.`,
          task.id,
        );
      }

      if (unblockedTaskIds.length === 0) {
        return { workflow: this.cloneWorkflow(existing), unblockedTaskIds: [] };
      }

      draft.updatedAt = new Date().toISOString();
      const validated = workflowRecordSchema.parse(draft);
      const nextList = [...list];
      nextList[idx] = validated;
      await repo.save(nextList);
      this.workflowProjectIndex.set(validated.id, validated.projectId);
      const cloned = this.cloneWorkflow(validated);
      this.deps.onWorkflowUpdated?.(cloned);
      return { workflow: cloned, unblockedTaskIds };
    });
  }

  async setFinalReport(
    workflowId: string,
    report: WorkflowFinalReport,
  ): Promise<WorkflowRecord> {
    const validated = workflowFinalReportSchema.parse(report) as WorkflowFinalReport;
    const { workflow } = await this.mutateWorkflow(workflowId, (wf) => {
      wf.finalReport = validated;
    });
    return workflow;
  }

  /**
   * Atomically reconciles a persisted workflow during startup recovery.
   * When mutator returns null, no disk write or update notification is emitted.
   */
  async reconcilePersistedWorkflow(
    workflowId: string,
    mutator: (workflow: WorkflowRecord) => WorkflowRecoveryReport | null,
  ): Promise<{ workflow: WorkflowRecord; report: WorkflowRecoveryReport | null }> {
    const projectId = await this.resolveProjectIdForWorkflow(workflowId);
    if (!projectId) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    return this.withProjectLock(projectId, async () => {
      const repo = this.getRepository(projectId);
      const list = await repo.load();
      const idx = list.findIndex((w) => w.id === workflowId);
      if (idx < 0) {
        throw new Error(`Workflow not found: ${workflowId}`);
      }
      const existing = list[idx]!;
      const draft = this.cloneWorkflow(existing);
      const report = mutator(draft);
      if (!report || !report.reconciled) {
        return { workflow: this.cloneWorkflow(existing), report };
      }

      draft.updatedAt = new Date().toISOString();
      const validated = workflowRecordSchema.parse(draft);
      const nextList = [...list];
      nextList[idx] = validated;
      await repo.save(nextList);
      this.workflowProjectIndex.set(validated.id, validated.projectId);
      const cloned = this.cloneWorkflow(validated);
      this.deps.onWorkflowUpdated?.(cloned);
      return { workflow: cloned, report };
    });
  }
}
