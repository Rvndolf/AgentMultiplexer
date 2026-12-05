import { useEffect } from 'react';
import { NAV_SECTIONS } from '@shared/constants/ipc';
import { PhasePlaceholder } from './components/PhasePlaceholder';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { OverviewView } from './features/dashboard/OverviewView';
import { SettingsView } from './features/settings/SettingsView';
import { TerminalWorkspace } from './features/terminals/TerminalWorkspace';
import { useAppStore } from './stores/useAppStore';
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

  useEffect(() => {
    void initialize();
    const unsubscribe = initEventBridge();
    void loadSessions();
    return unsubscribe;
  }, [initialize, initEventBridge, loadSessions]);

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

  const activeTerminalCount = sessions.filter(
    (item) => item.status === 'running' || item.status === 'starting',
  ).length;

  const handleQuickLaunchTerminal = async () => {
    setActiveSection('terminals');
    await createTerminal();
  };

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

        <main className="min-h-0 flex-1 overflow-y-auto p-5">
          {isLoading && !preferences ? (
            <div className="text-xs text-zinc-500">Initializing local workspace...</div>
          ) : (
            <>
              <div className={activeSection === 'terminals' ? 'h-full' : 'hidden h-full'}>
                <TerminalWorkspace
                  preferences={preferences}
                  onBrowseDirectory={browseDirectory}
                />
              </div>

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

              {activeSection === 'settings' && (
                <SettingsView
                  preferences={preferences}
                  isSaving={isSavingSettings}
                  savedMessage={settingsSavedMessage}
                  onSave={updatePreferences}
                  onBrowseDirectory={browseDirectory}
                />
              )}

              {activeSection !== 'overview' &&
                activeSection !== 'terminals' &&
                activeSection !== 'settings' && (
                  <PhasePlaceholder section={activeSection} />
                )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
