import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountProfile } from '@shared/types';
import * as executableResolver from '@main/platform/executableResolver';
import {
  AntigravityAdapter,
  parseAgyConversationsOutput,
} from '@main/services/agent/antigravityAdapter';
import { CodexAdapter } from '@main/services/agent/codexAdapter';
import {
  OpenCodeAdapter,
  parseOpenCodeSessionListJson,
} from '@main/services/agent/opencodeAdapter';
import { ProviderRegistry } from '@main/services/agent/providerRegistry';

describe('Phase 3B Provider Adapters & Registry', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('parses Antigravity conversation list output and builds launch/resume/login specs cleanly', async () => {
    const parsed = parseAgyConversationsOutput(
      `\u001b[36maaaabbbb-cccc-4ddd-8eee-ffffffff0001\u001b[0m  Investigate build pipeline\n` +
        `Header noise\n` +
        `12345678-1234-4123-8123-123456789abc: Fix unit tests\n`,
    );
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      nativeConversationId: 'aaaabbbb-cccc-4ddd-8eee-ffffffff0001',
      providerId: 'antigravity',
      title: 'Investigate build pipeline',
    });

    vi.spyOn(executableResolver, 'resolveExecutable').mockResolvedValue('/opt/homebrew/bin/agy');
    vi.spyOn(executableResolver, 'runCliProbe').mockImplementation(async (_exe, args) => {
      if (args[0] === '--version') {
        return { ok: true, exitCode: 0, stdout: '1.5.25', stderr: '' };
      }
      if (args[0] === 'usage') {
        return { ok: true, exitCode: 0, stdout: '{"remaining": 90}', stderr: '' };
      }
      return {
        ok: true,
        exitCode: 0,
        stdout: 'aaaabbbb-cccc-4ddd-8eee-ffffffff0001  Session One',
        stderr: '',
      };
    });

    const adapter = new AntigravityAdapter();
    const info = await adapter.detectCli();
    expect(info.installed).toBe(true);
    expect(info.version).toBe('1.5.25');
    expect(info.capabilities.supportsNativeResume).toBe(true);
    expect(info.capabilities.supportsCrossAccountResume).toBe('experimentally-observed');

    const acct: AccountProfile = {
      id: 'acct-1',
      providerId: 'antigravity',
      label: 'Primary',
      identifierHint: null,
      authMode: 'cli-profile-dir',
      profilePath: '/tmp/agy-profile-1',
      envVarKeyRef: null,
      availability: 'unknown',
      availabilityDetail: null,
      lastCheckedAt: null,
      createdAt: new Date().toISOString(),
    };

    const loginSpec = await adapter.buildLoginSpec('/repo', acct, {});
    expect(loginSpec.args).toEqual(['acp', '--login', '--app-data-dir', '/tmp/agy-profile-1']);

    const launchSpec = await adapter.buildLaunchSpec({
      workingDirectory: '/repo',
      account: acct,
      accountEnvOverrides: {},
      resumeNativeConversationId: 'aaaabbbb-cccc-4ddd-8eee-ffffffff0001',
      initialPrompt: 'Continue verification',
    });
    expect(launchSpec.args).toEqual([
      '--conversation',
      'aaaabbbb-cccc-4ddd-8eee-ffffffff0001',
      '--prompt-interactive',
      'Continue verification',
    ]);

    const discovered = await adapter.discoverConversations({
      workingDirectory: '/repo',
      account: acct,
      envOverrides: {},
    });
    expect(discovered).toHaveLength(1);
    expect((await adapter.checkAccountStatus(acct, {})).availability).toBe('available');
  });

  it('parses OpenCode session JSON and uses XDG/native flags safely', async () => {
    const parsed = parseOpenCodeSessionListJson(
      JSON.stringify({
        sessions: [
          {
            id: 'ses_abc123',
            title: 'Terminal Resize Audit',
            directory: '/Users/dev/project',
            updatedAt: '2026-12-06T01:00:00.000Z',
          },
        ],
      }),
    );
    expect(parsed).toEqual([
      {
        nativeConversationId: 'ses_abc123',
        providerId: 'opencode',
        title: 'Terminal Resize Audit',
        workingDirectory: '/Users/dev/project',
        updatedAt: '2026-12-06T01:00:00.000Z',
        accountIdHint: null,
        source: 'cli-list',
      },
    ]);
    expect(parseOpenCodeSessionListJson('not-json')).toEqual([]);

    vi.spyOn(executableResolver, 'resolveExecutable').mockResolvedValue('/opt/homebrew/bin/opencode');
    vi.spyOn(executableResolver, 'runCliProbe').mockResolvedValue({
      ok: true,
      exitCode: 0,
      stdout: 'v2.4.3',
      stderr: '',
    });

    const adapter = new OpenCodeAdapter();
    const spec = await adapter.buildLaunchSpec({
      workingDirectory: '/Users/dev/project',
      account: null,
      accountEnvOverrides: { XDG_DATA_HOME: '/tmp/oc-a/data' },
      resumeNativeConversationId: 'ses_abc123',
    });
    expect(spec.executable).toBe('/opt/homebrew/bin/opencode');
    expect(spec.args).toEqual(['--session', 'ses_abc123']);
    expect(spec.envOverrides).toEqual({ XDG_DATA_HOME: '/tmp/oc-a/data' });

    // OpenCode auth list reporting "No authenticated integrations" -> NOT unauthenticated
    vi.spyOn(executableResolver, 'runCliProbe').mockImplementation(async (_exe, args) => {
      if (args[0] === '--version') {
        return { ok: true, exitCode: 0, stdout: 'v2.4.5', stderr: '' };
      }
      if (args[0] === 'models') {
        return {
          ok: true,
          exitCode: 0,
          stdout: 'opencode/big-pickle\nopencode/gpt-5-nano\n',
          stderr: '',
        };
      }
      return { ok: true, exitCode: 0, stdout: 'No authenticated integrations\n', stderr: '' };
    });
    const ocAccount: AccountProfile = {
      id: 'oc-acct',
      providerId: 'opencode',
      label: 'Default',
      identifierHint: null,
      authMode: 'cli-managed',
      profilePath: null,
      envVarKeyRef: null,
      availability: 'unknown',
      availabilityDetail: null,
      lastCheckedAt: null,
      createdAt: new Date().toISOString(),
    };
    const ocAuth = await adapter.checkAccountStatus(ocAccount, {});
    expect(ocAuth.availability).toBe('unknown');
    expect(ocAuth.authMethod).toBeNull();
    expect(ocAuth.readiness).toMatchObject({
      authRequirement: 'optional',
      launchEligible: true,
      thirdPartyIntegrations: 'none',
      builtInOrLocalModelsAvailable: true,
      discoverableModelCount: 2,
    });
    expect(ocAuth.detail).toContain('Built-in/local models discovered (2 listed; model execution unverified)');
  });

  it('distinguishes OpenCode readiness states, env-var config, probe failures, and reuses resolvedProviderInfo without redundant --version probes', async () => {
    const adapter = new OpenCodeAdapter();
    const ocAccount: AccountProfile = {
      id: 'oc-acct',
      providerId: 'opencode',
      label: 'Default',
      identifierHint: null,
      authMode: 'cli-managed',
      profilePath: null,
      envVarKeyRef: 'CUSTOM_OPENCODE_KEY',
      availability: 'unknown',
      availabilityDetail: null,
      lastCheckedAt: null,
      createdAt: new Date().toISOString(),
    };

    const resolveSpy = vi
      .spyOn(executableResolver, 'resolveExecutable')
      .mockResolvedValue('/opt/homebrew/bin/opencode');
    const probeSpy = vi.spyOn(executableResolver, 'runCliProbe');

    // 1. Empty integrations + env-var config detected (never leaks secret value) + no models
    probeSpy.mockImplementation(async (_exe, args) => {
      if (args[0] === 'auth' && args[1] === 'list') {
        return { ok: true, exitCode: 0, stdout: 'No authenticated integrations\n', stderr: '' };
      }
      if (args[0] === 'models') {
        return { ok: true, exitCode: 0, stdout: '', stderr: '' };
      }
      return { ok: true, exitCode: 0, stdout: 'v2.4.5', stderr: '' };
    });

    const detected = await adapter.detectCli();
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(probeSpy).toHaveBeenCalledTimes(1);

    const envRes = await adapter.checkAccountStatus(
      ocAccount,
      { CUSTOM_OPENCODE_KEY: 'super-secret-value-123' },
      undefined,
      { resolvedProviderInfo: detected },
    );
    expect(envRes.availability).toBe('unknown');
    expect(envRes.readiness).toMatchObject({
      authRequirement: 'optional',
      launchEligible: true,
      thirdPartyIntegrations: 'none',
      builtInOrLocalModelsAvailable: false,
      discoverableModelCount: 0,
      envVarConfigDetected: true,
      detectedEnvVarNames: ['CUSTOM_OPENCODE_KEY'],
    });
    expect(envRes.detail).toContain('CUSTOM_OPENCODE_KEY');
    expect(envRes.detail).not.toContain('super-secret-value-123');
    // Reused resolvedProviderInfo: no extra resolveExecutable or --version calls
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(probeSpy.mock.calls.filter((c) => c[1][0] === '--version')).toHaveLength(1);

    await adapter.buildLaunchSpec({
      workingDirectory: '/repo',
      account: ocAccount,
      accountEnvOverrides: {},
      resolvedProviderInfo: detected,
    });
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(probeSpy.mock.calls.filter((c) => c[1][0] === '--version')).toHaveLength(1);

    // 2. Configured external integrations -> available + cli_managed
    probeSpy.mockImplementation(async (_exe, args) => {
      if (args[0] === 'auth' && args[1] === 'list') {
        return { ok: true, exitCode: 0, stdout: 'anthropic  oauth  active\n', stderr: '' };
      }
      return { ok: true, exitCode: 0, stdout: 'v2.4.5', stderr: '' };
    });
    const configuredRes = await adapter.checkAccountStatus(ocAccount, {}, undefined, {
      resolvedProviderInfo: detected,
    });
    expect(configuredRes).toMatchObject({
      availability: 'available',
      authMethod: 'cli_managed',
      diagnosticWarning: null,
    });
    expect(configuredRes.readiness?.thirdPartyIntegrations).toBe('configured');

    // 3. Auth probe fails or times out -> diagnosticWarning + launchEligible: true
    probeSpy.mockImplementation(async () => ({
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: 'Command timed out after 8000ms',
    }));
    const failedRes = await adapter.checkAccountStatus(ocAccount, {}, undefined, {
      resolvedProviderInfo: detected,
    });
    expect(failedRes.availability).toBe('error');
    expect(failedRes.diagnosticWarning).toContain('timed out');
    expect(failedRes.readiness?.launchEligible).toBe(true);
    expect(
      adapter.evaluateLaunchEligibility({
        installed: true,
        authState: 'check_failed',
        availability: failedRes,
      }).eligible,
    ).toBe(true);

    // 4. Antigravity and Codex reuse resolvedProviderInfo without extra --version probes
    const agy = new AntigravityAdapter();
    const codex = new CodexAdapter();
    probeSpy.mockImplementation(async (_exe, args) => {
      if (args[0] === '--version') {
        return { ok: true, exitCode: 0, stdout: '1.0.0', stderr: '' };
      }
      if (args[0] === 'login' && args[1] === 'status') {
        return { ok: true, exitCode: 0, stdout: 'Logged in using ChatGPT', stderr: '' };
      }
      return { ok: true, exitCode: 0, stdout: '{}', stderr: '' };
    });

    const agyInfo = await agy.detectCli();
    const codexInfo = await codex.detectCli();
    const versionCallsBefore = probeSpy.mock.calls.filter((c) => c[1][0] === '--version').length;
    await agy.checkAccountStatus(ocAccount, {}, undefined, { resolvedProviderInfo: agyInfo });
    await agy.buildLaunchSpec({
      workingDirectory: '/repo',
      account: null,
      accountEnvOverrides: {},
      resolvedProviderInfo: agyInfo,
    });
    await codex.checkAccountStatus(ocAccount, {}, undefined, { resolvedProviderInfo: codexInfo });
    await codex.buildLaunchSpec({
      workingDirectory: '/repo',
      account: null,
      accountEnvOverrides: {},
      resolvedProviderInfo: codexInfo,
    });
    const versionCallsAfter = probeSpy.mock.calls.filter((c) => c[1][0] === '--version').length;
    expect(versionCallsAfter).toBe(versionCallsBefore);
  });

  it('detects Codex CLI cleanly, checks official auth status, builds resume/login specs, and handles missing CLI', async () => {
    const codex = new CodexAdapter();

    // Case 1: Missing Codex CLI -> clear Not Found
    vi.spyOn(executableResolver, 'resolveExecutable').mockResolvedValue(null);
    const registry = ProviderRegistry.createDefault();
    const missingInfos = await registry.detectAll();
    expect(missingInfos.map((i) => i.providerId)).toEqual(['antigravity', 'codex', 'opencode']);

    const missingInfo = await codex.detectCli();
    expect(missingInfo.installed).toBe(false);
    expect(missingInfo.errorMessage).toContain('Codex CLI');
    expect(missingInfo.capabilities.supportsConversationDiscovery).toBe(false);
    expect(missingInfo.capabilities.supportsCrossAccountResume).toBe('unknown');

    // Case 2: Installed Codex CLI -> verified official capabilities & commands
    vi.spyOn(executableResolver, 'resolveExecutable').mockResolvedValue('/opt/homebrew/bin/codex');
    vi.spyOn(executableResolver, 'runCliProbe').mockImplementation(async (_exe, args) => {
      if (args[0] === '--version') {
        return { ok: true, exitCode: 0, stdout: 'codex-cli 0.42.0', stderr: '' };
      }
      if (args[0] === 'login' && args[1] === 'status') {
        return { ok: true, exitCode: 0, stdout: 'Logged in using ChatGPT', stderr: '' };
      }
      return { ok: false, exitCode: 1, stdout: '', stderr: '' };
    });

    const installedInfo = await codex.detectCli();
    expect(installedInfo).toMatchObject({
      providerId: 'codex',
      installed: true,
      version: '0.42.0',
      executablePath: '/opt/homebrew/bin/codex',
    });
    expect(installedInfo.capabilities.supportsInteractivePty).toBe(true);
    expect(installedInfo.capabilities.supportsHeadlessJson).toBe(true);
    expect(installedInfo.capabilities.supportsNativeResume).toBe(true);
    expect(installedInfo.capabilities.supportsAvailabilityReporting).toBe(true);
    expect(installedInfo.capabilities.supportsConversationDiscovery).toBe(false);

    const acct: AccountProfile = {
      id: 'codex-acct',
      providerId: 'codex',
      label: 'Codex Default',
      identifierHint: null,
      authMode: 'cli-managed',
      profilePath: null,
      envVarKeyRef: null,
      availability: 'unknown',
      availabilityDetail: null,
      lastCheckedAt: null,
      createdAt: new Date().toISOString(),
    };

    const status = await codex.checkAccountStatus(acct, {});
    expect(status.availability).toBe('available');

    const loginSpec = await codex.buildLoginSpec('/repo', acct, {});
    expect(loginSpec).toEqual({
      executable: '/opt/homebrew/bin/codex',
      args: ['login'],
      envOverrides: {},
      cwd: '/repo',
    });

    const launchSpec = await codex.buildLaunchSpec({
      workingDirectory: '/repo',
      account: acct,
      accountEnvOverrides: {},
      resumeNativeConversationId: 'sess_999',
      initialPrompt: 'Inspect tests',
    });
    expect(launchSpec).toEqual({
      executable: '/opt/homebrew/bin/codex',
      args: ['resume', 'sess_999', 'Inspect tests'],
      envOverrides: {},
      cwd: '/repo',
    });
  });

  it('handles Codex ChatGPT auth on stderr, embedded-mode/background-server warnings, unauthenticated state, and probe failures distinctly', async () => {
    const codex = new CodexAdapter();
    const acct: AccountProfile = {
      id: 'codex-acct',
      providerId: 'codex',
      label: 'Codex Default',
      identifierHint: null,
      authMode: 'cli-managed',
      profilePath: null,
      envVarKeyRef: null,
      availability: 'unknown',
      availabilityDetail: null,
      lastCheckedAt: null,
      createdAt: new Date().toISOString(),
    };

    const mockCodexLoginStatus = (probeResult: executableResolver.CliProbeResult) => {
      vi.spyOn(executableResolver, 'resolveExecutable').mockResolvedValue('/opt/homebrew/bin/codex');
      vi.spyOn(executableResolver, 'runCliProbe').mockImplementation(async (_exe, args) => {
        if (args[0] === '--version') {
          return { ok: true, exitCode: 0, stdout: 'codex-cli 0.174.0', stderr: '' };
        }
        return probeResult;
      });
    };

    // 1. Authenticated Codex account (output on stderr, as observed on codex-cli 0.174.0)
    mockCodexLoginStatus({
      ok: true,
      exitCode: 0,
      stdout: '',
      stderr: 'Logged in using ChatGPT\n',
    });
    const chatGptAuth = await codex.checkAccountStatus(acct, {});
    expect(chatGptAuth).toMatchObject({
      availability: 'available',
      authMethod: 'chatgpt',
      diagnosticWarning: null,
      detail: 'Logged in using ChatGPT',
    });

    // 2. Unauthenticated Codex account
    mockCodexLoginStatus({
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: 'Not logged in\n',
    });
    const unauth = await codex.checkAccountStatus(acct, {});
    expect(unauth).toMatchObject({
      availability: 'unauthenticated',
      authMethod: null,
    });

    // 3. Embedded-mode warning while authenticated
    mockCodexLoginStatus({
      ok: true,
      exitCode: 0,
      stdout: '',
      stderr:
        'Running without the shared background server: GCP sign-in requires embedded mode.\nLogged in using ChatGPT\n',
    });
    const embeddedWithAuth = await codex.checkAccountStatus(acct, {});
    expect(embeddedWithAuth).toMatchObject({
      availability: 'available',
      authMethod: 'chatgpt',
      detail: 'Logged in using ChatGPT',
    });
    expect(embeddedWithAuth.diagnosticWarning).toContain('GCP sign-in requires embedded mode');

    // 4. Background server unavailable while API-key authentication remains valid
    mockCodexLoginStatus({
      ok: false,
      exitCode: 1,
      stdout: 'Logged in using an API key\n',
      stderr: 'Warning: Running without the shared background server.\n',
    });
    const bgWarnApiKey = await codex.checkAccountStatus(acct, {});
    expect(bgWarnApiKey).toMatchObject({
      availability: 'available',
      authMethod: 'api_key',
    });
    expect(bgWarnApiKey.diagnosticWarning).toContain('shared background server');

    // 5. Authentication check command failure (must NOT misreport as unauthenticated)
    mockCodexLoginStatus({
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: 'Command timed out after 8000ms',
    });
    const cmdFailure = await codex.checkAccountStatus(acct, {});
    expect(cmdFailure).toMatchObject({
      availability: 'error',
      authMethod: null,
    });
    expect(cmdFailure.detail).toContain('timed out');

    // 6. Codex executable missing
    vi.spyOn(executableResolver, 'resolveExecutable').mockResolvedValue(null);
    const missing = await codex.checkAccountStatus(acct, {});
    expect(missing).toMatchObject({
      availability: 'error',
      authMethod: null,
    });
    expect(missing.detail).toContain('not found');

    // 7. Authentication status unavailable / indeterminate
    mockCodexLoginStatus({
      ok: true,
      exitCode: 0,
      stdout: 'Codex status summary unavailable in current mode\n',
      stderr: '',
    });
    const indeterminate = await codex.checkAccountStatus(acct, {});
    expect(indeterminate).toMatchObject({
      availability: 'unknown',
      authMethod: null,
    });
  });
});
