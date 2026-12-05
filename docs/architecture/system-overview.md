# System Overview

AgentDock is a local-first desktop application built on **Electron** and **React**. Understanding *why* Electron splits an application into separate processes—and how Phase 1 wires them together—is essential before adding OS terminals in Phase 2 or AI agent processes in Phase 3.

---

## 1. Core Building Blocks (Implemented in Phase 1)

### What Electron Does
Electron combines two runtimes into a single desktop app:
1. **Chromium** (a modern web browser engine) to render the user interface.
2. **Node.js** (a JavaScript runtime with operating-system access) to read files, open native OS dialogs, and—in future phases—spawn shell terminals and CLI agents.

Instead of letting web UI code touch the filesystem or operating system directly, Electron splits work into isolated OS processes connected by message passing.

### What React Does
**React** runs inside the Chromium browser window and draws the user interface (`Sidebar`, `TopBar`, `OverviewView`, `SettingsView`, and phase placeholders). React knows *nothing* about Node.js, Electron internals, or files on disk; it treats the desktop backend like a local API (`window.agentDock`).

### The Three Process Layers

```mermaid
flowchart LR
    subgraph Renderer["Renderer Process (Chromium Sandbox)"]
        UI["React UI (App, Sidebar, SettingsView)"]
        Store["Zustand Store (useAppStore)"]
        Client["desktopClient.ts"]
        UI --> Store --> Client
    end

    subgraph Preload["Preload Bridge (Isolated Context)"]
        Bridge["window.agentDock (contextBridge)"]
    end

    subgraph Main["Main Process (Node.js + Electron)"]
        Window["mainWindow.ts (BrowserWindow + CSP)"]
        IPC["registerHandlers.ts + validation.ts (Zod)"]
        Prefs["PreferencesService + JsonStorageRepository"]
        Logger["AppLogger (Redacted JSON Logs)"]
        Disk[("userData/preferences.json")]
        IPC --> Prefs --> Disk
        IPC --> Window
        Prefs --> Logger
    end

    Client -->|"Typed calls"| Bridge
    Bridge <-->|"Validated IPC (ipcRenderer.invoke / ipcMain.handle)"| IPC
```

1. **Main Process (`src/main/`)**:
   - The single privileged controller process running Node.js.
   - Creates the desktop window (`createMainWindow`), loads persisted settings (`PreferencesService`), registers IPC handlers (`registerIpcHandlers`), and opens native OS folder pickers (`dialog.showOpenDialog`).
2. **Renderer Process (`src/renderer/src/`)**:
   - Runs inside a sandboxed Chromium process (`sandbox: true`, `nodeIntegration: false`, `contextIsolation: true`).
   - Hosts React 19, Tailwind CSS v4, Lucide icons, and the Zustand store (`useAppStore`).
3. **Preload Script (`src/preload/`)**:
   - Runs before the renderer page loads in an isolated JavaScript context that has access to `ipcRenderer` and `contextBridge`, while keeping Node globals hidden from the web page.
   - Publishes a minimal, explicitly typed `window.agentDock` object (`createAgentDockApi()`).

---

## 2. Application Startup & Shutdown Lifecycle

```mermaid
sequenceDiagram
    participant OS as Operating System
    participant Main as Main Process (src/main/index.ts)
    participant Prefs as PreferencesService
    participant Win as mainWindow.ts
    participant Preload as Preload (src/preload/index.ts)
    participant React as React App (App.tsx)

    OS->>Main: Launch Electron (.vite/build/main.cjs)
    Main->>Main: app.whenReady()
    Main->>Prefs: PreferencesService.createFromDirectory(userData)
    Prefs->>Prefs: Load or initialize preferences.json
    Main->>Main: registerIpcHandlers(...)
    Main->>Win: createMainWindow()
    Win->>Win: Install CSP & navigation guards
    Win->>Preload: Load preload.cjs in isolated context
    Preload->>React: Expose window.agentDock
    React->>React: useAppStore.initialize()
    React->>Main: app:get-info & settings:get
    Main-->>React: AppInfo + AppPreferences
```

### Startup (`src/main/index.ts`)
1. `app.whenReady()` triggers `bootstrap()`.
2. `bootstrap()` resolves `app.getPath('userData')` and creates `PreferencesService.createFromDirectory(userDataPath)`.
3. `await preferencesService.get()` warms the in-memory cache and ensures `preferences.json` exists with valid defaults on first run.
4. `registerIpcHandlers(...)` binds the four Phase 1 `ipcMain.handle` channels.
5. `createMainWindow()` attaches Content Security Policy rules, creates the `BrowserWindow`, blocks popups/external navigations, and loads either `MAIN_WINDOW_VITE_DEV_SERVER_URL` (development) or `.vite/renderer/main_window/index.html` (production).
6. In the renderer, `App` calls `useAppStore().initialize()` on mount, fetching `AppInfo` and `AppPreferences` concurrently via `desktopClient`.

### Shutdown (`src/main/index.ts`)
- When the window closes, `mainWindow` is cleared (`mainWindow = null`).
- On `window-all-closed`:
  - On Windows/Linux (`process.platform !== 'darwin'`), `app.quit()` terminates the application.
  - On macOS (`darwin`), Electron keeps the app alive in the Dock and recreates the window on `activate` if no windows are open—standard macOS desktop behavior.
- In Phase 2 and Phase 3, `before-quit` cleanup hooks will be added to terminate any running `node-pty` and `agy` child processes.

---

## 3. Implemented vs. Planned Boundaries

| Capability | Phase 1 Status | Details |
| --- | --- | --- |
| Electron desktop shell + hardened `BrowserWindow` | **Implemented** | `src/main/index.ts`, `src/main/windows/mainWindow.ts` |
| Narrow preload bridge (`window.agentDock`) | **Implemented** | `app` and `settings` namespaces only (`src/preload/api.ts`) |
| Validated IPC (`app:get-info`, `dialog:select-directory`, `settings:get`, `settings:update`) | **Implemented** | `src/main/ipc/registerHandlers.ts`, `validation.ts` |
| Atomic JSON preferences persistence | **Implemented** | `JsonStorageRepository` + `PreferencesService` |
| Redacted structured logging | **Implemented** | `AppLogger` in `src/main/services/logging/logger.ts` |
| 6-section React workspace & Settings form | **Implemented** | `Overview` and `Settings` active; `Terminals`, `Agents`, `Tasks`, `Projects` display scoped `PhasePlaceholder` views |
| Terminal Multiplexer (`node-pty` + `xterm.js`) | **Not Implemented (Phase 2)** | Directory `src/main/services/terminal/` and shared types exist only |
| Antigravity CLI / ACP integration | **Not Implemented (Phase 3)** | Directory `src/main/services/agent/` and shared types exist only |
| Task management & recovery routing | **Not Implemented (Phase 4)** | Directory `src/main/services/task/` and shared types exist only |
| Git project & worktree management | **Not Implemented (Phase 5)** | Directory `src/main/services/project/` and shared types exist only |
| Playwright MCP server management | **Not Implemented (Phase 6)** | Settings form stores config preferences; runtime MCP probe/execution is not implemented |
