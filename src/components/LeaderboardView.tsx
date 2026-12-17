import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Clock, User, X } from 'lucide-react';
import type { UserProfile } from '../shared/auth';
import {
  formatLeaderboardResetCountdown,
  getLeaderboardWindowBounds,
  normalizeLeaderboardCountryCode,
} from '../shared/leaderboard';
import { formatCurrency, type LeaderboardEntry } from '../shared/trading';

interface LeaderboardViewProps {
  entries: LeaderboardEntry[];
  user?: UserProfile | null;
  resetAtMs?: number;
  clockOffsetMs?: number;
  onAutoRefresh?: () => void;
  onClose?: () => void;
}

const SUPPORTED_SVG_FLAG_CODES = new Set([
  'BD', 'AE', 'IN', 'SY', 'PK', 'CO', 'VE', 'BR', 'GB', 'US',
  'ID', 'MY', 'TR', 'SA', 'EG', 'NG', 'PH', 'VN', 'DE', 'FR',
  'ZA', 'RU', 'JP', 'KR', 'CN',
]);

function resolveCountryCode(country?: string | null): string {
  const normalized = normalizeLeaderboardCountryCode(country);
  return normalized.length === 2 ? normalized : 'BD';
}

function toNumericUserCode(user?: UserProfile | null): string {
  if (!user?.id) return '#97112216';
  let hash = 0;
  for (let i = 0; i < user.id.length; i += 1) {
    hash = (hash * 31 + user.id.charCodeAt(i)) >>> 0;
  }
  const padded = String(10000000 + (hash % 89999999));
  return `#${padded}`;
}

function formatLeaderboardProfit(amount: number): string {
  return amount > 0 ? `+${formatCurrency(amount)}` : formatCurrency(amount);
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const CountryFlagCircle: React.FC<{ code: string; className?: string }> = ({
  code,
  className = 'w-7 h-7',
}) => {
  const c = resolveCountryCode(code);
  const uid = useId().replace(/:/g, '');
  const clipId = `flag-clip-${c}-${uid}`;
  const glossId = `flag-gloss-${c}-${uid}`;

  return (
    <svg
      viewBox="0 0 24 24"
      className={`${className} rounded-full shrink-0 ring-2 ring-[#07090e] shadow-[0_3px_8px_rgba(0,0,0,0.85)] bg-[#141a26]`}
      aria-label={`${c} flag`}
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="12" cy="12" r="12" />
        </clipPath>
        <radialGradient id={glossId} cx="32%" cy="24%" r="72%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.34" />
          <stop offset="48%" stopColor="#ffffff" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.28" />
        </radialGradient>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {c === 'BD' && (
          <>
            <rect width="24" height="24" fill="#006a4e" />
            <circle cx="11" cy="12" r="5.2" fill="#f42a41" />
          </>
        )}
        {c === 'AE' && (
          <>
            <rect x="0" y="0" width="24" height="8" fill="#00732f" />
            <rect x="0" y="8" width="24" height="8" fill="#ffffff" />
            <rect x="0" y="16" width="24" height="8" fill="#000000" />
            <rect x="0" y="0" width="7" height="24" fill="#ff0000" />
          </>
        )}
        {c === 'IN' && (
          <>
            <rect x="0" y="0" width="24" height="8" fill="#ff9933" />
            <rect x="0" y="8" width="24" height="8" fill="#ffffff" />
            <rect x="0" y="16" width="24" height="8" fill="#138808" />
            <circle cx="12" cy="12" r="2.7" fill="none" stroke="#000080" strokeWidth="1.1" />
            <circle cx="12" cy="12" r="0.8" fill="#000080" />
          </>
        )}
        {c === 'SY' && (
          <>
            <rect x="0" y="0" width="24" height="8" fill="#ce1126" />
            <rect x="0" y="8" width="24" height="8" fill="#ffffff" />
            <rect x="0" y="16" width="24" height="8" fill="#000000" />
            <circle cx="9" cy="12" r="1.4" fill="#007a3d" />
            <circle cx="15" cy="12" r="1.4" fill="#007a3d" />
          </>
        )}
        {c === 'PK' && (
          <>
            <rect x="0" y="0" width="24" height="24" fill="#01411c" />
            <rect x="0" y="0" width="6.5" height="24" fill="#ffffff" />
            <circle cx="14.8" cy="12" r="4.5" fill="#ffffff" />
            <circle cx="16.2" cy="11.2" r="3.8" fill="#01411c" />
          </>
        )}
        {c === 'CO' && (
          <>
            <rect x="0" y="0" width="24" height="12" fill="#fcd116" />
            <rect x="0" y="12" width="24" height="6" fill="#003893" />
            <rect x="0" y="18" width="24" height="6" fill="#ce1126" />
          </>
        )}
        {c === 'VE' && (
          <>
            <rect x="0" y="0" width="24" height="8" fill="#ffcc00" />
            <rect x="0" y="8" width="24" height="8" fill="#00247d" />
            <rect x="0" y="16" width="24" height="8" fill="#cf142b" />
            <circle cx="8.5" cy="12.5" r="0.7" fill="#ffffff" />
            <circle cx="10.8" cy="11.2" r="0.7" fill="#ffffff" />
            <circle cx="13.2" cy="11.2" r="0.7" fill="#ffffff" />
            <circle cx="15.5" cy="12.5" r="0.7" fill="#ffffff" />
          </>
        )}
        {c === 'BR' && (
          <>
            <rect width="24" height="24" fill="#009c3b" />
            <polygon points="12,3 21,12 12,21 3,12" fill="#ffdf00" />
            <circle cx="12" cy="12" r="4.2" fill="#002776" />
          </>
        )}
        {c === 'GB' && (
          <>
            <rect width="24" height="24" fill="#012169" />
            <path d="M0,0 L24,24 M24,0 L0,24" stroke="#ffffff" strokeWidth="4" />
            <path d="M0,0 L24,24 M24,0 L0,24" stroke="#c8102e" strokeWidth="2" />
            <path d="M12,0 V24 M0,12 H24" stroke="#ffffff" strokeWidth="6" />
            <path d="M12,0 V24 M0,12 H24" stroke="#c8102e" strokeWidth="3.5" />
          </>
        )}
        {c === 'US' && (
          <>
            <rect width="24" height="24" fill="#ffffff" />
            <rect y="0" width="24" height="3.5" fill="#b22234" />
            <rect y="7" width="24" height="3.5" fill="#b22234" />
            <rect y="14" width="24" height="3.5" fill="#b22234" />
            <rect y="20.5" width="24" height="3.5" fill="#b22234" />
            <rect width="12" height="12" fill="#3c3b6e" />
          </>
        )}
        {c === 'ID' && (
          <>
            <rect x="0" y="0" width="24" height="12" fill="#ce1126" />
            <rect x="0" y="12" width="24" height="12" fill="#ffffff" />
          </>
        )}
        {c === 'MY' && (
          <>
            <rect width="24" height="24" fill="#ffffff" />
            <rect y="0" width="24" height="3.5" fill="#cc0001" />
            <rect y="7" width="24" height="3.5" fill="#cc0001" />
            <rect y="14" width="24" height="3.5" fill="#cc0001" />
            <rect y="20.5" width="24" height="3.5" fill="#cc0001" />
            <rect width="12" height="12" fill="#010066" />
            <circle cx="6.2" cy="6" r="3" fill="#ffcc00" />
            <circle cx="7.4" cy="6" r="2.4" fill="#010066" />
          </>
        )}
        {c === 'TR' && (
          <>
            <rect width="24" height="24" fill="#e30a17" />
            <circle cx="10.2" cy="12" r="4.6" fill="#ffffff" />
            <circle cx="11.8" cy="12" r="3.7" fill="#e30a17" />
            <polygon points="15.2,12 17.5,10.9 16.8,13.1 16.8,10.9 17.5,13.1" fill="#ffffff" />
          </>
        )}
        {c === 'SA' && (
          <>
            <rect width="24" height="24" fill="#006c35" />
            <rect x="5" y="9" width="14" height="2.2" rx="1" fill="#ffffff" />
            <rect x="6" y="14" width="12" height="1.8" rx="0.9" fill="#ffffff" />
          </>
        )}
        {c === 'EG' && (
          <>
            <rect x="0" y="0" width="24" height="8" fill="#ce1126" />
            <rect x="0" y="8" width="24" height="8" fill="#ffffff" />
            <rect x="0" y="16" width="24" height="8" fill="#000000" />
            <circle cx="12" cy="12" r="2.1" fill="#c09300" />
          </>
        )}
        {c === 'NG' && (
          <>
            <rect x="0" y="0" width="8" height="24" fill="#008751" />
            <rect x="8" y="0" width="8" height="24" fill="#ffffff" />
            <rect x="16" y="0" width="8" height="24" fill="#008751" />
          </>
        )}
        {c === 'PH' && (
          <>
            <rect x="0" y="0" width="24" height="12" fill="#0038a8" />
            <rect x="0" y="12" width="24" height="12" fill="#ce1126" />
            <polygon points="0,0 11,12 0,24" fill="#ffffff" />
            <circle cx="4.5" cy="12" r="2.2" fill="#fcd116" />
          </>
        )}
        {c === 'VN' && (
          <>
            <rect width="24" height="24" fill="#da251d" />
            <polygon points="12,6 13.7,10.6 18.5,10.6 14.6,13.4 16.1,18 12,15.2 7.9,18 9.4,13.4 5.5,10.6 10.3,10.6" fill="#ffff00" />
          </>
        )}
        {c === 'DE' && (
          <>
            <rect x="0" y="0" width="24" height="8" fill="#000000" />
            <rect x="0" y="8" width="24" height="8" fill="#dd0000" />
            <rect x="0" y="16" width="24" height="8" fill="#ffce00" />
          </>
        )}
        {c === 'FR' && (
          <>
            <rect x="0" y="0" width="8" height="24" fill="#0055a4" />
            <rect x="8" y="0" width="8" height="24" fill="#ffffff" />
            <rect x="16" y="0" width="8" height="24" fill="#ef4135" />
          </>
        )}
        {c === 'ZA' && (
          <>
            <rect x="0" y="0" width="24" height="12" fill="#e03c31" />
            <rect x="0" y="12" width="24" height="12" fill="#001489" />
            <path d="M0,2 L10,12 L0,22" fill="none" stroke="#ffffff" strokeWidth="5" />
            <path d="M0,4 L9,12 L0,20" fill="none" stroke="#007749" strokeWidth="3.2" />
            <polygon points="0,5 7,12 0,19" fill="#000000" />
          </>
        )}
        {c === 'RU' && (
          <>
            <rect x="0" y="0" width="24" height="8" fill="#ffffff" />
            <rect x="0" y="8" width="24" height="8" fill="#0039a6" />
            <rect x="0" y="16" width="24" height="8" fill="#d52b1e" />
          </>
        )}
        {c === 'JP' && (
          <>
            <rect width="24" height="24" fill="#ffffff" />
            <circle cx="12" cy="12" r="5.2" fill="#bc002d" />
          </>
        )}
        {c === 'KR' && (
          <>
            <rect width="24" height="24" fill="#ffffff" />
            <path d="M12,7 A5,5 0 0,1 12,17 A2.5,2.5 0 0,1 12,12 A2.5,2.5 0 0,0 12,7" fill="#cd2e3a" />
            <path d="M12,17 A5,5 0 0,1 12,7 A2.5,2.5 0 0,1 12,12 A2.5,2.5 0 0,0 12,17" fill="#0047a0" />
          </>
        )}
        {c === 'CN' && (
          <>
            <rect width="24" height="24" fill="#de2910" />
            <polygon points="6.5,5 7.4,7.6 10.1,7.6 7.9,9.2 8.8,11.8 6.5,10.2 4.2,11.8 5.1,9.2 2.9,7.6 5.6,7.6" fill="#ffde00" />
          </>
        )}
        {!SUPPORTED_SVG_FLAG_CODES.has(c) && (
          <>
            <rect width="24" height="24" fill="#1e293b" />
            <text
              x="12"
              y="15"
              textAnchor="middle"
              fill="#e2e8f0"
              fontSize="8.5"
              fontWeight="700"
              fontFamily="sans-serif"
            >
              {c}
            </text>
          </>
        )}
        {/* Subtle 3D spherical lighting overlay */}
        <circle cx="12" cy="12" r="12" fill={`url(#${glossId})`} />
      </g>
    </svg>
  );
};

interface AvatarStyle {
  kind: 'silhouette' | 'monogram';
  bg: string;
  label?: string;
  accent?: string;
}

const AVATAR_STYLES: Record<string, AvatarStyle> = {
  '#93349294': { kind: 'monogram', bg: 'from-amber-400 via-orange-600 to-rose-800', label: '94', accent: 'text-amber-50' },
  '#85239715': { kind: 'monogram', bg: 'from-rose-500 via-red-600 to-rose-900', label: '▶', accent: 'text-[#f8fafc]' },
  'Stone shooter': { kind: 'monogram', bg: 'from-emerald-400 via-teal-600 to-emerald-950', label: 'SS', accent: 'text-emerald-50' },
  'Zafran Wazir': { kind: 'monogram', bg: 'from-amber-400 via-orange-500 to-rose-700', label: 'ZW', accent: 'text-amber-50' },
  'Yuvraj Tech': { kind: 'monogram', bg: 'from-cyan-400 via-sky-600 to-indigo-900', label: 'YT', accent: 'text-cyan-50' },
  'ZARA TRADER': { kind: 'monogram', bg: 'from-fuchsia-500 via-violet-600 to-indigo-900', label: 'ZT', accent: 'text-fuchsia-50' },
  'SSP TRADER': { kind: 'monogram', bg: 'from-lime-400 via-emerald-600 to-teal-900', label: 'SSP', accent: 'text-lime-50' },
};

const ORB_PALETTES = [
  { bg: 'from-cyan-400 via-blue-600 to-indigo-900', accent: 'text-cyan-50' },
  { bg: 'from-violet-400 via-purple-600 to-fuchsia-900', accent: 'text-violet-50' },
  { bg: 'from-amber-300 via-orange-500 to-red-800', accent: 'text-amber-50' },
  { bg: 'from-emerald-400 via-teal-600 to-cyan-900', accent: 'text-emerald-50' },
  { bg: 'from-rose-400 via-pink-600 to-purple-900', accent: 'text-rose-50' },
  { bg: 'from-sky-400 via-indigo-500 to-blue-900', accent: 'text-sky-50' },
  { bg: 'from-lime-400 via-green-600 to-emerald-900', accent: 'text-lime-50' },
];

function extractTraderInitials(name: string): string {
  const cleaned = name.replace(/^#/, '').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  if (/^\d+$/.test(cleaned)) {
    return cleaned.slice(-2);
  }
  return cleaned.slice(0, 2).toUpperCase();
}

const TraderAvatar: React.FC<{ name: string; isCurrentUser?: boolean }> = ({
  name,
  isCurrentUser,
}) => {
  const style = AVATAR_STYLES[name];
  const palette = ORB_PALETTES[hashString(name) % ORB_PALETTES.length];
  const orbShadow =
    'shadow-[0_4px_10px_rgba(0,0,0,0.85),inset_0_2px_3px_rgba(255,255,255,0.45),inset_0_-3px_5px_rgba(0,0,0,0.45)]';

  if (isCurrentUser && !style) {
    const initials = extractTraderInitials(name);
    return (
      <div
        className={`relative w-7 h-7 rounded-full ring-2 ring-[#07090e] bg-gradient-to-br from-emerald-300 via-emerald-500 to-teal-900 flex items-center justify-center shrink-0 text-[10px] font-extrabold text-[#f8fafc] overflow-hidden ${orbShadow}`}
      >
        <span className="pointer-events-none absolute inset-x-1 top-0.5 h-2 rounded-full bg-white/30 blur-[0.5px]" />
        <span className="relative drop-shadow-[0_1px_2px_rgba(0,0,0,0.75)]">
          {initials || <User className="w-4 h-4 text-[#f8fafc] fill-white/90" aria-hidden="true" />}
        </span>
      </div>
    );
  }

  if (style && style.kind === 'monogram') {
    return (
      <div
        className={`relative w-7 h-7 rounded-full ring-2 ring-[#07090e] bg-gradient-to-br ${style.bg} flex items-center justify-center shrink-0 text-[9.5px] font-extrabold tracking-tight overflow-hidden ${orbShadow} ${
          style.accent ?? 'text-[#f8fafc]'
        }`}
      >
        <span className="pointer-events-none absolute inset-x-1 top-0.5 h-2 rounded-full bg-white/30 blur-[0.5px]" />
        <span className="relative drop-shadow-[0_1px_2px_rgba(0,0,0,0.75)]">{style.label}</span>
      </div>
    );
  }

  const initials = extractTraderInitials(name);
  return (
    <div
      className={`relative w-7 h-7 rounded-full ring-2 ring-[#07090e] bg-gradient-to-br ${palette.bg} flex items-center justify-center shrink-0 text-[10px] font-extrabold tracking-tight overflow-hidden ${orbShadow} ${palette.accent}`}
    >
      <span className="pointer-events-none absolute inset-x-1 top-0.5 h-2 rounded-full bg-white/30 blur-[0.5px]" />
      <span className="relative drop-shadow-[0_1px_2px_rgba(0,0,0,0.75)]">
        {initials || <User className="w-4 h-4 text-[#f8fafc] fill-white/90" aria-hidden="true" />}
      </span>
    </div>
  );
};

const RankBadge: React.FC<{ rank: number | null }> = ({ rank }) => {
  if (rank === null) {
    return <span className="text-[13px] font-bold text-rose-400 tabular-nums">-</span>;
  }
  if (rank === 1) {
    return (
      <span
        aria-label="Rank 1"
        className="relative w-6.5 h-6.5 rounded-full bg-gradient-to-b from-[#fef08a] via-[#f59e0b] to-[#92400e] border border-[#fef9c3]/90 shadow-[0_4px_12px_rgba(245,158,11,0.55),inset_0_1px_2px_rgba(255,255,255,0.75)] flex items-center justify-center text-[11.5px] font-black text-[#451a03] tabular-nums"
      >
        1
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span
        aria-label="Rank 2"
        className="relative w-6.5 h-6.5 rounded-full bg-gradient-to-b from-[#f8fafc] via-[#7dd3fc] to-[#1e3a5f] border border-[#e0f2fe]/85 shadow-[0_4px_12px_rgba(56,189,248,0.4),inset_0_1px_2px_rgba(255,255,255,0.85)] flex items-center justify-center text-[11.5px] font-black text-[#082f49] tabular-nums"
      >
        2
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span
        aria-label="Rank 3"
        className="relative w-6.5 h-6.5 rounded-full bg-gradient-to-b from-[#fed7aa] via-[#f97316] to-[#7c2d12] border border-[#ffedd5]/80 shadow-[0_4px_12px_rgba(249,115,22,0.4),inset_0_1px_2px_rgba(255,255,255,0.7)] flex items-center justify-center text-[11.5px] font-black text-[#431407] tabular-nums"
      >
        3
      </span>
    );
  }
  return (
    <span className="w-6 h-6 rounded-md bg-white/[0.04] border border-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] flex items-center justify-center text-[11.5px] font-bold text-slate-300 tabular-nums">
      {rank}
    </span>
  );
};

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  entries,
  user,
  resetAtMs,
  clockOffsetMs = 0,
  onAutoRefresh,
  onClose,
}) => {
  const [showRatingInfo, setShowRatingInfo] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const refreshedForBoundaryRef = useRef<number | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const adjustedNowMs = nowMs + clockOffsetMs;
  const currentWindowBounds = getLeaderboardWindowBounds(adjustedNowMs);
  const isPastPropReset =
    typeof resetAtMs === 'number' && Number.isFinite(resetAtMs) && adjustedNowMs >= resetAtMs;
  const effectiveResetAtMs =
    typeof resetAtMs === 'number' && Number.isFinite(resetAtMs) && !isPastPropReset
      ? resetAtMs
      : currentWindowBounds.nextResetAtMs;
  const remainingResetMs = Math.max(0, effectiveResetAtMs - adjustedNowMs);
  const resetCountdownText = formatLeaderboardResetCountdown(remainingResetMs);

  useEffect(() => {
    if (!onAutoRefresh || typeof resetAtMs !== 'number' || !Number.isFinite(resetAtMs)) {
      return;
    }
    if (adjustedNowMs >= resetAtMs && refreshedForBoundaryRef.current !== currentWindowBounds.periodStartMs) {
      refreshedForBoundaryRef.current = currentWindowBounds.periodStartMs;
      onAutoRefresh();
    }
  }, [adjustedNowMs, resetAtMs, currentWindowBounds.periodStartMs, onAutoRefresh]);

  const effectiveEntries = useMemo(() => {
    if (!isPastPropReset) return entries;
    const current = entries.find((entry) => entry.isCurrentUser);
    if (!current) return [];
    return [
      {
        ...current,
        rank: 0,
        netProfit: 0,
        tradesCount: 0,
        winRate: 0,
        grossProfit24h: 0,
        grossLoss24h: 0,
        turnover24h: 0,
      },
    ];
  }, [entries, isPastPropReset]);

  const userEntry = useMemo(
    () => effectiveEntries.find((entry) => entry.isCurrentUser),
    [effectiveEntries]
  );

  const topProfitEntries = useMemo(() => {
    const profitable = effectiveEntries.filter((entry) => entry.netProfit > 0);
    return profitable.slice(0, 50).map((entry, idx) => ({
      ...entry,
      displayRank: idx + 1,
    }));
  }, [effectiveEntries]);

  const realLiveLossEntries = useMemo(
    () => effectiveEntries.filter((entry) => entry.tradesCount > 0 && entry.netProfit < 0),
    [effectiveEntries]
  );

  const userCode = user?.fullName?.trim() ? user.fullName : toNumericUserCode(user);
  const userCountry = resolveCountryCode(user?.country ?? 'BD');
  const userHasActivity = Boolean(userEntry && userEntry.tradesCount > 0);
  const userProfit = userHasActivity ? (userEntry?.netProfit ?? 0) : 0;
  const userPositionText =
    userEntry && userEntry.tradesCount > 0 && userEntry.netProfit > 0
      ? `#${userEntry.rank}`
      : '-';

  return (
    <section
      aria-label="Top Trader Leaderboard"
      data-testid="leaderboard-panel"
      className="relative h-full w-full bg-[#040508] text-[#f8fafc] flex flex-col overflow-hidden select-none"
    >
      {/* Layered obsidian-black ambient 3D color depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-16 w-72 h-72 rounded-full bg-emerald-500/[0.11] blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-28 -right-20 w-72 h-72 rounded-full bg-cyan-500/[0.10] blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-10 -left-16 w-64 h-64 rounded-full bg-violet-500/[0.09] blur-3xl"
      />

      {/* 3D Sculpted Header */}
      <div className="relative z-10 px-4 sm:px-5 pt-4 pb-3 flex items-start justify-between gap-2 shrink-0 border-b border-white/[0.07] bg-gradient-to-b from-[#0d111a]/95 via-[#080a10]/90 to-transparent">
        <div className="flex items-start gap-2.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to chart"
            className="mt-0.5 w-8 h-8 rounded-full bg-gradient-to-b from-[#1f2738] to-[#0d1119] border border-white/[0.12] border-t-white/[0.24] shadow-[0_6px_14px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.18)] text-slate-200 hover:text-[#f8fafc] hover:brightness-110 active:translate-y-[1px] flex items-center justify-center transition-all cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <h2
              className="text-[18px] sm:text-[19px] font-extrabold text-[#f8fafc] leading-tight tracking-tight truncate drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Top Trader Leaderboard
            </h2>
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              <p className="text-[12px] font-medium text-slate-400 leading-tight whitespace-nowrap shrink-0">
                of the Day ($0 start)
              </p>
              <span
                data-testid="leaderboard-reset-timer"
                title="Resets & refreshes to $0.00 automatically every 24 hours (00:00 UTC) for Live Real Accounts"
                className="inline-flex items-center gap-1.5 text-[10.5px] font-bold font-mono tabular-nums text-[#34f5a8] bg-gradient-to-b from-[#0a2920] to-[#061612] border border-emerald-400/35 border-t-emerald-300/50 shadow-[0_3px_10px_rgba(0,230,118,0.18),inset_0_1px_0_rgba(167,243,208,0.2)] px-2 py-0.5 rounded-md whitespace-nowrap shrink-0"
              >
                <Clock className="w-3 h-3 shrink-0 text-cyan-300" aria-hidden="true" />
                {resetCountdownText}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close leaderboard"
          className="w-8 h-8 rounded-lg bg-gradient-to-b from-[#171d2a] to-[#0c1017] border border-white/[0.1] border-t-white/[0.18] shadow-[0_4px_10px_rgba(0,0,0,0.8)] text-slate-400 hover:text-[#f8fafc] hover:brightness-110 active:translate-y-[1px] flex items-center justify-center transition-all cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* 3D Hero User Card & Interactive Rating Guide */}
      <div className="relative z-10 px-4 sm:px-5 pt-3.5 pb-3 space-y-2.5 shrink-0">
        <div
          data-testid="leaderboard-user-card"
          className="relative overflow-hidden rounded-2xl bg-gradient-to-b from-[#141a27] via-[#0b0f17] to-[#06080d] border border-white/[0.11] border-t-white/[0.22] shadow-[0_14px_30px_-8px_rgba(0,0,0,0.95),0_0_28px_-12px_rgba(16,185,129,0.28),inset_0_1px_0_rgba(255,255,255,0.12)] px-4 py-3.5"
        >
          {/* Iridescent 3D top prism edge */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-emerald-400 via-cyan-400 to-violet-500 opacity-90"
          />

          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <CountryFlagCircle code={userCountry} className="w-8 h-8" />
              <span className="text-[14.5px] font-bold text-[#f8fafc] tracking-tight truncate">
                {userCode}
              </span>
            </div>
            <span
              data-testid="leaderboard-user-live-pnl"
              className={`text-[15.5px] font-extrabold font-mono tabular-nums shrink-0 ${
                userProfit >= 0
                  ? 'text-[#18f294] drop-shadow-[0_0_10px_rgba(24,242,148,0.38)]'
                  : 'text-[#ff5376] drop-shadow-[0_0_10px_rgba(255,83,118,0.35)]'
              }`}
            >
              {userProfit > 0 ? `+${formatCurrency(userProfit)}` : formatCurrency(userProfit)}
            </span>
          </div>

          <div className="border-t border-white/[0.08] my-3" />

          <div className="flex items-center justify-between text-[12.5px]">
            <span className="text-slate-400 font-medium">Your position:</span>
            <span
              data-testid="leaderboard-user-position"
              className="font-extrabold text-[#f8fafc] font-mono tabular-nums px-2.5 py-0.5 rounded-md bg-gradient-to-b from-[#1a2233] to-[#0e131e] border border-cyan-400/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
            >
              {userPositionText}
            </span>
          </div>
        </div>

        <div>
          <button
            type="button"
            onClick={() => setShowRatingInfo((prev) => !prev)}
            aria-expanded={showRatingInfo}
            data-testid="leaderboard-rating-toggle"
            className="w-full bg-gradient-to-b from-[#18294d] via-[#101c36] to-[#091122] hover:brightness-110 active:translate-y-[1px] border border-sky-400/28 border-t-sky-300/45 shadow-[0_8px_18px_rgba(0,0,0,0.85),0_0_20px_-10px_rgba(56,189,248,0.4),inset_0_1px_0_rgba(186,230,253,0.22)] rounded-xl px-4 py-2.5 flex items-center justify-center gap-2.5 transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            {/* 3D Colorful Podium Bar SVG */}
            <svg viewBox="0 0 24 20" className="w-5 h-4 shrink-0 drop-shadow-[0_2px_4px_rgba(0,0,0,0.7)]" aria-hidden="true">
              <defs>
                <linearGradient id="lb-bar-1" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#67e8f9" />
                  <stop offset="100%" stopColor="#0284c7" />
                </linearGradient>
                <linearGradient id="lb-bar-2" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#fde047" />
                  <stop offset="100%" stopColor="#d97706" />
                </linearGradient>
                <linearGradient id="lb-bar-3" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6ee7b7" />
                  <stop offset="100%" stopColor="#059669" />
                </linearGradient>
              </defs>
              <rect x="2" y="9" width="5" height="9" rx="1.2" fill="url(#lb-bar-1)" />
              <rect x="9.5" y="2.5" width="5" height="15.5" rx="1.2" fill="url(#lb-bar-2)" />
              <rect x="17" y="11" width="5" height="7" rx="1.2" fill="url(#lb-bar-3)" />
            </svg>
            <span className="text-[13px] font-bold text-sky-300 whitespace-nowrap shrink-0">
              How does this rating work?
            </span>
          </button>

          {showRatingInfo && (
            <div
              data-testid="leaderboard-rating-info"
              className="mt-2 bg-gradient-to-b from-[#111827] to-[#090d16] border border-sky-400/20 shadow-[0_8px_18px_rgba(0,0,0,0.85)] rounded-xl px-4 py-3 text-xs text-slate-300 leading-relaxed"
            >
              Every 24-hour cycle starts from <strong className="text-[#f8fafc]">$0.00</strong>. Live
              Real Account traders who earn the highest net daily profit appear from{' '}
              <strong className="text-amber-300">#1</strong> downward. Demo trades are excluded.
            </div>
          )}
        </div>
      </div>

      {/* Scrollable 3D Floating Cards List */}
      <div
        data-testid="leaderboard-rows"
        className="relative z-10 flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 pb-4 pt-0.5 space-y-2"
      >
        {topProfitEntries.length === 0 && realLiveLossEntries.length === 0 && (
          <div
            data-testid="leaderboard-empty-state"
            className="py-8 px-4 text-center rounded-2xl border border-dashed border-white/[0.12] bg-gradient-to-b from-[#10141f] to-[#07090e] shadow-inner mt-1"
          >
            <p className="text-sm font-bold text-[#f8fafc]">Fresh 24h cycle ($0.00 start)</p>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              No profitable Live Real Account trades yet in this 24-hour window. Close a winning
              Live trade to rank #1 with your trader name.
            </p>
          </div>
        )}

        {topProfitEntries.map((entry) => {
          const isTop1 = entry.displayRank === 1;
          const isTop2 = entry.displayRank === 2;
          const isTop3 = entry.displayRank === 3;

          let cardSurface =
            'bg-gradient-to-b from-[#111520] via-[#0b0e15] to-[#07090e] border border-white/[0.08] border-t-white/[0.14] shadow-[0_6px_14px_rgba(0,0,0,0.75)] hover:border-white/[0.18]';

          if (isTop1) {
            cardSurface =
              'bg-gradient-to-r from-[#291e07] via-[#151109] to-[#080a0f] border border-amber-400/45 border-t-amber-200/55 shadow-[0_10px_22px_-6px_rgba(245,158,11,0.34),inset_0_1px_0_rgba(254,240,138,0.28)]';
          } else if (isTop2) {
            cardSurface =
              'bg-gradient-to-r from-[#0d202e] via-[#0c131d] to-[#080a0f] border border-cyan-400/38 border-t-cyan-200/45 shadow-[0_8px_18px_-6px_rgba(34,211,238,0.26),inset_0_1px_0_rgba(207,250,254,0.22)]';
          } else if (isTop3) {
            cardSurface =
              'bg-gradient-to-r from-[#27140b] via-[#140e0d] to-[#080a0f] border border-orange-400/38 border-t-orange-200/45 shadow-[0_8px_18px_-6px_rgba(249,115,22,0.26),inset_0_1px_0_rgba(254,215,170,0.22)]';
          }

          if (entry.isCurrentUser) {
            cardSurface =
              'bg-gradient-to-r from-[#072b20] via-[#091b1a] to-[#070a0f] border border-emerald-400/55 border-t-emerald-200/60 shadow-[0_10px_22px_-6px_rgba(24,242,148,0.34),inset_0_1px_0_rgba(167,243,208,0.25)]';
          }

          const profitClass = isTop1
            ? 'text-[#34f5a8] drop-shadow-[0_0_8px_rgba(52,245,168,0.45)]'
            : 'text-[#18f294]';

          return (
            <div
              key={`${entry.displayRank}-${entry.traderName}`}
              data-testid={`leaderboard-row-${entry.displayRank}`}
              className={`py-2.5 px-3 rounded-xl flex items-center justify-between gap-2.5 transition-all ${cardSurface}`}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-7 flex items-center justify-center shrink-0">
                  <RankBadge rank={entry.displayRank} />
                </div>

                <div className="flex items-center -space-x-2 shrink-0">
                  <CountryFlagCircle code={entry.country} />
                  <TraderAvatar name={entry.traderName} isCurrentUser={entry.isCurrentUser} />
                </div>

                <div className="text-[13.5px] font-bold text-[#f8fafc] truncate flex items-center gap-1.5 min-w-0">
                  <span className="truncate">{entry.traderName}</span>
                  {isTop1 && (
                    <span
                      className="text-amber-300 text-xs shrink-0 drop-shadow-[0_0_6px_rgba(251,191,36,0.8)]"
                      aria-hidden="true"
                    >
                      ⚡
                    </span>
                  )}
                </div>
              </div>

              <span
                className={`text-[13.5px] sm:text-[14px] font-extrabold font-mono tabular-nums shrink-0 ${profitClass}`}
              >
                {formatLeaderboardProfit(entry.netProfit)}
              </span>
            </div>
          );
        })}

        {realLiveLossEntries.map((entry, idx) => (
          <div
            key={`loss-${idx}-${entry.traderName}`}
            data-testid={`leaderboard-loss-row-${idx + 1}`}
            className={`py-2.5 px-3 flex items-center justify-between gap-2.5 rounded-xl border ${
              entry.isCurrentUser
                ? 'bg-gradient-to-r from-[#290b15] via-[#14090e] to-[#080a0f] border-rose-500/45 shadow-[0_8px_18px_-6px_rgba(244,63,94,0.28)]'
                : 'bg-gradient-to-b from-[#11131b] to-[#080a0f] border-white/[0.06] shadow-[0_4px_10px_rgba(0,0,0,0.7)]'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-7 flex items-center justify-center shrink-0">
                <RankBadge rank={null} />
              </div>
              <div className="flex items-center -space-x-2 shrink-0">
                <CountryFlagCircle code={entry.country} />
                <TraderAvatar name={entry.traderName} isCurrentUser={entry.isCurrentUser} />
              </div>
              <span className="text-[13.5px] font-semibold text-slate-200 truncate">
                {entry.traderName}
              </span>
            </div>
            <span className="text-[13.5px] sm:text-[14px] font-bold font-mono tabular-nums text-[#ff5376] shrink-0">
              {formatCurrency(entry.netProfit)}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
};
