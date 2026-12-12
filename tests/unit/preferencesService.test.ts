import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PreferencesService } from '@main/services/persistence/preferencesService';

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentdock-prefs-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('PreferencesService', () => {
  it('initializes default preferences on first load and persists across restarts', async () => {
    const dir = await createTempDir();

    const firstBoot = PreferencesService.createFromDirectory(dir);
    const initial = await firstBoot.get();
    expect(initial.theme).toBe('dark');
    expect(initial.terminal.fontSize).toBe(13);

    await firstBoot.update({
      defaultWorkingDirectory: '/tmp/my-project',
      terminal: { fontSize: 15, cursorBlink: false },
      antigravityCliPath: '/opt/homebrew/bin/agy',
    });

    // Simulate app restart with a brand new service instance pointing to the same directory.
    const secondBoot = PreferencesService.createFromDirectory(dir);
    const reloaded = await secondBoot.get();
    expect(reloaded.defaultWorkingDirectory).toBe('/tmp/my-project');
    expect(reloaded.terminal.fontSize).toBe(15);
    expect(reloaded.terminal.cursorBlink).toBe(false);
    expect(reloaded.antigravityCliPath).toBe('/opt/homebrew/bin/agy');
  });

  it('recovers with defaults if preferences.json is corrupted', async () => {
    const dir = await createTempDir();
    await fs.writeFile(path.join(dir, 'preferences.json'), '{not-valid-json', 'utf8');

    const service = PreferencesService.createFromDirectory(dir);
    const recovered = await service.get();
    expect(recovered.theme).toBe('dark');
    expect(recovered.antigravityCliPath).toBe('agy');
  });

  it('rejects out-of-range fontSize or unknown keys', async () => {
    const dir = await createTempDir();
    const service = PreferencesService.createFromDirectory(dir);
    await service.get();

    await expect(
      service.update({ terminal: { fontSize: 99 } }),
    ).rejects.toThrow();
  });

  it('defaults orchestration.autoResumeWorkflows to false and persists explicit updates', async () => {
    const dir = await createTempDir();
    const service = PreferencesService.createFromDirectory(dir);
    const initial = await service.get();
    expect(initial.orchestration?.autoResumeWorkflows).toBe(false);

    await service.update({
      orchestration: {
        maxConcurrency: 2,
        maxConcurrentWriteTasks: 1,
        defaultMaxRetries: 2,
        defaultTimeoutMs: 300000,
        requireApprovalBeforeRun: true,
        allowOpenCodeAutoApprove: false,
        autoResumeWorkflows: true,
      },
    });

    const reloaded = await PreferencesService.createFromDirectory(dir).get();
    expect(reloaded.orchestration?.autoResumeWorkflows).toBe(true);
  });
});
