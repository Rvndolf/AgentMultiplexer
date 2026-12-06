# AgentMultiplexer Documentation

**AgentMultiplexer** is a local-first desktop application built with **Electron**, **React**, **TypeScript**, and **Tailwind CSS** to orchestrate multiple independent AI coding agents, terminal sessions, account profiles, repositories, and collaborative multi-agent workflows from one unified interface—centered on a natural-language **Orchestrator Chat**.

> **Current Project State**: **Phase 1** and **Phase 2** are `APPROVED`, and **Phase 3A (Project Workspace & File Explorer)** is implemented in **READY FOR REVIEW** status. **Phase 3B** and **Phases 4–8** are **NOT STARTED**.

---

## Documentation Map

### 1. Architecture (`docs/architecture/`)
- [System Overview](architecture/system-overview.md) — Layered architecture (UI, Orchestrator, Adapters, Accounts, Conversations, Terminals, Persistence, Security) and implemented vs. planned boundaries.
- [Application Architecture](architecture/application-architecture.md) — Exact Phase 1 implemented module map, file paths, key classes/functions, and Phase 1->2 minimal branding migration note.
- [IPC Communication](architecture/ipc-communication.md) — Request/response channels, Zod validation pipeline, `IpcResult<T>` envelope, and preload `contextBridge` contract.
- [Security Model](architecture/security-model.md) — Renderer sandboxing, CSP, navigation guards, log redaction, Electron Fuses, account/credential isolation, and orchestrator approval controls.
- [Agent Adapter, Account, and Conversation Architecture](architecture/agent-adapter-and-accounts.md) — Provider-independent `AgentAdapter` proposal, capability model, account profile isolation, native conversation discovery & resumption (including Antigravity cross-account research, Gemini CLI, and OpenCode).
- [Central Orchestrator Chat & Workflow Architecture](architecture/orchestrator-architecture.md) — Orchestrator Chat UX, workflow/task state transitions, deterministic planning & assignment, scoped instructions & artifact handoffs, skill/template compatibility, and 4-surface UI navigation proposal.

### 2. Development & Governance (`docs/development/`)
- [Development Setup](development/development-setup.md) — Toolchain verification (`agy 1.5.25`, `opencode v2.4.3`, Node `v25.2.0`), Windows/macOS cross-platform notes, scripts, and build layout.
- [Master Engineering Roadmap](development/roadmap.md) — Integrated 8-phase roadmap, inter-phase dependency map, and architecture risks / unresolved decisions.
- [Phase Gates](development/phase-gates.md) — Gate statuses (`READY FOR REVIEW` / `NOT STARTED`), acceptance criteria, and sign-off evidence.
- [Development Workflow](development/development-workflow.md) — Mandatory 26 engineering rules and evidence labeling (`Officially documented` vs. `Experimentally verified` vs. `Proposed`).
- [Testing Strategy](development/testing-strategy.md) — Unit, component, Electron integration, sequential/parallel multi-agent workflow testing, and E2E strategy.

### 3. Phase Specifications (`docs/phases/`)
- [Phase 1: Desktop Foundation](phases/phase-1-desktop-foundation.md) *(Implemented — Audit Complete)*
- [Phase 2: Terminal Multiplexer](phases/phase-2-terminal-multiplexer.md) *(Implemented — Approved)*
- [Phase 3A: Project Workspace & File Explorer](phases/phase-3a-project-workspace.md) *(Implemented — Ready for Review)*
- [Phase 3B: Generic Agent Integration, Account Management, and Adapter Architecture](phases/phase-3-agent-integration.md) *(Next)*
- [Phase 4: Central Orchestrator Chat, Task Orchestration, and Agent Collaboration](phases/phase-4-task-orchestration.md)
- [Phase 5: Project Management and Workspace Isolation](phases/phase-5-project-management.md)
- [Phase 6: Tool and MCP Integration](phases/phase-6-playwright-mcp.md)
- [Phase 7: Reliability, Security, and Observability](phases/phase-7-reliability-security.md)
- [Phase 8: Packaging and Release](phases/phase-8-packaging-release.md)

### 4. Testing & Audits (`docs/testing/`)
- [Phase 1 Test Report](testing/phase-1-test-report.md) — Executed TypeScript, Vitest unit, Electron boot smoke, and packaging results.
- [Phase 2 Test Report](testing/phase-2-test-report.md) — Phase 2 PTY and multiplexer test results.
- [Phase 3A Test Report](testing/phase-3a-test-report.md) — Phase 3A workspace, explorer, Git diff, and watcher test results.
- [Manual Test Checklist](testing/manual-test-checklist.md) — Interactive desktop QA checklist.

### 5. Architectural Decisions (`docs/decisions/`)
- [Decision Log (ADRs)](decisions/README.md) — ADRs 001–010 covering Electron/Vite decisions, provider independence, identity separation, and central orchestrator design.

### Historical Phase 0–1 Reference Documents
- [Master Architecture Summary](ARCHITECTURE.md)
- [Phase Roadmap Summary](ROADMAP.md)
