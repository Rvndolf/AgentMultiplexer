import { AppLogger } from '../logging/logger';

export interface ShutdownManagerDependencies {
  stopWatchers: () => void | Promise<void>;
  disposeOrchestrationAsync?: () => Promise<void>;
  disposeTerminalsAsync: () => Promise<void>;
  extraCleanup?: () => void | Promise<void>;
  exitApp: (exitCode: number) => void;
}

/**
 * Coordinates single-flight, idempotent asynchronous application shutdown across
 * Electron window closure, app quit events, and OS termination signals.
 */
export class ShutdownManager {
  private readonly logger = new AppLogger('lifecycle:shutdown');
  private shutdownPromise: Promise<void> | null = null;
  private completed = false;

  constructor(private readonly deps: ShutdownManagerDependencies) {}

  get isShuttingDown(): boolean {
    return this.shutdownPromise !== null;
  }

  get hasCompleted(): boolean {
    return this.completed;
  }

  async shutdown(reason: string, exitCode = 0): Promise<void> {
    if (this.shutdownPromise) {
      return this.shutdownPromise;
    }

    this.shutdownPromise = (async () => {
      this.logger.info('Starting centralized application shutdown', { reason, exitCode });

      try {
        await this.deps.stopWatchers();
      } catch (error) {
        this.logger.warn('Watcher cleanup reported an error during shutdown', {
          error: error instanceof Error ? error.message : String(error),
        });
      }

      if (this.deps.disposeOrchestrationAsync) {
        try {
          await this.deps.disposeOrchestrationAsync();
        } catch (error) {
          this.logger.warn('Orchestration disposal reported an error during shutdown', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      try {
        await this.deps.disposeTerminalsAsync();
      } catch (error) {
        this.logger.warn('Terminal disposal reported an error during shutdown', {
          error: error instanceof Error ? error.message : String(error),
        });
      }

      if (this.deps.extraCleanup) {
        try {
          await this.deps.extraCleanup();
        } catch (error) {
          this.logger.warn('Extra cleanup hook failed during shutdown', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      this.completed = true;
      this.logger.info('Completed centralized application shutdown; exiting Electron', {
        reason,
        exitCode,
      });
      this.deps.exitApp(exitCode);
    })();

    return this.shutdownPromise;
  }
}
