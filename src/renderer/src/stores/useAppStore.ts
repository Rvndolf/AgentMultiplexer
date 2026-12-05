import { create } from 'zustand';
import type { NavSection } from '@shared/constants/ipc';
import type { AppInfo, AppPreferences, AppPreferencesPatch } from '@shared/types';
import { desktopClient } from '../services/desktopClient';

interface AppState {
  activeSection: NavSection;
  appInfo: AppInfo | null;
  preferences: AppPreferences | null;
  isLoading: boolean;
  isSavingSettings: boolean;
  error: string | null;
  settingsSavedMessage: string | null;

  setActiveSection: (section: NavSection) => void;
  clearError: () => void;
  initialize: () => Promise<void>;
  updatePreferences: (patch: AppPreferencesPatch) => Promise<boolean>;
  browseDirectory: (defaultPath?: string) => Promise<string | null>;
}

export const useAppStore = create<AppState>((set) => ({
  activeSection: 'overview',
  appInfo: null,
  preferences: null,
  isLoading: false,
  isSavingSettings: false,
  error: null,
  settingsSavedMessage: null,

  setActiveSection: (section) =>
    set({ activeSection: section, settingsSavedMessage: null }),

  clearError: () => set({ error: null }),

  initialize: async () => {
    set({ isLoading: true, error: null });
    try {
      const [appInfo, preferences] = await Promise.all([
        desktopClient.getAppInfo(),
        desktopClient.getSettings(),
      ]);
      set({ appInfo, preferences, isLoading: false });
    } catch (error) {
      set({
        isLoading: false,
        error: error instanceof Error ? error.message : 'Failed to initialize desktop workspace.',
      });
    }
  },

  updatePreferences: async (patch) => {
    set({ isSavingSettings: true, error: null, settingsSavedMessage: null });
    try {
      const updated = await desktopClient.updateSettings(patch);
      set({
        preferences: updated,
        isSavingSettings: false,
        settingsSavedMessage: 'Preferences saved locally.',
      });
      return true;
    } catch (error) {
      set({
        isSavingSettings: false,
        error: error instanceof Error ? error.message : 'Failed to save preferences.',
      });
      return false;
    }
  },

  browseDirectory: async (defaultPath) => {
    try {
      return await desktopClient.selectDirectory(defaultPath);
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to open directory picker.',
      });
      return null;
    }
  },
}));
