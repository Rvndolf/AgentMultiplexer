import crypto from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type {
  ConversationRecord,
  ConversationState,
  ProviderId,
  StorageRepository,
} from '@shared/types';
import { AppLogger } from '../logging/logger';
import { JsonStorageRepository } from '../persistence/jsonRepository';

const conversationRecordSchema = z.object({
  id: z.string(),
  providerId: z.string().min(1),
  nativeConversationId: z.string().nullable(),
  title: z.string(),
  originalAccountId: z.string().nullable(),
  currentAccountId: z.string().nullable(),
  projectId: z.string().nullable(),
  workingDirectory: z.string(),
  terminalId: z.string().nullable(),
  lastKnownState: z.enum(['active', 'idle', 'interrupted', 'unavailable']),
  createdAt: z.string(),
  lastActivityAt: z.string(),
});

const conversationListSchema = z.array(conversationRecordSchema);

export interface UpsertConversationParams {
  conversationRecordId?: string;
  providerId: ProviderId;
  nativeConversationId: string | null;
  title: string;
  accountProfileId: string | null;
  projectId: string | null;
  workingDirectory: string;
  terminalId: string | null;
  lastKnownState?: ConversationState;
}

/**
 * Tracks native provider conversations independently of AccountProfile and TerminalSession.
 * Preserves originalAccountId alongside currentAccountId for cross-account resumption.
 */
export class ConversationManager {
  private readonly logger = new AppLogger('agent:conversations');
  private cached: ConversationRecord[] | null = null;

  constructor(private readonly repository: StorageRepository<ConversationRecord[]>) {}

  static createFromDirectory(storageDir: string): ConversationManager {
    const filePath = path.join(storageDir, 'conversations.json');
    const repo = new JsonStorageRepository<ConversationRecord[]>(
      filePath,
      conversationListSchema,
      () => [],
    );
    return new ConversationManager(repo);
  }

  async list(providerId?: ProviderId): Promise<ConversationRecord[]> {
    if (!this.cached) {
      this.cached = await this.repository.load();
    }
    const filtered = providerId
      ? this.cached.filter((item) => item.providerId === providerId)
      : this.cached;
    return [...filtered]
      .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
      .map((item) => ({ ...item }));
  }

  async recordOrResume(params: UpsertConversationParams): Promise<ConversationRecord> {
    const current = await this.list();
    const now = new Date().toISOString();

    const existingIndex = current.findIndex(
      (item) =>
        (params.conversationRecordId && item.id === params.conversationRecordId) ||
        (params.nativeConversationId &&
          item.providerId === params.providerId &&
          item.nativeConversationId === params.nativeConversationId),
    );

    if (existingIndex >= 0) {
      const existing = current[existingIndex]!;
      const updated: ConversationRecord = {
        ...existing,
        // Preserve originalAccountId; update currentAccountId to reflect cross-account resume.
        currentAccountId: params.accountProfileId ?? existing.currentAccountId,
        terminalId: params.terminalId ?? existing.terminalId,
        workingDirectory: params.workingDirectory || existing.workingDirectory,
        projectId: params.projectId ?? existing.projectId,
        lastKnownState: params.lastKnownState ?? 'active',
        lastActivityAt: now,
      };
      const next = current.map((item, idx) => (idx === existingIndex ? updated : item));
      await this.saveAll(next);
      return { ...updated };
    }

    const created: ConversationRecord = {
      id: crypto.randomUUID(),
      providerId: params.providerId,
      nativeConversationId: params.nativeConversationId,
      title: params.title,
      originalAccountId: params.accountProfileId,
      currentAccountId: params.accountProfileId,
      projectId: params.projectId,
      workingDirectory: params.workingDirectory,
      terminalId: params.terminalId,
      lastKnownState: params.lastKnownState ?? 'active',
      createdAt: now,
      lastActivityAt: now,
    };

    await this.saveAll([created, ...current]);
    this.logger.info('Recorded conversation entry', {
      conversationId: created.id,
      providerId: created.providerId,
      nativeConversationId: created.nativeConversationId,
    });
    return { ...created };
  }

  async markTerminalEnded(terminalId: string, exitCode: number): Promise<void> {
    const current = await this.list();
    const hasMatch = current.some((item) => item.terminalId === terminalId);
    if (!hasMatch) {
      return;
    }

    const now = new Date().toISOString();
    const nextState: ConversationState = exitCode === 0 ? 'idle' : 'interrupted';
    const next = current.map((item) =>
      item.terminalId === terminalId
        ? {
            ...item,
            lastKnownState: nextState,
            lastActivityAt: now,
          }
        : item,
    );

    await this.saveAll(next);
  }

  private async saveAll(next: ConversationRecord[]): Promise<void> {
    await this.repository.save(next);
    this.cached = next;
  }
}
