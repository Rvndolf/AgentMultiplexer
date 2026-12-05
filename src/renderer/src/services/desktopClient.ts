import type {
  AgentMultiplexerApi,
  AppInfo,
  AppPreferences,
  AppPreferencesPatch,
  CreateTerminalRequest,
  IpcResult,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalSession,
  TerminalStatusEvent,
  UnsubscribeFn,
} from '@shared/types';

function getBridge(): AgentMultiplexerApi {
  if (!window.agentMultiplexer) {
    throw new Error('AgentMultiplexer preload bridge is unavailable.');
  }
  return window.agentMultiplexer;
}

function getTerminalsBridge() {
  const terminals = getBridge().terminals;
  if (!terminals) {
    throw new Error('Terminal IPC bridge is unavailable.');
  }
  return terminals;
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

  terminals: {
    async create(request: CreateTerminalRequest = {}): Promise<TerminalSession> {
      const res = await getTerminalsBridge().create(request);
      return unwrapResult(res);
    },

    async list(): Promise<TerminalSession[]> {
      const res = await getTerminalsBridge().list();
      return unwrapResult(res);
    },

    async rename(terminalId: string, title: string): Promise<TerminalSession> {
      const res = await getTerminalsBridge().rename({ terminalId, title });
      return unwrapResult(res);
    },

    write(terminalId: string, data: string): void {
      getTerminalsBridge().write({ terminalId, data });
    },

    resize(terminalId: string, cols: number, rows: number): void {
      getTerminalsBridge().resize({ terminalId, cols, rows });
    },

    async kill(terminalId: string): Promise<void> {
      const res = await getTerminalsBridge().kill(terminalId);
      unwrapResult(res);
    },

    onData(listener: (event: TerminalDataEvent) => void): UnsubscribeFn {
      return getTerminalsBridge().onData(listener);
    },

    onExit(listener: (event: TerminalExitEvent) => void): UnsubscribeFn {
      return getTerminalsBridge().onExit(listener);
    },

    onStatus(listener: (event: TerminalStatusEvent) => void): UnsubscribeFn {
      return getTerminalsBridge().onStatus(listener);
    },
  },
};
