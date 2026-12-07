import type { ProviderId } from './agent';

export type AgentEnvironmentStatus =
  | 'initializing'
  | 'ready'
  | 'unavailable'
  | 'unauthenticated'
  | 'running'
  | 'error'
  | 'stopped';

export interface AgentEnvironmentSlot {
  id: string;
  projectId: string;
  providerId: ProviderId;
  displayName: string;
  defaultRoleLabel: string;
  workingDirectory: string;
  terminalId: string | null;
  installed: boolean;
  executablePath: string | null;
  status: AgentEnvironmentStatus;
  detail: string | null;
  updatedAt: string;
}
