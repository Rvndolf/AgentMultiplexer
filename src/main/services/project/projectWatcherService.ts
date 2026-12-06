import fs, { type FSWatcher } from 'node:fs';
import path from 'node:path';
import type { WorkspaceChangedEvent } from '@shared/types';
import { AppLogger } from '../logging/logger';
import { toPosixRelative } from '../../platform/pathHelper';

const IGNORED_WATCH_SEGMENTS = [
  'node_modules/',
  '.vite/',
  'dist/',
  'out/',
  'build/',
  'coverage/',
  '__pycache__/',
  '.git/objects/',
  '.git/logs/',
];

function shouldIgnoreWatchEvent(relativePath: string): boolean {
  const normalized = toPosixRelative(relativePath).replace(/^\/+/, '');
  if (!normalized) {
    return false;
  }
  if (normalized.endsWith('.DS_Store') || normalized.endsWith('.tmp')) {
    return true;
  }
  if (normalized.startsWith('.git/') && normalized !== '.git/index' && normalized !== '.git/HEAD') {
    return true;
  }
  return IGNORED_WATCH_SEGMENTS.some(
    (segment) => normalized === segment.slice(0, -1) || normalized.startsWith(segment) || normalized.includes(`/${segment}`),
  );
}

/**
 * Watches the currently active project directory for external file & Git edits,
 * debouncing bursts so Explorer and Git Changes stay synchronized without flooding IPC.
 */
export class ProjectWatcherService {
  private readonly logger = new AppLogger('project:watcher');
  private watcher: FSWatcher | null = null;
  private activeProjectId: string | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingDirs = new Set<string>();
  private pendingPaths = new Set<string>();

  constructor(
    private readonly onChanged: (event: WorkspaceChangedEvent) => void,
    private readonly debounceMs = 350,
  ) {}

  watchProject(projectId: string | null, rootPath: string | null): void {
    if (this.activeProjectId === projectId && this.watcher) {
      return;
    }

    this.stop();

    if (!projectId || !rootPath) {
      return;
    }

    this.activeProjectId = projectId;

    const handleFsEvent = (_eventType: string, filename: string | Buffer | null) => {
      const rel = filename ? toPosixRelative(filename.toString()) : '';
      if (rel && shouldIgnoreWatchEvent(rel)) {
        return;
      }

      if (rel) {
        this.pendingPaths.add(rel);
        const dir = path.posix.dirname(rel);
        this.pendingDirs.add(dir === '.' ? '' : dir);
      } else {
        this.pendingDirs.add('');
      }

      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
      }

      this.debounceTimer = setTimeout(() => {
        this.flushPending(projectId);
      }, this.debounceMs);
    };

    try {
      this.watcher = fs.watch(rootPath, { recursive: true }, handleFsEvent);
    } catch (error) {
      // Fallback for platforms/filesystems without recursive fs.watch support.
      this.logger.warn('Recursive fs.watch unavailable; falling back to top-level watch', {
        rootPath,
        error: error instanceof Error ? error.message : String(error),
      });
      try {
        this.watcher = fs.watch(rootPath, { recursive: false }, handleFsEvent);
      } catch (innerError) {
        this.logger.error('Failed to start directory watcher', {
          rootPath,
          error: innerError instanceof Error ? innerError.message : String(innerError),
        });
        this.activeProjectId = null;
        return;
      }
    }

    this.watcher.on('error', (error) => {
      this.logger.warn('Project watcher encountered an error', {
        projectId,
        error: error instanceof Error ? error.message : String(error),
      });
    });

    this.logger.info('Started workspace watcher', { projectId, rootPath });
  }

  stop(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingDirs.clear();
    this.pendingPaths.clear();

    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // Ignore close failures on shutdown.
      }
      this.watcher = null;
    }
    this.activeProjectId = null;
  }

  private flushPending(projectId: string): void {
    this.debounceTimer = null;
    if (this.activeProjectId !== projectId) {
      return;
    }

    const changedDirs = Array.from(this.pendingDirs);
    const changedPaths = Array.from(this.pendingPaths);
    this.pendingDirs.clear();
    this.pendingPaths.clear();

    if (changedDirs.length === 0 && changedPaths.length === 0) {
      return;
    }

    this.onChanged({
      projectId,
      changedDirs,
      changedPaths,
      timestamp: new Date().toISOString(),
    });
  }
}
