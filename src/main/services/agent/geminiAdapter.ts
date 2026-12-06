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
 * Gemini CLI provider adapter.
 * Verified against gemini 0.72.0 flags: --version, -p/--prompt, -i/--prompt-interactive,
 * -o/--output-format json, --acp, -r/--resume, -m/--model, and `gemini mcp`.
 */
const GEMINI_CAPABILITIES: ProviderCapabilities = {
  supportsInteractivePty: true,
  supportsHeadlessJson: true,
  supportsAcp: true,
  supportsAccountProfiles: true,
  supportsAuthLoginCommand: false,
  supportsConversationDiscovery: false,
  supportsNativeResume: true,
  supportsCrossAccountResume: 'unknown',
  supportsMcpConfig: true,
  supportsModelSelection: true,
  supportsAvailabilityReporting: false,
};

export class GeminiCliAdapter implements ProviderAdapter {
  readonly providerId = 'gemini-cli' as const;
  readonly displayName = 'Gemini CLI';

  getCapabilities(): ProviderCapabilities {
    return { ...GEMINI_CAPABILITIES };
  }

  async detectCli(customPath?: string): Promise<ProviderInfo> {
    const checkedAt = new Date().toISOString();
    const binaryName = customPath?.trim() || 'gemini';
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
        errorMessage: `Gemini CLI ("${binaryName}") was not found in PATH or standard install locations.`,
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

  async checkAccountStatus(): Promise<ProviderAvailabilityResult> {
    const info = await this.detectCli();
    if (!info.installed) {
      return { availability: 'error', detail: info.errorMessage ?? 'Gemini CLI is not installed.' };
    }
    return {
      availability: 'unknown',
      detail: 'Gemini CLI availability reporting is not verified on this build.',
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
      throw new Error(info.errorMessage ?? 'Gemini CLI is not installed.');
    }

    // Launches interactive Gemini CLI so user completes native authentication flow.
    return {
      executable: info.executablePath,
      args: [],
      envOverrides,
      cwd: workingDirectory,
    };
  }

  async buildLaunchSpec(input: ProviderBuildLaunchInput): Promise<ProviderLaunchSpec> {
    const info = await this.detectCli(input.customExecutablePath);
    if (!info.installed || !info.executablePath) {
      throw new Error(info.errorMessage ?? 'Gemini CLI is not installed.');
    }

    const args: string[] = [];
    if (input.resumeNativeConversationId) {
      args.push('--resume', input.resumeNativeConversationId);
    }
    if (input.initialPrompt) {
      args.push('--prompt-interactive', input.initialPrompt);
    }

    return {
      executable: info.executablePath,
      args,
      envOverrides: input.accountEnvOverrides,
      cwd: input.workingDirectory,
    };
  }
}
