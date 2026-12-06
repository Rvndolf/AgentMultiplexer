import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_PREVIEW_BYTES,
  ProjectFileService,
} from '@main/services/project/projectFileService';

const tempDirs: string[] = [];

async function createTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('ProjectFileService', () => {
  it('blocks path traversal, absolute paths, null bytes, and symlinks outside project root', async () => {
    const projectRoot = await createTempDir('agentmultiplexer-proj-');
    const outsideDir = await createTempDir('agentmultiplexer-outside-');
    await fs.writeFile(path.join(outsideDir, 'secret.txt'), 'outside-secret', 'utf8');
    await fs.writeFile(path.join(projectRoot, 'hello.ts'), 'export const x = 1;\n', 'utf8');

    // Create symlink inside project pointing outside projectRoot
    await fs.symlink(
      path.join(outsideDir, 'secret.txt'),
      path.join(projectRoot, 'escape-link.txt'),
    );

    const svc = new ProjectFileService();

    await expect(
      svc.readFile('p1', projectRoot, '../secret.txt'),
    ).rejects.toThrow(/traversal/i);

    await expect(
      svc.readFile('p1', projectRoot, '/etc/passwd'),
    ).rejects.toThrow(/Absolute paths/i);

    await expect(
      svc.readFile('p1', projectRoot, 'hello.ts\0bad'),
    ).rejects.toThrow(/null byte/i);

    await expect(
      svc.readFile('p1', projectRoot, 'escape-link.txt'),
    ).rejects.toThrow(/outside the project root/i);

    // Listing should exclude the escaping symlink safely
    const listing = await svc.listDirectory('p1', projectRoot, '');
    expect(listing.entries.map((e) => e.name)).toEqual(['hello.ts']);
  });

  it('respects .gitignore and default excluded directories while allowing includeIgnored toggle', async () => {
    const root = await createTempDir('agentmultiplexer-ignore-');
    await fs.writeFile(path.join(root, '.gitignore'), '*.log\nignored-folder/\n', 'utf8');
    await fs.mkdir(path.join(root, 'src'));
    await fs.mkdir(path.join(root, 'node_modules'));
    await fs.mkdir(path.join(root, 'ignored-folder'));
    await fs.writeFile(path.join(root, 'src', 'app.ts'), 'console.log(1);\n', 'utf8');
    await fs.writeFile(path.join(root, 'debug.log'), 'noise', 'utf8');
    await fs.writeFile(path.join(root, 'node_modules', 'pkg.js'), 'pkg', 'utf8');

    const svc = new ProjectFileService();
    const defaultList = await svc.listDirectory('p1', root, '');
    expect(defaultList.entries.map((e) => e.name)).toEqual(['src', '.gitignore']);

    const withIgnored = await svc.listDirectory('p1', root, '', true);
    expect(withIgnored.entries.map((e) => e.name)).toEqual([
      'ignored-folder',
      'node_modules',
      'src',
      '.gitignore',
      'debug.log',
    ]);
  });

  it('protects credential files, detects binary files, enforces size caps, and previews valid code', async () => {
    const root = await createTempDir('agentmultiplexer-files-');
    await fs.writeFile(path.join(root, '.env'), 'SECRET=12345', 'utf8');
    await fs.writeFile(path.join(root, '.env.example'), 'SECRET=changeme', 'utf8');
    await fs.writeFile(path.join(root, 'private.pem'), '---KEY---', 'utf8');
    await fs.writeFile(path.join(root, 'image.bin'), Buffer.from([0x89, 0x50, 0x00, 0x47]));
    await fs.writeFile(
      path.join(root, 'huge.txt'),
      Buffer.alloc(MAX_PREVIEW_BYTES + 16, 'a'),
    );
    await fs.writeFile(path.join(root, 'index.ts'), 'export const ok = true;\n', 'utf8');

    const svc = new ProjectFileService();

    const envRes = await svc.readFile('p1', root, '.env');
    expect(envRes.status).toBe('protected');
    expect(envRes.content).toBeNull();

    const pemRes = await svc.readFile('p1', root, 'private.pem');
    expect(pemRes.status).toBe('protected');

    const exampleRes = await svc.readFile('p1', root, '.env.example');
    expect(exampleRes.status).toBe('ok');
    expect(exampleRes.content).toBe('SECRET=changeme');

    const binRes = await svc.readFile('p1', root, 'image.bin');
    expect(binRes.status).toBe('binary');
    expect(binRes.content).toBeNull();

    const hugeRes = await svc.readFile('p1', root, 'huge.txt');
    expect(hugeRes.status).toBe('too_large');
    expect(hugeRes.content).toBeNull();

    const codeRes = await svc.readFile('p1', root, 'index.ts');
    expect(codeRes.status).toBe('ok');
    expect(codeRes.languageHint).toBe('typescript');
    expect(codeRes.content).toContain('export const ok = true');
  });
});
