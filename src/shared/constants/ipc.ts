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

  // Agents (Phase 3B)
  AGENT_DETECT_PROVIDERS: 'agent:detect-providers',
  AGENT_LIST_SESSIONS: 'agent:list-sessions',
  AGENT_LAUNCH: 'agent:launch',
  AGENT_STOP: 'agent:stop',
  AGENT_SEND_INPUT: 'agent:send-input',
  AGENT_EVENT: 'agent:event',

  // Tasks (Phase 4)
  TASK_LIST: 'task:list',
  TASK_CREATE: 'task:create',
  TASK_UPDATE: 'task:update',
  TASK_DELETE: 'task:delete',
  TASK_ASSIGN: 'task:assign',
  TASK_START: 'task:start',
  TASK_CANCEL: 'task:cancel',
  TASK_RESUBMIT_RECOVERY: 'task:resubmit-recovery',
  TASK_UPDATED: 'task:updated',

  // Projects & Workspace (Phase 3A + Phase 5 worktrees)
  PROJECT_LIST: 'project:list',
  PROJECT_ADD: 'project:add',
  PROJECT_REMOVE: 'project:remove',
  PROJECT_SET_ACTIVE: 'project:set-active',
  PROJECT_GIT_STATUS: 'project:git-status',
  PROJECT_CREATE_WORKTREE: 'project:create-worktree',
  WORKSPACE_LIST_DIR: 'workspace:list-dir',
  WORKSPACE_READ_FILE: 'workspace:read-file',
  WORKSPACE_GIT_CHANGES: 'workspace:git-changes',
  WORKSPACE_GIT_DIFF: 'workspace:git-diff',
  WORKSPACE_WATCH_PROJECT: 'workspace:watch-project',
  WORKSPACE_CHANGED: 'workspace:changed',

  // MCP (Phase 6)
  MCP_CHECK_STATUS: 'mcp:check-status',
  MCP_UPDATE_CONFIG: 'mcp:update-config',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
