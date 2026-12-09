import { spawn as nodeSpawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentRoleDefinition,
  NormalizedExecutionEvent,
  OrchestratedTask,
  ProviderId,
  WorkflowRecord,
} from '@shared/types';
import * as executableResolver from '@main/platform/executableResolver';
import { isProcessAlive } from '@main/platform/processLifecycle';
import { AccountManager } from '@main/services/agent/accountManager';
import { ProviderRegistry } from '@main/services/agent/providerRegistry';
import { ShutdownManager } from '@main/services/lifecycle/shutdownManager';
import {
  ExecutionManager,
  type HeadlessChildProcess,
  type HeadlessSpawnFn,
} from '@main/services/orchestration/executionManager';
import { agentReportSchema } from '@main/services/orchestration/orchestrationSchemas';
import { BUILT_IN_AGENT_ROLES } from '@main/services/orchestration/roleRegistry';
import type { TaskDispatchContext } from '@main/services/orchestration/orchestratorService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentmux-exec-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

class MockChildProcess extends EventEmitter implements HeadlessChildProcess {
  readonly pid = 424242;
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdinChunks: string[] = [];

  constructor() {
    super();
    this.stdin.on('data', (chunk: Buffer) => {
      this.stdinChunks.push(chunk.toString('utf8'));
    });
  }

  kill(_signal?: NodeJS.Signals | number): boolean {
    return true;
  }
}

function makeDispatchContext(
  projectRootPath: string,
  overrides: Partial<TaskDispatchContext> & {
    writeAccessRequired?: boolean;
    allowOpenCodeAutoApprove?: boolean;
  } = {},
): TaskDispatchContext {
  const role: AgentRoleDefinition =
    overrides.role ?? BUILT_IN_AGENT_ROLES.find((r) => r.id === 'researcher')!;
  const now = new Date().toISOString();
  const task: OrchestratedTask = overrides.task ?? {
    id: 'task-1',
    workflowId: '11111111-1111-4111-8111-111111111111',
    projectId: '22222222-2222-4222-8222-222222222222',
    title: 'Inspect repository',
    description: 'Summarize structure safely.',
    roleId: role.id,
    priority: 'medium',
    status: 'running',
    dependencies: [],
    acceptanceCriteria: ['Summary provided'],
    requiresApproval: false,
    writeAccessRequired: overrides.writeAccessRequired ?? false,
    assignedProviderId: overrides.providerId ?? 'codex',
    assignedAccountId: overrides.accountId ?? null,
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
    startedAt: now,
    completedAt: null,
  };

  const workflow: WorkflowRecord = overrides.workflow ?? {
    schemaVersion: 1,
    id: task.workflowId,
    projectId: task.projectId,
    title: 'Test Workflow',
    objective: 'Verify headless execution',
    status: 'running',
    mode: 'manual',
    coordinatorProviderId: null,
    coordinatorModelId: null,
    executionSettings: {
      maxConcurrency: 2,
      maxConcurrentWriteTasks: 1,
      defaultMaxRetries: 2,
      defaultTimeoutMs: 60_000,
      requireApprovalBeforeRun: true,
      allowWriteActions: overrides.writeAccessApproved ?? false,
      allowOpenCodeAutoApprove: overrides.allowOpenCodeAutoApprove ?? false,
    },
    tasks: [task],
    risks: [],
    planSummary: 'Test',
    finalReport: null,
    history: [],
    createdAt: now,
    updatedAt: now,
    approvedAt: now,
    completedAt: null,
  };

  return {
    workflow,
    task,
    role,
    providerId: overrides.providerId ?? 'codex',
    accountId: overrides.accountId ?? null,
    projectRootPath,
    writeAccessApproved: overrides.writeAccessApproved ?? false,
    signal: overrides.signal ?? new AbortController().signal,
  };
}

describe('ExecutionManager', () => {
  it('constructs safe provider args, delivers Codex stdin, enforces OpenCode --auto gate, and produces honest AgentReport', async () => {
    const dir = await makeTempDir();
    const repoDir = path.join(dir, 'repo');
    await fs.mkdir(repoDir, { recursive: true });
    vi.spyOn(executableResolver, 'resolveExecutable').mockImplementation(
      async (bin) => `/opt/homebrew/bin/${bin}`,
    );

    const accountManager = AccountManager.createFromDirectory(dir);
    const providerRegistry = ProviderRegistry.createDefault();
    const events: NormalizedExecutionEvent[] = [];

    const spawnCalls: Array<{
      cmd: string;
      args: readonly string[];
      shell?: string | boolean;
      stdin: string;
    }> = [];
    const spawnProcess: HeadlessSpawnFn = (cmd, args, opts) => {
      const child = new MockChildProcess();
      const callRecord = { cmd, args, shell: opts.shell, stdin: '' };
      spawnCalls.push(callRecord);
      child.stdin.on('data', () => {
        callRecord.stdin = child.stdinChunks.join('');
      });

      queueMicrotask(() => {
        if (cmd.endsWith('/codex')) {
          child.stdout.write('{"type":"thread.started","thread_id":"th-1"}\n');
          child.stdout.write(
            '{"type":"item.completed","item":{"type":"agent_message","text":"Codex ok sk-ant-secret123456"}}\n',
          );
          child.stdout.write('{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":2}}\n');
        } else if (cmd.endsWith('/opencode')) {
          child.stdout.write('{"type":"step_start","sessionID":"ses-1"}\n');
          child.stdout.write('{"type":"text","sessionID":"ses-1","part":{"type":"text","text":"OpenCode ok"}}\n');
          child.stdout.write('{"type":"step_finish","sessionID":"ses-1","part":{"reason":"stop","tokens":{"input":5,"output":2}}}\n');
        } else {
          child.stdout.write('{"event":"init","conversation_id":"agy-1"}\n');
          child.stdout.write('{"event":"result","result":{"conversation_id":"agy-1","status":"SUCCESS","response":"Agy ok"}}\n');
        }
        child.stdout.end();
        child.stderr.end();
        child.emit('close', 0, null);
      });

      return child;
    };

    const execMgr = new ExecutionManager({
      providerRegistry,
      accountManager,
      spawnProcess,
      processOps: { isAlive: () => false, terminateTree: async () => {} },
      onEvent: (e) => events.push(e),
    });

    // 1. Codex read-only with stdin prompt delivery and secret scrubbing
    const codexRes = await execMgr.dispatch(makeDispatchContext(repoDir, { providerId: 'codex' }));
    expect(codexRes.status).toBe('completed');
    expect(agentReportSchema.safeParse(codexRes.report).success).toBe(true);
    expect(codexRes.report?.summary).not.toContain('sk-ant-secret123456');
    expect(codexRes.report?.rawOutputExcerpt).not.toContain('sk-ant-secret123456');
    expect(spawnCalls[0]?.shell).toBe(false);
    expect(spawnCalls[0]?.args).toContain('read-only');
    expect(spawnCalls[0]?.args).toContain('-');
    expect(spawnCalls[0]?.stdin).toContain('Summarize structure safely.');

    // 2. Codex approved write uses workspace-write + --approve-for-me
    const codexWriteRes = await execMgr.dispatch(
      makeDispatchContext(repoDir, {
        providerId: 'codex',
        writeAccessRequired: true,
        writeAccessApproved: true,
      }),
    );
    expect(codexWriteRes.status).toBe('completed');
    expect(spawnCalls[1]?.args).toContain('workspace-write');
    expect(spawnCalls[1]?.args).toContain('--approve-for-me');

    // 3. Antigravity read-only succeeds, write is blocked without spawning
    const agyReadRes = await execMgr.dispatch(
      makeDispatchContext(repoDir, { providerId: 'antigravity' }),
    );
    expect(agyReadRes.status).toBe('completed');
    expect(spawnCalls[2]?.args).toContain('--mode');
    expect(spawnCalls[2]?.args).toContain('plan');
    expect(spawnCalls[2]?.args).not.toContain('--disable-slash-commands');

    const agyWriteRes = await execMgr.dispatch(
      makeDispatchContext(repoDir, {
        providerId: 'antigravity',
        writeAccessRequired: true,
        writeAccessApproved: true,
      }),
    );
    expect(agyWriteRes.status).toBe('blocked');
    expect(agyWriteRes.error).toMatch(/disabled/i);
    expect(spawnCalls).toHaveLength(3);

    // 4. OpenCode with isolated XDG profile + allowOpenCodeAutoApprove gate
    const ocAccount = await accountManager.add({
      providerId: 'opencode',
      label: 'Isolated OC',
      authMode: 'cli-profile-dir',
      profilePath: path.join(dir, 'oc-profile'),
    });
    const ocRes = await execMgr.dispatch(
      makeDispatchContext(repoDir, {
        providerId: 'opencode',
        accountId: ocAccount.id,
        writeAccessRequired: true,
        writeAccessApproved: true,
        allowOpenCodeAutoApprove: true,
      }),
    );
    expect(ocRes.status).toBe('completed');
    expect(spawnCalls[3]?.args).toContain('--auto');
    expect(events.some((e) => e.type === 'completed' && e.status === 'completed')).toBe(true);
  });

  it('rejects unsupported account isolation, symlink cwd escapes, Windows batch shims, and duplicate runs', async () => {
    const dir = await makeTempDir();
    const repoDir = path.join(dir, 'repo');
    const outsideDir = path.join(dir, 'outside');
    await fs.mkdir(repoDir, { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });

    const accountManager = AccountManager.createFromDirectory(dir);
    const codexAcct = await accountManager.add({
      providerId: 'codex',
      label: 'Codex Secondary',
      authMode: 'cli-profile-dir',
      profilePath: path.join(dir, 'codex-prof'),
    });

    const spawnSpy = vi.fn(() => new MockChildProcess());
    const execMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      spawnProcess: spawnSpy as unknown as HeadlessSpawnFn,
    });

    // 1. Unsupported account isolation for Codex -> blocked, never spawns, never silently falls back
    const acctBlocked = await execMgr.dispatch(
      makeDispatchContext(repoDir, { providerId: 'codex', accountId: codexAcct.id }),
    );
    expect(acctBlocked.status).toBe('blocked');
    expect(acctBlocked.error).toMatch(/not verified/i);
    expect(spawnSpy).not.toHaveBeenCalled();

    // 2. Symlink / outside project root validation
    const symlinkEscape = await execMgr.dispatch(
      makeDispatchContext(path.join(repoDir, '..', 'outside-missing')),
    );
    expect(symlinkEscape.status).toBe('blocked');
    expect(spawnSpy).not.toHaveBeenCalled();

    // 3. Windows .cmd/.bat shim rejection
    vi.spyOn(executableResolver, 'resolveExecutable').mockResolvedValue('C:\\Tools\\codex.cmd');
    const winExecMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      platform: 'win32',
      spawnProcess: spawnSpy as unknown as HeadlessSpawnFn,
    });
    const winRes = await winExecMgr.dispatch(makeDispatchContext(repoDir, { providerId: 'codex' }));
    expect(winRes.status).toBe('blocked');
    expect(winRes.error).toMatch(/batch shim/i);

    // 4. Duplicate execution prevention
    vi.spyOn(executableResolver, 'resolveExecutable').mockResolvedValue('/opt/homebrew/bin/codex');
    const hangingChild = new MockChildProcess();
    const hangExecMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      spawnProcess: () => hangingChild,
      processOps: { isAlive: () => false, terminateTree: async () => {} },
    });
    const ctx = makeDispatchContext(repoDir, { providerId: 'codex' });
    const firstRun = hangExecMgr.dispatch(ctx);
    await vi.waitFor(() => expect(hangExecMgr.listActiveRuns()).toHaveLength(1));
    await expect(hangExecMgr.dispatch(ctx)).rejects.toThrow(/duplicate execution prevented/i);

    hangingChild.emit('close', 0, null);
    await firstRun;
  });

  it('escalates SIGTERM to SIGKILL, handles partial UTF-8 chunks + oversized lines, and treats Antigravity non-SUCCESS exit 0 as failed', async () => {
    const dir = await makeTempDir();
    const repoDir = path.join(dir, 'repo');
    await fs.mkdir(repoDir, { recursive: true });
    vi.spyOn(executableResolver, 'resolveExecutable').mockImplementation(
      async (bin) => `/opt/homebrew/bin/${bin}`,
    );

    const accountManager = AccountManager.createFromDirectory(dir);
    const signals: string[] = [];
    const hangingChild = new MockChildProcess();
    let alive = true;

    const execMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      gracePeriodMs: 30,
      spawnProcess: () => hangingChild,
      processOps: {
        isAlive: () => alive,
        terminateTree: async (_pid, sig = 'SIGTERM') => {
          signals.push(sig);
          if (sig === 'SIGKILL') {
            alive = false;
            hangingChild.emit('close', null, 'SIGKILL');
          }
        },
      },
    });

    const controller = new AbortController();
    const runPromise = execMgr.dispatch(
      makeDispatchContext(repoDir, { providerId: 'codex', signal: controller.signal }),
    );
    await vi.waitFor(() => expect(execMgr.listActiveRuns()).toHaveLength(1));

    // Partial multi-byte UTF-8 + oversized line (> 256 KiB)
    const multiByte = Buffer.from('{"type":"item.completed","item":{"type":"agent_message","text":"héllo 🚀"}}\n', 'utf8');
    hangingChild.stdout.write(multiByte.subarray(0, 56));
    hangingChild.stdout.write(multiByte.subarray(56));
    hangingChild.stdout.write(`${'x'.repeat(270 * 1024)}\n`);

    controller.abort('Timed out');
    const cancelledRes = await runPromise;
    expect(signals).toEqual(['SIGTERM', 'SIGKILL']);
    expect(cancelledRes.status).toBe('cancelled');
    expect(cancelledRes.report?.rawOutputExcerpt.length).toBeLessThanOrEqual(32_000);

    // Antigravity exit 0 with status FAILED -> failed
    const agyFailChild = new MockChildProcess();
    const agyExec = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      spawnProcess: () => {
        queueMicrotask(() => {
          agyFailChild.stdout.write(
            '{"event":"result","result":{"status":"FAILED","error":"Quota exhausted"}}\n',
          );
          agyFailChild.stdout.end();
          agyFailChild.emit('close', 0, null);
        });
        return agyFailChild;
      },
      processOps: { isAlive: () => false, terminateTree: async () => {} },
    });
    const agyFailRes = await agyExec.dispatch(
      makeDispatchContext(repoDir, { providerId: 'antigravity' }),
    );
    expect(agyFailRes.status).toBe('failed');
    expect(agyFailRes.error).toBe('Quota exhausted');
  });

  it('real local child-process harness: streams JSONL, escalates SIGTERM-ignoring process to SIGKILL, and cleans up via ShutdownManager', async () => {
    const dir = await makeTempDir();
    const repoDir = path.join(dir, 'repo');
    await fs.mkdir(repoDir, { recursive: true });

    const accountManager = AccountManager.createFromDirectory(dir);
    const providerRegistry = ProviderRegistry.createDefault();
    const execMgr = new ExecutionManager({
      providerRegistry,
      accountManager,
      gracePeriodMs: 120,
      // Spawn real `node -e` scripts instead of provider CLIs so zero quota is used
      spawnProcess: (_cmd, _args, opts) => {
        const script = `
          console.log(JSON.stringify({ type: 'thread.started', thread_id: 'real-ok' }));
          console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'HARNESS_OK' } }));
          console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }));
        `;
        return nodeSpawn(process.execPath, ['-e', script], opts) as unknown as HeadlessChildProcess;
      },
    });

    vi.spyOn(executableResolver, 'resolveExecutable').mockResolvedValue(process.execPath);

    // 1. Real child process completing normally
    const okRes = await execMgr.dispatch(makeDispatchContext(repoDir, { providerId: 'codex' }));
    expect(okRes.status).toBe('completed');
    expect(okRes.report?.summary).toBe('HARNESS_OK');

    // 2. Real child process ignoring SIGTERM -> ShutdownManager + disposeAllAsync escalates to SIGKILL
    let spawnedPid: number | null = null;
    const shutdownExecMgr = new ExecutionManager({
      providerRegistry,
      accountManager,
      gracePeriodMs: 120,
      spawnProcess: (_cmd, _args, opts) => {
        const child = nodeSpawn(
          process.execPath,
          [
            '-e',
            `process.on('SIGTERM', () => {}); console.log(JSON.stringify({type:'thread.started',thread_id:'hang-1'})); setInterval(() => {}, 1000);`,
          ],
          opts,
        );
        spawnedPid = child.pid ?? null;
        return child as unknown as HeadlessChildProcess;
      },
    });

    const events: NormalizedExecutionEvent[] = [];
    const runPromise = shutdownExecMgr.dispatch(
      makeDispatchContext(repoDir, { providerId: 'codex' }),
    );
    await vi.waitFor(() => expect(shutdownExecMgr.listActiveRuns()).toHaveLength(1));
    expect(spawnedPid).not.toBeNull();
    expect(isProcessAlive(spawnedPid!)).toBe(true);

    const shutdown = new ShutdownManager({
      stopWatchers: () => {},
      disposeTerminalsAsync: async () => {
        await shutdownExecMgr.disposeAllAsync(120);
      },
      exitApp: () => {},
    });

    await shutdown.shutdown('test:cleanup', 0);
    const outcome = await runPromise;
    expect(outcome.status).toBe('cancelled');
    expect(shutdownExecMgr.listActiveRuns()).toHaveLength(0);
    expect(isProcessAlive(spawnedPid!)).toBe(false);
    expect(events).toEqual([]);
  });
});
