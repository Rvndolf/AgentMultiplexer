import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type {
  AddProjectInput,
  GitWorkingTreeStatus,
  ProjectMetadata,
  ProjectRegistryState,
  StorageRepository,
} from '@shared/types';
import { AppLogger } from '../logging/logger';
import { JsonStorageRepository } from '../persistence/jsonRepository';
import type { ProjectGitService } from './projectGitService';

const gitStatusSchema = z.object({
  isGitRepo: z.boolean(),
  branch: z.string().nullable(),
  ahead: z.number(),
  behind: z.number(),
  stagedCount: z.number(),
  modifiedCount: z.number(),
  untrackedCount: z.number(),
  isDirty: z.boolean(),
  checkedAt: z.string(),
});

const worktreeInfoSchema = z.object({
  path: z.string(),
  branch: z.string().nullable(),
  headCommit: z.string().nullable(),
  isMain: z.boolean(),
});

const projectMetadataSchema = z.object({
  id: z.string(),
  name: z.string(),
  rootPath: z.string(),
  defaultBranch: z.string().nullable(),
  gitStatus: gitStatusSchema.nullable(),
  worktrees: z.array(worktreeInfoSchema),
  addedAt: z.string(),
  lastOpenedAt: z.string(),
});

export const projectRegistrySchema = z.object({
  projects: z.array(projectMetadataSchema),
  activeProjectId: z.string().nullable(),
});

function createEmptyRegistry(): ProjectRegistryState {
  return {
    projects: [],
    activeProjectId: null,
  };
}

/**
 * Persists registered local project directories and tracks the active project.
 */
export class ProjectWorkspaceService {
  private readonly logger = new AppLogger('project:workspace');
  private cached: ProjectRegistryState | null = null;

  constructor(
    private readonly repository: StorageRepository<ProjectRegistryState>,
    private readonly gitService: ProjectGitService,
  ) {}

  static createFromDirectory(
    storageDir: string,
    gitService: ProjectGitService,
  ): ProjectWorkspaceService {
    const filePath = path.join(storageDir, 'projects.json');
    const repo = new JsonStorageRepository<ProjectRegistryState>(
      filePath,
      projectRegistrySchema,
      createEmptyRegistry,
    );
    return new ProjectWorkspaceService(repo, gitService);
  }

  async list(): Promise<ProjectRegistryState> {
    if (!this.cached) {
      this.cached = await this.repository.load();
    }
    return {
      projects: this.cached.projects.map((p) => ({ ...p })),
      activeProjectId: this.cached.activeProjectId,
    };
  }

  async getProjectOrThrow(projectId: string): Promise<ProjectMetadata> {
    const state = await this.list();
    const project = state.projects.find((item) => item.id === projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    return project;
  }

  async add(input: AddProjectInput): Promise<ProjectMetadata> {
    const trimmedRoot = input.rootPath.trim();
    if (!trimmedRoot) {
      throw new Error('Project root path cannot be empty.');
    }

    const stats = await fs.stat(trimmedRoot).catch(() => null);
    if (!stats || !stats.isDirectory()) {
      throw new Error(`Project path does not exist or is not a directory: ${trimmedRoot}`);
    }

    const realRoot = await fs.realpath(trimmedRoot);
    const state = await this.list();
    const existing = state.projects.find((item) => item.rootPath === realRoot);
    const now = new Date().toISOString();

    const [{ status }, worktrees] = await Promise.all([
      this.gitService.getStatusAndChanges(realRoot),
      this.gitService.listWorktrees(realRoot),
    ]);

    if (existing) {
      existing.lastOpenedAt = now;
      existing.gitStatus = status;
      existing.worktrees = worktrees;
      existing.defaultBranch = existing.defaultBranch ?? status.branch;
      await this.saveState({
        projects: state.projects,
        activeProjectId: existing.id,
      });
      return { ...existing };
    }

    const project: ProjectMetadata = {
      id: crypto.randomUUID(),
      name: input.name?.trim() || path.basename(realRoot) || realRoot,
      rootPath: realRoot,
      defaultBranch: status.branch,
      gitStatus: status,
      worktrees,
      addedAt: now,
      lastOpenedAt: now,
    };

    const nextProjects = [...state.projects, project];
    await this.saveState({
      projects: nextProjects,
      activeProjectId: project.id,
    });

    this.logger.info('Added project workspace', {
      projectId: project.id,
      name: project.name,
      rootPath: project.rootPath,
    });

    return { ...project };
  }

  async remove(projectId: string): Promise<void> {
    const state = await this.list();
    const nextProjects = state.projects.filter((item) => item.id !== projectId);
    const nextActive =
      state.activeProjectId === projectId
        ? (nextProjects[0]?.id ?? null)
        : state.activeProjectId;

    await this.saveState({
      projects: nextProjects,
      activeProjectId: nextActive,
    });

    this.logger.info('Removed project workspace from registry', { projectId });
  }

  async setActive(projectId: string | null): Promise<ProjectRegistryState> {
    const state = await this.list();
    if (projectId === null) {
      return this.saveState({
        projects: state.projects,
        activeProjectId: null,
      });
    }

    const target = state.projects.find((item) => item.id === projectId);
    if (!target) {
      throw new Error(`Project not found: ${projectId}`);
    }

    const now = new Date().toISOString();
    const updatedProjects = state.projects.map((item) =>
      item.id === projectId ? { ...item, lastOpenedAt: now } : item,
    );

    return this.saveState({
      projects: updatedProjects,
      activeProjectId: projectId,
    });
  }

  async refreshGitStatus(projectId: string): Promise<GitWorkingTreeStatus> {
    const state = await this.list();
    const target = state.projects.find((item) => item.id === projectId);
    if (!target) {
      throw new Error(`Project not found: ${projectId}`);
    }

    const [{ status }, worktrees] = await Promise.all([
      this.gitService.getStatusAndChanges(target.rootPath),
      this.gitService.listWorktrees(target.rootPath),
    ]);

    const updatedProjects = state.projects.map((item) =>
      item.id === projectId
        ? {
            ...item,
            gitStatus: status,
            worktrees,
            defaultBranch: item.defaultBranch ?? status.branch,
          }
        : item,
    );

    await this.saveState({
      projects: updatedProjects,
      activeProjectId: state.activeProjectId,
    });

    return status;
  }

  private async saveState(next: ProjectRegistryState): Promise<ProjectRegistryState> {
    await this.repository.save(next);
    this.cached = next;
    return {
      projects: next.projects.map((p) => ({ ...p })),
      activeProjectId: next.activeProjectId,
    };
  }
}
