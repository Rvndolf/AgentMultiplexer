/**
 * Standardized IPC response envelope so errors cross the preload boundary safely
 * without leaking raw stack traces or internal system details.
 */
export type IpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: IpcError };

export interface IpcError {
  code: string;
  message: string;
  details?: string;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: NodeJS.Platform;
  arch: string;
  electronVersion: string;
  nodeVersion: string;
}

export interface ResourceUsageSnapshot {
  cpuPercent: number | null;
  memoryRssBytes: number;
  activePtyCount: number;
  runningAgentCount: number;
  capturedAt: string;
}
