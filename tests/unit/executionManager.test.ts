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
    ...(overrides.workingDirectory !== undefined
      ? { workingDirectory: overrides.workingDirectory }
      : {}),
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
    await vi.waitFor(() => expect(hangExecMgr.listActiveRuns()[0]?.pid).not.toBeNull());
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
    await vi.waitFor(() => expect(execMgr.listActiveRuns()[0]?.pid).not.toBeNull());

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
    await vi.waitFor(() => expect(shutdownExecMgr.listActiveRuns()[0]?.pid).not.toBeNull());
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

  it('hardening M-01/M-03/M-06: prevents concurrent setup race, aborts during setup, blocks direct approval bypasses, and rejects real symlink escapes', async () => {
    const dir = await makeTempDir();
    const repoDir = path.join(dir, 'repo');
    const outsideDir = path.join(dir, 'outside');
    await fs.mkdir(repoDir, { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });
    const escapeLink = path.join(repoDir, 'escape-link');
    await fs.symlink(outsideDir, escapeLink);

    vi.spyOn(executableResolver, 'resolveExecutable').mockImplementation(
      async (bin) => `/opt/homebrew/bin/${bin}`,
    );

    const accountManager = AccountManager.createFromDirectory(dir);
    let spawnCount = 0;
    const spawnProcess: HeadlessSpawnFn = () => {
      spawnCount += 1;
      const child = new MockChildProcess();
      queueMicrotask(() => {
        child.stdout.write('{"type":"thread.started","thread_id":"th-conc"}\n');
        child.stdout.write('{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n');
        child.stdout.write('{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}\n');
        child.stdout.end();
        child.emit('close', 0, null);
      });
      return child;
    };

    const execMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      spawnProcess,
      processOps: { isAlive: () => false, terminateTree: async () => {} },
    });

    // 1. Concurrent Promise.all([dispatch(ctx), dispatch(ctx)]) -> second rejects synchronously, single spawn
    const ctx = makeDispatchContext(repoDir, { providerId: 'codex' });
    const [firstResult, secondResult] = await Promise.allSettled([
      execMgr.dispatch(ctx),
      execMgr.dispatch(ctx),
    ]);
    expect(firstResult.status).toBe('fulfilled');
    expect(secondResult.status).toBe('rejected');
    expect(spawnCount).toBe(1);

    // 2. Real symlink escaping project root is rejected without spawning
    const symlinkRes = await execMgr.dispatch(
      makeDispatchContext(repoDir, { providerId: 'codex', workingDirectory: escapeLink }),
    );
    expect(symlinkRes.status).toBe('blocked');
    expect(symlinkRes.error).toMatch(/escapes project root/i);
    expect(spawnCount).toBe(1);

    // 3. Direct write-approval bypass attempts are blocked; read-only task with writeAccessApproved=true stays read-only
    const unapprovedTaskCtx = makeDispatchContext(repoDir, {
      providerId: 'codex',
      writeAccessRequired: true,
      writeAccessApproved: true,
    });
    unapprovedTaskCtx.task.requiresApproval = true;
    const blockedReqApproval = await execMgr.dispatch(unapprovedTaskCtx);
    expect(blockedReqApproval.status).toBe('blocked');
    expect(spawnCount).toBe(1);

    const unapprovedFlagCtx = makeDispatchContext(repoDir, {
      providerId: 'codex',
      writeAccessRequired: true,
      writeAccessApproved: false,
    });
    const blockedFlag = await execMgr.dispatch(unapprovedFlagCtx);
    expect(blockedFlag.status).toBe('blocked');
    expect(spawnCount).toBe(1);

    const capturedArgs: string[][] = [];
    const readOnlySpyExec = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      spawnProcess: (_cmd, args) => {
        capturedArgs.push([...args]);
        const child = new MockChildProcess();
        queueMicrotask(() => {
          child.stdout.write('{"type":"thread.started","thread_id":"th-ro"}\n');
          child.stdout.write('{"type":"item.completed","item":{"type":"agent_message","text":"RO"}}\n');
          child.stdout.write('{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}\n');
          child.stdout.end();
          child.emit('close', 0, null);
        });
        return child;
      },
      processOps: { isAlive: () => false, terminateTree: async () => {} },
    });
    const readOnlyWithApproveFlag = await readOnlySpyExec.dispatch(
      makeDispatchContext(repoDir, {
        providerId: 'codex',
        writeAccessRequired: false,
        writeAccessApproved: true,
      }),
    );
    expect(readOnlyWithApproveFlag.status).toBe('completed');
    expect(capturedArgs[0]).toContain('read-only');
    expect(capturedArgs[0]).not.toContain('workspace-write');

    // 4. Abort before spawn and abort during async setup -> zero spawns
    const preAborted = new AbortController();
    preAborted.abort('Pre-aborted');
    const preRes = await execMgr.dispatch(
      makeDispatchContext(repoDir, { providerId: 'codex', signal: preAborted.signal }),
    );
    expect(preRes.status).toBe('cancelled');
    expect(preRes.error).toBe('Pre-aborted');
    expect(spawnCount).toBe(1);

    // Abort while account lookup is pending
    let releaseLookup!: () => void;
    const lookupGate = new Promise<void>((res) => {
      releaseLookup = res;
    });
    const fakeAccount = await accountManager.add({
      providerId: 'opencode',
      label: 'Gate OC',
      authMode: 'cli-profile-dir',
      profilePath: path.join(dir, 'oc-gate'),
    });
    vi.spyOn(accountManager, 'getOrThrow').mockImplementationOnce(async () => {
      await lookupGate;
      return fakeAccount;
    });
    const setupAbort = new AbortController();
    const setupPromise = execMgr.dispatch(
      makeDispatchContext(repoDir, {
        providerId: 'opencode',
        accountId: fakeAccount.id,
        signal: setupAbort.signal,
      }),
    );
    await vi.waitFor(() => expect(execMgr.listActiveRuns()).toHaveLength(1));
    setupAbort.abort('Cancelled during setup');
    releaseLookup();
    const setupRes = await setupPromise;
    expect(setupRes.status).toBe('cancelled');
    expect(setupRes.error).toBe('Cancelled during setup');
    expect(execMgr.listActiveRuns()).toHaveLength(0);
    expect(spawnCount).toBe(1);
  });

  it('hardening M-04/M-05: handles spawn errors, XDG failure, empty exit-0 streams, permissionMode evidence, custom graceMs, pid-null, and post-exit drain', async () => {
    const dir = await makeTempDir();
    const repoDir = path.join(dir, 'repo');
    await fs.mkdir(repoDir, { recursive: true });
    vi.spyOn(executableResolver, 'resolveExecutable').mockImplementation(
      async (bin) => `/opt/homebrew/bin/${bin}`,
    );

    const accountManager = AccountManager.createFromDirectory(dir);

    // 1. OpenCode XDG directory creation failure (profilePath is an existing regular file)
    const blockingFile = path.join(dir, 'not-a-dir');
    await fs.writeFile(blockingFile, 'file', 'utf8');
    const badOcAcct = await accountManager.add({
      providerId: 'opencode',
      label: 'Bad XDG',
      authMode: 'cli-profile-dir',
      profilePath: blockingFile,
    });
    const noSpawn = vi.fn();
    const xdgMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      spawnProcess: noSpawn as unknown as HeadlessSpawnFn,
    });
    const xdgFail = await xdgMgr.dispatch(
      makeDispatchContext(repoDir, { providerId: 'opencode', accountId: badOcAcct.id }),
    );
    expect(xdgFail.status).toBe('failed');
    expect(xdgFail.error).toMatch(/failed to prepare opencode/i);
    expect(noSpawn).not.toHaveBeenCalled();

    // 2. Synchronous spawn throw & asynchronous child error event
    const syncThrowMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      spawnProcess: () => {
        throw new Error('ENOENT sync');
      },
    });
    const syncErr = await syncThrowMgr.dispatch(makeDispatchContext(repoDir, { providerId: 'codex' }));
    expect(syncErr.status).toBe('failed');
    expect(syncErr.error).toContain('ENOENT sync');
    expect(syncThrowMgr.listActiveRuns()).toHaveLength(0);

    const asyncErrMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      spawnProcess: () => {
        const child = new MockChildProcess();
        queueMicrotask(() => child.emit('error', new Error('EACCES async')));
        return child;
      },
      processOps: { isAlive: () => false, terminateTree: async () => {} },
    });
    const asyncErr = await asyncErrMgr.dispatch(makeDispatchContext(repoDir, { providerId: 'codex' }));
    expect(asyncErr.status).toBe('failed');
    expect(asyncErr.error).toContain('EACCES async');

    // 3. Empty/truncated exit-0 stream -> failed (never fabricated completed)
    const emptyMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      spawnProcess: () => {
        const child = new MockChildProcess();
        queueMicrotask(() => {
          child.stdout.write('{"type":"thread.started","thread_id":"th-empty"}\n');
          child.stdout.end();
          child.emit('close', 0, null);
        });
        return child;
      },
      processOps: { isAlive: () => false, terminateTree: async () => {} },
    });
    const emptyRes = await emptyMgr.dispatch(makeDispatchContext(repoDir, { providerId: 'codex' }));
    expect(emptyRes.status).toBe('failed');
    expect(emptyRes.error).toMatch(/without a completion event/i);

    // 4. Antigravity permissionMode & expandedCommands in AgentReport.evidence
    const agyEvents: NormalizedExecutionEvent[] = [];
    const agyMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      onEvent: (e) => agyEvents.push(e),
      spawnProcess: () => {
        const child = new MockChildProcess();
        queueMicrotask(() => {
          child.stdout.write(
            '{"event":"init","conversation_id":"agy-perm","init":{"permission_mode":"request-review","expanded_commands":[{"name":"plan","type":"system"}]}}\n',
          );
          child.stdout.write(
            '{"event":"step_update","step_update":{"step_type":"agent_response","state":"DONE","text_delta":"OK","usage":{"input_tokens":5,"output_tokens":1,"total_tokens":6}}}\n',
          );
          child.stdout.write(
            '{"event":"result","result":{"status":"SUCCESS","response":"OK","usage":{"input_tokens":5,"output_tokens":1,"total_tokens":6}}}\n',
          );
          child.stdout.end();
          child.emit('close', 0, null);
        });
        return child;
      },
      processOps: { isAlive: () => false, terminateTree: async () => {} },
    });
    const agyRes = await agyMgr.dispatch(makeDispatchContext(repoDir, { providerId: 'antigravity' }));
    expect(agyRes.status).toBe('completed');
    expect(agyRes.report?.evidence).toContain('permissionMode=request-review');
    expect(agyRes.report?.evidence).toContain('expandedCommands=plan');
    expect(agyEvents.filter((e) => e.type === 'usage')).toHaveLength(1);

    // 5. disposeAllAsync(shortGraceMs) honors short grace period even when instance gracePeriodMs is 5000ms,
    //    and attempts POSIX group kill even when parent isAlive(pid) is false
    const termSignals: string[] = [];
    const hangChild = new MockChildProcess();
    const graceMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      platform: 'darwin',
      gracePeriodMs: 5000,
      spawnProcess: () => hangChild,
      processOps: {
        isAlive: () => false, // simulate reaped parent with live POSIX process group
        terminateTree: async (_pid, sig = 'SIGTERM') => {
          termSignals.push(sig);
          if (sig === 'SIGKILL') {
            hangChild.emit('close', null, 'SIGKILL');
          }
        },
      },
    });
    const hangRun = graceMgr.dispatch(makeDispatchContext(repoDir, { providerId: 'codex' }));
    await vi.waitFor(() => expect(graceMgr.listActiveRuns()[0]?.pid).not.toBeNull());

    const startDispose = Date.now();
    await graceMgr.disposeAllAsync(40);
    const elapsedMs = Date.now() - startDispose;
    expect(elapsedMs).toBeLessThan(1000);
    expect(termSignals).toEqual(['SIGTERM', 'SIGKILL']);
    const disposedOutcome = await hangRun;
    expect(disposedOutcome.status).toBe('cancelled');
    expect(disposedOutcome.error).toBe('ExecutionManager disposed');

    // 6. pid === undefined falls back to child.kill() & post-exit drain guard unblocks when close never fires
    const noPidKills: string[] = [];
    const noPidChild = new EventEmitter() as EventEmitter & {
      pid?: number;
      stdin: PassThrough;
      stdout: PassThrough;
      stderr: PassThrough;
      kill: (sig?: NodeJS.Signals | number) => boolean;
    };
    noPidChild.pid = undefined;
    noPidChild.stdin = new PassThrough();
    noPidChild.stdout = new PassThrough();
    noPidChild.stderr = new PassThrough();
    noPidChild.kill = (sig) => {
      noPidKills.push(String(sig ?? 'SIGTERM'));
      if (sig === 'SIGTERM') {
        noPidChild.emit('exit', null, 'SIGTERM'); // emit exit WITHOUT close!
      }
      return true;
    };
    const drainMgr = new ExecutionManager({
      providerRegistry: ProviderRegistry.createDefault(),
      accountManager,
      gracePeriodMs: 40,
      spawnProcess: () => noPidChild as unknown as HeadlessChildProcess,
    });
    const drainRun = drainMgr.dispatch(makeDispatchContext(repoDir, { providerId: 'codex' }));
    await vi.waitFor(() => expect(noPidKills).toHaveLength(0));
    await vi.waitFor(() => expect(drainMgr.listActiveRuns()).toHaveLength(1));
    // Ensure spawnProcess has run (noPidChild has pid=undefined, so wait one microtask tick)
    await new Promise((r) => setTimeout(r, 15));
    await drainMgr.disposeAllAsync(40);
    const drainRes = await drainRun;
    expect(noPidKills).toContain('SIGTERM');
    expect(drainRes.status).toBe('cancelled');
  });
});
