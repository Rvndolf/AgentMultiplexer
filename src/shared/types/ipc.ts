import type { AppInfo, IpcResult } from './common';
import type {
  AgentLaunchConfig,
  AgentOutputEvent,
  AgentProviderStatus,
  AgentSession,
} from './agent';
import type {
  AddProjectInput,
  CreateWorktreeInput,
  GitWorkingTreeStatus,
  ProjectMetadata,
  ProjectWorktreeInfo,
} from './project';
import type {
  AppPreferences,
  AppPreferencesPatch,
  McpConnectionStatus,
  PlaywrightMcpConfig,
} from './settings';
import type {
  AssignTaskInput,
  CreateTaskInput,
  TaskRecord,
  UpdateTaskInput,
} from './task';
import type {
  CreateTerminalRequest,
  RenameTerminalRequest,
  ResizeTerminalRequest,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalSession,
  TerminalStatusEvent,
  WriteTerminalRequest,
} from './terminal';

export type UnsubscribeFn = () => void;

/**
 * Narrow preload bridge API exposed on window.agentMultiplexer via contextBridge.
 * No raw Node.js primitives, filesystem handles, or credentials are exposed.
 */
export interface AgentMultiplexerApi {
  app: {
    getInfo(): Promise<IpcResult<AppInfo>>;
    selectDirectory(defaultPath?: string): Promise<IpcResult<string | null>>;
  };
  settings: {
    get(): Promise<IpcResult<AppPreferences>>;
    update(patch: AppPreferencesPatch): Promise<IpcResult<AppPreferences>>;
  };
  terminals?: {
    create(request: CreateTerminalRequest): Promise<IpcResult<TerminalSession>>;
    list(): Promise<IpcResult<TerminalSession[]>>;
    rename(request: RenameTerminalRequest): Promise<IpcResult<TerminalSession>>;
    write(request: WriteTerminalRequest): void;
    resize(request: ResizeTerminalRequest): void;
    kill(terminalId: string): Promise<IpcResult<void>>;
    onData(listener: (event: TerminalDataEvent) => void): UnsubscribeFn;
    onExit(listener: (event: TerminalExitEvent) => void): UnsubscribeFn;
    onStatus(listener: (event: TerminalStatusEvent) => void): UnsubscribeFn;
  };
  agents?: {
    detectProviders(): Promise<IpcResult<AgentProviderStatus[]>>;
    listSessions(): Promise<IpcResult<AgentSession[]>>;
    launch(config: AgentLaunchConfig): Promise<IpcResult<AgentSession>>;
    stop(sessionId: string): Promise<IpcResult<void>>;
    sendInput(sessionId: string, input: string): Promise<IpcResult<void>>;
    onEvent(listener: (event: AgentOutputEvent) => void): UnsubscribeFn;
  };
  tasks?: {
    list(): Promise<IpcResult<TaskRecord[]>>;
    create(input: CreateTaskInput): Promise<IpcResult<TaskRecord>>;
    update(input: UpdateTaskInput): Promise<IpcResult<TaskRecord>>;
    delete(taskId: string): Promise<IpcResult<void>>;
    assign(input: AssignTaskInput): Promise<IpcResult<TaskRecord>>;
    start(taskId: string): Promise<IpcResult<TaskRecord>>;
    cancel(taskId: string): Promise<IpcResult<TaskRecord>>;
    resubmitWithApproval(taskId: string, editedPrompt: string): Promise<IpcResult<TaskRecord>>;
    onUpdated(listener: (task: TaskRecord) => void): UnsubscribeFn;
  };
  projects?: {
    list(): Promise<IpcResult<ProjectMetadata[]>>;
    add(input: AddProjectInput): Promise<IpcResult<ProjectMetadata>>;
    remove(projectId: string): Promise<IpcResult<void>>;
    getGitStatus(projectId: string): Promise<IpcResult<GitWorkingTreeStatus>>;
    createWorktree(input: CreateWorktreeInput): Promise<IpcResult<ProjectWorktreeInfo>>;
  };
  mcp?: {
    checkStatus(): Promise<IpcResult<McpConnectionStatus>>;
    updateConfig(config: Partial<PlaywrightMcpConfig>): Promise<IpcResult<PlaywrightMcpConfig>>;
  };
}
