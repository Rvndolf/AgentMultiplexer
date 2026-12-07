import { describe, expect, it, vi } from 'vitest';
import { ShutdownManager } from '@main/services/lifecycle/shutdownManager';

describe('ShutdownManager', () => {
  it('runs watchers stop, async terminal disposal, and exitApp once in order across duplicate triggers', async () => {
    const events: string[] = [];
    let releaseTerminals!: () => void;

    const manager = new ShutdownManager({
      stopWatchers: () => {
        events.push('watchers-stopped');
      },
      disposeTerminalsAsync: () =>
        new Promise<void>((resolve) => {
          events.push('terminals-disposing');
          releaseTerminals = () => {
            events.push('terminals-disposed');
            resolve();
          };
        }),
      extraCleanup: () => {
        events.push('extra-cleaned');
      },
      exitApp: (code) => {
        events.push(`exit:${code}`);
      },
    });

    const p1 = manager.shutdown('window-all-closed', 0);
    const p2 = manager.shutdown('before-quit', 0);
    const p3 = manager.shutdown('signal:SIGINT', 1);

    expect(manager.isShuttingDown).toBe(true);
    expect(manager.hasCompleted).toBe(false);

    await vi.waitFor(() => {
      expect(events).toContain('terminals-disposing');
    });
    releaseTerminals();
    await Promise.all([p1, p2, p3]);

    expect(manager.hasCompleted).toBe(true);
    expect(events).toEqual([
      'watchers-stopped',
      'terminals-disposing',
      'terminals-disposed',
      'extra-cleaned',
      'exit:0',
    ]);
  });

  it('still completes exitApp cleanly if watcher or terminal cleanup throws', async () => {
    const exitSpy = vi.fn();
    const manager = new ShutdownManager({
      stopWatchers: () => {
        throw new Error('watcher boom');
      },
      disposeTerminalsAsync: async () => {
        throw new Error('pty boom');
      },
      exitApp: exitSpy,
    });

    await manager.shutdown('signal:SIGTERM', 0);
    expect(manager.hasCompleted).toBe(true);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });
});
