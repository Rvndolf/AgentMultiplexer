import { create } from 'zustand';
import type {
  AgentRoleDefinition,
  ApproveWorkflowRequest,
  CreateManualDraftWorkflowRequest,
  GenerateDraftWorkflowRequest,
  NormalizedExecutionEvent,
  StartupRecoverySummary,
  WorkflowRecord,
  WorkflowRoutingPreview,
} from '@shared/types';
import { desktopClient } from '../services/desktopClient';

export const MAX_EVENTS_PER_TASK = 200;

interface OrchestrationState {
  workflowsByProject: Record<string, WorkflowRecord[]>;
  workflowsById: Record<string, WorkflowRecord>;
  roles: AgentRoleDefinition[];
  routingPreviewByWorkflowId: Record<string, WorkflowRoutingPreview>;
  executionEventsByTaskKey: Record<string, NormalizedExecutionEvent[]>;
  truncatedEventsByTaskKey: Record<string, number>;
  recoverySummary: StartupRecoverySummary | null;
  recoveryBannerDismissed: boolean;
  isLoadingWorkflows: boolean;
  isGeneratingDraft: boolean;
  busyWorkflowIds: Record<string, boolean>;
  error: string | null;

  clearError: () => void;
  dismissRecoveryBanner: () => void;
  initOrchestrationBridge: () => () => void;
  loadProjectWorkflows: (projectId: string) => Promise<void>;
  generateDraft: (request: GenerateDraftWorkflowRequest) => Promise<WorkflowRecord | null>;
  createManualDraft: (request: CreateManualDraftWorkflowRequest) => Promise<WorkflowRecord | null>;
  previewRouting: (projectId: string, workflowId: string) => Promise<WorkflowRoutingPreview | null>;
  approveWorkflow: (request: ApproveWorkflowRequest) => Promise<WorkflowRecord | null>;
  discardDraft: (projectId: string, workflowId: string) => Promise<boolean>;
  approveTask: (
    projectId: string,
    workflowId: string,
    taskId: string,
  ) => Promise<WorkflowRecord | null>;
  startWorkflow: (projectId: string, workflowId: string) => Promise<WorkflowRecord | null>;
  pauseWorkflow: (projectId: string, workflowId: string) => Promise<WorkflowRecord | null>;
  resumeWorkflow: (projectId: string, workflowId: string) => Promise<WorkflowRecord | null>;
  cancelWorkflow: (
    projectId: string,
    workflowId: string,
    reason?: string,
  ) => Promise<WorkflowRecord | null>;
  cancelTask: (
    projectId: string,
    workflowId: string,
    taskId: string,
    reason?: string,
  ) => Promise<WorkflowRecord | null>;
  retryTask: (
    projectId: string,
    workflowId: string,
    taskId: string,
    reason?: string,
  ) => Promise<WorkflowRecord | null>;
  resumeRevisionTask: (
    projectId: string,
    workflowId: string,
    taskId: string,
    revisionFeedback?: string,
  ) => Promise<WorkflowRecord | null>;
}

function isBridgeAvailable(): boolean {
  return typeof window !== 'undefined' && Boolean(window.agentMultiplexer?.orchestration);
}

function sortWorkflowsNewestFirst(workflows: WorkflowRecord[]): WorkflowRecord[] {
  return [...workflows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function upsertWorkflowState(
  state: OrchestrationState,
  workflow: WorkflowRecord,
): Partial<OrchestrationState> {
  const existingProjectList = state.workflowsByProject[workflow.projectId] ?? [];
  const filtered = existingProjectList.filter((item) => item.id !== workflow.id);
  const nextProjectList = sortWorkflowsNewestFirst([...filtered, workflow]);

  return {
    workflowsById: {
      ...state.workflowsById,
      [workflow.id]: workflow,
    },
    workflowsByProject: {
      ...state.workflowsByProject,
      [workflow.projectId]: nextProjectList,
    },
  };
}

function removeWorkflowState(
  state: OrchestrationState,
  projectId: string,
  workflowId: string,
): Partial<OrchestrationState> {
  const nextById = { ...state.workflowsById };
  delete nextById[workflowId];

  const nextPreview = { ...state.routingPreviewByWorkflowId };
  delete nextPreview[workflowId];

  const existingProjectList = state.workflowsByProject[projectId] ?? [];
  const nextProjectList = existingProjectList.filter((item) => item.id !== workflowId);

  return {
    workflowsById: nextById,
    routingPreviewByWorkflowId: nextPreview,
    workflowsByProject: {
      ...state.workflowsByProject,
      [projectId]: nextProjectList,
    },
  };
}

export const useOrchestrationStore = create<OrchestrationState>((set, get) => {
  const runWorkflowAction = async (
    workflowId: string,
    action: () => Promise<WorkflowRecord>,
    fallbackMessage: string,
  ): Promise<WorkflowRecord | null> => {
    if (!isBridgeAvailable()) {
      set({ error: 'Orchestration IPC bridge is unavailable.' });
      return null;
    }
    set((state) => ({
      error: null,
      busyWorkflowIds: { ...state.busyWorkflowIds, [workflowId]: true },
    }));
    try {
      const updated = await action();
      set((state) => {
        const nextBusy = { ...state.busyWorkflowIds };
        delete nextBusy[workflowId];
        return {
          ...upsertWorkflowState(state, updated),
          busyWorkflowIds: nextBusy,
        };
      });
      return updated;
    } catch (error) {
      set((state) => {
        const nextBusy = { ...state.busyWorkflowIds };
        delete nextBusy[workflowId];
        return {
          busyWorkflowIds: nextBusy,
          error: error instanceof Error ? error.message : fallbackMessage,
        };
      });
      return null;
    }
  };

  return {
    workflowsByProject: {},
    workflowsById: {},
    roles: [],
    routingPreviewByWorkflowId: {},
    executionEventsByTaskKey: {},
    truncatedEventsByTaskKey: {},
    recoverySummary: null,
    recoveryBannerDismissed: false,
    isLoadingWorkflows: false,
    isGeneratingDraft: false,
    busyWorkflowIds: {},
    error: null,

    clearError: () => set({ error: null }),
    dismissRecoveryBanner: () => set({ recoveryBannerDismissed: true }),

    initOrchestrationBridge: () => {
      if (!isBridgeAvailable()) {
        return () => {};
      }

      const unsubWorkflow = desktopClient.orchestration.onWorkflowUpdated((workflow) => {
        set((state) => upsertWorkflowState(state, workflow));
      });

      const unsubExecution = desktopClient.orchestration.onExecutionEvent((batch) => {
        const taskKey = `${batch.workflowId}::${batch.taskId}`;
        set((state) => {
          const existing = state.executionEventsByTaskKey[taskKey] ?? [];
          const combined = [...existing, ...batch.events];
          const overflow = Math.max(0, combined.length - MAX_EVENTS_PER_TASK);
          const bounded = overflow > 0 ? combined.slice(-MAX_EVENTS_PER_TASK) : combined;
          const prevTruncated = state.truncatedEventsByTaskKey[taskKey] ?? 0;

          return {
            executionEventsByTaskKey: {
              ...state.executionEventsByTaskKey,
              [taskKey]: bounded,
            },
            truncatedEventsByTaskKey: {
              ...state.truncatedEventsByTaskKey,
              [taskKey]: prevTruncated + batch.truncatedCount + overflow,
            },
          };
        });
      });

      const unsubRecovery = desktopClient.orchestration.onRecoverySummary((summary) => {
        set({
          recoverySummary: summary,
          recoveryBannerDismissed: false,
        });
      });

      void desktopClient.orchestration
        .listRoles()
        .then((roles) => {
          set({ roles });
        })
        .catch(() => {
          // Non-fatal in isolated renderer tests
        });

      void desktopClient.orchestration
        .getRecoverySummary()
        .then((summary) => {
          if (summary) {
            set({ recoverySummary: summary, recoveryBannerDismissed: false });
          }
        })
        .catch(() => {
          // Non-fatal in isolated renderer tests
        });

      return () => {
        unsubWorkflow();
        unsubExecution();
        unsubRecovery();
      };
    },

    loadProjectWorkflows: async (projectId) => {
      if (!isBridgeAvailable()) {
        set({ isLoadingWorkflows: false });
        return;
      }
      set({ isLoadingWorkflows: true, error: null });
      try {
        const list = await desktopClient.orchestration.listWorkflows(projectId);
        const sorted = sortWorkflowsNewestFirst(list);
        set((state) => {
          const nextById = { ...state.workflowsById };
          for (const wf of sorted) {
            nextById[wf.id] = wf;
          }
          return {
            workflowsById: nextById,
            workflowsByProject: {
              ...state.workflowsByProject,
              [projectId]: sorted,
            },
            isLoadingWorkflows: false,
          };
        });
      } catch (error) {
        set({
          isLoadingWorkflows: false,
          error: error instanceof Error ? error.message : 'Failed to load workflows.',
        });
      }
    },

    generateDraft: async (request) => {
      if (!isBridgeAvailable()) {
        set({ error: 'Orchestration IPC bridge is unavailable.' });
        return null;
      }
      set({ isGeneratingDraft: true, error: null });
      try {
        const draft = await desktopClient.orchestration.generateDraft(request);
        set((state) => ({
          ...upsertWorkflowState(state, draft),
          isGeneratingDraft: false,
        }));
        return draft;
      } catch (error) {
        set({
          isGeneratingDraft: false,
          error: error instanceof Error ? error.message : 'Failed to generate workflow plan.',
        });
        return null;
      }
    },

    createManualDraft: async (request) => {
      if (!isBridgeAvailable()) {
        set({ error: 'Orchestration IPC bridge is unavailable.' });
        return null;
      }
      set({ isGeneratingDraft: true, error: null });
      try {
        const draft = await desktopClient.orchestration.createManualDraft(request);
        set((state) => ({
          ...upsertWorkflowState(state, draft),
          isGeneratingDraft: false,
        }));
        return draft;
      } catch (error) {
        set({
          isGeneratingDraft: false,
          error: error instanceof Error ? error.message : 'Failed to create manual workflow.',
        });
        return null;
      }
    },

    previewRouting: async (projectId, workflowId) => {
      if (!isBridgeAvailable()) {
        set({ error: 'Orchestration IPC bridge is unavailable.' });
        return null;
      }
      set((state) => ({
        error: null,
        busyWorkflowIds: { ...state.busyWorkflowIds, [workflowId]: true },
      }));
      try {
        const preview = await desktopClient.orchestration.previewRouting({ projectId, workflowId });
        set((state) => {
          const nextBusy = { ...state.busyWorkflowIds };
          delete nextBusy[workflowId];
          return {
            routingPreviewByWorkflowId: {
              ...state.routingPreviewByWorkflowId,
              [workflowId]: preview,
            },
            busyWorkflowIds: nextBusy,
          };
        });
        return preview;
      } catch (error) {
        set((state) => {
          const nextBusy = { ...state.busyWorkflowIds };
          delete nextBusy[workflowId];
          return {
            busyWorkflowIds: nextBusy,
            error: error instanceof Error ? error.message : 'Failed to preview routing.',
          };
        });
        return null;
      }
    },

    approveWorkflow: (request) =>
      runWorkflowAction(
        request.workflowId,
        () => desktopClient.orchestration.approveWorkflow(request),
        'Failed to approve workflow.',
      ),

    discardDraft: async (projectId, workflowId) => {
      if (!isBridgeAvailable()) {
        set({ error: 'Orchestration IPC bridge is unavailable.' });
        return false;
      }
      set((state) => ({
        error: null,
        busyWorkflowIds: { ...state.busyWorkflowIds, [workflowId]: true },
      }));
      try {
        await desktopClient.orchestration.discardDraft({ projectId, workflowId });
        set((state) => {
          const nextBusy = { ...state.busyWorkflowIds };
          delete nextBusy[workflowId];
          return {
            ...removeWorkflowState(state, projectId, workflowId),
            busyWorkflowIds: nextBusy,
          };
        });
        return true;
      } catch (error) {
        set((state) => {
          const nextBusy = { ...state.busyWorkflowIds };
          delete nextBusy[workflowId];
          return {
            busyWorkflowIds: nextBusy,
            error: error instanceof Error ? error.message : 'Failed to discard draft.',
          };
        });
        return false;
      }
    },

    approveTask: (projectId, workflowId, taskId) =>
      runWorkflowAction(
        workflowId,
        () => desktopClient.orchestration.approveTask({ projectId, workflowId, taskId }),
        'Failed to approve task.',
      ),

    startWorkflow: (projectId, workflowId) =>
      runWorkflowAction(
        workflowId,
        () => desktopClient.orchestration.startWorkflow({ projectId, workflowId }),
        'Failed to start workflow.',
      ),

    pauseWorkflow: (projectId, workflowId) =>
      runWorkflowAction(
        workflowId,
        () => desktopClient.orchestration.pauseWorkflow({ projectId, workflowId }),
        'Failed to pause workflow.',
      ),

    resumeWorkflow: (projectId, workflowId) =>
      runWorkflowAction(
        workflowId,
        () => desktopClient.orchestration.resumeWorkflow({ projectId, workflowId }),
        'Failed to resume workflow.',
      ),

    cancelWorkflow: (projectId, workflowId, reason) =>
      runWorkflowAction(
        workflowId,
        () => desktopClient.orchestration.cancelWorkflow({ projectId, workflowId, reason }),
        'Failed to cancel workflow.',
      ),

    cancelTask: (projectId, workflowId, taskId, reason) =>
      runWorkflowAction(
        workflowId,
        () => desktopClient.orchestration.cancelTask({ projectId, workflowId, taskId, reason }),
        'Failed to cancel task.',
      ),

    retryTask: (projectId, workflowId, taskId, reason) =>
      runWorkflowAction(
        workflowId,
        () => desktopClient.orchestration.retryTask({ projectId, workflowId, taskId, reason }),
        'Failed to retry task.',
      ),

    resumeRevisionTask: (projectId, workflowId, taskId, revisionFeedback) =>
      runWorkflowAction(
        workflowId,
        () =>
          desktopClient.orchestration.resumeRevisionTask({
            projectId,
            workflowId,
            taskId,
            revisionFeedback,
          }),
        'Failed to resume task revision.',
      ),
  };
});
