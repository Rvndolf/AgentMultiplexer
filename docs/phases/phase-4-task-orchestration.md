# Phase 4 — Central Orchestration, Coordinator & Deterministic Task Execution

**Status**: `IN PROGRESS (Milestones 1–4 Complete on feat/phase-4-orchestration)`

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

- **Milestone 4 (Evaluation, Bounded Revision & Recovery)**:
  - `src/main/services/orchestration/resultEvaluator.ts`: evidence-based `ResultEvaluator` (`TaskOutcomeEvaluator`) combining deterministic execution-integrity checks, structured `AcceptanceCriterion` verification (`file_exists` with `realpath` containment, `file_modified`, `command_executed`, `test_passed`, `output_contains`, `custom`), and optional provider-independent `CoordinatorAgentService` semantic evaluation (coordinator cannot override deterministic failures or failed exits).
  - Bounded revision vs. retry accounting: `WorkflowManager.scheduleTaskRevision()` tracks `revisionCount`/`maxRevisions` independently from `retryCount`/`maxRetries`, archives prior reports/evaluations in `reportHistory`/`evaluationHistory`, preserves write-approval gates across revisions, and `OrchestratorService.classifyExecutionFailure()` ensures permanent capability/auth/approval/security failures are never auto-retried.
  - Dependency recovery: `WorkflowManager.unblockDependencyTasks()` + Step A0 in `OrchestratorService.runSchedulingTick()` transitively unblock `blockedReasonKind: 'dependency'` tasks in topological order once all upstream dependencies reach `'completed'`, while `retryTask()` clears stale failure state and reopens `failed -> running` workflows.
  - Persistence v2 migration & startup reconciliation: `CURRENT_WORKFLOW_SCHEMA_VERSION = 2`, `migrateWorkflowList()` in `orchestrationSchemas.ts`, `JsonStorageRepository` migration hook (rejecting unsupported newer `schemaVersion` values without wiping), and `RecoveryService.reconcileOnStartup()` (`src/main/services/orchestration/recoveryService.ts`) to idempotently reconcile interrupted tasks on restart without assuming old PIDs are alive or auto-approving write tasks.
  - FSM refinements: `VALID_TASK_TRANSITIONS.failed` allows `['ready', 'awaiting_approval', 'cancelled']` and `VALID_WORKFLOW_TRANSITIONS.paused` allows `['running', 'failed', 'cancelled']`.
- **Milestone 4.1 (Independent Audit Hardening)**:
  - `ResultEvaluator`: always evaluates plain-string criteria deterministically before coordinator fallback, never auto-approves on coordinator errors or inconsistent `criteriaResults`, requires passing `testResults` or matching verification commands for test claims, and normalizes absolute `file_modified` paths within real project root containment.
  - Persistence migration safety: `JsonStorageRepository` (`preserveOnError: true`) preserves existing workflow files on parse/migration failure and quarantines individual invalid legacy v1 records rather than wiping valid workflows.
  - Atomic retry & deferred revision safety: `WorkflowManager.retryTaskAtomic()` validates and applies retries under one project lock; `scheduleTaskRevision()` distinguishes `budget_exhausted` from `workflow_not_running` (pause) and `invalid_task_status` (cancel); `resumeWorkflow()` + `resumeRevisionTask()` safely resume paused `revision_required` tasks.
  - Crash-safe recovery: `RecoveryService` separates `reconciled` from `needsResume`, coalesces concurrent `reconcileOnStartup()` calls via single-flight locking, and uses `'unknown'` when `assignedProviderId` is `null`.
  - **Honest verification boundary**: `ExecutionManager` does not fabricate `AgentReport.testResults` from live headless runs; structured `test_passed` criteria require a trustworthy verification runner or structured test-result source.
- **Milestone 4.2 (Cross-Project Persistence & Recovery Hardening)**:
  - **Quarantine isolation**: `JsonStorageRepository` writes quarantined legacy records into `workflows/quarantine/` using collision-resistant filenames (`<file>.v<ver>.quarantine.<ts>.<uuid8>.json`). `WorkflowManager.listAll()` and `resolveProjectIdForWorkflow()` strictly accept only legitimate `<projectId>.json` files, ignoring quarantine, `.tmp`, hidden, and non-JSON files.
  - **Cross-project scan resilience**: `WorkflowManager.listByProject(projectId)` remains strict and throws on corrupt/unmigratable/future-version files, whereas `listAll()`, `listAllWithDiagnostics()`, and `resolveProjectIdForWorkflow()` isolate per-project load failures so healthy projects still load and recover.
  - **Startup recovery diagnostics & reporting**: `RecoveryService.reconcileOnStartup()` populates `StartupRecoverySummary.skippedCorruptFiles` and `warnings` for unreadable project files without leaking secrets or file contents, and marks `resumed: true` only when `resumeRecoveredWorkflow()` returns a `running` workflow.
  - **Evaluation & path containment polish**: `ResultEvaluator` rejects coordinator `approved` verdicts that omit any required `custom` criterion, ensures optional-only `structuredCriteria` never bypass plain-string checks, and resolves deleted/nested nonexistent paths via existing ancestor `fs.realpath()` before checking project-root containment.

## 3. Milestone 5.1 — Main-Process Bootstrap & Lifecycle Integration (`Implemented — Awaiting Independent Audit`)
- **Composition Root (`src/main/bootstrap/createOrchestrationRuntime.ts`)**:
  - Composes all Phase 4 services in deterministic dependency order (`CredentialVaultService`, `CoordinatorUsageService`, `RoleRegistry`, `OrchestrationEventBridge`, `WorkflowManager`, `CoordinatorProviderRegistry` + `AnthropicCoordinator`, `ProjectContextManager`, `CoordinatorAgentService`, `TaskRouter`, `ExecutionManager`, `ResultEvaluator`, `OrchestratorService`, and `RecoveryService`), with optional dependency overrides for testing and idempotent single-flight `initialize()` and `disposeAsync()`.
- **Startup Sequence & Recovery (`src/main/index.ts`)**:
  - Runs `orchestrationRuntime.initialize()` before `createMainWindow()` inside an error-isolated `try/catch` so persisted workflows are reconciled cleanly before UI queries without blocking app launch on unexpected errors.
  - Honors `PreferencesService` `orchestration.autoResumeWorkflows` (default `false`), isolates per-project corruption via `RecoveryService.reconcileOnStartup()`, and never auto-approves write-capable tasks.
- **Graceful Shutdown (`ShutdownManager` + `OrchestratorService.beginShutdown()`)**:
  - Integrated into the single authoritative `ShutdownManager` via `disposeOrchestrationAsync` (after `stopWatchers()` and before `disposeTerminalsAsync()`).
  - `OrchestratorService.beginShutdown()` idempotently stops new scheduling/dispatches, clears timeout timers, and suppresses post-shutdown state mutations so `ExecutionManager.disposeAllAsync()` terminates active headless child processes cleanly while preserving persisted `running` state for `RecoveryService` on next launch. Interactive Developer Terminals (`TerminalManager`) remain completely untouched.
- **Event Bridge (`src/main/services/orchestration/orchestrationEventBridge.ts`)**:
  - Connects `WorkflowManager.onWorkflowUpdated`, `ExecutionManager.onEvent`, `OrchestratorService.onWorkflowSettled`, and startup `StartupRecoverySummary` into throttled (`120ms`) workflow snapshots (with immediate flush on status transitions), batched/capped (`80ms`, max 50 events / 16 KB per task) `OrchestrationExecutionEventBatch` delivery, `scrubSensitiveStrings` redaction, and task-scoped `AgentActivityService` updates (`sourceKey: <projectId>::<providerId>::task::<taskId>`) that do not collide with interactive PTY slots.
- **Manual Workflow Credential Independence (`ResultEvaluator`)**:
  - `ResultEvaluator` skips coordinator semantic evaluation when `workflow.coordinatorProviderId === null`, allowing manual workflows to run and evaluate deterministically without Anthropic credentials while still enforcing required deterministic and custom criteria.
- **Known Limitations (Pending Milestones 5.2–5.6)**:
  - No IPC handlers, preload APIs, or renderer UI are exposed yet (scheduled for Milestones 5.2–5.5).
  - Legacy Phase 1 `TASK_*` IPC constants remain untouched until Milestone 5.2 adds dedicated `COORDINATOR_*` and `ORCHESTRATION_*` namespaces.
  - Live Electron `safeStorage` async encryption runtime behavior will be verified in Milestone 5.6 Electron integration tests.

## 4. Milestone 5.1.1 — Lifecycle, Activity & Security Hardening (`Implemented — Awaiting Independent Audit`)
- **M5.1-01 (Headless Activity Identity & Cleanup)**: `OrchestrationEventBridge.syncActivity()` keys headless task entries by `<projectId>::<providerId>::<workflowId>::<taskId>`, tracks bridge-owned keys per workflow, and removes them cleanly on task completion/failure/cancellation, workflow settlement, and `dispose()` without touching interactive PTY entries.
- **M5.1-02 (Shutdown Grace & Bounded Persistence Drain)**: `OrchestratorService.beginShutdown({ abortControllers: false })` stops new scheduling/dispatch before `ExecutionManager.disposeAllAsync(graceMs)` terminates child processes with the caller's exact `graceMs`. `createOrchestrationRuntime.disposeAsync()` then drains `ExecutionManager.drainPendingPersistence()` and `WorkflowManager.drainPendingWrites()` within a bounded deadline and reports `{ persistenceDrained, timedOut, pendingPersistenceCount }` honestly.
- **M5.1-03 (Runtime Initialization Lifecycle)**: `createOrchestrationRuntime` tracks explicit states (`idle | initializing | ready | disposing | disposed`), clears `initializePromise` on transient `roleRegistry.load()`/`preferencesService.get()` failure so startup can retry, and aborts before `RecoveryService.reconcileOnStartup()` if `disposeAsync()` begins mid-initialization.
- **M5.1-04 (Draft Approval Invariants)**: `WorkflowManager.persistDraftWorkflow()` enforces `approvedAt === null`, `completedAt === null`, `allowWriteActions === false`, every task `status === 'pending'`, and `requiresApproval === true` for write-capable tasks.
- **M5.1-05 (Deep Snapshot Scrubbing)**: `OrchestrationEventBridge` recursively scrubs every string in outbound workflow snapshots (including `reportHistory`, `evaluationHistory`, `criteriaResults[].evidence`, `missingEvidence`, `commandsExecuted`, and `risks`) without mutating persisted records.
- **M5.1-06 (Project Removal Cancellation Races)**: `OrchestratorService.cancelProjectWorkflows()` guards concurrent `startWorkflow()`/`resumeWorkflow()` via `cancellingProjects`, cancels all non-terminal workflows (`draft`, `awaiting_approval`, `running`, `paused`) across two passes without affecting terminal or other projects' workflows, and rethrows on cancellation failure so `PROJECT_REMOVE` does not delete an active project.

## 5. Remaining Scope (Milestones 5.2–5.6)
- **Milestone 5.1.2 (Targeted Audit Hardening)**: Fail-closed `scrubStringsDeep()` in `OrchestrationEventBridge` (truncating depth > 12 to `[TRUNCATED_DEPTH]`, `WeakMap` + active-ancestor `WeakSet` for shared/cyclic references, explicit `Date`/`URL`/`Error`/`Map`/`Set` cloning, `[UNSUPPORTED_OBJECT]` fallback); single-flight `cancelProjectWorkflows()` with pre-mutation cancellation guards and in-memory active run cleanup even when `listByProject()` fails; observable scrubbed warnings and `failedCount` tracking for `ExecutionManager` persistence failures.
- **Milestones 5.2–5.6**: Typed IPC/preload contracts, Coordinator Settings UI, Chatbox workflow creation & approval UX, live execution monitoring & recovery UI, E2E integration hardening, and packaging verification.
