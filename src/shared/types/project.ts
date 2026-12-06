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

export interface ProjectRegistryState {
  projects: ProjectMetadata[];
  activeProjectId: string | null;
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

export interface FileTreeNode {
  name: string;
  relativePath: string;
  kind: 'directory' | 'file';
  isIgnored: boolean;
  isProtected: boolean;
  sizeBytes: number | null;
}

export interface ListDirectoryRequest {
  projectId: string;
  relativeDir: string;
  includeIgnored?: boolean;
}

export interface ListDirectoryResult {
  projectId: string;
  relativeDir: string;
  entries: FileTreeNode[];
  totalCount: number;
  truncated: boolean;
}

export interface ReadFileRequest {
  projectId: string;
  relativePath: string;
}

export type FilePreviewStatus =
  | 'ok'
  | 'binary'
  | 'too_large'
  | 'protected'
  | 'unsupported'
  | 'not_found';

export interface ReadFileResult {
  projectId: string;
  relativePath: string;
  absolutePath: string;
  status: FilePreviewStatus;
  content: string | null;
  languageHint: string | null;
  sizeBytes: number;
  reason?: string;
}

export interface WriteFileRequest {
  projectId: string;
  relativePath: string;
  content: string;
}

export interface WriteFileResult {
  projectId: string;
  relativePath: string;
  absolutePath: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface CreateEntryRequest {
  projectId: string;
  relativePath: string;
  kind: 'file' | 'directory';
  content?: string;
}

export interface CreateEntryResult {
  projectId: string;
  relativePath: string;
  kind: 'file' | 'directory';
}

export interface RenameEntryRequest {
  projectId: string;
  oldRelativePath: string;
  newRelativePath: string;
}

export interface RenameEntryResult {
  projectId: string;
  oldRelativePath: string;
  newRelativePath: string;
}

export interface DeleteEntryRequest {
  projectId: string;
  relativePath: string;
}

export type GitChangeKind =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'untracked'
  | 'conflicted';

/**
 * Attribution hook reserved for Phases 3B–5 when reliable provenance exists
 * (e.g., isolated git worktrees or structured agent tool-call events).
 * Must remain null when multiple agents share one working tree.
 */
export interface AgentFileAttribution {
  agentInstanceId: string;
  agentDisplayName: string;
  source: 'worktree' | 'tool-event';
  updatedAt: string;
}

export interface GitFileChange {
  relativePath: string;
  oldRelativePath?: string;
  kind: GitChangeKind;
  staged: boolean;
  attributedAgent?: AgentFileAttribution | null;
}

export interface WorkspaceGitStatusResult {
  status: GitWorkingTreeStatus;
  changes: GitFileChange[];
}

export interface GitDiffRequest {
  projectId: string;
  relativePath: string;
  staged?: boolean;
}

export interface GitDiffLine {
  type: 'context' | 'add' | 'del';
  content: string;
  oldLineNumber: number | null;
  newLineNumber: number | null;
}

export interface GitDiffHunk {
  header: string;
  lines: GitDiffLine[];
}

export interface GitDiffResult {
  projectId: string;
  relativePath: string;
  staged: boolean;
  status: 'ok' | 'binary' | 'empty' | 'too_large' | 'protected' | 'not_git_repo';
  hunks: GitDiffHunk[];
  rawDiff: string;
  reason?: string;
}

export interface WorkspaceChangedEvent {
  projectId: string;
  changedDirs: string[];
  changedPaths: string[];
  timestamp: string;
}
