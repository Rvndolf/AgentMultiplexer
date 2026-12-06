import { useState, type FormEvent } from 'react';
import {
  Bot,
  CheckCircle2,
  KeyRound,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {
  AccountAuthMode,
  AccountProfile,
  ProjectMetadata,
  ProviderId,
} from '@shared/types';
import { useAgentStore } from '../../stores/useAgentStore';

interface AgentsWorkspaceViewProps {
  activeProject: ProjectMetadata | null;
  onBrowseDirectory: (defaultPath?: string) => Promise<string | null>;
  onNavigateToTerminals: () => void;
}

type AgentTab = 'providers' | 'accounts' | 'conversations';

function formatAvailabilityLabel(availability: AccountProfile['availability']): string {
  switch (availability) {
    case 'available':
      return 'Authenticated';
    case 'unauthenticated':
      return 'Unauthenticated';
    case 'rate_limited':
      return 'Rate Limited';
    case 'error':
      return 'Unavailable';
    case 'unknown':
    default:
      return 'Unverified';
  }
}

function providerIsolationNote(providerId: ProviderId): string {
  switch (providerId) {
    case 'antigravity':
      return 'Antigravity interactive CLI uses its active CLI-managed login. Email/display labels are metadata only and do not switch interactive accounts; use CLI Login (`agy acp --login`) to sign in.';
    case 'gemini-cli':
      return 'Gemini CLI supports isolated profiles via GEMINI_CLI_HOME when configured with Isolated Profile Directory mode, or your default ~/.gemini login in CLI Managed mode.';
    case 'opencode':
      return 'OpenCode supports isolated profiles via XDG_DATA_HOME / XDG_CONFIG_HOME / XDG_STATE_HOME when configured with Isolated Profile Directory mode.';
    default:
      return 'Authentication and account selection are managed by the provider CLI.';
  }
}

export function AgentsWorkspaceView({
  activeProject,
  onBrowseDirectory,
  onNavigateToTerminals,
}: AgentsWorkspaceViewProps) {
  const {
    providers,
    accounts,
    conversations,
    discoveredByProvider,
    error,
    clearError,
    detectProviders,
    addAccount,
    removeAccount,
    checkAccountStatus,
    launchAccountLogin,
    launchProviderTerminal,
    discoverConversations,
    resumeConversation,
  } = useAgentStore();

  const [tab, setTab] = useState<AgentTab>('providers');

  // Add account form state
  const [newProviderId, setNewProviderId] = useState<ProviderId>('antigravity');
  const [newLabel, setNewLabel] = useState('');
  const [newHint, setNewHint] = useState('');
  const [newAuthMode, setNewAuthMode] = useState<AccountAuthMode>('cli-managed');
  const [newProfilePath, setNewProfilePath] = useState('');

  // Cross-account / conversation resume account picker per provider
  const [resumeAccountByConvo, setResumeAccountByConvo] = useState<Record<string, string>>({});

  const handleCreateAccount = async (event: FormEvent) => {
    event.preventDefault();
    if (!newLabel.trim()) {
      return;
    }
    const created = await addAccount({
      providerId: newProviderId,
      label: newLabel.trim(),
      identifierHint: newHint.trim() || null,
      authMode: newAuthMode,
      profilePath: newAuthMode === 'cli-profile-dir' && newProfilePath.trim() ? newProfilePath.trim() : null,
    });
    if (created) {
      setNewLabel('');
      setNewHint('');
      setNewProfilePath('');
    }
  };

  const handleLaunchProvider = async (providerId: ProviderId, accountId: string | null) => {
    const term = await launchProviderTerminal({
      providerId,
      accountProfileId: accountId,
      projectId: activeProject?.id ?? null,
      ...(activeProject ? { workingDirectory: activeProject.rootPath } : {}),
    });
    if (term) {
      onNavigateToTerminals();
    }
  };

  const handleLoginAccount = async (account: AccountProfile) => {
    const term = await launchAccountLogin(account.id);
    if (term) {
      onNavigateToTerminals();
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#11141b] px-4 py-3">
        <div className="flex items-center gap-2">
          {(['providers', 'accounts', 'conversations'] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setTab(item)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                tab === item
                  ? 'bg-sky-500/15 text-sky-200 border border-sky-500/30'
                  : 'border border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
              }`}
            >
              {item === 'conversations' ? 'Native Conversations' : item}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void detectProviders()}
          className="inline-flex items-center gap-1.5 rounded border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/[0.08]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Re-detect CLIs
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-md border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={clearError}
            className="rounded px-2 py-0.5 text-[11px] hover:bg-rose-500/20"
          >
            Dismiss
          </button>
        </div>
      )}

      {tab === 'providers' && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {providers.map((provider) => {
            const providerAccounts = accounts.filter((a) => a.providerId === provider.providerId);
            return (
              <section
                key={provider.providerId}
                className="flex flex-col justify-between rounded-lg border border-white/[0.07] bg-[#11141b] p-4"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Bot className="h-4 w-4 text-sky-400" />
                      <h2 className="text-sm font-semibold text-zinc-100">
                        {provider.displayName}
                      </h2>
                    </div>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                        provider.installed
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {provider.installed ? `v${provider.version ?? '?'}` : 'Not Found'}
                    </span>
                  </div>

                  <p className="mt-2 truncate font-mono text-[11px] text-zinc-500" title={provider.executablePath ?? undefined}>
                    {provider.executablePath ?? provider.errorMessage ?? 'Not detected in PATH'}
                  </p>

                  <div className="mt-3 flex flex-wrap gap-1.5 text-[10px]">
                    {provider.capabilities.supportsInteractivePty && (
                      <span className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 text-zinc-300">
                        PTY
                      </span>
                    )}
                    {provider.capabilities.supportsAcp && (
                      <span className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 text-zinc-300">
                        ACP
                      </span>
                    )}
                    {provider.capabilities.supportsNativeResume && (
                      <span className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 text-zinc-300">
                        Native Resume
                      </span>
                    )}
                    <span className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 text-zinc-400">
                      Cross-acct: {provider.capabilities.supportsCrossAccountResume}
                    </span>
                  </div>
                </div>

                <div className="mt-4 border-t border-white/[0.06] pt-3">
                  <div className="mb-2 text-[11px] text-zinc-500">
                    {providerAccounts.length} account profile(s) configured
                  </div>
                  <button
                    type="button"
                    disabled={!provider.installed}
                    onClick={() =>
                      void handleLaunchProvider(
                        provider.providerId,
                        providerAccounts[0]?.id ?? null,
                      )
                    }
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded bg-sky-500 px-3 py-1.5 text-xs font-medium text-zinc-950 hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Launch in Terminal
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {tab === 'accounts' && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => void handleCreateAccount(e)}
            className="rounded-lg border border-white/[0.07] bg-[#11141b] p-4"
          >
            <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Add Account Profile
              </h2>
              <span className="text-[11px] text-zinc-500">
                Uses native CLI authentication only — no OAuth extraction or auto-rotation
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-[11px] text-zinc-400" htmlFor="acct-provider">
                  Provider
                </label>
                <select
                  id="acct-provider"
                  value={newProviderId}
                  onChange={(e) => setNewProviderId(e.target.value)}
                  className="mt-1 w-full rounded border border-white/[0.09] bg-[#0b0d10] px-2.5 py-1.5 text-xs text-zinc-100"
                >
                  {providers.map((p) => (
                    <option key={p.providerId} value={p.providerId}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400" htmlFor="acct-label">
                  Profile Label
                </label>
                <input
                  id="acct-label"
                  type="text"
                  placeholder="e.g., Antigravity #1"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  className="mt-1 w-full rounded border border-white/[0.09] bg-[#0b0d10] px-2.5 py-1.5 text-xs text-zinc-100"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400" htmlFor="acct-hint">
                  Display Note / Email Label (optional — label only)
                </label>
                <input
                  id="acct-hint"
                  type="text"
                  placeholder="Optional note or email label"
                  value={newHint}
                  onChange={(e) => setNewHint(e.target.value)}
                  className="mt-1 w-full rounded border border-white/[0.09] bg-[#0b0d10] px-2.5 py-1.5 text-xs text-zinc-100"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400" htmlFor="acct-auth-mode">
                  Auth Mode
                </label>
                <select
                  id="acct-auth-mode"
                  value={newAuthMode}
                  onChange={(e) => setNewAuthMode(e.target.value as AccountAuthMode)}
                  className="mt-1 w-full rounded border border-white/[0.09] bg-[#0b0d10] px-2.5 py-1.5 text-xs text-zinc-100"
                >
                  <option value="cli-managed">CLI Managed (Default)</option>
                  <option value="cli-profile-dir">Isolated Profile Directory</option>
                  <option value="env-var-ref">Environment Var Config</option>
                </select>
              </div>
            </div>

            {newAuthMode === 'cli-profile-dir' && (
              <div className="mt-3 flex gap-2">
                <input
                  type="text"
                  placeholder="Isolated profile directory path"
                  value={newProfilePath}
                  onChange={(e) => setNewProfilePath(e.target.value)}
                  className="w-full rounded border border-white/[0.09] bg-[#0b0d10] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
                />
                <button
                  type="button"
                  onClick={() =>
                    void onBrowseDirectory().then((dir) => {
                      if (dir) setNewProfilePath(dir);
                    })
                  }
                  className="rounded border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.08]"
                >
                  Browse
                </button>
              </div>
            )}

            <div className="mt-3 rounded border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-[11px] text-zinc-300">
              {providerIsolationNote(newProviderId)}
            </div>

            <div className="mt-3 flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded bg-sky-500 px-3 py-1.5 text-xs font-medium text-zinc-950 hover:bg-sky-400"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Account Profile
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {accounts.length === 0 ? (
              <div className="rounded-lg border border-white/[0.07] bg-[#11141b] p-6 text-center text-xs text-zinc-500">
                No account profiles registered yet. Add your Antigravity, Gemini CLI, or OpenCode
                account profiles above to associate them with terminals and conversations.
              </div>
            ) : (
              accounts.map((account) => (
                <div
                  key={account.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-[#11141b] p-3.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-3.5 w-3.5 text-sky-400" />
                      <span className="text-xs font-semibold text-zinc-100">{account.label}</span>
                      <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                        {account.providerId}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
                          account.availability === 'available'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : account.availability === 'rate_limited' ||
                                account.availability === 'unauthenticated'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {account.availability === 'available' ? (
                          <CheckCircle2 className="h-2.5 w-2.5" />
                        ) : (
                          <ShieldAlert className="h-2.5 w-2.5" />
                        )}
                        {formatAvailabilityLabel(account.availability)}
                      </span>
                      {account.authMode !== 'cli-profile-dir' && (
                        <span className="rounded bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-zinc-400">
                          Label only · active CLI auth
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-zinc-500">
                      {account.identifierHint ? `${account.identifierHint} · ` : ''}
                      {account.authMode}
                      {account.profilePath ? ` (${account.profilePath})` : ''}
                      {account.availabilityDetail ? ` · ${account.availabilityDetail}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void checkAccountStatus(account.id)}
                      className="rounded border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/[0.08]"
                    >
                      Check Status
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLoginAccount(account)}
                      className="rounded border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/[0.08]"
                    >
                      CLI Login
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLaunchProvider(account.providerId, account.id)}
                      title={
                        account.authMode === 'cli-profile-dir' &&
                        (account.providerId === 'opencode' || account.providerId === 'gemini-cli')
                          ? 'Launch CLI with isolated profile directory environment'
                          : 'Launch provider CLI using active CLI authentication'
                      }
                      className="inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-xs font-medium text-zinc-950 hover:bg-sky-400"
                    >
                      <Play className="h-3 w-3" />
                      {account.authMode === 'cli-profile-dir' &&
                      (account.providerId === 'opencode' || account.providerId === 'gemini-cli')
                        ? 'Launch Isolated'
                        : 'Launch CLI'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${account.label}`}
                      onClick={() => void removeAccount(account.id)}
                      className="rounded border border-white/[0.08] p-1 text-zinc-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'conversations' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#11141b] p-4">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Native Conversation Discovery & Resumption
              </h2>
              <p className="mt-1 text-xs text-zinc-500">
                Conversations remain independent of accounts. Antigravity cross-account `/resume`
                can target another authenticated account while preserving original provenance.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {providers
                .filter((p) => p.capabilities.supportsConversationDiscovery && p.installed)
                .map((p) => (
                  <button
                    key={p.providerId}
                    type="button"
                    onClick={() =>
                      void discoverConversations(p.providerId, activeProject?.rootPath)
                    }
                    className="inline-flex items-center gap-1.5 rounded border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/[0.08]"
                  >
                    <Search className="h-3.5 w-3.5 text-sky-400" />
                    Discover {p.displayName}
                  </button>
                ))}
            </div>
          </div>

          {Object.entries(discoveredByProvider).map(([providerId, items]) => (
            <section
              key={providerId}
              className="rounded-lg border border-white/[0.07] bg-[#11141b] p-4"
            >
              <h3 className="text-xs font-semibold text-zinc-200">
                Discovered Native Sessions ({providerId}) — {items.length}
              </h3>
              {items.length === 0 ? (
                <p className="mt-2 text-xs text-zinc-500">
                  No native conversations returned by CLI discovery.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-white/[0.05]">
                  {items.map((item) => {
                    const providerAccounts = accounts.filter((a) => a.providerId === providerId);
                    const selectedAcctId =
                      resumeAccountByConvo[item.nativeConversationId] ??
                      providerAccounts[0]?.id ??
                      '';
                    return (
                      <li
                        key={item.nativeConversationId}
                        className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-zinc-200">{item.title}</div>
                          <div className="font-mono text-[11px] text-zinc-500">
                            {item.nativeConversationId}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {providerAccounts.length > 0 && (
                            <select
                              aria-label={`Account for ${item.nativeConversationId}`}
                              value={selectedAcctId}
                              onChange={(e) =>
                                setResumeAccountByConvo((prev) => ({
                                  ...prev,
                                  [item.nativeConversationId]: e.target.value,
                                }))
                              }
                              className="rounded border border-white/[0.09] bg-[#0b0d10] px-2 py-1 text-xs text-zinc-200"
                            >
                              <option value="">Default CLI account</option>
                              {providerAccounts.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.label}
                                </option>
                              ))}
                            </select>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void resumeConversation({
                                providerId,
                                nativeConversationId: item.nativeConversationId,
                                accountProfileId: selectedAcctId || null,
                                workingDirectory:
                                  item.workingDirectory ??
                                  activeProject?.rootPath ??
                                  '.',
                                projectId: activeProject?.id ?? null,
                                title: item.title,
                              }).then((term) => {
                                if (term) onNavigateToTerminals();
                              })
                            }
                            className="inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-xs font-medium text-zinc-950 hover:bg-sky-400"
                          >
                            <Play className="h-3 w-3" />
                            Resume
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}

          <section className="rounded-lg border border-white/[0.07] bg-[#11141b] p-4">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <MessageSquare className="h-3.5 w-3.5 text-sky-400" />
              Tracked AgentMultiplexer Conversations ({conversations.length})
            </h3>
            {conversations.length === 0 ? (
              <p className="mt-2 text-xs text-zinc-500">
                No agent conversations launched yet. Launching a provider session records its
                independent conversation metadata here.
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-white/[0.05]">
                {conversations.map((convo) => {
                  const origAcct = accounts.find((a) => a.id === convo.originalAccountId)?.label;
                  const currAcct = accounts.find((a) => a.id === convo.currentAccountId)?.label;
                  return (
                    <li key={convo.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-zinc-200">{convo.title}</div>
                        <div className="truncate font-mono text-[11px] text-zinc-500">
                          {convo.providerId} · {convo.nativeConversationId ?? 'interactive-session'} ·{' '}
                          {convo.workingDirectory}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          Original account: {origAcct ?? 'default'} · Current account:{' '}
                          {currAcct ?? 'default'}
                        </div>
                      </div>
                      <span className="rounded border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                        {convo.lastKnownState}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
