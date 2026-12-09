import { describe, expect, it } from 'vitest';
import type { AgentActivityEntry, AgentEnvironmentSlot } from '@shared/types';
import { AgentActivityService } from '@main/services/activity/agentActivityService';

describe('Phase 3C.1 AgentActivityService', () => {
  it('derives real activity entries from environment slots, keeps idle CLIs out of working state, and transitions on terminal exit', () => {
    const broadcasts: AgentActivityEntry[][] = [];
    const service = new AgentActivityService((entries) => {
      broadcasts.push(entries);
    }, 0);

    const slot: AgentEnvironmentSlot = {
      id: 'p1::codex',
      projectId: 'p1',
      providerId: 'codex',
      displayName: 'Codex CLI',
      defaultRoleLabel: 'Researcher',
      workingDirectory: '/repo',
      terminalId: 'term-codex',
      version: '0.174.0',
      executablePath: '/opt/homebrew/bin/codex',
      installState: 'installed',
      authState: 'authenticated',
      authMethod: 'chatgpt',
      authCheckedAt: '2026-12-07T00:00:00.000Z',
      terminalState: 'cli_running',
      executionState: 'idle',
      modelVerificationState: 'unverified',
      diagnosticWarning: null,
      detail: 'Logged in using ChatGPT',
      updatedAt: '2026-12-07T00:00:00.000Z',
    };

    service.syncFromEnvironmentSlot(slot);
    expect(service.list('p1')).toHaveLength(1);
    expect(service.list('p1')[0]).toMatchObject({
      providerId: 'codex',
      roleLabel: 'Researcher',
      status: 'waiting',
      taskSummary: 'CLI idle at prompt (Researcher)',
      detail: 'Authenticated (ChatGPT) · Model unverified',
    });

    service.recordActivity({
      projectId: 'p1',
      providerId: 'codex',
      displayName: 'Codex CLI',
      roleLabel: 'Researcher',
      taskSummary: 'Researching API schema',
      status: 'working',
      terminalId: 'term-codex',
    });
    expect(service.list('p1')[0]?.status).toBe('working');

    service.handleTerminalExit('term-codex', 0);
    expect(service.list('p1')[0]?.status).toBe('completed');

    service.recordActivity({
      projectId: 'p1',
      providerId: 'antigravity',
      displayName: 'Antigravity',
      roleLabel: 'Builder',
      taskSummary: 'Implementing module',
      status: 'working',
      terminalId: 'term-agy',
    });
    service.handleTerminalExit('term-agy', 1);
    expect(service.list('p1').find((e) => e.providerId === 'antigravity')?.status).toBe('error');

    expect(broadcasts.length).toBeGreaterThanOrEqual(4);
    service.clearProject('p1');
    expect(service.list('p1')).toHaveLength(0);
    service.dispose();
  });
});
