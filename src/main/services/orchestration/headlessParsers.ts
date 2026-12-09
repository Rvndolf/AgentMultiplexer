import type {
  ExecutionTokenUsage,
  NormalizedExecutionEvent,
  ProviderId,
} from '@shared/types';
import { UnsupportedHeadlessExecutionError } from '../agent/providerAdapter';
import { scrubSensitiveStrings } from '../logging/logger';

export interface HeadlessParserMetadata {
  runId: string;
  workflowId: string;
  taskId: string;
  providerId: ProviderId;
}

export interface HeadlessParserFinalState {
  nativeSessionId: string | null;
  finalText: string;
  commandsExecuted: string[];
  filesModified: string[];
  warnings: string[];
  fatalError: string | null;
  usage: ExecutionTokenUsage | null;
  resultStatus: string | null;
}

export interface HeadlessStreamParser {
  parseStdoutLine(line: string): NormalizedExecutionEvent[];
  parseStderrLine(line: string): NormalizedExecutionEvent[];
  getFinalState(): HeadlessParserFinalState;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function addUnique(list: string[], value: string | null | undefined): void {
  if (!value) return;
  const scrubbed = scrubSensitiveStrings(value).trim();
  if (scrubbed && !list.includes(scrubbed)) {
    list.push(scrubbed);
  }
}

abstract class BaseHeadlessParser implements HeadlessStreamParser {
  protected nativeSessionId: string | null = null;
  protected textDeltas: string[] = [];
  protected finalResponseText: string | null = null;
  protected commandsExecuted: string[] = [];
  protected filesModified: string[] = [];
  protected warnings: string[] = [];
  protected fatalError: string | null = null;
  protected usage: ExecutionTokenUsage | null = null;
  protected resultStatus: string | null = null;
  private emittedSessionStarted = false;

  constructor(protected readonly meta: HeadlessParserMetadata) {}

  protected now(): string {
    return new Date().toISOString();
  }

  protected emitSessionStarted(sessionId: string | null): NormalizedExecutionEvent[] {
    if (sessionId) {
      this.nativeSessionId = sessionId;
    }
    if (this.emittedSessionStarted) {
      return [];
    }
    this.emittedSessionStarted = true;
    return [
      {
        type: 'session_started',
        runId: this.meta.runId,
        workflowId: this.meta.workflowId,
        taskId: this.meta.taskId,
        providerId: this.meta.providerId,
        nativeSessionId: this.nativeSessionId,
        timestamp: this.now(),
      },
    ];
  }

  protected emitWarning(
    source: 'stdout' | 'stderr' | 'parser',
    rawMessage: string,
  ): NormalizedExecutionEvent[] {
    const message = scrubSensitiveStrings(rawMessage).trim();
    if (!message) {
      return [];
    }
    if (!this.warnings.includes(message)) {
      this.warnings.push(message);
    }
    return [
      {
        type: 'warning',
        runId: this.meta.runId,
        workflowId: this.meta.workflowId,
        taskId: this.meta.taskId,
        providerId: this.meta.providerId,
        source,
        message,
        timestamp: this.now(),
      },
    ];
  }

  parseStderrLine(line: string): NormalizedExecutionEvent[] {
    return this.emitWarning('stderr', line);
  }

  abstract parseStdoutLine(line: string): NormalizedExecutionEvent[];

  getFinalState(): HeadlessParserFinalState {
    const joinedDeltas = this.textDeltas.join('');
    const finalText = scrubSensitiveStrings(
      (this.finalResponseText ?? joinedDeltas).trim(),
    );
    return {
      nativeSessionId: this.nativeSessionId,
      finalText,
      commandsExecuted: [...this.commandsExecuted],
      filesModified: [...this.filesModified],
      warnings: [...this.warnings],
      fatalError: this.fatalError ? scrubSensitiveStrings(this.fatalError) : null,
      usage: this.usage ? { ...this.usage } : null,
      resultStatus: this.resultStatus,
    };
  }
}

/**
 * Parses `agy --output-format stream-json` NDJSON output.
 */
export class AntigravityHeadlessParser extends BaseHeadlessParser {
  parseStdoutLine(line: string): NormalizedExecutionEvent[] {
    const trimmed = line.trim();
    if (!trimmed) {
      return [];
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return this.emitWarning('stdout', trimmed);
    }

    const record = asRecord(parsed);
    if (!record) {
      return this.emitWarning('parser', trimmed);
    }

    const eventKind = asString(record.event);
    const events: NormalizedExecutionEvent[] = [];

    if (eventKind === 'init') {
      const sessionId = asString(record.conversation_id);
      events.push(...this.emitSessionStarted(sessionId));
      return events;
    }

    if (eventKind === 'step_update') {
      const update = asRecord(record.step_update);
      if (!update) {
        return events;
      }
      const sessionId = asString(update.conversation_id);
      if (sessionId && !this.nativeSessionId) {
        events.push(...this.emitSessionStarted(sessionId));
      }

      const stepType = asString(update.step_type);
      const state = asString(update.state);
      const delta = typeof update.text_delta === 'string' ? update.text_delta : null;

      if (stepType === 'agent_response' && delta !== null) {
        const scrubbedDelta = scrubSensitiveStrings(delta);
        this.textDeltas.push(scrubbedDelta);
        events.push({
          type: 'text_delta',
          runId: this.meta.runId,
          workflowId: this.meta.workflowId,
          taskId: this.meta.taskId,
          providerId: this.meta.providerId,
          text: scrubbedDelta,
          timestamp: this.now(),
        });
      } else if (stepType === 'tool_call' || stepType === 'tool_result') {
        const toolName = asString(update.tool_name) ?? asString(update.name) ?? stepType;
        const filePath = asString(update.file_path) ?? asString(update.path);
        const command = asString(update.command);
        addUnique(this.filesModified, filePath);
        addUnique(this.commandsExecuted, command);
        events.push({
          type: 'tool_activity',
          runId: this.meta.runId,
          workflowId: this.meta.workflowId,
          taskId: this.meta.taskId,
          providerId: this.meta.providerId,
          phase: state === 'DONE' || stepType === 'tool_result' ? 'end' : 'start',
          toolName,
          summary: scrubSensitiveStrings(
            asString(update.summary) ?? `${toolName} (${state ?? 'update'})`,
          ),
          filePath,
          command: command ? scrubSensitiveStrings(command) : null,
          timestamp: this.now(),
        });
      }

      const usageRec = asRecord(update.usage);
      if (usageRec) {
        const usage = this.extractAgyUsage(usageRec);
        this.usage = usage;
        events.push({
          type: 'usage',
          runId: this.meta.runId,
          workflowId: this.meta.workflowId,
          taskId: this.meta.taskId,
          providerId: this.meta.providerId,
          usage,
          timestamp: this.now(),
        });
      }
      return events;
    }

    if (eventKind === 'result') {
      const result = asRecord(record.result);
      if (!result) {
        return events;
      }
      const sessionId = asString(result.conversation_id);
      if (sessionId && !this.nativeSessionId) {
        events.push(...this.emitSessionStarted(sessionId));
      }

      const status = asString(result.status);
      this.resultStatus = status;

      const responseText = typeof result.response === 'string' ? result.response : null;
      if (responseText !== null) {
        const scrubbed = scrubSensitiveStrings(responseText);
        this.finalResponseText = scrubbed;
        if (this.textDeltas.length === 0 && scrubbed.trim().length > 0) {
          events.push({
            type: 'text_delta',
            runId: this.meta.runId,
            workflowId: this.meta.workflowId,
            taskId: this.meta.taskId,
            providerId: this.meta.providerId,
            text: scrubbed,
            isFinalMessage: true,
            timestamp: this.now(),
          });
        }
      }

      const usageRec = asRecord(result.usage);
      if (usageRec) {
        const usage = this.extractAgyUsage(usageRec);
        this.usage = usage;
        events.push({
          type: 'usage',
          runId: this.meta.runId,
          workflowId: this.meta.workflowId,
          taskId: this.meta.taskId,
          providerId: this.meta.providerId,
          usage,
          timestamp: this.now(),
        });
      }

      if (status && status !== 'SUCCESS') {
        const errMsg =
          asString(result.error) ??
          asString(result.message) ??
          `Antigravity reported non-success result status: ${status}`;
        this.fatalError = scrubSensitiveStrings(errMsg);
      }
      return events;
    }

    if (eventKind === 'error') {
      const msg = asString(record.error) ?? asString(record.message) ?? trimmed;
      this.fatalError = scrubSensitiveStrings(msg);
      return events;
    }

    return events;
  }

  private extractAgyUsage(usageRec: Record<string, unknown>): ExecutionTokenUsage {
    return {
      inputTokens: asNumber(usageRec.input_tokens) ?? 0,
      outputTokens: asNumber(usageRec.output_tokens) ?? 0,
      ...(asNumber(usageRec.thinking_tokens) !== null
        ? { reasoningTokens: asNumber(usageRec.thinking_tokens)! }
        : {}),
      ...(asNumber(usageRec.cache_read_tokens) !== null
        ? { cachedReadTokens: asNumber(usageRec.cache_read_tokens)! }
        : {}),
      ...(asNumber(usageRec.total_tokens) !== null
        ? { totalTokens: asNumber(usageRec.total_tokens)! }
        : {}),
    };
  }
}

/**
 * Parses `codex exec --json` JSONL output.
 */
export class CodexHeadlessParser extends BaseHeadlessParser {
  parseStdoutLine(line: string): NormalizedExecutionEvent[] {
    const trimmed = line.trim();
    if (!trimmed) {
      return [];
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return this.emitWarning('stdout', trimmed);
    }

    const record = asRecord(parsed);
    if (!record) {
      return this.emitWarning('parser', trimmed);
    }

    const type = asString(record.type);
    const events: NormalizedExecutionEvent[] = [];

    if (type === 'thread.started') {
      events.push(...this.emitSessionStarted(asString(record.thread_id)));
      return events;
    }

    if (type === 'item.started' || type === 'item.completed') {
      const item = asRecord(record.item);
      if (!item) {
        return events;
      }
      const itemType = asString(item.type);
      const phase: 'start' | 'end' = type === 'item.started' ? 'start' : 'end';

      if (itemType === 'agent_message') {
        const text = typeof item.text === 'string' ? scrubSensitiveStrings(item.text) : '';
        if (text) {
          this.finalResponseText = text;
          events.push({
            type: 'text_delta',
            runId: this.meta.runId,
            workflowId: this.meta.workflowId,
            taskId: this.meta.taskId,
            providerId: this.meta.providerId,
            text,
            isFinalMessage: true,
            timestamp: this.now(),
          });
        }
        return events;
      }

      if (itemType === 'error') {
        // Codex emits config deprecation / unrecognized key notices as item.completed error items.
        const message = asString(item.message) ?? 'Codex item warning';
        return this.emitWarning('stdout', message);
      }

      if (itemType === 'command_execution') {
        const command = asString(item.command);
        addUnique(this.commandsExecuted, command);
        events.push({
          type: 'tool_activity',
          runId: this.meta.runId,
          workflowId: this.meta.workflowId,
          taskId: this.meta.taskId,
          providerId: this.meta.providerId,
          phase,
          toolName: 'command_execution',
          summary: scrubSensitiveStrings(command ?? 'Executed command'),
          command: command ? scrubSensitiveStrings(command) : null,
          timestamp: this.now(),
        });
        return events;
      }

      if (itemType === 'file_change') {
        const changes = Array.isArray(item.changes) ? item.changes : [];
        for (const change of changes) {
          const changeRec = asRecord(change);
          addUnique(this.filesModified, asString(changeRec?.path));
        }
        const directPath = asString(item.path) ?? asString(item.file_path);
        addUnique(this.filesModified, directPath);
        events.push({
          type: 'tool_activity',
          runId: this.meta.runId,
          workflowId: this.meta.workflowId,
          taskId: this.meta.taskId,
          providerId: this.meta.providerId,
          phase,
          toolName: 'file_change',
          summary: directPath ? `Modified ${directPath}` : 'Modified files',
          filePath: directPath,
          timestamp: this.now(),
        });
        return events;
      }

      if (itemType === 'mcp_tool_call') {
        const toolName = asString(item.tool) ?? asString(item.name) ?? 'mcp_tool_call';
        events.push({
          type: 'tool_activity',
          runId: this.meta.runId,
          workflowId: this.meta.workflowId,
          taskId: this.meta.taskId,
          providerId: this.meta.providerId,
          phase,
          toolName,
          summary: `MCP tool ${toolName}`,
          timestamp: this.now(),
        });
        return events;
      }

      return events;
    }

    if (type === 'turn.completed') {
      this.resultStatus = 'completed';
      const usageRec = asRecord(record.usage);
      if (usageRec) {
        const usage: ExecutionTokenUsage = {
          inputTokens: asNumber(usageRec.input_tokens) ?? 0,
          outputTokens: asNumber(usageRec.output_tokens) ?? 0,
          ...(asNumber(usageRec.reasoning_output_tokens) !== null
            ? { reasoningTokens: asNumber(usageRec.reasoning_output_tokens)! }
            : {}),
          ...(asNumber(usageRec.cached_input_tokens) !== null
            ? { cachedReadTokens: asNumber(usageRec.cached_input_tokens)! }
            : {}),
          ...(asNumber(usageRec.cache_write_input_tokens) !== null
            ? { cachedWriteTokens: asNumber(usageRec.cache_write_input_tokens)! }
            : {}),
        };
        this.usage = usage;
        events.push({
          type: 'usage',
          runId: this.meta.runId,
          workflowId: this.meta.workflowId,
          taskId: this.meta.taskId,
          providerId: this.meta.providerId,
          usage,
          timestamp: this.now(),
        });
      }
      return events;
    }

    if (type === 'turn.failed' || type === 'error') {
      this.resultStatus = 'failed';
      const errObj = asRecord(record.error);
      const errMsg =
        asString(errObj?.message) ?? asString(record.message) ?? 'Codex execution failed.';
      this.fatalError = scrubSensitiveStrings(errMsg);
      return events;
    }

    return events;
  }
}

/**
 * Parses `opencode run --format json` JSONL output.
 */
export class OpenCodeHeadlessParser extends BaseHeadlessParser {
  parseStdoutLine(line: string): NormalizedExecutionEvent[] {
    const trimmed = line.trim();
    if (!trimmed) {
      return [];
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return this.emitWarning('stdout', trimmed);
    }

    const record = asRecord(parsed);
    if (!record) {
      return this.emitWarning('parser', trimmed);
    }

    const type = asString(record.type);
    const sessionId = asString(record.sessionID) ?? asString(record.sessionId);
    const part = asRecord(record.part);
    const events: NormalizedExecutionEvent[] = [];

    if (sessionId && !this.nativeSessionId) {
      events.push(...this.emitSessionStarted(sessionId));
    }

    if (type === 'step_start') {
      events.push(...this.emitSessionStarted(sessionId));
      return events;
    }

    if (type === 'text') {
      const text =
        typeof part?.text === 'string'
          ? part.text
          : typeof record.text === 'string'
            ? record.text
            : '';
      if (text) {
        const scrubbed = scrubSensitiveStrings(text);
        this.textDeltas.push(scrubbed);
        events.push({
          type: 'text_delta',
          runId: this.meta.runId,
          workflowId: this.meta.workflowId,
          taskId: this.meta.taskId,
          providerId: this.meta.providerId,
          text: scrubbed,
          isFinalMessage: true,
          timestamp: this.now(),
        });
      }
      return events;
    }

    if (type === 'tool_use' || type === 'tool_call' || type === 'tool_result') {
      const toolName =
        asString(part?.tool) ?? asString(part?.name) ?? asString(record.tool) ?? type;
      const state = asRecord(part?.state);
      const inputRec = asRecord(state?.input) ?? asRecord(part?.input);
      const filePath =
        asString(inputRec?.filePath) ??
        asString(inputRec?.file_path) ??
        asString(inputRec?.path);
      const command = asString(inputRec?.command);
      addUnique(this.filesModified, filePath);
      addUnique(this.commandsExecuted, command);
      const statusStr = asString(state?.status);
      const phase: 'start' | 'end' =
        type === 'tool_result' || statusStr === 'completed' || statusStr === 'error'
          ? 'end'
          : 'start';

      events.push({
        type: 'tool_activity',
        runId: this.meta.runId,
        workflowId: this.meta.workflowId,
        taskId: this.meta.taskId,
        providerId: this.meta.providerId,
        phase,
        toolName,
        summary: scrubSensitiveStrings(asString(part?.title) ?? `${toolName}`),
        filePath,
        command: command ? scrubSensitiveStrings(command) : null,
        timestamp: this.now(),
      });
      return events;
    }

    if (type === 'step_finish') {
      const reason = asString(part?.reason);
      this.resultStatus = reason ?? 'stop';
      const tokensRec = asRecord(part?.tokens);
      if (tokensRec) {
        const cacheRec = asRecord(tokensRec.cache);
        const usage: ExecutionTokenUsage = {
          inputTokens: asNumber(tokensRec.input) ?? 0,
          outputTokens: asNumber(tokensRec.output) ?? 0,
          ...(asNumber(tokensRec.reasoning) !== null
            ? { reasoningTokens: asNumber(tokensRec.reasoning)! }
            : {}),
          ...(asNumber(cacheRec?.read) !== null
            ? { cachedReadTokens: asNumber(cacheRec?.read)! }
            : {}),
          ...(asNumber(cacheRec?.write) !== null
            ? { cachedWriteTokens: asNumber(cacheRec?.write)! }
            : {}),
          ...(asNumber(part?.cost) !== null ? { costUsd: asNumber(part?.cost) } : {}),
        };
        this.usage = usage;
        events.push({
          type: 'usage',
          runId: this.meta.runId,
          workflowId: this.meta.workflowId,
          taskId: this.meta.taskId,
          providerId: this.meta.providerId,
          usage,
          timestamp: this.now(),
        });
      }
      if (reason === 'error') {
        this.fatalError = scrubSensitiveStrings(
          asString(part?.error) ?? 'OpenCode step finished with error.',
        );
      }
      return events;
    }

    if (type === 'error') {
      const errRec = asRecord(record.error);
      const msg =
        asString(errRec?.message) ??
        asString(record.message) ??
        asString(record.error) ??
        'OpenCode execution failed.';
      this.fatalError = scrubSensitiveStrings(msg);
      return events;
    }

    return events;
  }
}

export function createHeadlessParser(
  providerId: ProviderId,
  meta: HeadlessParserMetadata,
): HeadlessStreamParser {
  switch (providerId) {
    case 'antigravity':
      return new AntigravityHeadlessParser(meta);
    case 'codex':
      return new CodexHeadlessParser(meta);
    case 'opencode':
      return new OpenCodeHeadlessParser(meta);
    default:
      throw new UnsupportedHeadlessExecutionError(
        'unsupported_provider',
        `No headless stream parser is registered for provider "${providerId}".`,
      );
  }
}
