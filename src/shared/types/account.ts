import type { ProviderId } from './agent';

export type AccountAuthMode =
  | 'cli-managed'
  | 'cli-profile-dir'
  | 'env-var-ref'
  | 'os-keychain-ref';

export type AccountAvailability =
  | 'unknown'
  | 'available'
  | 'unauthenticated'
  | 'rate_limited'
  | 'error';

/**
 * Independent AccountProfile record. Never stores extracted OAuth tokens or
 * private credentials; represents user-configured authentication contexts.
 */
export interface AccountProfile {
  id: string;
  providerId: ProviderId;
  label: string;
  identifierHint: string | null;
  authMode: AccountAuthMode;
  profilePath: string | null;
  envVarKeyRef: string | null;
  availability: AccountAvailability;
  availabilityDetail: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface CreateAccountProfileInput {
  providerId: ProviderId;
  label: string;
  identifierHint?: string | null;
  authMode?: AccountAuthMode;
  profilePath?: string | null;
  envVarKeyRef?: string | null;
}

export interface UpdateAccountProfileInput {
  id: string;
  label?: string;
  identifierHint?: string | null;
  profilePath?: string | null;
  envVarKeyRef?: string | null;
}
