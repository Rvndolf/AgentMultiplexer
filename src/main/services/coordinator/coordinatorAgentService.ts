import type {
  AgentReport,
  CoordinatorProviderId,
  GeneratedPlanTaskInput,
  OrchestratedTask,
  TaskEvaluationRecord,
  WorkflowExecutionSettings,
  WorkflowRecord,
} from '@shared/types';
import type { AgentEnvironmentManager } from '../agent/agentEnvironmentManager';
import type { ProviderRegistry } from '../agent/providerRegistry';
import { AppLogger } from '../logging/logger';
import {
  buildDraftWorkflowFromPlan,
  buildManualDraftWorkflow,
  evaluationPayloadSchema,
  validateGeneratedPlan,
} from '../orchestration/orchestrationSchemas';
import type { ProjectContextManager } from '../orchestration/projectContextManager';
import type { RoleRegistry } from '../orchestration/roleRegistry';
import type { PreferencesService } from '../persistence/preferencesService';
import type { ProjectWorkspaceService } from '../project/projectWorkspaceService';
import { CoordinatorError, type PlanningProviderSummary } from './coordinatorProvider';
import type { CoordinatorProviderRegistry } from './coordinatorProviderRegistry';

const DEFAULT_PLANNING_ROLES = [
  { id: 'researcher', name: 'Researcher', description: 'Inspect codebase and constraints', readOnly: true },
  { id: 'developer', name: 'Developer', description: 'Implement code changes', readOnly: false },
  { id: 'reviewer', name: 'Reviewer', description: 'Review changes and risks', readOnly: true },
  { id: 'tester', name: 'Tester', description: 'Write and verify tests', readOnly: false },
  { id: 'documentation', name: 'Documentation Writer', description: 'Update technical docs', readOnly: false },
  { id: 'debugger', name: 'Debugger', description: 'Diagnose and fix failures', readOnly: false },
];

function pickWorkflowExecutionDefaults(
  orchestration?: Partial<WorkflowExecutionSettings> & { autoResumeWorkflows?: boolean },
): Partial<WorkflowExecutionSettings> {
  if (!orchestration) {
    return {};
  }
  const { autoResumeWorkflows: _ignored, ...workflowSettings } = orchestration;
  return workflowSettings;
}

export interface CoordinatorAgentDependencies {
  coordinatorRegistry: CoordinatorProviderRegistry;
  projectWorkspaceService: ProjectWorkspaceService;
  projectContextManager: ProjectContextManager;
  agentEnvironmentManager: AgentEnvironmentManager;
  providerRegistry: ProviderRegistry;
  preferencesService: PreferencesService;
  roleRegistry?: RoleRegistry;
}

/**
 * Bridges OrchestratorService/planning requests to the configured CoordinatorProvider.
 * Never imports provider-specific SDKs and never executes tasks itself.
 */
export class CoordinatorAgentService {
  private readonly logger = new AppLogger('coordinator:agent');

  constructor(private readonly deps: CoordinatorAgentDependencies) {}

  async generateDraftWorkflowPlan(params: {
    projectId: string;
    objective: string;
    relevantPaths?: string[];
    coordinatorProviderId?: CoordinatorProviderId;
    modelId?: string;
    executionSettings?: Partial<WorkflowExecutionSettings>;
  }): Promise<WorkflowRecord> {
    const trimmedObjective = params.objective.trim();
    if (!trimmedObjective) {
      throw new Error('Workflow objective cannot be empty.');
    }

    const project = await this.deps.projectWorkspaceService.getProjectOrThrow(params.projectId);
    const prefs = await this.deps.preferencesService.get();
    const providerId =
      params.coordinatorProviderId ?? prefs.coordinator?.providerId ?? 'anthropic';
    const provider = this.deps.coordinatorRegistry.getOrThrow(providerId);

    const [projectContext, envSlots] = await Promise.all([
      this.deps.projectContextManager.buildContext(project, {
        objective: trimmedObjective,
        relevantPaths: params.relevantPaths,
      }),
      this.deps.agentEnvironmentManager.ensureProjectEnvironments(project),
    ]);

    const availableProviders: PlanningProviderSummary[] = envSlots.map((slot) => {
      const adapter = this.deps.providerRegistry.get(slot.providerId);
      const caps = adapter?.getCapabilities();
      return {
        providerId: slot.providerId,
        displayName: slot.displayName,
        defaultRoleLabel: slot.defaultRoleLabel,
        installed: slot.installState === 'installed',
        authState: slot.authState,
        launchEligible: slot.readiness?.launchEligible ?? false,
        capabilities: {
          supportsHeadlessJson: caps?.supportsHeadlessJson ?? false,
          supportsInteractivePty: caps?.supportsInteractivePty ?? false,
          supportsNativeResume: caps?.supportsNativeResume ?? false,
        },
      };
    });

    const availableRoles =
      this.deps.roleRegistry?.toPlanningRoleSummaries() ?? DEFAULT_PLANNING_ROLES;

    const result = await provider.generatePlan({
      objective: trimmedObjective,
      projectContext,
      availableProviders,
      availableRoles,
      modelId: params.modelId ?? prefs.coordinator?.modelId,
      timeoutMs: prefs.coordinator?.timeoutMs,
    });

    const validation = validateGeneratedPlan(result.payload);
    if (!validation.ok) {
      throw new CoordinatorError(
        'INVALID_MODEL_OUTPUT',
        `Generated workflow plan failed deterministic validation: ${validation.errors.join('; ')}`,
        { providerId: provider.id },
      );
    }

    const draft = buildDraftWorkflowFromPlan({
      projectId: project.id,
      objective: trimmedObjective,
      plan: validation.plan,
      mode: 'coordinator',
      coordinatorProviderId: provider.id,
      coordinatorModelId: result.usage.modelId,
      executionSettings: {
        ...pickWorkflowExecutionDefaults(prefs.orchestration),
        ...(params.executionSettings ?? {}),
      },
    });

    this.logger.info('Validated coordinator draft workflow plan', {
      workflowId: draft.id,
      projectId: project.id,
      providerId: provider.id,
      taskCount: draft.tasks.length,
    });

    return draft;
  }

  async createManualDraftWorkflow(params: {
    projectId: string;
    title: string;
    objective: string;
    summary?: string;
    tasks: GeneratedPlanTaskInput[];
    risks?: string[];
    executionSettings?: Partial<WorkflowExecutionSettings>;
  }): Promise<WorkflowRecord> {
    const project = await this.deps.projectWorkspaceService.getProjectOrThrow(params.projectId);
    const prefs = await this.deps.preferencesService.get();

    const draft = buildManualDraftWorkflow({
      projectId: project.id,
      title: params.title,
      objective: params.objective,
      summary: params.summary,
      tasks: params.tasks,
      risks: params.risks,
      executionSettings: {
        ...pickWorkflowExecutionDefaults(prefs.orchestration),
        ...(params.executionSettings ?? {}),
      },
    });

    this.logger.info('Created manual draft workflow', {
      workflowId: draft.id,
      projectId: project.id,
      taskCount: draft.tasks.length,
    });

    return draft;
  }

  async evaluateTaskReport(params: {
    objective: string;
    task: Pick<
      OrchestratedTask,
      'id' | 'title' | 'description' | 'roleId' | 'acceptanceCriteria' | 'writeAccessRequired'
    >;
    report: AgentReport;
    coordinatorProviderId?: CoordinatorProviderId;
    modelId?: string;
  }): Promise<TaskEvaluationRecord> {
    const prefs = await this.deps.preferencesService.get();
    const providerId =
      params.coordinatorProviderId ?? prefs.coordinator?.providerId ?? 'anthropic';
    const provider = this.deps.coordinatorRegistry.getOrThrow(providerId);

    const res = await provider.evaluateResult({
      objective: params.objective,
      task: params.task,
      report: params.report,
      modelId: params.modelId ?? prefs.coordinator?.modelId,
      timeoutMs: prefs.coordinator?.timeoutMs,
    });

    const parsed = evaluationPayloadSchema.safeParse(res.payload);
    if (!parsed.success) {
      throw new CoordinatorError(
        'INVALID_MODEL_OUTPUT',
        `Coordinator evaluation failed validation: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        { providerId: provider.id },
      );
    }

    return {
      taskId: params.task.id,
      verdict: parsed.data.verdict,
      summary: parsed.data.summary,
      criteriaResults: parsed.data.criteriaResults,
      revisionFeedback: parsed.data.revisionFeedback,
      evaluatedBy: provider.id,
      evaluatedAt: new Date().toISOString(),
    };
  }
}
