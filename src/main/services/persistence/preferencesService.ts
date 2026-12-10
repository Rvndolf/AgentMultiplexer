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

export const coordinatorPricingSchema = z
  .object({
    inputPerMillionUsd: z.number().nonnegative(),
    outputPerMillionUsd: z.number().nonnegative(),
  })
  .strict();

export const coordinatorPreferencesSchema = z
  .object({
    providerId: z.string().trim().min(1).max(64),
    modelId: z.string().trim().min(1).max(128),
    timeoutMs: z.number().int().min(5000).max(600000),
    maxRetries: z.number().int().min(0).max(5),
    pricingOverrides: z.record(z.string(), coordinatorPricingSchema).optional(),
  })
  .strict();

export const orchestrationPreferencesSchema = z
  .object({
    maxConcurrency: z.number().int().min(1).max(8),
    maxConcurrentWriteTasks: z.literal(1),
    defaultMaxRetries: z.number().int().min(0).max(5),
    defaultTimeoutMs: z.number().int().min(10000).max(1800000),
    requireApprovalBeforeRun: z.boolean(),
    allowOpenCodeAutoApprove: z.boolean(),
    autoResumeWorkflows: z.boolean().optional(),
  })
  .strict();

export const appPreferencesSchema = z.object({
  theme: z.literal('dark'),
  defaultWorkingDirectory: z.string().trim().min(1).max(1024),
  terminal: terminalPreferencesSchema,
  antigravityCliPath: z.string().trim().min(1).max(1024),
  playwrightMcp: playwrightMcpConfigSchema,
  sidebarCollapsed: z.boolean().optional().default(false),
  coordinator: coordinatorPreferencesSchema.optional(),
  orchestration: orchestrationPreferencesSchema.optional(),
  updatedAt: z.string(),
});

export const appPreferencesPatchSchema = z
  .object({
    defaultWorkingDirectory: z.string().trim().min(1).max(1024).optional(),
    terminal: terminalPreferencesSchema.partial().optional(),
    antigravityCliPath: z.string().trim().min(1).max(1024).optional(),
    playwrightMcp: playwrightMcpConfigSchema.partial().optional(),
    sidebarCollapsed: z.boolean().optional(),
    coordinator: coordinatorPreferencesSchema.optional(),
    orchestration: orchestrationPreferencesSchema.optional(),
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
      coordinator: {
        providerId: 'anthropic',
        modelId: 'claude-sonnet-4-5',
        timeoutMs: 60000,
        maxRetries: 2,
        ...current.coordinator,
        ...patch.coordinator,
      },
      orchestration: {
        maxConcurrency: 2,
        maxConcurrentWriteTasks: 1,
        defaultMaxRetries: 2,
        defaultTimeoutMs: 300000,
        requireApprovalBeforeRun: true,
        allowOpenCodeAutoApprove: false,
        autoResumeWorkflows: false,
        ...current.orchestration,
        ...patch.orchestration,
      },
      updatedAt: new Date().toISOString(),
    };

    await this.repository.save(next);
    this.cached = next;
    return next;
  }
}
