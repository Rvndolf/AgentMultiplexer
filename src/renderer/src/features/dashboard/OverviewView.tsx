import { AlertTriangle, Bot, ListTodo, Play, Settings, Terminal } from 'lucide-react';
import type { NavSection } from '@shared/constants/ipc';
import type { AppInfo, AppPreferences, TerminalSession } from '@shared/types';

interface OverviewViewProps {
  appInfo: AppInfo | null;
  preferences: AppPreferences | null;
  sessions: TerminalSession[];
  onNavigate: (section: NavSection) => void;
  onQuickLaunchTerminal: () => Promise<void>;
  onSelectTerminal: (terminalId: string) => void;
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

export function OverviewView({
  appInfo,
  preferences,
  sessions,
  onNavigate,
  onQuickLaunchTerminal,
  onSelectTerminal,
}: OverviewViewProps) {
  const activeTerminals = sessions.filter(
    (item) => item.status === 'running' || item.status === 'starting',
  ).length;
  const failedProcesses = sessions.filter(
    (item) =>
      item.status === 'errored' || (item.exitCode !== null && item.exitCode !== 0),
  ).length;
  const recentSessions = [...sessions]
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
    .slice(0, 5);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Terminals"
          value={String(activeTerminals)}
          hint={`${sessions.length} total session${sessions.length === 1 ? '' : 's'} open`}
          icon={Terminal}
        />
        <StatCard
          label="Running Agents"
          value="0"
          hint="Agent adapters arrive in Phase 3"
          icon={Bot}
        />
        <StatCard
          label="Queued Tasks"
          value="0"
          hint="Orchestrator & tasks arrive in Phase 4"
          icon={ListTodo}
        />
        <StatCard
          label="Failed Processes"
          value={String(failedProcesses)}
          hint={failedProcesses === 0 ? 'No process errors recorded' : 'Inspect ended terminal tabs'}
          icon={AlertTriangle}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="rounded-lg border border-white/[0.07] bg-[#11141b] p-4 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Recently Active Sessions
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void onQuickLaunchTerminal()}
                className="inline-flex items-center gap-1.5 rounded border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
              >
                <Play className="h-3 w-3" />
                Quick Launch Terminal
              </button>
            </div>
          </div>

          {recentSessions.length === 0 ? (
            <div className="flex flex-col items-start justify-center py-8 text-xs text-zinc-500">
              <p className="text-zinc-300">No terminal sessions launched yet.</p>
              <p className="mt-1 max-w-lg leading-relaxed">
                Launch a terminal above or switch to Terminals to open multiple independent shell
                sessions. Agent orchestration and task history arrive in Phases 3–4.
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
          ) : (
            <ul className="mt-3 divide-y divide-white/[0.05]">
              {recentSessions.map((session) => (
                <li
                  key={session.id}
                  className="flex items-center justify-between py-2 text-xs"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectTerminal(session.id);
                        onNavigate('terminals');
                      }}
                      className="font-medium text-zinc-200 hover:text-sky-300"
                    >
                      {session.title}
                    </button>
                    <div className="truncate font-mono text-[11px] text-zinc-500">
                      {session.cwd}
                    </div>
                  </div>
                  <span className="shrink-0 rounded border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                    {session.status}
                    {session.pid ? ` · ${session.pid}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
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
