import type {
  AccountProfile,
  DiscoveredNativeConversation,
  ProviderCapabilities,
  ProviderInfo,
} from '@shared/types';
import { resolveExecutable, runCliProbe } from '../../platform/executableResolver';
import {
  evaluateProviderLaunchEligibility,
  extractVersionString,
  stripAnsi,
  UnsupportedHeadlessExecutionError,
  type ProviderAccountStatusOptions,
  type ProviderAdapter,
  type ProviderAvailabilityResult,
  type ProviderBuildHeadlessInput,
  type ProviderBuildLaunchInput,
  type ProviderHeadlessSpec,
  type ProviderLaunchEligibilityDecision,
  type ProviderLaunchEligibilityInput,
  type ProviderLaunchSpec,
} from './providerAdapter';

const ANTIGRAVITY_CAPABILITIES: ProviderCapabilities = {
  supportsInteractivePty: true,
  supportsHeadlessJson: true,
  supportsAcp: true,
  supportsAccountProfiles: true,
  supportsAuthLoginCommand: true,
  supportsConversationDiscovery: true,
  supportsNativeResume: true,
  supportsCrossAccountResume: 'experimentally-observed',
  supportsMcpConfig: true,
  supportsModelSelection: true,
  supportsAvailabilityReporting: true,
  cliLaunchPolicy: {
    authRequirement: 'required',
    allowLaunchOnProbeFailure: false,
    allowLaunchOnUnknownAuth: true,
  },
  headlessExecution: {
    readOnly: true,
    write: false,
    accountIsolation: 'cli-default-only',
    notes:
      'Read-only headless execution uses --mode plan --sandbox (without --disable-slash-commands); write execution is disabled until non-interactive write permissions are independently verified.',
  },
};

export function parseAgyConversationsOutput(raw: string): DiscoveredNativeConversation[] {
  const lines = stripAnsi(raw)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const results: DiscoveredNativeConversation[] = [];
  const uuidPattern = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;

  for (const line of lines) {
    const match = uuidPattern.exec(line);
    if (!match) {
      continue;
    }
    const nativeId = match[1]!;
    const remainder = line.replace(nativeId, '').replace(/^[\s|:-]+/, '').trim();
    results.push({
      nativeConversationId: nativeId,
      providerId: 'antigravity',
      title: remainder || nativeId,
      workingDirectory: null,
      updatedAt: null,
      accountIdHint: null,
      source: 'cli-list',
    });
  }

  return results;
}

/**
 * Antigravity CLI (agy) provider adapter.
 * Verified against agy 1.5.25 flags: --conversation, --prompt-interactive,
 * `agy conversations list`, `agy usage --output-format json`, and `agy acp --login`.
 */
export class AntigravityAdapter implements ProviderAdapter {
  readonly providerId = 'antigravity' as const;
  readonly displayName = 'Antigravity';

  getCapabilities(): ProviderCapabilities {
    return { ...ANTIGRAVITY_CAPABILITIES };
  }

  async detectCli(customPath?: string): Promise<ProviderInfo> {
    const checkedAt = new Date().toISOString();
    const binaryName = customPath?.trim() || 'agy';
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
        errorMessage: `Antigravity CLI ("${binaryName}") was not found in PATH or standard install locations.`,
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

  private async resolveExecutableForOperation(
    customPath?: string,
    resolvedProviderInfo?: ProviderInfo,
  ): Promise<{ executablePath: string | null; errorMessage: string | null }> {
    if (resolvedProviderInfo) {
      if (resolvedProviderInfo.installed && resolvedProviderInfo.executablePath) {
        return { executablePath: resolvedProviderInfo.executablePath, errorMessage: null };
      }
      return {
        executablePath: null,
        errorMessage: resolvedProviderInfo.errorMessage ?? 'Antigravity CLI is not installed.',
      };
    }

    const binaryName = customPath?.trim() || 'agy';
    const executablePath = await resolveExecutable(binaryName);
    if (!executablePath) {
      return {
        executablePath: null,
        errorMessage: `Antigravity CLI ("${binaryName}") was not found in PATH or standard install locations.`,
      };
    }
    return { executablePath, errorMessage: null };
  }

  evaluateLaunchEligibility(
    input: ProviderLaunchEligibilityInput,
  ): ProviderLaunchEligibilityDecision {
    return evaluateProviderLaunchEligibility(this.getCapabilities(), input);
  }

  async checkAccountStatus(
    _account: AccountProfile,
    envOverrides: Record<string, string>,
    customPath?: string,
    options?: ProviderAccountStatusOptions,
  ): Promise<ProviderAvailabilityResult> {
    const resolved = await this.resolveExecutableForOperation(
      customPath,
      options?.resolvedProviderInfo,
    );
    if (!resolved.executablePath) {
      return {
        availability: 'error',
        authMethod: null,
        diagnosticWarning: null,
        detail: resolved.errorMessage ?? 'agy CLI not installed.',
      };
    }

    const probe = await runCliProbe(
      resolved.executablePath,
      ['usage', '--output-format', 'json'],
      { env: { ...process.env, ...envOverrides } as Record<string, string> },
    );

    const combined = `${probe.stdout}\n${probe.stderr}`.toLowerCase();
    if (!probe.ok) {
      if (combined.includes('login') || combined.includes('auth') || combined.includes('unauthenticated')) {
        return {
          availability: 'unauthenticated',
          authMethod: null,
          diagnosticWarning: null,
          detail: 'Antigravity authentication required. Run `agy acp --login`.',
        };
      }
      if (combined.includes('quota') || combined.includes('limit') || combined.includes('429')) {
        return {
          availability: 'rate_limited',
          authMethod: 'cli_managed',
          diagnosticWarning: null,
          detail: 'Antigravity quota/rate limit reported by CLI.',
        };
      }
      return {
        availability: 'error',
        authMethod: null,
        diagnosticWarning: null,
        detail: probe.stderr.trim() || `Antigravity status check failed (exit ${probe.exitCode}).`,
      };
    }

    return {
      availability: 'available',
      authMethod: 'cli_managed',
      diagnosticWarning: null,
      detail: 'Antigravity authentication verified.',
    };
  }

  async buildLoginSpec(
    workingDirectory: string,
    account: AccountProfile,
    envOverrides: Record<string, string>,
    customPath?: string,
  ): Promise<ProviderLaunchSpec> {
    const resolved = await this.resolveExecutableForOperation(customPath);
    if (!resolved.executablePath) {
      throw new Error(resolved.errorMessage ?? 'Antigravity CLI is not installed.');
    }

    // Supported interactive login: `agy acp --login` (or `agy` interactive auth).
    // Include --app-data-dir when user configured an isolated profile directory.
    const args = ['acp', '--login'];
    if (account.authMode === 'cli-profile-dir' && account.profilePath) {
      args.push('--app-data-dir', account.profilePath);
    }

    return {
      executable: resolved.executablePath,
      args,
      envOverrides,
      cwd: workingDirectory,
    };
  }

  async buildLaunchSpec(input: ProviderBuildLaunchInput): Promise<ProviderLaunchSpec> {
    const resolved = await this.resolveExecutableForOperation(
      input.customExecutablePath,
      input.resolvedProviderInfo,
    );
    if (!resolved.executablePath) {
      throw new Error(resolved.errorMessage ?? 'Antigravity CLI is not installed.');
    }

    const args: string[] = [];
    if (input.resumeNativeConversationId) {
      args.push('--conversation', input.resumeNativeConversationId);
    }
    if (input.initialPrompt) {
      args.push('--prompt-interactive', input.initialPrompt);
    }

    return {
      executable: resolved.executablePath,
      args,
      envOverrides: input.accountEnvOverrides,
      cwd: input.workingDirectory,
    };
  }

  async buildHeadlessSpec(input: ProviderBuildHeadlessInput): Promise<ProviderHeadlessSpec> {
    if (input.writeAccessRequired || input.writeAccessApproved) {
      throw new UnsupportedHeadlessExecutionError(
        'unsupported_write',
        'Antigravity headless write execution is disabled until its non-interactive write permission behavior is independently verified.',
      );
    }

    const resolved = await this.resolveExecutableForOperation(
      input.customExecutablePath,
      input.resolvedProviderInfo,
    );
    if (!resolved.executablePath) {
      throw new Error(resolved.errorMessage ?? 'Antigravity CLI is not installed.');
    }

    // Never combine --mode plan with --disable-slash-commands (verified to nullify --mode plan).
    // Prepend a non-slash/non-flag header if the prompt starts with '/' or '-' and attach via --print=...
    const trimmedStart = input.prompt.trimStart();
    const safePrompt =
      trimmedStart.startsWith('/') || trimmedStart.startsWith('-')
        ? `Task Context:\n${input.prompt}`
        : input.prompt;
    const timeoutSec = Math.max(10, Math.ceil((input.timeoutMs ?? 300_000) / 1000));

    const args = [
      '--output-format',
      'stream-json',
      '--mode',
      'plan',
      '--sandbox',
      '--print-timeout',
      `${timeoutSec}s`,
    ];
    if (input.model) {
      args.push('--model', input.model);
    }
    if (input.resumeNativeConversationId) {
      args.push('--conversation', input.resumeNativeConversationId);
    }
    args.push(`--print=${safePrompt}`);

    return {
      executable: resolved.executablePath,
      args,
      cwd: input.workingDirectory,
      envOverrides: input.accountEnvOverrides,
    };
  }

  async discoverConversations(scope: {
    workingDirectory?: string;
    account: AccountProfile | null;
    envOverrides: Record<string, string>;
    customPath?: string;
  }): Promise<DiscoveredNativeConversation[]> {
    const resolved = await this.resolveExecutableForOperation(scope.customPath);
    if (!resolved.executablePath) {
      return [];
    }

    const probe = await runCliProbe(
      resolved.executablePath,
      ['conversations', 'list', '--limit', '30'],
      {
        cwd: scope.workingDirectory,
        env: { ...process.env, ...scope.envOverrides } as Record<string, string>,
      },
    );

    if (!probe.ok && !probe.stdout.trim()) {
      return [];
    }

    return parseAgyConversationsOutput(probe.stdout);
  }
}
