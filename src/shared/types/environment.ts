import type { ProviderAuthRequirement, ProviderId } from './agent';

export type EnvironmentInstallState =
  | 'checking'
  | 'installed'
  | 'missing'
  | 'probe_error';

export type EnvironmentAuthState =
  | 'unknown'
  | 'authenticated'
  | 'unauthenticated'
  | 'check_unavailable'
  | 'check_failed'
  | 'rate_limited';

export type EnvironmentTerminalState =
  | 'not_created'
  | 'starting'
  | 'cli_running'
  | 'shell_running'
  | 'exited'
  | 'error';

export type EnvironmentExecutionState = 'idle' | 'executing_task';

export type ModelVerificationState = 'unverified' | 'verified' | 'failed';

export type EnvironmentAuthMethod =
  | 'chatgpt'
  | 'api_key'
  | 'cli_managed'
  | 'oauth'
  | 'unknown';

export type AgentEnvironmentStatus =
  | 'initializing'
  | 'ready'
  | 'unavailable'
  | 'unauthenticated'
  | 'running'
  | 'error'
  | 'stopped';

export type ProviderIntegrationState =
  | 'not_applicable'
  | 'none'
  | 'configured'
  | 'unknown';

export interface ProviderReadinessDetails {
  authRequirement: ProviderAuthRequirement;
  launchEligible: boolean;
  launchEligibilityReason?: string | null;
  thirdPartyIntegrations?: ProviderIntegrationState;
  builtInOrLocalModelsAvailable?: boolean | null;
  discoverableModelCount?: number | null;
  envVarConfigDetected?: boolean;
  detectedEnvVarNames?: string[];
}

export interface AgentEnvironmentSlot {
  id: string;
  projectId: string;
  providerId: ProviderId;
  displayName: string;
  defaultRoleLabel: string;
  workingDirectory: string;
  terminalId: string | null;
  version: string | null;
  executablePath: string | null;
  installState: EnvironmentInstallState;
  authState: EnvironmentAuthState;
  authMethod: EnvironmentAuthMethod | null;
  authCheckedAt: string | null;
  terminalState: EnvironmentTerminalState;
  executionState: EnvironmentExecutionState;
  modelVerificationState: ModelVerificationState;
  readiness?: ProviderReadinessDetails;
  diagnosticWarning: string | null;
  detail: string | null;
  updatedAt: string;
}

/**
 * Pure summary status derived from the authoritative orthogonal fields on
 * AgentEnvironmentSlot. Never stored redundantly.
 */
export function getEnvironmentSummaryStatus(slot: AgentEnvironmentSlot): AgentEnvironmentStatus {
  if (slot.installState === 'checking') {
    return 'initializing';
  }
  if (slot.installState === 'missing') {
    return 'unavailable';
  }
  if (slot.installState === 'probe_error') {
    return 'error';
  }
  if (slot.terminalState === 'error') {
    return 'error';
  }
  if (slot.terminalState === 'exited') {
    return 'stopped';
  }
  if (slot.executionState === 'executing_task') {
    return 'running';
  }
  if (slot.terminalState === 'starting') {
    return 'initializing';
  }
  if (slot.terminalState === 'cli_running' || slot.terminalState === 'shell_running') {
    return 'ready';
  }
  if (slot.authState === 'unauthenticated') {
    return 'unauthenticated';
  }
  if (slot.authState === 'check_failed') {
    return 'error';
  }
  return 'ready';
}
