import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import type {
  CoordinatorAvailability,
  CoordinatorErrorCode,
  CoordinatorPreferences,
  CoordinatorUsageRecord,
  EvaluationPayload,
  GeneratedPlanPayload,
} from '@shared/types';
import { AppLogger, scrubSensitiveStrings } from '../logging/logger';
import {
  evaluationPayloadSchema,
  generatedPlanSchema,
} from '../orchestration/orchestrationSchemas';
import type { PreferencesService } from '../persistence/preferencesService';
import type { CredentialVaultService } from '../security/credentialVaultService';
import {
  CoordinatorError,
  type CoordinatorCallResult,
  type CoordinatorProvider,
  type EvaluationRequest,
  type PlanningRequest,
} from './coordinatorProvider';
import type { CoordinatorUsageService } from './coordinatorUsageService';
import { estimateCoordinatorCostUsd } from './pricingConfig';

export const ANTHROPIC_CREDENTIAL_KEY_ID = 'coordinator:anthropic:apiKey';
export const ANTHROPIC_CREDENTIAL_ENV_VAR = 'ANTHROPIC_API_KEY';

export interface AnthropicMessageResponseLike {
  content: Array<{
    type: string;
    name?: string;
    input?: unknown;
    text?: string;
  }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
}

export interface AnthropicClientLike {
  models: {
    list(params?: { limit?: number }): Promise<unknown>;
  };
  messages: {
    create(params: Record<string, unknown>): Promise<AnthropicMessageResponseLike>;
  };
}

export type AnthropicClientFactory = (options: {
  apiKey: string;
  timeoutMs: number;
  maxRetries: number;
}) => AnthropicClientLike;

function defaultClientFactory(options: {
  apiKey: string;
  timeoutMs: number;
  maxRetries: number;
}): AnthropicClientLike {
  return new Anthropic({
    apiKey: options.apiKey,
    timeout: options.timeoutMs,
    maxRetries: options.maxRetries,
  }) as unknown as AnthropicClientLike;
}

const PLAN_TOOL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'summary', 'tasks', 'risks'],
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    risks: { type: 'array', items: { type: 'string' } },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id',
          'title',
          'description',
          'roleId',
          'priority',
          'dependencies',
          'acceptanceCriteria',
          'writeAccessRequired',
        ],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          roleId: { type: 'string' },
          priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
          dependencies: { type: 'array', items: { type: 'string' } },
          acceptanceCriteria: { type: 'array', items: { type: 'string' } },
          writeAccessRequired: { type: 'boolean' },
          recommendedProviderId: { type: ['string', 'null'] },
        },
      },
    },
  },
};

const EVALUATION_TOOL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'summary', 'criteriaResults', 'revisionFeedback'],
  properties: {
    verdict: {
      type: 'string',
      enum: ['approved', 'revision_required', 'failed', 'blocked'],
    },
    summary: { type: 'string' },
    criteriaResults: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['criterion', 'met', 'evidence'],
        properties: {
          criterion: { type: 'string' },
          met: { type: 'boolean' },
          evidence: { type: 'string' },
        },
      },
    },
    revisionFeedback: { type: ['string', 'null'] },
  },
};

function normalizeAnthropicError(error: unknown): CoordinatorError {
  if (error instanceof CoordinatorError) {
    return error;
  }

  const errObj = error as {
    status?: number;
    name?: string;
    message?: string;
    code?: string;
  };
  const status = typeof errObj?.status === 'number' ? errObj.status : null;
  const name = (errObj?.name ?? '').toLowerCase();
  const rawMessage = scrubSensitiveStrings(
    errObj?.message || (error instanceof Error ? error.message : String(error)),
  );
  const lowerMsg = rawMessage.toLowerCase();

  let code: CoordinatorErrorCode = 'UNKNOWN';
  let retryable = false;

  if (status === 401 || status === 403 || name.includes('authentication')) {
    code = 'INVALID_CREDENTIALS';
  } else if (status === 429 || name.includes('ratelimit')) {
    code = 'RATE_LIMITED';
    retryable = true;
  } else if (
    status === 408 ||
    status === 504 ||
    name.includes('timeout') ||
    lowerMsg.includes('timed out') ||
    lowerMsg.includes('timeout')
  ) {
    code = 'TIMEOUT';
    retryable = true;
  } else if (
    name.includes('apiconnection') ||
    lowerMsg.includes('econn') ||
    lowerMsg.includes('enotfound') ||
    lowerMsg.includes('network')
  ) {
    code = 'NETWORK_ERROR';
    retryable = true;
  } else if ((status !== null && status >= 500) || name.includes('overloaded')) {
    code = 'PROVIDER_UNAVAILABLE';
    retryable = true;
  }

  return new CoordinatorError(code, rawMessage || 'Anthropic coordinator request failed.', {
    providerId: 'anthropic',
    retryable,
    statusCode: status,
  });
}

export interface AnthropicCoordinatorDependencies {
  credentialVault: CredentialVaultService;
  preferencesService: PreferencesService;
  usageService: CoordinatorUsageService;
  createClient?: AnthropicClientFactory;
}

export class AnthropicCoordinator implements CoordinatorProvider {
  readonly id = 'anthropic' as const;
  readonly displayName = 'Anthropic';
  private readonly logger = new AppLogger('coordinator:anthropic');
  private readonly createClient: AnthropicClientFactory;

  constructor(private readonly deps: AnthropicCoordinatorDependencies) {
    this.createClient = deps.createClient ?? defaultClientFactory;
  }

  private async getCoordinatorConfig(): Promise<CoordinatorPreferences> {
    const prefs = await this.deps.preferencesService.get();
    return (
      prefs.coordinator ?? {
        providerId: 'anthropic',
        modelId: 'claude-sonnet-4-5',
        timeoutMs: 60000,
        maxRetries: 2,
      }
    );
  }

  private async getClientOrThrow(overrides?: {
    timeoutMs?: number;
    maxRetries?: number;
  }): Promise<{ client: AnthropicClientLike; config: CoordinatorPreferences }> {
    const resolved = await this.deps.credentialVault.resolveSecret(ANTHROPIC_CREDENTIAL_KEY_ID, {
      envVarName: ANTHROPIC_CREDENTIAL_ENV_VAR,
    });
    if (!resolved) {
      throw new CoordinatorError(
        'MISSING_CREDENTIALS',
        'Anthropic API key is not configured. Add your own key in Settings -> Coordinator or set ANTHROPIC_API_KEY.',
        { providerId: this.id, retryable: false },
      );
    }

    const config = await this.getCoordinatorConfig();
    const client = this.createClient({
      apiKey: resolved.value,
      timeoutMs: overrides?.timeoutMs ?? config.timeoutMs,
      maxRetries: overrides?.maxRetries ?? config.maxRetries,
    });

    return { client, config };
  }

  async checkAvailability(
    options: { testConnection?: boolean } = {},
  ): Promise<CoordinatorAvailability> {
    const checkedAt = new Date().toISOString();
    const config = await this.getCoordinatorConfig();
    const status = await this.deps.credentialVault.getStatus(ANTHROPIC_CREDENTIAL_KEY_ID, {
      providerId: this.id,
      envVarName: ANTHROPIC_CREDENTIAL_ENV_VAR,
    });

    if (!status.configured) {
      return {
        providerId: this.id,
        displayName: this.displayName,
        configured: false,
        available: false,
        checkedAt,
        modelId: config.modelId,
        detail:
          'Anthropic API key not configured. Manual orchestration remains available without a coordinator key.',
        errorCode: 'MISSING_CREDENTIALS',
      };
    }

    if (!options.testConnection) {
      return {
        providerId: this.id,
        displayName: this.displayName,
        configured: true,
        available: true,
        checkedAt,
        modelId: config.modelId,
        detail: `Configured (${status.persistenceMode}; model: ${config.modelId}).`,
      };
    }

    const start = Date.now();
    try {
      const { client } = await this.getClientOrThrow({ maxRetries: 0 });
      await client.models.list({ limit: 1 });
      const durationMs = Date.now() - start;

      await this.deps.usageService.recordUsage({
        id: crypto.randomUUID(),
        providerId: this.id,
        modelId: config.modelId,
        operation: 'test_connection',
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        durationMs,
        success: true,
        errorCode: null,
        timestamp: new Date().toISOString(),
      });

      return {
        providerId: this.id,
        displayName: this.displayName,
        configured: true,
        available: true,
        checkedAt: new Date().toISOString(),
        modelId: config.modelId,
        detail: `Connected to Anthropic (${config.modelId}).`,
      };
    } catch (error) {
      const normalized = normalizeAnthropicError(error);
      await this.deps.usageService.recordUsage({
        id: crypto.randomUUID(),
        providerId: this.id,
        modelId: config.modelId,
        operation: 'test_connection',
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: null,
        durationMs: Date.now() - start,
        success: false,
        errorCode: normalized.code,
        timestamp: new Date().toISOString(),
      });

      return {
        providerId: this.id,
        displayName: this.displayName,
        configured: true,
        available: false,
        checkedAt: new Date().toISOString(),
        modelId: config.modelId,
        detail: normalized.message,
        errorCode: normalized.code,
      };
    }
  }

  async generatePlan(
    request: PlanningRequest,
  ): Promise<CoordinatorCallResult<GeneratedPlanPayload>> {
    const { client, config } = await this.getClientOrThrow({
      ...(request.timeoutMs ? { timeoutMs: request.timeoutMs } : {}),
    });
    const modelId = request.modelId?.trim() || config.modelId;
    const start = Date.now();
    let billedInputTokens = 0;
    let billedOutputTokens = 0;
    let usageRecorded = false;

    try {
      const response = await client.messages.create({
        model: modelId,
        max_tokens: 4096,
        system:
          'You are the planning coordinator for AgentMultiplexer. ' +
          'Decompose the objective into a valid DAG of small, verifiable tasks with explicit acceptanceCriteria. ' +
          'Only propose plans; never assume autonomous execution without approval. ' +
          'Return your plan strictly via the submit_workflow_plan tool.',
        tools: [
          {
            name: 'submit_workflow_plan',
            description: 'Submit the structured, DAG-validated workflow execution plan.',
            input_schema: PLAN_TOOL_SCHEMA,
          },
        ],
        tool_choice: { type: 'tool', name: 'submit_workflow_plan' },
        messages: [
          {
            role: 'user',
            content: JSON.stringify({
              objective: request.objective,
              projectContext: request.projectContext,
              availableProviders: request.availableProviders,
              availableRoles: request.availableRoles,
            }),
          },
        ],
      });

      billedInputTokens = response.usage?.input_tokens ?? 0;
      billedOutputTokens = response.usage?.output_tokens ?? 0;

      const toolBlock = response.content.find(
        (block) => block.type === 'tool_use' && block.name === 'submit_workflow_plan',
      );
      if (!toolBlock) {
        throw new CoordinatorError(
          'INVALID_MODEL_OUTPUT',
          'Anthropic response did not contain a structured submit_workflow_plan tool call.',
          { providerId: this.id },
        );
      }

      const parsed = generatedPlanSchema.safeParse(toolBlock.input);
      if (!parsed.success) {
        throw new CoordinatorError(
          'INVALID_MODEL_OUTPUT',
          `Anthropic plan failed schema validation: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
          { providerId: this.id },
        );
      }

      const usage: CoordinatorUsageRecord = {
        id: crypto.randomUUID(),
        providerId: this.id,
        modelId,
        operation: 'plan',
        inputTokens: billedInputTokens,
        outputTokens: billedOutputTokens,
        estimatedCostUsd: estimateCoordinatorCostUsd(
          modelId,
          billedInputTokens,
          billedOutputTokens,
          config.pricingOverrides,
        ),
        durationMs: Date.now() - start,
        success: true,
        errorCode: null,
        timestamp: new Date().toISOString(),
      };
      await this.deps.usageService.recordUsage(usage);
      usageRecorded = true;

      return { payload: parsed.data, usage };
    } catch (error) {
      const normalized = normalizeAnthropicError(error);
      this.logger.warn('Anthropic plan generation failed', {
        code: normalized.code,
        modelId,
        error: normalized.message,
      });
      if (!usageRecorded) {
        await this.deps.usageService.recordUsage({
          id: crypto.randomUUID(),
          providerId: this.id,
          modelId,
          operation: 'plan',
          inputTokens: billedInputTokens,
          outputTokens: billedOutputTokens,
          estimatedCostUsd:
            billedInputTokens > 0 || billedOutputTokens > 0
              ? estimateCoordinatorCostUsd(
                  modelId,
                  billedInputTokens,
                  billedOutputTokens,
                  config.pricingOverrides,
                )
              : null,
          durationMs: Date.now() - start,
          success: false,
          errorCode: normalized.code,
          timestamp: new Date().toISOString(),
        });
      }
      throw normalized;
    }
  }

  async evaluateResult(
    request: EvaluationRequest,
  ): Promise<CoordinatorCallResult<EvaluationPayload>> {
    const { client, config } = await this.getClientOrThrow({
      ...(request.timeoutMs ? { timeoutMs: request.timeoutMs } : {}),
    });
    const modelId = request.modelId?.trim() || config.modelId;
    const start = Date.now();
    let billedInputTokens = 0;
    let billedOutputTokens = 0;
    let usageRecorded = false;

    try {
      const response = await client.messages.create({
        model: modelId,
        max_tokens: 2048,
        system:
          'You are the result evaluator for AgentMultiplexer. ' +
          'Evaluate the task AgentReport strictly against its acceptanceCriteria and observed evidence. ' +
          'Do not approve work without concrete evidence. Return your verdict via submit_task_evaluation.',
        tools: [
          {
            name: 'submit_task_evaluation',
            description: 'Submit structured acceptance-criteria evaluation for a task.',
            input_schema: EVALUATION_TOOL_SCHEMA,
          },
        ],
        tool_choice: { type: 'tool', name: 'submit_task_evaluation' },
        messages: [
          {
            role: 'user',
            content: JSON.stringify({
              objective: request.objective,
              task: request.task,
              report: request.report,
            }),
          },
        ],
      });

      billedInputTokens = response.usage?.input_tokens ?? 0;
      billedOutputTokens = response.usage?.output_tokens ?? 0;

      const toolBlock = response.content.find(
        (block) => block.type === 'tool_use' && block.name === 'submit_task_evaluation',
      );
      if (!toolBlock) {
        throw new CoordinatorError(
          'INVALID_MODEL_OUTPUT',
          'Anthropic response did not contain a structured submit_task_evaluation tool call.',
          { providerId: this.id },
        );
      }

      const parsed = evaluationPayloadSchema.safeParse(toolBlock.input);
      if (!parsed.success) {
        throw new CoordinatorError(
          'INVALID_MODEL_OUTPUT',
          `Anthropic evaluation failed schema validation: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
          { providerId: this.id },
        );
      }

      const usage: CoordinatorUsageRecord = {
        id: crypto.randomUUID(),
        providerId: this.id,
        modelId,
        operation: 'evaluate',
        inputTokens: billedInputTokens,
        outputTokens: billedOutputTokens,
        estimatedCostUsd: estimateCoordinatorCostUsd(
          modelId,
          billedInputTokens,
          billedOutputTokens,
          config.pricingOverrides,
        ),
        durationMs: Date.now() - start,
        success: true,
        errorCode: null,
        timestamp: new Date().toISOString(),
      };
      await this.deps.usageService.recordUsage(usage);
      usageRecorded = true;

      return { payload: parsed.data, usage };
    } catch (error) {
      const normalized = normalizeAnthropicError(error);
      this.logger.warn('Anthropic result evaluation failed', {
        code: normalized.code,
        modelId,
        error: normalized.message,
      });
      if (!usageRecorded) {
        await this.deps.usageService.recordUsage({
          id: crypto.randomUUID(),
          providerId: this.id,
          modelId,
          operation: 'evaluate',
          inputTokens: billedInputTokens,
          outputTokens: billedOutputTokens,
          estimatedCostUsd:
            billedInputTokens > 0 || billedOutputTokens > 0
              ? estimateCoordinatorCostUsd(
                  modelId,
                  billedInputTokens,
                  billedOutputTokens,
                  config.pricingOverrides,
                )
              : null,
          durationMs: Date.now() - start,
          success: false,
          errorCode: normalized.code,
          timestamp: new Date().toISOString(),
        });
      }
      throw normalized;
    }
  }
}
