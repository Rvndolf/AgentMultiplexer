import type {
  AccountProfile,
  AgentEnvironmentSlot,
  ProjectMetadata,
  ProviderId,
} from '@shared/types';
import { AppLogger } from '../logging/logger';
import type { PreferencesService } from '../persistence/preferencesService';
import type { TerminalManager } from '../terminal/terminalManager';
import type { AccountManager } from './accountManager';
import type { ProviderRegistry } from './providerRegistry';

function defaultRoleForProvider(providerId: ProviderId): string {
  switch (providerId) {
    case 'antigravity':
      return 'Builder';
    case 'codex':
      return 'Researcher';
    case 'opencode':
      return 'Review & Docs';
    default:
      return 'Agent';
  }
}

export interface AgentEnvironmentDependencies {
  providerRegistry: ProviderRegistry;
  terminalManager: TerminalManager;
  preferencesService: PreferencesService;
  accountManager: AccountManager;
  onSlotUpdated?: (slot: AgentEnvironmentSlot) => void;
}

/**
 * Maintains one idempotent managed execution environment slot per configured
 * provider (`antigravity`, `codex`, `opencode`) per active project workspace.
 */
export class AgentEnvironmentManager {
  private readonly logger = new AppLogger('agent:environments');
  private readonly slots = new Map<string, AgentEnvironmentSlot>();
  private readonly pendingByProject = new Map<string, Promise<AgentEnvironmentSlot[]>>();

  constructor(private readonly deps: AgentEnvironmentDependencies) {}

  private slotKey(projectId: string, providerId: ProviderId): string {
    return `${projectId}::${providerId}`;
  }

  private emitSlot(slot: AgentEnvironmentSlot): void {
    this.slots.set(slot.id, slot);
    this.deps.onSlotUpdated?.({ ...slot });
  }

  list(projectId?: string): AgentEnvironmentSlot[] {
    const all = Array.from(this.slots.values());
    const filtered = projectId ? all.filter((s) => s.projectId === projectId) : all;
    return filtered.map((s) => ({ ...s }));
  }

  /**
   * Idempotently ensures one environment slot per registered provider for `project`.
   * Concurrent calls for the same project await the same in-flight promise.
   */
  async ensureProjectEnvironments(
    project: Pick<ProjectMetadata, 'id' | 'name' | 'rootPath'>,
  ): Promise<AgentEnvironmentSlot[]> {
    const inFlight = this.pendingByProject.get(project.id);
    if (inFlight) {
      return inFlight;
    }

    const work = this.initializeForProject(project).finally(() => {
      if (this.pendingByProject.get(project.id) === work) {
        this.pendingByProject.delete(project.id);
      }
    });

    this.pendingByProject.set(project.id, work);
    return work;
  }

  private async initializeForProject(
    project: Pick<ProjectMetadata, 'id' | 'name' | 'rootPath'>,
  ): Promise<AgentEnvironmentSlot[]> {
    const prefs = await this.deps.preferencesService.get();
    const adapters = this.deps.providerRegistry.listAdapters();
    const existingSessions = this.deps.terminalManager.list();

    const results: AgentEnvironmentSlot[] = [];

    for (const adapter of adapters) {
      const id = this.slotKey(project.id, adapter.providerId);
      const existing = this.slots.get(id);

      if (existing && existing.terminalId) {
        const bound = existingSessions.find((t) => t.id === existing.terminalId);
        if (bound && (bound.status === 'running' || bound.status === 'starting')) {
          results.push({ ...existing });
          continue;
        }
      }

      const now = new Date().toISOString();
      const baseSlot: AgentEnvironmentSlot = {
        id,
        projectId: project.id,
        providerId: adapter.providerId,
        displayName: adapter.displayName,
        defaultRoleLabel: defaultRoleForProvider(adapter.providerId),
        workingDirectory: project.rootPath,
        terminalId: existing?.terminalId ?? null,
        installed: existing?.installed ?? false,
        executablePath: existing?.executablePath ?? null,
        status: 'initializing',
        detail: `Checking ${adapter.displayName} environment...`,
        updatedAt: now,
      };
      this.emitSlot(baseSlot);

      const customPath =
        adapter.providerId === 'antigravity' ? prefs.antigravityCliPath : undefined;

      let detected;
      try {
        detected = await adapter.detectCli(customPath);
      } catch (error) {
        const errored: AgentEnvironmentSlot = {
          ...baseSlot,
          installed: false,
          terminalId: null,
          status: 'error',
          detail: error instanceof Error ? error.message : 'CLI detection failed.',
          updatedAt: new Date().toISOString(),
        };
        this.emitSlot(errored);
        results.push({ ...errored });
        continue;
      }

      if (!detected.installed) {
        const unavailable: AgentEnvironmentSlot = {
          ...baseSlot,
          installed: false,
          executablePath: null,
          terminalId: null,
          status: 'unavailable',
          detail: detected.errorMessage ?? `${adapter.displayName} CLI is not installed.`,
          updatedAt: new Date().toISOString(),
        };
        this.emitSlot(unavailable);
        results.push({ ...unavailable });
        continue;
      }

      // Check auth cleanly when provider adapter supports verification, never crashing.
      let authStatus: 'ready' | 'unauthenticated' = 'ready';
      let authDetail = `${adapter.displayName} (${detected.executablePath}) ready`;

      if (adapter.getCapabilities().supportsAvailabilityReporting) {
        try {
          const accounts = await this.deps.accountManager.list(adapter.providerId);
          const probeAccount: AccountProfile = accounts[0] ?? {
            id: 'default',
            providerId: adapter.providerId,
            label: 'Default',
            identifierHint: null,
            authMode: 'cli-managed',
            profilePath: null,
            envVarKeyRef: null,
            availability: 'unknown',
            availabilityDetail: null,
            lastCheckedAt: null,
            createdAt: now,
          };
          const envOverrides = this.deps.accountManager.buildProcessEnvOverrides(
            accounts[0] ?? null,
          );
          const availability = await adapter.checkAccountStatus(
            probeAccount,
            envOverrides,
            customPath,
          );
          if (availability.availability === 'unauthenticated') {
            authStatus = 'unauthenticated';
            authDetail = availability.detail ?? `${adapter.displayName} requires authentication.`;
          } else if (availability.availability === 'rate_limited') {
            authDetail = availability.detail ?? authDetail;
          }
        } catch (error) {
          this.logger.warn('Non-fatal auth probe error during environment init', {
            providerId: adapter.providerId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      // Reuse any running terminal already owned by (project.id, adapter.providerId).
      const reusable = existingSessions.find(
        (t) =>
          t.projectId === project.id &&
          t.providerId === adapter.providerId &&
          (t.status === 'running' || t.status === 'starting'),
      );

      let terminalId = reusable?.id ?? null;
      if (!terminalId) {
        try {
          const session = await this.deps.terminalManager.create({
            title: `${adapter.displayName} · ${project.name}`,
            cwd: project.rootPath,
            projectId: project.id,
            providerId: adapter.providerId,
          });
          terminalId = session.id;
        } catch (error) {
          const spawnFailed: AgentEnvironmentSlot = {
            ...baseSlot,
            installed: true,
            executablePath: detected.executablePath,
            terminalId: null,
            status: 'error',
            detail:
              error instanceof Error ? error.message : 'Failed to initialize environment shell.',
            updatedAt: new Date().toISOString(),
          };
          this.emitSlot(spawnFailed);
          results.push({ ...spawnFailed });
          continue;
        }
      }

      const readySlot: AgentEnvironmentSlot = {
        ...baseSlot,
        installed: true,
        executablePath: detected.executablePath,
        terminalId,
        status: authStatus,
        detail: authDetail,
        updatedAt: new Date().toISOString(),
      };
      this.emitSlot(readySlot);
      results.push({ ...readySlot });
    }

    return results;
  }

  handleTerminalExit(terminalId: string, exitCode: number): void {
    for (const [id, slot] of this.slots.entries()) {
      if (slot.terminalId !== terminalId) {
        continue;
      }
      const next: AgentEnvironmentSlot = {
        ...slot,
        terminalId: null,
        status: exitCode === 0 ? 'stopped' : 'error',
        detail: `Environment process exited (code ${exitCode}).`,
        updatedAt: new Date().toISOString(),
      };
      this.slots.set(id, next);
      this.deps.onSlotUpdated?.({ ...next });
    }
  }

  releaseProject(projectId: string): void {
    for (const [id, slot] of this.slots.entries()) {
      if (slot.projectId !== projectId) {
        continue;
      }
      if (slot.terminalId) {
        this.deps.terminalManager.kill(slot.terminalId);
      }
      this.slots.delete(id);
    }
  }

  disposeAll(): void {
    this.slots.clear();
    this.pendingByProject.clear();
  }
}
