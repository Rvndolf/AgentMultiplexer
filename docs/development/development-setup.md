# Development Setup

This guide documents the verified local development environment for AgentDock on macOS Apple Silicon (`arm64`).

---

## 1. Verified Prerequisites

| Tool | Verified Local Version | Purpose |
| --- | --- | --- |
| Node.js | `v25.2.0` (`arm64`) | Runs Vite, Electron Forge, TypeScript, and Vitest tooling |
| npm | `11.6.2` | Dependency installation and script execution |
| Git | `2.50.1 (Apple Git-155)` | Version control (used in Phase 5 for repo/worktree status) |
| Xcode Command Line Tools | `/Library/Developer/CommandLineTools` | C++ compiler toolchain (required in Phase 2 for `node-pty`) |
| Python | `3.9.6` | Required by `node-gyp` for native addon builds in Phase 2 |
| Antigravity CLI (`agy`) | `1.5.24` (`/opt/homebrew/bin/agy`, `arm64`) | Target coding agent CLI (integrated in Phase 3) |

---

## 2. Project Scripts (`package.json`)

| Script | Command | Purpose |
| --- | --- | --- |
| `npm start` | `electron-forge start` | Starts Vite dev server + Electron desktop window with hot reload |
| `npm run package` | `electron-forge package` | Builds `.vite/` production bundles and packages `.app` in `out/` |
| `npm run make` | `electron-forge make` | Builds distributable archives/installers (Phase 8 focus) |
| `npm run typecheck` | `tsc --noEmit` | Runs strict TypeScript typechecking across `src/`, `tests/`, and configs |
| `npm test` | `vitest run` | Executes all unit and integration tests |
| `npm run test:watch` | `vitest` | Runs Vitest in interactive watch mode |

---

## 3. Build Output Layout

`@electron-forge/plugin-vite` builds three targets into `.vite/`:
- `.vite/build/main.cjs` (from `src/main/index.ts` via `vite.main.config.ts`)
- `.vite/build/preload.cjs` (from `src/preload/index.ts` via `vite.preload.config.ts`)
- `.vite/renderer/main_window/` (from `index.html` + `src/renderer/src/main.tsx` via `vite.renderer.config.ts`)

---

## 4. Runtime Persistence Location

During Phase 1, application preferences are persisted locally to:
- `<Electron userData>/preferences.json`
  - On macOS, default Electron `userData` during `electron-forge start` is typically `~/Library/Application Support/agentdock/preferences.json` (or `AgentDock` when packaged).
  - Integration smoke tests pass `--user-data-dir=<tempDir>` so test runs never pollute developer preferences.

---

## 5. Known Environment Notes

- **Vitest CJS Config Notice**: Running `vitest` prints a non-blocking Vite notice because `vitest.config.ts` uses ESM syntax while `package.json` does not set `"type": "module"`.
- **macOS Sandbox Note**: Unit tests (`npx vitest run tests/unit`) and `tsc --noEmit` run cleanly inside restricted sandboxes, whereas launching the Chromium/Electron GUI binary (`tests/integration/electronSmoke.test.ts` or `npm start`) requires host macOS window-server/Mach port access.
