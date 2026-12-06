import fs from 'node:fs/promises';
import path from 'node:path';
import { getEnvValue } from './envHelper';

export interface DetectedShell {
  id: string;
  label: string;
  executable: string;
  args: string[];
}

export function getDefaultShell(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === 'win32') {
    return getEnvValue(env, 'SHELL', platform) || 'powershell.exe';
  }
  if (platform === 'darwin') {
    return env.SHELL || '/bin/zsh';
  }
  return env.SHELL || '/bin/bash';
}

export function buildShellLaunchArgs(
  shellPath: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const base = pathImpl.basename(shellPath).toLowerCase();

  if (platform === 'win32') {
    if (base === 'bash.exe' || base === 'bash') {
      return ['--login'];
    }
    if (base === 'powershell.exe' || base === 'pwsh.exe' || base === 'pwsh') {
      return ['-NoLogo'];
    }
    return [];
  }

  if (base === 'zsh' || base === 'bash' || base === 'fish') {
    return ['-l'];
  }
  return [];
}

async function fileExists(candidate: string): Promise<boolean> {
  try {
    const stat = await fs.stat(candidate);
    return stat.isFile();
  } catch {
    return false;
  }
}

export async function detectAvailableShells(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Promise<DetectedShell[]> {
  if (platform === 'win32') {
    const systemRoot = getEnvValue(env, 'SystemRoot', platform) || 'C:\\Windows';
    const programFiles = getEnvValue(env, 'ProgramFiles', platform) || 'C:\\Program Files';
    const candidates: DetectedShell[] = [
      {
        id: 'powershell',
        label: 'Windows PowerShell',
        executable: path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        args: ['-NoLogo'],
      },
      {
        id: 'pwsh',
        label: 'PowerShell 7',
        executable: path.win32.join(programFiles, 'PowerShell', '7', 'pwsh.exe'),
        args: ['-NoLogo'],
      },
      {
        id: 'cmd',
        label: 'Command Prompt',
        executable: getEnvValue(env, 'ComSpec', platform) || path.win32.join(systemRoot, 'System32', 'cmd.exe'),
        args: [],
      },
      {
        id: 'git-bash',
        label: 'Git Bash',
        executable: path.win32.join(programFiles, 'Git', 'bin', 'bash.exe'),
        args: ['--login'],
      },
    ];

    const available: DetectedShell[] = [];
    for (const item of candidates) {
      if (await fileExists(item.executable)) {
        available.push(item);
      }
    }
    return available;
  }

  const candidates: DetectedShell[] =
    platform === 'darwin'
      ? [
          { id: 'zsh', label: 'Zsh', executable: '/bin/zsh', args: ['-l'] },
          { id: 'bash', label: 'Bash', executable: '/bin/bash', args: ['-l'] },
        ]
      : [
          { id: 'bash', label: 'Bash', executable: '/bin/bash', args: ['-l'] },
          { id: 'zsh', label: 'Zsh', executable: '/bin/zsh', args: ['-l'] },
          { id: 'usr-zsh', label: 'Zsh (/usr/bin)', executable: '/usr/bin/zsh', args: ['-l'] },
          { id: 'fish', label: 'Fish', executable: '/usr/bin/fish', args: ['-l'] },
        ];

  const available: DetectedShell[] = [];
  for (const item of candidates) {
    if (await fileExists(item.executable)) {
      available.push(item);
    }
  }
  return available;
}
