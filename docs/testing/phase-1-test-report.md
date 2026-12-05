# Phase 1 Test Report

**Phase**: Phase 1 — Desktop Foundation  
**Gate Status**: `READY FOR REVIEW`  
**Audit Date**: 2026-12-05  
**Environment**: macOS `Darwin 25.5.0` (`arm64`), Node `v25.2.0`, npm `11.6.2`, Electron `45.6.1`, Vitest `5.1.2`

---

## 1. Summary of Executed Verification

| Check | Command | Execution Context | Result | Scope |
| --- | --- | --- | --- | --- |
| TypeScript Check | `npm run typecheck` (`tsc --noEmit`) | Sandboxed | **PASSED** (0 errors) | All `src/`, `tests/`, and build configs |
| Unit Tests | `npx vitest run tests/unit` | Sandboxed | **PASSED** (3 files, 8/8 tests) | Persistence, Zod IPC validation, log redaction, React navigation & mocked settings save |
| Electron Boot Smoke Test | `npx vitest run tests/integration/electronSmoke.test.ts` | Host (`BypassSandbox: true`) | **PASSED** (1 file, 1/1 test) | Launches real Electron binary on `.vite/build/main.cjs`, checks boot logs and `preferences.json` creation |
| Production Package Build | `npm run package` | Host (`BypassSandbox: true`, run after final app-code edit) | **PASSED** | Built `.vite/build/main.cjs`, `.vite/build/preload.cjs`, `.vite/renderer/main_window/`, packaged `out/AgentDock-darwin-arm64/AgentDock.app` |
| Interactive Manual GUI QA | `npm start` + manual click-through | Developer Desktop | **PENDING** | See [Manual Test Checklist](manual-test-checklist.md) |

---

## 2. Detailed Automated Test Results

### 2.1 `tests/unit/ipcValidation.test.ts` (3/3 Passed)
- Rejects unknown fields on `appPreferencesPatchSchema` via `runValidatedIpc`, returning `INVALID_IPC_PAYLOAD`.
- Accepts valid `selectDirectorySchema` payload (`{ defaultPath: '/tmp' }`).
- Verifies `redactSensitiveData()` recursively masks keys such as `apiKey` and `oauthToken` as `'[REDACTED]'`.

### 2.2 `tests/unit/preferencesService.test.ts` (3/3 Passed)
- Creates default `AppPreferences` on first load and persists changes across a fresh `PreferencesService` instance (simulating app restart).
- Recovers with defaults when `preferences.json` contains malformed JSON.
- Rejects invalid values such as out-of-range `terminal.fontSize`.

### 2.3 `tests/unit/appNavigation.test.tsx` (2/2 Passed, `jsdom` with mocked `window.agentDock`)
- Renders all 6 primary navigation buttons (`Overview`, `Terminals`, `Agents`, `Tasks`, `Projects`, `Settings`) and verifies switching between `Overview`, `Terminals`, and `Settings`.
- Edits `Antigravity CLI Executable` in `SettingsView`, submits the form, confirms `window.agentDock.settings.update` is called once, and displays `"Preferences saved locally."`.

### 2.4 `tests/integration/electronSmoke.test.ts` (1/1 Passed)
- Spawns `node_modules/.bin/electron` against the built `.vite/build/main.cjs` bundle using an isolated temporary `--user-data-dir`.
- Confirms stdout/stderr emits `"Registered Phase 1 IPC handlers"` and `"AgentDock main process initialized"`.
- Confirms `preferences.json` is written to the `userData` directory with `{ schemaVersion: 1, data: { theme: 'dark', antigravityCliPath: 'agy', ... } }`.

---

## 3. Acceptance Criteria Verification

| Criterion | Verified By | Status |
| --- | --- | --- |
| Application launches locally | `electronSmoke.test.ts` + `npm run package` | Verified (automated boot); interactive visual check in manual checklist |
| Window navigation works | `appNavigation.test.tsx` (`jsdom`) | Verified in React component tests; visual check pending manual checklist |
| Renderer communicates via validated IPC | `ipcValidation.test.ts` + `registerHandlers.ts` | Verified |
| No unrestricted Node.js access in renderer | `mainWindow.ts` (`nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`) + `preload/api.ts` | Verified by code inspection; DevTools verification included in manual checklist |
| Preferences persist after restarting | `preferencesService.test.ts` + `electronSmoke.test.ts` | Verified across separate service instances and real Electron boot |

---

## 4. Known Issues & Limitations

1. **Vitest ESM Config Notice**: Running Vitest emits a non-blocking warning because `vitest.config.ts` uses ESM `import`/`export` syntax while `package.json` omits `"type": "module"`. (Can be silenced cleanly in a future phase by renaming `vitest.config.ts` -> `vitest.config.mts`.)
2. **Terminal Sandbox Constraint for Chromium**: Running `tests/integration/electronSmoke.test.ts` inside a restricted macOS Seatbelt terminal sandbox triggers `SIGTRAP` during Chromium/Electron initialization; running it on the host succeeds in ~1.2s.
3. **No Live DOM E2E Automation Yet**: Automated clicks inside a live Chromium/Electron window await Playwright `_electron` E2E setup in later phases; until then, interactive desktop checks are tracked in [manual-test-checklist.md](manual-test-checklist.md).
