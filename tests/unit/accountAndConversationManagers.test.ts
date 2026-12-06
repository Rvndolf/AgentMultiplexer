import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AccountManager } from '@main/services/agent/accountManager';
import { ConversationManager } from '@main/services/agent/conversationManager';

const createdDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    createdDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('Phase 3B AccountManager & ConversationManager', () => {
  it('persists independent AccountProfile records without storing tokens or mutating process.env', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-acct-'));
    createdDirs.push(dir);
    const originalEnv = { ...process.env };

    const manager1 = AccountManager.createFromDirectory(dir);
    const agyAccount = await manager1.add({
      providerId: 'antigravity',
      label: 'Work Antigravity',
      identifierHint: 'work@example.com',
      authMode: 'cli-managed',
    });
    const openCodeIsolated = await manager1.add({
      providerId: 'opencode',
      label: 'OpenCode Profile A',
      authMode: 'cli-profile-dir',
      profilePath: path.join(dir, 'opencode-a'),
    });
    const geminiIsolated = await manager1.add({
      providerId: 'gemini-cli',
      label: 'Gemini Profile A',
      authMode: 'cli-profile-dir',
      profilePath: path.join(dir, 'gemini-a'),
    });

    await manager1.updateAvailability(agyAccount.id, 'available', 'Verified via CLI');

    const overrides = manager1.buildProcessEnvOverrides(openCodeIsolated);
    expect(overrides).toEqual({
      XDG_DATA_HOME: path.join(dir, 'opencode-a', 'data'),
      XDG_CONFIG_HOME: path.join(dir, 'opencode-a', 'config'),
      XDG_STATE_HOME: path.join(dir, 'opencode-a', 'state'),
    });
    expect(manager1.buildProcessEnvOverrides(geminiIsolated)).toEqual({
      GEMINI_CLI_HOME: path.join(dir, 'gemini-a'),
    });
    expect(manager1.buildProcessEnvOverrides(agyAccount)).toEqual({});
    expect(process.env).toEqual(originalEnv);

    // Reload from disk and inspect serialized JSON to guarantee no credential extraction occurred
    const rawJson = await fs.readFile(path.join(dir, 'accounts.json'), 'utf8');
    expect(rawJson).not.toMatch(/oauth|access_token|refresh_token|bearer/i);

    const manager2 = AccountManager.createFromDirectory(dir);
    const reloaded = await manager2.list();
    expect(reloaded).toHaveLength(3);
    expect(reloaded.find((a) => a.id === agyAccount.id)?.availability).toBe('available');

    await manager2.remove(openCodeIsolated.id);
    expect(await manager2.list()).toHaveLength(2);
  });

  it('tracks originalAccountId separately from currentAccountId across cross-account resume', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-convo-'));
    createdDirs.push(dir);

    const manager = ConversationManager.createFromDirectory(dir);
    const nativeId = '11111111-2222-4333-8444-555555555555';

    const created = await manager.recordOrResume({
      providerId: 'antigravity',
      nativeConversationId: nativeId,
      title: 'Refactor IPC Bridge',
      accountProfileId: 'account-original',
      projectId: 'proj-1',
      workingDirectory: '/Users/dev/repo',
      terminalId: 'term-1',
    });

    expect(created.originalAccountId).toBe('account-original');
    expect(created.currentAccountId).toBe('account-original');
    expect(created.lastKnownState).toBe('active');

    await manager.markTerminalEnded('term-1', 1);
    const afterCrash = (await manager.list('antigravity'))[0]!;
    expect(afterCrash.lastKnownState).toBe('interrupted');

    // Resume on a DIFFERENT Antigravity account
    const resumed = await manager.recordOrResume({
      conversationRecordId: created.id,
      providerId: 'antigravity',
      nativeConversationId: nativeId,
      title: 'Refactor IPC Bridge',
      accountProfileId: 'account-secondary',
      projectId: 'proj-1',
      workingDirectory: '/Users/dev/repo',
      terminalId: 'term-2',
    });

    expect(resumed.id).toBe(created.id);
    expect(resumed.originalAccountId).toBe('account-original');
    expect(resumed.currentAccountId).toBe('account-secondary');
    expect(resumed.terminalId).toBe('term-2');
    expect(resumed.lastKnownState).toBe('active');
  });
});
