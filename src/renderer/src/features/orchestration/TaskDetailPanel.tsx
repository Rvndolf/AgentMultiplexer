import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import type {
  NormalizedExecutionEvent,
  OrchestratedTask,
  WorkflowRecord,
} from '@shared/types';

interface TaskDetailPanelProps {
  workflow: WorkflowRecord;
  task: OrchestratedTask;
  executionEvents: NormalizedExecutionEvent[];
  truncatedEventsCount?: number;
  isBusy?: boolean;
  onClose?: () => void;
  onApproveTask: (taskId: string) => Promise<void> | void;
  onCancelTask: (taskId: string) => Promise<void> | void;
  onRetryTask: (taskId: string) => Promise<void> | void;
  onResumeRevisionTask: (taskId: string, feedback?: string) => Promise<void> | void;
  onOpenFile?: (relativePath: string) => void;
}

function formatExecutionEvent(event: NormalizedExecutionEvent): string {
  switch (event.type) {
    case 'session_started':
      return `[session_started] provider=${event.providerId}${event.nativeSessionId ? ` session=${event.nativeSessionId}` : ''}`;
    case 'text_delta':
      return event.text;
    case 'tool_activity':
      return `[tool:${event.phase}] ${event.toolName} — ${event.summary}${event.filePath ? ` (${event.filePath})` : ''}`;
    case 'warning':
      return `[warning] ${event.message}`;
    case 'usage':
      return `[usage] in=${event.usage.inputTokens ?? 0} out=${event.usage.outputTokens ?? 0}`;
    case 'completed':
      return `[completed:${event.status}] exit=${event.exitCode ?? 'null'} duration=${event.durationMs}ms${event.error ? ` error=${event.error}` : ''}`;
  }
}

export function TaskDetailPanel({
  workflow,
  task,
  executionEvents,
  truncatedEventsCount = 0,
  isBusy = false,
  onClose,
  onApproveTask,
  onCancelTask,
  onRetryTask,
  onResumeRevisionTask,
  onOpenFile,
}: TaskDetailPanelProps) {
  const [revisionInput, setRevisionInput] = useState('');

  const canApprove = task.status === 'awaiting_approval';
  const canCancel =
    task.status === 'ready' ||
    task.status === 'assigned' ||
    task.status === 'running' ||
    task.status === 'evaluating';
  const canRetry =
    workflow.status !== 'cancelled' &&
    workflow.status !== 'completed' &&
    (task.status === 'failed' || task.status === 'blocked' || task.status === 'cancelled');
  const canResumeRevision =
    workflow.status !== 'cancelled' &&
    workflow.status !== 'completed' &&
    task.status === 'revision_required';

  return (
    <div
      data-testid={`task-detail-${task.id}`}
      className="flex h-full min-h-0 flex-col rounded-lg border border-white/[0.09] bg-[#11141b] text-xs text-zinc-200"
    >
      <div className="flex items-start justify-between gap-2 border-b border-white/[0.07] px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] text-zinc-400">{task.id}</span>
            <h3 className="font-semibold text-zinc-100">{task.title}</h3>
            <span className="rounded border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 text-[10px]">
              {task.status}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-zinc-400">
            <span>Role: {task.roleId}</span>
            <span>Priority: {task.priority}</span>
            <span>Access: {task.writeAccessRequired ? 'Write' : 'Read-Only'}</span>
            <span>Provider: {task.assignedProviderId ?? 'Unassigned'}</span>
            <span>
              Retries: {task.retryCount}/{task.maxRetries}
            </span>
            <span>
              Revisions: {task.revisionCount ?? 0}/{task.maxRevisions ?? 2}
            </span>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close task details"
            className="rounded p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {(canApprove || canCancel || canRetry || canResumeRevision) && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-white/[0.07] bg-[#0b0d10] p-2.5">
            {canApprove && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onApproveTask(task.id)}
                className="inline-flex items-center gap-1 rounded bg-amber-500 px-2.5 py-1 text-[11px] font-medium text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
              >
                <ShieldAlert className="h-3 w-3" />
                Approve Write Task
              </button>
            )}
            {canCancel && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onCancelTask(task.id)}
                className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
              >
                <Square className="h-3 w-3" />
                Cancel Task
              </button>
            )}
            {canRetry && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onRetryTask(task.id)}
                className="inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-[11px] font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" />
                Retry Task
              </button>
            )}
            {canResumeRevision && (
              <div className="flex w-full flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={revisionInput}
                  onChange={(e) => setRevisionInput(e.target.value)}
                  placeholder="Optional revision guidance..."
                  className="min-w-[180px] flex-1 rounded border border-white/[0.1] bg-[#11141b] px-2.5 py-1 text-[11px] text-zinc-100 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    const feedback = revisionInput.trim() || undefined;
                    setRevisionInput('');
                    void onResumeRevisionTask(task.id, feedback);
                  }}
                  className="inline-flex items-center gap-1 rounded bg-amber-500 px-2.5 py-1 text-[11px] font-medium text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
                >
                  <Play className="h-3 w-3" />
                  Resume Revision
                </button>
              </div>
            )}
          </div>
        )}

        {task.error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-200">
            <div className="font-medium">
              Error{task.lastFailureKind ? ` (${task.lastFailureKind})` : ''}
            </div>
            <div className="mt-0.5">{task.error}</div>
          </div>
        )}

        {(task.executionRunId || task.nativeSessionId) && (
          <div className="flex flex-wrap gap-4 text-[11px] text-zinc-400">
            {task.executionRunId && (
              <span>
                Run ID: <span className="font-mono text-zinc-300">{task.executionRunId}</span>
              </span>
            )}
            {task.nativeSessionId && (
              <span>
                Native Session:{' '}
                <span className="font-mono text-zinc-300">{task.nativeSessionId}</span>
              </span>
            )}
          </div>
        )}

        {/* Live Execution Stream */}
        <section className="rounded-md border border-white/[0.07] bg-[#0b0d10] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              <Terminal className="h-3.5 w-3.5 text-sky-400" />
              Live Execution Stream ({executionEvents.length})
            </span>
            {truncatedEventsCount > 0 && (
              <span className="text-[10px] text-amber-300">
                {truncatedEventsCount} earlier execution event(s) truncated
              </span>
            )}
          </div>
          {executionEvents.length === 0 ? (
            <p className="mt-2 text-[11px] text-zinc-500">
              No live stream events buffered for this task yet.
            </p>
          ) : (
            <div className="mt-2 max-h-48 space-y-1 overflow-y-auto font-mono text-[11px] text-zinc-300">
              {executionEvents.map((evt, idx) => (
                <div key={idx} className="whitespace-pre-wrap break-words">
                  {formatExecutionEvent(evt)}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Agent Report */}
        {task.report && (
          <section className="rounded-md border border-white/[0.07] bg-[#0b0d10] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Agent Report ({task.report.completionStatus})
              </span>
              <span className="font-mono text-[10px] text-zinc-400">
                exit={task.report.exitCode ?? 'null'} · {task.report.durationMs}ms
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-zinc-300">{task.report.summary}</p>

            <div className="mt-2.5">
              <div className="text-[10px] font-semibold uppercase text-zinc-500">
                Files Modified
              </div>
              {task.report.filesModified.length === 0 ? (
                <p className="mt-0.5 text-[11px] text-zinc-500">No files modified.</p>
              ) : (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {task.report.filesModified.map((filePath) =>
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

            <div className="mt-2.5">
              <div className="text-[10px] font-semibold uppercase text-zinc-500">
                Test & Verification Results
              </div>
              {task.report.testResults.length === 0 ? (
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  No automated test results reported.
                </p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {task.report.testResults.map((check, idx) => (
                    <li
                      key={idx}
                      className="flex items-center justify-between gap-2 rounded border border-white/[0.06] bg-[#11141b] px-2 py-1 text-[11px]"
                    >
                      <span className="font-medium text-zinc-200">{check.name}</span>
                      <span
                        className={check.passed ? 'text-emerald-300' : 'text-rose-300'}
                      >
                        {check.passed ? 'PASS' : 'FAIL'} — {check.summary}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}

        {/* Evaluation */}
        {task.evaluation && (
          <section className="rounded-md border border-white/[0.07] bg-[#0b0d10] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                {task.evaluation.verdict === 'approved' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                )}
                Evaluation: {task.evaluation.verdict}
              </span>
              <span className="text-[10px] text-zinc-500">
                by {task.evaluation.evaluatedBy}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-zinc-300">{task.evaluation.summary}</p>
            {task.evaluation.revisionFeedback && (
              <p className="mt-1 text-[11px] text-amber-200">
                Revision feedback: {task.evaluation.revisionFeedback}
              </p>
            )}
            {task.evaluation.missingEvidence && task.evaluation.missingEvidence.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-rose-200">
                {task.evaluation.missingEvidence.map((item, idx) => (
                  <li key={idx}>Missing evidence: {item}</li>
                ))}
              </ul>
            )}
            {task.evaluation.criteriaResults.length > 0 && (
              <ul className="mt-2 space-y-1">
                {task.evaluation.criteriaResults.map((cr, idx) => (
                  <li
                    key={idx}
                    className="rounded border border-white/[0.06] bg-[#11141b] px-2 py-1 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-zinc-200">{cr.criterion}</span>
                      <span className={cr.met ? 'text-emerald-300' : 'text-amber-300'}>
                        {cr.status ?? (cr.met ? 'met' : 'not_met')}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-zinc-400">{cr.evidence}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Persisted Task Logs */}
        {task.logs.length > 0 && (
          <section className="rounded-md border border-white/[0.07] bg-[#0b0d10] p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Task Logs ({task.logs.length})
            </div>
            <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto font-mono text-[10px] text-zinc-400">
              {task.logs.map((entry, idx) => (
                <div key={idx}>
                  [{entry.level}] {entry.message}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
