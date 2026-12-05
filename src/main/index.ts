import { app, BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import { registerIpcHandlers } from './ipc/registerHandlers';
import { rootLogger } from './services/logging/logger';
import { PreferencesService } from './services/persistence/preferencesService';
import { TerminalManager } from './services/terminal/terminalManager';
import { createMainWindow } from './windows/mainWindow';

const logger = rootLogger.child('main');

let mainWindow: BrowserWindow | null = null;
let terminalManager: TerminalManager | null = null;

function sendToMainWindow<TPayload>(channel: string, payload: TPayload): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(channel, payload);
}

async function bootstrap(): Promise<void> {
  const userDataPath = app.getPath('userData');
  const preferencesService = PreferencesService.createFromDirectory(userDataPath);

  // Warm preferences cache before rendering UI.
  await preferencesService.get();

  terminalManager = new TerminalManager(preferencesService, {
    onData: (event) => sendToMainWindow(IPC_CHANNELS.TERMINAL_DATA, event),
    onExit: (event) => sendToMainWindow(IPC_CHANNELS.TERMINAL_EXIT, event),
    onStatus: (event) => sendToMainWindow(IPC_CHANNELS.TERMINAL_STATUS, event),
  });

  registerIpcHandlers({
    preferencesService,
    terminalManager,
    getMainWindow: () => mainWindow,
  });

  mainWindow = createMainWindow();
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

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
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
      mainWindow.on('closed', () => {
        mainWindow = null;
      });
    }
  });
});

app.on('before-quit', () => {
  terminalManager?.disposeAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
