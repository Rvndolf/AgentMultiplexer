// @vitest-environment jsdom
import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentMultiplexerApi,
  NormalizedExecutionEvent,
  OrchestrationExecutionEventBatch,
  StartupRecoverySummary,
  WorkflowRecord,
} from '@shared/types';
import {
  MAX_EVENTS_PER_TASK,
  useOrchestrationStore,
} from '@renderer/stores/useOrchestrationStore';

function makeWorkflow(projectId: string, overrides: Partial<WorkflowRecord> = {}): WorkflowRecord {
  const now = '2026-01-01T00:00:00.000Z';
  const id = overrides.id ?? crypto.randomUUID();
  return {
    schemaVersion: 2,
    id,
    projectId,
    title: 'Test Workflow',
    objective: 'Run task',
    status: 'awaiting_approval',
    mode: 'manual',
    coordinatorProviderId: null,
    coordinatorModelId: null,
    executionSettings: {
      maxConcurrency: 2,
      maxConcurrentWriteTasks: 1,
      defaultMaxRetries: 2,
      defaultTimeoutMs: 300000,
      requireApprovalBeforeRun: true,
      allowWriteActions: false,
      allowOpenCodeAutoApprove: false,
    },
    tasks: [],
    risks: [],
    planSummary: 'Summary',
    finalReport: null,
    history: [],
    createdAt: now,
    updatedAt: now,
    approvedAt: null,
    completedAt: null,
    ...overrides,
  };
}

describe('Phase 4 Milestone 5.4 — useOrchestrationStore', () => {
  beforeEach(() => {
    useOrchestrationStore.setState({
      workflowsByProject: {},
      workflowsById: {},
      roles: [],
      routingPreviewByWorkflowId: {},
      executionEventsByTaskKey: {},
      truncatedEventsByTaskKey: {},
      recoverySummary: null,
      recoveryBannerDismissed: false,
      isLoadingWorkflows: false,
      isGeneratingDraft: false,
      busyWorkflowIds: {},
      error: null,
    });
  });

  it('isolates workflows per project, bounds execution events, handles bridge updates, and removes discarded drafts', async () => {
    const projectA = crypto.randomUUID();
    const projectB = crypto.randomUUID();
    const wfA = makeWorkflow(projectA, { title: 'Project A WF' });
    const wfB = makeWorkflow(projectB, { title: 'Project B WF' });

    let onWfListener: ((wf: WorkflowRecord) => void) | null = null;
    let onExecListener: ((batch: OrchestrationExecutionEventBatch) => void) | null = null;
    let onRecListener: ((summary: StartupRecoverySummary) => void) | null = null;
    const unsubWf = vi.fn();
    const unsubExec = vi.fn();
    const unsubRec = vi.fn();

    window.agentMultiplexer = {
      app: { getInfo: vi.fn(), selectDirectory: vi.fn(), detectShells: vi.fn() },
      settings: { get: vi.fn(), update: vi.fn() },
      orchestration: {
        listRoles: vi.fn(async () => ({ ok: true as const, data: [] })),
        getRecoverySummary: vi.fn(async () => ({ ok: true as const, data: null })),
        listWorkflows: vi.fn(async (pid: string) => ({
          ok: true as const,
          data: pid === projectA ? [wfA] : [wfB],
        })),
        getWorkflow: vi.fn(),
        generateDraft: vi.fn(),
        createManualDraft: vi.fn(),
        previewRouting: vi.fn(),
        approveWorkflow: vi.fn(),
        discardDraft: vi.fn(async () => ({ ok: true as const, data: undefined })),
        approveTask: vi.fn(),
        startWorkflow: vi.fn(),
        pauseWorkflow: vi.fn(),
        resumeWorkflow: vi.fn(),
        cancelWorkflow: vi.fn(),
        cancelTask: vi.fn(),
        retryTask: vi.fn(),
        resumeRevisionTask: vi.fn(),
        onWorkflowUpdated: (fn: (wf: WorkflowRecord) => void) => {
          onWfListener = fn;
          return unsubWf;
        },
        onExecutionEvent: (fn: (batch: OrchestrationExecutionEventBatch) => void) => {
          onExecListener = fn;
          return unsubExec;
        },
        onRecoverySummary: (fn: (summary: StartupRecoverySummary) => void) => {
          onRecListener = fn;
          return unsubRec;
        },
      },
    } as unknown as AgentMultiplexerApi;

    const cleanup = useOrchestrationStore.getState().initOrchestrationBridge();
    await useOrchestrationStore.getState().loadProjectWorkflows(projectA);
    await useOrchestrationStore.getState().loadProjectWorkflows(projectB);

    expect(useOrchestrationStore.getState().workflowsByProject[projectA]).toHaveLength(1);
    expect(useOrchestrationStore.getState().workflowsByProject[projectB]).toHaveLength(1);

    // Live workflow update
    onWfListener!({ ...wfA, status: 'running' });
    expect(useOrchestrationStore.getState().workflowsById[wfA.id]?.status).toBe('running');

    // Bounded execution event buffer (> MAX_EVENTS_PER_TASK)
    const manyEvents: NormalizedExecutionEvent[] = Array.from(
      { length: MAX_EVENTS_PER_TASK + 25 },
      (_, idx) => ({
        type: 'text_delta',
        runId: 'run-1',
        workflowId: wfA.id,
        taskId: 't1',
        providerId: 'codex',
        text: `chunk-${idx}`,
        timestamp: '2026-01-01T00:00:00.000Z',
      }),
    );
    onExecListener!({
      projectId: projectA,
      workflowId: wfA.id,
      taskId: 't1',
      events: manyEvents,
      truncatedCount: 5,
    });

    const taskKey = `${wfA.id}::t1`;
    expect(useOrchestrationStore.getState().executionEventsByTaskKey[taskKey]).toHaveLength(
      MAX_EVENTS_PER_TASK,
    );
    expect(useOrchestrationStore.getState().truncatedEventsByTaskKey[taskKey]).toBe(30);

    // Recovery summary
    onRecListener!({
      scannedWorkflows: 2,
      reconciledWorkflows: 1,
      resumedWorkflowIds: [],
      reports: [],
    });
    expect(useOrchestrationStore.getState().recoverySummary?.reconciledWorkflows).toBe(1);

    // Discard draft removes only wfA
    const discarded = await useOrchestrationStore.getState().discardDraft(projectA, wfA.id);
    expect(discarded).toBe(true);
    expect(useOrchestrationStore.getState().workflowsById[wfA.id]).toBeUndefined();
    expect(useOrchestrationStore.getState().workflowsByProject[projectA]).toHaveLength(0);
    expect(useOrchestrationStore.getState().workflowsByProject[projectB]).toHaveLength(1);

    cleanup();
    expect(unsubWf).toHaveBeenCalledTimes(1);
    expect(unsubExec).toHaveBeenCalledTimes(1);
    expect(unsubRec).toHaveBeenCalledTimes(1);
  });
});
