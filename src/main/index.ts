import { app, BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import {
  createOrchestrationRuntime,
  type OrchestrationRuntime,
} from './bootstrap/createOrchestrationRuntime';
import { registerIpcHandlers } from './ipc/registerHandlers';
import { getPlatformInfo } from './platform/platformInfo';
import { AccountManager } from './services/agent/accountManager';
import { AgentEnvironmentManager } from './services/agent/agentEnvironmentManager';
import { ConversationManager } from './services/agent/conversationManager';
import { ProviderRegistry } from './services/agent/providerRegistry';
import { AgentActivityService } from './services/activity/agentActivityService';
import { ChatSessionService } from './services/chat/chatSessionService';
import { ShutdownManager } from './services/lifecycle/shutdownManager';
import { rootLogger, scrubSensitiveStrings } from './services/logging/logger';
import { PreferencesService } from './services/persistence/preferencesService';
import { ProjectFileService } from './services/project/projectFileService';
import { ProjectGitService } from './services/project/projectGitService';
import { ProjectWatcherService } from './services/project/projectWatcherService';
import { ProjectWorkspaceService } from './services/project/projectWorkspaceService';
import { TerminalManager } from './services/terminal/terminalManager';
import { createMainWindow } from './windows/mainWindow';

const logger = rootLogger.child('main');

let mainWindow: BrowserWindow | null = null;
let terminalManager: TerminalManager | null = null;
let projectWatcherService: ProjectWatcherService | null = null;
let agentEnvironmentManager: AgentEnvironmentManager | null = null;
let agentActivityService: AgentActivityService | null = null;
let orchestrationRuntime: OrchestrationRuntime | null = null;

const shutdownManager = new ShutdownManager({
  stopWatchers: () => {
    projectWatcherService?.stop();
  },
  disposeOrchestrationAsync: async () => {
    if (orchestrationRuntime) {
      await orchestrationRuntime.disposeAsync(1500);
    }
  },
  disposeTerminalsAsync: async () => {
    if (terminalManager) {
      await terminalManager.disposeAllAsync(1500);
    }
  },
  extraCleanup: () => {
    agentEnvironmentManager?.disposeAll();
    agentActivityService?.dispose();
  },
  exitApp: (exitCode) => {
    app.exit(exitCode);
  },
});

let signalHandlersInstalled = false;
function installProcessSignalHandlers(): void {
  if (signalHandlersInstalled) {
    return;
  }
  signalHandlersInstalled = true;

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      void shutdownManager.shutdown(`signal:${signal}`, 0);
    });
  }
}

function sendToMainWindow<TPayload>(channel: string, payload: TPayload): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(channel, payload);
}

async function bootstrap(): Promise<void> {
  const userDataPath = app.getPath('userData');
  const preferencesService = PreferencesService.createFromDirectory(userDataPath);
  const accountManager = AccountManager.createFromDirectory(userDataPath);
  const conversationManager = ConversationManager.createFromDirectory(userDataPath);
  const providerRegistry = ProviderRegistry.createDefault();

  // Warm caches before rendering UI.
  await Promise.all([
    preferencesService.get(),
    accountManager.list(),
    conversationManager.list(),
  ]);

  terminalManager = new TerminalManager(preferencesService, {
    onData: (event) => sendToMainWindow(IPC_CHANNELS.TERMINAL_DATA, event),
    onExit: (event) => {
      void conversationManager.markTerminalEnded(event.terminalId, event.exitCode);
      agentEnvironmentManager?.handleTerminalExit(event.terminalId, event.exitCode);
      agentActivityService?.handleTerminalExit(event.terminalId, event.exitCode);
      sendToMainWindow(IPC_CHANNELS.TERMINAL_EXIT, event);
    },
    onStatus: (event) => sendToMainWindow(IPC_CHANNELS.TERMINAL_STATUS, event),
  });

  agentActivityService = new AgentActivityService((entries) => {
    sendToMainWindow(IPC_CHANNELS.ACTIVITY_UPDATED, entries);
  });

  agentEnvironmentManager = new AgentEnvironmentManager({
    providerRegistry,
    terminalManager,
    preferencesService,
    accountManager,
    onSlotUpdated: (slot) => {
      agentActivityService?.syncFromEnvironmentSlot(slot);
      sendToMainWindow(IPC_CHANNELS.ENV_UPDATED, slot);
    },
  });

  const projectFileService = new ProjectFileService();
  const projectGitService = new ProjectGitService(projectFileService);
  const projectWorkspaceService = ProjectWorkspaceService.createFromDirectory(
    userDataPath,
    projectGitService,
  );
  const chatSessionService = new ChatSessionService({
    storageDir: userDataPath,
    projectWorkspaceService,
    agentEnvironmentManager,
    agentActivityService,
  });
  const projectState = await projectWorkspaceService.list();

  projectWatcherService = new ProjectWatcherService((event) => {
    if (event.changedPaths.some((item) => item.endsWith('.gitignore'))) {
      void projectWorkspaceService
        .getProjectOrThrow(event.projectId)
        .then((project) => projectFileService.invalidateIgnoreCache(project.rootPath))
        .catch(() => projectFileService.invalidateIgnoreCache());
    }
    sendToMainWindow(IPC_CHANNELS.WORKSPACE_CHANGED, event);
  });

  if (projectState.activeProjectId) {
    const activeProject = projectState.projects.find(
      (item) => item.id === projectState.activeProjectId,
    );
    if (activeProject) {
      projectWatcherService.watchProject(activeProject.id, activeProject.rootPath);
    }
  }

  try {
    orchestrationRuntime = createOrchestrationRuntime({
      storageDir: userDataPath,
      preferencesService,
      accountManager,
      providerRegistry,
      agentEnvironmentManager,
      projectWorkspaceService,
      projectFileService,
      projectGitService,
      agentActivityService,
    });
  } catch (error) {
    logger.warn('Orchestration runtime creation failed; continuing window startup', {
      error: scrubSensitiveStrings(error instanceof Error ? error.message : String(error)),
    });
  }

  registerIpcHandlers({
    preferencesService,
    terminalManager,
    projectWorkspaceService,
    projectFileService,
    projectGitService,
    projectWatcherService,
    providerRegistry,
    accountManager,
    conversationManager,
    agentEnvironmentManager,
    agentActivityService,
    chatSessionService,
    orchestrationRuntime,
    onProjectRemoved: async (projectId) => {
      await orchestrationRuntime?.orchestratorService.cancelProjectWorkflows(
        projectId,
        'Project removed from workspace.',
      );
    },
    getMainWindow: () => mainWindow,
  });

  if (orchestrationRuntime) {
    orchestrationRuntime.eventBridge.onWorkflowUpdated((workflow) => {
      sendToMainWindow(IPC_CHANNELS.ORCHESTRATION_WORKFLOW_UPDATED, workflow);
    });
    orchestrationRuntime.eventBridge.onExecutionEventBatch((batch) => {
      sendToMainWindow(IPC_CHANNELS.ORCHESTRATION_EXECUTION_EVENT, batch);
    });
    orchestrationRuntime.eventBridge.onRecoverySummary((summary) => {
      sendToMainWindow(IPC_CHANNELS.ORCHESTRATION_RECOVERY_SUMMARY, summary);
    });

    try {
      await orchestrationRuntime.initialize();
    } catch (error) {
      logger.warn('Orchestration initialization failed; continuing window startup', {
        error: scrubSensitiveStrings(error instanceof Error ? error.message : String(error)),
      });
    }
  }

  mainWindow = createMainWindow();
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  installProcessSignalHandlers();
  logger.info('AgentMultiplexer main process initialized', { userDataPath });
}

app.whenReady().then(() => {
  void bootstrap().catch((error) => {
    logger.error('Failed to bootstrap AgentMultiplexer main process', {
      error: error instanceof Error ? error.message : String(error),
    });
    app.quit();
  });

  app.on('activate', () => {
    if (!shutdownManager.isShuttingDown && BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
      mainWindow.on('closed', () => {
        mainWindow = null;
      });
    }
  });
});

app.on('before-quit', (event) => {
  if (!shutdownManager.hasCompleted) {
    event.preventDefault();
    void shutdownManager.shutdown('before-quit', 0);
  }
});

app.on('will-quit', (event) => {
  if (!shutdownManager.hasCompleted) {
    event.preventDefault();
    void shutdownManager.shutdown('will-quit', 0);
  }
});

app.on('window-all-closed', () => {
  if (!getPlatformInfo().keepAliveOnWindowClose) {
    app.quit();
  }
});
