# Phase 3B — Provider Categorization, Accounts, Multi-Terminal View, Adapters & Native Conversations

**Status**: `READY FOR REVIEW` *(Implemented on macOS `arm64`; cross-platform `src/main/platform/` unit-tested; host Electron & Windows/Linux runtime verification recommended)*

---

## 1. Objective
Transform the Phase 2/3A terminal workspace into a **provider-independent multi-agent and multi-account environment** featuring provider navigation (`All Terminals`, `Antigravity`, `Gemini CLI`, `OpenCode`), isolated account profiles, a multi-panel `All Terminals` workspace (grid/focus/minimize/restore/resize/reorder), a common `ProviderAdapter` interface, and native conversation discovery & resumption (including Antigravity cross-account `/resume` verification).

## 2. Why This Phase Is Necessary
Phase 4's Orchestrator Chat cannot assign roles or transfer context between Antigravity, Gemini CLI, and OpenCode until AgentMultiplexer cleanly separates Providers, Account Profiles, Terminals, and Native Conversations behind one extensible adapter layer.

---

## 3. Scope & Features to Implement

### 3.1 Provider Categorization & Navigation
- Introduce provider-scoped terminal navigation: **All Terminals**, **Antigravity**, **Gemini CLI**, **OpenCode** (extensible via `ProviderRegistry`).
- Each terminal displays Provider, Account Profile, Terminal Name, Project/Workspace, Status, and Native Conversation reference when available.

### 3.2 Account Management (`AccountManager`)
- Add/remove account profiles per provider (`cli-managed`, `cli-profile-dir`, `env-var-ref`, `os-keychain-ref`).
- Trigger official CLI login flows inside a managed terminal, check availability/auth status where exposed, associate accounts with terminals, and switch accounts using supported CLI mechanisms—never extracting OAuth tokens or rotating accounts automatically to evade quotas.

### 3.3 Multi-Terminal Workspace (`All Terminals`)
- Support simultaneous multi-terminal layouts: `single`, `two-column`, `three-column`, `four-grid`, `flexible` resizable panels, plus `focused` maximize/restore.
- Minimize panels into a dock bar **without terminating PTYs**, restore minimized panels, drag/reorder panels without unmounting `xterm.js`, focus/select, and close individual terminals.

### 3.4 `ProviderAdapter` Interface & Implementations
- Implement `ProviderAdapter` (`src/main/services/agent/providerAdapter.ts`) covering CLI detection, version checking, launch spec construction, instruction delivery, output metadata parsing, error reporting, and capability matrices.
- Implement **Antigravity Adapter** first (verifying 5-account launching & `/resume`), followed by **Gemini CLI Adapter** and **OpenCode Adapter**—all sharing the single `TerminalManager` infrastructure.

### 3.5 Native Conversation & Session Management (`ConversationManager`)
- Track `ConversationRecord` independently of `AccountProfile` (`originalAccountId` vs. `currentAccountId`).
- Verify Antigravity's cross-account `/resume` (`--conversation`, `-c`) behavior experimentally on `agy 1.5.25` and distinguish native resumption from Phase 4 structured context handoffs.
- Investigate Gemini CLI and OpenCode (`opencode session list`, `opencode run --session`) session continuation separately without emulating another provider's flags.

---

## 4. Detailed Implementation & Testing Plan (Deliverable #10)

### Step-by-Step Implementation Sequence
1. **Stage 0 — Platform Compatibility Layer & Phase 2 Validation Gate**: Implement `src/main/platform/` (`platformInfo`, `shellDetector` for Zsh/Bash/PowerShell/cmd/Git Bash, `executableResolver` for `PATH`/`PATHEXT`, `envHelper`, `pathHelper`, `processLifecycle`), migrate scattered `process.platform` checks and `ProjectGitService` `/dev/null` diff, and validate 5 Antigravity accounts + `agy`/`opencode` CLI behavior.
2. **Stage 1 — Shared Models & IPC**: Add `AccountProfile`, `ConversationRecord`, `ProviderCapabilities`, `TerminalLayoutState`, and update `TerminalSession` (`providerId`, `accountProfileId`, `conversationId`).
3. **Stage 2 — Account & Conversation Services**: Implement `AccountManager` (`accounts.json` via `JsonStorageRepository`) and `ConversationManager` (`conversations.json`), strictly separating credentials from metadata.
4. **Stage 3 — `ProviderAdapter` Registry & Antigravity Adapter**: Implement `ProviderRegistry` + `AntigravityAdapter` (`ExecutableResolver`, version verification, launch, `/resume` / `--conversation`, error reporting).
5. **Stage 4 — Gemini CLI & OpenCode Adapters**: Implement `OpenCodeAdapter` and `GeminiCliAdapter` using cross-platform binary/auth discovery without hardcoding `/opt/homebrew/` or `/Users/`.
6. **Stage 5 — Multi-Terminal UI & Provider Filtering**: Upgrade `useTerminalStore` with layout state (`single`, `2-col`, `3-col`, `4-grid`, `flexible`, `minimize`, `maximize`, `reorder`) keeping `<TerminalViewport />` mounted across layout transitions; add `All Terminals | Antigravity | Gemini CLI | OpenCode` navigation.
7. **Stage 6 — Accounts & Conversations UI**: Build Account Profile manager, auth status badges, and Native Conversations browser with explicit native-resume launch action.

### Testing Plan
- **Unit (`tests/unit/platformLayer.test.ts`)**: Test `ShellDetector` (macOS Zsh/Bash, Windows PowerShell/cmd/Git Bash, Linux Bash/Zsh), `ExecutableResolver` (`PATHEXT`, spaces in paths), `EnvHelper` (`Path` vs `PATH`), and `PathHelper` (`C:\` drive roots, case-insensitivity, traversal/symlink confinement).
- **Unit (`tests/unit/providerAdapters.test.ts`)**: Test cross-platform CLI detection, version parsing, capability matrices, launch command construction, and error handling for Antigravity, OpenCode, and Gemini CLI.
- **Unit (`tests/unit/accountAndConversationManagers.test.ts`)**: Test 7-identity separation (`originalAccountId` != `currentAccountId`), `accounts.json` / `conversations.json` persistence, and zero secret serialization.
- **Component (`tests/unit/multiTerminalLayout.test.tsx`)**: Test grid/2-col/3-col/4-grid/focus switching, minimizing/restoring, maximizing/restoring, and reordering panels while asserting `Terminal.dispose()` is **never** called unless a tab is explicitly closed.
- **Cross-Platform CI & Live Validation**: Test on macOS, Windows (`ConPTY` + `powershell.exe`/`cmd.exe`/Git Bash), and Linux runners (`ubuntu-latest`), plus live multi-account Antigravity & OpenCode sessions.

---

## 5. Acceptance Criteria
1. Provider navigation filters (`All Terminals`, `Antigravity`, `Gemini CLI`, `OpenCode`) accurately categorize terminals and remain extensible.
2. Multiple Antigravity accounts (and OpenCode/Gemini CLI where installed) launch independently with distinct account labels, processes, and conversations.
3. Multi-terminal layouts (grid, columns, resize, minimize/restore, maximize/restore, reorder) preserve running processes and `xterm.js` output without restarts.
4. Antigravity cross-account `/resume` and provider-specific session behaviors are verified, documented with evidence labels, and gracefully handle unavailable sessions.
5. Zero OAuth token extraction or automatic quota-evasion rotation exists.

---

## 6. Phase 3B Usability Refinements (Implemented)

- **Editable Project File Explorer (`ProjectFileService` + `CodeViewer` + `FileTreePanel`)**:
  - Added IPC-confined `writeFile`, `createEntry`, `renameEntry`, and `deleteEntry` operations in `ProjectFileService` and `projectHandlers.ts` (strict project-root symlink confinement, `.git`/protected credential blocks, 1 MB cap, binary protection).
  - Upgraded `CodeViewer` to a line-numbered code editor (`Edit` / `Preview` toggle, `Cmd/Ctrl+S` save, `Revert`, `Unsaved` badge) with unsaved-changes close confirmation and delete confirmation modals, while preserving Git change badges and `DiffViewer`.
- **Collapsible Sidebar (`Sidebar.tsx` + `PreferencesService`)**:
  - Added collapse/expand toggle (`w-56` vs `w-14`), collapsed navigation tooltips with shortcuts, preserved active indicators, and `sidebarCollapsed` persistence in `preferences.json`.
- **Resizable & Collapsible Workspace Split (`App.tsx` + `useProjectStore.ts`)**:
  - Positioned the bottom terminal drawer under the Workspace view with a keyboard- and mouse-draggable horizontal separator (`role="separator"`, persisted height `140..680px`) and collapse toggle while keeping the single `<TerminalWorkspace />` mount alive so `xterm.js` and PTYs never reset.
- **Provider-Aware Account Isolation & Create Terminal Action (`AccountManager`, `AgentsWorkspaceView`, `TerminalWorkspace`)**:
  - Verified provider isolation capabilities: OpenCode uses `XDG_*` env directories (`cli-profile-dir`), Gemini CLI uses `GEMINI_CLI_HOME` (`cli-profile-dir`), and Antigravity interactive `agy` uses its CLI-managed active login (display/email notes are metadata only and never masquerade as authenticated or switch interactive accounts). UI distinguishes `Authenticated`, `Unverified`, `Unauthenticated`, `Rate Limited`, and `Unavailable`.
  - Filtering to a specific provider tab locks the Create Terminal action to launch that provider's adapter/executable directly (`New <Provider> Terminal`) and surfaces missing/unavailable CLI errors inline.
