# Testing Strategy

**AgentMultiplexer** uses a multi-layer testing strategy covering Electron process isolation, terminal/OS process lifecycle, provider adapters, and sequential/parallel multi-agent orchestration.

---

## 1. Test Pyramid

| Layer | Runner / Environment | Scope |
| --- | --- | --- |
| **Type Safety** | `tsc --noEmit` | Strict TypeScript contracts across Main, Preload, Renderer, and Shared |
| **Unit Tests** | Vitest (`node` & `jsdom`) + React Testing Library | Persistence, Zod IPC validation, log redaction, adapters, planner, state transitions, React UI |
| **Integration Tests** | Vitest spawning real Electron / `node-pty` / temp Git repos | Electron boot + `preferences.json`, real PTY lifecycle, temporary `git worktree` ops |
| **Workflow Tests** | Vitest + mock/test `AgentAdapter` doubles & controlled CLI runs | Sequential, parallel, mixed DAG, failure checkpoints, native resume vs. handoff |
| **End-to-End GUI Tests** | Playwright (`_electron`, Phases 6–7) | Full user journeys in a real Chromium/Electron window |

---

## 2. Sequential & Parallel Multi-Agent Workflow Testing Strategy (Phase 4+)

To verify the Central Orchestrator without flaky LLM dependencies in unit/CI runs while still testing real integrations:

### 2.1 Deterministic Adapter Doubles (Fast CI / Unit Suite)
- Implement an in-memory `MockAgentAdapter` adhering to the `AgentAdapter` interface with configurable latency, output artifacts, skill support flags, failure injection, and `rate_limited` errors.
- **Sequential Workflow Tests (`Research -> Implement -> Review`)**:
  - Verify Task 2 does not start until Task 1 reaches `completed`.
  - Verify Task 2 receives **only** Task 1's scoped `HandoffPackage` + its own role constraints (not the raw broadcast prompt or unrelated tasks).
  - Verify Task 3 receives implementation artifacts cleanly and the final chat synthesis summarizes all three outputs with provenance.
- **Parallel Workflow Tests (`Task A || Task B -> Synthesis Task C`)**:
  - Verify Tasks A and B run concurrently with distinct session/process IDs.
  - Verify Task C remains `waiting` until both A and B complete.
  - Verify concurrent file-modifying tasks require distinct worktrees/isolation paths when Phase 5 is enabled.
- **Failure, Checkpointing & Recovery Tests**:
  - Inject process exit / quota failure mid-workflow.
  - Verify `WorkflowCheckpoint` captures step, logs, branch, and pending actions with zero credentials.
  - Verify automatic account rotation **does not** occur and recovery requires explicit user action (native resume vs. structured handoff).

### 2.2 Live Controlled Integration Tests (Opt-In Local Verification)
- Run controlled `agy` (`1.5.25`) and `opencode` (`v2.4.3`) smoke checks against temporary directories to verify installation detection, process stop (`SIGTERM`), and output streaming.

---

## 3. Cross-Platform Test Matrix (macOS, Windows, Linux)

Every major subsystem must be verified on its intended target OS using native GitHub Actions runners (`macos-latest`, `windows-latest`, `ubuntu-latest`)—never claiming Windows or Linux compatibility solely because macOS builds succeed:

| Subsystem / Verification | macOS (`arm64` / `x64`) | Windows (`x64` / `arm64`) | Linux (`x64`) |
| --- | --- | --- | --- |
| App Startup & IPC Isolation | Electron smoke + E2E | Electron smoke + E2E (`electron.cmd`) | Electron smoke + E2E (`xvfb-run`) |
| Terminal Creation, Multi-PTY, Resize, Minimize/Restore, Kill | Zsh & Bash (`forkpty`) | PowerShell, `cmd.exe`, Git Bash (`ConPTY`) + Unicode/ANSI | Bash & Zsh (`forkpty`) |
| Project File Browsing & Path Confinement | `/Users/...`, symlinks, spaces | Drive letters (`C:\...`), case-insensitivity, spaces, symlinks | POSIX paths, non-recursive watcher fallback |
| Git Integration & Worktrees | Apple Git / Homebrew Git | Git for Windows (no `/dev/null` dependency) | System Git |
| Provider Detection, Accounts & Native Resume | `agy`, `opencode`, `gemini` | `.exe`/`.cmd` via `where` + `PATHEXT` | `PATH` + `~/.local/bin` |
| Context Handoffs & Orchestration | OS-agnostic unit/workflow tests | OS-agnostic unit/workflow tests | OS-agnostic unit/workflow tests |
| Packaging & Native `node-pty` Unpack | `.dmg` / `.zip` | `MakerSquirrel` / `.zip` | `MakerDeb` / `MakerRpm` |
