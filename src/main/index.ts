import { app, BrowserWindow } from 'electron';
import { registerIpcHandlers } from './ipc/registerHandlers';
import { rootLogger } from './services/logging/logger';
import { PreferencesService } from './services/persistence/preferencesService';
import { createMainWindow } from './windows/mainWindow';

const logger = rootLogger.child('main');

let mainWindow: BrowserWindow | null = null;

async function bootstrap(): Promise<void> {
  const userDataPath = app.getPath('userData');
  const preferencesService = PreferencesService.createFromDirectory(userDataPath);

  // Warm preferences cache before rendering UI.
  await preferencesService.get();

  registerIpcHandlers({
    preferencesService,
    getMainWindow: () => mainWindow,
  });

  mainWindow = createMainWindow();
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  logger.info('AgentDock main process initialized', { userDataPath });
}

app.whenReady().then(() => {
  void bootstrap().catch((error) => {
    logger.error('Failed to bootstrap AgentDock main process', {
      error: error instanceof Error ? error.message : String(error),
    });
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
      mainWindow.on('closed', () => {
        mainWindow = null;
      });
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
