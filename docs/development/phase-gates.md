# Phase Gates

Tracks formal completion gates for **AgentMultiplexer**. Work on a phase must not begin until the previous gate and required validation checks are satisfied and approved by the user.

## Allowed Statuses
`NOT STARTED` | `IN PROGRESS` | `TESTING` | `NEEDS FIXES` | `READY FOR REVIEW` | `APPROVED`

---

## Gate Summary

| Phase | Title | Status | Evidence & Open Gate Requirements |
| --- | --- | --- | --- |
| Phase 1 | Desktop Foundation | `APPROVED` | `tsc --noEmit`, unit tests, `electronSmoke.test.ts`, `npm run package` passed; ADR-010 branding completed |
| Phase 2 | Terminal Multiplexer | `APPROVED` *(Validation Gate Open)* | Multi-tab PTY + `xterm.js` verified (`25/25` suite passes); **Phase 2 Validation Gate** requires verifying 5 logged-in Antigravity accounts launch independently and resume cleanly before/during Phase 3B rollout |
| Phase 3A | Project Workspace & File Explorer | `APPROVED` | `npm run package`, `tsc --noEmit`, and `25/25` Vitest tests verified; cross-platform path/diff hardening completed in Phase 3B |
| Phase 3B | Agent Integration, Account Profiles & Multi-Terminal View | `APPROVED` | Cross-platform layer (`src/main/platform/`), adapters, accounts, multi-terminal layouts, editable file explorer, collapsible sidebar, and provider-aware create action locally verified by user |
| Phase 3C | Shutdown Hardening, Codex Integration, Auto-Environments, Activity Overlay & Chat Workspace | `READY FOR REVIEW` | `npm run package`, `npm run typecheck` (0 errors), and full `npm test` (`24/24` files, `51/51` tests including Electron + `node-pty` smoke tests on macOS host) passed; Phases 1–3C security audit verified. Interactive `npm start` orphan check (`ps`), live `codex` verification after install, and Windows/Linux host runs remain before Phase 4 |
| Phase 3C.1 | Workspace Usability, Provider CLI Terminal Initialization & Codex Status Refinement | `READY FOR REVIEW` | `npm run typecheck` (0 errors), `npm run package` (`3s`), and full `npm test` (`24/24` files, `58/58` tests) passed. Resolved `3C.1-AUD-01` OpenCode initialization regression: decoupled auth from launch eligibility via `ProviderCliLaunchPolicy`, fixed `OpenCodeAdapter` readiness semantics (built-in models, env-var config, probe failures), reused `resolvedProviderInfo` across init, and hardened `wasIntentionallyClosed` on terminal kill. Headless Electron `node-pty` verification confirmed `agy`, `codex`, and `opencode` spawn and exit cleanly on macOS `arm64`. Interactive `npm start` GUI check and Windows/Linux runs remain before Phase 4 |
| Phase 4 | Central Orchestration, Context Manager & Handoffs | `IN PROGRESS (Milestone 3 Complete)` | Feature branch `feat/phase-4-orchestration` (`8862b39` baseline). **Milestone 1** (`60c1be8`, `e16ff01`, `6960c85`, `a3265e1`, `d11616c`) + **Milestone 2** (`b1a2e7c`, `e990a52`, `d74e97f`, `872f601`, hardening `c34207a`) + **Milestone 3** (`8f80a65`, `fa26c5e`, `8e8c444`, `1fc7f17`): `ExecutionManager` headless child-process dispatcher, `Antigravity`/`Codex`/`OpenCode` headless specs & streaming parsers, `AccountManager` isolation guard, `TaskRouter` + `OrchestratorService` integration. Milestones 4–5 await review |
| Phase 5 | Workspace Isolation & Git Worktrees | `NOT STARTED` | Requires Phase 4 approval; worktrees, conflict detection, attribution, user-controlled merge |
| Phase 6 | MCP & Tool Integration | `NOT STARTED` | Requires Phase 5 approval; MCP config, discovery, permission boundaries |
| Phase 7 | Reliability, Recovery & Security | `NOT STARTED` | Requires Phase 6 approval; crash/restart recovery, quota handling without auto-rotation, full security audit |
| Phase 8 | Packaging, Release & Public Presentation | `NOT STARTED` | Requires Phase 7 approval; macOS/Windows builds, icons, clean public repo & docs |

---

## Phase 2 Validation Gate Checklist (Required Before Provider Adapter Rollout)
Because multi-account Antigravity logins exist externally on the user's machine while AgentMultiplexer's account/provider layer is not yet coded, the following must be verified interactively and in Phase 3B Stage 0:
1. Launch multiple Antigravity sessions independently in existing Phase 2 terminals.
2. Confirm each terminal preserves its intended CLI environment and working directory.
3. Confirm account identity can be distinguished across sessions (added as explicit metadata in Phase 3B).
4. Confirm closing one terminal never terminates sibling sessions.
5. Verify native conversation resumption (`/resume`, `-c`, `--conversation`) and cross-account continuation behavior on `agy 1.5.25`, documenting any authorization or version limitations.
