import { describe, expect, it } from 'vitest';
import { runValidatedIpc, selectDirectorySchema } from '@main/ipc/validation';
import { redactSensitiveData } from '@main/services/logging/logger';
import { appPreferencesPatchSchema } from '@main/services/persistence/preferencesService';

describe('IPC validation and logging redaction', () => {
  it('returns structured validation error on unknown patch fields', async () => {
    const result = await runValidatedIpc(
      appPreferencesPatchSchema,
      { unknownField: 'bad' },
      async () => 'ok',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_IPC_PAYLOAD');
    }
  });

  it('accepts valid directory picker payload', async () => {
    const result = await runValidatedIpc(
      selectDirectorySchema,
      { defaultPath: '/tmp' },
      async (input) => input.defaultPath ?? null,
    );
    expect(result).toEqual({ ok: true, data: '/tmp' });
  });

  it('redacts sensitive fields recursively in logs', () => {
    const sanitized = redactSensitiveData({
      user: 'dev',
      apiKey: 'secret-123',
      nested: { oauthToken: 'tok-xyz', safeValue: 'hello' },
    });

    expect(sanitized).toEqual({
      user: 'dev',
      apiKey: '[REDACTED]',
      nested: { oauthToken: '[REDACTED]', safeValue: 'hello' },
    });
  });
});
