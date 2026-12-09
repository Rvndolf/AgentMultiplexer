import type {
  AccountProfile,
  ProviderCapabilities,
  ProviderInfo,
} from '@shared/types';
import { resolveExecutable, runCliProbe, type CliProbeResult } from '../../platform/executableResolver';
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

/**
 * OpenAI Codex CLI provider adapter implemented against officially documented
 * Codex CLI capabilities:
 * - `codex` / `codex [prompt]` interactive TUI
 * - `codex exec --json` headless workflow execution
 * - `codex login` / `codex login status` authentication management
 * - `codex resume <session_id>` session continuation
 * - `codex mcp` MCP server management
 *
 * Non-interactive session list parsing (`supportsConversationDiscovery`) and
 * `CODEX_HOME` multi-account OAuth isolation remain unverified until tested
 * directly against a live local Codex CLI installation.
 */
const CODEX_CAPABILITIES: ProviderCapabilities = {
  supportsInteractivePty: true,
  supportsHeadlessJson: true,
  supportsAcp: false,
  supportsAccountProfiles: true,
  supportsAuthLoginCommand: true,
  supportsConversationDiscovery: false,
  supportsNativeResume: true,
  supportsCrossAccountResume: 'unknown',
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
    write: true,
    accountIsolation: 'cli-default-only',
    notes:
      'Uses `codex exec --json` with `--sandbox read-only` or `--sandbox workspace-write --approve-for-me` and stdin prompt delivery (`-`). Multi-account OAuth isolation via CODEX_HOME is unverified.',
  },
};

const CODEX_BACKGROUND_SERVER_WARNING_PATTERN =
  /running without the shared background server|gcp sign-in requires embedded mode|shared background server/i;

export function parseCodexLoginStatusProbe(probe: CliProbeResult): ProviderAvailabilityResult {
  const allLines = `${stripAnsi(probe.stdout)}\n${stripAnsi(probe.stderr)}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const warningLines: string[] = [];
  const statusLines: string[] = [];

  for (const line of allLines) {
    if (CODEX_BACKGROUND_SERVER_WARNING_PATTERN.test(line)) {
      warningLines.push(line);
    } else {
      statusLines.push(line);
    }
  }

  const diagnosticWarning = warningLines.length > 0 ? warningLines.join(' ') : null;
  const statusText = statusLines.join(' ').trim();
  const lower = statusText.toLowerCase();

  // Check explicit negative markers first so "not logged in" never matches "logged in".
  if (
    lower.includes('not logged in') ||
    lower.includes('logged out') ||
    lower.includes('login required') ||
    lower.includes('no credentials')
  ) {
    return {
      availability: 'unauthenticated',
      authMethod: null,
      diagnosticWarning,
      detail: 'Codex CLI is not logged in. Run `codex login` via official CLI flow.',
    };
  }

  if (lower.includes('logged in')) {
    const authMethod = lower.includes('chatgpt')
      ? 'chatgpt'
      : lower.includes('api key') || lower.includes('openai_api_key') || lower.includes('codex_api_key')
        ? 'api_key'
        : 'cli_managed';

    return {
      availability: 'available',
      authMethod,
      diagnosticWarning,
      detail: statusText || 'Codex CLI authentication verified via `codex login status`.',
    };
  }

  if (!probe.ok) {
    return {
      availability: 'error',
      authMethod: null,
      diagnosticWarning,
      detail: statusText || diagnosticWarning || `Codex login status check failed (exit ${probe.exitCode}).`,
    };
  }

  return {
    availability: 'unknown',
    authMethod: null,
    diagnosticWarning,
    detail: statusText || 'Unable to confirm Codex login status.',
  };
}

export class CodexAdapter implements ProviderAdapter {
  readonly providerId = 'codex' as const;
  readonly displayName = 'Codex CLI';

  getCapabilities(): ProviderCapabilities {
    return { ...CODEX_CAPABILITIES };
  }

  async detectCli(customPath?: string): Promise<ProviderInfo> {
    const checkedAt = new Date().toISOString();
    const binaryName = customPath?.trim() || 'codex';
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
        errorMessage: `Codex CLI ("${binaryName}") was not found in PATH or standard install locations.`,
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
        errorMessage: resolvedProviderInfo.errorMessage ?? 'Codex CLI is not installed.',
      };
    }

    const binaryName = customPath?.trim() || 'codex';
    const executablePath = await resolveExecutable(binaryName);
    if (!executablePath) {
      return {
        executablePath: null,
        errorMessage: `Codex CLI ("${binaryName}") was not found in PATH or standard install locations.`,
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
        detail: resolved.errorMessage ?? 'Codex CLI is not installed.',
      };
    }

    const probe = await runCliProbe(
      resolved.executablePath,
      ['login', 'status'],
      { env: { ...process.env, ...envOverrides } as Record<string, string> },
    );

    return parseCodexLoginStatusProbe(probe);
  }

  async buildLoginSpec(
    workingDirectory: string,
    _account: AccountProfile,
    envOverrides: Record<string, string>,
    customPath?: string,
  ): Promise<ProviderLaunchSpec> {
    const resolved = await this.resolveExecutableForOperation(customPath);
    if (!resolved.executablePath) {
      throw new Error(resolved.errorMessage ?? 'Codex CLI is not installed.');
    }

    return {
      executable: resolved.executablePath,
      args: ['login'],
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
      throw new Error(resolved.errorMessage ?? 'Codex CLI is not installed.');
    }

    const args: string[] = [];
    if (input.resumeNativeConversationId) {
      args.push('resume', input.resumeNativeConversationId);
    }
    if (input.initialPrompt) {
      args.push(input.initialPrompt);
    }

    return {
      executable: resolved.executablePath,
      args,
      envOverrides: input.accountEnvOverrides,
      cwd: input.workingDirectory,
    };
  }

  async buildHeadlessSpec(input: ProviderBuildHeadlessInput): Promise<ProviderHeadlessSpec> {
    if (input.writeAccessRequired && !input.writeAccessApproved) {
      throw new UnsupportedHeadlessExecutionError(
        'unsupported_write',
        'Codex write task requires explicit write approval before execution.',
      );
    }

    const resolved = await this.resolveExecutableForOperation(
      input.customExecutablePath,
      input.resolvedProviderInfo,
    );
    if (!resolved.executablePath) {
      throw new Error(resolved.errorMessage ?? 'Codex CLI is not installed.');
    }

    const args = ['exec', '--json', '--color', 'never', '-C', input.workingDirectory];
    if (input.writeAccessApproved) {
      args.push('--sandbox', 'workspace-write', '--approve-for-me');
    } else {
      args.push('--sandbox', 'read-only');
    }
    if (input.model) {
      args.push('--model', input.model);
    }
    if (input.skipGitRepoCheck) {
      args.push('--skip-git-repo-check');
    }
    args.push('-');

    return {
      executable: resolved.executablePath,
      args,
      cwd: input.workingDirectory,
      envOverrides: input.accountEnvOverrides,
      stdinInput: input.prompt,
    };
  }
}
