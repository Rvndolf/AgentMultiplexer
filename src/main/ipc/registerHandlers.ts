import fs from 'node:fs/promises';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { z } from 'zod';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type { AppInfo } from '@shared/types';
import { rootLogger } from '../services/logging/logger';
import {
  appPreferencesPatchSchema,
  PreferencesService,
} from '../services/persistence/preferencesService';
import type { TerminalManager } from '../services/terminal/terminalManager';
import { registerTerminalHandlers } from './terminalHandlers';
import { ipcErr, ipcOk, runValidatedIpc, selectDirectorySchema } from './validation';

const logger = rootLogger.child('ipc');

export interface IpcDependencies {
  preferencesService: PreferencesService;
  terminalManager: TerminalManager;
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

  registerTerminalHandlers(deps.terminalManager);

  logger.info('Registered Phase 1 and Phase 2 IPC handlers');
}
