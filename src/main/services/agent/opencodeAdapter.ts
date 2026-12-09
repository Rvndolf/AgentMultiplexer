import type {
  AccountProfile,
  DiscoveredNativeConversation,
  ProviderCapabilities,
  ProviderInfo,
} from '@shared/types';
import { resolveExecutable, runCliProbe, type CliProbeResult } from '../../platform/executableResolver';
import {
  evaluateProviderLaunchEligibility,
  extractVersionString,
  stripAnsi,
  UnsupportedHeadlessExecutionError,
  type ProviderAccountStatusOptions,
  type ProviderAdapter,
  type ProviderAvailabilityResult,
  type ProviderBuildHeadlessInput,
  type ProviderBuildLaunchInput,
  type ProviderHeadlessSpec,
  type ProviderLaunchEligibilityDecision,
  type ProviderLaunchEligibilityInput,
  type ProviderLaunchSpec,
} from './providerAdapter';

const OPENCODE_CAPABILITIES: ProviderCapabilities = {
  supportsInteractivePty: true,
  supportsHeadlessJson: true,
  supportsAcp: true,
  supportsAccountProfiles: true,
  supportsAuthLoginCommand: true,
  supportsConversationDiscovery: true,
  supportsNativeResume: true,
  supportsCrossAccountResume: 'unknown',
  supportsMcpConfig: true,
  supportsModelSelection: true,
  supportsAvailabilityReporting: true,
  cliLaunchPolicy: {
    authRequirement: 'optional',
    allowLaunchOnProbeFailure: true,
    allowLaunchOnUnknownAuth: true,
  },
  headlessExecution: {
    readOnly: true,
    write: true,
    accountIsolation: 'verified',
    notes:
      'Uses `opencode run --format json --standalone --archived`; supports isolated XDG profile directories; `--auto` is strictly gated on explicit write approval and `allowOpenCodeAutoApprove`.',
  },
};

export const OPENCODE_PROVIDER_ENV_KEYS = [
  'OPENCODE_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'XAI_API_KEY',
  'MISTRAL_API_KEY',
  'DEEPSEEK_API_KEY',
  'TOGETHER_API_KEY',
  'FIREWORKS_API_KEY',
  'AZURE_OPENAI_API_KEY',
  'AWS_ACCESS_KEY_ID',
  'OLLAMA_HOST',
] as const;

/**
 * Checks only for the presence of non-empty provider configuration env vars.
 * Never reads, logs, or returns secret values.
 */
export function detectOpenCodeProviderEnvVars(
  env: NodeJS.ProcessEnv,
  explicitEnvVarKeyRef?: string | null,
): string[] {
  const keys = new Set<string>(OPENCODE_PROVIDER_ENV_KEYS);
  const trimmedRef = explicitEnvVarKeyRef?.trim();
  if (trimmedRef) {
    keys.add(trimmedRef);
  }
  const detected: string[] = [];
  for (const key of keys) {
    const val = env[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      detected.push(key);
    }
  }
  return detected.sort();
}

const OPENCODE_MODELS_IGNORED_LINE =
  /^(no models|0 models|error:|warning:|usage:|available models|models:|platformerror)/i;
const OPENCODE_MODEL_ID_PATTERN = /^[a-z0-9._-]+(?:\/[a-z0-9._:@-]+)+$/i;

export function parseOpenCodeModelsOutput(raw: string): string[] {
  const lines = stripAnsi(raw)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const models: string[] = [];
  for (const line of lines) {
    if (OPENCODE_MODELS_IGNORED_LINE.test(line)) {
      continue;
    }
    const token = line.split(/\s+/)[0] ?? '';
    if (!OPENCODE_MODEL_ID_PATTERN.test(token)) {
      continue;
    }
    if (!seen.has(token)) {
      seen.add(token);
      models.push(token);
    }
  }
  return models;
}

export function parseOpenCodeAuthListProbe(
  authProbe: CliProbeResult,
  options: {
    modelsProbe?: CliProbeResult | null;
    detectedEnvVarNames?: string[];
  } = {},
): ProviderAvailabilityResult {
  const envVars = options.detectedEnvVarNames ?? [];
  const text = stripAnsi(`${authProbe.stdout}\n${authProbe.stderr}`).trim();
  const lower = text.toLowerCase();

  if (!authProbe.ok) {
    const failureMessage = text || `OpenCode auth check failed (exit ${authProbe.exitCode}).`;
    return {
      availability: 'error',
      authMethod: null,
      diagnosticWarning: failureMessage,
      detail: failureMessage,
      readiness: {
        authRequirement: 'optional',
        launchEligible: true,
        launchEligibilityReason:
          'OpenCode interactive CLI can launch safely despite auth probe failure.',
        thirdPartyIntegrations: 'unknown',
        builtInOrLocalModelsAvailable: null,
        discoverableModelCount: null,
        envVarConfigDetected: envVars.length > 0,
        detectedEnvVarNames: envVars,
      },
    };
  }

  const hasEmptyIntegrations =
    !text ||
    lower.includes('no credentials') ||
    lower.includes('no authenticated') ||
    lower.includes('not logged in') ||
    lower.includes('0 credentials') ||
    lower.includes('0 integrations') ||
    lower.includes('no integrations');

  if (hasEmptyIntegrations) {
    const modelsProbe = options.modelsProbe ?? null;
    const models = modelsProbe?.ok ? parseOpenCodeModelsOutput(modelsProbe.stdout) : [];
    const modelsProbeWarning =
      modelsProbe && !modelsProbe.ok
        ? stripAnsi(modelsProbe.stderr || modelsProbe.stdout).trim() ||
          `OpenCode model discovery probe failed (exit ${modelsProbe.exitCode}).`
        : null;

    const detailParts = ['No third-party OpenCode integrations configured.'];
    if (models.length > 0) {
      detailParts.push(
        `Built-in/local models discovered (${models.length} listed; model execution unverified).`,
      );
    } else if (modelsProbe && !modelsProbe.ok) {
      detailParts.push('Model discovery probe failed; interactive CLI remains launchable.');
    } else {
      detailParts.push(
        'No discoverable models listed; configure credentials via `opencode auth login`, environment variables, or inside OpenCode.',
      );
    }
    if (envVars.length > 0) {
      detailParts.push(
        `Environment-variable provider config detected (${envVars.join(', ')}; unverified).`,
      );
    }

    return {
      availability: 'unknown',
      authMethod: null,
      diagnosticWarning: modelsProbeWarning,
      detail: detailParts.join(' '),
      readiness: {
        authRequirement: 'optional',
        launchEligible: true,
        launchEligibilityReason:
          'OpenCode does not require third-party integrations to launch its interactive CLI.',
        thirdPartyIntegrations: 'none',
        builtInOrLocalModelsAvailable: modelsProbe ? (modelsProbe.ok ? models.length > 0 : null) : null,
        discoverableModelCount: modelsProbe?.ok ? models.length : null,
        envVarConfigDetected: envVars.length > 0,
        detectedEnvVarNames: envVars,
      },
    };
  }

  const detail =
    envVars.length > 0
      ? `OpenCode third-party integrations configured; environment-variable provider config also detected (${envVars.join(', ')}).`
      : 'OpenCode third-party integrations configured.';

  return {
    availability: 'available',
    authMethod: 'cli_managed',
    diagnosticWarning: null,
    detail,
    readiness: {
      authRequirement: 'optional',
      launchEligible: true,
      launchEligibilityReason: 'OpenCode third-party integrations configured.',
      thirdPartyIntegrations: 'configured',
      builtInOrLocalModelsAvailable: null,
      discoverableModelCount: null,
      envVarConfigDetected: envVars.length > 0,
      detectedEnvVarNames: envVars,
    },
  };
}

export function parseOpenCodeSessionListJson(raw: string): DiscoveredNativeConversation[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const items = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { sessions?: unknown[] }).sessions)
        ? (parsed as { sessions: unknown[] }).sessions
        : [];

    const sessions: DiscoveredNativeConversation[] = [];
    for (const entry of items) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const record = entry as Record<string, unknown>;
      const id = typeof record.id === 'string' ? record.id : null;
      if (!id) {
        continue;
      }
      sessions.push({
        nativeConversationId: id,
        providerId: 'opencode',
        title: typeof record.title === 'string' && record.title.trim() ? record.title : id,
        workingDirectory:
          typeof record.directory === 'string'
            ? record.directory
            : typeof record.cwd === 'string'
              ? record.cwd
              : null,
        updatedAt:
          typeof record.updatedAt === 'string'
            ? record.updatedAt
            : typeof record.updated_at === 'string'
              ? record.updated_at
              : null,
        accountIdHint: null,
        source: 'cli-list',
      });
    }
    return sessions;
  } catch {
    return [];
  }
}

/**
 * OpenCode CLI provider adapter.
 * Verified against opencode v2.4.3 flags: --session, --prompt, `opencode auth login`,
 * `opencode session list --format json`, and XDG directory support.
 */
export class OpenCodeAdapter implements ProviderAdapter {
  readonly providerId = 'opencode' as const;
  readonly displayName = 'OpenCode';

  getCapabilities(): ProviderCapabilities {
    return { ...OPENCODE_CAPABILITIES };
  }

  async detectCli(customPath?: string): Promise<ProviderInfo> {
    const checkedAt = new Date().toISOString();
    const binaryName = customPath?.trim() || 'opencode';
    const executablePath = await resolveExecutable(binaryName);

    if (!executablePath) {
      return {
        providerId: this.providerId,
        displayName: this.displayName,
        installed: false,
        version: null,
        executablePath: null,
        capabilities: this.getCapabilities(),
        checkedAt,
        errorMessage: `OpenCode CLI ("${binaryName}") was not found in PATH or standard install locations.`,
      };
    }

    const probe = await runCliProbe(executablePath, ['--version']);
    const version = extractVersionString(probe.stdout || probe.stderr);

    return {
      providerId: this.providerId,
      displayName: this.displayName,
      installed: true,
      version,
      executablePath,
      capabilities: this.getCapabilities(),
      checkedAt,
      ...(probe.ok ? {} : { errorMessage: probe.stderr || 'Version probe returned non-zero status.' }),
    };
  }

  private async resolveExecutableForOperation(
    customPath?: string,
    resolvedProviderInfo?: ProviderInfo,
  ): Promise<{ executablePath: string | null; errorMessage: string | null }> {
    if (resolvedProviderInfo) {
      if (resolvedProviderInfo.installed && resolvedProviderInfo.executablePath) {
        return { executablePath: resolvedProviderInfo.executablePath, errorMessage: null };
      }
      return {
        executablePath: null,
        errorMessage: resolvedProviderInfo.errorMessage ?? 'OpenCode CLI is not installed.',
      };
    }

    const binaryName = customPath?.trim() || 'opencode';
    const executablePath = await resolveExecutable(binaryName);
    if (!executablePath) {
      return {
        executablePath: null,
        errorMessage: `OpenCode CLI ("${binaryName}") was not found in PATH or standard install locations.`,
      };
    }
    return { executablePath, errorMessage: null };
  }

  evaluateLaunchEligibility(
    input: ProviderLaunchEligibilityInput,
  ): ProviderLaunchEligibilityDecision {
    return evaluateProviderLaunchEligibility(this.getCapabilities(), input);
  }

  async checkAccountStatus(
    account: AccountProfile,
    envOverrides: Record<string, string>,
    customPath?: string,
    options?: ProviderAccountStatusOptions,
  ): Promise<ProviderAvailabilityResult> {
    const resolved = await this.resolveExecutableForOperation(
      customPath,
      options?.resolvedProviderInfo,
    );
    if (!resolved.executablePath) {
      return {
        availability: 'error',
        authMethod: null,
        diagnosticWarning: null,
        detail: resolved.errorMessage ?? 'opencode CLI not installed.',
        readiness: {
          authRequirement: 'optional',
          launchEligible: false,
          launchEligibilityReason: resolved.errorMessage ?? 'opencode CLI not installed.',
          thirdPartyIntegrations: 'unknown',
        },
      };
    }

    const effectiveEnv = { ...process.env, ...envOverrides } as Record<string, string>;
    const detectedEnvVarNames = detectOpenCodeProviderEnvVars(
      effectiveEnv,
      account.envVarKeyRef,
    );

    const authProbe = await runCliProbe(resolved.executablePath, ['auth', 'list'], {
      env: effectiveEnv,
    });

    const initial = parseOpenCodeAuthListProbe(authProbe, { detectedEnvVarNames });
    if (authProbe.ok && initial.readiness?.thirdPartyIntegrations === 'none') {
      const modelsProbe = await runCliProbe(resolved.executablePath, ['models'], {
        env: effectiveEnv,
        timeoutMs: 5000,
      });
      return parseOpenCodeAuthListProbe(authProbe, {
        modelsProbe,
        detectedEnvVarNames,
      });
    }

    return initial;
  }

  async buildLoginSpec(
    workingDirectory: string,
    _account: AccountProfile,
    envOverrides: Record<string, string>,
    customPath?: string,
  ): Promise<ProviderLaunchSpec> {
    const resolved = await this.resolveExecutableForOperation(customPath);
    if (!resolved.executablePath) {
      throw new Error(resolved.errorMessage ?? 'OpenCode CLI is not installed.');
    }

    return {
      executable: resolved.executablePath,
      args: ['auth', 'login'],
      envOverrides,
      cwd: workingDirectory,
    };
  }

  async buildLaunchSpec(input: ProviderBuildLaunchInput): Promise<ProviderLaunchSpec> {
    const resolved = await this.resolveExecutableForOperation(
      input.customExecutablePath,
      input.resolvedProviderInfo,
    );
    if (!resolved.executablePath) {
      throw new Error(resolved.errorMessage ?? 'OpenCode CLI is not installed.');
    }

    const args: string[] = [];
    if (input.resumeNativeConversationId) {
      args.push('--session', input.resumeNativeConversationId);
    }
    if (input.initialPrompt) {
      args.push('--prompt', input.initialPrompt);
    }

    return {
      executable: resolved.executablePath,
      args,
      envOverrides: input.accountEnvOverrides,
      cwd: input.workingDirectory,
    };
  }

  async buildHeadlessSpec(input: ProviderBuildHeadlessInput): Promise<ProviderHeadlessSpec> {
    if (input.writeAccessRequired && !input.writeAccessApproved) {
      throw new UnsupportedHeadlessExecutionError(
        'unsupported_write',
        'OpenCode write task requires explicit write approval before execution.',
      );
    }

    const resolved = await this.resolveExecutableForOperation(
      input.customExecutablePath,
      input.resolvedProviderInfo,
    );
    if (!resolved.executablePath) {
      throw new Error(resolved.errorMessage ?? 'OpenCode CLI is not installed.');
    }

    const args = ['run', '--format', 'json', '--standalone', '--archived'];
    if (input.writeAccessApproved && input.allowOpenCodeAutoApprove === true) {
      args.push('--auto');
    }
    if (input.model) {
      args.push('--model', input.model);
    }
    if (input.resumeNativeConversationId) {
      args.push('--session', input.resumeNativeConversationId);
    }
    if (input.title) {
      args.push('--title', input.title);
    }
    const safePrompt = input.prompt.trimStart().startsWith('-')
      ? `Task Context:\n${input.prompt}`
      : input.prompt;
    args.push(safePrompt);

    return {
      executable: resolved.executablePath,
      args,
      cwd: input.workingDirectory,
      envOverrides: input.accountEnvOverrides,
    };
  }

  async discoverConversations(scope: {
    workingDirectory?: string;
    account: AccountProfile | null;
    envOverrides: Record<string, string>;
    customPath?: string;
  }): Promise<DiscoveredNativeConversation[]> {
    const resolved = await this.resolveExecutableForOperation(scope.customPath);
    if (!resolved.executablePath) {
      return [];
    }

    const probe = await runCliProbe(
      resolved.executablePath,
      ['session', 'list', '--format', 'json'],
      {
        cwd: scope.workingDirectory,
        env: { ...process.env, ...scope.envOverrides } as Record<string, string>,
      },
    );

    if (!probe.ok) {
      return [];
    }

    return parseOpenCodeSessionListJson(probe.stdout);
  }
}
