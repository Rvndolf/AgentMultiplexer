import { AlertTriangle, Play, RotateCcw, X } from 'lucide-react';
import type { StartupRecoverySummary } from '@shared/types';

interface StartupRecoveryBannerProps {
  summary: StartupRecoverySummary | null;
  dismissed: boolean;
  projectIdFilter?: string | null;
  onResumeWorkflow: (projectId: string, workflowId: string) => Promise<void> | void;
  onDismiss: () => void;
}

export function StartupRecoveryBanner({
  summary,
  dismissed,
  projectIdFilter = null,
  onResumeWorkflow,
  onDismiss,
}: StartupRecoveryBannerProps) {
  if (!summary || dismissed) {
    return null;
  }

  const relevantReports = projectIdFilter
    ? summary.reports.filter((r) => r.projectId === projectIdFilter)
    : summary.reports;
  const relevantSkipped = projectIdFilter
    ? (summary.skippedCorruptFiles ?? []).filter((f) => f.projectId === projectIdFilter)
    : (summary.skippedCorruptFiles ?? []);
  const warnings = summary.warnings ?? [];

  const resumableReports = relevantReports.filter((r) => r.needsResume && !r.resumed);
  const reconciledReports = relevantReports.filter((r) => r.reconciled);

  if (
    reconciledReports.length === 0 &&
    resumableReports.length === 0 &&
    relevantSkipped.length === 0 &&
    warnings.length === 0
  ) {
    return null;
  }

  return (
    <div
      role="status"
      data-testid="startup-recovery-banner"
      className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 font-medium text-amber-200">
          <RotateCcw className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>
            Startup Workflow Recovery (
            {projectIdFilter
              ? `${reconciledReports.length} reconciled in project · ${summary.reconciledWorkflows}/${summary.scannedWorkflows} total`
              : `${reconciledReports.length} reconciled of ${summary.scannedWorkflows} scanned`}
            )
          </span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss recovery banner"
          className="rounded p-0.5 text-amber-300/80 hover:bg-amber-500/20 hover:text-amber-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {resumableReports.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {resumableReports.map((report) => (
            <div
              key={report.workflowId}
              className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/25 bg-[#0b0d10]/70 px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <span className="font-mono text-[10px] text-amber-300">
                  {report.workflowId.slice(0, 8)}
                </span>{' '}
                <span className="text-[11px] text-zinc-200">{report.summary}</span>
              </div>
              <button
                type="button"
                onClick={() => void onResumeWorkflow(report.projectId, report.workflowId)}
                className="inline-flex items-center gap-1 rounded bg-amber-500 px-2 py-0.5 text-[11px] font-medium text-zinc-950 hover:bg-amber-400"
              >
                <Play className="h-3 w-3" />
                Resume Workflow
              </button>
            </div>
          ))}
        </div>
      )}

      {relevantSkipped.length > 0 && (
        <div className="mt-2 rounded border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-200">
          <div className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
            Skipped Corrupt / Unreadable Workflow File(s)
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {relevantSkipped.map((file) => (
              <li key={`${file.projectId}:${file.fileName}`}>
                <span className="font-mono">{file.fileName}</span> ({file.failureKind}):{' '}
                {file.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {warnings.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] text-amber-200/90">
          {warnings.map((warning, idx) => (
            <li key={idx}>{warning}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
