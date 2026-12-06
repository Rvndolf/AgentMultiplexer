import { ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type {
  AddProjectInput,
  AgentMultiplexerApi,
  AppInfo,
  AppPreferences,
  AppPreferencesPatch,
  CreateTerminalRequest,
  GitDiffRequest,
  GitDiffResult,
  GitWorkingTreeStatus,
  IpcResult,
  ListDirectoryRequest,
  ListDirectoryResult,
  ProjectMetadata,
  ProjectRegistryState,
  ReadFileRequest,
  ReadFileResult,
  RenameTerminalRequest,
  ResizeTerminalRequest,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalSession,
  TerminalStatusEvent,
  UnsubscribeFn,
  WorkspaceChangedEvent,
  WorkspaceGitStatusResult,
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
  };
}
