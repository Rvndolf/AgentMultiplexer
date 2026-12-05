import { create } from 'zustand';
import type { CreateTerminalRequest, TerminalSession, UnsubscribeFn } from '@shared/types';
import { desktopClient } from '../services/desktopClient';

type OutputListener = (data: string) => void;

const outputListeners = new Map<string, OutputListener>();
const pendingOutputBuffers = new Map<string, string[]>();

/**
 * Registers an xterm.js write sink for a terminalId and immediately flushes
 * any output chunks that arrived before the viewport mounted.
 */
export function registerTerminalOutputSink(
  terminalId: string,
  listener: OutputListener,
): () => void {
  outputListeners.set(terminalId, listener);

  const buffered = pendingOutputBuffers.get(terminalId);
  if (buffered && buffered.length > 0) {
    pendingOutputBuffers.delete(terminalId);
    for (const chunk of buffered) {
      listener(chunk);
    }
  }

  return () => {
    if (outputListeners.get(terminalId) === listener) {
      outputListeners.delete(terminalId);
    }
  };
}

function dispatchTerminalOutput(terminalId: string, data: string): void {
  const listener = outputListeners.get(terminalId);
  if (listener) {
    listener(data);
    return;
  }

  const queue = pendingOutputBuffers.get(terminalId) ?? [];
  queue.push(data);
  if (queue.length > 500) {
    queue.shift();
  }
  pendingOutputBuffers.set(terminalId, queue);
}

interface TerminalStoreState {
  sessions: TerminalSession[];
  activeTerminalId: string | null;
  isCreating: boolean;
  error: string | null;
  clearNonceById: Record<string, number>;

  clearError: () => void;
  selectTerminal: (terminalId: string) => void;
  loadSessions: () => Promise<void>;
  initEventBridge: () => UnsubscribeFn;
  createTerminal: (request?: CreateTerminalRequest) => Promise<TerminalSession | null>;
  renameTerminal: (terminalId: string, title: string) => Promise<boolean>;
  clearTerminal: (terminalId: string) => void;
  closeTerminal: (terminalId: string) => Promise<void>;
}

export const useTerminalStore = create<TerminalStoreState>((set, get) => ({
  sessions: [],
  activeTerminalId: null,
  isCreating: false,
  error: null,
  clearNonceById: {},

  clearError: () => set({ error: null }),

  selectTerminal: (terminalId) => set({ activeTerminalId: terminalId }),

  loadSessions: async () => {
    try {
      const sessions = await desktopClient.terminals.list();
      set((state) => ({
        sessions,
        activeTerminalId:
          state.activeTerminalId && sessions.some((item) => item.id === state.activeTerminalId)
            ? state.activeTerminalId
            : (sessions[0]?.id ?? null),
      }));
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to load terminal sessions.',
      });
    }
  },

  initEventBridge: () => {
    const unsubData = desktopClient.terminals.onData(({ terminalId, data }) => {
      dispatchTerminalOutput(terminalId, data);
    });

    const unsubStatus = desktopClient.terminals.onStatus(({ terminalId, status, pid, lastActiveAt }) => {
      set((state) => ({
        sessions: state.sessions.map((item) =>
          item.id === terminalId
            ? { ...item, status, pid, lastActiveAt }
            : item,
        ),
      }));
    });

    const unsubExit = desktopClient.terminals.onExit(({ terminalId, exitCode, signal }) => {
      set((state) => ({
        sessions: state.sessions.map((item) =>
          item.id === terminalId
            ? {
                ...item,
                pid: null,
                exitCode,
                exitSignal: signal ?? null,
                status: signal ? 'errored' : 'exited',
              }
            : item,
        ),
      }));
    });

    return () => {
      unsubData();
      unsubStatus();
      unsubExit();
    };
  },

  createTerminal: async (request = {}) => {
    set({ isCreating: true, error: null });
    try {
      const created = await desktopClient.terminals.create(request);
      set((state) => ({
        sessions: [...state.sessions, created],
        activeTerminalId: created.id,
        isCreating: false,
      }));
      return created;
    } catch (error) {
      set({
        isCreating: false,
        error: error instanceof Error ? error.message : 'Failed to launch terminal.',
      });
      return null;
    }
  },

  renameTerminal: async (terminalId, title) => {
    try {
      const updated = await desktopClient.terminals.rename(terminalId, title);
      set((state) => ({
        sessions: state.sessions.map((item) => (item.id === terminalId ? updated : item)),
      }));
      return true;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to rename terminal.',
      });
      return false;
    }
  },

  clearTerminal: (terminalId) => {
    set((state) => ({
      clearNonceById: {
        ...state.clearNonceById,
        [terminalId]: (state.clearNonceById[terminalId] ?? 0) + 1,
      },
    }));
  },

  closeTerminal: async (terminalId) => {
    try {
      await desktopClient.terminals.kill(terminalId);
      pendingOutputBuffers.delete(terminalId);
      outputListeners.delete(terminalId);

      const { sessions, activeTerminalId } = get();
      const index = sessions.findIndex((item) => item.id === terminalId);
      const remaining = sessions.filter((item) => item.id !== terminalId);

      let nextActiveId = activeTerminalId;
      if (activeTerminalId === terminalId) {
        const fallback = remaining[index] ?? remaining[index - 1] ?? remaining[0] ?? null;
        nextActiveId = fallback ? fallback.id : null;
      }

      set({
        sessions: remaining,
        activeTerminalId: nextActiveId,
      });
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to close terminal.',
      });
    }
  },
}));
