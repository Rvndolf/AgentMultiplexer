# AgentMultiplexer — Master Architecture Specification

> Note: This summary aligns the original Phase 0 architecture document with the updated **AgentMultiplexer** Master Architecture (including Central Orchestrator Chat, Multi-Agent Workflows, Account Profiles, and Native Resumption vs. Structured Handoffs). Detailed subsystem specifications live under [`docs/architecture/`](architecture/system-overview.md).

## 1. Environment & Compatibility Findings

Inspected on local development machine (`Darwin 25.5.0`, Apple Silicon `arm64`):

| Component | Detected Version / Status | Notes |
| --- | --- | --- |
| Node.js | `v25.2.0` (`arm64`) | Native Apple Silicon build; runs Vite/Forge/Vitest tooling. |
| npm | `11.6.2` | Default package manager (`pnpm` and `yarn` not installed). |
| Git | `2.50.1 (Apple Git-155)` | Supports `git worktree` and porcelain status checks. |
| C++ Toolchain | Xcode CLT (`/Library/Developer/CommandLineTools`) + Python `3.9.6` | Required by `node-gyp` for compiling `node-pty`. |
| Antigravity CLI | `agy` `1.5.25` at `/opt/homebrew/bin/agy` (`Mach-O 64-bit arm64`) | Supports interactive TUI, `-p`/`--output-format stream-json`, `--conversation`/`--resume`, `agy acp`, `agy conversations list`, `agy mcp`. |
| OpenCode CLI | `opencode` `v2.4.3` at `/opt/homebrew/bin/opencode` | Supports `opencode acp`, `opencode run`, `opencode session`, `opencode mcp`, `opencode auth`, `--worktree`. |
| Codex CLI / Claude Code | Optional / Pending local install | Planned / implemented adapter integrations behind the provider-independent `ProviderAdapter` boundary (`CodexAdapter` implemented; Claude Code future). |

### Electron & `node-pty` Compatibility Strategy
- Electron (`45.6.1`) bundles its own Node.js ABI independent of host Node `v25.2.0`.
- `@electron-forge/plugin-vite` defaults to naming `build` outputs `[name].cjs` based on entry filenames. `vite.main.config.ts` explicitly emits `.vite/build/main.cjs` and `vite.preload.config.ts` explicitly emits `.vite/build/preload.cjs`.
- In Phase 2, `node-pty` (a native C++ addon) **must** be rebuilt against Electron's exact ABI using `@electron/rebuild`, externalized in `vite.main.config.ts` (`external: ['node-pty']`), and unpacked from `app.asar` (`pty.node` and `spawn-helper`).
- **Cross-Platform Target**: While current local testing is on macOS `arm64`, all paths, shells (`powershell.exe` on Windows vs. `/bin/zsh` on macOS), and packaging makers (`MakerSquirrel`, `MakerZIP`, `MakerDeb`, `MakerRpm`) must preserve Windows and Linux compatibility.

---

## 2. Layered System Architecture

AgentMultiplexer uses a strict separation of responsibilities across Electron Main, Preload, and Renderer:

1. **Renderer Layer (`src/renderer/src/`)**: Sandboxed React + Tailwind + Zustand UI organized around four primary surfaces (**Orchestrator Chat**, **Workflow View**, **Agent & Terminal Workspace**, **Agent Conversations**) plus **Projects** and **Settings**.
2. **Preload Bridge (`src/preload/`)**: Narrow `contextBridge` API (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`).
3. **Orchestration Layer (`src/main/services/orchestrator/`, Phase 4)**: Natural-language request decomposition, plan preview/approval, scoped instruction generation, dependency-aware sequential/parallel execution, artifact handoffs, and result synthesis.
4. **Workflow & Task Layer (`src/main/services/task/`, Phase 4)**: Persistent workflows, tasks, 8-state lifecycle, checkpoints, and native-resumption vs. structured-handoff recovery.
5. **Agent Adapter & Account Layer (`src/main/services/agent/`, Phase 3B/3C)**: Provider-independent `ProviderAdapter` registry (`Antigravity`, `Codex CLI`, `OpenCode`, and extensible custom CLIs), capability declarations, independent `AccountProfile` isolation, and `ConversationManager` for native session discovery/resumption.
6. **Execution & Workspace Layer (`src/main/services/terminal/`, `project/`, `mcp/`, Phases 2, 5, 6)**: `node-pty` pseudoterminals, OS process registry, Git status/worktree isolation, and optional permission-gated MCP tool servers.
7. **Persistence & Security Layer (`src/main/services/persistence/`, `logging/`)**: Atomic JSON storage behind `StorageRepository<T>` (evaluating SQLite later only when justified), Zod IPC validation, redacted structured logging, and strict approval gates.

---

## 3. Core Architectural Invariants

1. **Central Chat != Merged Provider Conversation**: Each agent retains its own identity, account profile, OS process, terminal session, and native conversation.
2. **Identity Independence**: `Agent Type != Account Profile != Agent Instance != OS Process != Terminal Session != Native Conversation != Task != Workflow`.
3. **State Machine Separation**: `TerminalProcessStatus`, `AgentExecutionState`, `TaskStatus`, and `WorkflowStatus` remain strictly separate.
4. **Authentication & Quota Integrity**: Never extract/decrypt tokens, globally overwrite env vars to switch accounts, or auto-rotate accounts to bypass usage limits.
5. **No Remote Backend / No PostgreSQL**: MVP remains strictly local-first.
