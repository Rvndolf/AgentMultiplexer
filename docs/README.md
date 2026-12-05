# AgentDock Documentation

AgentDock is a local-first desktop workspace built with **Electron**, **React**, **TypeScript**, and **Tailwind CSS** to manage multiple terminal sessions, local AI coding agents (starting with Antigravity CLI `agy`), tasks, and repositories from a single interface.

> **Current Project State**: **Phase 1 (Desktop Foundation)** is implemented and in **READY FOR REVIEW** status pending manual developer sign-off. **Phases 2–8** are **NOT STARTED**.

---

## Documentation Map

### 1. Architecture (`docs/architecture/`)
- [System Overview](architecture/system-overview.md) — Beginner-friendly explanation of Electron, React, processes, preload, IPC, state, lifecycle, and implemented vs. planned boundaries.
- [Application Architecture](architecture/application-architecture.md) — Detailed walkthrough of every implemented Phase 1 module, file paths, key classes/functions, and component interactions.
- [IPC Communication](architecture/ipc-communication.md) — Request/response channels, Zod validation pipeline, `IpcResult<T>` error envelope, and preload `contextBridge` contract.
- [Security Model](architecture/security-model.md) — Sandboxing, context isolation, Content Security Policy (CSP), navigation blocking, log redaction, and Electron Fuses.

### 2. Development & Governance (`docs/development/`)
- [Development Setup](development/development-setup.md) — Toolchain prerequisites, npm scripts, Vite/Forge build layout, and local verification commands.
- [Development Roadmap](development/roadmap.md) — End-to-end 8-phase build sequence and how each phase contributes to AgentDock.
- [Phase Gates](development/phase-gates.md) — Authoritative gate tracker for Phase 1–8 status, evidence, acceptance criteria, and approval readiness.
- [Development Workflow](development/development-workflow.md) — Phase-by-phase engineering rules, code standards, and change hygiene.
- [Testing Strategy](development/testing-strategy.md) — Unit, React component, Electron integration, and planned E2E testing approach.

### 3. Phase Specifications (`docs/phases/`)
- [Phase 1: Desktop Foundation](phases/phase-1-desktop-foundation.md) *(Implemented — Ready for Review)*
- [Phase 2: Terminal Multiplexer](phases/phase-2-terminal-multiplexer.md) *(Next — Includes Core Concepts Study Guide)*
- [Phase 3: Agent Integration](phases/phase-3-agent-integration.md)
- [Phase 4: Task Orchestration](phases/phase-4-task-orchestration.md)
- [Phase 5: Project Management](phases/phase-5-project-management.md)
- [Phase 6: Playwright MCP](phases/phase-6-playwright-mcp.md)
- [Phase 7: Reliability and Security](phases/phase-7-reliability-security.md)
- [Phase 8: Packaging and Release](phases/phase-8-packaging-release.md)

### 4. Testing & Verification (`docs/testing/`)
- [Phase 1 Test Report](testing/phase-1-test-report.md) — Executed TypeScript, Vitest, packaging, and Electron boot verification results.
- [Manual Test Checklist](testing/manual-test-checklist.md) — Interactive desktop QA checklist for human sign-off before Phase 2.

### 5. Architectural Decisions (`docs/decisions/`)
- [Decision Log (ADRs)](decisions/README.md) — Recorded architectural decisions made during Phases 0–1.

### Legacy Phase 0 Drafts (Preserved)
- [Phase 0 Architecture Proposal](ARCHITECTURE.md)
- [Phase 0 Roadmap Summary](ROADMAP.md)
