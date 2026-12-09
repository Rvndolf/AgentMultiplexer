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

function getProvidersBridge() {
  const providers = getBridge().providers;
  if (!providers) {
    throw new Error('Provider IPC bridge is unavailable.');
  }
  return providers;
}

function getAccountsBridge() {
  const accounts = getBridge().accounts;
  if (!accounts) {
    throw new Error('Account IPC bridge is unavailable.');
  }
  return accounts;
}

function getConversationsBridge() {
  const conversations = getBridge().conversations;
  if (!conversations) {
    throw new Error('Conversation IPC bridge is unavailable.');
  }
  return conversations;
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

  async detectShells(): Promise<DetectedShellOption[]> {
    const res = await getBridge().app.detectShells();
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

    async writeFile(request: WriteFileRequest): Promise<WriteFileResult> {
      const bridge = getWorkspaceBridge();
      if (!bridge.writeFile) {
        throw new Error('Workspace file editing is unavailable in this bridge.');
      }
      return unwrapResult(await bridge.writeFile(request));
    },

    async createEntry(request: CreateEntryRequest): Promise<CreateEntryResult> {
      const bridge = getWorkspaceBridge();
      if (!bridge.createEntry) {
        throw new Error('Workspace entry creation is unavailable in this bridge.');
      }
      return unwrapResult(await bridge.createEntry(request));
    },

    async renameEntry(request: RenameEntryRequest): Promise<RenameEntryResult> {
      const bridge = getWorkspaceBridge();
      if (!bridge.renameEntry) {
        throw new Error('Workspace entry rename is unavailable in this bridge.');
      }
      return unwrapResult(await bridge.renameEntry(request));
    },

    async deleteEntry(request: DeleteEntryRequest): Promise<void> {
      const bridge = getWorkspaceBridge();
      if (!bridge.deleteEntry) {
        throw new Error('Workspace entry deletion is unavailable in this bridge.');
      }
      unwrapResult(await bridge.deleteEntry(request));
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

  providers: {
    async detectAll(): Promise<ProviderInfo[]> {
      const res = await getProvidersBridge().detectAll();
      return unwrapResult(res);
    },

    async launchTerminal(request: LaunchProviderTerminalRequest): Promise<TerminalSession> {
      const res = await getProvidersBridge().launchTerminal(request);
      return unwrapResult(res);
    },
  },

  accounts: {
    async list(providerId?: ProviderId): Promise<AccountProfile[]> {
      const res = await getAccountsBridge().list(providerId);
      return unwrapResult(res);
    },

    async add(input: CreateAccountProfileInput): Promise<AccountProfile> {
      const res = await getAccountsBridge().add(input);
      return unwrapResult(res);
    },

    async update(input: UpdateAccountProfileInput): Promise<AccountProfile> {
      const res = await getAccountsBridge().update(input);
      return unwrapResult(res);
    },

    async remove(accountId: string): Promise<void> {
      const res = await getAccountsBridge().remove(accountId);
      unwrapResult(res);
    },

    async checkStatus(accountId: string): Promise<AccountProfile> {
      const res = await getAccountsBridge().checkStatus(accountId);
      return unwrapResult(res);
    },

    async launchLogin(accountId: string): Promise<TerminalSession> {
      const res = await getAccountsBridge().launchLogin(accountId);
      return unwrapResult(res);
    },
  },

  conversations: {
    async list(providerId?: ProviderId): Promise<ConversationRecord[]> {
      const res = await getConversationsBridge().list(providerId);
      return unwrapResult(res);
    },

    async discover(request: {
      providerId: ProviderId;
      workingDirectory?: string;
      accountProfileId?: string | null;
    }): Promise<DiscoveredNativeConversation[]> {
      const res = await getConversationsBridge().discover(request);
      return unwrapResult(res);
    },

    async resume(request: ResumeConversationRequest): Promise<{
      terminal: TerminalSession;
      conversation: ConversationRecord;
    }> {
      const res = await getConversationsBridge().resume(request);
      return unwrapResult(res);
    },
  },

  environments: {
    async ensureProject(projectId: string): Promise<AgentEnvironmentSlot[]> {
      const envBridge = getBridge().environments;
      if (!envBridge) {
        return [];
      }
      return unwrapResult(await envBridge.ensureProject(projectId));
    },

    async refreshProject(projectId: string): Promise<AgentEnvironmentSlot[]> {
      const envBridge = getBridge().environments;
      if (!envBridge?.refreshProject) {
        return envBridge ? unwrapResult(await envBridge.ensureProject(projectId)) : [];
      }
      return unwrapResult(await envBridge.refreshProject(projectId));
    },

    async launchLogin(projectId: string, providerId: ProviderId): Promise<TerminalSession> {
      const envBridge = getBridge().environments;
      if (!envBridge?.launchLogin) {
        throw new Error('Environment login IPC bridge is unavailable.');
      }
      return unwrapResult(await envBridge.launchLogin({ projectId, providerId }));
    },

    async list(projectId?: string): Promise<AgentEnvironmentSlot[]> {
      const envBridge = getBridge().environments;
      if (!envBridge) {
        return [];
      }
      return unwrapResult(await envBridge.list(projectId));
    },

    onUpdated(listener: (slot: AgentEnvironmentSlot) => void): UnsubscribeFn {
      const envBridge = getBridge().environments;
      if (!envBridge) {
        return () => {};
      }
      return envBridge.onUpdated(listener);
    },
  },

  activity: {
    async list(projectId?: string): Promise<AgentActivityEntry[]> {
      const activityBridge = getBridge().activity;
      if (!activityBridge) {
        return [];
      }
      return unwrapResult(await activityBridge.list(projectId));
    },

    onUpdated(listener: (entries: AgentActivityEntry[]) => void): UnsubscribeFn {
      const activityBridge = getBridge().activity;
      if (!activityBridge) {
        return () => {};
      }
      return activityBridge.onUpdated(listener);
    },
  },

  chat: {
    async getThread(projectId: string): Promise<ChatThread> {
      const chatBridge = getBridge().chat;
      if (!chatBridge) {
        const now = new Date().toISOString();
        return {
          schemaVersion: 1,
          id: `fallback-${projectId}`,
          projectId,
          title: 'Workspace Chat',
          createdAt: now,
          updatedAt: now,
          messages: [],
        };
      }
      return unwrapResult(await chatBridge.getThread(projectId));
    },

    async submitPrompt(request: SubmitChatPromptRequest): Promise<SubmitChatPromptResult> {
      const chatBridge = getBridge().chat;
      if (!chatBridge) {
        throw new Error('Workspace Chat IPC bridge is unavailable.');
      }
      return unwrapResult(await chatBridge.submitPrompt(request));
    },

    async clearThread(projectId: string): Promise<ChatThread> {
      const chatBridge = getBridge().chat;
      if (!chatBridge) {
        throw new Error('Workspace Chat IPC bridge is unavailable.');
      }
      return unwrapResult(await chatBridge.clearThread(projectId));
    },
  },
};
