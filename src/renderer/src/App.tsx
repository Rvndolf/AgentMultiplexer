import { useEffect } from 'react';
import { NAV_SECTIONS } from '@shared/constants/ipc';
import { PhasePlaceholder } from './components/PhasePlaceholder';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { OverviewView } from './features/dashboard/OverviewView';
import { SettingsView } from './features/settings/SettingsView';
import { useAppStore } from './stores/useAppStore';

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

  useEffect(() => {
    void initialize();
  }, [initialize]);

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

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0b0d10] text-zinc-100">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        appInfo={appInfo}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar activeSection={activeSection} />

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

        <main className="flex-1 overflow-y-auto p-5">
          {isLoading && !preferences ? (
            <div className="text-xs text-zinc-500">Initializing local workspace...</div>
          ) : activeSection === 'overview' ? (
            <OverviewView
              appInfo={appInfo}
              preferences={preferences}
              onNavigate={setActiveSection}
            />
          ) : activeSection === 'settings' ? (
            <SettingsView
              preferences={preferences}
              isSaving={isSavingSettings}
              savedMessage={settingsSavedMessage}
              onSave={updatePreferences}
              onBrowseDirectory={browseDirectory}
            />
          ) : (
            <PhasePlaceholder section={activeSection} />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
