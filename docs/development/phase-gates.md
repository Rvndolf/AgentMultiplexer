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
| Phase 3B | Agent Integration, Account Profiles & Multi-Terminal View | `READY FOR REVIEW` | `tsc --noEmit` (0 errors), `src/main`+`preload`+`renderer` Vite build, and `17/17` Vitest unit files (`42/42` tests) passed; includes `src/main/platform/`, Antigravity/Gemini/OpenCode adapters, editable Workspace Explorer, collapsible Sidebar, resizable Workspace/Terminal split, honest account isolation, and provider-aware terminal creation. Host run of `npm test` (Electron smoke tests) + `npm start` interactive UI verification + Windows/Linux runtime tests remain before Phase 4 approval |
| Phase 4 | Central Orchestration, Context Manager & Handoffs | `NOT STARTED` | Requires Phase 3B approval; sequential & parallel workflows, roles, centralized context store, handoff schema |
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
