import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import hljs from 'highlight.js/lib/common';
import 'highlight.js/styles/github-dark.css';
import { AlertCircle, Code2, Eye, Lock, RotateCcw, Save } from 'lucide-react';
import type { ReadFileResult } from '@shared/types';

interface CodeViewerProps {
  loading: boolean;
  fileResult: ReadFileResult | null;
  draftContent: string;
  isDirty: boolean;
  isSaving: boolean;
  externalModifiedWhileDirty?: boolean;
  error: string | null;
  onChangeContent: (nextContent: string) => void;
  onSave: () => void;
  onRevert: () => void;
}

export function CodeViewer({
  loading,
  fileResult,
  draftContent,
  isDirty,
  isSaving,
  externalModifiedWhileDirty = false,
  error,
  onChangeContent,
  onSave,
  onRevert,
}: CodeViewerProps) {
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const lineCount = useMemo(() => {
    return Math.max(1, draftContent.split(/\r?\n/).length);
  }, [draftContent]);

  const highlightedLines = useMemo(() => {
    if (viewMode !== 'preview' || !fileResult || fileResult.status !== 'ok') {
      return [];
    }
    const lines = draftContent.split(/\r?\n/);
    if (
      lines.length > 8000 ||
      !fileResult.languageHint ||
      !hljs.getLanguage(fileResult.languageHint)
    ) {
      return lines.map((line) => ({ raw: line, html: null as string | null }));
    }

    try {
      const rendered = hljs.highlight(draftContent, {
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
  }, [draftContent, fileResult, viewMode]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (isDirty && !isSaving) {
        onSave();
      }
      return;
    }

    if (event.key === 'Tab') {
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const updated = `${draftContent.slice(0, start)}  ${draftContent.slice(end)}`;
      onChangeContent(updated);
      requestAnimationFrame(() => {
        target.selectionStart = start + 2;
        target.selectionEnd = start + 2;
      });
    }
  };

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
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0e1116] px-3 py-1.5 text-[11px] text-zinc-500">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-zinc-400" title={fileResult.absolutePath}>
            {fileResult.absolutePath}
          </span>
          {isDirty && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
              Unsaved
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="hidden font-mono sm:inline">
            {fileResult.languageHint ?? 'text'} · {fileResult.sizeBytes} B
          </span>

          <div className="inline-flex rounded border border-white/[0.08] bg-[#0b0d10] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('edit')}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] ${
                viewMode === 'edit'
                  ? 'bg-white/[0.1] font-medium text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Code2 className="h-3 w-3" />
              Edit
            </button>
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] ${
                viewMode === 'preview'
                  ? 'bg-white/[0.1] font-medium text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Eye className="h-3 w-3" />
              Preview
            </button>
          </div>

          <button
            type="button"
            disabled={!isDirty || isSaving}
            onClick={onRevert}
            title="Discard unsaved changes"
            className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            Revert
          </button>

          <button
            type="button"
            disabled={!isDirty || isSaving}
            onClick={onSave}
            title="Save file (Cmd/Ctrl+S)"
            className="inline-flex items-center gap-1 rounded bg-sky-500 px-2 py-0.5 text-[11px] font-medium text-zinc-950 hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Save className="h-3 w-3" />
            {isSaving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>

      {externalModifiedWhileDirty && (
        <div
          role="status"
          className="border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200"
        >
          File changed on disk while you have unsaved edits. Save to overwrite or click Revert to
          load the disk version.
        </div>
      )}

      {viewMode === 'edit' ? (
        <div className="flex min-h-0 flex-1 overflow-hidden font-mono text-xs leading-5">
          <div
            ref={gutterRef}
            aria-hidden="true"
            className="w-12 shrink-0 select-none overflow-hidden border-r border-white/[0.05] bg-[#0d1015] py-2 pr-2.5 text-right text-[11px] leading-5 text-zinc-600"
          >
            {Array.from({ length: lineCount }, (_, index) => (
              <div key={index}>{index + 1}</div>
            ))}
          </div>
          <textarea
            aria-label={`Editor for ${fileResult.relativePath}`}
            value={draftContent}
            onChange={(event) => onChangeContent(event.target.value)}
            onKeyDown={handleKeyDown}
            onScroll={(event) => {
              if (gutterRef.current) {
                gutterRef.current.scrollTop = event.currentTarget.scrollTop;
              }
            }}
            spellCheck={false}
            wrap="off"
            className="min-h-0 flex-1 resize-none overflow-auto bg-[#0b0d10] px-3 py-2 font-mono text-xs leading-5 text-zinc-100 focus:outline-none"
          />
        </div>
      ) : (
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
      )}
    </div>
  );
}
