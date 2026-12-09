import type {
  AccountAvailability,
  AccountProfile,
  DiscoveredNativeConversation,
  EnvironmentAuthMethod,
  ProviderCapabilities,
  ProviderId,
  ProviderInfo,
} from '@shared/types';

export interface ProviderLaunchSpec {
  executable: string;
  args: string[];
  envOverrides: Record<string, string>;
  cwd: string;
  initialInput?: string;
}

export interface ProviderAvailabilityResult {
  availability: AccountAvailability;
  authMethod?: EnvironmentAuthMethod | null;
  diagnosticWarning?: string | null;
  detail: string | null;
}

export interface ProviderBuildLaunchInput {
  workingDirectory: string;
  account: AccountProfile | null;
  accountEnvOverrides: Record<string, string>;
  initialPrompt?: string;
  resumeNativeConversationId?: string;
  customExecutablePath?: string;
}

export interface ProviderAdapter {
  readonly providerId: ProviderId;
  readonly displayName: string;

  detectCli(customPath?: string): Promise<ProviderInfo>;
  getCapabilities(): ProviderCapabilities;

  checkAccountStatus(
    account: AccountProfile,
    envOverrides: Record<string, string>,
    customPath?: string,
  ): Promise<ProviderAvailabilityResult>;

  buildLoginSpec(
    workingDirectory: string,
    account: AccountProfile,
    envOverrides: Record<string, string>,
    customPath?: string,
  ): Promise<ProviderLaunchSpec>;

  buildLaunchSpec(input: ProviderBuildLaunchInput): Promise<ProviderLaunchSpec>;

  discoverConversations?(scope: {
    workingDirectory?: string;
    account: AccountProfile | null;
    envOverrides: Record<string, string>;
    customPath?: string;
  }): Promise<DiscoveredNativeConversation[]>;
}

const ANSI_PATTERN = /\u001b\[[0-9;]*[a-zA-Z]/g;

export function stripAnsi(input: string): string {
  return input.replace(ANSI_PATTERN, '');
}

export function extractVersionString(rawOutput: string): string | null {
  const cleaned = stripAnsi(rawOutput).trim();
  if (!cleaned) {
    return null;
  }
  const semver = /\d+\.\d+\.\d+(?:[-+][\w.]+)?/.exec(cleaned);
  return semver ? semver[0] : cleaned.split(/\r?\n/)[0]?.trim() || null;
}
