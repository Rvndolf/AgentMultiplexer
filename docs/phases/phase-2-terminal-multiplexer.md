# Phase 2 — Terminal Multiplexer

**Status**: `APPROVED` *(Multi-PTY terminal management is verified; Phase 2 Validation Gate for five external Antigravity accounts remains active before Phase 3B rollout — see [Phase Gates](../development/phase-gates.md))*

---

## 1. Objective
Establish reliable multi-terminal and OS process management in **AgentMultiplexer** using `node-pty` in the Electron Main process and `@xterm/xterm` + `@xterm/addon-fit` in the React Renderer—without implementing the orchestration engine, account manager, or agent adapter system prematurely.

## 2. Why This Phase Is Necessary
Phase 3 agent adapters and Phase 4 orchestrated workflows depend on rock-solid process lifecycle management, isolated PTY streams, working-directory execution, and leak-free shutdown cleanup.

## 3. Scope & Features to Implement
- Minimal pre-Phase-2 branding rename (`AgentDock` -> `AgentMultiplexer`, ADR-010).
- Multiple independent terminal sessions with unique UUID session IDs.
- Create, switch, rename, clear, resize, and close/terminate terminal tabs.
- Bidirectional input/output streaming without losing scrollback or killing background processes when switching tabs.
- Working-directory selection per terminal (defaulting from `AppPreferences`).
- OS process lifecycle tracking (`starting`, `running`, `exited`, `errored`), exit code reporting, crash handling, and `before-quit` cleanup.
- Direct interactive shell support allowing users to run multiple CLI instances (e.g., `agy`, `opencode`, shells, test runners) independently.
- **Cross-Platform Terminal Hardening (Pre-Phase 3B)**: Consolidate shell detection (Zsh/Bash on macOS & Linux; PowerShell, `cmd.exe`, and Git Bash when installed on Windows), ConPTY options, Unicode/UTF-8 env handling, and process cleanup into `src/main/platform/` (ADR-014).

## 4. Technologies Involved
- **Main Process**: `node-pty` (compiled for Electron ABI via `@electron/rebuild`; externalized in `vite.main.config.ts`; unpacked from `app.asar` in `forge.config.ts`)
- **Renderer Process**: `@xterm/xterm`, `@xterm/addon-fit`
- **Validation**: `zod` schemas for terminal creation, resize bounds, write, rename, and kill IPC messages

---

## 5. Technical Concepts to Study Before Implementation

1. **Operating System Processes**: Every shell or CLI launched by AgentMultiplexer is an OS process with its own PID, memory space, environment variables, working directory (`cwd`), and exit status. Killing one PID must never disturb sibling terminals.
2. **Child Processes (`node:child_process`)**: Standard `spawn()` uses pipes (`stdin`/`stdout`/`stderr`) and fails `isatty()` checks required by interactive TUIs (`zsh`, `vim`, `agy`). We reserve `child_process` for structured non-interactive commands (Phases 3 & 5) and use PTYs for interactive terminals.
3. **Pseudoterminals (PTYs)**: A master/slave virtual terminal pair (`forkpty` on macOS/Linux, ConPTY on Windows) that gives shells and CLIs full ANSI colors, line editing, cursor control, `Ctrl+C` (`SIGINT`), and `cols × rows` window size awareness.
4. **`node-pty`**: Native C++ addon exposing OS PTYs to Node.js (`pty.spawn()`). Because it compiles native binaries (`pty.node`, `spawn-helper`), it must match Electron's embedded Node ABI (via `@electron/rebuild`) rather than host Node `v25.2.0`, and must be unpacked from `app.asar`.
5. **`xterm.js`**: Browser-side VT100/ANSI terminal emulator UI (`@xterm/xterm`) paired with `FitAddon` (`@xterm/addon-fit`) to calculate `cols`/`rows` from container geometry. Keeping `Terminal` instances mounted (hidden via CSS rather than unmounted) preserves scrollback across tab switches.
6. **Standard Input / Output / Error (`stdin`, `stdout`, `stderr`) & Streams**: PTYs multiplex `stdout`/`stderr` into an output byte stream (`pty.onData`) and accept keystrokes on `pty.write`. Output chunks arrive asynchronously and may split mid-escape-sequence—`xterm.js` handles incremental chunk writes when forwarded in order.
7. **Asynchronous Event Handling & Event-Driven Programming**: `node-pty` and `xterm.js` push events (`onData`, `onExit`, `onResize`) rather than blocking. Avoid storing every output chunk inside React state; stream chunks directly into `Terminal.write()` while keeping only lightweight metadata (`TerminalSession`) in Zustand.
8. **Environment Variables**: Each PTY receives an explicit `env` object (`TERM=xterm-256color`, inherited safe vars, future per-instance overrides). Never mutate global `process.env` in Main for session-specific behavior.
9. **IPC Patterns**: Request/response channels (`terminal:create`, `list`, `rename`, `kill`) use Zod-validated `ipcRenderer.invoke` + `IpcResult<T>`; high-frequency streams (`terminal:write`, `terminal:resize`) use bounds-validated `ipcRenderer.send`; Main pushes (`terminal:data`, `terminal:exit`, `terminal:status`) guard against `mainWindow.isDestroyed()`.
10. **Process Lifecycle & Session Management**: `TerminalManager` maintains `Map<terminalId, ManagedTerminal>` separating `TerminalProcessStatus` from any future agent/task state. On `onExit`, the tab stays inspectable with its exit code and output intact.
11. **Resource Cleanup**: Dispose listeners and call `pty.kill()` on tab close, clean up `xterm` + `ResizeObserver` when a tab is closed, and register `app.on('before-quit')` in `src/main/index.ts` to terminate all active PTYs cleanly.

---

## 6. Recommended Implementation Sequence (7 Steps)
1. **Audit existing Electron architecture**: Confirm Main/Preload/Renderer boundaries, `vite.main.config.ts`, `forge.config.ts`, and apply the minimal `AgentDock` -> `AgentMultiplexer` branding migration (ADR-010).
2. **Integrate `xterm.js`**: Build the pure UI terminal viewport component (`@xterm/xterm` + `@xterm/addon-fit`) decoupled from process management.
3. **Integrate `node-pty`**: Install and rebuild `node-pty` for Electron ABI (`arm64` / cross-platform config), externalize in Vite, and unpack in Forge.
4. **Build terminal session management**: Implement `TerminalManager` in `src/main/services/terminal/` (unique IDs, multi-session `Map`, CWD, resize, lifecycle tracking, error handling, `before-quit` cleanup).
5. **Implement validated IPC**: Register Zod-validated terminal handlers (`src/main/ipc/`) and enable the `terminals` namespace in `src/preload/api.ts`.
6. **Test multiple sessions**: Verify concurrent terminals, multiple CLI instances, independent I/O routing, background execution, tab switching, unexpected exits, and clean app shutdown.
7. **Document the implementation**: Update architecture docs, test report, and phase gate evidence.

---

## 7. Expected Files to Change / Create
- `package.json`, `vite.main.config.ts` (`external: ['node-pty']`), `forge.config.ts` (`asar: { unpack: '**/node-pty/**' }`)
- `src/main/services/terminal/terminalManager.ts`, `src/main/ipc/terminalHandlers.ts`, `src/main/ipc/registerHandlers.ts`, `src/main/index.ts`
- `src/preload/api.ts`, `src/shared/types/ipc.ts`
- `src/renderer/src/stores/useTerminalStore.ts`, `src/renderer/src/features/terminals/*`, `src/renderer/src/features/dashboard/OverviewView.tsx`
- `tests/unit/terminalManager.test.ts`, `tests/integration/ptyLifecycle.test.ts`, `tests/unit/terminalWorkspace.test.tsx`

## 8. Acceptance Criteria
1. Create at least four independent terminals with selectable working directories.
2. Run different commands concurrently (including multiple CLI instances where supported).
3. Switch between terminal tabs while confirming background processes continue running and zero output is lost.
4. Rename, clear, resize, and close one terminal without affecting sibling terminals.
5. Handle unexpected terminal process crashes/exits gracefully with visible exit status.
6. Clean up all child PTY processes on application quit.

## 9. Potential Engineering Challenges
- Native `node-pty` compilation against Electron 45 ABI on macOS `arm64` (versus host Node `v25.2.0`) and Windows ConPTY compatibility.
- Ensuring `FitAddon` does not resize hidden (`display: none`) inactive tabs to invalid dimensions.
- High-throughput output backpressure causing UI lag if routed through React re-renders.

## 10. Dependencies on Previous Phases
- **Phase 1**: Uses hardened `BrowserWindow`, Zod IPC pipeline, `PreferencesService` (`terminal` defaults and `defaultWorkingDirectory`), `AppLogger`, and navigation shell.
