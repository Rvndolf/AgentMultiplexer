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
