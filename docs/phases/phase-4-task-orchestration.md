# Phase 4 — Central Orchestration, Roles, Context Manager, Handoffs & Delegation

**Status**: `NOT STARTED` *(Depends on Phase 3B approval)*

---

## 1. Objective
Deliver **AgentMultiplexer's** collaborative multi-agent core: **Orchestrator Chat**, provider-independent **Agent Roles**, the first-class **Centralized Context Manager**, **Structured Context Handoffs**, and dependency-aware **Sequential & Parallel Delegation**.

## 2. Features to Implement
- **4.1 Orchestrator Chat**: Natural-language command interface to plan requests, assign agents by provider/account/role, monitor progress, pause/cancel/reassign tasks, approve sensitive actions, and review handoffs—requiring completion evidence before marking tasks complete.
- **4.2 Agent Roles & Specializations**: Configurable roles (`Builder`, `Researcher`, `Documentation Writer`, `Code Reviewer`, `Tester`, `Debugger`, `Architect`) decoupled from provider adapters.
- **4.3 Centralized Context Manager**: Versioned, project-scoped store maintaining project instructions, objectives, implementation state, ADRs, constraints, active tasks, research findings, modified file refs, outstanding issues, handoffs, and outcomes from accessible sources only.
- **4.4 Structured Context Handoffs**: Explicit `ContextHandoffPackage` records (`sourceAgent`, `destinationAgent`, `projectId`, `taskId`, `taskObjective`, `workCompleted`, `filesChanged`, `importantDecisions`, `researchFindings`, `outstandingIssues`, `instructionsForNextAgent`, `nativeSessionReferences`, `timestamp`) enabling cross-provider chains (e.g., `Antigravity -> Codex CLI -> OpenCode -> Antigravity`).
- **4.5 Sequential & Parallel Delegation**: Dependency-aware execution with conflict prevention and user approval when concurrent tasks may edit overlapping files.

## 3. Acceptance Criteria
1. Multi-agent requests generate editable workflow plans assigning independent provider/account/role workers.
2. Context Manager persists versioned project context without copying private provider memory.
3. Handoffs transfer concise, secret-free context packages across different providers.
4. Sequential, parallel, and mixed workflows execute safely with honest completion/cancellation states.

## 4. Detailed Design Reference
See [Central Orchestration, Roles, Context Manager, and Handoffs](../architecture/orchestrator-architecture.md).
