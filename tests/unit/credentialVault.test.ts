import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { redactSensitiveData, scrubSensitiveStrings } from '@main/services/logging/logger';
import type { CoordinatorProvider } from '@main/services/coordinator/coordinatorProvider';
import { CoordinatorProviderRegistry } from '@main/services/coordinator/coordinatorProviderRegistry';
import {
  CredentialStorageUnavailableError,
  CredentialVaultService,
  type SafeStorageAdapter,
} from '@main/services/security/credentialVaultService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-vault-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

function makeMockSafeStorage(options: {
  available?: boolean;
  shouldReEncrypt?: boolean;
  backend?: string;
} = {}): SafeStorageAdapter {
  const available = options.available ?? true;
  return {
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (plainText) =>
      Buffer.from(`enc::${Buffer.from(plainText, 'utf8').toString('base64')}`, 'utf8'),
    decryptStringAsync: async (encrypted) => {
      const text = encrypted.toString('utf8');
      const b64 = text.replace(/^enc::/, '');
      return {
        shouldReEncrypt: options.shouldReEncrypt ?? false,
        result: Buffer.from(b64, 'base64').toString('utf8'),
      };
    },
    ...(options.backend ? { getSelectedStorageBackend: () => options.backend! } : {}),
  };
}

describe('CredentialVaultService, Secret Scrubbing & CoordinatorProviderRegistry', () => {
  it('encrypts/decrypts credentials via async safeStorage without exposing raw keys on disk or status DTOs', async () => {
    const dir = await makeTempDir();
    const vaultPath = path.join(dir, 'credentials.enc.json');
    const storage = makeMockSafeStorage({ available: true, backend: 'macos_keychain' });

    const vault1 = new CredentialVaultService(vaultPath, storage, 'darwin', {});
    const fakeKey = 'sk-ant-api03-testsecretvalue123456';
    await vault1.setPersistentSecret('coordinator:anthropic:apiKey', fakeKey);

    // Disk file must NOT contain plaintext secret
    const rawDisk = await fs.readFile(vaultPath, 'utf8');
    expect(rawDisk).not.toContain(fakeKey);
    expect(rawDisk).toContain('ciphertextBase64');

    // Status DTO must never expose raw secret
    const status = await vault1.getStatus('coordinator:anthropic:apiKey', {
      providerId: 'anthropic',
      envVarName: 'ANTHROPIC_API_KEY',
    });
    expect(status).toMatchObject({
      providerId: 'anthropic',
      configured: true,
      persistenceMode: 'encrypted_disk',
      encryptionAvailable: true,
    });
    expect(JSON.stringify(status)).not.toContain(fakeKey);

    // Reload in fresh instance
    const vault2 = new CredentialVaultService(vaultPath, storage, 'darwin', {});
    const resolved = await vault2.resolveSecret('coordinator:anthropic:apiKey', {
      envVarName: 'ANTHROPIC_API_KEY',
    });
    expect(resolved).toEqual({ value: fakeKey, source: 'encrypted_disk' });
  });

  it('handles shouldReEncrypt=true transparently', async () => {
    const dir = await makeTempDir();
    const vaultPath = path.join(dir, 'credentials.enc.json');
    const vault = new CredentialVaultService(
      vaultPath,
      makeMockSafeStorage({ available: true, shouldReEncrypt: true }),
      'darwin',
      {},
    );
    await vault.setPersistentSecret('coordinator:anthropic:apiKey', 'sk-ant-api03-rotate123456');
    const resolved = await vault.resolveSecret('coordinator:anthropic:apiKey');
    expect(resolved?.value).toBe('sk-ant-api03-rotate123456');
  });

  it('refuses plaintext disk storage when safeStorage is unavailable or Linux basic_text, supporting session-only & env fallback', async () => {
    const dir = await makeTempDir();
    const vaultPath = path.join(dir, 'credentials.enc.json');

    const unavailableVault = new CredentialVaultService(
      vaultPath,
      makeMockSafeStorage({ available: false, backend: 'unknown' }),
      'linux',
      {},
    );
    await expect(
      unavailableVault.setPersistentSecret('coordinator:anthropic:apiKey', 'sk-ant-api03-secret999'),
    ).rejects.toThrow(CredentialStorageUnavailableError);

    // Confirm no file was created on disk
    await expect(fs.stat(vaultPath)).rejects.toThrow();

    // Linux basic_text must also be refused
    const basicTextVault = new CredentialVaultService(
      vaultPath,
      makeMockSafeStorage({ available: true, backend: 'basic_text' }),
      'linux',
      {},
    );
    await expect(
      basicTextVault.setPersistentSecret('coordinator:anthropic:apiKey', 'sk-ant-api03-secret999'),
    ).rejects.toThrow(CredentialStorageUnavailableError);

    // Session-only in-memory storage works without disk writes
    unavailableVault.setSessionSecret('coordinator:anthropic:apiKey', 'sk-ant-api03-session999');
    expect(await unavailableVault.resolveSecret('coordinator:anthropic:apiKey')).toEqual({
      value: 'sk-ant-api03-session999',
      source: 'session_memory',
    });
    expect(
      (
        await unavailableVault.getStatus('coordinator:anthropic:apiKey', {
          providerId: 'anthropic',
        })
      ).persistenceMode,
    ).toBe('session_memory');

    await unavailableVault.clearSecret('coordinator:anthropic:apiKey');
    expect(await unavailableVault.resolveSecret('coordinator:anthropic:apiKey')).toBeNull();

    // Env var fallback works when configured
    const envVault = new CredentialVaultService(
      vaultPath,
      makeMockSafeStorage({ available: false }),
      'linux',
      { ANTHROPIC_API_KEY: 'sk-ant-api03-envvar999' },
    );
    expect(
      await envVault.resolveSecret('coordinator:anthropic:apiKey', {
        envVarName: 'ANTHROPIC_API_KEY',
      }),
    ).toEqual({ value: 'sk-ant-api03-envvar999', source: 'env_var' });
  });

  it('scrubs inline API keys from strings and nested logger objects', () => {
    const raw = 'Request failed with key sk-ant-api03-abcdefgh12345678 and Bearer tok_1234567890abcdef';
    const scrubbed = scrubSensitiveStrings(raw);
    expect(scrubbed).not.toContain('sk-ant-api03-abcdefgh12345678');
    expect(scrubbed).not.toContain('tok_1234567890abcdef');

    const redacted = redactSensitiveData({
      apiKey: 'secret',
      nested: { message: 'Header sk-ant-api03-abcdefgh12345678 rejected' },
    }) as { apiKey: string; nested: { message: string } };
    expect(redacted.apiKey).toBe('[REDACTED]');
    expect(redacted.nested.message).not.toContain('sk-ant-api03-abcdefgh12345678');
  });

  it('resolves registered coordinator providers and rejects unknown providers cleanly', async () => {
    const mockProvider: CoordinatorProvider = {
      id: 'anthropic',
      displayName: 'Anthropic',
      checkAvailability: async () => ({
        providerId: 'anthropic',
        displayName: 'Anthropic',
        configured: true,
        available: true,
        checkedAt: new Date().toISOString(),
        modelId: 'claude-sonnet-4-5',
        detail: 'Ready',
      }),
      generatePlan: async () => {
        throw new Error('unused');
      },
      evaluateResult: async () => {
        throw new Error('unused');
      },
    };

    const registry = new CoordinatorProviderRegistry([mockProvider]);
    expect(registry.get('anthropic')).toBe(mockProvider);
    expect(registry.get('unknown')).toBeNull();
    expect(() => registry.getOrThrow('unknown')).toThrow(/Unsupported or unregistered/);
    const avail = await registry.checkAllAvailability();
    expect(avail).toHaveLength(1);
    expect(avail[0]?.providerId).toBe('anthropic');
  });
});
