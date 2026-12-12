import { useEffect, useState, type FormEvent } from 'react';
import { FolderOpen, RotateCcw, Save } from 'lucide-react';
import type { AppPreferences, AppPreferencesPatch } from '@shared/types';
import { CoordinatorSettingsSection } from './CoordinatorSettingsSection';

interface SettingsViewProps {
  preferences: AppPreferences | null;
  isSaving: boolean;
  savedMessage: string | null;
  onSave: (patch: AppPreferencesPatch) => Promise<boolean>;
  onBrowseDirectory: (defaultPath?: string) => Promise<string | null>;
}

interface SettingsFormState {
  defaultWorkingDirectory: string;
  defaultShell: string;
  fontSize: number;
  fontFamily: string;
  scrollbackLines: number;
  cursorBlink: boolean;
  antigravityCliPath: string;
  mcpEnabled: boolean;
  mcpCommand: string;
  mcpArgsText: string;
  mcpRequirePermission: boolean;
  mcpHeadless: boolean;
  coordinatorModelId: string;
  coordinatorTimeoutMs: number;
  coordinatorMaxRetries: number;
  orchMaxConcurrency: number;
  orchDefaultMaxRetries: number;
  orchDefaultTimeoutMs: number;
  orchRequireApprovalBeforeRun: boolean;
  orchAllowOpenCodeAutoApprove: boolean;
  orchAutoResumeWorkflows: boolean;
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

function toFormState(preferences: AppPreferences): SettingsFormState {
  return {
    defaultWorkingDirectory: preferences.defaultWorkingDirectory,
    defaultShell: preferences.terminal.defaultShell,
    fontSize: preferences.terminal.fontSize,
    fontFamily: preferences.terminal.fontFamily,
    scrollbackLines: preferences.terminal.scrollbackLines,
    cursorBlink: preferences.terminal.cursorBlink,
    antigravityCliPath: preferences.antigravityCliPath,
    mcpEnabled: preferences.playwrightMcp.enabled,
    mcpCommand: preferences.playwrightMcp.command,
    mcpArgsText: preferences.playwrightMcp.args.join(' '),
    mcpRequirePermission: preferences.playwrightMcp.requireExplicitTaskPermission,
    mcpHeadless: preferences.playwrightMcp.headless,
    coordinatorModelId: preferences.coordinator?.modelId ?? 'claude-sonnet-4-5',
    coordinatorTimeoutMs: preferences.coordinator?.timeoutMs ?? 60000,
    coordinatorMaxRetries: preferences.coordinator?.maxRetries ?? 2,
    orchMaxConcurrency: preferences.orchestration?.maxConcurrency ?? 2,
    orchDefaultMaxRetries: preferences.orchestration?.defaultMaxRetries ?? 2,
    orchDefaultTimeoutMs: preferences.orchestration?.defaultTimeoutMs ?? 300000,
    orchRequireApprovalBeforeRun: preferences.orchestration?.requireApprovalBeforeRun ?? true,
    orchAllowOpenCodeAutoApprove: preferences.orchestration?.allowOpenCodeAutoApprove ?? false,
    orchAutoResumeWorkflows: preferences.orchestration?.autoResumeWorkflows ?? false,
  };
}

export function SettingsView({
  preferences,
  isSaving,
  savedMessage,
  onSave,
  onBrowseDirectory,
}: SettingsViewProps) {
  const [form, setForm] = useState<SettingsFormState | null>(() =>
    preferences ? toFormState(preferences) : null,
  );

  useEffect(() => {
    if (preferences) {
      setForm(toFormState(preferences));
    }
  }, [preferences]);

  if (!preferences || !form) {
    return (
      <div className="rounded-lg border border-white/[0.07] bg-[#11141b] p-6 text-xs text-zinc-400">
        Loading persisted preferences...
      </div>
    );
  }

  const handleBrowseWorkspace = async () => {
    const selected = await onBrowseDirectory(form.defaultWorkingDirectory);
    if (selected) {
      setForm((prev) => (prev ? { ...prev, defaultWorkingDirectory: selected } : prev));
    }
  };

  const handleReset = () => {
    setForm(toFormState(preferences));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const parsedArgs = form.mcpArgsText
      .split(/\s+/)
      .map((item) => item.trim())
      .filter(Boolean);

    await onSave({
      defaultWorkingDirectory: form.defaultWorkingDirectory,
      antigravityCliPath: form.antigravityCliPath,
      terminal: {
        defaultShell: form.defaultShell,
        fontSize: Number(form.fontSize),
        fontFamily: form.fontFamily,
        scrollbackLines: Number(form.scrollbackLines),
        cursorBlink: form.cursorBlink,
      },
      playwrightMcp: {
        enabled: form.mcpEnabled,
        command: form.mcpCommand,
        args: parsedArgs,
        requireExplicitTaskPermission: form.mcpRequirePermission,
        headless: form.mcpHeadless,
      },
      coordinator: {
        providerId: preferences.coordinator?.providerId ?? 'anthropic',
        modelId: form.coordinatorModelId.trim() || 'claude-sonnet-4-5',
        timeoutMs: clampInt(Number(form.coordinatorTimeoutMs), 5000, 600000, 60000),
        maxRetries: clampInt(Number(form.coordinatorMaxRetries), 0, 5, 2),
        ...(preferences.coordinator?.pricingOverrides
          ? { pricingOverrides: preferences.coordinator.pricingOverrides }
          : {}),
      },
      orchestration: {
        maxConcurrency: clampInt(Number(form.orchMaxConcurrency), 1, 8, 2),
        maxConcurrentWriteTasks: 1,
        defaultMaxRetries: clampInt(Number(form.orchDefaultMaxRetries), 0, 5, 2),
        defaultTimeoutMs: clampInt(Number(form.orchDefaultTimeoutMs), 10000, 1800000, 300000),
        requireApprovalBeforeRun: form.orchRequireApprovalBeforeRun,
        allowOpenCodeAutoApprove: form.orchAllowOpenCodeAutoApprove,
        autoResumeWorkflows: form.orchAutoResumeWorkflows,
      },
    });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <CoordinatorSettingsSection
        providerId={preferences.coordinator?.providerId ?? 'anthropic'}
      />

      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-5">
      <section className="rounded-lg border border-white/[0.07] bg-[#11141b] p-4">
        <h2 className="border-b border-white/[0.06] pb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Workspace & Agent CLI
        </h2>
        <div className="mt-4 space-y-4">
          <div>
            <label
              htmlFor="defaultWorkingDirectory"
              className="block text-xs font-medium text-zinc-300"
            >
              Default Working Directory
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="defaultWorkingDirectory"
                type="text"
                value={form.defaultWorkingDirectory}
                onChange={(event) =>
                  setForm({ ...form, defaultWorkingDirectory: event.target.value })
                }
                className="w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleBrowseWorkspace()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.08]"
              >
                <FolderOpen className="h-3.5 w-3.5 text-zinc-400" />
                Browse
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="antigravityCliPath"
              className="block text-xs font-medium text-zinc-300"
            >
              Antigravity CLI Executable
            </label>
            <input
              id="antigravityCliPath"
              type="text"
              value={form.antigravityCliPath}
              onChange={(event) =>
                setForm({ ...form, antigravityCliPath: event.target.value })
              }
              className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-white/[0.07] bg-[#11141b] p-4">
        <h2 className="border-b border-white/[0.06] pb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Terminal Defaults
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="defaultShell" className="block text-xs font-medium text-zinc-300">
              Default Shell
            </label>
            <input
              id="defaultShell"
              type="text"
              value={form.defaultShell}
              onChange={(event) => setForm({ ...form, defaultShell: event.target.value })}
              className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="fontFamily" className="block text-xs font-medium text-zinc-300">
              Font Family
            </label>
            <input
              id="fontFamily"
              type="text"
              value={form.fontFamily}
              onChange={(event) => setForm({ ...form, fontFamily: event.target.value })}
              className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="fontSize" className="block text-xs font-medium text-zinc-300">
              Font Size (10–28 px)
            </label>
            <input
              id="fontSize"
              type="number"
              min={10}
              max={28}
              value={form.fontSize}
              onChange={(event) =>
                setForm({ ...form, fontSize: Number(event.target.value) || 13 })
              }
              className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="scrollbackLines"
              className="block text-xs font-medium text-zinc-300"
            >
              Scrollback Lines (500–50000)
            </label>
            <input
              id="scrollbackLines"
              type="number"
              min={500}
              max={50000}
              step={500}
              value={form.scrollbackLines}
              onChange={(event) =>
                setForm({ ...form, scrollbackLines: Number(event.target.value) || 5000 })
              }
              className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
          </div>
        </div>

        <label className="mt-4 flex items-center gap-2 text-xs text-zinc-300">
          <input
            type="checkbox"
            checked={form.cursorBlink}
            onChange={(event) => setForm({ ...form, cursorBlink: event.target.checked })}
            className="h-3.5 w-3.5 rounded border-white/20 bg-[#0b0d10] accent-sky-500"
          />
          Blink terminal cursor
        </label>
      </section>

      <section className="rounded-lg border border-white/[0.07] bg-[#11141b] p-4">
        <h2 className="border-b border-white/[0.06] pb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Playwright MCP (Optional Integration)
        </h2>
        <div className="mt-4 space-y-3">
          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={form.mcpEnabled}
              onChange={(event) => setForm({ ...form, mcpEnabled: event.target.checked })}
              className="h-3.5 w-3.5 rounded border-white/20 bg-[#0b0d10] accent-sky-500"
            />
            Enable Playwright MCP server configuration
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="mcpCommand" className="block text-xs font-medium text-zinc-300">
                Command
              </label>
              <input
                id="mcpCommand"
                type="text"
                value={form.mcpCommand}
                onChange={(event) => setForm({ ...form, mcpCommand: event.target.value })}
                className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="mcpArgs" className="block text-xs font-medium text-zinc-300">
                Arguments
              </label>
              <input
                id="mcpArgs"
                type="text"
                value={form.mcpArgsText}
                onChange={(event) => setForm({ ...form, mcpArgsText: event.target.value })}
                className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-5 pt-1">
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={form.mcpRequirePermission}
                onChange={(event) =>
                  setForm({ ...form, mcpRequirePermission: event.target.checked })
                }
                className="h-3.5 w-3.5 rounded border-white/20 bg-[#0b0d10] accent-sky-500"
              />
              Require explicit per-task permission
            </label>
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={form.mcpHeadless}
                onChange={(event) => setForm({ ...form, mcpHeadless: event.target.checked })}
                className="h-3.5 w-3.5 rounded border-white/20 bg-[#0b0d10] accent-sky-500"
              />
              Run browser headless
            </label>
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-white/[0.07] bg-[#11141b] p-4">
        <h2 className="border-b border-white/[0.06] pb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Coordinator & Orchestration Defaults
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="coordinatorModelId" className="block text-xs font-medium text-zinc-300">
              Coordinator Model ID
            </label>
            <input
              id="coordinatorModelId"
              type="text"
              maxLength={128}
              value={form.coordinatorModelId}
              onChange={(event) =>
                setForm({ ...form, coordinatorModelId: event.target.value })
              }
              className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="coordinatorTimeoutMs"
              className="block text-xs font-medium text-zinc-300"
            >
              Coordinator Timeout (ms, 5000–600000)
            </label>
            <input
              id="coordinatorTimeoutMs"
              type="number"
              min={5000}
              max={600000}
              step={1000}
              value={form.coordinatorTimeoutMs}
              onChange={(event) =>
                setForm({ ...form, coordinatorTimeoutMs: Number(event.target.value) || 60000 })
              }
              className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="coordinatorMaxRetries"
              className="block text-xs font-medium text-zinc-300"
            >
              Coordinator Retries (0–5)
            </label>
            <input
              id="coordinatorMaxRetries"
              type="number"
              min={0}
              max={5}
              value={form.coordinatorMaxRetries}
              onChange={(event) =>
                setForm({ ...form, coordinatorMaxRetries: Number(event.target.value) || 0 })
              }
              className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="orchMaxConcurrency"
              className="block text-xs font-medium text-zinc-300"
            >
              Max Parallel Tasks (1–8, write tasks locked to 1)
            </label>
            <input
              id="orchMaxConcurrency"
              type="number"
              min={1}
              max={8}
              value={form.orchMaxConcurrency}
              onChange={(event) =>
                setForm({ ...form, orchMaxConcurrency: Number(event.target.value) || 2 })
              }
              className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="orchDefaultMaxRetries"
              className="block text-xs font-medium text-zinc-300"
            >
              Default Task Retries (0–5)
            </label>
            <input
              id="orchDefaultMaxRetries"
              type="number"
              min={0}
              max={5}
              value={form.orchDefaultMaxRetries}
              onChange={(event) =>
                setForm({ ...form, orchDefaultMaxRetries: Number(event.target.value) || 0 })
              }
              className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="orchDefaultTimeoutMs"
              className="block text-xs font-medium text-zinc-300"
            >
              Task Timeout (ms, 10000–1800000)
            </label>
            <input
              id="orchDefaultTimeoutMs"
              type="number"
              min={10000}
              max={1800000}
              step={5000}
              value={form.orchDefaultTimeoutMs}
              onChange={(event) =>
                setForm({ ...form, orchDefaultTimeoutMs: Number(event.target.value) || 300000 })
              }
              className="mt-1.5 w-full rounded-md border border-white/[0.09] bg-[#0b0d10] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={form.orchRequireApprovalBeforeRun}
              onChange={(event) =>
                setForm({ ...form, orchRequireApprovalBeforeRun: event.target.checked })
              }
              className="h-3.5 w-3.5 rounded border-white/20 bg-[#0b0d10] accent-sky-500"
            />
            Require workflow approval before execution
          </label>
          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={form.orchAllowOpenCodeAutoApprove}
              onChange={(event) =>
                setForm({ ...form, orchAllowOpenCodeAutoApprove: event.target.checked })
              }
              className="h-3.5 w-3.5 rounded border-white/20 bg-[#0b0d10] accent-sky-500"
            />
            Allow OpenCode --auto for explicitly approved write tasks
          </label>
          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={form.orchAutoResumeWorkflows}
              onChange={(event) =>
                setForm({ ...form, orchAutoResumeWorkflows: event.target.checked })
              }
              className="h-3.5 w-3.5 rounded border-white/20 bg-[#0b0d10] accent-sky-500"
            />
            Auto-resume interrupted workflows on startup (never auto-approves write tasks)
          </label>
        </div>
      </section>

      <div className="flex items-center justify-between border-t border-white/[0.06] pt-3">
        <div className="text-xs text-zinc-500">
          {savedMessage ? (
            <span className="text-emerald-400">{savedMessage}</span>
          ) : (
            <span>Last persisted: {new Date(preferences.updatedAt).toLocaleString()}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.08] disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3.5 py-1.5 text-xs font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {isSaving ? 'Saving...' : 'Save Preferences'}
          </button>
        </div>
      </div>
      </form>
    </div>
  );
}
