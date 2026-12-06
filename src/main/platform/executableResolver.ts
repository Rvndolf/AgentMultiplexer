import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { appendMissingPathDirs, getEnvValue } from './envHelper';

const execFileAsync = promisify(execFile);

export interface ExecutableResolutionOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

export interface CliProbeResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function isExecutableFile(
  candidate: string,
  platform: NodeJS.Platform,
): Promise<boolean> {
  try {
    const stat = await fs.stat(candidate);
    if (!stat.isFile()) {
      return false;
    }
    if (platform === 'win32') {
      return true;
    }
    await fs.access(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function getNvmAndFnmDirs(homeDir: string): string[] {
  const discovered: string[] = [];
  const nvmBase = path.posix.join(homeDir, '.nvm', 'versions', 'node');
  try {
    const versions = fsSync.readdirSync(nvmBase).sort().reverse();
    for (const ver of versions) {
      discovered.push(path.posix.join(nvmBase, ver, 'bin'));
    }
  } catch {
    // Directory absent on this machine.
  }

  const fnmBase = path.posix.join(homeDir, '.local', 'share', 'fnm', 'node-versions');
  try {
    const versions = fsSync.readdirSync(fnmBase).sort().reverse();
    for (const ver of versions) {
      discovered.push(path.posix.join(fnmBase, ver, 'installation', 'bin'));
    }
  } catch {
    // Directory absent on this machine.
  }
  return discovered;
}

export function getCandidateDirectories(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string[] {
  const pathRaw = getEnvValue(env, 'PATH', platform) ?? '';
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const separator = platform === 'win32' ? ';' : ':';
  const dirs = pathRaw
    .split(separator)
    .map((entry) => entry.trim())
    .filter(Boolean);

  const fallbacks: string[] =
    platform === 'win32'
      ? [
          ...(getEnvValue(env, 'APPDATA', platform)
            ? [pathImpl.join(getEnvValue(env, 'APPDATA', platform)!, 'npm')]
            : []),
          ...(getEnvValue(env, 'LOCALAPPDATA', platform)
            ? [
                pathImpl.join(getEnvValue(env, 'LOCALAPPDATA', platform)!, 'Programs'),
                pathImpl.join(getEnvValue(env, 'LOCALAPPDATA', platform)!, 'pnpm'),
              ]
            : []),
          ...(getEnvValue(env, 'NVM_SYMLINK', platform)
            ? [getEnvValue(env, 'NVM_SYMLINK', platform)!]
            : []),
          pathImpl.join(homeDir, '.volta', 'bin'),
          pathImpl.join(homeDir, '.bun', 'bin'),
          pathImpl.join(homeDir, '.local', 'bin'),
        ]
      : platform === 'darwin'
        ? [
            '/opt/homebrew/bin',
            '/opt/homebrew/sbin',
            '/usr/local/bin',
            '/usr/local/sbin',
            pathImpl.join(homeDir, '.local', 'bin'),
            pathImpl.join(homeDir, '.npm-global', 'bin'),
            pathImpl.join(homeDir, '.volta', 'bin'),
            pathImpl.join(homeDir, '.bun', 'bin'),
            pathImpl.join(homeDir, 'Library', 'pnpm'),
            pathImpl.join(homeDir, '.local', 'share', 'pnpm'),
            pathImpl.join(homeDir, '.asdf', 'shims'),
            pathImpl.join(homeDir, '.local', 'share', 'mise', 'shims'),
            ...getNvmAndFnmDirs(homeDir),
          ]
        : [
            '/usr/local/bin',
            '/usr/local/sbin',
            pathImpl.join(homeDir, '.local', 'bin'),
            pathImpl.join(homeDir, '.npm-global', 'bin'),
            pathImpl.join(homeDir, '.volta', 'bin'),
            pathImpl.join(homeDir, '.bun', 'bin'),
            pathImpl.join(homeDir, '.local', 'share', 'pnpm'),
            pathImpl.join(homeDir, '.asdf', 'shims'),
            pathImpl.join(homeDir, '.local', 'share', 'mise', 'shims'),
            ...getNvmAndFnmDirs(homeDir),
          ];

  const seen = new Set<string>();
  const combined: string[] = [];
  for (const dir of [...dirs, ...fallbacks]) {
    const key = platform === 'win32' ? dir.toLowerCase() : dir;
    if (!seen.has(key)) {
      seen.add(key);
      combined.push(dir);
    }
  }
  return combined;
}

export function getExecutableExtensions(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  if (platform !== 'win32') {
    return [''];
  }
  const pathext = getEnvValue(env, 'PATHEXT', platform) ?? '.EXE;.CMD;.BAT;.COM';
  const exts = pathext
    .split(';')
    .map((ext) => ext.trim())
    .filter(Boolean);
  return ['', ...exts];
}

/**
 * Resolves a CLI binary name or explicit path across macOS, Windows, and Linux
 * without assuming /opt/homebrew or /Users exists.
 */
export async function resolveExecutable(
  commandOrPath: string,
  options: ExecutableResolutionOptions = {},
): Promise<string | null> {
  const trimmed = commandOrPath.trim();
  if (!trimmed) {
    return null;
  }

  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const extensions = getExecutableExtensions(platform, env);

  const looksLikePath =
    pathImpl.isAbsolute(trimmed) ||
    trimmed.includes('/') ||
    trimmed.includes('\\');

  if (looksLikePath) {
    for (const ext of extensions) {
      const candidate =
        ext && !trimmed.toLowerCase().endsWith(ext.toLowerCase())
          ? `${trimmed}${ext}`
          : trimmed;
      if (await isExecutableFile(candidate, platform)) {
        return candidate;
      }
    }
    return null;
  }

  const searchDirs = getCandidateDirectories(platform, env, homeDir);
  for (const dir of searchDirs) {
    for (const ext of extensions) {
      const fileName =
        ext && !trimmed.toLowerCase().endsWith(ext.toLowerCase())
          ? `${trimmed}${ext}`
          : trimmed;
      const candidate = pathImpl.join(dir, fileName);
      if (await isExecutableFile(candidate, platform)) {
        return candidate;
      }
    }
  }

  return null;
}

export function buildProbeEnv(baseEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value === 'string') {
      env[key] = value;
    }
  }
  appendMissingPathDirs(env, getCandidateDirectories(process.platform, env), process.platform);
  return env;
}

/**
 * Executes a non-interactive CLI probe safely via execFile without shell interpolation.
 * Augments PATH with discovered tool directories so scripts using `#!/usr/bin/env node`
 * still resolve when Electron launches from a GUI session with minimal PATH.
 * On Windows, .cmd/.bat wrappers require cmd.exe /d /s /c invocation.
 */
export async function runCliProbe(
  executablePath: string,
  args: string[],
  options: { cwd?: string; env?: Record<string, string>; timeoutMs?: number } = {},
): Promise<CliProbeResult> {
  const timeout = options.timeoutMs ?? 8000;
  const isWinBatch =
    process.platform === 'win32' && /\.(cmd|bat)$/i.test(executablePath);

  const file = isWinBatch ? 'cmd.exe' : executablePath;
  const finalArgs = isWinBatch ? ['/d', '/s', '/c', executablePath, ...args] : args;
  const env = buildProbeEnv(options.env ?? process.env);

  try {
    const { stdout, stderr } = await execFileAsync(file, finalArgs, {
      cwd: options.cwd,
      env,
      timeout,
      maxBuffer: 2 * 1024 * 1024,
      encoding: 'utf8',
    });
    return { ok: true, exitCode: 0, stdout, stderr };
  } catch (error) {
    const err = error as NodeJS.ErrnoException & {
      stdout?: string;
      stderr?: string;
      code?: number | string;
    };
    return {
      ok: false,
      exitCode: typeof err.code === 'number' ? err.code : 1,
      stdout: typeof err.stdout === 'string' ? err.stdout : '',
      stderr: typeof err.stderr === 'string' ? err.stderr : err.message,
    };
  }
}
