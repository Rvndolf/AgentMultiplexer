# Phase 3 — Agent Integration

**Gate Status**: `NOT STARTED`

---

## 1. Objective
Integrate local AI coding agent execution through a modular `AgentProvider` abstraction, starting with official **Antigravity CLI (`agy`)** detection, version reporting, launch, live output/event streaming, error handling, and safe termination.

## 2. Why This Phase Is Necessary
Raw terminal tabs alone cannot distinguish whether an AI agent is initializing, waiting on a tool permission prompt, running, or failed. A dedicated agent service provides structured visibility and lifecycle control while respecting user-controlled authentication.

## 3. Features to Implement
- `AgentProvider` interface and provider registry (`AntigravityProvider` first).
- Detect `agy` executable availability and version (`agy --version`).
- Configure and launch agent sessions in a chosen project directory (`model`, `effort`, `mode`, `sandbox`, `resumeConversationId`).
- Support structured **ACP (`agy acp --stdio`)** via `@agentclientprotocol/sdk` where appropriate, plus **headless stream-json (`agy -p --output-format stream-json`)** and interactive PTY launches.
- Display real-time agent events, errors, and status transitions (`AgentExecutionState`).
- Stop an agent safely and allow reopening/inspecting existing sessions where supported (`--conversation` / `--resume`).

## 4. Technologies Involved
- Antigravity CLI (`agy` `1.5.24` locally verified)
- `@agentclientprotocol/sdk` (ACP stdio JSON-RPC client)
- Node.js `child_process` (for ACP / stream-json subprocesses) and Phase 2 `TerminalManager` (for interactive PTY sessions)

## 5. Technical Concepts to Understand
- JSON-RPC over `stdio` (ACP protocol framing and capability negotiation).
- NDJSON (`stream-json`) line-by-line parsing with partial buffer handling.
- Strict separation between `TerminalProcessStatus`, `AgentExecutionState`, and `TaskStatus`.
- Subprocess signal handling (`SIGTERM` -> grace period -> `SIGKILL`) and permission request handling.
- Credential boundary rules (never extracting OAuth tokens or automating account rotation).

## 6. Expected Architecture
- `src/main/services/agent/provider.ts`: `AgentProvider` interface and `AgentProviderRegistry`.
- `src/main/services/agent/antigravityProvider.ts`: `agy` detection, ACP stdio client, and stream-json runner.
- `src/main/services/agent/agentSessionManager.ts`: Tracks `AgentSession` records and streams `AgentOutputEvent` to Renderer.
- `src/main/ipc/agentHandlers.ts` + `src/preload/api.ts` (`agents` namespace).
- `src/renderer/src/features/agents/`: Provider status header, session launcher, structured event log & permission UI.

## 7. Files Likely to Change / Be Created
- `package.json` (`@agentclientprotocol/sdk`)
- `src/main/services/agent/*`, `src/main/ipc/agentHandlers.ts`, `src/main/index.ts`
- `src/preload/api.ts`
- `src/renderer/src/stores/useAgentStore.ts`, `src/renderer/src/features/agents/*`, `src/renderer/src/features/dashboard/OverviewView.tsx`

## 8. Implementation Sequence
1. Define `AgentProvider` interface and registry in Main.
2. Implement `agy` binary & version detection using configured `antigravityCliPath`.
3. Implement ACP stdio transport (`agy acp --stdio`) and NDJSON stream-json fallback parser.
4. Wire validated `agent:*` IPC handlers and preload bridge.
5. Build Agents workspace UI and wire Overview `Running Agents` metric.

## 9. Testing Requirements
- Unit tests for `agy --version` parsing, NDJSON line buffering, ACP event mapping, and provider capability checks.
- Integration tests verifying process termination keeps sibling terminals/agents untouched.

## 10. Acceptance Criteria
1. Launch an Antigravity session in a selected directory.
2. Display its output and structured state.
3. Stop the agent safely.
4. Handle unexpected exits cleanly.
5. Display clear, actionable error messages (including missing CLI or unauthenticated CLI instructions).
6. Keep all other terminal and agent sessions alive.

## 11. Potential Engineering Challenges
- Handling unauthenticated `agy` sessions gracefully (surfacing auth prompt/instructions rather than hanging).
- Buffering partial JSON lines across `stdout` chunks in NDJSON / stdio JSON-RPC streams.
- Preventing ordinary ANSI terminal output from being misclassified as structured agent events.

## 12. Dependencies on Previous Phases
- **Phase 1**: Uses `AppPreferences.antigravityCliPath`, redacted `AppLogger`, and validated IPC infrastructure.
- **Phase 2**: Optional attached terminal sessions (`attachedTerminalId`) and process-cleanup patterns.
