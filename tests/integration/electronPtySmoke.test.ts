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

describe('Electron + node-pty Integration Verification', () => {
  it('spawns real node-pty shells inside Electron ABI, routes independent I/O, and cleans up cleanly', async () => {
    const projectRoot = path.resolve(__dirname, '../..');
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmultiplexer-pty-e2e-'));
    tempDirs.push(tempDir);

    const probeScriptPath = path.join(tempDir, 'pty-probe.cjs');
    const ptyModulePath = path.join(projectRoot, 'node_modules/node-pty');

    await fs.writeFile(
      probeScriptPath,
      `
const { app } = require('electron');
const pty = require(${JSON.stringify(ptyModulePath)});

app.whenReady().then(() => {
  const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
  const p1 = pty.spawn(shell, [], { name: 'xterm-256color', cols: 80, rows: 24, cwd: process.cwd(), env: process.env });
  const p2 = pty.spawn(shell, [], { name: 'xterm-256color', cols: 80, rows: 24, cwd: process.cwd(), env: process.env });

  let out1 = '';
  let out2 = '';
  let done1 = false;
  let done2 = false;
  let exited1 = false;
  let exited2 = false;
  let finishing = false;

  const maybeExit = () => {
    if (exited1 && exited2) {
      app.exit(0);
    }
  };

  p1.onExit(() => {
    exited1 = true;
    if (finishing) maybeExit();
  });

  p2.onExit(() => {
    exited2 = true;
    if (finishing) maybeExit();
  });

  const finishIfReady = () => {
    if (done1 && done2 && !finishing) {
      finishing = true;
      console.log('PTY_INTEGRATION_OK:' + p1.pid + ':' + p2.pid);
      p1.kill();
      p2.kill();
      setTimeout(() => app.exit(0), 1000);
    }
  };

  p1.onData((chunk) => {
    out1 += chunk;
    if (out1.includes('MARKER_ONE') && !done1) {
      done1 = true;
      finishIfReady();
    }
  });

  p2.onData((chunk) => {
    out2 += chunk;
    if (out2.includes('MARKER_TWO') && !done2) {
      done2 = true;
      finishIfReady();
    }
  });

  p1.write('echo MARKER_ONE\\n');
  p2.write('echo MARKER_TWO\\n');

  setTimeout(() => {
    console.error('PTY_INTEGRATION_TIMEOUT', { out1, out2 });
    p1.kill();
    p2.kill();
    app.exit(1);
  }, 8000);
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
      child.stdout.on('data', (chunk: Buffer) => {
        collected += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        collected += chunk.toString('utf8');
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code === 0 && collected.includes('PTY_INTEGRATION_OK:')) {
          resolve(collected);
        } else {
          reject(new Error(`Electron PTY probe failed (code ${String(code)}):\n${collected}`));
        }
      });
    });

    expect(output).toContain('PTY_INTEGRATION_OK:');
  }, 15000);
});
