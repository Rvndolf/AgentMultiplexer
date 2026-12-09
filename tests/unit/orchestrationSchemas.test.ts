import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { GeneratedPlanPayload } from '@shared/types';
import {
  InvalidTaskTransitionError,
  acceptanceCriterionSchema,
  assertValidTaskTransition,
  buildDraftWorkflowFromPlan,
  buildManualDraftWorkflow,
  isValidTaskTransition,
  migrateWorkflowList,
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

  it('validates structured acceptance criteria and rejects path traversal or missing fields', () => {
    const valid = acceptanceCriterionSchema.safeParse({
      id: 'c1',
      kind: 'file_exists',
      description: 'Auth file created',
      targetPath: 'src/auth.ts',
      required: true,
    });
    expect(valid.success).toBe(true);

    const traversal = acceptanceCriterionSchema.safeParse({
      id: 'c2',
      kind: 'file_exists',
      description: 'Escape',
      targetPath: '../etc/passwd',
      required: true,
    });
    expect(traversal.success).toBe(false);

    const absPath = acceptanceCriterionSchema.safeParse({
      id: 'c3',
      kind: 'file_modified',
      description: 'Abs path',
      targetPath: '/tmp/foo.ts',
      required: true,
    });
    expect(absPath.success).toBe(false);

    const missingText = acceptanceCriterionSchema.safeParse({
      id: 'c4',
      kind: 'output_contains',
      description: 'Missing expectedText',
      required: true,
    });
    expect(missingText.success).toBe(false);
  });

  it('migrates v1 workflow records to v2 while preserving tasks, reports, and blocked dependency provenance', () => {
    const now = new Date().toISOString();
    const wfId = crypto.randomUUID();
    const projectId = crypto.randomUUID();
    const v1Workflow = {
      schemaVersion: 1,
      id: wfId,
      projectId,
      title: 'Legacy v1',
      objective: 'Test migration',
      status: 'failed',
      mode: 'manual',
      coordinatorProviderId: null,
      coordinatorModelId: null,
      executionSettings: {
        maxConcurrency: 2,
        maxConcurrentWriteTasks: 1,
        defaultMaxRetries: 2,
        defaultTimeoutMs: 60000,
        requireApprovalBeforeRun: true,
        allowWriteActions: false,
        allowOpenCodeAutoApprove: false,
      },
      tasks: [
        {
          id: 't1',
          workflowId: wfId,
          projectId,
          title: 'First',
          description: 'First task',
          roleId: 'researcher',
          priority: 'high',
          status: 'failed',
          dependencies: [],
          acceptanceCriteria: ['Done'],
          requiresApproval: false,
          writeAccessRequired: false,
          assignedProviderId: 'codex',
          assignedAccountId: null,
          assignmentReason: 'Test',
          executionRunId: null,
          associatedTerminalId: null,
          nativeSessionId: null,
          retryCount: 1,
          maxRetries: 2,
          revisionFeedback: null,
          report: null,
          evaluation: null,
          error: 'Boom',
          logs: [],
          createdAt: now,
          startedAt: now,
          completedAt: now,
        },
        {
          id: 't2',
          workflowId: wfId,
          projectId,
          title: 'Second',
          description: 'Dependent task',
          roleId: 'researcher',
          priority: 'medium',
          status: 'blocked',
          dependencies: ['t1'],
          acceptanceCriteria: ['Done'],
          requiresApproval: false,
          writeAccessRequired: false,
          assignedProviderId: null,
          assignedAccountId: null,
          assignmentReason: null,
          executionRunId: null,
          associatedTerminalId: null,
          nativeSessionId: null,
          retryCount: 0,
          maxRetries: 2,
          revisionFeedback: null,
          report: null,
          evaluation: null,
          error: null,
          logs: [],
          createdAt: now,
          startedAt: null,
          completedAt: null,
        },
      ],
      risks: [],
      planSummary: 'Legacy plan',
      finalReport: null,
      history: [],
      createdAt: now,
      updatedAt: now,
      approvedAt: now,
      completedAt: now,
    };

    const migrated = migrateWorkflowList([v1Workflow], 1);
    expect(migrated).toHaveLength(1);
    expect(migrated[0]?.schemaVersion).toBe(2);
    expect(migrated[0]?.executionSettings.defaultMaxRevisions).toBe(2);
    expect(migrated[0]?.tasks[0]?.retryCount).toBe(1);
    expect(migrated[0]?.tasks[0]?.revisionCount).toBe(0);
    expect(migrated[0]?.tasks[1]?.blockedReasonKind).toBe('dependency');
  });
});
