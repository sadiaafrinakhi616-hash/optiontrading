import {
  DEFAULT_ADMIN_LEADERBOARD_SETTINGS,
  DEFAULT_LEADERBOARD_DISPLAY_LIMIT,
  MAX_ADMIN_LEADERBOARD_ENTRIES,
  MAX_LEADERBOARD_DISPLAY_LIMIT,
  type AdminLeaderboardCustomEntry,
  type AdminLeaderboardSettings,
  type ClosedTrade,
  type LeaderboardEntry,
} from './trading.ts';

export const LEADERBOARD_PERIOD_MS = 24 * 60 * 60 * 1000;

export interface LeaderboardCountryOption {
  code: string;
  name: string;
}

export const LEADERBOARD_COUNTRY_OPTIONS: readonly LeaderboardCountryOption[] = [
  { code: 'BD', name: 'Bangladesh' },
  { code: 'IN', name: 'India' },
  { code: 'PK', name: 'Pakistan' },
  { code: 'AE', name: 'United Arab Emirates' },
  { code: 'ID', name: 'Indonesia' },
  { code: 'MY', name: 'Malaysia' },
  { code: 'TR', name: 'Turkey' },
  { code: 'SA', name: 'Saudi Arabia' },
  { code: 'EG', name: 'Egypt' },
  { code: 'NG', name: 'Nigeria' },
  { code: 'PH', name: 'Philippines' },
  { code: 'VN', name: 'Vietnam' },
  { code: 'US', name: 'United States' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'BR', name: 'Brazil' },
  { code: 'CO', name: 'Colombia' },
  { code: 'VE', name: 'Venezuela' },
  { code: 'SY', name: 'Syria' },
  { code: 'ZA', name: 'South Africa' },
  { code: 'RU', name: 'Russia' },
  { code: 'JP', name: 'Japan' },
  { code: 'KR', name: 'South Korea' },
  { code: 'CN', name: 'China' },
] as const;

interface BaseTraderTemplate {
  traderName: string;
  country: string;
  baseWinRate: number;
  baseTrades: number;
  baseProfit: number;
}

const DAILY_TRADER_TEMPLATES: readonly BaseTraderTemplate[] = [
  { traderName: '#93349294', country: 'PK', baseWinRate: 85.4, baseTrades: 422, baseProfit: 34820.5 },
  { traderName: 'Perfect Trader', country: 'PK', baseWinRate: 83.1, baseTrades: 374, baseProfit: 31450.0 },
  { traderName: 'Manirul Islam', country: 'BD', baseWinRate: 80.2, baseTrades: 318, baseProfit: 28351.94 },
  { traderName: '#85239715', country: 'IN', baseWinRate: 77.6, baseTrades: 294, baseProfit: 19560.0 },
  { traderName: 'Stone shooter', country: 'BD', baseWinRate: 76.8, baseTrades: 286, baseProfit: 19440.0 },
  { traderName: 'Zafran Wazir', country: 'PK', baseWinRate: 75.5, baseTrades: 268, baseProfit: 19040.0 },
  { traderName: 'Yuvraj Tech', country: 'IN', baseWinRate: 74.2, baseTrades: 245, baseProfit: 18002.0 },
  { traderName: 'MAHI', country: 'IN', baseWinRate: 72.1, baseTrades: 224, baseProfit: 15200.0 },
  { traderName: 'ZARA TRADER', country: 'IN', baseWinRate: 71.4, baseTrades: 214, baseProfit: 14960.0 },
  { traderName: '#87468904', country: 'CO', baseWinRate: 70.3, baseTrades: 198, baseProfit: 14330.0 },
  { traderName: 'AlveeFX VIP Sukkur', country: 'BD', baseWinRate: 69.6, baseTrades: 190, baseProfit: 14141.0 },
  { traderName: 'SSP TRADER', country: 'PK', baseWinRate: 68.4, baseTrades: 176, baseProfit: 12979.73 },
  { traderName: 'Arif FX Dhaka', country: 'BD', baseWinRate: 67.8, baseTrades: 164, baseProfit: 11840.25 },
  { traderName: 'Sultan Dubai FX', country: 'AE', baseWinRate: 67.1, baseTrades: 152, baseProfit: 10920.0 },
  { traderName: 'Rizky Pro ID', country: 'ID', baseWinRate: 66.4, baseTrades: 148, baseProfit: 9845.6 },
  { traderName: 'Istanbul Pip', country: 'TR', baseWinRate: 65.8, baseTrades: 139, baseProfit: 8910.0 },
  { traderName: 'Lucas Silva BR', country: 'BR', baseWinRate: 65.0, baseTrades: 131, baseProfit: 7860.4 },
  { traderName: '#74192058', country: 'MY', baseWinRate: 64.2, baseTrades: 122, baseProfit: 6940.0 },
  { traderName: 'London Scalp UK', country: 'GB', baseWinRate: 63.5, baseTrades: 115, baseProfit: 5980.0 },
  { traderName: 'Nadia Cairo FX', country: 'EG', baseWinRate: 62.9, baseTrades: 108, baseProfit: 5120.5 },
] as const;

export interface LeaderboardWindowBounds {
  dayIndex: number;
  periodStartMs: number;
  nextResetAtMs: number;
  remainingMs: number;
}

export interface LiveTraderParticipant {
  id: string;
  cloudUid?: string;
  aliasUids?: readonly string[];
  traderName: string;
  country: string;
  /** Strictly live real-account settled trades. Demo trades must never be passed here. */
  liveClosedTrades: readonly ClosedTrade[];
  isCurrentUser?: boolean;
  avatarUrl?: string;
}

export function isSyntheticLeaderboardUid(uid?: string | null): boolean {
  const clean = uid?.trim().toLowerCase() ?? '';
  return !clean || clean.startsWith('srv:');
}

const LEADERBOARD_COUNTRY_ALIASES: Record<string, string> = {
  bangladesh: 'BD',
  bd: 'BD',
  'united arab emirates': 'AE',
  uae: 'AE',
  ae: 'AE',
  india: 'IN',
  in: 'IN',
  syria: 'SY',
  sy: 'SY',
  pakistan: 'PK',
  pk: 'PK',
  colombia: 'CO',
  co: 'CO',
  venezuela: 'VE',
  ve: 'VE',
  'united states': 'US',
  usa: 'US',
  us: 'US',
  'united kingdom': 'GB',
  uk: 'GB',
  gb: 'GB',
  brazil: 'BR',
  br: 'BR',
  indonesia: 'ID',
  id: 'ID',
  malaysia: 'MY',
  my: 'MY',
  turkey: 'TR',
  turkiye: 'TR',
  tr: 'TR',
  'saudi arabia': 'SA',
  ksa: 'SA',
  sa: 'SA',
  egypt: 'EG',
  eg: 'EG',
  nigeria: 'NG',
  ng: 'NG',
  philippines: 'PH',
  ph: 'PH',
  vietnam: 'VN',
  vn: 'VN',
  germany: 'DE',
  de: 'DE',
  france: 'FR',
  fr: 'FR',
  'south africa': 'ZA',
  za: 'ZA',
  russia: 'RU',
  ru: 'RU',
  japan: 'JP',
  jp: 'JP',
  'south korea': 'KR',
  korea: 'KR',
  kr: 'KR',
  china: 'CN',
  cn: 'CN',
  global: 'GLOBAL',
};

export function normalizeLeaderboardCountryCode(country?: string | null): string {
  if (!country) return 'BD';
  const trimmed = country.trim();
  if (!trimmed) return 'BD';
  const mapped = LEADERBOARD_COUNTRY_ALIASES[trimmed.toLowerCase()];
  if (mapped) return mapped;
  const upper = trimmed.toUpperCase();
  return upper.length === 2 ? upper : upper.slice(0, 16);
}

function roundProfit2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function getSampleTop20LeaderboardEntries(): AdminLeaderboardCustomEntry[] {
  return DAILY_TRADER_TEMPLATES.slice(0, MAX_ADMIN_LEADERBOARD_ENTRIES).map((tpl, idx) => ({
    id: `lb-preset-${idx + 1}`,
    traderName: tpl.traderName,
    country: tpl.country,
    netProfit: roundProfit2(tpl.baseProfit),
    tradesCount: tpl.baseTrades,
    winRate: tpl.baseWinRate,
  }));
}

export function normalizeAdminLeaderboardSettings(raw: unknown): AdminLeaderboardSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_ADMIN_LEADERBOARD_SETTINGS,
      customEntries: [],
    };
  }
  const obj = raw as Record<string, unknown>;
  const rawEntries = Array.isArray(obj.customEntries) ? obj.customEntries : [];
  const seenIds = new Set<string>();
  const customEntries: AdminLeaderboardCustomEntry[] = [];

  for (let idx = 0; idx < rawEntries.length && customEntries.length < MAX_ADMIN_LEADERBOARD_ENTRIES; idx += 1) {
    const item = rawEntries[idx];
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const rawName = typeof row.traderName === 'string' ? row.traderName.trim().replace(/\s+/g, ' ') : '';
    if (!rawName) continue;
    const traderName = rawName.slice(0, 40);
    const parsedProfit = Number(row.netProfit);
    const netProfit = Number.isFinite(parsedProfit)
      ? Math.max(0, Math.min(9_999_999.99, roundProfit2(parsedProfit)))
      : 0;
    const rawId =
      typeof row.id === 'string' && /^[a-zA-Z0-9_-]{2,64}$/.test(row.id.trim())
        ? row.id.trim()
        : `lb-${idx + 1}`;
    const uniqueId = seenIds.has(rawId) ? `${rawId}-${customEntries.length + 1}` : rawId;
    seenIds.add(uniqueId);

    const parsedTrades = Number(row.tradesCount);
    const tradesCount =
      Number.isFinite(parsedTrades) && parsedTrades >= 1
        ? Math.min(99999, Math.round(parsedTrades))
        : undefined;
    const parsedWinRate = Number(row.winRate);
    const winRate =
      Number.isFinite(parsedWinRate) && parsedWinRate >= 0 && parsedWinRate <= 100
        ? Math.round(parsedWinRate * 10) / 10
        : undefined;

    customEntries.push({
      id: uniqueId,
      traderName,
      country: normalizeLeaderboardCountryCode(typeof row.country === 'string' ? row.country : 'BD'),
      netProfit,
      ...(tradesCount !== undefined ? { tradesCount } : {}),
      ...(winRate !== undefined ? { winRate } : {}),
    });
  }

  const rawMaxDisplay = Number(obj.maxDisplayCount);
  const maxDisplayCount =
    Number.isFinite(rawMaxDisplay) && rawMaxDisplay >= 1
      ? Math.min(MAX_LEADERBOARD_DISPLAY_LIMIT, Math.max(1, Math.floor(rawMaxDisplay)))
      : DEFAULT_LEADERBOARD_DISPLAY_LIMIT;

  return {
    enabled: obj.enabled === true,
    mergeWithAutomatic: obj.mergeWithAutomatic !== false,
    customEntries,
    maxDisplayCount,
    updatedAt:
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt >= 0
        ? Math.floor(obj.updatedAt)
        : 0,
  };
}

export function validateAdminLeaderboardSettingsInput(raw: unknown):
  | { ok: true; settings: AdminLeaderboardSettings }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid leaderboard payload.' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.customEntries !== undefined && !Array.isArray(obj.customEntries)) {
    return { ok: false, error: 'Leaderboard entries must be an array.' };
  }
  const list = Array.isArray(obj.customEntries) ? obj.customEntries : [];
  if (list.length > MAX_ADMIN_LEADERBOARD_ENTRIES) {
    return {
      ok: false,
      error: `Maximum ${MAX_ADMIN_LEADERBOARD_ENTRIES} custom leaderboard traders allowed.`,
    };
  }
  const sanitizedEntries: AdminLeaderboardCustomEntry[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `Row #${i + 1} is invalid.` };
    }
    const row = item as Record<string, unknown>;
    const name = typeof row.traderName === 'string' ? row.traderName.trim().replace(/\s+/g, ' ') : '';
    if (name.length < 2 || name.length > 40) {
      return {
        ok: false,
        error: `Row #${i + 1}: Trader name must be 2 to 40 characters.`,
      };
    }
    const profit = Number(row.netProfit);
    if (!Number.isFinite(profit) || profit < 0 || profit > 9_999_999.99) {
      return {
        ok: false,
        error: `Row #${i + 1}: Profit balance must be between $0 and $9,999,999.99.`,
      };
    }
    const rawId =
      typeof row.id === 'string' && /^[a-zA-Z0-9_-]{2,64}$/.test(row.id.trim())
        ? row.id.trim()
        : `lb-${i + 1}`;
    const id = seenIds.has(rawId) ? `${rawId}-${i + 1}` : rawId;
    seenIds.add(id);

    const tradesNum = row.tradesCount !== undefined ? Number(row.tradesCount) : undefined;
    const winRateNum = row.winRate !== undefined ? Number(row.winRate) : undefined;

    sanitizedEntries.push({
      id,
      traderName: name,
      country: normalizeLeaderboardCountryCode(typeof row.country === 'string' ? row.country : 'BD'),
      netProfit: roundProfit2(profit),
      ...(tradesNum !== undefined && Number.isFinite(tradesNum) && tradesNum >= 1
        ? { tradesCount: Math.min(99999, Math.round(tradesNum)) }
        : {}),
      ...(winRateNum !== undefined && Number.isFinite(winRateNum) && winRateNum >= 0 && winRateNum <= 100
        ? { winRate: Math.round(winRateNum * 10) / 10 }
        : {}),
    });
  }

  let maxDisplayCount = DEFAULT_LEADERBOARD_DISPLAY_LIMIT;
  if (obj.maxDisplayCount !== undefined && obj.maxDisplayCount !== null && obj.maxDisplayCount !== '') {
    const parsedLimit = Number(obj.maxDisplayCount);
    if (
      !Number.isFinite(parsedLimit) ||
      parsedLimit < 1 ||
      parsedLimit > MAX_LEADERBOARD_DISPLAY_LIMIT
    ) {
      return {
        ok: false,
        error: `Visible leaderboard limit must be between 1 and ${MAX_LEADERBOARD_DISPLAY_LIMIT}.`,
      };
    }
    maxDisplayCount = Math.floor(parsedLimit);
  }

  sanitizedEntries.sort((a, b) => b.netProfit - a.netProfit);

  return {
    ok: true,
    settings: {
      enabled: obj.enabled === true,
      mergeWithAutomatic: obj.mergeWithAutomatic !== false,
      customEntries: sanitizedEntries,
      maxDisplayCount,
      updatedAt:
        typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt >= 0
          ? Math.floor(obj.updatedAt)
          : 0,
    },
  };
}

export function getLeaderboardWindowBounds(nowMs: number = Date.now()): LeaderboardWindowBounds {
  const safeNow = Number.isFinite(nowMs) ? Math.max(0, nowMs) : Date.now();
  const dayIndex = Math.floor(safeNow / LEADERBOARD_PERIOD_MS);
  const periodStartMs = dayIndex * LEADERBOARD_PERIOD_MS;
  const nextResetAtMs = (dayIndex + 1) * LEADERBOARD_PERIOD_MS;
  return {
    dayIndex,
    periodStartMs,
    nextResetAtMs,
    remainingMs: Math.max(0, nextResetAtMs - safeNow),
  };
}

function deterministicDayFactor(dayIndex: number, rowIndex: number): number {
  const x = Math.sin((dayIndex + 1) * 19.371 + (rowIndex + 1) * 47.13) * 43758.5453;
  return x - Math.floor(x); // in [0, 1)
}

export function generateDailyBaseLeaderboard(
  dayIndex: number
): Omit<LeaderboardEntry, 'rank'>[] {
  return DAILY_TRADER_TEMPLATES.map((tpl, idx) => {
    const jitter = deterministicDayFactor(dayIndex, idx);
    // Keep top-2 elite tier above $30k with subtle daily variation; refresh lower ranks dynamically each 24h day
    const dailyProfit =
      tpl.baseProfit >= 30000
        ? Math.round((30000 + jitter * 4500) * 100) / 100
        : Math.round(tpl.baseProfit * (0.88 + jitter * 0.24) * 100) / 100;
    const tradesOffset = Math.round((jitter - 0.5) * 44);
    const winRateOffset = Math.round((jitter - 0.5) * 40) / 10;
    const winRate = Math.max(
      52,
      Math.min(92, Math.round((tpl.baseWinRate + winRateOffset) * 10) / 10)
    );
    const lossRatio = ((100 - winRate) / Math.max(25, winRate)) * 0.42;
    const grossLoss24h = Math.round(dailyProfit * lossRatio * 100) / 100;
    const grossProfit24h = Math.round((dailyProfit + grossLoss24h) * 100) / 100;
    return {
      traderName: tpl.traderName,
      country: tpl.country,
      winRate,
      tradesCount: Math.max(40, tpl.baseTrades + tradesOffset),
      netProfit: dailyProfit,
      grossProfit24h,
      grossLoss24h,
    };
  });
}

function summarizeLiveParticipant(
  participant: LiveTraderParticipant,
  bounds: LeaderboardWindowBounds
): Omit<LeaderboardEntry, 'rank'> {
  const dailyTradesById = new Map<string, ClosedTrade>();
  for (const t of participant.liveClosedTrades) {
    if (t.settledAt < bounds.periodStartMs || t.settledAt >= bounds.nextResetAtMs) continue;
    const prev = dailyTradesById.get(t.id);
    if (!prev || t.settledAt >= prev.settledAt) {
      dailyTradesById.set(t.id, t);
    }
  }
  const dailyLiveTrades = Array.from(dailyTradesById.values());
  const tradesCount = dailyLiveTrades.length;
  const wins = dailyLiveTrades.filter((t) => t.outcome === 'WON').length;
  const winRate = tradesCount > 0 ? Math.round((wins / tradesCount) * 1000) / 10 : 0;
  let grossProfit24h = 0;
  let grossLoss24h = 0;
  for (const t of dailyLiveTrades) {
    if (t.profitLoss > 0) grossProfit24h += t.profitLoss;
    else if (t.profitLoss < 0) grossLoss24h += Math.abs(t.profitLoss);
  }
  grossProfit24h = Math.round(grossProfit24h * 100) / 100;
  grossLoss24h = Math.round(grossLoss24h * 100) / 100;
  const netProfit = Math.round((grossProfit24h - grossLoss24h) * 100) / 100;

  return {
    uid: participant.cloudUid || participant.id,
    traderName: participant.traderName,
    country: participant.country || 'BD',
    winRate,
    tradesCount,
    netProfit,
    grossProfit24h,
    grossLoss24h,
    isCurrentUser: participant.isCurrentUser,
    avatarUrl: participant.avatarUrl || undefined,
  };
}

export interface CloudDailyLeaderboardRow {
  uid: string;
  dayKey: string;
  displayName: string;
  country: string;
  netProfitUsd: number;
  tradesCount: number;
  winCount: number;
  turnoverUsd: number;
  avatarUrl?: string;
}

export function getLeaderboardUtcDayKey(nowMs: number = Date.now()): string {
  const safe = Number.isFinite(nowMs) ? Math.max(0, nowMs) : Date.now();
  return new Date(safe).toISOString().slice(0, 10);
}

export function compareLeaderboardEntries(
  a: Pick<LeaderboardEntry, 'netProfit' | 'winRate' | 'tradesCount' | 'traderName' | 'uid'>,
  b: Pick<LeaderboardEntry, 'netProfit' | 'winRate' | 'tradesCount' | 'traderName' | 'uid'>
): number {
  const profitDiff = b.netProfit - a.netProfit;
  if (Math.abs(profitDiff) > 0.0001) return profitDiff;
  const winRateDiff = b.winRate - a.winRate;
  if (Math.abs(winRateDiff) > 0.0001) return winRateDiff;
  if (b.tradesCount !== a.tradesCount) return b.tradesCount - a.tradesCount;
  const nameCmp = a.traderName.trim().toLowerCase().localeCompare(b.traderName.trim().toLowerCase());
  if (nameCmp !== 0) return nameCmp;
  return (a.uid ?? '').localeCompare(b.uid ?? '');
}

export function compareDailyLeaderboardRows(
  a: Pick<CloudDailyLeaderboardRow, 'netProfitUsd' | 'winCount' | 'tradesCount' | 'displayName' | 'uid'>,
  b: Pick<CloudDailyLeaderboardRow, 'netProfitUsd' | 'winCount' | 'tradesCount' | 'displayName' | 'uid'>
): number {
  const profitDiff = b.netProfitUsd - a.netProfitUsd;
  if (Math.abs(profitDiff) > 0.0001) return profitDiff;
  if (b.winCount !== a.winCount) return b.winCount - a.winCount;
  if (b.tradesCount !== a.tradesCount) return b.tradesCount - a.tradesCount;
  const nameCmp = a.displayName.trim().toLowerCase().localeCompare(b.displayName.trim().toLowerCase());
  if (nameCmp !== 0) return nameCmp;
  return (a.uid ?? '').localeCompare(b.uid ?? '');
}

function sortAndRankLeaderboardSummaries(
  realSummaries: Omit<LeaderboardEntry, 'rank'>[]
): LeaderboardEntry[] {
  // Rank only profitable active live traders; keep the current user's non-profit summary unranked (rank: 0) for the top card
  const activeRealWinners = realSummaries.filter((s) => s.tradesCount > 0 && s.netProfit > 0);
  const currentUserUnranked = realSummaries.find(
    (s) => s.isCurrentUser && !(s.tradesCount > 0 && s.netProfit > 0)
  );

  activeRealWinners.sort(compareLeaderboardEntries);

  const rankedWinners: LeaderboardEntry[] = activeRealWinners.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }));

  if (currentUserUnranked) {
    rankedWinners.push({
      ...currentUserUnranked,
      rank: 0,
    });
  }

  return rankedWinners;
}

function adminCustomEntriesToSummaries(
  settings: AdminLeaderboardSettings
): Omit<LeaderboardEntry, 'rank'>[] {
  return settings.customEntries
    .slice(0, MAX_ADMIN_LEADERBOARD_ENTRIES)
    .filter((entry) => entry.traderName.trim().length > 0 && entry.netProfit > 0)
    .map((entry) => ({
      traderName: entry.traderName.trim(),
      country: normalizeLeaderboardCountryCode(entry.country),
      winRate: entry.winRate ?? 78.5,
      tradesCount: Math.max(1, entry.tradesCount ?? 45),
      netProfit: roundProfit2(entry.netProfit),
      grossProfit24h: roundProfit2(entry.netProfit),
      grossLoss24h: 0,
      isCurrentUser: false,
    }));
}

export function applyAdminLeaderboardSettingsToSummaries(
  automaticSummaries: Omit<LeaderboardEntry, 'rank'>[],
  adminLeaderboardSettings?: AdminLeaderboardSettings | null,
  currentUserAliases?: Iterable<string>
): Omit<LeaderboardEntry, 'rank'>[] {
  if (!adminLeaderboardSettings || !adminLeaderboardSettings.enabled) {
    return automaticSummaries;
  }
  const normalized = normalizeAdminLeaderboardSettings(adminLeaderboardSettings);
  const rawCustomSummaries = adminCustomEntriesToSummaries(normalized);
  const seenCustomKeys = new Set<string>();
  const customSummaries: Omit<LeaderboardEntry, 'rank'>[] = [];
  for (const entry of rawCustomSummaries) {
    const key = `${entry.traderName.trim().toLowerCase()}::${normalizeLeaderboardCountryCode(entry.country)}`;
    if (seenCustomKeys.has(key)) continue;
    seenCustomKeys.add(key);
    customSummaries.push(entry);
  }
  if (customSummaries.length === 0) {
    return normalized.mergeWithAutomatic ? automaticSummaries : automaticSummaries.filter((s) => s.isCurrentUser);
  }

  const currentUser = automaticSummaries.find((s) => s.isCurrentUser);
  const currentUserIsRanked = Boolean(
    currentUser && currentUser.tradesCount > 0 && currentUser.netProfit > 0
  );
  const currentUserMatchNames = new Set<string>();
  if (currentUserIsRanked && currentUser) {
    const selfName = currentUser.traderName.trim().toLowerCase();
    if (selfName) currentUserMatchNames.add(selfName);
    if (currentUserAliases) {
      for (const alias of currentUserAliases) {
        const cleaned = alias?.trim().toLowerCase();
        if (cleaned) currentUserMatchNames.add(cleaned);
      }
    }
  }

  if (!normalized.mergeWithAutomatic) {
    const dedupedCustom = currentUserIsRanked
      ? customSummaries.filter((c) => !currentUserMatchNames.has(c.traderName.trim().toLowerCase()))
      : customSummaries;
    return currentUser ? [...dedupedCustom, currentUser] : dedupedCustom;
  }

  // Track highest real automatic profit per trader name so a real user who beats a custom row
  // replaces it cleanly everywhere instead of appearing twice or getting stuck at an old profit.
  const maxAutoProfitByName = new Map<string, number>();
  for (const s of automaticSummaries) {
    if (s.isCurrentUser) continue;
    if (s.tradesCount <= 0 || s.netProfit <= 0) continue;
    const nameKey = s.traderName.trim().toLowerCase();
    const prev = maxAutoProfitByName.get(nameKey);
    if (prev === undefined || s.netProfit > prev) {
      maxAutoProfitByName.set(nameKey, s.netProfit);
    }
  }

  const customProfitByName = new Map<string, number>();
  const keptCustom = customSummaries.filter((c) => {
    const nameKey = c.traderName.trim().toLowerCase();
    if (currentUserIsRanked && currentUserMatchNames.has(nameKey)) {
      return false;
    }
    const maxAuto = maxAutoProfitByName.get(nameKey);
    if (maxAuto !== undefined && maxAuto > c.netProfit + 0.0001) {
      return false;
    }
    const prevCustom = customProfitByName.get(nameKey);
    if (prevCustom === undefined || c.netProfit > prevCustom) {
      customProfitByName.set(nameKey, c.netProfit);
    }
    return true;
  });

  const filteredAuto = automaticSummaries.filter((s) => {
    if (s.isCurrentUser) return true;
    const nameKey = s.traderName.trim().toLowerCase();
    if (
      currentUserIsRanked &&
      isSyntheticLeaderboardUid(s.uid) &&
      currentUserMatchNames.has(nameKey)
    ) {
      return false;
    }
    const keptCustomProfit = customProfitByName.get(nameKey);
    if (keptCustomProfit === undefined) return true;
    // Drop the duplicate auto entry when a higher-or-equal custom entry with the same name is kept.
    return s.netProfit > keptCustomProfit + 0.0001;
  });

  return [...keptCustom, ...filteredAuto];
}

/**
 * Builds the 24-hour UTC Daily Leaderboard exclusively from LIVE Real Account closed trades,
 * optionally merged with Admin-configured custom Top 20 entries when enabled.
 */
export function buildLiveDailyLeaderboard(
  participants: readonly LiveTraderParticipant[],
  nowMs: number = Date.now(),
  cloudDailyEntries: readonly CloudDailyLeaderboardRow[] = [],
  adminLeaderboardSettings?: AdminLeaderboardSettings | null
): { entries: LeaderboardEntry[]; resetAtMs: number; periodStartMs: number; dayKey: string } {
  const bounds = getLeaderboardWindowBounds(nowMs);
  const currentDayKey = getLeaderboardUtcDayKey(bounds.periodStartMs);
  const realSummaries = participants.map((p) => summarizeLiveParticipant(p, bounds));

  const seenUids = new Set<string>();
  const currentUserNames = new Set<string>();
  const currentUserActiveSummaries: Array<{ normName: string; normCountry: string; netProfit: number }> = [];
  const seenNames = new Set<string>();

  for (let idx = 0; idx < participants.length; idx += 1) {
    const p = participants[idx];
    const summary = realSummaries[idx];
    if (p.id) seenUids.add(p.id);
    if (p.cloudUid) seenUids.add(p.cloudUid);
    if (p.aliasUids) {
      for (const aliasUid of p.aliasUids) {
        const cleanAliasUid = aliasUid?.trim();
        if (cleanAliasUid) seenUids.add(cleanAliasUid);
      }
    }
    const normName = summary.traderName.trim().toLowerCase();
    const normCountry = normalizeLeaderboardCountryCode(summary.country);
    seenNames.add(`${normName}::${normCountry}`);
    if (p.isCurrentUser && normName) {
      currentUserNames.add(normName);
      if (summary.tradesCount > 0 && summary.netProfit > 0) {
        currentUserActiveSummaries.push({
          normName,
          normCountry,
          netProfit: summary.netProfit,
        });
      }
    }
  }

  for (const cloudRow of cloudDailyEntries) {
    if (cloudRow.dayKey !== currentDayKey) continue;
    if (cloudRow.tradesCount <= 0) continue;
    const cleanCloudUid = cloudRow.uid?.trim() || '';
    const isSyntheticUid = isSyntheticLeaderboardUid(cleanCloudUid);
    if (cleanCloudUid && !isSyntheticUid && seenUids.has(cleanCloudUid)) continue;
    const normName = cloudRow.displayName.trim().toLowerCase();
    const normCountry = normalizeLeaderboardCountryCode(cloudRow.country);
    const netProfit = Math.round(cloudRow.netProfitUsd * 100) / 100;
    // Block uid-less and synthetic (e.g. srv:) entries that collide with the current user
    if (isSyntheticUid && currentUserNames.has(normName)) continue;
    // Block cross-UID duplicate of the active current user with identical name, country, and profit
    if (
      currentUserActiveSummaries.some(
        (cur) =>
          cur.normName === normName &&
          cur.normCountry === normCountry &&
          Math.abs(cur.netProfit - netProfit) < 0.01
      )
    ) {
      continue;
    }
    const dedupeKey = !isSyntheticUid
      ? `uid:${cleanCloudUid}`
      : `${normName}::${normCountry}`;
    if (isSyntheticUid && seenNames.has(dedupeKey)) continue;
    if (!isSyntheticUid) {
      seenUids.add(cleanCloudUid);
    }
    seenNames.add(dedupeKey);
    const winRate =
      cloudRow.tradesCount > 0
        ? Math.round((cloudRow.winCount / cloudRow.tradesCount) * 1000) / 10
        : 0;
    realSummaries.push({
      uid: !isSyntheticUid ? cleanCloudUid : undefined,
      traderName: cloudRow.displayName,
      country: cloudRow.country || 'BD',
      winRate,
      tradesCount: cloudRow.tradesCount,
      netProfit,
      grossProfit24h: netProfit > 0 ? netProfit : 0,
      grossLoss24h: netProfit < 0 ? Math.abs(netProfit) : 0,
      isCurrentUser: false,
      avatarUrl: cloudRow.avatarUrl || undefined,
    });
  }

  const combined = applyAdminLeaderboardSettingsToSummaries(
    realSummaries,
    adminLeaderboardSettings,
    currentUserNames
  );

  return {
    entries: sortAndRankLeaderboardSummaries(combined),
    resetAtMs: bounds.nextResetAtMs,
    periodStartMs: bounds.periodStartMs,
    dayKey: currentDayKey,
  };
}

/**
 * Keeps the current authenticated user's LIVE daily leaderboard entry strictly in sync with
 * their locally settled LIVE closed trades, eliminating stale/duplicate poll flickers.
 */
export function reconcileCurrentUserLeaderboardEntries(params: {
  entries: readonly LeaderboardEntry[];
  userId?: string;
  currentUserIds?: readonly string[];
  traderName?: string;
  currentUserAliases?: readonly string[];
  country?: string;
  avatarUrl?: string | null;
  liveClosedTrades: readonly ClosedTrade[];
  nowMs?: number;
  adminLeaderboardSettings?: AdminLeaderboardSettings | null;
  currentUserStatsOverride?: {
    tradesCount: number;
    winRate: number;
    netProfit: number;
    grossProfit24h: number;
    grossLoss24h: number;
  } | null;
}): LeaderboardEntry[] {
  const nowMs = params.nowMs ?? Date.now();
  const bounds = getLeaderboardWindowBounds(nowMs);
  const label = params.traderName?.trim() || 'You (Active Trader)';
  const normLabel = label.toLowerCase();
  const aliasSet = new Set<string>([normLabel]);
  if (params.currentUserAliases) {
    for (const alias of params.currentUserAliases) {
      const cleaned = alias?.trim().toLowerCase();
      if (cleaned) aliasSet.add(cleaned);
    }
  }

  const baseCurrentSummary = summarizeLiveParticipant(
    {
      id: params.userId || 'current-user',
      traderName: label,
      country: params.country || 'BD',
      avatarUrl: params.avatarUrl || undefined,
      liveClosedTrades: params.liveClosedTrades,
      isCurrentUser: true,
    },
    bounds
  );
  const currentSummary = params.currentUserStatsOverride
    ? {
        ...baseCurrentSummary,
        tradesCount: params.currentUserStatsOverride.tradesCount,
        winRate: params.currentUserStatsOverride.winRate,
        netProfit: params.currentUserStatsOverride.netProfit,
        grossProfit24h: params.currentUserStatsOverride.grossProfit24h,
        grossLoss24h: params.currentUserStatsOverride.grossLoss24h,
      }
    : baseCurrentSummary;

  const ownedUidSet = new Set<string>();
  const primaryUid = params.userId?.trim();
  if (primaryUid) ownedUidSet.add(primaryUid);
  if (params.currentUserIds) {
    for (const candidateUid of params.currentUserIds) {
      const cleaned = candidateUid?.trim();
      if (cleaned) ownedUidSet.add(cleaned);
    }
  }
  const currentNormCountry = normalizeLeaderboardCountryCode(currentSummary.country);
  const currentIsActiveWinner = currentSummary.tradesCount > 0 && currentSummary.netProfit > 0;

  const otherEntries: Omit<LeaderboardEntry, 'rank'>[] = [];
  const seenOtherKeys = new Set<string>();
  const seenOtherUids = new Set<string>();
  for (const entry of params.entries) {
    if (entry.isCurrentUser) continue;
    const entryUid = entry.uid?.trim() || '';
    const isSyntheticUid = isSyntheticLeaderboardUid(entryUid);
    if (!isSyntheticUid && ownedUidSet.has(entryUid)) continue;
    const entryNormName = entry.traderName.trim().toLowerCase();
    const entryNormCountry = normalizeLeaderboardCountryCode(entry.country);
    // Drop uid-less and synthetic (srv:) entries matching any current user alias
    if (isSyntheticUid && aliasSet.has(entryNormName)) continue;
    // Drop cross-UID duplicate of the active current user with identical alias, country, and profit
    if (
      currentIsActiveWinner &&
      aliasSet.has(entryNormName) &&
      entryNormCountry === currentNormCountry &&
      Math.abs(entry.netProfit - currentSummary.netProfit) < 0.01
    ) {
      continue;
    }
    if (!isSyntheticUid) {
      if (seenOtherUids.has(entryUid)) continue;
      seenOtherUids.add(entryUid);
    } else {
      const dedupeKey = `${entryNormName}::${entryNormCountry}`;
      if (seenOtherKeys.has(dedupeKey)) continue;
      seenOtherKeys.add(dedupeKey);
    }
    const { rank: _rank, ...rest } = entry;
    otherEntries.push(isSyntheticUid ? { ...rest, uid: undefined } : rest);
  }

  const merged = applyAdminLeaderboardSettingsToSummaries(
    [currentSummary, ...otherEntries],
    params.adminLeaderboardSettings,
    aliasSet
  );
  return sortAndRankLeaderboardSummaries(merged);
}

export interface AuthoritativeDailyUserSummary {
  tradesCount: number;
  winCount: number;
  winRate: number;
  netProfit: number;
  grossProfit24h: number;
  grossLoss24h: number;
  source: 'LOCAL_TRADES' | 'DAILY_BALANCE' | 'CLOUD_LEADERBOARD';
  /** True when the displayed cloud leaderboard row differs from the authoritative total/count. */
  hasCloudLeaderboardDrift: boolean;
}

/**
 * Resolves the current user's authoritative 24h UTC leaderboard stats without letting
 * truncated in-memory trade arrays (e.g. 400/500-trade caps) or previously overwritten
 * leaderboard_daily rows hide earlier wins/losses from the same UTC day.
 */
export function resolveAuthoritativeDailyUserSummary(params: {
  todayTrades: readonly ClosedTrade[];
  dailyBalanceRow?: { netPnl: number; tradesCount: number } | null;
  cloudLeaderboardRow?: { netProfitUsd: number; tradesCount: number; winCount: number } | null;
}): AuthoritativeDailyUserSummary {
  const dedupedById = new Map<string, ClosedTrade>();
  for (const t of params.todayTrades) {
    if (!t || !t.id) continue;
    const prev = dedupedById.get(t.id);
    if (!prev || t.settledAt >= prev.settledAt) {
      dedupedById.set(t.id, t);
    }
  }
  const dedupedTrades = Array.from(dedupedById.values());
  let localGrossProfit = 0;
  let localGrossLoss = 0;
  let localWins = 0;
  for (const t of dedupedTrades) {
    if (t.outcome === 'WON') localWins += 1;
    if (t.profitLoss > 0) localGrossProfit += t.profitLoss;
    else if (t.profitLoss < 0) localGrossLoss += Math.abs(t.profitLoss);
  }
  localGrossProfit = roundProfit2(localGrossProfit);
  localGrossLoss = roundProfit2(localGrossLoss);
  const localNetProfit = roundProfit2(localGrossProfit - localGrossLoss);
  const localCount = dedupedTrades.length;

  const dailyCount =
    params.dailyBalanceRow && Number.isFinite(params.dailyBalanceRow.tradesCount)
      ? Math.max(0, Math.floor(params.dailyBalanceRow.tradesCount))
      : 0;
  const dailyNet =
    params.dailyBalanceRow && Number.isFinite(params.dailyBalanceRow.netPnl)
      ? roundProfit2(params.dailyBalanceRow.netPnl)
      : 0;

  const cloudCount =
    params.cloudLeaderboardRow && Number.isFinite(params.cloudLeaderboardRow.tradesCount)
      ? Math.max(0, Math.floor(params.cloudLeaderboardRow.tradesCount))
      : 0;
  const cloudNet =
    params.cloudLeaderboardRow && Number.isFinite(params.cloudLeaderboardRow.netProfitUsd)
      ? roundProfit2(params.cloudLeaderboardRow.netProfitUsd)
      : 0;
  const cloudWins =
    params.cloudLeaderboardRow && Number.isFinite(params.cloudLeaderboardRow.winCount)
      ? Math.max(0, Math.floor(params.cloudLeaderboardRow.winCount))
      : 0;

  // Pick the most complete source:
  // 1) If atomic daily_balances has STRICTLY more trades than local array (e.g. client capped at 400/500),
  //    daily_balances wins unless cloud leaderboard has even more trades.
  // 2) If daily_balances and cloud leaderboard have the same highest count (> local),
  //    daily_balances wins because client upserts never overwrite daily_balances.
  // 3) If local trades has at least as many trades as both DB rows, local trades is exact & real-time
  //    (includes just-settled optimistic trades too).
  const checkDrift = (authCount: number, authNet: number): boolean => {
    if (!params.cloudLeaderboardRow) return authCount > 0;
    return cloudCount !== authCount || Math.abs(cloudNet - authNet) >= 0.01;
  };

  if (dailyCount > localCount && dailyCount >= cloudCount) {
    const winCount = cloudCount === dailyCount ? cloudWins : 0;
    const winRate =
      cloudCount === dailyCount && dailyCount > 0
        ? Math.round((cloudWins / dailyCount) * 1000) / 10
        : dailyNet > 0
          ? 100
          : 0;
    return {
      tradesCount: dailyCount,
      winCount,
      winRate,
      netProfit: dailyNet,
      grossProfit24h: dailyNet > 0 ? dailyNet : 0,
      grossLoss24h: dailyNet < 0 ? Math.abs(dailyNet) : 0,
      source: 'DAILY_BALANCE',
      hasCloudLeaderboardDrift: checkDrift(dailyCount, dailyNet),
    };
  }

  if (cloudCount > localCount && cloudCount > dailyCount) {
    const winRate = cloudCount > 0 ? Math.round((cloudWins / cloudCount) * 1000) / 10 : 0;
    return {
      tradesCount: cloudCount,
      winCount: cloudWins,
      winRate,
      netProfit: cloudNet,
      grossProfit24h: cloudNet > 0 ? cloudNet : 0,
      grossLoss24h: cloudNet < 0 ? Math.abs(cloudNet) : 0,
      source: 'CLOUD_LEADERBOARD',
      hasCloudLeaderboardDrift: false,
    };
  }

  const localWinRate = localCount > 0 ? Math.round((localWins / localCount) * 1000) / 10 : 0;
  return {
    tradesCount: localCount,
    winCount: localWins,
    winRate: localWinRate,
    netProfit: localNetProfit,
    grossProfit24h: localGrossProfit,
    grossLoss24h: localGrossLoss,
    source: 'LOCAL_TRADES',
    hasCloudLeaderboardDrift: checkDrift(localCount, localNetProfit),
  };
}

/** Convenience single-user live leaderboard wrapper preserving existing test ergonomics. */
export function buildDailyLeaderboard(
  liveClosedTrades: readonly ClosedTrade[],
  currentUserLabel = 'You (Active Trader)',
  nowMs: number = Date.now(),
  country = 'BD',
  cloudDailyEntries: readonly CloudDailyLeaderboardRow[] = [],
  adminLeaderboardSettings?: AdminLeaderboardSettings | null
): { entries: LeaderboardEntry[]; resetAtMs: number; periodStartMs: number; dayKey: string } {
  return buildLiveDailyLeaderboard(
    [
      {
        id: 'current-user',
        traderName: currentUserLabel,
        country,
        liveClosedTrades,
        isCurrentUser: true,
      },
    ],
    nowMs,
    cloudDailyEntries,
    adminLeaderboardSettings
  );
}

export function formatLeaderboardResetCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
