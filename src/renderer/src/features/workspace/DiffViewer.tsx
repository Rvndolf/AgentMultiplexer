import { AlertCircle } from 'lucide-react';
import type { GitDiffResult } from '@shared/types';

interface DiffViewerProps {
  loading: boolean;
  diffResult: GitDiffResult | null;
  error: string | null;
}

export function DiffViewer({ loading, diffResult, error }: DiffViewerProps) {
  if (loading && !diffResult) {
    return <div className="p-4 text-xs text-zinc-500">Loading Git diff...</div>;
  }

  if (error) {
    return (
      <div className="flex items-center gap-2 p-4 text-xs text-rose-300">
        <AlertCircle className="h-4 w-4 shrink-0" />
        <span>{error}</span>
      </div>
    );
  }

  if (!diffResult) {
    return null;
  }

  if (diffResult.status !== 'ok') {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
        <AlertCircle className="h-6 w-6 text-zinc-500" />
        <div className="mt-2 text-xs font-medium text-zinc-200">{diffResult.relativePath}</div>
        <p className="mt-1 max-w-md text-xs text-zinc-500">
          {diffResult.reason ?? `Diff unavailable (${diffResult.status}).`}
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#0b0d10]">
      <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#0e1116] px-3 py-1 text-[11px] text-zinc-500">
        <span className="truncate font-mono">
          {diffResult.relativePath} ({diffResult.staged ? 'staged' : 'working tree'})
        </span>
        <span className="shrink-0 font-mono">{diffResult.hunks.length} hunk(s)</span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto font-mono text-xs leading-5">
        {diffResult.hunks.map((hunk, hIdx) => (
          <div key={hIdx} className="border-b border-white/[0.05]">
            <div className="bg-sky-500/10 px-3 py-1 text-[11px] text-sky-300">
              {hunk.header}
            </div>
            <table className="w-full border-collapse">
              <tbody>
                {hunk.lines.map((line, lIdx) => {
                  const rowBg =
                    line.type === 'add'
                      ? 'bg-emerald-500/10 text-emerald-200'
                      : line.type === 'del'
                        ? 'bg-rose-500/10 text-rose-200'
                        : 'text-zinc-300';
                  const prefix = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';

                  return (
                    <tr key={lIdx} className={rowBg}>
                      <td className="w-10 select-none border-r border-white/[0.05] px-2 text-right text-[11px] text-zinc-500">
                        {line.oldLineNumber ?? ''}
                      </td>
                      <td className="w-10 select-none border-r border-white/[0.05] px-2 text-right text-[11px] text-zinc-500">
                        {line.newLineNumber ?? ''}
                      </td>
                      <td className="w-5 select-none px-1.5 text-center opacity-70">{prefix}</td>
                      <td className="whitespace-pre pr-3">{line.content || ' '}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}
