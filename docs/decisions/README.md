# Architectural Decision Records (ADRs)

This directory records key engineering decisions made during AgentDock development so future contributors understand *why* the codebase is structured the way it is.

---

## Index

| ID | Title | Phase | Status |
| --- | --- | --- | --- |
| ADR-001 | Local-First Electron + Vite + React Architecture | Phase 0 | Accepted |
| ADR-002 | Explicit `main.cjs` and `preload.cjs` Vite Output Naming | Phase 1 | Accepted |
| ADR-003 | Strict Three-Way State Separation (Terminal vs. Agent vs. Task) | Phase 0 | Accepted |
| ADR-004 | Narrow Phase-Scoped Preload Bridge (`window.agentDock`) | Phase 1 | Accepted |
| ADR-005 | Atomic JSON Persistence Behind `StorageRepository<T>` | Phase 1 | Accepted |
| ADR-006 | Environment-Aware Content Security Policy via `webRequest` | Phase 1 | Accepted |

---

## ADR-001: Local-First Electron + Vite + React Architecture
- **Context**: AgentDock must manage OS pseudoterminals (`node-pty`), local CLI processes (`agy`), and local Git repos without a remote backend or cloud database.
- **Decision**: Use Electron Forge (`@electron-forge/plugin-vite`) with TypeScript, React 19, Tailwind CSS v4, and Zustand.
- **Consequences**: Fast HMR in development, isolated Node.js main process for OS work, and clean upgrade path to native macOS/Windows/Linux packaging.

## ADR-002: Explicit `main.cjs` and `preload.cjs` Vite Output Naming
- **Context**: `@electron-forge/plugin-vite` defaults to naming build entries `[name].cjs` from the source filename. Because both `src/main/index.ts` and `src/preload/index.ts` are named `index.ts`, default settings caused both targets to overwrite `.vite/build/index.cjs`, failing `electron-forge package`.
- **Decision**: Override `build.lib.fileName` in `vite.main.config.ts` to emit `main.cjs` and `entryFileNames` in `vite.preload.config.ts` to emit `preload.cjs`, pointing `package.json` `"main"` to `.vite/build/main.cjs` and `mainWindow.ts` `preload` to `preload.cjs`.
- **Consequences**: Preserves modular `src/main/index.ts` and `src/preload/index.ts` source paths with zero output collision.

## ADR-003: Strict Three-Way State Separation
- **Context**: A terminal PTY exiting does not mean the user's task is solved, and an agent pausing for permission is not an OS crash.
- **Decision**: Separate `TerminalProcessStatus`, `AgentExecutionState`, and `TaskStatus` in `src/shared/types/`.
- **Consequences**: Prevents terminal lifecycle events from corrupting task recovery state in Phases 2–4.

## ADR-004: Narrow Phase-Scoped Preload Bridge
- **Context**: Exposing `ipcRenderer` directly or stubbing unimplemented IPC channels creates security and maintenance risks.
- **Decision**: Mark future namespaces (`terminals?`, `agents?`, `tasks?`, `projects?`, `mcp?`) optional in `AgentDockApi` (`src/shared/types/ipc.ts`) and expose only implemented `app` and `settings` methods in `src/preload/api.ts` during Phase 1.
- **Consequences**: Renderer only accesses verified, schema-validated channels.

## ADR-005: Atomic JSON Persistence Behind `StorageRepository<T>`
- **Context**: MVP requires local JSON persistence with an option to migrate to SQLite later.
- **Decision**: Define `StorageRepository<T>` in `src/shared/types/settings.ts` and implement `JsonStorageRepository<T>` in `src/main/services/persistence/jsonRepository.ts` using write-to-temp-then-rename plus Zod validation and schema version envelopes.
- **Consequences**: Prevents partial-file corruption on crash and decouples `PreferencesService` from the storage engine.

## ADR-006: Environment-Aware Content Security Policy via `webRequest`
- **Context**: Vite's React dev plugin injects HMR/preamble scripts over `localhost` and WebSockets during development, which a static strict `<meta>` CSP in `index.html` would break.
- **Decision**: Attach CSP headers dynamically in `src/main/windows/mainWindow.ts` (`installContentSecurityPolicy`)—permissive only for `localhost` HMR in dev, and locked down to `script-src 'self'`, `connect-src 'none'`, `object-src 'none'` in packaged production.
- **Consequences**: Full HMR ergonomics in development with strict production CSP enforcement.
