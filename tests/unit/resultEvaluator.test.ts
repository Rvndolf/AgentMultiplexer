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

  it('M4-01: never false-approves plain-string criteria when coordinator fails (missing creds, timeout, network) or returns empty criteriaResults', async () => {
    const dir = await makeTempDir();

    for (const errMsg of [
      'MISSING_CREDENTIALS: API key not configured',
      'TIMEOUT: Request timed out after 60000ms',
      'NETWORK_ERROR: ECONNRESET',
    ]) {
      const failingCoord = {
        evaluateTaskReport: vi.fn(async () => {
          throw new Error(errMsg);
        }),
      };
      const evaluator = new ResultEvaluator({ coordinatorAgentService: failingCoord });

      // Plain-string test criterion with no test evidence must be caught deterministically BEFORE coordinator is even called
      const testClaimCtx = makeContext(dir, {
        acceptanceCriteria: ['All unit tests pass'],
        structuredCriteria: [],
      });
      const testClaimRes = await evaluator.evaluate(testClaimCtx, {
        status: 'completed',
        report: makeReport({ testResults: [], commandsExecuted: [] }),
      });
      expect(testClaimRes.verdict).toBe('revision_required');
      expect(testClaimRes.evaluation?.outcomeClass).toBe('inconclusive');
      expect(failingCoord.evaluateTaskReport).not.toHaveBeenCalled();

      // General plain-string criterion with coordinator failure must return blocked/inconclusive, NEVER approved
      const plainCtx = makeContext(dir, {
        acceptanceCriteria: ['Refactor auth handler cleanly'],
        structuredCriteria: [],
      });
      const plainRes = await evaluator.evaluate(plainCtx, {
        status: 'completed',
        report: makeReport(),
      });
      expect(plainRes.verdict).toBe('blocked');
      expect(plainRes.evaluation?.outcomeClass).toBe('inconclusive');
    }

    // Mixed plain-string + structured criteria: required custom criterion still blocks on coordinator failure
    const mixedFailCoord = {
      evaluateTaskReport: vi.fn(async () => {
        throw new Error('Network error');
      }),
    };
    const mixedEval = new ResultEvaluator({ coordinatorAgentService: mixedFailCoord });
    const mixedCtx = makeContext(dir, {
      acceptanceCriteria: ['Docs updated'],
      structuredCriteria: [
        { id: 'c1', kind: 'output_contains', description: 'Output mentions DONE', expectedText: 'DONE', required: true },
        { id: 'c2', kind: 'custom', description: 'Semantic clarity', required: true },
      ],
    });
    const mixedRes = await mixedEval.evaluate(mixedCtx, {
      status: 'completed',
      report: makeReport({ rawOutputExcerpt: 'DONE' }),
    });
    expect(mixedRes.verdict).toBe('blocked');

    // Coordinator returning 'approved' with empty criteriaResults on a task with declared criteria must NOT approve
    const emptyCoord = {
      evaluateTaskReport: vi.fn(async () => ({
        taskId: 't-1',
        verdict: 'approved' as const,
        summary: 'Approved with no criteria checked',
        criteriaResults: [],
        revisionFeedback: null,
        evaluatedBy: 'anthropic' as const,
        evaluatedAt: new Date().toISOString(),
      })),
    };
    const emptyEval = new ResultEvaluator({ coordinatorAgentService: emptyCoord });
    const emptyRes = await emptyEval.evaluate(
      makeContext(dir, {
        acceptanceCriteria: [],
        structuredCriteria: [{ id: 'c-custom', kind: 'custom', description: 'Check', required: true }],
      }),
      { status: 'completed', report: makeReport() },
    );
    expect(emptyRes.verdict).toBe('revision_required');
  });

  it('M4-06 & M4-08A: rejects unrelated commands for test criteria and rejects coordinator approval when any required criterion is unmet', async () => {
    const dir = await makeTempDir();
    const evaluator = new ResultEvaluator();

    // git status alone must NOT satisfy "All unit tests pass"
    const gitOnlyRes = await evaluator.evaluate(
      makeContext(dir, { acceptanceCriteria: ['All unit tests pass'], structuredCriteria: [] }),
      {
        status: 'completed',
        report: makeReport({ commandsExecuted: ['git status'], testResults: [] }),
      },
    );
    expect(gitOnlyRes.verdict).toBe('revision_required');
    expect(gitOnlyRes.evaluation?.outcomeClass).toBe('inconclusive');

    // Matching verification command (npm test) satisfies deterministic plain-string test check
    const npmTestRes = await evaluator.evaluate(
      makeContext(dir, { acceptanceCriteria: ['All unit tests pass'], structuredCriteria: [] }),
      {
        status: 'completed',
        report: makeReport({ commandsExecuted: ['npm test'], testResults: [] }),
      },
    );
    expect(npmTestRes.verdict).toBe('completed');

    // M4-08A: Coordinator returns approved while one required criterion has met: false -> must downgrade to revision_required
    const inconsistentCoord = {
      evaluateTaskReport: vi.fn(async () => ({
        taskId: 't-1',
        verdict: 'approved' as const,
        summary: 'Approved anyway',
        criteriaResults: [
          { criterion: 'Custom check', met: false, evidence: 'Missing test coverage' },
        ],
        revisionFeedback: null,
        evaluatedBy: 'anthropic' as const,
        evaluatedAt: new Date().toISOString(),
      })),
    };
    const coordEval = new ResultEvaluator({ coordinatorAgentService: inconsistentCoord });
    const downgraded = await coordEval.evaluate(
      makeContext(dir, {
        structuredCriteria: [{ id: 'c1', kind: 'custom', description: 'Custom check', required: true }],
      }),
      { status: 'completed', report: makeReport() },
    );
    expect(downgraded.verdict).toBe('revision_required');
    expect(downgraded.evaluation?.verdict).toBe('revision_required');
  });

  it('M4-07: normalizes valid absolute file_modified paths inside project root and rejects outside-root or symlink-escaped paths', async () => {
    const root = await makeTempDir();
    const repoDir = path.join(root, 'repo');
    const outsideDir = path.join(root, 'outside');
    await fs.mkdir(path.join(repoDir, 'src'), { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });
    const absInside = path.join(repoDir, 'src/app.ts');
    const absOutside = path.join(outsideDir, 'app.ts');
    await fs.writeFile(absInside, 'export const a = 1;\n', 'utf8');
    await fs.writeFile(absOutside, 'export const b = 2;\n', 'utf8');
    await fs.symlink(absOutside, path.join(repoDir, 'src/escape.ts'));

    const evaluator = new ResultEvaluator();

    // Valid absolute path inside project root matches relative targetPath
    const absPass = await evaluator.evaluate(
      makeContext(repoDir, {
        structuredCriteria: [
          { id: 'c1', kind: 'file_modified', description: 'Modified app.ts', targetPath: 'src/app.ts', required: true },
        ],
      }),
      { status: 'completed', report: makeReport({ filesModified: [absInside] }) },
    );
    expect(absPass.verdict).toBe('completed');

    // Relative path matches
    const relPass = await evaluator.evaluate(
      makeContext(repoDir, {
        structuredCriteria: [
          { id: 'c1', kind: 'file_modified', description: 'Modified app.ts', targetPath: 'src/app.ts', required: true },
        ],
      }),
      { status: 'completed', report: makeReport({ filesModified: ['./src/app.ts'] }) },
    );
    expect(relPass.verdict).toBe('completed');

    // Outside-root absolute path does NOT match
    const outsideFail = await evaluator.evaluate(
      makeContext(repoDir, {
        structuredCriteria: [
          { id: 'c1', kind: 'file_modified', description: 'Modified app.ts', targetPath: 'src/app.ts', required: true },
        ],
      }),
      { status: 'completed', report: makeReport({ filesModified: [absOutside] }) },
    );
    expect(outsideFail.verdict).toBe('revision_required');

    // Symlink escaping project root does NOT match
    const symlinkFail = await evaluator.evaluate(
      makeContext(repoDir, {
        structuredCriteria: [
          { id: 'c1', kind: 'file_modified', description: 'Modified escape.ts', targetPath: 'src/escape.ts', required: true },
        ],
      }),
      { status: 'completed', report: makeReport({ filesModified: ['src/escape.ts'] }) },
    );
    expect(symlinkFail.verdict).toBe('revision_required');
  });

  it('M4.1-03: rejects coordinator approval omitting required custom criteria and prevents optional structured criteria from bypassing plain-string checks', async () => {
    const dir = await makeTempDir();

    // 1. Coordinator returns approved while omitting required custom criterion -> revision_required
    const omittingCoord = {
      evaluateTaskReport: vi.fn(async () => ({
        taskId: 't-1',
        verdict: 'approved' as const,
        summary: 'Looks good',
        criteriaResults: [{ criterion: 'Unrelated item', met: true, evidence: 'ok' }],
        revisionFeedback: null,
        evaluatedBy: 'anthropic' as const,
        evaluatedAt: new Date().toISOString(),
      })),
    };
    const omittingEval = new ResultEvaluator({ coordinatorAgentService: omittingCoord });
    const omittedRes = await omittingEval.evaluate(
      makeContext(dir, {
        structuredCriteria: [
          { id: 'c-req', kind: 'custom', description: 'Follows SOLID principles', required: true },
        ],
      }),
      { status: 'completed', report: makeReport() },
    );
    expect(omittedRes.verdict).toBe('revision_required');
    expect(omittedRes.evaluation?.criteriaResults.some((c) => c.criterionId === 'c-req' && !c.met)).toBe(true);

    // 2. Unmet optional (required: false) structured criterion does NOT block approval
    const optionalCoord = {
      evaluateTaskReport: vi.fn(async () => ({
        taskId: 't-1',
        verdict: 'approved' as const,
        summary: 'Core done',
        criteriaResults: [
          { criterion: 'Follows SOLID principles', met: true, evidence: 'Verified' },
          { criterion: 'Nice-to-have polish', met: false, evidence: 'Skipped optional' },
        ],
        revisionFeedback: null,
        evaluatedBy: 'anthropic' as const,
        evaluatedAt: new Date().toISOString(),
      })),
    };
    const optEval = new ResultEvaluator({ coordinatorAgentService: optionalCoord });
    const optPass = await optEval.evaluate(
      makeContext(dir, {
        structuredCriteria: [
          { id: 'c-req', kind: 'custom', description: 'Follows SOLID principles', required: true },
          { id: 'c-opt', kind: 'custom', description: 'Nice-to-have polish', required: false },
        ],
      }),
      { status: 'completed', report: makeReport() },
    );
    expect(optPass.verdict).toBe('completed');

    // 3. Optional-only structured criteria alongside plain-string "All unit tests pass" (with no test evidence) MUST reject
    const plainEval = new ResultEvaluator();
    const bypassAttempt = await plainEval.evaluate(
      makeContext(dir, {
        acceptanceCriteria: ['All unit tests pass'],
        structuredCriteria: [
          { id: 'c-opt', kind: 'output_contains', description: 'Optional note', expectedText: 'All tests passed', required: false },
        ],
      }),
      {
        status: 'completed',
        report: makeReport({ commandsExecuted: ['git status'], testResults: [] }),
      },
    );
    expect(bypassAttempt.verdict).toBe('revision_required');
    expect(bypassAttempt.evaluation?.outcomeClass).toBe('inconclusive');
  });

  it('M4.1-05: normalizes deleted and nested nonexistent in-root paths across symlinked ancestors while rejecting outside-root and symlink-escape paths', async () => {
    const root = await makeTempDir();
    const repoDir = path.join(root, 'repo');
    const repoAlias = path.join(root, 'repo-alias');
    const outsideDir = path.join(root, 'outside');
    await fs.mkdir(path.join(repoDir, 'src'), { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.symlink(repoDir, repoAlias);
    await fs.symlink(outsideDir, path.join(repoDir, 'escape-dir'));

    const existingFile = path.join(repoDir, 'src/existing.ts');
    await fs.writeFile(existingFile, 'export const x = 1;\n', 'utf8');

    const evaluator = new ResultEvaluator();

    // Existing file via symlinked ancestor (like /var -> /private/var)
    const existingViaAlias = await evaluator.evaluate(
      makeContext(repoDir, {
        structuredCriteria: [
          { id: 'c1', kind: 'file_modified', description: 'existing.ts', targetPath: 'src/existing.ts', required: true },
        ],
      }),
      { status: 'completed', report: makeReport({ filesModified: [path.join(repoAlias, 'src/existing.ts')] }) },
    );
    expect(existingViaAlias.verdict).toBe('completed');

    // Deleted file in existing directory via symlinked ancestor
    const deletedViaAlias = await evaluator.evaluate(
      makeContext(repoDir, {
        structuredCriteria: [
          { id: 'c2', kind: 'file_modified', description: 'deleted.ts', targetPath: 'src/deleted.ts', required: true },
        ],
      }),
      { status: 'completed', report: makeReport({ filesModified: [path.join(repoAlias, 'src/deleted.ts')] }) },
    );
    expect(deletedViaAlias.verdict).toBe('completed');

    // Nested nonexistent path via symlinked ancestor
    const nestedNonexistent = await evaluator.evaluate(
      makeContext(repoDir, {
        structuredCriteria: [
          { id: 'c3', kind: 'file_modified', description: 'nested deleted.ts', targetPath: 'src/newdir/sub/deleted.ts', required: true },
        ],
      }),
      { status: 'completed', report: makeReport({ filesModified: [path.join(repoAlias, 'src/newdir/sub/deleted.ts')] }) },
    );
    expect(nestedNonexistent.verdict).toBe('completed');

    // Nonexistent file inside symlink escape -> MUST reject
    const escapeNonexistent = await evaluator.evaluate(
      makeContext(repoDir, {
        structuredCriteria: [
          { id: 'c4', kind: 'file_modified', description: 'escape', targetPath: 'escape-dir/deleted.ts', required: true },
        ],
      }),
      { status: 'completed', report: makeReport({ filesModified: [path.join(repoDir, 'escape-dir/deleted.ts')] }) },
    );
    expect(escapeNonexistent.verdict).toBe('revision_required');
  });

  it('M5.1 Decision B: evaluates manual workflows deterministically without calling coordinator or requiring Anthropic credentials, while still enforcing required criteria', async () => {
    const dir = await makeTempDir();
    const coordSpy = {
      evaluateTaskReport: vi.fn(async () => {
        throw new Error('Should not be called for manual workflow');
      }),
    };
    const evaluator = new ResultEvaluator({ coordinatorAgentService: coordSpy });

    const manualBaseContext = makeContext(dir, {
      acceptanceCriteria: ['Implement CSV parser'],
    });
    manualBaseContext.workflow.mode = 'manual';
    manualBaseContext.workflow.coordinatorProviderId = null;
    manualBaseContext.workflow.coordinatorModelId = null;

    // 1. Manual workflow with satisfied deterministic criteria succeeds without calling coordinator.
    const passRes = await evaluator.evaluate(manualBaseContext, {
      status: 'completed',
      report: makeReport({ summary: 'Implemented CSV parser cleanly.' }),
    });
    expect(passRes.verdict).toBe('completed');
    expect(coordSpy.evaluateTaskReport).not.toHaveBeenCalled();

    // 2. Manual workflow with unmet plain-string test criteria still rejects honestly.
    const testFailContext = makeContext(dir, {
      acceptanceCriteria: ['All unit tests pass'],
    });
    testFailContext.workflow.mode = 'manual';
    testFailContext.workflow.coordinatorProviderId = null;
    const testFailRes = await evaluator.evaluate(testFailContext, {
      status: 'completed',
      report: makeReport({ commandsExecuted: ['git status'], testResults: [] }),
    });
    expect(testFailRes.verdict).toBe('revision_required');
    expect(coordSpy.evaluateTaskReport).not.toHaveBeenCalled();

    // 3. Manual workflow with required custom criterion rejects as inconclusive (never silently bypassed).
    const customContext = makeContext(dir, {
      acceptanceCriteria: [],
      structuredCriteria: [
        { id: 'c-custom', kind: 'custom', description: 'Architecture review approved', required: true },
      ],
    });
    customContext.workflow.mode = 'manual';
    customContext.workflow.coordinatorProviderId = null;
    const customRes = await evaluator.evaluate(customContext, {
      status: 'completed',
      report: makeReport(),
    });
    expect(customRes.verdict).toBe('revision_required');
    expect(customRes.evaluation?.outcomeClass).toBe('inconclusive');
    expect(coordSpy.evaluateTaskReport).not.toHaveBeenCalled();
  });
});
