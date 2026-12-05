import type { AgentProviderId } from './agent';

export type TaskStatus =
  | 'backlog'
  | 'queued'
  | 'assigned'
  | 'running'
  | 'waiting'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface TaskExecutionLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  source: 'orchestrator' | 'agent' | 'terminal';
  message: string;
}

export interface TaskRecoveryContext {
  originalDescription: string;
  completedWorkSummary: string;
  currentStatus: TaskStatus;
  relevantLogs: string[];
  outstandingWork: string;
  projectDirectory: string | null;
  gitBranch: string | null;
  generatedPrompt: string;
  requiresUserApproval: true;
  createdAt: string;
}

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  projectId: string | null;
  assignedAgentProvider: AgentProviderId | null;
  assignedAgentSessionId: string | null;
  assignedTerminalId: string | null;
  status: TaskStatus;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  logs: TaskExecutionLogEntry[];
  recovery: TaskRecoveryContext | null;
}

export interface CreateTaskInput {
  title: string;
  description: string;
  projectId?: string | null;
  preferredProvider?: AgentProviderId | null;
}

export interface UpdateTaskInput {
  id: string;
  title?: string;
  description?: string;
  projectId?: string | null;
  status?: TaskStatus;
}

export interface AssignTaskInput {
  taskId: string;
  agentSessionId?: string | null;
  terminalId?: string | null;
}
