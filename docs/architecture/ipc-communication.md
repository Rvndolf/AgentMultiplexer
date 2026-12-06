# IPC Communication

Inter-Process Communication (**IPC**) is the strict boundary between **AgentMultiplexer's** sandboxed React Renderer and privileged Electron Main process.

---

## 1. Active IPC Channels (Phases 1, 2, 3A)

| Category | Channels Registered in Main | Validation / Behavior |
| --- | --- | --- |
| **App & Settings (Phase 1)** | `app:get-info`, `dialog:select-directory`, `settings:get`, `settings:update` | Zod `.strict()` schemas + `fs.stat` directory check |
| **Terminals (Phase 2)** | `terminal:create`, `terminal:list`, `terminal:rename`, `terminal:kill` (`invoke`); `terminal:write`, `terminal:resize` (`send`); `terminal:data`, `terminal:exit`, `terminal:status` (push) | UUID checks, `cols` `10..500`, `rows` `4..200`, `write` capped at 64 KB |
| **Projects & Workspace (Phase 3A)** | `project:list`, `project:add`, `project:remove`, `project:set-active`, `project:git-status`, `workspace:list-dir`, `workspace:read-file`, `workspace:git-changes`, `workspace:git-diff`, `workspace:watch-project`, `workspace:changed` (push) | All paths passed as `(projectId, relativePath)` confined via `fs.realpath()` inside registered project roots |

---

## 2. Planned IPC Channels (Phases 3B–6)

- **Phase 3B (Providers, Accounts & Conversations)**:
  - `provider:detect-all`, `provider:get-capabilities`
  - `account:list`, `account:add`, `account:remove`, `account:check-status`, `account:login` (launches native CLI auth terminal), `account:logout`
  - `conversation:discover`, `conversation:list`, `conversation:resume`, `conversation:verify-resumed`
  - `terminal:create` extended with optional `providerId`, `accountProfileId`, `conversationId`
- **Phase 4 (Orchestrator, Roles, Context & Handoffs)**:
  - `orchestrator:submit-request`, `orchestrator:approve-plan`, `orchestrator:cancel-workflow`
  - `role:list`, `role:save`
  - `context:get-project`, `context:update-project`
  - `handoff:list`, `handoff:inspect`, `task:create-handoff-continuation`
- **Phase 5 (Git Worktrees)**:
  - `project:create-worktree`, `project:remove-worktree`, `project:check-conflicts`, `project:merge-worktree` (confirmation-gated)
- **Phase 6 (MCP)**:
  - `mcp:list-servers`, `mcp:update-server`, `mcp:check-status`, `mcp:discover-tools`, `mcp:set-permissions`
