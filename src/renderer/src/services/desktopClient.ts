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
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalSession,
  TerminalStatusEvent,
  UnsubscribeFn,
  WorkspaceChangedEvent,
  WorkspaceGitStatusResult,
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

function getProjectsBridge() {
  const projects = getBridge().projects;
  if (!projects) {
    throw new Error('Project IPC bridge is unavailable.');
  }
  return projects;
}

function getWorkspaceBridge() {
  const workspace = getBridge().workspace;
  if (!workspace) {
    throw new Error('Workspace IPC bridge is unavailable.');
  }
  return workspace;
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

  projects: {
    async list(): Promise<ProjectRegistryState> {
      const res = await getProjectsBridge().list();
      return unwrapResult(res);
    },

    async add(input: AddProjectInput): Promise<ProjectMetadata> {
      const res = await getProjectsBridge().add(input);
      return unwrapResult(res);
    },

    async remove(projectId: string): Promise<void> {
      const res = await getProjectsBridge().remove(projectId);
      unwrapResult(res);
    },

    async setActive(projectId: string | null): Promise<ProjectRegistryState> {
      const res = await getProjectsBridge().setActive(projectId);
      return unwrapResult(res);
    },

    async getGitStatus(projectId: string): Promise<GitWorkingTreeStatus> {
      const res = await getProjectsBridge().getGitStatus(projectId);
      return unwrapResult(res);
    },
  },

  workspace: {
    async listDirectory(request: ListDirectoryRequest): Promise<ListDirectoryResult> {
      const res = await getWorkspaceBridge().listDirectory(request);
      return unwrapResult(res);
    },

    async readFile(request: ReadFileRequest): Promise<ReadFileResult> {
      const res = await getWorkspaceBridge().readFile(request);
      return unwrapResult(res);
    },

    async getGitChanges(projectId: string): Promise<WorkspaceGitStatusResult> {
      const res = await getWorkspaceBridge().getGitChanges(projectId);
      return unwrapResult(res);
    },

    async getGitDiff(request: GitDiffRequest): Promise<GitDiffResult> {
      const res = await getWorkspaceBridge().getGitDiff(request);
      return unwrapResult(res);
    },

    async watchProject(projectId: string | null): Promise<void> {
      const res = await getWorkspaceBridge().watchProject(projectId);
      unwrapResult(res);
    },

    onChanged(listener: (event: WorkspaceChangedEvent) => void): UnsubscribeFn {
      return getWorkspaceBridge().onChanged(listener);
    },
  },
};
