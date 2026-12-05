import type {
  AgentDockApi,
  AppInfo,
  AppPreferences,
  AppPreferencesPatch,
  IpcResult,
} from '@shared/types';

function getBridge(): AgentDockApi {
  if (!window.agentDock) {
    throw new Error('AgentDock preload bridge is unavailable.');
  }
  return window.agentDock;
}

function unwrapResult<T>(result: IpcResult<T>): T {
  if (!result.ok) {
    const detail = result.error.details ? ` (${result.error.details})` : '';
    throw new Error(`${result.error.message}${detail}`);
  }
  return result.data;
}

export const desktopClient = {
  async getAppInfo(): Promise<AppInfo> {
    const res = await getBridge().app.getInfo();
    return unwrapResult(res);
  },

  async selectDirectory(defaultPath?: string): Promise<string | null> {
    const res = await getBridge().app.selectDirectory(defaultPath);
    return unwrapResult(res);
  },

  async getSettings(): Promise<AppPreferences> {
    const res = await getBridge().settings.get();
    return unwrapResult(res);
  },

  async updateSettings(patch: AppPreferencesPatch): Promise<AppPreferences> {
    const res = await getBridge().settings.update(patch);
    return unwrapResult(res);
  },
};
