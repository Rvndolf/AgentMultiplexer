import type { ProviderId } from './agent';
import type { CoordinatorProviderId } from './coordinator';
import type { NormalizedExecutionEvent } from './execution';
import type { TaskExecutionLogEntry } from './task';

export type WorkflowStatus =
  | 'draft'
  | 'awaiting_approval'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type WorkflowTaskStatus =
  | 'pending'
  | 'ready'
  | 'awaiting_approval'
  | 'assigned'
  | 'running'
  | 'evaluating'
  | 'revision_required'
  | 'completed'
  | 'failed'
  | 'blocked'
  | 'cancelled';

export type TaskPriority = 'low' | 'medium' | 'high' | 'critical';

export interface AgentRoleDefinition {
  id: string;
  name: string;
  description: string;
  systemInstructions: string;
  readOnly: boolean;
  preferredProviders: ProviderId[];
  isBuiltIn: boolean;
}

export interface VerificationCheckResult {
  name: string;
  passed: boolean;
  exitCode?: number | null;
  summary: string;
}

export interface AgentReport {
  taskId: string;
  providerId: ProviderId;
  summary: string;
  filesModified: string[];
  commandsExecuted: string[];
  testResults: VerificationCheckResult[];
  unresolvedIssues: string[];
  completionStatus: 'reported_complete' | 'partial' | 'blocked' | 'failed';
  exitCode: number | null;
  durationMs: number;
  evidence: string[];
  rawOutputExcerpt: string;
  createdAt: string;
}

export type AcceptanceCriterionKind =
  | 'file_exists'
  | 'file_modified'
  | 'command_executed'
  | 'test_passed'
  | 'output_contains'
  | 'custom';

export interface AcceptanceCriterion {
  id: string;
  kind: AcceptanceCriterionKind;
  description: string;
  targetPath?: string | null;
  expectedCommand?: string | null;
  expectedText?: string | null;
  required: boolean;
}

export type CriterionEvaluationStatus = 'met' | 'not_met' | 'inconclusive';

export type EvaluationOutcomeClass = 'accepted' | 'rejected' | 'incomplete' | 'inconclusive';

export type TaskFailureKind = 'transient' | 'permanent' | 'timeout' | 'cancelled' | 'interrupted';

export type TaskBlockedReasonKind =
  | 'dependency'
  | 'routing'
  | 'evaluator'
  | 'approval'
  | 'recovery';

export type InterruptedTaskRecoveryAction =
  | 'requeue_if_retryable'
  | 'mark_failed'
  | 'pause_workflow';

export interface WorkflowRecoveryPolicy {
  interruptedTaskAction: InterruptedTaskRecoveryAction;
  autoResumeWorkflows: boolean;
}

export interface TaskRecoveryActionRecord {
  taskId: string;
  previousStatus: WorkflowTaskStatus;
  newStatus: WorkflowTaskStatus;
  action:
    | 'requeued_fresh'
    | 'marked_failed_budget_exhausted'
    | 'marked_failed_policy'
    | 'kept_awaiting_approval'
    | 'preserved_terminal'
    | 'preserved_waiting'
    | 'blocked_by_dependency';
  reason: string;
}

export interface WorkflowRecoveryReport {
  workflowId: string;
  projectId: string;
  previousStatus: WorkflowStatus;
  newStatus: WorkflowStatus;
  reconciled: boolean;
  needsResume?: boolean;
  resumed: boolean;
  taskActions: TaskRecoveryActionRecord[];
  summary: string;
  recoveredAt: string;
}

export type WorkflowFileLoadFailureKind =
  | 'corrupt_file'
  | 'migration_failed'
  | 'unsupported_schema_version'
  | 'read_error';

export interface SkippedProjectWorkflowFile {
  projectId: string;
  fileName: string;
  failureKind: WorkflowFileLoadFailureKind;
  message: string;
}

export interface StartupRecoverySummary {
  scannedWorkflows: number;
  reconciledWorkflows: number;
  resumedWorkflowIds: string[];
  reports: WorkflowRecoveryReport[];
  skippedCorruptFiles?: SkippedProjectWorkflowFile[];
  warnings?: string[];
}

export interface TaskEvaluationCriterionResult {
  criterionId?: string | null;
  criterion: string;
  met: boolean;
  status?: CriterionEvaluationStatus;
  evidence: string;
}

export interface TaskEvaluationRecord {
  taskId: string;
  verdict: 'approved' | 'revision_required' | 'failed' | 'blocked';
  outcomeClass?: EvaluationOutcomeClass;
  attemptNumber?: number;
  summary: string;
  criteriaResults: TaskEvaluationCriterionResult[];
  missingEvidence?: string[];
  revisionFeedback: string | null;
  evaluatedBy: CoordinatorProviderId | 'deterministic' | 'user';
  evaluatedAt: string;
}

export type WorkflowEventType =
  | 'workflow_created'
  | 'plan_validated'
  | 'workflow_approved'
  | 'workflow_started'
  | 'workflow_paused'
  | 'workflow_resumed'
  | 'workflow_completed'
  | 'workflow_failed'
  | 'workflow_cancelled'
  | 'workflow_recovered'
  | 'task_transition'
  | 'task_assigned'
  | 'task_evaluated'
  | 'task_revision_requested'
  | 'task_retry'
  | 'task_unblocked'
  | 'replan_requested';

export interface WorkflowEvent {
  id: string;
  timestamp: string;
  type: WorkflowEventType;
  taskId?: string | null;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface WorkflowExecutionSettings {
  maxConcurrency: number;
  maxConcurrentWriteTasks: 1;
  defaultMaxRetries: number;
  defaultMaxRevisions?: number;
  autoRetryTransientFailures?: boolean;
  defaultTimeoutMs: number;
  requireApprovalBeforeRun: boolean;
  allowWriteActions: boolean;
  allowOpenCodeAutoApprove: boolean;
}

export interface WorkflowFinalReport {
  workflowId: string;
  outcome: 'completed' | 'partial' | 'failed' | 'cancelled';
  summary: string;
  completedTaskIds: string[];
  failedTaskIds: string[];
  blockedTaskIds: string[];
  providersUsed: ProviderId[];
  filesModified: string[];
  remainingIssues: string[];
  generatedAt: string;
}

export interface OrchestratedTask {
  id: string;
  workflowId: string;
  projectId: string;
  title: string;
  description: string;
  roleId: string;
  priority: TaskPriority;
  status: WorkflowTaskStatus;
  dependencies: string[];
  acceptanceCriteria: string[];
  structuredCriteria?: AcceptanceCriterion[];
  requiresApproval: boolean;
  writeAccessRequired: boolean;
  assignedProviderId: ProviderId | null;
  assignedAccountId: string | null;
  assignmentReason: string | null;
  executionRunId: string | null;
  associatedTerminalId: string | null;
  nativeSessionId: string | null;
  retryCount: number;
  maxRetries: number;
  revisionCount?: number;
  maxRevisions?: number;
  revisionFeedback: string | null;
  report: AgentReport | null;
  reportHistory?: AgentReport[];
  evaluation: TaskEvaluationRecord | null;
  evaluationHistory?: TaskEvaluationRecord[];
  lastFailureKind?: TaskFailureKind | null;
  blockedReasonKind?: TaskBlockedReasonKind | null;
  error: string | null;
  logs: TaskExecutionLogEntry[];
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface WorkflowRecord {
  schemaVersion: 1 | 2;
  id: string;
  projectId: string;
  title: string;
  objective: string;
  status: WorkflowStatus;
  mode: 'coordinator' | 'manual';
  coordinatorProviderId: CoordinatorProviderId | null;
  coordinatorModelId: string | null;
  executionSettings: WorkflowExecutionSettings;
  tasks: OrchestratedTask[];
  risks: string[];
  planSummary: string | null;
  finalReport: WorkflowFinalReport | null;
  history: WorkflowEvent[];
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  completedAt: string | null;
  recoveredAt?: string | null;
}

export interface GeneratedPlanTaskInput {
  id: string;
  title: string;
  description: string;
  roleId: string;
  priority: TaskPriority;
  dependencies: string[];
  acceptanceCriteria: string[];
  structuredCriteria?: AcceptanceCriterion[];
  writeAccessRequired: boolean;
  recommendedProviderId?: ProviderId | null;
}

export interface GeneratedPlanPayload {
  title: string;
  summary: string;
  tasks: GeneratedPlanTaskInput[];
  risks: string[];
}

export interface EvaluationPayload {
  verdict: 'approved' | 'revision_required' | 'failed' | 'blocked';
  summary: string;
  criteriaResults: TaskEvaluationCriterionResult[];
  revisionFeedback: string | null;
}

export interface ProjectContextFileSnippet {
  relativePath: string;
  content: string;
  sizeBytes: number;
  truncated: boolean;
}

export interface ProjectContextSnapshot {
  projectId: string;
  projectName: string;
  rootPath: string;
  directoryEntries: string[];
  gitBranch: string | null;
  gitDirty: boolean;
  changedFiles: Array<{ relativePath: string; kind: string; staged: boolean }>;
  files: ProjectContextFileSnippet[];
  omittedFiles: string[];
  totalBytes: number;
  truncated: boolean;
  capturedAt: string;
}

export interface OrchestrationPreferences {
  maxConcurrency: number;
  maxConcurrentWriteTasks: 1;
  defaultMaxRetries: number;
  defaultTimeoutMs: number;
  requireApprovalBeforeRun: boolean;
  allowOpenCodeAutoApprove: boolean;
  autoResumeWorkflows?: boolean;
}

export interface OrchestrationExecutionEventBatch {
  projectId: string | null;
  workflowId: string;
  taskId: string;
  events: NormalizedExecutionEvent[];
  truncatedCount: number;
}

export interface TaskRoutingPreviewEntry {
  taskId: string;
  roleId: string;
  writeAccessRequired: boolean;
  routed: boolean;
  providerId: ProviderId | null;
  accountId: string | null;
  reason: string;
  considered: Array<{
    providerId: ProviderId;
    eligible: boolean;
    score: number;
    reason: string;
  }>;
}

export interface WorkflowRoutingPreview {
  workflowId: string;
  projectId: string;
  generatedAt: string;
  tasks: TaskRoutingPreviewEntry[];
}

export interface GenerateDraftWorkflowRequest {
  projectId: string;
  objective: string;
  relevantPaths?: string[];
  coordinatorProviderId?: CoordinatorProviderId;
  modelId?: string;
  executionSettings?: Partial<WorkflowExecutionSettings>;
  recordInChat?: boolean;
}

export interface CreateManualDraftWorkflowRequest {
  projectId: string;
  title: string;
  objective: string;
  summary?: string;
  tasks: GeneratedPlanTaskInput[];
  risks?: string[];
  executionSettings?: Partial<WorkflowExecutionSettings>;
  recordInChat?: boolean;
}

export interface ApproveWorkflowRequest {
  projectId: string;
  workflowId: string;
  allowWriteActions?: boolean;
  approveAllWriteTasks?: boolean;
  approveWriteTaskIds?: string[];
  approvedBy?: string;
}

export interface WorkflowScopeRequest {
  projectId: string;
  workflowId: string;
}

export interface WorkflowActionReasonRequest {
  projectId: string;
  workflowId: string;
  reason?: string;
}

export interface TaskScopeRequest {
  projectId: string;
  workflowId: string;
  taskId: string;
}

export interface CancelTaskRequest {
  projectId: string;
  workflowId: string;
  taskId: string;
  reason?: string;
}

export interface RetryTaskRequest {
  projectId: string;
  workflowId: string;
  taskId: string;
  reason?: string;
}

export interface ResumeRevisionTaskRequest {
  projectId: string;
  workflowId: string;
  taskId: string;
  revisionFeedback?: string;
}
