import { Bot, FolderGit2, ListTodo, Terminal, type LucideIcon } from 'lucide-react';
import type { NavSection } from '@shared/constants/ipc';

interface PhaseSectionConfig {
  phase: string;
  title: string;
  description: string;
  plannedCapabilities: readonly string[];
  icon: LucideIcon;
}

const SECTION_CONFIGS: Record<
  Exclude<NavSection, 'overview' | 'settings'>,
  PhaseSectionConfig
> = {
  terminals: {
    phase: 'Phase 2',
    title: 'Terminal Multiplexer',
    description:
      'Independent node-pty sessions rendered with xterm.js. Tab switching preserves running background processes and scrollback.',
    plannedCapabilities: [
      'Create, rename, clear, resize, and terminate multiple PTY tabs',
      'Select working directory per session',
      'Track OS process status and exit codes independently',
    ],
    icon: Terminal,
  },
  agents: {
    phase: 'Phase 3',
    title: 'Agent Workspace',
    description:
      'Launch and monitor Antigravity CLI (agy) sessions via ACP or structured CLI streaming using a modular provider interface.',
    plannedCapabilities: [
      'Detect installed agy binary and version',
      'Stream structured ACP / CLI output and permission prompts',
      'Safely stop or inspect sessions while keeping terminals alive',
    ],
    icon: Bot,
  },
  tasks: {
    phase: 'Phase 4',
    title: 'Task Management & Orchestration',
    description:
      'Organize tasks, route them to eligible sessions, track logs, and review recovery prompts before resubmitting interrupted work.',
    plannedCapabilities: [
      'Full lifecycle states (Backlog through Completed/Failed/Cancelled)',
      'Capability-aware task routing',
      'User-approved crash recovery context and prompt builder',
    ],
    icon: ListTodo,
  },
  projects: {
    phase: 'Phase 5',
    title: 'Project & Workspace Management',
    description:
      'Manage local Git repositories, inspect working tree status, launch scoped terminals, and create optional isolated worktrees.',
    plannedCapabilities: [
      'Add and remove local project directories',
      'Read-only Git branch and dirty working tree indicators',
      'Confirmation-gated Git worktree creation for agent isolation',
    ],
    icon: FolderGit2,
  },
};

interface PhasePlaceholderProps {
  section: Exclude<NavSection, 'overview' | 'settings'>;
}

export function PhasePlaceholder({ section }: PhasePlaceholderProps) {
  const config = SECTION_CONFIGS[section];
  const Icon = config.icon;

  return (
    <div className="mx-auto max-w-2xl rounded-lg border border-white/[0.07] bg-[#11141b] p-6">
      <div className="flex items-start gap-3.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.04]">
          <Icon className="h-4 w-4 text-sky-400" />
        </div>
        <div>
          <span className="inline-block rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-sky-300">
            Scheduled for {config.phase}
          </span>
          <h2 className="mt-2 text-sm font-semibold text-zinc-100">{config.title}</h2>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">{config.description}</p>
        </div>
      </div>

      <ul className="mt-5 space-y-2 border-t border-white/[0.06] pt-4 text-xs text-zinc-300">
        {config.plannedCapabilities.map((item) => (
          <li key={item} className="flex items-center gap-2">
            <span className="h-1 w-1 rounded-full bg-zinc-500" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
