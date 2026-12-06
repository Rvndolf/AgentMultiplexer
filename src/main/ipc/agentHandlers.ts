import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type { AccountManager } from '../services/agent/accountManager';
import type { ConversationManager } from '../services/agent/conversationManager';
import type { ProviderRegistry } from '../services/agent/providerRegistry';
import type { PreferencesService } from '../services/persistence/preferencesService';
import type { ProjectWorkspaceService } from '../services/project/projectWorkspaceService';
import type { TerminalManager } from '../services/terminal/terminalManager';
import { runValidatedIpc } from './validation';

export const optionalProviderSchema = z
  .object({
    providerId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const launchProviderTerminalSchema = z
  .object({
    providerId: z.string().trim().min(1).max(64),
    accountProfileId: z.string().uuid().nullable().optional(),
    projectId: z.string().uuid().nullable().optional(),
    workingDirectory: z.string().trim().min(1).max(1024).optional(),
    title: z.string().trim().min(1).max(80).optional(),
    initialPrompt: z.string().max(16384).optional(),
    resumeNativeConversationId: z.string().trim().min(1).max(256).optional(),
  })
  .strict();

export const createAccountSchema = z
  .object({
    providerId: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(80),
    identifierHint: z.string().trim().max(128).nullable().optional(),
    authMode: z
      .enum(['cli-managed', 'cli-profile-dir', 'env-var-ref', 'os-keychain-ref'])
      .optional(),
    profilePath: z.string().trim().max(1024).nullable().optional(),
    envVarKeyRef: z.string().trim().max(128).nullable().optional(),
  })
  .strict();

export const updateAccountSchema = z
  .object({
    id: z.string().uuid(),
    label: z.string().trim().min(1).max(80).optional(),
    identifierHint: z.string().trim().max(128).nullable().optional(),
    profilePath: z.string().trim().max(1024).nullable().optional(),
    envVarKeyRef: z.string().trim().max(128).nullable().optional(),
  })
  .strict();

export const accountIdSchema = z
  .object({
    accountId: z.string().uuid(),
  })
  .strict();

export const discoverConversationsSchema = z
  .object({
    providerId: z.string().trim().min(1).max(64),
    workingDirectory: z.string().trim().min(1).max(1024).optional(),
    accountProfileId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const resumeConversationSchema = z
  .object({
    conversationRecordId: z.string().uuid().optional(),
    providerId: z.string().trim().min(1).max(64),
    nativeConversationId: z.string().trim().min(1).max(256),
    accountProfileId: z.string().uuid().nullable().optional(),
    workingDirectory: z.string().trim().min(1).max(1024),
    projectId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export interface AgentIpcDependencies {
  preferencesService: PreferencesService;
  providerRegistry: ProviderRegistry;
  accountManager: AccountManager;
  conversationManager: ConversationManager;
  projectWorkspaceService: ProjectWorkspaceService;
  terminalManager: TerminalManager;
}

export function registerAgentHandlers(deps: AgentIpcDependencies): void {
  const {
    preferencesService,
    providerRegistry,
    accountManager,
    conversationManager,
    projectWorkspaceService,
    terminalManager,
  } = deps;

  const getCustomPath = async (providerId: string): Promise<string | undefined> => {
    if (providerId === 'antigravity') {
      const prefs = await preferencesService.get();
      return prefs.antigravityCliPath;
    }
    return undefined;
  };

  ipcMain.handle(IPC_CHANNELS.PROVIDER_DETECT_ALL, async () => {
    return runValidatedIpc(z.undefined(), undefined, async () => {
      const prefs = await preferencesService.get();
      return providerRegistry.detectAll({ antigravity: prefs.antigravityCliPath });
    });
  });

  ipcMain.handle(IPC_CHANNELS.PROVIDER_LAUNCH_TERMINAL, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(launchProviderTerminalSchema, rawPayload, async (req) => {
      const adapter = providerRegistry.getOrThrow(req.providerId);
      const prefs = await preferencesService.get();

      let workingDirectory = req.workingDirectory;
      if (!workingDirectory && req.projectId) {
        const proj = await projectWorkspaceService.getProjectOrThrow(req.projectId);
        workingDirectory = proj.rootPath;
      }
      workingDirectory = workingDirectory || prefs.defaultWorkingDirectory;

      const account = req.accountProfileId
        ? await accountManager.getOrThrow(req.accountProfileId)
        : null;
      if (account && account.providerId !== req.providerId) {
        throw new Error(
          `Account "${account.label}" belongs to provider "${account.providerId}", not "${req.providerId}".`,
        );
      }

      const envOverrides = accountManager.buildProcessEnvOverrides(account);
      const customPath = await getCustomPath(req.providerId);
      const spec = await adapter.buildLaunchSpec({
        workingDirectory,
        account,
        accountEnvOverrides: envOverrides,
        initialPrompt: req.initialPrompt,
        resumeNativeConversationId: req.resumeNativeConversationId,
        customExecutablePath: customPath,
      });

      const conversation = await conversationManager.recordOrResume({
        providerId: req.providerId,
        nativeConversationId: req.resumeNativeConversationId ?? null,
        title: req.title ?? `${adapter.displayName}${account ? ` (${account.label})` : ''}`,
        accountProfileId: account?.id ?? null,
        projectId: req.projectId ?? null,
        workingDirectory,
        terminalId: null,
        lastKnownState: 'active',
      });

      const terminal = await terminalManager.create({
        title: req.title ?? `${adapter.displayName}${account ? ` · ${account.label}` : ''}`,
        cwd: spec.cwd,
        shell: spec.executable,
        args: spec.args,
        envOverrides: spec.envOverrides,
        projectId: req.projectId ?? null,
        providerId: req.providerId,
        accountProfileId: account?.id ?? null,
        conversationId: conversation.id,
      });

      await conversationManager.recordOrResume({
        conversationRecordId: conversation.id,
        providerId: req.providerId,
        nativeConversationId: conversation.nativeConversationId,
        title: conversation.title,
        accountProfileId: account?.id ?? null,
        projectId: req.projectId ?? null,
        workingDirectory,
        terminalId: terminal.id,
        lastKnownState: 'active',
      });

      if (spec.initialInput) {
        terminalManager.write({ terminalId: terminal.id, data: `${spec.initialInput}\n` });
      }

      return terminal;
    });
  });

  ipcMain.handle(IPC_CHANNELS.ACCOUNT_LIST, async (_event, rawProviderId: unknown) => {
    return runValidatedIpc(
      optionalProviderSchema,
      rawProviderId ? { providerId: rawProviderId } : {},
      ({ providerId }) => accountManager.list(providerId),
    );
  });

  ipcMain.handle(IPC_CHANNELS.ACCOUNT_ADD, async (_event, rawInput: unknown) => {
    return runValidatedIpc(createAccountSchema, rawInput, async (input) => {
      providerRegistry.getOrThrow(input.providerId);
      return accountManager.add(input);
    });
  });

  ipcMain.handle(IPC_CHANNELS.ACCOUNT_UPDATE, async (_event, rawInput: unknown) => {
    return runValidatedIpc(updateAccountSchema, rawInput, (input) =>
      accountManager.update(input),
    );
  });

  ipcMain.handle(IPC_CHANNELS.ACCOUNT_REMOVE, async (_event, rawAccountId: unknown) => {
    return runValidatedIpc(
      accountIdSchema,
      { accountId: rawAccountId },
      ({ accountId }) => accountManager.remove(accountId),
    );
  });

  ipcMain.handle(IPC_CHANNELS.ACCOUNT_CHECK_STATUS, async (_event, rawAccountId: unknown) => {
    return runValidatedIpc(
      accountIdSchema,
      { accountId: rawAccountId },
      async ({ accountId }) => {
        const account = await accountManager.getOrThrow(accountId);
        const adapter = providerRegistry.getOrThrow(account.providerId);
        const envOverrides = accountManager.buildProcessEnvOverrides(account);
        const customPath = await getCustomPath(account.providerId);
        const status = await adapter.checkAccountStatus(account, envOverrides, customPath);
        return accountManager.updateAvailability(
          accountId,
          status.availability,
          status.detail,
        );
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.ACCOUNT_LAUNCH_LOGIN, async (_event, rawAccountId: unknown) => {
    return runValidatedIpc(
      accountIdSchema,
      { accountId: rawAccountId },
      async ({ accountId }) => {
        const account = await accountManager.getOrThrow(accountId);
        const adapter = providerRegistry.getOrThrow(account.providerId);
        const prefs = await preferencesService.get();
        const envOverrides = accountManager.buildProcessEnvOverrides(account);
        const customPath = await getCustomPath(account.providerId);
        const spec = await adapter.buildLoginSpec(
          prefs.defaultWorkingDirectory,
          account,
          envOverrides,
          customPath,
        );

        return terminalManager.create({
          title: `${adapter.displayName} Login (${account.label})`,
          cwd: spec.cwd,
          shell: spec.executable,
          args: spec.args,
          envOverrides: spec.envOverrides,
          providerId: account.providerId,
          accountProfileId: account.id,
          projectId: null,
        });
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.CONVERSATION_LIST, async (_event, rawProviderId: unknown) => {
    return runValidatedIpc(
      optionalProviderSchema,
      rawProviderId ? { providerId: rawProviderId } : {},
      ({ providerId }) => conversationManager.list(providerId),
    );
  });

  ipcMain.handle(IPC_CHANNELS.CONVERSATION_DISCOVER, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(discoverConversationsSchema, rawPayload, async (req) => {
      const adapter = providerRegistry.getOrThrow(req.providerId);
      if (!adapter.discoverConversations) {
        return [];
      }
      const account = req.accountProfileId
        ? await accountManager.getOrThrow(req.accountProfileId)
        : null;
      const envOverrides = accountManager.buildProcessEnvOverrides(account);
      const customPath = await getCustomPath(req.providerId);
      return adapter.discoverConversations({
        workingDirectory: req.workingDirectory,
        account,
        envOverrides,
        customPath,
      });
    });
  });

  ipcMain.handle(IPC_CHANNELS.CONVERSATION_RESUME, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(resumeConversationSchema, rawPayload, async (req) => {
      const adapter = providerRegistry.getOrThrow(req.providerId);
      const caps = adapter.getCapabilities();
      if (!caps.supportsNativeResume) {
        throw new Error(
          `${adapter.displayName} does not support verified native session resumption.`,
        );
      }

      const account = req.accountProfileId
        ? await accountManager.getOrThrow(req.accountProfileId)
        : null;
      if (account && account.providerId !== req.providerId) {
        throw new Error(
          `Account "${account.label}" belongs to "${account.providerId}", not "${req.providerId}".`,
        );
      }

      const envOverrides = accountManager.buildProcessEnvOverrides(account);
      const customPath = await getCustomPath(req.providerId);
      const spec = await adapter.buildLaunchSpec({
        workingDirectory: req.workingDirectory,
        account,
        accountEnvOverrides: envOverrides,
        resumeNativeConversationId: req.nativeConversationId,
        customExecutablePath: customPath,
      });

      const conversation = await conversationManager.recordOrResume({
        conversationRecordId: req.conversationRecordId,
        providerId: req.providerId,
        nativeConversationId: req.nativeConversationId,
        title: req.title ?? `${adapter.displayName} (${req.nativeConversationId.slice(0, 8)})`,
        accountProfileId: account?.id ?? null,
        projectId: req.projectId ?? null,
        workingDirectory: req.workingDirectory,
        terminalId: null,
        lastKnownState: 'active',
      });

      const terminal = await terminalManager.create({
        title: `Resume: ${conversation.title}`,
        cwd: spec.cwd,
        shell: spec.executable,
        args: spec.args,
        envOverrides: spec.envOverrides,
        projectId: req.projectId ?? null,
        providerId: req.providerId,
        accountProfileId: account?.id ?? null,
        conversationId: conversation.id,
      });

      const updatedConversation = await conversationManager.recordOrResume({
        conversationRecordId: conversation.id,
        providerId: req.providerId,
        nativeConversationId: req.nativeConversationId,
        title: conversation.title,
        accountProfileId: account?.id ?? null,
        projectId: req.projectId ?? null,
        workingDirectory: req.workingDirectory,
        terminalId: terminal.id,
        lastKnownState: 'active',
      });

      return { terminal, conversation: updatedConversation };
    });
  });
}
