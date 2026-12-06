import fs from 'node:fs/promises';
import path from 'node:path';
import ignore, { type Ignore } from 'ignore';
import type {
  FilePreviewStatus,
  FileTreeNode,
  ListDirectoryResult,
  ReadFileResult,
} from '@shared/types';

export const MAX_DIR_ENTRIES = 1000;
export const MAX_PREVIEW_BYTES = 1024 * 1024; // 1 MB

const DEFAULT_EXCLUDED_DIRS = new Set([
  '.git',
  'node_modules',
  '.vite',
  'dist',
  'out',
  'build',
  'coverage',
  '.next',
  '.nuxt',
  '__pycache__',
  '.venv',
  'venv',
]);

const DEFAULT_EXCLUDED_FILES = new Set(['.DS_Store', 'Thumbs.db']);

const PROTECTED_BASENAMES = new Set([
  '.env',
  '.npmrc',
  '.netrc',
  '.pypirc',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
]);

const PROTECTED_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx', '.kdbx']);

const ALLOWED_ENV_EXAMPLES = new Set(['.env.example', '.env.sample', '.env.template']);

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.icns',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.bz2',
  '.7z',
  '.dmg',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.node',
  '.asar',
  '.wasm',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.mp3',
  '.mp4',
  '.mov',
  '.sqlite',
  '.db',
]);

const EXTENSION_TO_LANGUAGE: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.json': 'json',
  '.md': 'markdown',
  '.css': 'css',
  '.scss': 'scss',
  '.html': 'xml',
  '.xml': 'xml',
  '.svg': 'xml',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.toml': 'ini',
  '.ini': 'ini',
  '.sh': 'bash',
  '.zsh': 'bash',
  '.bash': 'bash',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.sql': 'sql',
  '.txt': 'plaintext',
  '.log': 'plaintext',
};

export function toPosixRelative(relativePath: string): string {
  return relativePath.split(path.sep).join('/');
}

export function isProtectedRelativePath(relativePath: string): boolean {
  const normalized = toPosixRelative(relativePath).replace(/^\/+/, '');
  if (!normalized) {
    return false;
  }
  const base = path.posix.basename(normalized).toLowerCase();
  if (ALLOWED_ENV_EXAMPLES.has(base)) {
    return false;
  }
  if (PROTECTED_BASENAMES.has(base) || base.startsWith('.env.')) {
    return true;
  }
  const ext = path.posix.extname(base);
  if (PROTECTED_EXTENSIONS.has(ext)) {
    return true;
  }
  if (normalized === '.git/config' || normalized === '.git/credentials') {
    return true;
  }
  return false;
}

export function detectLanguageHint(relativePath: string): string | null {
  const base = path.basename(relativePath).toLowerCase();
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile') return 'makefile';
  const ext = path.extname(base);
  return EXTENSION_TO_LANGUAGE[ext] ?? null;
}

export function isProbablyBinaryBuffer(buffer: Buffer, filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    return true;
  }
  const sampleLength = Math.min(buffer.length, 8192);
  let suspiciousCount = 0;
  for (let i = 0; i < sampleLength; i += 1) {
    const byte = buffer[i]!;
    if (byte === 0) {
      return true;
    }
    if (byte < 7 || (byte > 14 && byte < 32)) {
      suspiciousCount += 1;
    }
  }
  return sampleLength > 0 && suspiciousCount / sampleLength > 0.1;
}

/**
 * Provides strictly confined, read-only directory listing and file previewing
 * for registered project roots. Prevents path traversal, symlink escapes,
 * credential exposure, and full-repo recursive scans.
 */
export class ProjectFileService {
  private readonly ignoreCache = new Map<string, Ignore>();

  invalidateIgnoreCache(projectRoot?: string): void {
    if (projectRoot) {
      this.ignoreCache.delete(projectRoot);
    } else {
      this.ignoreCache.clear();
    }
  }

  /**
   * Resolves a caller-supplied relative path inside projectRoot using fs.realpath()
   * so ../ segments and symlinks pointing outside the project root are rejected.
   */
  async resolveConfinedPath(
    projectRoot: string,
    relativePath: string,
    allowMissingTarget = false,
  ): Promise<{ realRoot: string; realTarget: string; normalizedRelative: string }> {
    if (relativePath.includes('\0')) {
      throw new Error('Invalid path containing null byte.');
    }

    const trimmedInput = relativePath.trim();
    if (
      path.isAbsolute(trimmedInput) ||
      trimmedInput.startsWith('/') ||
      trimmedInput.startsWith('\\') ||
      /^[a-zA-Z]:/.test(trimmedInput)
    ) {
      throw new Error('Absolute paths are not permitted inside workspace requests.');
    }

    const cleanInput = trimmedInput;
    const realRoot = await fs.realpath(projectRoot);
    const candidate = cleanInput ? path.resolve(realRoot, cleanInput) : realRoot;

    if (candidate !== realRoot && !candidate.startsWith(realRoot + path.sep)) {
      throw new Error('Path traversal outside project root is forbidden.');
    }

    let realTarget: string;
    try {
      realTarget = await fs.realpath(candidate);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (allowMissingTarget && code === 'ENOENT') {
        const parentDir = path.dirname(candidate);
        const realParent = await fs.realpath(parentDir);
        if (realParent !== realRoot && !realParent.startsWith(realRoot + path.sep)) {
          throw new Error('Path traversal outside project root is forbidden.');
        }
        realTarget = path.join(realParent, path.basename(candidate));
      } else {
        throw error;
      }
    }

    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      throw new Error('Symlink or path resolves outside the project root.');
    }

    const rel = path.relative(realRoot, realTarget);
    return {
      realRoot,
      realTarget,
      normalizedRelative: rel ? toPosixRelative(rel) : '',
    };
  }

  async listDirectory(
    projectId: string,
    projectRoot: string,
    relativeDir: string,
    includeIgnored = false,
  ): Promise<ListDirectoryResult> {
    const { realRoot, realTarget, normalizedRelative } = await this.resolveConfinedPath(
      projectRoot,
      relativeDir,
    );

    const stats = await fs.stat(realTarget);
    if (!stats.isDirectory()) {
      throw new Error(`Not a directory: ${relativeDir || '.'}`);
    }

    const matcher = await this.getIgnoreMatcher(realRoot, normalizedRelative);
    const dirents = await fs.readdir(realTarget, { withFileTypes: true });

    const nodes: FileTreeNode[] = [];
    for (const dirent of dirents) {
      const name = dirent.name;
      if (DEFAULT_EXCLUDED_FILES.has(name)) {
        continue;
      }

      const relPath = normalizedRelative ? `${normalizedRelative}/${name}` : name;
      let kind: 'directory' | 'file' = dirent.isDirectory() ? 'directory' : 'file';

      if (dirent.isSymbolicLink()) {
        // Resolve symlink safely; skip symlinks pointing outside projectRoot.
        try {
          const resolved = await this.resolveConfinedPath(realRoot, relPath);
          const linkStats = await fs.stat(resolved.realTarget);
          kind = linkStats.isDirectory() ? 'directory' : 'file';
        } catch {
          continue;
        }
      } else if (!dirent.isDirectory() && !dirent.isFile()) {
        continue;
      }

      if (kind === 'directory' && name === '.git') {
        continue;
      }

      const isDefaultExcludedDir = kind === 'directory' && DEFAULT_EXCLUDED_DIRS.has(name);
      const ruleTarget = kind === 'directory' ? `${relPath}/` : relPath;
      const isIgnored = isDefaultExcludedDir || matcher.ignores(ruleTarget);

      if (isIgnored && !includeIgnored) {
        continue;
      }

      let sizeBytes: number | null = null;
      if (kind === 'file') {
        const fileStat = await fs.stat(path.join(realTarget, name)).catch(() => null);
        sizeBytes = fileStat ? fileStat.size : null;
      }

      nodes.push({
        name,
        relativePath: relPath,
        kind,
        isIgnored,
        isProtected: kind === 'file' ? isProtectedRelativePath(relPath) : false,
        sizeBytes,
      });
    }

    nodes.sort((a, b) => {
      if (a.kind !== b.kind) {
        return a.kind === 'directory' ? -1 : 1;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

    const totalCount = nodes.length;
    const truncated = totalCount > MAX_DIR_ENTRIES;

    return {
      projectId,
      relativeDir: normalizedRelative,
      entries: truncated ? nodes.slice(0, MAX_DIR_ENTRIES) : nodes,
      totalCount,
      truncated,
    };
  }

  async readFile(
    projectId: string,
    projectRoot: string,
    relativePath: string,
  ): Promise<ReadFileResult> {
    if (!relativePath.trim()) {
      throw new Error('A file path is required.');
    }

    let confined: { realRoot: string; realTarget: string; normalizedRelative: string };
    try {
      confined = await this.resolveConfinedPath(projectRoot, relativePath);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        return {
          projectId,
          relativePath,
          absolutePath: path.resolve(projectRoot, relativePath),
          status: 'not_found',
          content: null,
          languageHint: null,
          sizeBytes: 0,
          reason: 'File does not exist.',
        };
      }
      throw error;
    }

    const { realTarget, normalizedRelative } = confined;
    if (isProtectedRelativePath(normalizedRelative)) {
      return {
        projectId,
        relativePath: normalizedRelative,
        absolutePath: realTarget,
        status: 'protected',
        content: null,
        languageHint: null,
        sizeBytes: 0,
        reason: 'Protected credential or environment file cannot be previewed.',
      };
    }

    const stats = await fs.stat(realTarget);
    if (!stats.isFile()) {
      const status: FilePreviewStatus = 'unsupported';
      return {
        projectId,
        relativePath: normalizedRelative,
        absolutePath: realTarget,
        status,
        content: null,
        languageHint: null,
        sizeBytes: 0,
        reason: 'Selected path is not a regular file.',
      };
    }

    if (stats.size > MAX_PREVIEW_BYTES) {
      return {
        projectId,
        relativePath: normalizedRelative,
        absolutePath: realTarget,
        status: 'too_large',
        content: null,
        languageHint: detectLanguageHint(normalizedRelative),
        sizeBytes: stats.size,
        reason: `File exceeds the ${Math.round(MAX_PREVIEW_BYTES / 1024)} KB preview limit.`,
      };
    }

    const buffer = await fs.readFile(realTarget);
    if (isProbablyBinaryBuffer(buffer, realTarget)) {
      return {
        projectId,
        relativePath: normalizedRelative,
        absolutePath: realTarget,
        status: 'binary',
        content: null,
        languageHint: null,
        sizeBytes: stats.size,
        reason: 'Binary or unsupported non-text file cannot be displayed.',
      };
    }

    return {
      projectId,
      relativePath: normalizedRelative,
      absolutePath: realTarget,
      status: 'ok',
      content: buffer.toString('utf8'),
      languageHint: detectLanguageHint(normalizedRelative),
      sizeBytes: stats.size,
    };
  }

  private async getIgnoreMatcher(realRoot: string, relativeDir: string): Promise<Ignore> {
    const cacheKey = `${realRoot}::${relativeDir}`;
    const cached = this.ignoreCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const matcher = ignore();
    const parts = relativeDir ? relativeDir.split('/') : [];
    const dirsToCheck = [''];
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      dirsToCheck.push(acc);
    }

    for (const dir of dirsToCheck) {
      const gitignorePath = dir
        ? path.join(realRoot, dir, '.gitignore')
        : path.join(realRoot, '.gitignore');
      const content = await fs.readFile(gitignorePath, 'utf8').catch(() => null);
      if (!content) {
        continue;
      }
      const lines = content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('#'));

      if (dir) {
        matcher.add(
          lines.map((line) =>
            line.startsWith('!') ? `!${dir}/${line.slice(1).replace(/^\//, '')}` : `${dir}/${line.replace(/^\//, '')}`,
          ),
        );
      } else {
        matcher.add(lines);
      }
    }

    this.ignoreCache.set(cacheKey, matcher);
    return matcher;
  }
}
