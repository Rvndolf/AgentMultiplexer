import type {
  NormalizedExecutionEvent,
  OrchestrationExecutionEventBatch,
  StartupRecoverySummary,
  WorkflowRecord,
} from '@shared/types';
import type { AgentActivityService } from '../activity/agentActivityService';
import { AppLogger, scrubSensitiveStrings } from '../logging/logger';

export interface OrchestrationEventBridgeDependencies {
  agentActivityService?: AgentActivityService;
  workflowThrottleMs?: number;
  executionBatchMs?: number;
  maxBufferedEventsPerTask?: number;
  maxBatchChars?: number;
  maxTrackedWorkflows?: number;
}

interface ExecutionBufferEntry {
  projectId: string | null;
  workflowId: string;
  taskId: string;
  events: NormalizedExecutionEvent[];
  totalChars: number;
  truncatedCount: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const DEFAULT_WORKFLOW_THROTTLE_MS = 120;
const DEFAULT_EXECUTION_BATCH_MS = 80;
const DEFAULT_MAX_BUFFERED_EVENTS_PER_TASK = 50;
const DEFAULT_MAX_BATCH_CHARS = 16 * 1024;
const DEFAULT_MAX_TRACKED_WORKFLOWS = 200;
const TRUNCATED_SUFFIX = '\n...[truncated]';

function buildStatusSignature(workflow: WorkflowRecord): string {
  const taskSigs = workflow.tasks
    .map(
      (t) =>
        `${t.id}:${t.status}:${t.requiresApproval ? 1 : 0}:${t.retryCount}:${t.revisionCount ?? 0}`,
    )
    .join('|');
  return `${workflow.status}::${workflow.finalReport ? 1 : 0}::${taskSigs}`;
}

function estimateEventChars(event: NormalizedExecutionEvent): number {
  switch (event.type) {
    case 'text_delta':
      return event.text.length;
    case 'tool_activity':
      return (event.summary?.length ?? 0) + (event.filePath?.length ?? 0) + (event.command?.length ?? 0);
    case 'warning':
      return event.message.length;
    case 'completed':
      return (event.summary?.length ?? 0) + (event.error?.length ?? 0);
    default:
      return 32;
  }
}

function truncateToLimit(value: string, maxChars: number): { text: string; truncated: boolean } {
  if (value.length <= maxChars) {
    return { text: value, truncated: false };
  }
  if (maxChars <= TRUNCATED_SUFFIX.length) {
    return { text: value.slice(0, Math.max(0, maxChars)), truncated: true };
  }
  return {
    text: `${value.slice(0, maxChars - TRUNCATED_SUFFIX.length)}${TRUNCATED_SUFFIX}`,
    truncated: true,
  };
}

const MAX_SCRUB_DEPTH = 12;
const TRUNCATED_DEPTH_SENTINEL = '[TRUNCATED_DEPTH]';
const CIRCULAR_SENTINEL = '[CIRCULAR]';
const UNSUPPORTED_OBJECT_SENTINEL = '[UNSUPPORTED_OBJECT]';
const TERMINAL_WORKFLOW_STATUSES = new Set(['completed', 'failed', 'cancelled']);
const TERMINAL_TASK_STATUSES = new Set(['completed', 'failed', 'cancelled', 'blocked']);

/**
 * Recursively clones plain objects, arrays, and supported built-in containers while
 * scrubbing every string field with scrubSensitiveStrings() without mutating the source.
 * Fails closed on excessive depth, circular references, and unknown object types.
 */
export function scrubStringsDeep<T>(
  value: T,
  depth = 0,
  cache: WeakMap<object, unknown> = new WeakMap(),
  active: WeakSet<object> = new WeakSet(),
): T {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return scrubSensitiveStrings(value) as unknown as T;
  }
  if (typeof value === 'function') {
    return UNSUPPORTED_OBJECT_SENTINEL as unknown as T;
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (depth > MAX_SCRUB_DEPTH) {
    return TRUNCATED_DEPTH_SENTINEL as unknown as T;
  }

  const obj = value as unknown as object;
  if (active.has(obj)) {
    return CIRCULAR_SENTINEL as unknown as T;
  }
  if (cache.has(obj)) {
    return cache.get(obj) as T;
  }

  if (Array.isArray(value)) {
    const cloned: unknown[] = [];
    cache.set(obj, cloned);
    active.add(obj);
    try {
      for (const item of value) {
        cloned.push(scrubStringsDeep(item, depth + 1, cache, active));
      }
      return cloned as unknown as T;
    } finally {
      active.delete(obj);
    }
  }

  if (value instanceof Date) {
    return new Date(value.getTime()) as unknown as T;
  }

  if (value instanceof URL) {
    const clonedUrl = new URL(value.toString());
    if (clonedUrl.password) {
      clonedUrl.password = '[REDACTED]';
    }
    return scrubSensitiveStrings(clonedUrl.toString()) as unknown as T;
  }

  if (value instanceof Error) {
    const cloned: Record<string, unknown> = {
      name: scrubSensitiveStrings(value.name),
      message: scrubSensitiveStrings(value.message),
    };
    cache.set(obj, cloned);
    active.add(obj);
    try {
      const errCause = (value as { cause?: unknown }).cause;
      if (errCause !== undefined) {
        cloned.cause = scrubStringsDeep(errCause, depth + 1, cache, active);
      }
      return cloned as unknown as T;
    } finally {
      active.delete(obj);
    }
  }

  if (value instanceof Map) {
    const cloned = new Map<unknown, unknown>();
    cache.set(obj, cloned);
    active.add(obj);
    try {
      for (const [k, v] of value.entries()) {
        cloned.set(
          scrubStringsDeep(k, depth + 1, cache, active),
          scrubStringsDeep(v, depth + 1, cache, active),
        );
      }
      return cloned as unknown as T;
    } finally {
      active.delete(obj);
    }
  }

  if (value instanceof Set) {
    const cloned = new Set<unknown>();
    cache.set(obj, cloned);
    active.add(obj);
    try {
      for (const item of value.values()) {
        cloned.add(scrubStringsDeep(item, depth + 1, cache, active));
      }
      return cloned as unknown as T;
    } finally {
      active.delete(obj);
    }
  }

  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return UNSUPPORTED_OBJECT_SENTINEL as unknown as T;
  }

  const cloned: Record<string, unknown> = {};
  cache.set(obj, cloned);
  active.add(obj);
  try {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      cloned[scrubSensitiveStrings(k)] = scrubStringsDeep(v, depth + 1, cache, active);
    }
    return cloned as T;
  } finally {
    active.delete(obj);
  }
}

function scrubExecutionEvent(event: NormalizedExecutionEvent): NormalizedExecutionEvent {
  return scrubStringsDeep(event);
}

function scrubWorkflowSnapshot(workflow: WorkflowRecord): WorkflowRecord {
  return scrubStringsDeep(workflow);
}

function scrubRecoverySummary(summary: StartupRecoverySummary): StartupRecoverySummary {
  return scrubStringsDeep(summary);
}

/**
 * Coalesces, throttles, bounds, and scrubs orchestration snapshots, execution streams,
 * and recovery summaries from existing Phase 4 services before forwarding to listeners
 * and AgentActivityService.
 */
export class OrchestrationEventBridge {
  private readonly logger = new AppLogger('orchestration:events');
  private readonly workflowThrottleMs: number;
  private readonly executionBatchMs: number;
  private readonly maxBufferedEventsPerTask: number;
  private readonly maxBatchChars: number;
  private readonly maxTrackedWorkflows: number;

  private readonly workflowListeners = new Set<(workflow: WorkflowRecord) => void>();
  private readonly executionBatchListeners = new Set<
    (batch: OrchestrationExecutionEventBatch) => void
  >();
  private readonly recoveryListeners = new Set<(summary: StartupRecoverySummary) => void>();

  private readonly workflowProjectMap = new Map<string, string>();
  private readonly lastStatusSignatures = new Map<string, string>();
  private readonly pendingWorkflowSnapshots = new Map<string, WorkflowRecord>();
  private readonly workflowTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly executionBuffers = new Map<string, ExecutionBufferEntry>();
  private readonly ownedActivityKeysByWorkflow = new Map<string, Set<string>>();
  private readonly settledWorkflows = new Set<string>();

  private lastRecoverySummary: StartupRecoverySummary | null = null;
  private disposed = false;

  constructor(private readonly deps: OrchestrationEventBridgeDependencies = {}) {
    this.workflowThrottleMs = Math.max(0, deps.workflowThrottleMs ?? DEFAULT_WORKFLOW_THROTTLE_MS);
    this.executionBatchMs = Math.max(0, deps.executionBatchMs ?? DEFAULT_EXECUTION_BATCH_MS);
    this.maxBufferedEventsPerTask = Math.max(
      1,
      deps.maxBufferedEventsPerTask ?? DEFAULT_MAX_BUFFERED_EVENTS_PER_TASK,
    );
    this.maxBatchChars = Math.max(256, deps.maxBatchChars ?? DEFAULT_MAX_BATCH_CHARS);
    this.maxTrackedWorkflows = Math.max(10, deps.maxTrackedWorkflows ?? DEFAULT_MAX_TRACKED_WORKFLOWS);
  }

  onWorkflowUpdated(listener: (workflow: WorkflowRecord) => void): () => void {
    if (this.disposed) {
      return () => {};
    }
    this.workflowListeners.add(listener);
    return () => {
      this.workflowListeners.delete(listener);
    };
  }

  onExecutionEventBatch(
    listener: (batch: OrchestrationExecutionEventBatch) => void,
  ): () => void {
    if (this.disposed) {
      return () => {};
    }
    this.executionBatchListeners.add(listener);
    return () => {
      this.executionBatchListeners.delete(listener);
    };
  }

  onRecoverySummary(listener: (summary: StartupRecoverySummary) => void): () => void {
    if (this.disposed) {
      return () => {};
    }
    this.recoveryListeners.add(listener);
    return () => {
      this.recoveryListeners.delete(listener);
    };
  }

  getLastRecoverySummary(): StartupRecoverySummary | null {
    return this.lastRecoverySummary ? scrubRecoverySummary(this.lastRecoverySummary) : null;
  }

  handleWorkflowUpdated = (workflow: WorkflowRecord): void => {
    if (this.disposed) {
      return;
    }

    this.trackWorkflowProject(workflow.id, workflow.projectId);
    if (TERMINAL_WORKFLOW_STATUSES.has(workflow.status)) {
      this.markWorkflowSettled(workflow.id);
      this.removeWorkflowTaskActivity(workflow.id);
    } else {
      if (workflow.status === 'running') {
        this.settledWorkflows.delete(workflow.id);
      }
      for (const task of workflow.tasks) {
        if (TERMINAL_TASK_STATUSES.has(task.status)) {
          this.removeWorkflowTaskActivity(workflow.id, task.id);
        }
      }
    }

    const nextSig = buildStatusSignature(workflow);
    const prevSig = this.lastStatusSignatures.get(workflow.id);
    const statusChanged = prevSig !== nextSig;

    if (statusChanged || this.workflowThrottleMs === 0) {
      this.clearWorkflowTimer(workflow.id);
      this.pendingWorkflowSnapshots.delete(workflow.id);
      this.lastStatusSignatures.set(workflow.id, nextSig);
      this.emitWorkflow(workflow);
      return;
    }

    this.pendingWorkflowSnapshots.set(workflow.id, workflow);
    if (!this.workflowTimers.has(workflow.id)) {
      const timer = setTimeout(() => {
        this.workflowTimers.delete(workflow.id);
        const pending = this.pendingWorkflowSnapshots.get(workflow.id);
        this.pendingWorkflowSnapshots.delete(workflow.id);
        if (pending && !this.disposed) {
          this.lastStatusSignatures.set(pending.id, buildStatusSignature(pending));
          this.emitWorkflow(pending);
        }
      }, this.workflowThrottleMs);
      timer.unref?.();
      this.workflowTimers.set(workflow.id, timer);
    }
  };

  handleWorkflowSettled = (workflow: WorkflowRecord): void => {
    if (this.disposed) {
      return;
    }
    this.markWorkflowSettled(workflow.id);
    this.removeWorkflowTaskActivity(workflow.id);
    this.clearWorkflowTimer(workflow.id);
    this.pendingWorkflowSnapshots.delete(workflow.id);
    this.lastStatusSignatures.set(workflow.id, buildStatusSignature(workflow));
    this.trackWorkflowProject(workflow.id, workflow.projectId);
    this.emitWorkflow(workflow);
  };

  handleExecutionEvent = (rawEvent: NormalizedExecutionEvent): void => {
    if (this.disposed) {
      return;
    }

    const scrubbed = scrubExecutionEvent(rawEvent);
    const projectId = this.workflowProjectMap.get(scrubbed.workflowId) ?? null;
    this.syncActivity(projectId, scrubbed);

    const key = `${scrubbed.workflowId}::${scrubbed.taskId}`;
    let entry = this.executionBuffers.get(key);
    if (!entry) {
      entry = {
        projectId,
        workflowId: scrubbed.workflowId,
        taskId: scrubbed.taskId,
        events: [],
        totalChars: 0,
        truncatedCount: 0,
        timer: null,
      };
      this.executionBuffers.set(key, entry);
    } else if (projectId && !entry.projectId) {
      entry.projectId = projectId;
    }

    this.appendToExecutionBuffer(entry, scrubbed);

    const shouldFlushImmediately =
      scrubbed.type === 'session_started' ||
      scrubbed.type === 'completed' ||
      this.executionBatchMs === 0;

    if (shouldFlushImmediately) {
      this.flushExecutionBuffer(key);
      return;
    }

    if (!entry.timer) {
      const timer = setTimeout(() => {
        this.flushExecutionBuffer(key);
      }, this.executionBatchMs);
      timer.unref?.();
      entry.timer = timer;
    }
  };

  publishRecoverySummary(summary: StartupRecoverySummary): void {
    if (this.disposed) {
      return;
    }
    const safeSummary = scrubRecoverySummary(summary);
    this.lastRecoverySummary = safeSummary;
    for (const listener of this.recoveryListeners) {
      try {
        listener(safeSummary);
      } catch (error) {
        this.logger.warn('Recovery summary listener threw', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    for (const timer of this.workflowTimers.values()) {
      clearTimeout(timer);
    }
    this.workflowTimers.clear();
    this.pendingWorkflowSnapshots.clear();
    this.lastStatusSignatures.clear();
    this.workflowProjectMap.clear();

    for (const entry of this.executionBuffers.values()) {
      if (entry.timer) {
        clearTimeout(entry.timer);
      }
    }
    this.executionBuffers.clear();

    for (const workflowId of Array.from(this.ownedActivityKeysByWorkflow.keys())) {
      this.removeWorkflowTaskActivity(workflowId);
    }
    this.ownedActivityKeysByWorkflow.clear();
    this.settledWorkflows.clear();

    this.workflowListeners.clear();
    this.executionBatchListeners.clear();
    this.recoveryListeners.clear();
  }

  private trackWorkflowProject(workflowId: string, projectId: string): void {
    this.workflowProjectMap.set(workflowId, projectId);
    if (this.workflowProjectMap.size > this.maxTrackedWorkflows) {
      const oldestKey = this.workflowProjectMap.keys().next().value;
      if (oldestKey !== undefined && oldestKey !== workflowId) {
        this.workflowProjectMap.delete(oldestKey);
        this.lastStatusSignatures.delete(oldestKey);
        this.pendingWorkflowSnapshots.delete(oldestKey);
        this.clearWorkflowTimer(oldestKey);
      }
    }
  }

  private clearWorkflowTimer(workflowId: string): void {
    const timer = this.workflowTimers.get(workflowId);
    if (timer) {
      clearTimeout(timer);
      this.workflowTimers.delete(workflowId);
    }
  }

  private emitWorkflow(workflow: WorkflowRecord): void {
    if (this.disposed || this.workflowListeners.size === 0) {
      return;
    }
    const safeWorkflow = scrubWorkflowSnapshot(workflow);
    for (const listener of this.workflowListeners) {
      try {
        listener(safeWorkflow);
      } catch (error) {
        this.logger.warn('Workflow update listener threw', {
          workflowId: workflow.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private appendToExecutionBuffer(
    entry: ExecutionBufferEntry,
    event: NormalizedExecutionEvent,
  ): void {
    // Coalesce consecutive text_delta events from the same run & finality flag.
    const last = entry.events[entry.events.length - 1];
    if (
      event.type === 'text_delta' &&
      last?.type === 'text_delta' &&
      last.runId === event.runId &&
      Boolean(last.isFinalMessage) === Boolean(event.isFinalMessage)
    ) {
      const remainingBudget = Math.max(0, this.maxBatchChars - (entry.totalChars - last.text.length));
      const combined = `${last.text}${event.text}`;
      const capped = truncateToLimit(combined, remainingBudget);
      entry.totalChars = entry.totalChars - last.text.length + capped.text.length;
      entry.events[entry.events.length - 1] = {
        ...last,
        text: capped.text,
        timestamp: event.timestamp,
      };
      if (capped.truncated) {
        entry.truncatedCount += 1;
      }
      return;
    }

    let nextEvent = event;
    if (nextEvent.type === 'text_delta') {
      const remainingBudget = Math.max(128, this.maxBatchChars - entry.totalChars);
      const capped = truncateToLimit(nextEvent.text, Math.min(this.maxBatchChars, remainingBudget));
      if (capped.truncated) {
        entry.truncatedCount += 1;
        nextEvent = { ...nextEvent, text: capped.text };
      }
    }

    entry.events.push(nextEvent);
    entry.totalChars += estimateEventChars(nextEvent);

    while (
      entry.events.length > this.maxBufferedEventsPerTask ||
      (entry.events.length > 1 && entry.totalChars > this.maxBatchChars)
    ) {
      const dropIndex = entry.events.findIndex(
        (item) => item.type !== 'session_started' && item.type !== 'completed',
      );
      const idx = dropIndex >= 0 ? dropIndex : 0;
      const [dropped] = entry.events.splice(idx, 1);
      if (dropped) {
        entry.totalChars = Math.max(0, entry.totalChars - estimateEventChars(dropped));
        entry.truncatedCount += 1;
      }
    }
  }

  private flushExecutionBuffer(key: string): void {
    const entry = this.executionBuffers.get(key);
    if (!entry) {
      return;
    }
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.executionBuffers.delete(key);

    if (this.disposed || entry.events.length === 0 || this.executionBatchListeners.size === 0) {
      return;
    }

    const batch: OrchestrationExecutionEventBatch = {
      projectId: entry.projectId,
      workflowId: entry.workflowId,
      taskId: entry.taskId,
      events: entry.events,
      truncatedCount: entry.truncatedCount,
    };

    for (const listener of this.executionBatchListeners) {
      try {
        listener(batch);
      } catch (error) {
        this.logger.warn('Execution batch listener threw', {
          workflowId: entry.workflowId,
          taskId: entry.taskId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private markWorkflowSettled(workflowId: string): void {
    this.settledWorkflows.add(workflowId);
    if (this.settledWorkflows.size > this.maxTrackedWorkflows) {
      const oldest = this.settledWorkflows.values().next().value;
      if (oldest !== undefined && oldest !== workflowId) {
        this.settledWorkflows.delete(oldest);
      }
    }
  }

  private removeWorkflowTaskActivity(workflowId: string, taskId?: string): void {
    const owned = this.ownedActivityKeysByWorkflow.get(workflowId);
    if (!owned || owned.size === 0) {
      if (!taskId) {
        this.ownedActivityKeysByWorkflow.delete(workflowId);
      }
      return;
    }
    if (taskId === undefined) {
      for (const key of owned) {
        this.deps.agentActivityService?.removeActivity(key);
      }
      this.ownedActivityKeysByWorkflow.delete(workflowId);
      return;
    }
    const suffix = `::${workflowId}::${taskId}`;
    for (const key of Array.from(owned)) {
      if (key.endsWith(suffix)) {
        this.deps.agentActivityService?.removeActivity(key);
        owned.delete(key);
      }
    }
    if (owned.size === 0) {
      this.ownedActivityKeysByWorkflow.delete(workflowId);
    }
  }

  private syncActivity(projectId: string | null, event: NormalizedExecutionEvent): void {
    if (
      this.disposed ||
      !this.deps.agentActivityService ||
      !projectId ||
      this.settledWorkflows.has(event.workflowId)
    ) {
      return;
    }

    const sourceKey = `${projectId}::${event.providerId}::${event.workflowId}::${event.taskId}`;

    if (event.type === 'completed') {
      this.removeWorkflowTaskActivity(event.workflowId, event.taskId);
      return;
    }

    if (event.type === 'session_started') {
      let owned = this.ownedActivityKeysByWorkflow.get(event.workflowId);
      if (!owned) {
        owned = new Set<string>();
        this.ownedActivityKeysByWorkflow.set(event.workflowId, owned);
      }
      owned.add(sourceKey);
      this.deps.agentActivityService.recordActivity({
        sourceKey,
        projectId,
        providerId: event.providerId,
        displayName: event.providerId,
        roleLabel: `Task ${event.taskId}`,
        taskSummary: 'Executing headless task',
        status: 'working',
        detail: event.nativeSessionId ? `Session ${event.nativeSessionId}` : `Run ${event.runId}`,
      });
      return;
    }

    if (event.type === 'tool_activity') {
      let owned = this.ownedActivityKeysByWorkflow.get(event.workflowId);
      if (!owned) {
        owned = new Set<string>();
        this.ownedActivityKeysByWorkflow.set(event.workflowId, owned);
      }
      owned.add(sourceKey);
      this.deps.agentActivityService.recordActivity({
        sourceKey,
        projectId,
        providerId: event.providerId,
        displayName: event.providerId,
        roleLabel: `Task ${event.taskId}`,
        taskSummary: event.summary,
        status: 'working',
        detail: event.filePath ?? event.command ?? event.toolName,
      });
    }
  }
}
