# AgentMultiplexer — Engineering Roadmap Summary

> Authoritative phase specifications live in [`docs/phases/`](phases/) and governance gates in [`docs/development/phase-gates.md`](development/phase-gates.md).

- **Phase 1 — Desktop Foundation**: `APPROVED` *(Hardened Electron + React + TypeScript + Vite + Tailwind + Zustand + Zod IPC)*
- **Phase 2 — Terminal Multiplexer**: `APPROVED` *(Multi-tab `node-pty` + `xterm.js`; 5-account Antigravity CLI validation gated before provider adapter rollout)*
- **Phase 3A — Project Workspace & File Explorer**: `APPROVED` *(Project selector, lazy `.gitignore` Explorer, syntax/diff viewer, `fs.watch`, project-bound terminals)*
- **Phase 3B — Provider Categorization, Accounts, Multi-Terminal View, Adapters & Conversations**: `APPROVED` *(Dedicated `src/main/platform/` layer, `Antigravity`/`OpenCode` adapters, independent `AccountManager` & `ConversationManager`, non-destructive multi-panel terminal layouts, editable explorer, collapsible sidebar)*
- **Phase 3C — Shutdown Hardening, Codex CLI, Agent Environments, Activity Overlay & Chatbox**: `READY FOR REVIEW` *(Centralized `ShutdownManager`, async PTY tree cleanup, Gemini removal -> `CodexAdapter`, `AgentEnvironmentManager`, `AgentActivityService` + `AgentActivityOverlay`, `ChatSessionService` + `ChatWorkspacePanel`)*
- **Phase 4 — Central Orchestration, Roles, Context Manager, Handoffs & Delegation**: `NOT STARTED` *(Next after Phase 3C)*
- **Phase 5 — Workspace Isolation & Git Worktrees**: `NOT STARTED`
- **Phase 6 — MCP & Tool Integration**: `NOT STARTED`
- **Phase 7 — Reliability, Recovery, Quota Handling & Security**: `NOT STARTED`
- **Phase 8 — Packaging, Release & Public Presentation**: `NOT STARTED`
