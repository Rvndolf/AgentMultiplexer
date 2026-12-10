import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentEnvironmentSlot,
  NormalizedExecutionEvent,
  OrchestrationExecutionEventBatch,
  StartupRecoverySummary,
  WorkflowRecord,
} from '@shared/types';
import { AgentActivityService } from '@main/services/activity/agentActivityService';
import {
  OrchestrationEventBridge,
  scrubStringsDeep,
} from '@main/services/orchestration/orchestrationEventBridge';

function makeWorkflow(overrides: Partial<WorkflowRecord> = {}): WorkflowRecord {
  const now = new Date().toISOString();
  const workflowId = overrides.id ?? crypto.randomUUID();
  const projectId = overrides.projectId ?? crypto.randomUUID();

  return {
    schemaVersion: 2,
    id: workflowId,
    projectId,
    title: 'Event Bridge Test Workflow',
    objective: 'Verify throttling and scrubbing',
    status: 'running',
    mode: 'manual',
    coordinatorProviderId: null,
    coordinatorModelId: null,
    executionSettings: {
      maxConcurrency: 2,
      maxConcurrentWriteTasks: 1,
      defaultMaxRetries: 2,
      defaultMaxRevisions: 2,
      autoRetryTransientFailures: false,
      defaultTimeoutMs: 60000,
      requireApprovalBeforeRun: true,
      allowWriteActions: false,
      allowOpenCodeAutoApprove: false,
    },
    tasks: [
      {
        id: 't1',
        workflowId,
        projectId,
        title: 'Task 1',
        description: 'Inspect code',
        roleId: 'researcher',
        priority: 'medium',
        status: 'running',
        dependencies: [],
        acceptanceCriteria: ['Done'],
        structuredCriteria: [],
        requiresApproval: false,
        writeAccessRequired: false,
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
      },
    ],
    risks: [],
    planSummary: null,
    finalReport: null,
    history: [],
    createdAt: now,
    updatedAt: now,
    approvedAt: now,
    completedAt: null,
    recoveredAt: null,
    ...overrides,
  };
}

const bridges: OrchestrationEventBridge[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const b of bridges.splice(0)) {
    b.dispose();
  }
});

describe('OrchestrationEventBridge', () => {
  it('throttles high-frequency workflow snapshot updates while flushing status transitions immediately', () => {
    vi.useFakeTimers();
    const bridge = new OrchestrationEventBridge({ workflowThrottleMs: 100 });
    bridges.push(bridge);

    const emitted: WorkflowRecord[] = [];
    const unsub = bridge.onWorkflowUpdated((wf) => emitted.push(wf));

    const wf = makeWorkflow();
    // Initial status signature triggers immediate emission.
    bridge.handleWorkflowUpdated(wf);
    expect(emitted).toHaveLength(1);

    // Repeated log appends with identical status signature coalesce into one trailing emission.
    for (let i = 0; i < 5; i++) {
      bridge.handleWorkflowUpdated({
        ...wf,
        tasks: [
          {
            ...wf.tasks[0]!,
            logs: [
              {
                timestamp: new Date().toISOString(),
                level: 'info',
                source: 'orchestrator',
                message: `Line ${i}`,
              },
            ],
          },
        ],
      });
    }
    expect(emitted).toHaveLength(1);

    vi.advanceTimersByTime(100);
    expect(emitted).toHaveLength(2);
    expect(emitted[1]!.tasks[0]!.logs[0]!.message).toBe('Line 4');

    // Status transition flushes immediately without waiting for throttle window.
    bridge.handleWorkflowUpdated({
      ...wf,
      status: 'completed',
      tasks: [{ ...wf.tasks[0]!, status: 'completed' }],
    });
    expect(emitted).toHaveLength(3);
    expect(emitted[2]!.status).toBe('completed');

    // Listener removal stops future deliveries.
    unsub();
    bridge.handleWorkflowUpdated({
      ...wf,
      status: 'cancelled',
      tasks: [{ ...wf.tasks[0]!, status: 'cancelled' }],
    });
    expect(emitted).toHaveLength(3);
  });

  it('batches and caps execution events, coalesces text_delta, and scrubs secrets', () => {
    vi.useFakeTimers();
    const bridge = new OrchestrationEventBridge({
      executionBatchMs: 80,
      maxBufferedEventsPerTask: 3,
      maxBatchChars: 300,
    });
    bridges.push(bridge);

    const batches: OrchestrationExecutionEventBatch[] = [];
    bridge.onExecutionEventBatch((batch) => batches.push(batch));

    const wf = makeWorkflow();
    bridge.handleWorkflowUpdated(wf);
    const ts = new Date().toISOString();

    // session_started flushes immediately with projectId attached.
    bridge.handleExecutionEvent({
      type: 'session_started',
      runId: 'run-1',
      workflowId: wf.id,
      taskId: 't1',
      providerId: 'codex',
      nativeSessionId: null,
      timestamp: ts,
    });
    expect(batches).toHaveLength(1);
    expect(batches[0]!.projectId).toBe(wf.projectId);

    // Consecutive text_delta events coalesce and scrub secrets.
    bridge.handleExecutionEvent({
      type: 'text_delta',
      runId: 'run-1',
      workflowId: wf.id,
      taskId: 't1',
      providerId: 'codex',
      text: 'Checking key sk-ant-api03-supersecretvalue123456 ',
      timestamp: ts,
    });
    bridge.handleExecutionEvent({
      type: 'text_delta',
      runId: 'run-1',
      workflowId: wf.id,
      taskId: 't1',
      providerId: 'codex',
      text: 'and Authorization: Bearer topsecrettoken99999',
      timestamp: ts,
    });

    // Overflow maxBufferedEventsPerTask (3) with warnings.
    for (let i = 0; i < 4; i++) {
      bridge.handleExecutionEvent({
        type: 'warning',
        runId: 'run-1',
        workflowId: wf.id,
        taskId: 't1',
        providerId: 'codex',
        source: 'stderr',
        message: `Warn ${i}: OPENAI_API_KEY=sk-proj-abc123456789012345`,
        timestamp: ts,
      });
    }

    expect(batches).toHaveLength(1);
    vi.advanceTimersByTime(80);
    expect(batches).toHaveLength(2);

    const secondBatch = batches[1]!;
    expect(secondBatch.events.length).toBeLessThanOrEqual(3);
    expect(secondBatch.truncatedCount).toBeGreaterThan(0);

    const serialized = JSON.stringify(secondBatch);
    expect(serialized).not.toContain('sk-ant-api03-supersecretvalue123456');
    expect(serialized).not.toContain('topsecrettoken99999');
    expect(serialized).not.toContain('sk-proj-abc123456789012345');

    // completed flushes immediately.
    bridge.handleExecutionEvent({
      type: 'completed',
      runId: 'run-1',
      workflowId: wf.id,
      taskId: 't1',
      providerId: 'codex',
      status: 'completed',
      exitCode: 0,
      signal: null,
      summary: 'Finished cleanly',
      error: null,
      durationMs: 120,
      timestamp: ts,
    });
    expect(batches).toHaveLength(3);
  });

  it('syncs headless task activity to AgentActivityService without overwriting interactive PTY slots', () => {
    const activityService = new AgentActivityService(undefined, 0);
    const bridge = new OrchestrationEventBridge({
      agentActivityService: activityService,
      workflowThrottleMs: 0,
      executionBatchMs: 0,
    });
    bridges.push(bridge);

    const wf = makeWorkflow();
    const interactiveSlot: AgentEnvironmentSlot = {
      id: `${wf.projectId}::codex`,
      projectId: wf.projectId,
      providerId: 'codex',
      displayName: 'Codex CLI',
      defaultRoleLabel: 'Researcher',
      workingDirectory: '/tmp/repo',
      terminalId: 'pty-term-1',
      version: '0.1.0',
      executablePath: 'codex',
      installState: 'installed',
      authState: 'authenticated',
      authMethod: 'chatgpt',
      authCheckedAt: new Date().toISOString(),
      terminalState: 'cli_running',
      modelVerificationState: 'unverified',
      executionState: 'idle',
      detail: 'Interactive PTY ready',
      diagnosticWarning: null,
      updatedAt: new Date().toISOString(),
    };
    activityService.syncFromEnvironmentSlot(interactiveSlot);

    bridge.handleWorkflowUpdated(wf);
    bridge.handleExecutionEvent({
      type: 'session_started',
      runId: 'run-1',
      workflowId: wf.id,
      taskId: 't1',
      providerId: 'codex',
      nativeSessionId: null,
      timestamp: new Date().toISOString(),
    });

    const entries = activityService.list(wf.projectId);
    expect(entries).toHaveLength(2);
    const ptyEntry = entries.find((e) => e.id === `${wf.projectId}::codex`);
    const taskEntry = entries.find((e) => e.id === `${wf.projectId}::codex::${wf.id}::t1`);
    expect(ptyEntry?.terminalId).toBe('pty-term-1');
    expect(ptyEntry?.status).toBe('waiting');
    expect(taskEntry?.status).toBe('working');
  });

  it('M5.1-01: isolates concurrent workflow activity with identical task/provider IDs and cleans up on completion, failure, cancellation, settlement, and disposal', () => {
    const activityService = new AgentActivityService(undefined, 0);
    const bridge = new OrchestrationEventBridge({
      agentActivityService: activityService,
      workflowThrottleMs: 0,
      executionBatchMs: 0,
    });
    bridges.push(bridge);

    const projectId = crypto.randomUUID();
    const wfA = makeWorkflow({ projectId });
    const wfB = makeWorkflow({ projectId });

    // Interactive PTY slot must stay intact throughout.
    activityService.syncFromEnvironmentSlot({
      id: `${projectId}::codex`,
      projectId,
      providerId: 'codex',
      displayName: 'Codex CLI',
      defaultRoleLabel: 'Researcher',
      workingDirectory: '/tmp/repo',
      terminalId: 'pty-keep',
      version: '0.1.0',
      executablePath: 'codex',
      installState: 'installed',
      authState: 'authenticated',
      authMethod: 'chatgpt',
      authCheckedAt: new Date().toISOString(),
      terminalState: 'cli_running',
      modelVerificationState: 'unverified',
      executionState: 'idle',
      detail: 'Interactive PTY ready',
      diagnosticWarning: null,
      updatedAt: new Date().toISOString(),
    });

    bridge.handleWorkflowUpdated(wfA);
    bridge.handleWorkflowUpdated(wfB);
    const ts = new Date().toISOString();

    bridge.handleExecutionEvent({
      type: 'session_started',
      runId: 'run-a',
      workflowId: wfA.id,
      taskId: 't1',
      providerId: 'codex',
      nativeSessionId: null,
      timestamp: ts,
    });
    bridge.handleExecutionEvent({
      type: 'session_started',
      runId: 'run-b',
      workflowId: wfB.id,
      taskId: 't1',
      providerId: 'codex',
      nativeSessionId: null,
      timestamp: ts,
    });

    const both = activityService.list(projectId);
    expect(both).toHaveLength(3);
    expect(both.some((e) => e.id === `${projectId}::codex::${wfA.id}::t1`)).toBe(true);
    expect(both.some((e) => e.id === `${projectId}::codex::${wfB.id}::t1`)).toBe(true);

    // Settling wfA removes only wfA's task activity, leaving wfB and interactive PTY intact.
    bridge.handleWorkflowSettled({
      ...wfA,
      status: 'completed',
      tasks: [{ ...wfA.tasks[0]!, status: 'completed' }],
    });
    expect(activityService.list(projectId).map((e) => e.id).sort()).toEqual([
      `${projectId}::codex`,
      `${projectId}::codex::${wfB.id}::t1`,
    ].sort());

    // Post-settlement events for wfA do not recreate stale activity entries.
    bridge.handleExecutionEvent({
      type: 'tool_activity',
      runId: 'run-a',
      workflowId: wfA.id,
      taskId: 't1',
      providerId: 'codex',
      phase: 'start',
      toolName: 'read',
      summary: 'Late event',
      timestamp: ts,
    });
    expect(activityService.list(projectId).some((e) => e.id.includes(wfA.id))).toBe(false);

    // Failure/cancellation completed events remove the task entry.
    bridge.handleExecutionEvent({
      type: 'completed',
      runId: 'run-b',
      workflowId: wfB.id,
      taskId: 't1',
      providerId: 'codex',
      status: 'failed',
      exitCode: 1,
      signal: null,
      summary: 'Failed',
      error: 'boom',
      durationMs: 10,
      timestamp: ts,
    });
    expect(activityService.list(projectId).map((e) => e.id)).toEqual([`${projectId}::codex`]);

    // Dispose removes all remaining bridge-owned task entries while leaving interactive PTY intact.
    const wfC = makeWorkflow({ projectId });
    bridge.handleWorkflowUpdated(wfC);
    bridge.handleExecutionEvent({
      type: 'session_started',
      runId: 'run-c',
      workflowId: wfC.id,
      taskId: 't1',
      providerId: 'codex',
      nativeSessionId: null,
      timestamp: ts,
    });
    expect(activityService.list(projectId)).toHaveLength(2);

    bridge.dispose();
    bridge.dispose(); // idempotent
    expect(activityService.list(projectId).map((e) => e.id)).toEqual([`${projectId}::codex`]);

    // Post-disposal events do not recreate entries.
    bridge.handleExecutionEvent({
      type: 'session_started',
      runId: 'run-c2',
      workflowId: wfC.id,
      taskId: 't1',
      providerId: 'codex',
      nativeSessionId: null,
      timestamp: ts,
    });
    expect(activityService.list(projectId).map((e) => e.id)).toEqual([`${projectId}::codex`]);
  });

  it('M5.1-05: deep-scrubs secrets in reportHistory, evaluationHistory, criteriaResults, missingEvidence, commandsExecuted, and risks without mutating source WorkflowRecord', () => {
    const bridge = new OrchestrationEventBridge({ workflowThrottleMs: 0 });
    bridges.push(bridge);

    const emitted: WorkflowRecord[] = [];
    bridge.onWorkflowUpdated((wf) => emitted.push(wf));

    const ts = new Date().toISOString();
    const secretA = 'sk-ant-api03-historysecret123456';
    const secretB = 'sk-proj-evalhistorysecret123456';
    const secretC = 'Bearer criteria-bearer-secret-999999';
    const secretD = 'ghp_missingevidencegithubsecret123456';
    const secretE = 'OPENAI_API_KEY=sk-proj-cmdsecret1234567890';
    const secretF = 'AIzaSyRiskLeakSecret1234567890abcdef';

    const source = makeWorkflow({
      risks: [`Risk exposes ${secretF}`],
      tasks: [
        {
          ...makeWorkflow().tasks[0]!,
          reportHistory: [
            {
              taskId: 't1',
              providerId: 'codex',
              summary: `Report history ${secretA}`,
              filesModified: [],
              commandsExecuted: [`curl -H "${secretE}"`],
              testResults: [],
              unresolvedIssues: [],
              completionStatus: 'reported_complete',
              exitCode: 0,
              durationMs: 10,
              evidence: ['legit-evidence'],
              rawOutputExcerpt: '',
              createdAt: ts,
            },
          ],
          evaluationHistory: [
            {
              taskId: 't1',
              verdict: 'revision_required',
              summary: `Eval history ${secretB}`,
              criteriaResults: [
                { criterion: 'Check', met: false, evidence: `Failed with ${secretC}` },
              ],
              missingEvidence: [`Missing ${secretD}`],
              revisionFeedback: null,
              evaluatedBy: 'deterministic',
              evaluatedAt: ts,
            },
          ],
          evaluation: {
            taskId: 't1',
            verdict: 'revision_required',
            summary: 'Check failed',
            criteriaResults: [
              { criterion: 'Check', met: false, evidence: `Evidence ${secretC}` },
            ],
            missingEvidence: [`Missing ${secretD}`],
            revisionFeedback: null,
            evaluatedBy: 'deterministic',
            evaluatedAt: ts,
          },
        },
      ],
    });

    bridge.handleWorkflowUpdated(source);
    expect(emitted).toHaveLength(1);
    const outJson = JSON.stringify(emitted[0]!);
    for (const secret of [secretA, secretB, secretC, secretD, 'sk-proj-cmdsecret1234567890', secretF]) {
      expect(outJson).not.toContain(secret);
    }
    expect(outJson).toContain('legit-evidence');

    // Original source WorkflowRecord must remain unmutated.
    expect(source.risks[0]).toContain(secretF);
    expect(source.tasks[0]!.reportHistory![0]!.summary).toContain(secretA);
    expect(source.tasks[0]!.evaluationHistory![0]!.summary).toContain(secretB);
  });

  it('scrubs recovery summaries and disposes idempotently without leaking timers or emissions', () => {
    vi.useFakeTimers();
    const bridge = new OrchestrationEventBridge({ workflowThrottleMs: 100 });
    bridges.push(bridge);

    const summaries: StartupRecoverySummary[] = [];
    const workflows: WorkflowRecord[] = [];
    bridge.onRecoverySummary((s) => summaries.push(s));
    bridge.onWorkflowUpdated((w) => workflows.push(w));

    bridge.publishRecoverySummary({
      scannedWorkflows: 1,
      reconciledWorkflows: 0,
      resumedWorkflowIds: [],
      reports: [],
      warnings: ['Error with sk-ant-api03-leak1234567890'],
    });
    expect(summaries).toHaveLength(1);
    expect(summaries[0]!.warnings![0]).not.toContain('sk-ant-api03-leak1234567890');
    expect(bridge.getLastRecoverySummary()?.warnings?.[0]).not.toContain('sk-ant-api03-leak1234567890');

    const wf = makeWorkflow();
    bridge.handleWorkflowUpdated(wf);
    // Queue a throttled update, then dispose before timer fires.
    bridge.handleWorkflowUpdated({ ...wf, updatedAt: new Date(Date.now() + 1000).toISOString() });
    bridge.dispose();
    bridge.dispose(); // idempotent

    vi.advanceTimersByTime(500);
    expect(workflows).toHaveLength(1);

    // Further events after dispose are ignored.
    bridge.handleWorkflowUpdated({ ...wf, status: 'completed' });
    expect(workflows).toHaveLength(1);
  });

  it('M5.1.1-01: fails closed on deep nesting, shared refs, circular refs, Error/URL/Map/Set, and unknown objects without mutating inputs', () => {
    const deepSecret = 'sk-ant-api03-deepsecret123456';
    const sharedSecret = 'sk-ant-api03-sharedsecret123456';
    const cycleSecret = 'Bearer cycleTokenValue123456789';
    const errorSecret = 'Bearer errTokenValue123456789';
    const causeSecret = 'sk-proj-causeSecret1234567890';
    const urlPass = 'secretUrlPassword123';
    const urlToken = 'sk-ant-api03-urlquerysecret12';
    const mapSecret = 'sk-ant-api03-mapsecret1234567';
    const setSecret = 'sk-ant-api03-setsecret1234567';
    const customSecret = 'sk-ant-api03-customobjsecret1';

    // 1. Depth >= 15 fails closed with [TRUNCATED_DEPTH]
    let nested: Record<string, unknown> = { secret: deepSecret };
    for (let i = 0; i < 16; i += 1) {
      nested = { child: nested };
    }
    const scrubbedNested = scrubStringsDeep(nested);
    const nestedJson = JSON.stringify(scrubbedNested);
    expect(nestedJson).not.toContain(deepSecret);
    expect(nestedJson).toContain('[TRUNCATED_DEPTH]');

    // 2. Shared object referenced in two locations is scrubbed in both
    const sharedObj = { token: sharedSecret, ok: 'keep-me' };
    const withShared = { first: sharedObj, second: sharedObj };
    const scrubbedShared = scrubStringsDeep(withShared);
    expect(JSON.stringify(scrubbedShared)).not.toContain(sharedSecret);
    expect(scrubbedShared.first).not.toBe(sharedObj);
    expect(scrubbedShared.first.token).toBe('[REDACTED]');
    expect(scrubbedShared.second.token).toBe('[REDACTED]');
    expect(sharedObj.token).toBe(sharedSecret);

    // 3. Cyclic object does not throw and produces JSON-serializable scrubbed output
    const cyclic: { label: string; self?: unknown } = { label: `auth ${cycleSecret}` };
    cyclic.self = cyclic;
    const scrubbedCyclic = scrubStringsDeep(cyclic);
    const cyclicJson = JSON.stringify(scrubbedCyclic);
    expect(cyclicJson).not.toContain(cycleSecret);
    expect(cyclicJson).toContain('[CIRCULAR]');
    expect(cyclic.label).toContain(cycleSecret);

    // 4. Error with Bearer token and cause
    const err = new Error(`Request failed with ${errorSecret}`, {
      cause: new Error(`Nested ${causeSecret}`),
    });
    const scrubbedErr = scrubStringsDeep(err) as unknown as {
      name: string;
      message: string;
      cause: { message: string };
    };
    expect(scrubbedErr.message).not.toContain(errorSecret);
    expect(scrubbedErr.cause.message).not.toContain(causeSecret);
    expect(err.message).toContain(errorSecret);

    // 5. URL with password & query secret
    const url = new URL(`https://user:${urlPass}@example.com/cb?key=${urlToken}`);
    const scrubbedUrl = scrubStringsDeep(url) as unknown as string;
    expect(scrubbedUrl).not.toContain(urlPass);
    expect(scrubbedUrl).not.toContain(urlToken);

    // 6. Map and Set
    const secretMap = new Map<string, string>([['k', `val ${mapSecret}`]]);
    const secretSet = new Set<string>([`item ${setSecret}`]);
    const scrubbedMap = scrubStringsDeep(secretMap);
    const scrubbedSet = scrubStringsDeep(secretSet);
    expect(Array.from(scrubbedMap.values())[0]).not.toContain(mapSecret);
    expect(Array.from(scrubbedSet.values())[0]).not.toContain(setSecret);
    expect(Array.from(secretMap.values())[0]).toContain(mapSecret);
    expect(Array.from(secretSet.values())[0]).toContain(setSecret);

    // 7. Date cloning, numeric token preservation, and unknown class instance failing closed
    const originalDate = new Date('2026-01-01T00:00:00.000Z');
    class CustomBox {
      constructor(public readonly secret: string) {}
    }
    const custom = new CustomBox(customSecret);
    const scrubbedCustom = scrubStringsDeep({
      custom,
      createdAt: originalDate,
      inputTokens: 1234,
      outputTokens: 567,
    });
    expect(JSON.stringify(scrubbedCustom)).not.toContain(customSecret);
    expect(scrubbedCustom.custom as unknown).toBe('[UNSUPPORTED_OBJECT]');
    expect(scrubbedCustom.createdAt).toBeInstanceOf(Date);
    expect(scrubbedCustom.createdAt).not.toBe(originalDate);
    expect(scrubbedCustom.createdAt.toISOString()).toBe(originalDate.toISOString());
    expect(scrubbedCustom.inputTokens).toBe(1234);
    expect(scrubbedCustom.outputTokens).toBe(567);

    // 8. End-to-end emission via RecoverySummary / WorkflowUpdated contains none of the secrets
    const bridge = new OrchestrationEventBridge({ workflowThrottleMs: 0 });
    bridges.push(bridge);
    const emittedSummaries: StartupRecoverySummary[] = [];
    bridge.onRecoverySummary((s) => emittedSummaries.push(s));
    bridge.publishRecoverySummary({
      scannedWorkflows: 1,
      reconciledWorkflows: 0,
      resumedWorkflowIds: [],
      reports: [],
      warnings: [
        JSON.stringify(scrubbedNested),
        JSON.stringify(scrubbedCyclic),
        JSON.stringify(scrubbedErr),
        String(scrubbedUrl),
      ],
    });
    const summaryJson = JSON.stringify(emittedSummaries[0]);
    for (const secret of [
      deepSecret,
      sharedSecret,
      cycleSecret,
      errorSecret,
      causeSecret,
      urlPass,
      urlToken,
      mapSecret,
      setSecret,
      customSecret,
    ]) {
      expect(summaryJson).not.toContain(secret);
    }
  });
});
