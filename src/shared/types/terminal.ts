/**
 * Lifecycle state of an underlying pseudoterminal (node-pty) OS process.
 * Kept strictly separate from agent execution state and task completion state.
 */
export type TerminalProcessStatus =
  | 'starting'
  | 'running'
  | 'exited'
  | 'errored';

export interface TerminalSession {
  id: string;
  title: string;
  cwd: string;
  shell: string;
  pid: number | null;
  cols: number;
  rows: number;
  status: TerminalProcessStatus;
  exitCode: number | null;
  exitSignal: number | null;
  projectId: string | null;
  createdAt: string;
  lastActiveAt: string;
}

export interface CreateTerminalRequest {
  title?: string;
  cwd?: string;
  shell?: string;
  cols?: number;
  rows?: number;
  projectId?: string | null;
}

export interface RenameTerminalRequest {
  terminalId: string;
  title: string;
}

export interface WriteTerminalRequest {
  terminalId: string;
  data: string;
}

export interface ResizeTerminalRequest {
  terminalId: string;
  cols: number;
  rows: number;
}

export interface TerminalDataEvent {
  terminalId: string;
  data: string;
}

export interface TerminalExitEvent {
  terminalId: string;
  exitCode: number;
  signal?: number;
}

export interface TerminalStatusEvent {
  terminalId: string;
  status: TerminalProcessStatus;
  pid: number | null;
  lastActiveAt: string;
}
