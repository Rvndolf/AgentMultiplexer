import { describe, expect, it } from 'vitest';
import { BUILT_IN_AGENT_ROLES } from '@main/services/orchestration/roleRegistry';
import {
  TaskRouter,
  type AgentRoutingCandidate,
} from '@main/services/orchestration/taskRouter';

function makeCandidates(): AgentRoutingCandidate[] {
  return [
    {
      providerId: 'antigravity',
      displayName: 'Antigravity',
      accountId: 'acc-agy',
      installed: true,
      authState: 'authenticated',
      launchEligible: true,
      capabilities: { supportsHeadlessJson: true, supportsInteractivePty: true },
      activeTaskCount: 0,
    },
    {
      providerId: 'codex',
      displayName: 'Codex CLI',
      accountId: 'acc-codex',
      installed: true,
      authState: 'authenticated',
      launchEligible: true,
      capabilities: { supportsHeadlessJson: true, supportsInteractivePty: true },
      activeTaskCount: 0,
    },
    {
      providerId: 'opencode',
      displayName: 'OpenCode',
      accountId: 'acc-oc',
      installed: true,
      authState: 'unknown',
      launchEligible: true,
      capabilities: { supportsHeadlessJson: true, supportsInteractivePty: true },
      activeTaskCount: 0,
    },
  ];
}

describe('TaskRouter', () => {
  it('routes deterministically by explicit plan hint, role preference, auth status, and active workload', () => {
    const router = new TaskRouter();
    const researcherRole = BUILT_IN_AGENT_ROLES.find((r) => r.id === 'researcher')!;
    const candidates = makeCandidates();

    // Codex is top preferred for researcher + authenticated
    const decision1 = router.routeTask(
      { id: 't1', roleId: 'researcher', assignedProviderId: null },
      researcherRole,
      candidates,
    );
    expect(decision1.routed).toBe(true);
    expect(decision1.providerId).toBe('codex');

    // When Codex is heavily loaded (activeTaskCount=3 -> -30), Antigravity wins deterministically
    const loadedCandidates = candidates.map((c) =>
      c.providerId === 'codex' ? { ...c, activeTaskCount: 3 } : c,
    );
    const decision2 = router.routeTask(
      { id: 't2', roleId: 'researcher', assignedProviderId: null },
      researcherRole,
      loadedCandidates,
    );
    expect(decision2.routed).toBe(true);
    expect(decision2.providerId).toBe('antigravity');
  });

  it('rejects unauthenticated, missing, or non-headless providers honestly', () => {
    const router = new TaskRouter();
    const developerRole = BUILT_IN_AGENT_ROLES.find((r) => r.id === 'developer')!;
    const unusable: AgentRoutingCandidate[] = [
      {
        providerId: 'antigravity',
        displayName: 'Antigravity',
        accountId: null,
        installed: false,
        authState: 'unknown',
        launchEligible: false,
        capabilities: { supportsHeadlessJson: true, supportsInteractivePty: true },
        activeTaskCount: 0,
      },
      {
        providerId: 'codex',
        displayName: 'Codex CLI',
        accountId: null,
        installed: true,
        authState: 'unauthenticated',
        launchEligible: false,
        capabilities: { supportsHeadlessJson: true, supportsInteractivePty: true },
        activeTaskCount: 0,
      },
      {
        providerId: 'opencode',
        displayName: 'OpenCode',
        accountId: null,
        installed: true,
        authState: 'authenticated',
        launchEligible: true,
        capabilities: { supportsHeadlessJson: false, supportsInteractivePty: true },
        activeTaskCount: 0,
      },
    ];

    const decision = router.routeTask(
      { id: 't1', roleId: 'developer', assignedProviderId: 'codex' },
      developerRole,
      unusable,
    );
    expect(decision.routed).toBe(false);
    expect(decision.providerId).toBeNull();
    expect(decision.considered.every((c) => !c.eligible)).toBe(true);
  });

  it('rejects providers whose headlessExecution.write is false for write-capable tasks', () => {
    const router = new TaskRouter();
    const developerRole = BUILT_IN_AGENT_ROLES.find((r) => r.id === 'developer')!;
    const candidates: AgentRoutingCandidate[] = [
      {
        providerId: 'antigravity',
        displayName: 'Antigravity',
        accountId: null,
        installed: true,
        authState: 'authenticated',
        launchEligible: true,
        capabilities: {
          supportsHeadlessJson: true,
          supportsInteractivePty: true,
          headlessExecution: { readOnly: true, write: false, accountIsolation: 'cli-default-only' },
        },
        activeTaskCount: 0,
      },
      {
        providerId: 'codex',
        displayName: 'Codex CLI',
        accountId: null,
        installed: true,
        authState: 'authenticated',
        launchEligible: true,
        capabilities: {
          supportsHeadlessJson: true,
          supportsInteractivePty: true,
          headlessExecution: { readOnly: true, write: true, accountIsolation: 'cli-default-only' },
        },
        activeTaskCount: 0,
      },
    ];

    const writeDecision = router.routeTask(
      { id: 'w1', roleId: 'developer', assignedProviderId: 'antigravity', writeAccessRequired: true },
      developerRole,
      candidates,
    );
    expect(writeDecision.routed).toBe(true);
    expect(writeDecision.providerId).toBe('codex');
    expect(
      writeDecision.considered.find((c) => c.providerId === 'antigravity')?.eligible,
    ).toBe(false);

    const readDecision = router.routeTask(
      { id: 'r1', roleId: 'developer', assignedProviderId: 'antigravity', writeAccessRequired: false },
      developerRole,
      candidates,
    );
    expect(readDecision.routed).toBe(true);
    expect(readDecision.providerId).toBe('antigravity');

    const noReadCandidates: AgentRoutingCandidate[] = [
      {
        providerId: 'custom-write-only',
        displayName: 'WriteOnly',
        accountId: null,
        installed: true,
        authState: 'authenticated',
        launchEligible: true,
        capabilities: {
          supportsHeadlessJson: true,
          supportsInteractivePty: true,
          headlessExecution: { readOnly: false, write: true, accountIsolation: 'cli-default-only' },
        },
        activeTaskCount: 0,
      },
    ];
    const noReadDecision = router.routeTask(
      { id: 'r2', roleId: 'developer', assignedProviderId: null, writeAccessRequired: false },
      developerRole,
      noReadCandidates,
    );
    expect(noReadDecision.routed).toBe(false);
    expect(noReadDecision.considered[0]?.reason).toMatch(/read-only/i);
  });
});
