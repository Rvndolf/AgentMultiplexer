# Testing Strategy

**AgentMultiplexer** uses a multi-layer testing strategy covering Electron process isolation, terminal/OS process lifecycle, provider adapters, and sequential/parallel multi-agent orchestration.

---

## 1. Test Pyramid

| Layer | Runner / Environment | Scope |
| --- | --- | --- |
| **Type Safety** | `tsc --noEmit` | Strict TypeScript contracts across Main, Preload, Renderer, and Shared |
| **Unit Tests** | Vitest (`node` & `jsdom`) + React Testing Library | Persistence, Zod IPC validation, log redaction, adapters, planner, state transitions, React UI |
| **Integration Tests** | Vitest spawning real Electron / `node-pty` / temp Git repos | Electron boot + `preferences.json`, real PTY lifecycle, temporary `git worktree` ops |
| **Workflow Tests** | Vitest + mock/test `AgentAdapter` doubles & controlled CLI runs | Sequential, parallel, mixed DAG, failure checkpoints, native resume vs. handoff |
| **End-to-End GUI Tests** | Playwright (`_electron`, Phases 6–7) | Full user journeys in a real Chromium/Electron window |

---

## 2. Sequential & Parallel Multi-Agent Workflow Testing Strategy (Phase 4+)

To verify the Central Orchestrator without flaky LLM dependencies in unit/CI runs while still testing real integrations:

### 2.1 Deterministic Adapter Doubles (Fast CI / Unit Suite)
- Implement an in-memory `MockAgentAdapter` adhering to the `AgentAdapter` interface with configurable latency, output artifacts, skill support flags, failure injection, and `rate_limited` errors.
- **Sequential Workflow Tests (`Research -> Implement -> Review`)**:
  - Verify Task 2 does not start until Task 1 reaches `completed`.
  - Verify Task 2 receives **only** Task 1's scoped `HandoffPackage` + its own role constraints (not the raw broadcast prompt or unrelated tasks).
  - Verify Task 3 receives implementation artifacts cleanly and the final chat synthesis summarizes all three outputs with provenance.
- **Parallel Workflow Tests (`Task A || Task B -> Synthesis Task C`)**:
  - Verify Tasks A and B run concurrently with distinct session/process IDs.
  - Verify Task C remains `waiting` until both A and B complete.
  - Verify concurrent file-modifying tasks require distinct worktrees/isolation paths when Phase 5 is enabled.
- **Failure, Checkpointing & Recovery Tests**:
  - Inject process exit / quota failure mid-workflow.
  - Verify `WorkflowCheckpoint` captures step, logs, branch, and pending actions with zero credentials.
  - Verify automatic account rotation **does not** occur and recovery requires explicit user action (native resume vs. structured handoff).

### 2.2 Live Controlled Integration Tests (Opt-In Local Verification)
- Run controlled `agy` (`1.5.25`) and `opencode` (`v2.4.3`) smoke checks against temporary directories to verify installation detection, process stop (`SIGTERM`), and output streaming.
