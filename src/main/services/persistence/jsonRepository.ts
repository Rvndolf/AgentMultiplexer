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
    private readonly migrate?: (rawData: unknown, fromVersion: number) => unknown,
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
        const rawVersion =
          typeof envelope.schemaVersion === 'number' ? envelope.schemaVersion : 0;

        if (rawVersion > this.schemaVersion) {
          this.logger.error('Persisted JSON has unsupported newer schemaVersion', {
            filePath: this.filePath,
            persistedVersion: rawVersion,
            supportedVersion: this.schemaVersion,
          });
          throw new Error(
            `Unsupported schemaVersion ${rawVersion} in ${this.filePath} (max supported: ${this.schemaVersion}).`,
          );
        }

        if (rawVersion < this.schemaVersion && this.migrate) {
          const migrated = this.migrate(envelope.data, rawVersion);
          const validatedMigrated = this.schema.safeParse(migrated);
          if (validatedMigrated.success) {
            await this.save(validatedMigrated.data);
            return validatedMigrated.data;
          }
          this.logger.warn('Migrated JSON failed validation; falling back to defaults', {
            filePath: this.filePath,
            fromVersion: rawVersion,
            issues: validatedMigrated.error.issues.map((issue) => issue.message),
          });
        } else {
          const validated = this.schema.safeParse(envelope.data);
          if (validated.success) {
            return validated.data;
          }
          this.logger.warn('Persisted JSON failed validation; falling back to defaults', {
            filePath: this.filePath,
            issues: validated.error.issues.map((issue) => issue.message),
          });
        }
      }

      const fallback = this.createDefaults();
      await this.save(fallback);
      return fallback;
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith('Unsupported schemaVersion ')
      ) {
        throw error;
      }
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
