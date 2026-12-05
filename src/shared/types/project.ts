export interface GitWorkingTreeStatus {
  isGitRepo: boolean;
  branch: string | null;
  ahead: number;
  behind: number;
  stagedCount: number;
  modifiedCount: number;
  untrackedCount: number;
  isDirty: boolean;
  checkedAt: string;
}

export interface ProjectWorktreeInfo {
  path: string;
  branch: string | null;
  headCommit: string | null;
  isMain: boolean;
}

export interface ProjectMetadata {
  id: string;
  name: string;
  rootPath: string;
  defaultBranch: string | null;
  gitStatus: GitWorkingTreeStatus | null;
  worktrees: ProjectWorktreeInfo[];
  addedAt: string;
  lastOpenedAt: string;
}

export interface AddProjectInput {
  rootPath: string;
  name?: string;
}

export interface CreateWorktreeInput {
  projectId: string;
  branchName: string;
  worktreePath: string;
  baseBranch?: string;
  userConfirmed: boolean;
}
