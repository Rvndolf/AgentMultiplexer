// @vitest-environment jsdom
import crypto from 'node:crypto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentMultiplexerApi,
  AppInfo,
  AppPreferences,
  ProjectMetadata,
  TerminalSession,
  WorkspaceChangedEvent,
} from '@shared/types';
import { App } from '@renderer/App';
import { useAppStore } from '@renderer/stores/useAppStore';
import { useAgentStore } from '@renderer/stores/useAgentStore';
import { useProjectStore } from '@renderer/stores/useProjectStore';
import { useTerminalStore } from '@renderer/stores/useTerminalStore';

vi.mock('@xterm/xterm', () => ({
  Terminal: class MockTerminal {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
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
    dispose(): void {}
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
  defaultWorkingDirectory: '/Users/dev/default',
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
  updatedAt: '2026-12-06T00:00:00.000Z',
};

describe('Phase 3A Project Workspace, Explorer, Viewer & Terminal Isolation', () => {
  const projA: ProjectMetadata = {
    id: crypto.randomUUID(),
    name: 'repo-alpha',
    rootPath: '/Users/dev/repo-alpha',
    defaultBranch: 'main',
    gitStatus: {
      isGitRepo: true,
      branch: 'main',
      ahead: 0,
      behind: 0,
      stagedCount: 0,
      modifiedCount: 1,
      untrackedCount: 0,
      isDirty: true,
      checkedAt: '2026-12-06T00:00:00.000Z',
    },
    worktrees: [],
    addedAt: '2026-12-06T00:00:00.000Z',
    lastOpenedAt: '2026-12-06T00:00:00.000Z',
  };

  const projB: ProjectMetadata = {
    ...projA,
    id: crypto.randomUUID(),
    name: 'repo-beta',
    rootPath: '/Users/dev/repo-beta',
  };

  let activeId: string | null = projA.id;
  let workspaceChangeListeners: Array<(event: WorkspaceChangedEvent) => void> = [];
  let createdTerminals: TerminalSession[] = [];
  let listDirSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    activeId = projA.id;
    workspaceChangeListeners = [];
    createdTerminals = [];

    useAppStore.setState({
      activeSection: 'workspace',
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

    listDirSpy = vi.fn(async ({ projectId, relativeDir }) => {
      if (projectId === projA.id && relativeDir === '') {
        return {
          ok: true as const,
          data: {
            projectId,
            relativeDir: '',
            entries: [
              {
                name: 'src',
                relativePath: 'src',
                kind: 'directory' as const,
                isIgnored: false,
                isProtected: false,
                sizeBytes: null,
              },
              {
                name: 'README.md',
                relativePath: 'README.md',
                kind: 'file' as const,
                isIgnored: false,
                isProtected: false,
                sizeBytes: 24,
              },
            ],
            totalCount: 2,
            truncated: false,
          },
        };
      }
      if (projectId === projA.id && relativeDir === 'src') {
        return {
          ok: true as const,
          data: {
            projectId,
            relativeDir: 'src',
            entries: [
              {
                name: 'app.ts',
                relativePath: 'src/app.ts',
                kind: 'file' as const,
                isIgnored: false,
                isProtected: false,
                sizeBytes: 32,
              },
            ],
            totalCount: 1,
            truncated: false,
          },
        };
      }
      return {
        ok: true as const,
        data: {
          projectId,
          relativeDir,
          entries: [
            {
              name: 'beta.ts',
              relativePath: 'beta.ts',
              kind: 'file' as const,
              isIgnored: false,
              isProtected: false,
              sizeBytes: 12,
            },
          ],
          totalCount: 1,
          truncated: false,
        },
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
        create: vi.fn(async (req) => {
          const session: TerminalSession = {
            id: crypto.randomUUID(),
            title: `Terminal ${createdTerminals.length + 1}`,
            cwd: req.cwd ?? basePreferences.defaultWorkingDirectory,
            shell: '/bin/zsh',
            pid: 3000 + createdTerminals.length,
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
          createdTerminals.push(session);
          return { ok: true as const, data: session };
        }),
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
          data: { projects: [projA, projB], activeProjectId: activeId },
        })),
        add: vi.fn(),
        remove: vi.fn(),
        setActive: vi.fn(async (id) => {
          activeId = id;
          return {
            ok: true as const,
            data: { projects: [projA, projB], activeProjectId: activeId },
          };
        }),
        getGitStatus: vi.fn(),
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
      workspace: {
        listDirectory: listDirSpy as unknown as NonNullable<AgentMultiplexerApi['workspace']>['listDirectory'],
        readFile: vi.fn(async ({ projectId, relativePath }) => ({
          ok: true as const,
          data: {
            projectId,
            relativePath,
            absolutePath: `/Users/dev/repo-alpha/${relativePath}`,
            status: 'ok' as const,
            content: relativePath === 'src/app.ts' ? 'export const hello = 1;' : '# Alpha',
            languageHint: relativePath.endsWith('.ts') ? 'typescript' : 'markdown',
            sizeBytes: 24,
          },
        })),
        getGitChanges: vi.fn(async (projectId) => ({
          ok: true as const,
          data: {
            status: projA.gitStatus!,
            changes:
              projectId === projA.id
                ? [
                    {
                      relativePath: 'src/app.ts',
                      kind: 'modified' as const,
                      staged: false,
                      attributedAgent: null,
                    },
                  ]
                : [],
          },
        })),
        getGitDiff: vi.fn(async ({ projectId, relativePath, staged }) => ({
          ok: true as const,
          data: {
            projectId,
            relativePath,
            staged: Boolean(staged),
            status: 'ok' as const,
            hunks: [
              {
                header: '@@ -1,1 +1,1 @@',
                lines: [
                  { type: 'del' as const, content: 'export const hello = 0;', oldLineNumber: 1, newLineNumber: null },
                  { type: 'add' as const, content: 'export const hello = 1;', oldLineNumber: null, newLineNumber: 1 },
                ],
              },
            ],
            rawDiff: '',
          },
        })),
        watchProject: vi.fn(async () => ({ ok: true as const, data: undefined })),
        onChanged: (listener) => {
          workspaceChangeListeners.push(listener);
          return () => {
            workspaceChangeListeners = workspaceChangeListeners.filter((l) => l !== listener);
          };
        },
      },
    };

    window.agentMultiplexer = bridge;
  });

  it('lazy-loads folders, opens code and diff tabs, refreshes on watcher events, and keeps existing terminals isolated on project switch', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('README.md')).toBeInTheDocument();
    });

    // Only root directory loaded initially (not recursive)
    expect(listDirSpy).toHaveBeenCalledTimes(1);

    // Expand 'src' folder lazily and open 'src/app.ts'
    fireEvent.click(screen.getByRole('button', { name: 'src' }));
    await waitFor(() => {
      expect(screen.getByText('app.ts')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'app.ts' }));
    await waitFor(() => {
      expect(screen.getByText('/Users/dev/repo-alpha/src/app.ts')).toBeInTheDocument();
    });

    // Switch to Changes tab and open diff view
    fireEvent.click(screen.getByRole('button', { name: /Changes \(1\)/ }));
    await waitFor(() => {
      expect(screen.getByText('src/app.ts')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /src\/app\.ts/ }));
    await waitFor(() => {
      expect(screen.getByText('@@ -1,1 +1,1 @@')).toBeInTheDocument();
    });

    // Launch a terminal while repo-alpha is active
    fireEvent.click(screen.getByRole('button', { name: /New Project Terminal/ }));
    await waitFor(() => {
      expect(createdTerminals).toHaveLength(1);
    });
    expect(createdTerminals[0]?.projectId).toBe(projA.id);
    expect(createdTerminals[0]?.cwd).toBe(projA.rootPath);

    // Switch active project to repo-beta and switch back to Explorer tab -> existing terminal keeps repo-alpha; new terminal inherits repo-beta
    fireEvent.click(screen.getByRole('button', { name: /Explorer/ }));
    fireEvent.change(screen.getByLabelText('Active project'), {
      target: { value: projB.id },
    });
    await waitFor(() => {
      expect(screen.getByText('beta.ts')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /New Terminal/ }));
    await waitFor(() => {
      expect(createdTerminals).toHaveLength(2);
    });
    expect(createdTerminals[0]?.projectId).toBe(projA.id);
    expect(createdTerminals[0]?.cwd).toBe(projA.rootPath);
    expect(createdTerminals[1]?.projectId).toBe(projB.id);
    expect(createdTerminals[1]?.cwd).toBe(projB.rootPath);

    // Emit workspace change event for repo-beta -> triggers refresh
    const callsBeforeWatch = listDirSpy.mock.calls.length;
    act(() => {
      for (const listener of workspaceChangeListeners) {
        listener({
          projectId: projB.id,
          changedDirs: [''],
          changedPaths: ['beta.ts'],
          timestamp: new Date().toISOString(),
        });
      }
    });
    await waitFor(() => {
      expect(listDirSpy.mock.calls.length).toBeGreaterThan(callsBeforeWatch);
    });
  });
});
