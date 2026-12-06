import { create } from 'zustand';
import type {
  AccountProfile,
  ConversationRecord,
  CreateAccountProfileInput,
  DetectedShellOption,
  DiscoveredNativeConversation,
  LaunchProviderTerminalRequest,
  ProviderId,
  ProviderInfo,
  ResumeConversationRequest,
  TerminalSession,
} from '@shared/types';
import { desktopClient } from '../services/desktopClient';
import { useTerminalStore } from './useTerminalStore';

interface AgentStoreState {
  providers: ProviderInfo[];
  shells: DetectedShellOption[];
  accounts: AccountProfile[];
  conversations: ConversationRecord[];
  discoveredByProvider: Record<string, DiscoveredNativeConversation[]>;
  isLoading: boolean;
  error: string | null;

  clearError: () => void;
  initializeAgentWorkspace: () => Promise<void>;
  detectProviders: () => Promise<void>;
  loadAccounts: () => Promise<void>;
  addAccount: (input: CreateAccountProfileInput) => Promise<AccountProfile | null>;
  removeAccount: (accountId: string) => Promise<void>;
  checkAccountStatus: (accountId: string) => Promise<void>;
  launchAccountLogin: (accountId: string) => Promise<TerminalSession | null>;
  launchProviderTerminal: (request: LaunchProviderTerminalRequest) => Promise<TerminalSession | null>;
  loadConversations: () => Promise<void>;
  discoverConversations: (
    providerId: ProviderId,
    workingDirectory?: string,
    accountProfileId?: string | null,
  ) => Promise<void>;
  resumeConversation: (request: ResumeConversationRequest) => Promise<TerminalSession | null>;
}

export const useAgentStore = create<AgentStoreState>((set, get) => ({
  providers: [],
  shells: [],
  accounts: [],
  conversations: [],
  discoveredByProvider: {},
  isLoading: false,
  error: null,

  clearError: () => set({ error: null }),

  initializeAgentWorkspace: async () => {
    set({ isLoading: true, error: null });
    try {
      const [providers, shells, accounts, conversations] = await Promise.all([
        desktopClient.providers.detectAll(),
        desktopClient.detectShells(),
        desktopClient.accounts.list(),
        desktopClient.conversations.list(),
      ]);
      set({ providers, shells, accounts, conversations, isLoading: false });
    } catch (error) {
      set({
        isLoading: false,
        error: error instanceof Error ? error.message : 'Failed to initialize providers and accounts.',
      });
    }
  },

  detectProviders: async () => {
    try {
      const providers = await desktopClient.providers.detectAll();
      set({ providers });
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to detect providers.',
      });
    }
  },

  loadAccounts: async () => {
    try {
      const accounts = await desktopClient.accounts.list();
      set({ accounts });
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to load accounts.',
      });
    }
  },

  addAccount: async (input) => {
    set({ error: null });
    try {
      const added = await desktopClient.accounts.add(input);
      set((state) => ({ accounts: [...state.accounts, added] }));
      return added;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to add account profile.',
      });
      return null;
    }
  },

  removeAccount: async (accountId) => {
    try {
      await desktopClient.accounts.remove(accountId);
      set((state) => ({
        accounts: state.accounts.filter((item) => item.id !== accountId),
      }));
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to remove account profile.',
      });
    }
  },

  checkAccountStatus: async (accountId) => {
    try {
      const updated = await desktopClient.accounts.checkStatus(accountId);
      set((state) => ({
        accounts: state.accounts.map((item) => (item.id === accountId ? updated : item)),
      }));
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to check account status.',
      });
    }
  },

  launchAccountLogin: async (accountId) => {
    set({ error: null });
    try {
      const terminal = await desktopClient.accounts.launchLogin(accountId);
      useTerminalStore.getState().registerLaunchedSession(terminal);
      return terminal;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to start provider login terminal.',
      });
      return null;
    }
  },

  launchProviderTerminal: async (request) => {
    set({ error: null });
    try {
      const terminal = await desktopClient.providers.launchTerminal(request);
      useTerminalStore.getState().registerLaunchedSession(terminal);
      await get().loadConversations();
      return terminal;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to launch provider CLI terminal.',
      });
      return null;
    }
  },

  loadConversations: async () => {
    try {
      const conversations = await desktopClient.conversations.list();
      set({ conversations });
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to load conversations.',
      });
    }
  },

  discoverConversations: async (providerId, workingDirectory, accountProfileId) => {
    try {
      const discovered = await desktopClient.conversations.discover({
        providerId,
        workingDirectory,
        accountProfileId,
      });
      set((state) => ({
        discoveredByProvider: {
          ...state.discoveredByProvider,
          [providerId]: discovered,
        },
      }));
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to discover native conversations.',
      });
    }
  },

  resumeConversation: async (request) => {
    set({ error: null });
    try {
      const { terminal } = await desktopClient.conversations.resume(request);
      useTerminalStore.getState().registerLaunchedSession(terminal);
      await get().loadConversations();
      return terminal;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to resume conversation.',
      });
      return null;
    }
  },
}));
