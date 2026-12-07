# Master Engineering Roadmap

**AgentMultiplexer** is a local-first desktop workspace that acts as the **coordinator** across multiple independent CLI-based AI coding agents (`Google Antigravity`, `OpenAI Codex CLI`, `OpenCode`, and future providers like `Claude Code`), terminals, isolated accounts, native conversations, and project workspaces.

---

## 1. Phase Sequence & Current Status

```mermaid
flowchart TD
    P1["Phase 1: Desktop Foundation (APPROVED)"] --> P2["Phase 2: Terminal Multiplexer (APPROVED; 5-Account Gate Pending)"]
    P2 --> P3A["Phase 3A: Project Workspace & File Explorer (APPROVED)"]
    P3A --> P3B["Phase 3B: Provider Categorization, Accounts, Multi-Terminal View & Adapters (APPROVED)"]
    P3B --> P3C["Phase 3C: Shutdown Hardening, Codex CLI, Auto-Envs, Activity Overlay & Chatbox (READY FOR REVIEW)"]
    P3C --> P4["Phase 4: Central Orchestrator Chat, Roles, Context Manager, Handoffs & Delegation"]
    P4 --> P5["Phase 5: Workspace Isolation & Git Worktrees"]
    P5 --> P6["Phase 6: MCP & Tool Integration"]
    P6 --> P7["Phase 7: Reliability, Recovery, Quota Handling & Security"]
    P7 --> P8["Phase 8: Packaging, Release & Public Presentation"]
```

| Phase | Scope & Contribution | Status |
| --- | --- | --- |
| **Phase 1: Desktop Foundation** | Hardened Electron window, preload `contextBridge`, Zod IPC, atomic JSON persistence, redacted logging, dark-first React shell, Settings. | `APPROVED` *(Implemented)* |
| **Phase 2: Terminal Multiplexer** | Multi-tab `node-pty` + `xterm.js` workspace, process lifecycle, `before-quit` cleanup. *(Note: Multi-account Antigravity CLI validation remains open at the Phase 2->3 validation gate.)* | `APPROVED` *(5-account validation pending)* |
| **Phase 3A: Project Workspace & File Explorer** | Project selector, lazy `.gitignore`-aware File Explorer, read-only `highlight.js` Code Viewer, unified Git Diff Viewer, debounced `fs.watch`, project-bound terminal identity. *(Cross-platform path/diff hardening completed in Phase 3B Platform Layer.)* | `APPROVED` *(Implemented)* |
| **Phase 3B: Agent Integration & Account Management** | **0.** Dedicated `src/main/platform/` Cross-Platform Layer; **3.1** Provider categorization (`All Terminals`, `Antigravity`, `OpenCode`, `Shell`); **3.2** Account Profiles & native auth flows; **3.3** Multi-Terminal `All Terminals` workspace (grid/focus/resize/minimize/restore/reorder); **3.4** `ProviderAdapter` interface + cross-platform CLI discovery; **3.5** Native Conversation tracking & Antigravity cross-account `/resume`; **3.6** Editable Explorer, Collapsible Sidebar & Provider-aware Launch. | `APPROVED` *(Implemented)* |
| **Phase 3C: Pre-Phase 4 Workspace & Lifecycle Redesign** | Centralized async `ShutdownManager` (`before-quit`/`will-quit`/`window-all-closed`/signals), Gemini removal -> `CodexAdapter` (`codex`), per-project `AgentEnvironmentManager`, live `AgentActivityService` + upper-right `AgentActivityOverlay`, primary `ChatWorkspacePanel` (`ChatSessionService`), hidden-by-default Dev Terminals drawer. | `READY FOR REVIEW` *(Implemented)* |
| **Phase 4: Central Orchestration & Collaboration** | **4.1** Orchestrator Chat, **4.2** Provider-independent `AgentRole` specializations, **4.3** Centralized Context Manager (first-class versioned store), **4.4** Structured Context Handoff System, **4.5** Sequential & parallel delegation with conflict protection. | `NOT STARTED` |
| **Phase 5: Workspace Isolation & Git Worktrees** | Git worktree isolation per task/agent, branch & diff attribution across worktrees, conflict detection, user-controlled safe merging. | `NOT STARTED` |
| **Phase 6: MCP & Tool Integration** | Extensible MCP server registry (filesystem, git, Playwright, docs, dev tools), tool discovery, provider compatibility checks, explicit permission gating. | `NOT STARTED` |
| **Phase 7: Reliability, Recovery & Security** | Crash detection & restart reconciliation, session/task/context/handoff persistence, transparent quota/unavailability recovery (no auto-rotation), full security hardening. | `NOT STARTED` |
| **Phase 8: Packaging, Release & Public Presentation** | macOS & Windows builds, branding/icons, onboarding, repo cleanup (zero secrets/internal scratch), public README/Install/User Guide/Providers/Contributing docs, GitHub release. | `NOT STARTED` |

---

## 2. Mandatory Global Architectural Principles

1. **Provider Independence**: Every CLI integrates through `ProviderAdapter`; never hardcode the workspace around Antigravity alone.
2. **Seven Separate Identity Models**: Never combine **Provider**, **Account**, **Terminal**, **Conversation**, **Project**, **Task**, and **Agent Role** into one identifier.
3. **Context Is a First-Class System**: Centralized Context Management and Handoffs have explicit schemas, versioning, and project/task persistence—never ad-hoc prompt strings.
4. **Native Functionality First**: Prefer native session resumption (e.g., `/resume`, `--conversation`, `--session`) where supported; transparently use structured handoffs when unavailable without claiming a new session is a resumed native conversation.
5. **Extensible Design**: Adding a new CLI provider requires only a new `ProviderAdapter`, capability matrix, auth integration, and tests.
6. **User Control & Quota Integrity**: Never extract OAuth tokens, silently rotate accounts to bypass limits, auto-merge Git branches, or run destructive tools without explicit user approval.
