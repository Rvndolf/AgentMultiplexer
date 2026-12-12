import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileCode2,
  Pause,
  Play,
  Route,
  ShieldAlert,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  WorkflowRecord,
  WorkflowRoutingPreview,
  WorkflowStatus,
  WorkflowTaskStatus,
} from '@shared/types';

export interface WorkflowApprovalChoice {
  allowWriteActions: boolean;
  approveWriteTaskIds: string[];
}

export interface WorkflowCardProps {
  workflow: WorkflowRecord;
  routingPreview?: WorkflowRoutingPreview | null;
  isBusy?: boolean;
  onPreviewRouting: () => Promise<void> | void;
  onApproveWorkflow: (choice: WorkflowApprovalChoice) => Promise<void> | void;
  onApproveAndStart?: (choice: WorkflowApprovalChoice) => Promise<void> | void;
  onStartWorkflow: () => Promise<void> | void;
  onDiscardDraft: () => Promise<void> | void;
  onPauseWorkflow: () => Promise<void> | void;
  onResumeWorkflow: () => Promise<void> | void;
  onCancelWorkflow: () => Promise<void> | void;
  onApproveTask: (taskId: string) => Promise<void> | void;
  onInspectTask?: (taskId: string) => void;
  onOpenFile?: (relativePath: string) => void;
}

function workflowStatusBadgeClass(status: WorkflowStatus): string {
  switch (status) {
    case 'completed':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    case 'running':
      return 'border-sky-500/30 bg-sky-500/15 text-sky-300';
    case 'paused':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
    case 'failed':
      return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
    case 'cancelled':
      return 'border-zinc-600 bg-zinc-800/80 text-zinc-400';
    case 'awaiting_approval':
    case 'draft':
    default:
      return 'border-violet-500/30 bg-violet-500/10 text-violet-300';
  }
}

function taskStatusBadgeClass(status: WorkflowTaskStatus): string {
  switch (status) {
    case 'completed':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    case 'running':
    case 'assigned':
    case 'evaluating':
      return 'border-sky-500/30 bg-sky-500/15 text-sky-300';
    case 'awaiting_approval':
    case 'revision_required':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
    case 'failed':
    case 'blocked':
      return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
    case 'cancelled':
      return 'border-zinc-700 bg-zinc-800/70 text-zinc-400';
    default:
      return 'border-white/[0.1] bg-white/[0.04] text-zinc-300';
  }
}

export function WorkflowCard({
  workflow,
  routingPreview = null,
  isBusy = false,
  onPreviewRouting,
  onApproveWorkflow,
  onApproveAndStart,
  onStartWorkflow,
  onDiscardDraft,
  onPauseWorkflow,
  onResumeWorkflow,
  onCancelWorkflow,
  onApproveTask,
  onInspectTask,
  onOpenFile,
}: WorkflowCardProps) {
  // Explicit per-task write approvals MUST always initialize unchecked.
  const [selectedWriteTaskIds, setSelectedWriteTaskIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSelectedWriteTaskIds({});
  }, [workflow.id]);

  const completedCount = workflow.tasks.filter((t) => t.status === 'completed').length;
  const isDraftOrApproval =
    workflow.status === 'draft' || workflow.status === 'awaiting_approval';
  const isApproved = Boolean(workflow.approvedAt);
  const canStart = isApproved && workflow.status === 'awaiting_approval';
  const canPause = workflow.status === 'running';
  const canResume = workflow.status === 'paused';
  const canCancel =
    workflow.status === 'draft' ||
    workflow.status === 'awaiting_approval' ||
    workflow.status === 'running' ||
    workflow.status === 'paused';

  const previewByTaskId = new Map(
    (routingPreview?.tasks ?? []).map((entry) => [entry.taskId, entry]),
  );

  const buildApprovalChoice = (): WorkflowApprovalChoice => {
    const approveWriteTaskIds = workflow.tasks
      .filter((t) => t.writeAccessRequired && t.requiresApproval && selectedWriteTaskIds[t.id])
      .map((t) => t.id);
    return {
      allowWriteActions: approveWriteTaskIds.length > 0,
      approveWriteTaskIds,
    };
  };

  return (
    <div
      data-testid={`workflow-card-${workflow.id}`}
      className="mt-3 rounded-lg border border-white/[0.09] bg-[#0b0d10] p-3 text-xs text-zinc-200"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/[0.06] pb-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-zinc-100">{workflow.title}</span>
            <span className="rounded border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 text-[10px] uppercase text-zinc-400">
              {workflow.mode}
            </span>
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${workflowStatusBadgeClass(
                workflow.status,
              )}`}
            >
              {workflow.status}
            </span>
          </div>
          {workflow.planSummary && (
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
              {workflow.planSummary}
            </p>
          )}
        </div>
        <div className="shrink-0 font-mono text-[11px] text-zinc-400">
          {completedCount}/{workflow.tasks.length} completed
        </div>
      </div>

      {workflow.risks.length > 0 && (
        <div className="mt-2.5 rounded border border-amber-500/25 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
          <div className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            Plan Risks
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {workflow.risks.map((risk, idx) => (
              <li key={idx}>{risk}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-2.5 space-y-2">
        {workflow.tasks.map((task) => {
          const preview = previewByTaskId.get(task.id);
          const needsDraftWriteCheckbox =
            isDraftOrApproval && task.writeAccessRequired && task.requiresApproval;
          const needsRuntimeApproval =
            (workflow.status === 'running' || workflow.status === 'paused') &&
            task.status === 'awaiting_approval';

          return (
            <div
              key={task.id}
              className="rounded-md border border-white/[0.07] bg-[#11141b] p-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[10px] text-zinc-500">{task.id}</span>
                  <span className="font-medium text-zinc-100">{task.title}</span>
                  <span
                    className={`rounded border px-1.5 py-0.2 text-[10px] ${taskStatusBadgeClass(
                      task.status,
                    )}`}
                  >
                    {task.status}
                  </span>
                  <span className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.2 text-[10px] text-zinc-400">
                    {task.roleId}
                  </span>
                  <span
                    className={`rounded border px-1.5 py-0.2 text-[10px] ${
                      task.writeAccessRequired
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                        : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                    }`}
                  >
                    {task.writeAccessRequired ? 'Write' : 'Read-Only'}
                  </span>
                </div>

                {onInspectTask && (
                  <button
                    type="button"
                    onClick={() => onInspectTask(task.id)}
                    className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/[0.07]"
                  >
                    <Eye className="h-3 w-3" />
                    Inspect
                  </button>
                )}
              </div>

              <p className="mt-1 text-[11px] text-zinc-400">{task.description}</p>

              {task.dependencies.length > 0 && (
                <div className="mt-1 text-[10px] text-zinc-500">
                  Depends on:{' '}
                  <span className="font-mono text-zinc-400">{task.dependencies.join(', ')}</span>
                </div>
              )}

              {task.acceptanceCriteria.length > 0 && (
                <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[10px] text-zinc-400">
                  {task.acceptanceCriteria.map((criterion, idx) => (
                    <li key={idx}>{criterion}</li>
                  ))}
                </ul>
              )}

              {preview && (
                <div
                  className={`mt-1.5 rounded border px-2 py-1 text-[10px] ${
                    preview.routed
                      ? 'border-sky-500/25 bg-sky-500/10 text-sky-200'
                      : 'border-rose-500/25 bg-rose-500/10 text-rose-200'
                  }`}
                >
                  {preview.routed
                    ? `Routed -> ${preview.providerId}${preview.accountId ? ` (account ${preview.accountId.slice(0, 8)})` : ''}: ${preview.reason}`
                    : `Unroutable: ${preview.reason}`}
                </div>
              )}

              {needsDraftWriteCheckbox && (
                <label className="mt-2 flex items-center gap-2 rounded border border-amber-500/25 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedWriteTaskIds[task.id])}
                    onChange={(event) =>
                      setSelectedWriteTaskIds((prev) => ({
                        ...prev,
                        [task.id]: event.target.checked,
                      }))
                    }
                    className="h-3.5 w-3.5 rounded border-amber-400/50 bg-[#0b0d10] accent-amber-500"
                  />
                  <span>Approve write access for &ldquo;{task.title}&rdquo;</span>
                </label>
              )}

              {needsRuntimeApproval && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                    Task requires explicit write approval before dispatch.
                  </span>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onApproveTask(task.id)}
                    className="rounded bg-amber-500 px-2 py-0.5 text-[11px] font-medium text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
                  >
                    Approve Write Task
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {workflow.finalReport && (
        <div className="mt-2.5 rounded border border-white/[0.08] bg-[#11141b] p-2.5 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-zinc-200">
              Final Report ({workflow.finalReport.outcome})
            </span>
            <span className="font-mono text-[10px] text-zinc-400">
              {workflow.finalReport.completedTaskIds.length} completed ·{' '}
              {workflow.finalReport.failedTaskIds.length} failed ·{' '}
              {workflow.finalReport.blockedTaskIds.length} blocked
            </span>
          </div>
          <p className="mt-1 text-zinc-400">{workflow.finalReport.summary}</p>
          {workflow.finalReport.providersUsed.length > 0 && (
            <div className="mt-1 text-[10px] text-zinc-500">
              Providers: {workflow.finalReport.providersUsed.join(', ')}
            </div>
          )}
          <div className="mt-1.5">
            {workflow.finalReport.filesModified.length === 0 ? (
              <span className="text-[10px] text-zinc-500">No files modified.</span>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {workflow.finalReport.filesModified.map((filePath) =>
                  onOpenFile ? (
                    <button
                      key={filePath}
                      type="button"
                      onClick={() => onOpenFile(filePath)}
                      className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] text-sky-200 hover:bg-sky-500/20"
                    >
                      <FileCode2 className="h-3 w-3" />
                      {filePath}
                    </button>
                  ) : (
                    <span
                      key={filePath}
                      className="rounded border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-zinc-300"
                    >
                      {filePath}
                    </span>
                  ),
                )}
              </div>
            )}
          </div>
          {workflow.finalReport.remainingIssues.length > 0 && (
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[10px] text-amber-300">
              {workflow.finalReport.remainingIssues.map((issue, idx) => (
                <li key={idx}>{issue}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5">
        {isDraftOrApproval && (
          <>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onPreviewRouting()}
              className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40"
            >
              <Route className="h-3 w-3 text-sky-400" />
              Preview Routing
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onApproveWorkflow(buildApprovalChoice())}
              className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
            >
              <CheckCircle2 className="h-3 w-3" />
              Approve Plan
            </button>

            {onApproveAndStart && !canStart && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onApproveAndStart(buildApprovalChoice())}
                className="inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-[11px] font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-40"
              >
                <Play className="h-3 w-3" />
                Approve & Start
              </button>
            )}

            {canStart && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onStartWorkflow()}
                className="inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-[11px] font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-40"
              >
                <Play className="h-3 w-3" />
                Start Workflow
              </button>
            )}

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onDiscardDraft()}
              className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" />
              Discard Draft
            </button>
          </>
        )}

        {canPause && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void onPauseWorkflow()}
            className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
          >
            <Pause className="h-3 w-3" />
            Pause
          </button>
        )}

        {canResume && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void onResumeWorkflow()}
            className="inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-[11px] font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-40"
          >
            <Play className="h-3 w-3" />
            Resume
          </button>
        )}

        {canCancel && !isDraftOrApproval && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void onCancelWorkflow()}
            className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
          >
            <Square className="h-3 w-3" />
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
