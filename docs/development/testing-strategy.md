# Testing Strategy

AgentDock uses a layered testing pyramid designed around Electron's process boundaries.

---

## 1. Test Layers

| Layer | Runner & Environment | Location | Purpose |
| --- | --- | --- | --- |
| **Type Safety** | `tsc --noEmit` | Repo-wide | Verifies strict contracts across Main, Preload, Renderer, and Shared |
| **Unit Tests (Main/Shared)** | Vitest (`node` env) | `tests/unit/*.test.ts` | Tests persistence, Zod IPC validation, log redaction, and future PTY/agent/task services in isolation |
| **Component Tests (Renderer)** | Vitest (`jsdom` env) + React Testing Library | `tests/unit/*.test.tsx` | Tests React components and Zustand stores against a mocked `window.agentDock` bridge |
| **Integration / Smoke Tests** | Vitest (`node` env) spawning Electron | `tests/integration/*.test.ts` | Verifies the real built Electron app boots, initializes IPC, and writes `preferences.json` |
| **End-to-End GUI Tests** *(Planned Phase 6/7)* | Playwright (`_electron`) | `tests/e2e/` | Automates full user flows inside a live Chromium/Electron window |

---

## 2. Current Phase 1 Coverage

- `tests/unit/preferencesService.test.ts`: Validates default initialization, cross-restart persistence, corrupt JSON recovery, and Zod range rejection.
- `tests/unit/ipcValidation.test.ts`: Validates `runValidatedIpc` error envelopes, `selectDirectorySchema`, and `redactSensitiveData`.
- `tests/unit/appNavigation.test.tsx`: Validates all 6 navigation items, section switching, Settings form binding, and preload bridge save calls.
- `tests/integration/electronSmoke.test.ts`: Spawns real Electron against `.vite/build/main.cjs` with an isolated `--user-data-dir` and verifies boot logs and persisted `preferences.json`.

---

## 3. Rules for Future Phases

- **Phase 2 (Terminals)**: Must test spawning real shells via `node-pty` in Main integration tests, resizing, exiting, and verifying process cleanup on kill/shutdown.
- **Phase 3 (Agents)**: Must unit-test `AntigravityProvider` command construction/ACP message parsing with mocks, plus controlled CLI detection tests.
- **Phase 4 (Tasks)**: Must test state transitions, capability routing, and recovery prompt generation on process failure.
- **Phase 5 (Projects)**: Must test Git status parsing against temporary `git init` repos in `os.tmpdir()`—never mutating real user repos.
- **Phase 6 (Playwright MCP)**: Must verify core terminal/agent functionality works with MCP disabled and that task permissions gate MCP tool usage.
