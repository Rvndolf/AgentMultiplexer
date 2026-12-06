import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  addProjectSchema,
  gitDiffSchema,
  listDirectorySchema,
  nullableProjectIdSchema,
  readFileSchema,
} from '@main/ipc/projectHandlers';

describe('Project & Workspace IPC Zod schemas', () => {
  const validId = crypto.randomUUID();

  it('accepts valid workspace and project payloads', () => {
    expect(addProjectSchema.safeParse({ rootPath: '/tmp/repo', name: 'Repo' }).success).toBe(true);
    expect(nullableProjectIdSchema.safeParse({ projectId: null }).success).toBe(true);
    expect(listDirectorySchema.safeParse({ projectId: validId, relativeDir: 'src' }).success).toBe(true);
    expect(readFileSchema.safeParse({ projectId: validId, relativePath: 'src/index.ts' }).success).toBe(true);
    expect(gitDiffSchema.safeParse({ projectId: validId, relativePath: 'src/index.ts', staged: true }).success).toBe(true);
  });

  it('rejects non-UUID projectIds, empty paths, and unknown fields', () => {
    expect(listDirectorySchema.safeParse({ projectId: 'bad-id', relativeDir: '' }).success).toBe(false);
    expect(readFileSchema.safeParse({ projectId: validId, relativePath: '   ' }).success).toBe(false);
    expect(addProjectSchema.safeParse({ rootPath: '/tmp', extra: 1 }).success).toBe(false);
  });
});
