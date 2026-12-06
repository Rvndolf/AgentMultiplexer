# Application Architecture (Current Codebase & Planned Additions)

This document maps the **actual implemented modules** (Phases 1, 2, 3A) alongside the **planned modules** for Phases 3B–8.

---

## 1. Currently Implemented Modules (Phases 1, 2, 3A)

### Shared (`src/shared/`)
- `src/shared/constants/ipc.ts`: `NAV_SECTIONS` (`overview`, `workspace`, `terminals`, `agents`, `tasks`, `projects`, `settings`) and `IPC_CHANNELS`.
- `src/shared/types/common.ts`: `IpcResult<T>`, `IpcError`, `AppInfo`, `ResourceUsageSnapshot`.
- `src/shared/types/settings.ts`: `AppPreferences`, `TerminalPreferences`, `PlaywrightMcpConfig`, `StorageRepository<T>`.
- `src/shared/types/terminal.ts`: `TerminalProcessStatus`, `TerminalSession`, request/event payloads.
- `src/shared/types/project.ts`: `ProjectMetadata`, `ProjectRegistryState`, `FileTreeNode`, `ReadFileResult`, `GitFileChange` (including `attributedAgent?: AgentFileAttribution | null`), `GitDiffResult`, `WorkspaceChangedEvent`.
- `src/shared/types/agent.ts` & `task.ts`: Initial Phase 0/1 drafts (scheduled to be updated in Phases 3B and 4 for `ProviderAdapter`, `AccountProfile`, `ConversationRecord`, `AgentRole`, `CentralContext`, `HandoffPackage`, and `WorkflowRecord`).
- `src/shared/types/ipc.ts`: `AgentMultiplexerApi` preload contract (`app`, `settings`, `terminals`, `projects`, `workspace` active; `agents`, `tasks`, `mcp` optional until Phases 3B–6).

### Main Process (`src/main/`)
- `src/main/index.ts`: App bootstrap, `PreferencesService`, `TerminalManager`, `ProjectFileService`, `ProjectGitService`, `ProjectWorkspaceService`, `ProjectWatcherService`, `before-quit` cleanup.
- `src/main/windows/mainWindow.ts`: Hardened `BrowserWindow` (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, dynamic CSP, navigation/popup blocking).
- `src/main/ipc/`: `validation.ts`, `registerHandlers.ts`, `terminalHandlers.ts`, `projectHandlers.ts`.
- `src/main/services/logging/logger.ts`: Redacted structured JSON logger (`AppLogger`).
- `src/main/services/persistence/`: `jsonRepository.ts`, `preferencesService.ts`.
- `src/main/services/terminal/terminalManager.ts`: `TerminalManager` (`node-pty`, isolated `env`, bounds clamping, crash preservation, `disposeAll()`).
- `src/main/services/project/`: `projectFileService.ts`, `projectGitService.ts`, `projectWorkspaceService.ts`, `projectWatcherService.ts`.

### Preload & Renderer (`src/preload/`, `src/renderer/src/`)
- `src/preload/index.ts` & `api.ts`: Narrow `contextBridge` exposing `window.agentMultiplexer`.
- `src/renderer/src/services/desktopClient.ts`: Unwraps `IpcResult<T>`.
- `src/renderer/src/stores/`: `useAppStore.ts`, `useTerminalStore.ts` (including early-output chunk buffering), `useProjectStore.ts` (lazy directory cache, tabs, watcher sync).
- `src/renderer/src/App.tsx`: Single persistent `<TerminalWorkspace />` mount shared between `Terminals` and `Workspace`'s bottom drawer (ADR-011).
- Feature views: `OverviewView.tsx`, `ProjectWorkspaceView.tsx` (`FileTreePanel`, `GitChangesPanel`, `CodeViewer`, `DiffViewer`), `TerminalWorkspace.tsx` (`TerminalViewport`), `ProjectsManagerView.tsx`, `SettingsView.tsx`, `PhasePlaceholder.tsx`.

---

## 2. Proposed Pre-Phase-3B Platform Compatibility Layer (`src/main/platform/`)

To eliminate scattered `process.platform` checks and macOS-centric assumptions before Phase 3B, introduce a dedicated `src/main/platform/` module:

| Module | Responsibility | Replaces / Fixes |
| --- | --- | --- |
| `platformInfo.ts` | OS (`darwin`, `win32`, `linux`), CPU arch (`arm64`, `x64`), Electron window chrome preferences, macOS quit behavior | Centralizes `mainWindow.ts` & `src/main/index.ts` platform switches |
| `shellDetector.ts` | Detects available shells and launch args (`zsh`/`bash` on macOS/Linux; `powershell.exe`/`pwsh.exe`, `cmd.exe`, and `Git Bash` when installed on Windows) | Replaces `preferencesService.ts` binary ternary, `terminalManager.ts` `['-l']` hardcode, and `TerminalWorkspace.tsx` `'/bin/zsh'` fallback |
| `executableResolver.ts` | Resolves CLI binaries (`agy`, `gemini`, `opencode`, `git`) using `PATH`, `PATHEXT` (`.exe`/`.cmd`/`.bat`), and OS-standard install locations without hardcoding `/opt/homebrew/` or `/Users/` | Enables cross-platform Phase 3B adapters & Phase 5 Git |
| `envHelper.ts` | Normalizes case-insensitive Windows environment variables (`PATH` vs `Path`), preserves ConPTY-required vars (`SystemRoot`, `ComSpec`, `TEMP`), merges per-process overrides safely | Replaces `buildSanitizedTerminalEnv()` in `terminalManager.ts` |
| `pathHelper.ts` | Normalizes Windows drive letters/separators, handles case-insensitive containment on `win32` + `path.relative()` confinement checks for symlinks & drive roots (`C:\`) | Fixes `ProjectFileService.resolveConfinedPath()` case/drive-root edge cases |
| `processLifecycle.ts` | Cross-platform PTY spawn options (`useConpty` on Windows, Unicode UTF-8 env) and process-tree termination (`SIGTERM`/`SIGKILL` on POSIX vs `node-pty` / `taskkill /T` fallback on Windows) | Replaces bare `pty.kill()` assumption in `terminalManager.ts` |

*(Also in `ProjectGitService.getDiff()`: replace `git diff --no-index -- /dev/null <file>` for untracked files with platform-independent TypeScript line-addition diff generation so Windows never depends on `/dev/null`.)*

---

## 3. Planned Architectural Additions (Phase 3B & Phase 4)

### Phase 3B Additions
- `src/shared/types/account.ts`, `conversation.ts`, updated `agent.ts` & `terminal.ts` (`providerId`, `accountProfileId`, `conversationId`).
- `src/main/services/agent/`: `providerRegistry.ts`, `providerAdapter.ts`, `antigravityAdapter.ts`, `geminiAdapter.ts`, `opencodeAdapter.ts`, `accountManager.ts`, `conversationManager.ts`.
- `src/main/ipc/agentHandlers.ts`, `accountHandlers.ts`, `conversationHandlers.ts`.
- `src/renderer/src/stores/useAgentStore.ts`, `useAccountStore.ts`, `useConversationStore.ts` + layout state in `useTerminalStore.ts`.
- `src/renderer/src/features/terminals/`: Provider filter tabs (`All Terminals`, `Antigravity`, `Gemini CLI`, `OpenCode`) and `AllTerminalsMultiView` (grid, columns, focus/maximize, minimize/restore strip, resize, reorder).
- `src/renderer/src/features/agents/`: Account profile manager, CLI detection/auth status, and native conversation browser + `/resume` workflow.

### Phase 4 Additions
- `src/shared/types/context.ts`, `handoff.ts`, `role.ts`, updated `task.ts`.
- `src/main/services/orchestrator/`: `orchestratorService.ts`, `planner.ts`, `roleRegistry.ts`, `delegationScheduler.ts`.
- `src/main/services/context/`: `contextManager.ts`, `handoffService.ts` (persisting project-scoped context & handoffs cleanly via `StorageRepository`).
- `src/renderer/src/features/orchestrator/` (or `tasks/`): **Orchestrator Chat**, **Workflow View**, **Role Configurator**, and **Handoff Inspector**.
