// @vitest-environment jsdom
import crypto from 'node:crypto';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AccountProfile,
  AgentMultiplexerApi,
  AppInfo,
  AppPreferences,
  AppPreferencesPatch,
  ProjectMetadata,
  ProviderInfo,
  TerminalSession,
} from '@shared/types';
import { App } from '@renderer/App';
import { useAgentStore } from '@renderer/stores/useAgentStore';
import { useAppStore } from '@renderer/stores/useAppStore';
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
    providerId: 'gemini-cli',
    displayName: 'Gemini CLI',
    installed: true,
    version: '0.72.0',
    executablePath: '/opt/homebrew/bin/gemini',
    capabilities: {
      supportsInteractivePty: true,
      supportsHeadlessJson: true,
      supportsAcp: true,
      supportsAccountProfiles: true,
      supportsAuthLoginCommand: false,
      supportsConversationDiscovery: false,
      supportsNativeResume: true,
      supportsCrossAccountResume: 'unknown',
      supportsMcpConfig: true,
      supportsModelSelection: true,
      supportsAvailabilityReporting: false,
    },
    checkedAt: '2026-12-06T00:00:00.000Z',
  },
  {
    providerId: 'opencode',
    displayName: 'OpenCode',
    installed: false,
    version: null,
    executablePath: null,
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
    errorMessage: 'OpenCode CLI ("opencode") was not found in PATH or standard install locations.',
  },
];

describe('Phase 3B Usability Refinements', () => {
  let prefs: AppPreferences;
  let updateSettingsSpy: ReturnType<typeof vi.fn>;
  let writeFileSpy: ReturnType<typeof vi.fn>;
  let createEntrySpy: ReturnType<typeof vi.fn>;
  let renameEntrySpy: ReturnType<typeof vi.fn>;
  let deleteEntrySpy: ReturnType<typeof vi.fn>;
  let launchProviderSpy: ReturnType<typeof vi.fn>;
  let createTerminalSpy: ReturnType<typeof vi.fn>;
  let filesMap: Record<string, string>;
  let accounts: AccountProfile[];
  let sessions: TerminalSession[];

  const proj: ProjectMetadata = {
    id: crypto.randomUUID(),
    name: 'demo-repo',
    rootPath: '/Users/dev/demo-repo',
    defaultBranch: 'main',
    gitStatus: null,
    worktrees: [],
    addedAt: '2026-12-06T00:00:00.000Z',
    lastOpenedAt: '2026-12-06T00:00:00.000Z',
  };

  beforeEach(() => {
    window.localStorage.clear();
    mockTerms.clear();
    nextId = 0;
    sessions = [];
    accounts = [];
    filesMap = {
      'src/index.ts': 'export const count = 1;\n',
    };

    prefs = {
      theme: 'dark',
      defaultWorkingDirectory: '/Users/dev/demo-repo',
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
      updatedAt: '2026-12-06T00:00:00.000Z',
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
      workspaceTerminalHeight: 260,
      isLoading: false,
      error: null,
    });

    updateSettingsSpy = vi.fn(async (patch: AppPreferencesPatch) => {
      prefs = {
        ...prefs,
        ...patch,
        terminal: { ...prefs.terminal, ...patch.terminal },
        playwrightMcp: { ...prefs.playwrightMcp, ...patch.playwrightMcp },
        updatedAt: '2026-12-06T01:00:00.000Z',
      };
      return { ok: true as const, data: prefs };
    });

    writeFileSpy = vi.fn(async ({ projectId, relativePath, content }) => {
      filesMap[relativePath] = content;
      return {
        ok: true as const,
        data: {
          projectId,
          relativePath,
          absolutePath: `/Users/dev/demo-repo/${relativePath}`,
          sizeBytes: content.length,
          updatedAt: new Date().toISOString(),
        },
      };
    });

    createEntrySpy = vi.fn(async ({ projectId, relativePath, kind, content }) => {
      if (kind === 'file') {
        filesMap[relativePath] = content ?? '';
      }
      return { ok: true as const, data: { projectId, relativePath, kind } };
    });

    renameEntrySpy = vi.fn(async ({ projectId, oldRelativePath, newRelativePath }) => {
      if (filesMap[oldRelativePath] !== undefined) {
        filesMap[newRelativePath] = filesMap[oldRelativePath]!;
        delete filesMap[oldRelativePath];
      }
      return { ok: true as const, data: { projectId, oldRelativePath, newRelativePath } };
    });

    deleteEntrySpy = vi.fn(async ({ relativePath }) => {
      delete filesMap[relativePath];
      return { ok: true as const, data: undefined };
    });

    createTerminalSpy = vi.fn(async (req) => {
      const session: TerminalSession = {
        id: crypto.randomUUID(),
        title: req.title ?? `Shell ${sessions.length + 1}`,
        cwd: req.cwd ?? '/Users/dev/demo-repo',
        shell: '/bin/zsh',
        pid: 8000 + sessions.length,
        cols: 80,
        rows: 24,
        status: 'running',
        exitCode: null,
        exitSignal: null,
        projectId: req.projectId ?? null,
        providerId: 'shell',
        accountProfileId: null,
        conversationId: null,
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
      };
      sessions.push(session);
      return { ok: true as const, data: session };
    });

    launchProviderSpy = vi.fn(async (req) => {
      if (req.providerId === 'opencode') {
        return {
          ok: false as const,
          error: {
            code: 'INTERNAL_ERROR' as const,
            message: 'OpenCode CLI ("opencode") was not found in PATH.',
          },
        };
      }
      const session: TerminalSession = {
        id: crypto.randomUUID(),
        title: `${req.providerId} ${sessions.length + 1}`,
        cwd: req.workingDirectory ?? '/Users/dev/demo-repo',
        shell: req.providerId === 'gemini-cli' ? '/opt/homebrew/bin/gemini' : '/opt/homebrew/bin/agy',
        pid: 9000 + sessions.length,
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
    });

    const bridge: AgentMultiplexerApi = {
      app: {
        getInfo: vi.fn(async () => ({ ok: true as const, data: mockAppInfo })),
        selectDirectory: vi.fn(async () => ({ ok: true as const, data: null })),
        detectShells: vi.fn(async () => ({ ok: true as const, data: [] })),
      },
      settings: {
        get: vi.fn(async () => ({ ok: true as const, data: prefs })),
        update: updateSettingsSpy as unknown as AgentMultiplexerApi['settings']['update'],
      },
      terminals: {
        create: createTerminalSpy as unknown as NonNullable<AgentMultiplexerApi['terminals']>['create'],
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
          data: { projects: [proj], activeProjectId: proj.id },
        })),
        add: vi.fn(),
        remove: vi.fn(),
        setActive: vi.fn(),
        getGitStatus: vi.fn(),
      },
      workspace: {
        listDirectory: vi.fn(async ({ projectId }) => ({
          ok: true as const,
          data: {
            projectId,
            relativeDir: '',
            entries: Object.keys(filesMap).map((relPath) => ({
              name: relPath,
              relativePath: relPath,
              kind: 'file' as const,
              isIgnored: false,
              isProtected: false,
              sizeBytes: filesMap[relPath]!.length,
            })),
            totalCount: Object.keys(filesMap).length,
            truncated: false,
          },
        })),
        readFile: vi.fn(async ({ projectId, relativePath }) => ({
          ok: true as const,
          data: {
            projectId,
            relativePath,
            absolutePath: `/Users/dev/demo-repo/${relativePath}`,
            status: 'ok' as const,
            content: filesMap[relativePath] ?? '',
            languageHint: 'typescript',
            sizeBytes: (filesMap[relativePath] ?? '').length,
          },
        })),
        writeFile: writeFileSpy as unknown as NonNullable<AgentMultiplexerApi['workspace']>['writeFile'],
        createEntry: createEntrySpy as unknown as NonNullable<AgentMultiplexerApi['workspace']>['createEntry'],
        renameEntry: renameEntrySpy as unknown as NonNullable<AgentMultiplexerApi['workspace']>['renameEntry'],
        deleteEntry: deleteEntrySpy as unknown as NonNullable<AgentMultiplexerApi['workspace']>['deleteEntry'],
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
              checkedAt: '2026-12-06T00:00:00.000Z',
            },
            changes: [],
          },
        })),
        getGitDiff: vi.fn(),
        watchProject: vi.fn(async () => ({ ok: true as const, data: undefined })),
        onChanged: () => () => {},
      },
      providers: {
        detectAll: vi.fn(async () => ({ ok: true as const, data: sampleProviders })),
        launchTerminal: launchProviderSpy as unknown as NonNullable<AgentMultiplexerApi['providers']>['launchTerminal'],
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
            envVarKeyRef: null,
            availability: 'unknown',
            availabilityDetail: null,
            lastCheckedAt: null,
            createdAt: new Date().toISOString(),
          };
          accounts.push(created);
          return { ok: true as const, data: created };
        }),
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

  it('edits, saves, warns on unsaved close, and creates/renames/deletes entries in Project Workspace', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('src/index.ts')).toBeInTheDocument();
    });

    // Open and edit file
    fireEvent.click(screen.getByRole('button', { name: 'src/index.ts' }));
    const editor = await screen.findByLabelText('Editor for src/index.ts');
    fireEvent.change(editor, { target: { value: 'export const count = 99;\n' } });
    expect(screen.getByText('Unsaved')).toBeInTheDocument();

    // Closing dirty tab opens warning modal instead of losing edits silently
    fireEvent.click(screen.getByLabelText('Close index.ts'));
    expect(screen.getByRole('dialog', { name: 'Unsaved changes confirmation' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }));

    // Save writes updated content to disk via IPC
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(writeFileSpy).toHaveBeenCalledWith({
        projectId: proj.id,
        relativePath: 'src/index.ts',
        content: 'export const count = 99;\n',
      });
    });

    // Create file via explorer
    fireEvent.click(screen.getByLabelText('New file'));
    fireEvent.change(screen.getByLabelText('New file path'), {
      target: { value: 'notes.md' },
    });
    fireEvent.click(screen.getByLabelText('Confirm create'));
    await waitFor(() => {
      expect(createEntrySpy).toHaveBeenCalledWith({
        projectId: proj.id,
        relativePath: 'notes.md',
        kind: 'file',
        content: '',
      });
    });

    // Rename file
    fireEvent.click(screen.getByLabelText('Rename notes.md'));
    fireEvent.change(screen.getByLabelText('Rename entry path'), {
      target: { value: 'README.md' },
    });
    fireEvent.click(screen.getByLabelText('Confirm rename entry'));
    await waitFor(() => {
      expect(renameEntrySpy).toHaveBeenCalledWith({
        projectId: proj.id,
        oldRelativePath: 'notes.md',
        newRelativePath: 'README.md',
      });
    });

    // Delete file with confirmation dialog
    fireEvent.click(screen.getByLabelText('Delete README.md'));
    const deleteDialog = screen.getByRole('dialog', { name: 'Confirm delete' });
    expect(deleteDialog).toBeInTheDocument();
    fireEvent.click(within(deleteDialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(deleteEntrySpy).toHaveBeenCalledWith({
        projectId: proj.id,
        relativePath: 'README.md',
      });
    });
  });

  it('collapses/expands sidebar with persisted state, resizes split workspace terminal, and preserves live PTYs', async () => {
    const { unmount } = render(<App />);

    await waitFor(() => {
      expect(screen.getByLabelText('Collapse sidebar')).toBeInTheDocument();
    });

    // Create a terminal in Workspace drawer so xterm instance exists
    fireEvent.click(screen.getByRole('button', { name: /New Terminal/ }));
    await waitFor(() => {
      expect(mockTerms.size).toBe(1);
    });

    // Resize bottom terminal upward by 80px (260 -> 340)
    const separator = screen.getByRole('separator', { name: 'Resize workspace terminal panel' });
    fireEvent.mouseDown(separator, { clientY: 500 });
    fireEvent.mouseMove(window, { clientY: 420 });
    fireEvent.mouseUp(window);
    expect(useProjectStore.getState().workspaceTerminalHeight).toBe(340);

    // Collapse and re-expand bottom terminal without disposing xterm
    fireEvent.click(screen.getByLabelText('Collapse bottom terminal panel'));
    expect(useProjectStore.getState().isBottomTerminalOpen).toBe(false);
    expect(mockTerms.get(1)?.disposed).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /Show Terminal/ }));
    expect(useProjectStore.getState().isBottomTerminalOpen).toBe(true);
    expect(mockTerms.get(1)?.disposed).toBe(false);

    // Collapse sidebar -> tooltips present & persisted
    fireEvent.click(screen.getByLabelText('Collapse sidebar'));
    expect(screen.getByLabelText('Expand sidebar')).toBeInTheDocument();
    expect(screen.getByTitle('Agents (⌘4)')).toBeInTheDocument();
    await waitFor(() => {
      expect(updateSettingsSpy).toHaveBeenCalledWith({ sidebarCollapsed: true });
    });

    // Re-render app with persisted sidebarCollapsed=true
    unmount();
    useAppStore.setState({ isSidebarCollapsed: false, preferences: null });
    render(<App />);
    await waitFor(() => {
      expect(screen.getByLabelText('Expand sidebar')).toBeInTheDocument();
    });
  });

  it('creates provider-specific terminals per active provider filter and labels unverified accounts honestly', async () => {
    useAppStore.setState({ activeSection: 'terminals' });
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /Antigravity/ })).toBeInTheDocument();
    });

    // Switch to Antigravity tab -> create action launches Antigravity via ProviderAdapter
    fireEvent.click(screen.getByRole('tab', { name: /Antigravity/ }));
    fireEvent.click(screen.getByRole('button', { name: 'New Antigravity Terminal' }));
    await waitFor(() => {
      expect(launchProviderSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerId: 'antigravity' }),
      );
    });
    expect(sessions.some((s) => s.providerId === 'antigravity')).toBe(true);

    // Switch to Gemini CLI tab -> create action launches Gemini CLI
    fireEvent.click(screen.getByRole('tab', { name: /Gemini CLI/ }));
    fireEvent.click(screen.getByRole('button', { name: 'New Gemini CLI Terminal' }));
    await waitFor(() => {
      expect(launchProviderSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerId: 'gemini-cli' }),
      );
    });

    // Switch to Shell tab -> create action invokes Shell terminal creation
    fireEvent.click(screen.getByRole('tab', { name: /Shell/ }));
    fireEvent.click(screen.getByRole('button', { name: 'New Shell Terminal' }));
    await waitFor(() => {
      expect(createTerminalSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerId: 'shell' }),
      );
    });

    // Switch to unavailable OpenCode tab -> surfaces error inside TerminalWorkspace
    fireEvent.click(screen.getByRole('tab', { name: /OpenCode/ }));
    fireEvent.click(screen.getByRole('button', { name: 'New OpenCode Terminal' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/OpenCode CLI/i);
    });

    // Navigate to Agents -> Accounts: verify honest isolation guidance & Unverified status
    fireEvent.click(screen.getByRole('button', { name: /^Agents/ }));
    fireEvent.click(screen.getByRole('button', { name: /^accounts$/i }));
    expect(screen.getByText(/do not switch interactive accounts/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Profile Label'), {
      target: { value: 'Label Profile' },
    });
    fireEvent.change(screen.getByLabelText(/Display Note/), {
      target: { value: 'user@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Account Profile' }));

    await waitFor(() => {
      expect(screen.getByText('Label Profile')).toBeInTheDocument();
    });
    expect(screen.getByText('Unverified')).toBeInTheDocument();
    expect(screen.queryByText('Authenticated')).not.toBeInTheDocument();
  });
});
