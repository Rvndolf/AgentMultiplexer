import crypto from 'node:crypto';
import { z } from 'zod';
import type {
  CoordinatorProviderId,
  GeneratedPlanPayload,
  GeneratedPlanTaskInput,
  OrchestratedTask,
  WorkflowExecutionSettings,
  WorkflowRecord,
  WorkflowTaskStatus,
} from '@shared/types';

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

export const generatedPlanTaskSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(8000),
    roleId: z.string().trim().min(1).max(64),
    priority: taskPrioritySchema,
    dependencies: z.array(z.string().trim().min(1).max(64)).max(32),
    acceptanceCriteria: z.array(z.string().trim().min(1).max(1000)).min(1).max(20),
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
    criterion: z.string().trim().min(1).max(1000),
    met: z.boolean(),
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
    summary: z.string().trim().min(1).max(4000),
    criteriaResults: z.array(taskEvaluationCriterionResultSchema).max(30),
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
    revisionFeedback: z.string().max(4000).nullable(),
    report: agentReportSchema.nullable(),
    evaluation: taskEvaluationRecordSchema.nullable(),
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
      'task_transition',
      'task_assigned',
      'task_retry',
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
    schemaVersion: z.literal(1),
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
  failed: ['ready', 'cancelled'],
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
      revisionFeedback: null,
      report: null,
      evaluation: null,
      error: null,
      logs: [],
      createdAt: now,
      startedAt: null,
      completedAt: null,
    };
  });

  const record: WorkflowRecord = {
    schemaVersion: 1,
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
  };

  return workflowRecordSchema.parse(record);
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
