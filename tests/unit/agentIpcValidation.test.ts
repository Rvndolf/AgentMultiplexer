import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  accountIdSchema,
  createAccountSchema,
  discoverConversationsSchema,
  launchProviderTerminalSchema,
  optionalProviderSchema,
  resumeConversationSchema,
  updateAccountSchema,
} from '@main/ipc/agentHandlers';

describe('Phase 3B Agent IPC Zod Validation', () => {
  it('accepts well-formed provider, account, discovery, and resume payloads', () => {
    const acctId = crypto.randomUUID();
    const projId = crypto.randomUUID();
    const convoRecordId = crypto.randomUUID();

    expect(optionalProviderSchema.parse({ providerId: 'antigravity' })).toEqual({
      providerId: 'antigravity',
    });

    expect(
      launchProviderTerminalSchema.parse({
        providerId: 'opencode',
        accountProfileId: acctId,
        projectId: projId,
        workingDirectory: '/Users/dev/app',
        resumeNativeConversationId: 'ses_1234',
      }),
    ).toMatchObject({ providerId: 'opencode', accountProfileId: acctId });

    expect(
      createAccountSchema.parse({
        providerId: 'opencode',
        label: 'Personal OpenCode',
        authMode: 'cli-profile-dir',
        profilePath: '/Users/dev/.profiles/oc-personal',
      }),
    ).toMatchObject({ label: 'Personal OpenCode', authMode: 'cli-profile-dir' });

    expect(
      updateAccountSchema.parse({
        id: acctId,
        label: 'Renamed Profile',
      }),
    ).toMatchObject({ id: acctId, label: 'Renamed Profile' });

    expect(accountIdSchema.parse({ accountId: acctId })).toEqual({ accountId: acctId });

    expect(
      discoverConversationsSchema.parse({
        providerId: 'antigravity',
        workingDirectory: '/Users/dev/app',
        accountProfileId: null,
      }),
    ).toMatchObject({ providerId: 'antigravity' });

    expect(
      resumeConversationSchema.parse({
        conversationRecordId: convoRecordId,
        providerId: 'antigravity',
        nativeConversationId: 'aaaabbbb-cccc-4ddd-8eee-ffffffff0001',
        accountProfileId: acctId,
        workingDirectory: '/Users/dev/app',
        projectId: projId,
      }),
    ).toMatchObject({ providerId: 'antigravity', conversationRecordId: convoRecordId });
  });

  it('rejects strict unexpected keys, blank labels, and invalid UUIDs', () => {
    expect(() =>
      createAccountSchema.parse({
        providerId: 'antigravity',
        label: 'Work',
        oauthAccessToken: 'secret-should-be-rejected',
      }),
    ).toThrow();

    expect(() =>
      createAccountSchema.parse({
        providerId: 'antigravity',
        label: '   ',
      }),
    ).toThrow();

    expect(() =>
      accountIdSchema.parse({
        accountId: 'not-a-uuid',
      }),
    ).toThrow();

    expect(() =>
      launchProviderTerminalSchema.parse({
        providerId: '',
      }),
    ).toThrow();
  });
});
