# Phase 7 — Reliability, Security, and Observability

**Status**: `NOT STARTED` *(Core security & testing practices apply from Phase 1 onward; Phase 7 performs comprehensive hardening and end-to-end verification)*

---

## 1. Objective
Harden **AgentMultiplexer** for reliable daily local operation across concurrent multi-agent workflows, unexpected crashes, restarts, log auditing, and end-to-end security verification.

## 2. Why This Phase Is Necessary
Managing parallel OS processes, multi-account adapters, workflow checkpoints, and repository worktrees creates subtle failure modes (orphaned PIDs, partial state corruption, leaked credentials, stale locks) that must be systematically tested and eliminated before packaging.

## 3. Features to Implement
- Persistent application, workflow, task, and checkpoint state reconciliation on startup (detecting tasks left `running` after an ungraceful crash).
- Process monitoring (`ProcessRegistry` tracking active PTYs, adapters, and MCP child PIDs) and deterministic safe shutdown cleanup.
- Persistent structured logging with file rotation (`src/main/services/logging/`) and verified secret redaction across logs, checkpoints, and handoffs.
- React `ErrorBoundary` isolation per workspace surface.
- Comprehensive security audit of Electron settings, IPC schemas, `execFile`/`pty.spawn` boundaries, and account/credential isolation.
- Full automated unit, integration, concurrent-workflow, failure-recovery, restart, and Playwright `_electron` E2E test suite.

## 4. Technologies Involved
- `vitest`, `@testing-library/react`, `playwright` (`_electron` E2E), `zod`
- Evaluate SQLite (`better-sqlite3`) via `StorageRepository<T>` only if JSON storage hits concurrency/query limits.

## 5. Technical Concepts to Understand
- Crash-consistent state recovery and startup reconciliation.
- Process-tree signal propagation across macOS/Windows/Linux.
- Threat modeling for Electron IPC, preload bridges, and multi-agent artifact handoffs.

## 6. Expected Architecture
- Rotating redacted log sink in `src/main/services/logging/`
- Startup reconciliation pass in `src/main/index.ts` -> `WorkflowService` / `TerminalManager`
- `ErrorBoundary` components in `src/renderer/src/components/`
- Complete `tests/e2e/` Playwright suite

## 7. Files Likely to Change / Be Created
- `src/main/services/logging/*`, `src/main/services/task/*`, `src/main/ipc/*`, `src/main/index.ts`
- `src/renderer/src/components/ErrorBoundary.tsx`, `src/renderer/src/App.tsx`
- `tests/unit/*`, `tests/integration/*`, `tests/e2e/*`

## 8. Implementation Sequence (16 Steps)
1. Audit/harden persistent application state.
2. Harden task and workflow recovery.
3. Implement live process monitoring.
4. Implement crash recovery & startup reconciliation.
5. Harden checkpoint persistence.
6. Implement file-backed structured logging.
7. Verify comprehensive log redaction.
8. Audit Electron security (`webPreferences`, CSP, Fuses, navigation).
9. Audit IPC validation and process spawning (`execFile` / `pty.spawn`).
10. Audit account and credential isolation (no token extraction, no silent rotation).
11. Test conversation recovery.
12. Test native session resumption.
13. Test structured handoffs.
14. Test concurrent sequential/parallel workflows.
15. Test failure recovery & cancellation.
16. Test application restarts and zero-orphan cleanup.

## 9. Testing Requirements
- All Vitest unit, integration, and Playwright `_electron` E2E tests pass with zero skipped assertions.
- Security tests confirm zero secrets in logs/checkpoints/handoffs and complete renderer isolation.

## 10. Acceptance Criteria
- Crash recovery, checkpointing, and startup reconciliation work reliably across restarts.
- Zero orphaned PTY, agent, or MCP child processes on exit.
- Security audit passes with zero credential leaks or unvalidated IPC paths.

## 11. Potential Engineering Challenges
- Ensuring cross-platform process-tree termination works identically on Windows and macOS.
- Simulating mid-workflow crashes deterministically in E2E tests.

## 12. Dependencies on Previous Phases
- **Phases 1–6**: Hardens and validates every subsystem across the complete application.
