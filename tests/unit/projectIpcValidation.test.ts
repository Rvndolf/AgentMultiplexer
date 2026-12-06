import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  addProjectSchema,
  createEntrySchema,
  deleteEntrySchema,
  gitDiffSchema,
  listDirectorySchema,
  nullableProjectIdSchema,
  readFileSchema,
  renameEntrySchema,
  writeFileSchema,
} from '@main/ipc/projectHandlers';

describe('Project & Workspace IPC Zod schemas', () => {
  const validId = crypto.randomUUID();

  it('accepts valid workspace and project payloads', () => {
    expect(addProjectSchema.safeParse({ rootPath: '/tmp/repo', name: 'Repo' }).success).toBe(true);
    expect(nullableProjectIdSchema.safeParse({ projectId: null }).success).toBe(true);
    expect(listDirectorySchema.safeParse({ projectId: validId, relativeDir: 'src' }).success).toBe(true);
    expect(readFileSchema.safeParse({ projectId: validId, relativePath: 'src/index.ts' }).success).toBe(true);
    expect(writeFileSchema.safeParse({ projectId: validId, relativePath: 'src/index.ts', content: 'x' }).success).toBe(true);
    expect(createEntrySchema.safeParse({ projectId: validId, relativePath: 'src/new.ts', kind: 'file', content: '' }).success).toBe(true);
    expect(renameEntrySchema.safeParse({ projectId: validId, oldRelativePath: 'a.ts', newRelativePath: 'b.ts' }).success).toBe(true);
    expect(deleteEntrySchema.safeParse({ projectId: validId, relativePath: 'b.ts' }).success).toBe(true);
    expect(gitDiffSchema.safeParse({ projectId: validId, relativePath: 'src/index.ts', staged: true }).success).toBe(true);
  });

  it('rejects non-UUID projectIds, empty paths, and unknown fields', () => {
    expect(listDirectorySchema.safeParse({ projectId: 'bad-id', relativeDir: '' }).success).toBe(false);
    expect(readFileSchema.safeParse({ projectId: validId, relativePath: '   ' }).success).toBe(false);
    expect(writeFileSchema.safeParse({ projectId: validId, relativePath: 'a.ts', content: 'x', extra: 1 }).success).toBe(false);
    expect(createEntrySchema.safeParse({ projectId: validId, relativePath: 'a', kind: 'symlink' }).success).toBe(false);
    expect(renameEntrySchema.safeParse({ projectId: validId, oldRelativePath: '', newRelativePath: 'b.ts' }).success).toBe(false);
    expect(deleteEntrySchema.safeParse({ projectId: validId, relativePath: '   ' }).success).toBe(false);
    expect(addProjectSchema.safeParse({ rootPath: '/tmp', extra: 1 }).success).toBe(false);
  });
});
