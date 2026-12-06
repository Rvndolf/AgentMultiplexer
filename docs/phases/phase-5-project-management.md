# Phase 5 — Workspace Isolation and Git Worktrees

**Status**: `NOT STARTED` *(Builds on Phase 3A Project Workspace and Phase 4 Delegation)*

---

## 1. Objective
Add **Git worktree** isolation, independent task workspaces, branch/change tracking, conflict detection, reliable per-agent file attribution across worktrees, and user-controlled safe merging workflows.

## 2. Features to Implement
- Create, list, and clean up isolated Git worktrees (`git worktree`) assigned to individual agents/tasks.
- Populate `GitFileChange.attributedAgent` reliably when an agent executes inside an isolated worktree (never guessing attribution on shared trees).
- Conflict detection across active worktrees/branches and workspace-mismatch warnings on native conversation resume.
- User-approved merge/review workflow—never silently merging, resetting, or discarding user branches.

## 3. Acceptance Criteria
- Parallel file-editing agents operate in separate Git worktrees without overwriting each other's changes.
- File Explorer and Git Changes clearly show which agent modified which files in isolated worktrees.
- All destructive or merge Git operations require explicit user confirmation.
