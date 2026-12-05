import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createTerminalSchema,
  killTerminalSchema,
  renameTerminalSchema,
  resizeTerminalSchema,
  writeTerminalSchema,
} from '@main/ipc/terminalHandlers';

describe('Terminal IPC Zod schemas', () => {
  const validId = crypto.randomUUID();

  it('accepts valid create, rename, resize, write, and kill payloads', () => {
    expect(createTerminalSchema.safeParse({ title: 'Agent Shell', cols: 100, rows: 30 }).success).toBe(true);
    expect(renameTerminalSchema.safeParse({ terminalId: validId, title: 'Tests' }).success).toBe(true);
    expect(resizeTerminalSchema.safeParse({ terminalId: validId, cols: 120, rows: 40 }).success).toBe(true);
    expect(writeTerminalSchema.safeParse({ terminalId: validId, data: 'ls -la\n' }).success).toBe(true);
    expect(killTerminalSchema.safeParse({ terminalId: validId }).success).toBe(true);
  });

  it('rejects out-of-range dimensions, non-UUID IDs, and unknown keys', () => {
    expect(resizeTerminalSchema.safeParse({ terminalId: validId, cols: 2, rows: 24 }).success).toBe(false);
    expect(resizeTerminalSchema.safeParse({ terminalId: 'not-a-uuid', cols: 80, rows: 24 }).success).toBe(false);
    expect(createTerminalSchema.safeParse({ unknownProp: true }).success).toBe(false);
    expect(renameTerminalSchema.safeParse({ terminalId: validId, title: '   ' }).success).toBe(false);
  });
});
