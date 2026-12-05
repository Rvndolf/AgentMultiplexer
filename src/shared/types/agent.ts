/**
 * Supported and planned coding agent provider identifiers.
 */
export type AgentProviderId =
  | 'antigravity-cli'
  | 'gemini-api'
  | 'openai-api'
  | 'custom-cli';

/**
 * Transport mechanism used by a provider implementation.
 */
export type AgentTransportMode = 'acp-stdio' | 'cli-stream-json' | 'cli-pty' | 'http-api';

/**
 * Execution state of the agent runtime itself (distinct from OS PTY status and task status).
 */
export type AgentExecutionState =
  | 'idle'
  | 'initializing'
  | 'running'
  | 'waiting_permission'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'stopped';

export interface AgentCapabilities {
  supportsAcp: boolean;
  supportsStreamJson: boolean;
  supportsInteractivePty: boolean;
  supportsResume: boolean;
  supportsWorktrees: boolean;
  supportsMcp: boolean;
}

export interface AgentProviderStatus {
  providerId: AgentProviderId;
  displayName: string;
  installed: boolean;
  version: string | null;
  executablePath: string | null;
  capabilities: AgentCapabilities;
  checkedAt: string;
  errorMessage?: string;
}

export interface AgentLaunchConfig {
  providerId: AgentProviderId;
  projectId: string | null;
  workingDirectory: string;
  transport: AgentTransportMode;
  model?: string;
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  mode?: 'accept-edits' | 'auto' | 'plan';
  sandbox?: boolean;
  resumeConversationId?: string;
  initialPrompt?: string;
  attachedTerminalId?: string;
  allowPlaywrightMcp?: boolean;
}

export interface AgentSession {
  id: string;
  providerId: AgentProviderId;
  transport: AgentTransportMode;
  workingDirectory: string;
  projectId: string | null;
  terminalId: string | null;
  conversationId: string | null;
  pid: number | null;
  state: AgentExecutionState;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
  errorMessage: string | null;
}

export interface AgentOutputEvent {
  sessionId: string;
  timestamp: string;
  stream: 'stdout' | 'stderr' | 'acp' | 'system';
  messageType: 'text' | 'tool_call' | 'tool_result' | 'permission_request' | 'status' | 'error';
  content: string;
  raw?: Record<string, unknown>;
}
