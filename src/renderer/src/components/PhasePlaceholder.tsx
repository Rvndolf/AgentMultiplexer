import { Bot, ListTodo, type LucideIcon } from 'lucide-react';
import type { NavSection } from '@shared/constants/ipc';

interface PhaseSectionConfig {
  phase: string;
  title: string;
  description: string;
  plannedCapabilities: readonly string[];
  icon: LucideIcon;
}

const SECTION_CONFIGS: Record<
  Extract<NavSection, 'agents' | 'tasks'>,
  PhaseSectionConfig
> = {
  agents: {
    phase: 'Phase 3B',
    title: 'Agent Workspace & Account Profiles',
    description:
      'Launch and monitor provider-independent coding agent adapters (Antigravity, OpenCode, Gemini CLI) with isolated account profiles and native conversation discovery.',
    plannedCapabilities: [
      'Detect installed CLIs and display verified capabilities',
      'Separate agent types, account profiles, instances, processes, and conversations',
      'Stream structured ACP / CLI output and handle permission prompts safely',
    ],
    icon: Bot,
  },
  tasks: {
    phase: 'Phase 4',
    title: 'Central Orchestrator Chat & Workflows',
    description:
      'Natural-language Orchestrator Chat and Workflow View to decompose tasks, preview plans, dispatch scoped instructions across agents, and preserve recovery checkpoints.',
    plannedCapabilities: [
      'Editable workflow plan preview before multi-agent dispatch',
      'Sequential, parallel, and mixed DAG execution with provenance-tracked handoffs',
      'Checkpoints and native-resume vs. structured-handoff recovery',
    ],
    icon: ListTodo,
  },
};

interface PhasePlaceholderProps {
  section: Extract<NavSection, 'agents' | 'tasks'>;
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
