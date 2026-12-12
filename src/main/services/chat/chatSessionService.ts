import crypto from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type {
  AgentEnvironmentSlot,
  ChatMessage,
  ChatThread,
  ProviderId,
  SubmitChatPromptResult,
  WorkflowRecord,
} from '@shared/types';
import type { AgentActivityService } from '../activity/agentActivityService';
import type { AgentEnvironmentManager } from '../agent/agentEnvironmentManager';
import { AppLogger } from '../logging/logger';
import { JsonStorageRepository } from '../persistence/jsonRepository';
import type { ProjectWorkspaceService } from '../project/projectWorkspaceService';

const chatMessageSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  projectId: z.string(),
  role: z.enum(['user', 'agent', 'system']),
  authorLabel: z.string(),
  providerId: z.string().nullable().optional(),
  status: z.enum(['pending', 'in_progress', 'completed', 'needs_input', 'error']),
  content: z.string(),
  detail: z.string().nullable().optional(),
  unauthenticatedProviders: z.array(z.string()).optional(),
  workflowId: z.string().uuid().nullable().optional(),
  createdAt: z.string(),
});

const chatThreadSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  messages: z.array(chatMessageSchema),
});

function loginCommandHint(providerId: ProviderId): string {
  switch (providerId) {
    case 'antigravity':
      return 'agy acp --login';
    case 'codex':
      return 'codex login';
    case 'opencode':
      return 'opencode auth login';
    default:
      return `${providerId} login`;
  }
}

function formatAuthSegment(slot: AgentEnvironmentSlot): string {
  switch (slot.authState) {
    case 'authenticated':
      if (slot.authMethod === 'chatgpt') {
        return 'Authenticated (ChatGPT)';
      }
      if (slot.authMethod === 'api_key') {
        return 'Authenticated (API key)';
      }
      return 'Authenticated';
    case 'unauthenticated':
      return `Unauthenticated (run \`${loginCommandHint(slot.providerId)}\`)`;
    case 'rate_limited':
      return 'Authenticated (rate limited)';
    case 'check_failed':
      return `Auth check failed${slot.detail ? `: ${slot.detail}` : ''}`;
    case 'check_unavailable':
      return 'Auth check unavailable';
    case 'unknown':
    default:
      if (slot.readiness?.thirdPartyIntegrations === 'none') {
        if (slot.readiness.envVarConfigDetected) {
          return 'No external integrations (env provider config detected; auth unverified)';
        }
        if (slot.readiness.builtInOrLocalModelsAvailable) {
          return 'No external integrations (built-in/local models available; auth unverified)';
        }
        return 'No external integrations (auth unverified)';
      }
      return 'Auth status unverified';
  }
}

function formatTerminalSegment(slot: AgentEnvironmentSlot): string {
  if (slot.executionState === 'executing_task') {
    return 'Executing task';
  }
  switch (slot.terminalState) {
    case 'cli_running':
      return 'CLI running (idle)';
    case 'shell_running':
      return 'Shell open (idle)';
    case 'starting':
      return 'Starting CLI';
    case 'exited':
      return 'CLI exited';
    case 'error':
      return 'CLI process error';
    case 'not_created':
    default:
      return 'CLI not launched';
  }
}

function formatSlotStatusLine(slot: AgentEnvironmentSlot): string {
  const prefix = `- ${slot.displayName} (${slot.defaultRoleLabel})`;

  if (slot.installState === 'missing') {
    return `${prefix}: Not installed`;
  }
  if (slot.installState === 'probe_error') {
    return `${prefix}: CLI probe error${slot.detail ? ` — ${slot.detail}` : ''}`;
  }
  if (slot.installState === 'checking') {
    return `${prefix}: Checking CLI...`;
  }

  const parts: string[] = [
    slot.version ? `Installed (v${slot.version})` : 'Installed',
    formatAuthSegment(slot),
    formatTerminalSegment(slot),
  ];

  if (
    (slot.authState === 'authenticated' || slot.terminalState === 'cli_running') &&
    slot.modelVerificationState === 'unverified'
  ) {
    parts.push('Model unverified');
  } else if (slot.modelVerificationState === 'failed') {
    parts.push('Model check failed');
  }

  const warningNote = slot.diagnosticWarning ? ` [Note: ${slot.diagnosticWarning}]` : '';
  return `${prefix}: ${parts.join(' · ')}${warningNote}`;
}

export interface ChatSessionDependencies {
  storageDir: string;
  projectWorkspaceService: ProjectWorkspaceService;
  agentEnvironmentManager: AgentEnvironmentManager;
  agentActivityService: AgentActivityService;
}

/**
 * Persists project-scoped UI conversation threads (`chat-sessions/<projectId>.json`)
 * and reports grounded environment readiness without implementing Phase 4's
 * multi-agent planner or orchestration engine.
 */
export class ChatSessionService {
  private readonly logger = new AppLogger('chat:sessions');
  private readonly repos = new Map<string, JsonStorageRepository<ChatThread>>();

  constructor(private readonly deps: ChatSessionDependencies) {}

  private getRepository(projectId: string, projectName?: string): JsonStorageRepository<ChatThread> {
    const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
    const existing = this.repos.get(safeId);
    if (existing) {
      return existing;
    }

    const filePath = path.join(this.deps.storageDir, 'chat-sessions', `${safeId}.json`);
    const repo = new JsonStorageRepository<ChatThread>(filePath, chatThreadSchema, () => {
      const now = new Date().toISOString();
      return {
        schemaVersion: 1,
        id: crypto.randomUUID(),
        projectId,
        title: projectName ? `${projectName} Chat` : 'Workspace Chat',
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
    });
    this.repos.set(safeId, repo);
    return repo;
  }

  async getThread(projectId: string): Promise<ChatThread> {
    const project = await this.deps.projectWorkspaceService.getProjectOrThrow(projectId);
    const repo = this.getRepository(project.id, project.name);
    const thread = await repo.load();
    return { ...thread, messages: [...thread.messages] };
  }

  async clearThread(projectId: string): Promise<ChatThread> {
    const project = await this.deps.projectWorkspaceService.getProjectOrThrow(projectId);
    const repo = this.getRepository(project.id, project.name);
    const existing = await repo.load();
    const next: ChatThread = {
      ...existing,
      messages: [],
      updatedAt: new Date().toISOString(),
    };
    await repo.save(next);
    return { ...next, messages: [] };
  }

  async submitPrompt(params: {
    projectId: string;
    prompt: string;
    targetProviderId?: ProviderId | null;
  }): Promise<SubmitChatPromptResult> {
    const trimmed = params.prompt.trim();
    if (!trimmed) {
      throw new Error('Prompt message cannot be empty.');
    }

    const project = await this.deps.projectWorkspaceService.getProjectOrThrow(params.projectId);
    const repo = this.getRepository(project.id, project.name);
    const thread = await repo.load();
    const now = new Date().toISOString();

    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      projectId: project.id,
      role: 'user',
      authorLabel: 'You',
      providerId: params.targetProviderId ?? null,
      status: 'completed',
      content: trimmed,
      createdAt: now,
    };

    const slots = await this.deps.agentEnvironmentManager.ensureProjectEnvironments(project);
    const responseMessage = this.buildEnvironmentStatusResponse(
      thread.id,
      project.id,
      project.name,
      slots,
      params.targetProviderId ?? null,
    );

    const nextThread: ChatThread = {
      ...thread,
      messages: [...thread.messages, userMessage, responseMessage],
      updatedAt: responseMessage.createdAt,
    };
    await repo.save(nextThread);

    this.logger.info('Recorded workspace chat prompt', {
      projectId: project.id,
      targetProviderId: params.targetProviderId ?? 'auto',
      responseStatus: responseMessage.status,
    });

    return {
      thread: { ...nextThread, messages: [...nextThread.messages] },
      userMessage,
      responseMessage,
    };
  }

  async appendWorkflowReference(params: {
    projectId: string;
    userPrompt?: string;
    workflow: WorkflowRecord;
    summaryMessage?: string;
  }): Promise<ChatThread> {
    const project = await this.deps.projectWorkspaceService.getProjectOrThrow(params.projectId);
    const repo = this.getRepository(project.id, project.name);
    const thread = await repo.load();
    const now = new Date().toISOString();
    const addedMessages: ChatMessage[] = [];

    const trimmedPrompt = params.userPrompt?.trim();
    if (trimmedPrompt) {
      addedMessages.push({
        id: crypto.randomUUID(),
        threadId: thread.id,
        projectId: project.id,
        role: 'user',
        authorLabel: 'You',
        providerId: null,
        status: 'completed',
        content: trimmedPrompt,
        createdAt: now,
      });
    }

    const modeLabel =
      params.workflow.mode === 'coordinator' ? 'Coordinator Draft' : 'Manual Workflow';
    const summaryContent =
      params.summaryMessage?.trim() ||
      `${modeLabel}: "${params.workflow.title}" (${params.workflow.tasks.length} task(s)). Review and approve below before execution.`;

    addedMessages.push({
      id: crypto.randomUUID(),
      threadId: thread.id,
      projectId: project.id,
      role: 'agent',
      authorLabel:
        params.workflow.mode === 'coordinator' ? 'Coordinator Agent' : 'Workflow Builder',
      providerId: null,
      status: 'completed',
      content: summaryContent,
      workflowId: params.workflow.id,
      createdAt: new Date().toISOString(),
    });

    const nextThread: ChatThread = {
      ...thread,
      messages: [...thread.messages, ...addedMessages],
      updatedAt: addedMessages[addedMessages.length - 1]!.createdAt,
    };
    await repo.save(nextThread);

    this.logger.info('Recorded workflow reference in workspace chat', {
      projectId: project.id,
      workflowId: params.workflow.id,
      mode: params.workflow.mode,
    });

    return { ...nextThread, messages: [...nextThread.messages] };
  }

  private buildEnvironmentStatusResponse(
    threadId: string,
    projectId: string,
    projectName: string,
    slots: AgentEnvironmentSlot[],
    targetProviderId: ProviderId | null,
  ): ChatMessage {
    const targetSlots = targetProviderId
      ? slots.filter((s) => s.providerId === targetProviderId)
      : slots;

    const runningCliSlots = targetSlots.filter(
      (s) =>
        s.installState === 'installed' &&
        (s.terminalState === 'cli_running' || s.terminalState === 'starting'),
    );
    const authenticatedSlots = targetSlots.filter(
      (s) => s.installState === 'installed' && s.authState === 'authenticated',
    );
    const missingSlots = targetSlots.filter((s) => s.installState === 'missing');
    const unauthSlots = targetSlots.filter(
      (s) =>
        s.installState === 'installed' &&
        s.authState === 'unauthenticated' &&
        s.readiness?.authRequirement !== 'optional' &&
        s.readiness?.authRequirement !== 'none',
    );
    const checkFailedSlots = targetSlots.filter(
      (s) => s.installState === 'installed' && s.authState === 'check_failed',
    );

    const statusLines = targetSlots.map(formatSlotStatusLine);

    let status: ChatMessage['status'] = 'completed';
    let headline = '';

    if (targetSlots.length === 0) {
      status = 'error';
      headline = 'No matching agent environment found for this workspace.';
    } else if (runningCliSlots.length === 0 && missingSlots.length === targetSlots.length) {
      status = 'error';
      headline = 'Selected agent CLI is not installed on this machine.';
    } else if (authenticatedSlots.length === 0 && unauthSlots.length > 0 && runningCliSlots.length === 0) {
      status = 'needs_input';
      headline =
        'Authentication required before the selected provider CLI can be initialized.';
    } else if (
      runningCliSlots.length === 0 &&
      checkFailedSlots.length > 0 &&
      unauthSlots.length === 0
    ) {
      status = 'error';
      headline = 'Unable to verify provider authentication status.';
    } else {
      status = unauthSlots.length > 0 ? 'needs_input' : 'completed';
      headline =
        `Saved to ${projectName} conversation history (${runningCliSlots.length}/${targetSlots.length} CLI terminal(s) active; ${authenticatedSlots.length}/${targetSlots.length} authenticated). ` +
        `Autonomous planning, delegation, and inter-agent handoffs activate in Phase 4; open Dev Terminals anytime to interact with an initialized provider CLI directly.`;
    }

    const authHints = unauthSlots.map(
      (s) => `${s.displayName}: run \`${loginCommandHint(s.providerId)}\``,
    );
    const detail =
      authHints.length > 0
        ? `Login required — ${authHints.join(' · ')}. Then click Refresh Status.`
        : null;

    return {
      id: crypto.randomUUID(),
      threadId,
      projectId,
      role: 'agent',
      authorLabel: targetProviderId
        ? (targetSlots[0]?.displayName ?? targetProviderId)
        : 'Workspace Coordinator',
      providerId: targetProviderId,
      status,
      content: `${headline}\n\nProvider Status:\n${statusLines.join('\n')}`,
      detail,
      unauthenticatedProviders: unauthSlots.map((s) => s.providerId),
      createdAt: new Date().toISOString(),
    };
  }
}
