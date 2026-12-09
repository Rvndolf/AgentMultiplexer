import type {
  AgentEnvironmentSlot,
  AgentRoleDefinition,
  EnvironmentAuthState,
  OrchestratedTask,
  ProviderCapabilities,
  ProviderId,
} from '@shared/types';
import type { ProviderRegistry } from '../agent/providerRegistry';

export interface AgentRoutingCandidate {
  providerId: ProviderId;
  displayName: string;
  accountId: string | null;
  installed: boolean;
  authState: EnvironmentAuthState;
  launchEligible: boolean;
  capabilities: Pick<
    ProviderCapabilities,
    'supportsHeadlessJson' | 'supportsInteractivePty' | 'headlessExecution'
  >;
  activeTaskCount: number;
}

export interface TaskRoutingOptions {
  requireHeadlessJson?: boolean;
  excludeProviderIds?: ProviderId[];
}

export interface RoutingCandidateEvaluation {
  providerId: ProviderId;
  eligible: boolean;
  score: number;
  reason: string;
}

export interface TaskRoutingDecision {
  routed: boolean;
  providerId: ProviderId | null;
  accountId: string | null;
  reason: string;
  considered: RoutingCandidateEvaluation[];
}

/**
 * Deterministic capability- and workload-aware task router.
 * Never depends on an LLM or fabricates provider availability.
 */
export class TaskRouter {
  static buildCandidatesFromEnvironments(
    slots: ReadonlyArray<AgentEnvironmentSlot>,
    providerRegistry: ProviderRegistry,
    activeCountsByProvider: ReadonlyMap<ProviderId, number> = new Map(),
    accountIdsByProvider: ReadonlyMap<ProviderId, string | null> = new Map(),
  ): AgentRoutingCandidate[] {
    return slots.map((slot) => {
      const adapter = providerRegistry.get(slot.providerId);
      const caps = adapter?.getCapabilities();
      return {
        providerId: slot.providerId,
        displayName: slot.displayName,
        accountId: accountIdsByProvider.get(slot.providerId) ?? null,
        installed: slot.installState === 'installed',
        authState: slot.authState,
        launchEligible: slot.readiness?.launchEligible ?? false,
        capabilities: {
          supportsHeadlessJson: caps?.supportsHeadlessJson ?? false,
          supportsInteractivePty: caps?.supportsInteractivePty ?? false,
          ...(caps?.headlessExecution ? { headlessExecution: { ...caps.headlessExecution } } : {}),
        },
        activeTaskCount: activeCountsByProvider.get(slot.providerId) ?? 0,
      };
    });
  }

  routeTask(
    task: Pick<OrchestratedTask, 'id' | 'roleId' | 'assignedProviderId'> & {
      writeAccessRequired?: boolean;
    },
    role: AgentRoleDefinition,
    candidates: ReadonlyArray<AgentRoutingCandidate>,
    options: TaskRoutingOptions = {},
  ): TaskRoutingDecision {
    const requireHeadlessJson = options.requireHeadlessJson ?? true;
    const excluded = new Set<ProviderId>(options.excludeProviderIds ?? []);

    const considered: RoutingCandidateEvaluation[] = [];
    const eligibleEntries: Array<{
      candidate: AgentRoutingCandidate;
      score: number;
      reasons: string[];
    }> = [];

    for (const candidate of candidates) {
      if (excluded.has(candidate.providerId)) {
        considered.push({
          providerId: candidate.providerId,
          eligible: false,
          score: -1,
          reason: 'Excluded from routing options',
        });
        continue;
      }
      if (!candidate.installed) {
        considered.push({
          providerId: candidate.providerId,
          eligible: false,
          score: -1,
          reason: 'CLI not installed',
        });
        continue;
      }
      if (candidate.authState === 'unauthenticated') {
        considered.push({
          providerId: candidate.providerId,
          eligible: false,
          score: -1,
          reason: 'Provider is unauthenticated',
        });
        continue;
      }
      if (!candidate.launchEligible) {
        considered.push({
          providerId: candidate.providerId,
          eligible: false,
          score: -1,
          reason: `Provider not launch-eligible (authState=${candidate.authState})`,
        });
        continue;
      }
      if (requireHeadlessJson && !candidate.capabilities.supportsHeadlessJson) {
        considered.push({
          providerId: candidate.providerId,
          eligible: false,
          score: -1,
          reason: 'Provider does not support non-interactive headless JSON execution',
        });
        continue;
      }
      if (
        task.writeAccessRequired &&
        candidate.capabilities.headlessExecution &&
        !candidate.capabilities.headlessExecution.write
      ) {
        considered.push({
          providerId: candidate.providerId,
          eligible: false,
          score: -1,
          reason: 'Provider does not support headless write execution',
        });
        continue;
      }
      if (
        !task.writeAccessRequired &&
        candidate.capabilities.headlessExecution &&
        !candidate.capabilities.headlessExecution.readOnly
      ) {
        considered.push({
          providerId: candidate.providerId,
          eligible: false,
          score: -1,
          reason: 'Provider does not support headless read-only execution',
        });
        continue;
      }

      let score = 0;
      const reasons: string[] = [];

      if (task.assignedProviderId === candidate.providerId) {
        score += 40;
        reasons.push('preferred in plan (+40)');
      }

      const prefIdx = role.preferredProviders.indexOf(candidate.providerId);
      if (prefIdx >= 0) {
        const prefBonus = Math.max(0, 30 - prefIdx * 10);
        score += prefBonus;
        reasons.push(`${role.name} role match #${prefIdx + 1} (+${prefBonus})`);
      }

      if (candidate.authState === 'authenticated') {
        score += 15;
        reasons.push('authenticated (+15)');
      }

      if (candidate.activeTaskCount > 0) {
        const penalty = candidate.activeTaskCount * 10;
        score -= penalty;
        reasons.push(`active workload=${candidate.activeTaskCount} (-${penalty})`);
      }

      considered.push({
        providerId: candidate.providerId,
        eligible: true,
        score,
        reason: reasons.join(', ') || 'eligible baseline',
      });
      eligibleEntries.push({ candidate, score, reasons });
    }

    if (eligibleEntries.length === 0) {
      return {
        routed: false,
        providerId: null,
        accountId: null,
        reason: `No eligible provider available for role "${role.name}": ${considered
          .map((c) => `${c.providerId} (${c.reason})`)
          .join('; ')}`,
        considered,
      };
    }

    eligibleEntries.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.candidate.providerId.localeCompare(b.candidate.providerId);
    });

    const winner = eligibleEntries[0]!;
    return {
      routed: true,
      providerId: winner.candidate.providerId,
      accountId: winner.candidate.accountId,
      reason: `Selected ${winner.candidate.displayName} (score=${winner.score}: ${winner.reasons.join(', ') || 'baseline'})`,
      considered,
    };
  }
}
