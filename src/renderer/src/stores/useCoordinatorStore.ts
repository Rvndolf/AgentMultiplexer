import { create } from 'zustand';
import type {
  CoordinatorAvailability,
  CoordinatorProviderId,
  CoordinatorStatusSnapshot,
  CoordinatorUsageSummary,
  SetCoordinatorApiKeyRequest,
} from '@shared/types';
import { desktopClient } from '../services/desktopClient';

interface CoordinatorState {
  status: CoordinatorStatusSnapshot | null;
  usage: CoordinatorUsageSummary | null;
  testResult: CoordinatorAvailability | null;
  isLoadingStatus: boolean;
  isSavingKey: boolean;
  isRemovingKey: boolean;
  isTestingConnection: boolean;
  isLoadingUsage: boolean;
  isResettingUsage: boolean;
  error: string | null;
  notice: string | null;

  loadStatus: (providerId?: CoordinatorProviderId) => Promise<void>;
  loadUsage: (providerId?: CoordinatorProviderId) => Promise<void>;
  refreshAll: (providerId?: CoordinatorProviderId) => Promise<void>;
  saveApiKey: (request: SetCoordinatorApiKeyRequest) => Promise<boolean>;
  removeApiKey: (providerId?: CoordinatorProviderId) => Promise<boolean>;
  testConnection: (providerId?: CoordinatorProviderId) => Promise<CoordinatorAvailability | null>;
  resetUsage: (providerId?: CoordinatorProviderId) => Promise<boolean>;
  clearFeedback: () => void;
}

function isBridgeAvailable(): boolean {
  return typeof window !== 'undefined' && Boolean(window.agentMultiplexer?.coordinator);
}

/**
 * Renderer-safe coordinator status, connectivity, and usage store.
 * Never holds or persists raw API keys or credentials.
 */
export const useCoordinatorStore = create<CoordinatorState>((set, get) => ({
  status: null,
  usage: null,
  testResult: null,
  isLoadingStatus: false,
  isSavingKey: false,
  isRemovingKey: false,
  isTestingConnection: false,
  isLoadingUsage: false,
  isResettingUsage: false,
  error: null,
  notice: null,

  clearFeedback: () => set({ error: null, notice: null }),

  loadStatus: async (providerId) => {
    if (!isBridgeAvailable()) {
      set({ isLoadingStatus: false });
      return;
    }
    set({ isLoadingStatus: true, error: null });
    try {
      const status = await desktopClient.coordinator.getStatus(providerId);
      set({ status, isLoadingStatus: false });
    } catch (error) {
      set({
        isLoadingStatus: false,
        error: error instanceof Error ? error.message : 'Failed to load coordinator status.',
      });
    }
  },

  loadUsage: async (providerId) => {
    if (!isBridgeAvailable()) {
      set({ isLoadingUsage: false });
      return;
    }
    set({ isLoadingUsage: true });
    try {
      const usage = await desktopClient.coordinator.getUsageSummary(providerId);
      set({ usage, isLoadingUsage: false });
    } catch (error) {
      set({
        isLoadingUsage: false,
        error: error instanceof Error ? error.message : 'Failed to load coordinator usage.',
      });
    }
  },

  refreshAll: async (providerId) => {
    await Promise.all([get().loadStatus(providerId), get().loadUsage(providerId)]);
  },

  saveApiKey: async (request) => {
    if (!isBridgeAvailable()) {
      set({ error: 'Coordinator IPC bridge is unavailable.' });
      return false;
    }
    set({ isSavingKey: true, error: null, notice: null });
    try {
      const status = await desktopClient.coordinator.setApiKey({
        providerId: request.providerId,
        apiKey: request.apiKey,
        persistence: request.persistence,
      });
      set({
        status,
        testResult: null,
        isSavingKey: false,
        notice:
          request.persistence === 'encrypted_disk'
            ? 'API key encrypted and saved locally.'
            : 'API key stored in session memory only (clears on app restart).',
      });
      return true;
    } catch (error) {
      set({
        isSavingKey: false,
        error: error instanceof Error ? error.message : 'Failed to save API key.',
      });
      return false;
    }
  },

  removeApiKey: async (providerId) => {
    if (!isBridgeAvailable()) {
      set({ error: 'Coordinator IPC bridge is unavailable.' });
      return false;
    }
    set({ isRemovingKey: true, error: null, notice: null });
    try {
      const status = await desktopClient.coordinator.removeApiKey(providerId);
      set({
        status,
        testResult: null,
        isRemovingKey: false,
        notice: 'Saved coordinator API key removed.',
      });
      return true;
    } catch (error) {
      set({
        isRemovingKey: false,
        error: error instanceof Error ? error.message : 'Failed to remove API key.',
      });
      return false;
    }
  },

  testConnection: async (providerId) => {
    if (!isBridgeAvailable()) {
      set({ error: 'Coordinator IPC bridge is unavailable.' });
      return null;
    }
    set({ isTestingConnection: true, error: null, notice: null });
    try {
      const availability = await desktopClient.coordinator.testConnection(providerId);
      set({ testResult: availability, isTestingConnection: false });
      await Promise.all([get().loadStatus(providerId), get().loadUsage(providerId)]);
      return availability;
    } catch (error) {
      set({
        isTestingConnection: false,
        error: error instanceof Error ? error.message : 'Connection check failed.',
      });
      return null;
    }
  },

  resetUsage: async (providerId) => {
    if (!isBridgeAvailable()) {
      set({ error: 'Coordinator IPC bridge is unavailable.' });
      return false;
    }
    set({ isResettingUsage: true, error: null, notice: null });
    try {
      await desktopClient.coordinator.resetUsage();
      const usage = await desktopClient.coordinator.getUsageSummary(providerId);
      set({
        usage,
        isResettingUsage: false,
        notice: 'Coordinator usage counters reset.',
      });
      return true;
    } catch (error) {
      set({
        isResettingUsage: false,
        error: error instanceof Error ? error.message : 'Failed to reset usage.',
      });
      return false;
    }
  },
}));
