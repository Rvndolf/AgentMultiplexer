const SENSITIVE_KEY_PATTERN = /(key|token|secret|password|authorization|cookie|credential)/i;
const INLINE_SECRET_PATTERNS = [
  /sk-ant-[a-zA-Z0-9_-]{8,}/g,
  /sk-(?:proj-|live-|test-)?[a-zA-Z0-9_-]{16,}/g,
  /Bearer\s+[a-zA-Z0-9._~+/-]{12,}=*/gi,
  /gh[pousr]_[a-zA-Z0-9]{20,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /xox[baprs]-[0-9A-Za-z-]{10,}/g,
  /AKIA[0-9A-Z]{16}/g,
];

const ENV_SECRET_ASSIGNMENT_PATTERN =
  /((?:ANTHROPIC|OPENAI|GEMINI|GOOGLE_GENERATIVE_AI|OPENROUTER|GROQ|XAI|MISTRAL|DEEPSEEK|TOGETHER|FIREWORKS|AZURE_OPENAI|OPENCODE|CODEX|AWS_SECRET)_[A-Z0-9_]*(?:KEY|TOKEN|SECRET))\s*[:=]\s*["']?[^\s"']{6,}["']?/g;

/**
 * Redacts inline API keys or bearer tokens from arbitrary strings before logging or IPC error reporting.
 */
export function scrubSensitiveStrings(input: string): string {
  let output = input;
  for (const pattern of INLINE_SECRET_PATTERNS) {
    output = output.replace(pattern, '[REDACTED]');
  }
  output = output.replace(ENV_SECRET_ASSIGNMENT_PATTERN, '$1=[REDACTED]');
  return output;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  scope: string;
  message: string;
  context?: Record<string, unknown>;
}

/**
 * Recursively redacts sensitive fields and inline secret patterns before writing log metadata.
 */
export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return scrubSensitiveStrings(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        output[key] = '[REDACTED]';
      } else {
        output[key] = redactSensitiveData(entry, depth + 1);
      }
    }
    return output;
  }
  return value;
}

export class AppLogger {
  constructor(private readonly scope: string) {}

  child(subScope: string): AppLogger {
    return new AppLogger(`${this.scope}:${subScope}`);
  }

  info(message: string, context?: Record<string, unknown>): void {
    this.emit('info', message, context);
  }

  warn(message: string, context?: Record<string, unknown>): void {
    this.emit('warn', message, context);
  }

  error(message: string, context?: Record<string, unknown>): void {
    this.emit('error', message, context);
  }

  private emit(level: LogLevel, message: string, context?: Record<string, unknown>): void {
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      scope: this.scope,
      message: scrubSensitiveStrings(message),
      ...(context ? { context: redactSensitiveData(context) as Record<string, unknown> } : {}),
    };

    const serialized = JSON.stringify(entry);
    if (level === 'error') {
      console.error(serialized);
    } else if (level === 'warn') {
      console.warn(serialized);
    } else {
      console.info(serialized);
    }
  }
}

export const rootLogger = new AppLogger('agentmultiplexer');
