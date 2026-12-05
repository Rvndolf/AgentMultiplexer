import type { AgentDockApi } from '@shared/types';

declare global {
  interface Window {
    agentDock?: AgentDockApi;
  }
}

export {};
