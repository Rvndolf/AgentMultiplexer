# Phase 1 Manual Test Checklist

Checklist for verifying the Phase 1 Desktop Foundation of **AgentMultiplexer** *(note: Phase 1 code currently displays `AgentDock` until the minimal pre-Phase-2 branding migration in ADR-010 is applied)*.

---

## 1. Startup & Window Launch
- [ ] Run `npm start` from the repository root.
- [ ] Confirm the desktop window opens cleanly with dark background (`#0b0d10`) and no blank screen or console errors.
- [ ] Confirm macOS traffic-light window controls do not overlap the sidebar brand header.

## 2. Navigation & Shortcuts
- [ ] Click each sidebar item (`Overview`, `Terminals`, `Agents`, `Tasks`, `Projects`, `Settings`) and confirm the top bar title and main pane update immediately.
- [ ] Press `Cmd + 1` through `Cmd + 6` (or `Ctrl + 1` through `Ctrl + 6`) and confirm keyboard navigation switches sections cleanly.
- [ ] On `Overview`, click **Open Terminals** and **Configure Workspace Preferences** and confirm both navigate to the expected views.
- [ ] Confirm `Terminals`, `Agents`, `Tasks`, and `Projects` display scoped placeholders for Phases 2–5.

## 3. Settings & Restart Persistence
- [ ] Navigate to `Settings`.
- [ ] Click **Browse** next to **Default Working Directory**, pick a valid directory in the native OS dialog, and confirm the input updates.
- [ ] Change **Font Size** (e.g., `14`), toggle **Blink terminal cursor**, and click **Save Preferences**.
- [ ] Confirm `"Preferences saved locally."` appears with no error banner.
- [ ] Quit the application completely (`Cmd + Q` / close window), run `npm start` again, open `Settings`, and confirm saved values persisted.

## 4. IPC Validation & Security Boundary Check
- [ ] Open Electron DevTools (`Cmd + Option + I` / `Ctrl + Shift + I`) in dev mode.
- [ ] In Console, evaluate `typeof window.require` and `typeof window.process` — confirm both are `'undefined'`.
- [ ] Evaluate `Object.keys(window.agentDock)` (or `window.agentMultiplexer` after ADR-010 migration) — confirm only `['app', 'settings']` are exposed.
- [ ] Attempt to save an out-of-range **Font Size** (e.g., `99`) — confirm a clean error banner appears rather than a crash.

## 5. Sign-Off
- **Tester**: ____________________
- **Date**: ____________________
- **Outcome**: `[ ] APPROVED` / `[ ] NEEDS FIXES`
- **Notes**:
