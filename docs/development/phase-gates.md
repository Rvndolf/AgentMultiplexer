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
| Phase 2 | Terminal Multiplexer | `READY FOR REVIEW` | `tsc --noEmit`, 13 unit tests, 2 Electron/PTY integration tests, and `npm run package` with `node-pty` ASAR unpack passed | Interactive 4-terminal manual verification (`npm start`) |
| Phase 3 | Generic Agent Integration & Accounts | `NOT STARTED` | Pending | Phase 2 approval + adapter/account/conversation tests |
| Phase 4 | Central Orchestrator Chat & Workflows | `NOT STARTED` | Pending | Phase 3 approval + sequential/parallel workflow & recovery tests |
| Phase 5 | Project Management & Isolation | `NOT STARTED` | Pending | Phase 4 approval + Git worktree isolation tests |
| Phase 6 | Tool & MCP Integration | `NOT STARTED` | Pending | Phase 5 approval + MCP permission boundary tests |
| Phase 7 | Reliability, Security & Observability | `NOT STARTED` | Pending | Phase 6 approval + full security audit & E2E suite |
| Phase 8 | Packaging & Release | `NOT STARTED` | Pending | Phase 7 approval + packaged artifact verification |

---

## Phase 2 Audit Notes (`READY FOR REVIEW`)
- **Automated Checks Verified**: `npm run typecheck` (0 errors), `npm test` (8/8 test files, 15/15 tests passing including `terminalManager.test.ts`, `terminalIpcValidation.test.ts`, `terminalWorkspace.test.tsx`, `electronSmoke.test.ts`, and real `node-pty` `electronPtySmoke.test.ts`), and `npm run package` (verifying `pty.node` + `spawn-helper` unpacked in `app.asar.unpacked`).
- **Pending Human Sign-off**: Open 4 live terminals in `npm start`, run concurrent commands (e.g., shells / `agy` / `opencode`), switch tabs and sidebar views, verify output preservation, close 1 tab, and approve moving to Phase 3.
