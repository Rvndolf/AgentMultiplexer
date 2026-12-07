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
});
