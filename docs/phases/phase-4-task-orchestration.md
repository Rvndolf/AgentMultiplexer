# Phase 4 — Central Orchestration, Coordinator & Deterministic Task Execution

**Status**: `IN PROGRESS (Milestones 1–3 Complete on feat/phase-4-orchestration)`

---

## 1. Objective
Deliver **AgentMultiplexer's** collaborative multi-agent orchestration layer while keeping LLM reasoning strictly separated from deterministic execution control:
- **CoordinatorProvider / CoordinatorAgentService**: Reason about objectives, gather `.gitignore`-filtered secret-free project context, propose structured plans, and evaluate task reports.
- **OrchestratorService / WorkflowManager / RoleRegistry / TaskRouter**: Deterministically validate DAGs, enforce FSM transitions, schedule tasks by priority/topology, enforce approval gates, and limit concurrency (including `maxConcurrentWriteTasks: 1` per project).

## 2. Implemented Foundation (Milestones 1–2)
- **Milestone 1 (Coordinator & Schemas)**:
  - `src/shared/types/coordinator.ts`, `src/shared/types/orchestration.ts`
  - `src/main/services/security/credentialVaultService.ts` (async Electron `safeStorage`, zero plaintext fallback)
  - `src/main/services/coordinator/coordinatorProvider.ts`, `coordinatorProviderRegistry.ts`, `anthropicCoordinator.ts`, `coordinatorUsageService.ts`, `coordinatorAgentService.ts`
  - `src/main/services/orchestration/orchestrationSchemas.ts`, `projectContextManager.ts`
- **Milestone 2 (Deterministic Orchestration Engine)**:
  - `src/main/services/orchestration/roleRegistry.ts` (6 built-in roles + custom role persistence)
  - `src/main/services/orchestration/workflowManager.ts` (per-project serialized JSON persistence with normalized project lock keys and locked reads, atomic lifecycle mutations, workflow/task FSM guards, dependency & per-task write-approval guards)
  - `src/main/services/orchestration/taskRouter.ts` (capability-, auth-, role-preference-, and workload-aware deterministic routing)
  - `src/main/services/orchestration/orchestratorService.ts` (topological scheduling with bounded progress tracking, parallel read-only dispatch up to `maxConcurrency`, hard limit of 1 concurrent write-capable task per project with sibling wakeup on early lock release, failure propagation, race-free cancellation, idempotent start/resume, timeouts, pause/resume, race-free completion/idle waiters, and `WorkflowFinalReport` generation)

- **Milestone 3 (Headless Execution & Account Integration)**:
  - `src/shared/types/execution.ts`, `src/main/platform/envHelper.ts` (`buildHeadlessEnv`), `src/main/services/logging/logger.ts` (expanded secret redaction)
  - `src/main/services/agent/*Adapter.ts`: `buildHeadlessSpec()` for Antigravity (`agy` read-only `--mode plan --sandbox`, write disabled until independently verified), Codex (`codex exec --json` with stdin `-` and `read-only` / `workspace-write --approve-for-me`), and OpenCode (`opencode run --format json --standalone --archived`, XDG isolation, `--auto` strictly gated on write approval + `allowOpenCodeAutoApprove`)
  - `src/main/services/agent/accountManager.ts`: `evaluateHeadlessAccountSelection()` (honors OpenCode `cli-profile-dir` XDG isolation; rejects unverified per-account isolation without silent fallback; allows CLI-managed default when `accountId` is `null`)
  - `src/main/services/orchestration/headlessParsers.ts` & `src/main/services/orchestration/executionManager.ts`: dedicated child-process `TaskDispatcher` with cwd realpath containment, duplicate-run guard, `AbortSignal` `SIGTERM -> SIGKILL` process-tree escalation, bounded streaming & excerpts, and honest `AgentReport` synthesis

## 3. Remaining Scope (Milestones 4–5)
- **Milestone 4**: Evidence-based `ResultEvaluator` & bounded `RecoveryService` (including transitive downstream unblocking when retrying failed tasks, which is intentionally deferred from Milestone 2 `retryTask()`).
- **Milestone 5**: IPC handlers, preload bridge, Orchestration Workspace / Plan Review / Coordinator Settings UI, E2E integration tests, and packaging verification.
