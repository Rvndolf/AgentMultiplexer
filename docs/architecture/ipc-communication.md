# IPC Communication

Inter-Process Communication (**IPC**) is the only bridge between AgentDock's sandboxed React UI (Renderer) and Node.js backend (Main).

---

## 1. Request / Response Pipeline

```mermaid
sequenceDiagram
    participant View as React View / Store
    participant Client as desktopClient.ts
    participant Preload as preload/api.ts
    participant Main as registerHandlers.ts
    participant Val as validation.ts (Zod)
    participant Service as PreferencesService / Dialog

    View->>Client: updateSettings(patch)
    Client->>Preload: window.agentDock.settings.update(patch)
    Preload->>Main: ipcRenderer.invoke("settings:update", patch)
    Main->>Val: runValidatedIpc(appPreferencesPatchSchema, rawPatch, handler)
    alt Invalid payload
        Val-->>Main: { ok: false, error: { code: "INVALID_IPC_PAYLOAD", ... } }
        Main-->>Preload: IpcResult (error)
        Preload-->>Client: IpcResult (error)
        Client-->>View: Throws Error -> sets store.error banner
    else Valid payload
        Val->>Service: preferencesService.update(parsedPatch)
        Service-->>Val: AppPreferences
        Val-->>Main: { ok: true, data: AppPreferences }
        Main-->>Preload: IpcResult (success)
        Preload-->>Client: IpcResult (success)
        Client-->>View: Updates store.preferences + saved banner
    end
```

---

## 2. Implemented Phase 1 Channels

Defined in [`src/shared/constants/ipc.ts`](../../src/shared/constants/ipc.ts) and bound in [`src/main/ipc/registerHandlers.ts`](../../src/main/ipc/registerHandlers.ts):

| Channel Constant | String Value | Direction | Input Validation | Response Type |
| --- | --- | --- | --- | --- |
| `IPC_CHANNELS.APP_GET_INFO` | `app:get-info` | Renderer -> Main (`invoke`) | `z.undefined()` | `IpcResult<AppInfo>` |
| `IPC_CHANNELS.DIALOG_SELECT_DIRECTORY` | `dialog:select-directory` | Renderer -> Main (`invoke`) | `selectDirectorySchema` (`{ defaultPath?: string }` strict) + `fs.stat` directory check | `IpcResult<string \| null>` |
| `IPC_CHANNELS.SETTINGS_GET` | `settings:get` | Renderer -> Main (`invoke`) | None | `IpcResult<AppPreferences>` |
| `IPC_CHANNELS.SETTINGS_UPDATE` | `settings:update` | Renderer -> Main (`invoke`) | `appPreferencesPatchSchema` (`.strict()`) | `IpcResult<AppPreferences>` |

### Reserved Channel Constants (Not Registered Yet)
`src/shared/constants/ipc.ts` also defines channel constants for Phases 2–6 (`terminal:*`, `agent:*`, `task:*`, `project:*`, `mcp:*`). None of these handlers are registered in Main or exposed in Preload during Phase 1.

---

## 3. Standard Error Envelope (`IpcResult<T>`)

Defined in [`src/shared/types/common.ts`](../../src/shared/types/common.ts):

```ts
export type IpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: IpcError };

export interface IpcError {
  code: string;
  message: string;
  details?: string;
}
```

Why this pattern is used:
1. Electron `ipcMain.handle` serializes thrown errors in a way that can expose raw internal messages or break structured error handling. Returning `IpcResult<T>` keeps error shapes predictable across the preload boundary.
2. `runValidatedIpc` in `src/main/ipc/validation.ts` catches Zod validation issues (`INVALID_IPC_PAYLOAD`) and handler exceptions (`IPC_HANDLER_ERROR`) in one place.
3. `desktopClient.ts` unwraps `IpcResult<T>` in the renderer so components and Zustand actions work with clean `Promise<T>` return types while surfacing user-readable error messages.

---

## 4. Zod Validation Rules in Phase 1

- `selectDirectorySchema`: `.strict()` object allowing optional `defaultPath` (`string`, trimmed, length 1–1024). Handler additionally verifies `fs.stat(defaultPath).isDirectory()` and falls back to `undefined` if invalid.
- `appPreferencesPatchSchema`: `.strict()` object rejecting unknown keys, validating:
  - `terminal.fontSize`: integer `10..28`
  - `terminal.scrollbackLines`: integer `500..50000`
  - `terminal.defaultShell`, `terminal.fontFamily`, `defaultWorkingDirectory`, `antigravityCliPath`: non-empty trimmed strings within length bounds
  - `playwrightMcp.args`: string array (max 32 items, max 512 chars each)
