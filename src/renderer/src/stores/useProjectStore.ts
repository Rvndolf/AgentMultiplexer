import { create } from 'zustand';
import type {
  GitDiffResult,
  ListDirectoryResult,
  ProjectMetadata,
  ReadFileResult,
  UnsubscribeFn,
  WorkspaceChangedEvent,
  WorkspaceGitStatusResult,
} from '@shared/types';
import { desktopClient } from '../services/desktopClient';

export type WorkspaceViewerTab =
  | {
      id: string;
      kind: 'file';
      projectId: string;
      relativePath: string;
      title: string;
      loading: boolean;
      fileResult: ReadFileResult | null;
      draftContent: string;
      savedContent: string;
      isDirty: boolean;
      isSaving: boolean;
      externalModifiedWhileDirty?: boolean;
      error: string | null;
    }
  | {
      id: string;
      kind: 'diff';
      projectId: string;
      relativePath: string;
      staged: boolean;
      title: string;
      loading: boolean;
      diffResult: GitDiffResult | null;
      error: string | null;
    };

const TERMINAL_HEIGHT_STORAGE_KEY = 'agentmux.workspaceTerminalHeight';
const EXPLORER_COLLAPSED_STORAGE_KEY = 'agentmux.workspaceExplorerCollapsed';
const DEFAULT_TERMINAL_HEIGHT = 260;

function readInitialExplorerCollapsed(): boolean {
  try {
    return window.localStorage.getItem(EXPLORER_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readInitialTerminalHeight(): number {
  try {
    const raw = window.localStorage.getItem(TERMINAL_HEIGHT_STORAGE_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 140 && parsed <= 680) {
        return Math.round(parsed);
      }
    }
  } catch {
    // Ignore unavailable storage
  }
  return DEFAULT_TERMINAL_HEIGHT;
}

function fileTabId(projectId: string, relativePath: string): string {
  return `file::${projectId}::${relativePath}`;
}

function diffTabId(projectId: string, relativePath: string, staged: boolean): string {
  return `diff::${projectId}::${staged ? 'staged' : 'working'}::${relativePath}`;
}

function basenameOf(relPath: string): string {
  const parts = relPath.split('/');
  return parts[parts.length - 1] ?? relPath;
}

interface ProjectStoreState {
  projects: ProjectMetadata[];
  activeProjectId: string | null;
  dirCacheByProject: Record<string, Record<string, ListDirectoryResult>>;
  expandedDirsByProject: Record<string, Record<string, boolean>>;
  gitByProject: Record<string, WorkspaceGitStatusResult>;
  includeIgnored: boolean;
  openTabs: WorkspaceViewerTab[];
  activeTabId: string | null;
  sidebarTab: 'files' | 'git';
  isWorkspaceExplorerCollapsed: boolean;
  isBottomTerminalOpen: boolean;
  workspaceTerminalHeight: number;
  isLoading: boolean;
  error: string | null;

  clearError: () => void;
  setSidebarTab: (tab: 'files' | 'git') => void;
  toggleWorkspaceExplorerCollapsed: () => void;
  toggleBottomTerminal: () => void;
  setBottomTerminalOpen: (open: boolean) => void;
  setWorkspaceTerminalHeight: (heightPx: number) => void;
  initWorkspaceBridge: () => UnsubscribeFn;
  loadProjects: () => Promise<void>;
  addProjectPath: (rootPath: string, name?: string) => Promise<ProjectMetadata | null>;
  removeProject: (projectId: string) => Promise<void>;
  selectActiveProject: (projectId: string | null) => Promise<void>;
  loadDirectory: (projectId: string, relativeDir: string, force?: boolean) => Promise<void>;
  toggleDirectory: (relativeDir: string) => Promise<void>;
  toggleIncludeIgnored: () => Promise<void>;
  loadGitChanges: (projectId: string) => Promise<void>;
  refreshActiveWorkspace: () => Promise<void>;
  openFileTab: (relativePath: string) => Promise<void>;
  openDiffTab: (relativePath: string, staged?: boolean) => Promise<void>;
  updateFileDraft: (tabId: string, content: string) => void;
  revertFileDraft: (tabId: string) => void;
  saveFileTab: (tabId: string) => Promise<boolean>;
  createEntry: (relativePath: string, kind: 'file' | 'directory', content?: string) => Promise<boolean>;
  renameEntry: (oldRelativePath: string, newRelativePath: string) => Promise<boolean>;
  deleteEntry: (relativePath: string) => Promise<boolean>;
  selectTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
}

export const useProjectStore = create<ProjectStoreState>((set, get) => ({
  projects: [],
  activeProjectId: null,
  dirCacheByProject: {},
  expandedDirsByProject: {},
  gitByProject: {},
  includeIgnored: false,
  openTabs: [],
  activeTabId: null,
  sidebarTab: 'files',
  isWorkspaceExplorerCollapsed: readInitialExplorerCollapsed(),
  isBottomTerminalOpen: false,
  workspaceTerminalHeight: readInitialTerminalHeight(),
  isLoading: false,
  error: null,

  clearError: () => set({ error: null }),

  setSidebarTab: (tab) => set({ sidebarTab: tab }),

  toggleWorkspaceExplorerCollapsed: () =>
    set((state) => {
      const next = !state.isWorkspaceExplorerCollapsed;
      try {
        window.localStorage.setItem(EXPLORER_COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // Ignore unavailable storage
      }
      return { isWorkspaceExplorerCollapsed: next };
    }),

  toggleBottomTerminal: () =>
    set((state) => ({ isBottomTerminalOpen: !state.isBottomTerminalOpen })),

  setBottomTerminalOpen: (open) => set({ isBottomTerminalOpen: open }),

  setWorkspaceTerminalHeight: (heightPx) => {
    const clamped = Math.max(140, Math.min(680, Math.round(heightPx)));
    set({ workspaceTerminalHeight: clamped });
    try {
      window.localStorage.setItem(TERMINAL_HEIGHT_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore unavailable storage
    }
  },

  initWorkspaceBridge: () => {
    return desktopClient.workspace.onChanged((event: WorkspaceChangedEvent) => {
      const state = get();
      if (event.projectId !== state.activeProjectId) {
        return;
      }

      const expanded = state.expandedDirsByProject[event.projectId] ?? {};
      const dirsToRefresh = new Set<string>(['']);
      for (const dir of event.changedDirs) {
        if (dir === '' || expanded[dir]) {
          dirsToRefresh.add(dir);
        }
      }

      for (const dir of dirsToRefresh) {
        void get().loadDirectory(event.projectId, dir, true);
      }

      void get().loadGitChanges(event.projectId);

      // Refresh open file or diff tabs if one of their backing files changed.
      const changedSet = new Set(event.changedPaths);
      for (const tab of state.openTabs) {
        if (tab.projectId !== event.projectId) {
          continue;
        }
        if (
          changedSet.size === 0 ||
          changedSet.has(tab.relativePath) ||
          event.changedPaths.some((p) => p.startsWith('.git/'))
        ) {
          if (tab.kind === 'file') {
            void get().openFileTab(tab.relativePath);
          } else {
            void get().openDiffTab(tab.relativePath, tab.staged);
          }
        }
      }
    });
  },

  loadProjects: async () => {
    set({ isLoading: true, error: null });
    try {
      const registry = await desktopClient.projects.list();
      set({
        projects: registry.projects,
        activeProjectId: registry.activeProjectId,
        isLoading: false,
      });

      if (registry.activeProjectId) {
        await Promise.all([
          get().loadDirectory(registry.activeProjectId, ''),
          get().loadGitChanges(registry.activeProjectId),
          desktopClient.workspace.watchProject(registry.activeProjectId),
        ]);
      }
    } catch (error) {
      set({
        isLoading: false,
        error: error instanceof Error ? error.message : 'Failed to load projects.',
      });
    }
  },

  addProjectPath: async (rootPath, name) => {
    set({ error: null });
    try {
      const added = await desktopClient.projects.add(name ? { rootPath, name } : { rootPath });
      const registry = await desktopClient.projects.list();
      set({
        projects: registry.projects,
        activeProjectId: added.id,
      });

      await Promise.all([
        get().loadDirectory(added.id, '', true),
        get().loadGitChanges(added.id),
      ]);
      return added;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to add project.',
      });
      return null;
    }
  },

  removeProject: async (projectId) => {
    try {
      await desktopClient.projects.remove(projectId);
      const registry = await desktopClient.projects.list();
      set((state) => {
        const remainingTabs = state.openTabs.filter((tab) => tab.projectId !== projectId);
        const nextActiveTab =
          state.activeTabId && remainingTabs.some((t) => t.id === state.activeTabId)
            ? state.activeTabId
            : (remainingTabs[0]?.id ?? null);

        const nextDirCache = { ...state.dirCacheByProject };
        delete nextDirCache[projectId];
        const nextExpanded = { ...state.expandedDirsByProject };
        delete nextExpanded[projectId];
        const nextGit = { ...state.gitByProject };
        delete nextGit[projectId];

        return {
          projects: registry.projects,
          activeProjectId: registry.activeProjectId,
          openTabs: remainingTabs,
          activeTabId: nextActiveTab,
          dirCacheByProject: nextDirCache,
          expandedDirsByProject: nextExpanded,
          gitByProject: nextGit,
        };
      });

      if (registry.activeProjectId) {
        await Promise.all([
          get().loadDirectory(registry.activeProjectId, ''),
          get().loadGitChanges(registry.activeProjectId),
        ]);
      }
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to remove project.',
      });
    }
  },

  selectActiveProject: async (projectId) => {
    try {
      const registry = await desktopClient.projects.setActive(projectId);
      set({
        projects: registry.projects,
        activeProjectId: registry.activeProjectId,
        error: null,
      });

      if (registry.activeProjectId) {
        await Promise.all([
          get().loadDirectory(registry.activeProjectId, ''),
          get().loadGitChanges(registry.activeProjectId),
        ]);
      }
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to switch project.',
      });
    }
  },

  loadDirectory: async (projectId, relativeDir, force = false) => {
    const state = get();
    const cachedProjectDirs = state.dirCacheByProject[projectId];
    if (!force && cachedProjectDirs && cachedProjectDirs[relativeDir]) {
      return;
    }

    try {
      const result = await desktopClient.workspace.listDirectory({
        projectId,
        relativeDir,
        includeIgnored: state.includeIgnored,
      });

      set((prev) => ({
        dirCacheByProject: {
          ...prev.dirCacheByProject,
          [projectId]: {
            ...(prev.dirCacheByProject[projectId] ?? {}),
            [relativeDir]: result,
          },
        },
      }));
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to load directory.',
      });
    }
  },

  toggleDirectory: async (relativeDir) => {
    const { activeProjectId, expandedDirsByProject } = get();
    if (!activeProjectId) {
      return;
    }
    const projectExpanded = expandedDirsByProject[activeProjectId] ?? {};
    const willExpand = !projectExpanded[relativeDir];

    set((prev) => ({
      expandedDirsByProject: {
        ...prev.expandedDirsByProject,
        [activeProjectId]: {
          ...(prev.expandedDirsByProject[activeProjectId] ?? {}),
          [relativeDir]: willExpand,
        },
      },
    }));

    if (willExpand) {
      await get().loadDirectory(activeProjectId, relativeDir);
    }
  },

  toggleIncludeIgnored: async () => {
    const next = !get().includeIgnored;
    set({ includeIgnored: next });
    const { activeProjectId } = get();
    if (activeProjectId) {
      await get().refreshActiveWorkspace();
    }
  },

  loadGitChanges: async (projectId) => {
    try {
      const result = await desktopClient.workspace.getGitChanges(projectId);
      set((prev) => ({
        gitByProject: {
          ...prev.gitByProject,
          [projectId]: result,
        },
        projects: prev.projects.map((p) =>
          p.id === projectId ? { ...p, gitStatus: result.status } : p,
        ),
      }));
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to load Git changes.',
      });
    }
  },

  refreshActiveWorkspace: async () => {
    const { activeProjectId, expandedDirsByProject, activeTabId, openTabs } = get();
    if (!activeProjectId) {
      return;
    }

    const expanded = expandedDirsByProject[activeProjectId] ?? {};
    const dirsToLoad = [''];
    for (const [dir, isOpen] of Object.entries(expanded)) {
      if (isOpen && dir !== '') {
        dirsToLoad.push(dir);
      }
    }

    await Promise.all([
      ...dirsToLoad.map((dir) => get().loadDirectory(activeProjectId, dir, true)),
      get().loadGitChanges(activeProjectId),
    ]);

    const activeTab = openTabs.find((tab) => tab.id === activeTabId);
    if (activeTab && activeTab.projectId === activeProjectId) {
      if (activeTab.kind === 'file') {
        await get().openFileTab(activeTab.relativePath);
      } else {
        await get().openDiffTab(activeTab.relativePath, activeTab.staged);
      }
    }
  },

  openFileTab: async (relativePath) => {
    const { activeProjectId } = get();
    if (!activeProjectId) {
      return;
    }

    const id = fileTabId(activeProjectId, relativePath);
    const title = basenameOf(relativePath);

    set((prev) => {
      const exists = prev.openTabs.some((t) => t.id === id);
      const nextTabs: WorkspaceViewerTab[] = exists
        ? prev.openTabs.map((t) =>
            t.id === id && t.kind === 'file' ? { ...t, loading: true, error: null } : t,
          )
        : [
            ...prev.openTabs,
            {
              id,
              kind: 'file',
              projectId: activeProjectId,
              relativePath,
              title,
              loading: true,
              fileResult: null,
              draftContent: '',
              savedContent: '',
              isDirty: false,
              isSaving: false,
              externalModifiedWhileDirty: false,
              error: null,
            },
          ];
      return { openTabs: nextTabs, activeTabId: id };
    });

    try {
      const fileResult = await desktopClient.workspace.readFile({
        projectId: activeProjectId,
        relativePath,
      });
      const diskContent = fileResult.content ?? '';
      set((prev) => ({
        openTabs: prev.openTabs.map((t) => {
          if (t.id !== id || t.kind !== 'file') {
            return t;
          }
          if (t.isDirty) {
            return {
              ...t,
              loading: false,
              fileResult,
              externalModifiedWhileDirty: diskContent !== t.savedContent,
              savedContent: diskContent,
              error: null,
            };
          }
          return {
            ...t,
            loading: false,
            fileResult,
            draftContent: diskContent,
            savedContent: diskContent,
            isDirty: false,
            externalModifiedWhileDirty: false,
            error: null,
          };
        }),
      }));
    } catch (error) {
      set((prev) => ({
        openTabs: prev.openTabs.map((t) =>
          t.id === id && t.kind === 'file'
            ? {
                ...t,
                loading: false,
                error: error instanceof Error ? error.message : 'Failed to read file.',
              }
            : t,
        ),
      }));
    }
  },

  openDiffTab: async (relativePath, staged = false) => {
    const { activeProjectId } = get();
    if (!activeProjectId) {
      return;
    }

    const id = diffTabId(activeProjectId, relativePath, staged);
    const title = `${basenameOf(relativePath)} (${staged ? 'staged' : 'diff'})`;

    set((prev) => {
      const exists = prev.openTabs.some((t) => t.id === id);
      const nextTabs: WorkspaceViewerTab[] = exists
        ? prev.openTabs.map((t) =>
            t.id === id && t.kind === 'diff' ? { ...t, loading: true, error: null } : t,
          )
        : [
            ...prev.openTabs,
            {
              id,
              kind: 'diff',
              projectId: activeProjectId,
              relativePath,
              staged,
              title,
              loading: true,
              diffResult: null,
              error: null,
            },
          ];
      return { openTabs: nextTabs, activeTabId: id };
    });

    try {
      const diffResult = await desktopClient.workspace.getGitDiff({
        projectId: activeProjectId,
        relativePath,
        staged,
      });
      set((prev) => ({
        openTabs: prev.openTabs.map((t) =>
          t.id === id && t.kind === 'diff'
            ? { ...t, loading: false, diffResult, error: null }
            : t,
        ),
      }));
    } catch (error) {
      set((prev) => ({
        openTabs: prev.openTabs.map((t) =>
          t.id === id && t.kind === 'diff'
            ? {
                ...t,
                loading: false,
                error: error instanceof Error ? error.message : 'Failed to load diff.',
              }
            : t,
        ),
      }));
    }
  },

  updateFileDraft: (tabId, content) => {
    set((prev) => ({
      openTabs: prev.openTabs.map((t) =>
        t.id === tabId && t.kind === 'file'
          ? {
              ...t,
              draftContent: content,
              isDirty: content !== t.savedContent,
            }
          : t,
      ),
    }));
  },

  revertFileDraft: (tabId) => {
    set((prev) => ({
      openTabs: prev.openTabs.map((t) =>
        t.id === tabId && t.kind === 'file'
          ? {
              ...t,
              draftContent: t.savedContent,
              isDirty: false,
              externalModifiedWhileDirty: false,
            }
          : t,
      ),
    }));
  },

  saveFileTab: async (tabId) => {
    const tab = get().openTabs.find((t) => t.id === tabId);
    if (!tab || tab.kind !== 'file') {
      return false;
    }

    set((prev) => ({
      error: null,
      openTabs: prev.openTabs.map((t) =>
        t.id === tabId && t.kind === 'file' ? { ...t, isSaving: true } : t,
      ),
    }));

    try {
      const result = await desktopClient.workspace.writeFile({
        projectId: tab.projectId,
        relativePath: tab.relativePath,
        content: tab.draftContent,
      });

      set((prev) => ({
        openTabs: prev.openTabs.map((t) =>
          t.id === tabId && t.kind === 'file'
            ? {
                ...t,
                isSaving: false,
                isDirty: false,
                savedContent: t.draftContent,
                externalModifiedWhileDirty: false,
                fileResult: t.fileResult
                  ? {
                      ...t.fileResult,
                      content: t.draftContent,
                      sizeBytes: result.sizeBytes,
                    }
                  : t.fileResult,
              }
            : t,
        ),
      }));

      await get().loadGitChanges(tab.projectId);
      return true;
    } catch (error) {
      set((prev) => ({
        error: error instanceof Error ? error.message : 'Failed to save file.',
        openTabs: prev.openTabs.map((t) =>
          t.id === tabId && t.kind === 'file' ? { ...t, isSaving: false } : t,
        ),
      }));
      return false;
    }
  },

  createEntry: async (relativePath, kind, content = '') => {
    const { activeProjectId } = get();
    if (!activeProjectId) {
      return false;
    }
    set({ error: null });
    try {
      const created = await desktopClient.workspace.createEntry({
        projectId: activeProjectId,
        relativePath,
        kind,
        ...(kind === 'file' ? { content } : {}),
      });
      const parentParts = created.relativePath.split('/');
      parentParts.pop();
      const parentDir = parentParts.join('/');
      if (parentDir) {
        set((prev) => ({
          expandedDirsByProject: {
            ...prev.expandedDirsByProject,
            [activeProjectId]: {
              ...(prev.expandedDirsByProject[activeProjectId] ?? {}),
              [parentDir]: true,
            },
          },
        }));
      }
      await get().refreshActiveWorkspace();
      if (created.kind === 'file') {
        await get().openFileTab(created.relativePath);
      }
      return true;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to create workspace entry.',
      });
      return false;
    }
  },

  renameEntry: async (oldRelativePath, newRelativePath) => {
    const { activeProjectId } = get();
    if (!activeProjectId) {
      return false;
    }
    set({ error: null });
    try {
      const renamed = await desktopClient.workspace.renameEntry({
        projectId: activeProjectId,
        oldRelativePath,
        newRelativePath,
      });

      set((prev) => {
        let nextActiveTabId = prev.activeTabId;
        const nextTabs = prev.openTabs.map((tab) => {
          if (tab.projectId !== activeProjectId || tab.kind !== 'file') {
            return tab;
          }
          if (tab.relativePath === renamed.oldRelativePath) {
            const newId = fileTabId(activeProjectId, renamed.newRelativePath);
            if (prev.activeTabId === tab.id) {
              nextActiveTabId = newId;
            }
            return {
              ...tab,
              id: newId,
              relativePath: renamed.newRelativePath,
              title: basenameOf(renamed.newRelativePath),
            };
          }
          const prefix = `${renamed.oldRelativePath}/`;
          if (tab.relativePath.startsWith(prefix)) {
            const nextPath = `${renamed.newRelativePath}/${tab.relativePath.slice(prefix.length)}`;
            const newId = fileTabId(activeProjectId, nextPath);
            if (prev.activeTabId === tab.id) {
              nextActiveTabId = newId;
            }
            return {
              ...tab,
              id: newId,
              relativePath: nextPath,
              title: basenameOf(nextPath),
            };
          }
          return tab;
        });
        return { openTabs: nextTabs, activeTabId: nextActiveTabId };
      });

      await get().refreshActiveWorkspace();
      return true;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to rename entry.',
      });
      return false;
    }
  },

  deleteEntry: async (relativePath) => {
    const { activeProjectId } = get();
    if (!activeProjectId) {
      return false;
    }
    set({ error: null });
    try {
      await desktopClient.workspace.deleteEntry({
        projectId: activeProjectId,
        relativePath,
      });

      set((prev) => {
        const prefix = `${relativePath}/`;
        const remaining = prev.openTabs.filter(
          (tab) =>
            !(
              tab.projectId === activeProjectId &&
              (tab.relativePath === relativePath || tab.relativePath.startsWith(prefix))
            ),
        );
        const nextActive =
          prev.activeTabId && remaining.some((t) => t.id === prev.activeTabId)
            ? prev.activeTabId
            : (remaining[0]?.id ?? null);
        return { openTabs: remaining, activeTabId: nextActive };
      });

      await get().refreshActiveWorkspace();
      return true;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to delete entry.',
      });
      return false;
    }
  },

  selectTab: (tabId) => set({ activeTabId: tabId }),

  closeTab: (tabId) => {
    set((prev) => {
      const index = prev.openTabs.findIndex((t) => t.id === tabId);
      const remaining = prev.openTabs.filter((t) => t.id !== tabId);
      let nextActive = prev.activeTabId;
      if (prev.activeTabId === tabId) {
        const fallback = remaining[index] ?? remaining[index - 1] ?? remaining[0] ?? null;
        nextActive = fallback ? fallback.id : null;
      }
      return { openTabs: remaining, activeTabId: nextActive };
    });
  },
}));
