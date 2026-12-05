# Phase 1 — Desktop Foundation

**Gate Status**: `READY FOR REVIEW` *(Implemented — pending manual checklist sign-off)*

---

## 1. Objective
Establish a secure, local-first Electron + React + TypeScript desktop shell with validated IPC, six-section navigation, and persistent local preferences.

## 2. Why This Phase Is Necessary
Before spawning shells or coding agents, AgentDock must guarantee a strict security boundary between Chromium UI code and Node.js OS privileges, a predictable build pipeline (`Electron Forge` + `Vite`), and reliable local storage.

## 3. Features Implemented
- Electron desktop window with dark-first styling (`#0b0d10`) and macOS `hiddenInset` title bar.
- Context-isolated, sandboxed renderer with dynamic CSP headers and blocked external navigations/popups.
- Narrow preload bridge (`window.agentDock`) exposing `app.getInfo`, `app.selectDirectory`, `settings.get`, and `settings.update`.
- Zod-validated IPC handlers returning `IpcResult<T>` envelopes.
- Atomic JSON preferences persistence (`JsonStorageRepository<AppPreferences>` + `PreferencesService`).
- Structured logger with recursive secret redaction (`AppLogger`).
- 6-section React workspace (`Overview`, `Terminals`, `Agents`, `Tasks`, `Projects`, `Settings`) with keyboard shortcuts (`Cmd/Ctrl + 1–6`) and functional Settings screen.

## 4. Technologies Involved
- `electron` (`45.6.1`), `@electron-forge/cli` (`8.0.1`), `@electron-forge/plugin-vite`, `@electron-forge/plugin-fuses`
- `react` (`19.3.1`), `react-dom`, `typescript` (`^5.8.3`), `tailwindcss` (`4.3.5`), `@tailwindcss/vite`, `lucide-react`, `zustand` (`5.1.0`)
- `zod` (`^4.3.0`)
- `vitest` (`5.1.2`), `@testing-library/react`, `@testing-library/jest-dom`, `jsdom`

## 5. Technical Concepts Covered
- Electron multi-process architecture (Main vs. Preload vs. Renderer).
- `contextBridge` isolation and `ipcMain.handle` / `ipcRenderer.invoke` request-response IPC.
- Runtime schema validation with Zod `.strict()` schemas.
- Atomic filesystem persistence (`write temp -> rename`).
- Content Security Policy (dev HMR vs. locked-down production).

## 6. Implemented Architecture
See [Application Architecture](../architecture/application-architecture.md) and [IPC Communication](../architecture/ipc-communication.md).

## 7. Files Created / Configured in Phase 1
- Build & config: `package.json`, `tsconfig.json`, `forge.config.ts`, `vite.main.config.ts`, `vite.preload.config.ts`, `vite.renderer.config.ts`, `vitest.config.ts`, `index.html`, `.gitignore`
- Main & preload: `src/main/index.ts`, `src/main/windows/mainWindow.ts`, `src/main/ipc/validation.ts`, `src/main/ipc/registerHandlers.ts`, `src/main/services/logging/logger.ts`, `src/main/services/persistence/jsonRepository.ts`, `src/main/services/persistence/preferencesService.ts`, `src/preload/api.ts`, `src/preload/index.ts`
- Renderer: `src/renderer/src/App.tsx`, `main.tsx`, `styles/index.css`, `services/desktopClient.ts`, `stores/useAppStore.ts`, `components/Sidebar.tsx`, `TopBar.tsx`, `PhasePlaceholder.tsx`, `features/dashboard/OverviewView.tsx`, `features/settings/SettingsView.tsx`
- Tests: `tests/setup.ts`, `tests/unit/preferencesService.test.ts`, `tests/unit/ipcValidation.test.ts`, `tests/unit/appNavigation.test.tsx`, `tests/integration/electronSmoke.test.ts`

## 8. Implementation Sequence (Completed)
1. Initialize package scripts and Forge + Vite + Tailwind configs.
2. Implement `AppLogger`, `JsonStorageRepository`, and `PreferencesService`.
3. Implement Zod IPC wrapper and register Phase 1 handlers.
4. Harden `BrowserWindow` + preload `contextBridge`.
5. Build React shell, Zustand store, Overview, Settings, and placeholders.
6. Verify with TypeScript, unit tests, packaging, and Electron boot test.

## 9. Testing Requirements
- `npm run typecheck` passes cleanly.
- Unit tests verify persistence across restarts, corrupt-file fallback, IPC rejection, secret redaction, and UI navigation/settings updates.
- Electron smoke test boots the compiled main bundle and verifies `preferences.json` creation.

## 10. Acceptance Criteria
- Application launches locally.
- Window navigation works across all 6 sections.
- Renderer communicates with Main through validated IPC.
- No unrestricted Node.js access exists in the renderer.
- Preferences persist after restarting the application.

## 11. Engineering Challenges Solved
- **Vite build target filename collision**: Resolved by configuring `vite.main.config.ts` (`main.cjs`) and `vite.preload.config.ts` (`preload.cjs`) explicitly.
- **Dev HMR vs. strict CSP**: Resolved via environment-aware CSP headers in `src/main/windows/mainWindow.ts`.

## 12. Dependencies on Previous Phases
- Depends on **Phase 0** shared contracts (`src/shared/types/`, `src/shared/constants/ipc.ts`) and directory structure.
