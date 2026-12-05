# System Overview

**AgentMultiplexer** is a local-first desktop application built on **Electron** and **React** that unifies multi-terminal execution, provider-independent AI coding agents, isolated account contexts, repository worktrees, and a **Central Orchestrator Chat** that coordinates multi-agent workflows.

---

## 1. Core Architectural Layers

```mermaid
flowchart TB
    subgraph Renderer["Renderer Process (Sandboxed Chromium + React)"]
        Chat["Orchestrator Chat (Phase 4 Primary Surface)"]
        Workflow["Workflow View (Phase 4)"]
        Workspace["Agent & Terminal Workspace (Phases 2–3)"]
        Convos["Agent Conversations (Phase 3)"]
        ProjectsUI["Projects & Settings (Phases 1 & 5)"]
    end

    subgraph Preload["Preload Bridge (contextBridge)"]
        Bridge["Narrow Typed IPC API"]
    end

    subgraph Main["Main Process (Node.js + Electron)"]
        IPC["Zod IPC Validation Layer (Phase 1)"]
        Orch["Orchestrator & Planner (Phase 4)"]
        TaskMgr["Workflow, Task, Checkpoint & Artifact Manager (Phase 4)"]
        Adapter["Provider-Independent AgentAdapter Registry (Phase 3)"]
        Acct["AccountProfile Manager (Phase 3)"]
        ConvoMgr["ConversationManager (Phase 3)"]
        TermMgr["TerminalManager + ProcessRegistry (Phase 2)"]
        ProjMgr["Project & Git Worktree Manager (Phase 5)"]
        McpMgr["MCP Client / Permission Manager (Phase 6)"]
        Persist["StorageRepository (Atomic JSON -> optional SQLite) (Phase 1)"]
        Logger["AppLogger with Secret Redaction (Phase 1)"]
    end

    Renderer <--> Bridge <--> IPC
    IPC --> Orch --> TaskMgr
    Orch --> Adapter
    Adapter --> Acct
    Adapter --> ConvoMgr
    Adapter --> TermMgr
    TaskMgr --> ProjMgr
    Adapter --> McpMgr
    TaskMgr --> Persist
    IPC --> Persist
    Main --> Logger
```

### Separation of Responsibilities (Target Architecture)
- **Orchestrator (Phase 4)**: Interprets natural-language requests, decomposes goals into dependent/parallel tasks, generates plan previews, assigns eligible agent instances, prepares scoped prompts, coordinates handoffs, and synthesizes final results.
- **Workflow / Task Manager (Phase 4)**: Owns workflow graphs, 8-state task lifecycles, checkpoints, and approval gates.
- **Agent Adapter (Phase 3)**: Communicates with individual providers (`Antigravity`, `OpenCode`, `Gemini CLI`, `Claude Code`, `Codex`, custom CLIs) via ACP, official SDKs, headless CLI, or PTY—normalizing events without erasing provider capabilities.
- **Account Manager (Phase 3)**: Tracks explicit `AccountProfile` contexts and per-process environment/profile isolation without reading or rotating private tokens.
- **Conversation Manager (Phase 3)**: Tracks provider-native conversation IDs and native discovery/resumption separately from AgentMultiplexer workflow history.
- **Terminal & Process Manager (Phase 2)**: Manages `node-pty` pseudoterminals, OS process PIDs, resizing, streams, and deterministic shutdown cleanup.
- **Artifact Manager (Phase 4)**: Stores and transfers scoped task outputs, modified file summaries, and handoff packages between dependent steps.
- **Renderer (Phase 1+)**: Pure React + Zustand presentation layer; **never** spawns OS processes or accesses Node.js APIs directly.

---

## 2. How Phase 1 Currently Works (Implemented Truth)

In the current repository, **only Phase 1** is implemented:
1. `src/main/index.ts` boots Electron (`app.whenReady()`), initializes `PreferencesService` over `JsonStorageRepository<AppPreferences>` (`<userData>/preferences.json`), registers four Zod-validated IPC handlers, and creates a hardened `BrowserWindow` (`src/main/windows/mainWindow.ts`).
2. `src/preload/index.ts` exposes a narrow `contextBridge` API (`src/preload/api.ts`) containing only `app` (`getInfo`, `selectDirectory`) and `settings` (`get`, `update`).
3. `src/renderer/src/App.tsx` renders a 6-section React workspace (`Overview`, `Terminals`, `Agents`, `Tasks`, `Projects`, `Settings`) backed by Zustand (`useAppStore.ts`). `Overview` and `Settings` are functional; `Terminals`, `Agents`, `Tasks`, and `Projects` render scoped `PhasePlaceholder` views.

---

## 3. Implemented vs. Planned Status Matrix

| Layer / Capability | Status | Phase |
| --- | --- | --- |
| Electron shell, `BrowserWindow` isolation, CSP, Fuses | **Implemented** *(minimal `AgentDock` -> `AgentMultiplexer` rename proposed)* | Phase 1 |
| Zod IPC validation & `IpcResult<T>` envelope | **Implemented** | Phase 1 |
| Atomic JSON preferences & redacted `AppLogger` | **Implemented** | Phase 1 |
| Multi-tab `node-pty` + `xterm.js` Terminal Multiplexer | **Not Started** | Phase 2 |
| `AgentAdapter` registry (`Antigravity`, `OpenCode`, `Gemini CLI`, etc.) | **Not Started** | Phase 3 |
| Account Profiles & Native Conversation Discovery/Resumption | **Not Started** | Phase 3 |
| Central Orchestrator Chat, Workflow View, Plan Preview, Handoffs, Checkpoints | **Not Started** | Phase 4 |
| Multi-Repo Project Management & Git Worktree Isolation | **Not Started** | Phase 5 |
| MCP Tool Configuration & Permission Gating | **Not Started** | Phase 6 |
| Crash Reconciliation, Log Rotation, Security Audit, E2E Suite | **Not Started** | Phase 7 |
| Multi-Platform Packaging, Icons, Executable Discovery, Release Notes | **Not Started** | Phase 8 |
