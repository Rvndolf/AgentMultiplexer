import path from 'node:path';

/**
 * Case-aware environment variable helpers.
 * Windows environment keys are case-insensitive (e.g., `Path` vs `PATH`),
 * so merging must update existing keys rather than creating duplicates.
 */
export function getEnvValue(
  env: Record<string, string | undefined>,
  key: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platform !== 'win32') {
    return env[key];
  }
  const target = key.toLowerCase();
  for (const [entryKey, entryVal] of Object.entries(env)) {
    if (entryKey.toLowerCase() === target) {
      return entryVal;
    }
  }
  return undefined;
}

export function setEnvValue(
  env: Record<string, string>,
  key: string,
  value: string,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === 'win32') {
    const target = key.toLowerCase();
    for (const existingKey of Object.keys(env)) {
      if (existingKey.toLowerCase() === target) {
        env[existingKey] = value;
        return;
      }
    }
  }
  env[key] = value;
}

/**
 * Appends missing candidate directories to PATH on a cloned env object
 * without clobbering user PATH precedence or mutating the source object.
 */
export function appendMissingPathDirs(
  env: Record<string, string>,
  candidateDirs: string[],
  platform: NodeJS.Platform = process.platform,
): void {
  if (candidateDirs.length === 0) {
    return;
  }
  const separator = platform === 'win32' ? ';' : ':';
  const currentRaw = getEnvValue(env, 'PATH', platform) ?? '';
  const currentEntries = currentRaw
    .split(separator)
    .map((entry) => entry.trim())
    .filter(Boolean);

  const normalize = (dir: string): string => {
    const normalized =
      platform === 'win32' ? path.win32.normalize(dir) : path.posix.normalize(dir);
    return platform === 'win32' ? normalized.toLowerCase() : normalized;
  };

  const seen = new Set(currentEntries.map(normalize));
  const nextEntries = [...currentEntries];
  for (const dir of candidateDirs) {
    const trimmed = dir.trim();
    if (!trimmed) {
      continue;
    }
    const key = normalize(trimmed);
    if (!seen.has(key)) {
      seen.add(key);
      nextEntries.push(trimmed);
    }
  }

  setEnvValue(env, 'PATH', nextEntries.join(separator), platform);
}

export function mergeTerminalEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  overrides: Record<string, string> = {},
  platform: NodeJS.Platform = process.platform,
  extraPathDirs: string[] = [],
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value === 'string') {
      env[key] = value;
    }
  }

  if (extraPathDirs.length > 0) {
    appendMissingPathDirs(env, extraPathDirs, platform);
  }

  setEnvValue(env, 'TERM', 'xterm-256color', platform);
  setEnvValue(env, 'COLORTERM', 'truecolor', platform);

  if (platform === 'win32') {
    if (!getEnvValue(env, 'PYTHONIOENCODING', platform)) {
      setEnvValue(env, 'PYTHONIOENCODING', 'utf-8', platform);
    }
  }

  for (const [key, value] of Object.entries(overrides)) {
    setEnvValue(env, key, value, platform);
  }

  return env;
}

/**
 * Builds a clean, non-interactive environment for headless CLI child processes.
 * Avoids forcing PTY color/terminal variables while augmenting PATH and preserving
 * Windows case-insensitive environment key semantics.
 */
export function buildHeadlessEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  overrides: Record<string, string> = {},
  platform: NodeJS.Platform = process.platform,
  extraPathDirs: string[] = [],
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value === 'string') {
      env[key] = value;
    }
  }

  if (extraPathDirs.length > 0) {
    appendMissingPathDirs(env, extraPathDirs, platform);
  }

  setEnvValue(env, 'NO_COLOR', '1', platform);
  setEnvValue(env, 'CI', '1', platform);

  if (platform === 'win32') {
    if (!getEnvValue(env, 'PYTHONIOENCODING', platform)) {
      setEnvValue(env, 'PYTHONIOENCODING', 'utf-8', platform);
    }
  }

  for (const [key, value] of Object.entries(overrides)) {
    setEnvValue(env, key, value, platform);
  }

  return env;
}
