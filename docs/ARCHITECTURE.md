# AgentDock — Phase 0 Architecture Proposal

## 1. Environment & Compatibility Findings

Inspected on local development machine (`Darwin 25.5.0`, Apple Silicon `arm64`):

| Component | Detected Version / Status | Notes |
| --- | --- | --- |
| Node.js | `v25.2.0` (`arm64`) | Native Apple Silicon build; runs Vite/Forge/Vitest tooling. |
| npm | `11.6.2` | Default package manager (`pnpm` and `yarn` not installed). |
| Git | `2.50.1 (Apple Git-155)` | Supports `git worktree` and porcelain status checks. |
| C++ Toolchain | Xcode CLT (`/Library/Developer/CommandLineTools`) + Python `3.9.6` | Required by `node-gyp` for compiling `node-pty`. |
| Antigravity CLI | `agy` `1.5.24` at `/opt/homebrew/bin/agy` (`Mach-O 64-bit arm64`) | Verified `agy --help`, `agy acp --help`, `agy mcp --help`, `agy conversations --help`. |

### Electron & `node-pty` Compatibility Strategy
- Electron (`45.6.1`) bundles its own Node.js ABI independent of host Node `v25.2.0`.
- `@electron-forge/plugin-vite` defaults to naming `build` outputs `[name].cjs` based on entry filenames (`index.ts` -> `index.cjs`). To preserve `src/main/index.ts` and `src/preload/index.ts` without collision, `vite.main.config.ts` explicitly emits `.vite/build/main.cjs` and `vite.preload.config.ts` explicitly emits `.vite/build/preload.cjs`.
- In Phase 2, `node-pty` (a native C++ addon) **must** be rebuilt against Electron's exact ABI using `@electron/rebuild` (`electron-rebuild -f -w node-pty`) and excluded from Vite main-process bundling (`external: ['node-pty']`).
- Packaged macOS builds must unpack `node-pty` binaries (`pty.node` and `spawn-helper`) out of `app.asar` so `posix_spawnp` executes cleanly.

### Antigravity CLI (`agy`) & ACP Capabilities
Verified directly from `agy 1.5.24`:
1. **ACP Server (`agy acp`)**: Exposes Agent Client Protocol JSON-RPC over `stdio` (`--stdio`, `--process-per-session`, `--sandbox`, `--agent`, `--add-dir`, `--login`). We can connect cleanly using `@agentclientprotocol/sdk` for structured events (sessions, tool calls, permission requests, streaming updates).
2. **Headless Print Mode (`agy -p` / `--print`)**: Supports `--output-format stream-json` (NDJSON events) and `--input-format stream-json` for non-interactive task runs, plus `--resume` / `--conversation <id>` for reopening sessions.
3. **Interactive TUI (`agy`)**: Can run inside a `node-pty` terminal session when full terminal interaction is desired.
4. **Authentication**: Remains strictly user-managed (`agy` cached session or `agy acp --login`). AgentDock will never inspect, extract, or rotate credentials or OAuth tokens.

---

## 2. System Architecture & Process Separation

AgentDock follows a strict three-layer Electron security model:

1. **Main Process (`src/main/`)**
   - Owns `BrowserWindow` lifecycle, native dialogs, `node-pty` OS processes, `agy` / ACP child processes, Git inspections, local JSON persistence, and structured logging.
   - Enforces `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`.
   - Validates every incoming IPC payload (type, bounds, allowed directories/IDs) before invoking domain services.
2. **Preload Bridge (`src/preload/`)**
   - Exposes a single typed surface `window.agentDock` (defined in [`src/shared/types/ipc.ts`](../src/shared/types/ipc.ts)) via `contextBridge.exposeInMainWorld`.
   - Wraps `ipcRenderer.invoke` / `ipcRenderer.send` / `ipcRenderer.on` with explicit cleanup (`UnsubscribeFn`).
   - Never exposes `ipcRenderer`, `process`, `fs`, `child_process`, or environment secrets.
3. **React Renderer (`src/renderer/`)**
   - Pure UI layer with Zustand stores, Tailwind CSS dark-first workspace UI, Lucide icons, and `@xterm/xterm` + `@xterm/addon-fit` instances.
   - Communicates exclusively through `window.agentDock`.
4. **Shared Contracts (`src/shared/`)**
   - Houses IPC channel constants and strict TypeScript domain models shared across Main, Preload, and Renderer.

### State Separation Invariant
AgentDock explicitly separates three distinct state machines so terminal crashes or process exits never misrepresent agent or task status:
- **Terminal Process State**: `starting | running | exited | errored` (OS PTY lifecycle).
- **Agent Execution State**: `idle | initializing | running | waiting_permission | paused | completed | failed | stopped` (CLI/ACP session lifecycle).
- **Task Orchestration State**: `backlog | queued | assigned | running | waiting | completed | failed | cancelled` (user-level work item with recovery context).

---

## 3. Core Subsystems

### 3.1 Terminal Multiplexer (`src/main/services/terminal/`)
- Each terminal tab maps to an independent `pty.IPty` instance keyed by `terminalId`.
- Switching tabs in the renderer hides/shows or preserves the `Terminal` instance and scrollback buffer without killing or restarting the PTY in Main.
- Data streaming uses event push (`terminal:data`) and throttled/batched writes if needed under heavy output.
- Process termination (`kill`) sends `SIGTERM` followed by cleanup of listeners; `app.on('before-quit')` guarantees all active PTYs are terminated cleanly.

### 3.2 Agent Provider Abstraction (`src/main/services/agent/`)
- `AgentProvider` registry supporting `antigravity-cli` first, with clean extension points for `gemini-api`, `openai-api`, and other CLIs.
- Each provider declares `AgentCapabilities` (`supportsAcp`, `supportsStreamJson`, `supportsInteractivePty`, `supportsResume`, `supportsWorktrees`, `supportsMcp`).
- `AntigravityProvider` supports:
  - Detection (`which agy` / configured path + `agy --version`).
  - ACP mode (`agy acp --stdio`) for structured tool/status events and permission prompts.
  - Print/stream-json mode (`agy -p ... --output-format stream-json`) for single-turn tasks.
  - Interactive PTY mode (`agy` inside a managed terminal).

### 3.3 Task Orchestration & Crash Recovery (`src/main/services/task/`)
- Tasks persist locally with logs and timestamps.
- Basic router selects an eligible idle/available session matching provider capability and project directory.
- On failure or unexpected interruption, the orchestrator freezes a `TaskRecoveryContext` containing original description, completed work summary, status, last log tail, outstanding work, project directory, and Git branch.
- Resubmission **always** requires explicit user review and approval in the UI.

### 3.4 Persistence Abstraction (`src/main/services/persistence/`)
- `StorageRepository<T>` interface backed by atomic JSON file writes (`write temp -> rename`) in Electron `app.getPath('userData')` for MVP.
- Schema versioning baked into persisted JSON payloads so migration to SQLite (`better-sqlite3`) later requires zero domain service changes.

### 3.5 Playwright MCP Integration (`src/main/services/mcp/`)
- Optional capability configured in Settings (`PlaywrightMcpConfig`).
- Health check probes server availability without blocking core terminal/agent features.
- Browser automation requires explicit per-task opt-in (`allowPlaywrightMcp`) and never grants ambient browser access to arbitrary tasks.

---

## 4. Security Risks & Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Renderer RCE / Node exposure | Arbitrary host command execution from XSS | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, strict CSP (`default-src 'self'; script-src 'self'`), narrow `contextBridge` API. |
| Unvalidated IPC arguments | Path traversal, arbitrary binary execution | Validate all IPC payloads (allowlisted shells, verified directories, strict TypeScript + runtime schema checks in Main). |
| Credential leakage | Exposure of user API keys/OAuth tokens | Never read/store Antigravity OAuth tokens; scrub sensitive env vars (`*KEY*`, `*TOKEN*`, `*SECRET*`) from logs and error messages. |
| Orphaned PTY / Agent processes | Zombie processes, high CPU/RAM after crash/quit | Track PIDs in `ProcessRegistry`; clean up on window close, `before-quit`, and unexpected renderer reload. |
| Destructive Git or MCP actions | Accidental repo data loss or unauthorized browsing | Read-only Git status by default; explicit user confirmation flag (`userConfirmed`) for worktree/destructive Git ops; explicit per-task opt-in for Playwright MCP. |
| Native module ABI mismatch | Startup crash loading `node-pty` | Pin Electron version, rebuild with `@electron/rebuild` in `postinstall`, and unpack `node-pty` from ASAR. |
