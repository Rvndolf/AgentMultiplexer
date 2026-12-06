# Phase 3B — Generic Agent Integration, Account Management, and Adapter Architecture

**Status**: `NOT STARTED` *(Depends on Phase 3A approval — see [Phase 3A: Project Workspace & File Explorer](phase-3a-project-workspace.md) for the implemented workspace foundation)*

---

## 1. Objective
Build **AgentMultiplexer's** provider-independent `AgentAdapter` layer, `AccountProfile` authentication isolation, and `ConversationManager` for native conversation discovery and resumption—supporting **Antigravity (`agy`)**, **OpenCode (`opencode`)**, **Gemini CLI**, and future CLIs without conflating agent types, accounts, instances, processes, terminals, or conversations.

## 2. Why This Phase Is Necessary
The Central Orchestrator Chat (Phase 4) cannot coordinate agents reliably unless AgentMultiplexer first abstracts provider differences behind normalized adapters, isolates authentication contexts per process, and tracks native conversations independently.

## 3. Features to Implement
- **8-Entity Data Model**: Separate Agent Type, Account Profile, Agent Instance, OS Process, Terminal Session, Native Conversation, Task, and Workflow.
- **`AgentAdapter` Interface & Capability Matrix**: Installation detection, version detection, launching (ACP / SDK / headless JSON / interactive PTY), instruction delivery, normalized event streaming, cancellation, error reporting, native skill discovery/invocation flags, conversation discovery, and native resumption.
- **Account Profiles**: Represent configured authentication contexts and pass isolated per-process environment/profile directories where officially supported (never mutating global env, extracting private tokens, or auto-rotating accounts for quota bypass).
- **Antigravity Investigation & Adapter**: Verify `agy` (`1.5.25`), `agy acp`, `-p --output-format stream-json`, `-c`/`--continue`, `--conversation <id>`, `agy conversations list`, and document officially verified vs. experimentally observed cross-account `/resume` behavior.
- **OpenCode & Gemini CLI Adapters**: Integrate `opencode` (`v2.4.3`, `opencode acp`, `opencode run`, `opencode session`) and evaluate/integrate Gemini CLI based on official docs and local testing.
- **Agent & Conversation UI**: Workspace inspector showing registered adapters, running instances, account associations, live output, manual terminal fallback, and native conversation browser.

## 4. Technologies Involved
- `@agentclientprotocol/sdk` (ACP stdio JSON-RPC client for `agy acp`, `opencode acp`, and compatible CLIs)
- Node.js `child_process` (`execFile` / `spawn`) and Phase 2 `TerminalManager`
- OS secure storage (`safeStorage`) only if user-entered API key references are stored

## 5. Technical Concepts to Understand
- Capability-driven adapter pattern (representing unsupported features explicitly rather than forcing identical behavior).
- ACP stdio JSON-RPC protocol vs. NDJSON headless streams vs. interactive PTY sessions.
- Process-scoped environment isolation vs. global environment mutation.
- Native conversation resumption vs. authorization boundaries (visibility in local cache != guaranteed cross-account permission).

## 6. Expected Architecture
See [Agent Adapter, Account, and Conversation Architecture](../architecture/agent-adapter-and-accounts.md).

## 7. Files Likely to Change / Be Created
- `package.json` (`@agentclientprotocol/sdk`)
- `src/shared/types/agent.ts`, `src/shared/types/ipc.ts`, `src/shared/constants/ipc.ts`
- `src/main/services/agent/` (`adapter.ts`, `registry.ts`, `antigravityAdapter.ts`, `opencodeAdapter.ts`, `geminiAdapter.ts`, `accountManager.ts`, `conversationManager.ts`, `agentSessionManager.ts`)
- `src/main/ipc/agentHandlers.ts`, `src/preload/api.ts`
- `src/renderer/src/stores/useAgentStore.ts`, `src/renderer/src/features/agents/`, `src/renderer/src/features/conversations/`

## 8. Implementation Sequence (8 Steps)
1. Define the separated agent, account profile, instance, process, terminal, and conversation data models.
2. Design the provider-independent `AgentAdapter` contract and capability matrix.
3. Evaluate and implement the first straightforward adapter (`OpenCode` / `Gemini CLI` / `Antigravity` based on empirical testing).
4. Implement `AccountProfile` management and per-process environment isolation.
5. Investigate and document Antigravity session discovery and cross-account `/resume` behavior.
6. Implement remaining MVP adapters (`Antigravity`, `OpenCode`, `Gemini CLI`) behind the adapter boundary.
7. Test multiple concurrent agent instances and strict identity separation.
8. Document supported/unsupported capabilities per adapter with evidence labels.

## 9. Testing Requirements
- Unit tests for adapter capability matrices, CLI version parsing, ACP/NDJSON stream parsing, and non-rotation on quota errors.
- Integration tests verifying two instances (e.g., Account A + Account B or Antigravity + OpenCode) run concurrently with independent processes, conversations, and stop controls.

## 10. Acceptance Criteria
1. Detect installed CLIs and display verified versions and capabilities.
2. Launch, monitor, and safely stop independent agent instances across providers/accounts without disturbing sibling terminals or agents.
3. Discover and resume native conversations where supported, keeping them separate from AgentMultiplexer workflows.
4. Surface actionable errors (missing CLI, unauthenticated session, usage limit reached) without silent account switching or token extraction.
5. Document each adapter's supported and unsupported features accurately.

## 11. Potential Engineering Challenges
- CLI version drift between `agy`, `opencode`, and `gemini` flags/schemas.
- Distinguishing experimentally observed cross-account `/resume` behavior from guaranteed authorization.
- Handling interactive auth flows cleanly via direct terminal fallback without intercepting credentials.

## 12. Dependencies on Previous Phases
- **Phase 1**: Validated IPC, `JsonStorageRepository`, `PreferencesService`, redacted `AppLogger`.
- **Phase 2**: `TerminalManager` and OS process lifecycle/cleanup patterns.
