# Phase Gates

This document tracks formal completion gates for **AgentMultiplexer** Phases 1–8. A phase moves to `APPROVED` only after automated checks **and** manual review criteria are satisfied.

## Allowed Gate Statuses
- `NOT STARTED`
- `IN PROGRESS`
- `TESTING`
- `NEEDS FIXES`
- `READY FOR REVIEW`
- `APPROVED`

---

## Gate Summary

| Phase | Name | Status | Verification Summary | Approval Prerequisite |
| --- | --- | --- | --- | --- |
| Phase 1 | Desktop Foundation | `APPROVED` | `tsc --noEmit`, unit tests, `electronSmoke.test.ts`, and `npm run package` passed; ADR-010 branding migration completed | Approved by user |
| Phase 2 | Terminal Multiplexer | `APPROVED` | `tsc --noEmit`, unit/UI tests, `electronPtySmoke.test.ts`, and `npm run package` passed | Approved by user |
| Phase 3A | Project Workspace & File Explorer | `READY FOR REVIEW` | `npm run package`, `tsc --noEmit`, and 13/13 Vitest files (25/25 tests) passed | Interactive review of Explorer, File/Diff Viewer, Watcher, and Terminal drawer; approve Phase 3B start |
| Phase 3B | Generic Agent Integration & Accounts | `NOT STARTED` | Pending | Phase 3A approval + adapter/account/conversation tests |
| Phase 4 | Central Orchestrator Chat & Workflows | `NOT STARTED` | Pending | Phase 3 approval + sequential/parallel workflow & recovery tests |
| Phase 5 | Project Management & Isolation | `NOT STARTED` | Pending | Phase 4 approval + Git worktree isolation tests |
| Phase 6 | Tool & MCP Integration | `NOT STARTED` | Pending | Phase 5 approval + MCP permission boundary tests |
| Phase 7 | Reliability, Security & Observability | `NOT STARTED` | Pending | Phase 6 approval + full security audit & E2E suite |
| Phase 8 | Packaging & Release | `NOT STARTED` | Pending | Phase 7 approval + packaged artifact verification |

---

## Phase 3A Audit Notes (`READY FOR REVIEW`)
- **Automated Checks Verified**: `npm run package` (5s), `npm run typecheck` (0 errors), `npm test` (13/13 test files, 25/25 tests passing including path confinement, `.gitignore`, Git porcelain v2 & diff parsing, debounced watcher, and workspace UI isolation).
- **Pending Human Sign-off**: Open a project in `Workspace` via `npm start`, browse files, open a Git diff, edit a file externally to verify auto-refresh, toggle the docked terminal drawer, and approve starting Phase 3B (Agent Adapters & Account Profiles).
