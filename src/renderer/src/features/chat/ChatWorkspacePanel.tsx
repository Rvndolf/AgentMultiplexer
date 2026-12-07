import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  MessageSquare,
  Send,
  Trash2,
  User,
} from 'lucide-react';
import type {
  AgentEnvironmentSlot,
  ChatMessage,
  ChatThread,
  ProjectMetadata,
  ProviderId,
} from '@shared/types';

interface ChatWorkspacePanelProps {
  project: ProjectMetadata;
  thread: ChatThread | null;
  environments: AgentEnvironmentSlot[];
  isLoading: boolean;
  isSubmitting: boolean;
  error: string | null;
  onClearError: () => void;
  onSubmitPrompt: (prompt: string, targetProviderId: ProviderId | null) => Promise<boolean>;
  onClearThread: () => Promise<void>;
  onOpenDevTerminals: () => void;
}

function messageStatusBadge(status: ChatMessage['status']): {
  label: string;
  className: string;
} | null {
  switch (status) {
    case 'in_progress':
      return { label: 'Running', className: 'bg-sky-500/15 text-sky-300 border-sky-500/30' };
    case 'needs_input':
      return { label: 'Action Needed', className: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
    case 'error':
      return { label: 'Unavailable', className: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
    case 'completed':
      return null;
    case 'pending':
      return { label: 'Queued', className: 'bg-white/[0.05] text-zinc-300 border-white/[0.1]' };
  }
}

export function ChatWorkspacePanel({
  project,
  thread,
  environments,
  isLoading,
  isSubmitting,
  error,
  onClearError,
  onSubmitPrompt,
  onClearThread,
  onOpenDevTerminals,
}: ChatWorkspacePanelProps) {
  const [prompt, setPrompt] = useState('');
  const [targetProviderId, setTargetProviderId] = useState<string>('');
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const messages = thread?.messages ?? [];

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView?.({ behavior: 'auto' });
  }, [messages.length, project.id]);

  const submitCurrent = async () => {
    const trimmed = prompt.trim();
    if (!trimmed || isSubmitting) {
      return;
    }
    const ok = await onSubmitPrompt(trimmed, targetProviderId || null);
    if (ok) {
      setPrompt('');
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitCurrent();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitCurrent();
    }
  };

  return (
    <div
      aria-label="Workspace agent chatbox"
      className="flex h-full min-h-0 flex-col bg-[#0b0d10]"
    >
      {/* Calm Conversational Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-5 py-3 pr-48">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-sky-400/25 bg-sky-500/10">
            <MessageSquare className="h-3.5 w-3.5 text-sky-300" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-zinc-100">
              {project.name} — Workspace Chat
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
              <span>{environments.length} configured agent slots</span>
              {environments.map((env) => (
                <span
                  key={env.id}
                  title={env.detail ?? env.status}
                  className="inline-flex items-center gap-1 text-[10px] text-zinc-400"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      env.status === 'ready' || env.status === 'running'
                        ? 'bg-emerald-400'
                        : env.status === 'unauthenticated'
                          ? 'bg-amber-400'
                          : 'bg-zinc-600'
                    }`}
                  />
                  {env.displayName}
                </span>
              ))}
            </div>
          </div>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => void onClearThread()}
            aria-label="Clear workspace chat"
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-zinc-500 hover:bg-white/[0.05] hover:text-zinc-300"
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between border-b border-rose-500/30 bg-rose-500/10 px-5 py-2 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={onClearError}
            className="rounded px-2 py-0.5 text-[11px] hover:bg-rose-500/20"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Conversation History */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex max-w-3xl flex-col space-y-5">
          {isLoading && messages.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-500">
              Loading project conversation...
            </div>
          ) : messages.length === 0 ? (
            <div className="mx-auto my-8 max-w-xl rounded-xl border border-white/[0.06] bg-[#10131a] p-6 text-center">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-sky-500/25 bg-sky-500/10">
                <Bot className="h-5 w-5 text-sky-300" />
              </div>
              <h2 className="mt-3 text-sm font-semibold text-zinc-100">
                Describe what you want to build or investigate
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                AgentMultiplexer prepares isolated execution environments for{' '}
                <span className="text-zinc-200">Antigravity</span>,{' '}
                <span className="text-zinc-200">Codex CLI</span>, and{' '}
                <span className="text-zinc-200">OpenCode</span> in{' '}
                <span className="font-mono text-zinc-300">{project.name}</span>. Prompts typed here
                are saved per project and ready for Phase 4 orchestration.
              </p>

              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {[
                  'Research codebase architecture and outline next steps',
                  'Inspect modified files and summarize risks',
                ].map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => setPrompt(example)}
                    className="rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1 text-[11px] text-zinc-300 hover:border-sky-500/30 hover:text-zinc-100"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              const badge = messageStatusBadge(msg.status);
              return (
                <div
                  key={msg.id}
                  className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#141821]">
                      {msg.status === 'error' || msg.status === 'needs_input' ? (
                        <AlertCircle className="h-3.5 w-3.5 text-amber-400" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 text-sky-400" />
                      )}
                    </div>
                  )}

                  <div
                    className={`max-w-[82%] rounded-xl px-4 py-3 text-xs leading-relaxed ${
                      isUser
                        ? 'border border-sky-500/30 bg-sky-500/15 text-zinc-100'
                        : 'border border-white/[0.07] bg-[#11141b] text-zinc-200'
                    }`}
                  >
                    <div className="mb-1 flex items-center gap-2 text-[10px] text-zinc-400">
                      <span className="font-semibold text-zinc-300">{msg.authorLabel}</span>
                      {badge && (
                        <span className={`rounded border px-1.5 py-0.2 text-[9px] ${badge.className}`}>
                          {badge.label}
                        </span>
                      )}
                    </div>
                    <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                    {msg.detail && (
                      <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2 text-[11px] text-amber-300/90">
                        <span>{msg.detail}</span>
                        <button
                          type="button"
                          onClick={onOpenDevTerminals}
                          className="shrink-0 rounded border border-white/[0.1] px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-white/[0.06]"
                        >
                          Open Dev Terminals
                        </button>
                      </div>
                    )}
                  </div>

                  {isUser && (
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-sky-500/25 bg-sky-500/10">
                      <User className="h-3.5 w-3.5 text-sky-300" />
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Multiline Composer */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-white/[0.06] bg-[#0e1116] px-6 py-4"
      >
        <div className="mx-auto max-w-3xl rounded-xl border border-white/[0.1] bg-[#0b0d10] p-3 focus-within:border-sky-500/50">
          <textarea
            aria-label="Workspace chat prompt"
            rows={3}
            placeholder={`Ask agents to work on ${project.name} (Enter to send, Shift+Enter for newline)...`}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={handleKeyDown}
            className="w-full resize-none bg-transparent text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
            <div className="flex items-center gap-2">
              <label htmlFor="chat-target-agent" className="text-[11px] text-zinc-500">
                Agent Target
              </label>
              <select
                id="chat-target-agent"
                value={targetProviderId}
                onChange={(e) => setTargetProviderId(e.target.value)}
                className="rounded border border-white/[0.09] bg-[#11141b] px-2 py-1 text-[11px] text-zinc-200 focus:outline-none"
              >
                <option value="">All Project Agents (Phase 4 Orchestrator Ready)</option>
                {environments.map((env) => (
                  <option key={env.providerId} value={env.providerId}>
                    {env.displayName} ({env.defaultRoleLabel})
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={!prompt.trim() || isSubmitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-medium text-zinc-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              {isSubmitting ? 'Sending...' : 'Send'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
