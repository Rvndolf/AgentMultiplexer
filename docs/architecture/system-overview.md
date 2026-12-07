# System Overview

**AgentMultiplexer** is a cross-platform, local-first desktop coordinator for multi-provider AI coding agents, interactive terminals, isolated accounts, native conversations, and local project workspaces across **macOS**, **Windows**, and **Linux**.

---

## 1. Layered System Architecture

```mermaid
flowchart TB
    subgraph Renderer["Renderer Process (Sandboxed Chromium + React — OS-Agnostic)"]
        OrchUI["Orchestrator Chat & Workflow View (Phase 4)"]
        MultiTerm["All Terminals Multi-View + Provider Tabs (Phases 2 & 3B)"]
        WorkspaceUI["Project Workspace & File Explorer (Phase 3A)"]
        AccountsUI["Accounts & Native Conversations UI (Phase 3B)"]
        SettingsUI["Projects & Settings (Phases 1, 3A, 5, 6)"]
    end

    subgraph Preload["Preload Bridge (contextBridge)"]
        Bridge["window.agentMultiplexer"]
    end

    subgraph Main["Main Process (Node.js + Electron)"]
        IPC["Zod IPC Validation (Phase 1)"]
        Orch["Orchestrator & Role Engine (Phase 4 — OS-Agnostic)"]
        CtxMgr["Centralized Context Manager & Handoffs (Phase 4 — OS-Agnostic)"]
        Adapters["ProviderAdapter Registry: Antigravity, Codex CLI, OpenCode (Phase 3B/3C)"]
        AcctMgr["AccountProfile Manager (Phase 3B)"]
        ConvoMgr["ConversationManager (Phase 3B)"]
        TermMgr["TerminalManager (node-pty) (Phase 2)"]
        ProjMgr["ProjectWorkspace, File, Git & Watcher Services (Phase 3A + Phase 5)"]
        McpMgr["MCP Tool Registry & Permissions (Phase 6)"]
        Platform["Platform Compatibility Layer (src/main/platform/ — OS-Specific Adapter)"]
        Persist["StorageRepository (Atomic JSON -> optional SQLite)"]
        Logger["AppLogger (Redacted Structured Logs)"]
    end

    Renderer <--> Bridge <--> IPC
    IPC --> Orch --> CtxMgr
    Orch --> Adapters
    Adapters --> AcctMgr
    Adapters --> ConvoMgr
    Adapters --> TermMgr
    IPC --> TermMgr
    IPC --> ProjMgr
    Adapters --> McpMgr
    TermMgr --> Platform
    Adapters --> Platform
    ProjMgr --> Platform
    AcctMgr --> Persist
    CtxMgr --> Persist
    ProjMgr --> Persist
    Main --> Logger
```

### Cross-Platform Architectural Boundary
- **OS-Agnostic Core**: Orchestrator, Centralized Context Manager, Agent Roles, Task Management, `useTerminalStore`, `useProjectStore`, and all React UI components must contain **zero** OS-specific branches.
- **Dedicated Platform Compatibility Layer (`src/main/platform/`)**: Centralizes OS detection, CPU architecture (`x64`, `arm64`), available/default shell detection (`Zsh`/`Bash` on macOS & Linux; `PowerShell`, `Command Prompt`, and `Git Bash` on Windows), shell args, ConPTY/PTY configuration, executable discovery (`PATH`, `PATHEXT`, platform install dirs), environment variable case normalization (`PATH` vs `Path` on Windows), path confinement/comparison, and process termination semantics.

---

## 2. Terminal Multi-View Architecture (Phase 3B — Sections 3.1 & 3.3)

### Navigation & Provider Categorization
- **Top-level Sidebar**: `Overview`, `Workspace`, `Terminals`, `Agents & Accounts`, `Orchestrator / Tasks` (Phase 4), `Projects`, `Settings`.
- **Provider Sub-Navigation inside Terminals**:
  - `All Terminals` *(multi-panel workspace across all providers)*
  - `Antigravity`
  - `Codex CLI`
  - `OpenCode`

### Multi-Terminal Layout Engine (`All Terminals`)
```ts
export type TerminalLayoutMode =
  | 'single'
  | 'two-column'
  | 'three-column'
  | 'four-grid'
  | 'flexible';

export interface TerminalLayoutState {
  layoutMode: TerminalLayoutMode;
  previousLayoutMode: TerminalLayoutMode;
  panelOrder: string[];
  minimizedIds: string[];
  maximizedId: string | null;
  panelWeights: Record<string, number>;
}
```
- Minimizing, maximizing, reordering panels, or switching layouts preserves `<TerminalViewport />` mounts and `node-pty` processes (macOS/Linux `forkpty` and Windows `ConPTY`).

---

## 3. Current Implemented State vs. Planned Additions

| Subsystem | Current Status | Cross-Platform Readiness Note |
| --- | --- | --- |
| Electron shell, CSP, Fuses, Zod IPC, `AppPreferences`, `AppLogger` | **Implemented (Phase 1)** | Needs extraction of scattered `process.platform` checks into `src/main/platform/` |
| `TerminalManager` (`node-pty`) & `TerminalWorkspace` (`xterm.js`) | **Implemented (Phase 2)** | Needs Windows ConPTY/Git Bash shell specs and removing hardcoded `/bin/zsh` fallback in `TerminalWorkspace.tsx` |
| Project selector, Explorer, Code/Diff Viewer, `fs.watch`, project-bound terminals | **Implemented (Phase 3A)** | Needs `path.relative`/case-insensitive Windows confinement check and cross-platform untracked diff (removing `/dev/null` arg) |
| Platform Compatibility Layer (`src/main/platform/`) | **Proposed (Pre-Phase 3B)** | Unifies OS/arch, shells, executable discovery, env, path normalization, process cleanup |
| Provider categorization, `AccountProfile`, `All Terminals` multi-view, `ProviderAdapter`, `ConversationManager` | **Not Started (Phase 3B)** | Uses `PlatformCompatibility` for cross-platform CLI discovery and auth |
| Orchestrator Chat, Roles, Centralized Context Manager, Handoffs, Delegation | **Not Started (Phase 4)** | Completely OS-agnostic |
| Git worktrees, MCP, Reliability/Security, Multi-OS Packaging | **Not Started (Phases 5–8)** | Native GitHub Actions CI runners for macOS, Windows, and Linux |
