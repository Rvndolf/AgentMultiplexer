import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  Columns2,
  Columns3,
  Eraser,
  FolderOpen,
  Grid2x2,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Square,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import type {
  AccountProfile,
  AppPreferences,
  DetectedShellOption,
  ProjectMetadata,
  ProviderId,
  ProviderInfo,
  TerminalLayoutMode,
  TerminalSession,
} from '@shared/types';
import { useTerminalStore, type ProviderFilter } from '../../stores/useTerminalStore';
import { TerminalViewport } from './TerminalViewport';

interface TerminalWorkspaceProps {
  preferences: AppPreferences | null;
  activeProject: ProjectMetadata | null;
  scopeProjectId?: string | null;
  projects: ProjectMetadata[];
  providers: ProviderInfo[];
  accounts: AccountProfile[];
  shells: DetectedShellOption[];
  agentError?: string | null;
  onClearAgentError?: () => void;
  onBrowseDirectory: (defaultPath?: string) => Promise<string | null>;
  onLaunchProviderTerminal: (params: {
    providerId: ProviderId;
    accountProfileId: string | null;
    projectId: string | null;
    workingDirectory?: string;
  }) => Promise<TerminalSession | null>;
}

const DEFAULT_TERMINAL_PREFS = {
  defaultShell: '',
  fontSize: 13,
  fontFamily: 'JetBrains Mono, Menlo, Monaco, monospace',
  scrollbackLines: 5000,
  cursorBlink: true,
};

const LAYOUT_OPTIONS: Array<{
  id: TerminalLayoutMode;
  label: string;
  icon: typeof Square;
}> = [
  { id: 'single', label: 'Single', icon: Square },
  { id: 'two-column', label: '2-Col', icon: Columns2 },
  { id: 'three-column', label: '3-Col', icon: Columns3 },
  { id: 'four-grid', label: '4-Grid', icon: Grid2x2 },
  { id: 'flexible', label: 'Flex', icon: LayoutGrid },
];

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

function providerLabel(providerId: string, providers: ProviderInfo[]): string {
  if (providerId === 'shell') {
    return 'Shell';
  }
  return providers.find((p) => p.providerId === providerId)?.displayName ?? providerId;
}

export function TerminalWorkspace({
  preferences,
  activeProject,
  scopeProjectId = null,
  projects,
  providers,
  accounts,
  shells,
  agentError = null,
  onClearAgentError,
  onBrowseDirectory,
  onLaunchProviderTerminal,
}: TerminalWorkspaceProps) {
  const {
    sessions,
    activeTerminalId,
    providerFilter,
    layoutMode,
    panelOrder,
    minimizedIds,
    maximizedId,
    panelWeights,
    isCreating,
    error,
    clearNonceById,
    clearError,
    selectTerminal,
    setProviderFilter,
    setLayoutMode,
    minimizeTerminal,
    restoreTerminal,
    toggleMaximizeTerminal,
    movePanel,
    adjustPanelWeight,
    createTerminal,
    renameTerminal,
    clearTerminal,
    closeTerminal,
  } = useTerminalStore();

  const [customCwdOverride, setCustomCwdOverride] = useState<string | null>(null);
  const [selectedShellExe, setSelectedShellExe] = useState<string>('');
  const [launchProviderId, setLaunchProviderId] = useState<string>('shell');
  const [launchAccountId, setLaunchAccountId] = useState<string>('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState<string>('');

  const targetCwd =
    customCwdOverride ??
    activeProject?.rootPath ??
    preferences?.defaultWorkingDirectory ??
    '';

  const effectiveLaunchProvider: string =
    providerFilter === 'all' ? launchProviderId : providerFilter;

  useEffect(() => {
    setCustomCwdOverride(null);
  }, [activeProject?.id]);

  useEffect(() => {
    if (effectiveLaunchProvider === 'shell') {
      setLaunchAccountId('');
      return;
    }
    const matching = accounts.filter((a) => a.providerId === effectiveLaunchProvider);
    if (!matching.some((a) => a.id === launchAccountId)) {
      setLaunchAccountId(matching[0]?.id ?? '');
    }
  }, [effectiveLaunchProvider, accounts, launchAccountId]);

  const handleBrowseCwd = async () => {
    const picked = await onBrowseDirectory(targetCwd);
    if (picked) {
      setCustomCwdOverride(picked);
    }
  };

  const handleCreate = async () => {
    clearError();
    onClearAgentError?.();

    const useActiveProject = !customCwdOverride && activeProject !== null;
    const projectId = useActiveProject ? activeProject.id : null;

    if (effectiveLaunchProvider !== 'shell') {
      await onLaunchProviderTerminal({
        providerId: effectiveLaunchProvider,
        accountProfileId: launchAccountId || null,
        projectId,
        ...(targetCwd ? { workingDirectory: targetCwd } : {}),
      });
      return;
    }

    await createTerminal({
      ...(targetCwd ? { cwd: targetCwd } : {}),
      ...(selectedShellExe ? { shell: selectedShellExe } : {}),
      projectId,
      providerId: 'shell',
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
  const accountById = new Map(accounts.map((a) => [a.id, a]));

  const providerTabs: Array<{ id: ProviderFilter; label: string }> = [
    { id: 'all', label: 'All Terminals' },
    ...providers.map((p) => ({ id: p.providerId as ProviderFilter, label: p.displayName })),
    { id: 'shell', label: 'Shell' },
  ];

  const scopedSessions = scopeProjectId
    ? sessions.filter((s) => s.projectId === scopeProjectId || s.projectId === null)
    : sessions;

  const countForFilter = (filter: ProviderFilter): number =>
    filter === 'all'
      ? scopedSessions.length
      : scopedSessions.filter((s) => s.providerId === filter).length;

  const isVisibleSession = (session: TerminalSession): boolean => {
    if (scopeProjectId && session.projectId !== scopeProjectId && session.projectId !== null) {
      return false;
    }
    if (providerFilter !== 'all' && session.providerId !== providerFilter) {
      return false;
    }
    if (minimizedIds.includes(session.id)) {
      return false;
    }
    if (maximizedId !== null) {
      return session.id === maximizedId;
    }
    if (layoutMode === 'single') {
      const activeScoped =
        scopedSessions.find((s) => s.id === activeTerminalId)?.id ?? scopedSessions[0]?.id ?? null;
      return session.id === activeScoped;
    }
    return true;
  };

  const minimizedSessions = scopedSessions.filter(
    (s) =>
      minimizedIds.includes(s.id) &&
      (providerFilter === 'all' || s.providerId === providerFilter),
  );

  const visibleCount = scopedSessions.filter(isVisibleSession).length;

  const gridContainerClass = (() => {
    if (maximizedId !== null || layoutMode === 'single' || visibleCount <= 1) {
      return 'grid h-full w-full grid-cols-1 gap-2 p-2';
    }
    if (layoutMode === 'two-column') {
      return 'grid h-full w-full auto-rows-fr grid-cols-1 gap-2 p-2 md:grid-cols-2';
    }
    if (layoutMode === 'three-column') {
      return 'grid h-full w-full auto-rows-fr grid-cols-1 gap-2 p-2 lg:grid-cols-3';
    }
    if (layoutMode === 'four-grid') {
      return 'grid h-full w-full grid-cols-1 gap-2 p-2 md:grid-cols-2 md:auto-rows-fr';
    }
    return 'flex h-full w-full flex-wrap gap-2 p-2';
  })();

  const availableAccountsForLaunch =
    effectiveLaunchProvider === 'shell'
      ? []
      : accounts.filter((a) => a.providerId === effectiveLaunchProvider);

  const activeProviderInfo =
    effectiveLaunchProvider === 'shell'
      ? null
      : (providers.find((p) => p.providerId === effectiveLaunchProvider) ?? null);

  const visibleError = error ?? agentError;
  const createButtonLabel =
    providerFilter === 'all'
      ? 'New Terminal'
      : `New ${providerLabel(effectiveLaunchProvider, providers)} Terminal`;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-white/[0.07] bg-[#0e1116]">
      {/* Provider Filter Tabs & Layout Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#0e1116] px-3 py-1.5">
        <div role="tablist" aria-label="Provider terminal categories" className="flex flex-wrap items-center gap-1">
          {providerTabs.map((tab) => {
            const active = providerFilter === tab.id;
            const count = countForFilter(tab.id);
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setProviderFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors ${
                  active
                    ? 'bg-sky-500/15 font-medium text-sky-200 border border-sky-500/30'
                    : 'border border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono text-[10px] text-zinc-500">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1" role="group" aria-label="Terminal layout modes">
          {LAYOUT_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = maximizedId === null && layoutMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLayoutMode(opt.id)}
                title={`${opt.label} layout`}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] ${
                  active
                    ? 'bg-white/[0.1] font-medium text-zinc-100'
                    : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200'
                }`}
              >
                <Icon className="h-3 w-3" />
                <span className="hidden sm:inline">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Launch Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#11141b] px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleBrowseCwd()}
            title="Select working directory for next terminal"
            className="inline-flex max-w-[240px] items-center gap-1.5 rounded border border-white/[0.08] bg-[#0b0d10] px-2.5 py-1 text-xs text-zinc-300 hover:border-white/[0.15] hover:text-zinc-100"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
            <span className="truncate font-mono text-[11px]">
              {targetCwd || 'Default workspace'}
            </span>
          </button>

          {providerFilter === 'all' ? (
            <select
              aria-label="Launch provider"
              value={launchProviderId}
              onChange={(e) => setLaunchProviderId(e.target.value)}
              className="rounded border border-white/[0.09] bg-[#0b0d10] px-2 py-1 text-xs text-zinc-200 focus:border-sky-500/50 focus:outline-none"
            >
              <option value="shell">Shell</option>
              {providers.map((provider) => (
                <option key={provider.providerId} value={provider.providerId}>
                  {provider.displayName}
                  {provider.installed ? '' : ' (not detected)'}
                </option>
              ))}
            </select>
          ) : (
            <span
              className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-xs font-medium text-sky-200"
              title="Active provider filter controls new terminal type"
            >
              {providerLabel(effectiveLaunchProvider, providers)}
              {activeProviderInfo && !activeProviderInfo.installed ? ' (not detected)' : ''}
            </span>
          )}

          {effectiveLaunchProvider === 'shell' && shells.length > 0 && (
            <select
              aria-label="Shell executable"
              value={selectedShellExe}
              onChange={(e) => setSelectedShellExe(e.target.value)}
              className="rounded border border-white/[0.09] bg-[#0b0d10] px-2 py-1 text-xs text-zinc-200 focus:border-sky-500/50 focus:outline-none"
            >
              <option value="">Default shell</option>
              {shells.map((s) => (
                <option key={s.id} value={s.executable}>
                  {s.label}
                </option>
              ))}
            </select>
          )}

          {effectiveLaunchProvider !== 'shell' && (
            <select
              aria-label="Account profile"
              value={launchAccountId}
              onChange={(e) => setLaunchAccountId(e.target.value)}
              className="rounded border border-white/[0.09] bg-[#0b0d10] px-2 py-1 text-xs text-zinc-200 focus:border-sky-500/50 focus:outline-none"
            >
              <option value="">
                {effectiveLaunchProvider === 'antigravity'
                  ? 'Active CLI login'
                  : 'Default CLI account'}
              </option>
              {availableAccountsForLaunch.map((acct) => (
                <option key={acct.id} value={acct.id}>
                  {acct.label}
                  {acct.authMode === 'cli-profile-dir' && effectiveLaunchProvider !== 'antigravity'
                    ? ' (isolated)'
                    : ' (label only)'}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={isCreating}
            onClick={() => void handleCreate()}
            className="inline-flex items-center gap-1.5 rounded bg-sky-500 px-2.5 py-1 text-xs font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {isCreating ? 'Launching...' : createButtonLabel}
          </button>
        </div>

        {maximizedId && (
          <button
            type="button"
            onClick={() => toggleMaximizeTerminal(maximizedId)}
            className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-xs text-sky-200 hover:bg-sky-500/25"
          >
            <RotateCcw className="h-3 w-3" />
            Restore Layout
          </button>
        )}
      </div>

      {visibleError && (
        <div
          role="alert"
          className="flex items-center justify-between border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200"
        >
          <span>{visibleError}</span>
          <button
            type="button"
            onClick={() => {
              clearError();
              onClearAgentError?.();
            }}
            className="rounded px-2 py-0.5 text-[11px] hover:bg-rose-500/20"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Session tab strip (quick focus across all sessions in current provider filter) */}
      {scopedSessions.length > 0 && (
        <div
          role="tablist"
          aria-label="Terminal sessions"
          className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.07] bg-[#0e1116] px-2 py-1.5"
        >
          {scopedSessions
            .filter((s) => providerFilter === 'all' || s.providerId === providerFilter)
            .map((session) => {
              const isActive = session.id === activeTerminalId;
              const isMinimized = minimizedIds.includes(session.id);
              const projectBadge = session.projectId
                ? projectNameById.get(session.projectId)
                : undefined;

              return (
                <button
                  key={session.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => selectTerminal(session.id)}
                  title={`${session.cwd} (${providerLabel(session.providerId, providers)})`}
                  className={`flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors ${
                    isActive
                      ? 'border-sky-500/40 bg-[#151a24] text-zinc-100'
                      : 'border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass(session.status)}`} />
                  <span className="max-w-[140px] truncate">{session.title}</span>
                  {projectBadge && (
                    <span className="rounded bg-white/[0.06] px-1 text-[10px] text-zinc-400">
                      {projectBadge}
                    </span>
                  )}
                  {isMinimized && (
                    <span className="rounded bg-amber-500/15 px-1 text-[10px] text-amber-300">
                      min
                    </span>
                  )}
                </button>
              );
            })}
        </div>
      )}

      {/* Single persistent container keeping every TerminalViewport mounted across layout/tab/filter changes */}
      <div className="relative min-h-0 flex-1 overflow-y-auto bg-[#0b0d10]">
        {scopedSessions.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04]">
              <TerminalIcon className="h-5 w-5 text-sky-400" />
            </div>
            <h2 className="mt-3 text-sm font-medium text-zinc-200">No active terminal sessions</h2>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-500">
              Launch multiple independent shells or provider CLIs (Antigravity, Codex CLI,
              OpenCode) in grid or focused layouts. Minimized terminals continue running in the
              background.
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
        )}
        {sessions.length > 0 && (
          <div className={scopedSessions.length === 0 ? 'hidden' : gridContainerClass}>
            {sessions.map((session) => {
              const visible = isVisibleSession(session);
              const isActive = session.id === activeTerminalId;
              const isEditing = editingId === session.id;
              const isMaximized = maximizedId === session.id;
              const orderIndex = panelOrder.indexOf(session.id);
              const weight = panelWeights[session.id] ?? 1;
              const acct = session.accountProfileId
                ? accountById.get(session.accountProfileId)
                : undefined;
              const projName = session.projectId
                ? projectNameById.get(session.projectId)
                : undefined;

              return (
                <div
                  key={session.id}
                  onClick={() => selectTerminal(session.id)}
                  style={{
                    order: orderIndex >= 0 ? orderIndex : 0,
                    ...(layoutMode === 'flexible' && visible
                      ? { flexGrow: weight, flexBasis: '340px', minHeight: '220px' }
                      : {}),
                  }}
                  className={
                    visible
                      ? `flex min-h-[220px] flex-col overflow-hidden rounded-md border bg-[#0e1116] ${
                          isActive ? 'border-sky-500/45' : 'border-white/[0.08]'
                        }`
                      : 'hidden'
                  }
                >
                  {/* Panel Header */}
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] bg-[#11141b] px-2.5 py-1.5 text-xs">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass(session.status)}`}
                      />
                      <span className="inline-flex shrink-0 items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                        {session.providerId !== 'shell' && <Bot className="h-2.5 w-2.5" />}
                        {providerLabel(session.providerId, providers)}
                      </span>
                      {acct && (
                        <span className="shrink-0 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          {acct.label}
                        </span>
                      )}
                      {projName && (
                        <span className="hidden shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-300 sm:inline">
                          {projName}
                        </span>
                      )}

                      {isEditing ? (
                        <form
                          onSubmit={(e) => void commitRename(e)}
                          onClick={(e) => e.stopPropagation()}
                          className="flex items-center gap-1"
                        >
                          <input
                            aria-label="Rename terminal title"
                            autoFocus
                            value={editingTitle}
                            onChange={(e) => setEditingTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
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
                        <span
                          onDoubleClick={() => beginRename(session)}
                          title={session.cwd}
                          className="truncate font-medium text-zinc-200"
                        >
                          {session.title}
                        </span>
                      )}
                    </div>

                    <div
                      className="flex shrink-0 items-center gap-0.5 text-zinc-400"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {layoutMode === 'flexible' && (
                        <>
                          <button
                            type="button"
                            aria-label={`Shrink ${session.title}`}
                            onClick={() => adjustPanelWeight(session.id, -0.25)}
                            className="rounded px-1 py-0.5 text-[10px] hover:bg-white/[0.08] hover:text-zinc-100"
                            title="Decrease panel width"
                          >
                            -
                          </button>
                          <button
                            type="button"
                            aria-label={`Expand ${session.title}`}
                            onClick={() => adjustPanelWeight(session.id, 0.25)}
                            className="rounded px-1 py-0.5 text-[10px] hover:bg-white/[0.08] hover:text-zinc-100"
                            title="Increase panel width"
                          >
                            +
                          </button>
                        </>
                      )}
                      {layoutMode !== 'single' && !isMaximized && (
                        <>
                          <button
                            type="button"
                            aria-label={`Move ${session.title} left`}
                            onClick={() => movePanel(session.id, 'left')}
                            title="Move panel left"
                            className="rounded p-1 hover:bg-white/[0.08] hover:text-zinc-100"
                          >
                            <ArrowLeft className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Move ${session.title} right`}
                            onClick={() => movePanel(session.id, 'right')}
                            title="Move panel right"
                            className="rounded p-1 hover:bg-white/[0.08] hover:text-zinc-100"
                          >
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        aria-label={`Rename ${session.title}`}
                        onClick={() => beginRename(session)}
                        title="Rename"
                        className="rounded p-1 hover:bg-white/[0.08] hover:text-zinc-100"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Clear ${session.title}`}
                        onClick={() => clearTerminal(session.id)}
                        title="Clear output"
                        className="rounded p-1 hover:bg-white/[0.08] hover:text-zinc-100"
                      >
                        <Eraser className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Minimize ${session.title}`}
                        onClick={() => minimizeTerminal(session.id)}
                        title="Minimize panel (keeps process running)"
                        className="rounded p-1 hover:bg-white/[0.08] hover:text-zinc-100"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={
                          isMaximized ? `Restore ${session.title}` : `Maximize ${session.title}`
                        }
                        onClick={() => toggleMaximizeTerminal(session.id)}
                        title={isMaximized ? 'Restore layout' : 'Maximize panel'}
                        className="rounded p-1 hover:bg-white/[0.08] hover:text-zinc-100"
                      >
                        {isMaximized ? (
                          <Minimize2 className="h-3 w-3" />
                        ) : (
                          <Maximize2 className="h-3 w-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Close ${session.title}`}
                        onClick={() => void closeTerminal(session.id)}
                        title="Close and terminate terminal"
                        className="rounded p-1 hover:bg-rose-500/20 hover:text-rose-300"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {/* xterm Viewport */}
                  <div className="min-h-0 flex-1">
                    <TerminalViewport
                      session={session}
                      terminalPrefs={preferences?.terminal ?? DEFAULT_TERMINAL_PREFS}
                      isActive={visible && isActive}
                      clearNonce={clearNonceById[session.id] ?? 0}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Minimized Terminals Dock Strip */}
      {minimizedSessions.length > 0 && (
        <div
          aria-label="Minimized terminals"
          className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.07] bg-[#11141b] px-3 py-1.5 text-xs"
        >
          <span className="text-[11px] text-zinc-500">Minimized (still running):</span>
          {minimizedSessions.map((session) => (
            <button
              key={session.id}
              type="button"
              onClick={() => restoreTerminal(session.id)}
              className="inline-flex items-center gap-1.5 rounded border border-white/[0.09] bg-[#0b0d10] px-2 py-0.5 text-xs text-zinc-200 hover:border-sky-500/40"
            >
              <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass(session.status)}`} />
              <span>{session.title}</span>
              <span className="text-[10px] text-sky-400">Restore</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
