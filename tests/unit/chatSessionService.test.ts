import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentEnvironmentSlot } from '@shared/types';
import {
  optionalProjectScopeSchema,
  projectScopeSchema,
  submitChatPromptSchema,
} from '@main/ipc/workspaceCollabHandlers';
import { AgentActivityService } from '@main/services/activity/agentActivityService';
import type { AgentEnvironmentManager } from '@main/services/agent/agentEnvironmentManager';
import { ChatSessionService } from '@main/services/chat/chatSessionService';
import { ProjectFileService } from '@main/services/project/projectFileService';
import { ProjectGitService } from '@main/services/project/projectGitService';
import { ProjectWorkspaceService } from '@main/services/project/projectWorkspaceService';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('Phase 3C ChatSessionService & Collab IPC Validation', () => {
  it('persists project-scoped conversation threads, interacts cleanly with environment readiness, and validates IPC schemas', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-chat-'));
    const repoDir = path.join(dir, 'repo-one');
    await fs.mkdir(repoDir, { recursive: true });
    tempDirs.push(dir);

    const gitService = new ProjectGitService(new ProjectFileService());
    const workspaceService = ProjectWorkspaceService.createFromDirectory(dir, gitService);
    const project = await workspaceService.add({ rootPath: repoDir, name: 'Repo One' });

    const mockSlots: AgentEnvironmentSlot[] = [
      {
        id: `${project.id}::antigravity`,
        projectId: project.id,
        providerId: 'antigravity',
        displayName: 'Antigravity',
        defaultRoleLabel: 'Builder',
        workingDirectory: repoDir,
        terminalId: 'term-agy',
        installed: true,
        executablePath: '/opt/homebrew/bin/agy',
        status: 'ready',
        detail: 'Ready',
        updatedAt: new Date().toISOString(),
      },
      {
        id: `${project.id}::codex`,
        projectId: project.id,
        providerId: 'codex',
        displayName: 'Codex CLI',
        defaultRoleLabel: 'Researcher',
        workingDirectory: repoDir,
        terminalId: null,
        installed: false,
        executablePath: null,
        status: 'unavailable',
        detail: 'Codex CLI not installed',
        updatedAt: new Date().toISOString(),
      },
    ];

    const activityService = new AgentActivityService();
    const fakeEnvManager = {
      ensureProjectEnvironments: vi.fn(async () => mockSlots),
    } as unknown as AgentEnvironmentManager;

    const chatService1 = new ChatSessionService({
      storageDir: dir,
      projectWorkspaceService: workspaceService,
      agentEnvironmentManager: fakeEnvManager,
      agentActivityService: activityService,
    });

    const res = await chatService1.submitPrompt({
      projectId: project.id,
      prompt: 'Analyze authentication flow',
    });

    expect(res.userMessage.role).toBe('user');
    expect(res.responseMessage.role).toBe('agent');
    expect(res.responseMessage.status).toBe('completed');
    expect(res.responseMessage.content).toContain('Antigravity (Builder): ready');
    expect(res.responseMessage.content).toContain('Codex CLI (Researcher): unavailable');
    expect(activityService.list(project.id)[0]?.status).toBe('waiting');

    // Targeting unavailable Codex reports error honestly
    const codexRes = await chatService1.submitPrompt({
      projectId: project.id,
      prompt: 'Run research via codex',
      targetProviderId: 'codex',
    });
    expect(codexRes.responseMessage.status).toBe('error');

    // Reload from disk in fresh instance
    const chatService2 = new ChatSessionService({
      storageDir: dir,
      projectWorkspaceService: workspaceService,
      agentEnvironmentManager: fakeEnvManager,
      agentActivityService: activityService,
    });
    const loaded = await chatService2.getThread(project.id);
    expect(loaded.messages).toHaveLength(4);

    const cleared = await chatService2.clearThread(project.id);
    expect(cleared.messages).toHaveLength(0);

    // IPC Zod schema checks
    const pid = crypto.randomUUID();
    expect(projectScopeSchema.safeParse({ projectId: pid }).success).toBe(true);
    expect(optionalProjectScopeSchema.safeParse({}).success).toBe(true);
    expect(
      submitChatPromptSchema.safeParse({ projectId: pid, prompt: 'Build login', targetProviderId: null })
        .success,
    ).toBe(true);
    expect(
      submitChatPromptSchema.safeParse({ projectId: pid, prompt: '   ' }).success,
    ).toBe(false);
    expect(
      submitChatPromptSchema.safeParse({ projectId: pid, prompt: 'Hi', extra: true }).success,
    ).toBe(false);
  });
});
