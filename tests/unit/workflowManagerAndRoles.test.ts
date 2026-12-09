import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneratedPlanPayload } from '@shared/types';
import {
  BUILT_IN_AGENT_ROLES,
  RoleRegistry,
} from '@main/services/orchestration/roleRegistry';
import {
  InvalidWorkflowTransitionError,
  WorkflowManager,
} from '@main/services/orchestration/workflowManager';
import { InvalidTaskTransitionError } from '@main/services/orchestration/orchestrationSchemas';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-wf-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

function samplePlan(): GeneratedPlanPayload {
  return {
    title: 'Auth Feature Workflow',
    summary: 'Research, implement, and review auth.',
    risks: ['Password hashing'],
    tasks: [
      {
        id: 't-research',
        title: 'Research auth',
        description: 'Inspect existing auth.',
        roleId: 'researcher',
        priority: 'high',
        dependencies: [],
        acceptanceCriteria: ['Auth files listed'],
        writeAccessRequired: false,
        recommendedProviderId: 'codex',
      },
      {
        id: 't-build',
        title: 'Build auth',
        description: 'Implement auth handler.',
        roleId: 'developer',
        priority: 'high',
        dependencies: ['t-research'],
        acceptanceCriteria: ['Tests pass'],
        writeAccessRequired: true,
        recommendedProviderId: 'antigravity',
      },
    ],
  };
}

describe('RoleRegistry & WorkflowManager', () => {
  it('provides built-in roles, persists custom roles, and protects built-in roles from deletion', async () => {
    const dir = await makeTempDir();
    const registry = RoleRegistry.createFromDirectory(dir);
    await registry.load();

    expect(registry.list().map((r) => r.id)).toEqual(
      BUILT_IN_AGENT_ROLES.map((r) => r.id),
    );

    await registry.registerCustomRole({
      id: 'security-auditor',
      name: 'Security Auditor',
      description: 'Audit threat boundaries.',
      systemInstructions: 'Inspect auth and IPC boundaries.',
      readOnly: true,
      preferredProviders: ['opencode', 'codex'],
    });

    await expect(registry.removeCustomRole('developer')).rejects.toThrow(
      /cannot be deleted/i,
    );

    // Reload from disk to verify persistence
    const reloaded = RoleRegistry.createFromDirectory(dir);
    await reloaded.load();
    expect(reloaded.get('security-auditor')?.name).toBe('Security Auditor');

    await reloaded.removeCustomRole('security-auditor');
    expect(reloaded.has('security-auditor')).toBe(false);
  });

  it('persists workflows, enforces FSM + dependency + write-approval guards, and keeps dependent write tasks pending until dependencies complete', async () => {
    const dir = await makeTempDir();
    const roles = new RoleRegistry();
    const manager = new WorkflowManager({ storageDir: dir, roleRegistry: roles });
    const projectId = crypto.randomUUID();

    // Rejects unknown role
    const badPlan = samplePlan();
    badPlan.tasks[0]!.roleId = 'non-existent-role';
    await expect(
      manager.createFromPlan({
        projectId,
        objective: 'Build auth',
        plan: badPlan,
        mode: 'coordinator',
        coordinatorProviderId: 'anthropic',
        coordinatorModelId: 'claude-sonnet-4-5',
      }),
    ).rejects.toThrow(/unknown role/i);

    const created = await manager.createFromPlan({
      projectId,
      objective: 'Build auth',
      plan: samplePlan(),
      mode: 'coordinator',
      coordinatorProviderId: 'anthropic',
      coordinatorModelId: 'claude-sonnet-4-5',
    });

    // Reload from disk via fresh WorkflowManager
    const reloadedManager = new WorkflowManager({ storageDir: dir, roleRegistry: roles });
    const loaded = await reloadedManager.getOrThrow(created.id);
    expect(loaded.status).toBe('awaiting_approval');
    expect(loaded.tasks[1]?.status).toBe('pending');
    expect(loaded.tasks[1]?.requiresApproval).toBe(true);

    // Invalid workflow transition rejected
    await expect(
      reloadedManager.transitionWorkflowStatus(created.id, 'completed', 'Cannot jump'),
    ).rejects.toBeInstanceOf(InvalidWorkflowTransitionError);

    // Invalid task transition rejected
    await expect(
      reloadedManager.transitionTaskStatus(created.id, 't-research', 'completed'),
    ).rejects.toBeInstanceOf(InvalidTaskTransitionError);

    // Dependent write task cannot move to ready while t-research is incomplete
    await expect(
      reloadedManager.transitionTaskStatus(created.id, 't-build', 'ready'),
    ).rejects.toThrow(/dependencies remain incomplete/i);

    // Approving t-build early clears requiresApproval but keeps it in 'pending' until t-research completes
    const afterEarlyApprove = await reloadedManager.approveTask(created.id, 't-build');
    expect(afterEarlyApprove.tasks[1]?.requiresApproval).toBe(false);
    expect(afterEarlyApprove.tasks[1]?.status).toBe('pending');

    // Approve workflow and run t-research
    await reloadedManager.approveWorkflow(created.id);
    await reloadedManager.transitionWorkflowStatus(created.id, 'running', 'Start');
    await reloadedManager.transitionTaskStatus(created.id, 't-research', 'ready');
    await reloadedManager.transitionTaskStatus(created.id, 't-research', 'assigned');
    await reloadedManager.transitionTaskStatus(created.id, 't-research', 'running');
    await reloadedManager.transitionTaskStatus(created.id, 't-research', 'evaluating');
    await reloadedManager.transitionTaskStatus(created.id, 't-research', 'completed');

    // Now t-build can move to ready -> assigned -> running
    await reloadedManager.transitionTaskStatus(created.id, 't-build', 'ready');
    await reloadedManager.transitionTaskStatus(created.id, 't-build', 'assigned');
    const runningBuild = await reloadedManager.transitionTaskStatus(created.id, 't-build', 'running');
    expect(runningBuild.tasks[1]?.status).toBe('running');
  });

  it('blocks execution of unapproved write-capable tasks even after dependencies complete', async () => {
    const dir = await makeTempDir();
    const manager = new WorkflowManager({ storageDir: dir, roleRegistry: new RoleRegistry() });
    const projectId = crypto.randomUUID();

    const wf = await manager.createManual({
      projectId,
      title: 'Write Guard',
      objective: 'Test write approval guard',
      tasks: [
        {
          id: 't-write',
          title: 'Edit file',
          description: 'Modify source',
          roleId: 'developer',
          priority: 'high',
          dependencies: [],
          acceptanceCriteria: ['File updated'],
          writeAccessRequired: true,
        },
      ],
    });

    await manager.approveWorkflow(wf.id, { allowWriteActions: false });
    await manager.transitionTaskStatus(wf.id, 't-write', 'ready');
    await expect(
      manager.transitionTaskStatus(wf.id, 't-write', 'assigned'),
    ).rejects.toThrow(/explicit approval/i);
  });
});
