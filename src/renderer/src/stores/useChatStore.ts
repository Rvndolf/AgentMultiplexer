import { create } from 'zustand';
import type { ChatThread, ProviderId } from '@shared/types';
import { desktopClient } from '../services/desktopClient';

const CHAT_HISTORY_COLLAPSED_KEY = 'agentmux.chatHistoryCollapsed';

function readInitialHistoryCollapsed(): boolean {
  try {
    const raw = window.localStorage.getItem(CHAT_HISTORY_COLLAPSED_KEY);
    if (raw === 'false') {
      return false;
    }
    if (raw === 'true') {
      return true;
    }
  } catch {
    // Ignore unavailable storage
  }
  return true;
}

interface ChatStoreState {
  threadsByProject: Record<string, ChatThread>;
  isHistoryCollapsed: boolean;
  isLoading: boolean;
  isSubmitting: boolean;
  error: string | null;

  clearError: () => void;
  setHistoryCollapsed: (collapsed: boolean) => void;
  toggleHistoryCollapsed: () => void;
  loadThread: (projectId: string) => Promise<void>;
  submitPrompt: (
    projectId: string,
    prompt: string,
    targetProviderId?: ProviderId | null,
  ) => Promise<boolean>;
  clearThread: (projectId: string) => Promise<void>;
}

export const useChatStore = create<ChatStoreState>((set) => ({
  threadsByProject: {},
  isHistoryCollapsed: readInitialHistoryCollapsed(),
  isLoading: false,
  isSubmitting: false,
  error: null,

  clearError: () => set({ error: null }),

  setHistoryCollapsed: (collapsed) => {
    set({ isHistoryCollapsed: collapsed });
    try {
      window.localStorage.setItem(CHAT_HISTORY_COLLAPSED_KEY, String(collapsed));
    } catch {
      // Ignore unavailable storage
    }
  },

  toggleHistoryCollapsed: () =>
    set((state) => {
      const next = !state.isHistoryCollapsed;
      try {
        window.localStorage.setItem(CHAT_HISTORY_COLLAPSED_KEY, String(next));
      } catch {
        // Ignore unavailable storage
      }
      return { isHistoryCollapsed: next };
    }),

  loadThread: async (projectId) => {
    set({ isLoading: true, error: null });
    try {
      const thread = await desktopClient.chat.getThread(projectId);
      set((state) => ({
        threadsByProject: {
          ...state.threadsByProject,
          [projectId]: thread,
        },
        isLoading: false,
      }));
    } catch (error) {
      set({
        isLoading: false,
        error: error instanceof Error ? error.message : 'Failed to load workspace chat history.',
      });
    }
  },

  submitPrompt: async (projectId, prompt, targetProviderId = null) => {
    const trimmed = prompt.trim();
    if (!trimmed) {
      return false;
    }

    set({ isSubmitting: true, error: null });
    try {
      const res = await desktopClient.chat.submitPrompt({
        projectId,
        prompt: trimmed,
        targetProviderId,
      });
      set((state) => ({
        threadsByProject: {
          ...state.threadsByProject,
          [projectId]: res.thread,
        },
        isSubmitting: false,
      }));
      return true;
    } catch (error) {
      set({
        isSubmitting: false,
        error: error instanceof Error ? error.message : 'Failed to submit prompt.',
      });
      return false;
    }
  },

  clearThread: async (projectId) => {
    set({ error: null });
    try {
      const cleared = await desktopClient.chat.clearThread(projectId);
      set((state) => ({
        threadsByProject: {
          ...state.threadsByProject,
          [projectId]: cleared,
        },
      }));
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to clear chat thread.',
      });
    }
  },
}));
