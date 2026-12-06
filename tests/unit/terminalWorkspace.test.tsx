// @vitest-environment jsdom
import crypto from 'node:crypto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentMultiplexerApi,
  AppInfo,
  AppPreferences,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalSession,
  TerminalStatusEvent,
} from '@shared/types';
import { App } from '@renderer/App';
import { useAppStore } from '@renderer/stores/useAppStore';
import { useAgentStore } from '@renderer/stores/useAgentStore';
import { useProjectStore } from '@renderer/stores/useProjectStore';
import { useTerminalStore } from '@renderer/stores/useTerminalStore';

const mockTermInstances = new Map<
  number,
  {
    writes: string[];
    cleared: number;
    disposed: boolean;
  }
>();
let nextTermInstanceId = 0;

vi.mock('@xterm/xterm', () => {
  return {
    Terminal: class MockTerminal {
      public cols = 80;
      public rows = 24;
      public options: Record<string, unknown> = {};
      private instanceId = ++nextTermInstanceId;
      private dataListeners: Array<(data: string) => void> = [];
      private resizeListeners: Array<(size: { cols: number; rows: number }) => void> = [];

      constructor() {
        mockTermInstances.set(this.instanceId, {
          writes: [],
          cleared: 0,
          disposed: false,
        });
      }

      loadAddon(): void {}
      open(): void {}
      focus(): void {}
      write(chunk: string): void {
        mockTermInstances.get(this.instanceId)?.writes.push(chunk);
      }
      clear(): void {
        const entry = mockTermInstances.get(this.instanceId);
        if (entry) {
          entry.cleared += 1;
        }
      }
      onData(listener: (data: string) => void) {
        this.dataListeners.push(listener);
        return { dispose: () => {} };
      }
      onResize(listener: (size: { cols: number; rows: number }) => void) {
        this.resizeListeners.push(listener);
        return { dispose: () => {} };
      }
      dispose(): void {
        const entry = mockTermInstances.get(this.instanceId);
        if (entry) {
          entry.disposed = true;
        }
      }
    },
  };
});

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class MockFitAddon {
    fit(): void {}
  },
}));

class MockResizeObserver {
  observe(): void {}
  disconnect(): void {}
}

globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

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

describe('TerminalWorkspace Phase 2 Multiplexer UI', () => {
  let dataListeners: Array<(e: TerminalDataEvent) => void> = [];
  let exitListeners: Array<(e: TerminalExitEvent) => void> = [];
  let statusListeners: Array<(e: TerminalStatusEvent) => void> = [];
  let createdSessions: TerminalSession[] = [];
  let killSpy: ReturnType<typeof vi.fn<(id: string) => Promise<{ ok: true; data: undefined }>>>;
  let renameSpy: ReturnType<
    typeof vi.fn<(req: { terminalId: string; title: string }) => Promise<{ ok: true; data: TerminalSession }>>
  >;

  beforeEach(() => {
    mockTermInstances.clear();
    nextTermInstanceId = 0;
    dataListeners = [];
    exitListeners = [];
    statusListeners = [];
    createdSessions = [];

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

    killSpy = vi.fn(async () => ({ ok: true as const, data: undefined }));
    renameSpy = vi.fn(async ({ terminalId, title }) => {
      const target = createdSessions.find((item) => item.id === terminalId)!;
      const updated = { ...target, title };
      createdSessions = createdSessions.map((item) => (item.id === terminalId ? updated : item));
      return { ok: true as const, data: updated };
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
          const index = createdSessions.length + 1;
          const session: TerminalSession = {
            id: crypto.randomUUID(),
            title: req.title ?? `Terminal ${index}`,
            cwd: req.cwd ?? basePreferences.defaultWorkingDirectory,
            shell: '/bin/zsh',
            pid: 2000 + index,
            cols: 80,
            rows: 24,
            status: 'running',
            exitCode: null,
            exitSignal: null,
            projectId: null,
            providerId: req.providerId ?? 'shell',
            accountProfileId: req.accountProfileId ?? null,
            conversationId: req.conversationId ?? null,
            createdAt: new Date().toISOString(),
            lastActiveAt: new Date().toISOString(),
          };
          createdSessions.push(session);
          return { ok: true as const, data: session };
        }),
        list: vi.fn(async () => ({ ok: true as const, data: [] })),
        rename: renameSpy,
        write: vi.fn(),
        resize: vi.fn(),
        kill: killSpy,
        onData: (listener) => {
          dataListeners.push(listener);
          return () => {
            dataListeners = dataListeners.filter((item) => item !== listener);
          };
        },
        onExit: (listener) => {
          exitListeners.push(listener);
          return () => {
            exitListeners = exitListeners.filter((item) => item !== listener);
          };
        },
        onStatus: (listener) => {
          statusListeners.push(listener);
          return () => {
            statusListeners = statusListeners.filter((item) => item !== listener);
          };
        },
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

  it('creates 4 tabs, preserves instances/output on tab switch, renames, clears, closes one without harming others, and shows crash status', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /New Terminal/ })).toBeInTheDocument();
    });

    const newButton = screen.getByRole('button', { name: /New Terminal/ });
    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(newButton);
      await waitFor(() => {
        expect(createdSessions).toHaveLength(i + 1);
      });
    }

    expect(mockTermInstances.size).toBe(4);

    // Emit distinct output to terminals 1 and 2
    act(() => {
      for (const listener of dataListeners) {
        listener({ terminalId: createdSessions[0]!.id, data: 'hello-term-1' });
        listener({ terminalId: createdSessions[1]!.id, data: 'hello-term-2' });
      }
    });

    // Switch to Terminal 1 and verify no xterm instance was disposed
    fireEvent.click(screen.getByRole('tab', { name: 'Terminal 1' }));
    expect(Array.from(mockTermInstances.values()).every((item) => !item.disposed)).toBe(true);
    expect(mockTermInstances.get(1)?.writes).toContain('hello-term-1');
    expect(mockTermInstances.get(2)?.writes).toContain('hello-term-2');

    // Rename Terminal 1
    fireEvent.click(screen.getByRole('button', { name: 'Rename Terminal 1' }));
    const renameInput = screen.getByLabelText('Rename terminal title');
    fireEvent.change(renameInput, { target: { value: 'Agent Shell' } });
    fireEvent.click(screen.getByLabelText('Confirm rename'));

    await waitFor(() => {
      expect(renameSpy).toHaveBeenCalledWith({
        terminalId: createdSessions[0]!.id,
        title: 'Agent Shell',
      });
    });

    // Clear active terminal
    fireEvent.click(screen.getByRole('button', { name: 'Clear Agent Shell' }));
    expect(mockTermInstances.get(1)?.cleared).toBe(1);

    // Close Terminal 2 without disposing Terminal 1, 3, or 4
    fireEvent.click(screen.getByLabelText('Close Terminal 2'));
    await waitFor(() => {
      expect(killSpy).toHaveBeenCalledWith(createdSessions[1]!.id);
    });
    expect(mockTermInstances.get(2)?.disposed).toBe(true);
    expect(mockTermInstances.get(1)?.disposed).toBe(false);
    expect(mockTermInstances.get(3)?.disposed).toBe(false);
    expect(mockTermInstances.get(4)?.disposed).toBe(false);

    // Simulate unexpected crash on Terminal 3
    act(() => {
      for (const listener of exitListeners) {
        listener({ terminalId: createdSessions[2]!.id, exitCode: 1, signal: 9 });
      }
    });
    await waitFor(() => {
      expect(
        screen.getByText(/Process terminated abnormally \(code 1, signal 9\)/),
      ).toBeInTheDocument();
    });
  });
});
