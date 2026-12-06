# Architectural Decision Records (ADRs)

This directory records key engineering decisions made for **AgentMultiplexer** so future contributors understand *why* the system is structured as it is.

---

## Index

| ID | Title | Phase | Status |
| --- | --- | --- | --- |
| ADR-001 | Local-First Electron + Vite + React Architecture | Phase 0 | Accepted |
| ADR-002 | Explicit `main.cjs` and `preload.cjs` Vite Output Naming | Phase 1 | Accepted |
| ADR-003 | Strict Separation of Terminal, Agent, and Task State | Phase 0 | Accepted |
| ADR-004 | Narrow Phase-Scoped Preload Bridge | Phase 1 | Accepted |
| ADR-005 | Atomic JSON Persistence Behind `StorageRepository<T>` | Phase 1 | Accepted |
| ADR-006 | Environment-Aware Content Security Policy via `webRequest` | Phase 1 | Accepted |
| ADR-007 | Provider-Independent Agent Adapter Architecture | Phase 3B | Accepted |
| ADR-008 | Separation of Account Profiles, Agent Instances, Processes, Terminals, and Conversations | Phase 3B | Accepted |
| ADR-009 | Central Chat as an Orchestration Interface Rather Than a Merged Provider Conversation | Master Update | Proposed (Phase 4) |
| ADR-010 | Minimal Phase 1 Branding Migration (`AgentDock` -> `AgentMultiplexer`) Before Phase 2 | Phase 2 Prep | Accepted |
| ADR-011 | Single-Mount Persistent Terminal Workspace Shared Across Workspace Drawer and Terminals View | Phase 3A | Accepted |
| ADR-012 | First-Class Versioned Context Manager & Structured Handoffs | Master Update | Proposed (Phase 4) |
| ADR-013 | Non-Destructive Multi-Terminal Layout State (`All Terminals` Grid/Minimize/Maximize/Reorder) | Phase 3B | Accepted |
| ADR-014 | Dedicated Platform Compatibility Layer (`src/main/platform/`) for macOS, Windows & Linux | Phase 3B | Accepted |

---

## ADR-001: Local-First Electron + Vite + React Architecture
- **Context**: AgentMultiplexer must manage OS pseudoterminals (`node-pty`), local CLI processes, local Git repositories, and multi-agent workflows without requiring a remote backend or PostgreSQL.
- **Decision**: Use Electron Forge (`@electron-forge/plugin-vite`) with TypeScript, React 19, Tailwind CSS v4, Zustand, and Zod.
- **Consequences**: Fast HMR in development, isolated Node.js main process for OS work, local JSON persistence initially (evaluating SQLite later only when justified), and clean packaging path.

## ADR-002: Explicit `main.cjs` and `preload.cjs` Vite Output Naming
- **Context**: `@electron-forge/plugin-vite` defaults to naming build entries `[name].cjs` from the source filename. Because both `src/main/index.ts` and `src/preload/index.ts` are named `index.ts`, default settings caused both targets to overwrite `.vite/build/index.cjs`.
- **Decision**: Override `build.lib.fileName` in `vite.main.config.ts` to emit `main.cjs` and `entryFileNames` in `vite.preload.config.ts` to emit `preload.cjs`.
- **Consequences**: Preserves modular `src/main/index.ts` and `src/preload/index.ts` source paths with zero output collision.

## ADR-003: Strict Separation of Terminal, Agent, and Task State
- **Context**: A terminal PTY exiting does not mean an agent task succeeded, and an agent waiting for approval is not an OS crash.
- **Decision**: Separate `TerminalProcessStatus`, `AgentExecutionState`, and `TaskStatus` in `src/shared/types/`.
- **Consequences**: Prevents terminal lifecycle events from corrupting task checkpoints or recovery state.

## ADR-004: Narrow Phase-Scoped Preload Bridge
- **Context**: Exposing `ipcRenderer` directly or stubbing unimplemented IPC channels creates security and maintenance risks.
- **Decision**: Mark future namespaces (`terminals?`, `agents?`, `tasks?`, `projects?`, `mcp?`) optional in `src/shared/types/ipc.ts` and expose only implemented `app` and `settings` methods in `src/preload/api.ts` during Phase 1.
- **Consequences**: Renderer only accesses verified, schema-validated channels.

## ADR-005: Atomic JSON Persistence Behind `StorageRepository<T>`
- **Context**: MVP requires local JSON persistence with an option to migrate to SQLite later if concurrency/query volume justifies it.
- **Decision**: Define `StorageRepository<T>` in `src/shared/types/settings.ts` and implement `JsonStorageRepository<T>` in `src/main/services/persistence/jsonRepository.ts` using write-to-temp-then-rename plus Zod validation and schema version envelopes.
- **Consequences**: Prevents partial-file corruption on crash and decouples domain services from storage implementation.

## ADR-006: Environment-Aware Content Security Policy via `webRequest`
- **Context**: Vite's React dev plugin injects HMR/preamble scripts over `localhost` and WebSockets during development, which a static strict `<meta>` CSP in `index.html` would break.
- **Decision**: Attach CSP headers dynamically in `src/main/windows/mainWindow.ts` (`installContentSecurityPolicy`)—permissive only for `localhost` HMR in dev, and locked down to `script-src 'self'`, `connect-src 'none'`, `object-src 'none'` in packaged production.
- **Consequences**: Full HMR ergonomics in development with strict production CSP enforcement.

## ADR-007: Why AgentMultiplexer Is Provider-Independent
- **Context**: Users run heterogeneous coding agents—Google Antigravity (`agy`), Gemini CLI, OpenCode (`opencode`), Claude Code, OpenAI Codex CLI, and custom agents—each with different transports (ACP stdio, headless JSON, interactive PTY, SDK), skill systems, and session lifecycles. Coupling AgentMultiplexer to a single CLI's flags or output format would break extensibility and create brittle assumptions whenever a provider lacks a feature.
- **Decision**: Isolate all provider communication behind a capability-declared `AgentAdapter` boundary (`src/main/services/agent/`). The orchestrator, workflow engine, and UI depend only on normalized adapter contracts and explicit `AgentCapabilities` flags rather than Antigravity-specific internals.
- **Consequences**: Unsupported features are represented explicitly per provider instead of simulated; new agents can be added without modifying orchestration logic.

## ADR-008: Separation of Account Profiles, Agent Instances, Processes, Terminals, and Conversations
- **Context**: In real workflows, one provider (e.g., Antigravity or Gemini CLI) may be used with Account A or Account B; one account may run multiple concurrent instances in different worktrees; a process may or may not use a PTY; and a native conversation ID (such as an Antigravity conversation resumed across accounts via `/resume`) is not equivalent to an account ID or terminal tab ID.
- **Decision**: Model **Agent Type**, **Account Profile**, **Agent Instance**, **OS Process**, **Terminal Session**, **Native Conversation**, **Task**, and **Workflow** as distinct entities linked by explicit IDs rather than 1:1 overloaded identifiers.
- **Consequences**: Supports multiple concurrent instances where CLIs permit, preserves independent authentication isolation without global env mutation, and keeps native conversation resumption separate from structured cross-agent handoffs.

## ADR-009: Why the Central Chat Is an Orchestration Interface Rather Than a Merged Provider Conversation
- **Context**: Users interact with AgentMultiplexer through one central natural-language Orchestrator Chat ("Antigravity research X, Gemini implement Y, OpenCode review Z"). Merging all CLI outputs into a single shared provider context would mix incompatible prompt histories, violate provider/account isolation, and leak unrelated context across workers.
- **Decision**: The central Orchestrator Chat is a **control and synthesis layer** owned by AgentMultiplexer. It decomposes requests into a workflow plan, generates scoped instruction packages per task, dispatches them to independent agent instances, transfers explicit artifact/handoff packages between steps, and synthesizes results back to the user—while every agent preserves its own native conversation and process boundary.
- **Consequences**: Full provenance of who did what, clean parallel execution, clean failure checkpoints, and zero conflation between AgentMultiplexer workflow history and provider-native conversations.

## ADR-010: Minimal Phase 1 Branding Migration (`AgentDock` -> `AgentMultiplexer`) Before Phase 2
- **Context**: Phase 1 code was originally scaffolded with `AgentDock` identifiers (`package.json`, `forge.config.ts`, `index.html`, `mainWindow.ts`, `Sidebar.tsx`, `src/preload/index.ts` `window.agentDock`, `src/shared/types/ipc.ts` `AgentDockApi`, `logger.ts` `'agentdock'`). The official product name is **AgentMultiplexer**.
- **Decision**: Performed a scoped branding rename from `AgentDock` to `AgentMultiplexer` (`window.agentMultiplexer`, `AgentMultiplexerApi`, product metadata, window title, logger scope, and sidebar label) at the opening of Phase 2—preserving all Phase 1 security, IPC, and persistence behavior.
- **Consequences**: Consistent product identity across code, packaging, and documentation with minimal diff and re-verified tests.

## ADR-011: Single-Mount Persistent Terminal Workspace Across Views
- **Context**: Phase 3A introduces a `Workspace` view with a collapsible bottom terminal drawer alongside the dedicated `Terminals` view. Mounting `<TerminalWorkspace />` twice would duplicate `xterm.js` instances and conflict with `outputListeners` per `terminalId`.
- **Decision**: Render `<TerminalWorkspace />` once in `App.tsx` and toggle its container between `hidden`, bottom-drawer (`h-64`), and full-height (`flex-1`) states without altering its React tree position.
- **Consequences**: Switching between `Workspace`, `Terminals`, `Overview`, and `Settings` preserves every `xterm.js` scrollback buffer and `node-pty` OS process with zero restarts.

## ADR-012: First-Class Versioned Context Manager & Structured Handoffs
- **Context**: Native CLI conversations cannot have their private internal memory copied across providers (Antigravity, Gemini CLI, OpenCode).
- **Decision**: Maintain a project-scoped, versioned `CentralizedContextManager` and explicit `ContextHandoffPackage` store populated from accessible terminal output, task outcomes, and project files.
- **Consequences**: Enables transparent cross-provider collaboration without fabricating resumed native sessions.

## ADR-013: Non-Destructive Multi-Terminal Layout State
- **Context**: Phase 3B adds grid layouts, panel resizing, minimizing, maximizing, and reordering in `All Terminals`. Unmounting React components on layout changes would destroy `xterm.js` buffers or reset PTYs.
- **Decision**: Keep layout arrangement (`layoutMode`, `panelOrder`, `minimizedIds`, `maximizedId`) in `useTerminalStore` and style/hide `<TerminalViewport />` items under one stable parent container.
- **Consequences**: Minimized terminals keep executing in the background and restore instantaneously with full history.

## ADR-014: Dedicated Platform Compatibility Layer (`src/main/platform/`)
- **Context**: AgentMultiplexer is initially developed on macOS `arm64`, but targets Windows (`x64`/`arm64`) and Linux alongside macOS. Scattering `process.platform` checks, POSIX shell flags (`['-l']`), `/bin/zsh` fallbacks, `/dev/null` diff args, or `/opt/homebrew/` assumptions across services creates brittle platform bugs.
- **Decision**: Introduce `src/main/platform/` (`platformInfo`, `shellDetector`, `executableResolver`, `envHelper`, `pathHelper`, `processLifecycle`) so all OS-specific shell, ConPTY/PTY, executable lookup, environment casing, path normalization, and process-tree termination logic resides in one infrastructure boundary—keeping Orchestrator, Context Manager, Roles, Task Management, and React UI completely OS-agnostic.
- **Consequences**: Minimal targeted refactor of Phase 1–3A platform touchpoints without rewriting working systems, cleanly enabling Windows ConPTY/Git Bash, macOS Zsh/Bash, and Linux shells.
