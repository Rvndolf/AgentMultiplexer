import { useEffect } from 'react';
import { NAV_SECTIONS } from '@shared/constants/ipc';
import { PhasePlaceholder } from './components/PhasePlaceholder';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { OverviewView } from './features/dashboard/OverviewView';
import { ProjectsManagerView } from './features/projects/ProjectsManagerView';
import { SettingsView } from './features/settings/SettingsView';
import { TerminalWorkspace } from './features/terminals/TerminalWorkspace';
import { ProjectWorkspaceView } from './features/workspace/ProjectWorkspaceView';
import { useAppStore } from './stores/useAppStore';
import { useProjectStore } from './stores/useProjectStore';
import { useTerminalStore } from './stores/useTerminalStore';

export function App() {
  const {
    activeSection,
    appInfo,
    preferences,
    isLoading,
    isSavingSettings,
    error,
    settingsSavedMessage,
    setActiveSection,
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
    loadProjects,
    initWorkspaceBridge,
    selectActiveProject,
  } = useProjectStore();

  useEffect(() => {
    void initialize();
    const unsubTerminals = initEventBridge();
    const unsubWorkspace = initWorkspaceBridge();
    void loadSessions();
    void loadProjects();

    return () => {
      unsubTerminals();
      unsubWorkspace();
    };
  }, [initialize, initEventBridge, initWorkspaceBridge, loadSessions, loadProjects]);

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

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0b0d10] text-zinc-100">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        appInfo={appInfo}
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
                      ? 'min-h-0 flex-1 overflow-hidden p-5 pb-3'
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

                {(activeSection === 'agents' || activeSection === 'tasks') && (
                  <PhasePlaceholder section={activeSection} />
                )}
              </div>

              {/* Single persistent TerminalWorkspace mount shared by Terminals & Workspace drawer */}
              <div
                className={
                  !showTerminalContainer
                    ? 'hidden'
                    : showFullTerminals
                      ? 'min-h-0 flex-1 p-5'
                      : 'h-64 shrink-0 px-5 pb-4'
                }
              >
                <TerminalWorkspace
                  preferences={preferences}
                  activeProject={activeProject}
                  projects={projects}
                  onBrowseDirectory={browseDirectory}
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
