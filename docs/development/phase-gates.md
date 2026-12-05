# Phase Gates

This document tracks formal release gates for Phases 1–8. A phase may only move to `APPROVED` after automated checks **and** human verification evidence are satisfied.

## Allowed Gate Statuses
- `NOT STARTED`
- `IN PROGRESS`
- `TESTING`
- `NEEDS FIXES`
- `READY FOR REVIEW`
- `APPROVED`

---

## Gate Summary Table

| Phase | Title | Status | Automated Checks | Human Sign-off Needed |
| --- | --- | --- | --- | --- |
| Phase 1 | Desktop Foundation | `READY FOR REVIEW` | Typecheck + 8 unit tests + package build + Electron smoke launch passed | Interactive manual GUI checklist (`docs/testing/manual-test-checklist.md`) |
| Phase 2 | Terminal Multiplexer | `NOT STARTED` | Pending | Pending |
| Phase 3 | Agent Integration | `NOT STARTED` | Pending | Pending |
| Phase 4 | Task Orchestration | `NOT STARTED` | Pending | Pending |
| Phase 5 | Project Management | `NOT STARTED` | Pending | Pending |
| Phase 6 | Playwright MCP | `NOT STARTED` | Pending | Pending |
| Phase 7 | Reliability & Security | `NOT STARTED` | Pending | Pending |
| Phase 8 | Packaging & Release | `NOT STARTED` | Pending | Pending |

---

## Phase 1 — Desktop Foundation (`READY FOR REVIEW`)
- **Required functionality**: Electron app launch, 6-section React navigation, TypeScript + Tailwind CSS, narrow preload bridge, Zod-validated IPC, atomic JSON preferences persistence.
- **Testing requirements**:
  - `npm run typecheck` passes (`tsc --noEmit`).
  - Unit tests cover `PreferencesService`, `JsonStorageRepository`, IPC validation, log redaction, and React navigation/settings save flow.
  - Built Electron binary launches locally and writes `preferences.json`.
- **Acceptance criteria**:
  1. Application launches locally.
  2. Window navigation works across all 6 sections.
  3. Renderer communicates with Main via validated IPC.
  4. No unrestricted Node.js access exists in the renderer (`sandbox: true`, `nodeIntegration: false`, `contextIsolation: true`).
  5. Preferences persist after restarting the application.
- **Outstanding issues**:
  - Non-blocking Vitest CJS config warning for `vitest.config.ts`.
  - Live interactive DOM click-through inside Chromium window is not yet automated (Playwright E2E starts in later phases); manual GUI verification is tracked in [manual-test-checklist.md](../testing/manual-test-checklist.md).
- **Evidence needed for approval**:
  - Developer completes [manual-test-checklist.md](../testing/manual-test-checklist.md) (including launching `npm start`, editing & saving Settings, restarting `npm start`, and confirming persistence + DevTools `window.require === undefined`) and marks Phase 1 `APPROVED`.

---

## Phase 2 — Terminal Multiplexer (`NOT STARTED`)
- **Required functionality**: `node-pty` + `@xterm/xterm` + `@xterm/addon-fit`, multi-tab creation/switching/renaming/clearing/resizing/killing, CWD selection, crash & exit handling.
- **Testing requirements**: PTY service unit tests, tab lifecycle tests, live multi-terminal stability verification.
- **Acceptance criteria**: 4+ independent terminals running concurrent commands, zero output/process loss on tab switch, isolated close, graceful crash handling.
- **Evidence needed for approval**: Automated tests + live 4-terminal manual verification.

## Phase 3 — Agent Integration (`NOT STARTED`)
- **Required functionality**: `AgentProvider` interface, `agy` detection + version display, ACP (`agy acp`) and CLI launch/monitor/stop/error reporting, state separation.
- **Evidence needed for approval**: Provider unit tests + live `agy` session launch/stop verification.

## Phase 4 — Task Orchestration (`NOT STARTED`)
- **Required functionality**: Task CRUD, 8 task statuses, capability-based router, execution logs, user-approved recovery prompt on failure.
- **Evidence needed for approval**: Router/recovery unit tests + interrupted task recovery walkthrough.

## Phase 5 — Project Management (`NOT STARTED`)
- **Required functionality**: Add/remove local projects, Git branch/working-tree status, scoped terminal launch, confirmation-gated Git worktrees.
- **Evidence needed for approval**: Git service tests + non-destructive repo verification.

## Phase 6 — Playwright MCP (`NOT STARTED`)
- **Required functionality**: Optional MCP server configuration, availability probe, status UI, setup docs, explicit per-task permission gating.
- **Evidence needed for approval**: Gating tests + verified terminal independence when MCP is disabled.

## Phase 7 — Reliability & Security (`NOT STARTED`)
- **Required functionality**: Structured logs, React error boundaries, runtime IPC/config validation, safe shutdown, unit/integration/E2E suite, security audit.
- **Evidence needed for approval**: Full Vitest + Playwright suite passing + zero leaked secrets or orphaned processes.

## Phase 8 — Packaging & Release (`NOT STARTED`)
- **Required functionality**: macOS/Windows/Linux installers, icons, versioning, release notes, first-run setup, GitHub release configuration.
- **Evidence needed for approval**: Clean packaged artifact smoke launch on target platforms.
