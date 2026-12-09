import type {
  AccountProfile,
  AgentEnvironmentSlot,
  EnvironmentAuthMethod,
  EnvironmentAuthState,
  EnvironmentTerminalState,
  ProjectMetadata,
  ProviderId,
  TerminalSession,
} from '@shared/types';
import { AppLogger } from '../logging/logger';
import type { PreferencesService } from '../persistence/preferencesService';
import type { TerminalManager } from '../terminal/terminalManager';
import type { AccountManager } from './accountManager';
import type { ProviderAvailabilityResult } from './providerAdapter';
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

function mapAvailabilityToAuthState(
  availability: ProviderAvailabilityResult['availability'],
): EnvironmentAuthState {
  switch (availability) {
    case 'available':
      return 'authenticated';
    case 'unauthenticated':
      return 'unauthenticated';
    case 'rate_limited':
      return 'rate_limited';
    case 'error':
      return 'check_failed';
    case 'unknown':
    default:
      return 'unknown';
  }
}

function shouldLaunchCliForAuthState(authState: EnvironmentAuthState): boolean {
  return (
    authState === 'authenticated' ||
    authState === 'rate_limited' ||
    authState === 'check_unavailable' ||
    authState === 'unknown'
  );
}

export interface EnsureEnvironmentsOptions {
  forceRefresh?: boolean;
  respawnExited?: boolean;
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
    options: EnsureEnvironmentsOptions = {},
  ): Promise<AgentEnvironmentSlot[]> {
    const inFlight = this.pendingByProject.get(project.id);
    if (inFlight) {
      if (!options.forceRefresh && !options.respawnExited) {
        return inFlight;
      }
      await inFlight.catch(() => {});
    }

    const work = this.initializeForProject(project, options).finally(() => {
      if (this.pendingByProject.get(project.id) === work) {
        this.pendingByProject.delete(project.id);
      }
    });

    this.pendingByProject.set(project.id, work);
    return work;
  }

  async refreshProjectEnvironments(
    project: Pick<ProjectMetadata, 'id' | 'name' | 'rootPath'>,
    options: { respawnExited?: boolean } = {},
  ): Promise<AgentEnvironmentSlot[]> {
    return this.ensureProjectEnvironments(project, {
      forceRefresh: true,
      respawnExited: options.respawnExited ?? false,
    });
  }

  /**
   * Launches an explicit, user-triggered login terminal for a provider using its
   * official adapter login spec. Never called automatically during init.
   */
  async launchProviderLogin(
    project: Pick<ProjectMetadata, 'id' | 'name' | 'rootPath'>,
    providerId: ProviderId,
  ): Promise<TerminalSession> {
    const adapter = this.deps.providerRegistry.getOrThrow(providerId);
    const prefs = await this.deps.preferencesService.get();
    const customPath = providerId === 'antigravity' ? prefs.antigravityCliPath : undefined;
    const accounts = await this.deps.accountManager.list(providerId);
    const now = new Date().toISOString();
    const targetAccount: AccountProfile = accounts[0] ?? {
      id: 'default',
      providerId,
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
    const envOverrides = this.deps.accountManager.buildProcessEnvOverrides(accounts[0] ?? null);
    const spec = await adapter.buildLoginSpec(
      project.rootPath,
      targetAccount,
      envOverrides,
      customPath,
    );

    return this.deps.terminalManager.create({
      title: `${adapter.displayName} Login · ${project.name}`,
      cwd: spec.cwd,
      shell: spec.executable,
      args: spec.args,
      envOverrides: spec.envOverrides,
      projectId: project.id,
      providerId,
      slotRole: 'login',
      accountProfileId: accounts[0]?.id ?? null,
    });
  }

  private async initializeForProject(
    project: Pick<ProjectMetadata, 'id' | 'name' | 'rootPath'>,
    options: EnsureEnvironmentsOptions,
  ): Promise<AgentEnvironmentSlot[]> {
    const prefs = await this.deps.preferencesService.get();
    const adapters = this.deps.providerRegistry.listAdapters();
    const existingSessions = this.deps.terminalManager.list();

    const results: AgentEnvironmentSlot[] = [];

    for (const adapter of adapters) {
      const id = this.slotKey(project.id, adapter.providerId);
      const existing = this.slots.get(id);

      const reusable = existingSessions.find(
        (t) =>
          (t.status === 'running' || t.status === 'starting') &&
          (t.id === existing?.terminalId ||
            (t.projectId === project.id &&
              t.providerId === adapter.providerId &&
              t.slotRole === 'environment')),
      );

      if (
        !options.forceRefresh &&
        existing &&
        reusable &&
        existing.installState === 'installed' &&
        existing.authState === 'authenticated'
      ) {
        const reused: AgentEnvironmentSlot =
          existing.terminalId === reusable.id
            ? { ...existing }
            : {
                ...existing,
                terminalId: reusable.id,
                terminalState: reusable.status === 'starting' ? 'starting' : 'cli_running',
                updatedAt: new Date().toISOString(),
              };
        results.push(reused);
        continue;
      }

      const now = new Date().toISOString();
      const baseSlot: AgentEnvironmentSlot = {
        id,
        projectId: project.id,
        providerId: adapter.providerId,
        displayName: adapter.displayName,
        defaultRoleLabel: defaultRoleForProvider(adapter.providerId),
        workingDirectory: project.rootPath,
        terminalId: reusable?.id ?? existing?.terminalId ?? null,
        version: existing?.version ?? null,
        executablePath: existing?.executablePath ?? null,
        installState: existing?.installState ?? 'checking',
        authState: existing?.authState ?? 'unknown',
        authMethod: existing?.authMethod ?? null,
        authCheckedAt: existing?.authCheckedAt ?? null,
        terminalState: reusable
          ? reusable.status === 'starting'
            ? 'starting'
            : 'cli_running'
          : (existing?.terminalState ?? 'not_created'),
        executionState: 'idle',
        modelVerificationState: existing?.modelVerificationState ?? 'unverified',
        diagnosticWarning: existing?.diagnosticWarning ?? null,
        detail: existing?.detail ?? `Checking ${adapter.displayName} environment...`,
        updatedAt: now,
      };
      if (!existing) {
        this.emitSlot(baseSlot);
      }

      const customPath =
        adapter.providerId === 'antigravity' ? prefs.antigravityCliPath : undefined;

      let detected;
      try {
        detected = await adapter.detectCli(customPath);
      } catch (error) {
        const errored: AgentEnvironmentSlot = {
          ...baseSlot,
          version: null,
          executablePath: null,
          terminalId: reusable?.id ?? null,
          installState: 'probe_error',
          terminalState: reusable ? baseSlot.terminalState : 'not_created',
          detail: error instanceof Error ? error.message : 'CLI detection failed.',
          updatedAt: new Date().toISOString(),
        };
        this.emitSlot(errored);
        results.push({ ...errored });
        continue;
      }

      if (!detected.installed) {
        const missingSlot: AgentEnvironmentSlot = {
          ...baseSlot,
          version: null,
          executablePath: null,
          terminalId: null,
          installState: 'missing',
          authState: 'unknown',
          authMethod: null,
          terminalState: 'not_created',
          diagnosticWarning: null,
          detail: detected.errorMessage ?? `${adapter.displayName} CLI is not installed.`,
          updatedAt: new Date().toISOString(),
        };
        this.emitSlot(missingSlot);
        results.push({ ...missingSlot });
        continue;
      }

      const accounts = await this.deps.accountManager.list(adapter.providerId);
      const activeAccount = accounts[0] ?? null;
      const envOverrides = this.deps.accountManager.buildProcessEnvOverrides(activeAccount);

      let authState: EnvironmentAuthState = 'check_unavailable';
      let authMethod: EnvironmentAuthMethod | null = null;
      let authCheckedAt: string | null = null;
      let diagnosticWarning: string | null = null;
      let detail = `${adapter.displayName} CLI installed${detected.version ? ` (v${detected.version})` : ''}`;

      if (adapter.getCapabilities().supportsAvailabilityReporting) {
        const probeAccount: AccountProfile = activeAccount ?? {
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

        try {
          const availability = await adapter.checkAccountStatus(
            probeAccount,
            envOverrides,
            customPath,
          );
          authCheckedAt = new Date().toISOString();
          authState = mapAvailabilityToAuthState(availability.availability);
          authMethod = availability.authMethod ?? null;
          diagnosticWarning = availability.diagnosticWarning ?? null;
          detail = availability.detail ?? detail;
        } catch (error) {
          authCheckedAt = new Date().toISOString();
          authState = 'check_failed';
          detail = error instanceof Error ? error.message : 'Authentication status check failed.';
          this.logger.warn('Auth probe threw during environment init', {
            providerId: adapter.providerId,
            error: detail,
          });
        }
      }

      let terminalId = reusable?.id ?? null;
      let terminalState: EnvironmentTerminalState = reusable
        ? reusable.status === 'starting'
          ? 'starting'
          : 'cli_running'
        : 'not_created';

      const wasIntentionallyClosed =
        !reusable &&
        existing &&
        (existing.terminalState === 'exited' || existing.terminalState === 'error') &&
        !options.respawnExited;

      if (!terminalId && !wasIntentionallyClosed && shouldLaunchCliForAuthState(authState)) {
        try {
          const spec = await adapter.buildLaunchSpec({
            workingDirectory: project.rootPath,
            account: activeAccount,
            accountEnvOverrides: envOverrides,
            customExecutablePath: customPath,
          });
          const session = await this.deps.terminalManager.create({
            title: `${adapter.displayName} · ${project.name}`,
            cwd: spec.cwd,
            shell: spec.executable,
            args: spec.args,
            envOverrides: spec.envOverrides,
            projectId: project.id,
            providerId: adapter.providerId,
            slotRole: 'environment',
            accountProfileId: activeAccount?.id ?? null,
          });
          terminalId = session.id;
          terminalState = session.status === 'starting' ? 'starting' : 'cli_running';
        } catch (error) {
          terminalId = null;
          terminalState = 'error';
          detail =
            error instanceof Error
              ? error.message
              : `Failed to launch ${adapter.displayName} CLI.`;
        }
      } else if (!terminalId && wasIntentionallyClosed) {
        terminalState = existing.terminalState;
      }

      const finalSlot: AgentEnvironmentSlot = {
        ...baseSlot,
        version: detected.version,
        executablePath: detected.executablePath,
        terminalId,
        installState: 'installed',
        authState,
        authMethod,
        authCheckedAt,
        terminalState,
        executionState: 'idle',
        modelVerificationState: 'unverified',
        diagnosticWarning,
        detail,
        updatedAt: new Date().toISOString(),
      };
      this.emitSlot(finalSlot);
      results.push({ ...finalSlot });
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
        terminalState: exitCode === 0 ? 'exited' : 'error',
        executionState: 'idle',
        detail: `${slot.displayName} CLI process exited (code ${exitCode}).`,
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
