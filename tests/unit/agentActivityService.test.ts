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

  it('keeps running OpenCode CLI with unverified/no-integration auth or diagnostic probe failure in idle-at-prompt waiting state', () => {
    const service = new AgentActivityService(undefined, 0);

    service.syncFromEnvironmentSlot({
      id: 'p1::opencode',
      projectId: 'p1',
      providerId: 'opencode',
      displayName: 'OpenCode',
      defaultRoleLabel: 'Review & Docs',
      workingDirectory: '/repo',
      terminalId: 'term-oc',
      version: '2.4.5',
      executablePath: '/opt/homebrew/bin/opencode',
      installState: 'installed',
      authState: 'unknown',
      authMethod: null,
      authCheckedAt: '2026-12-09T00:00:00.000Z',
      terminalState: 'cli_running',
      executionState: 'idle',
      modelVerificationState: 'unverified',
      readiness: {
        authRequirement: 'optional',
        launchEligible: true,
        thirdPartyIntegrations: 'none',
        builtInOrLocalModelsAvailable: true,
      },
      diagnosticWarning: null,
      detail: 'No third-party OpenCode integrations configured.',
      updatedAt: '2026-12-09T00:00:00.000Z',
    });

    expect(service.list('p1')[0]).toMatchObject({
      status: 'waiting',
      taskSummary: 'CLI idle at prompt (Review & Docs)',
      detail: 'No external integrations · Model unverified',
    });
    service.dispose();
  });
});
