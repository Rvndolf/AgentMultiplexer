import type { ProviderId } from './agent';

export type AgentActivityState = 'waiting' | 'working' | 'completed' | 'error';

export interface AgentActivityEntry {
  id: string;
  projectId: string;
  providerId: ProviderId;
  displayName: string;
  roleLabel: string;
  taskSummary: string;
  status: AgentActivityState;
  detail: string | null;
  terminalId: string | null;
  updatedAt: string;
}
