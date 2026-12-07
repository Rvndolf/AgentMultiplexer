import { create } from 'zustand';
import type {
  AgentActivityEntry,
  AgentEnvironmentSlot,
  UnsubscribeFn,
} from '@shared/types';
import { desktopClient } from '../services/desktopClient';

interface ActivityStoreState {
  entries: AgentActivityEntry[];
  environmentsByProject: Record<string, AgentEnvironmentSlot[]>;
  isOverlayExpanded: boolean;
  isLoadingEnvironments: boolean;

  setOverlayExpanded: (expanded: boolean) => void;
  toggleOverlayExpanded: () => void;
  initActivityBridge: () => UnsubscribeFn;
  ensureProjectEnvironments: (projectId: string) => Promise<void>;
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
