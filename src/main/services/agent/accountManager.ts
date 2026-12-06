import crypto from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type {
  AccountAvailability,
  AccountProfile,
  CreateAccountProfileInput,
  ProviderId,
  StorageRepository,
  UpdateAccountProfileInput,
} from '@shared/types';
import { AppLogger } from '../logging/logger';
import { JsonStorageRepository } from '../persistence/jsonRepository';

const accountProfileSchema = z.object({
  id: z.string(),
  providerId: z.string().min(1),
  label: z.string().min(1),
  identifierHint: z.string().nullable(),
  authMode: z.enum(['cli-managed', 'cli-profile-dir', 'env-var-ref', 'os-keychain-ref']),
  profilePath: z.string().nullable(),
  envVarKeyRef: z.string().nullable(),
  availability: z.enum(['unknown', 'available', 'unauthenticated', 'rate_limited', 'error']),
  availabilityDetail: z.string().nullable(),
  lastCheckedAt: z.string().nullable(),
  createdAt: z.string(),
});

const accountListSchema = z.array(accountProfileSchema);

/**
 * Manages independent AccountProfile records per provider without extracting,
 * decrypting, or centrally storing provider OAuth tokens.
 */
export class AccountManager {
  private readonly logger = new AppLogger('agent:accounts');
  private cached: AccountProfile[] | null = null;

  constructor(private readonly repository: StorageRepository<AccountProfile[]>) {}

  static createFromDirectory(storageDir: string): AccountManager {
    const filePath = path.join(storageDir, 'accounts.json');
    const repo = new JsonStorageRepository<AccountProfile[]>(
      filePath,
      accountListSchema,
      () => [],
    );
    return new AccountManager(repo);
  }

  async list(providerId?: ProviderId): Promise<AccountProfile[]> {
    if (!this.cached) {
      this.cached = await this.repository.load();
    }
    const filtered = providerId
      ? this.cached.filter((item) => item.providerId === providerId)
      : this.cached;
    return filtered.map((item) => ({ ...item }));
  }

  async getOrThrow(accountId: string): Promise<AccountProfile> {
    const all = await this.list();
    const found = all.find((item) => item.id === accountId);
    if (!found) {
      throw new Error(`Account profile not found: ${accountId}`);
    }
    return found;
  }

  async add(input: CreateAccountProfileInput): Promise<AccountProfile> {
    const label = input.label.trim();
    if (!label) {
      throw new Error('Account label cannot be empty.');
    }

    const current = await this.list();
    const profile: AccountProfile = {
      id: crypto.randomUUID(),
      providerId: input.providerId,
      label,
      identifierHint: input.identifierHint?.trim() || null,
      authMode: input.authMode ?? 'cli-managed',
      profilePath: input.profilePath?.trim() || null,
      envVarKeyRef: input.envVarKeyRef?.trim() || null,
      availability: 'unknown',
      availabilityDetail: null,
      lastCheckedAt: null,
      createdAt: new Date().toISOString(),
    };

    const next = [...current, profile];
    await this.saveAll(next);

    this.logger.info('Added account profile', {
      accountId: profile.id,
      providerId: profile.providerId,
      authMode: profile.authMode,
    });

    return { ...profile };
  }

  async update(input: UpdateAccountProfileInput): Promise<AccountProfile> {
    const current = await this.list();
    const existing = current.find((item) => item.id === input.id);
    if (!existing) {
      throw new Error(`Account profile not found: ${input.id}`);
    }

    const updated: AccountProfile = {
      ...existing,
      ...(input.label !== undefined ? { label: input.label.trim() || existing.label } : {}),
      ...(input.identifierHint !== undefined
        ? { identifierHint: input.identifierHint?.trim() || null }
        : {}),
      ...(input.profilePath !== undefined
        ? { profilePath: input.profilePath?.trim() || null }
        : {}),
      ...(input.envVarKeyRef !== undefined
        ? { envVarKeyRef: input.envVarKeyRef?.trim() || null }
        : {}),
    };

    await this.saveAll(current.map((item) => (item.id === input.id ? updated : item)));
    return { ...updated };
  }

  async remove(accountId: string): Promise<void> {
    const current = await this.list();
    const next = current.filter((item) => item.id !== accountId);
    await this.saveAll(next);
    this.logger.info('Removed account profile', { accountId });
  }

  async updateAvailability(
    accountId: string,
    availability: AccountAvailability,
    detail: string | null,
  ): Promise<AccountProfile> {
    const current = await this.list();
    const existing = current.find((item) => item.id === accountId);
    if (!existing) {
      throw new Error(`Account profile not found: ${accountId}`);
    }

    const updated: AccountProfile = {
      ...existing,
      availability,
      availabilityDetail: detail,
      lastCheckedAt: new Date().toISOString(),
    };

    await this.saveAll(current.map((item) => (item.id === accountId ? updated : item)));
    return { ...updated };
  }

  /**
   * Builds per-process environment overrides for CLIs that support isolated
   * XDG or CLI_HOME directories. Never mutates global process.env.
   */
  buildProcessEnvOverrides(account: AccountProfile | null): Record<string, string> {
    if (!account) {
      return {};
    }
    if (account.authMode === 'cli-profile-dir' && account.profilePath) {
      if (account.providerId === 'opencode') {
        return {
          XDG_DATA_HOME: path.join(account.profilePath, 'data'),
          XDG_CONFIG_HOME: path.join(account.profilePath, 'config'),
          XDG_STATE_HOME: path.join(account.profilePath, 'state'),
        };
      }
      if (account.providerId === 'gemini-cli') {
        return {
          GEMINI_CLI_HOME: account.profilePath,
        };
      }
    }
    return {};
  }

  private async saveAll(next: AccountProfile[]): Promise<void> {
    await this.repository.save(next);
    this.cached = next;
  }
}
