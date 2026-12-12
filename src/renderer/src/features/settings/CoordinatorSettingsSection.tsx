import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Wifi,
} from 'lucide-react';
import type { CoordinatorProviderId, CoordinatorUsageSummary } from '@shared/types';
import { useCoordinatorStore } from '../../stores/useCoordinatorStore';

interface CoordinatorSettingsSectionProps {
  providerId: CoordinatorProviderId;
}

function formatPersistenceBadge(mode: string | undefined): {
  label: string;
  className: string;
} {
  switch (mode) {
    case 'encrypted_disk':
      return {
        label: 'Configured (Encrypted Vault)',
        className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
      };
    case 'session_memory':
      return {
        label: 'Configured (Session Memory Only)',
        className: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
      };
    case 'env_var':
      return {
        label: 'Configured (Environment Variable)',
        className: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
      };
    default:
      return {
        label: 'Not Configured — Manual Workflows Only',
        className: 'border-zinc-700 bg-zinc-800/70 text-zinc-300',
      };
  }
}

function formatCostEstimate(
  estimatedCostUsd: number | null,
  inputTokens: number,
  outputTokens: number,
): string {
  if (estimatedCostUsd !== null) {
    return `$${estimatedCostUsd.toFixed(4)}`;
  }
  if (inputTokens > 0 || outputTokens > 0) {
    return 'Unavailable (unpriced model)';
  }
  return '$0.0000';
}

function UsageBreakdown({
  usage,
  isResetting,
  onReset,
}: {
  usage: CoordinatorUsageSummary | null;
  isResetting: boolean;
  onReset: () => void;
}) {
  const modelEntries = usage ? Object.entries(usage.byModel) : [];
  const totalCostLabel = usage
    ? formatCostEstimate(
        usage.totalEstimatedCostUsd,
        usage.totalInputTokens,
        usage.totalOutputTokens,
      )
    : '$0.0000';

  return (
    <div className="mt-4 rounded-md border border-white/[0.06] bg-[#0b0d10] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          Coordinator Usage
        </span>
        <button
          type="button"
          onClick={onReset}
          disabled={isResetting || !usage || usage.totalRequests === 0}
          className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.07] disabled:opacity-40"
        >
          <Trash2 className="h-3 w-3" />
          Reset Usage
        </button>
      </div>

      {usage ? (
        <>
          <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <div className="rounded border border-white/[0.05] bg-[#11141b] px-2.5 py-2">
              <div className="text-[10px] uppercase text-zinc-500">Requests</div>
              <div className="mt-0.5 font-mono text-zinc-100">{usage.totalRequests}</div>
            </div>
            <div className="rounded border border-white/[0.05] bg-[#11141b] px-2.5 py-2">
              <div className="text-[10px] uppercase text-zinc-500">Input Tokens</div>
              <div className="mt-0.5 font-mono text-zinc-100">
                {usage.totalInputTokens.toLocaleString()}
              </div>
            </div>
            <div className="rounded border border-white/[0.05] bg-[#11141b] px-2.5 py-2">
              <div className="text-[10px] uppercase text-zinc-500">Output Tokens</div>
              <div className="mt-0.5 font-mono text-zinc-100">
                {usage.totalOutputTokens.toLocaleString()}
              </div>
            </div>
            <div className="rounded border border-white/[0.05] bg-[#11141b] px-2.5 py-2">
              <div className="text-[10px] uppercase text-zinc-500">Estimated Cost</div>
              <div className="mt-0.5 font-mono text-zinc-100">{totalCostLabel}</div>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-zinc-500">
            <span>Errors: {usage.errorCount}</span>
            <span>Rate limits: {usage.rateLimitCount}</span>
            {usage.lastRequestAt && (
              <span>Last request: {new Date(usage.lastRequestAt).toLocaleString()}</span>
            )}
          </div>

          {modelEntries.length > 0 && (
            <div className="mt-2.5 space-y-1 border-t border-white/[0.05] pt-2">
              {modelEntries.map(([modelId, modelUsage]) => (
                <div
                  key={modelId}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400"
                >
                  <span className="font-mono text-zinc-300">{modelId}</span>
                  <span>
                    {modelUsage.requests} req · {modelUsage.inputTokens.toLocaleString()} in /{' '}
                    {modelUsage.outputTokens.toLocaleString()} out ·{' '}
                    {formatCostEstimate(
                      modelUsage.estimatedCostUsd,
                      modelUsage.inputTokens,
                      modelUsage.outputTokens,
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <p className="mt-2 text-xs text-zinc-500">Loading usage summary...</p>
      )}
    </div>
  );
}

export function CoordinatorSettingsSection({ providerId }: CoordinatorSettingsSectionProps) {
  const {
    status,
    usage,
    testResult,
    isLoadingStatus,
    isSavingKey,
    isRemovingKey,
    isTestingConnection,
    isResettingUsage,
    error,
    notice,
    refreshAll,
    saveApiKey,
    removeApiKey,
    testConnection,
    resetUsage,
  } = useCoordinatorStore();

  // Keep raw API key input strictly in local React state and clear immediately on submit.
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [persistence, setPersistence] = useState<'encrypted_disk' | 'session_memory'>(
    'encrypted_disk',
  );

  useEffect(() => {
    void refreshAll(providerId);
  }, [providerId, refreshAll]);

  const encryptionAvailable = status?.credential.encryptionAvailable ?? true;
  useEffect(() => {
    if (!encryptionAvailable && persistence === 'encrypted_disk') {
      setPersistence('session_memory');
    }
  }, [encryptionAvailable, persistence]);

  const credential = status?.credential;
  const badge = formatPersistenceBadge(credential?.persistenceMode);
  const canRemoveKey = Boolean(
    credential?.configured && credential.persistenceMode !== 'env_var',
  );

  const handleSaveKey = async () => {
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      return;
    }
    setApiKeyInput('');
    await saveApiKey({
      providerId,
      apiKey: trimmed,
      persistence: encryptionAvailable ? persistence : 'session_memory',
    });
  };

  return (
    <section className="mx-auto mb-5 max-w-3xl rounded-lg border border-white/[0.07] bg-[#11141b] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2.5">
        <div className="flex items-center gap-2">
          <KeyRound className="h-3.5 w-3.5 text-sky-400" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Coordinator Credentials (BYOK — Anthropic)
          </h2>
        </div>
        <span className={`rounded border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}>
          {badge.label}
        </span>
      </div>

      <p className="mt-3 text-xs text-zinc-400">
        Optional: configure your own Anthropic API key for AI workflow planning and semantic task
        evaluation. Manual workflows remain available without a key.
      </p>

      {credential && (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
          <span>
            Vault backend: <span className="font-mono text-zinc-300">{credential.storageBackend}</span>
          </span>
          {credential.updatedAt && (
            <span>Updated: {new Date(credential.updatedAt).toLocaleString()}</span>
          )}
        </div>
      )}

      {credential?.warning && (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>{credential.warning}</div>
        </div>
      )}

      {credential?.persistenceMode === 'env_var' && (
        <div className="mt-3 rounded-md border border-violet-500/25 bg-violet-500/10 p-2.5 text-xs text-violet-200">
          Using <span className="font-mono">ANTHROPIC_API_KEY</span> from the host environment.
          Save a key below to override it in the vault, or unset the environment variable to
          disable.
        </div>
      )}

      <div className="mt-4 space-y-3">
        <div>
          <label htmlFor="coordinatorApiKey" className="block text-xs font-medium text-zinc-300">
            Anthropic API Key
          </label>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <input
              id="coordinatorApiKey"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={apiKeyInput}
              onChange={(event) => setApiKeyInput(event.target.value)}
              placeholder="sk-ant-..."
              className="min-w-[220px] flex-1 rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleSaveKey()}
              disabled={isSavingKey || !apiKeyInput.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-40"
            >
              {isSavingKey ? 'Saving...' : 'Save API Key'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-300">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="coordinatorKeyPersistence"
              value="encrypted_disk"
              checked={persistence === 'encrypted_disk'}
              disabled={!encryptionAvailable}
              onChange={() => setPersistence('encrypted_disk')}
              className="accent-sky-500"
            />
            <span className={!encryptionAvailable ? 'text-zinc-500' : undefined}>
              Encrypted local vault (recommended)
            </span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="coordinatorKeyPersistence"
              value="session_memory"
              checked={persistence === 'session_memory'}
              onChange={() => setPersistence('session_memory')}
              className="accent-sky-500"
            />
            <span>Session memory only</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => void testConnection(providerId)}
            disabled={isTestingConnection || !credential?.configured}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40"
          >
            <Wifi className="h-3.5 w-3.5 text-sky-400" />
            {isTestingConnection ? 'Testing...' : 'Test Connection'}
          </button>

          <button
            type="button"
            onClick={() => void removeApiKey(providerId)}
            disabled={isRemovingKey || !canRemoveKey}
            className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {isRemovingKey ? 'Removing...' : 'Remove Saved Key'}
          </button>

          <button
            type="button"
            onClick={() => void refreshAll(providerId)}
            disabled={isLoadingStatus}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] bg-white/[0.04] px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.08] disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoadingStatus ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {testResult && (
        <div
          className={`mt-3 flex items-start gap-2 rounded-md border p-2.5 text-xs ${
            testResult.available
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          {testResult.available ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          )}
          <div>
            <div className="font-medium">
              {testResult.available ? 'Connection verified' : 'Connection check failed'}
              {testResult.errorCode ? ` (${testResult.errorCode})` : ''}
            </div>
            <div className="mt-0.5 text-[11px] opacity-90">{testResult.detail}</div>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-3 rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}

      {notice && (
        <div className="mt-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-200">
          {notice}
        </div>
      )}

      <UsageBreakdown
        usage={usage}
        isResetting={isResettingUsage}
        onReset={() => void resetUsage(providerId)}
      />
    </section>
  );
}
