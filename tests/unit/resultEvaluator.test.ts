import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentReport,
  AgentRoleDefinition,
  OrchestratedTask,
  TaskEvaluationRecord,
  WorkflowRecord,
} from '@shared/types';
import type { TaskDispatchContext, TaskDispatchOutcome } from '@main/services/orchestration/orchestratorService';
import { ResultEvaluator } from '@main/services/orchestration/resultEvaluator';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-eval-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

function makeContext(
  projectRootPath: string,
  taskOverrides: Partial<OrchestratedTask> = {},
): TaskDispatchContext {
  const now = new Date().toISOString();
  const workflowId = crypto.randomUUID();
  const projectId = crypto.randomUUID();

  const task: OrchestratedTask = {
    id: 't-1',
    workflowId,
    projectId,
    title: 'Implement feature',
    description: 'Build feature and verify tests.',
    roleId: 'developer',
    priority: 'high',
    status: 'evaluating',
    dependencies: [],
    acceptanceCriteria: ['Feature works'],
    structuredCriteria: [],
    requiresApproval: false,
    writeAccessRequired: true,
    assignedProviderId: 'codex',
    assignedAccountId: null,
    assignmentReason: 'Test',
    executionRunId: 'run-1',
    associatedTerminalId: null,
    nativeSessionId: null,
    retryCount: 0,
    maxRetries: 2,
    revisionCount: 0,
    maxRevisions: 2,
    revisionFeedback: null,
    report: null,
    reportHistory: [],
    evaluation: null,
    evaluationHistory: [],
    lastFailureKind: null,
    blockedReasonKind: null,
    error: null,
    logs: [],
    createdAt: now,
    startedAt: now,
    completedAt: null,
    ...taskOverrides,
  };

  const role: AgentRoleDefinition = {
    id: 'developer',
    name: 'Developer',
    description: 'Implement code changes',
    systemInstructions: 'Write clean code.',
    readOnly: false,
    preferredProviders: ['codex'],
    isBuiltIn: true,
  };

  const workflow: WorkflowRecord = {
    schemaVersion: 2,
    id: workflowId,
    projectId,
    title: 'Eval Workflow',
    objective: 'Implement and verify feature',
    status: 'running',
    mode: 'coordinator',
    coordinatorProviderId: 'anthropic',
    coordinatorModelId: 'claude-sonnet-4-5',
    executionSettings: {
      maxConcurrency: 2,
      maxConcurrentWriteTasks: 1,
      defaultMaxRetries: 2,
      defaultMaxRevisions: 2,
      autoRetryTransientFailures: false,
      defaultTimeoutMs: 60000,
      requireApprovalBeforeRun: true,
      allowWriteActions: true,
      allowOpenCodeAutoApprove: false,
    },
    tasks: [task],
    risks: [],
    planSummary: 'Plan',
    finalReport: null,
    history: [],
    createdAt: now,
    updatedAt: now,
    approvedAt: now,
    completedAt: null,
    recoveredAt: null,
  };

  return {
    workflow,
    task,
    role,
    providerId: 'codex',
    accountId: null,
    projectRootPath,
    writeAccessApproved: true,
    signal: new AbortController().signal,
  };
}

function makeReport(overrides: Partial<AgentReport> = {}): AgentReport {
  return {
    taskId: 't-1',
    providerId: 'codex',
    summary: 'Implemented feature and ran verification.',
    filesModified: ['src/feature.ts'],
    commandsExecuted: ['npm test'],
    testResults: [{ name: 'unit tests', passed: true, exitCode: 0, summary: 'All passed' }],
    unresolvedIssues: [],
    completionStatus: 'reported_complete',
    exitCode: 0,
    durationMs: 1200,
    evidence: ['exitCode=0'],
    rawOutputExcerpt: 'All tests passed.',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('ResultEvaluator', () => {
  it('never allows an optimistic coordinator to convert failed or non-zero executions into completed', async () => {
    const dir = await makeTempDir();
    const optimisticCoordinator = {
      evaluateTaskReport: vi.fn(
        async (): Promise<TaskEvaluationRecord> => ({
          taskId: 't-1',
          verdict: 'approved',
          summary: 'Looks great!',
          criteriaResults: [{ criterion: 'Feature works', met: true, evidence: 'Approved' }],
          revisionFeedback: null,
          evaluatedBy: 'anthropic',
          evaluatedAt: new Date().toISOString(),
        }),
      ),
    };
    const evaluator = new ResultEvaluator({ coordinatorAgentService: optimisticCoordinator });

    const failedOutcome: TaskDispatchOutcome = {
      status: 'failed',
      error: 'Process exited with code 1.',
      report: makeReport({ exitCode: 1, completionStatus: 'failed' }),
    };
    const res1 = await evaluator.evaluate(makeContext(dir), failedOutcome);
    expect(res1.verdict).toBe('failed');
    expect(res1.evaluation?.outcomeClass).toBe('rejected');
    expect(optimisticCoordinator.evaluateTaskReport).not.toHaveBeenCalled();

    const exitNonZeroClaimComplete: TaskDispatchOutcome = {
      status: 'completed',
      report: makeReport({ exitCode: 2, completionStatus: 'reported_complete' }),
    };
    const res2 = await evaluator.evaluate(makeContext(dir), exitNonZeroClaimComplete);
    expect(res2.verdict).toBe('failed');
    expect(optimisticCoordinator.evaluateTaskReport).not.toHaveBeenCalled();
  });

  it('rejects empty/substanceless exit-0, partial completion, and failed testResults as revision_required', async () => {
    const dir = await makeTempDir();
    const evaluator = new ResultEvaluator();

    const partial = await evaluator.evaluate(makeContext(dir), {
      status: 'completed',
      report: makeReport({ completionStatus: 'partial' }),
    });
    expect(partial.verdict).toBe('revision_required');
    expect(partial.evaluation?.outcomeClass).toBe('incomplete');

    const emptyExitZero = await evaluator.evaluate(makeContext(dir), {
      status: 'completed',
      report: makeReport({
        summary: '   ',
        rawOutputExcerpt: '',
        filesModified: [],
        commandsExecuted: [],
        testResults: [],
      }),
    });
    expect(emptyExitZero.verdict).toBe('revision_required');
    expect(emptyExitZero.evaluation?.outcomeClass).toBe('incomplete');

    const failedTests = await evaluator.evaluate(makeContext(dir), {
      status: 'completed',
      report: makeReport({
        testResults: [{ name: 'vitest', passed: false, exitCode: 1, summary: '1 failed' }],
      }),
    });
    expect(failedTests.verdict).toBe('revision_required');
    expect(failedTests.evaluation?.outcomeClass).toBe('rejected');
    expect(failedTests.revisionFeedback).toContain('vitest');
  });

  it('evaluates all structured acceptance criteria deterministically and blocks symlink escapes in file_exists', async () => {
    const root = await makeTempDir();
    const repoDir = path.join(root, 'repo');
    const outsideDir = path.join(root, 'outside');
    await fs.mkdir(path.join(repoDir, 'src'), { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.writeFile(path.join(repoDir, 'src/ok.ts'), 'export const ok = true;\n', 'utf8');
    await fs.writeFile(path.join(outsideDir, 'secret.txt'), 'secret\n', 'utf8');
    await fs.symlink(path.join(outsideDir, 'secret.txt'), path.join(repoDir, 'src/escape.txt'));

    const evaluator = new ResultEvaluator();

    const ctxPass = makeContext(repoDir, {
      structuredCriteria: [
        { id: 'c1', kind: 'file_exists', description: 'src/ok.ts exists', targetPath: 'src/ok.ts', required: true },
        { id: 'c2', kind: 'file_modified', description: 'src/ok.ts modified', targetPath: 'src/ok.ts', required: true },
        { id: 'c3', kind: 'command_executed', description: 'ran typecheck', expectedCommand: 'typecheck', required: true },
        { id: 'c4', kind: 'test_passed', description: 'unit tests pass', expectedCommand: 'unit', required: true },
        { id: 'c5', kind: 'output_contains', description: 'mentions DONE', expectedText: 'DONE_MARKER', required: true },
      ],
    });

    const passRes = await evaluator.evaluate(ctxPass, {
      status: 'completed',
      report: makeReport({
        filesModified: ['src/ok.ts'],
        commandsExecuted: ['npm run typecheck'],
        testResults: [{ name: 'unit suite', passed: true, exitCode: 0, summary: 'ok' }],
        rawOutputExcerpt: 'Completed with DONE_MARKER',
      }),
    });
    expect(passRes.verdict).toBe('completed');
    expect(passRes.evaluation?.outcomeClass).toBe('accepted');
    expect(passRes.evaluation?.criteriaResults.every((c) => c.met)).toBe(true);

    // Symlink escaping project root must NOT satisfy file_exists
    const ctxEscape = makeContext(repoDir, {
      structuredCriteria: [
        { id: 'c-esc', kind: 'file_exists', description: 'escape link', targetPath: 'src/escape.txt', required: true },
      ],
    });
    const escapeRes = await evaluator.evaluate(ctxEscape, {
      status: 'completed',
      report: makeReport(),
    });
    expect(escapeRes.verdict).toBe('revision_required');
    expect(escapeRes.evaluation?.criteriaResults[0]?.met).toBe(false);
    expect(escapeRes.evaluation?.criteriaResults[0]?.evidence).toMatch(/outside project root/i);
  });

  it('marks unsupported test-pass claims inconclusive instead of fabricating passing tests', async () => {
    const dir = await makeTempDir();
    const evaluator = new ResultEvaluator();
    const ctx = makeContext(dir, {
      acceptanceCriteria: ['All unit tests pass'],
      structuredCriteria: [],
    });

    const res = await evaluator.evaluate(ctx, {
      status: 'completed',
      report: makeReport({
        commandsExecuted: [],
        testResults: [],
        summary: 'I implemented it and tests pass.',
      }),
    });
    expect(res.verdict).toBe('revision_required');
    expect(res.evaluation?.outcomeClass).toBe('inconclusive');
    expect(res.evaluation?.criteriaResults[0]?.status).toBe('inconclusive');
  });

  it('integrates provider-independent CoordinatorAgentService for semantic criteria while scrubbing secrets', async () => {
    const dir = await makeTempDir();
    const coordinatorAgentService = {
      evaluateTaskReport: vi.fn(async () => ({
        taskId: 't-1',
        verdict: 'revision_required' as const,
        summary: 'Missing edge case test with key sk-ant-secret1234567890.',
        criteriaResults: [
          { criterion: 'Custom quality check', met: false, evidence: 'No edge case test.' },
        ],
        revisionFeedback: 'Add edge case test (never include sk-ant-secret1234567890).',
        evaluatedBy: 'anthropic' as const,
        evaluatedAt: new Date().toISOString(),
      })),
    };

    const evaluator = new ResultEvaluator({ coordinatorAgentService });
    const ctx = makeContext(dir, {
      structuredCriteria: [
        { id: 'c-custom', kind: 'custom', description: 'Custom quality check', required: true },
      ],
    });
    const res = await evaluator.evaluate(ctx, {
      status: 'completed',
      report: makeReport(),
    });

    expect(coordinatorAgentService.evaluateTaskReport).toHaveBeenCalledTimes(1);
    expect(res.verdict).toBe('revision_required');
    expect(res.evaluation?.evaluatedBy).toBe('anthropic');
    expect(res.revisionFeedback).not.toContain('sk-ant-secret1234567890');
    expect(res.revisionFeedback).toContain('[REDACTED]');
  });

  it('handles coordinator unavailability cleanly when required custom criteria cannot be verified', async () => {
    const dir = await makeTempDir();
    const coordinatorAgentService = {
      evaluateTaskReport: vi.fn(async () => {
        throw new Error('Coordinator credentials missing');
      }),
    };
    const evaluator = new ResultEvaluator({ coordinatorAgentService });
    const ctx = makeContext(dir, {
      structuredCriteria: [
        { id: 'c-custom', kind: 'custom', description: 'Semantic review', required: true },
      ],
    });
    const res = await evaluator.evaluate(ctx, {
      status: 'completed',
      report: makeReport(),
    });
    expect(res.verdict).toBe('blocked');
    expect(res.evaluation?.outcomeClass).toBe('inconclusive');
  });
});
