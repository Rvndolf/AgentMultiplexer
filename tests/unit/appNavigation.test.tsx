// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentDockApi,
  AppInfo,
  AppPreferences,
  AppPreferencesPatch,
  IpcResult,
} from '@shared/types';
import { App } from '@renderer/App';
import { useAppStore } from '@renderer/stores/useAppStore';

const mockAppInfo: AppInfo = {
  name: 'AgentDock',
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

describe('AgentDock Phase 1 Shell & Settings', () => {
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

    const bridge: AgentDockApi = {
      app: {
        getInfo: vi.fn(async () => ({ ok: true as const, data: mockAppInfo })),
        selectDirectory: vi.fn(async () => ({ ok: true as const, data: '/Users/dev/new-dir' })),
      },
      settings: {
        get: vi.fn(async () => ({ ok: true as const, data: basePreferences })),
        update: updateSpy,
      },
    };

    window.agentDock = bridge;
  });

  it('renders all six navigation sections and switches views cleanly', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Active Terminals')).toBeInTheDocument();
    });

    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    for (const label of ['Overview', 'Terminals', 'Agents', 'Tasks', 'Projects', 'Settings']) {
      expect(within(nav).getByRole('button', { name: new RegExp(`^${label}`) })).toBeInTheDocument();
    }

    fireEvent.click(within(nav).getByRole('button', { name: /^Terminals/ }));
    expect(screen.getByText('Terminal Multiplexer')).toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: /^Settings/ }));
    expect(screen.getByLabelText('Default Working Directory')).toHaveValue('/Users/dev/workspace');
  });

  it('persists updated settings through the preload bridge', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Active Terminals')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Settings/ }));

    const cliInput = screen.getByLabelText('Antigravity CLI Executable');
    fireEvent.change(cliInput, { target: { value: '/opt/homebrew/bin/agy' } });

    fireEvent.click(screen.getByRole('button', { name: /Save Preferences/ }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByText('Preferences saved locally.')).toBeInTheDocument();
  });
});
