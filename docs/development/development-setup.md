# Development Setup

This guide documents the **AgentMultiplexer** local development environment and cross-platform considerations.

---

## 1. Inspected Local Environment (macOS Apple Silicon `arm64`)

| Tool | Verified Local Version | Purpose |
| --- | --- | --- |
| OS | `Darwin 25.5.0` (`arm64`) | Current local verification environment |
| Node.js | `v25.2.0` (`arm64`) | Runs Vite, Electron Forge, TypeScript, and Vitest tooling |
| npm | `11.6.2` | Package manager |
| Git | `2.50.1 (Apple Git-155)` | Version control and Phase 5 `git worktree` support |
| C++ Toolchain | Xcode CLT (`/Library/Developer/CommandLineTools`) + Python `3.9.6` | Required by `node-gyp` for compiling `node-pty` in Phase 2 |
| Antigravity CLI (`agy`) | `1.5.25` (`/opt/homebrew/bin/agy`, `arm64`) | Target agent adapter (Phase 3) |
| OpenCode CLI (`opencode`) | `v2.4.3` (`/opt/homebrew/bin/opencode`) | Target agent adapter (Phase 3) |
| Gemini CLI / Claude Code / Codex | Not installed locally | Planned adapters (must be installed/researched before live testing) |

### Cross-Platform Windows & Linux Compatibility Notes
Although the initial verification environment above is macOS `arm64`, **AgentMultiplexer** targets **macOS**, **Windows**, and **Linux** cleanly via the planned `src/main/platform/` compatibility layer (ADR-014):
- **Shell support**:
  - **macOS**: Zsh, Bash
  - **Windows**: PowerShell (`powershell.exe` / `pwsh.exe`), Command Prompt (`cmd.exe`), and Git Bash (`bash.exe`) when installed
  - **Linux**: Bash, Zsh, and user-configured shells
- **Windows `node-pty` / ConPTY**: Requires Windows Build Tools + Desktop C++ toolchain for `node-pty` native compilation (`conpty.node` / `pty.node`) and `MakerSquirrel` packaging verified on native Windows CI runners.
- **Path & Env Normalization**: Supports Windows drive letters (`C:\...`), spaces in paths, `PATHEXT` executable resolution, and case-insensitive Windows environment keys (`Path` vs `PATH`). Never assume `/Users/` or `/opt/homebrew/` exists.

---

## 2. Project Scripts (`package.json`)

| Script | Command | Purpose |
| --- | --- | --- |
| `npm start` | `electron-forge start` | Starts Vite dev server + Electron desktop window with HMR |
| `npm run package` | `electron-forge package` | Builds `.vite/` production bundles and packages binary in `out/` |
| `npm run make` | `electron-forge make` | Builds distributable installers/archives (Phase 8 focus) |
| `npm run typecheck` | `tsc --noEmit` | Strict TypeScript verification |
| `npm test` | `vitest run` | Runs unit and integration test suites |
| `npm run test:watch` | `vitest` | Interactive test watch mode |

---

## 3. Build Output Layout

`@electron-forge/plugin-vite` builds three targets into `.vite/`:
- `.vite/build/main.cjs` (`src/main/index.ts` via `vite.main.config.ts`)
- `.vite/build/preload.cjs` (`src/preload/index.ts` via `vite.preload.config.ts`)
- `.vite/renderer/main_window/` (`index.html` + `src/renderer/src/main.tsx` via `vite.renderer.config.ts`)
