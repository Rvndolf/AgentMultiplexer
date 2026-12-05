# Application Architecture (Phase 1 Codebase Audit & Target Structure)

This document records the **exact Phase 1 source implementation** as inspected in the repository, plus the minimal branding migration identified for **AgentMultiplexer** before Phase 2 starts.

---

## 1. Build & Packaging Tooling

| File | Responsibility | Audit Notes |
| --- | --- | --- |
| `package.json` | Declares scripts (`start`, `package`, `make`, `typecheck`, `test`, `test:watch`) and Phase 1 deps (`react`, `react-dom`, `zustand`, `zod`, `lucide-react`, `electron`, `@electron-forge/*`, `vite`, `vitest`, `tailwindcss`). | Currently `"name": "agentdock"`, `"productName": "AgentDock"`. Scheduled for minimal branding update to `agentmultiplexer` / `AgentMultiplexer`. |
| `forge.config.ts` | Configures `packagerConfig` (`asar: true`), makers (`Squirrel`, `ZIP` darwin, `Rpm`, `Deb`), `VitePlugin`, and `FusesPlugin`. | Phase 2 will add `asar: { unpack: '**/node-pty/**' }` and branding update `name: 'AgentMultiplexer'`. |
| `vite.main.config.ts` | Builds `src/main/index.ts` -> `.vite/build/main.cjs` with `@shared` and `@main` aliases. | Phase 2 will add `build.rollupOptions.external: ['node-pty']`. |
| `vite.preload.config.ts` | Builds `src/preload/index.ts` -> `.vite/build/preload.cjs` with `@shared` alias. | Working cleanly with zero output collision against `main.cjs`. |
| `vite.renderer.config.ts` | Builds renderer with `@vitejs/plugin-react` and `@tailwindcss/vite`. | Working cleanly. |
| `tsconfig.json` | Strict TypeScript (`strict: true`, `noImplicitAny: true`, `noUncheckedIndexedAccess: true`, `noEmit: true`). | Passes `tsc --noEmit` with 0 errors. |
| `vitest.config.ts` | Runs `tests/**/*.test.{ts,tsx}` with `@shared`, `@main`, `@renderer` aliases. | Emits a non-blocking Vite CJS notice; can be renamed to `.mts` later. |

---

## 2. Shared Contracts (`src/shared/`)

| File | Implemented Symbols | Status |
| --- | --- | --- |
| `src/shared/constants/ipc.ts` | `NAV_SECTIONS`, `NavSection`, `IPC_CHANNELS`, `IpcChannel` | Active for Phase 1; reserves Phase 2–6 channel names; will expand in Phases 3–4 for accounts, conversations, workflows, and orchestrator chat. |
| `src/shared/types/common.ts` | `IpcResult<T>`, `IpcError`, `AppInfo`, `ResourceUsageSnapshot` | Active. |
| `src/shared/types/settings.ts` | `AppPreferences`, `AppPreferencesPatch`, `TerminalPreferences`, `PlaywrightMcpConfig`, `McpConnectionStatus`, `StorageRepository<T>` | Active. |
| `src/shared/types/ipc.ts` | `AgentDockApi`, `UnsubscribeFn` | Only `app` and `settings` are wired in preload; Phase 2–6 namespaces are optional (`?`). Minimal rename to `AgentMultiplexerApi` proposed before Phase 2. |
| `src/shared/types/terminal.ts` | `TerminalProcessStatus`, `TerminalSession`, request/event types | Prepared for Phase 2. |
| `src/shared/types/agent.ts` | `AgentProviderId`, `AgentCapabilities`, `AgentExecutionState`, `AgentSession` | Phase 0/1 draft; Phase 3 will extend with `AccountProfile`, `AgentInstance`, `ConversationReference`, `opencode`/`claude-code`/`openai-codex` adapters. |
| `src/shared/types/task.ts` | `TaskStatus` (8 states), `TaskRecord`, `TaskRecoveryContext`, `TaskExecutionLogEntry` | Phase 0/1 draft; Phase 4 will add `WorkflowRecord`, `HandoffPackage`, `Checkpoint`, and `OrchestratorPlan`. |
| `src/shared/types/project.ts` | `ProjectMetadata`, `GitWorkingTreeStatus`, `ProjectWorktreeInfo` | Prepared for Phase 5. |

---

## 3. Main Process (`src/main/`)

- **`src/main/index.ts`**: `bootstrap()` initializes `PreferencesService` from `app.getPath('userData')`, warms cache, calls `registerIpcHandlers()`, and creates `mainWindow`. Handles `activate` and `window-all-closed`. *(Phase 2 will add `before-quit` cleanup for PTYs/child processes.)*
- **`src/main/windows/mainWindow.ts`**: `createMainWindow()` enforces `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, installs dynamic CSP (`installContentSecurityPolicy`), denies `window.open`, and blocks unexpected `will-navigate` transitions.
- **`src/main/ipc/validation.ts`**: Exports `ipcOk`, `ipcErr`, `runValidatedIpc` (Zod `.safeParse()` wrapper), and `selectDirectorySchema`.
- **`src/main/ipc/registerHandlers.ts`**: Registers `APP_GET_INFO`, `DIALOG_SELECT_DIRECTORY` (verifies `fs.stat(defaultPath).isDirectory()`), `SETTINGS_GET`, and `SETTINGS_UPDATE`.
- **`src/main/services/persistence/jsonRepository.ts`**: `JsonStorageRepository<T>` implementing `StorageRepository<T>` with `{ schemaVersion, data }` envelopes and atomic temp-file + `rename` writes.
- **`src/main/services/persistence/preferencesService.ts`**: `PreferencesService` managing `preferences.json` with `.strict()` Zod patch validation (`appPreferencesPatchSchema`) and OS-aware shell defaults (`powershell.exe` on `win32`, `process.env.SHELL || '/bin/zsh'` on POSIX).
- **`src/main/services/logging/logger.ts`**: `AppLogger` and `redactSensitiveData()` emitting JSON logs with recursive redaction of sensitive keys.

---

## 4. Preload & Renderer (`src/preload/` & `src/renderer/src/`)

- **`src/preload/index.ts` & `src/preload/api.ts`**: Exposes `createAgentDockApi()` via `contextBridge.exposeInMainWorld('agentDock', ...)`.
- **`src/renderer/src/services/desktopClient.ts`**: Checks bridge availability and unwraps `IpcResult<T>`.
- **`src/renderer/src/stores/useAppStore.ts`**: Zustand store managing `activeSection`, `appInfo`, `preferences`, `isLoading`, `isSavingSettings`, `error`, and `settingsSavedMessage`.
- **Views & Components**:
  - `App.tsx`, `Sidebar.tsx`, `TopBar.tsx`, `OverviewView.tsx`, `SettingsView.tsx`, `PhasePlaceholder.tsx`.
  - Phase 4 will promote **Orchestrator Chat** and **Workflow View** to primary workspace surfaces alongside **Agents & Terminals**, **Conversations**, **Projects**, and **Settings** (see [Orchestrator Architecture](orchestrator-architecture.md)).

---

## 5. Proposed Minimal Pre-Phase-2 Branding Migration (`AgentDock` -> `AgentMultiplexer`)

Phase 1 code currently contains `AgentDock` naming from initial scaffolding. Before implementing Phase 2, apply a strictly scoped branding rename (no architectural changes):
1. `package.json`: `"name": "agentmultiplexer"`, `"productName": "AgentMultiplexer"`
2. `forge.config.ts`: `packagerConfig.name = 'AgentMultiplexer'`
3. `index.html` & `src/main/windows/mainWindow.ts`: `<title>AgentMultiplexer</title>` & `title: 'AgentMultiplexer'`
4. `src/renderer/src/components/Sidebar.tsx`: brand label `AgentMultiplexer` / badge `AM`
5. `src/main/services/logging/logger.ts`: `rootLogger = new AppLogger('agentmultiplexer')`
6. `src/shared/types/ipc.ts`, `src/preload/index.ts`, `src/preload/api.ts`, `src/renderer/src/types/global.d.ts`, `src/renderer/src/services/desktopClient.ts`, `tests/`: rename `AgentDockApi` -> `AgentMultiplexerApi` and `window.agentDock` -> `window.agentMultiplexer` (and update `electronSmoke.test.ts` log assertion).
