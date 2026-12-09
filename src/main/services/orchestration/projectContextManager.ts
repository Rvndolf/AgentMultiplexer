import type {
  ProjectContextFileSnippet,
  ProjectContextSnapshot,
  ProjectMetadata,
} from '@shared/types';
import type { ProjectFileService } from '../project/projectFileService';
import type { ProjectGitService } from '../project/projectGitService';

const DEFAULT_MAX_TOTAL_BYTES = 32 * 1024;
const DEFAULT_MAX_FILE_BYTES = 8 * 1024;
const DEFAULT_MAX_DIR_ENTRIES = 120;
const KEY_CONTEXT_FILES = [
  'package.json',
  'README.md',
  'tsconfig.json',
  'docs/ARCHITECTURE.md',
];

function truncateUtf8ToByteLimit(
  text: string,
  maxBytes: number,
): { content: string; sizeBytes: number; truncated: boolean } {
  const buf = Buffer.from(text, 'utf8');
  if (buf.byteLength <= maxBytes) {
    return { content: text, sizeBytes: buf.byteLength, truncated: false };
  }
  if (maxBytes <= 0) {
    return { content: '', sizeBytes: 0, truncated: true };
  }
  let end = maxBytes;
  if (end < buf.length && (buf[end]! & 0xc0) === 0x80) {
    while (end > 0 && (buf[end]! & 0xc0) === 0x80) {
      end -= 1;
    }
  }
  const content = buf.subarray(0, end).toString('utf8');
  return {
    content,
    sizeBytes: Buffer.byteLength(content, 'utf8'),
    truncated: true,
  };
}

export interface BuildProjectContextOptions {
  objective?: string;
  relevantPaths?: string[];
  maxTotalBytes?: number;
  maxFileBytes?: number;
  maxDirEntries?: number;
}

/**
 * Gathers token-budgeted, secret-safe project context for planning using existing
 * ProjectFileService (.gitignore + protected-file blocking) and ProjectGitService.
 */
export class ProjectContextManager {
  constructor(
    private readonly fileService: ProjectFileService,
    private readonly gitService: ProjectGitService,
  ) {}

  async buildContext(
    project: Pick<ProjectMetadata, 'id' | 'name' | 'rootPath'>,
    options: BuildProjectContextOptions = {},
  ): Promise<ProjectContextSnapshot> {
    const maxTotalBytes = Math.max(1024, options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES);
    const maxFileBytes = Math.max(512, options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES);
    const maxDirEntries = Math.max(10, options.maxDirEntries ?? DEFAULT_MAX_DIR_ENTRIES);

    const directoryEntries: string[] = [];
    let dirTruncated = false;

    const rootListing = await this.fileService.listDirectory(
      project.id,
      project.rootPath,
      '',
      false,
    );
    dirTruncated = rootListing.truncated;

    const childDirs: string[] = [];
    for (const entry of rootListing.entries) {
      if (directoryEntries.length >= maxDirEntries) {
        dirTruncated = true;
        break;
      }
      if (entry.isProtected) {
        continue;
      }
      directoryEntries.push(
        entry.kind === 'directory' ? `${entry.relativePath}/` : entry.relativePath,
      );
      if (entry.kind === 'directory') {
        childDirs.push(entry.relativePath);
      }
    }

    // Depth-2 skeleton for top-level directories within entry cap
    for (const dir of childDirs) {
      if (directoryEntries.length >= maxDirEntries) {
        dirTruncated = true;
        break;
      }
      const subListing = await this.fileService.listDirectory(
        project.id,
        project.rootPath,
        dir,
        false,
      );
      for (const entry of subListing.entries) {
        if (directoryEntries.length >= maxDirEntries) {
          dirTruncated = true;
          break;
        }
        if (entry.isProtected) {
          continue;
        }
        directoryEntries.push(
          entry.kind === 'directory' ? `${entry.relativePath}/` : entry.relativePath,
        );
      }
    }

    const gitInfo = await this.gitService.getStatusAndChanges(project.rootPath).catch(() => ({
      status: {
        isGitRepo: false,
        branch: null,
        ahead: 0,
        behind: 0,
        stagedCount: 0,
        modifiedCount: 0,
        untrackedCount: 0,
        isDirty: false,
        checkedAt: new Date().toISOString(),
      },
      changes: [],
    }));

    const candidatePaths: string[] = [];
    const seen = new Set<string>();
    const addCandidate = (relPath: string) => {
      const normalized = relPath.trim().replace(/^\/+/, '');
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        candidatePaths.push(normalized);
      }
    };

    for (const rel of options.relevantPaths ?? []) {
      addCandidate(rel);
    }
    for (const rel of KEY_CONTEXT_FILES) {
      addCandidate(rel);
    }
    for (const change of gitInfo.changes.slice(0, 10)) {
      addCandidate(change.relativePath);
    }

    const files: ProjectContextFileSnippet[] = [];
    const omittedFiles: string[] = [];
    let totalBytes = 0;
    let contentTruncated = dirTruncated;

    for (const relPath of candidatePaths) {
      if (totalBytes >= maxTotalBytes) {
        omittedFiles.push(relPath);
        contentTruncated = true;
        continue;
      }

      try {
        const isIgnored = await this.fileService.isIgnoredRelativePath(project.rootPath, relPath);
        if (isIgnored) {
          omittedFiles.push(relPath);
          continue;
        }

        const readResult = await this.fileService.readFile(
          project.id,
          project.rootPath,
          relPath,
        );
        if (readResult.status !== 'ok' || typeof readResult.content !== 'string') {
          omittedFiles.push(relPath);
          continue;
        }

        const remainingBudget = maxTotalBytes - totalBytes;
        const cap = Math.min(maxFileBytes, remainingBudget);
        const truncatedSnippet = truncateUtf8ToByteLimit(readResult.content, cap);
        if (truncatedSnippet.truncated) {
          contentTruncated = true;
        }

        totalBytes += truncatedSnippet.sizeBytes;
        files.push({
          relativePath: readResult.relativePath,
          content: truncatedSnippet.content,
          sizeBytes: truncatedSnippet.sizeBytes,
          truncated: truncatedSnippet.truncated,
        });
      } catch {
        // Omit invalid/confined paths or absent optional default files
        omittedFiles.push(relPath);
      }
    }

    return {
      projectId: project.id,
      projectName: project.name,
      rootPath: project.rootPath,
      directoryEntries,
      gitBranch: gitInfo.status.branch,
      gitDirty: gitInfo.status.isDirty,
      changedFiles: gitInfo.changes.slice(0, 50).map((c) => ({
        relativePath: c.relativePath,
        kind: c.kind,
        staged: c.staged,
      })),
      files,
      omittedFiles,
      totalBytes,
      truncated: contentTruncated,
      capturedAt: new Date().toISOString(),
    };
  }
}
