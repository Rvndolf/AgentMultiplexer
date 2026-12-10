import { useRef, useState, type FormEvent } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type {
  AgentRoleDefinition,
  GeneratedPlanTaskInput,
  TaskPriority,
} from '@shared/types';

interface ManualTaskDraft {
  id: string;
  title: string;
  description: string;
  roleId: string;
  priority: TaskPriority;
  acceptanceCriterion: string;
  writeAccessRequired: boolean;
}

interface ManualWorkflowModalProps {
  isOpen: boolean;
  projectName: string;
  roles: AgentRoleDefinition[];
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    title: string;
    objective: string;
    summary?: string;
    tasks: GeneratedPlanTaskInput[];
  }) => Promise<boolean>;
}

function makeEmptyTask(index: number): ManualTaskDraft {
  return {
    id: `t${index}`,
    title: '',
    description: '',
    roleId: 'researcher',
    priority: 'medium',
    acceptanceCriterion: '',
    writeAccessRequired: false,
  };
}

export function ManualWorkflowModal({
  isOpen,
  projectName,
  roles,
  isSubmitting,
  onClose,
  onSubmit,
}: ManualWorkflowModalProps) {
  const nextTaskNumRef = useRef(2);
  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [summary, setSummary] = useState('');
  const [tasks, setTasks] = useState<ManualTaskDraft[]>([makeEmptyTask(1)]);
  const [validationError, setValidationError] = useState<string | null>(null);

  if (!isOpen) {
    return null;
  }

  const availableRoles =
    roles.length > 0
      ? roles
      : [
          { id: 'researcher', name: 'Researcher' },
          { id: 'developer', name: 'Developer' },
          { id: 'reviewer', name: 'Reviewer' },
          { id: 'tester', name: 'Tester' },
        ];

  const handleAddTask = () => {
    const num = nextTaskNumRef.current;
    nextTaskNumRef.current += 1;
    setTasks((prev) => [...prev, makeEmptyTask(num)]);
  };

  const handleRemoveTask = (index: number) => {
    setTasks((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setValidationError(null);

    const trimmedTitle = title.trim();
    const trimmedObjective = objective.trim();
    if (!trimmedTitle || !trimmedObjective) {
      setValidationError('Workflow title and objective are required.');
      return;
    }

    const builtTasks: GeneratedPlanTaskInput[] = [];
    for (let i = 0; i < tasks.length; i += 1) {
      const item = tasks[i]!;
      const tTitle = item.title.trim();
      const tDesc = item.description.trim();
      const tCrit = item.acceptanceCriterion.trim();
      if (!tTitle || !tDesc || !tCrit) {
        setValidationError(
          `Task ${i + 1} requires a title, description, and acceptance criterion.`,
        );
        return;
      }
      builtTasks.push({
        id: item.id,
        title: tTitle,
        description: tDesc,
        roleId: item.roleId,
        priority: item.priority,
        dependencies: [],
        acceptanceCriteria: [tCrit],
        writeAccessRequired: item.writeAccessRequired,
      });
    }

    const ok = await onSubmit({
      title: trimmedTitle,
      objective: trimmedObjective,
      ...(summary.trim() ? { summary: summary.trim() } : {}),
      tasks: builtTasks,
    });
    if (ok) {
      setTitle('');
      setObjective('');
      setSummary('');
      nextTaskNumRef.current = 2;
      setTasks([makeEmptyTask(1)]);
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create manual workflow"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-xl border border-white/[0.1] bg-[#11141b] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Create Manual Workflow — {projectName}
            </h2>
            <p className="text-[11px] text-zinc-400">
              Runs deterministic routing and evaluation without requiring an Anthropic API key.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close manual workflow dialog"
            className="rounded p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs">
            {validationError && (
              <div className="rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200">
                {validationError}
              </div>
            )}

            <div>
              <label htmlFor="manualWfTitle" className="block font-medium text-zinc-300">
                Workflow Title
              </label>
              <input
                id="manualWfTitle"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Investigate authentication flow"
                className="mt-1 w-full rounded border border-white/[0.1] bg-[#0b0d10] px-2.5 py-1.5 text-zinc-100 focus:border-sky-500/60 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="manualWfObjective" className="block font-medium text-zinc-300">
                Objective
              </label>
              <textarea
                id="manualWfObjective"
                rows={2}
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                placeholder="Describe the overall goal..."
                className="mt-1 w-full rounded border border-white/[0.1] bg-[#0b0d10] px-2.5 py-1.5 text-zinc-100 focus:border-sky-500/60 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="manualWfSummary" className="block font-medium text-zinc-300">
                Summary (optional)
              </label>
              <input
                id="manualWfSummary"
                type="text"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                className="mt-1 w-full rounded border border-white/[0.1] bg-[#0b0d10] px-2.5 py-1.5 text-zinc-100 focus:border-sky-500/60 focus:outline-none"
              />
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold uppercase tracking-wider text-zinc-400">
                  Tasks ({tasks.length})
                </span>
                <button
                  type="button"
                  onClick={handleAddTask}
                  className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.08]"
                >
                  <Plus className="h-3 w-3" />
                  Add Task
                </button>
              </div>

              {tasks.map((task, idx) => (
                <div
                  key={task.id}
                  className="space-y-2 rounded-md border border-white/[0.08] bg-[#0b0d10] p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] text-zinc-400">Task {task.id}</span>
                    {tasks.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveTask(idx)}
                        className="inline-flex items-center gap-1 text-[11px] text-rose-300 hover:text-rose-200"
                      >
                        <Trash2 className="h-3 w-3" />
                        Remove
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      aria-label={`Task ${idx + 1} title`}
                      type="text"
                      placeholder="Task title"
                      value={task.title}
                      onChange={(e) =>
                        setTasks((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, title: e.target.value } : item,
                          ),
                        )
                      }
                      className="rounded border border-white/[0.1] bg-[#11141b] px-2.5 py-1.5 text-zinc-100 focus:outline-none"
                    />
                    <select
                      aria-label={`Task ${idx + 1} role`}
                      value={task.roleId}
                      onChange={(e) =>
                        setTasks((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, roleId: e.target.value } : item,
                          ),
                        )
                      }
                      className="rounded border border-white/[0.1] bg-[#11141b] px-2.5 py-1.5 text-zinc-100 focus:outline-none"
                    >
                      {availableRoles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <textarea
                    aria-label={`Task ${idx + 1} description`}
                    rows={2}
                    placeholder="Task instructions"
                    value={task.description}
                    onChange={(e) =>
                      setTasks((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, description: e.target.value } : item,
                        ),
                      )
                    }
                    className="w-full rounded border border-white/[0.1] bg-[#11141b] px-2.5 py-1.5 text-zinc-100 focus:outline-none"
                  />

                  <input
                    aria-label={`Task ${idx + 1} acceptance criterion`}
                    type="text"
                    placeholder="Acceptance criterion (e.g. Summary includes file paths)"
                    value={task.acceptanceCriterion}
                    onChange={(e) =>
                      setTasks((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, acceptanceCriterion: e.target.value } : item,
                        ),
                      )
                    }
                    className="w-full rounded border border-white/[0.1] bg-[#11141b] px-2.5 py-1.5 text-zinc-100 focus:outline-none"
                  />

                  <label className="flex items-center gap-2 text-[11px] text-zinc-300">
                    <input
                      type="checkbox"
                      checked={task.writeAccessRequired}
                      onChange={(e) =>
                        setTasks((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, writeAccessRequired: e.target.checked }
                              : item,
                          ),
                        )
                      }
                      className="h-3.5 w-3.5 accent-amber-500"
                    />
                    Requires write access (requires explicit approval before execution)
                  </label>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-white/[0.07] px-4 py-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-white/[0.09] px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded bg-sky-500 px-3.5 py-1.5 text-xs font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-40"
            >
              {isSubmitting ? 'Creating...' : 'Create Manual Draft'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
