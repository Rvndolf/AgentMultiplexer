import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { GeneratedPlanPayload } from '@shared/types';
import {
  InvalidTaskTransitionError,
  assertValidTaskTransition,
  buildDraftWorkflowFromPlan,
  buildManualDraftWorkflow,
  isValidTaskTransition,
  validateGeneratedPlan,
  validateTaskDependencyGraph,
} from '@main/services/orchestration/orchestrationSchemas';

function makeValidPlan(): GeneratedPlanPayload {
  return {
    title: 'Implement Auth Module',
    summary: 'Research auth requirements, build login flow, and review tests.',
    risks: ['Ensure password hashing uses safe defaults'],
    tasks: [
      {
        id: 't-research',
        title: 'Research existing auth hooks',
        description: 'Inspect current session and user models.',
        roleId: 'researcher',
        priority: 'high',
        dependencies: [],
        acceptanceCriteria: ['List affected files and auth constraints'],
        writeAccessRequired: false,
        recommendedProviderId: 'codex',
      },
      {
        id: 't-build',
        title: 'Implement login handler',
        description: 'Add login endpoint and validation.',
        roleId: 'developer',
        priority: 'high',
        dependencies: ['t-research'],
        acceptanceCriteria: ['Typecheck passes', 'Unit tests pass'],
        writeAccessRequired: true,
        recommendedProviderId: 'antigravity',
      },
      {
        id: 't-review',
        title: 'Review & document auth module',
        description: 'Review diff and update docs.',
        roleId: 'reviewer',
        priority: 'medium',
        dependencies: ['t-build'],
        acceptanceCriteria: ['No security regressions found'],
        writeAccessRequired: false,
        recommendedProviderId: 'opencode',
      },
    ],
  };
}

describe('Phase 4 Milestone 1 Orchestration Schemas & DAG Validation', () => {
  it('validates a clean DAG plan and computes topological order', () => {
    const res = validateGeneratedPlan(makeValidPlan());
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.topologicalOrder).toEqual(['t-research', 't-build', 't-review']);
    }
  });

  it('rejects malformed plans, extra unknown properties, and empty acceptance criteria', () => {
    const withExtra = { ...makeValidPlan(), extraField: true };
    expect(validateGeneratedPlan(withExtra).ok).toBe(false);

    const noCriteria = makeValidPlan();
    noCriteria.tasks[0]!.acceptanceCriteria = [];
    expect(validateGeneratedPlan(noCriteria).ok).toBe(false);

    expect(validateGeneratedPlan({ title: '', tasks: [] }).ok).toBe(false);
  });

  it('rejects duplicate IDs, unknown dependencies, self-dependencies, and 2-node / 3-node cycles', () => {
    const dup = validateTaskDependencyGraph([
      { id: 'a', dependencies: [] },
      { id: 'a', dependencies: [] },
    ]);
    expect(dup.valid).toBe(false);
    expect(dup.errors[0]).toContain('Duplicate task ID');

    const unknown = validateTaskDependencyGraph([{ id: 'a', dependencies: ['missing'] }]);
    expect(unknown.valid).toBe(false);
    expect(unknown.errors[0]).toContain('unknown dependency');

    const selfLoop = validateTaskDependencyGraph([{ id: 'a', dependencies: ['a'] }]);
    expect(selfLoop.valid).toBe(false);
    expect(selfLoop.errors[0]).toContain('cannot depend on itself');

    const twoCycle = validateTaskDependencyGraph([
      { id: 'a', dependencies: ['b'] },
      { id: 'b', dependencies: ['a'] },
    ]);
    expect(twoCycle.valid).toBe(false);
    expect(twoCycle.errors[0]).toContain('Circular dependency');

    const threeCycle = validateTaskDependencyGraph([
      { id: 'a', dependencies: ['c'] },
      { id: 'b', dependencies: ['a'] },
      { id: 'c', dependencies: ['b'] },
    ]);
    expect(threeCycle.valid).toBe(false);
    expect(threeCycle.errors[0]).toContain('Circular dependency');

    const dupDep = validateTaskDependencyGraph([
      { id: 'a', dependencies: [] },
      { id: 'b', dependencies: ['a', 'a'] },
    ]);
    expect(dupDep.valid).toBe(false);
    expect(dupDep.errors[0]).toContain('duplicate dependency');
  });

  it('enforces valid and invalid task FSM transitions', () => {
    expect(isValidTaskTransition('pending', 'ready')).toBe(true);
    expect(isValidTaskTransition('running', 'evaluating')).toBe(true);
    expect(isValidTaskTransition('evaluating', 'revision_required')).toBe(true);
    expect(isValidTaskTransition('evaluating', 'cancelled')).toBe(true);
    expect(isValidTaskTransition('awaiting_approval', 'pending')).toBe(true);
    expect(isValidTaskTransition('completed', 'running')).toBe(false);
    expect(isValidTaskTransition('pending', 'completed')).toBe(false);

    expect(() => assertValidTaskTransition('t-1', 'pending', 'completed')).toThrow(
      InvalidTaskTransitionError,
    );
  });

  it('builds validated awaiting_approval draft workflows for both coordinator and manual modes', () => {
    const projectId = crypto.randomUUID();
    const coordDraft = buildDraftWorkflowFromPlan({
      projectId,
      objective: 'Build complete auth system',
      plan: makeValidPlan(),
      mode: 'coordinator',
      coordinatorProviderId: 'anthropic',
      coordinatorModelId: 'claude-sonnet-4-5',
    });
    expect(coordDraft.status).toBe('awaiting_approval');
    expect(coordDraft.tasks).toHaveLength(3);
    expect(coordDraft.tasks[0]?.status).toBe('pending');
    expect(coordDraft.tasks[0]?.requiresApproval).toBe(false);
    expect(coordDraft.tasks[1]?.status).toBe('pending');
    expect(coordDraft.tasks[1]?.requiresApproval).toBe(true);
    expect(coordDraft.tasks[1]?.writeAccessRequired).toBe(true);
    expect(coordDraft.executionSettings.maxConcurrentWriteTasks).toBe(1);

    const manualDraft = buildManualDraftWorkflow({
      projectId,
      title: 'Manual Audit',
      objective: 'Run manual audit',
      tasks: [makeValidPlan().tasks[0]!],
    });
    expect(manualDraft.mode).toBe('manual');
    expect(manualDraft.coordinatorProviderId).toBeNull();
    expect(manualDraft.status).toBe('awaiting_approval');
  });
});
