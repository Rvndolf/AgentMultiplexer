// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentMultiplexerApi,
  AppPreferences,
  CoordinatorStatusSnapshot,
  CoordinatorUsageSummary,
} from '@shared/types';
import { SettingsView } from '@renderer/features/settings/SettingsView';
import { useCoordinatorStore } from '@renderer/stores/useCoordinatorStore';

function makePreferences(): AppPreferences {
  return {
    theme: 'dark',
    defaultWorkingDirectory: '/tmp/workspace',
    terminal: {
      defaultShell: '/bin/zsh',
      fontSize: 13,
      fontFamily: 'monospace',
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
    coordinator: {
      providerId: 'anthropic',
      modelId: 'claude-sonnet-4-5',
      timeoutMs: 60000,
      maxRetries: 2,
    },
    orchestration: {
      maxConcurrency: 2,
      maxConcurrentWriteTasks: 1,
      defaultMaxRetries: 2,
      defaultTimeoutMs: 300000,
      requireApprovalBeforeRun: true,
      allowOpenCodeAutoApprove: false,
      autoResumeWorkflows: false,
    },
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeUnconfiguredStatus(encryptionAvailable = true): CoordinatorStatusSnapshot {
  return {
    credential: {
      providerId: 'anthropic',
      configured: false,
      persistenceMode: 'none',
      storageBackend: encryptionAvailable ? 'macos_keychain' : 'basic_text',
      encryptionAvailable,
      updatedAt: null,
      warning: encryptionAvailable
        ? null
        : 'Linux keyring is unavailable; persistent storage is disabled.',
    },
    availability: {
      providerId: 'anthropic',
      displayName: 'Anthropic',
      configured: false,
      available: false,
      checkedAt: '2026-01-01T00:00:00.000Z',
      modelId: 'claude-sonnet-4-5',
      detail: 'API key not configured.',
      errorCode: 'MISSING_CREDENTIALS',
    },
  };
}

function makeUsage(overrides: Partial<CoordinatorUsageSummary> = {}): CoordinatorUsageSummary {
  return {
    totalRequests: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalEstimatedCostUsd: null,
    errorCount: 0,
    rateLimitCount: 0,
    lastRequestAt: null,
    byModel: {},
    ...overrides,
  };
}

describe('Phase 4 Milestone 5.3 — Coordinator Settings & Credential UI', () => {
  beforeEach(() => {
    useCoordinatorStore.setState({
      status: null,
      usage: null,
      testResult: null,
      isLoadingStatus: false,
      isSavingKey: false,
      isRemovingKey: false,
      isTestingConnection: false,
      isLoadingUsage: false,
      isResettingUsage: false,
      error: null,
      notice: null,
    });
  });

  it('loads status & usage without testing network, saves/clears API key securely, tests connection, and removes key', async () => {
    const secret = 'sk-ant-api03-uisecret1234567890';
    const configuredStatus: CoordinatorStatusSnapshot = {
      credential: {
        providerId: 'anthropic',
        configured: true,
        persistenceMode: 'encrypted_disk',
        storageBackend: 'macos_keychain',
        encryptionAvailable: true,
        updatedAt: '2026-01-01T00:01:00.000Z',
        warning: null,
      },
      availability: {
        providerId: 'anthropic',
        displayName: 'Anthropic',
        configured: true,
        available: true,
        checkedAt: '2026-01-01T00:01:00.000Z',
        modelId: 'claude-sonnet-4-5',
        detail: 'Credentials present.',
      },
    };

    let currentStatus = makeUnconfiguredStatus(true);
    const getStatus = vi.fn(async () => ({ ok: true as const, data: currentStatus }));
    const setApiKey = vi.fn(async () => {
      currentStatus = configuredStatus;
      return { ok: true as const, data: configuredStatus };
    });
    const removeApiKey = vi.fn(async () => {
      currentStatus = makeUnconfiguredStatus(true);
      return {
        ok: true as const,
        data: currentStatus,
      };
    });
    const testConnection = vi.fn(async () => ({
      ok: true as const,
      data: {
        providerId: 'anthropic',
        displayName: 'Anthropic',
        configured: true,
        available: true,
        checkedAt: '2026-01-01T00:02:00.000Z',
        modelId: 'claude-sonnet-4-5',
        detail: 'Anthropic API reachable.',
      },
    }));
    const getUsageSummary = vi.fn(async () => ({
      ok: true as const,
      data: makeUsage({
        totalRequests: 2,
        totalInputTokens: 1200,
        totalOutputTokens: 400,
        totalEstimatedCostUsd: null,
        byModel: {
          'claude-custom-unpriced': {
            requests: 2,
            inputTokens: 1200,
            outputTokens: 400,
            estimatedCostUsd: null,
          },
        },
      }),
    }));
    const resetUsage = vi.fn(async () => ({ ok: true as const, data: undefined }));

    window.agentMultiplexer = {
      app: { getInfo: vi.fn(), selectDirectory: vi.fn(), detectShells: vi.fn() },
      settings: { get: vi.fn(), update: vi.fn() },
      coordinator: {
        getStatus,
        setApiKey,
        removeApiKey,
        testConnection,
        getUsageSummary,
        resetUsage,
      },
    } as unknown as AgentMultiplexerApi;

    const onSave = vi.fn(async () => true);
    render(
      <SettingsView
        preferences={makePreferences()}
        isSaving={false}
        savedMessage={null}
        onSave={onSave}
        onBrowseDirectory={async () => null}
      />,
    );

    await waitFor(() => {
      expect(getStatus).toHaveBeenCalledTimes(1);
      expect(getUsageSummary).toHaveBeenCalledTimes(1);
    });
    expect(testConnection).not.toHaveBeenCalled();

    // Unpriced model cost must be reported honestly, never fabricated as $0.00
    expect(screen.getAllByText('Unavailable (unpriced model)').length).toBeGreaterThanOrEqual(1);

    const input = screen.getByLabelText('Anthropic API Key') as HTMLInputElement;
    expect(input.type).toBe('password');
    expect(input.autocomplete).toBe('off');
    fireEvent.change(input, { target: { value: secret } });
    fireEvent.click(screen.getByRole('button', { name: 'Save API Key' }));

    await waitFor(() => {
      expect(setApiKey).toHaveBeenCalledWith({
        providerId: 'anthropic',
        apiKey: secret,
        persistence: 'encrypted_disk',
      });
    });

    // Input cleared immediately and Zustand store never holds raw API key
    expect(input.value).toBe('');
    expect(JSON.stringify(useCoordinatorStore.getState())).not.toContain(secret);

    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));
    await waitFor(() => {
      expect(testConnection).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Connection verified')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Reset Usage' }));
    await waitFor(() => {
      expect(resetUsage).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove Saved Key' }));
    await waitFor(() => {
      expect(removeApiKey).toHaveBeenCalledTimes(1);
    });

    // Toggle autoResumeWorkflows and submit Preferences form
    const autoResumeCheckbox = screen.getByLabelText(
      /Auto-resume interrupted workflows on startup/i,
    ) as HTMLInputElement;
    expect(autoResumeCheckbox.checked).toBe(false);
    fireEvent.click(autoResumeCheckbox);
    fireEvent.click(screen.getByRole('button', { name: 'Save Preferences' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1);
    });
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        orchestration: expect.objectContaining({
          maxConcurrentWriteTasks: 1,
          autoResumeWorkflows: true,
        }),
      }),
    );
  });

  it('disables encrypted disk persistence and shows warning when OS encryption is unavailable', async () => {
    const secret = 'sk-ant-api03-sessiononly123456';
    const setApiKey = vi.fn(async () => ({
      ok: true as const,
      data: {
        ...makeUnconfiguredStatus(false),
        credential: {
          providerId: 'anthropic',
          configured: true,
          persistenceMode: 'session_memory' as const,
          storageBackend: 'basic_text',
          encryptionAvailable: false,
          updatedAt: '2026-01-01T00:01:00.000Z',
          warning: 'Linux keyring is unavailable; persistent storage is disabled.',
        },
      },
    }));

    window.agentMultiplexer = {
      app: { getInfo: vi.fn(), selectDirectory: vi.fn(), detectShells: vi.fn() },
      settings: { get: vi.fn(), update: vi.fn() },
      coordinator: {
        getStatus: vi.fn(async () => ({ ok: true as const, data: makeUnconfiguredStatus(false) })),
        setApiKey,
        removeApiKey: vi.fn(),
        testConnection: vi.fn(),
        getUsageSummary: vi.fn(async () => ({ ok: true as const, data: makeUsage() })),
        resetUsage: vi.fn(),
      },
    } as unknown as AgentMultiplexerApi;

    render(
      <SettingsView
        preferences={makePreferences()}
        isSaving={false}
        savedMessage={null}
        onSave={async () => true}
        onBrowseDirectory={async () => null}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText('Linux keyring is unavailable; persistent storage is disabled.'),
      ).toBeTruthy();
    });

    const encryptedRadio = screen.getByLabelText(/Encrypted local vault/i) as HTMLInputElement;
    const sessionRadio = screen.getByLabelText(/Session memory only/i) as HTMLInputElement;
    expect(encryptedRadio.disabled).toBe(true);
    expect(sessionRadio.checked).toBe(true);

    const input = screen.getByLabelText('Anthropic API Key') as HTMLInputElement;
    fireEvent.change(input, { target: { value: secret } });
    fireEvent.click(screen.getByRole('button', { name: 'Save API Key' }));

    await waitFor(() => {
      expect(setApiKey).toHaveBeenCalledWith({
        providerId: 'anthropic',
        apiKey: secret,
        persistence: 'session_memory',
      });
    });
  });
});
