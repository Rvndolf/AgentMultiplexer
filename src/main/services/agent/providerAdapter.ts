import type {
  AccountAvailability,
  AccountProfile,
  DiscoveredNativeConversation,
  EnvironmentAuthMethod,
  EnvironmentAuthState,
  ProviderCapabilities,
  ProviderCliLaunchPolicy,
  ProviderId,
  ProviderInfo,
  ProviderReadinessDetails,
} from '@shared/types';

export const DEFAULT_CLI_LAUNCH_POLICY: ProviderCliLaunchPolicy = {
  authRequirement: 'required',
  allowLaunchOnProbeFailure: false,
  allowLaunchOnUnknownAuth: true,
};

export function getProviderCliLaunchPolicy(
  capabilities: ProviderCapabilities,
): ProviderCliLaunchPolicy {
  return capabilities.cliLaunchPolicy ?? DEFAULT_CLI_LAUNCH_POLICY;
}

export interface ProviderLaunchSpec {
  executable: string;
  args: string[];
  envOverrides: Record<string, string>;
  cwd: string;
  initialInput?: string;
}

export type UnsupportedHeadlessExecutionCode =
  | 'unsupported_write'
  | 'unsupported_account'
  | 'unsupported_platform'
  | 'unsupported_provider';

export class UnsupportedHeadlessExecutionError extends Error {
  constructor(
    public readonly code: UnsupportedHeadlessExecutionCode,
    message: string,
  ) {
    super(message);
    this.name = 'UnsupportedHeadlessExecutionError';
  }
}

export interface ProviderHeadlessSpec {
  executable: string;
  args: string[];
  cwd: string;
  envOverrides: Record<string, string>;
  stdinInput?: string;
}

export interface ProviderBuildHeadlessInput {
  workingDirectory: string;
  prompt: string;
  writeAccessRequired: boolean;
  writeAccessApproved: boolean;
  allowOpenCodeAutoApprove?: boolean;
  timeoutMs?: number;
  model?: string;
  resumeNativeConversationId?: string;
  title?: string;
  skipGitRepoCheck?: boolean;
  account: AccountProfile | null;
  accountEnvOverrides: Record<string, string>;
  customExecutablePath?: string;
  resolvedProviderInfo?: ProviderInfo;
}

export interface ProviderAvailabilityResult {
  availability: AccountAvailability;
  authMethod?: EnvironmentAuthMethod | null;
  diagnosticWarning?: string | null;
  detail: string | null;
  readiness?: Partial<ProviderReadinessDetails>;
}

export interface ProviderAccountStatusOptions {
  resolvedProviderInfo?: ProviderInfo;
}

export interface ProviderLaunchEligibilityInput {
  installed: boolean;
  authState: EnvironmentAuthState;
  availability?: ProviderAvailabilityResult | null;
}

export interface ProviderLaunchEligibilityDecision {
  eligible: boolean;
  reason: string;
}

export interface ProviderBuildLaunchInput {
  workingDirectory: string;
  account: AccountProfile | null;
  accountEnvOverrides: Record<string, string>;
  initialPrompt?: string;
  resumeNativeConversationId?: string;
  customExecutablePath?: string;
  resolvedProviderInfo?: ProviderInfo;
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
    options?: ProviderAccountStatusOptions,
  ): Promise<ProviderAvailabilityResult>;

  evaluateLaunchEligibility?(
    input: ProviderLaunchEligibilityInput,
  ): ProviderLaunchEligibilityDecision;

  buildLoginSpec(
    workingDirectory: string,
    account: AccountProfile,
    envOverrides: Record<string, string>,
    customPath?: string,
  ): Promise<ProviderLaunchSpec>;

  buildLaunchSpec(input: ProviderBuildLaunchInput): Promise<ProviderLaunchSpec>;

  buildHeadlessSpec?(input: ProviderBuildHeadlessInput): Promise<ProviderHeadlessSpec>;

  discoverConversations?(scope: {
    workingDirectory?: string;
    account: AccountProfile | null;
    envOverrides: Record<string, string>;
    customPath?: string;
  }): Promise<DiscoveredNativeConversation[]>;
}

/**
 * Evaluates whether a provider's interactive CLI may be launched given its
 * capability launch policy and current installation/authentication state.
 */
export function evaluateProviderLaunchEligibility(
  capabilities: ProviderCapabilities,
  input: ProviderLaunchEligibilityInput,
): ProviderLaunchEligibilityDecision {
  if (!input.installed) {
    return { eligible: false, reason: 'Provider CLI is not installed.' };
  }
  if (!capabilities.supportsInteractivePty) {
    return { eligible: false, reason: 'Provider does not support interactive PTY launch.' };
  }

  const policy = getProviderCliLaunchPolicy(capabilities);
  switch (input.authState) {
    case 'authenticated':
    case 'rate_limited':
      return { eligible: true, reason: 'Provider authentication verified.' };
    case 'unauthenticated':
      if (policy.authRequirement === 'optional' || policy.authRequirement === 'none') {
        return {
          eligible: true,
          reason: 'Provider does not require authentication to launch interactive CLI.',
        };
      }
      return {
        eligible: false,
        reason: 'Provider requires authentication before launching interactive CLI.',
      };
    case 'check_failed':
      if (policy.allowLaunchOnProbeFailure) {
        return {
          eligible: true,
          reason: 'Provider policy allows safe interactive CLI launch despite authentication probe failure.',
        };
      }
      return {
        eligible: false,
        reason: 'Authentication probe failed; interactive CLI launch suppressed by provider policy.',
      };
    case 'unknown':
    case 'check_unavailable':
    default:
      if (policy.allowLaunchOnUnknownAuth) {
        return {
          eligible: true,
          reason: 'Provider allows interactive CLI launch while authentication status is unverified.',
        };
      }
      return {
        eligible: false,
        reason: 'Authentication status could not be verified; launch suppressed by provider policy.',
      };
  }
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
