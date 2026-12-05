# IPC Communication

Inter-Process Communication (**IPC**) is the sole communication boundary between **AgentMultiplexer's** sandboxed React Renderer and privileged Electron Main process.

---

## 1. Validated IPC Pattern

```mermaid
sequenceDiagram
    participant UI as Renderer (React / Zustand)
    participant Client as desktopClient.ts
    participant Preload as Preload Bridge
    participant Main as IPC Handler (Main)
    participant Zod as validation.ts (Zod)
    participant Svc as Domain Service

    UI->>Client: Action call
    Client->>Preload: Bridge method
    Preload->>Main: ipcRenderer.invoke(channel, payload)
    Main->>Zod: runValidatedIpc(schema, payload, handler)
    alt Validation fails
        Zod-->>UI: IpcResult { ok: false, error: INVALID_IPC_PAYLOAD }
    else Validation succeeds
        Zod->>Svc: Execute typed service method
        Svc-->>UI: IpcResult { ok: true, data }
    end
```

### Design Invariants
1. **Strict Zod Schemas**: All incoming payloads are parsed with `.strict()` Zod schemas before any filesystem, dialog, PTY, CLI, or Git call executes.
2. **Normalized Envelope (`IpcResult<T>`)**: Handlers never throw unhandled rejections across IPC; errors return `{ ok: false, error: { code, message, details? } }`.
3. **Narrow Preload Surface**: Preload wraps individual channels with typed functions and returns `UnsubscribeFn` cleanup callbacks for event listeners—never exposing `ipcRenderer`.

---

## 2. Implemented Phase 1 Channels

| Channel | Constant | Validation | Purpose |
| --- | --- | --- | --- |
| `app:get-info` | `IPC_CHANNELS.APP_GET_INFO` | `z.undefined()` | Returns app name, version, OS platform/arch, Electron & Node versions |
| `dialog:select-directory` | `IPC_CHANNELS.DIALOG_SELECT_DIRECTORY` | `selectDirectorySchema` + `fs.stat` directory check | Opens native directory picker |
| `settings:get` | `IPC_CHANNELS.SETTINGS_GET` | None | Loads `AppPreferences` from `preferences.json` |
| `settings:update` | `IPC_CHANNELS.SETTINGS_UPDATE` | `appPreferencesPatchSchema` (`.strict()`) | Validates, merges, and atomically saves preferences |

---

## 3. Planned Channels by Phase (Not Registered in Phase 1)

- **Phase 2 (Terminals)**: `terminal:create`, `terminal:list`, `terminal:rename`, `terminal:kill` (`invoke`); `terminal:write`, `terminal:resize` (`send`, bounds-validated); `terminal:data`, `terminal:exit`, `terminal:status` (Main -> Renderer push).
- **Phase 3 (Adapters, Accounts, Conversations)**: `agent:detect-providers`, `agent:list-sessions`, `agent:launch`, `agent:stop`, `agent:send-input`, `agent:event`, plus `account:*` and `conversation:discover` / `conversation:resume` channels.
- **Phase 4 (Orchestrator & Workflows)**: `orchestrator:submit-request`, `orchestrator:approve-plan`, `orchestrator:edit-plan`, `orchestrator:cancel-workflow`, `workflow:list`, `workflow:checkpoint`, `task:resubmit-recovery` (user-approved), plus streaming progress/handoff events.
- **Phase 5 (Projects & Worktrees)**: `project:list`, `project:add`, `project:remove`, `project:git-status`, `project:create-worktree`, `project:remove-worktree`.
- **Phase 6 (MCP)**: `mcp:check-status`, `mcp:update-config`, `mcp:discover-tools`, `mcp:set-permissions`.
