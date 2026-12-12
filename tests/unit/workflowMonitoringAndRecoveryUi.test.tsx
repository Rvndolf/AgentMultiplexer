// @vitest-environment jsdom
import crypto from 'node:crypto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentMultiplexerApi,
  OrchestratedTask,
  ProjectMetadata,
  StartupRecoverySummary,
  WorkflowRecord,
} from '@shared/types';
import { StartupRecoveryBanner } from '@renderer/features/orchestration/StartupRecoveryBanner';
import { TaskDetailPanel } from '@renderer/features/orchestration/TaskDetailPanel';
import { WorkflowsView } from '@renderer/features/orchestration/WorkflowsView';
import { useOrchestrationStore } from '@renderer/stores/useOrchestrationStore';
import { useProjectStore } from '@renderer/stores/useProjectStore';

function makeTask(
  workflowId: string,
  projectId: string,
  overrides: Partial<OrchestratedTask> = {},
): OrchestratedTask {
  return {
    id: 't1',
    workflowId,
    projectId,
    title: 'Implement module',
    description: 'Update src/app.ts',
    roleId: 'developer',
    priority: 'medium',
    status: 'revision_required',
    dependencies: [],
    acceptanceCriteria: ['src/app.ts updated'],
    requiresApproval: false,
    writeAccessRequired: true,
    assignedProviderId: 'codex',
    assignedAccountId: null,
    assignmentReason: 'Best write match',
    executionRunId: 'run-1',
    associatedTerminalId: null,
    nativeSessionId: 'thread-1',
    retryCount: 0,
    maxRetries: 2,
    revisionCount: 1,
    maxRevisions: 2,
    revisionFeedback: 'Missing test evidence',
    report: {
      taskId: 't1',
      providerId: 'codex',
      summary: 'Updated src/app.ts',
      filesModified: ['src/app.ts'],
      commandsExecuted: ['git status'],
      testResults: [],
      unresolvedIssues: [],
      completionStatus: 'reported_complete',
      exitCode: 0,
      durationMs: 1200,
      evidence: ['Edited src/app.ts'],
      rawOutputExcerpt: 'ok',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    evaluation: {
      taskId: 't1',
      verdict: 'revision_required',
      outcomeClass: 'incomplete',
      summary: 'Test evidence missing.',
      criteriaResults: [
        {
          criterion: 'All tests pass',
          met: false,
          status: 'not_met',
          evidence: 'No test run recorded.',
        },
      ],
      missingEvidence: ['Unit test output'],
      revisionFeedback: 'Run npm test',
      evaluatedBy: 'deterministic',
      evaluatedAt: '2026-01-01T00:00:00.000Z',
    },
    error: null,
    logs: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: '2026-01-01T00:00:00.000Z',
    completedAt: null,
    ...overrides,
  };
}

function makeWorkflow(projectId: string, overrides: Partial<WorkflowRecord> = {}): WorkflowRecord {
  const id = overrides.id ?? crypto.randomUUID();
  return {
    schemaVersion: 2,
    id,
    projectId,
    title: 'Recovery & Monitoring Workflow',
    objective: 'Verify UI monitoring',
    status: 'completed',
    mode: 'manual',
    coordinatorProviderId: null,
    coordinatorModelId: null,
    executionSettings: {
      maxConcurrency: 2,
      maxConcurrentWriteTasks: 1,
      defaultMaxRetries: 2,
      defaultTimeoutMs: 300000,
      requireApprovalBeforeRun: true,
      allowWriteActions: true,
      allowOpenCodeAutoApprove: false,
    },
    tasks: [makeTask(id, projectId, { status: 'completed' })],
    risks: [],
    planSummary: 'Plan summary',
    finalReport: {
      workflowId: id,
      outcome: 'completed',
      summary: 'Completed cleanly.',
      completedTaskIds: ['t1'],
      failedTaskIds: [],
      blockedTaskIds: [],
      providersUsed: ['codex'],
      filesModified: ['src/app.ts'],
      remainingIssues: [],
      generatedAt: '2026-01-01T00:01:00.000Z',
    },
    history: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:01:00.000Z',
    approvedAt: '2026-01-01T00:00:00.000Z',
    completedAt: '2026-01-01T00:01:00.000Z',
    ...overrides,
  };
}

describe('Phase 4 Milestone 5.5 — Execution Monitoring & Recovery UI', () => {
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

  it('renders StartupRecoveryBanner with corrupt file warnings and manual resume action', async () => {
    const projectId = crypto.randomUUID();
    const workflowId = crypto.randomUUID();
    const onResume = vi.fn(async () => {});
    const onDismiss = vi.fn();

    const summary: StartupRecoverySummary = {
      scannedWorkflows: 2,
      reconciledWorkflows: 1,
      resumedWorkflowIds: [],
      reports: [
        {
          workflowId,
          projectId,
          previousStatus: 'running',
          newStatus: 'running',
          reconciled: true,
          needsResume: true,
          resumed: false,
          taskActions: [],
          summary: '1 interrupted task requeued.',
          recoveredAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      skippedCorruptFiles: [
        {
          projectId,
          fileName: 'corrupt.json',
          failureKind: 'corrupt_file',
          message: 'Unexpected token',
        },
      ],
    };

    render(
      <StartupRecoveryBanner
        summary={summary}
        dismissed={false}
        onResumeWorkflow={onResume}
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByTestId('startup-recovery-banner')).toBeTruthy();
    expect(screen.getByText(/1 reconciled of 2 scanned/)).toBeTruthy();
    expect(screen.getByText(/corrupt\.json/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Resume Workflow' }));
    expect(onResume).toHaveBeenCalledWith(projectId, workflowId);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss recovery banner' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders TaskDetailPanel with bounded stream truncation, honest empty test results, clickable files, and revision action', async () => {
    const projectId = crypto.randomUUID();
    const wf = makeWorkflow(projectId, { status: 'running', completedAt: null, finalReport: null });
    const task = makeTask(wf.id, projectId, { status: 'revision_required' });
    const onOpenFile = vi.fn();
    const onResumeRevision = vi.fn(async () => {});

    render(
      <TaskDetailPanel
        workflow={wf}
        task={task}
        executionEvents={[
          {
            type: 'text_delta',
            runId: 'run-1',
            workflowId: wf.id,
            taskId: task.id,
            providerId: 'codex',
            text: 'Streaming chunk',
            timestamp: '2026-01-01T00:00:00.000Z',
          },
        ]}
        truncatedEventsCount={12}
        onApproveTask={async () => {}}
        onCancelTask={async () => {}}
        onRetryTask={async () => {}}
        onResumeRevisionTask={onResumeRevision}
        onOpenFile={onOpenFile}
      />,
    );

    expect(screen.getByText('12 earlier execution event(s) truncated')).toBeTruthy();
    expect(screen.getByText('Streaming chunk')).toBeTruthy();
    expect(screen.getByText('No automated test results reported.')).toBeTruthy();
    expect(screen.getByText(/Missing evidence: Unit test output/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'src/app.ts' }));
    expect(onOpenFile).toHaveBeenCalledWith('src/app.ts');

    fireEvent.change(screen.getByPlaceholderText('Optional revision guidance...'), {
      target: { value: 'Add unit tests' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Resume Revision' }));
    expect(onResumeRevision).toHaveBeenCalledWith('t1', 'Add unit tests');

    // Cancelled workflow must NOT offer Retry Task or Resume Revision
    const cancelledWf = makeWorkflow(projectId, { status: 'cancelled' });
    const failedTask = makeTask(cancelledWf.id, projectId, { status: 'failed' });
    render(
      <TaskDetailPanel
        workflow={cancelledWf}
        task={failedTask}
        executionEvents={[]}
        onApproveTask={async () => {}}
        onCancelTask={async () => {}}
        onRetryTask={async () => {}}
        onResumeRevisionTask={async () => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Retry Task' })).toBeNull();
  });

  it('renders WorkflowsView, inspects tasks, and opens modified files from final report in Workspace', async () => {
    const project: ProjectMetadata = {
      id: crypto.randomUUID(),
      name: 'RepoAlpha',
      rootPath: '/tmp/repo-alpha',
      defaultBranch: 'main',
      gitStatus: null,
      worktrees: [],
      addedAt: '2026-01-01T00:00:00.000Z',
      lastOpenedAt: '2026-01-01T00:00:00.000Z',
    };
    const wf = makeWorkflow(project.id);

    useProjectStore.setState({
      projects: [project],
      activeProjectId: project.id,
    });

    window.agentMultiplexer = {
      app: { getInfo: vi.fn(), selectDirectory: vi.fn(), detectShells: vi.fn() },
      settings: { get: vi.fn(), update: vi.fn() },
      orchestration: {
        listRoles: vi.fn(async () => ({ ok: true as const, data: [] })),
        getRecoverySummary: vi.fn(async () => ({ ok: true as const, data: null })),
        listWorkflows: vi.fn(async () => ({ ok: true as const, data: [wf] })),
        getWorkflow: vi.fn(),
        generateDraft: vi.fn(),
        createManualDraft: vi.fn(),
        previewRouting: vi.fn(),
        approveWorkflow: vi.fn(),
        discardDraft: vi.fn(),
        approveTask: vi.fn(),
        startWorkflow: vi.fn(),
        pauseWorkflow: vi.fn(),
        resumeWorkflow: vi.fn(),
        cancelWorkflow: vi.fn(),
        cancelTask: vi.fn(),
        retryTask: vi.fn(),
        resumeRevisionTask: vi.fn(),
        onWorkflowUpdated: () => () => {},
        onExecutionEvent: () => () => {},
        onRecoverySummary: () => () => {},
      },
    } as unknown as AgentMultiplexerApi;

    const onOpenFileInWorkspace = vi.fn(async () => {});
    render(
      <WorkflowsView
        onOpenFileInWorkspace={onOpenFileInWorkspace}
        onNavigateToSettings={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId(`workflow-card-${wf.id}`)).toBeTruthy();
    });

    // Click modified file in Final Report
    fireEvent.click(screen.getByRole('button', { name: 'src/app.ts' }));
    expect(onOpenFileInWorkspace).toHaveBeenCalledWith(project.id, 'src/app.ts');

    // Open TaskDetailPanel via Inspect
    fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    expect(screen.getByTestId('task-detail-t1')).toBeTruthy();
  });
});
