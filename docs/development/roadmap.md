# Development Roadmap

AgentDock is built incrementally across eight gated phases. Each phase must meet its testing and acceptance criteria before work begins on the next.

```mermaid
flowchart LR
    P1["Phase 1: Desktop Foundation (Ready for Review)"] --> P2["Phase 2: Terminal Multiplexer"]
    P2 --> P3["Phase 3: Agent Integration"]
    P3 --> P4["Phase 4: Task Orchestration"]
    P4 --> P5["Phase 5: Project Management"]
    P5 --> P6["Phase 6: Playwright MCP"]
    P6 --> P7["Phase 7: Reliability & Security"]
    P7 --> P8["Phase 8: Packaging & Release"]
```

---

## Phase Contributions

| Phase | Name | Primary Contribution to AgentDock |
| --- | --- | --- |
| **Phase 1** | Desktop Foundation | Establishes the hardened Electron + React + TypeScript + Tailwind shell, validated IPC pipeline, redacted logging, and atomic JSON preferences persistence. |
| **Phase 2** | Terminal Multiplexer | Introduces `node-pty` OS pseudoterminals in Main and `@xterm/xterm` tabs in Renderer so multiple independent shells run concurrently without tab-switch restarts. |
| **Phase 3** | Agent Integration | Adds the `AgentProvider` abstraction and Antigravity CLI (`agy` / `agy acp`) runtime monitoring, separating agent execution state from raw PTY state. |
| **Phase 4** | Task Orchestration | Adds persistent tasks, capability-aware session routing, execution logs, and user-approved crash recovery prompt generation. |
| **Phase 5** | Project Management | Connects multi-repository directories, read-only Git branch/status telemetry, project-scoped launches, and confirmation-gated Git worktrees. |
| **Phase 6** | Playwright MCP | Adds optional Playwright MCP configuration, health checks, and explicit per-task browser automation permissions. |
| **Phase 7** | Reliability & Security | Hardens crash recovery, shutdown cleanup, error boundaries, full IPC/config validation, and automated E2E/unit/security verification. |
| **Phase 8** | Packaging & Release | Produces macOS, Windows, and Linux builds with icons, versioning, first-run experience, release notes, and GitHub release automation. |

---

## Key Architectural Continuity Rules Across Phases

1. **Main owns OS state; Renderer owns UI state**: PTYs (Phase 2), `agy` child processes (Phase 3), and Git operations (Phase 5) always live in `src/main/services/` and communicate through `src/preload/api.ts`.
2. **State machines remain decoupled**: Terminal process status, agent execution state, and task orchestration state stay strictly separated (`src/shared/types/`).
3. **Local-only guarantee**: No phase may introduce a remote backend, PostgreSQL, or cloud database for core operation.
