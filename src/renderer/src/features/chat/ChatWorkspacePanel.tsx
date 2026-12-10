import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  History,
  KeyRound,
  ListPlus,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import {
  getEnvironmentSummaryStatus,
  type AgentEnvironmentSlot,
  type AgentRoleDefinition,
  type ChatMessage,
  type ChatThread,
  type GeneratedPlanTaskInput,
  type ProjectMetadata,
  type ProviderId,
  type WorkflowRecord,
  type WorkflowRoutingPreview,
} from '@shared/types';
import { ManualWorkflowModal } from '../orchestration/ManualWorkflowModal';
import { WorkflowCard, type WorkflowApprovalChoice } from '../orchestration/WorkflowCard';

interface ChatWorkspacePanelProps {
  project: ProjectMetadata;
  projects?: ProjectMetadata[];
  thread: ChatThread | null;
  environments: AgentEnvironmentSlot[];
  isHistoryCollapsed?: boolean;
  isLoading: boolean;
  isSubmitting: boolean;
  isRefreshingEnvironments?: boolean;
  error: string | null;
  onClearError: () => void;
  onToggleHistory?: () => void;
  onSelectProject?: (projectId: string) => Promise<void>;
  onSubmitPrompt: (prompt: string, targetProviderId: ProviderId | null) => Promise<boolean>;
  onClearThread: () => Promise<void>;
  onOpenDevTerminals: () => void;
  onRefreshEnvironments?: () => Promise<void>;
  onLaunchProviderLogin?: (providerId: ProviderId) => Promise<void>;
  // Phase 4 Milestone 5.4 optional orchestration integration
  workflowsById?: Record<string, WorkflowRecord>;
  roles?: AgentRoleDefinition[];
  routingPreviewByWorkflowId?: Record<string, WorkflowRoutingPreview>;
  coordinatorConfigured?: boolean;
  isGeneratingDraft?: boolean;
  busyWorkflowIds?: Record<string, boolean>;
  onNavigateToSettings?: () => void;
  onGenerateDraft?: (objective: string) => Promise<boolean>;
  onCreateManualDraft?: (payload: {
    title: string;
    objective: string;
    summary?: string;
    tasks: GeneratedPlanTaskInput[];
  }) => Promise<boolean>;
  onPreviewRouting?: (workflowId: string) => Promise<void>;
  onApproveWorkflow?: (workflowId: string, choice: WorkflowApprovalChoice) => Promise<void>;
  onApproveAndStartWorkflow?: (
    workflowId: string,
    choice: WorkflowApprovalChoice,
  ) => Promise<void>;
  onStartWorkflow?: (workflowId: string) => Promise<void>;
  onDiscardDraft?: (workflowId: string) => Promise<void>;
  onPauseWorkflow?: (workflowId: string) => Promise<void>;
  onResumeWorkflow?: (workflowId: string) => Promise<void>;
  onCancelWorkflow?: (workflowId: string) => Promise<void>;
  onApproveTask?: (workflowId: string, taskId: string) => Promise<void>;
  onInspectTask?: (workflowId: string, taskId: string) => void;
  onOpenFile?: (relativePath: string) => void;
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

function slotDotClass(slot: AgentEnvironmentSlot): string {
  const summary = getEnvironmentSummaryStatus(slot);
  switch (summary) {
    case 'ready':
    case 'running':
      return 'bg-emerald-400';
    case 'unauthenticated':
      return 'bg-amber-400';
    case 'unavailable':
    case 'error':
      return 'bg-rose-400';
    case 'initializing':
      return 'bg-sky-400 animate-pulse';
    case 'stopped':
    default:
      return 'bg-zinc-500';
  }
}

export function ChatWorkspacePanel({
  project,
  projects = [],
  thread,
  environments,
  isHistoryCollapsed = true,
  isLoading,
  isSubmitting,
  isRefreshingEnvironments = false,
  error,
  onClearError,
  onToggleHistory,
  onSelectProject,
  onSubmitPrompt,
  onClearThread,
  onOpenDevTerminals,
  onRefreshEnvironments,
  onLaunchProviderLogin,
  workflowsById = {},
  roles = [],
  routingPreviewByWorkflowId = {},
  coordinatorConfigured = false,
  isGeneratingDraft = false,
  busyWorkflowIds = {},
  onNavigateToSettings,
  onGenerateDraft,
  onCreateManualDraft,
  onPreviewRouting,
  onApproveWorkflow,
  onApproveAndStartWorkflow,
  onStartWorkflow,
  onDiscardDraft,
  onPauseWorkflow,
  onResumeWorkflow,
  onCancelWorkflow,
  onApproveTask,
  onInspectTask,
  onOpenFile,
}: ChatWorkspacePanelProps) {
  const [prompt, setPrompt] = useState('');
  const [targetProviderId, setTargetProviderId] = useState<string>('');
  const [composerMode, setComposerMode] = useState<'chat' | 'plan'>('chat');
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const messageRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const orchestrationAvailable = Boolean(onGenerateDraft || onCreateManualDraft);
  const effectiveSubmitting = isSubmitting || isGeneratingDraft;

  const messages = thread?.messages ?? [];
  const userPrompts = messages.filter((m) => m.role === 'user');
  const envByProvider = new Map(environments.map((e) => [e.providerId, e]));

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView?.({ behavior: 'auto' });
  }, [messages.length, project.id]);

  const submitCurrent = async () => {
    const trimmed = prompt.trim();
    if (!trimmed || effectiveSubmitting) {
      return;
    }
    if (composerMode === 'plan' && onGenerateDraft) {
      if (!coordinatorConfigured) {
        return;
      }
      const ok = await onGenerateDraft(trimmed);
      if (ok) {
        setPrompt('');
      }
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

  const scrollToMessage = (messageId: string) => {
    messageRefs.current[messageId]?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div
      aria-label="Workspace agent chatbox"
      className="flex h-full min-h-0 flex-col bg-[#0b0d10]"
    >
      {/* Calm Conversational Header */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.06] px-4 py-2.5 sm:pr-44">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {onToggleHistory && (
            <button
              type="button"
              onClick={onToggleHistory}
              aria-expanded={!isHistoryCollapsed}
              aria-label="Toggle chat history"
              title={isHistoryCollapsed ? 'Show Chat History' : 'Hide Chat History'}
              className={`inline-flex shrink-0 items-center gap-1 rounded border px-2 py-1 text-[11px] transition-colors ${
                !isHistoryCollapsed
                  ? 'border-sky-500/40 bg-sky-500/15 text-sky-200'
                  : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
              }`}
            >
              {isHistoryCollapsed ? (
                <PanelLeftOpen className="h-3.5 w-3.5" />
              ) : (
                <PanelLeftClose className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">History</span>
            </button>
          )}

          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-sky-400/25 bg-sky-500/10">
            <MessageSquare className="h-3.5 w-3.5 text-sky-300" />
          </div>

          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-zinc-100">
              {project.name} — Workspace Chat
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-zinc-500">
              {environments.map((env) => (
                <span
                  key={env.id}
                  title={env.detail ?? env.authState}
                  className="inline-flex items-center gap-1 text-[10px] text-zinc-400"
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${slotDotClass(env)}`} />
                  {env.displayName}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onRefreshEnvironments && (
            <button
              type="button"
              onClick={() => void onRefreshEnvironments()}
              disabled={isRefreshingEnvironments}
              aria-label="Refresh provider status"
              title="Re-check provider CLI installation & authentication"
              className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.07] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${isRefreshingEnvironments ? 'animate-spin text-sky-400' : ''}`}
              />
              <span className="hidden md:inline">Refresh</span>
            </button>
          )}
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
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200"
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

      {/* Body: Optional Collapsible Chat History Sidebar + Main Conversation Pane */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {!isHistoryCollapsed && (
          <aside
            aria-label="Workspace chat history"
            className="flex w-48 shrink-0 flex-col border-r border-white/[0.06] bg-[#0e1116] sm:w-56"
          >
            <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <History className="h-3 w-3 text-sky-400" />
                Chat History
              </span>
              <span className="font-mono text-[10px] text-zinc-500">{userPrompts.length}</span>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2 space-y-3">
              <div>
                <div className="px-1.5 pb-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                  {project.name} Prompts
                </div>
                {userPrompts.length === 0 ? (
                  <p className="px-1.5 py-2 text-[11px] text-zinc-500">
                    No saved prompts in this project yet.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {userPrompts.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => scrollToMessage(item.id)}
                          title={item.content}
                          className="w-full rounded border border-transparent px-2 py-1.5 text-left text-[11px] text-zinc-300 hover:border-white/[0.08] hover:bg-white/[0.04]"
                        >
                          <div className="truncate font-medium">{item.content}</div>
                          <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                            {new Date(item.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {projects.length > 1 && onSelectProject && (
                <div className="border-t border-white/[0.06] pt-2">
                  <div className="px-1.5 pb-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                    Project Sessions
                  </div>
                  <ul className="space-y-1">
                    {projects.map((projItem) => {
                      const active = projItem.id === project.id;
                      return (
                        <li key={projItem.id}>
                          <button
                            type="button"
                            onClick={() => void onSelectProject(projItem.id)}
                            className={`w-full truncate rounded px-2 py-1 text-left text-[11px] ${
                              active
                                ? 'bg-sky-500/15 font-medium text-sky-200 border border-sky-500/30'
                                : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                            }`}
                          >
                            {projItem.name}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Main Conversation Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
            <div className="mx-auto flex w-full max-w-4xl flex-col space-y-4">
              {isLoading && messages.length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-500">
                  Loading project conversation...
                </div>
              ) : messages.length === 0 ? (
                <div className="mx-auto my-6 max-w-xl rounded-xl border border-white/[0.06] bg-[#10131a] p-5 text-center">
                  <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg border border-sky-500/25 bg-sky-500/10">
                    <Bot className="h-4.5 w-4.5 text-sky-300" />
                  </div>
                  <h2 className="mt-3 text-sm font-semibold text-zinc-100">
                    Describe what you want to build or investigate
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    AgentMultiplexer initializes provider CLI sessions for{' '}
                    <span className="text-zinc-200">Antigravity</span>,{' '}
                    <span className="text-zinc-200">Codex CLI</span>, and{' '}
                    <span className="text-zinc-200">OpenCode</span> in{' '}
                    <span className="font-mono text-zinc-300">{project.name}</span>. Prompts typed
                    here are saved per project and ready for Phase 4 orchestration.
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
                      ref={(el) => {
                        messageRefs.current[msg.id] = el;
                      }}
                      className={`flex gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}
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
                        className={`max-w-[88%] rounded-xl px-4 py-3 text-xs leading-relaxed ${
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
                        {msg.workflowId && (
                          workflowsById[msg.workflowId] ? (
                            <WorkflowCard
                              workflow={workflowsById[msg.workflowId]!}
                              routingPreview={routingPreviewByWorkflowId[msg.workflowId] ?? null}
                              isBusy={Boolean(busyWorkflowIds[msg.workflowId])}
                              onPreviewRouting={() => onPreviewRouting?.(msg.workflowId!)}
                              onApproveWorkflow={(choice) =>
                                onApproveWorkflow?.(msg.workflowId!, choice)
                              }
                              onApproveAndStart={
                                onApproveAndStartWorkflow
                                  ? (choice) => onApproveAndStartWorkflow(msg.workflowId!, choice)
                                  : undefined
                              }
                              onStartWorkflow={() => onStartWorkflow?.(msg.workflowId!)}
                              onDiscardDraft={() => onDiscardDraft?.(msg.workflowId!)}
                              onPauseWorkflow={() => onPauseWorkflow?.(msg.workflowId!)}
                              onResumeWorkflow={() => onResumeWorkflow?.(msg.workflowId!)}
                              onCancelWorkflow={() => onCancelWorkflow?.(msg.workflowId!)}
                              onApproveTask={(taskId) => onApproveTask?.(msg.workflowId!, taskId)}
                              onInspectTask={
                                onInspectTask
                                  ? (taskId) => onInspectTask(msg.workflowId!, taskId)
                                  : undefined
                              }
                              onOpenFile={onOpenFile}
                            />
                          ) : (
                            <div className="mt-2 rounded border border-white/[0.06] bg-[#0b0d10] px-2.5 py-1.5 text-[11px] text-zinc-500">
                              Workflow draft discarded or unavailable.
                            </div>
                          )
                        )}
                        {(msg.detail || (msg.unauthenticatedProviders && msg.unauthenticatedProviders.length > 0)) && (
                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2 text-[11px] text-amber-300/90">
                            <span>{msg.detail}</span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {onLaunchProviderLogin &&
                                msg.unauthenticatedProviders?.map((provId) => {
                                  const label = envByProvider.get(provId)?.displayName ?? provId;
                                  return (
                                    <button
                                      key={provId}
                                      type="button"
                                      onClick={() => void onLaunchProviderLogin(provId)}
                                      className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-200 hover:bg-amber-500/25"
                                    >
                                      <KeyRound className="h-2.5 w-2.5" />
                                      Login {label}
                                    </button>
                                  );
                                })}
                              {onRefreshEnvironments && (
                                <button
                                  type="button"
                                  onClick={() => void onRefreshEnvironments()}
                                  className="inline-flex items-center gap-1 rounded border border-white/[0.1] px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-white/[0.06]"
                                >
                                  <RefreshCw className="h-2.5 w-2.5" />
                                  Refresh Status
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={onOpenDevTerminals}
                                className="shrink-0 rounded border border-white/[0.1] px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-white/[0.06]"
                              >
                                Open Dev Terminals
                              </button>
                            </div>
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
            className="border-t border-white/[0.06] bg-[#0e1116] px-4 py-3 sm:px-6"
          >
            <div className="mx-auto w-full max-w-4xl rounded-xl border border-white/[0.1] bg-[#0b0d10] p-3 focus-within:border-sky-500/50">
              {orchestrationAvailable && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setComposerMode('plan')}
                      className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
                        composerMode === 'plan'
                          ? 'bg-sky-500/15 text-sky-200 border border-sky-500/35'
                          : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200 border border-transparent'
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      Plan Workflow
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerMode('chat')}
                      className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
                        composerMode === 'chat'
                          ? 'bg-sky-500/15 text-sky-200 border border-sky-500/35'
                          : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200 border border-transparent'
                      }`}
                    >
                      <MessageSquare className="h-3 w-3" />
                      Provider Status
                    </button>
                  </div>

                  {onCreateManualDraft && (
                    <button
                      type="button"
                      onClick={() => setIsManualModalOpen(true)}
                      className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.08]"
                    >
                      <ListPlus className="h-3 w-3 text-sky-400" />
                      Manual Workflow
                    </button>
                  )}
                </div>
              )}

              {composerMode === 'plan' && !coordinatorConfigured && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
                  <span>
                    Coordinator API key is not configured. Configure Anthropic in Settings for AI
                    planning, or create a Manual Workflow.
                  </span>
                  <div className="flex items-center gap-1.5">
                    {onNavigateToSettings && (
                      <button
                        type="button"
                        onClick={onNavigateToSettings}
                        className="inline-flex items-center gap-1 rounded border border-amber-400/40 bg-amber-500/20 px-2 py-0.5 text-[10px] font-medium text-amber-100 hover:bg-amber-500/30"
                      >
                        <Settings className="h-3 w-3" />
                        Configure Coordinator
                      </button>
                    )}
                    {onCreateManualDraft && (
                      <button
                        type="button"
                        onClick={() => setIsManualModalOpen(true)}
                        className="rounded border border-white/[0.15] bg-white/[0.06] px-2 py-0.5 text-[10px] text-zinc-100 hover:bg-white/[0.12]"
                      >
                        Create Manual Workflow
                      </button>
                    )}
                  </div>
                </div>
              )}

              <textarea
                aria-label="Workspace chat prompt"
                rows={3}
                placeholder={
                  composerMode === 'plan'
                    ? `Describe the objective to plan for ${project.name} (Enter to plan, Shift+Enter for newline)...`
                    : `Ask agents to work on ${project.name} (Enter to send, Shift+Enter for newline)...`
                }
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={handleKeyDown}
                className="w-full resize-none bg-transparent text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
                {composerMode === 'chat' ? (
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
                ) : (
                  <div className="text-[11px] text-zinc-500">
                    Generates a draft workflow for review and explicit write-task approval.
                  </div>
                )}

                <button
                  type="submit"
                  disabled={
                    !prompt.trim() ||
                    effectiveSubmitting ||
                    (composerMode === 'plan' && !coordinatorConfigured)
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-medium text-zinc-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  {composerMode === 'plan'
                    ? effectiveSubmitting
                      ? 'Planning...'
                      : 'Generate Plan'
                    : effectiveSubmitting
                      ? 'Sending...'
                      : 'Send'}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      {onCreateManualDraft && (
        <ManualWorkflowModal
          isOpen={isManualModalOpen}
          projectName={project.name}
          roles={roles}
          isSubmitting={isGeneratingDraft}
          onClose={() => setIsManualModalOpen(false)}
          onSubmit={onCreateManualDraft}
        />
      )}
    </div>
  );
}
