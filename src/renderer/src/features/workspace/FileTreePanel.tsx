import { useState, type FormEvent } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  Lock,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { FileTreeNode, GitFileChange, ListDirectoryResult } from '@shared/types';

interface FileTreePanelProps {
  projectId: string;
  dirCache: Record<string, ListDirectoryResult>;
  expandedDirs: Record<string, boolean>;
  selectedFilePath: string | null;
  gitChanges?: GitFileChange[];
  includeIgnored: boolean;
  onToggleDir: (relativeDir: string) => void;
  onSelectFile: (relativePath: string) => void;
  onCreateEntry: (relativePath: string, kind: 'file' | 'directory') => Promise<boolean>;
  onRenameEntry: (oldRelativePath: string, newRelativePath: string) => Promise<boolean>;
  onRequestDeleteEntry: (node: FileTreeNode) => void;
  onToggleIncludeIgnored: () => void;
  onRefresh: () => void;
}

function gitStatusBadge(
  relativePath: string,
  gitChangeMap: Map<string, GitFileChange['kind']>,
): { letter: string; colorClass: string } | null {
  const kind = gitChangeMap.get(relativePath);
  if (!kind) {
    return null;
  }
  switch (kind) {
    case 'modified':
      return { letter: 'M', colorClass: 'text-amber-400' };
    case 'added':
      return { letter: 'A', colorClass: 'text-emerald-400' };
    case 'untracked':
      return { letter: 'U', colorClass: 'text-emerald-400' };
    case 'deleted':
      return { letter: 'D', colorClass: 'text-rose-400' };
    case 'renamed':
      return { letter: 'R', colorClass: 'text-sky-400' };
    case 'conflicted':
      return { letter: 'C', colorClass: 'text-rose-400' };
  }
}

interface TreeBranchProps {
  relativeDir: string;
  depth: number;
  dirCache: Record<string, ListDirectoryResult>;
  expandedDirs: Record<string, boolean>;
  selectedFilePath: string | null;
  gitChangeMap: Map<string, GitFileChange['kind']>;
  renamingPath: string | null;
  renameDraft: string;
  onChangeRenameDraft: (val: string) => void;
  onCommitRename: (event: FormEvent) => void;
  onCancelRename: () => void;
  onStartRename: (node: FileTreeNode) => void;
  onStartCreateInDir: (parentDir: string, kind: 'file' | 'directory') => void;
  onRequestDeleteEntry: (node: FileTreeNode) => void;
  onToggleDir: (relativeDir: string) => void;
  onSelectFile: (relativePath: string) => void;
}

function TreeBranch({
  relativeDir,
  depth,
  dirCache,
  expandedDirs,
  selectedFilePath,
  gitChangeMap,
  renamingPath,
  renameDraft,
  onChangeRenameDraft,
  onCommitRename,
  onCancelRename,
  onStartRename,
  onStartCreateInDir,
  onRequestDeleteEntry,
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
        const isRenaming = renamingPath === node.relativePath;
        const badge = !isDir ? gitStatusBadge(node.relativePath, gitChangeMap) : null;

        return (
          <div key={node.relativePath}>
            {isRenaming ? (
              <form
                onSubmit={onCommitRename}
                style={{ paddingLeft: `${depth * 12 + 8}px` }}
                className="flex items-center gap-1 py-0.5 pr-1"
              >
                <input
                  type="text"
                  autoFocus
                  aria-label="Rename entry path"
                  value={renameDraft}
                  onChange={(e) => onChangeRenameDraft(e.target.value)}
                  className="min-w-0 flex-1 rounded border border-sky-500/50 bg-[#0b0d10] px-1.5 py-0.5 text-xs text-zinc-100 focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="Confirm rename entry"
                  className="rounded p-0.5 text-emerald-400 hover:bg-white/[0.08]"
                >
                  <Check className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label="Cancel rename entry"
                  onClick={onCancelRename}
                  className="rounded p-0.5 text-zinc-400 hover:bg-white/[0.08]"
                >
                  <X className="h-3 w-3" />
                </button>
              </form>
            ) : (
              <div
                style={{ paddingLeft: `${depth * 12 + 8}px` }}
                className={`group flex w-full items-center gap-1 rounded pr-1 text-xs transition-colors ${
                  isSelected
                    ? 'bg-sky-500/15 text-sky-200'
                    : node.isIgnored
                      ? 'text-zinc-500 hover:bg-white/[0.04]'
                      : 'text-zinc-300 hover:bg-white/[0.05] hover:text-zinc-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    isDir
                      ? onToggleDir(node.relativePath)
                      : onSelectFile(node.relativePath)
                  }
                  title={node.relativePath}
                  className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-1 text-left"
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
                  {badge && (
                    <span
                      aria-hidden="true"
                      className={`ml-auto shrink-0 font-mono text-[10px] ${badge.colorClass}`}
                    >
                      {badge.letter}
                    </span>
                  )}
                </button>

                {!node.isProtected && (
                  <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                    {isDir && (
                      <button
                        type="button"
                        aria-label={`New file in ${node.relativePath}`}
                        title={`New file in ${node.relativePath}`}
                        onClick={() => onStartCreateInDir(node.relativePath, 'file')}
                        className="rounded p-0.5 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200"
                      >
                        <FilePlus2 className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Rename ${node.relativePath}`}
                      title={`Rename ${node.relativePath}`}
                      onClick={() => onStartRename(node)}
                      className="rounded p-0.5 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${node.relativePath}`}
                      title={`Delete ${node.relativePath}`}
                      onClick={() => onRequestDeleteEntry(node)}
                      className="rounded p-0.5 text-zinc-500 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {isDir && isExpanded && (
              <TreeBranch
                relativeDir={node.relativePath}
                depth={depth + 1}
                dirCache={dirCache}
                expandedDirs={expandedDirs}
                selectedFilePath={selectedFilePath}
                gitChangeMap={gitChangeMap}
                renamingPath={renamingPath}
                renameDraft={renameDraft}
                onChangeRenameDraft={onChangeRenameDraft}
                onCommitRename={onCommitRename}
                onCancelRename={onCancelRename}
                onStartRename={onStartRename}
                onStartCreateInDir={onStartCreateInDir}
                onRequestDeleteEntry={onRequestDeleteEntry}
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
  gitChanges = [],
  includeIgnored,
  onToggleDir,
  onSelectFile,
  onCreateEntry,
  onRenameEntry,
  onRequestDeleteEntry,
  onToggleIncludeIgnored,
  onRefresh,
}: FileTreePanelProps) {
  const [creatingKind, setCreatingKind] = useState<'file' | 'directory' | null>(null);
  const [createPathDraft, setCreatePathDraft] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const gitChangeMap = new Map<string, GitFileChange['kind']>();
  for (const change of gitChanges) {
    gitChangeMap.set(change.relativePath, change.kind);
  }

  const startCreate = (parentDir: string, kind: 'file' | 'directory') => {
    setCreatingKind(kind);
    setCreatePathDraft(parentDir ? `${parentDir}/` : '');
  };

  const handleCommitCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!creatingKind) {
      return;
    }
    const target = createPathDraft.trim().replace(/^\/+/, '');
    if (!target) {
      return;
    }
    const ok = await onCreateEntry(target, creatingKind);
    if (ok) {
      setCreatingKind(null);
      setCreatePathDraft('');
    }
  };

  const handleStartRename = (node: FileTreeNode) => {
    setRenamingPath(node.relativePath);
    setRenameDraft(node.relativePath);
  };

  const handleCommitRename = async (event: FormEvent) => {
    event.preventDefault();
    if (!renamingPath) {
      return;
    }
    const target = renameDraft.trim().replace(/^\/+/, '');
    if (!target || target === renamingPath) {
      setRenamingPath(null);
      return;
    }
    const ok = await onRenameEntry(renamingPath, target);
    if (ok) {
      setRenamingPath(null);
      setRenameDraft('');
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-2.5 py-1.5 text-[11px] text-zinc-400">
        <span className="font-medium uppercase tracking-wider text-zinc-500">Files</span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => startCreate('', 'file')}
            title="New file"
            aria-label="New file"
            className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => startCreate('', 'directory')}
            title="New folder"
            aria-label="New folder"
            className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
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

      {creatingKind && (
        <form
          onSubmit={(e) => void handleCommitCreate(e)}
          className="flex items-center gap-1 border-b border-white/[0.06] bg-[#11141b] px-2 py-1.5"
        >
          <input
            type="text"
            autoFocus
            aria-label={creatingKind === 'file' ? 'New file path' : 'New folder path'}
            placeholder={creatingKind === 'file' ? 'src/newFile.ts' : 'src/newFolder'}
            value={createPathDraft}
            onChange={(e) => setCreatePathDraft(e.target.value)}
            className="min-w-0 flex-1 rounded border border-sky-500/40 bg-[#0b0d10] px-2 py-1 text-xs text-zinc-100 focus:outline-none"
          />
          <button
            type="submit"
            aria-label="Confirm create"
            className="rounded bg-sky-500 px-2 py-1 text-[11px] font-medium text-zinc-950 hover:bg-sky-400"
          >
            Add
          </button>
          <button
            type="button"
            aria-label="Cancel create"
            onClick={() => setCreatingKind(null)}
            className="rounded p-1 text-zinc-400 hover:bg-white/[0.08]"
          >
            <X className="h-3 w-3" />
          </button>
        </form>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        <TreeBranch
          relativeDir=""
          depth={0}
          dirCache={dirCache}
          expandedDirs={expandedDirs}
          selectedFilePath={selectedFilePath}
          gitChangeMap={gitChangeMap}
          renamingPath={renamingPath}
          renameDraft={renameDraft}
          onChangeRenameDraft={setRenameDraft}
          onCommitRename={(e) => void handleCommitRename(e)}
          onCancelRename={() => setRenamingPath(null)}
          onStartRename={handleStartRename}
          onStartCreateInDir={startCreate}
          onRequestDeleteEntry={onRequestDeleteEntry}
          onToggleDir={onToggleDir}
          onSelectFile={onSelectFile}
        />
      </div>
    </div>
  );
}
