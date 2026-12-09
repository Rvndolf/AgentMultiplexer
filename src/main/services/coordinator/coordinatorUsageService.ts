import path from 'node:path';
import { z } from 'zod';
import type {
  CoordinatorModelUsageSummary,
  CoordinatorProviderId,
  CoordinatorUsageRecord,
  CoordinatorUsageSummary,
  StorageRepository,
} from '@shared/types';
import { JsonStorageRepository } from '../persistence/jsonRepository';

const coordinatorUsageRecordSchema = z
  .object({
    id: z.string(),
    providerId: z.string().min(1),
    modelId: z.string().min(1),
    operation: z.enum(['plan', 'evaluate', 'test_connection']),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    estimatedCostUsd: z.number().nonnegative().nullable(),
    durationMs: z.number().int().nonnegative(),
    success: z.boolean(),
    errorCode: z
      .enum([
        'MISSING_CREDENTIALS',
        'INVALID_CREDENTIALS',
        'RATE_LIMITED',
        'TIMEOUT',
        'NETWORK_ERROR',
        'INVALID_MODEL_OUTPUT',
        'PROVIDER_UNAVAILABLE',
        'UNSUPPORTED_PROVIDER',
        'STORAGE_UNAVAILABLE',
        'UNKNOWN',
      ])
      .nullable()
      .optional(),
    timestamp: z.string(),
  })
  .strict();

const coordinatorUsageListSchema = z.array(coordinatorUsageRecordSchema);

const MAX_USAGE_RECORDS = 500;

export class CoordinatorUsageService {
  private cached: CoordinatorUsageRecord[] | null = null;

  constructor(private readonly repository: StorageRepository<CoordinatorUsageRecord[]>) {}

  static createFromDirectory(storageDir: string): CoordinatorUsageService {
    const filePath = path.join(storageDir, 'coordinator-usage.json');
    const repo = new JsonStorageRepository<CoordinatorUsageRecord[]>(
      filePath,
      coordinatorUsageListSchema,
      () => [],
    );
    return new CoordinatorUsageService(repo);
  }

  async listRecent(limit = 50, providerId?: CoordinatorProviderId): Promise<CoordinatorUsageRecord[]> {
    const all = await this.loadAll();
    const filtered = providerId ? all.filter((r) => r.providerId === providerId) : all;
    return filtered.slice(-Math.max(1, limit)).map((r) => ({ ...r }));
  }

  async recordUsage(record: CoordinatorUsageRecord): Promise<void> {
    const current = await this.loadAll();
    const next = [...current, record].slice(-MAX_USAGE_RECORDS);
    await this.repository.save(next);
    this.cached = next;
  }

  async getSummary(providerId?: CoordinatorProviderId): Promise<CoordinatorUsageSummary> {
    const all = await this.loadAll();
    const filtered = providerId ? all.filter((r) => r.providerId === providerId) : all;

    let totalRequests = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let errorCount = 0;
    let rateLimitCount = 0;
    let lastRequestAt: string | null = null;
    let pricedCostSum = 0;
    let hasAnyPricedCost = false;
    let hasUnknownCostWithTokens = false;

    const byModel: Record<string, CoordinatorModelUsageSummary> = {};

    for (const rec of filtered) {
      totalRequests += 1;
      totalInputTokens += rec.inputTokens;
      totalOutputTokens += rec.outputTokens;
      if (!rec.success) {
        errorCount += 1;
      }
      if (rec.errorCode === 'RATE_LIMITED') {
        rateLimitCount += 1;
      }
      if (!lastRequestAt || rec.timestamp > lastRequestAt) {
        lastRequestAt = rec.timestamp;
      }

      const existingModel = byModel[rec.modelId] ?? {
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: null,
      };
      existingModel.requests += 1;
      existingModel.inputTokens += rec.inputTokens;
      existingModel.outputTokens += rec.outputTokens;

      if (rec.estimatedCostUsd !== null) {
        hasAnyPricedCost = true;
        pricedCostSum += rec.estimatedCostUsd;
        existingModel.estimatedCostUsd = Number(
          ((existingModel.estimatedCostUsd ?? 0) + rec.estimatedCostUsd).toFixed(6),
        );
      } else if (rec.inputTokens > 0 || rec.outputTokens > 0) {
        hasUnknownCostWithTokens = true;
      }

      byModel[rec.modelId] = existingModel;
    }

    const totalEstimatedCostUsd =
      hasAnyPricedCost && !hasUnknownCostWithTokens ? Number(pricedCostSum.toFixed(6)) : null;

    return {
      totalRequests,
      totalInputTokens,
      totalOutputTokens,
      totalEstimatedCostUsd,
      errorCount,
      rateLimitCount,
      lastRequestAt,
      byModel,
    };
  }

  async reset(): Promise<void> {
    await this.repository.save([]);
    this.cached = [];
  }

  private async loadAll(): Promise<CoordinatorUsageRecord[]> {
    if (!this.cached) {
      this.cached = await this.repository.load();
    }
    return this.cached;
  }
}
