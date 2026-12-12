import crypto from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type {
  CoordinatorProviderId,
  GeneratedPlanPayload,
  GeneratedPlanTaskInput,
  OrchestratedTask,
  TaskBlockedReasonKind,
  WorkflowExecutionSettings,
  WorkflowRecord,
  WorkflowTaskStatus,
} from '@shared/types';

export const CURRENT_WORKFLOW_SCHEMA_VERSION = 2;

export const workflowStatusSchema = z.enum([
  'draft',
  'awaiting_approval',
  'running',
  'paused',
  'completed',
  'failed',
  'cancelled',
]);

export const workflowTaskStatusSchema = z.enum([
  'pending',
  'ready',
  'awaiting_approval',
  'assigned',
  'running',
  'evaluating',
  'revision_required',
  'completed',
  'failed',
  'blocked',
  'cancelled',
]);

export const taskPrioritySchema = z.enum(['low', 'medium', 'high', 'critical']);

export const acceptanceCriterionKindSchema = z.enum([
  'file_exists',
  'file_modified',
  'command_executed',
  'test_passed',
  'output_contains',
  'custom',
]);

function isSafeRelativeTargetPath(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return false;
  }
  if (path.isAbsolute(trimmed) || path.win32.isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed)) {
    return false;
  }
  const normalized = trimmed.replace(/\\/g, '/');
  const segments = normalized.split('/');
  return !segments.some((segment) => segment === '..');
}

export const acceptanceCriterionSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    kind: acceptanceCriterionKindSchema,
    description: z.string().trim().min(1).max(1000),
    targetPath: z.string().trim().max(512).nullable().optional(),
    expectedCommand: z.string().trim().max(512).nullable().optional(),
    expectedText: z.string().trim().max(1000).nullable().optional(),
    required: z.boolean(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.kind === 'file_exists' || val.kind === 'file_modified') {
      if (!val.targetPath || !val.targetPath.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['targetPath'],
          message: `${val.kind} requires a non-empty relative targetPath.`,
        });
      } else if (!isSafeRelativeTargetPath(val.targetPath)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['targetPath'],
          message: `targetPath "${val.targetPath}" must be a safe relative path without traversal.`,
        });
      }
    }
    if (val.kind === 'command_executed' && (!val.expectedCommand || !val.expectedCommand.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expectedCommand'],
        message: 'command_executed requires a non-empty expectedCommand.',
      });
    }
    if (val.kind === 'output_contains' && (!val.expectedText || !val.expectedText.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expectedText'],
        message: 'output_contains requires a non-empty expectedText.',
      });
    }
  });

export const generatedPlanTaskSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(8000),
    roleId: z.string().trim().min(1).max(64),
    priority: taskPrioritySchema,
    dependencies: z.array(z.string().trim().min(1).max(64)).max(32),
    acceptanceCriteria: z.array(z.string().trim().min(1).max(1000)).min(1).max(20),
    structuredCriteria: z.array(acceptanceCriterionSchema).max(20).optional(),
    writeAccessRequired: z.boolean(),
    recommendedProviderId: z.string().trim().min(1).max(64).nullable().optional(),
  })
  .strict();

export const generatedPlanSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    summary: z.string().trim().min(1).max(4000),
    tasks: z.array(generatedPlanTaskSchema).min(1).max(50),
    risks: z.array(z.string().trim().min(1).max(1000)).max(20),
  })
  .strict();

export const taskEvaluationCriterionResultSchema = z
  .object({
    criterionId: z.string().trim().min(1).max(64).nullable().optional(),
    criterion: z.string().trim().min(1).max(1000),
    met: z.boolean(),
    status: z.enum(['met', 'not_met', 'inconclusive']).optional(),
    evidence: z.string().trim().min(1).max(2000),
  })
  .strict();

export const evaluationPayloadSchema = z
  .object({
    verdict: z.enum(['approved', 'revision_required', 'failed', 'blocked']),
    summary: z.string().trim().min(1).max(4000),
    criteriaResults: z.array(taskEvaluationCriterionResultSchema).min(1).max(30),
    revisionFeedback: z.string().trim().max(4000).nullable(),
  })
  .strict();

export const verificationCheckResultSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    passed: z.boolean(),
    exitCode: z.number().int().nullable().optional(),
    summary: z.string().trim().max(2000),
  })
  .strict();

export const agentReportSchema = z
  .object({
    taskId: z.string().trim().min(1).max(64),
    providerId: z.string().trim().min(1).max(64),
    summary: z.string().trim().min(1).max(8000),
    filesModified: z.array(z.string().max(1024)).max(500),
    commandsExecuted: z.array(z.string().max(1024)).max(200),
    testResults: z.array(verificationCheckResultSchema).max(100),
    unresolvedIssues: z.array(z.string().max(2000)).max(100),
    completionStatus: z.enum(['reported_complete', 'partial', 'blocked', 'failed']),
    exitCode: z.number().int().nullable(),
    durationMs: z.number().int().nonnegative(),
    evidence: z.array(z.string().max(2000)).max(200),
    rawOutputExcerpt: z.string().max(32768),
    createdAt: z.string(),
  })
  .strict();

export const taskEvaluationRecordSchema = z
  .object({
    taskId: z.string().trim().min(1).max(64),
    verdict: z.enum(['approved', 'revision_required', 'failed', 'blocked']),
    outcomeClass: z.enum(['accepted', 'rejected', 'incomplete', 'inconclusive']).optional(),
    attemptNumber: z.number().int().positive().optional(),
    summary: z.string().trim().min(1).max(4000),
    criteriaResults: z.array(taskEvaluationCriterionResultSchema).max(30),
    missingEvidence: z.array(z.string().max(1000)).max(30).optional(),
    revisionFeedback: z.string().max(4000).nullable(),
    evaluatedBy: z.string().trim().min(1).max(64),
    evaluatedAt: z.string(),
  })
  .strict();

export const taskExecutionLogEntrySchema = z
  .object({
    timestamp: z.string(),
    level: z.enum(['info', 'warn', 'error']),
    source: z.enum(['orchestrator', 'agent', 'terminal']),
    message: z.string().max(8192),
  })
  .strict();

export const orchestratedTaskSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    workflowId: z.string().uuid(),
    projectId: z.string().uuid(),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(8000),
    roleId: z.string().trim().min(1).max(64),
    priority: taskPrioritySchema,
    status: workflowTaskStatusSchema,
    dependencies: z.array(z.string().trim().min(1).max(64)).max(32),
    acceptanceCriteria: z.array(z.string().trim().min(1).max(1000)).min(1).max(20),
    structuredCriteria: z.array(acceptanceCriterionSchema).max(20).optional(),
    requiresApproval: z.boolean(),
    writeAccessRequired: z.boolean(),
    assignedProviderId: z.string().trim().min(1).max(64).nullable(),
    assignedAccountId: z.string().uuid().nullable(),
    assignmentReason: z.string().max(1000).nullable(),
    executionRunId: z.string().max(128).nullable(),
    associatedTerminalId: z.string().max(128).nullable(),
    nativeSessionId: z.string().max(256).nullable(),
    retryCount: z.number().int().nonnegative(),
    maxRetries: z.number().int().nonnegative().max(5),
    revisionCount: z.number().int().nonnegative().optional(),
    maxRevisions: z.number().int().nonnegative().max(5).optional(),
    revisionFeedback: z.string().max(4000).nullable(),
    report: agentReportSchema.nullable(),
    reportHistory: z.array(agentReportSchema).max(20).optional(),
    evaluation: taskEvaluationRecordSchema.nullable(),
    evaluationHistory: z.array(taskEvaluationRecordSchema).max(20).optional(),
    lastFailureKind: z
      .enum(['transient', 'permanent', 'timeout', 'cancelled', 'interrupted'])
      .nullable()
      .optional(),
    blockedReasonKind: z
      .enum(['dependency', 'routing', 'evaluator', 'approval', 'recovery'])
      .nullable()
      .optional(),
    error: z.string().max(4000).nullable(),
    logs: z.array(taskExecutionLogEntrySchema).max(500),
    createdAt: z.string(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
  })
  .strict();

export const workflowExecutionSettingsSchema = z
  .object({
    maxConcurrency: z.number().int().min(1).max(8),
    maxConcurrentWriteTasks: z.literal(1),
    defaultMaxRetries: z.number().int().min(0).max(5),
    defaultMaxRevisions: z.number().int().min(0).max(5).optional(),
    autoRetryTransientFailures: z.boolean().optional(),
    defaultTimeoutMs: z.number().int().min(10000).max(1800000),
    requireApprovalBeforeRun: z.boolean(),
    allowWriteActions: z.boolean(),
    allowOpenCodeAutoApprove: z.boolean(),
  })
  .strict();

export const workflowEventSchema = z
  .object({
    id: z.string().uuid(),
    timestamp: z.string(),
    type: z.enum([
      'workflow_created',
      'plan_validated',
      'workflow_approved',
      'workflow_started',
      'workflow_paused',
      'workflow_resumed',
      'workflow_completed',
      'workflow_failed',
      'workflow_cancelled',
      'workflow_recovered',
      'task_transition',
      'task_assigned',
      'task_evaluated',
      'task_revision_requested',
      'task_retry',
      'task_unblocked',
      'replan_requested',
    ]),
    taskId: z.string().max(64).nullable().optional(),
    message: z.string().max(2000),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const workflowFinalReportSchema = z
  .object({
    workflowId: z.string().uuid(),
    outcome: z.enum(['completed', 'partial', 'failed', 'cancelled']),
    summary: z.string().max(8000),
    completedTaskIds: z.array(z.string()).max(100),
    failedTaskIds: z.array(z.string()).max(100),
    blockedTaskIds: z.array(z.string()).max(100),
    providersUsed: z.array(z.string()).max(20),
    filesModified: z.array(z.string()).max(500),
    remainingIssues: z.array(z.string()).max(100),
    generatedAt: z.string(),
  })
  .strict();

export const workflowRecordSchema = z
  .object({
    schemaVersion: z.literal(CURRENT_WORKFLOW_SCHEMA_VERSION),
    id: z.string().uuid(),
    projectId: z.string().uuid(),
    title: z.string().trim().min(1).max(160),
    objective: z.string().trim().min(1).max(16384),
    status: workflowStatusSchema,
    mode: z.enum(['coordinator', 'manual']),
    coordinatorProviderId: z.string().trim().min(1).max(64).nullable(),
    coordinatorModelId: z.string().trim().min(1).max(128).nullable(),
    executionSettings: workflowExecutionSettingsSchema,
    tasks: z.array(orchestratedTaskSchema).min(1).max(50),
    risks: z.array(z.string().max(1000)).max(20),
    planSummary: z.string().max(4000).nullable(),
    finalReport: workflowFinalReportSchema.nullable(),
    history: z.array(workflowEventSchema).max(2000),
    createdAt: z.string(),
    updatedAt: z.string(),
    approvedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    recoveredAt: z.string().nullable().optional(),
  })
  .strict();

/**
 * Authoritative task state-machine transition table enforced by OrchestratorService
 * and WorkflowManager.
 */
export const VALID_TASK_TRANSITIONS: Record<WorkflowTaskStatus, readonly WorkflowTaskStatus[]> = {
  pending: ['ready', 'blocked', 'awaiting_approval', 'cancelled'],
  ready: ['awaiting_approval', 'assigned', 'blocked', 'cancelled'],
  awaiting_approval: ['pending', 'ready', 'assigned', 'blocked', 'cancelled'],
  assigned: ['running', 'ready', 'failed', 'cancelled'],
  running: ['evaluating', 'failed', 'blocked', 'cancelled'],
  evaluating: ['completed', 'revision_required', 'failed', 'blocked', 'cancelled'],
  revision_required: ['pending', 'ready', 'awaiting_approval', 'failed', 'cancelled'],
  blocked: ['pending', 'ready', 'awaiting_approval', 'failed', 'cancelled'],
  failed: ['ready', 'awaiting_approval', 'cancelled'],
  completed: [],
  cancelled: [],
};

export class InvalidTaskTransitionError extends Error {
  constructor(
    public readonly taskId: string,
    public readonly fromStatus: WorkflowTaskStatus,
    public readonly toStatus: WorkflowTaskStatus,
  ) {
    super(`Invalid task state transition for "${taskId}": ${fromStatus} -> ${toStatus}`);
    this.name = 'InvalidTaskTransitionError';
  }
}

export function isValidTaskTransition(
  from: WorkflowTaskStatus,
  to: WorkflowTaskStatus,
): boolean {
  return VALID_TASK_TRANSITIONS[from].includes(to);
}

export function assertValidTaskTransition(
  taskId: string,
  from: WorkflowTaskStatus,
  to: WorkflowTaskStatus,
): void {
  if (!isValidTaskTransition(from, to)) {
    throw new InvalidTaskTransitionError(taskId, from, to);
  }
}

export interface DependencyGraphValidationResult {
  valid: boolean;
  errors: string[];
  topologicalOrder: string[];
}

/**
 * Validates task ID uniqueness, dependency existence, self-loops, and acyclicity,
 * returning a deterministic topological order when valid.
 */
export function validateTaskDependencyGraph(
  tasks: ReadonlyArray<Pick<GeneratedPlanTaskInput, 'id' | 'dependencies'>>,
): DependencyGraphValidationResult {
  const errors: string[] = [];
  const taskIds = new Set<string>();
  const depsById = new Map<string, string[]>();

  for (const task of tasks) {
    if (taskIds.has(task.id)) {
      errors.push(`Duplicate task ID "${task.id}" found in plan.`);
      continue;
    }
    taskIds.add(task.id);
    depsById.set(task.id, task.dependencies);
  }

  for (const task of tasks) {
    const seenDeps = new Set<string>();
    for (const depId of task.dependencies) {
      if (seenDeps.has(depId)) {
        errors.push(`Task "${task.id}" lists duplicate dependency "${depId}".`);
        continue;
      }
      seenDeps.add(depId);
      if (depId === task.id) {
        errors.push(`Task "${task.id}" cannot depend on itself.`);
      } else if (!taskIds.has(depId)) {
        errors.push(`Task "${task.id}" references unknown dependency "${depId}".`);
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, topologicalOrder: [] };
  }

  // 3-color DFS cycle detection (0 = unvisited, 1 = visiting, 2 = visited)
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  let cycleDetected: string[] | null = null;

  const visit = (id: string): void => {
    if (cycleDetected) {
      return;
    }
    color.set(id, 1);
    stack.push(id);

    const deps = depsById.get(id) ?? [];
    for (const depId of deps) {
      const state = color.get(depId) ?? 0;
      if (state === 1) {
        const idx = stack.indexOf(depId);
        cycleDetected = [...stack.slice(idx >= 0 ? idx : 0), depId];
        return;
      }
      if (state === 0) {
        visit(depId);
        if (cycleDetected) {
          return;
        }
      }
    }

    stack.pop();
    color.set(id, 2);
  };

  for (const task of tasks) {
    if ((color.get(task.id) ?? 0) === 0) {
      visit(task.id);
    }
    if (cycleDetected) {
      break;
    }
  }

  if (cycleDetected) {
    const cyclePath = (cycleDetected as string[]).join(' -> ');
    return {
      valid: false,
      errors: [`Circular dependency detected: ${cyclePath}`],
      topologicalOrder: [],
    };
  }

  // Kahn's algorithm for deterministic topological order
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const task of tasks) {
    inDegree.set(task.id, task.dependencies.length);
    for (const depId of task.dependencies) {
      const list = dependents.get(depId) ?? [];
      list.push(task.id);
      dependents.set(depId, list);
    }
  }

  const queue: string[] = [];
  for (const task of tasks) {
    if ((inDegree.get(task.id) ?? 0) === 0) {
      queue.push(task.id);
    }
  }

  const topologicalOrder: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    topologicalOrder.push(current);
    for (const dependentId of dependents.get(current) ?? []) {
      const nextDeg = (inDegree.get(dependentId) ?? 1) - 1;
      inDegree.set(dependentId, nextDeg);
      if (nextDeg === 0) {
        queue.push(dependentId);
      }
    }
  }

  return { valid: true, errors: [], topologicalOrder };
}

export type PlanValidationResult =
  | { ok: true; plan: GeneratedPlanPayload; topologicalOrder: string[] }
  | { ok: false; errors: string[] };

export function validateGeneratedPlan(rawPlan: unknown): PlanValidationResult {
  const parsed = generatedPlanSchema.safeParse(rawPlan);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map(
        (issue) => `${issue.path.join('.') || 'plan'}: ${issue.message}`,
      ),
    };
  }

  const dag = validateTaskDependencyGraph(parsed.data.tasks);
  if (!dag.valid) {
    return { ok: false, errors: dag.errors };
  }

  return {
    ok: true,
    plan: parsed.data,
    topologicalOrder: dag.topologicalOrder,
  };
}

export const DEFAULT_WORKFLOW_EXECUTION_SETTINGS: WorkflowExecutionSettings = {
  maxConcurrency: 2,
  maxConcurrentWriteTasks: 1,
  defaultMaxRetries: 2,
  defaultMaxRevisions: 2,
  autoRetryTransientFailures: false,
  defaultTimeoutMs: 300000,
  requireApprovalBeforeRun: true,
  allowWriteActions: false,
  allowOpenCodeAutoApprove: false,
};

export function buildDraftWorkflowFromPlan(params: {
  projectId: string;
  objective: string;
  plan: GeneratedPlanPayload;
  mode: 'coordinator' | 'manual';
  coordinatorProviderId: CoordinatorProviderId | null;
  coordinatorModelId: string | null;
  executionSettings?: Partial<WorkflowExecutionSettings>;
}): WorkflowRecord {
  const validation = validateGeneratedPlan(params.plan);
  if (!validation.ok) {
    throw new Error(`Cannot build draft workflow from invalid plan: ${validation.errors.join('; ')}`);
  }

  const now = new Date().toISOString();
  const workflowId = crypto.randomUUID();
  const settings: WorkflowExecutionSettings = {
    ...DEFAULT_WORKFLOW_EXECUTION_SETTINGS,
    ...params.executionSettings,
    maxConcurrentWriteTasks: 1,
  };

  const tasks: OrchestratedTask[] = validation.plan.tasks.map((taskInput) => {
    const requiresApproval = taskInput.writeAccessRequired;
    return {
      id: taskInput.id,
      workflowId,
      projectId: params.projectId,
      title: taskInput.title,
      description: taskInput.description,
      roleId: taskInput.roleId,
      priority: taskInput.priority,
      status: 'pending',
      dependencies: [...taskInput.dependencies],
      acceptanceCriteria: [...taskInput.acceptanceCriteria],
      structuredCriteria: taskInput.structuredCriteria
        ? taskInput.structuredCriteria.map((c) => ({ ...c }))
        : [],
      requiresApproval,
      writeAccessRequired: taskInput.writeAccessRequired,
      assignedProviderId: taskInput.recommendedProviderId ?? null,
      assignedAccountId: null,
      assignmentReason: taskInput.recommendedProviderId
        ? `Suggested by ${params.mode === 'coordinator' ? 'coordinator plan' : 'manual plan'}`
        : null,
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
    };
  });

  const record: WorkflowRecord = {
    schemaVersion: CURRENT_WORKFLOW_SCHEMA_VERSION,
    id: workflowId,
    projectId: params.projectId,
    title: validation.plan.title,
    objective: params.objective.trim(),
    status: 'awaiting_approval',
    mode: params.mode,
    coordinatorProviderId: params.coordinatorProviderId,
    coordinatorModelId: params.coordinatorModelId,
    executionSettings: settings,
    tasks,
    risks: [...validation.plan.risks],
    planSummary: validation.plan.summary,
    finalReport: null,
    history: [
      {
        id: crypto.randomUUID(),
        timestamp: now,
        type: 'workflow_created',
        taskId: null,
        message: `Draft workflow created (${params.mode} mode) with ${tasks.length} task(s).`,
      },
      {
        id: crypto.randomUUID(),
        timestamp: now,
        type: 'plan_validated',
        taskId: null,
        message: `Validated DAG (${validation.topologicalOrder.join(' -> ')}); awaiting user approval.`,
      },
    ],
    createdAt: now,
    updatedAt: now,
    approvedAt: null,
    completedAt: null,
    recoveredAt: null,
  };

  return workflowRecordSchema.parse(record);
}

/**
 * Migrates a persisted v1 WorkflowRecord to v2 without losing tasks, reports,
 * evaluation records, or workflow history.
 */
export function migrateWorkflowRecord(raw: unknown): WorkflowRecord {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Cannot migrate non-object workflow record.');
  }
  const obj = raw as Record<string, unknown>;
  const rawTasks = Array.isArray(obj.tasks) ? (obj.tasks as Array<Record<string, unknown>>) : [];
  const taskStatusById = new Map<string, string>();
  for (const t of rawTasks) {
    if (typeof t.id === 'string' && typeof t.status === 'string') {
      taskStatusById.set(t.id, t.status);
    }
  }

  const rawSettings =
    typeof obj.executionSettings === 'object' && obj.executionSettings !== null
      ? (obj.executionSettings as Record<string, unknown>)
      : {};

  const migratedSettings: WorkflowExecutionSettings = {
    maxConcurrency:
      typeof rawSettings.maxConcurrency === 'number' ? rawSettings.maxConcurrency : 2,
    maxConcurrentWriteTasks: 1,
    defaultMaxRetries:
      typeof rawSettings.defaultMaxRetries === 'number' ? rawSettings.defaultMaxRetries : 2,
    defaultMaxRevisions:
      typeof rawSettings.defaultMaxRevisions === 'number'
        ? rawSettings.defaultMaxRevisions
        : 2,
    autoRetryTransientFailures:
      typeof rawSettings.autoRetryTransientFailures === 'boolean'
        ? rawSettings.autoRetryTransientFailures
        : false,
    defaultTimeoutMs:
      typeof rawSettings.defaultTimeoutMs === 'number' ? rawSettings.defaultTimeoutMs : 300000,
    requireApprovalBeforeRun:
      typeof rawSettings.requireApprovalBeforeRun === 'boolean'
        ? rawSettings.requireApprovalBeforeRun
        : true,
    allowWriteActions:
      typeof rawSettings.allowWriteActions === 'boolean' ? rawSettings.allowWriteActions : false,
    allowOpenCodeAutoApprove:
      typeof rawSettings.allowOpenCodeAutoApprove === 'boolean'
        ? rawSettings.allowOpenCodeAutoApprove
        : false,
  };

  const migratedTasks = rawTasks.map((t) => {
    const deps = Array.isArray(t.dependencies) ? (t.dependencies as string[]) : [];
    const status = typeof t.status === 'string' ? t.status : 'pending';
    let blockedReasonKind: TaskBlockedReasonKind | null =
      typeof t.blockedReasonKind === 'string'
        ? (t.blockedReasonKind as TaskBlockedReasonKind)
        : null;
    if (status === 'blocked' && !blockedReasonKind) {
      const hasFailedOrBlockedDep = deps.some((depId) => {
        const depStatus = taskStatusById.get(depId);
        return depStatus === 'failed' || depStatus === 'blocked' || depStatus === 'cancelled';
      });
      blockedReasonKind = hasFailedOrBlockedDep ? 'dependency' : null;
    }

    return {
      ...t,
      structuredCriteria: Array.isArray(t.structuredCriteria) ? t.structuredCriteria : [],
      revisionCount: typeof t.revisionCount === 'number' ? t.revisionCount : 0,
      maxRevisions:
        typeof t.maxRevisions === 'number'
          ? t.maxRevisions
          : typeof t.maxRetries === 'number'
            ? t.maxRetries
            : migratedSettings.defaultMaxRevisions ?? 2,
      reportHistory: Array.isArray(t.reportHistory) ? t.reportHistory : [],
      evaluationHistory: Array.isArray(t.evaluationHistory) ? t.evaluationHistory : [],
      lastFailureKind: t.lastFailureKind ?? null,
      blockedReasonKind,
    };
  });

  const migrated = {
    ...obj,
    schemaVersion: CURRENT_WORKFLOW_SCHEMA_VERSION,
    executionSettings: migratedSettings,
    tasks: migratedTasks,
    recoveredAt: obj.recoveredAt ?? null,
  };

  return workflowRecordSchema.parse(migrated);
}

/**
 * Migrates an array of persisted workflow records from schemaVersion < CURRENT_WORKFLOW_SCHEMA_VERSION.
 */
export function migrateWorkflowList(rawData: unknown, fromVersion: number): WorkflowRecord[] {
  if (!Array.isArray(rawData)) {
    throw new Error(`Expected workflow array during v${fromVersion} -> v${CURRENT_WORKFLOW_SCHEMA_VERSION} migration.`);
  }
  return rawData.map((entry) => migrateWorkflowRecord(entry));
}

/**
 * Migrates an array of persisted workflow records while isolating individual
 * invalid legacy entries into `quarantinedItems` rather than discarding valid
 * workflows. If every non-empty entry fails migration, throws so the original
 * file is preserved untouched.
 */
export function migrateWorkflowListWithQuarantine(
  rawData: unknown,
  fromVersion: number,
): { data: WorkflowRecord[]; quarantinedItems: unknown[] } {
  if (!Array.isArray(rawData)) {
    throw new Error(
      `Expected workflow array during v${fromVersion} -> v${CURRENT_WORKFLOW_SCHEMA_VERSION} migration.`,
    );
  }
  const migrated: WorkflowRecord[] = [];
  const quarantinedItems: unknown[] = [];
  const errors: string[] = [];

  for (const entry of rawData) {
    try {
      migrated.push(migrateWorkflowRecord(entry));
    } catch (error) {
      quarantinedItems.push(entry);
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }

  if (rawData.length > 0 && migrated.length === 0) {
    throw new Error(
      `All ${rawData.length} workflow record(s) failed v${fromVersion} -> v${CURRENT_WORKFLOW_SCHEMA_VERSION} migration: ${errors[0] ?? 'Unknown error'}`,
    );
  }

  return { data: migrated, quarantinedItems };
}

export function buildManualDraftWorkflow(params: {
  projectId: string;
  title: string;
  objective: string;
  summary?: string;
  tasks: GeneratedPlanTaskInput[];
  risks?: string[];
  executionSettings?: Partial<WorkflowExecutionSettings>;
}): WorkflowRecord {
  return buildDraftWorkflowFromPlan({
    projectId: params.projectId,
    objective: params.objective,
    plan: {
      title: params.title,
      summary: params.summary?.trim() || params.objective.trim(),
      tasks: params.tasks,
      risks: params.risks ?? [],
    },
    mode: 'manual',
    coordinatorProviderId: null,
    coordinatorModelId: null,
    executionSettings: params.executionSettings,
  });
}
