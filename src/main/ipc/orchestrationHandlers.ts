import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type { WorkflowRecord } from '@shared/types';
import type { ChatSessionService } from '../services/chat/chatSessionService';
import type { CoordinatorAgentService } from '../services/coordinator/coordinatorAgentService';
import type { OrchestrationEventBridge } from '../services/orchestration/orchestrationEventBridge';
import {
  generatedPlanTaskSchema,
  workflowExecutionSettingsSchema,
} from '../services/orchestration/orchestrationSchemas';
import type { OrchestratorService } from '../services/orchestration/orchestratorService';
import type { RoleRegistry } from '../services/orchestration/roleRegistry';
import type { WorkflowManager } from '../services/orchestration/workflowManager';
import type { ProjectWorkspaceService } from '../services/project/projectWorkspaceService';
import { runValidatedIpc } from './validation';

const partialExecutionSettingsSchema = workflowExecutionSettingsSchema.partial().strict();

export const orchestrationProjectScopeSchema = z
  .object({
    projectId: z.string().uuid(),
  })
  .strict();

export const workflowScopeSchema = z
  .object({
    projectId: z.string().uuid(),
    workflowId: z.string().uuid(),
  })
  .strict();

export const workflowActionReasonSchema = z
  .object({
    projectId: z.string().uuid(),
    workflowId: z.string().uuid(),
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export const taskScopeSchema = z
  .object({
    projectId: z.string().uuid(),
    workflowId: z.string().uuid(),
    taskId: z.string().trim().min(1).max(64),
  })
  .strict();

export const cancelTaskSchema = z
  .object({
    projectId: z.string().uuid(),
    workflowId: z.string().uuid(),
    taskId: z.string().trim().min(1).max(64),
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export const retryTaskSchema = z
  .object({
    projectId: z.string().uuid(),
    workflowId: z.string().uuid(),
    taskId: z.string().trim().min(1).max(64),
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export const resumeRevisionTaskSchema = z
  .object({
    projectId: z.string().uuid(),
    workflowId: z.string().uuid(),
    taskId: z.string().trim().min(1).max(64),
    revisionFeedback: z.string().trim().min(1).max(4000).optional(),
  })
  .strict();

export const generateDraftWorkflowSchema = z
  .object({
    projectId: z.string().uuid(),
    objective: z.string().trim().min(1).max(8000),
    relevantPaths: z.array(z.string().trim().min(1).max(512)).max(30).optional(),
    coordinatorProviderId: z.string().trim().min(1).max(64).optional(),
    modelId: z.string().trim().min(1).max(128).optional(),
    executionSettings: partialExecutionSettingsSchema.optional(),
    recordInChat: z.boolean().optional(),
  })
  .strict();

export const createManualDraftWorkflowSchema = z
  .object({
    projectId: z.string().uuid(),
    title: z.string().trim().min(1).max(160),
    objective: z.string().trim().min(1).max(8000),
    summary: z.string().trim().max(4000).optional(),
    tasks: z.array(generatedPlanTaskSchema).min(1).max(50),
    risks: z.array(z.string().trim().min(1).max(1000)).max(20).optional(),
    executionSettings: partialExecutionSettingsSchema.optional(),
    recordInChat: z.boolean().optional(),
  })
  .strict();

export const approveWorkflowSchema = z
  .object({
    projectId: z.string().uuid(),
    workflowId: z.string().uuid(),
    allowWriteActions: z.boolean().optional(),
    approveAllWriteTasks: z.boolean().optional(),
    approveWriteTaskIds: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
    approvedBy: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export interface OrchestrationHandlersDependencies {
  projectWorkspaceService: ProjectWorkspaceService;
  roleRegistry: RoleRegistry;
  workflowManager: WorkflowManager;
  coordinatorAgentService: CoordinatorAgentService;
  orchestratorService: OrchestratorService;
  eventBridge: OrchestrationEventBridge;
  chatSessionService: ChatSessionService;
}

async function assertWorkflowOwnership(
  workflowManager: WorkflowManager,
  projectId: string,
  workflowId: string,
): Promise<WorkflowRecord> {
  const workflow = await workflowManager.get(projectId, workflowId);
  if (!workflow || workflow.projectId !== projectId) {
    throw new Error(`Workflow "${workflowId}" was not found for project "${projectId}".`);
  }
  return workflow;
}

export function registerOrchestrationHandlers(deps: OrchestrationHandlersDependencies): void {
  const {
    projectWorkspaceService,
    roleRegistry,
    workflowManager,
    coordinatorAgentService,
    orchestratorService,
    eventBridge,
    chatSessionService,
  } = deps;

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_LIST_ROLES, async () => {
    return runValidatedIpc(z.undefined(), undefined, () => roleRegistry.list());
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_GET_RECOVERY_SUMMARY, async () => {
    return runValidatedIpc(z.undefined(), undefined, () => eventBridge.getLastRecoverySummary());
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_LIST_WORKFLOWS, async (_event, rawProjectId: unknown) => {
    return runValidatedIpc(
      orchestrationProjectScopeSchema,
      { projectId: rawProjectId },
      async ({ projectId }) => {
        await projectWorkspaceService.getProjectOrThrow(projectId);
        return workflowManager.listByProject(projectId);
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_GET_WORKFLOW, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(workflowScopeSchema, rawPayload, async ({ projectId, workflowId }) => {
      return assertWorkflowOwnership(workflowManager, projectId, workflowId);
    });
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_GENERATE_DRAFT, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(generateDraftWorkflowSchema, rawPayload, async (input) => {
      const draft = await coordinatorAgentService.generateDraftWorkflowPlan({
        projectId: input.projectId,
        objective: input.objective,
        relevantPaths: input.relevantPaths,
        coordinatorProviderId: input.coordinatorProviderId,
        modelId: input.modelId,
        executionSettings: input.executionSettings,
      });
      const persisted = await workflowManager.persistDraftWorkflow(draft);
      if (input.recordInChat) {
        await chatSessionService.appendWorkflowReference({
          projectId: input.projectId,
          userPrompt: input.objective,
          workflow: persisted,
        });
      }
      return persisted;
    });
  });

  ipcMain.handle(
    IPC_CHANNELS.ORCHESTRATION_CREATE_MANUAL_DRAFT,
    async (_event, rawPayload: unknown) => {
      return runValidatedIpc(createManualDraftWorkflowSchema, rawPayload, async (input) => {
        const draft = await coordinatorAgentService.createManualDraftWorkflow({
          projectId: input.projectId,
          title: input.title,
          objective: input.objective,
          summary: input.summary,
          tasks: input.tasks,
          risks: input.risks,
          executionSettings: input.executionSettings,
        });
        const persisted = await workflowManager.persistDraftWorkflow(draft);
        if (input.recordInChat) {
          await chatSessionService.appendWorkflowReference({
            projectId: input.projectId,
            userPrompt: input.objective,
            workflow: persisted,
          });
        }
        return persisted;
      });
    },
  );

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_PREVIEW_ROUTING, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(workflowScopeSchema, rawPayload, async ({ projectId, workflowId }) => {
      await assertWorkflowOwnership(workflowManager, projectId, workflowId);
      return orchestratorService.previewWorkflowRouting(projectId, workflowId);
    });
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_APPROVE_WORKFLOW, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(approveWorkflowSchema, rawPayload, async (input) => {
      await assertWorkflowOwnership(workflowManager, input.projectId, input.workflowId);
      return workflowManager.approveWorkflow(input.workflowId, {
        allowWriteActions: input.allowWriteActions,
        approveAllWriteTasks: input.approveAllWriteTasks,
        approveWriteTaskIds: input.approveWriteTaskIds,
        approvedBy: input.approvedBy,
      });
    });
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_DISCARD_DRAFT, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(workflowScopeSchema, rawPayload, async ({ projectId, workflowId }) => {
      await assertWorkflowOwnership(workflowManager, projectId, workflowId);
      await workflowManager.discardDraftWorkflow(projectId, workflowId);
    });
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_APPROVE_TASK, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(taskScopeSchema, rawPayload, async ({ projectId, workflowId, taskId }) => {
      await assertWorkflowOwnership(workflowManager, projectId, workflowId);
      return orchestratorService.approveAndContinueTask(workflowId, taskId);
    });
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_START_WORKFLOW, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(workflowScopeSchema, rawPayload, async ({ projectId, workflowId }) => {
      await assertWorkflowOwnership(workflowManager, projectId, workflowId);
      return orchestratorService.startWorkflow(workflowId);
    });
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_PAUSE_WORKFLOW, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(workflowScopeSchema, rawPayload, async ({ projectId, workflowId }) => {
      await assertWorkflowOwnership(workflowManager, projectId, workflowId);
      return orchestratorService.pauseWorkflow(workflowId);
    });
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_RESUME_WORKFLOW, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(workflowScopeSchema, rawPayload, async ({ projectId, workflowId }) => {
      await assertWorkflowOwnership(workflowManager, projectId, workflowId);
      return orchestratorService.resumeWorkflow(workflowId);
    });
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_CANCEL_WORKFLOW, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(
      workflowActionReasonSchema,
      rawPayload,
      async ({ projectId, workflowId, reason }) => {
        await assertWorkflowOwnership(workflowManager, projectId, workflowId);
        return orchestratorService.cancelWorkflow(workflowId, reason);
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_CANCEL_TASK, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(
      cancelTaskSchema,
      rawPayload,
      async ({ projectId, workflowId, taskId, reason }) => {
        await assertWorkflowOwnership(workflowManager, projectId, workflowId);
        return orchestratorService.cancelTask(workflowId, taskId, reason);
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.ORCHESTRATION_RETRY_TASK, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(
      retryTaskSchema,
      rawPayload,
      async ({ projectId, workflowId, taskId, reason }) => {
        await assertWorkflowOwnership(workflowManager, projectId, workflowId);
        return orchestratorService.retryTask(
          workflowId,
          taskId,
          reason ?? 'Retried by user.',
        );
      },
    );
  });

  ipcMain.handle(
    IPC_CHANNELS.ORCHESTRATION_RESUME_REVISION_TASK,
    async (_event, rawPayload: unknown) => {
      return runValidatedIpc(
        resumeRevisionTaskSchema,
        rawPayload,
        async ({ projectId, workflowId, taskId, revisionFeedback }) => {
          await assertWorkflowOwnership(workflowManager, projectId, workflowId);
          return orchestratorService.resumeRevisionTask(workflowId, taskId, revisionFeedback);
        },
      );
    },
  );
}
