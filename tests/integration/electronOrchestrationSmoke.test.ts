import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { IPC_CHANNELS } from '@shared/constants/ipc';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('Electron Phase 4 Orchestration Preload & IPC Smoke', () => {
  it('exposes coordinator and orchestration APIs safely in sandboxed BrowserWindow without leaking credentials or Node primitives', async () => {
    const projectRoot = path.resolve(__dirname, '../..');
    const builtPreload = path.join(projectRoot, '.vite/build/preload.cjs');
    const preloadExists = await fs
      .access(builtPreload)
      .then(() => true)
      .catch(() => false);

    if (!preloadExists) {
      throw new Error(
        'Built preload bundle (.vite/build/preload.cjs) is missing. Run npm run package first.',
      );
    }

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-orch-electron-'));
    tempDirs.push(tempDir);

    const probeScriptPath = path.join(tempDir, 'orch-smoke.cjs');
    await fs.writeFile(
      probeScriptPath,
      `
const { app, BrowserWindow, ipcMain, safeStorage } = require('electron');

app.whenReady().then(async () => {
  let encryptionAvailable = false;
  try {
    encryptionAvailable = await safeStorage.isAsyncEncryptionAvailable();
  } catch {
    encryptionAvailable = false;
  }

  ipcMain.handle(${JSON.stringify(IPC_CHANNELS.COORDINATOR_GET_STATUS)}, async () => ({
    ok: true,
    data: {
      credential: {
        providerId: 'anthropic',
        configured: false,
        persistenceMode: 'none',
        storageBackend: process.platform,
        encryptionAvailable,
        updatedAt: null,
        warning: null,
      },
      availability: {
        providerId: 'anthropic',
        displayName: 'Anthropic',
        configured: false,
        available: false,
        checkedAt: '2026-01-01T00:00:00.000Z',
        modelId: 'claude-sonnet-4-5',
        detail: 'Not configured',
        errorCode: 'MISSING_CREDENTIALS',
      },
    },
  }));

  ipcMain.handle(${JSON.stringify(IPC_CHANNELS.ORCHESTRATION_LIST_ROLES)}, async () => ({
    ok: true,
    data: [{ id: 'researcher', name: 'Researcher', description: 'Read-only', systemInstructions: 'Inspect', readOnly: true, preferredProviders: ['codex'], isBuiltIn: true }],
  }));

  ipcMain.handle(${JSON.stringify(IPC_CHANNELS.ORCHESTRATION_GET_RECOVERY_SUMMARY)}, async () => ({
    ok: true,
    data: null,
  }));

  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: ${JSON.stringify(builtPreload)},
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  await win.loadURL('data:text/html;charset=utf-8,<html><body>ok</body></html>');

  const result = await win.webContents.executeJavaScript(\`
    (async () => {
      const api = window.agentMultiplexer;
      if (!api || !api.coordinator || !api.orchestration) {
        return { ok: false, reason: 'Missing coordinator or orchestration bridge' };
      }
      if (typeof window.require !== 'undefined' || typeof window.process !== 'undefined' || typeof api.ipcRenderer !== 'undefined') {
        return { ok: false, reason: 'Node or Electron primitive leaked to renderer' };
      }
      const status = await api.coordinator.getStatus();
      const roles = await api.orchestration.listRoles();
      const recovery = await api.orchestration.getRecoverySummary();
      const unsub = api.orchestration.onWorkflowUpdated(() => {});
      unsub();
      return {
        ok: status.ok && roles.ok && recovery.ok && Array.isArray(roles.data) && roles.data.length === 1,
        coordinatorMethods: Object.keys(api.coordinator).length,
        orchestrationMethods: Object.keys(api.orchestration).length,
      };
    })()
  \`);

  win.close();
  if (result && result.ok && result.coordinatorMethods === 6 && result.orchestrationMethods === 20) {
    console.log('ELECTRON_ORCHESTRATION_SMOKE_OK');
    app.exit(0);
  } else {
    console.error('ELECTRON_ORCHESTRATION_SMOKE_FAIL', JSON.stringify(result));
    app.exit(1);
  }
});
`,
      'utf8',
    );

    const electronBin = path.join(
      projectRoot,
      'node_modules/.bin',
      process.platform === 'win32' ? 'electron.cmd' : 'electron',
    );

    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        electronBin,
        [probeScriptPath, `--user-data-dir=${path.join(tempDir, 'userdata')}`],
        { cwd: projectRoot, env: { ...process.env } },
      );

      let collected = '';
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error(`Electron orchestration smoke timed out:\n${collected}`));
      }, 15000);

      child.stdout.on('data', (chunk: Buffer) => {
        collected += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        collected += chunk.toString('utf8');
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0 && collected.includes('ELECTRON_ORCHESTRATION_SMOKE_OK')) {
          resolve(collected);
        } else {
          reject(
            new Error(
              `Electron orchestration smoke failed (code ${String(code)}):\n${collected}`,
            ),
          );
        }
      });
    });

    expect(output).toContain('ELECTRON_ORCHESTRATION_SMOKE_OK');
  }, 20000);
});
