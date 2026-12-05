# Application Architecture (Phase 1 Implementation)

This document maps every implemented module in Phase 1 directly to its source file, purpose, key symbols, and collaborators.

---

## 1. Directory & Build Entry Architecture

- **Build & Packaging Tooling**:
  - `package.json` sets `"main": ".vite/build/main.cjs"` and exposes `start`, `package`, `make`, `typecheck`, `test`, and `test:watch`.
  - `forge.config.ts` configures `@electron-forge/plugin-vite` (building main, preload, and renderer targets) and `@electron-forge/plugin-fuses` (hardening packaged Electron binaries).
  - `vite.main.config.ts` compiles `src/main/index.ts` -> `.vite/build/main.cjs`.
  - `vite.preload.config.ts` compiles `src/preload/index.ts` -> `.vite/build/preload.cjs`.
  - `vite.renderer.config.ts` compiles `index.html` + `src/renderer/src/main.tsx` using `@vitejs/plugin-react` and `@tailwindcss/vite`.

---

## 2. Shared Layer (`src/shared/`)

The shared layer holds zero-dependency TypeScript contracts and channel constants imported by Main, Preload, and Renderer via the `@shared/*` path alias.

| File | Purpose | Key Symbols |
| --- | --- | --- |
| `src/shared/constants/ipc.ts` | Single source of truth for navigation section IDs and IPC channel names | `NAV_SECTIONS`, `NavSection`, `IPC_CHANNELS`, `IpcChannel` |
| `src/shared/types/common.ts` | Standard IPC result envelope and app metadata | `IpcResult<T>`, `IpcError`, `AppInfo`, `ResourceUsageSnapshot` |
| `src/shared/types/settings.ts` | Preferences schema types and repository abstraction | `AppPreferences`, `AppPreferencesPatch`, `TerminalPreferences`, `PlaywrightMcpConfig`, `StorageRepository<T>` |
| `src/shared/types/ipc.ts` | Preload bridge contract exposed on `window.agentDock` | `AgentDockApi`, `UnsubscribeFn` |
| `src/shared/types/terminal.ts` | Planned Phase 2 PTY session contracts | `TerminalSession`, `TerminalProcessStatus` |
| `src/shared/types/agent.ts` | Planned Phase 3 agent provider & session contracts | `AgentProviderId`, `AgentExecutionState`, `AgentSession` |
| `src/shared/types/task.ts` | Planned Phase 4 task & recovery contracts | `TaskRecord`, `TaskStatus`, `TaskRecoveryContext` |
| `src/shared/types/project.ts` | Planned Phase 5 Git repository & worktree contracts | `ProjectMetadata`, `GitWorkingTreeStatus` |
| `src/shared/types/index.ts` | Barrel re-export for all shared types | Re-exports all domain type modules |

---

## 3. Main Process (`src/main/`)

### 3.1 Bootstrap (`src/main/index.ts`)
- **Purpose**: Controls Electron app startup, window lifecycle, and service wiring.
- **Why it exists**: Centralizes initialization order so preferences are cached and IPC handlers are bound *before* the renderer window loads.
- **Key functions**: `bootstrap()` creates `PreferencesService`, awaits `preferencesService.get()`, calls `registerIpcHandlers(...)`, and calls `createMainWindow()`.

### 3.2 Window Management (`src/main/windows/mainWindow.ts`)
- **Purpose**: Creates the desktop `BrowserWindow` and enforces browser/navigation security.
- **Why it exists**: Separates window chrome, security flags, and CSP rules from application logic.
- **Key functions**:
  - `buildContentSecurityPolicy(isDev)` & `installContentSecurityPolicy(isDev)` — attaches CSP headers via `session.defaultSession.webRequest.onHeadersReceived`.
  - `createMainWindow()` — configures `1360x860` dark window (`#0b0d10`), `hiddenInset` title bar on macOS, `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, popup denial (`setWindowOpenHandler`), and navigation guard (`will-navigate`).

### 3.3 IPC Layer (`src/main/ipc/`)
- **`src/main/ipc/validation.ts`**:
  - **Key symbols**: `ipcOk<T>()`, `ipcErr()`, `runValidatedIpc()`, `selectDirectorySchema`.
  - **Purpose**: Validates raw renderer payloads with Zod schemas before executing handlers and normalizes errors into `{ ok: false, error: { code, message, details? } }`.
- **`src/main/ipc/registerHandlers.ts`**:
  - **Key symbol**: `registerIpcHandlers(deps: IpcDependencies)`.
  - **Purpose**: Binds `APP_GET_INFO`, `DIALOG_SELECT_DIRECTORY`, `SETTINGS_GET`, and `SETTINGS_UPDATE`. Checks that any `defaultPath` passed to the folder dialog actually exists and is a directory before passing it to `dialog.showOpenDialog`.

### 3.4 Persistence Services (`src/main/services/persistence/`)
- **`src/main/services/persistence/jsonRepository.ts`**:
  - **Key class**: `JsonStorageRepository<T>` implementing `StorageRepository<T>`.
  - **Purpose**: Persists schema-validated JSON inside `{ schemaVersion, data }` envelopes using atomic writes (`writeFile` to a `.tmp` sibling followed by `rename`). Recovers to defaults if the file is missing (`ENOENT`) or fails JSON/Zod validation.
- **`src/main/services/persistence/preferencesService.ts`**:
  - **Key symbols**: `PreferencesService`, `createDefaultPreferences()`, `appPreferencesSchema`, `appPreferencesPatchSchema`.
  - **Purpose**: Owns `preferences.json` inside `app.getPath('userData')`, caches loaded preferences, validates partial patches (`strict()` Zod schema), merges nested `terminal` and `playwrightMcp` settings, and stamps `updatedAt`.

### 3.5 Logging Service (`src/main/services/logging/logger.ts`)
- **Key symbols**: `AppLogger`, `rootLogger`, `redactSensitiveData()`.
- **Purpose**: Emits structured JSON log lines with timestamps and scopes while recursively replacing values whose keys match `/(key|token|secret|password|authorization|cookie|credential)/i` with `'[REDACTED]'`.

---

## 4. Preload Bridge (`src/preload/`)

- **`src/preload/api.ts`**: Exports `createAgentDockApi()`, returning `{ app: { getInfo, selectDirectory }, settings: { get, update } }`.
- **`src/preload/index.ts`**: Calls `contextBridge.exposeInMainWorld('agentDock', createAgentDockApi())`.
- **Interaction**: Bridges the isolated Chromium world to Main's `ipcMain.handle` listeners without exposing `ipcRenderer` or Node.js modules.

---

## 5. Renderer Process (`src/renderer/src/`)

### 5.1 Entry & Styling
- `src/renderer/src/main.tsx`: Mounts `<App />` into `#root` inside `<StrictMode>`.
- `src/renderer/src/styles/index.css`: Imports Tailwind CSS v4 (`@import "tailwindcss"`), sets dark color scheme (`#0b0d10`), drag-region helper classes (`.app-drag-region`, `.app-no-drag`), and custom dark scrollbars.
- `src/renderer/src/types/global.d.ts`: Declares `window.agentDock?: AgentDockApi`.

### 5.2 Client & State Management
- **`src/renderer/src/services/desktopClient.ts`**:
  - **Purpose**: Wraps `window.agentDock` calls, checks bridge presence, and unwraps `IpcResult<T>` responses (throwing `Error` with message/details when `!result.ok`).
- **`src/renderer/src/stores/useAppStore.ts`**:
  - **Key symbol**: `useAppStore` (Zustand store).
  - **State**: `activeSection`, `appInfo`, `preferences`, `isLoading`, `isSavingSettings`, `error`, `settingsSavedMessage`.
  - **Actions**: `setActiveSection`, `clearError`, `initialize`, `updatePreferences`, `browseDirectory`.

### 5.3 UI Components & Feature Views
- **`src/renderer/src/App.tsx`**: Top-level layout combining `Sidebar`, `TopBar`, dismissible error banner, keyboard shortcut listener (`Cmd/Ctrl + 1–6`), and conditional view rendering.
- **`src/renderer/src/components/Sidebar.tsx`**: Renders `NAV_ITEMS` (`Overview`, `Terminals`, `Agents`, `Tasks`, `Projects`, `Settings`), active indicator (`aria-current="page"`), and footer runtime badge (`Local-only` + app version).
- **`src/renderer/src/components/TopBar.tsx`**: Displays the active section title/subtitle (`SECTION_META`) and `IPC Isolated` status pill.
- **`src/renderer/src/features/dashboard/OverviewView.tsx`**: Displays 4 summary stat cards (currently `0` in Phase 1), Quick Launch navigation buttons to `Terminals` and `Settings`, and a `Local Environment` card populated from `appInfo` and `preferences`.
- **`src/renderer/src/features/settings/SettingsView.tsx`**: Controlled form editing `defaultWorkingDirectory` (with native `Browse` directory button), `antigravityCliPath`, `terminal` settings (`defaultShell`, `fontFamily`, `fontSize`, `scrollbackLines`, `cursorBlink`), and `playwrightMcp` settings (`enabled`, `command`, `args`, `requireExplicitTaskPermission`, `headless`), with `Reset` and `Save Preferences` actions.
- **`src/renderer/src/components/PhasePlaceholder.tsx`**: Shared parameterized view explaining the planned scope of `Terminals` (Phase 2), `Agents` (Phase 3), `Tasks` (Phase 4), and `Projects` (Phase 5).
