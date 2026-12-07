import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Terminal as TerminalIcon,
} from 'lucide-react';
import type { AgentActivityEntry, AgentActivityState } from '@shared/types';

interface AgentActivityOverlayProps {
  entries: AgentActivityEntry[];
  isExpanded: boolean;
  onToggleExpand: () => void;
  onInspectTerminal?: (terminalId: string) => void;
}

function stateBadge(status: AgentActivityState): {
  label: string;
  dotClass: string;
  pillClass: string;
} {
  switch (status) {
    case 'working':
      return {
        label: 'Working',
        dotClass: 'bg-sky-400 animate-pulse',
        pillClass: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
      };
    case 'waiting':
      return {
        label: 'Ready',
        dotClass: 'bg-emerald-400',
        pillClass: 'border-white/[0.08] bg-white/[0.03] text-zinc-300',
      };
    case 'completed':
      return {
        label: 'Done',
        dotClass: 'bg-emerald-400',
        pillClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
      };
    case 'error':
      return {
        label: 'Attention',
        dotClass: 'bg-amber-400',
        pillClass: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
      };
  }
}

export function AgentActivityOverlay({
  entries,
  isExpanded,
  onToggleExpand,
  onInspectTerminal,
}: AgentActivityOverlayProps) {
  if (entries.length === 0) {
    return null;
  }

  const workingCount = entries.filter((e) => e.status === 'working').length;
  const errorCount = entries.filter((e) => e.status === 'error').length;
  const readyCount = entries.filter((e) => e.status === 'waiting' || e.status === 'completed').length;

  const summaryText =
    workingCount > 0
      ? `${workingCount} agent${workingCount === 1 ? '' : 's'} working`
      : errorCount > 0
        ? `${readyCount} ready · ${errorCount} attention`
        : `${entries.length} agent${entries.length === 1 ? '' : 's'} ready`;

  const topDotClass =
    workingCount > 0
      ? 'bg-sky-400 animate-pulse'
      : errorCount > 0
        ? 'bg-amber-400'
        : 'bg-emerald-400';

  return (
    <div
      aria-label="Agent activity overlay"
      className="pointer-events-auto absolute top-3 right-3 z-30 flex flex-col items-end"
    >
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={isExpanded}
        aria-label="Toggle agent activity panel"
        className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-[#11141b]/95 px-3 py-1.5 text-xs text-zinc-200 shadow-lg backdrop-blur-sm transition-colors hover:border-sky-500/40 hover:text-zinc-100"
      >
        <span className={`h-2 w-2 rounded-full ${topDotClass}`} />
        <Activity className="h-3.5 w-3.5 text-sky-400" />
        <span className="font-medium">{summaryText}</span>
        {isExpanded ? (
          <ChevronUp className="h-3.5 w-3.5 text-zinc-400" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
        )}
      </button>

      {isExpanded && (
        <div
          role="region"
          aria-label="Agent activity details"
          className="mt-2 w-80 max-w-[calc(100vw-3rem)] rounded-lg border border-white/[0.1] bg-[#11141b]/95 p-3 shadow-2xl backdrop-blur-md"
        >
          <div className="mb-2 flex items-center justify-between border-b border-white/[0.06] pb-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Agent Activity
            </span>
            <span className="text-[10px] text-zinc-500">Live environment status</span>
          </div>

          <ul className="space-y-2">
            {entries.map((entry) => {
              const badge = stateBadge(entry.status);
              return (
                <li
                  key={entry.id}
                  className="rounded-md border border-white/[0.06] bg-[#0b0d10]/80 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${badge.dotClass}`} />
                      <span className="truncate text-xs font-medium text-zinc-100">
                        {entry.displayName}
                      </span>
                      <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-zinc-400">
                        {entry.roleLabel}
                      </span>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${badge.pillClass}`}
                    >
                      {entry.status === 'working' && <Activity className="h-2.5 w-2.5" />}
                      {entry.status === 'waiting' && <Clock className="h-2.5 w-2.5" />}
                      {entry.status === 'completed' && <CheckCircle2 className="h-2.5 w-2.5" />}
                      {entry.status === 'error' && <AlertCircle className="h-2.5 w-2.5" />}
                      {badge.label}
                    </span>
                  </div>

                  <div className="mt-1 text-[11px] text-zinc-300">{entry.taskSummary}</div>

                  {(entry.detail || (entry.terminalId && onInspectTerminal)) && (
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span
                        className="truncate font-mono text-[10px] text-zinc-500"
                        title={entry.detail ?? undefined}
                      >
                        {entry.detail ?? ''}
                      </span>
                      {entry.terminalId && onInspectTerminal && (
                        <button
                          type="button"
                          onClick={() => onInspectTerminal(entry.terminalId!)}
                          aria-label={`Inspect ${entry.displayName} terminal`}
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-white/[0.08]"
                        >
                          <TerminalIcon className="h-2.5 w-2.5" />
                          Logs
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
