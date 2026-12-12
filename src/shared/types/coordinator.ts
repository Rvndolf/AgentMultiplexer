export type CoordinatorProviderId = 'anthropic' | (string & {});

export type CoordinatorErrorCode =
  | 'MISSING_CREDENTIALS'
  | 'INVALID_CREDENTIALS'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'INVALID_MODEL_OUTPUT'
  | 'PROVIDER_UNAVAILABLE'
  | 'UNSUPPORTED_PROVIDER'
  | 'STORAGE_UNAVAILABLE'
  | 'UNKNOWN';

export type CredentialPersistenceMode =
  | 'encrypted_disk'
  | 'session_memory'
  | 'env_var'
  | 'none';

/**
 * Renderer-safe credential status DTO. Never includes raw API keys or secrets.
 */
export interface CoordinatorCredentialStatus {
  providerId: CoordinatorProviderId;
  configured: boolean;
  persistenceMode: CredentialPersistenceMode;
  storageBackend: string;
  encryptionAvailable: boolean;
  updatedAt: string | null;
  warning: string | null;
}

export interface CoordinatorAvailability {
  providerId: CoordinatorProviderId;
  displayName: string;
  configured: boolean;
  available: boolean;
  checkedAt: string;
  modelId: string | null;
  detail: string;
  errorCode?: CoordinatorErrorCode;
}

export interface CoordinatorModelPricing {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

export interface CoordinatorUsageRecord {
  id: string;
  providerId: CoordinatorProviderId;
  modelId: string;
  operation: 'plan' | 'evaluate' | 'test_connection';
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number | null;
  durationMs: number;
  success: boolean;
  errorCode?: CoordinatorErrorCode | null;
  timestamp: string;
}

export interface CoordinatorModelUsageSummary {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number | null;
}

export interface CoordinatorUsageSummary {
  totalRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalEstimatedCostUsd: number | null;
  errorCount: number;
  rateLimitCount: number;
  lastRequestAt: string | null;
  byModel: Record<string, CoordinatorModelUsageSummary>;
}

export interface CoordinatorPreferences {
  providerId: CoordinatorProviderId;
  modelId: string;
  timeoutMs: number;
  maxRetries: number;
  pricingOverrides?: Record<string, CoordinatorModelPricing>;
}

export interface CoordinatorStatusSnapshot {
  credential: CoordinatorCredentialStatus;
  availability: CoordinatorAvailability;
}

export interface SetCoordinatorApiKeyRequest {
  providerId?: CoordinatorProviderId;
  apiKey: string;
  persistence: 'encrypted_disk' | 'session_memory';
}
