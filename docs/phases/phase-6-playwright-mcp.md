# Phase 6 — Playwright MCP

**Gate Status**: `NOT STARTED`

---

## 1. Objective
Integrate **Playwright MCP** as an optional, explicitly permission-gated browser automation capability for supported coding agents without making Playwright a hard requirement for basic terminal or agent usage.

## 2. Why This Phase Is Necessary
Web-focused coding tasks benefit from agents inspecting rendered pages, DOM state, and console logs locally, while security requires keeping browser control opt-in per task rather than ambiently enabled.

## 3. Features to Implement
- Configure Playwright MCP server settings (`PlaywrightMcpConfig` already modeled in `AppPreferences`).
- Probe whether the configured MCP server/command is available and display connection status (`McpConnectionStatus`).
- Document local Playwright MCP setup for Antigravity (`agy mcp`).
- Pass Playwright MCP configuration only to agent sessions/tasks where the user explicitly granted permission (`allowPlaywrightMcp: true`).

## 4. Technologies Involved
- `playwright` / `@playwright/mcp`
- Antigravity MCP configuration (`agy mcp`) / ACP MCP server wiring

## 5. Technical Concepts to Understand
- Model Context Protocol (MCP) `stdio` transport and tool capability scoping.
- Principle of least privilege: explicit per-task opt-in vs. global ambient browser access.
- Graceful degradation when optional tools are unavailable or disabled.

## 6. Expected Architecture
- `src/main/services/mcp/playwrightMcpService.ts`: Availability probe, config validation, and scoped launch argument builder.
- `src/main/ipc/mcpHandlers.ts` + `src/preload/api.ts` (`mcp` namespace).
- `src/renderer/src/features/settings/` & `tasks/` & `agents/`: MCP status indicator, setup docs link/instructions, and per-task browser permission toggle.

## 7. Files Likely to Change / Be Created
- `src/main/services/mcp/*`, `src/main/ipc/mcpHandlers.ts`
- `src/main/services/agent/antigravityProvider.ts` (scoped MCP pass-through)
- `src/preload/api.ts`, `src/renderer/src/features/settings/SettingsView.tsx`, `tasks/`, `agents/`

## 8. Implementation Sequence
1. Implement `PlaywrightMcpService` availability check without blocking startup.
2. Wire `mcp:check-status` and `mcp:update-config` IPC handlers.
3. Enforce explicit `allowPlaywrightMcp` gating in `AgentLaunchConfig` and task execution.
4. Surface MCP status badge and permission toggle in UI, plus setup documentation.

## 9. Testing Requirements
- Unit tests confirming `allowPlaywrightMcp: false` (default) prevents MCP server attachment even when configured globally.
- Tests confirming terminals and non-browser agents operate normally when Playwright MCP is disabled or missing.

## 10. Acceptance Criteria
- Users can configure Playwright MCP, check availability, and view connection status.
- Setup is documented clearly.
- Agents can use browser automation only when explicitly permitted; arbitrary tasks do not receive unrestricted browser access.
- Basic terminal functionality remains unaffected when Playwright is absent/disabled.

## 11. Potential Engineering Challenges
- Browser binary downloads/version mismatches in `@playwright/mcp`.
- Ensuring user confirmation and headless/headed visibility remain transparent.

## 12. Dependencies on Previous Phases
- **Phase 1**: `AppPreferences.playwrightMcp` persistence and Settings UI fields.
- **Phase 3 & 4**: Agent launch configuration and task permission flags.
