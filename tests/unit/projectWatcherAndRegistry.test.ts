import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkspaceChangedEvent } from '@shared/types';
import { ProjectFileService } from '@main/services/project/projectFileService';
import { ProjectGitService } from '@main/services/project/projectGitService';
import { ProjectWatcherService } from '@main/services/project/projectWatcherService';
import { ProjectWorkspaceService } from '@main/services/project/projectWorkspaceService';

const tempDirs: string[] = [];

async function createTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('ProjectWorkspaceService & ProjectWatcherService', () => {
  it('persists registered projects and activeProjectId across restarts', async () => {
    const storageDir = await createTempDir('agentmultiplexer-storage-');
    const projA = await createTempDir('agentmultiplexer-projA-');
    const projB = await createTempDir('agentmultiplexer-projB-');

    const gitService = new ProjectGitService(new ProjectFileService());
    const svc1 = ProjectWorkspaceService.createFromDirectory(storageDir, gitService);

    const addedA = await svc1.add({ rootPath: projA, name: 'Alpha' });
    const addedB = await svc1.add({ rootPath: projB, name: 'Beta' });
    expect((await svc1.list()).activeProjectId).toBe(addedB.id);

    await svc1.setActive(addedA.id);

    // Reload from disk with fresh service instance
    const svc2 = ProjectWorkspaceService.createFromDirectory(storageDir, gitService);
    const reloaded = await svc2.list();
    expect(reloaded.projects).toHaveLength(2);
    expect(reloaded.activeProjectId).toBe(addedA.id);

    await svc2.remove(addedA.id);
    const afterRemove = await svc2.list();
    expect(afterRemove.projects).toHaveLength(1);
    expect(afterRemove.activeProjectId).toBe(addedB.id);
  });

  it('debounces external file changes and ignores node_modules noise', async () => {
    const projectDir = await createTempDir('agentmultiplexer-watch-');
    await fs.mkdir(path.join(projectDir, 'node_modules'));

    const events: WorkspaceChangedEvent[] = [];
    const watcher = new ProjectWatcherService((event) => {
      events.push(event);
    }, 80);

    try {
      watcher.watchProject('proj-1', projectDir);
      // Give FSEvents a brief moment to settle before triggering writes
      await new Promise((r) => setTimeout(r, 80));

      await fs.writeFile(path.join(projectDir, 'node_modules', 'ignored.js'), 'x', 'utf8');
      await fs.writeFile(path.join(projectDir, 'one.ts'), '1', 'utf8');
      await fs.writeFile(path.join(projectDir, 'two.ts'), '2', 'utf8');

      await new Promise((r) => setTimeout(r, 300));

      expect(events.length).toBeGreaterThanOrEqual(1);
      const allPaths = events.flatMap((e) => e.changedPaths);
      expect(allPaths.some((p) => p.includes('node_modules'))).toBe(false);
    } finally {
      watcher.stop();
    }
  });
});
