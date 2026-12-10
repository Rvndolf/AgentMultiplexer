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

## 3. Remaining Scope (Milestone 5)
- **Milestone 5**: IPC handlers, preload bridge, Orchestration Workspace / Plan Review / Coordinator Settings UI, E2E integration tests, and packaging verification.
