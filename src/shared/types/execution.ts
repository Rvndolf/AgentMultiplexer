import type { ProviderId } from './agent';

export interface ExecutionTokenUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
  totalTokens?: number;
  costUsd?: number | null;
}

export type NormalizedExecutionEvent =
  | {
      type: 'session_started';
      runId: string;
      workflowId: string;
      taskId: string;
      providerId: ProviderId;
      nativeSessionId: string | null;
      timestamp: string;
    }
  | {
      type: 'text_delta';
      runId: string;
      workflowId: string;
      taskId: string;
      providerId: ProviderId;
      text: string;
      isFinalMessage?: boolean;
      timestamp: string;
    }
  | {
      type: 'tool_activity';
      runId: string;
      workflowId: string;
      taskId: string;
      providerId: ProviderId;
      phase: 'start' | 'end';
      toolName: string;
      summary: string;
      filePath?: string | null;
      command?: string | null;
      timestamp: string;
    }
  | {
      type: 'warning';
      runId: string;
      workflowId: string;
      taskId: string;
      providerId: ProviderId;
      source: 'stdout' | 'stderr' | 'parser';
      message: string;
      timestamp: string;
    }
  | {
      type: 'usage';
      runId: string;
      workflowId: string;
      taskId: string;
      providerId: ProviderId;
      usage: ExecutionTokenUsage;
      timestamp: string;
    }
  | {
      type: 'completed';
      runId: string;
      workflowId: string;
      taskId: string;
      providerId: ProviderId;
      status: 'completed' | 'failed' | 'blocked' | 'cancelled';
      exitCode: number | null;
      signal: string | null;
      summary: string;
      error: string | null;
      durationMs: number;
      timestamp: string;
    };

export interface ProviderHeadlessCapabilities {
  readOnly: boolean;
  write: boolean;
  accountIsolation: 'verified' | 'cli-default-only';
  notes?: string;
}

export interface HeadlessExecutionRunSummary {
  runId: string;
  workflowId: string;
  taskId: string;
  providerId: ProviderId;
  accountId: string | null;
  nativeSessionId: string | null;
  pid: number | null;
  startedAt: string;
}
