import { FolderGit2, FolderOpen, GitBranch, Plus, Terminal, Trash2 } from 'lucide-react';
import { useProjectStore } from '../../stores/useProjectStore';

interface ProjectsManagerViewProps {
  onBrowseDirectory: (defaultPath?: string) => Promise<string | null>;
  onOpenInWorkspace: (projectId: string) => Promise<void>;
  onLaunchProjectTerminal: (projectId: string, rootPath: string) => Promise<void>;
}

export function ProjectsManagerView({
  onBrowseDirectory,
  onOpenInWorkspace,
  onLaunchProjectTerminal,
}: ProjectsManagerViewProps) {
  const { projects, activeProjectId, addProjectPath, removeProject } = useProjectStore();

  const handleAddProject = async () => {
    const selected = await onBrowseDirectory();
    if (selected) {
      await addProjectPath(selected);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-[#11141b] p-4">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Registered Projects</h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Manage local project directories and launch scoped terminals. Git worktree isolation
            arrives in Phase 5.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleAddProject()}
          className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-medium text-zinc-950 hover:bg-sky-400"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Project
        </button>
      </div>

      {projects.length === 0 ? (
        <div className="rounded-lg border border-white/[0.07] bg-[#11141b] p-8 text-center text-xs text-zinc-500">
          No local projects registered yet. Click <span className="text-zinc-300">Add Project</span>{' '}
          to open a directory.
        </div>
      ) : (
        <div className="space-y-2.5">
          {projects.map((project) => {
            const isActive = project.id === activeProjectId;
            return (
              <div
                key={project.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-[#11141b] p-4 ${
                  isActive ? 'border-sky-500/40' : 'border-white/[0.07]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <FolderGit2 className="h-4 w-4 text-sky-400" />
                    <span className="text-sm font-medium text-zinc-100">{project.name}</span>
                    {isActive && (
                      <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                        Active
                      </span>
                    )}
                    {project.gitStatus?.isGitRepo && (
                      <span className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                        <GitBranch className="h-3 w-3 text-zinc-400" />
                        {project.gitStatus.branch ?? 'HEAD'}
                        {project.gitStatus.isDirty ? ' *' : ''}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 truncate font-mono text-xs text-zinc-500">
                    {project.rootPath}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void onOpenInWorkspace(project.id)}
                    className="inline-flex items-center gap-1.5 rounded border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/[0.08]"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-sky-400" />
                    Open Workspace
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onLaunchProjectTerminal(project.id, project.rootPath)
                    }
                    className="inline-flex items-center gap-1.5 rounded border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/[0.08]"
                  >
                    <Terminal className="h-3.5 w-3.5 text-zinc-400" />
                    Terminal
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${project.name}`}
                    onClick={() => void removeProject(project.id)}
                    className="rounded border border-white/[0.08] p-1.5 text-zinc-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
