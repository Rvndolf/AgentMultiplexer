import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import type { StorageRepository } from '@shared/types';
import { AppLogger } from '../logging/logger';

interface PersistedEnvelope<T> {
  schemaVersion: number;
  data: T;
}

export interface JsonMigrationOutcome<T> {
  data: T;
  quarantinedItems?: unknown[];
}

export interface JsonStorageRepositoryOptions {
  /**
   * When true, never overwrite an existing file with defaults if reading,
   * JSON parsing, schema validation, or migration fails.
   */
  preserveOnError?: boolean;
  /**
   * Directory where quarantined legacy records are written during partial
   * migrations. Defaults to a `quarantine` subdirectory beside the file.
   */
  quarantineDir?: string;
}

export class UnsupportedSchemaVersionError extends Error {
  constructor(
    public readonly filePath: string,
    public readonly persistedVersion: number,
    public readonly supportedVersion: number,
  ) {
    super(
      `Unsupported schemaVersion ${persistedVersion} in ${filePath} (max supported: ${supportedVersion}).`,
    );
    this.name = 'UnsupportedSchemaVersionError';
  }
}

export class PersistenceMigrationError extends Error {
  constructor(
    public readonly filePath: string,
    public readonly fromVersion: number,
    public readonly toVersion: number,
    reason: string,
  ) {
    super(
      `Failed to migrate ${filePath} from schemaVersion ${fromVersion} to ${toVersion}: ${reason}`,
    );
    this.name = 'PersistenceMigrationError';
  }
}

export class PersistenceCorruptFileError extends Error {
  constructor(
    public readonly filePath: string,
    reason: string,
  ) {
    super(`Persisted JSON in ${filePath} is invalid or corrupt: ${reason}`);
    this.name = 'PersistenceCorruptFileError';
  }
}

function isMigrationOutcome<T>(value: unknown): value is JsonMigrationOutcome<T> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'data' in value &&
    'quarantinedItems' in value
  );
}

/**
 * Atomic JSON file persistence repository implementing StorageRepository<T>.
 * Writes to a sibling temporary file and renames so crashes cannot leave partial JSON.
 */
export class JsonStorageRepository<T> implements StorageRepository<T> {
  private readonly logger = new AppLogger('persistence:json');
  private readonly preserveOnError: boolean;
  private readonly quarantineDir: string;

  constructor(
    private readonly filePath: string,
    private readonly schema: z.ZodType<T>,
    private readonly createDefaults: () => T,
    private readonly schemaVersion = 1,
    private readonly migrate?: (
      rawData: unknown,
      fromVersion: number,
    ) => unknown | JsonMigrationOutcome<unknown>,
    options: JsonStorageRepositoryOptions = {},
  ) {
    this.preserveOnError = options.preserveOnError ?? false;
    this.quarantineDir =
      options.quarantineDir ?? path.join(path.dirname(this.filePath), 'quarantine');
  }

  private async writeQuarantineFile(
    fromVersion: number,
    quarantinedItems: unknown[],
  ): Promise<void> {
    if (quarantinedItems.length === 0) {
      return;
    }
    const uniqueSuffix = `${Date.now()}.${crypto.randomUUID().slice(0, 8)}`;
    const baseName = path.basename(this.filePath);
    const quarantinePath = path.join(
      this.quarantineDir,
      `${baseName}.v${fromVersion}.quarantine.${uniqueSuffix}.json`,
    );
    const tempPath = `${quarantinePath}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`;
    const payload = {
      schemaVersion: fromVersion,
      quarantinedAt: new Date().toISOString(),
      quarantinedItems,
    };
    await fs.mkdir(this.quarantineDir, { recursive: true });
    await fs.writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    await fs.rename(tempPath, quarantinePath);
    this.logger.warn('Quarantined invalid legacy records during migration', {
      filePath: this.filePath,
      quarantinePath,
      count: quarantinedItems.length,
    });
  }

  async load(): Promise<T> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        const defaults = this.createDefaults();
        await this.save(defaults);
        return defaults;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('Failed to read persisted JSON file', {
        filePath: this.filePath,
        error: message,
      });
      if (this.preserveOnError) {
        throw error;
      }
      const defaults = this.createDefaults();
      await this.save(defaults);
      return defaults;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('Failed to parse persisted JSON', {
        filePath: this.filePath,
        error: message,
      });
      if (this.preserveOnError) {
        throw new PersistenceCorruptFileError(this.filePath, message);
      }
      const defaults = this.createDefaults();
      await this.save(defaults);
      return defaults;
    }

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('schemaVersion' in parsed) ||
      !('data' in parsed)
    ) {
      if (this.preserveOnError) {
        throw new PersistenceCorruptFileError(
          this.filePath,
          'Missing required schemaVersion/data envelope.',
        );
      }
      const fallback = this.createDefaults();
      await this.save(fallback);
      return fallback;
    }

    const envelope = parsed as PersistedEnvelope<unknown>;
    const rawVersion =
      typeof envelope.schemaVersion === 'number' ? envelope.schemaVersion : 0;

    if (rawVersion > this.schemaVersion) {
      this.logger.error('Persisted JSON has unsupported newer schemaVersion', {
        filePath: this.filePath,
        persistedVersion: rawVersion,
        supportedVersion: this.schemaVersion,
      });
      throw new UnsupportedSchemaVersionError(
        this.filePath,
        rawVersion,
        this.schemaVersion,
      );
    }

    if (rawVersion < this.schemaVersion && this.migrate) {
      let migratedRaw: unknown;
      try {
        migratedRaw = this.migrate(envelope.data, rawVersion);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error('Persisted JSON migration threw an error; preserving original file', {
          filePath: this.filePath,
          fromVersion: rawVersion,
          toVersion: this.schemaVersion,
          error: message,
        });
        throw new PersistenceMigrationError(
          this.filePath,
          rawVersion,
          this.schemaVersion,
          message,
        );
      }

      const dataCandidate = isMigrationOutcome<unknown>(migratedRaw)
        ? migratedRaw.data
        : migratedRaw;
      const quarantinedItems = isMigrationOutcome<unknown>(migratedRaw)
        ? migratedRaw.quarantinedItems ?? []
        : [];

      const validatedMigrated = this.schema.safeParse(dataCandidate);
      if (!validatedMigrated.success) {
        const reason = validatedMigrated.error.issues
          .map((issue) => issue.message)
          .join('; ');
        this.logger.error('Migrated JSON failed schema validation; preserving original file', {
          filePath: this.filePath,
          fromVersion: rawVersion,
          error: reason,
        });
        throw new PersistenceMigrationError(
          this.filePath,
          rawVersion,
          this.schemaVersion,
          reason,
        );
      }

      if (quarantinedItems.length > 0) {
        await this.writeQuarantineFile(rawVersion, quarantinedItems);
      }
      await this.save(validatedMigrated.data);
      return validatedMigrated.data;
    }

    const validated = this.schema.safeParse(envelope.data);
    if (validated.success) {
      return validated.data;
    }

    const issues = validated.error.issues.map((issue) => issue.message);
    this.logger.warn('Persisted JSON failed validation', {
      filePath: this.filePath,
      issues,
    });
    if (this.preserveOnError) {
      throw new PersistenceCorruptFileError(this.filePath, issues.join('; '));
    }

    const fallback = this.createDefaults();
    await this.save(fallback);
    return fallback;
  }

  async save(data: T): Promise<void> {
    const validated = this.schema.parse(data);
    const directory = path.dirname(this.filePath);
    await fs.mkdir(directory, { recursive: true });

    const envelope: PersistedEnvelope<T> = {
      schemaVersion: this.schemaVersion,
      data: validated,
    };

    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.${crypto.randomUUID().slice(0, 8)}.tmp`;
    const serialized = `${JSON.stringify(envelope, null, 2)}\n`;
    await fs.writeFile(tempPath, serialized, 'utf8');
    await fs.rename(tempPath, this.filePath);
  }
}
