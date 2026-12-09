import type { ProviderHeadlessCapabilities } from './execution';

export type CoreProviderId = 'antigravity' | 'codex' | 'opencode';

/**
 * Extensible provider identifier. Core providers are first-class; additional
 * CLI providers (e.g., claude-code, codex) register through ProviderAdapter
 * without changing terminal or orchestration architecture.
 */
export type ProviderId = CoreProviderId | (string & {});

export type TerminalProviderCategory = 'shell' | ProviderId;

export type AgentTransportMode = 'acp-stdio' | 'cli-stream-json' | 'cli-pty' | 'http-api';

export type AgentExecutionState =
  | 'idle'
  | 'initializing'
  | 'running'
  | 'waiting_permission'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'stopped';

export type ProviderAuthRequirement = 'required' | 'optional' | 'none';

export interface ProviderCliLaunchPolicy {
  authRequirement: ProviderAuthRequirement;
  allowLaunchOnProbeFailure: boolean;
  allowLaunchOnUnknownAuth: boolean;
}

export interface ProviderCapabilities {
  supportsInteractivePty: boolean;
  supportsHeadlessJson: boolean;
  supportsAcp: boolean;
  supportsAccountProfiles: boolean;
  supportsAuthLoginCommand: boolean;
  supportsConversationDiscovery: boolean;
  supportsNativeResume: boolean;
  supportsCrossAccountResume:
    | 'documented'
    | 'experimentally-observed'
    | 'unsupported'
    | 'unknown';
  supportsMcpConfig: boolean;
  supportsModelSelection: boolean;
  supportsAvailabilityReporting: boolean;
  cliLaunchPolicy?: ProviderCliLaunchPolicy;
  headlessExecution?: ProviderHeadlessCapabilities;
}

export interface ProviderInfo {
  providerId: ProviderId;
  displayName: string;
  installed: boolean;
  version: string | null;
  executablePath: string | null;
  capabilities: ProviderCapabilities;
  checkedAt: string;
  errorMessage?: string;
}

export interface LaunchProviderTerminalRequest {
  providerId: ProviderId;
  accountProfileId?: string | null;
  projectId?: string | null;
  workingDirectory?: string;
  title?: string;
  initialPrompt?: string;
  resumeNativeConversationId?: string;
}

export interface AgentLaunchConfig {
  providerId: ProviderId;
  accountProfileId?: string | null;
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
  providerId: ProviderId;
  accountProfileId: string | null;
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
