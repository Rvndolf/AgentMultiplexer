import crypto from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type {
  AgentEnvironmentSlot,
  ChatMessage,
  ChatThread,
  ProviderId,
  SubmitChatPromptResult,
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

export interface ChatSessionDependencies {
  storageDir: string;
  projectWorkspaceService: ProjectWorkspaceService;
  agentEnvironmentManager: AgentEnvironmentManager;
  agentActivityService: AgentActivityService;
}

/**
 * Persists project-scoped UI conversation threads (`chat-sessions/<projectId>.json`)
 * and connects prompt submission cleanly to workspace agent environments without
 * prematurely implementing Phase 4's multi-agent planner or orchestration engine.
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
      trimmed,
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

  private buildEnvironmentStatusResponse(
    threadId: string,
    projectId: string,
    projectName: string,
    prompt: string,
    slots: AgentEnvironmentSlot[],
    targetProviderId: ProviderId | null,
  ): ChatMessage {
    const targetSlots = targetProviderId
      ? slots.filter((s) => s.providerId === targetProviderId)
      : slots;

    const readySlots = targetSlots.filter((s) => s.status === 'ready' || s.status === 'running');
    const unavailableSlots = targetSlots.filter((s) => s.status === 'unavailable');
    const unauthSlots = targetSlots.filter((s) => s.status === 'unauthenticated');

    for (const slot of readySlots) {
      this.deps.agentActivityService.recordActivity({
        projectId,
        providerId: slot.providerId,
        displayName: slot.displayName,
        roleLabel: slot.defaultRoleLabel,
        taskSummary: `Prompt queued for Phase 4 dispatch (${slot.defaultRoleLabel})`,
        status: 'waiting',
        detail: prompt.slice(0, 120),
        terminalId: slot.terminalId,
      });
    }

    const statusLines = targetSlots.map(
      (s) => `- ${s.displayName} (${s.defaultRoleLabel}): ${s.status}${s.detail ? ` — ${s.detail}` : ''}`,
    );

    let status: ChatMessage['status'] = 'completed';
    let headline = `Recorded task for ${projectName}.`;

    if (targetSlots.length === 0) {
      status = 'error';
      headline = 'No matching agent environment found for this workspace.';
    } else if (readySlots.length === 0 && unauthSlots.length > 0) {
      status = 'needs_input';
      headline = 'Authentication required in the selected agent environment(s) before execution.';
    } else if (readySlots.length === 0 && unavailableSlots.length > 0) {
      status = 'error';
      headline = 'Selected agent CLI is not installed on this machine.';
    } else {
      headline =
        `Prompt saved to ${projectName} conversation history (${readySlots.length}/${targetSlots.length} agent environment(s) ready). ` +
        `Autonomous multi-agent planning and handoffs activate in Phase 4; open Dev Terminals anytime to interact with an initialized shell directly.`;
    }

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
      content: `${headline}\n\nEnvironment Status:\n${statusLines.join('\n')}`,
      detail: unauthSlots.length > 0 ? 'Login required via Agents -> Accounts or Dev Terminals.' : null,
      createdAt: new Date().toISOString(),
    };
  }
}
