import { useEffect, useState } from 'react';
import {
  FileCode2,
  FolderOpen,
  GitCompare,
  PanelBottom,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import type { FileTreeNode, ProviderId } from '@shared/types';
import { useActivityStore } from '../../stores/useActivityStore';
import { useChatStore } from '../../stores/useChatStore';
import { useCoordinatorStore } from '../../stores/useCoordinatorStore';
import { useOrchestrationStore } from '../../stores/useOrchestrationStore';
import { useProjectStore, type WorkspaceViewerTab } from '../../stores/useProjectStore';
import { useTerminalStore } from '../../stores/useTerminalStore';
import { AgentActivityOverlay } from '../activity/AgentActivityOverlay';
import { ChatWorkspacePanel } from '../chat/ChatWorkspacePanel';
import { StartupRecoveryBanner } from '../orchestration/StartupRecoveryBanner';
import { TaskDetailPanel } from '../orchestration/TaskDetailPanel';
import { CodeViewer } from './CodeViewer';
import { DiffViewer } from './DiffViewer';
import { FileTreePanel } from './FileTreePanel';
import { GitChangesPanel } from './GitChangesPanel';

interface ProjectWorkspaceViewProps {
  onBrowseDirectory: (defaultPath?: string) => Promise<string | null>;
  onLaunchProjectTerminal: (projectId: string, rootPath: string) => Promise<void>;
  onInspectAgentTerminal?: (terminalId: string) => void;
  onNavigateToSettings?: () => void;
}

export function ProjectWorkspaceView({
  onBrowseDirectory,
  onLaunchProjectTerminal,
  onInspectAgentTerminal,
  onNavigateToSettings,
}: ProjectWorkspaceViewProps) {
  const {
    projects,
    activeProjectId,
    dirCacheByProject,
    expandedDirsByProject,
    gitByProject,
    includeIgnored,
    openTabs,
    activeTabId,
    sidebarTab,
    isWorkspaceExplorerCollapsed,
    isBottomTerminalOpen,
    error,
    clearError,
    setSidebarTab,
    toggleWorkspaceExplorerCollapsed,
    toggleBottomTerminal,
    setBottomTerminalOpen,
    addProjectPath,
    selectActiveProject,
    toggleDirectory,
    toggleIncludeIgnored,
    refreshActiveWorkspace,
    openFileTab,
    openDiffTab,
    updateFileDraft,
    revertFileDraft,
    saveFileTab,
    createEntry,
    renameEntry,
    deleteEntry,
    selectTab,
    closeTab,
  } = useProjectStore();

  const [pendingCloseTab, setPendingCloseTab] = useState<WorkspaceViewerTab | null>(null);
  const [pendingDeleteNode, setPendingDeleteNode] = useState<FileTreeNode | null>(null);
  const [inspectedTask, setInspectedTask] = useState<{
    workflowId: string;
    taskId: string;
  } | null>(null);

  useEffect(() => {
    setInspectedTask(null);
  }, [activeProjectId]);

  const handleRequestCloseTab = (tab: WorkspaceViewerTab) => {
    if (tab.kind === 'file' && tab.isDirty) {
      setPendingCloseTab(tab);
      return;
    }
    closeTab(tab.id);
  };

  const activeProject = projects.find((item) => item.id === activeProjectId) ?? null;
  const activeTab = openTabs.find((tab) => tab.id === activeTabId) ?? null;
  const dirCache = activeProject ? (dirCacheByProject[activeProject.id] ?? {}) : {};
  const expandedDirs = activeProject ? (expandedDirsByProject[activeProject.id] ?? {}) : {};
  const gitState = activeProject ? (gitByProject[activeProject.id] ?? null) : null;

  const {
    entries: activityEntries,
    environmentsByProject,
    isOverlayExpanded,
    isLoadingEnvironments,
    toggleOverlayExpanded,
    refreshProjectEnvironments,
    launchProviderLogin,
  } = useActivityStore();

  const { loadSessions } = useTerminalStore();

  const {
    threadsByProject,
    isHistoryCollapsed,
    isLoading: isChatLoading,
    isSubmitting: isChatSubmitting,
    error: chatError,
    clearError: clearChatError,
    toggleHistoryCollapsed,
    loadThread,
    submitPrompt,
    clearThread,
  } = useChatStore();

  const coordinatorStatus = useCoordinatorStore((s) => s.status);
  const {
    workflowsById,
    roles,
    routingPreviewByWorkflowId,
    executionEventsByTaskKey,
    truncatedEventsByTaskKey,
    recoverySummary,
    recoveryBannerDismissed,
    isGeneratingDraft,
    busyWorkflowIds,
    error: orchestrationError,
    clearError: clearOrchestrationError,
    dismissRecoveryBanner,
    generateDraft,
    createManualDraft,
    previewRouting,
    approveWorkflow,
    discardDraft,
    approveTask,
    startWorkflow,
    pauseWorkflow,
    resumeWorkflow,
    cancelWorkflow,
    cancelTask,
    retryTask,
    resumeRevisionTask,
  } = useOrchestrationStore();

  const inspectedWorkflow = inspectedTask
    ? (workflowsById[inspectedTask.workflowId] ?? null)
    : null;
  const inspectedTaskRecord =
    inspectedWorkflow && inspectedTask
      ? (inspectedWorkflow.tasks.find((t) => t.id === inspectedTask.taskId) ?? null)
      : null;

  const projectActivities = activeProject
    ? activityEntries.filter((e) => e.projectId === activeProject.id)
    : [];
  const projectEnvironments = activeProject
    ? (environmentsByProject[activeProject.id] ?? [])
    : [];
  const projectThread = activeProject ? (threadsByProject[activeProject.id] ?? null) : null;

  const handleOpenProject = async () => {
    const selected = await onBrowseDirectory(activeProject?.rootPath);
    if (selected) {
      await addProjectPath(selected);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-white/[0.07] bg-[#0e1116]">
      {/* Project Selector Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#11141b] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          {activeProject && (
            <button
              type="button"
              onClick={toggleWorkspaceExplorerCollapsed}
              aria-expanded={!isWorkspaceExplorerCollapsed}
              aria-label="Toggle project explorer"
              title={isWorkspaceExplorerCollapsed ? 'Show Project Explorer' : 'Hide Project Explorer'}
              className="inline-flex shrink-0 items-center rounded border border-white/[0.08] bg-white/[0.03] p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200"
            >
              {isWorkspaceExplorerCollapsed ? (
                <PanelLeftOpen className="h-3.5 w-3.5" />
              ) : (
                <PanelLeftClose className="h-3.5 w-3.5" />
              )}
            </button>
          )}
          <FolderOpen className="h-4 w-4 shrink-0 text-sky-400" />

          {projects.length > 0 ? (
            <select
              aria-label="Active project"
              value={activeProjectId ?? ''}
              onChange={(event) =>
                void selectActiveProject(event.target.value || null)
              }
              className="max-w-[220px] rounded border border-white/[0.09] bg-[#0b0d10] px-2 py-1 text-xs font-medium text-zinc-100 focus:border-sky-500/50 focus:outline-none"
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-xs text-zinc-400">No project open</span>
          )}

          {activeProject && (
            <span
              className="hidden max-w-[340px] truncate font-mono text-[11px] text-zinc-500 lg:inline"
              title={activeProject.rootPath}
            >
              {activeProject.rootPath}
            </span>
          )}

          <button
            type="button"
            onClick={() => void handleOpenProject()}
            className="inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-xs font-medium text-zinc-950 hover:bg-sky-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Open Project
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {activeProject && (
            <button
              type="button"
              onClick={() =>
                void onLaunchProjectTerminal(activeProject.id, activeProject.rootPath)
              }
              className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-xs text-zinc-300 hover:bg-white/[0.08]"
            >
              <TerminalIcon className="h-3 w-3 text-sky-400" />
              New Project Terminal
            </button>
          )}
          <button
            type="button"
            onClick={toggleBottomTerminal}
            aria-pressed={isBottomTerminalOpen}
            title={isBottomTerminalOpen ? 'Hide Developer Terminals' : 'Show Developer Terminals'}
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs ${
              isBottomTerminalOpen
                ? 'border-sky-500/40 bg-sky-500/15 text-sky-200'
                : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]'
            }`}
          >
            <PanelBottom className="h-3.5 w-3.5" />
            {isBottomTerminalOpen ? 'Hide Dev Terminals' : 'Dev Terminals'}
          </button>
        </div>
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

      {!activeProject ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04]">
            <FolderOpen className="h-5 w-5 text-sky-400" />
          </div>
          <h2 className="mt-3 text-sm font-medium text-zinc-200">Open a Local Project</h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-500">
            Browse project files respecting .gitignore, inspect read-only Git diffs, and launch
            isolated terminal sessions inside your project directory.
          </p>
          <button
            type="button"
            onClick={() => void handleOpenProject()}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-medium text-zinc-950 hover:bg-sky-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Select Project Folder
          </button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* Left Explorer / Source Control Sidebar */}
          {!isWorkspaceExplorerCollapsed && (
            <aside className="flex w-56 shrink-0 flex-col border-r border-white/[0.07] bg-[#0e1116] lg:w-60">
            <div className="grid grid-cols-2 border-b border-white/[0.07] bg-[#11141b] text-xs">
              <button
                type="button"
                onClick={() => setSidebarTab('files')}
                className={`flex items-center justify-center gap-1.5 py-2 font-medium ${
                  sidebarTab === 'files'
                    ? 'border-b-2 border-sky-400 text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                Explorer
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('git')}
                className={`flex items-center justify-center gap-1.5 py-2 font-medium ${
                  sidebarTab === 'git'
                    ? 'border-b-2 border-sky-400 text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                <GitCompare className="h-3.5 w-3.5" />
                Changes ({gitState?.changes.length ?? 0})
              </button>
            </div>

            <div className="min-h-0 flex-1">
              {sidebarTab === 'files' ? (
                <FileTreePanel
                  projectId={activeProject.id}
                  dirCache={dirCache}
                  expandedDirs={expandedDirs}
                  selectedFilePath={
                    activeTab?.kind === 'file' ? activeTab.relativePath : null
                  }
                  gitChanges={gitState?.changes ?? []}
                  includeIgnored={includeIgnored}
                  onToggleDir={(dir) => void toggleDirectory(dir)}
                  onSelectFile={(relPath) => void openFileTab(relPath)}
                  onCreateEntry={(relPath, kind) => createEntry(relPath, kind)}
                  onRenameEntry={(oldPath, newPath) => renameEntry(oldPath, newPath)}
                  onRequestDeleteEntry={(node) => setPendingDeleteNode(node)}
                  onToggleIncludeIgnored={() => void toggleIncludeIgnored()}
                  onRefresh={() => void refreshActiveWorkspace()}
                />
              ) : (
                <GitChangesPanel
                  gitState={gitState}
                  onOpenDiff={(relPath, staged) => void openDiffTab(relPath, staged)}
                  onRefresh={() => void refreshActiveWorkspace()}
                />
              )}
            </div>
          </aside>
          )}

          {/* Main Canvas: Floating Activity Overlay + Collapsible Editor Tabs + Agent Chatbox */}
          <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[#0b0d10]">
            <AgentActivityOverlay
              entries={projectActivities}
              isExpanded={isOverlayExpanded}
              onToggleExpand={toggleOverlayExpanded}
              onInspectTerminal={(terminalId) => {
                setBottomTerminalOpen(true);
                onInspectAgentTerminal?.(terminalId);
              }}
            />

            {openTabs.length > 0 && (
              <div className="flex h-[44%] min-h-[180px] shrink-0 flex-col border-b border-white/[0.08]">
                <div
                  role="tablist"
                  aria-label="Open workspace files"
                  className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.07] bg-[#0e1116] px-2 py-1 pr-44"
                >
                  {openTabs.map((tab) => {
                    const isActive = tab.id === activeTabId;
                    return (
                      <div
                        key={tab.id}
                        className={`flex shrink-0 items-center gap-1.5 rounded border px-2 py-1 text-xs ${
                          isActive
                            ? 'border-sky-500/40 bg-[#151a24] text-zinc-100'
                            : 'border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                        }`}
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          onClick={() => selectTab(tab.id)}
                          title={tab.relativePath}
                          className="flex max-w-[180px] items-center gap-1 truncate text-left"
                        >
                          <span className="truncate">{tab.title}</span>
                          {tab.kind === 'file' && tab.isDirty && (
                            <span aria-label="Unsaved changes" className="text-amber-400">
                              ●
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`Close ${tab.title}`}
                          onClick={() => handleRequestCloseTab(tab)}
                          className="rounded p-0.5 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="min-h-0 flex-1">
                  {activeTab?.kind === 'file' ? (
                    <CodeViewer
                      loading={activeTab.loading}
                      fileResult={activeTab.fileResult}
                      draftContent={activeTab.draftContent}
                      isDirty={activeTab.isDirty}
                      isSaving={activeTab.isSaving}
                      externalModifiedWhileDirty={activeTab.externalModifiedWhileDirty}
                      error={activeTab.error}
                      onChangeContent={(content) => updateFileDraft(activeTab.id, content)}
                      onSave={() => void saveFileTab(activeTab.id)}
                      onRevert={() => revertFileDraft(activeTab.id)}
                    />
                  ) : activeTab ? (
                    <DiffViewer
                      loading={activeTab.loading}
                      diffResult={activeTab.diffResult}
                      error={activeTab.error}
                    />
                  ) : null}
                </div>
              </div>
            )}

            <div className="flex min-h-0 flex-1 flex-col">
              {recoverySummary && !recoveryBannerDismissed && (
                <div className="border-b border-white/[0.06] px-4 py-2">
                  <StartupRecoveryBanner
                    summary={recoverySummary}
                    dismissed={recoveryBannerDismissed}
                    projectIdFilter={activeProject.id}
                    onResumeWorkflow={async (pid, wfId) => {
                      await resumeWorkflow(pid, wfId);
                    }}
                    onDismiss={dismissRecoveryBanner}
                  />
                </div>
              )}

              <div className="flex min-h-0 flex-1">
                <div className="min-w-0 flex-1">
                  <ChatWorkspacePanel
                    project={activeProject}
                    projects={projects}
                    thread={projectThread}
                    environments={projectEnvironments}
                    isHistoryCollapsed={isHistoryCollapsed}
                    isLoading={isChatLoading}
                    isSubmitting={isChatSubmitting}
                    isRefreshingEnvironments={isLoadingEnvironments}
                    error={chatError ?? orchestrationError}
                    onClearError={() => {
                      clearChatError();
                      clearOrchestrationError();
                    }}
                    onToggleHistory={toggleHistoryCollapsed}
                    onSelectProject={(projectId) => selectActiveProject(projectId)}
                    onSubmitPrompt={(promptText, provider) =>
                      submitPrompt(activeProject.id, promptText, provider)
                    }
                    onClearThread={() => clearThread(activeProject.id)}
                    onOpenDevTerminals={() => setBottomTerminalOpen(true)}
                    onRefreshEnvironments={async () => {
                      await refreshProjectEnvironments(activeProject.id);
                      await loadSessions();
                    }}
                    onLaunchProviderLogin={async (providerId: ProviderId) => {
                      const session = await launchProviderLogin(activeProject.id, providerId);
                      if (session) {
                        setBottomTerminalOpen(true);
                      }
                    }}
                    workflowsById={workflowsById}
                    roles={roles}
                    routingPreviewByWorkflowId={routingPreviewByWorkflowId}
                    coordinatorConfigured={Boolean(coordinatorStatus?.credential.configured)}
                    isGeneratingDraft={isGeneratingDraft}
                    busyWorkflowIds={busyWorkflowIds}
                    onNavigateToSettings={onNavigateToSettings}
                    onGenerateDraft={async (objective) => {
                      const draft = await generateDraft({
                        projectId: activeProject.id,
                        objective,
                        recordInChat: true,
                      });
                      if (draft) {
                        await loadThread(activeProject.id);
                        return true;
                      }
                      return false;
                    }}
                    onCreateManualDraft={async (payload) => {
                      const draft = await createManualDraft({
                        projectId: activeProject.id,
                        title: payload.title,
                        objective: payload.objective,
                        summary: payload.summary,
                        tasks: payload.tasks,
                        recordInChat: true,
                      });
                      if (draft) {
                        await loadThread(activeProject.id);
                        return true;
                      }
                      return false;
                    }}
                    onPreviewRouting={async (workflowId) => {
                      await previewRouting(activeProject.id, workflowId);
                    }}
                    onApproveWorkflow={async (workflowId, choice) => {
                      await approveWorkflow({
                        projectId: activeProject.id,
                        workflowId,
                        allowWriteActions: choice.allowWriteActions,
                        approveWriteTaskIds: choice.approveWriteTaskIds,
                      });
                    }}
                    onApproveAndStartWorkflow={async (workflowId, choice) => {
                      const approved = await approveWorkflow({
                        projectId: activeProject.id,
                        workflowId,
                        allowWriteActions: choice.allowWriteActions,
                        approveWriteTaskIds: choice.approveWriteTaskIds,
                      });
                      if (approved) {
                        await startWorkflow(activeProject.id, workflowId);
                      }
                    }}
                    onStartWorkflow={async (workflowId) => {
                      await startWorkflow(activeProject.id, workflowId);
                    }}
                    onDiscardDraft={async (workflowId) => {
                      if (inspectedTask?.workflowId === workflowId) {
                        setInspectedTask(null);
                      }
                      await discardDraft(activeProject.id, workflowId);
                    }}
                    onPauseWorkflow={async (workflowId) => {
                      await pauseWorkflow(activeProject.id, workflowId);
                    }}
                    onResumeWorkflow={async (workflowId) => {
                      await resumeWorkflow(activeProject.id, workflowId);
                    }}
                    onCancelWorkflow={async (workflowId) => {
                      await cancelWorkflow(activeProject.id, workflowId);
                    }}
                    onApproveTask={async (workflowId, taskId) => {
                      await approveTask(activeProject.id, workflowId, taskId);
                    }}
                    onInspectTask={(workflowId, taskId) =>
                      setInspectedTask({ workflowId, taskId })
                    }
                    onOpenFile={(relativePath) => void openFileTab(relativePath)}
                  />
                </div>

                {inspectedWorkflow && inspectedTaskRecord && (
                  <aside className="w-[360px] shrink-0 border-l border-white/[0.08] p-2.5 lg:w-[420px]">
                    <TaskDetailPanel
                      workflow={inspectedWorkflow}
                      task={inspectedTaskRecord}
                      executionEvents={
                        executionEventsByTaskKey[
                          `${inspectedWorkflow.id}::${inspectedTaskRecord.id}`
                        ] ?? []
                      }
                      truncatedEventsCount={
                        truncatedEventsByTaskKey[
                          `${inspectedWorkflow.id}::${inspectedTaskRecord.id}`
                        ] ?? 0
                      }
                      isBusy={Boolean(busyWorkflowIds[inspectedWorkflow.id])}
                      onClose={() => setInspectedTask(null)}
                      onApproveTask={async (tid) => {
                        await approveTask(inspectedWorkflow.projectId, inspectedWorkflow.id, tid);
                      }}
                      onCancelTask={async (tid) => {
                        await cancelTask(inspectedWorkflow.projectId, inspectedWorkflow.id, tid);
                      }}
                      onRetryTask={async (tid) => {
                        await retryTask(inspectedWorkflow.projectId, inspectedWorkflow.id, tid);
                      }}
                      onResumeRevisionTask={async (tid, feedback) => {
                        await resumeRevisionTask(
                          inspectedWorkflow.projectId,
                          inspectedWorkflow.id,
                          tid,
                          feedback,
                        );
                      }}
                      onOpenFile={(relPath) => void openFileTab(relPath)}
                    />
                  </aside>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {pendingCloseTab && pendingCloseTab.kind === 'file' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Unsaved changes confirmation"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-sm rounded-lg border border-white/[0.1] bg-[#11141b] p-4 shadow-xl">
            <h3 className="text-sm font-semibold text-zinc-100">Unsaved Changes</h3>
            <p className="mt-1.5 text-xs text-zinc-400">
              <span className="font-mono text-zinc-200">{pendingCloseTab.relativePath}</span> has
              unsaved edits. Do you want to save before closing?
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingCloseTab(null)}
                className="rounded border border-white/[0.09] px-2.5 py-1 text-xs text-zinc-300 hover:bg-white/[0.06]"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = pendingCloseTab.id;
                  setPendingCloseTab(null);
                  closeTab(id);
                }}
                className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-200 hover:bg-rose-500/20"
              >
                Discard Changes
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = pendingCloseTab.id;
                  void saveFileTab(id).then((saved) => {
                    if (saved) {
                      setPendingCloseTab(null);
                      closeTab(id);
                    }
                  });
                }}
                className="rounded bg-sky-500 px-2.5 py-1 text-xs font-medium text-zinc-950 hover:bg-sky-400"
              >
                Save & Close
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDeleteNode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-sm rounded-lg border border-white/[0.1] bg-[#11141b] p-4 shadow-xl">
            <h3 className="text-sm font-semibold text-zinc-100">
              Delete {pendingDeleteNode.kind === 'directory' ? 'Folder' : 'File'}?
            </h3>
            <p className="mt-1.5 text-xs text-zinc-400">
              This will permanently remove{' '}
              <span className="font-mono text-zinc-200">{pendingDeleteNode.relativePath}</span> from
              disk.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteNode(null)}
                className="rounded border border-white/[0.09] px-2.5 py-1 text-xs text-zinc-300 hover:bg-white/[0.06]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingDeleteNode.relativePath;
                  setPendingDeleteNode(null);
                  void deleteEntry(target);
                }}
                className="rounded bg-rose-500 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-400"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
