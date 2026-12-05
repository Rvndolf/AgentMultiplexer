# Phase 5 — Project Management

**Gate Status**: `NOT STARTED`

---

## 1. Objective
Enable developers to register multiple local repositories/directories, inspect Git branch and working tree status safely, launch terminals/tasks scoped to a project, and optionally isolate agent work using Git worktrees.

## 2. Why This Phase Is Necessary
Coding agents frequently work across multiple repositories or parallel feature branches. Project management prevents accidental cross-repo edits and provides safe branch isolation via `git worktree`.

## 3. Features to Implement
- Add and remove local project directories (stored locally, without altering repository files).
- Display project metadata (`ProjectMetadata`), current Git branch, ahead/behind counts, and working tree status (`stagedCount`, `modifiedCount`, `untrackedCount`, `isDirty`).
- Launch terminal sessions and associate tasks directly inside a selected project directory.
- Optional `git worktree` creation (`CreateWorktreeInput`) with mandatory explicit confirmation (`userConfirmed: true`).

## 4. Technologies Involved
- Local `git` CLI (`git status --porcelain=v2 --branch`, `git worktree list --porcelain`, `git worktree add`) executed via `execFile` (avoiding shell injection)
- `JsonStorageRepository<ProjectMetadata[]>`

## 5. Technical Concepts to Understand
- `child_process.execFile` vs. shell-interpolated `exec` (preventing command injection in branch names/paths).
- Parsing Git porcelain v2 output deterministically.
- How `git worktree` shares `.git` object storage across separate working directories.
- Non-destructive repository guarantees (never auto-committing, resetting, or deleting user files).

## 6. Expected Architecture
- `src/main/services/project/projectService.ts`: Project list persistence and directory validation.
- `src/main/services/project/gitService.ts`: Read-only Git status/worktree queries and confirmation-gated `createWorktree`.
- `src/main/ipc/projectHandlers.ts` + `src/preload/api.ts` (`projects` namespace).
- `src/renderer/src/features/projects/`: Project list, Git status badges, quick-launch terminal/task buttons, and worktree confirmation dialog.

## 7. Files Likely to Change / Be Created
- `src/main/services/project/*`, `src/main/ipc/projectHandlers.ts`
- `src/preload/api.ts`
- `src/renderer/src/stores/useProjectStore.ts`, `src/renderer/src/features/projects/*`

## 8. Implementation Sequence
1. Implement `GitService` using `execFile('git', ...)` with strict argument validation.
2. Implement `ProjectService` with JSON persistence.
3. Add Zod-validated `project:*` IPC handlers requiring `userConfirmed: true` for worktree creation.
4. Build Projects UI and wire project selectors into Terminal/Task creation.

## 9. Testing Requirements
- Unit tests parsing sample `git status --porcelain=v2` and `git worktree list` outputs.
- Integration tests against temporary `git init` repos in `os.tmpdir()`.

## 10. Acceptance Criteria
- Users can add/remove local project directories and view live Git branch & working tree status.
- Users can launch terminals and associate tasks within a project.
- Git worktree creation works optionally and requires explicit confirmation; AgentDock never automatically modifies or deletes user repositories.

## 11. Potential Engineering Challenges
- Handling non-Git directories gracefully (`isGitRepo: false`).
- Validating branch names and target worktree paths safely across macOS/Windows/Linux.

## 12. Dependencies on Previous Phases
- **Phase 1**: `JsonStorageRepository`, `DIALOG_SELECT_DIRECTORY`, and `Projects` navigation section.
- **Phase 2 & 4**: Launches project-scoped PTYs and enriches `TaskRecoveryContext` with Git branch metadata.
