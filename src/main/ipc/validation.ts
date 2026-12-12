import { z } from 'zod';
import type { IpcResult } from '@shared/types';
import { CoordinatorError } from '../services/coordinator/coordinatorProvider';
import { scrubSensitiveStrings } from '../services/logging/logger';
import { InvalidWorkflowTransitionError } from '../services/orchestration/workflowManager';
import { CredentialStorageUnavailableError } from '../services/security/credentialVaultService';

export function ipcOk<T>(data: T): IpcResult<T> {
  return { ok: true, data };
}

export function ipcErr(code: string, message: string, details?: string): IpcResult<never> {
  return {
    ok: false,
    error: {
      code,
      message: scrubSensitiveStrings(message),
      ...(details ? { details: scrubSensitiveStrings(details) } : {}),
    },
  };
}

function mapHandlerErrorCode(error: unknown): string {
  if (error instanceof CoordinatorError) {
    return error.code;
  }
  if (error instanceof CredentialStorageUnavailableError) {
    return 'STORAGE_UNAVAILABLE';
  }
  if (error instanceof InvalidWorkflowTransitionError) {
    return 'INVALID_WORKFLOW_TRANSITION';
  }
  return 'IPC_HANDLER_ERROR';
}

export async function runValidatedIpc<TInput, TOutput>(
  schema: z.ZodType<TInput>,
  rawInput: unknown,
  handler: (input: TInput) => Promise<TOutput> | TOutput,
): Promise<IpcResult<TOutput>> {
  const parsed = schema.safeParse(rawInput);
  if (!parsed.success) {
    return ipcErr(
      'INVALID_IPC_PAYLOAD',
      'Invalid request payload.',
      parsed.error.issues.map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`).join('; '),
    );
  }

  try {
    const result = await handler(parsed.data);
    return ipcOk(result);
  } catch (error) {
    return ipcErr(
      mapHandlerErrorCode(error),
      error instanceof Error ? error.message : 'Unexpected IPC error.',
    );
  }
}

export const selectDirectorySchema = z
  .object({
    defaultPath: z.string().trim().min(1).max(1024).optional(),
  })
  .strict();
