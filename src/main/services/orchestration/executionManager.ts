import { spawn, type SpawnOptions } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { EventEmitter } from 'node:events';
import type { Readable, Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import type {
  AccountProfile,
  AgentReport,
  HeadlessExecutionRunSummary,
  NormalizedExecutionEvent,
  ProviderId,
} from '@shared/types';
import { buildHeadlessEnv } from '../../platform/envHelper';
import { getCandidateDirectories } from '../../platform/executableResolver';
import { isPathInsideRoot } from '../../platform/pathHelper';
import { isProcessAlive, terminateProcessTree } from '../../platform/processLifecycle';
import type { AccountManager } from '../agent/accountManager';
import { UnsupportedHeadlessExecutionError } from '../agent/providerAdapter';
import type { ProviderRegistry } from '../agent/providerRegistry';
import { AppLogger, scrubSensitiveStrings } from '../logging/logger';
import type { PreferencesService } from '../persistence/preferencesService';
import { createHeadlessParser } from './headlessParsers';
import { agentReportSchema } from './orchestrationSchemas';
import type {
  TaskDispatchContext,
  TaskDispatchOutcome,
  TaskDispatcher,
} from './orchestratorService';
import type { WorkflowManager } from './workflowManager';

const MAX_LINE_BYTES = 256 * 1024;
const MAX_RAW_EXCERPT_CHARS = 32_000;
const MAX_TASK_LOG_ENTRIES_PER_RUN = 200;
const DEFAULT_GRACE_PERIOD_MS = 1500;

export interface HeadlessChildProcess extends EventEmitter {
  readonly pid?: number;
  readonly stdin: Writable | null;
  readonly stdout: Readable | null;
  readonly stderr: Readable | null;
  kill(signal?: NodeJS.Signals | number): boolean;
}

export type HeadlessSpawnFn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => HeadlessChildProcess;

export interface ExecutionProcessLifecycleOps {
  isAlive: (pid: number) => boolean;
  terminateTree: (pid: number, signal?: 'SIGTERM' | 'SIGKILL') => Promise<void>;
}

export interface ExecutionManagerDependencies {
  providerRegistry: ProviderRegistry;
  accountManager: AccountManager;
  workflowManager?: WorkflowManager;
  preferencesService?: PreferencesService;
  spawnProcess?: HeadlessSpawnFn;
  processOps?: ExecutionProcessLifecycleOps;
  platform?: NodeJS.Platform;
  gracePeriodMs?: number;
  onEvent?: (event: NormalizedExecutionEvent) => void;
}

interface ActiveExecutionRun {
  summary: HeadlessExecutionRunSummary;
  abortController: AbortController;
  child: HeadlessChildProcess | null;
  closed: boolean;
  terminatePromise: Promise<void> | null;
  exitedPromise: Promise<void>;
  resolveExited: () => void;
}

function defaultSpawnProcess(
  command: string,
  args: readonly string[],
  options: SpawnOptions,
): HeadlessChildProcess {
  return spawn(command, args, options) as unknown as HeadlessChildProcess;
}

/**
 * Owns dedicated headless child-process execution for orchestrated tasks.
 * Strictly separated from interactive PTY terminals in TerminalManager.
 */
export class ExecutionManager implements TaskDispatcher {
  private readonly logger = new AppLogger('orchestration:execution');
  private readonly activeRuns = new Map<string, ActiveExecutionRun>();
  private readonly pendingPersistenceOps = new Set<Promise<void>>();
  private persistenceFailedCount = 0;
  private readonly spawnProcess: HeadlessSpawnFn;
  private readonly processOps: ExecutionProcessLifecycleOps;
  private readonly platform: NodeJS.Platform;
  private readonly gracePeriodMs: number;

  constructor(private readonly deps: ExecutionManagerDependencies) {
    this.spawnProcess = deps.spawnProcess ?? defaultSpawnProcess;
    this.processOps = deps.processOps ?? {
      isAlive: isProcessAlive,
      terminateTree: (pid, signal) => terminateProcessTree(pid, signal, this.platform),
    };
    this.platform = deps.platform ?? process.platform;
    this.gracePeriodMs = deps.gracePeriodMs ?? DEFAULT_GRACE_PERIOD_MS;
  }

  private runKey(workflowId: string, taskId: string): string {
    return `${workflowId}::${taskId}`;
  }

  listActiveRuns(): HeadlessExecutionRunSummary[] {
    return Array.from(this.activeRuns.values()).map((entry) => ({ ...entry.summary }));
  }

  async drainPendingPersistence(
    timeoutMs = 500,
  ): Promise<{ drained: boolean; pendingCount: number; failedCount: number }> {
    const budgetMs = Math.max(0, timeoutMs);
    const deadline = Date.now() + budgetMs;

    while (this.pendingPersistenceOps.size > 0) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        return {
          drained: false,
          pendingCount: this.pendingPersistenceOps.size,
          failedCount: this.persistenceFailedCount,
        };
      }
      const snapshot = Array.from(this.pendingPersistenceOps);
      let timer: ReturnType<typeof setTimeout> | null = null;
      let timedOut = false;
      try {
        await Promise.race([
          Promise.allSettled(snapshot),
          new Promise<void>((resolve) => {
            timer = setTimeout(() => {
              timedOut = true;
              resolve();
            }, remainingMs);
            timer.unref?.();
          }),
        ]);
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
      if (timedOut) {
        return {
          drained: this.pendingPersistenceOps.size === 0,
          pendingCount: this.pendingPersistenceOps.size,
          failedCount: this.persistenceFailedCount,
        };
      }
    }

    return { drained: true, pendingCount: 0, failedCount: this.persistenceFailedCount };
  }

  async cancelRun(workflowId: string, taskId: string): Promise<void> {
    const run = this.activeRuns.get(this.runKey(workflowId, taskId));
    if (!run) {
      return;
    }
    run.abortController.abort('Cancelled by ExecutionManager');
    await this.terminateActiveRun(run, this.gracePeriodMs);
  }

  async disposeAllAsync(graceMs = this.gracePeriodMs): Promise<void> {
    const runs = Array.from(this.activeRuns.values());
    if (runs.length === 0) {
      return;
    }
    this.logger.info('Disposing active headless execution runs', { count: runs.length });

    await Promise.all(
      runs.map(async (run) => {
        run.abortController.abort('ExecutionManager disposed');
        await this.terminateActiveRun(run, graceMs);
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          await Promise.race([
            run.exitedPromise,
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, Math.min(graceMs, 250));
              timer.unref?.();
            }),
          ]);
        } finally {
          if (timer) {
            clearTimeout(timer);
          }
        }
      }),
    );

    this.activeRuns.clear();
  }

  private resolveAbortReason(external: AbortSignal, internal: AbortSignal): string {
    if (typeof external.reason === 'string' && external.reason.trim()) {
      return external.reason;
    }
    if (typeof internal.reason === 'string' && internal.reason.trim()) {
      return internal.reason;
    }
    return 'Headless task execution cancelled.';
  }

  private emitEvent(event: NormalizedExecutionEvent): void {
    try {
      this.deps.onEvent?.(event);
    } catch (error) {
      this.logger.warn('Execution event listener threw', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private buildTaskPrompt(context: TaskDispatchContext, effectiveWriteApproved: boolean): string {
    const { task, role } = context;
    const sections = [
      `Task Context: ${task.title}`,
      `Role: ${role.name}`,
      `Role Instructions:\n${role.systemInstructions}`,
      `Task Description:\n${task.description}`,
      `Acceptance Criteria:\n${task.acceptanceCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}`,
      effectiveWriteApproved
        ? 'Execution Boundary: Write access has been explicitly approved for this task within the project workspace.'
        : 'Execution Boundary: READ-ONLY mode. Do not modify files, write to disk, or run destructive commands.',
    ];
    if (task.structuredCriteria && task.structuredCriteria.length > 0) {
      const formattedCriteria = task.structuredCriteria
        .map((c, i) => {
          const details: string[] = [];
          if (c.targetPath) details.push(`targetPath=${c.targetPath}`);
          if (c.expectedCommand) details.push(`expectedCommand=${c.expectedCommand}`);
          if (c.expectedText) details.push(`expectedText=${c.expectedText}`);
          const suffix = details.length > 0 ? ` (${details.join(', ')})` : '';
          return `${i + 1}. [${c.kind}${c.required ? ', required' : ''}] ${c.description}${suffix}`;
        })
        .join('\n');
      sections.push(`Structured Acceptance Criteria:\n${formattedCriteria}`);
    }
    if (task.revisionFeedback) {
      sections.push(`Revision Feedback:\n${task.revisionFeedback}`);
    }
    return sections.join('\n\n');
  }

  private async validateWorkingDirectory(
    projectRootPath: string,
    targetCwd: string,
  ): Promise<{ ok: true; realCwd: string } | { ok: false; reason: string }> {
    let realRoot: string;
    let realCwd: string;
    try {
      realRoot = await fs.realpath(projectRootPath);
    } catch {
      return { ok: false, reason: `Project root directory does not exist: ${projectRootPath}` };
    }
    try {
      realCwd = await fs.realpath(targetCwd);
    } catch {
      return { ok: false, reason: `Working directory does not exist: ${targetCwd}` };
    }

    const stat = await fs.stat(realCwd).catch(() => null);
    if (!stat || !stat.isDirectory()) {
      return { ok: false, reason: `Working directory is not a directory: ${targetCwd}` };
    }

    if (!isPathInsideRoot(realRoot, realCwd, this.platform)) {
      return {
        ok: false,
        reason: `Working directory "${realCwd}" escapes project root "${realRoot}".`,
      };
    }

    return { ok: true, realCwd };
  }

  private async ensureProfileDirectories(
    envOverrides: Record<string, string>,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    const xdgKeys = ['XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME'] as const;
    for (const key of xdgKeys) {
      const dir = envOverrides[key];
      if (!dir) continue;
      try {
        await fs.mkdir(dir, { recursive: true });
      } catch (error) {
        return {
          ok: false,
          reason: `Failed to prepare OpenCode ${key} directory "${dir}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        };
      }
    }
    return { ok: true };
  }

  private async terminateActiveRun(run: ActiveExecutionRun, graceMs: number): Promise<void> {
    if (!run.child && run.summary.pid === null) {
      return;
    }
    if (run.terminatePromise) {
      return run.terminatePromise;
    }

    run.terminatePromise = (async () => {
      if (run.closed) {
        return;
      }

      const pid = run.summary.pid;
      if (pid !== null) {
        // On POSIX, target the process group (-pid) even if the direct parent exited so grandchildren are killed.
        if (this.platform !== 'win32' || this.processOps.isAlive(pid)) {
          await this.processOps.terminateTree(pid, 'SIGTERM');
        }
      } else if (run.child) {
        try {
          run.child.kill('SIGTERM');
        } catch {
          // Ignore if child already exited.
        }
      }

      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          run.exitedPromise,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, graceMs);
            timer.unref?.();
          }),
        ]);
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }

      if (!run.closed) {
        if (pid !== null) {
          if (this.platform !== 'win32' || this.processOps.isAlive(pid)) {
            await this.processOps.terminateTree(pid, 'SIGKILL');
          }
        } else if (run.child) {
          try {
            run.child.kill('SIGKILL');
          } catch {
            // Ignore if child already exited.
          }
        }
      }
    })();

    return run.terminatePromise;
  }

  private createLineSplitter(
    onLine: (line: string) => void,
  ): { push: (chunk: Buffer | string) => void; flush: () => void } {
    const decoder = new StringDecoder('utf8');
    let buffered = '';
    let bufferedBytes = 0;
    let droppingOversized = false;

    const emitBounded = (rawLine: string): void => {
      const clean = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (Buffer.byteLength(clean, 'utf8') > MAX_LINE_BYTES) {
        const sliced = Buffer.from(clean, 'utf8').subarray(0, MAX_LINE_BYTES).toString('utf8');
        onLine(`${sliced} [TRUNCATED]`);
      } else {
        onLine(clean);
      }
    };

    return {
      push: (chunk: Buffer | string) => {
        const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
        if (!text) return;

        let start = 0;
        for (let i = 0; i < text.length; i += 1) {
          if (text[i] === '\n') {
            const segment = text.slice(start, i);
            if (!droppingOversized) {
              const segBytes = Buffer.byteLength(segment, 'utf8');
              if (bufferedBytes + segBytes > MAX_LINE_BYTES) {
                const room = Math.max(0, MAX_LINE_BYTES - bufferedBytes);
                const clipped = Buffer.from(segment, 'utf8').subarray(0, room).toString('utf8');
                emitBounded(`${buffered}${clipped} [TRUNCATED]`);
              } else {
                emitBounded(`${buffered}${segment}`);
              }
            } else {
              emitBounded(`${buffered} [TRUNCATED]`);
              droppingOversized = false;
            }
            buffered = '';
            bufferedBytes = 0;
            start = i + 1;
          }
        }

        const remainder = text.slice(start);
        if (remainder && !droppingOversized) {
          const remBytes = Buffer.byteLength(remainder, 'utf8');
          if (bufferedBytes + remBytes > MAX_LINE_BYTES) {
            const room = Math.max(0, MAX_LINE_BYTES - bufferedBytes);
            buffered += Buffer.from(remainder, 'utf8').subarray(0, room).toString('utf8');
            bufferedBytes = Buffer.byteLength(buffered, 'utf8');
            droppingOversized = true;
          } else {
            buffered += remainder;
            bufferedBytes += remBytes;
          }
        }
      },
      flush: () => {
        const tail = decoder.end();
        if (tail && !droppingOversized) {
          buffered += tail;
        }
        if (buffered.length > 0) {
          emitBounded(droppingOversized ? `${buffered} [TRUNCATED]` : buffered);
          buffered = '';
          bufferedBytes = 0;
          droppingOversized = false;
        }
      },
    };
  }

  private buildHonestReport(params: {
    taskId: string;
    providerId: ProviderId;
    status: 'completed' | 'failed' | 'blocked' | 'cancelled';
    exitCode: number | null;
    durationMs: number;
    finalText: string;
    filesModified: string[];
    commandsExecuted: string[];
    warnings: string[];
    error: string | null;
    rawOutputExcerpt: string;
    permissionMode?: string | null;
    expandedCommands?: string[];
  }): AgentReport {
    const completionStatus: AgentReport['completionStatus'] =
      params.status === 'completed'
        ? 'reported_complete'
        : params.status === 'blocked'
          ? 'blocked'
          : 'failed';

    const summaryRaw =
      params.status === 'completed'
        ? params.finalText || `Completed ${params.taskId} via ${params.providerId} (exit 0).`
        : params.error || params.finalText || `Task ${params.taskId} ended with status ${params.status}.`;

    const summary = scrubSensitiveStrings(summaryRaw).slice(0, 7900) || `Task ${params.taskId} ${params.status}.`;
    const evidence: string[] = [`exitCode=${params.exitCode ?? 'null'}`, `durationMs=${params.durationMs}`];
    if (params.permissionMode) {
      evidence.push(`permissionMode=${params.permissionMode}`);
    }
    if (params.expandedCommands && params.expandedCommands.length > 0) {
      evidence.push(`expandedCommands=${params.expandedCommands.join(',')}`);
    }
    if (params.commandsExecuted.length > 0) {
      evidence.push(`commands=${params.commandsExecuted.length}`);
    }
    if (params.filesModified.length > 0) {
      evidence.push(`files=${params.filesModified.length}`);
    }

    return agentReportSchema.parse({
      taskId: params.taskId,
      providerId: params.providerId,
      summary,
      filesModified: params.filesModified.slice(0, 500),
      commandsExecuted: params.commandsExecuted.slice(0, 200),
      testResults: [],
      unresolvedIssues: params.error
        ? [scrubSensitiveStrings(params.error).slice(0, 1900)]
        : params.warnings.slice(0, 10).map((w) => w.slice(0, 1900)),
      completionStatus,
      exitCode: params.exitCode,
      durationMs: Math.max(0, Math.round(params.durationMs)),
      evidence,
      rawOutputExcerpt: scrubSensitiveStrings(params.rawOutputExcerpt).slice(-MAX_RAW_EXCERPT_CHARS),
      createdAt: new Date().toISOString(),
    }) as AgentReport;
  }

  async dispatch(context: TaskDispatchContext): Promise<TaskDispatchOutcome> {
    const key = this.runKey(context.workflow.id, context.task.id);
    if (this.activeRuns.has(key)) {
      throw new Error(
        `Duplicate execution prevented: task "${context.task.id}" in workflow "${context.workflow.id}" is already running.`,
      );
    }

    const runId = crypto.randomUUID();
    const startedAtMs = Date.now();
    const startedAtIso = new Date(startedAtMs).toISOString();
    let resolveExited!: () => void;
    const exitedPromise = new Promise<void>((resolve) => {
      resolveExited = resolve;
    });

    const run: ActiveExecutionRun = {
      summary: {
        runId,
        workflowId: context.workflow.id,
        taskId: context.task.id,
        providerId: context.providerId,
        accountId: context.accountId ?? null,
        nativeSessionId: null,
        pid: null,
        startedAt: startedAtIso,
      },
      abortController: new AbortController(),
      child: null,
      closed: false,
      terminatePromise: null,
      exitedPromise,
      resolveExited,
    };

    // Reserve synchronously before any await so concurrent dispatches cannot race
    this.activeRuns.set(key, run);

    const onSetupAbort = (): void => {
      run.abortController.abort(context.signal.reason ?? 'Aborted');
    };
    context.signal.addEventListener('abort', onSetupAbort, { once: true });

    const releaseBeforeSpawn = (): void => {
      context.signal.removeEventListener('abort', onSetupAbort);
      run.closed = true;
      this.activeRuns.delete(key);
      run.resolveExited();
    };

    let spec;
    let account: AccountProfile | null = null;
    try {
      if (context.signal.aborted || run.abortController.signal.aborted) {
        releaseBeforeSpawn();
        return {
          status: 'cancelled',
          executionRunId: runId,
          error: this.resolveAbortReason(context.signal, run.abortController.signal),
        };
      }

      if (
        context.task.writeAccessRequired &&
        (context.task.requiresApproval || !context.writeAccessApproved)
      ) {
        releaseBeforeSpawn();
        return {
          status: 'blocked',
          executionRunId: runId,
          error: `Write-capable task "${context.task.id}" cannot execute without explicit write approval.`,
        };
      }

      const effectiveWriteApproved =
        context.task.writeAccessRequired &&
        !context.task.requiresApproval &&
        context.writeAccessApproved;

      const targetCwd = context.workingDirectory ?? context.projectRootPath;
      const cwdCheck = await this.validateWorkingDirectory(context.projectRootPath, targetCwd);
      if (!cwdCheck.ok) {
        releaseBeforeSpawn();
        return {
          status: 'blocked',
          executionRunId: runId,
          error: cwdCheck.reason,
        };
      }

      if (context.accountId !== null) {
        try {
          account = await this.deps.accountManager.getOrThrow(context.accountId);
        } catch (error) {
          releaseBeforeSpawn();
          return {
            status: 'blocked',
            executionRunId: runId,
            error:
              error instanceof Error ? error.message : `Account not found: ${context.accountId}`,
          };
        }
        if (account.providerId !== context.providerId) {
          releaseBeforeSpawn();
          return {
            status: 'blocked',
            executionRunId: runId,
            error: `Requested account "${account.id}" belongs to provider "${account.providerId}", not "${context.providerId}".`,
          };
        }
      }

      const accountSelection = this.deps.accountManager.evaluateHeadlessAccountSelection(account);
      if (!accountSelection.supported) {
        releaseBeforeSpawn();
        return {
          status: 'blocked',
          executionRunId: runId,
          error: accountSelection.reason,
        };
      }

      const dirPrep = await this.ensureProfileDirectories(accountSelection.envOverrides);
      if (!dirPrep.ok) {
        releaseBeforeSpawn();
        return {
          status: 'failed',
          executionRunId: runId,
          error: dirPrep.reason,
        };
      }

      const adapter = this.deps.providerRegistry.get(context.providerId);
      if (!adapter || !adapter.buildHeadlessSpec) {
        releaseBeforeSpawn();
        return {
          status: 'blocked',
          executionRunId: runId,
          error: `Provider "${context.providerId}" does not support headless execution.`,
        };
      }

      const prefs = this.deps.preferencesService
        ? await this.deps.preferencesService.get().catch(() => null)
        : null;
      const customExecutablePath =
        context.providerId === 'antigravity' ? prefs?.antigravityCliPath : undefined;

      const hasGitDir = await fs
        .stat(path.join(cwdCheck.realCwd, '.git'))
        .then(() => true)
        .catch(() => false);

      try {
        spec = await adapter.buildHeadlessSpec({
          workingDirectory: cwdCheck.realCwd,
          prompt: this.buildTaskPrompt(context, effectiveWriteApproved),
          writeAccessRequired: context.task.writeAccessRequired,
          writeAccessApproved: effectiveWriteApproved,
          allowOpenCodeAutoApprove: context.workflow.executionSettings.allowOpenCodeAutoApprove,
          timeoutMs: context.workflow.executionSettings.defaultTimeoutMs,
          resumeNativeConversationId: context.task.nativeSessionId ?? undefined,
          title: `${context.workflow.title}: ${context.task.title}`,
          skipGitRepoCheck: !hasGitDir,
          account,
          accountEnvOverrides: accountSelection.envOverrides,
          customExecutablePath,
        });
      } catch (error) {
        releaseBeforeSpawn();
        if (error instanceof UnsupportedHeadlessExecutionError) {
          return { status: 'blocked', executionRunId: runId, error: error.message };
        }
        return {
          status: 'failed',
          executionRunId: runId,
          error: error instanceof Error ? error.message : String(error),
        };
      }

      if (this.platform === 'win32' && /\.(cmd|bat)$/i.test(spec.executable)) {
        releaseBeforeSpawn();
        return {
          status: 'blocked',
          executionRunId: runId,
          error:
            'Cannot safely execute Windows batch shim (.cmd/.bat) without shell interpolation; configure the direct executable path.',
        };
      }

      if (context.signal.aborted || run.abortController.signal.aborted) {
        releaseBeforeSpawn();
        return {
          status: 'cancelled',
          executionRunId: runId,
          error: this.resolveAbortReason(context.signal, run.abortController.signal),
        };
      }
    } catch (error) {
      releaseBeforeSpawn();
      throw error;
    }

    context.signal.removeEventListener('abort', onSetupAbort);

    const parser = createHeadlessParser(context.providerId, {
      runId,
      workflowId: context.workflow.id,
      taskId: context.task.id,
      providerId: context.providerId,
    });

    const env = buildHeadlessEnv(
      process.env,
      spec.envOverrides,
      this.platform,
      getCandidateDirectories(this.platform),
    );

    let child: HeadlessChildProcess;
    try {
      child = this.spawnProcess(spec.executable, spec.args, {
        cwd: spec.cwd,
        env,
        shell: false,
        detached: this.platform !== 'win32',
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      run.closed = true;
      this.activeRuns.delete(key);
      run.resolveExited();
      const message = scrubSensitiveStrings(
        error instanceof Error ? error.message : String(error),
      );
      const report = this.buildHonestReport({
        taskId: context.task.id,
        providerId: context.providerId,
        status: 'failed',
        exitCode: null,
        durationMs: Date.now() - startedAtMs,
        finalText: '',
        filesModified: [],
        commandsExecuted: [],
        warnings: [],
        error: `Failed to spawn ${context.providerId}: ${message}`,
        rawOutputExcerpt: '',
      });
      return {
        status: 'failed',
        report,
        executionRunId: runId,
        nativeSessionId: null,
        error: report.summary,
      };
    }

    run.child = child;
    run.summary.pid = typeof child.pid === 'number' ? child.pid : null;

    const pendingPersistenceOps: Array<Promise<void>> = [];
    const trackPersistence = (op: Promise<unknown>, operation: string): void => {
      const tracked = op.then(
        () => undefined,
        (error: unknown) => {
          this.persistenceFailedCount += 1;
          this.logger.warn('Execution persistence operation failed', {
            operation,
            workflowId: context.workflow.id,
            taskId: context.task.id,
            runId,
            error: scrubSensitiveStrings(
              error instanceof Error ? error.message : String(error),
            ),
          });
        },
      );
      this.pendingPersistenceOps.add(tracked);
      void tracked.finally(() => {
        this.pendingPersistenceOps.delete(tracked);
      });
      pendingPersistenceOps.push(tracked);
    };

    if (this.deps.workflowManager) {
      trackPersistence(
        this.deps.workflowManager.updateTaskExecutionMetadata(context.workflow.id, context.task.id, {
          executionRunId: runId,
        }),
        'updateTaskExecutionMetadata',
      );
    }

    if (child.stdin) {
      child.stdin.on('error', () => {
        // Ignore EPIPE when child exits before consuming stdin.
      });
      if (spec.stdinInput !== undefined) {
        child.stdin.write(spec.stdinInput);
      }
      child.stdin.end();
    }

    let rawExcerpt = '';
    const appendExcerpt = (line: string): void => {
      const scrubbed = scrubSensitiveStrings(line);
      if (!scrubbed) return;
      rawExcerpt = `${rawExcerpt}${rawExcerpt ? '\n' : ''}${scrubbed}`;
      if (rawExcerpt.length > MAX_RAW_EXCERPT_CHARS) {
        rawExcerpt = rawExcerpt.slice(-MAX_RAW_EXCERPT_CHARS);
      }
    };

    let taskLogsEmitted = 0;
    const appendTaskLog = (level: 'info' | 'warn' | 'error', message: string): void => {
      if (!this.deps.workflowManager || taskLogsEmitted >= MAX_TASK_LOG_ENTRIES_PER_RUN) {
        return;
      }
      taskLogsEmitted += 1;
      trackPersistence(
        this.deps.workflowManager.appendTaskLog(context.workflow.id, context.task.id, {
          timestamp: new Date().toISOString(),
          level,
          source: 'agent',
          message: scrubSensitiveStrings(message).slice(0, 8000),
        }),
        'appendTaskLog',
      );
    };

    const handleParsedEvents = (events: NormalizedExecutionEvent[]): void => {
      for (const evt of events) {
        if (evt.type === 'session_started' && evt.nativeSessionId) {
          run.summary.nativeSessionId = evt.nativeSessionId;
          if (this.deps.workflowManager) {
            trackPersistence(
              this.deps.workflowManager.updateTaskExecutionMetadata(
                context.workflow.id,
                context.task.id,
                {
                  executionRunId: runId,
                  nativeSessionId: evt.nativeSessionId,
                },
              ),
              'updateTaskExecutionMetadata',
            );
          }
        }
        if (evt.type === 'warning') {
          appendTaskLog('warn', evt.message);
        } else if (evt.type === 'tool_activity') {
          appendTaskLog('info', `[${evt.toolName}] ${evt.summary}`);
        }
        this.emitEvent(evt);
      }
    };

    const stdoutSplitter = this.createLineSplitter((line) => {
      appendExcerpt(line);
      handleParsedEvents(parser.parseStdoutLine(line));
    });
    const stderrSplitter = this.createLineSplitter((line) => {
      appendExcerpt(`[stderr] ${line}`);
      handleParsedEvents(parser.parseStderrLine(line));
    });

    child.stdout?.on('data', (chunk: Buffer | string) => stdoutSplitter.push(chunk));
    child.stderr?.on('data', (chunk: Buffer | string) => stderrSplitter.push(chunk));

    const onExternalAbort = (): void => {
      run.abortController.abort(context.signal.reason ?? 'Aborted');
      void this.terminateActiveRun(run, this.gracePeriodMs);
    };

    context.signal.addEventListener('abort', onExternalAbort, { once: true });

    if (context.signal.aborted) {
      onExternalAbort();
    }

    const result = await new Promise<TaskDispatchOutcome>((resolve) => {
      let settled = false;
      let spawnErrorMessage: string | null = null;
      let postExitDrainTimer: ReturnType<typeof setTimeout> | null = null;

      const finish = (exitCode: number | null, signal: NodeJS.Signals | null): void => {
        if (settled) return;
        settled = true;

        if (postExitDrainTimer) {
          clearTimeout(postExitDrainTimer);
          postExitDrainTimer = null;
        }
        context.signal.removeEventListener('abort', onExternalAbort);
        stdoutSplitter.flush();
        stderrSplitter.flush();
        run.closed = true;
        this.activeRuns.delete(key);
        run.resolveExited();

        const durationMs = Date.now() - startedAtMs;
        const finalState = parser.getFinalState();
        const wasAborted =
          context.signal.aborted || run.abortController.signal.aborted;

        let status: 'completed' | 'failed' | 'blocked' | 'cancelled';
        let errorMsg: string | null = null;

        if (wasAborted) {
          status = 'cancelled';
          errorMsg = this.resolveAbortReason(context.signal, run.abortController.signal);
        } else if (spawnErrorMessage) {
          status = 'failed';
          errorMsg = spawnErrorMessage;
        } else if (
          exitCode === 0 &&
          !finalState.fatalError &&
          (finalState.hasTerminalProtocolEvent || finalState.finalText.length > 0)
        ) {
          status = 'completed';
        } else {
          status = 'failed';
          errorMsg =
            finalState.fatalError ??
            (exitCode === 0
              ? 'Provider exited with code 0 without a completion event or assistant output.'
              : signal
                ? `Process terminated by signal ${signal}.`
                : `Process exited with code ${exitCode ?? 'unknown'}.`);
        }

        const report = this.buildHonestReport({
          taskId: context.task.id,
          providerId: context.providerId,
          status,
          exitCode,
          durationMs,
          finalText: finalState.finalText,
          filesModified: finalState.filesModified,
          commandsExecuted: finalState.commandsExecuted,
          warnings: finalState.warnings,
          error: errorMsg,
          rawOutputExcerpt: rawExcerpt,
          permissionMode: finalState.permissionMode,
          expandedCommands: finalState.expandedCommands,
        });

        this.emitEvent({
          type: 'completed',
          runId,
          workflowId: context.workflow.id,
          taskId: context.task.id,
          providerId: context.providerId,
          status,
          exitCode,
          signal: signal ? String(signal) : null,
          summary: report.summary,
          error: errorMsg,
          durationMs,
          timestamp: new Date().toISOString(),
        });

        resolve({
          status,
          report,
          executionRunId: runId,
          nativeSessionId: finalState.nativeSessionId ?? run.summary.nativeSessionId,
          ...(errorMsg ? { error: errorMsg } : {}),
        });
      };

      child.once('error', (err: Error) => {
        spawnErrorMessage = scrubSensitiveStrings(err.message);
        finish(null, null);
      });

      child.once('exit', (code: number | null, signal: NodeJS.Signals | null) => {
        if (settled || postExitDrainTimer) {
          return;
        }
        const drainMs = Math.min(this.gracePeriodMs, 250);
        postExitDrainTimer = setTimeout(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
          finish(code, signal);
        }, drainMs);
        postExitDrainTimer.unref?.();
      });

      child.once('close', (code: number | null, signal: NodeJS.Signals | null) => {
        finish(code, signal);
      });
    });

    await Promise.allSettled(pendingPersistenceOps);
    return result;
  }
}
