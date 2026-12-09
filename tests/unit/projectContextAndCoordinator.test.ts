import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentEnvironmentSlot } from '@shared/types';
import type { AgentEnvironmentManager } from '@main/services/agent/agentEnvironmentManager';
import { ProviderRegistry } from '@main/services/agent/providerRegistry';
import { CoordinatorAgentService } from '@main/services/coordinator/coordinatorAgentService';
import type { CoordinatorProvider } from '@main/services/coordinator/coordinatorProvider';
import { CoordinatorProviderRegistry } from '@main/services/coordinator/coordinatorProviderRegistry';
import { ProjectContextManager } from '@main/services/orchestration/projectContextManager';
import { PreferencesService } from '@main/services/persistence/preferencesService';
import { ProjectFileService } from '@main/services/project/projectFileService';
import { ProjectGitService } from '@main/services/project/projectGitService';
import { ProjectWorkspaceService } from '@main/services/project/projectWorkspaceService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-p4m1-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('ProjectContextManager & CoordinatorAgentService', () => {
  it('gathers .gitignore-filtered, secret-free, byte-capped context from ProjectFileService and ProjectGitService', async () => {
    const dir = await makeTempDir();
    const repoDir = path.join(dir, 'sample-repo');
    await fs.mkdir(path.join(repoDir, 'src'), { recursive: true });
    await fs.mkdir(path.join(repoDir, 'ignored_dir'), { recursive: true });
    await fs.writeFile(path.join(repoDir, '.gitignore'), 'ignored_dir/\nlocal-secrets.json\n', 'utf8');
    await fs.writeFile(path.join(repoDir, 'package.json'), '{"name":"sample-repo"}\n', 'utf8');
    await fs.writeFile(path.join(repoDir, 'README.md'), '# Sample Repo\n', 'utf8');
    await fs.writeFile(path.join(repoDir, '.env'), 'SECRET_TOKEN=must_never_leak\n', 'utf8');
    await fs.writeFile(path.join(repoDir, 'local-secrets.json'), '{"apiKey":"ignored_secret"}\n', 'utf8');
    await fs.writeFile(path.join(repoDir, 'src', 'app.ts'), 'export const ok = true;\n'.repeat(100), 'utf8');
    await fs.writeFile(path.join(repoDir, 'src', 'utf8.ts'), 'const emoji = "🚀🔒✅";\n'.repeat(30), 'utf8');
    await fs.writeFile(path.join(repoDir, 'ignored_dir', 'noise.ts'), 'export const ignoredSecret = 1;', 'utf8');

    const fileService = new ProjectFileService();
    const gitService = new ProjectGitService(fileService);
    const workspaceService = ProjectWorkspaceService.createFromDirectory(dir, gitService);
    const project = await workspaceService.add({ rootPath: repoDir, name: 'Sample Repo' });

    const contextManager = new ProjectContextManager(fileService, gitService);
    const snapshot = await contextManager.buildContext(project, {
      relevantPaths: [
        '.env',
        'ignored_dir/noise.ts',
        'local-secrets.json',
        '../outside.txt',
        'src/utf8.ts',
        'src/app.ts',
      ],
      maxTotalBytes: 1024,
      maxFileBytes: 512,
    });

    expect(snapshot.directoryEntries).toContain('package.json');
    expect(snapshot.directoryEntries).not.toContain('ignored_dir/');
    expect(snapshot.directoryEntries).not.toContain('.env');

    // .env, .gitignore'd relevantPaths, and path traversal must be omitted without leaking
    expect(snapshot.omittedFiles).toContain('.env');
    expect(snapshot.omittedFiles).toContain('ignored_dir/noise.ts');
    expect(snapshot.omittedFiles).toContain('local-secrets.json');
    expect(snapshot.omittedFiles).toContain('../outside.txt');
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('must_never_leak');
    expect(serialized).not.toContain('ignored_secret');
    expect(serialized).not.toContain('ignoredSecret');
    expect(serialized).not.toContain('\uFFFD');
    expect(snapshot.totalBytes).toBeLessThanOrEqual(1024);
    expect(snapshot.truncated).toBe(true);
  });

  it('generates validated awaiting_approval draft workflows, rejects cyclic LLM plans, and supports manual fallback without credentials', async () => {
    const dir = await makeTempDir();
    const repoDir = path.join(dir, 'repo');
    await fs.mkdir(repoDir, { recursive: true });
    await fs.writeFile(path.join(repoDir, 'package.json'), '{"name":"repo"}\n', 'utf8');

    const fileService = new ProjectFileService();
    const gitService = new ProjectGitService(fileService);
    const workspaceService = ProjectWorkspaceService.createFromDirectory(dir, gitService);
    const project = await workspaceService.add({ rootPath: repoDir, name: 'Repo' });
    const prefs = PreferencesService.createFromDirectory(dir);

    const mockSlots: AgentEnvironmentSlot[] = [
      {
        id: `${project.id}::codex`,
        projectId: project.id,
        providerId: 'codex',
        displayName: 'Codex CLI',
        defaultRoleLabel: 'Researcher',
        workingDirectory: repoDir,
        terminalId: null,
        version: '0.174.0',
        executablePath: '/opt/homebrew/bin/codex',
        installState: 'installed',
        authState: 'authenticated',
        authMethod: 'chatgpt',
        authCheckedAt: new Date().toISOString(),
        terminalState: 'not_created',
        executionState: 'idle',
        modelVerificationState: 'unverified',
        readiness: { authRequirement: 'required', launchEligible: true },
        diagnosticWarning: null,
        detail: 'Logged in using ChatGPT',
        updatedAt: new Date().toISOString(),
      },
    ];
    const fakeEnvManager = {
      ensureProjectEnvironments: vi.fn(async () => mockSlots),
    } as unknown as AgentEnvironmentManager;

    let returnCycle = false;
    const fakeCoordinator: CoordinatorProvider = {
      id: 'anthropic',
      displayName: 'Anthropic',
      checkAvailability: async () => ({
        providerId: 'anthropic',
        displayName: 'Anthropic',
        configured: true,
        available: true,
        checkedAt: new Date().toISOString(),
        modelId: 'claude-sonnet-4-5',
        detail: 'Ready',
      }),
      generatePlan: async () => ({
        payload: returnCycle
          ? {
              title: 'Cyclic Plan',
              summary: 'Invalid cycle',
              risks: [],
              tasks: [
                {
                  id: 'a',
                  title: 'A',
                  description: 'A',
                  roleId: 'researcher',
                  priority: 'medium',
                  dependencies: ['b'],
                  acceptanceCriteria: ['Done'],
                  writeAccessRequired: false,
                },
                {
                  id: 'b',
                  title: 'B',
                  description: 'B',
                  roleId: 'developer',
                  priority: 'medium',
                  dependencies: ['a'],
                  acceptanceCriteria: ['Done'],
                  writeAccessRequired: true,
                },
              ],
            }
          : {
              title: 'Auth Workflow',
              summary: 'Research then build',
              risks: [],
              tasks: [
                {
                  id: 't1',
                  title: 'Research auth',
                  description: 'Inspect repo',
                  roleId: 'researcher',
                  priority: 'high',
                  dependencies: [],
                  acceptanceCriteria: ['Findings documented'],
                  writeAccessRequired: false,
                  recommendedProviderId: 'codex',
                },
              ],
            },
        usage: {
          id: 'u1',
          providerId: 'anthropic',
          modelId: 'claude-sonnet-4-5',
          operation: 'plan',
          inputTokens: 200,
          outputTokens: 100,
          estimatedCostUsd: 0.0021,
          durationMs: 120,
          success: true,
          timestamp: new Date().toISOString(),
        },
      }),
      evaluateResult: async () => ({
        payload: {
          verdict: 'approved',
          summary: 'Verified',
          criteriaResults: [{ criterion: 'Findings documented', met: true, evidence: 'Yes' }],
          revisionFeedback: null,
        },
        usage: {
          id: 'u2',
          providerId: 'anthropic',
          modelId: 'claude-sonnet-4-5',
          operation: 'evaluate',
          inputTokens: 100,
          outputTokens: 50,
          estimatedCostUsd: 0.001,
          durationMs: 80,
          success: true,
          timestamp: new Date().toISOString(),
        },
      }),
    };

    const service = new CoordinatorAgentService({
      coordinatorRegistry: new CoordinatorProviderRegistry([fakeCoordinator]),
      projectWorkspaceService: workspaceService,
      projectContextManager: new ProjectContextManager(fileService, gitService),
      agentEnvironmentManager: fakeEnvManager,
      providerRegistry: ProviderRegistry.createDefault(),
      preferencesService: prefs,
    });

    const draft = await service.generateDraftWorkflowPlan({
      projectId: project.id,
      objective: 'Build auth module',
    });
    expect(draft.status).toBe('awaiting_approval');
    expect(draft.mode).toBe('coordinator');
    expect(draft.tasks).toHaveLength(1);

    // Cyclic LLM plan must be rejected with INVALID_MODEL_OUTPUT
    returnCycle = true;
    await expect(
      service.generateDraftWorkflowPlan({
        projectId: project.id,
        objective: 'Build auth module',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' });

    // Manual workflow works with empty coordinator registry (no API key)
    const manualOnlyService = new CoordinatorAgentService({
      coordinatorRegistry: new CoordinatorProviderRegistry(),
      projectWorkspaceService: workspaceService,
      projectContextManager: new ProjectContextManager(fileService, gitService),
      agentEnvironmentManager: fakeEnvManager,
      providerRegistry: ProviderRegistry.createDefault(),
      preferencesService: prefs,
    });
    const manualDraft = await manualOnlyService.createManualDraftWorkflow({
      projectId: project.id,
      title: 'Manual Plan',
      objective: 'Manual check',
      tasks: [
        {
          id: 'm1',
          title: 'Manual step',
          description: 'Run check',
          roleId: 'reviewer',
          priority: 'medium',
          dependencies: [],
          acceptanceCriteria: ['Reviewed'],
          writeAccessRequired: false,
        },
      ],
    });
    expect(manualDraft.mode).toBe('manual');
    expect(manualDraft.status).toBe('awaiting_approval');
  });
});
