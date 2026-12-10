import type { StartupRecoverySummary } from '@shared/types';
import type { AgentActivityService } from '../services/activity/agentActivityService';
import type { AccountManager } from '../services/agent/accountManager';
import type { AgentEnvironmentManager } from '../services/agent/agentEnvironmentManager';
import type { ProviderRegistry } from '../services/agent/providerRegistry';
import { AnthropicCoordinator } from '../services/coordinator/anthropicCoordinator';
import { CoordinatorAgentService } from '../services/coordinator/coordinatorAgentService';
import type { CoordinatorProvider } from '../services/coordinator/coordinatorProvider';
import { CoordinatorProviderRegistry } from '../services/coordinator/coordinatorProviderRegistry';
import { CoordinatorUsageService } from '../services/coordinator/coordinatorUsageService';
import { AppLogger, scrubSensitiveStrings } from '../services/logging/logger';
import {
  ExecutionManager,
  type ExecutionProcessLifecycleOps,
  type HeadlessSpawnFn,
} from '../services/orchestration/executionManager';
import { OrchestrationEventBridge } from '../services/orchestration/orchestrationEventBridge';
import { OrchestratorService } from '../services/orchestration/orchestratorService';
import { ProjectContextManager } from '../services/orchestration/projectContextManager';
import { RecoveryService } from '../services/orchestration/recoveryService';
import { ResultEvaluator } from '../services/orchestration/resultEvaluator';
import { RoleRegistry } from '../services/orchestration/roleRegistry';
import { TaskRouter } from '../services/orchestration/taskRouter';
import { WorkflowManager } from '../services/orchestration/workflowManager';
import type { PreferencesService } from '../services/persistence/preferencesService';
import type { ProjectFileService } from '../services/project/projectFileService';
import type { ProjectGitService } from '../services/project/projectGitService';
import type { ProjectWorkspaceService } from '../services/project/projectWorkspaceService';
import { CredentialVaultService } from '../services/security/credentialVaultService';

const DEFAULT_EXECUTION_GRACE_MS = 1500;

export interface OrchestrationRuntimeDependencies {
  storageDir: string;
  preferencesService: PreferencesService;
  accountManager: AccountManager;
  providerRegistry: ProviderRegistry;
  agentEnvironmentManager: AgentEnvironmentManager;
  projectWorkspaceService: ProjectWorkspaceService;
  projectFileService: ProjectFileService;
  projectGitService: ProjectGitService;
  agentActivityService?: AgentActivityService;
  // Optional overrides for deterministic testing without hidden globals.
  credentialVault?: CredentialVaultService;
  usageService?: CoordinatorUsageService;
  coordinatorProviders?: CoordinatorProvider[];
  spawnProcess?: HeadlessSpawnFn;
  processOps?: ExecutionProcessLifecycleOps;
  gracePeriodMs?: number;
  workflowThrottleMs?: number;
  executionBatchMs?: number;
}

export interface OrchestrationInitializeResult {
  recoverySummary: StartupRecoverySummary;
  recoveryError: string | null;
}

export interface OrchestrationRuntime {
  readonly credentialVault: CredentialVaultService;
  readonly usageService: CoordinatorUsageService;
  readonly coordinatorRegistry: CoordinatorProviderRegistry;
  readonly coordinatorAgentService: CoordinatorAgentService;
  readonly projectContextManager: ProjectContextManager;
  readonly roleRegistry: RoleRegistry;
  readonly workflowManager: WorkflowManager;
  readonly taskRouter: TaskRouter;
  readonly executionManager: ExecutionManager;
  readonly resultEvaluator: ResultEvaluator;
  readonly orchestratorService: OrchestratorService;
  readonly recoveryService: RecoveryService;
  readonly eventBridge: OrchestrationEventBridge;
  initialize(): Promise<OrchestrationInitializeResult>;
  disposeAsync(graceMs?: number): Promise<void>;
}

/**
 * Single main-process composition root for Phase 4 coordinator, execution,
 * evaluation, orchestration, and startup recovery services.
 */
export function createOrchestrationRuntime(
  deps: OrchestrationRuntimeDependencies,
): OrchestrationRuntime {
  const logger = new AppLogger('orchestration:bootstrap');

  const credentialVault =
    deps.credentialVault ?? CredentialVaultService.createFromDirectory(deps.storageDir);
  const usageService =
    deps.usageService ?? CoordinatorUsageService.createFromDirectory(deps.storageDir);
  const roleRegistry = RoleRegistry.createFromDirectory(deps.storageDir);

  const eventBridge = new OrchestrationEventBridge({
    agentActivityService: deps.agentActivityService,
    ...(deps.workflowThrottleMs !== undefined
      ? { workflowThrottleMs: deps.workflowThrottleMs }
      : {}),
    ...(deps.executionBatchMs !== undefined ? { executionBatchMs: deps.executionBatchMs } : {}),
  });

  const workflowManager = new WorkflowManager({
    storageDir: deps.storageDir,
    roleRegistry,
    onWorkflowUpdated: eventBridge.handleWorkflowUpdated,
  });

  const coordinatorProviders: CoordinatorProvider[] =
    deps.coordinatorProviders ?? [
      new AnthropicCoordinator({
        credentialVault,
        preferencesService: deps.preferencesService,
        usageService,
      }),
    ];
  const coordinatorRegistry = new CoordinatorProviderRegistry(coordinatorProviders);

  const projectContextManager = new ProjectContextManager(
    deps.projectFileService,
    deps.projectGitService,
  );

  const coordinatorAgentService = new CoordinatorAgentService({
    coordinatorRegistry,
    projectWorkspaceService: deps.projectWorkspaceService,
    projectContextManager,
    agentEnvironmentManager: deps.agentEnvironmentManager,
    providerRegistry: deps.providerRegistry,
    preferencesService: deps.preferencesService,
    roleRegistry,
  });

  const taskRouter = new TaskRouter();

  const executionManager = new ExecutionManager({
    providerRegistry: deps.providerRegistry,
    accountManager: deps.accountManager,
    workflowManager,
    preferencesService: deps.preferencesService,
    onEvent: eventBridge.handleExecutionEvent,
    ...(deps.spawnProcess ? { spawnProcess: deps.spawnProcess } : {}),
    ...(deps.processOps ? { processOps: deps.processOps } : {}),
    ...(deps.gracePeriodMs !== undefined ? { gracePeriodMs: deps.gracePeriodMs } : {}),
  });

  const resultEvaluator = new ResultEvaluator({
    coordinatorAgentService,
  });

  const orchestratorService = new OrchestratorService({
    workflowManager,
    roleRegistry,
    taskRouter,
    projectWorkspaceService: deps.projectWorkspaceService,
    agentEnvironmentManager: deps.agentEnvironmentManager,
    providerRegistry: deps.providerRegistry,
    accountManager: deps.accountManager,
    dispatcher: executionManager,
    evaluator: resultEvaluator,
    onWorkflowSettled: eventBridge.handleWorkflowSettled,
  });

  const recoveryService = new RecoveryService({
    workflowManager,
    orchestratorService,
  });

  let initializePromise: Promise<OrchestrationInitializeResult> | null = null;
  let disposePromise: Promise<void> | null = null;

  const initialize = async (): Promise<OrchestrationInitializeResult> => {
    if (initializePromise) {
      return initializePromise;
    }

    initializePromise = (async () => {
      await roleRegistry.load();
      const prefs = await deps.preferencesService.get();
      const autoResumeWorkflows = prefs.orchestration?.autoResumeWorkflows ?? false;

      try {
        const recoverySummary = await recoveryService.reconcileOnStartup({
          autoResumeWorkflows,
        });
        eventBridge.publishRecoverySummary(recoverySummary);
        logger.info('Orchestration runtime initialized', {
          scannedWorkflows: recoverySummary.scannedWorkflows,
          reconciledWorkflows: recoverySummary.reconciledWorkflows,
          resumedWorkflows: recoverySummary.resumedWorkflowIds.length,
          skippedFiles: recoverySummary.skippedCorruptFiles?.length ?? 0,
          autoResumeWorkflows,
        });
        return { recoverySummary, recoveryError: null };
      } catch (error) {
        const safeMessage = scrubSensitiveStrings(
          error instanceof Error ? error.message : String(error),
        );
        logger.warn('Startup workflow recovery failed; continuing application startup safely', {
          error: safeMessage,
        });
        const fallbackSummary: StartupRecoverySummary = {
          scannedWorkflows: 0,
          reconciledWorkflows: 0,
          resumedWorkflowIds: [],
          reports: [],
          warnings: [`Startup workflow recovery failed: ${safeMessage}`],
        };
        eventBridge.publishRecoverySummary(fallbackSummary);
        return { recoverySummary: fallbackSummary, recoveryError: safeMessage };
      }
    })();

    return initializePromise;
  };

  const disposeAsync = async (
    graceMs = deps.gracePeriodMs ?? DEFAULT_EXECUTION_GRACE_MS,
  ): Promise<void> => {
    if (disposePromise) {
      return disposePromise;
    }

    disposePromise = (async () => {
      orchestratorService.beginShutdown();
      try {
        await executionManager.disposeAllAsync(graceMs);
      } catch (error) {
        logger.warn('ExecutionManager disposal reported an error during shutdown', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
      orchestratorService.disposeAll();
      eventBridge.dispose();
      credentialVault.dispose();
    })();

    return disposePromise;
  };

  return {
    credentialVault,
    usageService,
    coordinatorRegistry,
    coordinatorAgentService,
    projectContextManager,
    roleRegistry,
    workflowManager,
    taskRouter,
    executionManager,
    resultEvaluator,
    orchestratorService,
    recoveryService,
    eventBridge,
    initialize,
    disposeAsync,
  };
}
