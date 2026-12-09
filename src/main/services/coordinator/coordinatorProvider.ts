import type {
  AgentReport,
  CoordinatorAvailability,
  CoordinatorErrorCode,
  CoordinatorProviderId,
  CoordinatorUsageRecord,
  EvaluationPayload,
  GeneratedPlanPayload,
  OrchestratedTask,
  ProjectContextSnapshot,
  ProviderCapabilities,
  ProviderId,
} from '@shared/types';
import { scrubSensitiveStrings } from '../logging/logger';

export class CoordinatorError extends Error {
  public readonly code: CoordinatorErrorCode;
  public readonly providerId: CoordinatorProviderId;
  public readonly retryable: boolean;
  public readonly statusCode: number | null;

  constructor(
    code: CoordinatorErrorCode,
    message: string,
    options: {
      providerId: CoordinatorProviderId;
      retryable?: boolean;
      statusCode?: number | null;
    },
  ) {
    super(scrubSensitiveStrings(message));
    this.name = 'CoordinatorError';
    this.code = code;
    this.providerId = options.providerId;
    this.retryable = options.retryable ?? false;
    this.statusCode = options.statusCode ?? null;
  }
}

export interface PlanningProviderSummary {
  providerId: ProviderId;
  displayName: string;
  defaultRoleLabel: string;
  installed: boolean;
  authState: string;
  launchEligible: boolean;
  capabilities: Pick<
    ProviderCapabilities,
    'supportsHeadlessJson' | 'supportsInteractivePty' | 'supportsNativeResume'
  >;
}

export interface PlanningRequest {
  objective: string;
  projectContext: ProjectContextSnapshot;
  availableProviders: PlanningProviderSummary[];
  availableRoles: Array<{ id: string; name: string; description: string; readOnly: boolean }>;
  modelId?: string;
  timeoutMs?: number;
}

export interface EvaluationRequest {
  objective: string;
  task: Pick<
    OrchestratedTask,
    'id' | 'title' | 'description' | 'roleId' | 'acceptanceCriteria' | 'writeAccessRequired'
  >;
  report: AgentReport;
  modelId?: string;
  timeoutMs?: number;
}

export interface CoordinatorCallResult<TPayload> {
  payload: TPayload;
  usage: CoordinatorUsageRecord;
}

export interface CoordinatorProvider {
  readonly id: CoordinatorProviderId;
  readonly displayName: string;

  checkAvailability(options?: { testConnection?: boolean }): Promise<CoordinatorAvailability>;

  generatePlan(request: PlanningRequest): Promise<CoordinatorCallResult<GeneratedPlanPayload>>;

  evaluateResult(request: EvaluationRequest): Promise<CoordinatorCallResult<EvaluationPayload>>;
}
