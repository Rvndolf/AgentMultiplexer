// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentMultiplexerApi,
  AppInfo,
  AppPreferences,
  AppPreferencesPatch,
  IpcResult,
} from '@shared/types';
import { App } from '@renderer/App';
import { useAppStore } from '@renderer/stores/useAppStore';
import { useAgentStore } from '@renderer/stores/useAgentStore';
import { useProjectStore } from '@renderer/stores/useProjectStore';
import { useTerminalStore } from '@renderer/stores/useTerminalStore';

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
  updatedAt: '2026-12-05T01:00:00.000Z',
};

describe('AgentMultiplexer Shell & Settings', () => {
  let updateSpy: ReturnType<
    typeof vi.fn<(patch: AppPreferencesPatch) => Promise<IpcResult<AppPreferences>>>
  >;

  beforeEach(() => {
    useAppStore.setState({
      activeSection: 'overview',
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

    updateSpy = vi.fn<(patch: AppPreferencesPatch) => Promise<IpcResult<AppPreferences>>>(
      async (patch) => ({
        ok: true as const,
        data: {
          ...basePreferences,
          ...patch,
          terminal: { ...basePreferences.terminal, ...patch.terminal },
          playwrightMcp: { ...basePreferences.playwrightMcp, ...patch.playwrightMcp },
          updatedAt: '2026-12-05T02:00:00.000Z',
        },
      }),
    );

    const bridge: AgentMultiplexerApi = {
      app: {
        getInfo: vi.fn(async () => ({ ok: true as const, data: mockAppInfo })),
        selectDirectory: vi.fn(async () => ({ ok: true as const, data: '/Users/dev/new-dir' })),
        detectShells: vi.fn(async () => ({ ok: true as const, data: [] })),
      },
      settings: {
        get: vi.fn(async () => ({ ok: true as const, data: basePreferences })),
        update: updateSpy,
      },
      terminals: {
        create: vi.fn(),
        list: vi.fn(async () => ({ ok: true as const, data: [] })),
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

  it('renders all seven navigation sections and switches views cleanly', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Active Terminals')).toBeInTheDocument();
    });

    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    for (const label of [
      'Overview',
      'Workspace',
      'Terminals',
      'Agents',
      'Tasks',
      'Projects',
      'Settings',
    ]) {
      expect(within(nav).getByRole('button', { name: new RegExp(`^${label}`) })).toBeInTheDocument();
    }

    fireEvent.click(within(nav).getByRole('button', { name: /^Workspace/ }));
    expect(screen.getByText('Open a Local Project')).toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: /^Terminals/ }));
    expect(screen.getByText('No active terminal sessions')).toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: /^Settings/ }));
    expect(screen.getByLabelText('Default Working Directory')).toHaveValue('/Users/dev/workspace');
  });

  it('persists updated settings through the preload bridge', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Active Terminals')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Settings/ }));

    const cliInput = screen.getByLabelText('Antigravity CLI Executable');
    fireEvent.change(cliInput, { target: { value: '/opt/homebrew/bin/agy' } });

    fireEvent.click(screen.getByRole('button', { name: /Save Preferences/ }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByText('Preferences saved locally.')).toBeInTheDocument();
  });
});
