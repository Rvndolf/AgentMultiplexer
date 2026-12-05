# Security Model

AgentDock runs arbitrary local shells and coding agents in future phases, so the desktop UI must be strictly isolated from Node.js and the host OS. Phase 1 establishes these security boundaries upfront.

---

## 1. Renderer Isolation (`src/main/windows/mainWindow.ts`)

`createMainWindow()` configures every `BrowserWindow` with hardened `webPreferences`:

| Setting | Configured Value | Protection Provided |
| --- | --- | --- |
| `contextIsolation` | `true` | Separates preload's execution context from renderer page scripts so DOM code cannot tamper with Electron globals. |
| `nodeIntegration` | `false` | Prevents renderer JavaScript from calling `require('fs')`, `require('child_process')`, or accessing `process`. |
| `sandbox` | `true` | Runs the renderer inside Chromium's OS-level sandbox with no Node.js environment even inside preload beyond IPC. |
| `webSecurity` | `true` | Enforces same-origin policy and standard browser security checks. |
| `allowRunningInsecureContent` | `false` | Blocks mixed insecure content. |

---

## 2. Narrow Preload Bridge (`src/preload/`)

- `src/preload/index.ts` uses `contextBridge.exposeInMainWorld('agentDock', createAgentDockApi())`.
- `src/preload/api.ts` exposes only four methods across two namespaces (`app.getInfo`, `app.selectDirectory`, `settings.get`, `settings.update`).
- Raw `ipcRenderer`, `EventEmitter`, filesystem helpers, and environment variables are **never** exposed on `window`.

---

## 3. Content Security Policy (CSP) & Navigation Guards

Installed in `src/main/windows/mainWindow.ts`:

1. **Production CSP** (`!MAIN_WINDOW_VITE_DEV_SERVER_URL`):
   - `default-src 'self'`
   - `script-src 'self'` (blocks inline scripts and `eval`)
   - `style-src 'self' 'unsafe-inline'`
   - `img-src 'self' data:` / `font-src 'self' data:`
   - `connect-src 'none'` (blocks outbound network requests from the renderer)
   - `object-src 'none'`, `base-uri 'self'`, `form-action 'none'`, `frame-ancestors 'none'`
2. **Development CSP** (`MAIN_WINDOW_VITE_DEV_SERVER_URL` active):
   - Relaxes `script-src` and `connect-src` strictly to `'unsafe-inline'` and `http://localhost:*` / `ws://localhost:*` so Vite React Fast Refresh works, while keeping `object-src 'none'`, `frame-ancestors 'none'`, and external origins blocked.
3. **Navigation & Popup Blocking**:
   - `setWindowOpenHandler(() => ({ action: 'deny' }))` prevents `window.open` / `target="_blank"` from spawning uncontrolled windows.
   - `will-navigate` blocks any navigation outside the active Vite dev server origin (in dev) or any navigation away from the local bundle (in production), logging a warning via `AppLogger`.

---

## 4. Input Validation & Safe Persistence

- Every IPC request accepting parameters passes through `runValidatedIpc()` with `.strict()` Zod schemas (`src/main/ipc/validation.ts`).
- `DIALOG_SELECT_DIRECTORY` verifies `defaultPath` with `fs.stat` before handing it to `dialog.showOpenDialog`.
- `JsonStorageRepository` validates persisted data against `appPreferencesSchema` both on read and write, and writes via temp-file + atomic `rename`.

---

## 5. Secret & Credential Hygiene

- **No credential extraction**: AgentDock does not read, store, or rotate Antigravity OAuth tokens or external API keys in Phase 1.
- **Log Redaction (`src/main/services/logging/logger.ts`)**: `redactSensitiveData()` recursively inspects logged context objects (up to depth 5) and replaces any key matching `/(key|token|secret|password|authorization|cookie|credential)/i` with `'[REDACTED]'`.

---

## 6. Electron Fuses (`forge.config.ts`)

During `npm run package` / `npm run make`, `@electron-forge/plugin-fuses` locks down the packaged binary:
- `RunAsNode: false` (prevents `ELECTRON_RUN_AS_NODE` abuse)
- `EnableCookieEncryption: true`
- `EnableNodeOptionsEnvironmentVariable: false`
- `EnableNodeCliInspectArguments: false` (disables `--inspect` debugging in production builds)
- `EnableEmbeddedAsarIntegrityValidation: true`
- `OnlyLoadAppFromAsar: true`
