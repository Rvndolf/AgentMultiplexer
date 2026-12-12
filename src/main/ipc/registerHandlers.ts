import fs from 'node:fs/promises';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { z } from 'zod';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type { AppInfo } from '@shared/types';
import type { OrchestrationRuntime } from '../bootstrap/createOrchestrationRuntime';
import { detectAvailableShells } from '../platform/shellDetector';
import type { AccountManager } from '../services/agent/accountManager';
import type { AgentEnvironmentManager } from '../services/agent/agentEnvironmentManager';
import type { AgentActivityService } from '../services/activity/agentActivityService';
import type { ConversationManager } from '../services/agent/conversationManager';
import type { ProviderRegistry } from '../services/agent/providerRegistry';
import type { ChatSessionService } from '../services/chat/chatSessionService';
import { rootLogger } from '../services/logging/logger';
import {
  appPreferencesPatchSchema,
  PreferencesService,
} from '../services/persistence/preferencesService';
import type { ProjectFileService } from '../services/project/projectFileService';
import type { ProjectGitService } from '../services/project/projectGitService';
import type { ProjectWatcherService } from '../services/project/projectWatcherService';
import type { ProjectWorkspaceService } from '../services/project/projectWorkspaceService';
import type { TerminalManager } from '../services/terminal/terminalManager';
import { registerAgentHandlers } from './agentHandlers';
import { registerCoordinatorHandlers } from './coordinatorHandlers';
import { registerOrchestrationHandlers } from './orchestrationHandlers';
import { registerProjectHandlers } from './projectHandlers';
import { registerTerminalHandlers } from './terminalHandlers';
import { registerWorkspaceCollabHandlers } from './workspaceCollabHandlers';
import { ipcErr, ipcOk, runValidatedIpc, selectDirectorySchema } from './validation';

const logger = rootLogger.child('ipc');

export interface IpcDependencies {
  preferencesService: PreferencesService;
  terminalManager: TerminalManager;
  projectWorkspaceService: ProjectWorkspaceService;
  projectFileService: ProjectFileService;
  projectGitService: ProjectGitService;
  projectWatcherService: ProjectWatcherService;
  providerRegistry: ProviderRegistry;
  accountManager: AccountManager;
  conversationManager: ConversationManager;
  agentEnvironmentManager: AgentEnvironmentManager;
  agentActivityService: AgentActivityService;
  chatSessionService: ChatSessionService;
  orchestrationRuntime?: OrchestrationRuntime | null;
  onProjectRemoved?: (projectId: string) => void | Promise<void>;
  getMainWindow: () => BrowserWindow | null;
}

export function registerIpcHandlers(deps: IpcDependencies): void {
  ipcMain.handle(IPC_CHANNELS.APP_GET_INFO, async () => {
    return runValidatedIpc(z.undefined(), undefined, (): AppInfo => ({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
    }));
  });

  ipcMain.handle(IPC_CHANNELS.APP_DETECT_SHELLS, async () => {
    return runValidatedIpc(z.undefined(), undefined, () => detectAvailableShells());
  });

  ipcMain.handle(IPC_CHANNELS.DIALOG_SELECT_DIRECTORY, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(selectDirectorySchema, rawPayload ?? {}, async ({ defaultPath }) => {
      const targetWindow = deps.getMainWindow();
      let validatedDefaultPath: string | undefined;

      if (defaultPath) {
        try {
          const stats = await fs.stat(defaultPath);
          if (stats.isDirectory()) {
            validatedDefaultPath = defaultPath;
          }
        } catch {
          validatedDefaultPath = undefined;
        }
      }

      const dialogOptions: Electron.OpenDialogOptions = {
        properties: ['openDirectory', 'createDirectory'],
        ...(validatedDefaultPath ? { defaultPath: validatedDefaultPath } : {}),
      };

      const result = targetWindow
        ? await dialog.showOpenDialog(targetWindow, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);

      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }

      return result.filePaths[0] ?? null;
    });
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, async () => {
    try {
      const preferences = await deps.preferencesService.get();
      return ipcOk(preferences);
    } catch (error) {
      logger.error('Failed to load settings', {
        error: error instanceof Error ? error.message : String(error),
      });
      return ipcErr('SETTINGS_LOAD_FAILED', 'Unable to load application preferences.');
    }
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, async (_event, rawPatch: unknown) => {
    const result = await runValidatedIpc(
      appPreferencesPatchSchema,
      rawPatch,
      async (patch) => deps.preferencesService.update(patch),
    );
    if (!result.ok) {
      logger.warn('Rejected invalid settings update', {
        code: result.error.code,
        details: result.error.details,
      });
    }
    return result;
  });

  registerTerminalHandlers(deps.terminalManager, {
    onTerminalKilled: (terminalId) => {
      deps.agentEnvironmentManager.handleTerminalExit(terminalId, 0);
      deps.agentActivityService.handleTerminalExit(terminalId, 0);
    },
  });
  registerProjectHandlers({
    projectWorkspaceService: deps.projectWorkspaceService,
    projectFileService: deps.projectFileService,
    projectGitService: deps.projectGitService,
    projectWatcherService: deps.projectWatcherService,
    onProjectActivated: (project) => {
      void deps.agentEnvironmentManager.ensureProjectEnvironments(project);
    },
    onProjectRemoved: async (projectId) => {
      deps.agentEnvironmentManager.releaseProject(projectId);
      deps.agentActivityService.clearProject(projectId);
      await deps.onProjectRemoved?.(projectId);
    },
  });
  registerAgentHandlers({
    preferencesService: deps.preferencesService,
    providerRegistry: deps.providerRegistry,
    accountManager: deps.accountManager,
    conversationManager: deps.conversationManager,
    projectWorkspaceService: deps.projectWorkspaceService,
    terminalManager: deps.terminalManager,
  });
  registerWorkspaceCollabHandlers({
    projectWorkspaceService: deps.projectWorkspaceService,
    agentEnvironmentManager: deps.agentEnvironmentManager,
    agentActivityService: deps.agentActivityService,
    chatSessionService: deps.chatSessionService,
  });

  if (deps.orchestrationRuntime) {
    registerCoordinatorHandlers({
      coordinatorRegistry: deps.orchestrationRuntime.coordinatorRegistry,
      credentialVault: deps.orchestrationRuntime.credentialVault,
      usageService: deps.orchestrationRuntime.usageService,
      preferencesService: deps.preferencesService,
    });
    registerOrchestrationHandlers({
      projectWorkspaceService: deps.projectWorkspaceService,
      roleRegistry: deps.orchestrationRuntime.roleRegistry,
      workflowManager: deps.orchestrationRuntime.workflowManager,
      coordinatorAgentService: deps.orchestrationRuntime.coordinatorAgentService,
      orchestratorService: deps.orchestrationRuntime.orchestratorService,
      eventBridge: deps.orchestrationRuntime.eventBridge,
      chatSessionService: deps.chatSessionService,
    });
  }

  logger.info('Registered Phase 1, Phase 2, Phase 3A, Phase 3B, Phase 3C, and Phase 4 IPC handlers');
}
