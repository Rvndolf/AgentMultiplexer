import {
  Bot,
  FolderCode,
  FolderGit2,
  LayoutDashboard,
  ListTodo,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Terminal,
  type LucideIcon,
} from 'lucide-react';
import type { NavSection } from '@shared/constants/ipc';
import type { AppInfo } from '@shared/types';

interface NavItem {
  id: NavSection;
  label: string;
  shortcut: string;
  icon: LucideIcon;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'overview', label: 'Overview', shortcut: '1', icon: LayoutDashboard },
  { id: 'workspace', label: 'Workspace', shortcut: '2', icon: FolderCode },
  { id: 'terminals', label: 'Terminals', shortcut: '3', icon: Terminal },
  { id: 'agents', label: 'Agents', shortcut: '4', icon: Bot },
  { id: 'tasks', label: 'Tasks', shortcut: '5', icon: ListTodo },
  { id: 'projects', label: 'Projects', shortcut: '6', icon: FolderGit2 },
  { id: 'settings', label: 'Settings', shortcut: '7', icon: Settings },
];

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  appInfo: AppInfo | null;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export function Sidebar({
  activeSection,
  onSelectSection,
  appInfo,
  collapsed = false,
  onToggleCollapse,
}: SidebarProps) {
  return (
    <aside
      aria-label="Application sidebar"
      className={`flex h-full shrink-0 flex-col border-r border-white/[0.07] bg-[#0e1116] transition-[width] duration-150 ${
        collapsed ? 'w-14' : 'w-56'
      }`}
    >
      <div
        className={`app-drag-region flex h-12 items-center border-b border-white/[0.06] pt-2 ${
          collapsed ? 'justify-center px-2' : 'justify-between px-3'
        }`}
      >
        <div className="app-no-drag flex items-center gap-2.5 overflow-hidden">
          <div
            title="AgentMultiplexer"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-sky-400/30 bg-sky-500/15 text-xs font-semibold text-sky-300"
          >
            AM
          </div>
          {!collapsed && (
            <div className="flex flex-col truncate">
              <span className="text-xs font-semibold tracking-wide text-zinc-100">
                AgentMultiplexer
              </span>
              <span className="text-[10px] text-zinc-500">Local Workspace</span>
            </div>
          )}
        </div>

        {onToggleCollapse && !collapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
            className="app-no-drag rounded p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
          >
            <PanelLeftClose className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {onToggleCollapse && collapsed && (
        <div className="flex justify-center border-b border-white/[0.06] py-1.5">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Expand sidebar"
            aria-label="Expand sidebar"
            className="rounded p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
          >
            <PanelLeftOpen className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <nav aria-label="Primary navigation" className="flex-1 space-y-0.5 p-2">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              aria-current={isActive ? 'page' : undefined}
              aria-label={collapsed ? item.label : undefined}
              title={collapsed ? `${item.label} (⌘${item.shortcut})` : item.label}
              className={`group relative flex w-full items-center rounded-md py-1.5 text-left text-[13px] transition-colors ${
                collapsed ? 'justify-center px-1.5' : 'justify-between px-2.5'
              } ${
                isActive
                  ? 'bg-white/[0.08] font-medium text-zinc-100'
                  : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
              }`}
            >
              {isActive && collapsed && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-sky-400"
                />
              )}
              <span className="flex items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-sky-400' : 'text-zinc-500 group-hover:text-zinc-300'
                  }`}
                />
                {!collapsed && <span>{item.label}</span>}
              </span>
              {!collapsed && (
                <span className="text-[10px] font-mono text-zinc-600">{item.shortcut}</span>
              )}
            </button>
          );
        })}
      </nav>

      <div
        className={`border-t border-white/[0.06] py-2.5 text-[11px] text-zinc-500 ${
          collapsed ? 'flex justify-center px-2' : 'px-3'
        }`}
      >
        {collapsed ? (
          <span
            title={`Local-only · v${appInfo?.version ?? '0.1.0'}`}
            className="h-2 w-2 rounded-full bg-emerald-400"
          />
        ) : (
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Local-only
            </span>
            <span className="font-mono text-[10px] text-zinc-600">
              v{appInfo?.version ?? '0.1.0'}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
}
