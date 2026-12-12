import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC_CHANNELS } from '@shared/constants/ipc';
import type { CoordinatorProviderId, CoordinatorStatusSnapshot } from '@shared/types';
import {
  ANTHROPIC_CREDENTIAL_ENV_VAR,
  ANTHROPIC_CREDENTIAL_KEY_ID,
} from '../services/coordinator/anthropicCoordinator';
import { CoordinatorError } from '../services/coordinator/coordinatorProvider';
import type { CoordinatorProviderRegistry } from '../services/coordinator/coordinatorProviderRegistry';
import type { CoordinatorUsageService } from '../services/coordinator/coordinatorUsageService';
import type { PreferencesService } from '../services/persistence/preferencesService';
import type { CredentialVaultService } from '../services/security/credentialVaultService';
import { runValidatedIpc } from './validation';

export const coordinatorProviderScopeSchema = z
  .object({
    providerId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const setCoordinatorApiKeySchema = z
  .object({
    providerId: z.string().trim().min(1).max(64).optional(),
    apiKey: z.string().trim().min(1).max(512),
    persistence: z.enum(['encrypted_disk', 'session_memory']),
  })
  .strict();

export interface CoordinatorHandlersDependencies {
  coordinatorRegistry: CoordinatorProviderRegistry;
  credentialVault: CredentialVaultService;
  usageService: CoordinatorUsageService;
  preferencesService: PreferencesService;
}

function getCredentialSpec(providerId: CoordinatorProviderId): {
  keyId: string;
  envVarName: string;
} {
  if (providerId === 'anthropic') {
    return {
      keyId: ANTHROPIC_CREDENTIAL_KEY_ID,
      envVarName: ANTHROPIC_CREDENTIAL_ENV_VAR,
    };
  }
  throw new CoordinatorError(
    'UNSUPPORTED_PROVIDER',
    `Coordinator provider "${providerId}" does not have a registered credential spec.`,
    { providerId },
  );
}

export function registerCoordinatorHandlers(deps: CoordinatorHandlersDependencies): void {
  const { coordinatorRegistry, credentialVault, usageService, preferencesService } = deps;

  const resolveProviderId = async (requested?: CoordinatorProviderId): Promise<CoordinatorProviderId> => {
    if (requested) {
      return requested;
    }
    const prefs = await preferencesService.get();
    return prefs.coordinator?.providerId ?? 'anthropic';
  };

  const buildStatusSnapshot = async (
    providerId: CoordinatorProviderId,
  ): Promise<CoordinatorStatusSnapshot> => {
    const provider = coordinatorRegistry.getOrThrow(providerId);
    const spec = getCredentialSpec(provider.id);
    const [credential, availability] = await Promise.all([
      credentialVault.getStatus(spec.keyId, {
        providerId: provider.id,
        envVarName: spec.envVarName,
      }),
      provider.checkAvailability({ testConnection: false }),
    ]);
    return { credential, availability };
  };

  ipcMain.handle(IPC_CHANNELS.COORDINATOR_GET_STATUS, async (_event, rawProviderId: unknown) => {
    return runValidatedIpc(
      coordinatorProviderScopeSchema,
      typeof rawProviderId === 'string' ? { providerId: rawProviderId } : (rawProviderId ?? {}),
      async ({ providerId }) => {
        const target = await resolveProviderId(providerId);
        return buildStatusSnapshot(target);
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.COORDINATOR_SET_API_KEY, async (_event, rawPayload: unknown) => {
    return runValidatedIpc(
      setCoordinatorApiKeySchema,
      rawPayload,
      async ({ providerId, apiKey, persistence }) => {
        const target = await resolveProviderId(providerId);
        coordinatorRegistry.getOrThrow(target);
        const spec = getCredentialSpec(target);

        if (persistence === 'encrypted_disk') {
          await credentialVault.setPersistentSecret(spec.keyId, apiKey);
        } else {
          credentialVault.setSessionSecret(spec.keyId, apiKey);
        }

        return buildStatusSnapshot(target);
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.COORDINATOR_REMOVE_API_KEY, async (_event, rawProviderId: unknown) => {
    return runValidatedIpc(
      coordinatorProviderScopeSchema,
      typeof rawProviderId === 'string' ? { providerId: rawProviderId } : (rawProviderId ?? {}),
      async ({ providerId }) => {
        const target = await resolveProviderId(providerId);
        coordinatorRegistry.getOrThrow(target);
        const spec = getCredentialSpec(target);
        await credentialVault.clearSecret(spec.keyId);
        return buildStatusSnapshot(target);
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.COORDINATOR_TEST_CONNECTION, async (_event, rawProviderId: unknown) => {
    return runValidatedIpc(
      coordinatorProviderScopeSchema,
      typeof rawProviderId === 'string' ? { providerId: rawProviderId } : (rawProviderId ?? {}),
      async ({ providerId }) => {
        const target = await resolveProviderId(providerId);
        const provider = coordinatorRegistry.getOrThrow(target);
        return provider.checkAvailability({ testConnection: true });
      },
    );
  });

  ipcMain.handle(IPC_CHANNELS.COORDINATOR_GET_USAGE_SUMMARY, async (_event, rawProviderId: unknown) => {
    return runValidatedIpc(
      coordinatorProviderScopeSchema,
      typeof rawProviderId === 'string' ? { providerId: rawProviderId } : (rawProviderId ?? {}),
      async ({ providerId }) => usageService.getSummary(providerId),
    );
  });

  ipcMain.handle(IPC_CHANNELS.COORDINATOR_RESET_USAGE, async () => {
    return runValidatedIpc(z.undefined(), undefined, async () => {
      await usageService.reset();
    });
  });
}
