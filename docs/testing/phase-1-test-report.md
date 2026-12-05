# Phase 1 Test Report (Audit & Verification)

**Product**: AgentMultiplexer *(Phase 1 source currently carries `AgentDock` branding; see ADR-010)*  
**Phase**: Phase 1 — Desktop Foundation  
**Gate Status**: `READY FOR REVIEW`  
**Audit Date**: 2026-12-05  
**Environment**: macOS `Darwin 25.5.0` (`arm64`), Node `v25.2.0`, npm `11.6.2`, Electron `45.6.1`, Vitest `5.1.2`

---

## 1. Executed Verification Results (Observed)

| Check | Command | Execution Context | Result | Scope |
| --- | --- | --- | --- | --- |
| TypeScript Check | `npm run typecheck` (`tsc --noEmit`) | Sandboxed | **PASSED** (0 errors) | All `src/`, `tests/`, and Vite/Forge/Vitest configs |
| Unit & Component Tests | `npx vitest run tests/unit` | Sandboxed | **PASSED** (3 files, 8/8 tests) | Persistence, Zod IPC validation, log redaction, React navigation & mocked settings save |
| Electron Boot Smoke Test | `npx vitest run tests/integration/electronSmoke.test.ts` | Host (`BypassSandbox: true`) | **PASSED** (1 file, 1/1 test) | Launches real Electron binary on `.vite/build/main.cjs`, verifies IPC registration, boot log, and `preferences.json` persistence |
| Production Package Build | `npm run package` | Host (`BypassSandbox: true`, run after final Phase 1 app edit) | **PASSED** | Built `.vite/build/main.cjs`, `.vite/build/preload.cjs`, `.vite/renderer/main_window/`, packaged `out/AgentDock-darwin-arm64/AgentDock.app` |
| Interactive Manual Desktop Test | `npm start` + manual click-through | Developer Desktop | **Reported Complete by Developer** | Verified navigation, Settings persistence, and local launch; formal checklist in [manual-test-checklist.md](manual-test-checklist.md) |

---

## 2. Detailed Test Breakdown

### 2.1 `tests/unit/ipcValidation.test.ts` (3/3 Passed)
- Rejects unknown fields on `appPreferencesPatchSchema` via `runValidatedIpc`, returning `INVALID_IPC_PAYLOAD`.
- Accepts valid `selectDirectorySchema` payload (`{ defaultPath: '/tmp' }`).
- Confirms `redactSensitiveData()` recursively masks sensitive keys (`apiKey`, `oauthToken`) with `'[REDACTED]'`.

### 2.2 `tests/unit/preferencesService.test.ts` (3/3 Passed)
- Initializes defaults on first load and persists updated settings across a simulated app restart (`PreferencesService.createFromDirectory`).
- Recovers with defaults when `preferences.json` contains malformed JSON.
- Rejects invalid values such as out-of-range `terminal.fontSize`.

### 2.3 `tests/unit/appNavigation.test.tsx` (2/2 Passed, `jsdom` with mocked bridge)
- Renders all 6 navigation sections (`Overview`, `Terminals`, `Agents`, `Tasks`, `Projects`, `Settings`) and verifies switching across views.
- Updates `Antigravity CLI Executable` in Settings, submits via mocked `settings.update`, and displays `"Preferences saved locally."`.

### 2.4 `tests/integration/electronSmoke.test.ts` (1/1 Passed)
- Spawns `node_modules/.bin/electron` against `.vite/build/main.cjs` with an isolated `--user-data-dir`.
- Verifies stdout/stderr includes `"Registered Phase 1 IPC handlers"` and `"AgentDock main process initialized"`.
- Verifies `<userData>/preferences.json` is written with `{ schemaVersion: 1, data: { theme: 'dark', antigravityCliPath: 'agy', ... } }`.

---

## 3. Phase 1 Readiness Audit Findings

1. **Security & Isolation**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, CSP headers, popup denial, navigation guard, and Electron Fuses are all properly configured.
2. **IPC & Persistence**: Strict Zod `.strict()` validation and atomic temp-to-rename JSON persistence work cleanly and keep `StorageRepository<T>` decoupled from `PreferencesService`.
3. **Minimal Branding Migration Required Before Phase 2**: Phase 1 code currently uses `AgentDock` / `window.agentDock` / `AgentDockApi`. Rename to `AgentMultiplexer` / `window.agentMultiplexer` / `AgentMultiplexerApi` as Step 1 of Phase 2 (ADR-010).
4. **Known Non-Blocking Notices**:
   - `vitest.config.ts` emits a Vite CJS-loader warning (non-blocking; renaming to `vitest.config.mts` fixes it).
   - Chromium/Electron binary launch traps inside macOS Seatbelt terminal sandbox (`SIGTRAP`), so `electronSmoke.test.ts` must run on the host rather than inside the restricted sandbox.
