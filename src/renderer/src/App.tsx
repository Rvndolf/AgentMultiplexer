import { useEffect, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { ChevronDown, GripHorizontal } from 'lucide-react';
import { NAV_SECTIONS } from '@shared/constants/ipc';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { AgentsWorkspaceView } from './features/agents/AgentsWorkspaceView';
import { OverviewView } from './features/dashboard/OverviewView';
import { WorkflowsView } from './features/orchestration/WorkflowsView';
import { ProjectsManagerView } from './features/projects/ProjectsManagerView';
import { SettingsView } from './features/settings/SettingsView';
import { TerminalWorkspace } from './features/terminals/TerminalWorkspace';
import { ProjectWorkspaceView } from './features/workspace/ProjectWorkspaceView';
import { useActivityStore } from './stores/useActivityStore';
import { useAgentStore } from './stores/useAgentStore';
import { useAppStore } from './stores/useAppStore';
import { useChatStore } from './stores/useChatStore';
import { useCoordinatorStore } from './stores/useCoordinatorStore';
import { useOrchestrationStore } from './stores/useOrchestrationStore';
import { useProjectStore } from './stores/useProjectStore';
import { useTerminalStore } from './stores/useTerminalStore';

export function App() {
  const {
    activeSection,
    appInfo,
    preferences,
    isSidebarCollapsed,
    isLoading,
    isSavingSettings,
    error,
    settingsSavedMessage,
    setActiveSection,
    toggleSidebarCollapsed,
    clearError,
    initialize,
    updatePreferences,
    browseDirectory,
  } = useAppStore();

  const {
    sessions,
    loadSessions,
    initEventBridge,
    createTerminal,
    selectTerminal,
  } = useTerminalStore();

  const {
    projects,
    activeProjectId,
    isBottomTerminalOpen,
    workspaceTerminalHeight,
    setWorkspaceTerminalHeight,
    toggleBottomTerminal,
    loadProjects,
    initWorkspaceBridge,
    selectActiveProject,
  } = useProjectStore();

  const {
    providers,
    accounts,
    shells,
    error: agentError,
    clearError: clearAgentError,
    initializeAgentWorkspace,
    launchProviderTerminal,
  } = useAgentStore();

  const { initActivityBridge, ensureProjectEnvironments } = useActivityStore();
  const { loadThread } = useChatStore();
  const { loadStatus: loadCoordinatorStatus } = useCoordinatorStore();
  const { initOrchestrationBridge, loadProjectWorkflows } = useOrchestrationStore();

  useEffect(() => {
    void initialize();
    const unsubTerminals = initEventBridge();
    const unsubWorkspace = initWorkspaceBridge();
    const unsubActivity = initActivityBridge();
    const unsubOrchestration = initOrchestrationBridge();
    void loadSessions();
    void loadProjects();
    void initializeAgentWorkspace();
    void loadCoordinatorStatus();

    return () => {
      unsubTerminals();
      unsubWorkspace();
      unsubActivity();
      unsubOrchestration();
    };
  }, [
    initialize,
    initEventBridge,
    initWorkspaceBridge,
    initActivityBridge,
    initOrchestrationBridge,
    loadSessions,
    loadProjects,
    initializeAgentWorkspace,
    loadCoordinatorStatus,
  ]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) {
        return;
      }
      const index = Number(event.key) - 1;
      const target = NAV_SECTIONS[index];
      if (target) {
        event.preventDefault();
        setActiveSection(target);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setActiveSection]);

  const activeProject = projects.find((item) => item.id === activeProjectId) ?? null;

  useEffect(() => {
    if (!activeProject?.id) {
      return;
    }
    void ensureProjectEnvironments(activeProject.id).then(() => loadSessions());
    void loadThread(activeProject.id);
    void loadProjectWorkflows(activeProject.id);
  }, [activeProject?.id, ensureProjectEnvironments, loadThread, loadSessions, loadProjectWorkflows]);

  const activeTerminalCount = sessions.filter(
    (item) => item.status === 'running' || item.status === 'starting',
  ).length;

  const handleQuickLaunchTerminal = async () => {
    setActiveSection('terminals');
    await createTerminal(
      activeProject
        ? { cwd: activeProject.rootPath, projectId: activeProject.id }
        : {},
    );
  };

  const handleLaunchProjectTerminal = async (projectId: string, rootPath: string) => {
    await createTerminal({ projectId, cwd: rootPath });
    if (activeSection !== 'workspace') {
      setActiveSection('terminals');
    }
  };

  const handleOpenInWorkspace = async (projectId: string) => {
    await selectActiveProject(projectId);
    setActiveSection('workspace');
  };

  const showFullTerminals = activeSection === 'terminals';
  const showWorkspaceTerminalDrawer =
    activeSection === 'workspace' && activeProject !== null && isBottomTerminalOpen;
  const showTerminalContainer = showFullTerminals || showWorkspaceTerminalDrawer;

  const handleStartSplitDrag = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = workspaceTerminalHeight;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaY = startY - moveEvent.clientY;
      setWorkspaceTerminalHeight(startHeight + deltaY);
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  const handleSplitKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setWorkspaceTerminalHeight(workspaceTerminalHeight + 24);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setWorkspaceTerminalHeight(workspaceTerminalHeight - 24);
    }
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0b0d10] text-zinc-100">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        appInfo={appInfo}
        collapsed={isSidebarCollapsed}
        onToggleCollapse={() => void toggleSidebarCollapsed()}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          activeSection={activeSection}
          activeTerminalCount={activeTerminalCount}
          activeProjectName={activeProject?.name ?? null}
        />

        {error && (
          <div
            role="alert"
            className="flex items-center justify-between border-b border-rose-500/30 bg-rose-500/10 px-5 py-2 text-xs text-rose-200"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={clearError}
              className="rounded px-2 py-0.5 text-[11px] text-rose-200 hover:bg-rose-500/20"
            >
              Dismiss
            </button>
          </div>
        )}

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {isLoading && !preferences ? (
            <div className="p-5 text-xs text-zinc-500">Initializing local workspace...</div>
          ) : (
            <>
              {/* Upper content area (hidden when full-screen Terminals tab is active) */}
              <div
                className={
                  showFullTerminals
                    ? 'hidden'
                    : activeSection === 'workspace'
                      ? 'min-h-0 flex-1 overflow-hidden p-3 pb-2'
                      : 'min-h-0 flex-1 overflow-y-auto p-5'
                }
              >
                {activeSection === 'overview' && (
                  <OverviewView
                    appInfo={appInfo}
                    preferences={preferences}
                    sessions={sessions}
                    onNavigate={setActiveSection}
                    onQuickLaunchTerminal={handleQuickLaunchTerminal}
                    onSelectTerminal={selectTerminal}
                  />
                )}

                {activeSection === 'workspace' && (
                  <ProjectWorkspaceView
                    onBrowseDirectory={browseDirectory}
                    onLaunchProjectTerminal={handleLaunchProjectTerminal}
                    onInspectAgentTerminal={(terminalId) => selectTerminal(terminalId)}
                    onNavigateToSettings={() => setActiveSection('settings')}
                  />
                )}

                {activeSection === 'agents' && (
                  <AgentsWorkspaceView
                    activeProject={activeProject}
                    onBrowseDirectory={browseDirectory}
                    onNavigateToTerminals={() => setActiveSection('terminals')}
                  />
                )}

                {activeSection === 'projects' && (
                  <ProjectsManagerView
                    onBrowseDirectory={browseDirectory}
                    onOpenInWorkspace={handleOpenInWorkspace}
                    onLaunchProjectTerminal={handleLaunchProjectTerminal}
                  />
                )}

                {activeSection === 'settings' && (
                  <SettingsView
                    preferences={preferences}
                    isSaving={isSavingSettings}
                    savedMessage={settingsSavedMessage}
                    onSave={updatePreferences}
                    onBrowseDirectory={browseDirectory}
                  />
                )}

                {activeSection === 'tasks' && (
                  <WorkflowsView
                    onOpenFileInWorkspace={async (projectId, relativePath) => {
                      await selectActiveProject(projectId);
                      setActiveSection('workspace');
                      await useProjectStore.getState().openFileTab(relativePath);
                    }}
                    onNavigateToSettings={() => setActiveSection('settings')}
                  />
                )}
              </div>

              {showWorkspaceTerminalDrawer && (
                <div className="flex items-center gap-2 px-5 pb-1">
                  <div
                    role="separator"
                    tabIndex={0}
                    aria-orientation="horizontal"
                    aria-label="Resize workspace terminal panel"
                    aria-valuemin={140}
                    aria-valuemax={680}
                    aria-valuenow={workspaceTerminalHeight}
                    onMouseDown={handleStartSplitDrag}
                    onKeyDown={handleSplitKeyDown}
                    title="Drag to resize workspace and terminal panels (Arrow Up/Down)"
                    className="flex h-2.5 flex-1 cursor-row-resize items-center justify-center rounded border border-white/[0.06] bg-[#11141b] text-zinc-500 hover:border-sky-500/40 hover:text-zinc-300 focus:border-sky-500/50 focus:outline-none"
                  >
                    <GripHorizontal className="h-3 w-3" />
                  </div>
                  <button
                    type="button"
                    onClick={toggleBottomTerminal}
                    title="Collapse bottom terminal panel"
                    aria-label="Collapse bottom terminal panel"
                    className="inline-flex h-4 items-center rounded border border-white/[0.06] bg-[#11141b] px-1.5 text-[10px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
                  >
                    <ChevronDown className="h-3 w-3" />
                  </button>
                </div>
              )}

              {/* Single persistent TerminalWorkspace mount shared by Terminals & Workspace drawer */}
              <div
                style={
                  showWorkspaceTerminalDrawer
                    ? { height: `${workspaceTerminalHeight}px` }
                    : undefined
                }
                className={
                  !showTerminalContainer
                    ? 'hidden'
                    : showFullTerminals
                      ? 'min-h-0 flex-1 p-5'
                      : 'shrink-0 px-5 pb-4'
                }
              >
                <TerminalWorkspace
                  preferences={preferences}
                  activeProject={activeProject}
                  scopeProjectId={
                    showWorkspaceTerminalDrawer && !showFullTerminals
                      ? (activeProject?.id ?? null)
                      : null
                  }
                  projects={projects}
                  providers={providers}
                  accounts={accounts}
                  shells={shells}
                  agentError={agentError}
                  onClearAgentError={clearAgentError}
                  onBrowseDirectory={browseDirectory}
                  onLaunchProviderTerminal={(params) =>
                    launchProviderTerminal({
                      providerId: params.providerId,
                      accountProfileId: params.accountProfileId,
                      projectId: params.projectId,
                      ...(params.workingDirectory
                        ? { workingDirectory: params.workingDirectory }
                        : {}),
                    })
                  }
                />
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
