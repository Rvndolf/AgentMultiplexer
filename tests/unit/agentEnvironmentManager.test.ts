import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AccountProfile,
  ProviderCapabilities,
  ProviderCliLaunchPolicy,
  ProviderInfo,
} from '@shared/types';
import { AccountManager } from '@main/services/agent/accountManager';
import { AgentEnvironmentManager } from '@main/services/agent/agentEnvironmentManager';
import {
  evaluateProviderLaunchEligibility,
  type ProviderAdapter,
  type ProviderAvailabilityResult,
} from '@main/services/agent/providerAdapter';
import { ProviderRegistry } from '@main/services/agent/providerRegistry';
import { PreferencesService } from '@main/services/persistence/preferencesService';
import { TerminalManager, type PtyProcessHandle } from '@main/services/terminal/terminalManager';

class StubPty implements PtyProcessHandle {
  public killed = false;
  private exitListeners: Array<(e: { exitCode: number; signal?: number }) => void> = [];
  constructor(public readonly pid: number) {}
  write(): void {}
  resize(): void {}
  kill(): void {
    this.killed = true;
  }
  onData() {
    return { dispose: () => {} };
  }
  onExit(listener: (e: { exitCode: number; signal?: number }) => void) {
    this.exitListeners.push(listener);
    return { dispose: () => {} };
  }
  emitExit(code: number): void {
    for (const l of this.exitListeners) l({ exitCode: code });
  }
}

const baseCaps: ProviderCapabilities = {
  supportsInteractivePty: true,
  supportsHeadlessJson: true,
  supportsAcp: false,
  supportsAccountProfiles: true,
  supportsAuthLoginCommand: true,
  supportsConversationDiscovery: false,
  supportsNativeResume: true,
  supportsCrossAccountResume: 'unknown',
  supportsMcpConfig: true,
  supportsModelSelection: true,
  supportsAvailabilityReporting: true,
};

function makeFakeAdapter(
  providerId: string,
  displayName: string,
  installed: boolean,
  getAvailability: () => ProviderAvailabilityResult = () => ({
    availability: 'available',
    authMethod: 'cli_managed',
    diagnosticWarning: null,
    detail: 'OK',
  }),
  cliLaunchPolicy?: ProviderCliLaunchPolicy,
): ProviderAdapter {
  const cliBinary =
    providerId === 'antigravity'
      ? '/opt/homebrew/bin/agy'
      : `/opt/homebrew/bin/${providerId}`;
  const caps: ProviderCapabilities = {
    ...baseCaps,
    ...(cliLaunchPolicy ? { cliLaunchPolicy } : {}),
  };
  return {
    providerId,
    displayName,
    getCapabilities: () => ({ ...caps }),
    detectCli: async (): Promise<ProviderInfo> => ({
      providerId,
      displayName,
      installed,
      version: installed ? '1.0.0' : null,
      executablePath: installed ? cliBinary : null,
      capabilities: { ...caps },
      checkedAt: new Date().toISOString(),
      ...(installed ? {} : { errorMessage: `${displayName} CLI was not found.` }),
    }),
    checkAccountStatus: async () => getAvailability(),
    evaluateLaunchEligibility: (input) => evaluateProviderLaunchEligibility(caps, input),
    buildLoginSpec: async (cwd, _acct, envOverrides) => ({
      executable: cliBinary,
      args: ['login'],
      envOverrides,
      cwd,
    }),
    buildLaunchSpec: async (input) => ({
      executable: cliBinary,
      args: [],
      envOverrides: input.accountEnvOverrides,
      cwd: input.workingDirectory,
    }),
  };
}

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('Phase 3C.1 AgentEnvironmentManager', () => {
  it('launches real provider CLIs idempotently without auto-login, isolates projects, and refreshes auth without restarting running PTYs', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-env-'));
    const projA = path.join(dir, 'proj-a');
    const projB = path.join(dir, 'proj-b');
    await fs.mkdir(projA, { recursive: true });
    await fs.mkdir(projB, { recursive: true });
    tempDirs.push(dir);

    const prefsService = PreferencesService.createFromDirectory(dir);
    const accountManager = AccountManager.createFromDirectory(dir);
    await accountManager.add({
      providerId: 'antigravity',
      label: 'Agy',
      authMode: 'cli-managed',
    } as AccountProfile);

    const spawned: Array<{ file: string; args: string[]; cwd: string }> = [];
    const ptys: StubPty[] = [];
    const terminalManager = new TerminalManager(
      prefsService,
      { onData: vi.fn(), onExit: vi.fn(), onStatus: vi.fn() },
      (file, args, opts) => {
        spawned.push({ file, args, cwd: opts.cwd });
        const handle = new StubPty(7000 + ptys.length);
        ptys.push(handle);
        return handle;
      },
    );

    let openCodeAuthed = false;
    const registry = new ProviderRegistry([
      makeFakeAdapter('antigravity', 'Antigravity', true, () => ({
        availability: 'available',
        authMethod: 'cli_managed',
        diagnosticWarning: null,
        detail: 'Signed in',
      })),
      makeFakeAdapter('codex', 'Codex CLI', false),
      makeFakeAdapter('opencode', 'OpenCode', true, () =>
        openCodeAuthed
          ? {
              availability: 'available',
              authMethod: 'cli_managed',
              diagnosticWarning: null,
              detail: 'OpenCode credentials verified.',
            }
          : {
              availability: 'unauthenticated',
              authMethod: null,
              diagnosticWarning: null,
              detail: 'Run opencode auth login',
            },
      ),
    ]);

    const updates: string[] = [];
    const envManager = new AgentEnvironmentManager({
      providerRegistry: registry,
      terminalManager,
      preferencesService: prefsService,
      accountManager,
      onSlotUpdated: (slot) => updates.push(`${slot.providerId}:${slot.authState}:${slot.terminalState}`),
    });

    // Concurrent calls for proj-a share one initialization flight (no duplicates)
    const [slots1, slots2] = await Promise.all([
      envManager.ensureProjectEnvironments({ id: 'p-a', name: 'Alpha', rootPath: projA }),
      envManager.ensureProjectEnvironments({ id: 'p-a', name: 'Alpha', rootPath: projA }),
    ]);

    expect(slots1).toHaveLength(3);
    expect(slots2).toHaveLength(3);
    // Only Antigravity CLI spawned (installed & authenticated).
    // Codex is missing; OpenCode is unauthenticated so no auto-login or unauth TUI is launched.
    expect(ptys).toHaveLength(1);
    expect(spawned[0]).toEqual({
      file: '/opt/homebrew/bin/agy',
      args: [],
      cwd: projA,
    });
    expect(terminalManager.list()[0]?.slotRole).toBe('environment');

    const agySlot = slots1.find((s) => s.providerId === 'antigravity')!;
    const codexSlot = slots1.find((s) => s.providerId === 'codex')!;
    const ocSlot = slots1.find((s) => s.providerId === 'opencode')!;

    expect(agySlot).toMatchObject({
      installState: 'installed',
      authState: 'authenticated',
      terminalState: 'cli_running',
      executionState: 'idle',
      modelVerificationState: 'unverified',
    });
    expect(agySlot.terminalId).toBeTruthy();

    expect(codexSlot).toMatchObject({
      installState: 'missing',
      terminalState: 'not_created',
      terminalId: null,
    });

    expect(ocSlot).toMatchObject({
      installState: 'installed',
      authState: 'unauthenticated',
      terminalState: 'not_created',
      terminalId: null,
    });

    // User explicitly triggers OpenCode login -> spawns login terminal without affecting environment slots
    const loginSession = await envManager.launchProviderLogin(
      { id: 'p-a', name: 'Alpha', rootPath: projA },
      'opencode',
    );
    expect(loginSession.slotRole).toBe('login');
    expect(spawned[1]).toEqual({
      file: '/opt/homebrew/bin/opencode',
      args: ['login'],
      cwd: projA,
    });

    // Simulate user finishing login, then refreshing project environments
    openCodeAuthed = true;
    const refreshed = await envManager.refreshProjectEnvironments({
      id: 'p-a',
      name: 'Alpha',
      rootPath: projA,
    });
    const refreshedAgy = refreshed.find((s) => s.providerId === 'antigravity')!;
    const refreshedOc = refreshed.find((s) => s.providerId === 'opencode')!;

    // Existing running Antigravity PTY is preserved (never restarted)
    expect(refreshedAgy.terminalId).toBe(agySlot.terminalId);
    // Newly authenticated OpenCode now launches its real CLI terminal
    expect(refreshedOc.authState).toBe('authenticated');
    expect(refreshedOc.terminalState).toBe('cli_running');
    expect(refreshedOc.terminalId).toBeTruthy();
    expect(spawned[2]).toEqual({
      file: '/opt/homebrew/bin/opencode',
      args: [],
      cwd: projA,
    });

    // Switching to proj-b isolates proj-b slots cleanly
    const bSlots = await envManager.ensureProjectEnvironments({
      id: 'p-b',
      name: 'Beta',
      rootPath: projB,
    });
    expect(bSlots.filter((s) => s.terminalId)).toHaveLength(2);
    expect(terminalManager.list()).toHaveLength(5);

    // Releasing proj-a kills only proj-a environment PTYs
    envManager.releaseProject('p-a');
    expect(ptys[0]!.killed).toBe(true);
    expect(ptys[2]!.killed).toBe(true);
    expect(ptys[3]!.killed).toBe(false);
    expect(envManager.list('p-a')).toHaveLength(0);
    expect(envManager.list('p-b')).toHaveLength(3);
    expect(updates.length).toBeGreaterThanOrEqual(3);
  });

  it('preserves intentionally exited CLI terminals across passive re-ensures and propagates Codex diagnostic warnings without blocking auth', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-env-exit-'));
    const proj = path.join(dir, 'repo');
    await fs.mkdir(proj, { recursive: true });
    tempDirs.push(dir);

    const prefsService = PreferencesService.createFromDirectory(dir);
    const accountManager = AccountManager.createFromDirectory(dir);
    const ptys: StubPty[] = [];
    let envManager!: AgentEnvironmentManager;
    const terminalManager = new TerminalManager(
      prefsService,
      {
        onData: vi.fn(),
        onExit: (e) => envManager.handleTerminalExit(e.terminalId, e.exitCode),
        onStatus: vi.fn(),
      },
      () => {
        const handle = new StubPty(8100 + ptys.length);
        ptys.push(handle);
        return handle;
      },
    );

    const registry = new ProviderRegistry([
      makeFakeAdapter('codex', 'Codex CLI', true, () => ({
        availability: 'available',
        authMethod: 'chatgpt',
        diagnosticWarning:
          'Running without the shared background server: GCP sign-in requires embedded mode.',
        detail: 'Logged in using ChatGPT',
      })),
    ]);

    envManager = new AgentEnvironmentManager({
      providerRegistry: registry,
      terminalManager,
      preferencesService: prefsService,
      accountManager,
    });

    const initial = await envManager.ensureProjectEnvironments({
      id: 'p-1',
      name: 'Repo',
      rootPath: proj,
    });
    expect(initial[0]).toMatchObject({
      installState: 'installed',
      authState: 'authenticated',
      authMethod: 'chatgpt',
      terminalState: 'cli_running',
      diagnosticWarning:
        'Running without the shared background server: GCP sign-in requires embedded mode.',
    });
    expect(ptys).toHaveLength(1);

    // Simulate the PTY exiting cleanly (which fires onExit -> handleTerminalExit)
    ptys[0]!.emitExit(0);
    expect(envManager.list('p-1')[0]).toMatchObject({
      terminalId: null,
      terminalState: 'exited',
    });

    // Passive ensureProjectEnvironments does NOT silently respawn an exited terminal
    const afterPassive = await envManager.ensureProjectEnvironments({
      id: 'p-1',
      name: 'Repo',
      rootPath: proj,
    });
    expect(afterPassive[0]?.terminalState).toBe('exited');
    expect(ptys).toHaveLength(1);

    // Explicit refresh with respawnExited: true relaunches the CLI terminal
    const afterExplicit = await envManager.refreshProjectEnvironments(
      { id: 'p-1', name: 'Repo', rootPath: proj },
      { respawnExited: true },
    );
    expect(afterExplicit[0]?.terminalState).toBe('cli_running');
    expect(ptys).toHaveLength(2);
  });

  it('launches OpenCode when installed with empty integrations, built-in/no models, or auth probe failure while preserving Antigravity & Codex auth safeguards', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-env-oc-'));
    const proj = path.join(dir, 'repo');
    await fs.mkdir(proj, { recursive: true });
    tempDirs.push(dir);

    const prefsService = PreferencesService.createFromDirectory(dir);
    const accountManager = AccountManager.createFromDirectory(dir);
    const ptys: StubPty[] = [];
    const spawned: Array<{ file: string; args: string[] }> = [];
    let envManager!: AgentEnvironmentManager;
    const terminalManager = new TerminalManager(
      prefsService,
      {
        onData: vi.fn(),
        onExit: (e) => envManager.handleTerminalExit(e.terminalId, e.exitCode),
        onStatus: vi.fn(),
      },
      (file, args) => {
        spawned.push({ file, args });
        const handle = new StubPty(9000 + ptys.length);
        ptys.push(handle);
        return handle;
      },
    );

    const ocPolicy: ProviderCliLaunchPolicy = {
      authRequirement: 'optional',
      allowLaunchOnProbeFailure: true,
      allowLaunchOnUnknownAuth: true,
    };

    let ocMode: 'built_in_models' | 'configured' | 'no_models' | 'probe_error' | 'probe_throws' =
      'built_in_models';
    let ocDetectCalls = 0;

    const ocAdapter = makeFakeAdapter(
      'opencode',
      'OpenCode',
      true,
      () => {
        if (ocMode === 'probe_throws') {
          throw new Error('opencode auth list timed out');
        }
        if (ocMode === 'probe_error') {
          return {
            availability: 'error',
            authMethod: null,
            diagnosticWarning: 'Command timed out after 8000ms',
            detail: 'Command timed out after 8000ms',
            readiness: {
              authRequirement: 'optional',
              launchEligible: true,
              thirdPartyIntegrations: 'unknown',
            },
          };
        }
        if (ocMode === 'configured') {
          return {
            availability: 'available',
            authMethod: 'cli_managed',
            diagnosticWarning: null,
            detail: 'OpenCode third-party integrations configured.',
            readiness: {
              authRequirement: 'optional',
              launchEligible: true,
              thirdPartyIntegrations: 'configured',
            },
          };
        }
        if (ocMode === 'no_models') {
          return {
            availability: 'unknown',
            authMethod: null,
            diagnosticWarning: null,
            detail: 'No third-party OpenCode integrations configured. No discoverable models listed.',
            readiness: {
              authRequirement: 'optional',
              launchEligible: true,
              thirdPartyIntegrations: 'none',
              builtInOrLocalModelsAvailable: false,
              discoverableModelCount: 0,
            },
          };
        }
        return {
          availability: 'unknown',
          authMethod: null,
          diagnosticWarning: null,
          detail:
            'No third-party OpenCode integrations configured. Built-in/local models discovered (2 listed; model execution unverified).',
          readiness: {
            authRequirement: 'optional',
            launchEligible: true,
            thirdPartyIntegrations: 'none',
            builtInOrLocalModelsAvailable: true,
            discoverableModelCount: 2,
          },
        };
      },
      ocPolicy,
    );
    const origDetect = ocAdapter.detectCli;
    ocAdapter.detectCli = async (customPath) => {
      ocDetectCalls += 1;
      return origDetect(customPath);
    };

    const registry = new ProviderRegistry([
      makeFakeAdapter('antigravity', 'Antigravity', true, () => ({
        availability: 'unauthenticated',
        authMethod: null,
        diagnosticWarning: null,
        detail: 'Run agy acp --login',
      })),
      makeFakeAdapter('codex', 'Codex CLI', true, () => ({
        availability: 'error',
        authMethod: null,
        diagnosticWarning: null,
        detail: 'Codex login status failed',
      })),
      ocAdapter,
    ]);

    envManager = new AgentEnvironmentManager({
      providerRegistry: registry,
      terminalManager,
      preferencesService: prefsService,
      accountManager,
    });

    // Case 1: OpenCode installed + empty integrations + built-in models -> launches, auth unverified, Antigravity/Codex blocked
    const slots1 = await envManager.ensureProjectEnvironments({
      id: 'p-oc',
      name: 'OC',
      rootPath: proj,
    });
    expect(ocDetectCalls).toBe(1);
    expect(slots1.find((s) => s.providerId === 'antigravity')).toMatchObject({
      authState: 'unauthenticated',
      terminalState: 'not_created',
      terminalId: null,
    });
    expect(slots1.find((s) => s.providerId === 'codex')).toMatchObject({
      authState: 'check_failed',
      terminalState: 'not_created',
      terminalId: null,
    });
    const oc1 = slots1.find((s) => s.providerId === 'opencode')!;
    expect(oc1).toMatchObject({
      installState: 'installed',
      authState: 'unknown',
      authMethod: null,
      terminalState: 'cli_running',
      modelVerificationState: 'unverified',
      readiness: {
        authRequirement: 'optional',
        launchEligible: true,
        thirdPartyIntegrations: 'none',
        builtInOrLocalModelsAvailable: true,
        discoverableModelCount: 2,
      },
    });
    expect(oc1.terminalId).toBeTruthy();
    expect(spawned).toEqual([{ file: '/opt/homebrew/bin/opencode', args: [] }]);

    // Case 6: Repeated passive ensures & forceRefresh do not create duplicate OpenCode PTYs
    await envManager.ensureProjectEnvironments({ id: 'p-oc', name: 'OC', rootPath: proj });
    expect(ptys).toHaveLength(1);
    // Passive ensure reused healthy running OpenCode slot without even re-probing detectCli
    expect(ocDetectCalls).toBe(1);

    ocMode = 'configured';
    const refreshedConfigured = await envManager.refreshProjectEnvironments({
      id: 'p-oc',
      name: 'OC',
      rootPath: proj,
    });
    expect(ptys).toHaveLength(1);
    expect(refreshedConfigured.find((s) => s.providerId === 'opencode')).toMatchObject({
      terminalId: oc1.terminalId,
      authState: 'authenticated',
      authMethod: 'cli_managed',
      readiness: { thirdPartyIntegrations: 'configured' },
    });

    // Case 7: Intentionally closed OpenCode terminal (via terminalManager.kill) stays closed on passive refresh
    terminalManager.kill(oc1.terminalId!);
    const afterKillPassive = await envManager.ensureProjectEnvironments({
      id: 'p-oc',
      name: 'OC',
      rootPath: proj,
    });
    expect(afterKillPassive.find((s) => s.providerId === 'opencode')?.terminalState).toBe('exited');
    expect(ptys).toHaveLength(1);

    // Case 3: Empty integrations + no discoverable models -> launches via explicit policy on respawn
    ocMode = 'no_models';
    const respawnNoModels = await envManager.refreshProjectEnvironments(
      { id: 'p-oc', name: 'OC', rootPath: proj },
      { respawnExited: true },
    );
    const ocNoModels = respawnNoModels.find((s) => s.providerId === 'opencode')!;
    expect(ocNoModels.terminalState).toBe('cli_running');
    expect(ocNoModels.authState).toBe('unknown');
    expect(ptys).toHaveLength(2);

    // Case 4: Auth probe fails or times out -> diagnosticWarning set, still launches safely when not running
    terminalManager.kill(ocNoModels.terminalId!);
    envManager.handleTerminalExit(ocNoModels.terminalId!, 0);
    ocMode = 'probe_throws';
    const respawnProbeErr = await envManager.refreshProjectEnvironments(
      { id: 'p-oc', name: 'OC', rootPath: proj },
      { respawnExited: true },
    );
    const ocProbeErr = respawnProbeErr.find((s) => s.providerId === 'opencode')!;
    expect(ocProbeErr.authState).toBe('check_failed');
    expect(ocProbeErr.diagnosticWarning).toContain('timed out');
    expect(ocProbeErr.terminalState).toBe('cli_running');
    expect(ptys).toHaveLength(3);
  });
});
