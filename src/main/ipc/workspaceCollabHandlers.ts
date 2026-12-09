import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type { AgentActivityService } from '../services/activity/agentActivityService';
import type { AgentEnvironmentManager } from '../services/agent/agentEnvironmentManager';
import type { ChatSessionService } from '../services/chat/chatSessionService';
import type { ProjectWorkspaceService } from '../services/project/projectWorkspaceService';
import { runValidatedIpc } from './validation';

export const projectScopeSchema = z
  .object({
    projectId: z.string().uuid(),
  })
  .strict();

export const optionalProjectScopeSchema = z
  .object({
    projectId: z.string().uuid().optional(),
  })
  .strict();

export const launchEnvLoginSchema = z
  .object({
    projectId: z.string().uuid(),
    providerId: z.string().trim().min(1).max(64),
  })
  .strict();

export const submitChatPromptSchema = z
  .object({
    projectId: z.string().uuid(),
    prompt: z.string().trim().min(1).max(32768),
    targetProviderId: z.string().trim().min(1).max(64).nullable().optional(),
  })
  .strict();

export interface WorkspaceCollabDependencies {
  projectWorkspaceService: ProjectWorkspaceService;
  agentEnvironmentManager: AgentEnvironmentManager;
  agentActivityService: AgentActivityService;
  chatSessionService: ChatSessionService;
}

export function registerWorkspaceCollabHandlers(deps: WorkspaceCollabDependencies): void {
  const {
    projectWorkspaceService,
    agentEnvironmentManager,
    agentActivityService,
    chatSessionService,
  } = deps;

  ipcMain.handle(IPC_CHANNELS.ENV_ENSURE_PROJECT, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(projectScopeSchema, { projectId: rawProjectId }, async ({ projectId }) => {
      const project = await projectWorkspaceService.getProjectOrThrow(projectId);
      return agentEnvironmentManager.ensureProjectEnvironments(project);
    });
  });

  ipcMain.handle(IPC_CHANNELS.ENV_REFRESH_PROJECT, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(projectScopeSchema, { projectId: rawProjectId }, async ({ projectId }) => {
      const project = await projectWorkspaceService.getProjectOrThrow(projectId);
      return agentEnvironmentManager.refreshProjectEnvironments(project, { respawnExited: true });
    });
  });

  ipcMain.handle(IPC_CHANNELS.ENV_LAUNCH_LOGIN, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(launchEnvLoginSchema, rawPayload, async ({ projectId, providerId }) => {
      const project = await projectWorkspaceService.getProjectOrThrow(projectId);
      return agentEnvironmentManager.launchProviderLogin(project, providerId);
    });
  });

  ipcMain.handle(IPC_CHANNELS.ENV_LIST, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(
      optionalProjectScopeSchema,
      rawProjectId ? { projectId: rawProjectId } : {},
      ({ projectId }) => agentEnvironmentManager.list(projectId),
    );
  });

  ipcMain.handle(IPC_CHANNELS.ACTIVITY_LIST, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(
      optionalProjectScopeSchema,
      rawProjectId ? { projectId: rawProjectId } : {},
      ({ projectId }) => agentActivityService.list(projectId),
    );
  });

  ipcMain.handle(IPC_CHANNELS.CHAT_GET_THREAD, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(projectScopeSchema, { projectId: rawProjectId }, ({ projectId }) =>
      chatSessionService.getThread(projectId),
    );
  });

  ipcMain.handle(IPC_CHANNELS.CHAT_SUBMIT_PROMPT, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(submitChatPromptSchema, rawPayload, (req) =>
      chatSessionService.submitPrompt(req),
    );
  });

  ipcMain.handle(IPC_CHANNELS.CHAT_CLEAR_THREAD, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(projectScopeSchema, { projectId: rawProjectId }, ({ projectId }) =>
      chatSessionService.clearThread(projectId),
    );
  });
}
