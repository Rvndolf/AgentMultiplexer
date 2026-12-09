import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import * as pty from 'node-pty';
import type {
  CreateTerminalRequest,
  RenameTerminalRequest,
  ResizeTerminalRequest,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalSession,
  TerminalStatusEvent,
  WriteTerminalRequest,
} from '@shared/types';
import { mergeTerminalEnv } from '../../platform/envHelper';
import { getCandidateDirectories } from '../../platform/executableResolver';
import {
  buildPtyPlatformOptions,
  isProcessAlive,
  terminateProcessTree,
  terminatePtyHandle,
} from '../../platform/processLifecycle';
import { buildShellLaunchArgs } from '../../platform/shellDetector';
import { AppLogger } from '../logging/logger';
import type { PreferencesService } from '../persistence/preferencesService';

export interface ProcessLifecycleOps {
  isAlive: (pid: number) => boolean;
  terminateTree: (pid: number, signal?: 'SIGTERM' | 'SIGKILL') => Promise<void>;
}

const DEFAULT_PROCESS_LIFECYCLE_OPS: ProcessLifecycleOps = {
  isAlive: isProcessAlive,
  terminateTree: (pid, signal) => terminateProcessTree(pid, signal),
};

const NOOP_PROCESS_LIFECYCLE_OPS: ProcessLifecycleOps = {
  isAlive: () => false,
  terminateTree: async () => {},
};

export interface PtyDisposable {
  dispose(): void;
}

export interface PtyProcessHandle {
  readonly pid: number;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  onData(listener: (data: string) => void): PtyDisposable;
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): PtyDisposable;
}

export interface PtySpawnOptions {
  name: string;
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
  useConpty?: boolean;
}

export type PtySpawnFn = (
  file: string,
  args: string[],
  options: PtySpawnOptions,
) => PtyProcessHandle;

export interface TerminalEventsSink {
  onData: (event: TerminalDataEvent) => void;
  onExit: (event: TerminalExitEvent) => void;
  onStatus: (event: TerminalStatusEvent) => void;
}

interface ManagedTerminal {
  session: TerminalSession;
  pty: PtyProcessHandle;
  disposables: PtyDisposable[];
}

function defaultPtySpawn(
  file: string,
  args: string[],
  options: PtySpawnOptions,
): PtyProcessHandle {
  return pty.spawn(file, args, options);
}

function clampCols(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 80;
  }
  return Math.max(10, Math.min(500, Math.floor(value)));
}

function clampRows(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 24;
  }
  return Math.max(4, Math.min(200, Math.floor(value)));
}

/**
 * Resolves PTY executable + args across platforms. On Windows, .cmd/.bat CLI
 * shims (such as npm-installed CLIs) cannot be spawned directly by node-pty
 * without cmd.exe /d /s /c.
 */
export function resolvePtySpawnCommand(
  executable: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
): { file: string; args: string[] } {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(executable)) {
    return {
      file: 'cmd.exe',
      args: ['/d', '/s', '/c', executable, ...args],
    };
  }
  return { file: executable, args };
}

/**
 * Owns independent node-pty OS shell/CLI processes in the Electron main process.
 * Terminal sessions survive UI tab, filter, and layout switches until explicitly killed or exited.
 */
export class TerminalManager {
  private readonly logger = new AppLogger('terminal:manager');
  private readonly sessions = new Map<string, ManagedTerminal>();
  private readonly exitWaiters = new Map<string, Set<() => void>>();
  private readonly processOps: ProcessLifecycleOps;
  private sequence = 0;

  constructor(
    private readonly preferencesService: PreferencesService,
    private readonly events: TerminalEventsSink,
    private readonly spawnPty: PtySpawnFn = defaultPtySpawn,
    processOps?: ProcessLifecycleOps,
  ) {
    this.processOps =
      processOps ??
      (spawnPty === defaultPtySpawn
        ? DEFAULT_PROCESS_LIFECYCLE_OPS
        : NOOP_PROCESS_LIFECYCLE_OPS);
  }

  async create(request: CreateTerminalRequest): Promise<TerminalSession> {
    const preferences = await this.preferencesService.get();
    const cwd = request.cwd?.trim() || preferences.defaultWorkingDirectory;
    const shell = request.shell?.trim() || preferences.terminal.defaultShell;
    const cols = clampCols(request.cols);
    const rows = clampRows(request.rows);
    const providerId = request.providerId ?? 'shell';

    const stats = await fs.stat(cwd).catch(() => null);
    if (!stats || !stats.isDirectory()) {
      throw new Error(`Working directory does not exist or is not a directory: ${cwd}`);
    }

    const id = crypto.randomUUID();
    this.sequence += 1;
    const title = request.title?.trim() || `Terminal ${this.sequence}`;
    const now = new Date().toISOString();

    const session: TerminalSession = {
      id,
      title,
      cwd,
      shell,
      pid: null,
      cols,
      rows,
      status: 'starting',
      exitCode: null,
      exitSignal: null,
      projectId: request.projectId ?? null,
      providerId,
      slotRole: request.slotRole ?? 'manual',
      accountProfileId: request.accountProfileId ?? null,
      conversationId: request.conversationId ?? null,
      createdAt: now,
      lastActiveAt: now,
    };

    const launchArgs =
      request.args !== undefined ? request.args : buildShellLaunchArgs(shell);
    const spawnTarget = resolvePtySpawnCommand(shell, launchArgs);

    let ptyHandle: PtyProcessHandle;
    try {
      ptyHandle = this.spawnPty(spawnTarget.file, spawnTarget.args, {
        name: 'xterm-256color',
        cols,
        rows,
        cwd,
        env: mergeTerminalEnv(
          process.env,
          request.envOverrides,
          process.platform,
          getCandidateDirectories(),
        ),
        ...buildPtyPlatformOptions(),
      });
    } catch (error) {
      session.status = 'errored';
      this.logger.error('Failed to spawn PTY process', {
        terminalId: id,
        shell,
        cwd,
        providerId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new Error(
        `Failed to start "${shell}": ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    session.pid = ptyHandle.pid;
    session.status = 'running';

    const managed: ManagedTerminal = {
      session,
      pty: ptyHandle,
      disposables: [],
    };

    const dataDisposable = ptyHandle.onData((data) => {
      managed.session.lastActiveAt = new Date().toISOString();
      this.events.onData({ terminalId: id, data });
    });

    const exitDisposable = ptyHandle.onExit(({ exitCode, signal }) => {
      this.handlePtyExit(id, exitCode, signal);
    });

    managed.disposables.push(dataDisposable, exitDisposable);
    this.sessions.set(id, managed);

    this.events.onStatus({
      terminalId: id,
      status: session.status,
      pid: session.pid,
      lastActiveAt: session.lastActiveAt,
    });

    this.logger.info('Terminal session created', {
      terminalId: id,
      pid: session.pid,
      shell,
      cwd,
      providerId,
      accountProfileId: session.accountProfileId,
    });

    return { ...session };
  }

  list(): TerminalSession[] {
    return Array.from(this.sessions.values())
      .map((item) => ({ ...item.session }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  rename(request: RenameTerminalRequest): TerminalSession {
    const managed = this.sessions.get(request.terminalId);
    if (!managed) {
      throw new Error(`Terminal session not found: ${request.terminalId}`);
    }
    const nextTitle = request.title.trim();
    if (!nextTitle) {
      throw new Error('Terminal title cannot be empty.');
    }
    managed.session.title = nextTitle;
    return { ...managed.session };
  }

  write(request: WriteTerminalRequest): void {
    const managed = this.sessions.get(request.terminalId);
    if (!managed || managed.session.status !== 'running') {
      return;
    }
    managed.session.lastActiveAt = new Date().toISOString();
    managed.pty.write(request.data);
  }

  resize(request: ResizeTerminalRequest): void {
    const managed = this.sessions.get(request.terminalId);
    if (!managed || managed.session.status !== 'running') {
      return;
    }
    const cols = clampCols(request.cols);
    const rows = clampRows(request.rows);
    if (managed.session.cols === cols && managed.session.rows === rows) {
      return;
    }
    managed.session.cols = cols;
    managed.session.rows = rows;
    managed.pty.resize(cols, rows);
  }

  kill(terminalId: string): void {
    const managed = this.sessions.get(terminalId);
    if (!managed) {
      return;
    }
    this.cleanupManaged(managed, true);
    this.sessions.delete(terminalId);
    this.logger.info('Terminal session closed', { terminalId });
  }

  disposeAll(): void {
    for (const [terminalId, managed] of this.sessions.entries()) {
      this.cleanupManaged(managed, true);
      this.resolveExitWaiters(terminalId);
      this.sessions.delete(terminalId);
    }
    this.logger.info('Disposed all terminal sessions');
  }

  /**
   * Asynchronously stops all active PTYs and child process trees, awaiting clean exit
   * up to graceMs before escalating stubborn POSIX/Windows process trees to SIGKILL.
   */
  async disposeAllAsync(graceMs = 1500): Promise<void> {
    const activeEntries = Array.from(this.sessions.entries());
    if (activeEntries.length === 0) {
      return;
    }

    const targets: Array<{ id: string; pid: number | null; exited: Promise<void> }> = [];

    for (const [id, managed] of activeEntries) {
      const pid = managed.session.pid;
      const isRunning =
        managed.session.status === 'running' || managed.session.status === 'starting';

      const exited = isRunning
        ? new Promise<void>((resolve) => {
            const set = this.exitWaiters.get(id) ?? new Set();
            set.add(resolve);
            this.exitWaiters.set(id, set);
          })
        : Promise.resolve();

      // Terminate handle first (keeping exit listener attached until race completes? No — trigger kill now)
      if (isRunning) {
        try {
          terminatePtyHandle(managed.pty);
          if (pid !== null) {
            void this.processOps.terminateTree(pid, 'SIGTERM');
          }
        } catch (error) {
          this.logger.warn('Failed initial SIGTERM on PTY', {
            terminalId: id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      targets.push({ id, pid, exited });
    }

    const allExitedPromise = Promise.all(targets.map((t) => t.exited));
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, graceMs);
    });

    await Promise.race([allExitedPromise, timeoutPromise]);
    if (timer) {
      clearTimeout(timer);
    }

    for (const target of targets) {
      const managed = this.sessions.get(target.id);
      if (target.pid !== null && this.processOps.isAlive(target.pid)) {
        await this.processOps.terminateTree(target.pid, 'SIGKILL');
      }
      if (managed) {
        this.cleanupManaged(managed, false);
        this.sessions.delete(target.id);
      }
      this.resolveExitWaiters(target.id);
    }

    this.logger.info('Disposed all terminal sessions asynchronously', {
      count: targets.length,
    });
  }

  private resolveExitWaiters(terminalId: string): void {
    const waiters = this.exitWaiters.get(terminalId);
    if (!waiters) {
      return;
    }
    this.exitWaiters.delete(terminalId);
    for (const resolve of waiters) {
      resolve();
    }
  }

  private handlePtyExit(terminalId: string, exitCode: number, signal?: number): void {
    const managed = this.sessions.get(terminalId);
    this.resolveExitWaiters(terminalId);
    if (!managed) {
      return;
    }

    this.cleanupManaged(managed, false);
    const now = new Date().toISOString();
    managed.session.pid = null;
    managed.session.exitCode = exitCode;
    managed.session.exitSignal = signal ?? null;
    managed.session.status = signal ? 'errored' : 'exited';
    managed.session.lastActiveAt = now;

    this.events.onStatus({
      terminalId,
      status: managed.session.status,
      pid: null,
      lastActiveAt: now,
    });

    this.events.onExit({
      terminalId,
      exitCode,
      ...(signal !== undefined ? { signal } : {}),
    });

    this.logger.info('Terminal process exited', {
      terminalId,
      exitCode,
      signal: signal ?? null,
    });
  }

  private cleanupManaged(managed: ManagedTerminal, killProcess: boolean): void {
    for (const disposable of managed.disposables.splice(0)) {
      try {
        disposable.dispose();
      } catch {
        // Ignore disposal errors during shutdown.
      }
    }

    if (
      killProcess &&
      (managed.session.status === 'running' || managed.session.status === 'starting')
    ) {
      try {
        terminatePtyHandle(managed.pty);
      } catch (error) {
        this.logger.warn('Failed to kill PTY process cleanly', {
          terminalId: managed.session.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
}
