# Phase 6 — MCP and Tool Integration

**Status**: `NOT STARTED`

---

## 1. Objective
Introduce an extensible, permission-gated **MCP (Model Context Protocol)** and tool management subsystem supporting **filesystem tools**, **Git tools**, **browser automation / Playwright**, **documentation retrieval**, and **external dev tools** across compatible CLI providers.

## 2. Features to Implement
- MCP server configuration registry (`mcp.json`) and live connection status checks.
- Tool discovery, availability reporting, and provider-specific MCP compatibility checks (supporting native CLI MCP mechanisms such as `agy mcp`, `opencode mcp`, etc., without assuming identical config formats).
- Explicit per-task/per-agent permission management and secure execution boundaries—without extracting provider credentials.

## 3. Acceptance Criteria
- Users can configure MCP servers, inspect status/discovered tools, and control permissions explicitly.
- Incompatible providers report unsupported MCP formats cleanly.
- Core terminals, adapters, and project workspace operate cleanly when MCP servers are disabled.
