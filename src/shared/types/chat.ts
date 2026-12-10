import type { ProviderId } from './agent';

export type ChatMessageRole = 'user' | 'agent' | 'system';

export type ChatMessageStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'needs_input'
  | 'error';

export interface ChatMessage {
  id: string;
  threadId: string;
  projectId: string;
  role: ChatMessageRole;
  authorLabel: string;
  providerId?: ProviderId | null;
  status: ChatMessageStatus;
  content: string;
  detail?: string | null;
  unauthenticatedProviders?: ProviderId[];
  workflowId?: string | null;
  createdAt: string;
}

export interface ChatThread {
  schemaVersion: 1;
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface SubmitChatPromptRequest {
  projectId: string;
  prompt: string;
  targetProviderId?: ProviderId | null;
}

export interface SubmitChatPromptResult {
  thread: ChatThread;
  userMessage: ChatMessage;
  responseMessage: ChatMessage;
}
