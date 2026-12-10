// @vitest-environment jsdom
import crypto from 'node:crypto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  AgentEnvironmentSlot,
  ChatThread,
  ProjectMetadata,
  WorkflowRecord,
  WorkflowRoutingPreview,
} from '@shared/types';
import { ChatWorkspacePanel } from '@renderer/features/chat/ChatWorkspacePanel';

function makeProject(): ProjectMetadata {
  return {
    id: crypto.randomUUID(),
    name: 'DemoRepo',
    rootPath: '/tmp/demo-repo',
    defaultBranch: 'main',
    gitStatus: null,
    worktrees: [],
    addedAt: '2026-01-01T00:00:00.000Z',
    lastOpenedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeWorkflow(projectId: string): WorkflowRecord {
  const wfId = crypto.randomUUID();
  return {
    schemaVersion: 2,
    id: wfId,
    projectId,
    title: 'Implement Feature X',
    objective: 'Build and review Feature X',
    status: 'awaiting_approval',
    mode: 'coordinator',
    coordinatorProviderId: 'anthropic',
    coordinatorModelId: 'claude-sonnet-4-5',
    executionSettings: {
      maxConcurrency: 2,
      maxConcurrentWriteTasks: 1,
      defaultMaxRetries: 2,
      defaultTimeoutMs: 300000,
      requireApprovalBeforeRun: true,
      allowWriteActions: false,
      allowOpenCodeAutoApprove: false,
    },
    tasks: [
      {
        id: 't1',
        workflowId: wfId,
        projectId,
        title: 'Inspect codebase',
        description: 'Read existing modules',
        roleId: 'researcher',
        priority: 'medium',
        status: 'pending',
        dependencies: [],
        acceptanceCriteria: ['Report file paths'],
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
        createdAt: '2026-01-01T00:00:00.000Z',
        startedAt: null,
        completedAt: null,
      },
      {
        id: 't2',
        workflowId: wfId,
        projectId,
        title: 'Write implementation',
        description: 'Edit target module',
        roleId: 'developer',
        priority: 'high',
        status: 'pending',
        dependencies: ['t1'],
        acceptanceCriteria: ['Changes compile cleanly'],
        requiresApproval: true,
        writeAccessRequired: true,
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
        createdAt: '2026-01-01T00:00:00.000Z',
        startedAt: null,
        completedAt: null,
      },
    ],
    risks: ['Check backward compatibility'],
    planSummary: 'Two-step plan with explicit write approval.',
    finalReport: null,
    history: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    approvedAt: null,
    completedAt: null,
  };
}

describe('Phase 4 Milestone 5.4 — Chatbox Workflow Creation & Approval UI', () => {
  it('offers Manual Workflow & Settings CTA when coordinator is unconfigured without firing AI planning', async () => {
    const project = makeProject();
    const generateDraft = vi.fn(async () => true);
    const createManualDraft = vi.fn(async () => true);
    const navigateToSettings = vi.fn();
    const environments: AgentEnvironmentSlot[] = [];

    render(
      <ChatWorkspacePanel
        project={project}
        thread={{
          schemaVersion: 1,
          id: crypto.randomUUID(),
          projectId: project.id,
          title: 'DemoRepo Chat',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          messages: [],
        }}
        environments={environments}
        isLoading={false}
        isSubmitting={false}
        error={null}
        onClearError={() => {}}
        onSubmitPrompt={async () => true}
        onClearThread={async () => {}}
        onOpenDevTerminals={() => {}}
        coordinatorConfigured={false}
        onNavigateToSettings={navigateToSettings}
        onGenerateDraft={generateDraft}
        onCreateManualDraft={createManualDraft}
      />,
    );

    // Switch to Plan Workflow mode while unconfigured
    fireEvent.click(screen.getByRole('button', { name: 'Plan Workflow' }));
    expect(
      screen.getByText(/Coordinator API key is not configured/i),
    ).toBeTruthy();

    const generateBtn = screen.getByRole('button', { name: 'Generate Plan' }) as HTMLButtonElement;
    expect(generateBtn.disabled).toBe(true);
    expect(generateDraft).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Configure Coordinator' }));
    expect(navigateToSettings).toHaveBeenCalledTimes(1);

    // Open Manual Workflow modal and submit without any API key
    fireEvent.click(screen.getByRole('button', { name: 'Manual Workflow' }));
    expect(screen.getByRole('dialog', { name: 'Create manual workflow' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Workflow Title'), {
      target: { value: 'Manual Audit' },
    });
    fireEvent.change(screen.getByLabelText('Objective'), {
      target: { value: 'Inspect src/main' },
    });
    fireEvent.change(screen.getByLabelText('Task 1 title'), {
      target: { value: 'Read entry point' },
    });
    fireEvent.change(screen.getByLabelText('Task 1 description'), {
      target: { value: 'Summarize bootstrap flow' },
    });
    fireEvent.change(screen.getByLabelText('Task 1 acceptance criterion'), {
      target: { value: 'Includes file path' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Create Manual Draft' }));
    await waitFor(() => {
      expect(createManualDraft).toHaveBeenCalledTimes(1);
    });
    expect(createManualDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Manual Audit',
        objective: 'Inspect src/main',
        tasks: [
          expect.objectContaining({
            roleId: 'researcher',
            writeAccessRequired: false,
          }),
        ],
      }),
    );
  });

  it('renders inline WorkflowCard with unchecked write-task approvals, routing preview, approve, and discard', async () => {
    const project = makeProject();
    const wf = makeWorkflow(project.id);
    const thread: ChatThread = {
      schemaVersion: 1,
      id: crypto.randomUUID(),
      projectId: project.id,
      title: 'DemoRepo Chat',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      messages: [
        {
          id: crypto.randomUUID(),
          threadId: 'th-1',
          projectId: project.id,
          role: 'agent',
          authorLabel: 'Coordinator Agent',
          status: 'completed',
          content: 'Draft ready.',
          workflowId: wf.id,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    };

    const preview: WorkflowRoutingPreview = {
      workflowId: wf.id,
      projectId: project.id,
      generatedAt: '2026-01-01T00:00:00.000Z',
      tasks: [
        {
          taskId: 't1',
          roleId: 'researcher',
          writeAccessRequired: false,
          routed: true,
          providerId: 'codex',
          accountId: null,
          reason: 'Best read-only match',
          considered: [],
        },
        {
          taskId: 't2',
          roleId: 'developer',
          writeAccessRequired: true,
          routed: true,
          providerId: 'codex',
          accountId: null,
          reason: 'Supports workspace-write',
          considered: [],
        },
      ],
    };

    const onPreviewRouting = vi.fn(async () => {});
    const onApproveWorkflow = vi.fn(async () => {});
    const onDiscardDraft = vi.fn(async () => {});

    const { rerender } = render(
      <ChatWorkspacePanel
        project={project}
        thread={thread}
        environments={[]}
        isLoading={false}
        isSubmitting={false}
        error={null}
        onClearError={() => {}}
        onSubmitPrompt={async () => true}
        onClearThread={async () => {}}
        onOpenDevTerminals={() => {}}
        workflowsById={{ [wf.id]: wf }}
        routingPreviewByWorkflowId={{ [wf.id]: preview }}
        coordinatorConfigured={true}
        onGenerateDraft={async () => true}
        onCreateManualDraft={async () => true}
        onPreviewRouting={onPreviewRouting}
        onApproveWorkflow={onApproveWorkflow}
        onDiscardDraft={onDiscardDraft}
      />,
    );

    expect(screen.getByTestId(`workflow-card-${wf.id}`)).toBeTruthy();
    expect(screen.getByText(/Routed -> codex: Best read-only match/)).toBeTruthy();

    // Write-task approval checkbox MUST start unchecked
    const writeCheckbox = screen.getByLabelText(
      /Approve write access for/i,
    ) as HTMLInputElement;
    expect(writeCheckbox.checked).toBe(false);

    // Approving without checking write tasks must pass allowWriteActions: false
    fireEvent.click(screen.getByRole('button', { name: 'Approve Plan' }));
    await waitFor(() => {
      expect(onApproveWorkflow).toHaveBeenCalledWith(wf.id, {
        allowWriteActions: false,
        approveWriteTaskIds: [],
      });
    });

    // Checking write task explicitly passes allowWriteActions: true and approveWriteTaskIds: ['t2']
    fireEvent.click(writeCheckbox);
    expect(writeCheckbox.checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Approve Plan' }));
    await waitFor(() => {
      expect(onApproveWorkflow).toHaveBeenLastCalledWith(wf.id, {
        allowWriteActions: true,
        approveWriteTaskIds: ['t2'],
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Preview Routing' }));
    expect(onPreviewRouting).toHaveBeenCalledWith(wf.id);

    fireEvent.click(screen.getByRole('button', { name: 'Discard Draft' }));
    expect(onDiscardDraft).toHaveBeenCalledWith(wf.id);

    // Switching to a different workflow.id resets the write-task checkbox to unchecked
    const wf2 = makeWorkflow(project.id);
    const thread2: ChatThread = {
      ...thread,
      messages: [{ ...thread.messages[0]!, workflowId: wf2.id }],
    };
    rerender(
      <ChatWorkspacePanel
        project={project}
        thread={thread2}
        environments={[]}
        isLoading={false}
        isSubmitting={false}
        error={null}
        onClearError={() => {}}
        onSubmitPrompt={async () => true}
        onClearThread={async () => {}}
        onOpenDevTerminals={() => {}}
        workflowsById={{ [wf2.id]: wf2 }}
        routingPreviewByWorkflowId={{}}
        coordinatorConfigured={true}
        onGenerateDraft={async () => true}
        onCreateManualDraft={async () => true}
        onPreviewRouting={onPreviewRouting}
        onApproveWorkflow={onApproveWorkflow}
        onDiscardDraft={onDiscardDraft}
      />,
    );
    const writeCheckbox2 = screen.getByLabelText(
      /Approve write access for/i,
    ) as HTMLInputElement;
    expect(writeCheckbox2.checked).toBe(false);
  });
});
