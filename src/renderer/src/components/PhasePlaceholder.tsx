import { ListTodo } from 'lucide-react';

export function PhasePlaceholder() {
  return (
    <div className="mx-auto max-w-2xl rounded-lg border border-white/[0.07] bg-[#11141b] p-6">
      <div className="flex items-start gap-3.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.04]">
          <ListTodo className="h-4 w-4 text-sky-400" />
        </div>
        <div>
          <span className="inline-block rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-sky-300">
            Scheduled for Phase 4
          </span>
          <h2 className="mt-2 text-sm font-semibold text-zinc-100">
            Central Orchestrator Chat & Workflows
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            Natural-language Orchestrator Chat, configurable Agent Roles, Centralized Context
            Manager, and Structured Context Handoffs across providers arrive in Phase 4.
          </p>
        </div>
      </div>

      <ul className="mt-5 space-y-2 border-t border-white/[0.06] pt-4 text-xs text-zinc-300">
        <li className="flex items-center gap-2">
          <span className="h-1 w-1 rounded-full bg-zinc-500" />
          <span>Editable workflow plan preview before multi-agent dispatch</span>
        </li>
        <li className="flex items-center gap-2">
          <span className="h-1 w-1 rounded-full bg-zinc-500" />
          <span>Versioned Centralized Context Manager & structured ContextHandoffPackages</span>
        </li>
        <li className="flex items-center gap-2">
          <span className="h-1 w-1 rounded-full bg-zinc-500" />
          <span>Sequential & parallel delegation with conflict protection</span>
        </li>
      </ul>
    </div>
  );
}
