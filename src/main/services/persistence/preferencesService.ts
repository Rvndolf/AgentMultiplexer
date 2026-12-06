import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type {
  AppPreferences,
  AppPreferencesPatch,
  StorageRepository,
} from '@shared/types';
import { getDefaultShell } from '../../platform/shellDetector';
import { JsonStorageRepository } from './jsonRepository';

export const terminalPreferencesSchema = z.object({
  defaultShell: z.string().trim().min(1).max(256),
  fontSize: z.number().int().min(10).max(28),
  fontFamily: z.string().trim().min(1).max(256),
  scrollbackLines: z.number().int().min(500).max(50000),
  cursorBlink: z.boolean(),
});

export const playwrightMcpConfigSchema = z.object({
  enabled: z.boolean(),
  command: z.string().trim().min(1).max(256),
  args: z.array(z.string().max(512)).max(32),
  requireExplicitTaskPermission: z.boolean(),
  headless: z.boolean(),
});

export const appPreferencesSchema = z.object({
  theme: z.literal('dark'),
  defaultWorkingDirectory: z.string().trim().min(1).max(1024),
  terminal: terminalPreferencesSchema,
  antigravityCliPath: z.string().trim().min(1).max(1024),
  playwrightMcp: playwrightMcpConfigSchema,
  sidebarCollapsed: z.boolean().optional().default(false),
  updatedAt: z.string(),
});

export const appPreferencesPatchSchema = z
  .object({
    defaultWorkingDirectory: z.string().trim().min(1).max(1024).optional(),
    terminal: terminalPreferencesSchema.partial().optional(),
    antigravityCliPath: z.string().trim().min(1).max(1024).optional(),
    playwrightMcp: playwrightMcpConfigSchema.partial().optional(),
    sidebarCollapsed: z.boolean().optional(),
  })
  .strict();

export function createDefaultPreferences(): AppPreferences {
  const defaultShell = getDefaultShell();

  return {
    theme: 'dark',
    defaultWorkingDirectory: os.homedir(),
    terminal: {
      defaultShell,
      fontSize: 13,
      fontFamily: 'JetBrains Mono, Menlo, Monaco, monospace',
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
    updatedAt: new Date().toISOString(),
  };
}

export class PreferencesService {
  private cached: AppPreferences | null = null;

  constructor(private readonly repository: StorageRepository<AppPreferences>) {}

  static createFromDirectory(storageDir: string): PreferencesService {
    const filePath = path.join(storageDir, 'preferences.json');
    const repo = new JsonStorageRepository<AppPreferences>(
      filePath,
      appPreferencesSchema,
      createDefaultPreferences,
    );
    return new PreferencesService(repo);
  }

  async get(): Promise<AppPreferences> {
    if (!this.cached) {
      this.cached = await this.repository.load();
    }
    return this.cached;
  }

  async update(patchInput: AppPreferencesPatch): Promise<AppPreferences> {
    const patch = appPreferencesPatchSchema.parse(patchInput);
    const current = await this.get();

    const next: AppPreferences = {
      theme: 'dark',
      defaultWorkingDirectory:
        patch.defaultWorkingDirectory ?? current.defaultWorkingDirectory,
      terminal: {
        ...current.terminal,
        ...patch.terminal,
      },
      antigravityCliPath: patch.antigravityCliPath ?? current.antigravityCliPath,
      playwrightMcp: {
        ...current.playwrightMcp,
        ...patch.playwrightMcp,
      },
      sidebarCollapsed: patch.sidebarCollapsed ?? current.sidebarCollapsed ?? false,
      updatedAt: new Date().toISOString(),
    };

    await this.repository.save(next);
    this.cached = next;
    return next;
  }
}
