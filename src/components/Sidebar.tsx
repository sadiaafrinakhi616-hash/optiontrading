import React from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CandlestickChart,
  Handshake,
  LogIn,
  Maximize2,
  Minimize2,
  ReceiptText,
  Settings,
  ShieldCheck,
  Trophy,
  UserCheck,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { UserProfile } from '../shared/auth';
import { isOwnerAdminEmail } from '../shared/auth';
import { getUiText, type PlatformLanguage } from '../utils/platformSettings';

export type NavTab =
  | 'trade'
  | 'deposit'
  | 'withdraw'
  | 'transactions'
  | 'leaderboard'
  | 'profile'
  | 'auth';

interface SidebarProps {
  activeTab: NavTab;
  leaderboardOpen?: boolean;
  settingsOpen?: boolean;
  onToggleSettings?: () => void;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  language?: PlatformLanguage;
  onSelectTab: (tab: NavTab) => void;
  onOpenAdmin: () => void;
  onOpenAffiliate?: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  activeTradesCount: number;
  user: UserProfile | null;
  onNavigateAuth: (mode: 'login' | 'signup') => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  leaderboardOpen = false,
  settingsOpen = false,
  onToggleSettings,
  soundEnabled = true,
  onToggleSound,
  isFullscreen = false,
  onToggleFullscreen,
  language = 'en',
  onSelectTab,
  onOpenAdmin,
  onOpenAffiliate,
  mobileOpen,
  onCloseMobile,
  activeTradesCount,
  user,
  onNavigateAuth,
}) => {
  const labels = getUiText(language);
  const canAccessAdmin = isOwnerAdminEmail(user?.email);

  const navItems: {
    id: NavTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    hoverIconClass: string;
  }[] = [
    { id: 'trade', label: labels.trade, icon: CandlestickChart, hoverIconClass: 'group-hover:text-[#00e676]' },
    { id: 'deposit', label: labels.deposit, icon: ArrowDownToLine, hoverIconClass: 'group-hover:text-[#2ee68a]' },
    { id: 'withdraw', label: labels.withdraw, icon: ArrowUpFromLine, hoverIconClass: 'group-hover:text-[#38bdf8]' },
    { id: 'transactions', label: labels.transactions, icon: ReceiptText, hoverIconClass: 'group-hover:text-white' },
    { id: 'leaderboard', label: labels.leaderboard, icon: Trophy, hoverIconClass: 'group-hover:text-amber-400' },
    { id: 'profile', label: labels.profile, icon: UserCheck, hoverIconClass: 'group-hover:text-violet-300' },
  ];

  const handleSelect = (tab: NavTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const navContent = (
    <nav aria-label="Primary Navigation" className="flex flex-col gap-1.5 2xl:gap-2 p-1.5 2xl:p-2 flex-1 min-h-0">
      {navItems.map((item) => {
        const Icon = item.icon;
        const isActive =
          item.id === 'leaderboard'
            ? leaderboardOpen
            : (activeTab === item.id &&
                !(item.id === 'trade' && (leaderboardOpen || settingsOpen))) ||
              (item.id === 'profile' && activeTab === 'auth');
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => handleSelect(item.id)}
            aria-label={item.label}
            aria-current={isActive ? 'page' : undefined}
            className={`group relative overflow-hidden flex lg:flex-col items-center lg:justify-center gap-3 lg:gap-1 px-3 py-2.5 lg:px-1 lg:py-2 2xl:py-2.5 rounded-xl text-left lg:text-center transition-all duration-150 cursor-pointer whitespace-nowrap lg:whitespace-normal shrink-0 active:translate-y-[0.5px] active:scale-[0.985] ${
              isActive
                ? 'bg-gradient-to-b from-[#103823] via-[#092115] to-[#05120b] text-[#00e676] border border-[#00e676]/55 shadow-[inset_0_1px_0_rgba(134,239,172,0.34),0_0_0_1px_rgba(0,200,83,0.12),0_8px_20px_rgba(0,200,83,0.2)]'
                : 'bg-gradient-to-b from-[#161c26]/90 via-[#10141c]/90 to-[#0a0d12]/95 text-slate-300 border border-white/[0.065] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_3px_10px_rgba(0,0,0,0.48)] hover:from-[#1d2533] hover:via-[#141a24] hover:to-[#0d1118] hover:text-white hover:border-white/[0.15] hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_6px_14px_rgba(0,0,0,0.6)] hover:-translate-y-[0.5px]'
            }`}
          >
            {/* Subtle top glass sheen */}
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-1.5 top-0 h-px rounded-full ${
                isActive
                  ? 'bg-gradient-to-r from-transparent via-[#69f0ae]/65 to-transparent'
                  : 'bg-gradient-to-r from-transparent via-white/15 to-transparent opacity-60 group-hover:opacity-100'
              }`}
            />

            {/* Crisp emerald edge bar for active state */}
            {isActive && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-0 top-2 bottom-2 lg:top-2.5 lg:bottom-2.5 w-[2.5px] rounded-r-full bg-[#00e676] shadow-[0_0_10px_rgba(0,230,118,0.85)]"
              />
            )}

            <span
              className={`w-7 h-7 2xl:w-8 2xl:h-8 rounded-lg flex items-center justify-center shrink-0 transition-all duration-150 ${
                isActive
                  ? 'bg-[#00e676]/16 text-[#00e676] ring-1 ring-[#00e676]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
                  : `bg-white/[0.035] text-slate-300 ring-1 ring-white/[0.05] group-hover:bg-white/[0.08] group-hover:ring-white/[0.12] ${item.hoverIconClass}`
              }`}
            >
              <Icon className="w-[15px] h-[15px] 2xl:w-[17px] 2xl:h-[17px] shrink-0" aria-hidden="true" />
            </span>

            <span
              className={`text-[13px] lg:text-[8.5px] 2xl:text-[9.5px] font-semibold tracking-tight lg:w-full lg:px-0.5 leading-none lg:leading-[1.14] whitespace-nowrap lg:whitespace-normal lg:text-center transition-colors ${
                isActive ? 'text-[#5cffad]' : 'text-slate-300 group-hover:text-white'
              }`}
            >
              {item.label}
            </span>

            {item.id === 'trade' && activeTradesCount > 0 && (
              <span className="ml-auto lg:ml-0 lg:absolute lg:top-1 lg:right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#00e676] text-[#04140a] text-[9.5px] font-extrabold font-mono tabular-nums flex items-center justify-center ring-2 ring-[#0b1610] shadow-[0_0_8px_rgba(0,230,118,0.45)]">
                {activeTradesCount}
              </span>
            )}
            {item.id === 'profile' && user && user.kycStatus !== 'VERIFIED' && (
              <span
                aria-hidden="true"
                className={`ml-auto lg:ml-0 lg:absolute lg:top-1.5 lg:right-1.5 w-2 h-2 rounded-full ring-2 ring-[#10141c] ${
                  user.kycStatus === 'PENDING_REVIEW' ? 'bg-amber-400' : 'bg-slate-400'
                }`}
              />
            )}
          </button>
        );
      })}

      {/* Bottom Utility Cluster matching Quotex Sidebar (Fullscreen, Sound, Settings + Owner Admin) */}
      <div className="mt-auto pt-2.5 border-t border-white/[0.06] flex flex-col gap-1.5">
        <div className="grid grid-cols-3 lg:grid-cols-2 gap-1.5 px-0.5">
          {onToggleFullscreen && (
            <button
              type="button"
              data-testid="sidebar-fullscreen-btn"
              onClick={onToggleFullscreen}
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              aria-pressed={isFullscreen}
              className="btn-3d-black h-9 rounded-lg flex items-center justify-center text-slate-300 hover:text-white transition-all cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Maximize2 className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          )}

          {onToggleSound && (
            <button
              type="button"
              data-testid="sidebar-sound-btn"
              onClick={onToggleSound}
              title={soundEnabled ? 'Mute sound' : 'Unmute sound'}
              aria-label={soundEnabled ? 'Mute trade sounds' : 'Unmute trade sounds'}
              aria-pressed={!soundEnabled}
              className={`btn-3d-black h-9 rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                soundEnabled
                  ? 'text-slate-200 hover:text-white'
                  : 'text-slate-500 hover:text-white'
              }`}
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4" aria-hidden="true" />
              ) : (
                <VolumeX className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          )}

          {onToggleSettings && (
            <button
              type="button"
              data-testid="sidebar-settings-btn"
              onClick={() => {
                onToggleSettings();
                onCloseMobile();
              }}
              title={labels.settings}
              aria-label="Open platform settings"
              aria-pressed={settingsOpen}
              className={`h-9 rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                settingsOpen
                  ? 'bg-gradient-to-b from-[#0b2540] to-[#061424] text-white border border-[#0ea5e9]/50 shadow-[inset_0_1px_0_rgba(56,189,248,0.25),0_4px_12px_rgba(2,132,199,0.25)]'
                  : 'btn-3d-black text-slate-300 hover:text-white'
              }`}
            >
              <Settings className="w-4 h-4" aria-hidden="true" />
            </button>
          )}

          {canAccessAdmin && (
            <button
              type="button"
              data-testid="sidebar-admin-btn"
              onClick={() => {
                onOpenAdmin();
                onCloseMobile();
              }}
              title={labels.admin}
              aria-label="Open owner admin panel"
              className="btn-3d-black hidden lg:flex h-9 rounded-lg items-center justify-center text-slate-300 hover:text-white transition-all cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {onOpenAffiliate && (
          <button
            type="button"
            data-testid="sidebar-affiliate-btn"
            onClick={() => {
              onOpenAffiliate();
              onCloseMobile();
            }}
            title="Partner Program"
            aria-label="Open affiliate partner program"
            className="group w-full flex lg:flex-col items-center lg:justify-center gap-3 lg:gap-1 px-3 py-2 lg:px-1 lg:py-2 rounded-xl text-left lg:text-center bg-gradient-to-b from-[#161c26]/90 to-[#0a0d12]/95 hover:from-[#103823]/80 hover:to-[#06150d] text-slate-300 hover:text-[#5cffad] border border-white/[0.065] hover:border-[#00c853]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_3px_10px_rgba(0,0,0,0.45)] transition-all duration-150 cursor-pointer active:scale-[0.985]"
          >
            <span className="w-6 h-6 rounded-lg bg-white/[0.035] group-hover:bg-[#00e676]/15 ring-1 ring-white/[0.05] group-hover:ring-[#00e676]/30 flex items-center justify-center shrink-0 transition-all">
              <Handshake className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </span>
            <span className="text-[13px] lg:text-[9px] font-semibold tracking-[0.01em] leading-none whitespace-nowrap">
              Partners
            </span>
          </button>
        )}

        {canAccessAdmin && (
          <button
            type="button"
            data-testid="mobile-drawer-admin-btn"
            onClick={() => {
              onOpenAdmin();
              onCloseMobile();
            }}
            className="lg:hidden w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-left text-slate-400 hover:text-white hover:bg-white/[0.05] border border-transparent transition-colors cursor-pointer whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-[13px] font-medium leading-none whitespace-nowrap">
              {labels.admin}
            </span>
          </button>
        )}
      </div>
    </nav>
  );

  return (
    <>
      {/* Desktop rail */}
      <aside className="hidden lg:flex lg:flex-col w-[84px] 2xl:w-[94px] shrink-0 bg-gradient-to-r from-[#0b0e14] via-[#070a0f] to-[#050709] border-r border-white/[0.08] shadow-[6px_0_24px_rgba(0,0,0,0.8),inset_-1px_0_0_rgba(255,255,255,0.04)]">
        {navContent}
      </aside>

      {/* Mobile slide-over */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[80vw] bg-gradient-to-b from-[#0f131b] via-[#080b10] to-[#050709] border-r border-white/[0.1] shadow-[12px_0_32px_rgba(0,0,0,0.9)] flex flex-col h-full z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-white/[0.07]">
              <span
                className="text-base font-bold text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Navigation
              </span>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close navigation menu"
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {navContent}
            {!user && (
              <div className="p-3 border-t border-white/[0.07] flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onNavigateAuth('login');
                    onCloseMobile();
                  }}
                  className="h-10 rounded-xl bg-[#0b0e11] hover:bg-white/[0.06] border border-white/[0.1] text-xs font-semibold text-white flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                  <span>Log In</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onNavigateAuth('signup');
                    onCloseMobile();
                  }}
                  className="h-10 rounded-xl bg-[#00c853] hover:bg-[#00e676] text-[#04140a] text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                  <span>Sign Up</span>
                </button>
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
};

