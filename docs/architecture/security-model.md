# Security Model

**AgentMultiplexer** coordinates local terminals, AI coding agents, multiple account contexts, repositories, and MCP tools. Every layer enforces least privilege, explicit user control, and secret isolation.

---

## 1. Electron Process & Renderer Isolation (Implemented in Phase 1)

`createMainWindow()` (`src/main/windows/mainWindow.ts`) enforces:
- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- `webSecurity: true`
- `allowRunningInsecureContent: false`
- Narrow `contextBridge` API (`src/preload/index.ts`, `src/preload/api.ts`) exposing zero Node.js primitives.
- Navigation & popup blocking (`setWindowOpenHandler(() => ({ action: 'deny' }))`, `will-navigate` guard).
- Environment-aware Content Security Policy (locked to `script-src 'self'`, `connect-src 'none'`, `object-src 'none'` in production).
- Electron Fuses in `forge.config.ts` (`RunAsNode: false`, `EnableCookieEncryption: true`, `EnableNodeOptionsEnvironmentVariable: false`, `EnableNodeCliInspectArguments: false`, `EnableEmbeddedAsarIntegrityValidation: true`, `OnlyLoadAppFromAsar: true`).

---

## 2. IPC, Cross-Platform Path Confinement & Process Spawning Controls

- All IPC arguments are validated with `.strict()` Zod schemas in Main (`src/main/ipc/validation.ts`).
- **Main owns all process spawning**: Renderer never spawns shells, CLIs, or Git processes directly.
- Avoid shell string interpolation (`exec`); use parameterized `pty.spawn(shell, args, ...)` and `execFile(binary, args, ...)` so untrusted prompts, spaces in Windows/macOS folder names, or branch names cannot trigger shell injection.
- **Cross-Platform Path Confinement (`src/main/platform/pathHelper.ts` + `ProjectFileService`)**:
  - Rejects absolute paths (POSIX `/...`, Windows `C:\...`, UNC `\\...`) and null bytes inside workspace relative-path IPCs.
  - Canonicalizes via `fs.realpath()` and verifies confinement using `path.relative(realRoot, realTarget)` (with case-insensitive root matching on `win32`) so drive roots (`C:\`), Windows casing, and symlink escapes outside the project are reliably blocked.

---

## 3. Account & Credential Isolation Rules (Phases 3–7)

1. **No Token Extraction**: Never read, decrypt, copy, or manipulate undocumented CLI OAuth databases or credential caches.
2. **No Global Env Mutation**: Never mutate global `process.env` to switch accounts; pass isolated environment/profile directories per spawned child process where the CLI officially supports it.
3. **OS Credential Storage Only If Needed**: If AgentMultiplexer ever stores an explicit API key entered by the user, use OS-backed secure storage (`safeStorage` / OS keychain), never plaintext JSON or renderer storage.
4. **No Automated Quota Bypass**: Never auto-rotate accounts to circumvent usage limits or rate limits. Account switching during recovery requires explicit user selection.
5. **Secret Scrubbing**: `AppLogger` (`src/main/services/logging/logger.ts`) redacts credential-like keys recursively; credentials must never enter logs, task history, checkpoints, or cross-agent handoff packages.

---

## 4. Orchestrator, Repository, and MCP Approval Gates (Phases 4–6)

- **Workflow Plan Preview**: Multi-agent workflows present an editable execution plan before running; destructive or externally consequential actions require explicit user approval.
- **Native Resumption vs. Recovery**: Interrupted task recovery requires explicit user review and approval before resubmission.
- **Non-Destructive Repositories**: Never auto-commit, reset, or delete user repositories; Git worktree creation/cleanup and destructive Git actions require explicit confirmation (`userConfirmed: true`).
- **Explicit Tool/MCP Permissions**: MCP servers (such as Playwright) require explicit per-task/per-agent permission rather than ambient browser or filesystem control.
- **Honest Failure Reporting**: Never claim an operation succeeded or a process stopped without verifying actual runtime state.
