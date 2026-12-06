import { useMemo } from 'react';
import hljs from 'highlight.js/lib/common';
import 'highlight.js/styles/github-dark.css';
import { AlertCircle, Lock } from 'lucide-react';
import type { ReadFileResult } from '@shared/types';

interface CodeViewerProps {
  loading: boolean;
  fileResult: ReadFileResult | null;
  error: string | null;
}

export function CodeViewer({ loading, fileResult, error }: CodeViewerProps) {
  const highlightedLines = useMemo(() => {
    if (!fileResult || fileResult.status !== 'ok' || fileResult.content === null) {
      return [];
    }

    const lines = fileResult.content.split(/\r?\n/);
    // Guard highlight cost on very large files by skipping regex highlight above 8,000 lines.
    if (lines.length > 8000 || !fileResult.languageHint || !hljs.getLanguage(fileResult.languageHint)) {
      return lines.map((line) => ({ raw: line, html: null as string | null }));
    }

    try {
      const rendered = hljs.highlight(fileResult.content, {
        language: fileResult.languageHint,
        ignoreIllegals: true,
      }).value;
      const htmlLines = rendered.split(/\r?\n/);
      return lines.map((raw, index) => ({
        raw,
        html: htmlLines[index] ?? null,
      }));
    } catch {
      return lines.map((line) => ({ raw: line, html: null as string | null }));
    }
  }, [fileResult]);

  if (loading && !fileResult) {
    return <div className="p-4 text-xs text-zinc-500">Loading file...</div>;
  }

  if (error) {
    return (
      <div className="flex items-center gap-2 p-4 text-xs text-rose-300">
        <AlertCircle className="h-4 w-4 shrink-0" />
        <span>{error}</span>
      </div>
    );
  }

  if (!fileResult) {
    return null;
  }

  if (fileResult.status !== 'ok') {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
        {fileResult.status === 'protected' ? (
          <Lock className="h-6 w-6 text-amber-400" />
        ) : (
          <AlertCircle className="h-6 w-6 text-zinc-500" />
        )}
        <div className="mt-2 text-xs font-medium text-zinc-200">{fileResult.relativePath}</div>
        <p className="mt-1 max-w-md text-xs text-zinc-500">
          {fileResult.reason ?? `Cannot preview file (${fileResult.status}).`}
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#0b0d10]">
      <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#0e1116] px-3 py-1 text-[11px] text-zinc-500">
        <span className="truncate font-mono" title={fileResult.absolutePath}>
          {fileResult.absolutePath}
        </span>
        <span className="shrink-0 font-mono">
          {fileResult.languageHint ?? 'text'} · {fileResult.sizeBytes} B · read-only
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto font-mono text-xs leading-5">
        <table className="w-full border-collapse">
          <tbody>
            {highlightedLines.map((line, index) => (
              <tr key={index} className="hover:bg-white/[0.02]">
                <td className="w-12 select-none border-r border-white/[0.05] px-2.5 text-right text-[11px] text-zinc-600">
                  {index + 1}
                </td>
                <td className="whitespace-pre px-3 text-zinc-200">
                  {line.html !== null ? (
                    <span dangerouslySetInnerHTML={{ __html: line.html || ' ' }} />
                  ) : (
                    line.raw || ' '
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
