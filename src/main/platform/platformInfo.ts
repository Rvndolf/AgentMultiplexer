export type NormalizedOs = 'macos' | 'windows' | 'linux' | 'other';

export interface PlatformInfo {
  os: NormalizedOs;
  platform: NodeJS.Platform;
  arch: string;
  isMac: boolean;
  isWindows: boolean;
  isLinux: boolean;
  titleBarStyle: 'hiddenInset' | 'default';
  keepAliveOnWindowClose: boolean;
}

export function getPlatformInfo(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): PlatformInfo {
  const os: NormalizedOs =
    platform === 'darwin'
      ? 'macos'
      : platform === 'win32'
        ? 'windows'
        : platform === 'linux'
          ? 'linux'
          : 'other';

  return {
    os,
    platform,
    arch,
    isMac: platform === 'darwin',
    isWindows: platform === 'win32',
    isLinux: platform === 'linux',
    titleBarStyle: platform === 'darwin' ? 'hiddenInset' : 'default',
    // Cleanly exit when last window closes on macOS, Windows, and Linux to prevent orphaned processes.
    keepAliveOnWindowClose: false,
  };
}
