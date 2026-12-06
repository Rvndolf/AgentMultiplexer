import type {
  AccountProfile,
  DiscoveredNativeConversation,
  ProviderCapabilities,
  ProviderInfo,
} from '@shared/types';
import { resolveExecutable, runCliProbe } from '../../platform/executableResolver';
import {
  extractVersionString,
  type ProviderAdapter,
  type ProviderAvailabilityResult,
  type ProviderBuildLaunchInput,
  type ProviderLaunchSpec,
} from './providerAdapter';

const OPENCODE_CAPABILITIES: ProviderCapabilities = {
  supportsInteractivePty: true,
  supportsHeadlessJson: true,
  supportsAcp: true,
  supportsAccountProfiles: true,
  supportsAuthLoginCommand: true,
  supportsConversationDiscovery: true,
  supportsNativeResume: true,
  supportsCrossAccountResume: 'unknown',
  supportsMcpConfig: true,
  supportsModelSelection: true,
  supportsAvailabilityReporting: false,
};

export function parseOpenCodeSessionListJson(raw: string): DiscoveredNativeConversation[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const items = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { sessions?: unknown[] }).sessions)
        ? (parsed as { sessions: unknown[] }).sessions
        : [];

    const sessions: DiscoveredNativeConversation[] = [];
    for (const entry of items) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const record = entry as Record<string, unknown>;
      const id = typeof record.id === 'string' ? record.id : null;
      if (!id) {
        continue;
      }
      sessions.push({
        nativeConversationId: id,
        providerId: 'opencode',
        title: typeof record.title === 'string' && record.title.trim() ? record.title : id,
        workingDirectory:
          typeof record.directory === 'string'
            ? record.directory
            : typeof record.cwd === 'string'
              ? record.cwd
              : null,
        updatedAt:
          typeof record.updatedAt === 'string'
            ? record.updatedAt
            : typeof record.updated_at === 'string'
              ? record.updated_at
              : null,
        accountIdHint: null,
        source: 'cli-list',
      });
    }
    return sessions;
  } catch {
    return [];
  }
}

/**
 * OpenCode CLI provider adapter.
 * Verified against opencode v2.4.3 flags: --session, --prompt, `opencode auth login`,
 * `opencode session list --format json`, and XDG directory support.
 */
export class OpenCodeAdapter implements ProviderAdapter {
  readonly providerId = 'opencode' as const;
  readonly displayName = 'OpenCode';

  getCapabilities(): ProviderCapabilities {
    return { ...OPENCODE_CAPABILITIES };
  }

  async detectCli(customPath?: string): Promise<ProviderInfo> {
    const checkedAt = new Date().toISOString();
    const binaryName = customPath?.trim() || 'opencode';
    const executablePath = await resolveExecutable(binaryName);

    if (!executablePath) {
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        installed: false,
        version: null,
        executablePath: null,
        capabilities: this.getCapabilities(),
        checkedAt,
        errorMessage: `OpenCode CLI ("${binaryName}") was not found in PATH or standard install locations.`,
      };
    }

    const probe = await runCliProbe(executablePath, ['--version']);
    const version = extractVersionString(probe.stdout || probe.stderr);

    return {
      providerId: this.providerId,
      displayName: this.displayName,
      installed: true,
      version,
      executablePath,
      capabilities: this.getCapabilities(),
      checkedAt,
      ...(probe.ok ? {} : { errorMessage: probe.stderr || 'Version probe returned non-zero status.' }),
    };
  }

  async checkAccountStatus(
    _account: AccountProfile,
    envOverrides: Record<string, string>,
    customPath?: string,
  ): Promise<ProviderAvailabilityResult> {
    const info = await this.detectCli(customPath);
    if (!info.installed || !info.executablePath) {
      return { availability: 'error', detail: info.errorMessage ?? 'opencode CLI not installed.' };
    }

    const probe = await runCliProbe(
      info.executablePath,
      ['auth', 'list'],
      { env: { ...process.env, ...envOverrides } as Record<string, string> },
    );

    if (!probe.ok) {
      return { availability: 'unknown', detail: probe.stderr.trim() || 'Auth status unavailable.' };
    }

    const text = probe.stdout.trim();
    if (!text || text.toLowerCase().includes('no credentials') || text.toLowerCase().includes('0 ')) {
      return { availability: 'unauthenticated', detail: 'No OpenCode credentials configured for this profile.' };
    }

    return {
      availability: 'available',
      detail: 'OpenCode auth list succeeded.',
    };
  }

  async buildLoginSpec(
    workingDirectory: string,
    _account: AccountProfile,
    envOverrides: Record<string, string>,
    customPath?: string,
  ): Promise<ProviderLaunchSpec> {
    const info = await this.detectCli(customPath);
    if (!info.installed || !info.executablePath) {
      throw new Error(info.errorMessage ?? 'OpenCode CLI is not installed.');
    }

    return {
      executable: info.executablePath,
      args: ['auth', 'login'],
      envOverrides,
      cwd: workingDirectory,
    };
  }

  async buildLaunchSpec(input: ProviderBuildLaunchInput): Promise<ProviderLaunchSpec> {
    const info = await this.detectCli(input.customExecutablePath);
    if (!info.installed || !info.executablePath) {
      throw new Error(info.errorMessage ?? 'OpenCode CLI is not installed.');
    }

    const args: string[] = [];
    if (input.resumeNativeConversationId) {
      args.push('--session', input.resumeNativeConversationId);
    }
    if (input.initialPrompt) {
      args.push('--prompt', input.initialPrompt);
    }

    return {
      executable: info.executablePath,
      args,
      envOverrides: input.accountEnvOverrides,
      cwd: input.workingDirectory,
    };
  }

  async discoverConversations(scope: {
    workingDirectory?: string;
    account: AccountProfile | null;
    envOverrides: Record<string, string>;
    customPath?: string;
  }): Promise<DiscoveredNativeConversation[]> {
    const info = await this.detectCli(scope.customPath);
    if (!info.installed || !info.executablePath) {
      return [];
    }

    const probe = await runCliProbe(
      info.executablePath,
      ['session', 'list', '--format', 'json'],
      {
        cwd: scope.workingDirectory,
        env: { ...process.env, ...scope.envOverrides } as Record<string, string>,
      },
    );

    if (!probe.ok) {
      return [];
    }

    return parseOpenCodeSessionListJson(probe.stdout);
  }
}
