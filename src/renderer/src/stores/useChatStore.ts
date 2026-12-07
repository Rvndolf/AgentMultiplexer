import { create } from 'zustand';
import type { ChatThread, ProviderId } from '@shared/types';
import { desktopClient } from '../services/desktopClient';

interface ChatStoreState {
  threadsByProject: Record<string, ChatThread>;
  isLoading: boolean;
  isSubmitting: boolean;
  error: string | null;

  clearError: () => void;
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
  isLoading: false,
  isSubmitting: false,
  error: null,

  clearError: () => set({ error: null }),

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
