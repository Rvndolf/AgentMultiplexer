import fs from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import type { StorageRepository } from '@shared/types';
import { AppLogger } from '../logging/logger';

interface PersistedEnvelope<T> {
  schemaVersion: number;
  data: T;
}

/**
 * Atomic JSON file persistence repository implementing StorageRepository<T>.
 * Writes to a sibling temporary file and renames so crashes cannot leave partial JSON.
 */
export class JsonStorageRepository<T> implements StorageRepository<T> {
  private readonly logger = new AppLogger('persistence:json');

  constructor(
    private readonly filePath: string,
    private readonly schema: z.ZodType<T>,
    private readonly createDefaults: () => T,
    private readonly schemaVersion = 1,
  ) {}

  async load(): Promise<T> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);

      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'schemaVersion' in parsed &&
        'data' in parsed
      ) {
        const envelope = parsed as PersistedEnvelope<unknown>;
        const validated = this.schema.safeParse(envelope.data);
        if (validated.success) {
          return validated.data;
        }
        this.logger.warn('Persisted JSON failed validation; falling back to defaults', {
          filePath: this.filePath,
          issues: validated.error.issues.map((issue) => issue.message),
        });
      }

      const fallback = this.createDefaults();
      await this.save(fallback);
      return fallback;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        this.logger.warn('Failed to read persisted JSON; initializing defaults', {
          filePath: this.filePath,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      const defaults = this.createDefaults();
      await this.save(defaults);
      return defaults;
    }
  }

  async save(data: T): Promise<void> {
    const validated = this.schema.parse(data);
    const directory = path.dirname(this.filePath);
    await fs.mkdir(directory, { recursive: true });

    const envelope: PersistedEnvelope<T> = {
      schemaVersion: this.schemaVersion,
      data: validated,
    };

    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    const serialized = `${JSON.stringify(envelope, null, 2)}\n`;
    await fs.writeFile(tempPath, serialized, 'utf8');
    await fs.rename(tempPath, this.filePath);
  }
}
