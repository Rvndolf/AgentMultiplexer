# Phase 1 Manual Test Checklist

Complete this interactive checklist locally before marking Phase 1 `APPROVED` in [`docs/development/phase-gates.md`](../development/phase-gates.md).

---

## 1. Startup & Window Launch
- [ ] Run `npm start` from the repository root.
- [ ] Confirm the `AgentDock` desktop window opens cleanly with dark background (`#0b0d10`) and no blank screen or console crash.
- [ ] Confirm macOS traffic-light window controls do not overlap the `AgentDock` sidebar brand header.

## 2. Navigation & Shortcuts
- [ ] Click each sidebar item (`Overview`, `Terminals`, `Agents`, `Tasks`, `Projects`, `Settings`) and confirm the top bar title and main pane update immediately.
- [ ] Press `Cmd + 1` through `Cmd + 6` (or `Ctrl + 1` through `Ctrl + 6`) and confirm keyboard navigation switches sections cleanly.
- [ ] On `Overview`, click **Open Terminals** and **Configure Workspace Preferences** and confirm both navigate to the expected views.
- [ ] Confirm `Terminals`, `Agents`, `Tasks`, and `Projects` clearly display scoped placeholders for Phases 2–5.

## 3. Settings & Restart Persistence
- [ ] Navigate to `Settings`.
- [ ] Click **Browse** next to **Default Working Directory**, select a valid directory in the native OS picker, and confirm the input updates.
- [ ] Change **Font Size** (e.g., `14`), toggle **Blink terminal cursor**, and click **Save Preferences**.
- [ ] Confirm `"Preferences saved locally."` appears with no error banner.
- [ ] Quit the application completely (`Cmd + Q`), run `npm start` again, open `Settings`, and confirm your saved directory, font size, and cursor blink state persisted.
- [ ] Navigate to `Overview` and confirm the **Local Environment** panel reflects the updated workspace root and environment metadata.

## 4. IPC Validation & Security Boundary Check
- [ ] Open Electron DevTools (`Cmd + Option + I`) in dev mode.
- [ ] In the DevTools Console, evaluate `typeof window.require` and `typeof window.process` — confirm both are `'undefined'`.
- [ ] Evaluate `Object.keys(window.agentDock)` — confirm only `['app', 'settings']` are exposed.
- [ ] Attempt to save an invalid **Font Size** (e.g., `99`) or submit invalid input if testing IPC directly — confirm the app shows a clean error banner rather than crashing.

## 5. Sign-Off
- **Tester**: ____________________
- **Date**: ____________________
- **Outcome**: `[ ] APPROVED` / `[ ] NEEDS FIXES`
- **Notes**:
