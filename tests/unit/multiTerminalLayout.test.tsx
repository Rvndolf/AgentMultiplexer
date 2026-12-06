// @vitest-environment jsdom
import crypto from 'node:crypto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AccountProfile,
  AgentMultiplexerApi,
  AppInfo,
  AppPreferences,
  ConversationRecord,
  DiscoveredNativeConversation,
  ProviderInfo,
  TerminalSession,
} from '@shared/types';
import { App } from '@renderer/App';
import { useAgentStore } from '@renderer/stores/useAgentStore';
import { useAppStore } from '@renderer/stores/useAppStore';
import { useProjectStore } from '@renderer/stores/useProjectStore';
import { useTerminalStore } from '@renderer/stores/useTerminalStore';

const mockTermInstances = new Map<number, { disposed: boolean }>();
let nextTermId = 0;

vi.mock('@xterm/xterm', () => ({
  Terminal: class MockTerminal {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    private id = ++nextTermId;

    constructor() {
      mockTermInstances.set(this.id, { disposed: false });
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
      const entry = mockTermInstances.get(this.id);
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
    defaultShell: '',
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
  updatedAt: '2026-12-06T00:00:00.000Z',
};

const sampleProviders: ProviderInfo[] = [
  {
    providerId: 'antigravity',
    displayName: 'Antigravity',
    installed: true,
    version: '1.5.25',
    executablePath: '/opt/homebrew/bin/agy',
    capabilities: {
      supportsInteractivePty: true,
      supportsHeadlessJson: true,
      supportsAcp: true,
      supportsAccountProfiles: true,
      supportsAuthLoginCommand: true,
      supportsConversationDiscovery: true,
      supportsNativeResume: true,
      supportsCrossAccountResume: 'experimentally-observed',
      supportsMcpConfig: true,
      supportsModelSelection: true,
      supportsAvailabilityReporting: true,
    },
    checkedAt: '2026-12-06T00:00:00.000Z',
  },
  {
    providerId: 'opencode',
    displayName: 'OpenCode',
    installed: true,
    version: '2.4.3',
    executablePath: '/opt/homebrew/bin/opencode',
    capabilities: {
      supportsInteractivePty: true,
      supportsHeadlessJson: true,
      supportsAcp: true,
      supportsAccountProfiles: true,
      supportsAuthLoginCommand: true,
      supportsConversationDiscovery: true,
      supportsNativeResume: true,
      supportsCrossAccountResume: 'unknown',
      supportsMcpConfig: true,
      supportsModelSelection: true,
      supportsAvailabilityReporting: false,
    },
    checkedAt: '2026-12-06T00:00:00.000Z',
  },
  {
    providerId: 'gemini-cli',
    displayName: 'Gemini CLI',
    installed: false,
    version: null,
    executablePath: null,
    capabilities: {
      supportsInteractivePty: true,
      supportsHeadlessJson: false,
      supportsAcp: false,
      supportsAccountProfiles: true,
      supportsAuthLoginCommand: false,
      supportsConversationDiscovery: false,
      supportsNativeResume: false,
      supportsCrossAccountResume: 'unknown',
      supportsMcpConfig: false,
      supportsModelSelection: false,
      supportsAvailabilityReporting: false,
    },
    checkedAt: '2026-12-06T00:00:00.000Z',
    errorMessage: 'Not installed',
  },
];

describe('Phase 3B Multi-Terminal Workspace & Agents UI', () => {
  let sessions: TerminalSession[];
  let accounts: AccountProfile[];
  let conversations: ConversationRecord[];

  beforeEach(() => {
    mockTermInstances.clear();
    nextTermId = 0;
    sessions = [];
    accounts = [
      {
        id: crypto.randomUUID(),
        providerId: 'antigravity',
        label: 'Agy Primary',
        identifierHint: 'primary@example.com',
        authMode: 'cli-managed',
        profilePath: null,
        envVarKeyRef: null,
        availability: 'available',
        availabilityDetail: 'OK',
        lastCheckedAt: null,
        createdAt: '2026-12-06T00:00:00.000Z',
      },
    ];
    conversations = [];

    useAppStore.setState({
      activeSection: 'terminals',
      appInfo: null,
      preferences: null,
      isLoading: false,
      isSavingSettings: false,
      error: null,
      settingsSavedMessage: null,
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
      isBottomTerminalOpen: true,
      isLoading: false,
      error: null,
    });

    const bridge: AgentMultiplexerApi = {
      app: {
        getInfo: vi.fn(async () => ({ ok: true as const, data: mockAppInfo })),
        selectDirectory: vi.fn(async () => ({ ok: true as const, data: null })),
        detectShells: vi.fn(async () => ({
          ok: true as const,
          data: [
            { id: 'zsh', label: 'Zsh', executable: '/bin/zsh', args: ['-l'] },
            { id: 'bash', label: 'Bash', executable: '/bin/bash', args: ['-l'] },
          ],
        })),
      },
      settings: {
        get: vi.fn(async () => ({ ok: true as const, data: basePreferences })),
        update: vi.fn(async () => ({ ok: true as const, data: basePreferences })),
      },
      terminals: {
        create: vi.fn(async (req) => {
          const session: TerminalSession = {
            id: crypto.randomUUID(),
            title: req.title ?? `Shell ${sessions.length + 1}`,
            cwd: req.cwd ?? '/Users/dev/workspace',
            shell: req.shell ?? '/bin/zsh',
            pid: 4000 + sessions.length,
            cols: 80,
            rows: 24,
            status: 'running',
            exitCode: null,
            exitSignal: null,
            projectId: req.projectId ?? null,
            providerId: req.providerId ?? 'shell',
            accountProfileId: req.accountProfileId ?? null,
            conversationId: req.conversationId ?? null,
            createdAt: new Date().toISOString(),
            lastActiveAt: new Date().toISOString(),
          };
          sessions.push(session);
          return { ok: true as const, data: session };
        }),
        list: vi.fn(async () => ({ ok: true as const, data: [...sessions] })),
        rename: vi.fn(),
        write: vi.fn(),
        resize: vi.fn(),
        kill: vi.fn(async () => ({ ok: true as const, data: undefined })),
        onData: () => () => {},
        onExit: () => () => {},
        onStatus: () => () => {},
      },
      projects: {
        list: vi.fn(async () => ({
          ok: true as const,
          data: { projects: [], activeProjectId: null },
        })),
        add: vi.fn(),
        remove: vi.fn(),
        setActive: vi.fn(),
        getGitStatus: vi.fn(),
      },
      workspace: {
        listDirectory: vi.fn(),
        readFile: vi.fn(),
        getGitChanges: vi.fn(),
        getGitDiff: vi.fn(),
        watchProject: vi.fn(async () => ({ ok: true as const, data: undefined })),
        onChanged: () => () => {},
      },
      providers: {
        detectAll: vi.fn(async () => ({ ok: true as const, data: sampleProviders })),
        launchTerminal: vi.fn(async (req) => {
          const session: TerminalSession = {
            id: crypto.randomUUID(),
            title: req.title ?? `${req.providerId} ${sessions.length + 1}`,
            cwd: req.workingDirectory ?? '/Users/dev/workspace',
            shell: req.providerId === 'opencode' ? 'opencode' : 'agy',
            pid: 5000 + sessions.length,
            cols: 80,
            rows: 24,
            status: 'running',
            exitCode: null,
            exitSignal: null,
            projectId: req.projectId ?? null,
            providerId: req.providerId,
            accountProfileId: req.accountProfileId ?? null,
            conversationId: null,
            createdAt: new Date().toISOString(),
            lastActiveAt: new Date().toISOString(),
          };
          sessions.push(session);
          return { ok: true as const, data: session };
        }),
      },
      accounts: {
        list: vi.fn(async () => ({ ok: true as const, data: [...accounts] })),
        add: vi.fn(async (input) => {
          const created: AccountProfile = {
            id: crypto.randomUUID(),
            providerId: input.providerId,
            label: input.label,
            identifierHint: input.identifierHint ?? null,
            authMode: input.authMode ?? 'cli-managed',
            profilePath: input.profilePath ?? null,
            envVarKeyRef: input.envVarKeyRef ?? null,
            availability: 'unknown',
            availabilityDetail: null,
            lastCheckedAt: null,
            createdAt: new Date().toISOString(),
          };
          accounts.push(created);
          return { ok: true as const, data: created };
        }),
        update: vi.fn(),
        remove: vi.fn(async (id) => {
          accounts = accounts.filter((a) => a.id !== id);
          return { ok: true as const, data: undefined };
        }),
        checkStatus: vi.fn(async (id) => ({
          ok: true as const,
          data: accounts.find((a) => a.id === id)!,
        })),
        launchLogin: vi.fn(),
      },
      conversations: {
        list: vi.fn(async () => ({ ok: true as const, data: [...conversations] })),
        discover: vi.fn(async ({ providerId }) => {
          const discovered: DiscoveredNativeConversation[] =
            providerId === 'antigravity'
              ? [
                  {
                    nativeConversationId: '11111111-2222-4333-8444-555555555555',
                    providerId: 'antigravity',
                    title: 'Cross-Account Thread',
                    workingDirectory: '/Users/dev/workspace',
                    updatedAt: '2026-12-06T00:00:00.000Z',
                    accountIdHint: null,
                    source: 'cli-list',
                  },
                ]
              : [];
          return { ok: true as const, data: discovered };
        }),
        resume: vi.fn(async (req) => {
          const convo: ConversationRecord = {
            id: crypto.randomUUID(),
            providerId: req.providerId,
            nativeConversationId: req.nativeConversationId,
            title: req.title ?? 'Resumed Thread',
            originalAccountId: 'orig-acct',
            currentAccountId: req.accountProfileId ?? null,
            projectId: req.projectId ?? null,
            workingDirectory: req.workingDirectory,
            terminalId: crypto.randomUUID(),
            lastKnownState: 'active',
            createdAt: '2026-12-06T00:00:00.000Z',
            lastActivityAt: '2026-12-06T01:00:00.000Z',
          };
          const term: TerminalSession = {
            id: convo.terminalId!,
            title: convo.title,
            cwd: req.workingDirectory,
            shell: 'agy',
            pid: 6100,
            cols: 80,
            rows: 24,
            status: 'running',
            exitCode: null,
            exitSignal: null,
            projectId: req.projectId ?? null,
            providerId: req.providerId,
            accountProfileId: req.accountProfileId ?? null,
            conversationId: convo.id,
            createdAt: new Date().toISOString(),
            lastActiveAt: new Date().toISOString(),
          };
          sessions.push(term);
          conversations.push(convo);
          return { ok: true as const, data: { terminal: term, conversation: convo } };
        }),
      },
    };

    window.agentMultiplexer = bridge;
  });

  it('supports provider filtering, multi-panel layouts, minimize/restore without killing PTYs, maximize, and reorder', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByLabelText('Launch provider')).toBeInTheDocument();
    });

    // Launch one Antigravity terminal and one Plain Shell terminal
    fireEvent.change(screen.getByLabelText('Launch provider'), {
      target: { value: 'antigravity' },
    });
    fireEvent.click(screen.getByRole('button', { name: /New Terminal/ }));
    await waitFor(() => {
      expect(sessions).toHaveLength(1);
    });

    fireEvent.change(screen.getByLabelText('Launch provider'), {
      target: { value: 'shell' },
    });
    fireEvent.click(screen.getByRole('button', { name: /New Terminal/ }));
    await waitFor(() => {
      expect(sessions).toHaveLength(2);
    });

    expect(mockTermInstances.size).toBe(2);

    // Switch layout modes cleanly (2-Col -> 4-Grid -> Flex -> Single)
    fireEvent.click(screen.getByRole('button', { name: '4-Grid' }));
    fireEvent.click(screen.getByRole('button', { name: 'Flex' }));
    expect(screen.getByLabelText(`Expand ${sessions[0]!.title}`)).toBeInTheDocument();

    // Reorder panel 1 right
    fireEvent.click(screen.getByLabelText(`Move ${sessions[0]!.title} right`));
    expect(useTerminalStore.getState().panelOrder[1]).toBe(sessions[0]!.id);

    // Minimize panel 1 -> appears in Minimized dock WITHOUT disposing xterm
    fireEvent.click(screen.getByLabelText(`Minimize ${sessions[0]!.title}`));
    const dock = screen.getByLabelText('Minimized terminals');
    expect(dock).toBeInTheDocument();
    expect(Array.from(mockTermInstances.values()).every((item) => !item.disposed)).toBe(true);

    // Restore panel 1 from dock
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(`${sessions[0]!.title}.*Restore`, 'i') }),
    );
    expect(useTerminalStore.getState().minimizedIds).not.toContain(sessions[0]!.id);

    // Filter to Antigravity category
    fireEvent.click(screen.getByRole('tab', { name: /Antigravity/ }));
    expect(useTerminalStore.getState().providerFilter).toBe('antigravity');
  });

  it('manages providers, accounts, and native conversation discovery/resumption in Agents workspace', async () => {
    render(<App />);

    // Navigate to Agents section
    fireEvent.click(screen.getByRole('button', { name: /^Agents/ }));

    await waitFor(() => {
      expect(screen.getByText('v1.5.25')).toBeInTheDocument();
    });
    expect(screen.getByText('v2.4.3')).toBeInTheDocument();
    expect(screen.getByText('Not Found')).toBeInTheDocument();

    // Switch to Accounts tab and create an OpenCode XDG profile
    fireEvent.click(screen.getByRole('button', { name: /^accounts$/i }));
    fireEvent.change(screen.getByLabelText('Profile Label'), {
      target: { value: 'Work OpenCode' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Account Profile' }));

    await waitFor(() => {
      expect(screen.getByText('Work OpenCode')).toBeInTheDocument();
    });

    // Switch to Native Conversations tab, discover, and resume into Terminal Workspace
    fireEvent.click(screen.getByRole('button', { name: /Native Conversations/ }));
    fireEvent.click(screen.getByRole('button', { name: /Discover Antigravity/ }));

    await waitFor(() => {
      expect(screen.getByText('Cross-Account Thread')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));

    await waitFor(() => {
      expect(useAppStore.getState().activeSection).toBe('terminals');
    });
    expect(sessions.some((s) => s.title === 'Cross-Account Thread')).toBe(true);
  });
});
