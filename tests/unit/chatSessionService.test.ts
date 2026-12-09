import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentEnvironmentSlot } from '@shared/types';
import {
  launchEnvLoginSchema,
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

describe('Phase 3C.1 ChatSessionService & Collab IPC Validation', () => {
  it('persists project-scoped conversation threads, reports grounded non-path status without fake Phase 4 activity, and validates IPC schemas', async () => {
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
        version: '1.5.27',
        executablePath: '/opt/homebrew/bin/agy',
        installState: 'installed',
        authState: 'authenticated',
        authMethod: 'cli_managed',
        authCheckedAt: new Date().toISOString(),
        terminalState: 'cli_running',
        executionState: 'idle',
        modelVerificationState: 'unverified',
        diagnosticWarning: null,
        detail: 'Antigravity authentication verified.',
        updatedAt: new Date().toISOString(),
      },
      {
        id: `${project.id}::codex`,
        projectId: project.id,
        providerId: 'codex',
        displayName: 'Codex CLI',
        defaultRoleLabel: 'Researcher',
        workingDirectory: repoDir,
        terminalId: 'term-codex',
        version: '0.174.0',
        executablePath: '/opt/homebrew/bin/codex',
        installState: 'installed',
        authState: 'authenticated',
        authMethod: 'chatgpt',
        authCheckedAt: new Date().toISOString(),
        terminalState: 'cli_running',
        executionState: 'idle',
        modelVerificationState: 'unverified',
        diagnosticWarning:
          'Running without the shared background server: GCP sign-in requires embedded mode.',
        detail: 'Logged in using ChatGPT',
        updatedAt: new Date().toISOString(),
      },
      {
        id: `${project.id}::opencode`,
        projectId: project.id,
        providerId: 'opencode',
        displayName: 'OpenCode',
        defaultRoleLabel: 'Review & Docs',
        workingDirectory: repoDir,
        terminalId: null,
        version: '2.4.5',
        executablePath: '/opt/homebrew/bin/opencode',
        installState: 'installed',
        authState: 'unauthenticated',
        authMethod: null,
        authCheckedAt: new Date().toISOString(),
        terminalState: 'not_created',
        executionState: 'idle',
        modelVerificationState: 'unverified',
        diagnosticWarning: null,
        detail: 'No OpenCode credentials configured.',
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
    expect(res.responseMessage.status).toBe('needs_input');
    expect(res.responseMessage.content).toContain(
      'Antigravity (Builder): Installed (v1.5.27) · Authenticated · CLI running (idle) · Model unverified',
    );
    expect(res.responseMessage.content).toContain(
      'Codex CLI (Researcher): Installed (v0.174.0) · Authenticated (ChatGPT) · CLI running (idle) · Model unverified',
    );
    expect(res.responseMessage.content).toContain('GCP sign-in requires embedded mode');
    expect(res.responseMessage.content).toContain(
      'OpenCode (Review & Docs): Installed (v2.4.5) · Unauthenticated (run `opencode auth login`) · CLI not launched',
    );
    // Does not leak filesystem executable paths into ordinary chat prose
    expect(res.responseMessage.content).not.toContain('/opt/homebrew/bin/');
    expect(res.responseMessage.unauthenticatedProviders).toEqual(['opencode']);
    // Never fabricates queued Phase 4 dispatch activity
    expect(activityService.list(project.id)).toHaveLength(0);

    // Targeting unauthenticated OpenCode returns needs_input cleanly
    const ocRes = await chatService1.submitPrompt({
      projectId: project.id,
      prompt: 'Run review via opencode',
      targetProviderId: 'opencode',
    });
    expect(ocRes.responseMessage.status).toBe('needs_input');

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
    expect(launchEnvLoginSchema.safeParse({ projectId: pid, providerId: 'codex' }).success).toBe(
      true,
    );
    expect(
      launchEnvLoginSchema.safeParse({ projectId: pid, providerId: 'codex', extra: true }).success,
    ).toBe(false);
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

  it('reports running OpenCode with built-in models (no external integrations) and probe-failure diagnostics accurately', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-chat-oc-'));
    const repoDir = path.join(dir, 'repo-oc');
    await fs.mkdir(repoDir, { recursive: true });
    tempDirs.push(dir);

    const gitService = new ProjectGitService(new ProjectFileService());
    const workspaceService = ProjectWorkspaceService.createFromDirectory(dir, gitService);
    const project = await workspaceService.add({ rootPath: repoDir, name: 'Repo OC' });

    const slots: AgentEnvironmentSlot[] = [
      {
        id: `${project.id}::opencode`,
        projectId: project.id,
        providerId: 'opencode',
        displayName: 'OpenCode',
        defaultRoleLabel: 'Review & Docs',
        workingDirectory: repoDir,
        terminalId: 'term-oc',
        version: '2.4.5',
        executablePath: '/opt/homebrew/bin/opencode',
        installState: 'installed',
        authState: 'unknown',
        authMethod: null,
        authCheckedAt: new Date().toISOString(),
        terminalState: 'cli_running',
        executionState: 'idle',
        modelVerificationState: 'unverified',
        readiness: {
          authRequirement: 'optional',
          launchEligible: true,
          thirdPartyIntegrations: 'none',
          builtInOrLocalModelsAvailable: true,
          discoverableModelCount: 2,
        },
        diagnosticWarning: null,
        detail: 'No third-party OpenCode integrations configured.',
        updatedAt: new Date().toISOString(),
      },
    ];

    const chatService = new ChatSessionService({
      storageDir: dir,
      projectWorkspaceService: workspaceService,
      agentEnvironmentManager: {
        ensureProjectEnvironments: vi.fn(async () => slots),
      } as unknown as AgentEnvironmentManager,
      agentActivityService: new AgentActivityService(),
    });

    const res = await chatService.submitPrompt({
      projectId: project.id,
      prompt: 'Check OpenCode readiness',
      targetProviderId: 'opencode',
    });
    expect(res.responseMessage.status).toBe('completed');
    expect(res.responseMessage.unauthenticatedProviders).toEqual([]);
    expect(res.responseMessage.content).toContain(
      'OpenCode (Review & Docs): Installed (v2.4.5) · No external integrations (built-in/local models available; auth unverified) · CLI running (idle) · Model unverified',
    );
  });
});
