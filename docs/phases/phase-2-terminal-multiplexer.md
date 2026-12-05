# Phase 2 — Terminal Multiplexer

**Gate Status**: `NOT STARTED`

---

## 1. Objective
Build AgentDock's primary workspace: a multi-tab local terminal multiplexer powered by `node-pty` in the Main process and `@xterm/xterm` + `@xterm/addon-fit` in the Renderer, where every terminal owns an independent OS shell process that stays alive across tab switches.

## 2. Why This Phase Is Necessary
AI coding agents (`agy` and future CLIs) run inside interactive or headless terminals, and developers need side-by-side shells for running tests, servers, Git commands, and agents simultaneously without losing output or killing processes when switching views.

## 3. Features to Implement
- Create new terminal sessions (with working directory selection and default shell from `AppPreferences`).
- Multiple terminal tabs with switching, renaming, clearing, and closing/terminating.
- Real-time bidirectional streaming (keyboard input -> PTY stdin, PTY stdout -> xterm.js).
- Automatic and window-responsive terminal resizing (`cols` / `rows` synchronized via `@xterm/addon-fit`).
- Independent OS process status indicators (`starting`, `running`, `exited`, `errored`) and exit code reporting.
- Graceful handling of crashed/exited shells and full PTY cleanup on app quit.

## 4. Technologies Involved
- **Main Process**: `node-pty`, `@electron/rebuild` (to compile `pty.node` against Electron's exact Node ABI on macOS `arm64`)
- **Renderer Process**: `@xterm/xterm`, `@xterm/addon-fit`

---

## 5. Core Concepts Study Guide (Read Before Implementing Phase 2)

Before writing Phase 2 code, make sure you understand these twelve foundational concepts and how each maps into AgentDock:

### 5.1 Operating System Processes
- Every running program (e.g., `zsh`, `bash`, `node`, `agy`) is an **OS process** with its own Process ID (`pid`), memory space, environment variables, current working directory (`cwd`), and exit code (`0` = success, non-zero = error/signal).
- **In AgentDock**: Each terminal tab corresponds to one independent child OS process tracked by `pid` in `TerminalSession` (`src/shared/types/terminal.ts`). Closing tab #1 sends a termination signal only to tab #1's `pid`, leaving tabs #2–#4 untouched.

### 5.2 Node.js Child Processes (`child_process`)
- Node's built-in `child_process.spawn()` launches commands with standard pipes (`stdin`, `stdout`, `stderr`).
- However, standard pipes are **not** full terminals: shells won't show prompts, `vim`/`less`/`agy` TUI apps fail `isatty()` checks, colors/cursor movement break, and `Ctrl+C` signals aren't handled like an interactive terminal.
- **In AgentDock**: We reserve `child_process` for non-interactive commands (like `agy --version` or `git status` in later phases) and use a **pseudoterminal** for interactive terminals.

### 5.3 Pseudoterminals (PTYs)
- A **PTY** is an OS-level pair of virtual devices: a *controller/master* side (held by AgentDock's Main process) and a *terminal/slave* side (attached to the shell like `/bin/zsh`).
- To `zsh` or `agy`, the PTY looks and behaves identically to a real hardware terminal (`isatty() === true`), supporting ANSI colors, line editing, arrow keys, `Ctrl+C` (`SIGINT`), and terminal window dimensions (`cols × rows`).
- **In AgentDock**: PTYs ensure interactive CLIs, TUI progress bars, and `agy` render cleanly without buffering or broken formatting.

### 5.4 `node-pty`
- `node-pty` is a native C++ Node addon that exposes OS PTY APIs (`forkpty` / `posix_spawnp` on macOS/Linux, ConPTY on Windows) to JavaScript (`pty.spawn(shell, args, { cols, rows, cwd, env })`).
- Because it contains compiled C++ (`pty.node`), its binary ABI must match **Electron's embedded Node version**, not your system `node` (`v25.2.0`), requiring `@electron/rebuild` and unpacking from `app.asar` in packaged builds.
- **In AgentDock**: Lives strictly inside `src/main/services/terminal/` (never in preload or renderer) and is externalized in `vite.main.config.ts`.

### 5.5 `xterm.js` (`@xterm/xterm` + `@xterm/addon-fit`)
- `xterm.js` is a fast browser-based terminal **emulator UI**—it does *not* spawn a shell on its own. It parses VT100/ANSI escape sequences (colors, cursor moves, clearing screens) and renders them onto a `<canvas>`/DOM inside Chromium, while capturing keyboard/mouse input.
- `FitAddon` measures the container's pixel width/height and computes exact `cols` and `rows` when the window or split pane resizes.
- **In AgentDock**: Lives in `src/renderer/src/features/terminals/`. Important architectural rule: keep `Terminal` instances mounted (e.g., hidden via CSS) or buffer output in the store/service so switching tabs **never** destroys scrollback or triggers a shell restart.

### 5.6 Input and Output Streams
- A terminal session is two continuous byte/text streams:
  - **Input stream (Renderer -> Main -> PTY)**: User keystrokes from `term.onData(data)` flow over IPC (`terminal:write`) into `ptyProcess.write(data)`.
  - **Output stream (PTY -> Main -> Renderer)**: Shell output from `ptyProcess.onData(chunk)` is pushed via `webContents.send('terminal:data', ...)` to `term.write(chunk)`.
- Note that PTY output arrives in arbitrary chunks (sometimes mid-UTF-8 or mid-ANSI sequence)—`xterm.js` handles partial chunks cleanly as long as you forward them in order.

### 5.7 Event-Driven Programming
- Terminals do not work like HTTP request/response (`invoke`/`handle`). Output can arrive at any millisecond from background builds or AI agents.
- Instead of polling, `node-pty` emits events (`onData`, `onExit`) and `xterm.js` emits events (`onData`, `onResize`).
- **In AgentDock**: Main subscribes to PTY events and pushes `TERMINAL_DATA`, `TERMINAL_EXIT`, and `TERMINAL_STATUS` events to the active `BrowserWindow`, while Preload exposes `onData`/`onExit`/`onStatus` returning `UnsubscribeFn` cleanup functions.

### 5.8 Asynchronous Programming & Backpressure
- High-throughput commands (e.g., `find /` or large test logs) can flood IPC if every tiny chunk triggers a React re-render or unthrottled IPC message.
- Keep streaming data **out of React component state** (`useState` / Zustand arrays of every chunk) and pipe `terminal:data` directly into the `xterm.js` instance (optionally batching chunks over short ~16ms animation frames if needed), while keeping only lightweight session metadata in Zustand.

### 5.9 IPC Patterns for Terminals
- **Control operations** (`terminal:create`, `terminal:list`, `terminal:rename`, `terminal:kill`) use request/response `ipcRenderer.invoke` + Zod validation and `IpcResult<T>`.
- **High-frequency streams** (`terminal:write`, `terminal:resize`) use fire-and-forget `ipcRenderer.send` (still validated in Main for valid `terminalId`, string bounds, and safe integer `cols`/`rows` ranges like `10..500`).
- **Main-to-Renderer pushes** (`terminal:data`, `terminal:exit`, `terminal:status`) guard against `mainWindow.isDestroyed()` before calling `webContents.send`.

### 5.10 Process Lifecycle
- Every terminal moves through explicit states (`TerminalProcessStatus` in `src/shared/types/terminal.ts`):
  `starting` -> `running` -> (`exited` | `errored`).
- When a user types `exit` or a command crashes, `ptyProcess.onExit(({ exitCode, signal }) => ...)` fires. Main updates the session record (`status: 'exited'`, `exitCode`, `pid: null`) and notifies the renderer—leaving the tab inspectable so the user can read the error output before closing the tab.

### 5.11 Session Management
- A `TerminalManager` service in `src/main/services/terminal/` maintains a `Map<string, ManagedTerminal>` pairing metadata (`TerminalSession`) with the live `pty.IPty` handle and listener disposables.
- Each session has a UUID `id`, editable `title`, `cwd`, `shell`, `cols`, `rows`, and optional `projectId` (used in Phase 5).
- Switching tabs in the UI changes `activeTerminalId` in Zustand without touching `TerminalManager`'s `Map` in Main.

### 5.12 Resource Cleanup
- Leaking PTYs or event listeners causes zombie shell processes, high CPU/memory usage, and Electron shutdown hangs.
- Required cleanup points:
  1. **Tab closed (`terminal:kill`)**: Dispose `onData`/`onExit` listeners, send `pty.kill()` (`SIGTERM`, with `SIGKILL` fallback if needed), remove from `Map`.
  2. **Renderer unmount / reload**: Unsubscribe preload `ipcRenderer` listeners (`UnsubscribeFn`) and call `term.dispose()` + `ResizeObserver.disconnect()` when a tab is actually closed (not merely hidden).
  3. **App shutdown (`app.on('before-quit')`)**: Iterate `TerminalManager` and terminate every active PTY cleanly.

---

## 6. Expected Architecture

```mermaid
flowchart LR
    subgraph Renderer["Renderer (React + xterm.js)"]
        Tabs["TerminalWorkspace + TabBar"]
        Store["useTerminalStore (metadata only)"]
        XTerm["xterm.js + FitAddon (per tab, kept mounted)"]
        Tabs --> Store
        Tabs --> XTerm
    end

    subgraph Preload["Preload Bridge"]
        Api["window.agentDock.terminals"]
    end

    subgraph Main["Main Process"]
        Handler["terminalIpcHandlers.ts (Zod validated)"]
        Mgr["TerminalManager (Map of sessions + PTYs)"]
        Pty["node-pty OS Shell Processes"]
        Handler <--> Mgr <--> Pty
    end

    XTerm <-->|"write / resize / data / exit"| Api <--> Handler
```

## 7. Files Likely to Change / Be Created
- `package.json`, `vite.main.config.ts` (externalize `node-pty`), `forge.config.ts` (`asar.unpack` for `node-pty` native binaries)
- `src/main/services/terminal/terminalManager.ts`
- `src/main/ipc/terminalHandlers.ts`, `src/main/ipc/registerHandlers.ts`, `src/main/index.ts` (`before-quit` cleanup)
- `src/preload/api.ts` (implement `terminals` namespace on `AgentDockApi`)
- `src/renderer/src/stores/useTerminalStore.ts`, `src/renderer/src/features/terminals/` (tab bar, terminal viewport, CWD picker, status badge)
- `src/renderer/src/features/dashboard/OverviewView.tsx` (wire live `Active Terminals` and recent sessions count)

## 8. Implementation Sequence
1. Install `node-pty`, `@xterm/xterm`, `@xterm/addon-fit`, and `@electron/rebuild`; configure Vite externalization & ASAR unpack and verify native rebuild for Electron `arm64`.
2. Build `TerminalManager` in Main with lifecycle tracking and `before-quit` cleanup.
3. Add Zod-validated terminal IPC handlers and enable `terminals` in `src/preload/api.ts`.
4. Build `useTerminalStore` and xterm.js tab workspace (preserving mounted instances across tab switches).
5. Wire Overview active-terminal count and write unit/integration tests.

## 9. Testing Requirements
- Main unit/integration tests for `TerminalManager`: spawn shell, receive stdout, resize, kill cleanly, handle unexpected exit, clean up all PTYs on shutdown.
- Renderer tests for tab creation, switching, renaming, clearing, and closing.
- Manual live test with 4 concurrent terminals.

## 10. Acceptance Criteria
1. Create at least four independent terminals.
2. Run different commands in each.
3. Switch between terminal tabs.
4. Confirm all other terminal processes continue running.
5. Confirm output is not lost when switching tabs.
6. Close one terminal without affecting the others.
7. Handle terminal process crashes gracefully.

## 11. Potential Engineering Challenges
- Compiling `node-pty` for Electron 45 ABI on macOS `arm64` (avoiding host Node v25 ABI mismatch).
- Ensuring `spawn-helper` keeps executable permissions inside packaged builds.
- Preventing `FitAddon` from resizing hidden (`display: none`) tabs to `0x0` or tiny dimensions during tab switches.
- Avoiding React re-render bottlenecks during high-volume terminal output.

## 12. Dependencies on Previous Phases
- **Phase 1**: Uses hardened `BrowserWindow`, Zod IPC pipeline, `PreferencesService` (`terminal` defaults and `defaultWorkingDirectory`), `AppLogger`, and the `Terminals` navigation slot.
