import type { CoordinatorModelPricing } from '@shared/types';

/**
 * Default USD per 1M token pricing estimates for common coordinator models.
 * Users can override or add models via PreferencesService (`coordinator.pricingOverrides`).
 * Unknown models return `null` rather than fabricating costs.
 */
export const DEFAULT_COORDINATOR_PRICING: Record<string, CoordinatorModelPricing> = {
  'claude-sonnet-4-5': { inputPerMillionUsd: 3, outputPerMillionUsd: 15 },
  'claude-sonnet-4-5-20250929': { inputPerMillionUsd: 3, outputPerMillionUsd: 15 },
  'claude-opus-4-5': { inputPerMillionUsd: 5, outputPerMillionUsd: 25 },
  'claude-haiku-4-5': { inputPerMillionUsd: 1, outputPerMillionUsd: 5 },
  'claude-3-7-sonnet-latest': { inputPerMillionUsd: 3, outputPerMillionUsd: 15 },
  'claude-3-5-sonnet-latest': { inputPerMillionUsd: 3, outputPerMillionUsd: 15 },
  'claude-3-5-haiku-latest': { inputPerMillionUsd: 0.8, outputPerMillionUsd: 4 },
};

export function resolveModelPricing(
  modelId: string,
  overrides?: Record<string, CoordinatorModelPricing>,
): CoordinatorModelPricing | null {
  const override = overrides?.[modelId];
  if (override) {
    return override;
  }
  const exact = DEFAULT_COORDINATOR_PRICING[modelId];
  if (exact) {
    return exact;
  }
  // Match dated snapshots to base family prefix when exact snapshot is not overridden
  for (const [key, pricing] of Object.entries(DEFAULT_COORDINATOR_PRICING)) {
    if (modelId.startsWith(`${key}-`)) {
      return pricing;
    }
  }
  return null;
}

export function estimateCoordinatorCostUsd(
  modelId: string,
  inputTokens: number,
  outputTokens: number,
  overrides?: Record<string, CoordinatorModelPricing>,
): number | null {
  const pricing = resolveModelPricing(modelId, overrides);
  if (!pricing) {
    return null;
  }
  const inputCost = (Math.max(0, inputTokens) / 1_000_000) * pricing.inputPerMillionUsd;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * pricing.outputPerMillionUsd;
  return Number((inputCost + outputCost).toFixed(6));
}
