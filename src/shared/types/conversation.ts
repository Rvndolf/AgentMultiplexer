import type { ProviderId } from './agent';

export type ConversationState = 'active' | 'idle' | 'interrupted' | 'unavailable';

/**
 * Conversation identity is strictly independent from AccountProfile and TerminalSession.
 * Tracks both originalAccountId and currentAccountId so cross-account native
 * resumption (such as Antigravity /resume) never overwrites provenance.
 */
export interface ConversationRecord {
  id: string;
  providerId: ProviderId;
  nativeConversationId: string | null;
  title: string;
  originalAccountId: string | null;
  currentAccountId: string | null;
  projectId: string | null;
  workingDirectory: string;
  terminalId: string | null;
  lastKnownState: ConversationState;
  createdAt: string;
  lastActivityAt: string;
}

export interface DiscoveredNativeConversation {
  nativeConversationId: string;
  providerId: ProviderId;
  title: string;
  workingDirectory: string | null;
  updatedAt: string | null;
  accountIdHint: string | null;
  source: 'cli-list' | 'local-store';
}

export interface ResumeConversationRequest {
  conversationRecordId?: string;
  providerId: ProviderId;
  nativeConversationId: string;
  accountProfileId?: string | null;
  workingDirectory: string;
  projectId?: string | null;
  title?: string;
}
