import type {
  AgentActivityEntry,
  AgentActivityState,
  AgentEnvironmentSlot,
  ProviderId,
} from '@shared/types';
import { AppLogger } from '../logging/logger';

function mapSlotStatusToActivity(
  slot: AgentEnvironmentSlot,
): { status: AgentActivityState; summary: string; detail: string | null } {
  if (slot.installState === 'checking') {
    return {
      status: 'waiting',
      summary: `Checking ${slot.displayName} environment`,
      detail: null,
    };
  }
  if (slot.installState === 'missing') {
    return {
      status: 'error',
      summary: `${slot.displayName} CLI not installed`,
      detail: 'Install CLI to enable this workspace role',
    };
  }
  if (slot.installState === 'probe_error') {
    return {
      status: 'error',
      summary: `${slot.displayName} CLI check error`,
      detail: slot.detail,
    };
  }
  if (slot.executionState === 'executing_task') {
    return {
      status: 'working',
      summary: `${slot.displayName} executing task`,
      detail: slot.detail,
    };
  }
  if (slot.terminalState === 'error') {
    return {
      status: 'error',
      summary: slot.detail ?? `${slot.displayName} CLI error`,
      detail: slot.diagnosticWarning ?? null,
    };
  }
  if (slot.terminalState === 'exited') {
    return {
      status: 'completed',
      summary: `${slot.displayName} CLI session exited`,
      detail: slot.diagnosticWarning ?? null,
    };
  }
  if (slot.terminalState === 'starting') {
    return {
      status: 'waiting',
      summary: `Starting ${slot.displayName} CLI`,
      detail: null,
    };
  }
  if (slot.terminalState === 'cli_running' || slot.terminalState === 'shell_running') {
    const authTag =
      slot.authState === 'authenticated'
        ? slot.authMethod === 'chatgpt'
          ? 'Authenticated (ChatGPT)'
          : slot.authMethod === 'api_key'
            ? 'Authenticated (API key)'
            : 'Authenticated'
        : slot.authState === 'check_failed'
          ? 'Auth check failed'
          : slot.authState === 'check_unavailable'
            ? 'Auth check unavailable'
            : slot.readiness?.thirdPartyIntegrations === 'none'
              ? 'No external integrations'
              : 'Auth unverified';
    return {
      status: 'waiting',
      summary: `CLI idle at prompt (${slot.defaultRoleLabel})`,
      detail: `${authTag} · Model unverified`,
    };
  }
  if (slot.authState === 'unauthenticated') {
    return {
      status: 'waiting',
      summary: `${slot.displayName} authentication required`,
      detail: slot.detail,
    };
  }
  if (slot.authState === 'check_failed') {
    return {
      status: 'error',
      summary: `${slot.displayName} auth check failed`,
      detail: slot.detail,
    };
  }
  return {
    status: 'waiting',
    summary: `Installed (${slot.defaultRoleLabel}) · terminal not started`,
    detail: slot.diagnosticWarning ?? slot.detail,
  };
}

/**
 * Aggregates real environment and agent execution states into compact activity
 * entries broadcast to the workspace upper-right AgentActivityOverlay.
 * Never fabricates or simulates hardcoded work statuses.
 */
export class AgentActivityService {
  private readonly logger = new AppLogger('agent:activity');
  private readonly entries = new Map<string, AgentActivityEntry>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onUpdated?: (entries: AgentActivityEntry[]) => void,
    private readonly throttleMs = 80,
  ) {}

  private entryKey(projectId: string, providerId: ProviderId): string {
    return `${projectId}::${providerId}`;
  }

  list(projectId?: string): AgentActivityEntry[] {
    const all = Array.from(this.entries.values());
    const filtered = projectId ? all.filter((e) => e.projectId === projectId) : all;
    return filtered
      .map((e) => ({ ...e }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  syncFromEnvironmentSlot(slot: AgentEnvironmentSlot): void {
    const key = this.entryKey(slot.projectId, slot.providerId);
    const mapped = mapSlotStatusToActivity(slot);
    const next: AgentActivityEntry = {
      id: key,
      projectId: slot.projectId,
      providerId: slot.providerId,
      displayName: slot.displayName,
      roleLabel: slot.defaultRoleLabel,
      taskSummary: mapped.summary,
      status: mapped.status,
      detail: mapped.detail,
      terminalId: slot.terminalId,
      updatedAt: slot.updatedAt,
    };
    this.entries.set(key, next);
    this.scheduleBroadcast();
  }

  recordActivity(params: {
    projectId: string;
    providerId: ProviderId;
    displayName: string;
    roleLabel: string;
    taskSummary: string;
    status: AgentActivityState;
    detail?: string | null;
    terminalId?: string | null;
    sourceKey?: string;
  }): AgentActivityEntry {
    const key = params.sourceKey ?? this.entryKey(params.projectId, params.providerId);
    const existing = this.entries.get(key);
    const entry: AgentActivityEntry = {
      id: key,
      projectId: params.projectId,
      providerId: params.providerId,
      displayName: params.displayName,
      roleLabel: params.roleLabel,
      taskSummary: params.taskSummary,
      status: params.status,
      detail: params.detail ?? null,
      terminalId: params.terminalId ?? existing?.terminalId ?? null,
      updatedAt: new Date().toISOString(),
    };
    this.entries.set(key, entry);
    this.logger.info('Updated agent activity', {
      projectId: entry.projectId,
      providerId: entry.providerId,
      status: entry.status,
    });
    this.scheduleBroadcast();
    return { ...entry };
  }

  handleTerminalExit(terminalId: string, exitCode: number): void {
    let changed = false;
    for (const [key, entry] of this.entries.entries()) {
      if (entry.terminalId !== terminalId) {
        continue;
      }
      if (entry.status === 'working' || entry.status === 'waiting') {
        this.entries.set(key, {
          ...entry,
          status: exitCode === 0 ? 'completed' : 'error',
          taskSummary:
            exitCode === 0
              ? `${entry.displayName} session completed`
              : `${entry.displayName} exited with code ${exitCode}`,
          updatedAt: new Date().toISOString(),
        });
        changed = true;
      }
    }
    if (changed) {
      this.scheduleBroadcast();
    }
  }

  removeActivity(sourceKey: string): void {
    if (this.entries.delete(sourceKey)) {
      this.scheduleBroadcast();
    }
  }

  clearProject(projectId: string): void {
    let changed = false;
    for (const [key, entry] of this.entries.entries()) {
      if (entry.projectId === projectId) {
        this.entries.delete(key);
        changed = true;
      }
    }
    if (changed) {
      this.scheduleBroadcast();
    }
  }

  dispose(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.entries.clear();
  }

  private scheduleBroadcast(): void {
    if (!this.onUpdated) {
      return;
    }
    if (this.throttleMs <= 0) {
      this.onUpdated(this.list());
      return;
    }
    if (this.flushTimer) {
      return;
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.onUpdated?.(this.list());
    }, this.throttleMs);
  }
}
