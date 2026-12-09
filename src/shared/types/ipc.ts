import type {
  AccountProfile,
  CreateAccountProfileInput,
  UpdateAccountProfileInput,
} from './account';
import type { AgentActivityEntry } from './activity';
import type {
  LaunchProviderTerminalRequest,
  ProviderId,
  ProviderInfo,
} from './agent';
import type {
  ChatThread,
  SubmitChatPromptRequest,
  SubmitChatPromptResult,
} from './chat';
import type { AppInfo, IpcResult } from './common';
import type {
  ConversationRecord,
  DiscoveredNativeConversation,
  ResumeConversationRequest,
} from './conversation';
import type { AgentEnvironmentSlot } from './environment';
import type {
  AddProjectInput,
  CreateEntryRequest,
  CreateEntryResult,
  CreateWorktreeInput,
  DeleteEntryRequest,
  GitDiffRequest,
  GitDiffResult,
  GitWorkingTreeStatus,
  ListDirectoryRequest,
  ListDirectoryResult,
  ProjectMetadata,
  ProjectRegistryState,
  ProjectWorktreeInfo,
  ReadFileRequest,
  ReadFileResult,
  RenameEntryRequest,
  RenameEntryResult,
  WorkspaceChangedEvent,
  WorkspaceGitStatusResult,
  WriteFileRequest,
  WriteFileResult,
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

export interface DetectedShellOption {
  id: string;
  label: string;
  executable: string;
  args: string[];
}

/**
 * Narrow preload bridge API exposed on window.agentMultiplexer via contextBridge.
 * No raw Node.js primitives, filesystem handles, or credentials are exposed.
 */
export interface AgentMultiplexerApi {
  app: {
    getInfo(): Promise<IpcResult<AppInfo>>;
    selectDirectory(defaultPath?: string): Promise<IpcResult<string | null>>;
    detectShells(): Promise<IpcResult<DetectedShellOption[]>>;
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
  projects?: {
    list(): Promise<IpcResult<ProjectRegistryState>>;
    add(input: AddProjectInput): Promise<IpcResult<ProjectMetadata>>;
    remove(projectId: string): Promise<IpcResult<void>>;
    setActive(projectId: string | null): Promise<IpcResult<ProjectRegistryState>>;
    getGitStatus(projectId: string): Promise<IpcResult<GitWorkingTreeStatus>>;
    createWorktree?: (input: CreateWorktreeInput) => Promise<IpcResult<ProjectWorktreeInfo>>;
  };
  workspace?: {
    listDirectory(request: ListDirectoryRequest): Promise<IpcResult<ListDirectoryResult>>;
    readFile(request: ReadFileRequest): Promise<IpcResult<ReadFileResult>>;
    writeFile?: (request: WriteFileRequest) => Promise<IpcResult<WriteFileResult>>;
    createEntry?: (request: CreateEntryRequest) => Promise<IpcResult<CreateEntryResult>>;
    renameEntry?: (request: RenameEntryRequest) => Promise<IpcResult<RenameEntryResult>>;
    deleteEntry?: (request: DeleteEntryRequest) => Promise<IpcResult<void>>;
    getGitChanges(projectId: string): Promise<IpcResult<WorkspaceGitStatusResult>>;
    getGitDiff(request: GitDiffRequest): Promise<IpcResult<GitDiffResult>>;
    watchProject(projectId: string | null): Promise<IpcResult<void>>;
    onChanged(listener: (event: WorkspaceChangedEvent) => void): UnsubscribeFn;
  };
  providers?: {
    detectAll(): Promise<IpcResult<ProviderInfo[]>>;
    launchTerminal(request: LaunchProviderTerminalRequest): Promise<IpcResult<TerminalSession>>;
  };
  accounts?: {
    list(providerId?: ProviderId): Promise<IpcResult<AccountProfile[]>>;
    add(input: CreateAccountProfileInput): Promise<IpcResult<AccountProfile>>;
    update(input: UpdateAccountProfileInput): Promise<IpcResult<AccountProfile>>;
    remove(accountId: string): Promise<IpcResult<void>>;
    checkStatus(accountId: string): Promise<IpcResult<AccountProfile>>;
    launchLogin(accountId: string): Promise<IpcResult<TerminalSession>>;
  };
  conversations?: {
    list(providerId?: ProviderId): Promise<IpcResult<ConversationRecord[]>>;
    discover(request: {
      providerId: ProviderId;
      workingDirectory?: string;
      accountProfileId?: string | null;
    }): Promise<IpcResult<DiscoveredNativeConversation[]>>;
    resume(request: ResumeConversationRequest): Promise<IpcResult<{
      terminal: TerminalSession;
      conversation: ConversationRecord;
    }>>;
  };
  environments?: {
    ensureProject(projectId: string): Promise<IpcResult<AgentEnvironmentSlot[]>>;
    refreshProject?(projectId: string): Promise<IpcResult<AgentEnvironmentSlot[]>>;
    launchLogin?(request: { projectId: string; providerId: ProviderId }): Promise<IpcResult<TerminalSession>>;
    list(projectId?: string): Promise<IpcResult<AgentEnvironmentSlot[]>>;
    onUpdated(listener: (slot: AgentEnvironmentSlot) => void): UnsubscribeFn;
  };
  activity?: {
    list(projectId?: string): Promise<IpcResult<AgentActivityEntry[]>>;
    onUpdated(listener: (entries: AgentActivityEntry[]) => void): UnsubscribeFn;
  };
  chat?: {
    getThread(projectId: string): Promise<IpcResult<ChatThread>>;
    submitPrompt(request: SubmitChatPromptRequest): Promise<IpcResult<SubmitChatPromptResult>>;
    clearThread(projectId: string): Promise<IpcResult<ChatThread>>;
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
  mcp?: {
    checkStatus(): Promise<IpcResult<McpConnectionStatus>>;
    updateConfig(config: Partial<PlaywrightMcpConfig>): Promise<IpcResult<PlaywrightMcpConfig>>;
  };
}
