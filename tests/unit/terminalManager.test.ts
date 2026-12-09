import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalStatusEvent,
} from '@shared/types';
import { PreferencesService } from '@main/services/persistence/preferencesService';
import {
  TerminalManager,
  resolvePtySpawnCommand,
  type PtyProcessHandle,
  type PtySpawnFn,
} from '@main/services/terminal/terminalManager';

class FakePty implements PtyProcessHandle {
  public writes: string[] = [];
  public resizes: Array<{ cols: number; rows: number }> = [];
  public killed = false;
  private dataListeners: Array<(data: string) => void> = [];
  private exitListeners: Array<(event: { exitCode: number; signal?: number }) => void> = [];

  constructor(public readonly pid: number) {}

  write(data: string): void {
    this.writes.push(data);
  }

  resize(cols: number, rows: number): void {
    this.resizes.push({ cols, rows });
  }

  kill(): void {
    this.killed = true;
  }

  onData(listener: (data: string) => void) {
    this.dataListeners.push(listener);
    return {
      dispose: () => {
        this.dataListeners = this.dataListeners.filter((item) => item !== listener);
      },
    };
  }

  onExit(listener: (event: { exitCode: number; signal?: number }) => void) {
    this.exitListeners.push(listener);
    return {
      dispose: () => {
        this.exitListeners = this.exitListeners.filter((item) => item !== listener);
      },
    };
  }

  emitData(data: string): void {
    for (const listener of [...this.dataListeners]) {
      listener(data);
    }
  }

  emitExit(exitCode: number, signal?: number): void {
    for (const listener of [...this.exitListeners]) {
      listener({ exitCode, ...(signal !== undefined ? { signal } : {}) });
    }
  }
}

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmultiplexer-term-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('TerminalManager', () => {
  it('manages four independent terminals with isolated I/O, resize, rename, kill, crash handling, and shutdown cleanup', async () => {
    const dir = await createTempDir();
    const prefsService = PreferencesService.createFromDirectory(dir);
    await prefsService.update({ defaultWorkingDirectory: dir });

    const dataEvents: TerminalDataEvent[] = [];
    const exitEvents: TerminalExitEvent[] = [];
    const statusEvents: TerminalStatusEvent[] = [];
    const ptys: FakePty[] = [];
    let nextPid = 1000;

    const spawnPty: PtySpawnFn = () => {
      const handle = new FakePty(++nextPid);
      ptys.push(handle);
      return handle;
    };

    const manager = new TerminalManager(
      prefsService,
      {
        onData: (e) => dataEvents.push(e),
        onExit: (e) => exitEvents.push(e),
        onStatus: (e) => statusEvents.push(e),
      },
      spawnPty,
    );

    const s1 = await manager.create({ title: 'Shell 1', cwd: dir });
    const s2 = await manager.create({ title: 'Shell 2', cwd: dir });
    const s3 = await manager.create({ title: 'Shell 3', cwd: dir });
    const s4 = await manager.create({ title: 'Shell 4', cwd: dir });

    expect(manager.list()).toHaveLength(4);
    expect(new Set([s1.id, s2.id, s3.id, s4.id]).size).toBe(4);
    expect(statusEvents).toHaveLength(4);

    // Isolated input/output routing
    manager.write({ terminalId: s2.id, data: 'echo two\n' });
    expect(ptys[0]?.writes).toEqual([]);
    expect(ptys[1]?.writes).toEqual(['echo two\n']);

    ptys[2]?.emitData('output-from-three');
    expect(dataEvents).toEqual([{ terminalId: s3.id, data: 'output-from-three' }]);

    // Resize bounds & isolation
    manager.resize({ terminalId: s1.id, cols: 120, rows: 40 });
    expect(ptys[0]?.resizes).toEqual([{ cols: 120, rows: 40 }]);
    expect(ptys[1]?.resizes).toEqual([]);

    // Rename
    const renamed = manager.rename({ terminalId: s1.id, title: 'Build Runner' });
    expect(renamed.title).toBe('Build Runner');

    // Kill one terminal without affecting the other three
    manager.kill(s2.id);
    expect(ptys[1]?.killed).toBe(true);
    expect(ptys[0]?.killed).toBe(false);
    expect(ptys[2]?.killed).toBe(false);
    expect(ptys[3]?.killed).toBe(false);
    expect(manager.list().map((item) => item.id)).toEqual([s1.id, s3.id, s4.id]);

    // Handle unexpected process crash gracefully
    ptys[2]?.emitExit(137, 9);
    expect(exitEvents).toEqual([{ terminalId: s3.id, exitCode: 137, signal: 9 }]);
    const crashed = manager.list().find((item) => item.id === s3.id);
    expect(crashed?.status).toBe('errored');
    expect(crashed?.pid).toBeNull();
    expect(crashed?.exitCode).toBe(137);

    // Writes to exited/crashed PTY are safely ignored
    manager.write({ terminalId: s3.id, data: 'ignored' });
    expect(ptys[2]?.writes).toEqual([]);

    // Shutdown cleanup kills remaining running PTYs
    manager.disposeAll();
    expect(ptys[0]?.killed).toBe(true);
    expect(ptys[3]?.killed).toBe(true);
    expect(manager.list()).toHaveLength(0);
  });

  it('rejects non-existent working directories cleanly', async () => {
    const dir = await createTempDir();
    const prefsService = PreferencesService.createFromDirectory(dir);
    const manager = new TerminalManager(
      prefsService,
      { onData: vi.fn(), onExit: vi.fn(), onStatus: vi.fn() },
      () => new FakePty(500),
    );

    await expect(
      manager.create({ cwd: path.join(dir, 'missing-folder') }),
    ).rejects.toThrow(/Working directory does not exist/);
  });

  it('disposeAllAsync awaits clean PTY exits and escalates stubborn processes to SIGKILL', async () => {
    const dir = await createTempDir();
    const prefsService = PreferencesService.createFromDirectory(dir);
    await prefsService.update({ defaultWorkingDirectory: dir });

    const ptys: FakePty[] = [];
    const alivePids = new Set<number>([3001, 3002]);
    const signals: Array<{ pid: number; signal?: string }> = [];

    const manager = new TerminalManager(
      prefsService,
      { onData: vi.fn(), onExit: vi.fn(), onStatus: vi.fn() },
      () => {
        const handle = new FakePty(3001 + ptys.length);
        ptys.push(handle);
        return handle;
      },
      {
        isAlive: (pid) => alivePids.has(pid),
        terminateTree: async (pid, signal) => {
          signals.push({ pid, signal });
          if (signal === 'SIGKILL') {
            alivePids.delete(pid);
          }
        },
      },
    );

    await manager.create({ cwd: dir });
    await manager.create({ cwd: dir });

    // Simulate PTY 3001 exiting gracefully right away on SIGTERM, while PTY 3002 stalls
    setTimeout(() => {
      alivePids.delete(3001);
      ptys[0]?.emitExit(0);
    }, 10);

    await manager.disposeAllAsync(60);

    expect(manager.list()).toHaveLength(0);
    expect(signals).toContainEqual({ pid: 3001, signal: 'SIGTERM' });
    expect(signals).toContainEqual({ pid: 3002, signal: 'SIGTERM' });
    expect(signals).toContainEqual({ pid: 3002, signal: 'SIGKILL' });
    expect(signals).not.toContainEqual({ pid: 3001, signal: 'SIGKILL' });
  });

  it('wraps Windows .cmd/.bat CLI executables via cmd.exe while preserving POSIX binaries', () => {
    expect(resolvePtySpawnCommand('C:\\Users\\dev\\AppData\\Roaming\\npm\\codex.cmd', [], 'win32')).toEqual({
      file: 'cmd.exe',
      args: ['/d', '/s', '/c', 'C:\\Users\\dev\\AppData\\Roaming\\npm\\codex.cmd'],
    });
    expect(resolvePtySpawnCommand('/opt/homebrew/bin/codex', [], 'darwin')).toEqual({
      file: '/opt/homebrew/bin/codex',
      args: [],
    });
  });
});
