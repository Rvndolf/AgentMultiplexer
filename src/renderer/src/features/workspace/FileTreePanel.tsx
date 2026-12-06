import { ChevronDown, ChevronRight, Eye, EyeOff, FileText, Folder, Lock, RefreshCw } from 'lucide-react';
import type { FileTreeNode, ListDirectoryResult } from '@shared/types';

interface FileTreePanelProps {
  projectId: string;
  dirCache: Record<string, ListDirectoryResult>;
  expandedDirs: Record<string, boolean>;
  selectedFilePath: string | null;
  includeIgnored: boolean;
  onToggleDir: (relativeDir: string) => void;
  onSelectFile: (relativePath: string) => void;
  onToggleIncludeIgnored: () => void;
  onRefresh: () => void;
}

interface TreeBranchProps {
  relativeDir: string;
  depth: number;
  dirCache: Record<string, ListDirectoryResult>;
  expandedDirs: Record<string, boolean>;
  selectedFilePath: string | null;
  onToggleDir: (relativeDir: string) => void;
  onSelectFile: (relativePath: string) => void;
}

function TreeBranch({
  relativeDir,
  depth,
  dirCache,
  expandedDirs,
  selectedFilePath,
  onToggleDir,
  onSelectFile,
}: TreeBranchProps) {
  const dirData = dirCache[relativeDir];
  if (!dirData) {
    return (
      <div
        className="py-1 text-[11px] text-zinc-500"
        style={{ paddingLeft: `${depth * 12 + 12}px` }}
      >
        Loading...
      </div>
    );
  }

  if (dirData.entries.length === 0 && relativeDir === '') {
    return <div className="px-3 py-4 text-xs text-zinc-500">Directory is empty.</div>;
  }

  return (
    <div>
      {dirData.entries.map((node: FileTreeNode) => {
        const isDir = node.kind === 'directory';
        const isExpanded = isDir && Boolean(expandedDirs[node.relativePath]);
        const isSelected = !isDir && selectedFilePath === node.relativePath;

        return (
          <div key={node.relativePath}>
            <button
              type="button"
              onClick={() =>
                isDir
                  ? onToggleDir(node.relativePath)
                  : onSelectFile(node.relativePath)
              }
              title={node.relativePath}
              style={{ paddingLeft: `${depth * 12 + 8}px` }}
              className={`flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-xs transition-colors ${
                isSelected
                  ? 'bg-sky-500/15 text-sky-200'
                  : node.isIgnored
                    ? 'text-zinc-500 hover:bg-white/[0.04]'
                    : 'text-zinc-300 hover:bg-white/[0.05] hover:text-zinc-100'
              }`}
            >
              {isDir ? (
                <>
                  {isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  )}
                  <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400/80" />
                </>
              ) : (
                <>
                  <span className="w-3.5 shrink-0" />
                  {node.isProtected ? (
                    <Lock className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  )}
                </>
              )}
              <span className="truncate">{node.name}</span>
            </button>

            {isDir && isExpanded && (
              <TreeBranch
                relativeDir={node.relativePath}
                depth={depth + 1}
                dirCache={dirCache}
                expandedDirs={expandedDirs}
                selectedFilePath={selectedFilePath}
                onToggleDir={onToggleDir}
                onSelectFile={onSelectFile}
              />
            )}
          </div>
        );
      })}

      {dirData.truncated && (
        <div
          className="py-1 text-[10px] text-amber-400/80"
          style={{ paddingLeft: `${depth * 12 + 12}px` }}
        >
          Showing first {dirData.entries.length} of {dirData.totalCount} items
        </div>
      )}
    </div>
  );
}

export function FileTreePanel({
  dirCache,
  expandedDirs,
  selectedFilePath,
  includeIgnored,
  onToggleDir,
  onSelectFile,
  onToggleIncludeIgnored,
  onRefresh,
}: FileTreePanelProps) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-2.5 py-1.5 text-[11px] text-zinc-400">
        <span className="font-medium uppercase tracking-wider text-zinc-500">Files</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleIncludeIgnored}
            title={includeIgnored ? 'Hide ignored files' : 'Show .gitignore / excluded files'}
            className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
          >
            {includeIgnored ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            title="Refresh explorer"
            aria-label="Refresh explorer"
            className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        <TreeBranch
          relativeDir=""
          depth={0}
          dirCache={dirCache}
          expandedDirs={expandedDirs}
          selectedFilePath={selectedFilePath}
          onToggleDir={onToggleDir}
          onSelectFile={onSelectFile}
        />
      </div>
    </div>
  );
}
