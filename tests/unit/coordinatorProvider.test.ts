import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectContextSnapshot } from '@shared/types';
import {
  ANTHROPIC_CREDENTIAL_KEY_ID,
  AnthropicCoordinator,
  type AnthropicClientLike,
} from '@main/services/coordinator/anthropicCoordinator';
import { CoordinatorError, type PlanningRequest } from '@main/services/coordinator/coordinatorProvider';
import { CoordinatorProviderRegistry } from '@main/services/coordinator/coordinatorProviderRegistry';
import { CoordinatorUsageService } from '@main/services/coordinator/coordinatorUsageService';
import { PreferencesService } from '@main/services/persistence/preferencesService';
import {
  CredentialVaultService,
  type SafeStorageAdapter,
} from '@main/services/security/credentialVaultService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-coord-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

const mockStorage: SafeStorageAdapter = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (p) => Buffer.from(p, 'utf8'),
  decryptStringAsync: async (b) => ({ shouldReEncrypt: false, result: b.toString('utf8') }),
};

const sampleContext: ProjectContextSnapshot = {
  projectId: '11111111-1111-4111-8111-111111111111',
  projectName: 'SampleRepo',
  rootPath: '/tmp/sample',
  directoryEntries: ['src/', 'package.json'],
  gitBranch: 'main',
  gitDirty: false,
  changedFiles: [],
  files: [{ relativePath: 'package.json', content: '{"name":"sample"}', sizeBytes: 17, truncated: false }],
  omittedFiles: [],
  totalBytes: 17,
  truncated: false,
  capturedAt: '2026-12-09T00:00:00.000Z',
};

const samplePlanningRequest: PlanningRequest = {
  objective: 'Add login validation and unit tests',
  projectContext: sampleContext,
  availableProviders: [
    {
      providerId: 'codex',
      displayName: 'Codex CLI',
      defaultRoleLabel: 'Researcher',
      installed: true,
      authState: 'authenticated',
      launchEligible: true,
      capabilities: {
        supportsHeadlessJson: true,
        supportsInteractivePty: true,
        supportsNativeResume: true,
      },
    },
  ],
  availableRoles: [
    { id: 'researcher', name: 'Researcher', description: 'Inspect code', readOnly: true },
    { id: 'developer', name: 'Developer', description: 'Write code', readOnly: false },
  ],
};

describe('AnthropicCoordinator & CoordinatorUsageService (Mocked SDK)', () => {
  it('returns actionable MISSING_CREDENTIALS error when no API key is configured', async () => {
    const dir = await makeTempDir();
    const vault = new CredentialVaultService(path.join(dir, 'vault.json'), mockStorage, 'darwin', {});
    const prefs = PreferencesService.createFromDirectory(dir);
    const usage = CoordinatorUsageService.createFromDirectory(dir);

    const anthropic = new AnthropicCoordinator({
      credentialVault: vault,
      preferencesService: prefs,
      usageService: usage,
    });
    const registry = new CoordinatorProviderRegistry([anthropic]);

    const avail = await registry.getOrThrow('anthropic').checkAvailability({ testConnection: true });
    expect(avail.configured).toBe(false);
    expect(avail.available).toBe(false);
    expect(avail.errorCode).toBe('MISSING_CREDENTIALS');

    await expect(anthropic.generatePlan(samplePlanningRequest)).rejects.toMatchObject({
      code: 'MISSING_CREDENTIALS',
      providerId: 'anthropic',
    });
  });

  it('generates valid structured plans, evaluates reports, and tracks real usage/cost', async () => {
    const dir = await makeTempDir();
    const vault = new CredentialVaultService(path.join(dir, 'vault.json'), mockStorage, 'darwin', {});
    await vault.setPersistentSecret(ANTHROPIC_CREDENTIAL_KEY_ID, 'sk-ant-api03-validmock12345');
    const prefs = PreferencesService.createFromDirectory(dir);
    const usage = CoordinatorUsageService.createFromDirectory(dir);

    const mockClient: AnthropicClientLike = {
      models: { list: vi.fn(async () => ({ data: [{ id: 'claude-sonnet-4-5' }] })) },
      messages: {
        create: vi.fn(async (params) => {
          const toolChoice = params.tool_choice as { name: string };
          if (toolChoice.name === 'submit_workflow_plan') {
            return {
              content: [
                {
                  type: 'tool_use',
                  name: 'submit_workflow_plan',
                  input: {
                    title: 'Auth Validation Plan',
                    summary: 'Research then implement validation',
                    risks: ['Check edge cases'],
                    tasks: [
                      {
                        id: 't1',
                        title: 'Inspect auth code',
                        description: 'Read existing auth files',
                        roleId: 'researcher',
                        priority: 'high',
                        dependencies: [],
                        acceptanceCriteria: ['List auth files'],
                        writeAccessRequired: false,
                        recommendedProviderId: 'codex',
                      },
                    ],
                  },
                },
              ],
              usage: { input_tokens: 1000, output_tokens: 500 },
            };
          }
          return {
            content: [
              {
                type: 'tool_use',
                name: 'submit_task_evaluation',
                input: {
                  verdict: 'approved',
                  summary: 'All criteria met.',
                  criteriaResults: [
                    { criterion: 'List auth files', met: true, evidence: 'src/auth.ts listed' },
                  ],
                  revisionFeedback: null,
                },
              },
            ],
            usage: { input_tokens: 400, output_tokens: 100 },
          };
        }),
      },
    };

    const anthropic = new AnthropicCoordinator({
      credentialVault: vault,
      preferencesService: prefs,
      usageService: usage,
      createClient: () => mockClient,
    });

    const conn = await anthropic.checkAvailability({ testConnection: true });
    expect(conn.available).toBe(true);

    const planResult = await anthropic.generatePlan(samplePlanningRequest);
    expect(planResult.payload.tasks).toHaveLength(1);
    expect(planResult.usage.inputTokens).toBe(1000);
    expect(planResult.usage.outputTokens).toBe(500);
    expect(planResult.usage.estimatedCostUsd).toBeGreaterThan(0);

    const evalResult = await anthropic.evaluateResult({
      objective: 'Add login validation',
      task: {
        id: 't1',
        title: 'Inspect auth code',
        description: 'Read existing auth files',
        roleId: 'researcher',
        acceptanceCriteria: ['List auth files'],
        writeAccessRequired: false,
      },
      report: {
        taskId: 't1',
        providerId: 'codex',
        summary: 'Found src/auth.ts',
        filesModified: [],
        commandsExecuted: [],
        testResults: [],
        unresolvedIssues: [],
        completionStatus: 'reported_complete',
        exitCode: 0,
        durationMs: 1200,
        evidence: ['src/auth.ts'],
        rawOutputExcerpt: 'src/auth.ts',
        createdAt: '2026-12-09T00:00:00.000Z',
      },
    });
    expect(evalResult.payload.verdict).toBe('approved');

    // Unknown model -> estimatedCostUsd must be null (never fabricated)
    const unknownModelPlan = await anthropic.generatePlan({
      ...samplePlanningRequest,
      modelId: 'custom-unpriced-model',
    });
    expect(unknownModelPlan.usage.estimatedCostUsd).toBeNull();

    const summary = await usage.getSummary('anthropic');
    expect(summary.totalRequests).toBe(4);
    expect(summary.totalInputTokens).toBe(2400);
    expect(summary.totalOutputTokens).toBe(1100);
  });

  it('normalizes 401 invalid key, 429 rate limits, timeouts, and rejects invalid model output via Zod', async () => {
    const dir = await makeTempDir();
    const vault = new CredentialVaultService(path.join(dir, 'vault.json'), mockStorage, 'darwin', {});
    await vault.setPersistentSecret(ANTHROPIC_CREDENTIAL_KEY_ID, 'sk-ant-api03-badkey999999');
    const prefs = PreferencesService.createFromDirectory(dir);
    const usage = CoordinatorUsageService.createFromDirectory(dir);

    let mode: '401' | '429' | 'timeout' | 'bad_output' = '401';
    const mockClient: AnthropicClientLike = {
      models: { list: vi.fn(async () => ({ data: [] })) },
      messages: {
        create: vi.fn(async () => {
          if (mode === '401') {
            throw Object.assign(
              new Error('401 invalid x-api-key sk-ant-api03-badkey999999'),
              { status: 401, name: 'AuthenticationError' },
            );
          }
          if (mode === '429') {
            throw Object.assign(new Error('Rate limit exceeded'), {
              status: 429,
              name: 'RateLimitError',
            });
          }
          if (mode === 'timeout') {
            throw Object.assign(new Error('Request timed out'), {
              name: 'APIConnectionTimeoutError',
            });
          }
          if (mode === 'bad_output') {
            return {
              content: [
                {
                  type: 'tool_use',
                  name: 'submit_workflow_plan',
                  input: { title: 'Broken', tasks: [] }, // invalid per Zod min(1)
                },
              ],
              usage: { input_tokens: 320, output_tokens: 95 },
            };
          }
          return {
            content: [], // missing tool_use block in evaluateResult
            usage: { input_tokens: 140, output_tokens: 45 },
          };
        }),
      },
    };

    const anthropic = new AnthropicCoordinator({
      credentialVault: vault,
      preferencesService: prefs,
      usageService: usage,
      createClient: () => mockClient,
    });

    try {
      await anthropic.generatePlan(samplePlanningRequest);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(CoordinatorError);
      const ce = err as CoordinatorError;
      expect(ce.code).toBe('INVALID_CREDENTIALS');
      expect(ce.message).not.toContain('sk-ant-api03-badkey999999');
    }

    mode = '429';
    await expect(anthropic.generatePlan(samplePlanningRequest)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      retryable: true,
    });

    mode = 'timeout';
    await expect(anthropic.generatePlan(samplePlanningRequest)).rejects.toMatchObject({
      code: 'TIMEOUT',
      retryable: true,
    });

    mode = 'bad_output';
    await expect(anthropic.generatePlan(samplePlanningRequest)).rejects.toMatchObject({
      code: 'INVALID_MODEL_OUTPUT',
    });

    const badOutputRecords = await usage.listRecent(50, 'anthropic');
    const lastPlanRecord = badOutputRecords[badOutputRecords.length - 1]!;
    expect(badOutputRecords).toHaveLength(4);
    expect(lastPlanRecord.success).toBe(false);
    expect(lastPlanRecord.errorCode).toBe('INVALID_MODEL_OUTPUT');
    expect(lastPlanRecord.inputTokens).toBe(320);
    expect(lastPlanRecord.outputTokens).toBe(95);
    expect(lastPlanRecord.estimatedCostUsd).toBeGreaterThan(0);

    mode = 'timeout';
    // Reuse a dedicated mode for missing tool block in evaluateResult
    (mockClient.messages.create as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      content: [],
      usage: { input_tokens: 140, output_tokens: 45 },
    });
    await expect(
      anthropic.evaluateResult({
        objective: 'Check evaluation usage capture',
        task: {
          id: 't1',
          title: 'Task',
          description: 'Desc',
          roleId: 'researcher',
          acceptanceCriteria: ['Done'],
          writeAccessRequired: false,
        },
        report: {
          taskId: 't1',
          providerId: 'codex',
          summary: 'Done',
          filesModified: [],
          commandsExecuted: [],
          testResults: [],
          unresolvedIssues: [],
          completionStatus: 'reported_complete',
          exitCode: 0,
          durationMs: 100,
          evidence: ['ok'],
          rawOutputExcerpt: 'ok',
          createdAt: '2026-12-09T00:00:00.000Z',
        },
      }),
    ).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' });

    const recordsAfterEval = await usage.listRecent(50, 'anthropic');
    expect(recordsAfterEval).toHaveLength(5);
    const evalFailRecord = recordsAfterEval[4]!;
    expect(evalFailRecord.operation).toBe('evaluate');
    expect(evalFailRecord.inputTokens).toBe(140);
    expect(evalFailRecord.outputTokens).toBe(45);
    expect(evalFailRecord.estimatedCostUsd).toBeGreaterThan(0);

    const summary = await usage.getSummary('anthropic');
    expect(summary.errorCount).toBe(5);
    expect(summary.rateLimitCount).toBe(1);
    expect(summary.totalInputTokens).toBe(460);
    expect(summary.totalOutputTokens).toBe(140);
  });
});
