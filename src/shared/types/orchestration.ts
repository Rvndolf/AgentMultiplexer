import type { ProviderId } from './agent';
import type { CoordinatorProviderId } from './coordinator';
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

export interface TaskEvaluationCriterionResult {
  criterion: string;
  met: boolean;
  evidence: string;
}

export interface TaskEvaluationRecord {
  taskId: string;
  verdict: 'approved' | 'revision_required' | 'failed' | 'blocked';
  summary: string;
  criteriaResults: TaskEvaluationCriterionResult[];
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
  | 'task_transition'
  | 'task_assigned'
  | 'task_retry'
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
  revisionFeedback: string | null;
  report: AgentReport | null;
  evaluation: TaskEvaluationRecord | null;
  error: string | null;
  logs: TaskExecutionLogEntry[];
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface WorkflowRecord {
  schemaVersion: 1;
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
}

export interface GeneratedPlanTaskInput {
  id: string;
  title: string;
  description: string;
  roleId: string;
  priority: TaskPriority;
  dependencies: string[];
  acceptanceCriteria: string[];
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
}
