# Phase 7 — Reliability and Security

**Gate Status**: `NOT STARTED`

---

## 1. Objective
Harden AgentDock for daily local production use through structured file-backed logging, React error boundaries, comprehensive runtime input/config validation, safe shutdown & crash recovery, resource cleanup verification, and an automated unit/integration/E2E test suite.

## 2. Why This Phase Is Necessary
Desktop tools that manage long-lived OS processes (`node-pty`, `agy`, `git`) must never leak zombie processes, corrupt local JSON state on unexpected crashes, expose secrets in logs, or leave UI crashes unrecoverable.

## 3. Features to Implement
- Persistent rotating structured application logs (`src/main/services/logging/`) with guaranteed secret scrubbing.
- React error boundaries (`ErrorBoundary`) isolating panel crashes (e.g., terminal pane error doesn't wipe task state).
- Full runtime IPC and configuration schema validation audit across every channel.
- Deterministic safe shutdown (`before-quit`, `SIGINT`/`SIGTERM`, renderer crash recovery) and orphaned-process cleanup.
- Expanded unit, integration, and Playwright `_electron` E2E test suite.
- Formal security review against Electron security checklist.

## 4. Technologies Involved
- `vitest`, `@testing-library/react`, `playwright` (`_electron` E2E launcher), `zod`

## 5. Technical Concepts to Understand
- Process groups, signal propagation, and zombie process prevention.
- React `ErrorBoundary` recovery patterns.
- Electron security threat modeling (XSS -> Preload escalation, IPC spoofing, path traversal, env leakage).
- Crash-safe state snapshots and startup reconciliation (marking stale `running` tasks from a crashed prior instance as interrupted/recoverable).

## 6. Expected Architecture
- Rotating log writer in `src/main/services/logging/`
- Startup state reconciliation in `TaskService` / `AgentSessionManager`
- Global `ErrorBoundary` + per-feature boundaries in `src/renderer/src/components/`
- Automated E2E test suite in `tests/e2e/`

## 7. Files Likely to Change / Be Created
- `src/main/services/logging/*`, `src/main/index.ts`, `src/main/ipc/*`, `src/main/services/task/*`
- `src/renderer/src/components/ErrorBoundary.tsx`, `src/renderer/src/App.tsx`
- `tests/unit/*`, `tests/integration/*`, `tests/e2e/*`

## 8. Implementation Sequence
1. Upgrade `AppLogger` with optional local log file rotation (retaining redaction).
2. Add startup reconciliation for tasks/sessions interrupted by ungraceful process termination.
3. Add React `ErrorBoundary` components with reset/reload actions.
4. Audit every IPC handler, preload method, and Electron `webPreferences` flag.
5. Add Playwright `_electron` E2E tests and run full regression suite.

## 9. Testing Requirements
- Complete unit + integration + Playwright E2E test suite passing without skipped assertions.
- Security tests verifying `nodeIntegration` disabled, invalid IPC payloads rejected, and secret patterns redacted from logs.

## 10. Acceptance Criteria
- Structured logs contain zero credentials/secrets.
- Error boundaries contain UI faults cleanly.
- All PTY and agent child processes terminate on exit without orphans.
- Unit, integration, and E2E tests pass; security review findings resolved.

## 11. Potential Engineering Challenges
- Testing forced crash recovery deterministically in automated CI/local runs.
- Avoiding log file growth during high-throughput terminal sessions.

## 12. Dependencies on Previous Phases
- **Phases 1–6**: Audits and hardens every subsystem introduced across desktop shell, terminals, agents, tasks, projects, and Playwright MCP.
