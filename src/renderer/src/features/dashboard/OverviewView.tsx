import { AlertTriangle, Bot, ListTodo, Settings, Terminal } from 'lucide-react';
import type { NavSection } from '@shared/constants/ipc';
import type { AppInfo, AppPreferences } from '@shared/types';

interface OverviewViewProps {
  appInfo: AppInfo | null;
  preferences: AppPreferences | null;
  onNavigate: (section: NavSection) => void;
}

interface StatCardProps {
  label: string;
  value: string;
  hint: string;
  icon: typeof Terminal;
}

function StatCard({ label, value, hint, icon: Icon }: StatCardProps) {
  return (
    <div className="rounded-lg border border-white/[0.07] bg-[#11141b] p-3.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-zinc-400">{label}</span>
        <Icon className="h-3.5 w-3.5 text-zinc-500" />
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-zinc-100">{value}</div>
      <div className="mt-1 text-[11px] text-zinc-500">{hint}</div>
    </div>
  );
}

export function OverviewView({ appInfo, preferences, onNavigate }: OverviewViewProps) {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Terminals"
          value="0"
          hint="Terminal multiplexer arrives in Phase 2"
          icon={Terminal}
        />
        <StatCard
          label="Running Agents"
          value="0"
          hint="Antigravity CLI runtime arrives in Phase 3"
          icon={Bot}
        />
        <StatCard
          label="Queued Tasks"
          value="0"
          hint="Task orchestration arrives in Phase 4"
          icon={ListTodo}
        />
        <StatCard
          label="Failed Processes"
          value="0"
          hint="No process errors recorded"
          icon={AlertTriangle}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="rounded-lg border border-white/[0.07] bg-[#11141b] p-4 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Recent Sessions & Task History
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('terminals')}
              className="rounded border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
            >
              Open Terminals
            </button>
          </div>
          <div className="flex flex-col items-start justify-center py-8 text-xs text-zinc-500">
            <p className="text-zinc-300">Desktop foundation is active.</p>
            <p className="mt-1 max-w-lg leading-relaxed">
              Interactive terminal sessions, agent execution logs, and task history will populate
              here as Phases 2–4 are enabled. You can configure your default shell, workspace
              directory, and CLI path in Settings now.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="mt-3 inline-flex items-center gap-1.5 rounded border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/[0.08]"
            >
              <Settings className="h-3.5 w-3.5 text-zinc-400" />
              Configure Workspace Preferences
            </button>
          </div>
        </section>

        <section className="rounded-lg border border-white/[0.07] bg-[#11141b] p-4">
          <h2 className="border-b border-white/[0.06] pb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Local Environment
          </h2>
          <dl className="mt-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-zinc-500">Platform</dt>
              <dd className="font-mono text-zinc-200">
                {appInfo ? `${appInfo.platform} (${appInfo.arch})` : 'Loading...'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-zinc-500">Electron</dt>
              <dd className="font-mono text-zinc-200">
                {appInfo ? `v${appInfo.electronVersion}` : '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-zinc-500">Default Shell</dt>
              <dd className="truncate font-mono text-zinc-200">
                {preferences?.terminal.defaultShell ?? '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-zinc-500">Workspace Root</dt>
              <dd
                className="max-w-[180px] truncate font-mono text-zinc-200"
                title={preferences?.defaultWorkingDirectory}
              >
                {preferences?.defaultWorkingDirectory ?? '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-zinc-500">Antigravity CLI</dt>
              <dd className="font-mono text-zinc-200">
                {preferences?.antigravityCliPath ?? 'agy'}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
