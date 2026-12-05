# AgentDock — Development Roadmap

## Phase 0 — Research and Architecture (Current)
- **Deliverables**: Environment audit, Electron/node-pty/ACP research, directory structure, shared TypeScript contracts (`src/shared/`), architecture & risk specification (`docs/ARCHITECTURE.md`), roadmap (`docs/ROADMAP.md`).
- **Status**: Complete (awaiting user approval before Phase 1).

## Phase 1 — Desktop Foundation
- Initialize Electron Forge (`vite-typescript`) + React + Tailwind CSS + Zustand + Lucide + Vitest.
- Configure hardened `BrowserWindow` (CSP, sandbox, contextIsolation, narrow preload).
- Build dark-first developer shell with 6 navigation sections (`Overview`, `Terminals`, `Agents`, `Tasks`, `Projects`, `Settings`).
- Implement `JsonStorageRepository` for persistent `AppPreferences` and Settings view.
- **Status**: Complete (awaiting user approval before Phase 2).
- **Gate**: App launches locally, navigation works, IPC validated, preferences persist across restarts.

## Phase 2 — Terminal Multiplexer
- Integrate `node-pty` in Main (rebuilt via `@electron/rebuild`) and `@xterm/xterm` + `@xterm/addon-fit` in Renderer.
- Build multi-tab workspace: create, switch without killing background PTYs, rename, clear, resize, working directory picker, process exit/crash handling.
- **Gate**: Run 4+ concurrent terminals with independent commands, switch tabs with zero output/process loss, kill one safely, handle crashes gracefully.

## Phase 3 — Antigravity Integration
- Implement `AgentProvider` abstraction and `AntigravityProvider`.
- Detect `agy` installation & version, launch via ACP (`agy acp` + `@agentclientprotocol/sdk`) or CLI/PTY, stream structured events & errors, stop safely.
- **Gate**: Launch, monitor, and stop Antigravity sessions cleanly while keeping all other terminal/agent sessions alive.

## Phase 4 — Task Management and Orchestration
- Build Task Manager (`backlog`, `queued`, `assigned`, `running`, `waiting`, `completed`, `failed`, `cancelled`), basic capability-aware task router, execution log viewer, and failure recovery prompt generator with mandatory user approval.
- **Gate**: Create/assign/start/cancel tasks, verify state persistence and approval-gated crash recovery.

## Phase 5 — Project and Workspace Management
- Add/remove local project directories, inspect Git branch & working tree status, launch terminals/tasks scoped to a project, and create optional Git worktrees with explicit confirmation.
- **Gate**: Multi-project switching, accurate Git status display, safe confirmation-gated worktree creation.

## Phase 6 — Playwright MCP Integration
- Optional Playwright MCP server config, availability check, status badge, setup guide, and explicit per-task permission gating.
- **Gate**: Core terminals/agents work with MCP disabled; when enabled, status check and explicit permission enforcement pass.

## Phase 7 — Reliability and Security
- Structured redacted logging, React error boundaries, runtime IPC schema validation, graceful shutdown/process cleanup, crash recovery, unit/integration/E2E test suite, security audit.
- **Gate**: All Vitest + Playwright tests pass; zero credential leaks or orphaned processes.

## Phase 8 — Packaging and Release
- Electron Forge makers for macOS (`.dmg`/`.zip` arm64), Windows, and Linux; app icons, versioning, first-run setup, release notes, GitHub release workflow.
- **Gate**: Clean packaged binary launches and passes smoke verification.
