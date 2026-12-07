import type {
  AccountProfile,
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
};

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

  async checkAccountStatus(
    _account: AccountProfile,
    envOverrides: Record<string, string>,
    customPath?: string,
  ): Promise<ProviderAvailabilityResult> {
    const info = await this.detectCli(customPath);
    if (!info.installed || !info.executablePath) {
      return { availability: 'error', detail: info.errorMessage ?? 'Codex CLI is not installed.' };
    }

    const probe = await runCliProbe(
      info.executablePath,
      ['login', 'status'],
      { env: { ...process.env, ...envOverrides } as Record<string, string> },
    );

    const combined = `${probe.stdout}\n${probe.stderr}`.toLowerCase();
    if (!probe.ok || combined.includes('not logged in') || combined.includes('logged out')) {
      return {
        availability: 'unauthenticated',
        detail: 'Codex CLI is not logged in. Run `codex login` via official CLI flow.',
      };
    }

    if (
      combined.includes('logged in') ||
      combined.includes('chatgpt') ||
      combined.includes('api key')
    ) {
      return {
        availability: 'available',
        detail: probe.stdout.trim() || 'Codex CLI authentication verified via `codex login status`.',
      };
    }

    return {
      availability: 'unknown',
      detail: probe.stdout.trim() || probe.stderr.trim() || 'Unable to confirm Codex login status.',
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
      throw new Error(info.errorMessage ?? 'Codex CLI is not installed.');
    }

    return {
      executable: info.executablePath,
      args: ['login'],
      envOverrides,
      cwd: workingDirectory,
    };
  }

  async buildLaunchSpec(input: ProviderBuildLaunchInput): Promise<ProviderLaunchSpec> {
    const info = await this.detectCli(input.customExecutablePath);
    if (!info.installed || !info.executablePath) {
      throw new Error(info.errorMessage ?? 'Codex CLI is not installed.');
    }

    const args: string[] = [];
    if (input.resumeNativeConversationId) {
      args.push('resume', input.resumeNativeConversationId);
    }
    if (input.initialPrompt) {
      args.push(input.initialPrompt);
    }

    return {
      executable: info.executablePath,
      args,
      envOverrides: input.accountEnvOverrides,
      cwd: input.workingDirectory,
    };
  }
}
