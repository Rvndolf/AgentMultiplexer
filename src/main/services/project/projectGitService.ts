import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  GitChangeKind,
  GitDiffHunk,
  GitDiffLine,
  GitDiffResult,
  GitFileChange,
  GitWorkingTreeStatus,
  ProjectWorktreeInfo,
  WorkspaceGitStatusResult,
} from '@shared/types';
import {
  isProbablyBinaryBuffer,
  isProtectedRelativePath,
  ProjectFileService,
} from './projectFileService';

const execFileAsync = promisify(execFile);
const MAX_DIFF_BYTES = 512 * 1024;
const GIT_TIMEOUT_MS = 10000;

interface GitExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

async function runGit(cwd: string, args: string[]): Promise<GitExecResult> {
  try {
    const { stdout, stderr } = await execFileAsync(
      'git',
      ['--no-optional-locks', ...args],
      {
        cwd,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
      },
    );
    return { stdout, stderr, exitCode: 0 };
  } catch (error) {
    const err = error as NodeJS.ErrnoException & {
      stdout?: string;
      stderr?: string;
      code?: number | string;
    };
    return {
      stdout: typeof err.stdout === 'string' ? err.stdout : '',
      stderr: typeof err.stderr === 'string' ? err.stderr : err.message,
      exitCode: typeof err.code === 'number' ? err.code : 1,
    };
  }
}

function mapPorcelainCode(codeChar: string): GitChangeKind {
  switch (codeChar) {
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'R':
    case 'C':
      return 'renamed';
    case 'U':
      return 'conflicted';
    default:
      return 'modified';
  }
}

export function parsePorcelainV2Status(raw: string): WorkspaceGitStatusResult {
  const checkedAt = new Date().toISOString();
  const tokens = raw.split('\0').filter((token) => token.length > 0);

  let branch: string | null = null;
  let ahead = 0;
  let behind = 0;
  let stagedCount = 0;
  let modifiedCount = 0;
  let untrackedCount = 0;
  const changes: GitFileChange[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const record = tokens[i]!;

    if (record.startsWith('# branch.head ')) {
      const head = record.slice('# branch.head '.length).trim();
      branch = head === '(detached)' ? 'HEAD (detached)' : head;
      continue;
    }

    if (record.startsWith('# branch.ab ')) {
      const match = /\+(\d+)\s+-(\d+)/.exec(record);
      if (match) {
        ahead = Number(match[1]);
        behind = Number(match[2]);
      }
      continue;
    }

    if (record.startsWith('? ')) {
      const relPath = record.slice(2);
      untrackedCount += 1;
      changes.push({
        relativePath: relPath,
        kind: 'untracked',
        staged: false,
        attributedAgent: null,
      });
      continue;
    }

    if (record.startsWith('1 ')) {
      // Format: 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
      const parts = record.split(' ');
      const xy = parts[1] ?? '..';
      const relPath = parts.slice(8).join(' ');
      const x = xy[0] ?? '.';
      const y = xy[1] ?? '.';

      if (x !== '.') {
        stagedCount += 1;
        changes.push({
          relativePath: relPath,
          kind: mapPorcelainCode(x),
          staged: true,
          attributedAgent: null,
        });
      }
      if (y !== '.') {
        modifiedCount += 1;
        changes.push({
          relativePath: relPath,
          kind: mapPorcelainCode(y),
          staged: false,
          attributedAgent: null,
        });
      }
      continue;
    }

    if (record.startsWith('2 ')) {
      // Format: 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>
      const parts = record.split(' ');
      const xy = parts[1] ?? '..';
      const relPath = parts.slice(9).join(' ');
      const origPath = tokens[i + 1];
      if (origPath !== undefined) {
        i += 1;
      }
      const x = xy[0] ?? '.';
      const y = xy[1] ?? '.';

      if (x !== '.') {
        stagedCount += 1;
        changes.push({
          relativePath: relPath,
          ...(origPath ? { oldRelativePath: origPath } : {}),
          kind: mapPorcelainCode(x),
          staged: true,
          attributedAgent: null,
        });
      }
      if (y !== '.') {
        modifiedCount += 1;
        changes.push({
          relativePath: relPath,
          ...(origPath ? { oldRelativePath: origPath } : {}),
          kind: mapPorcelainCode(y),
          staged: false,
          attributedAgent: null,
        });
      }
      continue;
    }

    if (record.startsWith('u ')) {
      const parts = record.split(' ');
      const relPath = parts.slice(10).join(' ');
      modifiedCount += 1;
      changes.push({
        relativePath: relPath,
        kind: 'conflicted',
        staged: false,
        attributedAgent: null,
      });
    }
  }

  const status: GitWorkingTreeStatus = {
    isGitRepo: true,
    branch,
    ahead,
    behind,
    stagedCount,
    modifiedCount,
    untrackedCount,
    isDirty: changes.length > 0,
    checkedAt,
  };

  return { status, changes };
}

export function parseUnifiedDiff(rawDiff: string): GitDiffHunk[] {
  const hunks: GitDiffHunk[] = [];
  const lines = rawDiff.split(/\r?\n/);

  let currentHunk: GitDiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  for (const line of lines) {
    const hunkHeaderMatch = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hunkHeaderMatch) {
      oldLine = Number(hunkHeaderMatch[1]);
      newLine = Number(hunkHeaderMatch[2]);
      currentHunk = {
        header: line,
        lines: [],
      };
      hunks.push(currentHunk);
      continue;
    }

    if (!currentHunk) {
      continue;
    }

    if (line.startsWith('\\ No newline at end of file')) {
      continue;
    }

    let diffLine: GitDiffLine;
    if (line.startsWith('+')) {
      diffLine = {
        type: 'add',
        content: line.slice(1),
        oldLineNumber: null,
        newLineNumber: newLine,
      };
      newLine += 1;
      currentHunk.lines.push(diffLine);
    } else if (line.startsWith('-')) {
      diffLine = {
        type: 'del',
        content: line.slice(1),
        oldLineNumber: oldLine,
        newLineNumber: null,
      };
      oldLine += 1;
      currentHunk.lines.push(diffLine);
    } else if (line.startsWith(' ')) {
      diffLine = {
        type: 'context',
        content: line.slice(1),
        oldLineNumber: oldLine,
        newLineNumber: newLine,
      };
      oldLine += 1;
      newLine += 1;
      currentHunk.lines.push(diffLine);
    }
  }

  return hunks;
}

/**
 * Read-only Git status, worktree inspection, and diff service.
 * Never stages, commits, resets, or discards changes.
 */
export class ProjectGitService {
  constructor(private readonly fileService: ProjectFileService) {}

  async isGitRepository(rootPath: string): Promise<boolean> {
    const res = await runGit(rootPath, ['rev-parse', '--is-inside-work-tree']);
    return res.exitCode === 0 && res.stdout.trim() === 'true';
  }

  async getStatusAndChanges(rootPath: string): Promise<WorkspaceGitStatusResult> {
    const isRepo = await this.isGitRepository(rootPath);
    if (!isRepo) {
      return {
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
      };
    }

    const res = await runGit(rootPath, [
      'status',
      '--porcelain=v2',
      '-z',
      '--branch',
      '--untracked-files=all',
    ]);

    if (res.exitCode !== 0) {
      throw new Error(`Failed to read Git status: ${res.stderr}`);
    }

    return parsePorcelainV2Status(res.stdout);
  }

  async listWorktrees(rootPath: string): Promise<ProjectWorktreeInfo[]> {
    const isRepo = await this.isGitRepository(rootPath);
    if (!isRepo) {
      return [];
    }

    const res = await runGit(rootPath, ['worktree', 'list', '--porcelain']);
    if (res.exitCode !== 0) {
      return [];
    }

    const blocks = res.stdout.trim().split(/\r?\n\r?\n/).filter(Boolean);
    const worktrees: ProjectWorktreeInfo[] = [];

    blocks.forEach((block, index) => {
      let wtPath = '';
      let headCommit: string | null = null;
      let branch: string | null = null;

      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('worktree ')) {
          wtPath = line.slice('worktree '.length).trim();
        } else if (line.startsWith('HEAD ')) {
          headCommit = line.slice('HEAD '.length).trim();
        } else if (line.startsWith('branch ')) {
          branch = line.slice('branch '.length).replace(/^refs\/heads\//, '').trim();
        }
      }

      if (wtPath) {
        worktrees.push({
          path: wtPath,
          branch,
          headCommit,
          isMain: index === 0,
        });
      }
    });

    return worktrees;
  }

  async getDiff(
    projectId: string,
    rootPath: string,
    relativePath: string,
    staged = false,
  ): Promise<GitDiffResult> {
    const isRepo = await this.isGitRepository(rootPath);
    if (!isRepo) {
      return {
        projectId,
        relativePath,
        staged,
        status: 'not_git_repo',
        hunks: [],
        rawDiff: '',
        reason: 'Directory is not a Git repository.',
      };
    }

    const confined = await this.fileService.resolveConfinedPath(rootPath, relativePath, true);
    const normRel = confined.normalizedRelative;

    if (isProtectedRelativePath(normRel)) {
      return {
        projectId,
        relativePath: normRel,
        staged,
        status: 'protected',
        hunks: [],
        rawDiff: '',
        reason: 'Protected credential or environment file diff cannot be previewed.',
      };
    }

    const args = ['diff', '--no-color', '--unified=3'];
    if (staged) {
      args.push('--cached');
    }
    args.push('--', normRel);

    let res = await runGit(confined.realRoot, args);

    // If diff is empty and unstaged, check whether file is untracked and synthesize added lines cross-platform.
    if (res.exitCode === 0 && !res.stdout.trim() && !staged) {
      const fileStat = await fs.stat(confined.realTarget).catch(() => null);
      if (fileStat && fileStat.isFile()) {
        if (fileStat.size > MAX_DIFF_BYTES) {
          return {
            projectId,
            relativePath: normRel,
            staged,
            status: 'too_large',
            hunks: [],
            rawDiff: '',
            reason: 'Untracked file exceeds diff preview size limit.',
          };
        }
        const buf = await fs.readFile(confined.realTarget);
        if (isProbablyBinaryBuffer(buf, confined.realTarget)) {
          return {
            projectId,
            relativePath: normRel,
            staged,
            status: 'binary',
            hunks: [],
            rawDiff: '',
            reason: 'Binary file diff cannot be displayed.',
          };
        }
        const text = buf.toString('utf8');
        const contentLines = text.split(/\r?\n/);
        if (contentLines.length > 0 && contentLines[contentLines.length - 1] === '') {
          contentLines.pop();
        }
        const lines: GitDiffLine[] = contentLines.map((line, index) => ({
          type: 'add',
          content: line,
          oldLineNumber: null,
          newLineNumber: index + 1,
        }));
        const header = `@@ -0,0 +1,${lines.length} @@`;
        const rawSynthetic = [header, ...lines.map((l) => `+${l.content}`)].join('\n');
        return {
          projectId,
          relativePath: normRel,
          staged,
          status: lines.length === 0 ? 'empty' : 'ok',
          hunks: lines.length === 0 ? [] : [{ header, lines }],
          rawDiff: rawSynthetic,
          ...(lines.length === 0 ? { reason: 'Untracked file is empty.' } : {}),
        };
      }
    }

    const rawDiff = res.stdout;
    if (rawDiff.includes('Binary files ') && rawDiff.includes(' differ')) {
      return {
        projectId,
        relativePath: normRel,
        staged,
        status: 'binary',
        hunks: [],
        rawDiff: '',
        reason: 'Binary file diff cannot be displayed.',
      };
    }

    if (Buffer.byteLength(rawDiff, 'utf8') > MAX_DIFF_BYTES) {
      return {
        projectId,
        relativePath: normRel,
        staged,
        status: 'too_large',
        hunks: [],
        rawDiff: '',
        reason: 'Diff exceeds the 512 KB preview limit.',
      };
    }

    if (!rawDiff.trim()) {
      return {
        projectId,
        relativePath: normRel,
        staged,
        status: 'empty',
        hunks: [],
        rawDiff: '',
        reason: 'No differences found for this file.',
      };
    }

    return {
      projectId,
      relativePath: normRel,
      staged,
      status: 'ok',
      hunks: parseUnifiedDiff(rawDiff),
      rawDiff,
    };
  }
}
