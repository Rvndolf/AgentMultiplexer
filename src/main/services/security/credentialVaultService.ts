import fs from 'node:fs/promises';
import path from 'node:path';
import { safeStorage } from 'electron';
import { z } from 'zod';
import type {
  CoordinatorCredentialStatus,
  CoordinatorProviderId,
  CredentialPersistenceMode,
} from '@shared/types';
import { AppLogger } from '../logging/logger';

export interface SafeStorageAdapter {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ shouldReEncrypt: boolean; result: string }>;
  getSelectedStorageBackend?: () => string;
}

const DEFAULT_SAFE_STORAGE_ADAPTER: SafeStorageAdapter = {
  isAsyncEncryptionAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
  encryptStringAsync: (plainText) => safeStorage.encryptStringAsync(plainText),
  decryptStringAsync: (encrypted) => safeStorage.decryptStringAsync(encrypted),
  getSelectedStorageBackend: () =>
    process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : process.platform,
};

const encryptedEntrySchema = z
  .object({
    ciphertextBase64: z.string().min(1),
    updatedAt: z.string(),
  })
  .strict();

const encryptedVaultFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    entries: z.record(z.string(), encryptedEntrySchema),
  })
  .strict();

type EncryptedVaultFile = z.infer<typeof encryptedVaultFileSchema>;

export class CredentialStorageUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CredentialStorageUnavailableError';
  }
}

export interface ResolvedCredential {
  value: string;
  source: Exclude<CredentialPersistenceMode, 'none'>;
}

/**
 * Main-process-only credential vault backed by Electron safeStorage async APIs.
 * Never writes plaintext secrets to disk and never exposes raw credentials in status DTOs.
 */
export class CredentialVaultService {
  private readonly logger = new AppLogger('security:vault');
  private readonly sessionSecrets = new Map<string, { value: string; updatedAt: string }>();

  constructor(
    private readonly vaultFilePath: string,
    private readonly storage: SafeStorageAdapter = DEFAULT_SAFE_STORAGE_ADAPTER,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  static createFromDirectory(storageDir: string): CredentialVaultService {
    return new CredentialVaultService(path.join(storageDir, 'credentials.enc.json'));
  }

  private getBackendLabel(): string {
    if (this.storage.getSelectedStorageBackend) {
      return this.storage.getSelectedStorageBackend();
    }
    if (this.platform === 'darwin') {
      return 'macos_keychain';
    }
    if (this.platform === 'win32') {
      return 'windows_dpapi';
    }
    return 'linux_keyring';
  }

  async isPersistentEncryptionAvailable(): Promise<{
    available: boolean;
    backend: string;
    warning: string | null;
  }> {
    const backend = this.getBackendLabel();
    let asyncAvailable = false;
    try {
      asyncAvailable = await this.storage.isAsyncEncryptionAvailable();
    } catch {
      asyncAvailable = false;
    }

    if (!asyncAvailable) {
      return {
        available: false,
        backend,
        warning:
          'OS-backed credential encryption is unavailable. Persistent storage is disabled; use session-only memory or an environment variable.',
      };
    }

    if (this.platform === 'linux' && (backend === 'basic_text' || backend === 'unknown')) {
      return {
        available: false,
        backend,
        warning:
          'Linux keyring (libsecret/KWallet) is unavailable; basic_text storage is refused to prevent plaintext disk storage.',
      };
    }

    return { available: true, backend, warning: null };
  }

  async setPersistentSecret(keyId: string, rawSecret: string): Promise<void> {
    const secret = rawSecret.trim();
    if (!secret) {
      throw new Error('Credential value cannot be empty.');
    }

    const encStatus = await this.isPersistentEncryptionAvailable();
    if (!encStatus.available) {
      throw new CredentialStorageUnavailableError(
        encStatus.warning ??
          'OS-backed encrypted credential storage is unavailable on this machine.',
      );
    }

    const encrypted = await this.storage.encryptStringAsync(secret);
    const fileData = await this.loadVaultFile();
    fileData.entries[keyId] = {
      ciphertextBase64: encrypted.toString('base64'),
      updatedAt: new Date().toISOString(),
    };
    await this.saveVaultFile(fileData);
    this.sessionSecrets.delete(keyId);
    this.logger.info('Stored encrypted coordinator credential', {
      keyId,
      backend: encStatus.backend,
    });
  }

  setSessionSecret(keyId: string, rawSecret: string): void {
    const secret = rawSecret.trim();
    if (!secret) {
      throw new Error('Credential value cannot be empty.');
    }
    this.sessionSecrets.set(keyId, {
      value: secret,
      updatedAt: new Date().toISOString(),
    });
    this.logger.info('Stored in-memory session-only credential', { keyId });
  }

  async clearSecret(keyId: string): Promise<void> {
    this.sessionSecrets.delete(keyId);
    const fileData = await this.loadVaultFile();
    if (keyId in fileData.entries) {
      delete fileData.entries[keyId];
      await this.saveVaultFile(fileData);
    }
    this.logger.info('Cleared coordinator credential', { keyId });
  }

  async resolveSecret(
    keyId: string,
    options: { envVarName?: string } = {},
  ): Promise<ResolvedCredential | null> {
    const fileData = await this.loadVaultFile();
    const persisted = fileData.entries[keyId];

    if (persisted) {
      const encStatus = await this.isPersistentEncryptionAvailable();
      if (encStatus.available) {
        try {
          const decrypted = await this.storage.decryptStringAsync(
            Buffer.from(persisted.ciphertextBase64, 'base64'),
          );
          if (decrypted.shouldReEncrypt) {
            const reEncrypted = await this.storage.encryptStringAsync(decrypted.result);
            fileData.entries[keyId] = {
              ciphertextBase64: reEncrypted.toString('base64'),
              updatedAt: new Date().toISOString(),
            };
            await this.saveVaultFile(fileData);
          }
          return { value: decrypted.result, source: 'encrypted_disk' };
        } catch (error) {
          this.logger.warn('Failed to decrypt persisted credential', {
            keyId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    const sessionEntry = this.sessionSecrets.get(keyId);
    if (sessionEntry) {
      return { value: sessionEntry.value, source: 'session_memory' };
    }

    if (options.envVarName) {
      const envVal = this.env[options.envVarName]?.trim();
      if (envVal) {
        return { value: envVal, source: 'env_var' };
      }
    }

    return null;
  }

  async getStatus(
    keyId: string,
    options: { providerId: CoordinatorProviderId; envVarName?: string },
  ): Promise<CoordinatorCredentialStatus> {
    const encStatus = await this.isPersistentEncryptionAvailable();
    const fileData = await this.loadVaultFile();
    const persisted = fileData.entries[keyId];
    const sessionEntry = this.sessionSecrets.get(keyId);
    const hasEnv = Boolean(options.envVarName && this.env[options.envVarName]?.trim());

    let persistenceMode: CredentialPersistenceMode = 'none';
    let updatedAt: string | null = null;
    let configured = false;

    if (persisted && encStatus.available) {
      persistenceMode = 'encrypted_disk';
      updatedAt = persisted.updatedAt;
      configured = true;
    } else if (sessionEntry) {
      persistenceMode = 'session_memory';
      updatedAt = sessionEntry.updatedAt;
      configured = true;
    } else if (hasEnv) {
      persistenceMode = 'env_var';
      configured = true;
    }

    return {
      providerId: options.providerId,
      configured,
      persistenceMode,
      storageBackend: encStatus.backend,
      encryptionAvailable: encStatus.available,
      updatedAt,
      warning: encStatus.warning,
    };
  }

  dispose(): void {
    this.sessionSecrets.clear();
  }

  private async loadVaultFile(): Promise<EncryptedVaultFile> {
    try {
      const raw = await fs.readFile(this.vaultFilePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      const validated = encryptedVaultFileSchema.safeParse(parsed);
      if (validated.success) {
        return validated.data;
      }
    } catch {
      // Missing or unreadable vault initializes empty structure.
    }
    return { schemaVersion: 1, entries: {} };
  }

  private async saveVaultFile(data: EncryptedVaultFile): Promise<void> {
    const validated = encryptedVaultFileSchema.parse(data);
    const dir = path.dirname(this.vaultFilePath);
    await fs.mkdir(dir, { recursive: true });
    const tempPath = `${this.vaultFilePath}.${process.pid}.${Date.now()}.tmp`;
    const serialized = `${JSON.stringify(validated, null, 2)}\n`;
    await fs.writeFile(tempPath, serialized, {
      encoding: 'utf8',
      ...(this.platform !== 'win32' ? { mode: 0o600 } : {}),
    });
    await fs.rename(tempPath, this.vaultFilePath);
  }
}
