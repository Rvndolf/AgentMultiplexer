# Master Engineering Roadmap

**AgentMultiplexer** is built incrementally across eight gated phases, progressing from a hardened desktop shell (Phase 1) and reliable terminal/process infrastructure (Phase 2), through provider-independent agent adapters and account isolation (Phase 3), to the **Central Orchestrator Chat** and collaborative multi-agent workflows (Phase 4), project/worktree isolation (Phase 5), MCP tools (Phase 6), hardening (Phase 7), and release packaging (Phase 8).

---

## 1. Phase Sequence & Dependency Map

```mermaid
flowchart TD
    P1["Phase 1: Desktop Foundation (APPROVED)"] --> P2["Phase 2: Terminal Multiplexer (APPROVED)"]
    P2 --> P3A["Phase 3A: Project Workspace & Explorer (READY FOR REVIEW)"]
    P1 --> P3A
    P3A --> P3["Phase 3B: Agent Adapters, Account Profiles & Conversation Discovery"]
    P2 --> P3
    P2 --> P4
    P3 --> P4["Phase 4: Central Orchestrator Chat, Workflows, Handoffs & Recovery"]
    P3A --> P5
    P4 --> P5["Phase 5: Git Worktrees & Multi-Agent Isolation"]
    P3 --> P6
    P4 --> P6["Phase 6: Tool & MCP Integration"]
    P1 --> P7
    P2 --> P7
    P3 --> P7
    P4 --> P7
    P5 --> P7
    P6 --> P7["Phase 7: Reliability, Security & Observability"]
    P7 --> P8["Phase 8: Packaging & Release"]
```

| Phase | Core Contribution | Depends On |
| --- | --- | --- |
| **Phase 1: Desktop Foundation** | Hardened Electron window, preload `contextBridge`, Zod IPC, atomic JSON persistence, redacted logging, dark-first React shell, Settings. | Phase 0 architecture |
| **Phase 2: Terminal Multiplexer** | Reliable `node-pty` OS processes, `@xterm/xterm` tabs, bidirectional IPC streaming, resizing, exit/crash handling, `before-quit` cleanup. | Phase 1 |
| **Phase 3A: Project Workspace & File Explorer** | Local project selection, lazy `.gitignore`-aware Explorer, read-only `highlight.js` Code Viewer, Git diff viewer, debounced `fs.watch`, terminal-project isolation. | Phases 1, 2 |
| **Phase 3B: Generic Agent Integration, Accounts & Adapters** | Provider-independent `AgentAdapter`, capability matrix, `AccountProfile` isolation, native conversation discovery/resumption (`Antigravity`, `OpenCode`, `Gemini CLI`), ACP/SDK/CLI/PTY transports. | Phases 1, 2, 3A |
| **Phase 4: Central Orchestrator Chat & Workflows** | Primary natural-language Orchestrator Chat, deterministic planner, editable plan preview/approval, scoped instructions, sequential/parallel execution, artifact handoffs, checkpoints, native-resume vs. handoff recovery, Workflow View. | Phases 1, 2, 3 |
| **Phase 5: Project Management & Workspace Isolation** | Multi-repo registration, Git status, project-scoped agents/workflows, optional `git worktree` isolation for concurrent edits, workspace mismatch detection. | Phases 1, 2, 4 |
| **Phase 6: Tool & MCP Integration** | MCP server registry, tool discovery, health checks, Playwright and other tool servers, explicit permission gating. | Phases 3, 4 |
| **Phase 7: Reliability, Security & Observability** | Persistent workflow/checkpoint recovery, process monitoring, log rotation & redaction, security audits (Electron/IPC/credentials), concurrent workflow E2E tests. | Phases 1–6 |
| **Phase 8: Packaging & Release** | Branding/icons, `node-pty` ASAR unpacking, executable discovery across OSes, macOS/Windows/Linux builds, install/release docs. | Phases 1–7 |

---

## 2. Why This Order Is Mandatory

1. **Phase 2 before Phase 3**: Interactive CLIs and process lifecycle management require rock-solid PTY and child-process cleanup first.
2. **Phase 3 before Phase 4**: The Central Orchestrator Chat must not be built as a disconnected chatbot; it relies on real `AgentAdapter` capabilities, `AccountProfile` isolation, and `ConversationManager` APIs.
3. **Phase 5 alongside/after Phase 4**: Parallel agents modifying the same repository require `git worktree` isolation so independent tasks never overwrite each other's changes.

---

## 3. Architectural Risks & Unresolved Decisions

| Risk / Open Question | Impact | Mitigation / Investigation Plan |
| --- | --- | --- |
| **Antigravity cross-account conversation resumption** | User observed `/resume` showing prior conversations after switching accounts; authorization across accounts may differ from local list visibility or across CLI versions (`agy 1.5.25`). | Investigate officially documented vs. experimental behavior in Phase 3; treat authorization failure cleanly and fall back to structured handoff. |
| **Gemini CLI / Claude Code / Codex availability** | Not installed on current local test machine. | Verify official docs and local installs during Phase 3 before marking their adapters `Verified`. |
| **Native skill invocation heterogeneity** | `agy`, `opencode`, `gemini`, and `claude` use different skill/plugin/command conventions. | Discover/invoke native skills only when adapter verifies support; use AgentMultiplexer instruction templates otherwise and label honestly. |
| **`node-pty` Windows & macOS `arm64` native builds** | ABI mismatch or ASAR packaging issues (`pty.node`, `spawn-helper`, ConPTY). | Rebuild via `@electron/rebuild`, externalize in Vite, unpack from ASAR, and test on target OSes before claiming support. |
| **Local persistence scaling (JSON vs. SQLite)** | Large workflow histories, checkpoints, and chat logs could outgrow flat JSON files. | Keep `StorageRepository<T>` abstraction; evaluate SQLite (`better-sqlite3`) in Phase 4/7 only when justified. |
| **Phase 1 `AgentDock` branding residue** | Phase 1 code uses `AgentDock` / `window.agentDock`. | Execute minimal pre-Phase-2 branding rename (ADR-010) once approved. |
