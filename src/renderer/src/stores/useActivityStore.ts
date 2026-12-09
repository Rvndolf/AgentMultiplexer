import { create } from 'zustand';
import type {
  AgentActivityEntry,
  AgentEnvironmentSlot,
  ProviderId,
  TerminalSession,
  UnsubscribeFn,
} from '@shared/types';
import { desktopClient } from '../services/desktopClient';
import { useTerminalStore } from './useTerminalStore';

interface ActivityStoreState {
  entries: AgentActivityEntry[];
  environmentsByProject: Record<string, AgentEnvironmentSlot[]>;
  isOverlayExpanded: boolean;
  isLoadingEnvironments: boolean;

  setOverlayExpanded: (expanded: boolean) => void;
  toggleOverlayExpanded: () => void;
  initActivityBridge: () => UnsubscribeFn;
  ensureProjectEnvironments: (projectId: string) => Promise<void>;
  refreshProjectEnvironments: (projectId: string) => Promise<void>;
  launchProviderLogin: (projectId: string, providerId: ProviderId) => Promise<TerminalSession | null>;
  loadActivityForProject: (projectId: string) => Promise<void>;
}

export const useActivityStore = create<ActivityStoreState>((set) => ({
  entries: [],
  environmentsByProject: {},
  isOverlayExpanded: false,
  isLoadingEnvironments: false,

  setOverlayExpanded: (expanded) => set({ isOverlayExpanded: expanded }),

  toggleOverlayExpanded: () =>
    set((state) => ({ isOverlayExpanded: !state.isOverlayExpanded })),

  initActivityBridge: () => {
    const unsubEnv = desktopClient.environments.onUpdated((slot) => {
      set((state) => {
        const list = state.environmentsByProject[slot.projectId] ?? [];
        const exists = list.some((item) => item.id === slot.id);
        const nextList = exists
          ? list.map((item) => (item.id === slot.id ? slot : item))
          : [...list, slot];
        return {
          environmentsByProject: {
            ...state.environmentsByProject,
            [slot.projectId]: nextList,
          },
        };
      });
    });

    const unsubActivity = desktopClient.activity.onUpdated((entries) => {
      set({ entries });
    });

    return () => {
      unsubEnv();
      unsubActivity();
    };
  },

  ensureProjectEnvironments: async (projectId) => {
    set({ isLoadingEnvironments: true });
    try {
      const [slots, entries] = await Promise.all([
        desktopClient.environments.ensureProject(projectId),
        desktopClient.activity.list(projectId),
      ]);
      set((state) => ({
        environmentsByProject: {
          ...state.environmentsByProject,
          [projectId]: slots,
        },
        entries: [
          ...state.entries.filter((e) => e.projectId !== projectId),
          ...entries,
        ],
        isLoadingEnvironments: false,
      }));
    } catch {
      set({ isLoadingEnvironments: false });
    }
  },

  refreshProjectEnvironments: async (projectId) => {
    set({ isLoadingEnvironments: true });
    try {
      const [slots, entries] = await Promise.all([
        desktopClient.environments.refreshProject(projectId),
        desktopClient.activity.list(projectId),
      ]);
      set((state) => ({
        environmentsByProject: {
          ...state.environmentsByProject,
          [projectId]: slots,
        },
        entries: [
          ...state.entries.filter((e) => e.projectId !== projectId),
          ...entries,
        ],
        isLoadingEnvironments: false,
      }));
    } catch {
      set({ isLoadingEnvironments: false });
    }
  },

  launchProviderLogin: async (projectId, providerId) => {
    try {
      const session = await desktopClient.environments.launchLogin(projectId, providerId);
      useTerminalStore.getState().registerLaunchedSession(session);
      return session;
    } catch {
      return null;
    }
  },

  loadActivityForProject: async (projectId) => {
    try {
      const [slots, entries] = await Promise.all([
        desktopClient.environments.list(projectId),
        desktopClient.activity.list(projectId),
      ]);
      set((state) => ({
        environmentsByProject: {
          ...state.environmentsByProject,
          [projectId]: slots,
        },
        entries: [
          ...state.entries.filter((e) => e.projectId !== projectId),
          ...entries,
        ],
      }));
    } catch {
      // Non-fatal in isolated views.
    }
  },
}));
