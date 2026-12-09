import { ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type {
  AccountProfile,
  AddProjectInput,
  AgentActivityEntry,
  AgentEnvironmentSlot,
  AgentMultiplexerApi,
  AppInfo,
  AppPreferences,
  AppPreferencesPatch,
  ChatThread,
  ConversationRecord,
  CreateAccountProfileInput,
  CreateEntryRequest,
  CreateEntryResult,
  CreateTerminalRequest,
  DeleteEntryRequest,
  DetectedShellOption,
  DiscoveredNativeConversation,
  GitDiffRequest,
  GitDiffResult,
  GitWorkingTreeStatus,
  IpcResult,
  LaunchProviderTerminalRequest,
  ListDirectoryRequest,
  ListDirectoryResult,
  ProjectMetadata,
  ProjectRegistryState,
  ProviderId,
  ProviderInfo,
  ReadFileRequest,
  ReadFileResult,
  RenameEntryRequest,
  RenameEntryResult,
  RenameTerminalRequest,
  ResizeTerminalRequest,
  ResumeConversationRequest,
  SubmitChatPromptRequest,
  SubmitChatPromptResult,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalSession,
  TerminalStatusEvent,
  UnsubscribeFn,
  UpdateAccountProfileInput,
  WorkspaceChangedEvent,
  WorkspaceGitStatusResult,
  WriteFileRequest,
  WriteFileResult,
  WriteTerminalRequest,
} from '@shared/types';

function subscribe<T>(channel: string, listener: (payload: T) => void): UnsubscribeFn {
  const wrapped = (_event: IpcRendererEvent, payload: T) => {
    listener(payload);
  };
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

export function createAgentMultiplexerApi(): AgentMultiplexerApi {
  return {
    app: {
      getInfo(): Promise<IpcResult<AppInfo>> {
        return ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO);
      },
      selectDirectory(defaultPath?: string): Promise<IpcResult<string | null>> {
        return ipcRenderer.invoke(
          IPC_CHANNELS.DIALOG_SELECT_DIRECTORY,
          defaultPath ? { defaultPath } : {},
        );
      },
      detectShells(): Promise<IpcResult<DetectedShellOption[]>> {
        return ipcRenderer.invoke(IPC_CHANNELS.APP_DETECT_SHELLS);
      },
    },
    settings: {
      get(): Promise<IpcResult<AppPreferences>> {
        return ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET);
      },
      update(patch: AppPreferencesPatch): Promise<IpcResult<AppPreferences>> {
        return ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch);
      },
    },
    terminals: {
      create(request: CreateTerminalRequest): Promise<IpcResult<TerminalSession>> {
        return ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_CREATE, request);
      },
      list(): Promise<IpcResult<TerminalSession[]>> {
        return ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_LIST);
      },
      rename(request: RenameTerminalRequest): Promise<IpcResult<TerminalSession>> {
        return ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_RENAME, request);
      },
      write(request: WriteTerminalRequest): void {
        ipcRenderer.send(IPC_CHANNELS.TERMINAL_WRITE, request);
      },
      resize(request: ResizeTerminalRequest): void {
        ipcRenderer.send(IPC_CHANNELS.TERMINAL_RESIZE, request);
      },
      kill(terminalId: string): Promise<IpcResult<void>> {
        return ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_KILL, terminalId);
      },
      onData(listener: (event: TerminalDataEvent) => void): UnsubscribeFn {
        return subscribe<TerminalDataEvent>(IPC_CHANNELS.TERMINAL_DATA, listener);
      },
      onExit(listener: (event: TerminalExitEvent) => void): UnsubscribeFn {
        return subscribe<TerminalExitEvent>(IPC_CHANNELS.TERMINAL_EXIT, listener);
      },
      onStatus(listener: (event: TerminalStatusEvent) => void): UnsubscribeFn {
        return subscribe<TerminalStatusEvent>(IPC_CHANNELS.TERMINAL_STATUS, listener);
      },
    },
    projects: {
      list(): Promise<IpcResult<ProjectRegistryState>> {
        return ipcRenderer.invoke(IPC_CHANNELS.PROJECT_LIST);
      },
      add(input: AddProjectInput): Promise<IpcResult<ProjectMetadata>> {
        return ipcRenderer.invoke(IPC_CHANNELS.PROJECT_ADD, input);
      },
      remove(projectId: string): Promise<IpcResult<void>> {
        return ipcRenderer.invoke(IPC_CHANNELS.PROJECT_REMOVE, projectId);
      },
      setActive(projectId: string | null): Promise<IpcResult<ProjectRegistryState>> {
        return ipcRenderer.invoke(IPC_CHANNELS.PROJECT_SET_ACTIVE, projectId);
      },
      getGitStatus(projectId: string): Promise<IpcResult<GitWorkingTreeStatus>> {
        return ipcRenderer.invoke(IPC_CHANNELS.PROJECT_GIT_STATUS, projectId);
      },
    },
    workspace: {
      listDirectory(request: ListDirectoryRequest): Promise<IpcResult<ListDirectoryResult>> {
        return ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_LIST_DIR, request);
      },
      readFile(request: ReadFileRequest): Promise<IpcResult<ReadFileResult>> {
        return ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_READ_FILE, request);
      },
      writeFile(request: WriteFileRequest): Promise<IpcResult<WriteFileResult>> {
        return ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_WRITE_FILE, request);
      },
      createEntry(request: CreateEntryRequest): Promise<IpcResult<CreateEntryResult>> {
        return ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_CREATE_ENTRY, request);
      },
      renameEntry(request: RenameEntryRequest): Promise<IpcResult<RenameEntryResult>> {
        return ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_RENAME_ENTRY, request);
      },
      deleteEntry(request: DeleteEntryRequest): Promise<IpcResult<void>> {
        return ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_DELETE_ENTRY, request);
      },
      getGitChanges(projectId: string): Promise<IpcResult<WorkspaceGitStatusResult>> {
        return ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_GIT_CHANGES, projectId);
      },
      getGitDiff(request: GitDiffRequest): Promise<IpcResult<GitDiffResult>> {
        return ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_GIT_DIFF, request);
      },
      watchProject(projectId: string | null): Promise<IpcResult<void>> {
        return ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_WATCH_PROJECT, projectId);
      },
      onChanged(listener: (event: WorkspaceChangedEvent) => void): UnsubscribeFn {
        return subscribe<WorkspaceChangedEvent>(IPC_CHANNELS.WORKSPACE_CHANGED, listener);
      },
    },
    providers: {
      detectAll(): Promise<IpcResult<ProviderInfo[]>> {
        return ipcRenderer.invoke(IPC_CHANNELS.PROVIDER_DETECT_ALL);
      },
      launchTerminal(
        request: LaunchProviderTerminalRequest,
      ): Promise<IpcResult<TerminalSession>> {
        return ipcRenderer.invoke(IPC_CHANNELS.PROVIDER_LAUNCH_TERMINAL, request);
      },
    },
    accounts: {
      list(providerId?: ProviderId): Promise<IpcResult<AccountProfile[]>> {
        return ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT_LIST, providerId);
      },
      add(input: CreateAccountProfileInput): Promise<IpcResult<AccountProfile>> {
        return ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT_ADD, input);
      },
      update(input: UpdateAccountProfileInput): Promise<IpcResult<AccountProfile>> {
        return ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT_UPDATE, input);
      },
      remove(accountId: string): Promise<IpcResult<void>> {
        return ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT_REMOVE, accountId);
      },
      checkStatus(accountId: string): Promise<IpcResult<AccountProfile>> {
        return ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT_CHECK_STATUS, accountId);
      },
      launchLogin(accountId: string): Promise<IpcResult<TerminalSession>> {
        return ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT_LAUNCH_LOGIN, accountId);
      },
    },
    conversations: {
      list(providerId?: ProviderId): Promise<IpcResult<ConversationRecord[]>> {
        return ipcRenderer.invoke(IPC_CHANNELS.CONVERSATION_LIST, providerId);
      },
      discover(request: {
        providerId: ProviderId;
        workingDirectory?: string;
        accountProfileId?: string | null;
      }): Promise<IpcResult<DiscoveredNativeConversation[]>> {
        return ipcRenderer.invoke(IPC_CHANNELS.CONVERSATION_DISCOVER, request);
      },
      resume(request: ResumeConversationRequest): Promise<
        IpcResult<{
          terminal: TerminalSession;
          conversation: ConversationRecord;
        }>
      > {
        return ipcRenderer.invoke(IPC_CHANNELS.CONVERSATION_RESUME, request);
      },
    },
    environments: {
      ensureProject(projectId: string): Promise<IpcResult<AgentEnvironmentSlot[]>> {
        return ipcRenderer.invoke(IPC_CHANNELS.ENV_ENSURE_PROJECT, projectId);
      },
      refreshProject(projectId: string): Promise<IpcResult<AgentEnvironmentSlot[]>> {
        return ipcRenderer.invoke(IPC_CHANNELS.ENV_REFRESH_PROJECT, projectId);
      },
      launchLogin(request: { projectId: string; providerId: ProviderId }): Promise<IpcResult<TerminalSession>> {
        return ipcRenderer.invoke(IPC_CHANNELS.ENV_LAUNCH_LOGIN, request);
      },
      list(projectId?: string): Promise<IpcResult<AgentEnvironmentSlot[]>> {
        return ipcRenderer.invoke(IPC_CHANNELS.ENV_LIST, projectId);
      },
      onUpdated(listener: (slot: AgentEnvironmentSlot) => void): UnsubscribeFn {
        return subscribe<AgentEnvironmentSlot>(IPC_CHANNELS.ENV_UPDATED, listener);
      },
    },
    activity: {
      list(projectId?: string): Promise<IpcResult<AgentActivityEntry[]>> {
        return ipcRenderer.invoke(IPC_CHANNELS.ACTIVITY_LIST, projectId);
      },
      onUpdated(listener: (entries: AgentActivityEntry[]) => void): UnsubscribeFn {
        return subscribe<AgentActivityEntry[]>(IPC_CHANNELS.ACTIVITY_UPDATED, listener);
      },
    },
    chat: {
      getThread(projectId: string): Promise<IpcResult<ChatThread>> {
        return ipcRenderer.invoke(IPC_CHANNELS.CHAT_GET_THREAD, projectId);
      },
      submitPrompt(request: SubmitChatPromptRequest): Promise<IpcResult<SubmitChatPromptResult>> {
        return ipcRenderer.invoke(IPC_CHANNELS.CHAT_SUBMIT_PROMPT, request);
      },
      clearThread(projectId: string): Promise<IpcResult<ChatThread>> {
        return ipcRenderer.invoke(IPC_CHANNELS.CHAT_CLEAR_THREAD, projectId);
      },
    },
  };
}
