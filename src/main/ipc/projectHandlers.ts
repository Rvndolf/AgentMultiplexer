import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type { ProjectFileService } from '../services/project/projectFileService';
import type { ProjectGitService } from '../services/project/projectGitService';
import type { ProjectWatcherService } from '../services/project/projectWatcherService';
import type { ProjectWorkspaceService } from '../services/project/projectWorkspaceService';
import type { ProjectMetadata } from '@shared/types';
import { runValidatedIpc } from './validation';

export const addProjectSchema = z
  .object({
    rootPath: z.string().trim().min(1).max(1024),
    name: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export const projectIdSchema = z
  .object({
    projectId: z.string().uuid(),
  })
  .strict();

export const nullableProjectIdSchema = z
  .object({
    projectId: z.string().uuid().nullable(),
  })
  .strict();

export const listDirectorySchema = z
  .object({
    projectId: z.string().uuid(),
    relativeDir: z.string().max(1024),
    includeIgnored: z.boolean().optional(),
  })
  .strict();

export const readFileSchema = z
  .object({
    projectId: z.string().uuid(),
    relativePath: z.string().trim().min(1).max(1024),
  })
  .strict();

export const writeFileSchema = z
  .object({
    projectId: z.string().uuid(),
    relativePath: z.string().trim().min(1).max(1024),
    content: z.string().max(1024 * 1024),
  })
  .strict();

export const createEntrySchema = z
  .object({
    projectId: z.string().uuid(),
    relativePath: z.string().trim().min(1).max(1024),
    kind: z.enum(['file', 'directory']),
    content: z.string().max(1024 * 1024).optional(),
  })
  .strict();

export const renameEntrySchema = z
  .object({
    projectId: z.string().uuid(),
    oldRelativePath: z.string().trim().min(1).max(1024),
    newRelativePath: z.string().trim().min(1).max(1024),
  })
  .strict();

export const deleteEntrySchema = z
  .object({
    projectId: z.string().uuid(),
    relativePath: z.string().trim().min(1).max(1024),
  })
  .strict();

export const gitDiffSchema = z
  .object({
    projectId: z.string().uuid(),
    relativePath: z.string().trim().min(1).max(1024),
    staged: z.boolean().optional(),
  })
  .strict();

export interface ProjectIpcDependencies {
  projectWorkspaceService: ProjectWorkspaceService;
  projectFileService: ProjectFileService;
  projectGitService: ProjectGitService;
  projectWatcherService: ProjectWatcherService;
  onProjectActivated?: (project: ProjectMetadata) => void;
  onProjectRemoved?: (projectId: string) => void | Promise<void>;
}

export function registerProjectHandlers(deps: ProjectIpcDependencies): void {
  const {
    projectWorkspaceService,
    projectFileService,
    projectGitService,
    projectWatcherService,
  } = deps;

  ipcMain.handle(IPC_CHANNELS.PROJECT_LIST, async () => {
    return runValidatedIpc(z.undefined(), undefined, () => projectWorkspaceService.list());
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_ADD, async (_event, rawInput: unknown) => {
    return runValidatedIpc(addProjectSchema, rawInput, async (input) => {
      const added = await projectWorkspaceService.add(input);
      projectWatcherService.watchProject(added.id, added.rootPath);
      deps.onProjectActivated?.(added);
      return added;
    });
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_REMOVE, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(
      projectIdSchema,
      { projectId: rawProjectId },
      async ({ projectId }) => {
        await deps.onProjectRemoved?.(projectId);
        await projectWorkspaceService.remove(projectId);
        const state = await projectWorkspaceService.list();
        if (state.activeProjectId) {
          const nextActive = state.projects.find((p) => p.id === state.activeProjectId);
          projectWatcherService.watchProject(
            nextActive?.id ?? null,
            nextActive?.rootPath ?? null,
          );
          if (nextActive) {
            deps.onProjectActivated?.(nextActive);
          }
        } else {
          projectWatcherService.watchProject(null, null);
        }
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_SET_ACTIVE, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(
      nullableProjectIdSchema,
      { projectId: rawProjectId },
      async ({ projectId }) => {
        const nextState = await projectWorkspaceService.setActive(projectId);
        const active = nextState.activeProjectId
          ? nextState.projects.find((item) => item.id === nextState.activeProjectId)
          : undefined;
        projectWatcherService.watchProject(active?.id ?? null, active?.rootPath ?? null);
        if (active) {
          deps.onProjectActivated?.(active);
        }
        return nextState;
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_GIT_STATUS, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(
      projectIdSchema,
      { projectId: rawProjectId },
      ({ projectId }) => projectWorkspaceService.refreshGitStatus(projectId),
    );
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_LIST_DIR, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(listDirectorySchema, rawPayload, async (req) => {
      const project = await projectWorkspaceService.getProjectOrThrow(req.projectId);
      return projectFileService.listDirectory(
        project.id,
        project.rootPath,
        req.relativeDir,
        req.includeIgnored ?? false,
      );
    });
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_READ_FILE, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(readFileSchema, rawPayload, async (req) => {
      const project = await projectWorkspaceService.getProjectOrThrow(req.projectId);
      return projectFileService.readFile(project.id, project.rootPath, req.relativePath);
    });
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_WRITE_FILE, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(writeFileSchema, rawPayload, async (req) => {
      const project = await projectWorkspaceService.getProjectOrThrow(req.projectId);
      return projectFileService.writeFile(
        project.id,
        project.rootPath,
        req.relativePath,
        req.content,
      );
    });
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_CREATE_ENTRY, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(createEntrySchema, rawPayload, async (req) => {
      const project = await projectWorkspaceService.getProjectOrThrow(req.projectId);
      return projectFileService.createEntry(
        project.id,
        project.rootPath,
        req.relativePath,
        req.kind,
        req.content,
      );
    });
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_RENAME_ENTRY, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(renameEntrySchema, rawPayload, async (req) => {
      const project = await projectWorkspaceService.getProjectOrThrow(req.projectId);
      return projectFileService.renameEntry(
        project.id,
        project.rootPath,
        req.oldRelativePath,
        req.newRelativePath,
      );
    });
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_DELETE_ENTRY, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(deleteEntrySchema, rawPayload, async (req) => {
      const project = await projectWorkspaceService.getProjectOrThrow(req.projectId);
      await projectFileService.deleteEntry(project.id, project.rootPath, req.relativePath);
    });
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_GIT_CHANGES, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(
      projectIdSchema,
      { projectId: rawProjectId },
      async ({ projectId }) => {
        const project = await projectWorkspaceService.getProjectOrThrow(projectId);
        return projectGitService.getStatusAndChanges(project.rootPath);
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_GIT_DIFF, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(gitDiffSchema, rawPayload, async (req) => {
      const project = await projectWorkspaceService.getProjectOrThrow(req.projectId);
      return projectGitService.getDiff(
        project.id,
        project.rootPath,
        req.relativePath,
        req.staged ?? false,
      );
    });
  });

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_WATCH_PROJECT, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(
      nullableProjectIdSchema,
      { projectId: rawProjectId },
      async ({ projectId }) => {
        if (!projectId) {
          projectWatcherService.watchProject(null, null);
          return;
        }
        const project = await projectWorkspaceService.getProjectOrThrow(projectId);
        projectWatcherService.watchProject(project.id, project.rootPath);
      },
    );
  });
}
