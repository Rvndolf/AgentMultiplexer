import type { AgentMultiplexerApi } from '@shared/types';

declare global {
  interface Window {
    agentMultiplexer?: AgentMultiplexerApi;
  }
}

export {};
