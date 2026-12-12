import type { CoordinatorPreferences } from './coordinator';
import type { OrchestrationPreferences } from './orchestration';

export interface TerminalPreferences {
  defaultShell: string;
  fontSize: number;
  fontFamily: string;
  scrollbackLines: number;
  cursorBlink: boolean;
}

export interface PlaywrightMcpConfig {
  enabled: boolean;
  command: string;
  args: string[];
  requireExplicitTaskPermission: boolean;
  headless: boolean;
}

export interface McpConnectionStatus {
  configured: boolean;
  available: boolean;
  checkedAt: string;
  version?: string;
  errorMessage?: string;
}

export interface AppPreferences {
  theme: 'dark';
  defaultWorkingDirectory: string;
  terminal: TerminalPreferences;
  antigravityCliPath: string;
  playwrightMcp: PlaywrightMcpConfig;
  sidebarCollapsed?: boolean;
  coordinator?: CoordinatorPreferences;
  orchestration?: OrchestrationPreferences;
  updatedAt: string;
}

export type AppPreferencesPatch = Partial<{
  defaultWorkingDirectory: string;
  terminal: Partial<TerminalPreferences>;
  antigravityCliPath: string;
  playwrightMcp: Partial<PlaywrightMcpConfig>;
  sidebarCollapsed: boolean;
  coordinator: CoordinatorPreferences;
  orchestration: OrchestrationPreferences;
}>;

/**
 * Persistence abstraction so JSON file storage in MVP can later be swapped
 * for SQLite without changing domain services.
 */
export interface StorageRepository<T> {
  load(): Promise<T>;
  save(data: T): Promise<void>;
}
