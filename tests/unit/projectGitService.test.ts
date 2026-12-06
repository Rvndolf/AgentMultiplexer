import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectFileService } from '@main/services/project/projectFileService';
import { ProjectGitService } from '@main/services/project/projectGitService';

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

async function createTempRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmultiplexer-git-'));
  tempDirs.push(dir);
  await execFileAsync('git', ['init', '-b', 'main'], { cwd: dir });
  await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  await execFileAsync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  await fs.writeFile(path.join(dir, 'tracked.ts'), 'const a = 1;\n', 'utf8');
  await execFileAsync('git', ['add', 'tracked.ts'], { cwd: dir });
  await execFileAsync('git', ['commit', '-m', 'init'], { cwd: dir });
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('ProjectGitService', () => {
  it('detects staged, modified, and untracked files and parses unified diffs without inventing attribution', async () => {
    const repo = await createTempRepo();
    const fileService = new ProjectFileService();
    const gitService = new ProjectGitService(fileService);

    // Clean state
    const clean = await gitService.getStatusAndChanges(repo);
    expect(clean.status.isGitRepo).toBe(true);
    expect(clean.status.branch).toBe('main');
    expect(clean.status.isDirty).toBe(false);
    expect(clean.changes).toEqual([]);

    // Modify tracked file, add staged file, create untracked file
    await fs.writeFile(path.join(repo, 'tracked.ts'), 'const a = 2;\n', 'utf8');
    await fs.writeFile(path.join(repo, 'staged.ts'), 'export const s = 1;\n', 'utf8');
    await execFileAsync('git', ['add', 'staged.ts'], { cwd: repo });
    await fs.writeFile(path.join(repo, 'untracked.ts'), 'export const u = 1;\n', 'utf8');

    const dirty = await gitService.getStatusAndChanges(repo);
    expect(dirty.status.isDirty).toBe(true);
    expect(dirty.status.stagedCount).toBe(1);
    expect(dirty.status.modifiedCount).toBe(1);
    expect(dirty.status.untrackedCount).toBe(1);

    expect(dirty.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          relativePath: 'staged.ts',
          kind: 'added',
          staged: true,
          attributedAgent: null,
        }),
        expect.objectContaining({
          relativePath: 'tracked.ts',
          kind: 'modified',
          staged: false,
          attributedAgent: null,
        }),
        expect.objectContaining({
          relativePath: 'untracked.ts',
          kind: 'untracked',
          staged: false,
          attributedAgent: null,
        }),
      ]),
    );

    const modDiff = await gitService.getDiff('p1', repo, 'tracked.ts', false);
    expect(modDiff.status).toBe('ok');
    expect(modDiff.hunks.length).toBe(1);
    expect(modDiff.hunks[0]?.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'del', content: 'const a = 1;' }),
        expect.objectContaining({ type: 'add', content: 'const a = 2;' }),
      ]),
    );

    const untrackedDiff = await gitService.getDiff('p1', repo, 'untracked.ts', false);
    expect(untrackedDiff.status).toBe('ok');
    expect(untrackedDiff.hunks[0]?.lines).toEqual([
      { type: 'add', content: 'export const u = 1;', oldLineNumber: null, newLineNumber: 1 },
    ]);
  });

  it('handles non-git directories and protects secret diffs cleanly', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmultiplexer-nongit-'));
    tempDirs.push(dir);

    const fileService = new ProjectFileService();
    const gitService = new ProjectGitService(fileService);

    const nonGit = await gitService.getStatusAndChanges(dir);
    expect(nonGit.status.isGitRepo).toBe(false);
    expect(nonGit.changes).toEqual([]);

    const repo = await createTempRepo();
    await fs.writeFile(path.join(repo, '.env'), 'API_KEY=bad', 'utf8');
    const secretDiff = await gitService.getDiff('p1', repo, '.env', false);
    expect(secretDiff.status).toBe('protected');
  });
});
