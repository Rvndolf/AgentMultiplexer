import path from 'node:path';

export function toPosixRelative(relativePath: string): string {
  return relativePath.split(/[/\\]+/).filter(Boolean).join('/');
}

export function hasAbsolutePrefix(inputPath: string): boolean {
  const trimmed = inputPath.trim();
  return (
    path.isAbsolute(trimmed) ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    /^[a-zA-Z]:/.test(trimmed)
  );
}

export function normalizeForComparison(
  targetPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const resolved = platform === 'win32'
    ? path.win32.normalize(targetPath)
    : path.posix.normalize(targetPath);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Verifies realTarget resides inside realRoot across POSIX and Windows drive roots,
 * handling trailing drive-root separators (e.g., C:\) and case-insensitivity on win32.
 */
export function isPathInsideRoot(
  realRoot: string,
  realTarget: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const normRoot = normalizeForComparison(realRoot, platform);
  const normTarget = normalizeForComparison(realTarget, platform);
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;

  const rel = pathImpl.relative(normRoot, normTarget);
  if (rel === '') {
    return true;
  }
  return !rel.startsWith('..') && !pathImpl.isAbsolute(rel);
}
