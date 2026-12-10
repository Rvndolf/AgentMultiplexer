/**
 * Navigation sections in the AgentMultiplexer desktop shell.
 */
export const NAV_SECTIONS = [
  'overview',
  'workspace',
  'terminals',
  'agents',
  'tasks',
  'projects',
  'settings',
] as const;

export type NavSection = (typeof NAV_SECTIONS)[number];

/**
 * Validated IPC channels between the Electron main process and renderer.
 * All renderer-to-main calls use invoke/handle; main-to-renderer streams use send/on.
 */
export const IPC_CHANNELS = {
  // App & Preferences
  APP_GET_INFO: 'app:get-info',
  APP_DETECT_SHELLS: 'app:detect-shells',
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  DIALOG_SELECT_DIRECTORY: 'dialog:select-directory',

  // Terminals (Phase 2)
  TERMINAL_CREATE: 'terminal:create',
  TERMINAL_LIST: 'terminal:list',
  TERMINAL_RENAME: 'terminal:rename',
  TERMINAL_WRITE: 'terminal:write',
  TERMINAL_RESIZE: 'terminal:resize',
  TERMINAL_KILL: 'terminal:kill',
  TERMINAL_DATA: 'terminal:data',
  TERMINAL_EXIT: 'terminal:exit',
  TERMINAL_STATUS: 'terminal:status',

  // Providers, Accounts & Conversations (Phase 3B)
  PROVIDER_DETECT_ALL: 'provider:detect-all',
  PROVIDER_LAUNCH_TERMINAL: 'provider:launch-terminal',
  ACCOUNT_LIST: 'account:list',
  ACCOUNT_ADD: 'account:add',
  ACCOUNT_UPDATE: 'account:update',
  ACCOUNT_REMOVE: 'account:remove',
  ACCOUNT_CHECK_STATUS: 'account:check-status',
  ACCOUNT_LAUNCH_LOGIN: 'account:launch-login',
  CONVERSATION_LIST: 'conversation:list',
  CONVERSATION_DISCOVER: 'conversation:discover',
  CONVERSATION_RESUME: 'conversation:resume',

  // Agent Environments, Activity & Chat (Phase 3C)
  ENV_ENSURE_PROJECT: 'env:ensure-project',
  ENV_REFRESH_PROJECT: 'env:refresh-project',
  ENV_LAUNCH_LOGIN: 'env:launch-login',
  ENV_LIST: 'env:list',
  ENV_UPDATED: 'env:updated',
  ACTIVITY_LIST: 'activity:list',
  ACTIVITY_UPDATED: 'activity:updated',
  CHAT_GET_THREAD: 'chat:get-thread',
  CHAT_SUBMIT_PROMPT: 'chat:submit-prompt',
  CHAT_CLEAR_THREAD: 'chat:clear-thread',

  // Tasks (Phase 4 legacy stubs — keep untouched)
  TASK_LIST: 'task:list',
  TASK_CREATE: 'task:create',
  TASK_UPDATE: 'task:update',
  TASK_DELETE: 'task:delete',
  TASK_ASSIGN: 'task:assign',
  TASK_START: 'task:start',
  TASK_CANCEL: 'task:cancel',
  TASK_RESUBMIT_RECOVERY: 'task:resubmit-recovery',
  TASK_UPDATED: 'task:updated',

  // Coordinator (Phase 4 Milestone 5.2)
  COORDINATOR_GET_STATUS: 'coordinator:get-status',
  COORDINATOR_SET_API_KEY: 'coordinator:set-api-key',
  COORDINATOR_REMOVE_API_KEY: 'coordinator:remove-api-key',
  COORDINATOR_TEST_CONNECTION: 'coordinator:test-connection',
  COORDINATOR_GET_USAGE_SUMMARY: 'coordinator:get-usage-summary',
  COORDINATOR_RESET_USAGE: 'coordinator:reset-usage',

  // Orchestration (Phase 4 Milestone 5.2)
  ORCHESTRATION_LIST_ROLES: 'orchestration:list-roles',
  ORCHESTRATION_GET_RECOVERY_SUMMARY: 'orchestration:get-recovery-summary',
  ORCHESTRATION_LIST_WORKFLOWS: 'orchestration:list-workflows',
  ORCHESTRATION_GET_WORKFLOW: 'orchestration:get-workflow',
  ORCHESTRATION_GENERATE_DRAFT: 'orchestration:generate-draft',
  ORCHESTRATION_CREATE_MANUAL_DRAFT: 'orchestration:create-manual-draft',
  ORCHESTRATION_PREVIEW_ROUTING: 'orchestration:preview-routing',
  ORCHESTRATION_APPROVE_WORKFLOW: 'orchestration:approve-workflow',
  ORCHESTRATION_DISCARD_DRAFT: 'orchestration:discard-draft',
  ORCHESTRATION_APPROVE_TASK: 'orchestration:approve-task',
  ORCHESTRATION_START_WORKFLOW: 'orchestration:start-workflow',
  ORCHESTRATION_PAUSE_WORKFLOW: 'orchestration:pause-workflow',
  ORCHESTRATION_RESUME_WORKFLOW: 'orchestration:resume-workflow',
  ORCHESTRATION_CANCEL_WORKFLOW: 'orchestration:cancel-workflow',
  ORCHESTRATION_CANCEL_TASK: 'orchestration:cancel-task',
  ORCHESTRATION_RETRY_TASK: 'orchestration:retry-task',
  ORCHESTRATION_RESUME_REVISION_TASK: 'orchestration:resume-revision-task',
  ORCHESTRATION_WORKFLOW_UPDATED: 'orchestration:workflow-updated',
  ORCHESTRATION_EXECUTION_EVENT: 'orchestration:execution-event',
  ORCHESTRATION_RECOVERY_SUMMARY: 'orchestration:recovery-summary',

  // Projects & Workspace (Phase 3A + Phase 5 worktrees)
  PROJECT_LIST: 'project:list',
  PROJECT_ADD: 'project:add',
  PROJECT_REMOVE: 'project:remove',
  PROJECT_SET_ACTIVE: 'project:set-active',
  PROJECT_GIT_STATUS: 'project:git-status',
  PROJECT_CREATE_WORKTREE: 'project:create-worktree',
  WORKSPACE_LIST_DIR: 'workspace:list-dir',
  WORKSPACE_READ_FILE: 'workspace:read-file',
  WORKSPACE_WRITE_FILE: 'workspace:write-file',
  WORKSPACE_CREATE_ENTRY: 'workspace:create-entry',
  WORKSPACE_RENAME_ENTRY: 'workspace:rename-entry',
  WORKSPACE_DELETE_ENTRY: 'workspace:delete-entry',
  WORKSPACE_GIT_CHANGES: 'workspace:git-changes',
  WORKSPACE_GIT_DIFF: 'workspace:git-diff',
  WORKSPACE_WATCH_PROJECT: 'workspace:watch-project',
  WORKSPACE_CHANGED: 'workspace:changed',

  // MCP (Phase 6)
  MCP_CHECK_STATUS: 'mcp:check-status',
  MCP_UPDATE_CONFIG: 'mcp:update-config',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
