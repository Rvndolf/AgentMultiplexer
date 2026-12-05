# Phase 6 — Tool and MCP Integration

**Status**: `NOT STARTED`

---

## 1. Objective
Provide controlled, permission-gated **Model Context Protocol (MCP)** tool integration—including **Playwright** browser automation, filesystem tools, database tools, and development tools—kept strictly modular and separate from the agent adapter and orchestration layers.

## 2. Why This Phase Is Necessary
Agents often need browser verification, structured filesystem tools, or local dev tools, but MCP must remain an optional tool/context protocol with explicit permissions rather than becoming a hard dependency or granting ambient system access to arbitrary tasks.

## 3. Features to Implement
- Investigate MCP capabilities across supported CLIs (`agy mcp`, `opencode mcp`, etc.) and stdio/HTTP transports.
- Configure MCP servers (`PlaywrightMcpConfig` and extensible generic MCP server entries).
- Connection management, server availability probes, and live connection status display (`McpConnectionStatus`).
- Tool discovery for connected MCP servers.
- Explicit permission management (per-task/per-agent opt-in; never expose unrestricted browser or tool control to arbitrary tasks).
- Connect supported tools to eligible agents with health checks and graceful error handling.
- Document local setup (including Playwright MCP).

## 4. Technologies Involved
- `@playwright/mcp` / `playwright`
- CLI native MCP subcommands (`agy mcp`, `opencode mcp`) and/or MCP client SDK over stdio/HTTP

## 5. Technical Concepts to Understand
- Model Context Protocol (MCP) as a tool/context protocol distinct from agent orchestration (`Orchestrator`) and agent execution (`AgentAdapter`).
- Principle of least privilege and explicit per-task permission scoping.
- Graceful degradation when optional MCP servers are disabled or unavailable.

## 6. Expected Architecture
- `src/main/services/mcp/mcpRegistryService.ts`: Server configuration, health checks, tool discovery, and permission evaluator.
- `src/main/services/mcp/playwrightMcpService.ts`: Playwright-specific configuration and readiness probe.
- `src/main/ipc/mcpHandlers.ts`, `src/preload/api.ts` (`mcp` namespace).
- `src/renderer/src/features/settings/` & workflow/task approval UI for explicit MCP tool permissions.

## 7. Files Likely to Change / Be Created
- `src/shared/types/settings.ts`, `src/shared/types/ipc.ts`
- `src/main/services/mcp/*`, `src/main/ipc/mcpHandlers.ts`, `src/main/services/agent/*` (scoped MCP pass-through)
- `src/preload/api.ts`, `src/renderer/src/features/settings/SettingsView.tsx`, `features/chat/`

## 8. Implementation Sequence (8 Steps)
1. Investigate MCP specifications and CLI MCP mechanisms (`agy mcp`, `opencode mcp`).
2. Implement MCP server configuration persistence.
3. Implement connection management and availability checks.
4. Discover available tools from configured servers.
5. Implement explicit per-task/per-agent permission management.
6. Connect supported tools to eligible agents only when permitted.
7. Implement error handling and periodic/on-demand health checks.
8. Test permission boundaries and verify terminals/agents work when MCP is disabled.

## 9. Testing Requirements
- Unit tests confirming unpermitted tasks never receive Playwright/MCP tool access.
- Integration tests confirming core terminals and workflows run cleanly with MCP disabled or unavailable.

## 10. Acceptance Criteria
1. Users can configure MCP servers (including Playwright), probe availability, and view connection status.
2. Setup is documented clearly.
3. Eligible agents can invoke MCP tools only when explicitly permitted.
4. Basic terminal and agent functionality remains independent of Playwright/MCP.

## 11. Potential Engineering Challenges
- Differences in how each CLI (`agy`, `opencode`, `gemini`) accepts per-session vs. global MCP configs.
- Ensuring headless vs. headed browser sessions do not orphan Playwright browser processes on cancellation.

## 12. Dependencies on Previous Phases
- **Phases 1, 3, 4**: Builds on Settings MCP config schema (Phase 1), `AgentAdapter` launch hooks (Phase 3), and Orchestrator task permissions (Phase 4).
