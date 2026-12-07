import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getEnvValue, mergeTerminalEnv, setEnvValue } from '@main/platform/envHelper';
import {
  buildProbeEnv,
  getCandidateDirectories,
  getExecutableExtensions,
  resolveExecutable,
  runCliProbe,
} from '@main/platform/executableResolver';
import {
  hasAbsolutePrefix,
  isPathInsideRoot,
  normalizeForComparison,
  toPosixRelative,
} from '@main/platform/pathHelper';
import { getPlatformInfo } from '@main/platform/platformInfo';
import { buildShellLaunchArgs, getDefaultShell } from '@main/platform/shellDetector';

const createdDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    createdDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('Phase 3B Cross-Platform Compatibility Layer', () => {
  it('normalizes OS metadata, window titleBarStyle, and keep-alive flags per platform', () => {
    const mac = getPlatformInfo('darwin', 'arm64');
    expect(mac).toMatchObject({
      os: 'macos',
      isMac: true,
      isWindows: false,
      titleBarStyle: 'hiddenInset',
      keepAliveOnWindowClose: false,
    });

    const win = getPlatformInfo('win32', 'x64');
    expect(win).toMatchObject({
      os: 'windows',
      isMac: false,
      isWindows: true,
      titleBarStyle: 'default',
      keepAliveOnWindowClose: false,
    });

    const linux = getPlatformInfo('linux', 'x64');
    expect(linux).toMatchObject({
      os: 'linux',
      isLinux: true,
      titleBarStyle: 'default',
      keepAliveOnWindowClose: false,
    });
  });

  it('handles Windows case-insensitive env merging without duplicating keys or mutating process.env', () => {
    const originalEnv = { ...process.env };
    const winEnv: Record<string, string> = { Path: 'C:\\Windows\\System32' };
    setEnvValue(winEnv, 'PATH', 'C:\\Tools', 'win32');
    expect(Object.keys(winEnv)).toEqual(['Path']);
    expect(getEnvValue(winEnv, 'path', 'win32')).toBe('C:\\Tools');

    const merged = mergeTerminalEnv(
      { Path: 'C:\\Windows', ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
      { CUSTOM_VAR: 'alpha' },
      'win32',
    );
    expect(merged.TERM).toBe('xterm-256color');
    expect(merged.COLORTERM).toBe('truecolor');
    expect(merged.PYTHONIOENCODING).toBe('utf-8');
    expect(merged.CUSTOM_VAR).toBe('alpha');
    expect(process.env).toEqual(originalEnv);
  });

  it('validates path confinement across POSIX and Windows drive roots', () => {
    expect(toPosixRelative('src\\components\\App.tsx')).toBe('src/components/App.tsx');
    expect(hasAbsolutePrefix('/etc/passwd')).toBe(true);
    expect(hasAbsolutePrefix('C:\\Users\\dev')).toBe(true);
    expect(hasAbsolutePrefix('..\\secret')).toBe(false);

    expect(isPathInsideRoot('/Users/dev/repo', '/Users/dev/repo/src/index.ts', 'darwin')).toBe(true);
    expect(isPathInsideRoot('/Users/dev/repo', '/Users/dev/other/index.ts', 'darwin')).toBe(false);

    expect(
      normalizeForComparison('C:\\Users\\Dev\\Repo\\src\\..\\app.ts', 'win32'),
    ).toBe('c:\\users\\dev\\repo\\app.ts');
    expect(
      isPathInsideRoot('C:\\', 'c:\\Projects\\agent\\main.ts', 'win32'),
    ).toBe(true);
    expect(
      isPathInsideRoot('C:\\Projects\\Alpha', 'D:\\Projects\\Alpha\\index.ts', 'win32'),
    ).toBe(false);
    expect(
      isPathInsideRoot('C:\\Projects\\Alpha', 'C:\\Projects\\Alpha-Other\\index.ts', 'win32'),
    ).toBe(false);
  });

  it('selects appropriate default shells and login flags per OS', () => {
    expect(getDefaultShell({ SHELL: '/bin/bash' }, 'darwin')).toBe('/bin/bash');
    expect(getDefaultShell({}, 'darwin')).toBe('/bin/zsh');
    expect(getDefaultShell({}, 'linux')).toBe('/bin/bash');
    expect(getDefaultShell({}, 'win32')).toBe('powershell.exe');

    expect(buildShellLaunchArgs('/bin/zsh', 'darwin')).toEqual(['-l']);
    expect(buildShellLaunchArgs('/usr/bin/bash', 'linux')).toEqual(['-l']);
    expect(buildShellLaunchArgs('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'win32')).toEqual([
      '-NoLogo',
    ]);
    expect(buildShellLaunchArgs('C:\\Program Files\\Git\\bin\\bash.exe', 'win32')).toEqual(['--login']);
    expect(buildShellLaunchArgs('C:\\Windows\\System32\\cmd.exe', 'win32')).toEqual([]);
  });

  it('computes Windows candidate directories / PATHEXT extensions and resolves executables with spaces', async () => {
    const winDirs = getCandidateDirectories(
      'win32',
      {
        Path: 'C:\\Windows\\System32;C:\\Tools',
        APPDATA: 'C:\\Users\\Dev\\AppData\\Roaming',
        LOCALAPPDATA: 'C:\\Users\\Dev\\AppData\\Local',
      },
      'C:\\Users\\Dev',
    );
    expect(winDirs).toContain('C:\\Users\\Dev\\AppData\\Roaming\\npm');
    expect(winDirs).toContain('C:\\Users\\Dev\\AppData\\Local\\Programs');

    const exts = getExecutableExtensions('win32', { PATHEXT: '.EXE;.CMD;.BAT' });
    expect(exts).toEqual(['', '.EXE', '.CMD', '.BAT']);

    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux exec dir '));
    createdDirs.push(tempRoot);
    const binDir = path.join(tempRoot, 'my tools');
    await fs.mkdir(binDir, { recursive: true });
    const fakeBin = path.join(binDir, 'demo-agent');
    await fs.writeFile(fakeBin, '#!/bin/sh\necho 1.0.0\n', 'utf8');
    await fs.chmod(fakeBin, 0o755);

    const resolved = await resolveExecutable('demo-agent', {
      env: { PATH: binDir },
      homeDir: tempRoot,
    });
    expect(resolved).toBe(fakeBin);

    const explicit = await resolveExecutable(fakeBin, {
      env: {},
      homeDir: tempRoot,
    });
    expect(explicit).toBe(fakeBin);

    const missing = await resolveExecutable('nonexistent-cli-xyz-999', {
      env: { PATH: tempRoot },
      homeDir: tempRoot,
    });
    expect(missing).toBeNull();
  });

  it('augments PATH in buildProbeEnv and mergeTerminalEnv for GUI launches without mutating process.env', async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-path-'));
    createdDirs.push(tempRoot);

    const nvmBin = path.join(tempRoot, '.nvm', 'versions', 'node', 'v22.5.0', 'bin');
    await fs.mkdir(nvmBin, { recursive: true });
    const fakeNvmCli = path.join(nvmBin, 'nvm-hosted-agent');
    await fs.writeFile(fakeNvmCli, '#!/bin/sh\necho 0.72.0\n', 'utf8');
    await fs.chmod(fakeNvmCli, 0o755);

    // Simulate macOS GUI Electron launch with stripped PATH
    const minimalEnv = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
    const candidateDirs = getCandidateDirectories('darwin', minimalEnv, tempRoot);
    expect(candidateDirs).toContain('/opt/homebrew/bin');
    expect(candidateDirs).toContain(nvmBin);

    const resolvedFromNvm = await resolveExecutable('nvm-hosted-agent', {
      platform: 'darwin',
      env: minimalEnv,
      homeDir: tempRoot,
    });
    expect(resolvedFromNvm).toBe(fakeNvmCli);

    const terminalEnv = mergeTerminalEnv(
      minimalEnv,
      {},
      'darwin',
      candidateDirs,
    );
    expect(terminalEnv.PATH?.startsWith('/usr/bin:/bin:/usr/sbin:/sbin')).toBe(true);
    expect(terminalEnv.PATH).toContain('/opt/homebrew/bin');
    expect(terminalEnv.PATH).toContain(nvmBin);

    const probeEnv = buildProbeEnv(minimalEnv);
    expect(probeEnv.PATH).toContain(process.platform === 'darwin' ? '/opt/homebrew/bin' : '/usr/local/bin');

    const probe = await runCliProbe(fakeNvmCli, ['--version'], { env: minimalEnv });
    expect(probe.ok).toBe(true);
    expect(probe.stdout.trim()).toBe('0.72.0');
  });
});
