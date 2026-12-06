import { create } from 'zustand';
import type {
  CreateTerminalRequest,
  TerminalLayoutMode,
  TerminalProviderCategory,
  TerminalSession,
  UnsubscribeFn,
} from '@shared/types';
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

export type ProviderFilter = 'all' | TerminalProviderCategory;

interface TerminalStoreState {
  sessions: TerminalSession[];
  activeTerminalId: string | null;
  providerFilter: ProviderFilter;
  layoutMode: TerminalLayoutMode;
  previousLayoutMode: TerminalLayoutMode;
  panelOrder: string[];
  minimizedIds: string[];
  maximizedId: string | null;
  panelWeights: Record<string, number>;
  isCreating: boolean;
  error: string | null;
  clearNonceById: Record<string, number>;

  clearError: () => void;
  selectTerminal: (terminalId: string) => void;
  setProviderFilter: (filter: ProviderFilter) => void;
  setLayoutMode: (mode: TerminalLayoutMode) => void;
  minimizeTerminal: (terminalId: string) => void;
  restoreTerminal: (terminalId: string) => void;
  toggleMaximizeTerminal: (terminalId: string) => void;
  movePanel: (terminalId: string, direction: 'left' | 'right') => void;
  adjustPanelWeight: (terminalId: string, delta: number) => void;
  registerLaunchedSession: (session: TerminalSession) => void;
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
  providerFilter: 'all',
  layoutMode: 'two-column',
  previousLayoutMode: 'two-column',
  panelOrder: [],
  minimizedIds: [],
  maximizedId: null,
  panelWeights: {},
  isCreating: false,
  error: null,
  clearNonceById: {},

  clearError: () => set({ error: null }),

  selectTerminal: (terminalId) =>
    set((state) => ({
      activeTerminalId: terminalId,
      minimizedIds: state.minimizedIds.filter((id) => id !== terminalId),
    })),

  setProviderFilter: (filter) => set({ providerFilter: filter }),

  setLayoutMode: (mode) =>
    set((state) => ({
      layoutMode: mode,
      previousLayoutMode: state.layoutMode,
      maximizedId: null,
    })),

  minimizeTerminal: (terminalId) =>
    set((state) => {
      const nextMinimized = state.minimizedIds.includes(terminalId)
        ? state.minimizedIds
        : [...state.minimizedIds, terminalId];
      const nextMaximized = state.maximizedId === terminalId ? null : state.maximizedId;
      const visibleRemaining = state.sessions.filter(
        (s) => !nextMinimized.includes(s.id),
      );
      const nextActive =
        state.activeTerminalId === terminalId
          ? (visibleRemaining[0]?.id ?? null)
          : state.activeTerminalId;
      return {
        minimizedIds: nextMinimized,
        maximizedId: nextMaximized,
        activeTerminalId: nextActive,
      };
    }),

  restoreTerminal: (terminalId) =>
    set((state) => ({
      minimizedIds: state.minimizedIds.filter((id) => id !== terminalId),
      activeTerminalId: terminalId,
    })),

  toggleMaximizeTerminal: (terminalId) =>
    set((state) => {
      if (state.maximizedId === terminalId) {
        return {
          maximizedId: null,
          layoutMode: state.previousLayoutMode,
        };
      }
      return {
        previousLayoutMode: state.layoutMode,
        maximizedId: terminalId,
        activeTerminalId: terminalId,
        minimizedIds: state.minimizedIds.filter((id) => id !== terminalId),
      };
    }),

  movePanel: (terminalId, direction) =>
    set((state) => {
      const order = [...state.panelOrder];
      const index = order.indexOf(terminalId);
      if (index === -1) {
        return state;
      }
      const targetIndex = direction === 'left' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= order.length) {
        return state;
      }
      const currentItem = order[index]!;
      const swapItem = order[targetIndex]!;
      order[index] = swapItem;
      order[targetIndex] = currentItem;
      return { panelOrder: order };
    }),

  adjustPanelWeight: (terminalId, delta) =>
    set((state) => {
      const current = state.panelWeights[terminalId] ?? 1;
      const next = Math.max(0.5, Math.min(3, Number((current + delta).toFixed(2))));
      return {
        panelWeights: {
          ...state.panelWeights,
          [terminalId]: next,
        },
      };
    }),

  registerLaunchedSession: (session) =>
    set((state) => {
      const exists = state.sessions.some((item) => item.id === session.id);
      return {
        sessions: exists
          ? state.sessions.map((item) => (item.id === session.id ? session : item))
          : [...state.sessions, session],
        panelOrder: state.panelOrder.includes(session.id)
          ? state.panelOrder
          : [...state.panelOrder, session.id],
        minimizedIds: state.minimizedIds.filter((id) => id !== session.id),
        activeTerminalId: session.id,
      };
    }),

  loadSessions: async () => {
    try {
      const sessions = await desktopClient.terminals.list();
      set((state) => {
        const orderSet = new Set(state.panelOrder);
        const mergedOrder = [
          ...state.panelOrder.filter((id) => sessions.some((s) => s.id === id)),
          ...sessions.filter((s) => !orderSet.has(s.id)).map((s) => s.id),
        ];
        return {
          sessions,
          panelOrder: mergedOrder,
          activeTerminalId:
            state.activeTerminalId && sessions.some((item) => item.id === state.activeTerminalId)
              ? state.activeTerminalId
              : (sessions[0]?.id ?? null),
        };
      });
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
      get().registerLaunchedSession(created);
      set({ isCreating: false });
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

      const { sessions, activeTerminalId, panelOrder, minimizedIds, maximizedId, panelWeights } =
        get();
      const index = sessions.findIndex((item) => item.id === terminalId);
      const remaining = sessions.filter((item) => item.id !== terminalId);

      let nextActiveId = activeTerminalId;
      if (activeTerminalId === terminalId) {
        const fallback = remaining[index] ?? remaining[index - 1] ?? remaining[0] ?? null;
        nextActiveId = fallback ? fallback.id : null;
      }

      const nextWeights = { ...panelWeights };
      delete nextWeights[terminalId];

      set({
        sessions: remaining,
        activeTerminalId: nextActiveId,
        panelOrder: panelOrder.filter((id) => id !== terminalId),
        minimizedIds: minimizedIds.filter((id) => id !== terminalId),
        maximizedId: maximizedId === terminalId ? null : maximizedId,
        panelWeights: nextWeights,
      });
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to close terminal.',
      });
    }
  },
}));
