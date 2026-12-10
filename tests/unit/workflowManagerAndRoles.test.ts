import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneratedPlanPayload } from '@shared/types';
import {
  BUILT_IN_AGENT_ROLES,
  RoleRegistry,
} from '@main/services/orchestration/roleRegistry';
import {
  InvalidWorkflowTransitionError,
  WorkflowManager,
} from '@main/services/orchestration/workflowManager';
import {
  PersistenceCorruptFileError,
  PersistenceMigrationError,
  UnsupportedSchemaVersionError,
} from '@main/services/persistence/jsonRepository';
import { InvalidTaskTransitionError } from '@main/services/orchestration/orchestrationSchemas';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-wf-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

function samplePlan(): GeneratedPlanPayload {
  return {
    title: 'Auth Feature Workflow',
    summary: 'Research, implement, and review auth.',
    risks: ['Password hashing'],
    tasks: [
      {
        id: 't-research',
        title: 'Research auth',
        description: 'Inspect existing auth.',
        roleId: 'researcher',
        priority: 'high',
        dependencies: [],
        acceptanceCriteria: ['Auth files listed'],
        writeAccessRequired: false,
        recommendedProviderId: 'codex',
      },
      {
        id: 't-build',
        title: 'Build auth',
        description: 'Implement auth handler.',
        roleId: 'developer',
        priority: 'high',
        dependencies: ['t-research'],
        acceptanceCriteria: ['Tests pass'],
        writeAccessRequired: true,
        recommendedProviderId: 'antigravity',
      },
    ],
  };
}

describe('RoleRegistry & WorkflowManager', () => {
  it('provides built-in roles, persists custom roles, and protects built-in roles from deletion', async () => {
    const dir = await makeTempDir();
    const registry = RoleRegistry.createFromDirectory(dir);
    await registry.load();

    expect(registry.list().map((r) => r.id)).toEqual(
      BUILT_IN_AGENT_ROLES.map((r) => r.id),
    );

    await registry.registerCustomRole({
      id: 'security-auditor',
      name: 'Security Auditor',
      description: 'Audit threat boundaries.',
      systemInstructions: 'Inspect auth and IPC boundaries.',
      readOnly: true,
      preferredProviders: ['opencode', 'codex'],
    });

    await expect(registry.removeCustomRole('developer')).rejects.toThrow(
      /cannot be deleted/i,
    );

    // Reload from disk to verify persistence
    const reloaded = RoleRegistry.createFromDirectory(dir);
    await reloaded.load();
    expect(reloaded.get('security-auditor')?.name).toBe('Security Auditor');

    await reloaded.removeCustomRole('security-auditor');
    expect(reloaded.has('security-auditor')).toBe(false);
  });

  it('persists workflows, enforces FSM + dependency + write-approval guards, and keeps dependent write tasks pending until dependencies complete', async () => {
    const dir = await makeTempDir();
    const roles = new RoleRegistry();
    const manager = new WorkflowManager({ storageDir: dir, roleRegistry: roles });
    const projectId = crypto.randomUUID();

    // Rejects unknown role
    const badPlan = samplePlan();
    badPlan.tasks[0]!.roleId = 'non-existent-role';
    await expect(
      manager.createFromPlan({
        projectId,
        objective: 'Build auth',
        plan: badPlan,
        mode: 'coordinator',
        coordinatorProviderId: 'anthropic',
        coordinatorModelId: 'claude-sonnet-4-5',
      }),
    ).rejects.toThrow(/unknown role/i);

    const created = await manager.createFromPlan({
      projectId,
      objective: 'Build auth',
      plan: samplePlan(),
      mode: 'coordinator',
      coordinatorProviderId: 'anthropic',
      coordinatorModelId: 'claude-sonnet-4-5',
    });

    // Reload from disk via fresh WorkflowManager
    const reloadedManager = new WorkflowManager({ storageDir: dir, roleRegistry: roles });
    const loaded = await reloadedManager.getOrThrow(created.id);
    expect(loaded.status).toBe('awaiting_approval');
    expect(loaded.tasks[1]?.status).toBe('pending');
    expect(loaded.tasks[1]?.requiresApproval).toBe(true);

    // Invalid workflow transition rejected
    await expect(
      reloadedManager.transitionWorkflowStatus(created.id, 'completed', 'Cannot jump'),
    ).rejects.toBeInstanceOf(InvalidWorkflowTransitionError);

    // Invalid task transition rejected
    await expect(
      reloadedManager.transitionTaskStatus(created.id, 't-research', 'completed'),
    ).rejects.toBeInstanceOf(InvalidTaskTransitionError);

    // Dependent write task cannot move to ready while t-research is incomplete
    await expect(
      reloadedManager.transitionTaskStatus(created.id, 't-build', 'ready'),
    ).rejects.toThrow(/dependencies remain incomplete/i);

    // Approving t-build early clears requiresApproval but keeps it in 'pending' until t-research completes
    const afterEarlyApprove = await reloadedManager.approveTask(created.id, 't-build');
    expect(afterEarlyApprove.tasks[1]?.requiresApproval).toBe(false);
    expect(afterEarlyApprove.tasks[1]?.status).toBe('pending');

    // Approve workflow and run t-research
    await reloadedManager.approveWorkflow(created.id);
    await reloadedManager.transitionWorkflowStatus(created.id, 'running', 'Start');
    await reloadedManager.transitionTaskStatus(created.id, 't-research', 'ready');
    await reloadedManager.transitionTaskStatus(created.id, 't-research', 'assigned');
    await reloadedManager.transitionTaskStatus(created.id, 't-research', 'running');
    await reloadedManager.transitionTaskStatus(created.id, 't-research', 'evaluating');
    await reloadedManager.transitionTaskStatus(created.id, 't-research', 'completed');

    // Now t-build can move to ready -> assigned -> running
    await reloadedManager.transitionTaskStatus(created.id, 't-build', 'ready');
    await reloadedManager.transitionTaskStatus(created.id, 't-build', 'assigned');
    const runningBuild = await reloadedManager.transitionTaskStatus(created.id, 't-build', 'running');
    expect(runningBuild.tasks[1]?.status).toBe('running');
  });

  it('blocks execution of unapproved write-capable tasks even after dependencies complete', async () => {
    const dir = await makeTempDir();
    const manager = new WorkflowManager({ storageDir: dir, roleRegistry: new RoleRegistry() });
    const projectId = crypto.randomUUID();

    const wf = await manager.createManual({
      projectId,
      title: 'Write Guard',
      objective: 'Test write approval guard',
      tasks: [
        {
          id: 't-write',
          title: 'Edit file',
          description: 'Modify source',
          roleId: 'developer',
          priority: 'high',
          dependencies: [],
          acceptanceCriteria: ['File updated'],
          writeAccessRequired: true,
        },
      ],
    });

    await manager.approveWorkflow(wf.id, { allowWriteActions: false });
    await manager.transitionTaskStatus(wf.id, 't-write', 'ready');
    await expect(
      manager.transitionTaskStatus(wf.id, 't-write', 'assigned'),
    ).rejects.toThrow(/explicit approval/i);
  });

  it('enforces consistent write approval combinations and rejects approveTask on terminal workflows/tasks', async () => {
    const dir = await makeTempDir();
    const manager = new WorkflowManager({ storageDir: dir, roleRegistry: new RoleRegistry() });
    const projectId = crypto.randomUUID();

    const makeTwoWriteWf = () =>
      manager.createManual({
        projectId,
        title: 'Write Approval Matrix',
        objective: 'Verify per-task and workflow-wide approval consistency',
        tasks: [
          {
            id: 't-write-1',
            title: 'Write 1',
            description: 'First write',
            roleId: 'developer',
            priority: 'high',
            dependencies: [],
            acceptanceCriteria: ['Done'],
            writeAccessRequired: true,
          },
          {
            id: 't-write-2',
            title: 'Write 2',
            description: 'Second write',
            roleId: 'developer',
            priority: 'medium',
            dependencies: [],
            acceptanceCriteria: ['Done'],
            writeAccessRequired: true,
          },
        ],
      });

    const wfConflict = await makeTwoWriteWf();
    await expect(
      manager.approveWorkflow(wfConflict.id, {
        allowWriteActions: false,
        approveAllWriteTasks: true,
      }),
    ).rejects.toThrow(/conflicting approval options/i);

    await expect(
      manager.approveWorkflow(wfConflict.id, { approveAllWriteTasks: true }),
    ).rejects.toThrow(/conflicting approval options/i);

    await expect(
      manager.approveWorkflow(wfConflict.id, { approveWriteTaskIds: ['non-existent'] }),
    ).rejects.toThrow(/unknown task id/i);

    // Per-task approval via approveWorkflow preserves allowWriteActions: false and only unlocks listed task
    const perTaskApproved = await manager.approveWorkflow(wfConflict.id, {
      allowWriteActions: false,
      approveWriteTaskIds: ['t-write-1'],
    });
    expect(perTaskApproved.executionSettings.allowWriteActions).toBe(false);
    expect(perTaskApproved.tasks.find((t) => t.id === 't-write-1')?.requiresApproval).toBe(false);
    expect(perTaskApproved.tasks.find((t) => t.id === 't-write-2')?.requiresApproval).toBe(true);

    // approveTask() on t-write-2 must NOT flip workflow-wide executionSettings.allowWriteActions
    const afterApproveTask = await manager.approveTask(wfConflict.id, 't-write-2');
    expect(afterApproveTask.executionSettings.allowWriteActions).toBe(false);
    expect(afterApproveTask.tasks.find((t) => t.id === 't-write-2')?.requiresApproval).toBe(false);

    // allowWriteActions: true without approveAllWriteTasks still requires per-task approval
    const wfSelective = await makeTwoWriteWf();
    const selectiveApproved = await manager.approveWorkflow(wfSelective.id, {
      allowWriteActions: true,
    });
    expect(selectiveApproved.executionSettings.allowWriteActions).toBe(true);
    expect(selectiveApproved.tasks.every((t) => t.requiresApproval)).toBe(true);

    // Terminal workflows (completed, failed, cancelled) reject approveTask()
    for (const terminalStatus of ['completed', 'failed', 'cancelled'] as const) {
      const wfTerm = await makeTwoWriteWf();
      await manager.approveWorkflow(wfTerm.id);
      await manager.transitionWorkflowStatus(wfTerm.id, 'running', 'Start');
      await manager.transitionWorkflowStatus(wfTerm.id, terminalStatus, `End as ${terminalStatus}`);
      await expect(manager.approveTask(wfTerm.id, 't-write-1')).rejects.toThrow(
        /terminal workflow/i,
      );
    }

    // Terminal task rejects approveTask() on a running workflow
    const wfTermTask = await makeTwoWriteWf();
    await manager.approveWorkflow(wfTermTask.id);
    await manager.transitionWorkflowStatus(wfTermTask.id, 'running', 'Start');
    await manager.transitionTaskStatus(wfTermTask.id, 't-write-1', 'cancelled');
    await expect(manager.approveTask(wfTermTask.id, 't-write-1')).rejects.toThrow(
      /terminal status/i,
    );
  });

  it('serializes concurrent createManual, listByProject, and get calls under normalized project locks', async () => {
    const dir = await makeTempDir();
    const manager = new WorkflowManager({ storageDir: dir, roleRegistry: new RoleRegistry() });
    const projectId = crypto.randomUUID();

    const makeManualInput = (idx: number) => ({
      projectId,
      title: `Concurrent ${idx}`,
      objective: `Objective ${idx}`,
      tasks: [
        {
          id: `t-${idx}`,
          title: `Task ${idx}`,
          description: 'Read-only check',
          roleId: 'researcher',
          priority: 'medium' as const,
          dependencies: [],
          acceptanceCriteria: ['Done'],
          writeAccessRequired: false,
        },
      ],
    });

    const [wf1, wf2, listedBefore] = await Promise.all([
      manager.createManual(makeManualInput(1)),
      manager.createManual(makeManualInput(2)),
      manager.listByProject(projectId),
    ]);

    const [listedAfter, got1, got2] = await Promise.all([
      manager.listByProject(projectId),
      manager.get(projectId, wf1.id),
      manager.get(projectId, wf2.id),
    ]);

    expect(Array.isArray(listedBefore)).toBe(true);
    expect(listedAfter.map((w) => w.id).sort()).toEqual([wf1.id, wf2.id].sort());
    expect(got1?.id).toBe(wf1.id);
    expect(got2?.id).toBe(wf2.id);
  });

  it('migrates persisted v1 workflow files on load, preserves report/evaluation history, and rejects future schema versions without wiping', async () => {
    const dir = await makeTempDir();
    const projectId = crypto.randomUUID();
    const wfId = crypto.randomUUID();
    const now = new Date().toISOString();
    const workflowsDir = path.join(dir, 'workflows');
    await fs.mkdir(workflowsDir, { recursive: true });

    const v1File = path.join(workflowsDir, `${projectId}.json`);
    await fs.writeFile(
      v1File,
      JSON.stringify({
        schemaVersion: 1,
        data: [
          {
            schemaVersion: 1,
            id: wfId,
            projectId,
            title: 'Persisted v1',
            objective: 'Migrate on load',
            status: 'running',
            mode: 'manual',
            coordinatorProviderId: null,
            coordinatorModelId: null,
            executionSettings: {
              maxConcurrency: 2,
              maxConcurrentWriteTasks: 1,
              defaultMaxRetries: 2,
              defaultTimeoutMs: 60000,
              requireApprovalBeforeRun: true,
              allowWriteActions: false,
              allowOpenCodeAutoApprove: false,
            },
            tasks: [
              {
                id: 't1',
                workflowId: wfId,
                projectId,
                title: 'Research',
                description: 'Read codebase',
                roleId: 'researcher',
                priority: 'high',
                status: 'ready',
                dependencies: [],
                acceptanceCriteria: ['Done'],
                requiresApproval: false,
                writeAccessRequired: false,
                assignedProviderId: 'codex',
                assignedAccountId: null,
                assignmentReason: 'Test',
                executionRunId: null,
                associatedTerminalId: null,
                nativeSessionId: null,
                retryCount: 0,
                maxRetries: 2,
                revisionFeedback: null,
                report: null,
                evaluation: null,
                error: null,
                logs: [],
                createdAt: now,
                startedAt: null,
                completedAt: null,
              },
            ],
            risks: [],
            planSummary: 'v1 summary',
            finalReport: null,
            history: [],
            createdAt: now,
            updatedAt: now,
            approvedAt: now,
            completedAt: null,
          },
        ],
      }),
      'utf8',
    );

    const manager = new WorkflowManager({ storageDir: dir, roleRegistry: new RoleRegistry() });
    const loaded = await manager.get(projectId, wfId);
    expect(loaded?.schemaVersion).toBe(2);
    expect(loaded?.tasks[0]?.revisionCount).toBe(0);

    // Report and evaluation history preservation
    await manager.recordTaskReport(wfId, 't1', {
      taskId: 't1',
      providerId: 'codex',
      summary: 'Attempt 1',
      filesModified: [],
      commandsExecuted: [],
      testResults: [],
      unresolvedIssues: [],
      completionStatus: 'partial',
      exitCode: 0,
      durationMs: 100,
      evidence: [],
      rawOutputExcerpt: 'Attempt 1',
      createdAt: now,
    });
    await manager.recordTaskReport(wfId, 't1', {
      taskId: 't1',
      providerId: 'codex',
      summary: 'Attempt 2',
      filesModified: [],
      commandsExecuted: [],
      testResults: [],
      unresolvedIssues: [],
      completionStatus: 'reported_complete',
      exitCode: 0,
      durationMs: 120,
      evidence: [],
      rawOutputExcerpt: 'Attempt 2',
      createdAt: now,
    });

    await manager.recordTaskEvaluation(wfId, 't1', {
      taskId: 't1',
      verdict: 'revision_required',
      summary: 'Need more evidence',
      criteriaResults: [],
      revisionFeedback: 'Add evidence',
      evaluatedBy: 'deterministic',
      evaluatedAt: now,
    });
    const afterEval = await manager.recordTaskEvaluation(wfId, 't1', {
      taskId: 't1',
      verdict: 'approved',
      summary: 'Accepted',
      criteriaResults: [],
      revisionFeedback: null,
      evaluatedBy: 'deterministic',
      evaluatedAt: now,
    });

    const taskAfter = afterEval.tasks[0]!;
    expect(taskAfter.report?.summary).toBe('Attempt 2');
    expect(taskAfter.reportHistory).toHaveLength(1);
    expect(taskAfter.reportHistory?.[0]?.summary).toBe('Attempt 1');
    expect(taskAfter.evaluation?.verdict).toBe('approved');
    expect(taskAfter.evaluationHistory).toHaveLength(1);
    expect(taskAfter.evaluationHistory?.[0]?.verdict).toBe('revision_required');

    // Future schemaVersion must reject rather than silently wiping data
    const futureProjectId = crypto.randomUUID();
    const futureFile = path.join(workflowsDir, `${futureProjectId}.json`);
    const futurePayload = JSON.stringify({ schemaVersion: 99, data: [{ id: 'keep-me' }] });
    await fs.writeFile(futureFile, futurePayload, 'utf8');
    await expect(manager.listByProject(futureProjectId)).rejects.toThrow(
      UnsupportedSchemaVersionError,
    );
    expect(await fs.readFile(futureFile, 'utf8')).toBe(futurePayload);
  });

  it('M4-02: quarantines an invalid v1 record without erasing valid workflows, and preserves failed migrations and corrupt files', async () => {
    const dir = await makeTempDir();
    const workflowsDir = path.join(dir, 'workflows');
    await fs.mkdir(workflowsDir, { recursive: true });
    const manager = new WorkflowManager({ storageDir: dir, roleRegistry: new RoleRegistry() });
    const now = new Date().toISOString();

    // 1. Mixed valid + invalid v1 workflow in same file -> valid migrates, invalid quarantined
    const mixedProjectId = crypto.randomUUID();
    const validWfId = crypto.randomUUID();
    const mixedFile = path.join(workflowsDir, `${mixedProjectId}.json`);
    await fs.writeFile(
      mixedFile,
      JSON.stringify({
        schemaVersion: 1,
        data: [
          {
            schemaVersion: 1,
            id: validWfId,
            projectId: mixedProjectId,
            title: 'Valid v1 Workflow',
            objective: 'Keep me',
            status: 'completed',
            mode: 'manual',
            coordinatorProviderId: null,
            coordinatorModelId: null,
            executionSettings: {
              maxConcurrency: 2,
              maxConcurrentWriteTasks: 1,
              defaultMaxRetries: 2,
              defaultTimeoutMs: 60000,
              requireApprovalBeforeRun: true,
              allowWriteActions: false,
              allowOpenCodeAutoApprove: false,
            },
            tasks: [
              {
                id: 't1',
                workflowId: validWfId,
                projectId: mixedProjectId,
                title: 'Done',
                description: 'Done',
                roleId: 'researcher',
                priority: 'medium',
                status: 'completed',
                dependencies: [],
                acceptanceCriteria: ['Done'],
                requiresApproval: false,
                writeAccessRequired: false,
                assignedProviderId: 'codex',
                assignedAccountId: null,
                assignmentReason: null,
                executionRunId: null,
                associatedTerminalId: null,
                nativeSessionId: null,
                retryCount: 0,
                maxRetries: 2,
                revisionFeedback: null,
                report: null,
                evaluation: null,
                error: null,
                logs: [],
                createdAt: now,
                startedAt: now,
                completedAt: now,
              },
            ],
            risks: [],
            planSummary: null,
            finalReport: null,
            history: [],
            createdAt: now,
            updatedAt: now,
            approvedAt: now,
            completedAt: now,
          },
          {
            schemaVersion: 1,
            id: 'corrupt-id',
            broken: true,
          },
        ],
      }),
      'utf8',
    );

    const migrated = await manager.listByProject(mixedProjectId);
    expect(migrated).toHaveLength(1);
    expect(migrated[0]?.id).toBe(validWfId);
    expect(migrated[0]?.schemaVersion).toBe(2);

    const quarantineDir = path.join(workflowsDir, 'quarantine');
    const filesInQuarantine = await fs.readdir(quarantineDir);
    const quarantineFiles = filesInQuarantine.filter((f) =>
      f.startsWith(`${mixedProjectId}.json.v1.quarantine.`),
    );
    expect(quarantineFiles).toHaveLength(1);
    const quarantineContent = JSON.parse(
      await fs.readFile(path.join(quarantineDir, quarantineFiles[0]!), 'utf8'),
    ) as { quarantinedItems: Array<{ id: string }> };
    expect(quarantineContent.quarantinedItems[0]?.id).toBe('corrupt-id');

    // 2. All-invalid v1 file -> fails migration with PersistenceMigrationError and preserves original bytes
    const failedMigProjectId = crypto.randomUUID();
    const failedMigFile = path.join(workflowsDir, `${failedMigProjectId}.json`);
    const failedMigBytes = JSON.stringify({
      schemaVersion: 1,
      data: [{ id: 'not-a-uuid', tasks: [] }],
    });
    await fs.writeFile(failedMigFile, failedMigBytes, 'utf8');
    await expect(manager.listByProject(failedMigProjectId)).rejects.toThrow(
      PersistenceMigrationError,
    );
    expect(await fs.readFile(failedMigFile, 'utf8')).toBe(failedMigBytes);

    // 3. Corrupt non-JSON file -> throws PersistenceCorruptFileError and preserves original bytes
    const corruptProjectId = crypto.randomUUID();
    const corruptFile = path.join(workflowsDir, `${corruptProjectId}.json`);
    const corruptBytes = '{broken-json-never-wipe';
    await fs.writeFile(corruptFile, corruptBytes, 'utf8');
    await expect(manager.listByProject(corruptProjectId)).rejects.toThrow(
      PersistenceCorruptFileError,
    );
    expect(await fs.readFile(corruptFile, 'utf8')).toBe(corruptBytes);

    // 4. Missing file -> still initializes cleanly to []
    const missingProjectId = crypto.randomUUID();
    expect(await manager.listByProject(missingProjectId)).toEqual([]);
  });

  it('M4.1-01 & M4.1-02: isolates quarantine files from listAll/getById, avoids phantom files or collisions, and isolates corrupt/future-version files across projects', async () => {
    const dir = await makeTempDir();
    const workflowsDir = path.join(dir, 'workflows');
    await fs.mkdir(workflowsDir, { recursive: true });
    const manager = new WorkflowManager({ storageDir: dir, roleRegistry: new RoleRegistry() });
    const now = new Date().toISOString();

    const makeValidV1 = (projId: string, wfId: string, title: string) => ({
      schemaVersion: 1,
      id: wfId,
      projectId: projId,
      title,
      objective: 'Keep valid',
      status: 'completed',
      mode: 'manual',
      coordinatorProviderId: null,
      coordinatorModelId: null,
      executionSettings: {
        maxConcurrency: 2,
        maxConcurrentWriteTasks: 1,
        defaultMaxRetries: 2,
        defaultTimeoutMs: 60000,
        requireApprovalBeforeRun: true,
        allowWriteActions: false,
        allowOpenCodeAutoApprove: false,
      },
      tasks: [
        {
          id: 't1',
          workflowId: wfId,
          projectId: projId,
          title: 'Done',
          description: 'Done',
          roleId: 'researcher',
          priority: 'medium',
          status: 'completed',
          dependencies: [],
          acceptanceCriteria: ['Done'],
          requiresApproval: false,
          writeAccessRequired: false,
          assignedProviderId: 'codex',
          assignedAccountId: null,
          assignmentReason: null,
          executionRunId: null,
          associatedTerminalId: null,
          nativeSessionId: null,
          retryCount: 0,
          maxRetries: 2,
          revisionFeedback: null,
          report: null,
          evaluation: null,
          error: null,
          logs: [],
          createdAt: now,
          startedAt: now,
          completedAt: now,
        },
      ],
      risks: [],
      planSummary: null,
      finalReport: null,
      history: [],
      createdAt: now,
      updatedAt: now,
      approvedAt: now,
      completedAt: now,
    });

    // Project A (corrupt JSON), Project B (healthy), Project C (future schemaVersion), Project D (mixed v1 -> quarantine)
    const projA = crypto.randomUUID();
    const projB = crypto.randomUUID();
    const projC = crypto.randomUUID();
    const projD = crypto.randomUUID();
    const wfBId = crypto.randomUUID();
    const wfDId = crypto.randomUUID();

    await fs.writeFile(path.join(workflowsDir, `${projA}.json`), '{corrupt-project-a', 'utf8');
    await fs.writeFile(
      path.join(workflowsDir, `${projB}.json`),
      JSON.stringify({ schemaVersion: 1, data: [makeValidV1(projB, wfBId, 'Healthy B')] }),
      'utf8',
    );
    await fs.writeFile(
      path.join(workflowsDir, `${projC}.json`),
      JSON.stringify({ schemaVersion: 99, data: [] }),
      'utf8',
    );
    await fs.writeFile(
      path.join(workflowsDir, `${projD}.json`),
      JSON.stringify({
        schemaVersion: 1,
        data: [makeValidV1(projD, wfDId, 'Healthy D'), { id: 'bad-d' }],
      }),
      'utf8',
    );
    // Unrelated and temp files in workflows/ must be ignored
    await fs.writeFile(path.join(workflowsDir, 'notes.txt'), 'ignore', 'utf8');
    await fs.writeFile(path.join(workflowsDir, `${projB}.json.123.tmp`), 'ignore', 'utf8');
    await fs.writeFile(path.join(workflowsDir, '.hidden.json'), 'ignore', 'utf8');

    const { workflows, skippedFiles } = await manager.listAllWithDiagnostics();
    expect(workflows.map((w) => w.id).sort()).toEqual([wfBId, wfDId].sort());
    expect(skippedFiles.map((s) => s.projectId).sort()).toEqual([projA, projC].sort());
    expect(skippedFiles.find((s) => s.projectId === projA)?.failureKind).toBe('corrupt_file');
    expect(skippedFiles.find((s) => s.projectId === projC)?.failureKind).toBe(
      'unsupported_schema_version',
    );

    // Repeated listAll() must NOT create phantom files in workflows/
    const beforeFiles = (await fs.readdir(workflowsDir)).sort();
    await manager.listAll();
    const afterFiles = (await fs.readdir(workflowsDir)).sort();
    expect(afterFiles).toEqual(beforeFiles);

    // Direct listByProject(A) and listByProject(C) still throw strictly
    await expect(manager.listByProject(projA)).rejects.toThrow(PersistenceCorruptFileError);
    await expect(manager.listByProject(projC)).rejects.toThrow(UnsupportedSchemaVersionError);

    // Unindexed getById() on a fresh WorkflowManager still finds B despite A being corrupt
    const freshManager = new WorkflowManager({ storageDir: dir, roleRegistry: new RoleRegistry() });
    const foundB = await freshManager.getById(wfBId);
    expect(foundB?.id).toBe(wfBId);

    // Rapid repeated quarantine writes for the same project produce distinct non-colliding files
    const projE = crypto.randomUUID();
    const wfEId = crypto.randomUUID();
    const mixedPayload = JSON.stringify({
      schemaVersion: 1,
      data: [makeValidV1(projE, wfEId, 'Healthy E'), { id: 'bad-e' }],
    });
    await fs.writeFile(path.join(workflowsDir, `${projE}.json`), mixedPayload, 'utf8');
    await freshManager.listByProject(projE);
    // Overwrite with v1 again on a fresh manager and migrate immediately in the same ms
    await fs.writeFile(path.join(workflowsDir, `${projE}.json`), mixedPayload, 'utf8');
    const freshManager2 = new WorkflowManager({ storageDir: dir, roleRegistry: new RoleRegistry() });
    await freshManager2.listByProject(projE);

    const quarantineFiles = (await fs.readdir(path.join(workflowsDir, 'quarantine'))).filter(
      (f) => f.startsWith(`${projE}.json.v1.quarantine.`),
    );
    expect(quarantineFiles.length).toBeGreaterThanOrEqual(2);
  });
});
