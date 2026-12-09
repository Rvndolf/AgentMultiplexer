# Phase 4 — Central Orchestration, Coordinator & Deterministic Task Execution

**Status**: `IN PROGRESS (Milestones 1–2 Complete on feat/phase-4-orchestration)`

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

## 3. Remaining Scope (Milestones 3–5)
- **Milestone 3**: Provider headless execution specs & `ExecutionManager` (managed child processes; interactive Dev Terminals remain user-owned). Integration requirement: wire `AccountManager.list(providerId)` into `OrchestratorService` to populate `accountIdsByProvider` in `TaskRouter.buildCandidatesFromEnvironments(...)`, and apply `AccountManager.buildProcessEnvOverrides(account)` in `ExecutionManager`.
- **Milestone 4**: Evidence-based `ResultEvaluator` & bounded `RecoveryService` (including transitive downstream unblocking when retrying failed tasks, which is intentionally deferred from Milestone 2 `retryTask()`).
- **Milestone 5**: IPC handlers, preload bridge, Orchestration Workspace / Plan Review / Coordinator Settings UI, E2E integration tests, and packaging verification.
