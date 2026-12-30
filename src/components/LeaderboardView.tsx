import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Clock, User, X } from 'lucide-react';
import type { UserProfile } from '../shared/auth';
import {
  formatLeaderboardResetCountdown,
  getLeaderboardWindowBounds,
  normalizeLeaderboardCountryCode,
} from '../shared/leaderboard';
import {
  DEFAULT_LEADERBOARD_DISPLAY_LIMIT,
  MAX_LEADERBOARD_DISPLAY_LIMIT,
  formatCurrency,
  type LeaderboardEntry,
} from '../shared/trading';

interface LeaderboardViewProps {
  entries: LeaderboardEntry[];
  user?: UserProfile | null;
  resetAtMs?: number;
  clockOffsetMs?: number;
  maxDisplayCount?: number;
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

const TraderAvatar: React.FC<{
  name: string;
  isCurrentUser?: boolean;
  avatarUrl?: string | null;
}> = ({ name, isCurrentUser, avatarUrl }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const style = AVATAR_STYLES[name];
  const palette = ORB_PALETTES[hashString(name) % ORB_PALETTES.length];
  const orbShadow =
    'shadow-[0_4px_10px_rgba(0,0,0,0.85),inset_0_2px_3px_rgba(255,255,255,0.45),inset_0_-3px_5px_rgba(0,0,0,0.45)]';

  if (avatarUrl && !imgFailed) {
    return (
      <div
        className={`relative w-7 h-7 rounded-full ring-2 ring-[#07090e] bg-[#0b0e14] flex items-center justify-center shrink-0 overflow-hidden ${orbShadow}`}
      >
        <img
          src={avatarUrl}
          alt={name}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover rounded-full"
        />
      </div>
    );
  }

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
        className="w-7 h-7 rounded-full bg-gradient-to-b from-[#fce08b] via-[#e5b342] to-[#a97614] text-[#231502] font-black text-[12px] flex items-center justify-center tabular-nums shadow-[0_2px_10px_rgba(229,179,66,0.38)]"
      >
        1
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span
        aria-label="Rank 2"
        className="w-7 h-7 rounded-full bg-gradient-to-b from-[#e8edf5] via-[#bcc6d6] to-[#7e8b9f] text-[#111827] font-black text-[12px] flex items-center justify-center tabular-nums shadow-[0_2px_10px_rgba(188,198,214,0.25)]"
      >
        2
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span
        aria-label="Rank 3"
        className="w-7 h-7 rounded-full bg-gradient-to-b from-[#e6a360] via-[#bd6e2c] to-[#783e10] text-[#fff7ed] font-black text-[12px] flex items-center justify-center tabular-nums shadow-[0_2px_10px_rgba(189,110,44,0.28)]"
      >
        3
      </span>
    );
  }
  return (
    <span className="w-7 h-7 flex items-center justify-center text-[13px] font-semibold text-slate-500 tabular-nums">
      {rank}
    </span>
  );
};

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  entries,
  user,
  resetAtMs,
  clockOffsetMs = 0,
  maxDisplayCount = DEFAULT_LEADERBOARD_DISPLAY_LIMIT,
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
    typeof resetAtMs === 'number' && Number.isFinite(resetAtMs) && adjustedNowMs >= resetAtMs + 2000;
  const effectiveResetAtMs =
    typeof resetAtMs === 'number' && Number.isFinite(resetAtMs) && adjustedNowMs < resetAtMs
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

  const effectiveMaxDisplay =
    typeof maxDisplayCount === 'number' && Number.isFinite(maxDisplayCount)
      ? Math.min(MAX_LEADERBOARD_DISPLAY_LIMIT, Math.max(1, Math.floor(maxDisplayCount)))
      : DEFAULT_LEADERBOARD_DISPLAY_LIMIT;

  const topProfitEntries = useMemo(() => {
    const profitable = effectiveEntries.filter((entry) => entry.netProfit > 0);
    return profitable.slice(0, effectiveMaxDisplay).map((entry, idx) => ({
      ...entry,
      displayRank: idx + 1,
    }));
  }, [effectiveEntries, effectiveMaxDisplay]);

  const userCode = user?.fullName?.trim() ? user.fullName : toNumericUserCode(user);
  const userCountry = resolveCountryCode(user?.country ?? 'BD');
  const userHasActivity = Boolean(userEntry && userEntry.tradesCount > 0);
  const userProfit = userHasActivity ? (userEntry?.netProfit ?? 0) : 0;
  const userRankedEntry = topProfitEntries.find((entry) => entry.isCurrentUser);
  const userPositionText = userRankedEntry ? `#${userRankedEntry.displayRank}` : '-';

  return (
    <section
      aria-label="Top Trader Leaderboard"
      data-testid="leaderboard-panel"
      className="relative h-full w-full bg-[#06080b] text-[#f8fafc] flex flex-col overflow-hidden select-none"
    >
      {/* Subtle emerald atmospheric edge */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-16 w-64 h-64 rounded-full bg-emerald-500/[0.08] blur-3xl"
      />

      {/* Clean Header */}
      <div className="relative z-10 px-4 sm:px-5 pt-4 pb-3 flex items-start justify-between gap-2 shrink-0 border-b border-white/[0.07] bg-[#080b0f]/95">
        <div className="flex items-start gap-2.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to chart"
            className="mt-0.5 w-8 h-8 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <h2
              className="text-[18px] sm:text-[19px] font-bold text-[#f8fafc] leading-tight tracking-tight truncate"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Top Trader Leaderboard
            </h2>
            <div className="flex items-center gap-2 mt-1 text-[12px] text-slate-400">
              <span className="whitespace-nowrap">Daily Live Profit</span>
              <span aria-hidden="true">·</span>
              <span
                data-testid="leaderboard-reset-timer"
                title="Resets & refreshes to $0.00 automatically every 24 hours (00:00 UTC) for Live Real Accounts"
                className="inline-flex items-center gap-1 font-mono tabular-nums text-[#18e989] whitespace-nowrap"
              >
                <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                {resetCountdownText}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close leaderboard"
          className="w-8 h-8 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Current User Summary Strip */}
      <div className="relative z-10 px-4 sm:px-5 pt-3.5 pb-3 space-y-2.5 shrink-0">
        <div
          data-testid="leaderboard-user-card"
          className="relative overflow-hidden rounded-xl bg-[#0c1015] border border-white/[0.09] px-4 py-3.5"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-[#00e676] via-emerald-400/60 to-transparent"
          />

          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative shrink-0">
                <div className="[&>div]:w-9 [&>div]:h-9 [&>div]:text-[11px] [&>div]:ring-1 [&>div]:ring-white/[0.16]">
                  <TraderAvatar
                    name={userCode}
                    isCurrentUser
                    avatarUrl={user?.avatarUrl ?? null}
                  />
                </div>
                <span className="absolute -bottom-0.5 -right-0.5 rounded-full ring-[1.5px] ring-[#0c1118]">
                  <CountryFlagCircle code={userCountry} className="w-3.5 h-3.5" />
                </span>
              </div>
              <div className="min-w-0">
                <div className="text-[14px] font-bold text-[#f8fafc] tracking-tight truncate">
                  {userCode}
                </div>
                <div className="text-[11px] text-slate-400">Your daily rank</div>
              </div>
            </div>
            <div className="text-right shrink-0">
              <div
                data-testid="leaderboard-user-live-pnl"
                className={`text-[15px] font-bold font-mono tabular-nums ${
                  userProfit >= 0 ? 'text-[#17f084]' : 'text-[#ff5376]'
                }`}
              >
                {userProfit > 0 ? `+${formatCurrency(userProfit)}` : formatCurrency(userProfit)}
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                Position{' '}
                <span
                  data-testid="leaderboard-user-position"
                  className="text-white font-semibold"
                >
                  {userPositionText}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div>
          <button
            type="button"
            onClick={() => setShowRatingInfo((prev) => !prev)}
            aria-expanded={showRatingInfo}
            data-testid="leaderboard-rating-toggle"
            className="w-full bg-[#0d1218] hover:bg-[#121821] border border-white/[0.08] rounded-xl px-4 py-2 flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="text-[12.5px] font-semibold text-emerald-300 whitespace-nowrap shrink-0">
              How does this rating work?
            </span>
          </button>

          {showRatingInfo && (
            <div
              data-testid="leaderboard-rating-info"
              className="mt-2 bg-[#0c1016] border border-white/[0.08] rounded-xl px-4 py-3 text-xs text-slate-300 leading-relaxed"
            >
              Every 24-hour cycle starts from <strong className="text-[#f8fafc]">$0.00</strong>. Live
              Real Account traders who earn the highest net daily profit appear from{' '}
              <strong className="text-amber-300">#1</strong> downward. Demo trades are excluded.
            </div>
          )}
        </div>
      </div>

      {/* Sleek Divider-Separated Rankings List */}
      <div
        data-testid="leaderboard-rows"
        className="relative z-10 flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 pb-4 pt-0.5"
      >
        {topProfitEntries.length === 0 ? (
          <div
            data-testid="leaderboard-empty-state"
            className="py-8 px-4 text-center rounded-xl border border-dashed border-white/[0.1] bg-[#0a0d12] mt-1"
          >
            <p className="text-sm font-semibold text-[#f8fafc]">Fresh 24h cycle ($0.00 start)</p>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              No profitable Live Real Account trades yet in this 24-hour window. Close a winning
              Live trade to rank #1 with your trader name.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-white/[0.08] bg-[#080b0e] overflow-hidden divide-y divide-white/[0.06]">
            {topProfitEntries.map((entry) => {
              const isTop1 = entry.displayRank === 1;
              const isTop2 = entry.displayRank === 2;
              const isTop3 = entry.displayRank === 3;

              let rowBg = 'hover:bg-white/[0.025]';
              if (isTop1) {
                rowBg = 'bg-gradient-to-r from-[#f59e0b]/[0.11] via-[#f59e0b]/[0.03] to-transparent hover:from-[#f59e0b]/[0.15]';
              } else if (isTop2) {
                rowBg = 'bg-gradient-to-r from-slate-300/[0.08] via-slate-300/[0.02] to-transparent hover:from-slate-300/[0.11]';
              } else if (isTop3) {
                rowBg = 'bg-gradient-to-r from-orange-500/[0.09] via-orange-500/[0.02] to-transparent hover:from-orange-500/[0.12]';
              }
              if (entry.isCurrentUser) {
                rowBg = 'bg-gradient-to-r from-emerald-500/[0.14] via-emerald-500/[0.05] to-transparent hover:from-emerald-500/[0.18]';
              }

              const rowKey = entry.uid?.trim()
                ? `uid:${entry.uid.trim()}`
                : `${entry.isCurrentUser ? 'me' : 'row'}:${entry.traderName.trim().toLowerCase()}::${resolveCountryCode(entry.country)}`;

              return (
                <div
                  key={rowKey}
                  data-testid={`leaderboard-row-${entry.displayRank}`}
                  className={`px-3 sm:px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${rowBg}`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-7 flex items-center justify-center shrink-0">
                      <RankBadge rank={entry.displayRank} />
                    </div>

                    <div className="relative shrink-0">
                      <div className="[&>div]:w-9 [&>div]:h-9 [&>div]:text-[11px] [&>div]:ring-1 [&>div]:ring-white/[0.14]">
                        <TraderAvatar
                          name={entry.traderName}
                          isCurrentUser={entry.isCurrentUser}
                          avatarUrl={
                            entry.isCurrentUser && user?.avatarUrl
                              ? user.avatarUrl
                              : entry.avatarUrl
                          }
                        />
                      </div>
                      <span className="absolute -bottom-0.5 -right-0.5 rounded-full ring-[1.5px] ring-[#080b0e]">
                        <CountryFlagCircle code={entry.country} className="w-3.5 h-3.5" />
                      </span>
                    </div>

                    <div className="min-w-0 flex items-center gap-2">
                      <span className="text-[13.5px] font-semibold text-[#f8fafc] truncate tracking-tight">
                        {entry.traderName}
                      </span>
                      {entry.isCurrentUser && (
                        <span className="text-[10.5px] font-semibold text-emerald-300 shrink-0">
                          You
                        </span>
                      )}
                    </div>
                  </div>

                  <span
                    className={`text-[13.5px] sm:text-[14px] font-bold font-mono tabular-nums shrink-0 ${
                      isTop1 ? 'text-[#24fa96]' : 'text-[#17e883]'
                    }`}
                  >
                    {formatLeaderboardProfit(entry.netProfit)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
