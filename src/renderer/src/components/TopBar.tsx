import type { NavSection } from '@shared/constants/ipc';

const SECTION_META: Record<NavSection, { title: string; subtitle: string }> = {
  overview: {
    title: 'Overview',
    subtitle: 'Workspace status, active sessions, and recent execution telemetry',
  },
  terminals: {
    title: 'Terminals',
    subtitle: 'Persistent local pseudoterminal multiplexer (node-pty + xterm.js)',
  },
  agents: {
    title: 'Agents',
    subtitle: 'Provider-independent agent adapters and account profiles (Phase 3)',
  },
  tasks: {
    title: 'Tasks',
    subtitle: 'Central Orchestrator Chat, workflows, and crash recovery (Phase 4)',
  },
  projects: {
    title: 'Projects',
    subtitle: 'Local repositories, Git status, and worktrees (Phase 5)',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Local preferences, terminal defaults, CLI path, and MCP config',
  },
};

interface TopBarProps {
  activeSection: NavSection;
  activeTerminalCount: number;
}

export function TopBar({ activeSection, activeTerminalCount }: TopBarProps) {
  const meta = SECTION_META[activeSection];

  return (
    <header className="app-drag-region flex h-12 shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#0b0d10] px-5">
      <div className="app-no-drag flex items-baseline gap-3">
        <h1 className="text-sm font-semibold text-zinc-100">{meta.title}</h1>
        <span className="hidden text-xs text-zinc-500 sm:inline">{meta.subtitle}</span>
      </div>
      <div className="app-no-drag flex items-center gap-2 text-[11px] text-zinc-400">
        <span className="rounded border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-zinc-300">
          {activeTerminalCount} active PTY{activeTerminalCount === 1 ? '' : 's'}
        </span>
        <span className="rounded border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
          IPC Isolated
        </span>
      </div>
    </header>
  );
}
