import { ipcRenderer } from 'electron';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type { AgentDockApi, AppInfo, AppPreferences, AppPreferencesPatch, IpcResult } from '@shared/types';

export function createAgentDockApi(): AgentDockApi {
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
  };
}
