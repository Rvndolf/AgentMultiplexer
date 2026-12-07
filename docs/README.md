# AgentMultiplexer Documentation

**AgentMultiplexer** is a local-first desktop application built with **Electron**, **React**, **TypeScript**, and **Tailwind CSS** to orchestrate multiple independent AI coding agents, terminal sessions, account profiles, repositories, and collaborative multi-agent workflows from one unified interface—centered on a natural-language **Orchestrator Chat**.

> **Current Project State**: **Phases 1, 2, 3A, and 3B** are `APPROVED`, and **Phase 3C (Shutdown Hardening, Codex CLI, Agent Environments, Activity Overlay & Conversational Workspace)** is implemented in **READY FOR REVIEW** status. **Phases 4–8** are **NOT STARTED**.

---

## Documentation Map

### 1. Architecture (`docs/architecture/`)
- [System Overview](architecture/system-overview.md) — Layered architecture (UI, Orchestrator, Adapters, Accounts, Conversations, Terminals, Persistence, Security) and implemented vs. planned boundaries.
- [Application Architecture](architecture/application-architecture.md) — Exact Phase 1 implemented module map, file paths, key classes/functions, and Phase 1->2 minimal branding migration note.
- [IPC Communication](architecture/ipc-communication.md) — Request/response channels, Zod validation pipeline, `IpcResult<T>` envelope, and preload `contextBridge` contract.
- [Security Model](architecture/security-model.md) — Renderer sandboxing, CSP, navigation guards, log redaction, Electron Fuses, account/credential isolation, and orchestrator approval controls.
- [Provider Adapters, Accounts, and Native Conversations](architecture/agent-adapter-and-accounts.md) — `ProviderAdapter` contract, 7-identity data models, account isolation, native conversation discovery/resumption (including Antigravity cross-account `/resume`), and provider capability matrix (`Antigravity`, `Codex CLI`, `OpenCode`).
- [Central Orchestration, Roles, Context Manager, and Handoffs](architecture/orchestrator-architecture.md) — Orchestrator Chat, provider-independent `AgentRole`s, versioned Centralized Context Manager, structured `ContextHandoffPackage`, and sequential/parallel delegation.

### 2. Development & Governance (`docs/development/`)
- [Development Setup](development/development-setup.md) — Toolchain verification (`agy 1.5.25`, `opencode v2.4.3`, Node `v25.2.0`), Windows/macOS cross-platform notes, scripts, and build layout.
- [Master Engineering Roadmap](development/roadmap.md) — Integrated 8-phase roadmap, inter-phase dependency map, and architecture risks / unresolved decisions.
- [Phase Gates](development/phase-gates.md) — Gate statuses (`READY FOR REVIEW` / `NOT STARTED`), acceptance criteria, and sign-off evidence.
- [Development Workflow](development/development-workflow.md) — Mandatory 26 engineering rules and evidence labeling (`Officially documented` vs. `Experimentally verified` vs. `Proposed`).
- [Testing Strategy](development/testing-strategy.md) — Unit, component, Electron integration, sequential/parallel multi-agent workflow testing, and E2E strategy.

### 3. Phase Specifications (`docs/phases/`)
- [Phase 1: Desktop Foundation](phases/phase-1-desktop-foundation.md) *(Implemented — Audit Complete)*
- [Phase 2: Terminal Multiplexer](phases/phase-2-terminal-multiplexer.md) *(Implemented — Approved)*
- [Phase 3A: Project Workspace & File Explorer](phases/phase-3a-project-workspace.md) *(Approved)*
- [Phase 3B: Provider Categorization, Accounts, Multi-Terminal View, Adapters & Conversations](phases/phase-3-agent-integration.md) *(Approved)*
- [Phase 3C: Shutdown Hardening, Codex CLI, Auto-Environments, Activity Overlay & Chatbox](phases/phase-3c-conversational-workspace.md) *(Implemented — Ready for Review)*
- [Phase 4: Central Orchestration, Roles, Context Manager, Handoffs & Delegation](phases/phase-4-task-orchestration.md)
- [Phase 5: Workspace Isolation and Git Worktrees](phases/phase-5-project-management.md)
- [Phase 6: MCP and Tool Integration](phases/phase-6-playwright-mcp.md)
- [Phase 7: Reliability, Recovery, and Security](phases/phase-7-reliability-security.md)
- [Phase 8: Packaging, Release, and Public Presentation](phases/phase-8-packaging-release.md)

### 4. Testing & Audits (`docs/testing/`)
- [Phase 1 Test Report](testing/phase-1-test-report.md) — Executed TypeScript, Vitest unit, Electron boot smoke, and packaging results.
- [Phase 2 Test Report](testing/phase-2-test-report.md) — Phase 2 PTY and multiplexer test results.
- [Phase 3A Test Report](testing/phase-3a-test-report.md) — Phase 3A workspace, explorer, Git diff, and watcher test results.
- [Phase 3B Test Report](testing/phase-3b-test-report.md) — Phase 3B platform layer, provider adapters, accounts/conversations, and multi-terminal UI test results.
- [Phase 3C Test Report](testing/phase-3c-test-report.md) — Phase 3C ShutdownManager, Codex CLI adapter, auto-environments, activity overlay, and conversational workspace test results.
- [Manual Test Checklist](testing/manual-test-checklist.md) — Interactive desktop QA checklist.

### 5. Architectural Decisions (`docs/decisions/`)
- [Decision Log (ADRs)](decisions/README.md) — ADRs 001–010 covering Electron/Vite decisions, provider independence, identity separation, and central orchestrator design.

### Historical Phase 0–1 Reference Documents
- [Master Architecture Summary](ARCHITECTURE.md)
- [Phase Roadmap Summary](ROADMAP.md)
