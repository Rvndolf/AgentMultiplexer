import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountProfile, ProviderCapabilities, ProviderInfo } from '@shared/types';
import { AccountManager } from '@main/services/agent/accountManager';
import { AgentEnvironmentManager } from '@main/services/agent/agentEnvironmentManager';
import type { ProviderAdapter, ProviderAvailabilityResult } from '@main/services/agent/providerAdapter';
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
  availability: ProviderAvailabilityResult = { availability: 'available', detail: 'OK' },
): ProviderAdapter {
  return {
    providerId,
    displayName,
    getCapabilities: () => ({ ...baseCaps }),
    detectCli: async (): Promise<ProviderInfo> => ({
      providerId,
      displayName,
      installed,
      version: installed ? '1.0.0' : null,
      executablePath: installed ? `/opt/homebrew/bin/${providerId}` : null,
      capabilities: { ...baseCaps },
      checkedAt: new Date().toISOString(),
      ...(installed ? {} : { errorMessage: `${displayName} CLI was not found.` }),
    }),
    checkAccountStatus: async () => availability,
    buildLoginSpec: async (cwd, _acct, envOverrides) => ({
      executable: `/opt/homebrew/bin/${providerId}`,
      args: ['login'],
      envOverrides,
      cwd,
    }),
    buildLaunchSpec: async (input) => ({
      executable: `/opt/homebrew/bin/${providerId}`,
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

describe('Phase 3C AgentEnvironmentManager', () => {
  it('initializes one idempotent environment slot per provider per active project and handles missing/unauthenticated CLIs', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-env-'));
    const projA = path.join(dir, 'proj-a');
    const projB = path.join(dir, 'proj-b');
    await fs.mkdir(projA, { recursive: true });
    await fs.mkdir(projB, { recursive: true });
    tempDirs.push(dir);

    const prefsService = PreferencesService.createFromDirectory(dir);
    const accountManager = AccountManager.createFromDirectory(dir);
    await accountManager.add({ providerId: 'antigravity', label: 'Agy', authMode: 'cli-managed' } as AccountProfile);

    const ptys: StubPty[] = [];
    const terminalManager = new TerminalManager(
      prefsService,
      { onData: vi.fn(), onExit: vi.fn(), onStatus: vi.fn() },
      () => {
        const handle = new StubPty(7000 + ptys.length);
        ptys.push(handle);
        return handle;
      },
    );

    const registry = new ProviderRegistry([
      makeFakeAdapter('antigravity', 'Antigravity', true, {
        availability: 'available',
        detail: 'Signed in',
      }),
      makeFakeAdapter('codex', 'Codex CLI', false),
      makeFakeAdapter('opencode', 'OpenCode', true, {
        availability: 'unauthenticated',
        detail: 'Run opencode auth login',
      }),
    ]);

    const updates: string[] = [];
    const envManager = new AgentEnvironmentManager({
      providerRegistry: registry,
      terminalManager,
      preferencesService: prefsService,
      accountManager,
      onSlotUpdated: (slot) => updates.push(`${slot.providerId}:${slot.status}`),
    });

    // Concurrent calls for proj-a share one initialization flight (no duplicates)
    const [slots1, slots2] = await Promise.all([
      envManager.ensureProjectEnvironments({ id: 'p-a', name: 'Alpha', rootPath: projA }),
      envManager.ensureProjectEnvironments({ id: 'p-a', name: 'Alpha', rootPath: projA }),
    ]);

    expect(slots1).toHaveLength(3);
    expect(slots2).toHaveLength(3);
    // Only 2 PTYs spawned (antigravity + opencode), NOT for unavailable codex
    expect(ptys).toHaveLength(2);
    expect(terminalManager.list()).toHaveLength(2);

    const agySlot = slots1.find((s) => s.providerId === 'antigravity')!;
    const codexSlot = slots1.find((s) => s.providerId === 'codex')!;
    const ocSlot = slots1.find((s) => s.providerId === 'opencode')!;

    expect(agySlot.status).toBe('ready');
    expect(agySlot.terminalId).toBeTruthy();
    expect(codexSlot.status).toBe('unavailable');
    expect(codexSlot.terminalId).toBeNull();
    expect(ocSlot.status).toBe('unauthenticated');
    expect(ocSlot.terminalId).toBeTruthy();

    // Switching to proj-b isolates proj-b slots cleanly
    const bSlots = await envManager.ensureProjectEnvironments({
      id: 'p-b',
      name: 'Beta',
      rootPath: projB,
    });
    expect(bSlots.filter((s) => s.terminalId)).toHaveLength(2);
    expect(terminalManager.list()).toHaveLength(4);

    // Releasing proj-a kills only proj-a PTYs
    envManager.releaseProject('p-a');
    expect(ptys[0]!.killed).toBe(true);
    expect(ptys[1]!.killed).toBe(true);
    expect(ptys[2]!.killed).toBe(false);
    expect(envManager.list('p-a')).toHaveLength(0);
    expect(envManager.list('p-b')).toHaveLength(3);
    expect(updates.length).toBeGreaterThanOrEqual(3);
  });
});
