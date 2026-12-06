import { GitBranch, RefreshCw } from 'lucide-react';
import type { GitChangeKind, GitFileChange, WorkspaceGitStatusResult } from '@shared/types';

interface GitChangesPanelProps {
  gitState: WorkspaceGitStatusResult | null;
  onOpenDiff: (relativePath: string, staged: boolean) => void;
  onRefresh: () => void;
}

function badgeForKind(kind: GitChangeKind): { letter: string; className: string } {
  switch (kind) {
    case 'modified':
      return { letter: 'M', className: 'text-amber-300' };
    case 'added':
      return { letter: 'A', className: 'text-emerald-300' };
    case 'deleted':
      return { letter: 'D', className: 'text-rose-300' };
    case 'renamed':
      return { letter: 'R', className: 'text-sky-300' };
    case 'untracked':
      return { letter: '?', className: 'text-emerald-400' };
    case 'conflicted':
      return { letter: 'U', className: 'text-rose-400' };
  }
}

function ChangeGroup({
  title,
  items,
  onOpenDiff,
}: {
  title: string;
  items: GitFileChange[];
  onOpenDiff: (relativePath: string, staged: boolean) => void;
}) {
  if (items.length === 0) {
    return null;
  }

  return (
    <div className="mb-3">
      <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
        {title} ({items.length})
      </div>
      <div className="space-y-0.5">
        {items.map((change) => {
          const badge = badgeForKind(change.kind);
          return (
            <button
              key={`${change.staged ? 'staged' : 'working'}::${change.relativePath}`}
              type="button"
              onClick={() => onOpenDiff(change.relativePath, change.staged)}
              title={change.relativePath}
              className="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs text-zinc-300 hover:bg-white/[0.05] hover:text-zinc-100"
            >
              <span className="min-w-0 flex-1 truncate">{change.relativePath}</span>
              <span className="flex shrink-0 items-center gap-1.5">
                {change.attributedAgent && (
                  <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                    {change.attributedAgent.agentDisplayName}
                  </span>
                )}
                <span className={`font-mono text-[11px] font-semibold ${badge.className}`}>
                  {badge.letter}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function GitChangesPanel({
  gitState,
  onOpenDiff,
  onRefresh,
}: GitChangesPanelProps) {
  const status = gitState?.status;
  const changes = gitState?.changes ?? [];
  const stagedChanges = changes.filter((c) => c.staged);
  const workingChanges = changes.filter((c) => !c.staged);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-2.5 py-1.5 text-[11px] text-zinc-400">
        <span className="flex items-center gap-1.5 truncate font-mono text-[11px]">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          <span className="truncate">
            {status?.isGitRepo ? status.branch ?? 'HEAD' : 'Not a Git repo'}
          </span>
        </span>
        <button
          type="button"
          onClick={onRefresh}
          title="Refresh Git status"
          aria-label="Refresh Git status"
          className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {!status || !status.isGitRepo ? (
          <div className="px-2 py-4 text-xs text-zinc-500">
            This project directory does not contain a Git repository.
          </div>
        ) : changes.length === 0 ? (
          <div className="px-2 py-4 text-xs text-zinc-500">
            Working tree clean — no modified or untracked files.
          </div>
        ) : (
          <>
            <ChangeGroup title="Staged Changes" items={stagedChanges} onOpenDiff={onOpenDiff} />
            <ChangeGroup title="Working Tree" items={workingChanges} onOpenDiff={onOpenDiff} />
          </>
        )}
      </div>

      <div className="border-t border-white/[0.06] px-2.5 py-1.5 text-[10px] text-zinc-500">
        Read-only Git visibility (no automatic stage/discard)
      </div>
    </div>
  );
}
