import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface PtyPlatformOptions {
  useConpty?: boolean;
}

export function buildPtyPlatformOptions(
  platform: NodeJS.Platform = process.platform,
): PtyPlatformOptions {
  if (platform === 'win32') {
    return { useConpty: true };
  }
  return {};
}

export function terminatePtyHandle(
  ptyHandle: { kill(signal?: string): void },
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === 'win32') {
    ptyHandle.kill();
    return;
  }
  ptyHandle.kill('SIGTERM');
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // EPERM indicates the process exists even though signalling is restricted.
    return code === 'EPERM';
  }
}

/**
 * Terminates a spawned CLI/PTY process tree cleanly across POSIX (process group)
 * and Windows (taskkill /T /F). Swallows ESRCH if the process has already exited.
 */
export async function terminateProcessTree(
  pid: number,
  signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM',
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0) {
    return;
  }

  if (platform === 'win32') {
    try {
      await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        timeout: 4000,
      });
    } catch {
      // Ignore if process already exited or taskkill unavailable in mock.
    }
    return;
  }

  try {
    // Negative PID targets the entire POSIX process group led by the pty shell.
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // Process already exited.
    }
  }
}
