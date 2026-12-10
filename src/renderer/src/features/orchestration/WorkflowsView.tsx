import { useEffect, useState } from 'react';
import { ListPlus, RefreshCw, Workflow } from 'lucide-react';
import type { WorkflowRecord } from '@shared/types';
import { useOrchestrationStore } from '../../stores/useOrchestrationStore';
import { useProjectStore } from '../../stores/useProjectStore';
import { ManualWorkflowModal } from './ManualWorkflowModal';
import { StartupRecoveryBanner } from './StartupRecoveryBanner';
import { TaskDetailPanel } from './TaskDetailPanel';
import { WorkflowCard } from './WorkflowCard';

type WorkflowFilter = 'all' | 'active' | 'awaiting_approval' | 'completed' | 'failed';

interface WorkflowsViewProps {
  onOpenFileInWorkspace: (projectId: string, relativePath: string) => Promise<void> | void;
  onNavigateToSettings: () => void;
}

function matchesFilter(workflow: WorkflowRecord, filter: WorkflowFilter): boolean {
  switch (filter) {
    case 'active':
      return workflow.status === 'running' || workflow.status === 'paused';
    case 'awaiting_approval':
      return workflow.status === 'draft' || workflow.status === 'awaiting_approval';
    case 'completed':
      return workflow.status === 'completed';
    case 'failed':
      return workflow.status === 'failed' || workflow.status === 'cancelled';
    case 'all':
    default:
      return true;
  }
}

export function WorkflowsView({
  onOpenFileInWorkspace,
}: WorkflowsViewProps) {
  const { projects, activeProjectId } = useProjectStore();
  const {
    workflowsByProject,
    workflowsById,
    roles,
    routingPreviewByWorkflowId,
    executionEventsByTaskKey,
    truncatedEventsByTaskKey,
    recoverySummary,
    recoveryBannerDismissed,
    isLoadingWorkflows,
    isGeneratingDraft,
    busyWorkflowIds,
    error,
    clearError,
    dismissRecoveryBanner,
    loadProjectWorkflows,
    createManualDraft,
    previewRouting,
    approveWorkflow,
    discardDraft,
    approveTask,
    startWorkflow,
    pauseWorkflow,
    resumeWorkflow,
    cancelWorkflow,
    cancelTask,
    retryTask,
    resumeRevisionTask,
  } = useOrchestrationStore();

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => activeProjectId ?? projects[0]?.id ?? '',
  );
  const [filter, setFilter] = useState<WorkflowFilter>('all');
  const [selectedTask, setSelectedTask] = useState<{
    workflowId: string;
    taskId: string;
  } | null>(null);
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);

  useEffect(() => {
    if (!selectedProjectId && (activeProjectId || projects[0]?.id)) {
      setSelectedProjectId(activeProjectId ?? projects[0]!.id);
    }
  }, [activeProjectId, projects, selectedProjectId]);

  useEffect(() => {
    setSelectedTask(null);
    if (selectedProjectId) {
      void loadProjectWorkflows(selectedProjectId);
    }
  }, [selectedProjectId, loadProjectWorkflows]);

  const selectedProject = projects.find((p) => p.id === selectedProjectId) ?? null;
  const projectWorkflows = selectedProjectId ? (workflowsByProject[selectedProjectId] ?? []) : [];
  const filteredWorkflows = projectWorkflows.filter((wf) => matchesFilter(wf, filter));

  const inspectedWorkflow = selectedTask ? (workflowsById[selectedTask.workflowId] ?? null) : null;
  const inspectedTask =
    inspectedWorkflow && selectedTask
      ? (inspectedWorkflow.tasks.find((t) => t.id === selectedTask.taskId) ?? null)
      : null;

  return (
    <div className="mx-auto flex h-full min-h-0 max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-[#11141b] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Workflow className="h-4 w-4 text-sky-400" />
          <h2 className="text-sm font-semibold text-zinc-100">Workflows & Tasks</h2>

          {projects.length > 0 && (
            <select
              aria-label="Workflow project filter"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="rounded border border-white/[0.09] bg-[#0b0d10] px-2.5 py-1 text-xs text-zinc-200 focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded border border-white/[0.07] bg-[#0b0d10] p-0.5 text-[11px]">
            {(
              [
                ['all', 'All'],
                ['active', 'Active'],
                ['awaiting_approval', 'Approval'],
                ['completed', 'Completed'],
                ['failed', 'Failed/Cancelled'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded px-2 py-0.5 ${
                  filter === key
                    ? 'bg-sky-500/20 text-sky-200'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {selectedProject && (
            <>
              <button
                type="button"
                onClick={() => void loadProjectWorkflows(selectedProject.id)}
                disabled={isLoadingWorkflows}
                className="inline-flex items-center gap-1 rounded border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingWorkflows ? 'animate-spin' : ''}`}
                />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => setIsManualModalOpen(true)}
                className="inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-xs font-medium text-zinc-950 hover:bg-sky-400"
              >
                <ListPlus className="h-3.5 w-3.5" />
                Manual Workflow
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={clearError}
            className="rounded px-2 py-0.5 text-[11px] hover:bg-rose-500/20"
          >
            Dismiss
          </button>
        </div>
      )}

      <StartupRecoveryBanner
        summary={recoverySummary}
        dismissed={recoveryBannerDismissed}
        projectIdFilter={selectedProjectId || null}
        onResumeWorkflow={async (pid, wfId) => {
          await resumeWorkflow(pid, wfId);
        }}
        onDismiss={dismissRecoveryBanner}
      />

      {!selectedProject ? (
        <div className="rounded-lg border border-white/[0.07] bg-[#11141b] p-6 text-center text-xs text-zinc-400">
          Open a project in Workspace to create and monitor workflows.
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
          <div
            className={`min-h-0 space-y-3 overflow-y-auto ${
              inspectedTask ? 'lg:col-span-7' : 'lg:col-span-12'
            }`}
          >
            {filteredWorkflows.length === 0 ? (
              <div className="rounded-lg border border-white/[0.07] bg-[#11141b] p-6 text-center text-xs text-zinc-400">
                No workflows match the selected filter for {selectedProject.name}.
              </div>
            ) : (
              filteredWorkflows.map((wf) => (
                <WorkflowCard
                  key={wf.id}
                  workflow={wf}
                  routingPreview={routingPreviewByWorkflowId[wf.id] ?? null}
                  isBusy={Boolean(busyWorkflowIds[wf.id])}
                  onPreviewRouting={async () => {
                    await previewRouting(wf.projectId, wf.id);
                  }}
                  onApproveWorkflow={async (choice) => {
                    await approveWorkflow({
                      projectId: wf.projectId,
                      workflowId: wf.id,
                      allowWriteActions: choice.allowWriteActions,
                      approveWriteTaskIds: choice.approveWriteTaskIds,
                    });
                  }}
                  onApproveAndStart={async (choice) => {
                    const approved = await approveWorkflow({
                      projectId: wf.projectId,
                      workflowId: wf.id,
                      allowWriteActions: choice.allowWriteActions,
                      approveWriteTaskIds: choice.approveWriteTaskIds,
                    });
                    if (approved) {
                      await startWorkflow(wf.projectId, wf.id);
                    }
                  }}
                  onStartWorkflow={async () => {
                    await startWorkflow(wf.projectId, wf.id);
                  }}
                  onDiscardDraft={async () => {
                    if (selectedTask?.workflowId === wf.id) {
                      setSelectedTask(null);
                    }
                    await discardDraft(wf.projectId, wf.id);
                  }}
                  onPauseWorkflow={async () => {
                    await pauseWorkflow(wf.projectId, wf.id);
                  }}
                  onResumeWorkflow={async () => {
                    await resumeWorkflow(wf.projectId, wf.id);
                  }}
                  onCancelWorkflow={async () => {
                    await cancelWorkflow(wf.projectId, wf.id);
                  }}
                  onApproveTask={async (taskId) => {
                    await approveTask(wf.projectId, wf.id, taskId);
                  }}
                  onInspectTask={(taskId) => setSelectedTask({ workflowId: wf.id, taskId })}
                  onOpenFile={(relPath) => void onOpenFileInWorkspace(wf.projectId, relPath)}
                />
              ))
            )}
          </div>

          {inspectedWorkflow && inspectedTask && (
            <div className="min-h-0 lg:col-span-5">
              <TaskDetailPanel
                workflow={inspectedWorkflow}
                task={inspectedTask}
                executionEvents={
                  executionEventsByTaskKey[`${inspectedWorkflow.id}::${inspectedTask.id}`] ?? []
                }
                truncatedEventsCount={
                  truncatedEventsByTaskKey[`${inspectedWorkflow.id}::${inspectedTask.id}`] ?? 0
                }
                isBusy={Boolean(busyWorkflowIds[inspectedWorkflow.id])}
                onClose={() => setSelectedTask(null)}
                onApproveTask={async (tid) => {
                  await approveTask(inspectedWorkflow.projectId, inspectedWorkflow.id, tid);
                }}
                onCancelTask={async (tid) => {
                  await cancelTask(inspectedWorkflow.projectId, inspectedWorkflow.id, tid);
                }}
                onRetryTask={async (tid) => {
                  await retryTask(inspectedWorkflow.projectId, inspectedWorkflow.id, tid);
                }}
                onResumeRevisionTask={async (tid, feedback) => {
                  await resumeRevisionTask(
                    inspectedWorkflow.projectId,
                    inspectedWorkflow.id,
                    tid,
                    feedback,
                  );
                }}
                onOpenFile={(relPath) =>
                  void onOpenFileInWorkspace(inspectedWorkflow.projectId, relPath)
                }
              />
            </div>
          )}
        </div>
      )}

      {selectedProject && (
        <ManualWorkflowModal
          isOpen={isManualModalOpen}
          projectName={selectedProject.name}
          roles={roles}
          isSubmitting={isGeneratingDraft}
          onClose={() => setIsManualModalOpen(false)}
          onSubmit={async (payload) => {
            const draft = await createManualDraft({
              projectId: selectedProject.id,
              title: payload.title,
              objective: payload.objective,
              summary: payload.summary,
              tasks: payload.tasks,
            });
            return Boolean(draft);
          }}
        />
      )}
    </div>
  );
}
