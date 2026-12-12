import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('Electron Phase 1 Smoke Launch', () => {
  it('boots the built Electron app locally and persists default preferences', async () => {
    const projectRoot = path.resolve(__dirname, '../..');
    const builtMain = path.join(projectRoot, '.vite/build/main.cjs');
    const mainExists = await fs
      .access(builtMain)
      .then(() => true)
      .catch(() => false);

    if (!mainExists) {
      throw new Error('Built main bundle (.vite/build/main.cjs) is missing. Run npm run package first.');
    }

    const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmultiplexer-electron-smoke-'));
    tempDirs.push(userDataDir);

    const electronBin = path.join(
      projectRoot,
      'node_modules/.bin',
      process.platform === 'win32' ? 'electron.cmd' : 'electron',
    );

    const logs = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronBin, [projectRoot, `--user-data-dir=${userDataDir}`], {
        cwd: projectRoot,
        env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' },
      });

      let output = '';
      let terminating = false;
      const timeout = setTimeout(() => {
        terminating = true;
        child.kill('SIGTERM');
        reject(new Error(`Electron smoke launch timed out. Output:\n${output}`));
      }, 15000);

      const handleChunk = (chunk: Buffer) => {
        output += chunk.toString('utf8');
        if (!terminating && output.includes('AgentMultiplexer main process initialized')) {
          terminating = true;
          clearTimeout(timeout);
          child.kill('SIGTERM');
        }
      };

      child.stdout.on('data', handleChunk);
      child.stderr.on('data', handleChunk);
      child.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timeout);
        if (terminating && output.includes('AgentMultiplexer main process initialized')) {
          resolve(output);
        } else {
          reject(new Error(`Electron exited prematurely with code ${String(code)}. Output:\n${output}`));
        }
      });
    });

    expect(logs).toContain('Registered Phase 1, Phase 2, Phase 3A, Phase 3B, Phase 3C, and Phase 4 IPC handlers');
    expect(logs).toContain('AgentMultiplexer main process initialized');

    const persistedRaw = await fs.readFile(path.join(userDataDir, 'preferences.json'), 'utf8');
    const persisted = JSON.parse(persistedRaw) as {
      schemaVersion: number;
      data: { theme: string; antigravityCliPath: string };
    };
    expect(persisted.schemaVersion).toBe(1);
    expect(persisted.data.theme).toBe('dark');
    expect(persisted.data.antigravityCliPath).toBe('agy');
  }, 20000);
});
