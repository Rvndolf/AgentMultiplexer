import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountProfile } from '@shared/types';
import * as executableResolver from '@main/platform/executableResolver';
import {
  AntigravityAdapter,
  parseAgyConversationsOutput,
} from '@main/services/agent/antigravityAdapter';
import { GeminiCliAdapter } from '@main/services/agent/geminiAdapter';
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

  it('detects Gemini CLI, parses version/launch/resume flags, and handles missing CLI gracefully', async () => {
    const gemini = new GeminiCliAdapter();

    // Case 1: Installed Gemini CLI (matching local 0.72.0 CLI flags)
    vi.spyOn(executableResolver, 'resolveExecutable').mockResolvedValue('/opt/homebrew/bin/gemini');
    vi.spyOn(executableResolver, 'runCliProbe').mockResolvedValue({
      ok: true,
      exitCode: 0,
      stdout: '0.72.0',
      stderr: '',
    });

    const installedInfo = await gemini.detectCli();
    expect(installedInfo).toMatchObject({
      providerId: 'gemini-cli',
      installed: true,
      version: '0.72.0',
      executablePath: '/opt/homebrew/bin/gemini',
    });
    expect(installedInfo.capabilities.supportsHeadlessJson).toBe(true);
    expect(installedInfo.capabilities.supportsAcp).toBe(true);
    expect(installedInfo.capabilities.supportsNativeResume).toBe(true);
    expect(installedInfo.capabilities.supportsMcpConfig).toBe(true);
    expect(installedInfo.capabilities.supportsModelSelection).toBe(true);

    const launchSpec = await gemini.buildLaunchSpec({
      workingDirectory: '/repo',
      account: null,
      accountEnvOverrides: {},
      resumeNativeConversationId: 'latest',
      initialPrompt: 'Summarize changes',
    });
    expect(launchSpec).toEqual({
      executable: '/opt/homebrew/bin/gemini',
      args: ['--resume', 'latest', '--prompt-interactive', 'Summarize changes'],
      envOverrides: {},
      cwd: '/repo',
    });

    // Case 2: Missing CLI reports Not Found cleanly across ProviderRegistry
    vi.spyOn(executableResolver, 'resolveExecutable').mockResolvedValue(null);

    const registry = ProviderRegistry.createDefault();
    const infos = await registry.detectAll();
    expect(infos.map((i) => i.providerId)).toEqual(['antigravity', 'gemini-cli', 'opencode']);

    const missingInfo = await gemini.detectCli();
    expect(missingInfo.installed).toBe(false);
    expect(missingInfo.errorMessage).toContain('not found');
    expect(missingInfo.capabilities.supportsCrossAccountResume).toBe('unknown');
  });
});
