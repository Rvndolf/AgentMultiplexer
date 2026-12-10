import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type { IpcResult } from '@shared/types';

type IpcHandlerFn = (event: unknown, ...args: unknown[]) => Promise<IpcResult<unknown>>;

const { registeredHandlers } = vi.hoisted(() => ({
  registeredHandlers: new Map<string, IpcHandlerFn>(),
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: IpcHandlerFn) => {
      registeredHandlers.set(channel, handler);
    }),
  },
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: vi.fn(async (s: string) => Buffer.from(`enc:${s}`, 'utf8')),
    decryptStringAsync: vi.fn(async (buf: Buffer) => ({
      shouldReEncrypt: false,
      result: buf.toString('utf8').replace(/^enc:/, ''),
    })),
    getSelectedStorageBackend: vi.fn(() => 'macos_keychain'),
  },
}));

import { registerCoordinatorHandlers } from '@main/ipc/coordinatorHandlers';
import {
  AnthropicCoordinator,
  type AnthropicClientLike,
} from '@main/services/coordinator/anthropicCoordinator';
import { CoordinatorProviderRegistry } from '@main/services/coordinator/coordinatorProviderRegistry';
import { CoordinatorUsageService } from '@main/services/coordinator/coordinatorUsageService';
import { PreferencesService } from '@main/services/persistence/preferencesService';
import {
  CredentialVaultService,
  type SafeStorageAdapter,
} from '@main/services/security/credentialVaultService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-coord-ipc-'));
  tempDirs.push(dir);
  return dir;
}

function createFakeSafeStorage(available = true): SafeStorageAdapter {
  return {
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (plainText) => Buffer.from(`enc:${plainText}`, 'utf8'),
    decryptStringAsync: async (encrypted) => ({
      shouldReEncrypt: false,
      result: encrypted.toString('utf8').replace(/^enc:/, ''),
    }),
    getSelectedStorageBackend: () => (available ? 'macos_keychain' : 'basic_text'),
  };
}

describe('Phase 4 Milestone 5.2 — Coordinator IPC Handlers', () => {
  beforeEach(() => {
    registeredHandlers.clear();
  });

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function setup(options: { encryptionAvailable?: boolean; modelsListImpl?: () => Promise<unknown> } = {}) {
    const dir = await makeTempDir();
    const preferencesService = PreferencesService.createFromDirectory(dir);
    const usageService = CoordinatorUsageService.createFromDirectory(dir);
    const credentialVault = new CredentialVaultService(
      path.join(dir, 'credentials.enc.json'),
      createFakeSafeStorage(options.encryptionAvailable ?? true),
      'darwin',
      {},
    );
    const modelsListSpy = vi.fn(options.modelsListImpl ?? (async () => ({ data: [] })));
    const client: AnthropicClientLike = {
      models: { list: modelsListSpy },
      messages: { create: vi.fn() },
    };
    const anthropic = new AnthropicCoordinator({
      credentialVault,
      preferencesService,
      usageService,
      createClient: () => client,
    });
    const coordinatorRegistry = new CoordinatorProviderRegistry([anthropic]);

    registerCoordinatorHandlers({
      coordinatorRegistry,
      credentialVault,
      usageService,
      preferencesService,
    });

    const invoke = async <T>(channel: string, payload?: unknown): Promise<IpcResult<T>> => {
      const handler = registeredHandlers.get(channel);
      if (!handler) {
        throw new Error(`No handler registered for ${channel}`);
      }
      return (await handler({}, payload)) as IpcResult<T>;
    };

    return { invoke, modelsListSpy, usageService, credentialVault };
  }

  it('rejects strict/invalid payloads and never triggers network in get-status', async () => {
    const { invoke, modelsListSpy } = await setup();

    const badSet = await invoke(IPC_CHANNELS.COORDINATOR_SET_API_KEY, {
      apiKey: '   ',
      persistence: 'encrypted_disk',
    });
    expect(badSet.ok).toBe(false);
    if (!badSet.ok) {
      expect(badSet.error.code).toBe('INVALID_IPC_PAYLOAD');
    }

    const extraField = await invoke(IPC_CHANNELS.COORDINATOR_SET_API_KEY, {
      apiKey: 'sk-ant-api03-valid1234567890',
      persistence: 'session_memory',
      extraSneakyField: true,
    });
    expect(extraField.ok).toBe(false);
    if (!extraField.ok) {
      expect(extraField.error.code).toBe('INVALID_IPC_PAYLOAD');
    }

    const status = await invoke<{
      credential: { configured: boolean; persistenceMode: string };
      availability: { configured: boolean; available: boolean };
    }>(IPC_CHANNELS.COORDINATOR_GET_STATUS);
    expect(status.ok).toBe(true);
    if (status.ok) {
      expect(status.data.credential.configured).toBe(false);
      expect(status.data.availability.configured).toBe(false);
    }
    expect(modelsListSpy).not.toHaveBeenCalled();
  });

  it('stores encrypted/session API keys without exposing them, tests connection, scrubs errors, and manages usage', async () => {
    const secret = 'sk-ant-api03-testsecret987654321';
    const { invoke, modelsListSpy, usageService } = await setup();

    const setRes = await invoke<{
      credential: { configured: boolean; persistenceMode: string };
      availability: { configured: boolean; available: boolean };
    }>(IPC_CHANNELS.COORDINATOR_SET_API_KEY, {
      apiKey: secret,
      persistence: 'encrypted_disk',
    });
    expect(setRes.ok).toBe(true);
    expect(JSON.stringify(setRes)).not.toContain(secret);
    if (setRes.ok) {
      expect(setRes.data.credential.configured).toBe(true);
      expect(setRes.data.credential.persistenceMode).toBe('encrypted_disk');
    }

    const testRes = await invoke<{ available: boolean; detail: string }>(
      IPC_CHANNELS.COORDINATOR_TEST_CONNECTION,
    );
    expect(testRes.ok).toBe(true);
    expect(modelsListSpy).toHaveBeenCalledTimes(1);
    if (testRes.ok) {
      expect(testRes.data.available).toBe(true);
    }

    // Usage summary and reset
    await usageService.recordUsage({
      id: 'u1',
      providerId: 'anthropic',
      modelId: 'claude-sonnet-4-5',
      operation: 'plan',
      inputTokens: 100,
      outputTokens: 50,
      estimatedCostUsd: 0.001,
      durationMs: 120,
      success: true,
      timestamp: new Date().toISOString(),
    });

    const usageRes = await invoke<{ totalRequests: number; totalInputTokens: number }>(
      IPC_CHANNELS.COORDINATOR_GET_USAGE_SUMMARY,
      'anthropic',
    );
    expect(usageRes.ok).toBe(true);
    if (usageRes.ok) {
      expect(usageRes.data.totalRequests).toBe(2);
      expect(usageRes.data.totalInputTokens).toBe(100);
    }

    const resetRes = await invoke<void>(IPC_CHANNELS.COORDINATOR_RESET_USAGE);
    expect(resetRes.ok).toBe(true);

    const afterReset = await invoke<{ totalRequests: number }>(
      IPC_CHANNELS.COORDINATOR_GET_USAGE_SUMMARY,
    );
    expect(afterReset.ok).toBe(true);
    if (afterReset.ok) {
      expect(afterReset.data.totalRequests).toBe(0);
    }

    const removeRes = await invoke<{
      credential: { configured: boolean; persistenceMode: string };
    }>(IPC_CHANNELS.COORDINATOR_REMOVE_API_KEY);
    expect(removeRes.ok).toBe(true);
    if (removeRes.ok) {
      expect(removeRes.data.credential.configured).toBe(false);
      expect(removeRes.data.credential.persistenceMode).toBe('none');
    }
  });

  it('maps STORAGE_UNAVAILABLE and scrubs secrets from IPC error messages', async () => {
    const secret = 'sk-ant-api03-leakederr1234567890';
    const { invoke } = await setup({
      encryptionAvailable: false,
      modelsListImpl: async () => {
        throw new Error(`401 invalid key ${secret}`);
      },
    });

    const diskFail = await invoke(IPC_CHANNELS.COORDINATOR_SET_API_KEY, {
      apiKey: secret,
      persistence: 'encrypted_disk',
    });
    expect(diskFail.ok).toBe(false);
    if (!diskFail.ok) {
      expect(diskFail.error.code).toBe('STORAGE_UNAVAILABLE');
      expect(diskFail.error.message).not.toContain(secret);
    }

    // Session fallback succeeds
    const sessionOk = await invoke(IPC_CHANNELS.COORDINATOR_SET_API_KEY, {
      apiKey: secret,
      persistence: 'session_memory',
    });
    expect(sessionOk.ok).toBe(true);

    const testFail = await invoke<{ available: boolean; errorCode?: string; detail: string }>(
      IPC_CHANNELS.COORDINATOR_TEST_CONNECTION,
    );
    expect(testFail.ok).toBe(true);
    if (testFail.ok) {
      expect(testFail.data.available).toBe(false);
      expect(testFail.data.detail).not.toContain(secret);
    }
  });
});
