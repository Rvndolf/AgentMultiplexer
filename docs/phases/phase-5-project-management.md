# Phase 5 — Project Management and Workspace Isolation

**Status**: `NOT STARTED`

---

## 1. Objective
Connect **AgentMultiplexer** workflows, terminals, agents, and native conversations to real local repositories, track Git branch/working-tree status, and provide optional **Git worktree** isolation so multiple agents can work concurrently on the same repository without overwriting each other's files.

## 2. Why This Phase Is Necessary
Separate terminals alone do not prevent parallel coding agents from colliding on the same files or checkout branch. Explicit project tracking and optional worktrees provide safe concurrency while also catching workspace mismatches when resuming native conversations.

## 3. Features to Implement
- Register and remove local project directories (`ProjectMetadata`) without modifying repository files.
- Display repository metadata, active branch, ahead/behind counts, and working tree status (`stagedCount`, `modifiedCount`, `untrackedCount`, `isDirty`).
- Associate workflows, tasks, agent instances, terminals, and conversations with projects/workspaces.
- Optional `git worktree` creation associated with specific tasks/agents—never forced for read-only or single-agent tasks (user chooses shared-project vs. isolated worktree execution).
- Safe worktree cleanup with explicit confirmation (`userConfirmed: true`) before destructive Git operations.
- Workspace mismatch detection when resuming native conversations from a different repository or branch.

## 4. Technologies Involved
- Local `git` CLI invoked via parameterized `execFile('git', ...)` (never shell-interpolated `exec`)
- `JsonStorageRepository<ProjectMetadata[]>`

## 5. Technical Concepts to Understand
- `git status --porcelain=v2 --branch` and `git worktree list --porcelain` parsing.
- How `git worktree` shares `.git` history across isolated working directories.
- Command-injection prevention on branch names and file paths.
- Non-destructive repository guarantees (never auto-committing, discarding changes, or deleting user files).

## 6. Expected Architecture
- `src/main/services/project/gitService.ts`: Read-only Git status/branch/worktree queries + confirmation-gated `createWorktree` / `removeWorktree`.
- `src/main/services/project/projectService.ts`: Registered projects, workspace association, and conversation-workspace mismatch detector.
- `src/main/ipc/projectHandlers.ts`, `src/preload/api.ts` (`projects` namespace).
- `src/renderer/src/stores/useProjectStore.ts`, `src/renderer/src/features/projects/` + project selector in Orchestrator Chat & Terminals.

## 7. Files Likely to Change / Be Created
- `src/shared/types/project.ts`, `src/shared/types/ipc.ts`
- `src/main/services/project/*`, `src/main/ipc/projectHandlers.ts`, `src/main/services/orchestrator/*` (worktree assignment for parallel edits)
- `src/preload/api.ts`, `src/renderer/src/features/projects/*`

## 8. Implementation Sequence (10 Steps)
1. Register existing local project directories.
2. Display project metadata.
3. Associate workflows and tasks with projects.
4. Associate agent instances and conversations with workspaces.
5. Track Git branches and repository status.
6. Implement Git worktree creation.
7. Associate worktrees with agents and tasks.
8. Implement safe worktree cleanup (confirmation-gated).
9. Detect workspace mismatches when resuming native conversations.
10. Test multiple agents editing the same repository concurrently via separate worktrees without conflicts.

## 9. Testing Requirements
- Unit tests parsing porcelain v2 status and worktree lists.
- Integration tests in `os.tmpdir()` `git init` repos testing parallel worktree isolation, mismatch warnings, and confirmation enforcement.

## 10. Acceptance Criteria
- Users can register/remove local projects and inspect live Git status.
- Users can choose shared-project or isolated-worktree execution per workflow/task.
- Parallel file-editing agents using worktrees do not overwrite each other's changes.
- Conversation workspace mismatches are detected cleanly; destructive Git actions require confirmation.

## 11. Potential Engineering Challenges
- Handling non-Git workspace directories (`isGitRepo: false`) and dirty-tree conflicts cleanly.
- Cross-platform path validation (Windows vs. macOS/Linux) for worktree directories.

## 12. Dependencies on Previous Phases
- **Phases 1, 2, 3, 4**: Uses directory picker/persistence (Phase 1), project-scoped PTYs (Phase 2), conversation workspace metadata (Phase 3), and orchestrator parallel task allocation (Phase 4).
