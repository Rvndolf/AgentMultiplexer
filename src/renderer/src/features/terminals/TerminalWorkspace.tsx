import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Eraser,
  FolderOpen,
  Pencil,
  Plus,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import type { AppPreferences, ProjectMetadata, TerminalSession } from '@shared/types';
import { useTerminalStore } from '../../stores/useTerminalStore';
import { TerminalViewport } from './TerminalViewport';

interface TerminalWorkspaceProps {
  preferences: AppPreferences | null;
  activeProject: ProjectMetadata | null;
  projects: ProjectMetadata[];
  onBrowseDirectory: (defaultPath?: string) => Promise<string | null>;
}

const DEFAULT_TERMINAL_PREFS = {
  defaultShell: '/bin/zsh',
  fontSize: 13,
  fontFamily: 'JetBrains Mono, Menlo, Monaco, monospace',
  scrollbackLines: 5000,
  cursorBlink: true,
};

function statusDotClass(status: TerminalSession['status']): string {
  switch (status) {
    case 'running':
      return 'bg-emerald-400';
    case 'starting':
      return 'bg-amber-400';
    case 'errored':
      return 'bg-rose-400';
    case 'exited':
      return 'bg-zinc-500';
  }
}

export function TerminalWorkspace({
  preferences,
  activeProject,
  projects,
  onBrowseDirectory,
}: TerminalWorkspaceProps) {
  const {
    sessions,
    activeTerminalId,
    isCreating,
    error,
    clearNonceById,
    clearError,
    selectTerminal,
    createTerminal,
    renameTerminal,
    clearTerminal,
    closeTerminal,
  } = useTerminalStore();

  const [customCwdOverride, setCustomCwdOverride] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState<string>('');

  // Reset custom override only when user explicitly clears it; switching activeProject
  // affects *new* terminals by default without altering existing terminals' cwd/projectId.
  const targetCwd =
    customCwdOverride ??
    activeProject?.rootPath ??
    preferences?.defaultWorkingDirectory ??
    '';

  useEffect(() => {
    setCustomCwdOverride(null);
  }, [activeProject?.id]);

  const activeSession = sessions.find((item) => item.id === activeTerminalId) ?? null;

  const handleBrowseCwd = async () => {
    const picked = await onBrowseDirectory(targetCwd);
    if (picked) {
      setCustomCwdOverride(picked);
    }
  };

  const handleCreate = async () => {
    const useActiveProject = !customCwdOverride && activeProject !== null;
    await createTerminal({
      ...(targetCwd ? { cwd: targetCwd } : {}),
      projectId: useActiveProject ? activeProject.id : null,
    });
  };

  const beginRename = (session: TerminalSession) => {
    setEditingId(session.id);
    setEditingTitle(session.title);
  };

  const commitRename = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingId) {
      return;
    }
    const trimmed = editingTitle.trim();
    if (trimmed) {
      await renameTerminal(editingId, trimmed);
    }
    setEditingId(null);
  };

  const projectNameById = new Map(projects.map((p) => [p.id, p.name]));

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-white/[0.07] bg-[#0e1116]">
      {/* Control bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#11141b] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void handleBrowseCwd()}
            title="Select working directory for next terminal"
            className="inline-flex max-w-[300px] items-center gap-1.5 rounded border border-white/[0.08] bg-[#0b0d10] px-2.5 py-1 text-xs text-zinc-300 hover:border-white/[0.15] hover:text-zinc-100"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
            <span className="truncate font-mono text-[11px]">
              {targetCwd || 'Default workspace'}
            </span>
          </button>

          <button
            type="button"
            disabled={isCreating}
            onClick={() => void handleCreate()}
            className="inline-flex items-center gap-1.5 rounded bg-sky-500 px-2.5 py-1 text-xs font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {isCreating ? 'Launching...' : 'New Terminal'}
          </button>
        </div>

        {activeSession && (
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <span className="hidden font-mono text-zinc-500 md:inline">
              {activeSession.cwd}
              {activeSession.pid ? ` · pid ${activeSession.pid}` : ''}
              {` · ${activeSession.cols}x${activeSession.rows}`}
            </span>
            <button
              type="button"
              onClick={() => beginRename(activeSession)}
              title="Rename active terminal"
              className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-xs text-zinc-300 hover:bg-white/[0.08]"
            >
              <Pencil className="h-3 w-3" />
              Rename
            </button>
            <button
              type="button"
              onClick={() => clearTerminal(activeSession.id)}
              title="Clear terminal screen"
              className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-xs text-zinc-300 hover:bg-white/[0.08]"
            >
              <Eraser className="h-3 w-3" />
              Clear
            </button>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={clearError}
            className="rounded px-2 py-0.5 text-[11px] hover:bg-rose-500/20"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Tab strip */}
      {sessions.length > 0 && (
        <div
          role="tablist"
          aria-label="Terminal sessions"
          className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.07] bg-[#0e1116] px-2 py-1.5"
        >
          {sessions.map((session) => {
            const isActive = session.id === activeTerminalId;
            const isEditing = editingId === session.id;
            const projectBadge = session.projectId
              ? projectNameById.get(session.projectId)
              : undefined;

            return (
              <div
                key={session.id}
                className={`group flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                  isActive
                    ? 'border-sky-500/40 bg-[#151a24] text-zinc-100'
                    : 'border-transparent bg-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass(session.status)}`} />

                {isEditing ? (
                  <form
                    onSubmit={(event) => void commitRename(event)}
                    className="flex items-center gap-1"
                  >
                    <input
                      aria-label="Rename terminal title"
                      autoFocus
                      value={editingTitle}
                      onChange={(event) => setEditingTitle(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          setEditingId(null);
                        }
                      }}
                      className="w-28 rounded border border-sky-500/50 bg-[#0b0d10] px-1.5 py-0.5 text-xs text-zinc-100 focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label="Confirm rename"
                      className="text-emerald-400 hover:text-emerald-300"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => selectTerminal(session.id)}
                    onDoubleClick={() => beginRename(session)}
                    title={session.cwd}
                    className="flex max-w-[200px] items-center gap-1.5 truncate text-left"
                  >
                    <span className="truncate">{session.title}</span>
                    {projectBadge && (
                      <span className="rounded bg-white/[0.06] px-1 py-0.5 text-[10px] text-zinc-400">
                        {projectBadge}
                      </span>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  aria-label={`Close ${session.title}`}
                  onClick={() => void closeTerminal(session.id)}
                  className="rounded p-0.5 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Terminal viewport area: keep all tabs mounted so switching never resets scrollback or PTYs */}
      <div className="relative min-h-0 flex-1 bg-[#0b0d10]">
        {sessions.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04]">
              <TerminalIcon className="h-5 w-5 text-sky-400" />
            </div>
            <h2 className="mt-3 text-sm font-medium text-zinc-200">No active terminal sessions</h2>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-500">
              Launch multiple independent pseudoterminals to run shells, builds, and coding CLIs
              concurrently. Switching tabs keeps every background process alive.
            </p>
            <button
              type="button"
              onClick={() => void handleCreate()}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-medium text-zinc-950 hover:bg-sky-400"
            >
              <Plus className="h-3.5 w-3.5" />
              Launch Terminal
            </button>
          </div>
        ) : (
          sessions.map((session) => {
            const isActive = session.id === activeTerminalId;
            return (
              <div
                key={session.id}
                className={isActive ? 'h-full w-full' : 'hidden h-full w-full'}
              >
                <TerminalViewport
                  session={session}
                  terminalPrefs={preferences?.terminal ?? DEFAULT_TERMINAL_PREFS}
                  isActive={isActive}
                  clearNonce={clearNonceById[session.id] ?? 0}
                />
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
