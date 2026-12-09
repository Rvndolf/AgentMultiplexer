import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import { rootLogger } from '../services/logging/logger';
import type { TerminalManager } from '../services/terminal/terminalManager';
import { ipcOk, runValidatedIpc } from './validation';

const logger = rootLogger.child('ipc:terminal');

export const createTerminalSchema = z
  .object({
    title: z.string().trim().min(1).max(80).optional(),
    cwd: z.string().trim().min(1).max(1024).optional(),
    shell: z.string().trim().min(1).max(256).optional(),
    args: z.array(z.string().max(1024)).max(32).optional(),
    envOverrides: z.record(z.string(), z.string()).optional(),
    cols: z.number().int().min(10).max(500).optional(),
    rows: z.number().int().min(4).max(200).optional(),
    projectId: z.string().trim().min(1).max(128).nullable().optional(),
    providerId: z.string().trim().min(1).max(64).optional(),
    slotRole: z.enum(['environment', 'manual', 'login']).optional(),
    accountProfileId: z.string().trim().min(1).max(128).nullable().optional(),
    conversationId: z.string().trim().min(1).max(128).nullable().optional(),
  })
  .strict();

export const renameTerminalSchema = z
  .object({
    terminalId: z.string().uuid(),
    title: z.string().trim().min(1).max(80),
  })
  .strict();

export const killTerminalSchema = z
  .object({
    terminalId: z.string().uuid(),
  })
  .strict();

export const writeTerminalSchema = z
  .object({
    terminalId: z.string().uuid(),
    data: z.string().max(65536),
  })
  .strict();

export const resizeTerminalSchema = z
  .object({
    terminalId: z.string().uuid(),
    cols: z.number().int().min(10).max(500),
    rows: z.number().int().min(4).max(200),
  })
  .strict();

export interface TerminalHandlerOptions {
  onTerminalKilled?: (terminalId: string) => void;
}

export function registerTerminalHandlers(
  terminalManager: TerminalManager,
  options?: TerminalHandlerOptions,
): void {
  ipcMain.handle(IPC_CHANNELS.TERMINAL_CREATE, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(createTerminalSchema, rawPayload ?? {}, (request) =>
      terminalManager.create(request),
    );
  });

  ipcMain.handle(IPC_CHANNELS.TERMINAL_LIST, async () => {
    return ipcOk(terminalManager.list());
  });

  ipcMain.handle(IPC_CHANNELS.TERMINAL_RENAME, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(renameTerminalSchema, rawPayload, (request) =>
      terminalManager.rename(request),
    );
  });

  ipcMain.handle(IPC_CHANNELS.TERMINAL_KILL, async (_event, rawTerminalId: unknown) => {
    return runValidatedIpc(
      killTerminalSchema,
      { terminalId: rawTerminalId },
      ({ terminalId }) => {
        terminalManager.kill(terminalId);
        options?.onTerminalKilled?.(terminalId);
      },
    );
  });

  ipcMain.on(IPC_CHANNELS.TERMINAL_WRITE, (_event, rawPayload: unknown) => {
    const parsed = writeTerminalSchema.safeParse(rawPayload);
    if (!parsed.success) {
      logger.warn('Dropped invalid terminal:write payload');
      return;
    }
    terminalManager.write(parsed.data);
  });

  ipcMain.on(IPC_CHANNELS.TERMINAL_RESIZE, (_event, rawPayload: unknown) => {
    const parsed = resizeTerminalSchema.safeParse(rawPayload);
    if (!parsed.success) {
      logger.warn('Dropped invalid terminal:resize payload');
      return;
    }
    terminalManager.resize(parsed.data);
  });
}
