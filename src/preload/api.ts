import { ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type {
  AgentMultiplexerApi,
  AppInfo,
  AppPreferences,
  AppPreferencesPatch,
  CreateTerminalRequest,
  IpcResult,
  RenameTerminalRequest,
  ResizeTerminalRequest,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalSession,
  TerminalStatusEvent,
  UnsubscribeFn,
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
  };
}
