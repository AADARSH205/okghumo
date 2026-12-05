import type { ReactNode } from 'react';
import {
  CalendarCheck2,
  CloudRain,
  Languages,
  LogOut,
  MessageSquare,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  WifiOff,
} from 'lucide-react';
import { CC_TEXT, type Lang, type PrimarySection } from '../../i18n/commandCenterI18n';

interface CommandShellProps {
  lang: Lang;
  onToggleLang: () => void;
  activeSection: PrimarySection;
  onSelectSection: (section: PrimarySection) => void;
  connectionLost: boolean;
  onRefresh: () => void;
  onSignOut: () => void;
  attentionCount: number;
  unreadChatsCount: number;
  children: ReactNode;
}

export default function CommandShell({
  lang,
  onToggleLang,
  activeSection,
  onSelectSection,
  connectionLost,
  onRefresh,
  onSignOut,
  attentionCount,
  unreadChatsCount,
  children,
}: CommandShellProps) {
  const t = CC_TEXT[lang];

  const primaryItems: Array<{
    id: PrimarySection;
    label: string;
    icon: typeof Sun;
    badge?: number;
  }> = [
    { id: 'today', label: t.nav.today, icon: Sun, badge: attentionCount > 0 ? attentionCount : undefined },
    { id: 'bookings', label: t.nav.bookings, icon: CalendarCheck2 },
    { id: 'customers', label: t.nav.customers, icon: MessageSquare, badge: unreadChatsCount > 0 ? unreadChatsCount : undefined },
    { id: 'safety', label: t.nav.safety, icon: ShieldCheck },
    { id: 'changes', label: t.nav.changes, icon: CloudRain },
  ];

  return (
    <div className="min-h-screen bg-[#f8f9fa] text-[#1a1d21]" data-testid="command-center-shell">
      {/* Top utility bar */}
      <div className="sticky top-0 z-30 bg-white border-b border-[#e2e6ea] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#14643a] text-white flex items-center justify-center font-bold text-lg">
            OG
          </div>
          <div>
            <div className="text-[18px] font-bold leading-tight text-[#1a1d21]">{t.brandTitle}</div>
            <div className="text-[14px] text-[#5c6470]">{t.brandSubtitle}</div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleLang}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#d0d7de] bg-white hover:bg-[#f1f3f5] text-[16px] font-semibold text-[#1a1d21] cursor-pointer"
            data-testid="cc-lang-toggle"
          >
            <Languages className="w-5 h-5 text-[#14643a]" aria-hidden="true" />
            <span>{t.langLabel}</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#d0d7de] bg-white hover:bg-[#f1f3f5] text-[16px] font-semibold text-[#1a1d21] cursor-pointer"
            data-testid="cc-refresh-btn"
          >
            <RefreshCw className="w-5 h-5" aria-hidden="true" />
            <span className="hidden sm:inline">{t.refresh}</span>
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#d0d7de] bg-white hover:bg-[#fdeceb] hover:text-[#a61d14] text-[16px] font-semibold text-[#1a1d21] cursor-pointer"
            data-testid="cc-signout-btn"
          >
            <LogOut className="w-5 h-5" aria-hidden="true" />
            <span className="hidden sm:inline">{t.signOut}</span>
          </button>
        </div>
      </div>

      {/* Connectivity Lost Banner (PRD § 7) */}
      {connectionLost && (
        <div
          role="alert"
          data-testid="cc-connection-lost"
          className="bg-[#fdeceb] border-b border-[#f5beba] text-[#a61d14] px-4 sm:px-6 py-3 flex items-center gap-3 text-[16px] font-semibold"
        >
          <WifiOff className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span>{t.connectionLost}</span>
        </div>
      )}

      {/* Mobile Primary Navigation (visible < lg) */}
      <nav
        aria-label="Primary sections"
        className="lg:hidden bg-white border-b border-[#e2e6ea] px-3 py-2 flex overflow-x-auto gap-2"
      >
        {primaryItems.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-[16px] font-semibold cursor-pointer transition-colors ${
                active
                  ? 'bg-[#14643a] text-white'
                  : 'bg-[#f1f3f5] text-[#1a1d21] hover:bg-[#e5e9ed]'
              }`}
            >
              <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[13px] font-bold ${
                    active ? 'bg-white text-[#14643a]' : 'bg-[#a61d14] text-white'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => onSelectSection('settings')}
          aria-current={activeSection === 'settings' ? 'page' : undefined}
          className={`shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-[16px] font-semibold cursor-pointer ${
            activeSection === 'settings'
              ? 'bg-[#1a1d21] text-white'
              : 'bg-[#f1f3f5] text-[#495057]'
          }`}
        >
          <Settings className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span>{t.nav.settings}</span>
        </button>
      </nav>

      <div className="flex max-w-[1440px] mx-auto">
        {/* Persistent Desktop Left Navigation Panel */}
        <aside
          aria-label="Primary navigation"
          className="hidden lg:flex lg:flex-col lg:w-72 shrink-0 bg-white border-r border-[#e2e6ea] min-h-[calc(100vh-65px)] p-4 justify-between"
        >
          <div className="space-y-1.5">
            {primaryItems.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectSection(item.id)}
                  aria-current={active ? 'page' : undefined}
                  data-testid={`cc-nav-${item.id}`}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl text-[17px] font-semibold cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#14643a] text-white shadow-sm'
                      : 'text-[#1a1d21] hover:bg-[#f1f3f5]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[14px] font-bold ${
                        active ? 'bg-white text-[#14643a]' : 'bg-[#fdeceb] text-[#a61d14]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Separated Management / Settings (Restricted Access) */}
          <div className="pt-4 border-t border-[#e2e6ea]">
            <div className="px-4 pb-2 text-[13px] font-semibold uppercase tracking-wide text-[#5c6470]">
              {t.nav.restrictedHint}
            </div>
            <button
              type="button"
              onClick={() => onSelectSection('settings')}
              aria-current={activeSection === 'settings' ? 'page' : undefined}
              data-testid="cc-nav-settings"
              className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-xl text-[16px] font-semibold cursor-pointer transition-colors ${
                activeSection === 'settings'
                  ? 'bg-[#1a1d21] text-white'
                  : 'text-[#495057] hover:bg-[#f1f3f5]'
              }`}
            >
              <Settings className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>{t.nav.settings}</span>
            </button>
          </div>
        </aside>

        {/* Main Workspace Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 space-y-8 min-w-0">
          {children}
        </main>
      </div>
    </div>
  );
}
