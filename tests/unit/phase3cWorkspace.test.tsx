// @vitest-environment jsdom
import crypto from 'node:crypto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentActivityEntry,
  AgentEnvironmentSlot,
  AgentMultiplexerApi,
  AppInfo,
  AppPreferences,
  ChatThread,
  ProjectMetadata,
  TerminalSession,
} from '@shared/types';
import { App } from '@renderer/App';
import { useActivityStore } from '@renderer/stores/useActivityStore';
import { useAgentStore } from '@renderer/stores/useAgentStore';
import { useAppStore } from '@renderer/stores/useAppStore';
import { useChatStore } from '@renderer/stores/useChatStore';
import { useProjectStore } from '@renderer/stores/useProjectStore';
import { useTerminalStore } from '@renderer/stores/useTerminalStore';

const mockTerms = new Map<number, { disposed: boolean }>();
let nextId = 0;

vi.mock('@xterm/xterm', () => ({
  Terminal: class MockTerminal {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    private id = ++nextId;
    constructor() {
      mockTerms.set(this.id, { disposed: false });
    }
    loadAddon(): void {}
    open(): void {}
    focus(): void {}
    write(): void {}
    clear(): void {}
    onData() {
      return { dispose: () => {} };
    }
    onResize() {
      return { dispose: () => {} };
    }
    dispose(): void {
      const entry = mockTerms.get(this.id);
      if (entry) entry.disposed = true;
    }
  },
}));

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class MockFitAddon {
    fit(): void {}
  },
}));

globalThis.ResizeObserver = class MockResizeObserver {
  observe(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver;

const mockAppInfo: AppInfo = {
  name: 'AgentMultiplexer',
  version: '0.1.0',
  platform: 'darwin',
  arch: 'arm64',
  electronVersion: '45.6.1',
  nodeVersion: '22.0.0',
};

const basePreferences: AppPreferences = {
  theme: 'dark',
  defaultWorkingDirectory: '/Users/dev/workspace',
  terminal: {
    defaultShell: '/bin/zsh',
    fontSize: 13,
    fontFamily: 'JetBrains Mono',
    scrollbackLines: 5000,
    cursorBlink: true,
  },
  antigravityCliPath: 'agy',
  playwrightMcp: {
    enabled: false,
    command: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
    requireExplicitTaskPermission: true,
    headless: false,
  },
  sidebarCollapsed: false,
  updatedAt: '2026-12-07T00:00:00.000Z',
};

describe('Phase 3C Workspace Chatbox, Activity Overlay & Background Terminals', () => {
  const project: ProjectMetadata = {
    id: crypto.randomUUID(),
    name: 'AgentMux',
    rootPath: '/Users/dev/AgentMux',
    defaultBranch: 'main',
    gitStatus: null,
    worktrees: [],
    addedAt: '2026-12-07T00:00:00.000Z',
    lastOpenedAt: '2026-12-07T00:00:00.000Z',
  };

  let thread: ChatThread;
  let slots: AgentEnvironmentSlot[];
  let activities: AgentActivityEntry[];
  let sessions: TerminalSession[];
  let submitPromptSpy: ReturnType<typeof vi.fn>;
  let ensureEnvSpy: ReturnType<typeof vi.fn>;
  let refreshEnvSpy: ReturnType<typeof vi.fn>;
  let launchLoginSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    window.localStorage.clear();
    mockTerms.clear();
    nextId = 0;

    sessions = [
      {
        id: 'term-agy-1',
        title: 'Antigravity · AgentMux',
        cwd: project.rootPath,
        shell: '/bin/zsh',
        pid: 4100,
        cols: 80,
        rows: 24,
        status: 'running',
        exitCode: null,
        exitSignal: null,
        projectId: project.id,
        providerId: 'antigravity',
        accountProfileId: null,
        conversationId: null,
        createdAt: '2026-12-07T00:00:00.000Z',
        lastActiveAt: '2026-12-07T00:00:00.000Z',
      },
    ];

    slots = [
      {
        id: `${project.id}::antigravity`,
        projectId: project.id,
        providerId: 'antigravity',
        displayName: 'Antigravity',
        defaultRoleLabel: 'Builder',
        workingDirectory: project.rootPath,
        terminalId: 'term-agy-1',
        version: '1.5.27',
        executablePath: '/opt/homebrew/bin/agy',
        installState: 'installed',
        authState: 'authenticated',
        authMethod: 'cli_managed',
        authCheckedAt: '2026-12-07T00:00:00.000Z',
        terminalState: 'cli_running',
        executionState: 'idle',
        modelVerificationState: 'unverified',
        diagnosticWarning: null,
        detail: 'Antigravity authentication verified.',
        updatedAt: '2026-12-07T00:00:00.000Z',
      },
      {
        id: `${project.id}::codex`,
        projectId: project.id,
        providerId: 'codex',
        displayName: 'Codex CLI',
        defaultRoleLabel: 'Researcher',
        workingDirectory: project.rootPath,
        terminalId: null,
        version: '0.174.0',
        executablePath: '/opt/homebrew/bin/codex',
        installState: 'installed',
        authState: 'unauthenticated',
        authMethod: null,
        authCheckedAt: '2026-12-07T00:00:00.000Z',
        terminalState: 'not_created',
        executionState: 'idle',
        modelVerificationState: 'unverified',
        diagnosticWarning: null,
        detail: 'Codex CLI is not logged in.',
        updatedAt: '2026-12-07T00:00:00.000Z',
      },
    ];

    activities = [
      {
        id: `${project.id}::antigravity`,
        projectId: project.id,
        providerId: 'antigravity',
        displayName: 'Antigravity',
        roleLabel: 'Builder',
        taskSummary: 'Implementing authentication module',
        status: 'working',
        detail: 'Running in AgentMux',
        terminalId: 'term-agy-1',
        updatedAt: '2026-12-07T00:00:00.000Z',
      },
      {
        id: `${project.id}::codex`,
        projectId: project.id,
        providerId: 'codex',
        displayName: 'Codex CLI',
        roleLabel: 'Researcher',
        taskSummary: 'Codex CLI not installed',
        status: 'error',
        detail: 'Install codex CLI to enable Researcher slot',
        terminalId: null,
        updatedAt: '2026-12-07T00:00:00.000Z',
      },
    ];

    thread = {
      schemaVersion: 1,
      id: crypto.randomUUID(),
      projectId: project.id,
      title: 'AgentMux Chat',
      createdAt: '2026-12-07T00:00:00.000Z',
      updatedAt: '2026-12-07T00:00:00.000Z',
      messages: [],
    };

    useAppStore.setState({
      activeSection: 'workspace',
      appInfo: null,
      preferences: null,
      isSidebarCollapsed: false,
      isLoading: false,
      isSavingSettings: false,
      error: null,
      settingsSavedMessage: null,
    });
    useProjectStore.setState({
      projects: [],
      activeProjectId: null,
      dirCacheByProject: {},
      expandedDirsByProject: {},
      gitByProject: {},
      includeIgnored: false,
      openTabs: [],
      activeTabId: null,
      sidebarTab: 'files',
      isWorkspaceExplorerCollapsed: false,
      isBottomTerminalOpen: false,
      workspaceTerminalHeight: 260,
      isLoading: false,
      error: null,
    });
    useTerminalStore.setState({
      sessions: [],
      activeTerminalId: null,
      providerFilter: 'all',
      layoutMode: 'two-column',
      previousLayoutMode: 'two-column',
      panelOrder: [],
      minimizedIds: [],
      maximizedId: null,
      panelWeights: {},
      isCreating: false,
      error: null,
      clearNonceById: {},
    });
    useAgentStore.setState({
      providers: [],
      shells: [],
      accounts: [],
      conversations: [],
      discoveredByProvider: {},
      isLoading: false,
      error: null,
    });
    useActivityStore.setState({
      entries: [],
      environmentsByProject: {},
      isOverlayExpanded: false,
      isLoadingEnvironments: false,
    });
    useChatStore.setState({
      threadsByProject: {},
      isHistoryCollapsed: true,
      isLoading: false,
      isSubmitting: false,
      error: null,
    });

    ensureEnvSpy = vi.fn(async () => ({ ok: true as const, data: [...slots] }));
    refreshEnvSpy = vi.fn(async () => ({ ok: true as const, data: [...slots] }));
    launchLoginSpy = vi.fn(async ({ providerId }) => {
      const loginSession: TerminalSession = {
        id: `term-login-${providerId}`,
        title: `Codex CLI Login · ${project.name}`,
        cwd: project.rootPath,
        shell: '/opt/homebrew/bin/codex',
        pid: 4200,
        cols: 80,
        rows: 24,
        status: 'running',
        exitCode: null,
        exitSignal: null,
        projectId: project.id,
        providerId,
        slotRole: 'login',
        accountProfileId: null,
        conversationId: null,
        createdAt: '2026-12-07T00:00:00.000Z',
        lastActiveAt: '2026-12-07T00:00:00.000Z',
      };
      sessions.push(loginSession);
      return { ok: true as const, data: loginSession };
    });
    submitPromptSpy = vi.fn(async ({ prompt }) => {
      const now = new Date().toISOString();
      const userMsg = {
        id: crypto.randomUUID(),
        threadId: thread.id,
        projectId: project.id,
        role: 'user' as const,
        authorLabel: 'You',
        providerId: null,
        status: 'completed' as const,
        content: prompt,
        createdAt: now,
      };
      const agentMsg = {
        id: crypto.randomUUID(),
        threadId: thread.id,
        projectId: project.id,
        role: 'agent' as const,
        authorLabel: 'Workspace Coordinator',
        providerId: null,
        status: 'needs_input' as const,
        content: `Recorded prompt for ${project.name}`,
        detail: 'Login required — Codex CLI: run `codex login`.',
        unauthenticatedProviders: ['codex'],
        createdAt: now,
      };
      thread = {
        ...thread,
        messages: [...thread.messages, userMsg, agentMsg],
        updatedAt: now,
      };
      return {
        ok: true as const,
        data: { thread, userMessage: userMsg, responseMessage: agentMsg },
      };
    });

    const bridge: AgentMultiplexerApi = {
      app: {
        getInfo: vi.fn(async () => ({ ok: true as const, data: mockAppInfo })),
        selectDirectory: vi.fn(async () => ({ ok: true as const, data: null })),
        detectShells: vi.fn(async () => ({ ok: true as const, data: [] })),
      },
      settings: {
        get: vi.fn(async () => ({ ok: true as const, data: basePreferences })),
        update: vi.fn(async () => ({ ok: true as const, data: basePreferences })),
      },
      terminals: {
        create: vi.fn(),
        list: vi.fn(async () => ({ ok: true as const, data: [...sessions] })),
        rename: vi.fn(),
        write: vi.fn(),
        resize: vi.fn(),
        kill: vi.fn(),
        onData: () => () => {},
        onExit: () => () => {},
        onStatus: () => () => {},
      },
      projects: {
        list: vi.fn(async () => ({
          ok: true as const,
          data: { projects: [project], activeProjectId: project.id },
        })),
        add: vi.fn(),
        remove: vi.fn(),
        setActive: vi.fn(),
        getGitStatus: vi.fn(),
      },
      workspace: {
        listDirectory: vi.fn(async () => ({
          ok: true as const,
          data: {
            projectId: project.id,
            relativeDir: '',
            entries: [],
            totalCount: 0,
            truncated: false,
          },
        })),
        readFile: vi.fn(),
        getGitChanges: vi.fn(async () => ({
          ok: true as const,
          data: {
            status: {
              isGitRepo: true,
              branch: 'main',
              ahead: 0,
              behind: 0,
              stagedCount: 0,
              modifiedCount: 0,
              untrackedCount: 0,
              isDirty: false,
              checkedAt: '2026-12-07T00:00:00.000Z',
            },
            changes: [],
          },
        })),
        getGitDiff: vi.fn(),
        watchProject: vi.fn(async () => ({ ok: true as const, data: undefined })),
        onChanged: () => () => {},
      },
      environments: {
        ensureProject: ensureEnvSpy as unknown as NonNullable<AgentMultiplexerApi['environments']>['ensureProject'],
        refreshProject: refreshEnvSpy as unknown as NonNullable<AgentMultiplexerApi['environments']>['refreshProject'],
        launchLogin: launchLoginSpy as unknown as NonNullable<AgentMultiplexerApi['environments']>['launchLogin'],
        list: vi.fn(async () => ({ ok: true as const, data: [...slots] })),
        onUpdated: () => () => {},
      },
      activity: {
        list: vi.fn(async () => ({ ok: true as const, data: [...activities] })),
        onUpdated: () => () => {},
      },
      chat: {
        getThread: vi.fn(async () => ({ ok: true as const, data: thread })),
        submitPrompt: submitPromptSpy as unknown as NonNullable<AgentMultiplexerApi['chat']>['submitPrompt'],
        clearThread: vi.fn(async () => {
          thread = { ...thread, messages: [] };
          return { ok: true as const, data: thread };
        }),
      },
      providers: {
        detectAll: vi.fn(async () => ({ ok: true as const, data: [] })),
        launchTerminal: vi.fn(),
      },
      accounts: {
        list: vi.fn(async () => ({ ok: true as const, data: [] })),
        add: vi.fn(),
        update: vi.fn(),
        remove: vi.fn(),
        checkStatus: vi.fn(),
        launchLogin: vi.fn(),
      },
      conversations: {
        list: vi.fn(async () => ({ ok: true as const, data: [] })),
        discover: vi.fn(async () => ({ ok: true as const, data: [] })),
        resume: vi.fn(),
      },
    };

    window.agentMultiplexer = bridge;
  });

  it('displays Agent Chatbox with collapsible Chat History, Activity Overlay, explicit Login/Refresh, and persistent Developer Terminals', async () => {
    const { unmount } = render(<App />);

    await waitFor(() => {
      expect(ensureEnvSpy).toHaveBeenCalledWith(project.id);
    });

    // Chatbox is primary Workspace surface; Chat History & Dev Terminals collapsed by default
    expect(screen.getByLabelText('Workspace agent chatbox')).toBeInTheDocument();
    expect(useChatStore.getState().isHistoryCollapsed).toBe(true);
    expect(screen.queryByLabelText('Workspace chat history')).not.toBeInTheDocument();
    expect(useProjectStore.getState().isBottomTerminalOpen).toBe(false);
    expect(mockTerms.size).toBe(1);
    expect(mockTerms.get(1)?.disposed).toBe(false);

    // Toggle Chat History sidebar open and verify persistence in localStorage
    fireEvent.click(screen.getByLabelText('Toggle chat history'));
    expect(useChatStore.getState().isHistoryCollapsed).toBe(false);
    expect(screen.getByLabelText('Workspace chat history')).toBeInTheDocument();
    expect(window.localStorage.getItem('agentmux.chatHistoryCollapsed')).toBe('false');

    // Toggle Project Explorer collapsible control
    fireEvent.click(screen.getByLabelText('Toggle project explorer'));
    expect(useProjectStore.getState().isWorkspaceExplorerCollapsed).toBe(true);

    // Activity overlay renders compactly in upper-right and expands cleanly
    expect(screen.getByText('1 agent working')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Toggle agent activity panel'));
    expect(screen.getByRole('region', { name: 'Agent activity details' })).toBeInTheDocument();
    expect(screen.getByText('Implementing authentication module')).toBeInTheDocument();
    expect(screen.getByText('Codex CLI not installed')).toBeInTheDocument();

    // Submit multiline prompt via chatbox -> shows explicit Login button (never auto-launched)
    const input = screen.getByLabelText('Workspace chat prompt');
    fireEvent.change(input, { target: { value: 'Line 1\nLine 2 task request' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(submitPromptSpy).toHaveBeenCalledWith({
        projectId: project.id,
        prompt: 'Line 1\nLine 2 task request',
        targetProviderId: null,
      });
    });
    expect(screen.getByText(`Recorded prompt for ${project.name}`)).toBeInTheDocument();
    expect(launchLoginSpy).not.toHaveBeenCalled();

    // User-triggered Login opens login terminal in Dev Terminals
    fireEvent.click(screen.getByRole('button', { name: /Login Codex CLI/ }));
    await waitFor(() => {
      expect(launchLoginSpy).toHaveBeenCalledWith({
        projectId: project.id,
        providerId: 'codex',
      });
    });
    expect(useProjectStore.getState().isBottomTerminalOpen).toBe(true);

    // Refresh provider status triggers refreshProject
    fireEvent.click(screen.getByLabelText('Refresh provider status'));
    await waitFor(() => {
      expect(refreshEnvSpy).toHaveBeenCalledWith(project.id);
    });

    // Collapsing Dev Terminals hides drawer without disposing xterm
    fireEvent.click(screen.getByRole('button', { name: /Hide Dev Terminals/ }));
    expect(useProjectStore.getState().isBottomTerminalOpen).toBe(false);
    expect(mockTerms.get(1)?.disposed).toBe(false);

    // Clicking Logs in Activity Overlay reopens Dev Terminals without recreating first xterm
    fireEvent.click(screen.getByLabelText('Inspect Antigravity terminal'));
    expect(useProjectStore.getState().isBottomTerminalOpen).toBe(true);
    expect(mockTerms.get(1)?.disposed).toBe(false);

    // Unmount and remount preserves persisted Chat History open state
    unmount();
    render(<App />);
    await waitFor(() => {
      expect(screen.getByLabelText('Workspace chat history')).toBeInTheDocument();
    });
  });
});
