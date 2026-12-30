import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient, subscribeSupabaseConfigChange } from './supabase';
import {
  DEFAULT_AFFILIATE_PROGRAM_SETTINGS,
  type AffiliatePartner,
  type AffiliatePayoutRequest,
  type AffiliateProgramSettings,
  type AffiliateReferralAttribution,
} from '../shared/affiliate';
import {
  canonicalizeEmail,
  type IdDocumentType,
  type KycStatus,
  type KycSubmissionSummary,
} from '../shared/auth';
import {
  cloudAffiliateProgramConfigDocToItem,
  cloudAdminAffiliateAttributionDocToItem,
  cloudAdminAffiliateDocToItem,
  cloudAdminAffiliatePayoutDocToItem,
  decodePendingTradesJson,
  encodePendingTradesJson,
  getUtcDayKey,
  type AdminUserBackupInput,
  type AdminWalletRequestBackupInput,
  type CloudRestoredLeaderboardDailyEntry,
  type CloudRestoredUserAccount,
  type CloudRestoredWalletRequest,
  type UserAccountCloudInput,
} from '../shared/firestorePayload';
import {
  getLeaderboardWindowBounds,
  normalizeAdminLeaderboardSettings,
} from '../shared/leaderboard';
import {
  computeAtomicQuotexSettlement,
  getUtcDateKey,
  roundUsd,
  type AtomicTradeComputationInput,
  type AtomicTradeComputationOutput,
  type DailyBalanceDoc,
  type QuotexTradeDirection,
  type QuotexTradeDoc,
  type QuotexTradeResult,
  type QuotexUserDoc,
} from '../shared/quotexPersistence';
import {
  ASSET_MAP,
  DEFAULT_ASSET_PAYOUTS,
  DEFAULT_OTC_CONTROLS,
  OTC_SYMBOLS,
  inferPaymentMethodCategory,
  type AccountMode,
  type ActiveTrade,
  type AdminBroadcastNotification,
  type AdminLeaderboardSettings,
  type AssetPayoutMap,
  type BonusPromoCode,
  type ClosedTrade,
  type CryptoDepositRequest,
  type CryptoWithdrawalRequest,
  type OtcControlMap,
  type PaymentMethodConfig,
  type WalletTransaction,
} from '../shared/trading';
import type { OtpSecuritySettings } from '../shared/emailAlerts';

export interface CloudRestoredUser {
  id: string;
  fullName: string;
  email: string;
  passwordHash: string;
  country: string;
  phone: string;
  dateOfBirth: string;
  deviceName?: string;
  ipAddress?: string;
  createdAt: number;
  kycStatus: KycStatus;
  kycSubmission: KycSubmissionSummary | null;
  demoBalance: number;
  liveBalance: number;
  activeMode: AccountMode;
  ledgerUpdatedAt?: number;
  depositedMethodIds?: string[];
  liveTradesCount?: number;
  totalTurnover?: number;
}

export interface LoadedUserSubcollections {
  deposits: CryptoDepositRequest[];
  withdrawals: CryptoWithdrawalRequest[];
  transactions: WalletTransaction[];
  demoClosedTrades: ClosedTrade[];
  liveClosedTrades: ClosedTrade[];
  hadTradesError?: boolean;
  hadWalletError?: boolean;
}

export type OpenLiveTradeSupabaseResult =
  | {
      ok: true;
      newBalance: number;
      nextUser: QuotexUserDoc;
    }
  | {
      ok: false;
      reason: 'INSUFFICIENT_BALANCE' | 'UNAVAILABLE';
      currentBalance: number;
      errorCode?: string;
      rlsBlocked?: boolean;
    };

let channelCounter = 0;
const AFFILIATE_PROGRAM_ROW_ID = '__program_config__';

function nextChannelName(prefix: string): string {
  channelCounter += 1;
  return `${prefix}-${channelCounter}-${Date.now()}`;
}

function parseTimestampMs(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.floor(val);
  if (typeof val === 'string' && val.trim()) {
    const asNum = Number(val);
    if (Number.isFinite(asNum)) return Math.floor(asNum);
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function toNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function safeFiniteBalance(val: unknown, fallback: number): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return roundUsd(Math.max(0, val));
  }
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) {
      return roundUsd(Math.max(0, parsed));
    }
  }
  return roundUsd(Math.max(0, fallback));
}

function encodePostgrestInList(values: readonly string[]): string {
  return values
    .map((v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
    .join(',');
}

function normalizeEmail(email?: string | null): string | undefined {
  if (typeof email !== 'string' || !email.trim()) return undefined;
  const clean = email.trim().toLowerCase().slice(0, 160);
  return clean.includes('@') ? clean : undefined;
}

// Explicit column projections avoid fetching multi-MB base64 KYC images or password hashes on routine reads.
// PROFILE_CORE_COLUMNS omits optional ALTER TABLE columns (role, opened_trade_ids, applied_wallet_keys, last_seen_at)
// so queries still succeed on older Supabase schemas that haven't run every migration yet.
const PROFILE_CORE_COLUMNS =
  'id,email,display_name,country,phone,date_of_birth,kyc_status,active_mode,demo_balance,live_balance,total_profit,total_turnover,wins,losses,pending_live_trades,deposited_method_ids,is_public_leaderboard,ledger_updated_at,created_at,updated_at';
const PROFILE_COLUMNS =
  'id,email,display_name,role,country,phone,date_of_birth,kyc_status,active_mode,demo_balance,live_balance,total_profit,total_turnover,wins,losses,pending_live_trades,deposited_method_ids,opened_trade_ids,applied_wallet_keys,is_public_leaderboard,ledger_updated_at,last_seen_at,created_at,updated_at';
// Lightweight projection for admin list views (omits opened_trade_ids, applied_wallet_keys, and last_seen_at)
const PROFILE_BULK_COLUMNS =
  'id,email,display_name,role,country,phone,date_of_birth,kyc_status,active_mode,demo_balance,live_balance,total_profit,total_turnover,wins,losses,pending_live_trades,deposited_method_ids,is_public_leaderboard,ledger_updated_at,created_at,updated_at';
const LEADERBOARD_PROFILE_COLUMNS =
  'id,display_name,country,total_profit,total_turnover,wins,losses,is_public_leaderboard,updated_at';
const TRADE_COLUMNS =
  'id,user_id,email,symbol,pair,direction,amount,payout_percent,entry_price,exit_price,result,pnl,balance_after,opened_at,expires_at,settled_at,created_at';
const DAILY_BALANCE_COLUMNS =
  'id,user_id,date_key,opening_balance,closing_balance,net_pnl,trades_count,created_at,updated_at';
const LEADERBOARD_DAILY_COLUMNS =
  'id,day_key,user_id,display_name,country,net_profit_usd,trades_count,win_count,turnover_usd,is_public_leaderboard,updated_at';
const PLATFORM_SETTINGS_COLUMNS =
  'id,payouts,otc_controls,otp_settings,leaderboard_settings,admin_passcode_hash,settings_updated_at,updated_at';
// Public settings read omits otp_settings (which may hold base64 _paymentScanners) and admin_passcode_hash
const PLATFORM_SETTINGS_PUBLIC_COLUMNS =
  'id,payouts,otc_controls,leaderboard_settings,settings_updated_at,updated_at';
const PAYMENT_METHOD_COLUMNS =
  'id,label,network_name,address,min_amount,confirmations,enabled,allow_deposit,allow_withdraw,kind,has_custom_scanner,scanner_updated_at,scanner_data_url,category,popular,icon_key,sort_order,updated_at';
const WALLET_REQUEST_COLUMNS =
  'id,request_kind,user_id,user_name,user_email,method_id,network,address_or_wallet,amount,tx_hash,promo_code,bonus_percent,bonus_amount,status,review_note,created_at_ms,reviewed_at_ms,updated_at';
const NOTIFICATION_COLUMNS = 'id,title,message,category,created_at_ms,updated_at';
const BONUS_CODE_COLUMNS =
  'id,code,bonus_percent,min_deposit,enabled,usage_count,created_at_ms,updated_at_ms,updated_at';

function isMissingColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  const msg = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.details === 'string' ? e.details : ''}`.toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the')
  );
}

let supabaseAnonBlocked = false;
let supabaseAnonConfigUnsubBound = false;

function ensureSupabaseAnonConfigListener(): void {
  if (supabaseAnonConfigUnsubBound) return;
  supabaseAnonConfigUnsubBound = true;
  try {
    subscribeSupabaseConfigChange(() => {
      supabaseAnonBlocked = false;
    });
  } catch {
    // Non-fatal in isolated test environments
  }
}

export function isSupabaseAnonBlocked(): boolean {
  ensureSupabaseAnonConfigListener();
  return supabaseAnonBlocked;
}

export function markSupabaseAnonBlocked(): void {
  ensureSupabaseAnonConfigListener();
  supabaseAnonBlocked = true;
}

export function resetSupabaseAnonBlocked(): void {
  ensureSupabaseAnonConfigListener();
  supabaseAnonBlocked = false;
}

export function isAnonRlsBlockedError(err: unknown, status?: number): boolean {
  if (status === 401 || status === 403) return true;
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; status?: unknown; message?: unknown; details?: unknown };
  if (e.status === 401 || e.status === 403) return true;
  const code = typeof e.code === 'string' ? e.code : '';
  if (code === '42501') return true;
  const msg = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.details === 'string' ? e.details : ''}`.toLowerCase();
  return msg.includes('permission denied') || msg.includes('row-level security');
}

interface ResolvedProfileRowsResult {
  primary: Record<string, unknown> | null;
  allRows: Record<string, unknown>[];
  allIds: string[];
  allEmails: string[];
  rlsBlocked?: boolean;
}

let useCoreProfileColumnsOnly = false;
function activeProfileColumns(): string {
  return useCoreProfileColumnsOnly ? PROFILE_CORE_COLUMNS : PROFILE_COLUMNS;
}
function activeBulkProfileColumns(): string {
  return useCoreProfileColumnsOnly ? PROFILE_CORE_COLUMNS : PROFILE_BULK_COLUMNS;
}

function isSafeRealtimeFilterValue(val: string): boolean {
  return /^[A-Za-z0-9_.:@-]{1,128}$/.test(val);
}

function subscribeTableChanges(
  client: SupabaseClient,
  table: string,
  onChange: () => void,
  filter?: string,
  shouldTrigger?: (payload: {
    new?: Record<string, unknown>;
    old?: Record<string, unknown>;
  }) => boolean,
  debounceMs = 2000
): () => void {
  let active = true;
  let timer: number | null = null;
  let pendingWhileHidden = false;

  const flush = () => {
    timer = null;
    if (!active) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      pendingWhileHidden = true;
      return;
    }
    pendingWhileHidden = false;
    onChange();
  };

  const trigger = (payload?: unknown) => {
    if (!active) return;
    if (shouldTrigger && payload && typeof payload === 'object') {
      const p = payload as {
        new?: Record<string, unknown>;
        old?: Record<string, unknown>;
      };
      if (!shouldTrigger(p)) {
        return;
      }
    }
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      pendingWhileHidden = true;
      return;
    }
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(flush, debounceMs);
  };

  const onVisibilityChange = () => {
    if (!active || !pendingWhileHidden) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') {
      pendingWhileHidden = false;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(flush, 400);
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const channel: RealtimeChannel = client
    .channel(nextChannelName(`rt_${table}`))
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table,
        ...(filter ? { filter } : {}),
      },
      trigger
    )
    .subscribe();

  return () => {
    active = false;
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    void client.removeChannel(channel);
  };
}

// ============================================================================
// Row Mappers
// ============================================================================

export function profileRowToQuotexUser(raw: Record<string, unknown> | null | undefined): QuotexUserDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const uid = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  if (!uid) return null;
  const email = normalizeEmail(raw.email as string | undefined);
  const displayName =
    typeof raw.display_name === 'string' && raw.display_name.trim()
      ? raw.display_name.trim().slice(0, 80)
      : 'Trader';
  const country =
    typeof raw.country === 'string' && raw.country.trim() ? raw.country.trim().slice(0, 60) : 'BD';
  const balance = roundUsd(Math.max(0, toNum(raw.live_balance, 0)));
  const totalProfit = roundUsd(toNum(raw.total_profit, 0));
  const totalTurnover = roundUsd(Math.max(0, toNum(raw.total_turnover, 0)));
  const wins = Math.max(0, Math.floor(toNum(raw.wins, 0)));
  const losses = Math.max(0, Math.floor(toNum(raw.losses, 0)));
  const openedIdsSet = new Set<string>();
  if (Array.isArray(raw.opened_trade_ids)) {
    for (const id of raw.opened_trade_ids) {
      if (typeof id === 'string' && id.trim()) {
        openedIdsSet.add(id.trim());
      }
    }
  }
  const openedTradeIdsCount = openedIdsSet.size;
  if (Array.isArray(raw.pending_live_trades)) {
    for (const item of raw.pending_live_trades) {
      if (item && typeof item === 'object') {
        const pid = (item as { id?: unknown }).id;
        if (typeof pid === 'string' && pid.trim()) {
          openedIdsSet.add(pid.trim());
        }
      }
    }
  }
  const committedOpenTradeIds = Array.from(openedIdsSet);
  const hasLegacySeedApplied = Array.isArray(raw.applied_wallet_keys)
    ? raw.applied_wallet_keys.some(
        (k) => typeof k === 'string' && k.startsWith('legacy_seed_')
      )
    : false;

  return {
    uid,
    ...(email ? { email, emailVerified: true } : {}),
    displayName,
    country,
    balance,
    totalProfit,
    totalTurnover,
    wins,
    losses,
    openedTradeIdsCount,
    committedOpenTradeIds,
    hasLegacySeedApplied,
    isPublicLeaderboard: true,
    createdAtMs: parseTimestampMs(raw.created_at),
    updatedAtMs: parseTimestampMs(raw.ledger_updated_at) ?? parseTimestampMs(raw.updated_at),
  };
}

export function profileRowToUserAccount(
  raw: Record<string, unknown> | null | undefined
): CloudRestoredUserAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const uid = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const email = normalizeEmail(raw.email as string | undefined);
  if (!uid || !email) return null;

  const fullName =
    typeof raw.display_name === 'string' && raw.display_name.trim()
      ? raw.display_name.trim().slice(0, 80)
      : email.split('@')[0] || 'Trader';
  const demoBalance = roundUsd(Math.max(0, toNum(raw.demo_balance, 10000)));
  const liveBalance = roundUsd(Math.max(0, toNum(raw.live_balance, 0)));
  const activeMode: AccountMode = raw.active_mode === 'LIVE' ? 'LIVE' : 'DEMO';
  const ledgerUpdatedAt =
    Math.max(0, Math.floor(toNum(raw.ledger_updated_at, 0))) ||
    parseTimestampMs(raw.updated_at) ||
    0;
  const depositedMethodIds = Array.isArray(raw.deposited_method_ids)
    ? raw.deposited_method_ids.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
    : [];

  let pendingLiveTradesJson: string | undefined;
  if (Array.isArray(raw.pending_live_trades)) {
    const decoded = decodePendingTradesJson(JSON.stringify(raw.pending_live_trades)).map((t) => ({
      ...t,
      stakeDeducted: true,
    }));
    pendingLiveTradesJson = encodePendingTradesJson(decoded);
  } else if (typeof raw.pending_live_trades === 'string') {
    const decoded = decodePendingTradesJson(raw.pending_live_trades).map((t) => ({
      ...t,
      stakeDeducted: true,
    }));
    pendingLiveTradesJson = encodePendingTradesJson(decoded);
  }

  const wins = Math.max(0, Math.floor(toNum(raw.wins, 0)));
  const losses = Math.max(0, Math.floor(toNum(raw.losses, 0)));
  const totalTurnover = roundUsd(Math.max(0, toNum(raw.total_turnover, 0)));
  const decodedPending = pendingLiveTradesJson ? decodePendingTradesJson(pendingLiveTradesJson) : [];
  const liveTradesCount = wins + losses + decodedPending.length;

  return {
    uid,
    email,
    fullName,
    demoBalance,
    liveBalance,
    activeMode,
    ledgerUpdatedAt,
    depositedMethodIds,
    liveTradesCount,
    wins,
    losses,
    totalTurnover,
    ...(pendingLiveTradesJson ? { pendingLiveTradesJson } : {}),
  };
}

export function profileRowToCloudRestoredUser(
  raw: Record<string, unknown> | null | undefined
): CloudRestoredUser | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const email = normalizeEmail(raw.email as string | undefined);
  if (!id || !email) return null;

  const fullName =
    typeof raw.display_name === 'string' && raw.display_name.trim()
      ? raw.display_name.trim().slice(0, 80)
      : 'Trader';
  const kycStatus: KycStatus =
    raw.kyc_status === 'VERIFIED' || raw.kyc_status === 'PENDING_REVIEW'
      ? raw.kyc_status
      : 'UNVERIFIED';
  const rawKyc =
    raw.kyc_submission && typeof raw.kyc_submission === 'object'
      ? (raw.kyc_submission as Partial<KycSubmissionSummary>)
      : null;
  const kycSubmission: KycSubmissionSummary | null =
    rawKyc && rawKyc.documentType && rawKyc.maskedDocumentNumber
      ? {
          documentType: rawKyc.documentType as IdDocumentType,
          maskedDocumentNumber: String(rawKyc.maskedDocumentNumber),
          issuingCountry: String(rawKyc.issuingCountry || raw.country || 'BD'),
          submittedAt: typeof rawKyc.submittedAt === 'number' ? rawKyc.submittedAt : Date.now(),
          hasFrontPhoto: Boolean(rawKyc.hasFrontPhoto),
          hasBackPhoto: Boolean(rawKyc.hasBackPhoto),
          frontMime: rawKyc.frontMime || 'image/jpeg',
          backMime: rawKyc.backMime || 'image/jpeg',
        }
      : null;

  const depositedMethodIds = Array.isArray(raw.deposited_method_ids)
    ? raw.deposited_method_ids.filter((m): m is string => typeof m === 'string')
    : undefined;

  const wins = Math.max(0, Math.floor(toNum(raw.wins, 0)));
  const losses = Math.max(0, Math.floor(toNum(raw.losses, 0)));
  const pendingCount = Array.isArray(raw.pending_live_trades) ? raw.pending_live_trades.length : 0;
  const totalTurnover = roundUsd(Math.max(0, toNum(raw.total_turnover, 0)));

  const rawPasswordHash =
    typeof raw.password_hash === 'string' && raw.password_hash.trim().includes(':')
      ? raw.password_hash.trim()
      : raw.kyc_submission &&
          typeof raw.kyc_submission === 'object' &&
          typeof (raw.kyc_submission as Record<string, unknown>)._authPasswordHash === 'string' &&
          String((raw.kyc_submission as Record<string, unknown>)._authPasswordHash).includes(':')
        ? String((raw.kyc_submission as Record<string, unknown>)._authPasswordHash).trim()
        : '';

  return {
    id,
    fullName,
    email,
    passwordHash: rawPasswordHash,
    country:
      typeof raw.country === 'string' && raw.country.trim() ? raw.country.trim().slice(0, 60) : 'BD',
    phone: typeof raw.phone === 'string' ? raw.phone : '',
    dateOfBirth: typeof raw.date_of_birth === 'string' ? raw.date_of_birth : '',
    deviceName:
      raw.kyc_submission &&
      typeof raw.kyc_submission === 'object' &&
      typeof (raw.kyc_submission as Record<string, unknown>)._deviceName === 'string'
        ? String((raw.kyc_submission as Record<string, unknown>)._deviceName).trim().slice(0, 80)
        : '',
    ipAddress:
      raw.kyc_submission &&
      typeof raw.kyc_submission === 'object' &&
      typeof (raw.kyc_submission as Record<string, unknown>)._ipAddress === 'string'
        ? String((raw.kyc_submission as Record<string, unknown>)._ipAddress).trim().slice(0, 45)
        : '',
    createdAt: parseTimestampMs(raw.created_at) ?? Date.now(),
    kycStatus,
    kycSubmission,
    demoBalance: roundUsd(Math.max(0, toNum(raw.demo_balance, 10000))),
    liveBalance: roundUsd(Math.max(0, toNum(raw.live_balance, 0))),
    activeMode: raw.active_mode === 'LIVE' ? 'LIVE' : 'DEMO',
    ledgerUpdatedAt: Math.max(0, Math.floor(toNum(raw.ledger_updated_at, 0))) || undefined,
    depositedMethodIds,
    liveTradesCount: wins + losses + pendingCount,
    totalTurnover,
  };
}

export function tradeRowToQuotexTradeDoc(
  raw: Record<string, unknown> | null | undefined
): QuotexTradeDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const uid = typeof raw.user_id === 'string' && raw.user_id.trim() ? raw.user_id.trim() : '';
  const amount = roundUsd(toNum(raw.amount, 0));
  const entryPrice = toNum(raw.entry_price, 0);
  const exitPrice = toNum(raw.exit_price, 0);
  if (!id || !uid || amount <= 0 || entryPrice <= 0 || exitPrice <= 0) return null;

  const direction: QuotexTradeDirection = raw.direction === 'SELL' ? 'SELL' : 'BUY';
  const result: QuotexTradeResult =
    raw.result === 'WIN' ? 'WIN' : raw.result === 'LOSS' ? 'LOSS' : 'DRAW';
  const settledAt = parseTimestampMs(raw.settled_at);
  const createdAtMs = settledAt ?? parseTimestampMs(raw.created_at) ?? Date.now();

  return {
    id,
    uid,
    ...(typeof raw.symbol === 'string' && raw.symbol.trim() ? { symbol: raw.symbol.trim() } : {}),
    pair:
      typeof raw.pair === 'string' && raw.pair.trim() ? raw.pair.trim() : 'EUR/USD (OTC)',
    direction,
    amount,
    payoutPercent: Math.round(toNum(raw.payout_percent, 85)),
    entryPrice,
    exitPrice,
    result,
    pnl: roundUsd(toNum(raw.pnl, 0)),
    balanceAfter: roundUsd(Math.max(0, toNum(raw.balance_after, 0))),
    openedAt: parseTimestampMs(raw.opened_at),
    expiresAt: parseTimestampMs(raw.expires_at),
    settledAt,
    createdAtMs,
  };
}

export function dailyBalanceRowToDoc(
  raw: Record<string, unknown> | null | undefined
): DailyBalanceDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const dateKey = typeof raw.date_key === 'string' ? raw.date_key.trim() : '';
  if (!/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(dateKey)) return null;

  return {
    dateKey,
    openingBalance: roundUsd(Math.max(0, toNum(raw.opening_balance, 0))),
    closingBalance: roundUsd(Math.max(0, toNum(raw.closing_balance, 0))),
    netPnl: roundUsd(toNum(raw.net_pnl, 0)),
    tradesCount: Math.max(0, Math.floor(toNum(raw.trades_count, 0))),
    createdAtMs: parseTimestampMs(raw.created_at),
    updatedAtMs: parseTimestampMs(raw.updated_at),
  };
}

function walletRequestRowToItem(
  raw: Record<string, unknown> | null | undefined
): CloudRestoredWalletRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const userId = typeof raw.user_id === 'string' && raw.user_id.trim() ? raw.user_id.trim() : '';
  const userEmail = normalizeEmail(raw.user_email as string | undefined) || '';
  if (!id || !userId || !userEmail) return null;

  const requestKind = raw.request_kind === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'DEPOSIT';
  const status =
    raw.status === 'APPROVED' || raw.status === 'REJECTED' ? raw.status : 'PENDING';

  return {
    id,
    requestKind,
    userId,
    userName:
      typeof raw.user_name === 'string' && raw.user_name.trim()
        ? raw.user_name.trim()
        : 'Trader',
    userEmail,
    methodId: typeof raw.method_id === 'string' ? raw.method_id : undefined,
    network: typeof raw.network === 'string' && raw.network.trim() ? raw.network.trim() : 'Crypto',
    addressOrWallet:
      typeof raw.address_or_wallet === 'string' ? raw.address_or_wallet : '',
    txHash: typeof raw.tx_hash === 'string' && raw.tx_hash.trim() ? raw.tx_hash.trim() : undefined,
    promoCode:
      typeof raw.promo_code === 'string' && raw.promo_code.trim()
        ? raw.promo_code.trim().toUpperCase()
        : undefined,
    bonusPercent:
      raw.bonus_percent !== null && raw.bonus_percent !== undefined
        ? toNum(raw.bonus_percent, 0)
        : undefined,
    bonusAmount:
      raw.bonus_amount !== null && raw.bonus_amount !== undefined
        ? roundUsd(toNum(raw.bonus_amount, 0))
        : undefined,
    amount: roundUsd(Math.max(0, toNum(raw.amount, 0))),
    status,
    createdAt: parseTimestampMs(raw.created_at_ms) ?? Date.now(),
    reviewedAt: parseTimestampMs(raw.reviewed_at_ms),
    reviewNote:
      typeof raw.review_note === 'string' && raw.review_note.trim()
        ? raw.review_note.trim()
        : undefined,
  };
}

function paymentMethodRowToConfig(
  raw: Record<string, unknown> | null | undefined
): (PaymentMethodConfig & { sortOrder?: number }) | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const label = typeof raw.label === 'string' ? raw.label.trim() : '';
  const address = typeof raw.address === 'string' ? raw.address.trim() : '';
  if (!id || !label || !address) return null;

  const kind =
    raw.kind === 'TRC20' || raw.kind === 'BEP20' || raw.kind === 'CUSTOM' ? raw.kind : 'CUSTOM';
  const cat =
    raw.category === 'E_PAY' || raw.category === 'BANKS' || raw.category === 'CRYPTO'
      ? raw.category
      : undefined;

  const hasCustomScanner = Boolean(raw.has_custom_scanner);
  const rawScannerUrl =
    typeof raw.scanner_data_url === 'string' &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(raw.scanner_data_url.trim())
      ? raw.scanner_data_url.trim()
      : undefined;

  const item: PaymentMethodConfig & { sortOrder?: number } = {
    id,
    label,
    networkName:
      typeof raw.network_name === 'string' && raw.network_name.trim()
        ? raw.network_name.trim()
        : 'Payment Channel',
    address,
    minAmount: roundUsd(Math.max(1, toNum(raw.min_amount, 10))),
    confirmations:
      typeof raw.confirmations === 'string' && raw.confirmations.trim()
        ? raw.confirmations.trim()
        : 'Manual verification',
    enabled: raw.enabled !== false,
    allowDeposit: raw.allow_deposit !== false,
    allowWithdraw: raw.allow_withdraw !== false,
    kind,
    hasCustomScanner,
    scannerUpdatedAt: parseTimestampMs(raw.scanner_updated_at),
    ...(hasCustomScanner && rawScannerUrl ? { scannerDataUrl: rawScannerUrl } : {}),
    updatedAt: parseTimestampMs(raw.updated_at),
    category: cat,
    popular: Boolean(raw.popular),
    iconKey: typeof raw.icon_key === 'string' && raw.icon_key.trim() ? raw.icon_key.trim() : undefined,
    sortOrder: typeof raw.sort_order === 'number' ? raw.sort_order : toNum(raw.sort_order, 0),
  };
  item.category = inferPaymentMethodCategory(item);
  return item;
}

// ============================================================================
// Profile Resolution (canonical email + deterministic multi-row resolution)
// ============================================================================

export function pickAuthoritativeProfileRow(
  rows: readonly Record<string, unknown>[]
): Record<string, unknown> | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  if (rows.length === 1) return rows[0];

  const scored = rows.map((row) => {
    const wins = Math.max(0, Math.floor(toNum(row.wins, 0)));
    const losses = Math.max(0, Math.floor(toNum(row.losses, 0)));
    const tradeCount = wins + losses;
    const turnover = Math.max(0, toNum(row.total_turnover, 0));
    const liveBalance = Math.max(0, toNum(row.live_balance, 0));
    const kycVerified = row.kyc_status === 'VERIFIED';
    const pendingCount = Array.isArray(row.pending_live_trades)
      ? row.pending_live_trades.length
      : 0;
    const hasTrades = tradeCount > 0 || turnover > 0 ? 1 : 0;
    const hasActivity =
      hasTrades || liveBalance > 0 || kycVerified || pendingCount > 0 ? 1 : 0;
    const ledgerAt =
      Math.max(0, Math.floor(toNum(row.ledger_updated_at, 0))) ||
      parseTimestampMs(row.updated_at) ||
      0;
    const id = typeof row.id === 'string' ? row.id : '';
    return {
      row,
      hasActivity,
      hasTrades,
      tradeCount,
      kycScore: kycVerified ? 1 : 0,
      ledgerAt,
      liveBalance,
      id,
    };
  });

  scored.sort((a, b) => {
    if (b.hasActivity !== a.hasActivity) return b.hasActivity - a.hasActivity;
    if (b.hasTrades !== a.hasTrades) return b.hasTrades - a.hasTrades;
    if (Math.abs(b.tradeCount - a.tradeCount) >= 3) return b.tradeCount - a.tradeCount;
    if (b.ledgerAt !== a.ledgerAt) return b.ledgerAt - a.ledgerAt;
    if (b.tradeCount !== a.tradeCount) return b.tradeCount - a.tradeCount;
    if (b.liveBalance !== a.liveBalance) return b.liveBalance - a.liveBalance;
    if (b.kycScore !== a.kycScore) return b.kycScore - a.kycScore;
    return a.id.localeCompare(b.id);
  });

  return scored[0]?.row ?? rows[0];
}

async function resolveProfileRows(
  client: SupabaseClient,
  params: { uid?: string | null; email?: string | null }
): Promise<ResolvedProfileRowsResult> {
  const cleanId = typeof params.uid === 'string' ? params.uid.trim() : '';
  const cleanEmail = normalizeEmail(params.email);
  const canonEmail = cleanEmail ? canonicalizeEmail(cleanEmail) : '';
  if (isSupabaseAnonBlocked()) {
    return {
      primary: null,
      allRows: [],
      allIds: cleanId ? [cleanId] : [],
      allEmails: Array.from(new Set([cleanEmail, canonEmail].filter((e): e is string => Boolean(e)))),
      rlsBlocked: true,
    };
  }

  try {
    const cols = activeProfileColumns();
    const runProfileLookup = async (selectCols: string) => {
      const qList: Promise<unknown>[] = [];
      if (cleanId) {
        qList.push(
          Promise.resolve(client.from('profiles').select(selectCols).eq('id', cleanId).limit(5))
        );
      }
      if (cleanEmail) {
        const candidateEmails = Array.from(new Set([cleanEmail, canonEmail].filter(Boolean)));
        qList.push(
          Promise.resolve(client.from('profiles').select(selectCols).in('email', candidateEmails).limit(10))
        );
      }
      return Promise.all(qList);
    };

    const byId = new Map<string, Record<string, unknown>>();
    let results = await runProfileLookup(cols);
    let sawMissingCol = false;
    let sawRlsBlocked = false;
    for (const res of results) {
      const typed = res as { data?: unknown; error?: unknown; status?: number } | null;
      if (typed?.error && isAnonRlsBlockedError(typed.error, typed.status)) {
        sawRlsBlocked = true;
      } else if (typed?.error && isMissingColumnError(typed.error)) {
        sawMissingCol = true;
      }
    }
    if (sawRlsBlocked) {
      markSupabaseAnonBlocked();
      return {
        primary: null,
        allRows: [],
        allIds: cleanId ? [cleanId] : [],
        allEmails: Array.from(new Set([cleanEmail, canonEmail].filter((e): e is string => Boolean(e)))),
        rlsBlocked: true,
      };
    }
    if (sawMissingCol && cols !== PROFILE_CORE_COLUMNS) {
      useCoreProfileColumnsOnly = true;
      results = await runProfileLookup(PROFILE_CORE_COLUMNS);
    }
    for (const res of results) {
      const typed = res as { data?: unknown; error?: unknown } | null;
      if (typed && !typed.error && Array.isArray(typed.data)) {
        for (const raw of typed.data as Record<string, unknown>[]) {
          const id = typeof raw.id === 'string' ? raw.id.trim() : '';
          if (id) byId.set(id, raw);
        }
      }
    }

    // Fallback Gmail dot-variant check if exact/canonical missed (lightweight id,email scan only)
    if (canonEmail && canonEmail.endsWith('@gmail.com') && byId.size <= (cleanId ? 1 : 0)) {
      const { data: gmailRows, error: gmailErr } = await client
        .from('profiles')
        .select('id,email')
        .ilike('email', '%@gmail.com')
        .limit(250);
      if (!gmailErr && Array.isArray(gmailRows)) {
        const extraIds: string[] = [];
        for (const raw of gmailRows as Record<string, unknown>[]) {
          const rowEmail = normalizeEmail(raw.email as string | undefined);
          const id = typeof raw.id === 'string' ? raw.id.trim() : '';
          if (id && !byId.has(id) && rowEmail && canonicalizeEmail(rowEmail) === canonEmail) {
            extraIds.push(id);
          }
        }
        if (extraIds.length > 0) {
          const { data: extraRows } = await client
            .from('profiles')
            .select(activeProfileColumns())
            .in('id', extraIds)
            .limit(10);
          if (Array.isArray(extraRows)) {
            for (const raw of extraRows as unknown as Record<string, unknown>[]) {
              const id = typeof raw.id === 'string' ? raw.id.trim() : '';
              if (id) byId.set(id, raw);
            }
          }
        }
      }
    }

    // If we initially only had cleanId and found an email on that row, check sibling rows for that email
    if (!cleanEmail && byId.size > 0) {
      const firstRow = Array.from(byId.values())[0];
      const discoveredEmail = normalizeEmail(firstRow.email as string | undefined);
      if (discoveredEmail) {
        const discoveredCanon = canonicalizeEmail(discoveredEmail);
        const candidates = Array.from(new Set([discoveredEmail, discoveredCanon].filter(Boolean)));
        const { data: siblingRows } = await client
          .from('profiles')
          .select(activeProfileColumns())
          .in('email', candidates)
          .limit(10);
        if (Array.isArray(siblingRows)) {
          for (const raw of siblingRows as unknown as Record<string, unknown>[]) {
            const id = typeof raw.id === 'string' ? raw.id.trim() : '';
            if (id) byId.set(id, raw);
          }
        }
      }
    }

    const allRows = Array.from(byId.values());
    const primary = pickAuthoritativeProfileRow(allRows);
    const allIds = Array.from(
      new Set([
        ...(cleanId ? [cleanId] : []),
        ...allRows
          .map((r) => (typeof r.id === 'string' ? r.id.trim() : ''))
          .filter((id) => id.length > 0),
      ])
    );
    const allEmails = Array.from(
      new Set([
        ...(cleanEmail ? [cleanEmail] : []),
        ...(canonEmail ? [canonEmail] : []),
        ...allRows
          .map((r) => normalizeEmail(r.email as string | undefined))
          .filter((em): em is string => Boolean(em)),
      ])
    );

    return { primary, allRows, allIds, allEmails };
  } catch {
    return {
      primary: null,
      allRows: [],
      allIds: cleanId ? [cleanId] : [],
      allEmails: Array.from(new Set([cleanEmail, canonEmail].filter((e): e is string => Boolean(e)))),
    };
  }
}

async function resolveProfileRow(
  client: SupabaseClient,
  params: { uid?: string | null; email?: string | null }
): Promise<Record<string, unknown> | null> {
  const { primary } = await resolveProfileRows(client, params);
  return primary;
}

// ============================================================================
// Atomic Trading & User Profile Persistence (Supabase RPC + Profiles)
// ============================================================================

export async function ensureSupabaseUserInitialized(params: {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  displayName: string;
  country?: string;
  seedInitialBalance?: number;
  seedDemoBalance?: number;
}): Promise<QuotexUserDoc | null> {
  const client = getSupabaseClient();
  if (!client || !params.uid.trim() || isSupabaseAnonBlocked()) return null;

  try {
    const cleanEmail = normalizeEmail(params.email);
    const existingRow = await resolveProfileRow(client, { uid: params.uid, email: cleanEmail });
    if (existingRow) {
      const parsed = profileRowToQuotexUser(existingRow);
      if (parsed && cleanEmail && !existingRow.email) {
        await client
          .from('profiles')
          .update({ email: cleanEmail, updated_at: new Date().toISOString() })
          .eq('id', parsed.uid);
      }
      return parsed;
    }

    const cleanName = (params.displayName || 'Trader').trim().slice(0, 80) || 'Trader';
    const cleanCountry = (params.country || 'BD').trim().slice(0, 60) || 'BD';
    const initialBalance = roundUsd(Math.max(0, Number(params.seedInitialBalance ?? 0) || 0));
    const initialDemo =
      typeof params.seedDemoBalance === 'number' && Number.isFinite(params.seedDemoBalance)
        ? roundUsd(Math.max(0, params.seedDemoBalance))
        : 10000;
    const nowMs = Date.now();

    const insertRow = {
      id: params.uid.trim(),
      email: cleanEmail ?? null,
      display_name: cleanName,
      role: 'user',
      country: cleanCountry,
      active_mode: 'DEMO',
      demo_balance: initialDemo,
      live_balance: initialBalance,
      is_public_leaderboard: true,
      ledger_updated_at: nowMs,
      last_seen_at: nowMs,
      updated_at: new Date().toISOString(),
    };

    let data: unknown = null;
    let error: unknown = null;
    const initialInsert = await client
      .from('profiles')
      .upsert(insertRow, { onConflict: 'id', ignoreDuplicates: true })
      .select(activeProfileColumns())
      .maybeSingle();
    data = initialInsert.data;
    error = initialInsert.error;

    if (error && isMissingColumnError(error)) {
      useCoreProfileColumnsOnly = true;
      const coreInsertRow = {
        id: params.uid.trim(),
        email: cleanEmail ?? null,
        display_name: cleanName,
        country: cleanCountry,
        active_mode: 'DEMO',
        demo_balance: initialDemo,
        live_balance: initialBalance,
        is_public_leaderboard: true,
        ledger_updated_at: nowMs,
        updated_at: new Date().toISOString(),
      };
      const retry = await client
        .from('profiles')
        .upsert(coreInsertRow, { onConflict: 'id', ignoreDuplicates: true })
        .select(PROFILE_CORE_COLUMNS)
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      // Fallback for older schemas missing `role` or `last_seen_at` columns
      const minimalRow = {
        id: params.uid.trim(),
        email: cleanEmail ?? null,
        display_name: cleanName,
        country: cleanCountry,
        active_mode: 'DEMO',
        demo_balance: initialDemo,
        live_balance: initialBalance,
        is_public_leaderboard: true,
        ledger_updated_at: nowMs,
        updated_at: new Date().toISOString(),
      };
      await client
        .from('profiles')
        .upsert(minimalRow, { onConflict: 'id', ignoreDuplicates: true });
      const retryRow = await resolveProfileRow(client, { uid: params.uid, email: cleanEmail });
      return profileRowToQuotexUser(retryRow);
    }

    if (!data) {
      const retryRow = await resolveProfileRow(client, { uid: params.uid, email: cleanEmail });
      return profileRowToQuotexUser(retryRow);
    }
    return profileRowToQuotexUser(data as Record<string, unknown>);
  } catch {
    return null;
  }
}

export async function openLiveTradeInSupabase(params: {
  uid: string;
  amount: number;
  displayName: string;
  country?: string;
  email?: string;
  emailVerified?: boolean;
  seedInitialBalance?: number;
  tradeId?: string;
  pendingTrade?: ActiveTrade;
  knownResolvedUid?: string;
}): Promise<OpenLiveTradeSupabaseResult> {
  const client = getSupabaseClient();
  if (!client || !params.uid.trim()) {
    return { ok: false, reason: 'UNAVAILABLE', currentBalance: 0 };
  }
  if (isSupabaseAnonBlocked()) {
    return { ok: false, reason: 'UNAVAILABLE', currentBalance: 0, rlsBlocked: true };
  }

  try {
    const cleanEmail = normalizeEmail(params.email);
    const knownUid = params.knownResolvedUid?.trim() || '';
    const resolved = knownUid
      ? null
      : await resolveProfileRow(client, { uid: params.uid, email: cleanEmail });
    const targetUserId =
      knownUid ||
      (typeof resolved?.id === 'string' && resolved.id.trim()
        ? resolved.id.trim()
        : params.uid.trim());
    const resolvedName =
      typeof resolved?.display_name === 'string' && resolved.display_name.trim()
        ? resolved.display_name.trim().slice(0, 80)
        : '';
    const resolvedCountry =
      typeof resolved?.country === 'string' && resolved.country.trim()
        ? resolved.country.trim().slice(0, 60)
        : '';
    const requestedName = (params.displayName || '').trim().slice(0, 80);
    const requestedCountry = (params.country || '').trim().slice(0, 60);
    const effectiveName =
      requestedName && requestedName !== 'Trader'
        ? requestedName
        : resolvedName || requestedName || 'Trader';
    const effectiveCountry =
      requestedCountry && requestedCountry !== 'BD'
        ? requestedCountry
        : resolvedCountry || requestedCountry || 'BD';

    const baseArgs = {
      p_user_id: targetUserId,
      p_amount: roundUsd(Math.max(0.01, Number(params.amount) || 0)),
      p_display_name: effectiveName,
      p_country: effectiveCountry,
      p_email: cleanEmail ?? null,
      p_seed_balance: roundUsd(Math.max(0, Number(params.seedInitialBalance ?? 0) || 0)),
    };

    const cleanTradeId = params.tradeId?.trim() || params.pendingTrade?.id?.trim() || null;
    const sanitizedPendingTrade =
      params.pendingTrade && params.pendingTrade.id
        ? { ...params.pendingTrade, stakeDeducted: true }
        : null;

    const isMissingSignatureErr = (err: { code?: string; message?: string } | null | undefined, paramHint: string) => {
      if (!err) return false;
      if (err.code === 'PGRST202' || err.code === '42883') return true;
      const msg = (err.message || '').toLowerCase();
      return msg.includes('could not find the function') || msg.includes(paramHint);
    };

    const callOpenRpc = async () => {
      let resp = await client.rpc('open_live_trade_atomic', {
        ...baseArgs,
        p_trade_id: cleanTradeId,
        p_pending_trade: sanitizedPendingTrade,
      });

      if (resp.error && isMissingSignatureErr(resp.error, 'p_pending_trade')) {
        resp = await client.rpc('open_live_trade_atomic', {
          ...baseArgs,
          p_trade_id: cleanTradeId,
        });
      }

      if (resp.error && isMissingSignatureErr(resp.error, 'p_trade_id')) {
        resp = await client.rpc('open_live_trade_atomic', baseArgs);
      }
      return resp;
    };

    let data: unknown = null;
    let error: { code?: string; message?: string } | null = null;
    const retryDelays = [0, 180, 420, 850];
    for (let attempt = 0; attempt < retryDelays.length; attempt += 1) {
      if (retryDelays[attempt] > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
      }
      const resp = await callOpenRpc();
      data = resp.data;
      error = resp.error;
      if (!error && data && typeof data === 'object') break;
      const errCode = error?.code || '';
      const errMsg = (error?.message || '').toLowerCase();
      const nonRetryable =
        errCode === '23514' ||
        errCode === '22P02' ||
        errCode === '42501' ||
        errMsg.includes('permission denied') ||
        errMsg.includes('row-level security') ||
        errMsg.includes('invalid input syntax');
      if (nonRetryable) break;
    }

    if (error || !data || typeof data !== 'object') {
      const errCode = error?.code || '';
      const errMsg = (error?.message || '').toLowerCase();
      const rlsBlocked = isAnonRlsBlockedError(error);
      if (rlsBlocked) {
        markSupabaseAnonBlocked();
      }
      if (error && !rlsBlocked) {
        console.warn('[supabaseStore] open_live_trade_atomic RPC failed:', error.code, error.message);
      }
      return {
        ok: false,
        reason: 'UNAVAILABLE',
        currentBalance: 0,
        ...(errCode ? { errorCode: errCode } : {}),
        ...(rlsBlocked ? { rlsBlocked: true } : {}),
      };
    }

    const res = data as Record<string, unknown>;
    if (res.ok !== true) {
      return {
        ok: false,
        reason: res.reason === 'INSUFFICIENT_BALANCE' ? 'INSUFFICIENT_BALANCE' : 'UNAVAILABLE',
        currentBalance: roundUsd(Math.max(0, toNum(res.current_balance, 0))),
      };
    }

    const parsedProfile = profileRowToQuotexUser(
      res.profile as Record<string, unknown> | undefined
    );
    const newBalance = roundUsd(Math.max(0, toNum(res.new_balance, parsedProfile?.balance ?? 0)));

    return {
      ok: true,
      newBalance,
      nextUser: parsedProfile ?? {
        uid: targetUserId,
        ...(cleanEmail ? { email: cleanEmail, emailVerified: true } : {}),
        displayName: effectiveName,
        country: effectiveCountry,
        balance: newBalance,
        totalProfit: 0,
        totalTurnover: 0,
        wins: 0,
        losses: 0,
        committedOpenTradeIds: cleanTradeId ? [cleanTradeId] : [],
        isPublicLeaderboard: true,
        updatedAtMs: Date.now(),
      },
    };
  } catch (err) {
    console.warn('[supabaseStore] openLiveTradeInSupabase unexpected error:', err);
    return { ok: false, reason: 'UNAVAILABLE', currentBalance: 0 };
  }
}

export async function settleTradeAtomicallyInSupabase(
  params: Omit<AtomicTradeComputationInput, 'existingUser' | 'existingDailyBalance'> & {
    knownResolvedUid?: string;
  }
): Promise<AtomicTradeComputationOutput | null> {
  const client = getSupabaseClient();
  if (!client || !params.uid.trim() || isSupabaseAnonBlocked()) return null;

  const tradeId = params.tradeId.trim();
  if (!tradeId) return null;

  try {
    const cleanEmail = normalizeEmail(params.email);
    const knownUid = params.knownResolvedUid?.trim() || '';
    const resolved = knownUid
      ? null
      : await resolveProfileRow(client, { uid: params.uid, email: cleanEmail });
    const targetUserId =
      knownUid ||
      (typeof resolved?.id === 'string' && resolved.id.trim()
        ? resolved.id.trim()
        : params.uid.trim());
    const resolvedName =
      typeof resolved?.display_name === 'string' && resolved.display_name.trim()
        ? resolved.display_name.trim().slice(0, 80)
        : '';
    const resolvedCountry =
      typeof resolved?.country === 'string' && resolved.country.trim()
        ? resolved.country.trim().slice(0, 60)
        : '';
    const requestedName = (params.displayName || '').trim().slice(0, 80);
    const requestedCountry = (params.country || '').trim().slice(0, 60);
    const effectiveName =
      requestedName && requestedName !== 'Trader'
        ? requestedName
        : resolvedName || requestedName || 'Trader';
    const effectiveCountry =
      requestedCountry && requestedCountry !== 'BD'
        ? requestedCountry
        : resolvedCountry || requestedCountry || 'BD';

    const settledAtMs =
      typeof params.settledAtMs === 'number' && Number.isFinite(params.settledAtMs) && params.settledAtMs > 0
        ? Math.floor(params.settledAtMs)
        : Date.now();

    const safeEntry =
      typeof params.entryPrice === 'number' && Number.isFinite(params.entryPrice) && params.entryPrice > 0
        ? params.entryPrice
        : 1;
    const safeExit =
      typeof params.exitPrice === 'number' && Number.isFinite(params.exitPrice) && params.exitPrice > 0
        ? params.exitPrice
        : safeEntry;

    const rpcPayload = {
      p_user_id: targetUserId,
      p_trade_id: tradeId,
      p_email: cleanEmail ?? null,
      p_display_name: effectiveName,
      p_country: effectiveCountry,
      p_symbol: (params.symbol || 'EURUSD_OTC').slice(0, 24),
      p_pair: (params.pair || 'EUR/USD (OTC)').slice(0, 40),
      p_direction: params.direction === 'DOWN' || params.direction === 'SELL' ? 'SELL' : 'BUY',
      p_amount: roundUsd(Math.max(0.01, Number(params.amount) || 0)),
      p_payout_percent: Number.isFinite(params.payoutPercent) ? params.payoutPercent : 85,
      p_entry_price: safeEntry,
      p_exit_price: safeExit,
      p_opened_at: params.openedAt ? Math.floor(params.openedAt) : null,
      p_expires_at: params.expiresAt ? Math.floor(params.expiresAt) : null,
      p_settled_at: settledAtMs,
      p_seed_balance: roundUsd(Math.max(0, Number(params.seedInitialBalance ?? 0) || 0)),
      p_stake_already_deducted: params.stakeAlreadyDeducted !== false,
    };

    let data: unknown = null;
    let error: { code?: string; message?: string } | null = null;
    const retryDelays = [0, 180, 420, 850];
    for (let attempt = 0; attempt < retryDelays.length; attempt += 1) {
      if (retryDelays[attempt] > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
      }
      const resp = await client.rpc('settle_trade_atomic', rpcPayload);
      data = resp.data;
      error = resp.error;
      if (!error && data && typeof data === 'object') break;
      const errCode = error?.code || '';
      const errMsg = (error?.message || '').toLowerCase();
      const nonRetryable =
        errCode === '23514' ||
        errCode === '22P02' ||
        errMsg.includes('permission denied') ||
        errMsg.includes('invalid input syntax');
      if (nonRetryable) break;
    }

    if (error || !data || typeof data !== 'object') {
      if (error) {
        console.warn('[supabaseStore] settle_trade_atomic RPC failed:', error.code, error.message);
      }
      return null;
    }

    const raw = data as Record<string, unknown>;
    if (raw.ok === false) {
      console.warn('[supabaseStore] settle_trade_atomic rejected:', raw.reason, raw.error);
      return null;
    }
    const nextUser = profileRowToQuotexUser(raw.profile as Record<string, unknown> | undefined);
    const nextTrade = tradeRowToQuotexTradeDoc(raw.trade as Record<string, unknown> | undefined);
    const nextDaily = dailyBalanceRowToDoc(raw.daily_balance as Record<string, unknown> | undefined);

    const fallback = computeAtomicQuotexSettlement({
      ...params,
      uid: targetUserId,
      tradeId,
      displayName: effectiveName,
      country: effectiveCountry,
      entryPrice: safeEntry,
      exitPrice: safeExit,
      settledAtMs,
      existingUser: nextUser,
      existingDailyBalance: nextDaily,
    });

    const dateKey =
      typeof raw.date_key === 'string' && raw.date_key ? raw.date_key : getUtcDateKey(settledAtMs);
    const result: QuotexTradeResult =
      raw.result === 'WIN' ? 'WIN' : raw.result === 'LOSS' ? 'LOSS' : 'DRAW';
    const pnl = roundUsd(toNum(raw.pnl, nextTrade?.pnl ?? fallback.pnl));
    const newBalance = roundUsd(
      Math.max(0, toNum(raw.new_balance, nextUser?.balance ?? fallback.newBalance))
    );

    return {
      dateKey,
      result,
      pnl,
      newBalance,
      nextUser: nextUser ?? fallback.nextUser,
      nextTrade: nextTrade ?? fallback.nextTrade,
      nextDailyBalance: nextDaily ?? fallback.nextDailyBalance,
    };
  } catch (err) {
    console.warn('[supabaseStore] settleTradeAtomicallyInSupabase unexpected error:', err);
    return null;
  }
}

export async function applyWalletDeltaToSupabaseUserDetailed(params: {
  uid: string;
  email?: string;
  deltaUsd: number;
  displayName?: string;
  country?: string;
  idempotencyKey?: string;
}): Promise<{ ok: boolean; newBalance: number | null; reason?: string; error?: string }> {
  const client = getSupabaseClient();
  if (!client || !params.uid.trim()) {
    return { ok: false, newBalance: null, error: 'Supabase client is not configured.' };
  }

  const rawDelta = Number(params.deltaUsd);
  if (!Number.isFinite(rawDelta) || Math.abs(rawDelta) > 10_000_000) {
    return { ok: false, newBalance: null, reason: 'INVALID_AMOUNT', error: 'Wallet delta is out of allowed bounds.' };
  }
  const delta = roundUsd(rawDelta);
  const cleanEmail = normalizeEmail(params.email);
  const cleanName = (params.displayName || 'Trader').trim().slice(0, 80) || 'Trader';
  const cleanCountry = (params.country || 'BD').trim().slice(0, 60) || 'BD';

  let lastError: string | undefined;
  const cleanKey = params.idempotencyKey?.trim() || null;
  try {
    const baseArgs = {
      p_user_id: params.uid.trim(),
      p_delta: delta,
      p_email: cleanEmail ?? null,
      p_display_name: cleanName,
      p_country: cleanCountry,
    };
    // Prefer atomic SQL RPC when deployed so concurrent trades/withdrawals cannot race
    let { data: rpcData, error: rpcErr } = await client.rpc('apply_wallet_delta_atomic', {
      ...baseArgs,
      p_idempotency_key: cleanKey,
    });
    // NEVER drop p_idempotency_key when calling an older 5-arg RPC (would allow double credit/refund on retry)
    if (
      !cleanKey &&
      rpcErr &&
      (rpcErr.code === 'PGRST202' ||
        rpcErr.code === '42883' ||
        (rpcErr.message || '').toLowerCase().includes('p_idempotency_key'))
    ) {
      const fallback = await client.rpc('apply_wallet_delta_atomic', baseArgs);
      rpcData = fallback.data;
      rpcErr = fallback.error;
    }
    if (!rpcErr && rpcData && typeof rpcData === 'object') {
      const parsed = rpcData as { ok?: unknown; new_balance?: unknown; reason?: unknown; error?: unknown };
      if (parsed.ok === true) {
        return {
          ok: true,
          newBalance: roundUsd(Math.max(0, toNum(parsed.new_balance, 0))),
        };
      }
      if (
        parsed.ok === false &&
        (parsed.reason === 'INSUFFICIENT_BALANCE' || parsed.reason === 'INVALID_AMOUNT')
      ) {
        return {
          ok: false,
          newBalance: null,
          reason: String(parsed.reason),
          error:
            typeof parsed.error === 'string' && parsed.error
              ? parsed.error
              : parsed.reason === 'INSUFFICIENT_BALANCE'
                ? 'Insufficient Live balance for this debit.'
                : 'Wallet delta is out of allowed bounds.',
        };
      }
    }
    if (rpcErr) {
      lastError = `${rpcErr.code ? `[${rpcErr.code}] ` : ''}${rpcErr.message}`;
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
  }

  try {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const existing = await resolveProfileRow(client, { uid: params.uid, email: cleanEmail });
      const nowMs = Date.now();

      if (!existing) {
        if (delta <= 0) {
          return { ok: false, newBalance: null, error: lastError || 'User profile not found in Supabase.' };
        }
        const nextBalance = roundUsd(Math.max(0, delta));
        const insertObj: Record<string, unknown> = {
          id: params.uid.trim(),
          email: cleanEmail ?? null,
          display_name: cleanName,
          country: cleanCountry,
          active_mode: 'LIVE',
          live_balance: nextBalance,
          ledger_updated_at: nowMs,
          updated_at: new Date().toISOString(),
        };
        if (cleanKey && !useCoreProfileColumnsOnly) {
          insertObj.applied_wallet_keys = [cleanKey];
        }
        const { data, error } = await client
          .from('profiles')
          .upsert(insertObj, { onConflict: 'id' })
          .select('live_balance')
          .maybeSingle();
        if (!error && data) {
          return {
            ok: true,
            newBalance: roundUsd(Math.max(0, toNum((data as { live_balance?: unknown }).live_balance, nextBalance))),
          };
        }
        if (error) {
          lastError = `${error.code ? `[${error.code}] ` : ''}${error.message}`;
        }
        if (error && isMissingColumnError(error)) {
          useCoreProfileColumnsOnly = true;
          delete insertObj.applied_wallet_keys;
          const retry = await client
            .from('profiles')
            .upsert(insertObj, { onConflict: 'id' })
            .select('live_balance')
            .maybeSingle();
          if (!retry.error && retry.data) {
            return {
              ok: true,
              newBalance: roundUsd(Math.max(0, toNum((retry.data as { live_balance?: unknown }).live_balance, nextBalance))),
            };
          }
          if (retry.error) {
            lastError = `${retry.error.code ? `[${retry.error.code}] ` : ''}${retry.error.message}`;
          }
        }
        continue;
      }

      const targetId = String(existing.id);
      const existingKeys = Array.isArray(existing.applied_wallet_keys)
        ? existing.applied_wallet_keys.filter((k): k is string => typeof k === 'string')
        : [];
      if (cleanKey && existingKeys.includes(cleanKey)) {
        return { ok: true, newBalance: roundUsd(Math.max(0, toNum(existing.live_balance, 0))) };
      }
      const rawPrevLiveValue = existing.live_balance;
      const rawPrevLive = toNum(rawPrevLiveValue, 0);
      const baseBalance = roundUsd(Math.max(0, rawPrevLive));
      if (delta < 0 && baseBalance + delta < -0.001) {
        return {
          ok: false,
          newBalance: null,
          reason: 'INSUFFICIENT_BALANCE',
          error: 'Insufficient Live balance for this debit.',
        };
      }
      const nextBalance = roundUsd(Math.max(0, baseBalance + delta));
      const updatePayload: Record<string, unknown> = {
        live_balance: nextBalance,
        ledger_updated_at: Math.max(toNum(existing.ledger_updated_at, 0), nowMs),
        updated_at: new Date().toISOString(),
      };
      if (cleanKey && !useCoreProfileColumnsOnly) {
        const deduped = Array.from(new Set([...existingKeys, cleanKey]));
        updatePayload.applied_wallet_keys = deduped.slice(-200);
      }

      // Optimistic concurrency guard prevents concurrent deposit/withdraw/trade updates from overwriting each other
      const buildUpdate = (body: Record<string, unknown>) => {
        const base = client.from('profiles').update(body).eq('id', targetId);
        const guarded =
          rawPrevLiveValue === null || rawPrevLiveValue === undefined
            ? base.is('live_balance', null)
            : base.eq('live_balance', rawPrevLiveValue);
        return guarded.select('live_balance').maybeSingle();
      };

      let { data: updated, error } = await buildUpdate(updatePayload);

      if (error && isMissingColumnError(error)) {
        useCoreProfileColumnsOnly = true;
        delete updatePayload.applied_wallet_keys;
        const retry = await buildUpdate(updatePayload);
        updated = retry.data;
        error = retry.error;
      }

      if (!error && updated) {
        return {
          ok: true,
          newBalance: roundUsd(Math.max(0, toNum((updated as { live_balance?: unknown }).live_balance, nextBalance))),
        };
      }
      if (error) {
        lastError = `${error.code ? `[${error.code}] ` : ''}${error.message}`;
      } else {
        lastError = 'Concurrent balance update detected, retrying...';
      }
    }
    if (lastError) {
      console.warn('[supabaseStore] applyWalletDeltaToSupabaseUser failed:', lastError);
    }
    return { ok: false, newBalance: null, error: lastError || 'Balance update returned no row (check Supabase RLS policies).' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[supabaseStore] applyWalletDeltaToSupabaseUser unexpected error:', msg);
    return { ok: false, newBalance: null, error: msg.slice(0, 200) };
  }
}

export async function applyWalletDeltaToSupabaseUser(params: {
  uid: string;
  email?: string;
  deltaUsd: number;
  displayName?: string;
  country?: string;
  idempotencyKey?: string;
}): Promise<number | null> {
  const res = await applyWalletDeltaToSupabaseUserDetailed(params);
  return res.ok ? res.newBalance : null;
}

export async function syncAuthoritativeBalanceToSupabaseUser(params: {
  targetUid: string;
  email?: string;
  balance: number;
  knownCloudBalance?: number;
  displayName?: string;
  country?: string;
  activeMode?: AccountMode;
  idempotencyKey?: string;
  onlyIfUntraded?: boolean;
}): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || !params.targetUid.trim()) return false;
  try {
    const nextBalance = roundUsd(Math.max(0, Number(params.balance) || 0));
    if (nextBalance <= 0) return false;
    const onlyIfUntraded = params.onlyIfUntraded !== false;
    const existing = await resolveProfileRow(client, { uid: params.targetUid, email: params.email });

    if (existing) {
      const targetId = String(existing.id);
      const existingBalance = roundUsd(Math.max(0, toNum(existing.live_balance, 0)));
      const existingWins = Math.max(0, Math.floor(toNum(existing.wins, 0)));
      const existingLosses = Math.max(0, Math.floor(toNum(existing.losses, 0)));
      const existingTurnover = roundUsd(Math.max(0, toNum(existing.total_turnover, 0)));
      const existingOpenedCount = Array.isArray(existing.opened_trade_ids)
        ? existing.opened_trade_ids.length
        : 0;
      const existingPendingCount = Array.isArray(existing.pending_live_trades)
        ? existing.pending_live_trades.length
        : 0;
      const existingWalletKeys = Array.isArray(existing.applied_wallet_keys)
        ? existing.applied_wallet_keys.filter((k): k is string => typeof k === 'string')
        : [];
      const legacyKey = params.idempotencyKey || `legacy_seed_${targetId}`;
      const alreadySeeded = existingWalletKeys.some(
        (k) => k === legacyKey || k.startsWith('legacy_seed_')
      );

      if (
        onlyIfUntraded &&
        (existingBalance > 0 ||
          existingWins > 0 ||
          existingLosses > 0 ||
          existingTurnover > 0 ||
          existingOpenedCount > 0 ||
          existingPendingCount > 0 ||
          alreadySeeded)
      ) {
        return false;
      }

      if (onlyIfUntraded) {
        const [{ count: tradesCount }, { count: activeWithdrawalCount }] = await Promise.all([
          client
            .from('trades')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', targetId),
          client
            .from('wallet_requests')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', targetId)
            .eq('request_kind', 'WITHDRAWAL')
            .neq('status', 'REJECTED'),
        ]);
        if ((tradesCount ?? 0) > 0 || (activeWithdrawalCount ?? 0) > 0) {
          return false;
        }
      }

      if (existingBalance >= nextBalance && nextBalance > 0) {
        return true;
      }

      // Prefer atomic RPC with a permanent one-time legacy seed key so refreshes can never credit twice
      const applied = await applyWalletDeltaToSupabaseUser({
        uid: targetId,
        email: params.email,
        deltaUsd: roundUsd(nextBalance - existingBalance),
        displayName: params.displayName,
        country: params.country,
        idempotencyKey: legacyKey,
      });
      if (applied !== null && roundUsd(applied) >= nextBalance) {
        return true;
      }

      const nextKeys = Array.from(new Set([...existingWalletKeys, legacyKey])).slice(-100);
      const patch: Record<string, unknown> = {
        live_balance: nextBalance,
        applied_wallet_keys: nextKeys,
        ledger_updated_at: Math.max(toNum(existing.ledger_updated_at, 0), Date.now()),
        updated_at: new Date().toISOString(),
      };
      if (params.activeMode === 'LIVE' || params.activeMode === 'DEMO') {
        patch.active_mode = params.activeMode;
      }

      const { data: updatedRow, error } = await client
        .from('profiles')
        .update(patch)
        .eq('id', targetId)
        .eq('live_balance', existing.live_balance ?? 0)
        .eq('wins', 0)
        .eq('losses', 0)
        .eq('total_turnover', 0)
        .select('id, live_balance')
        .maybeSingle();

      return Boolean(
        !error &&
          updatedRow &&
          roundUsd(Math.max(0, toNum((updatedRow as { live_balance?: unknown }).live_balance, -1))) ===
            nextBalance
      );
    }

    const created = await ensureSupabaseUserInitialized({
      uid: params.targetUid,
      email: params.email,
      emailVerified: true,
      displayName: params.displayName || 'Trader',
      country: params.country || 'BD',
      seedInitialBalance: nextBalance,
    });
    return Boolean(created);
  } catch {
    return false;
  }
}

// ============================================================================
// User Account Persistence & Subcollection Hydration
// ============================================================================

export async function loadUserAccountFromSupabase(
  uid?: string,
  email?: string
): Promise<CloudRestoredUserAccount | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const row = await resolveProfileRow(client, { uid, email });
    return profileRowToUserAccount(row);
  } catch {
    return null;
  }
}

export async function loadUserProfileFromSupabase(
  uid?: string,
  email?: string
): Promise<CloudRestoredUser | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { primary, allRows } = await resolveProfileRows(client, { uid, email });
    const user = profileRowToCloudRestoredUser(primary);
    if (!user) return null;
    const verifiedSibling = allRows
      .map((r) => profileRowToCloudRestoredUser(r))
      .find((u) => u && u.kycStatus === 'VERIFIED');
    if (verifiedSibling && user.kycStatus !== 'VERIFIED') {
      user.kycStatus = 'VERIFIED';
      if (!user.kycSubmission && verifiedSibling.kycSubmission) {
        user.kycSubmission = verifiedSibling.kycSubmission;
      }
    }
    return user;
  } catch {
    return null;
  }
}

export async function loadUserProfileSnapshotFromSupabase(
  uid?: string,
  email?: string,
  preResolved?: ResolvedProfileRowsResult
): Promise<{
  quotexUser: QuotexUserDoc | null;
  account: CloudRestoredUserAccount | null;
  profile: CloudRestoredUser | null;
  rlsBlocked?: boolean;
}> {
  const client = getSupabaseClient();
  if (!client) return { quotexUser: null, account: null, profile: null };
  if (isSupabaseAnonBlocked()) {
    return { quotexUser: null, account: null, profile: null, rlsBlocked: true };
  }
  try {
    const resolved = preResolved ?? (await resolveProfileRows(client, { uid, email }));
    if (resolved.rlsBlocked) {
      return { quotexUser: null, account: null, profile: null, rlsBlocked: true };
    }
    const { primary, allRows } = resolved;
    const quotexUser = profileRowToQuotexUser(primary);
    const account = profileRowToUserAccount(primary);
    const profile = profileRowToCloudRestoredUser(primary);
    if (profile && profile.kycStatus !== 'VERIFIED') {
      const verifiedSibling = allRows
        .map((r) => profileRowToCloudRestoredUser(r))
        .find((u) => u && u.kycStatus === 'VERIFIED');
      if (verifiedSibling) {
        profile.kycStatus = 'VERIFIED';
        if (!profile.kycSubmission && verifiedSibling.kycSubmission) {
          profile.kycSubmission = verifiedSibling.kycSubmission;
        }
      }
    }
    return { quotexUser, account, profile };
  } catch {
    return { quotexUser: null, account: null, profile: null };
  }
}

export function mergePendingLiveTradesLists(
  existingRaw: unknown,
  incomingList: readonly ActiveTrade[] | null | undefined,
  excludeTradeIds?: readonly string[],
  limit = 50
): ActiveTrade[] {
  const excluded = new Set(excludeTradeIds ?? []);
  const byId = new Map<string, ActiveTrade>();
  const addTrade = (t: ActiveTrade) => {
    if (!t || !t.id || excluded.has(t.id)) return;
    if (!byId.has(t.id)) {
      byId.set(t.id, { ...t, stakeDeducted: true });
    }
  };
  if (Array.isArray(incomingList)) {
    for (const t of incomingList) {
      addTrade(t);
    }
  }
  const existingDecoded = Array.isArray(existingRaw)
    ? decodePendingTradesJson(JSON.stringify(existingRaw))
    : typeof existingRaw === 'string'
      ? decodePendingTradesJson(existingRaw)
      : [];
  for (const t of existingDecoded) {
    addTrade(t);
  }
  return Array.from(byId.values())
    .sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0))
    .slice(0, Math.max(1, limit));
}

export async function syncSessionStateAtomicallyInSupabase(params: {
  uid: string;
  email?: string;
  displayName?: string;
  country?: string;
  activeMode?: AccountMode;
  demoBalance?: number;
  pendingLiveTrades?: readonly ActiveTrade[];
  depositedMethodIds?: readonly string[];
  ledgerUpdatedAt?: number;
  lastSeenAt?: number;
  excludeTradeIds?: readonly string[];
}): Promise<CloudRestoredUserAccount | null> {
  const client = getSupabaseClient();
  const cleanUid = params.uid?.trim();
  const cleanEmail = normalizeEmail(params.email);
  if (!client || (!cleanUid && !cleanEmail) || isSupabaseAnonBlocked()) return null;

  const nowMs = Date.now();
  const incomingLedgerAt =
    typeof params.ledgerUpdatedAt === 'number' && Number.isFinite(params.ledgerUpdatedAt)
      ? Math.max(0, Math.floor(params.ledgerUpdatedAt))
      : nowMs;
  const lastSeenMs =
    typeof params.lastSeenAt === 'number' && Number.isFinite(params.lastSeenAt)
      ? Math.max(nowMs, Math.floor(params.lastSeenAt))
      : nowMs;
  const excluded = new Set(params.excludeTradeIds ?? []);
  const cleanedPending = Array.isArray(params.pendingLiveTrades)
    ? params.pendingLiveTrades
        .filter((t) => t && t.id && !excluded.has(t.id))
        .slice(0, 50)
        .map((t) => ({ ...t, stakeDeducted: true }))
    : null;
  const cleanedMethods = Array.isArray(params.depositedMethodIds)
    ? Array.from(new Set(params.depositedMethodIds)).slice(0, 20)
    : null;
  const safeDemo =
    typeof params.demoBalance === 'number' && Number.isFinite(params.demoBalance)
      ? roundUsd(Math.max(0, params.demoBalance))
      : null;

  try {
    const { data, error } = await client.rpc('sync_user_session_state_atomic', {
      p_user_id: cleanUid || cleanEmail || '',
      p_email: cleanEmail ?? null,
      p_display_name: params.displayName ? params.displayName.trim().slice(0, 80) : null,
      p_country: params.country ? params.country.trim().slice(0, 60) : null,
      p_active_mode: params.activeMode ?? null,
      p_demo_balance: safeDemo,
      p_pending_live_trades: cleanedPending,
      p_deposited_method_ids: cleanedMethods,
      p_ledger_updated_at: incomingLedgerAt,
      p_last_seen_at: lastSeenMs,
    });

    if (!error && data && typeof data === 'object' && (data as { ok?: unknown }).ok === true) {
      const profile = (data as { profile?: Record<string, unknown> }).profile;
      return profileRowToUserAccount(profile);
    }

    // Fallback if sync_user_session_state_atomic RPC is not yet deployed:
    // Monotonic non-live-balance PATCH on profiles (never overwrites live_balance or drops concurrent pending trades).
    const existingRow = await resolveProfileRow(client, { uid: cleanUid, email: cleanEmail });
    if (!existingRow || typeof existingRow.id !== 'string') return null;
    const existingLedgerAt = Math.max(0, Math.floor(toNum(existingRow.ledger_updated_at, 0)));
    const patchPayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (incomingLedgerAt >= existingLedgerAt) {
      if (params.activeMode) patchPayload.active_mode = params.activeMode === 'LIVE' ? 'LIVE' : 'DEMO';
      if (safeDemo !== null) patchPayload.demo_balance = safeDemo;
      if (cleanedPending !== null) {
        patchPayload.pending_live_trades = mergePendingLiveTradesLists(
          existingRow.pending_live_trades,
          cleanedPending,
          params.excludeTradeIds,
          50
        );
      }
      if (cleanedMethods !== null) patchPayload.deposited_method_ids = cleanedMethods;
      patchPayload.ledger_updated_at = Math.max(existingLedgerAt, incomingLedgerAt);
    }
    const { data: patched } = await client
      .from('profiles')
      .update(patchPayload)
      .eq('id', existingRow.id)
      .select(PROFILE_COLUMNS)
      .maybeSingle();
    return patched ? profileRowToUserAccount(patched as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function syncPendingLiveTradesToSupabase(params: {
  uid: string;
  email?: string;
  activeTrades: readonly ActiveTrade[];
  excludeTradeIds?: readonly string[];
}): Promise<boolean> {
  const client = getSupabaseClient();
  const cleanUid = params.uid?.trim();
  const cleanEmail = normalizeEmail(params.email);
  if (!client || (!cleanUid && !cleanEmail)) return false;

  try {
    const existingRow = await resolveProfileRow(client, { uid: cleanUid, email: cleanEmail });
    const targetId =
      typeof existingRow?.id === 'string' && existingRow.id.trim()
        ? existingRow.id.trim()
        : '';
    if (!targetId) return false;

    const mergedPending = mergePendingLiveTradesLists(
      existingRow?.pending_live_trades,
      params.activeTrades,
      params.excludeTradeIds,
      50
    );

    const { error } = await client
      .from('profiles')
      .update({
        pending_live_trades: mergedPending,
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetId);

    return !error;
  } catch {
    return false;
  }
}

export async function saveUserAccountToSupabase(
  input: UserAccountCloudInput & { skipLiveBalanceOverwrite?: boolean }
): Promise<CloudRestoredUserAccount | null> {
  const client = getSupabaseClient();
  const cleanEmail = normalizeEmail(input.email);
  const cleanUid = input.uid?.trim();
  if (!client || !cleanUid || !cleanEmail) return null;

  try {
    const existingRow = await resolveProfileRow(client, { uid: cleanUid, email: cleanEmail });
    const existingItem = profileRowToUserAccount(existingRow);

    const incomingLedgerAt =
      typeof input.ledgerUpdatedAt === 'number' && Number.isFinite(input.ledgerUpdatedAt)
        ? Math.floor(input.ledgerUpdatedAt)
        : Date.now();

    const pendingTrades = input.pendingLiveTradesJson
      ? decodePendingTradesJson(input.pendingLiveTradesJson).map((t) => ({
          ...t,
          stakeDeducted: true,
        }))
      : undefined;

    if (existingItem && existingItem.ledgerUpdatedAt > incomingLedgerAt) {
      // Even if Postgres ledger_updated_at is slightly ahead due to clock skew,
      // allow safe metadata & merged pending_live_trades cleanup when live_balance is NOT overwritten.
      if (input.skipLiveBalanceOverwrite && (pendingTrades !== undefined || input.activeMode)) {
        const safePatch: Record<string, unknown> = {
          active_mode: input.activeMode === 'LIVE' ? 'LIVE' : 'DEMO',
          demo_balance: safeFiniteBalance(input.demoBalance, existingItem.demoBalance ?? 10000),
          updated_at: new Date().toISOString(),
        };
        if (pendingTrades !== undefined) {
          safePatch.pending_live_trades = mergePendingLiveTradesLists(
            existingRow?.pending_live_trades,
            pendingTrades,
            undefined,
            50
          );
        }
        const { data: patchedRow } = await client
          .from('profiles')
          .update(safePatch)
          .eq('id', existingItem.uid)
          .select(PROFILE_COLUMNS)
          .maybeSingle();
        if (patchedRow) {
          return profileRowToUserAccount(patchedRow as Record<string, unknown>);
        }
      }
      return existingItem;
    }

    let nextLive = roundUsd(Math.max(0, Number(input.liveBalance) || 0));
    if (input.skipLiveBalanceOverwrite && existingItem) {
      nextLive = existingItem.liveBalance;
    } else if (
      existingItem &&
      existingItem.liveBalance > 0 &&
      nextLive === 0 &&
      !input.allowZeroLiveOverwrite
    ) {
      nextLive = existingItem.liveBalance;
    }

    const nextDemo = safeFiniteBalance(input.demoBalance, existingItem?.demoBalance ?? 10000);
    const targetId = existingItem?.uid || cleanUid;
    const depositedMethods = Array.isArray(input.depositedMethodIds)
      ? Array.from(new Set(input.depositedMethodIds)).slice(0, 20)
      : existingItem?.depositedMethodIds ?? [];

    if (existingItem) {
      const updateOnlyPayload: Record<string, unknown> = {
        display_name: (input.fullName || existingItem.fullName || 'Trader').trim().slice(0, 80) || 'Trader',
        active_mode: input.activeMode === 'LIVE' ? 'LIVE' : 'DEMO',
        demo_balance: nextDemo,
        ...(input.skipLiveBalanceOverwrite ? {} : { live_balance: nextLive }),
        deposited_method_ids: depositedMethods,
        ledger_updated_at: Math.max(existingItem.ledgerUpdatedAt ?? 0, incomingLedgerAt),
        updated_at: new Date().toISOString(),
      };
      if (pendingTrades !== undefined) {
        updateOnlyPayload.pending_live_trades = mergePendingLiveTradesLists(
          existingRow?.pending_live_trades,
          pendingTrades,
          undefined,
          50
        );
      }
      const { data, error } = await client
        .from('profiles')
        .update(updateOnlyPayload)
        .eq('id', targetId)
        .select(PROFILE_COLUMNS)
        .maybeSingle();
      if (error || !data) return existingItem;
      return profileRowToUserAccount(data as Record<string, unknown>);
    }

    const insertPayload: Record<string, unknown> = {
      id: targetId,
      email: cleanEmail,
      display_name: (input.fullName || 'Trader').trim().slice(0, 80) || 'Trader',
      active_mode: input.activeMode === 'LIVE' ? 'LIVE' : 'DEMO',
      demo_balance: nextDemo,
      live_balance: nextLive,
      deposited_method_ids: depositedMethods,
      ledger_updated_at: incomingLedgerAt,
      updated_at: new Date().toISOString(),
    };
    if (pendingTrades !== undefined) {
      insertPayload.pending_live_trades = pendingTrades;
    }

    const { data, error } = await client
      .from('profiles')
      .upsert(insertPayload, { onConflict: 'id' })
      .select(PROFILE_COLUMNS)
      .maybeSingle();

    if (error || !data) {
      const retryRow = await resolveProfileRow(client, { uid: cleanUid, email: cleanEmail });
      return profileRowToUserAccount(retryRow) ?? existingItem;
    }
    return profileRowToUserAccount(data as Record<string, unknown>);
  } catch {
    return null;
  }
}

export async function loadUserSubcollectionsFromSupabase(
  uid?: string,
  fallbackUser: { userId?: string; userName?: string; userEmail?: string } = {},
  preResolved?: ResolvedProfileRowsResult
): Promise<LoadedUserSubcollections> {
  const empty: LoadedUserSubcollections = {
    deposits: [],
    withdrawals: [],
    transactions: [],
    demoClosedTrades: [],
    liveClosedTrades: [],
  };
  const client = getSupabaseClient();
  if (!client || isSupabaseAnonBlocked()) return empty;

  const cleanUid = uid?.trim() || fallbackUser.userId?.trim() || '';
  const cleanEmail = normalizeEmail(fallbackUser.userEmail);
  if (!cleanUid && !cleanEmail) return empty;

  try {
    const resolvedRows =
      preResolved ??
      (await resolveProfileRows(client, {
        uid: cleanUid,
        email: cleanEmail,
      }));
    if (resolvedRows.rlsBlocked) {
      return { ...empty, hadTradesError: true, hadWalletError: true };
    }
    const { primary: resolved, allIds, allEmails } = resolvedRows;

    const walletFilters: string[] = [];
    if (allIds.length > 0) walletFilters.push(`user_id.in.(${encodePostgrestInList(allIds)})`);
    if (allEmails.length > 0) walletFilters.push(`user_email.in.(${encodePostgrestInList(allEmails)})`);

    const tradeFilters: string[] = [];
    if (allIds.length > 0) tradeFilters.push(`user_id.in.(${encodePostgrestInList(allIds)})`);
    if (allEmails.length > 0) tradeFilters.push(`email.in.(${encodePostgrestInList(allEmails)})`);

    const [walletRes, tradesRes] = await Promise.all([
      walletFilters.length > 0
        ? client
            .from('wallet_requests')
            .select(WALLET_REQUEST_COLUMNS)
            .or(walletFilters.join(','))
            .order('created_at_ms', { ascending: false })
            .limit(250)
        : Promise.resolve({ data: [], error: null }),
      tradeFilters.length > 0
        ? client
            .from('trades')
            .select(TRADE_COLUMNS)
            .or(tradeFilters.join(','))
            .order('settled_at', { ascending: false })
            .order('created_at', { ascending: false })
            .limit(500)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const hadWalletError = Boolean(walletRes.error);
    const hadTradesError = Boolean(tradesRes.error);
    if (
      (walletRes.error && isAnonRlsBlockedError(walletRes.error)) ||
      (tradesRes.error && isAnonRlsBlockedError(tradesRes.error))
    ) {
      markSupabaseAnonBlocked();
    }

    const deposits: CryptoDepositRequest[] = [];
    const withdrawals: CryptoWithdrawalRequest[] = [];
    const transactions: WalletTransaction[] = [];

    const resolvedLiveBalance = roundUsd(Math.max(0, toNum(resolved?.live_balance, 0)));
    for (const row of (walletRes.data ?? []) as Record<string, unknown>[]) {
      const item = walletRequestRowToItem(row);
      if (!item) continue;
      if (item.requestKind === 'DEPOSIT') {
        deposits.push({
          id: item.id,
          userId: item.userId,
          userName: item.userName,
          userEmail: item.userEmail,
          methodId: item.methodId,
          network: item.network,
          walletAddress: item.addressOrWallet,
          amount: item.amount,
          txHash: item.txHash || '',
          promoCode: item.promoCode,
          bonusPercent: item.bonusPercent,
          bonusAmount: item.bonusAmount,
          status: item.status,
          createdAt: item.createdAt,
          reviewedAt: item.reviewedAt,
          reviewNote: item.reviewNote,
        });
        transactions.push({
          id: `tx_${item.id}`,
          type: 'DEPOSIT',
          amount: item.amount,
          balanceAfter: resolvedLiveBalance,
          methodOrAsset: item.network,
          status:
            item.status === 'APPROVED'
              ? 'COMPLETED'
              : item.status === 'REJECTED'
                ? 'REJECTED'
                : 'PENDING',
          timestamp: item.reviewedAt ?? item.createdAt,
          note:
            item.status === 'APPROVED'
              ? `Approved ${item.network} deposit · TxID ${item.txHash || item.id}`
              : item.status === 'REJECTED'
                ? item.reviewNote || `Deposit rejected · TxID ${item.txHash || item.id}`
                : `Pending verification · TxID ${item.txHash || item.id}`,
          txHash: item.txHash,
          network: item.network,
          requestId: item.id,
        });
      } else {
        withdrawals.push({
          id: item.id,
          userId: item.userId,
          userName: item.userName,
          userEmail: item.userEmail,
          methodId: item.methodId,
          network: item.network,
          destinationAddress: item.addressOrWallet,
          amount: item.amount,
          status: item.status,
          createdAt: item.createdAt,
          reviewedAt: item.reviewedAt,
          reviewNote: item.reviewNote,
        });
        transactions.push({
          id: `tx_${item.id}`,
          type: 'WITHDRAWAL',
          amount: -Math.abs(item.amount),
          balanceAfter: resolvedLiveBalance,
          methodOrAsset: item.network,
          status:
            item.status === 'APPROVED'
              ? 'COMPLETED'
              : item.status === 'REJECTED'
                ? 'REJECTED'
                : 'PENDING',
          timestamp: item.reviewedAt ?? item.createdAt,
          note:
            item.status === 'APPROVED'
              ? `Approved ${item.network} withdrawal · ${item.addressOrWallet}`
              : item.status === 'REJECTED'
                ? item.reviewNote || 'Withdrawal rejected & refunded'
                : `Pending payout to ${item.addressOrWallet}`,
          network: item.network,
          requestId: item.id,
        });
      }
    }

    const liveClosedTrades: ClosedTrade[] = [];
    for (const row of (tradesRes.data ?? []) as Record<string, unknown>[]) {
      const q = tradeRowToQuotexTradeDoc(row);
      if (!q) continue;
      const settledAt = q.settledAt ?? q.createdAtMs;
      const openedAt = q.openedAt ?? Math.max(0, settledAt - 60_000);
      const expiresAt = q.expiresAt ?? settledAt;
      const durationSec = Math.max(
        30,
        Math.round((expiresAt - openedAt) / 1000)
      ) as ClosedTrade['durationSeconds'];
      const symbol =
        q.symbol && q.symbol in ASSET_MAP
          ? (q.symbol as ClosedTrade['symbol'])
          : 'EURUSD_OTC';
      const totalReturn =
        q.result === 'WIN'
          ? roundUsd(q.amount + q.pnl)
          : q.result === 'DRAW'
            ? roundUsd(q.amount)
            : 0;

      liveClosedTrades.push({
        id: q.id,
        symbol,
        pair: q.pair,
        direction: q.direction === 'SELL' ? 'DOWN' : 'UP',
        amount: q.amount,
        payoutPercent: q.payoutPercent,
        entryPrice: q.entryPrice,
        openedAt,
        expiresAt,
        durationSeconds: durationSec,
        closePrice: q.exitPrice,
        settledAt,
        outcome: q.result === 'WIN' ? 'WON' : q.result === 'LOSS' ? 'LOST' : 'TIE',
        profitLoss: q.pnl,
        totalReturn,
      });
    }

    const liveClosedById = new Map<string, ClosedTrade>();
    for (const trade of liveClosedTrades) {
      const existing = liveClosedById.get(trade.id);
      if (!existing || trade.settledAt >= existing.settledAt) {
        liveClosedById.set(trade.id, trade);
      }
    }
    const dedupedLiveClosedTrades = Array.from(liveClosedById.values()).sort(
      (a, b) => b.settledAt - a.settledAt
    );

    deposits.sort((a, b) => b.createdAt - a.createdAt);
    withdrawals.sort((a, b) => b.createdAt - a.createdAt);
    transactions.sort((a, b) => b.timestamp - a.timestamp);

    return {
      deposits,
      withdrawals,
      transactions,
      demoClosedTrades: [],
      liveClosedTrades: dedupedLiveClosedTrades,
      ...(hadTradesError ? { hadTradesError: true } : {}),
      ...(hadWalletError ? { hadWalletError: true } : {}),
    };
  } catch {
    return {
      ...empty,
      hadTradesError: true,
      hadWalletError: true,
    };
  }
}

export async function syncUserDepositsBatchToSupabase(
  uid: string,
  deposits: readonly CryptoDepositRequest[]
): Promise<{ syncedCount: number }> {
  const client = getSupabaseClient();
  if (!client || !uid.trim() || deposits.length === 0) return { syncedCount: 0 };

  const rows = deposits.slice(0, 60).map((d) => ({
    id: d.id,
    request_kind: 'DEPOSIT',
    user_id: d.userId || uid,
    user_name: (d.userName || 'Trader').slice(0, 80),
    user_email: (d.userEmail || '').trim().toLowerCase(),
    method_id: d.methodId || 'usdt_trc20',
    network: d.network || 'Crypto',
    address_or_wallet: d.walletAddress || '',
    amount: roundUsd(Math.max(0, d.amount)),
    tx_hash: d.txHash || '',
    promo_code: d.promoCode ?? null,
    bonus_percent: d.bonusPercent ?? null,
    bonus_amount: d.bonusAmount ?? null,
    status: d.status || 'PENDING',
    review_note: d.reviewNote ?? null,
    created_at_ms: Math.floor(d.createdAt || Date.now()),
    reviewed_at_ms: d.reviewedAt ? Math.floor(d.reviewedAt) : null,
    updated_at: new Date().toISOString(),
  }));

  try {
    // Insert-only from user tabs so stale PENDING state can never overwrite admin APPROVED/REJECTED decisions.
    const { error } = await client
      .from('wallet_requests')
      .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
    return { syncedCount: error ? 0 : rows.length };
  } catch {
    return { syncedCount: 0 };
  }
}

export async function syncUserWithdrawalsBatchToSupabase(
  uid: string,
  withdrawals: readonly CryptoWithdrawalRequest[]
): Promise<{ syncedCount: number }> {
  const client = getSupabaseClient();
  if (!client || !uid.trim() || withdrawals.length === 0) return { syncedCount: 0 };

  const rows = withdrawals.slice(0, 60).map((w) => ({
    id: w.id,
    request_kind: 'WITHDRAWAL',
    user_id: w.userId || uid,
    user_name: (w.userName || 'Trader').slice(0, 80),
    user_email: (w.userEmail || '').trim().toLowerCase(),
    method_id: w.methodId || 'usdt_trc20',
    network: w.network || 'Crypto',
    address_or_wallet: w.destinationAddress || '',
    amount: roundUsd(Math.max(0, w.amount)),
    tx_hash: '',
    promo_code: null,
    bonus_percent: null,
    bonus_amount: null,
    status: w.status || 'PENDING',
    review_note: w.reviewNote ?? null,
    created_at_ms: Math.floor(w.createdAt || Date.now()),
    reviewed_at_ms: w.reviewedAt ? Math.floor(w.reviewedAt) : null,
    updated_at: new Date().toISOString(),
  }));

  try {
    // Insert-only from user tabs so stale PENDING state can never overwrite admin APPROVED/REJECTED decisions.
    const { error } = await client
      .from('wallet_requests')
      .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
    return { syncedCount: error ? 0 : rows.length };
  } catch {
    return { syncedCount: 0 };
  }
}

// ============================================================================
// Leaderboard Daily
// ============================================================================

export async function loadDailyBalancesFromSupabase(
  uid?: string,
  email?: string,
  preResolved?: ResolvedProfileRowsResult
): Promise<DailyBalanceDoc[]> {
  const client = getSupabaseClient();
  if (!client || isSupabaseAnonBlocked()) return [];
  const cleanUid = uid?.trim() || '';
  const cleanEmail = normalizeEmail(email);
  if (!cleanUid && !cleanEmail) return [];

  try {
    const resolvedRows =
      preResolved ?? (await resolveProfileRows(client, { uid: cleanUid, email: cleanEmail }));
    if (resolvedRows.rlsBlocked) return [];
    const { allIds } = resolvedRows;
    const targetIds = allIds.length > 0 ? allIds : cleanUid ? [cleanUid] : [];
    if (targetIds.length === 0) return [];

    const { data, error } = await client
      .from('daily_balances')
      .select(DAILY_BALANCE_COLUMNS)
      .in('user_id', targetIds)
      .order('date_key', { ascending: false })
      .limit(60);
    if (error || !Array.isArray(data)) return [];

    const out: DailyBalanceDoc[] = [];
    for (const row of data as Record<string, unknown>[]) {
      const parsed = dailyBalanceRowToDoc(row);
      if (parsed) out.push(parsed);
    }
    return out;
  } catch {
    return [];
  }
}

export async function fetchFreshLiveStateAndLeaderboardFromSupabase(params: {
  uid?: string;
  email?: string;
  userName?: string;
  dayKey?: string;
}): Promise<{
  snapshot: {
    quotexUser: QuotexUserDoc | null;
    account: CloudRestoredUserAccount | null;
    profile: CloudRestoredUser | null;
    rlsBlocked?: boolean;
  };
  subcollections: LoadedUserSubcollections | null;
  dailyBalances: DailyBalanceDoc[];
  leaderboardEntries: CloudRestoredLeaderboardDailyEntry[];
  leaderboardOk: boolean;
}> {
  const cleanUid = params.uid?.trim() || undefined;
  const cleanEmail = normalizeEmail(params.email);
  const dayKey = params.dayKey || getUtcDayKey();
  if (isSupabaseAnonBlocked()) {
    return {
      snapshot: { quotexUser: null, account: null, profile: null, rlsBlocked: true },
      subcollections: null,
      dailyBalances: [],
      leaderboardEntries: [],
      leaderboardOk: false,
    };
  }

  const client = getSupabaseClient();
  const hasUserKey = Boolean(cleanUid || cleanEmail);
  // Resolve profile rows once instead of running 3 parallel resolveProfileRows + Gmail scans
  const resolvedRowsPromise =
    client && hasUserKey
      ? resolveProfileRows(client, { uid: cleanUid, email: cleanEmail }).catch(() => ({
          primary: null,
          allRows: [],
          allIds: cleanUid ? [cleanUid] : [],
          allEmails: cleanEmail ? [cleanEmail] : [],
          rlsBlocked: false,
        }))
      : null;

  const [resolvedRows, leaderboardResult] = await Promise.all([
    resolvedRowsPromise ?? Promise.resolve(undefined),
    loadDailyLeaderboardFromSupabaseSafe(dayKey).catch(() => ({
      ok: false,
      entries: [] as CloudRestoredLeaderboardDailyEntry[],
    })),
  ]);

  if (resolvedRows?.rlsBlocked || isSupabaseAnonBlocked()) {
    return {
      snapshot: { quotexUser: null, account: null, profile: null, rlsBlocked: true },
      subcollections: null,
      dailyBalances: [],
      leaderboardEntries: leaderboardResult.entries,
      leaderboardOk: leaderboardResult.ok,
    };
  }

  const [snapshot, subcollections, dailyBalances] = await Promise.all([
    hasUserKey
      ? loadUserProfileSnapshotFromSupabase(cleanUid, cleanEmail, resolvedRows).catch(() => ({
          quotexUser: null,
          account: null,
          profile: null,
        }))
      : Promise.resolve({ quotexUser: null, account: null, profile: null }),
    hasUserKey
      ? loadUserSubcollectionsFromSupabase(
          cleanUid,
          {
            userId: cleanUid,
            userName: params.userName,
            userEmail: cleanEmail,
          },
          resolvedRows
        ).catch(() => null)
      : Promise.resolve(null),
    hasUserKey
      ? loadDailyBalancesFromSupabase(cleanUid, cleanEmail, resolvedRows).catch(() => [])
      : Promise.resolve([]),
  ]);

  return {
    snapshot,
    subcollections,
    dailyBalances,
    leaderboardEntries: leaderboardResult.entries,
    leaderboardOk: leaderboardResult.ok,
  };
}

export async function syncUserLiveLeaderboardDailyToSupabase(params: {
  uid: string;
  email?: string;
  displayName: string;
  country?: string;
  liveClosedTrades: readonly ClosedTrade[];
  nowMs?: number;
}): Promise<CloudRestoredLeaderboardDailyEntry | null> {
  const client = getSupabaseClient();
  if (!client || (!params.uid.trim() && !params.email?.trim())) return null;

  const nowMs = params.nowMs ?? Date.now();
  const bounds = getLeaderboardWindowBounds(nowMs);
  const dayKey = getUtcDayKey(bounds.periodStartMs);

  const todaysTradesById = new Map<string, ClosedTrade>();
  for (const t of params.liveClosedTrades) {
    if (!t || !t.id) continue;
    if (t.settledAt < bounds.periodStartMs || t.settledAt >= bounds.nextResetAtMs) continue;
    const prev = todaysTradesById.get(t.id);
    if (!prev || t.settledAt >= prev.settledAt) {
      todaysTradesById.set(t.id, t);
    }
  }

  try {
    const cleanEmail = normalizeEmail(params.email);
    const { primary: resolved, allIds, allEmails } = await resolveProfileRows(client, {
      uid: params.uid,
      email: cleanEmail,
    });
    const canonicalUid =
      typeof resolved?.id === 'string' && resolved.id.trim()
        ? resolved.id.trim()
        : params.uid.trim();
    if (!canonicalUid) return null;

    // Fetch ALL settled trades for today's UTC window using pagination (zero 400/500 truncation!)
    // so leaderboard_daily always reflects the exact sum of every trade settled today.
    const tradeFilters: string[] = [];
    const targetIds = allIds.length > 0 ? allIds : [canonicalUid];
    tradeFilters.push(`user_id.in.(${encodePostgrestInList(targetIds)})`);
    if (allEmails.length > 0) {
      tradeFilters.push(`email.in.(${encodePostgrestInList(allEmails)})`);
    }

    const dbDayTradesById = new Map<
      string,
      { pnl: number; amount: number; isWin: boolean; settledAt: number }
    >();
    const PAGE_SIZE = 1000;
    const MAX_PAGES = 20;
    let dbFetchFailed = false;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const from = page * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      const { data: pageRows, error: pageErr } = await client
        .from('trades')
        .select('id,amount,result,pnl,settled_at')
        .or(tradeFilters.join(','))
        .gte('settled_at', bounds.periodStartMs)
        .lt('settled_at', bounds.nextResetAtMs)
        .order('settled_at', { ascending: false })
        .range(from, to);

      if (pageErr || !Array.isArray(pageRows)) {
        dbFetchFailed = true;
        break;
      }

      for (const row of pageRows as Record<string, unknown>[]) {
        const id = typeof row.id === 'string' ? row.id.trim() : '';
        if (!id) continue;
        const settledAt = toNum(row.settled_at, 0);
        const prev = dbDayTradesById.get(id);
        if (!prev || settledAt >= prev.settledAt) {
          dbDayTradesById.set(id, {
            pnl: toNum(row.pnl, 0),
            amount: Math.max(0, toNum(row.amount, 0)),
            isWin: String(row.result || '').toUpperCase() === 'WIN',
            settledAt,
          });
        }
      }

      if (pageRows.length < PAGE_SIZE) {
        break;
      }
      if (page === MAX_PAGES - 1) {
        // Reached safety ceiling; do not overwrite DB row with partial sum
        dbFetchFailed = true;
      }
    }

    // Abort upsert if full DB pagination failed — never overwrite leaderboard_daily with a
    // potentially truncated browser-memory slice!
    if (dbFetchFailed) {
      return null;
    }

    // Merge any unsynced local trades settled today (deduped by trade ID)
    for (const [id, t] of todaysTradesById.entries()) {
      if (!dbDayTradesById.has(id)) {
        dbDayTradesById.set(id, {
          pnl: t.profitLoss,
          amount: Math.max(0, t.amount),
          isWin: t.outcome === 'WON',
          settledAt: t.settledAt,
        });
      }
    }

    // Guard against stale/partial writes: verify against atomic daily_balances row too
    const { data: dailyCheckRows } = await client
      .from('daily_balances')
      .select('net_pnl,trades_count')
      .in('user_id', targetIds)
      .eq('date_key', dayKey)
      .limit(10);

    let maxDailyTradesCount = 0;
    if (Array.isArray(dailyCheckRows)) {
      for (const d of dailyCheckRows as Record<string, unknown>[]) {
        const cnt = Math.max(0, Math.floor(toNum(d.trades_count, 0)));
        if (cnt > maxDailyTradesCount) maxDailyTradesCount = cnt;
      }
    }

    if (dbDayTradesById.size === 0 || dbDayTradesById.size < maxDailyTradesCount) {
      // Never clobber leaderboard_daily when fewer trades are visible than daily_balances recorded
      return null;
    }

    let netProfitUsd = 0;
    let winCount = 0;
    let turnoverUsd = 0;
    for (const item of dbDayTradesById.values()) {
      netProfitUsd += item.pnl;
      turnoverUsd += item.amount;
      if (item.isWin) winCount += 1;
    }

    const resolvedName =
      typeof resolved?.display_name === 'string' && resolved.display_name.trim()
        ? resolved.display_name.trim().slice(0, 80)
        : '';
    const resolvedCountry =
      typeof resolved?.country === 'string' && resolved.country.trim()
        ? resolved.country.trim().slice(0, 60)
        : '';
    const requestedName = (params.displayName || '').trim().slice(0, 80);
    const requestedCountry = (params.country || '').trim().slice(0, 60);
    const cleanName =
      requestedName && requestedName !== 'Trader'
        ? requestedName
        : resolvedName || requestedName || 'Trader';
    const cleanCountry =
      requestedCountry && requestedCountry !== 'BD'
        ? requestedCountry
        : resolvedCountry || requestedCountry || 'BD';

    const rowId = `${dayKey}_${canonicalUid}`;
    const roundedNet = roundUsd(netProfitUsd);
    const roundedTurnover = roundUsd(turnoverUsd);
    const { error } = await client.from('leaderboard_daily').upsert(
      {
        id: rowId,
        day_key: dayKey,
        user_id: canonicalUid,
        display_name: cleanName,
        country: cleanCountry,
        net_profit_usd: roundedNet,
        trades_count: dbDayTradesById.size,
        win_count: winCount,
        turnover_usd: roundedTurnover,
        is_public_leaderboard: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'day_key,user_id' }
    );

    if (error) return null;
    return {
      uid: canonicalUid,
      dayKey,
      displayName: cleanName,
      country: cleanCountry,
      netProfitUsd: roundedNet,
      tradesCount: dbDayTradesById.size,
      winCount,
      turnoverUsd: roundedTurnover,
    };
  } catch {
    return null;
  }
}

export async function loadDailyLeaderboardFromSupabaseSafe(
  dayKey: string = getUtcDayKey()
): Promise<{ ok: boolean; entries: CloudRestoredLeaderboardDailyEntry[] }> {
  const client = getSupabaseClient();
  if (!client || isSupabaseAnonBlocked()) return { ok: false, entries: [] };

  try {
    const { data, error } = await client
      .from('leaderboard_daily')
      .select(LEADERBOARD_DAILY_COLUMNS)
      .eq('day_key', dayKey)
      .eq('is_public_leaderboard', true)
      .order('net_profit_usd', { ascending: false })
      .order('win_count', { ascending: false })
      .order('trades_count', { ascending: false })
      .order('user_id', { ascending: true })
      .limit(100);

    if (error) {
      if (isAnonRlsBlockedError(error)) {
        markSupabaseAnonBlocked();
      } else {
        console.warn('[supabaseStore] loadDailyLeaderboardFromSupabase failed:', error.code, error.message);
      }
      return { ok: false, entries: [] };
    }
    if (!Array.isArray(data)) return { ok: false, entries: [] };
    const out: CloudRestoredLeaderboardDailyEntry[] = [];
    for (const row of data as Record<string, unknown>[]) {
      const uid = typeof row.user_id === 'string' ? row.user_id : '';
      if (!uid) continue;
      out.push({
        uid,
        dayKey: typeof row.day_key === 'string' ? row.day_key : dayKey,
        displayName: typeof row.display_name === 'string' ? row.display_name : 'Trader',
        country: typeof row.country === 'string' ? row.country : 'BD',
        netProfitUsd: roundUsd(toNum(row.net_profit_usd, 0)),
        tradesCount: Math.max(0, Math.floor(toNum(row.trades_count, 0))),
        winCount: Math.max(0, Math.floor(toNum(row.win_count, 0))),
        turnoverUsd: roundUsd(Math.max(0, toNum(row.turnover_usd, 0))),
      });
    }
    return { ok: true, entries: out };
  } catch {
    return { ok: false, entries: [] };
  }
}

export async function loadDailyLeaderboardFromSupabase(
  dayKey: string = getUtcDayKey()
): Promise<CloudRestoredLeaderboardDailyEntry[]> {
  const result = await loadDailyLeaderboardFromSupabaseSafe(dayKey);
  return result.entries;
}

// ============================================================================
// Platform Settings & Admin Passcode Security
// ============================================================================

export function extractLeaderboardSettingsFromRow(
  raw: Record<string, unknown> | null | undefined
): AdminLeaderboardSettings | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const colVal = raw.leaderboard_settings;
  if (
    colVal &&
    typeof colVal === 'object' &&
    ('enabled' in colVal || 'customEntries' in colVal || 'mergeWithAutomatic' in colVal)
  ) {
    return normalizeAdminLeaderboardSettings(colVal);
  }
  const otpObj = raw.otp_settings;
  if (otpObj && typeof otpObj === 'object') {
    const nested = (otpObj as Record<string, unknown>)._leaderboardSettings;
    if (nested && typeof nested === 'object') {
      return normalizeAdminLeaderboardSettings(nested);
    }
  }
  const otcObj = raw.otc_controls;
  if (otcObj && typeof otcObj === 'object') {
    const nested = (otcObj as Record<string, unknown>)._leaderboardSettings;
    if (nested && typeof nested === 'object') {
      return normalizeAdminLeaderboardSettings(nested);
    }
  }
  return undefined;
}

export async function loadPlatformSettingsFromSupabase(): Promise<{
  payouts?: AssetPayoutMap;
  otcControls?: OtcControlMap;
  otpSettings?: OtpSecuritySettings;
  leaderboardSettings?: AdminLeaderboardSettings;
  settingsUpdatedAt?: number;
} | null> {
  const client = getSupabaseClient();
  if (!client || isSupabaseAnonBlocked()) return null;

  try {
    // Omit otp_settings (base64 _paymentScanners) and admin_passcode_hash from routine public settings reads
    let { data, error } = await client
      .from('platform_settings')
      .select(PLATFORM_SETTINGS_PUBLIC_COLUMNS)
      .eq('id', 'default')
      .maybeSingle();

    if (error && isMissingColumnError(error)) {
      const retry = await client
        .from('platform_settings')
        .select(PLATFORM_SETTINGS_COLUMNS)
        .eq('id', 'default')
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) return null;
    const raw = data as Record<string, unknown>;
    const normalizedOtcControls =
      raw.otc_controls && typeof raw.otc_controls === 'object'
        ? (Object.fromEntries(
            OTC_SYMBOLS.map((sym) => {
              const rawEntry = (raw.otc_controls as Record<string, unknown>)[sym];
              const entry =
                rawEntry && typeof rawEntry === 'object'
                  ? (rawEntry as Partial<OtcControlMap[typeof sym]>)
                  : {};
              return [
                sym,
                {
                  ...DEFAULT_OTC_CONTROLS[sym],
                  ...entry,
                  symbol: sym,
                  upDownMode:
                    typeof entry.upDownMode === 'boolean'
                      ? entry.upDownMode
                      : entry.controlMode === 'AUTO_MINOR_SIDE',
                  srtrMode: typeof entry.srtrMode === 'boolean' ? entry.srtrMode : false,
                },
              ];
            })
          ) as OtcControlMap)
        : undefined;

    const rawOtp =
      raw.otp_settings && typeof raw.otp_settings === 'object'
        ? (raw.otp_settings as Record<string, unknown>)
        : null;
    const hasExplicitOtpKeys = Boolean(
      rawOtp &&
        (typeof rawOtp.loginOtpEnabled === 'boolean' ||
          typeof rawOtp.withdrawOtpEnabled === 'boolean')
    );

    return {
      payouts:
        raw.payouts && typeof raw.payouts === 'object'
          ? ({ ...DEFAULT_ASSET_PAYOUTS, ...(raw.payouts as AssetPayoutMap) })
          : undefined,
      otcControls: normalizedOtcControls,
      otpSettings: hasExplicitOtpKeys
        ? {
            loginOtpEnabled: rawOtp?.loginOtpEnabled === true,
            withdrawOtpEnabled: rawOtp?.withdrawOtpEnabled === true,
          }
        : undefined,
      leaderboardSettings: extractLeaderboardSettingsFromRow(raw),
      settingsUpdatedAt: toNum(raw.settings_updated_at, 0) || undefined,
    };
  } catch {
    return null;
  }
}

export async function saveLeaderboardSettingsToSupabase(
  leaderboardSettings: AdminLeaderboardSettings,
  settingsUpdatedAt?: number,
  options?: { force?: boolean }
): Promise<number | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const clean = normalizeAdminLeaderboardSettings(leaderboardSettings);

  try {
    const { data: existingRow, error: readErr } = await client
      .from('platform_settings')
      .select(PLATFORM_SETTINGS_COLUMNS)
      .eq('id', 'default')
      .maybeSingle();
    if (readErr) return null;

    const rowObj =
      existingRow && typeof existingRow === 'object'
        ? (existingRow as Record<string, unknown>)
        : null;
    const existingUpdatedAt = toNum(rowObj?.settings_updated_at, 0);
    const requestedAt = Math.floor(settingsUpdatedAt ?? Date.now());
    if (!options?.force && existingUpdatedAt > 0 && requestedAt > 0 && existingUpdatedAt > requestedAt) {
      return existingUpdatedAt;
    }
    const nextUpdatedAt = options?.force
      ? Math.max(requestedAt, existingUpdatedAt + 1)
      : requestedAt;
    const withTs: AdminLeaderboardSettings = { ...clean, updatedAt: nextUpdatedAt };
    const nowIso = new Date().toISOString();

    if (rowObj) {
      const { error: directErr } = await client
        .from('platform_settings')
        .update({
          leaderboard_settings: withTs,
          settings_updated_at: nextUpdatedAt,
          updated_at: nowIso,
        })
        .eq('id', 'default');
      if (!directErr) return nextUpdatedAt;

      const prevOtp =
        rowObj.otp_settings && typeof rowObj.otp_settings === 'object'
          ? (rowObj.otp_settings as Record<string, unknown>)
          : {};
      const { error: otpFallbackErr } = await client
        .from('platform_settings')
        .update({
          otp_settings: { ...prevOtp, _leaderboardSettings: withTs },
          settings_updated_at: nextUpdatedAt,
          updated_at: nowIso,
        })
        .eq('id', 'default');
      return otpFallbackErr ? null : nextUpdatedAt;
    }

    const { error: insertErr } = await client.from('platform_settings').upsert(
      {
        id: 'default',
        leaderboard_settings: withTs,
        settings_updated_at: nextUpdatedAt,
        updated_at: nowIso,
      },
      { onConflict: 'id' }
    );
    if (!insertErr) return nextUpdatedAt;

    const { error: otpInsertErr } = await client.from('platform_settings').upsert(
      {
        id: 'default',
        otp_settings: { _leaderboardSettings: withTs },
        settings_updated_at: nextUpdatedAt,
        updated_at: nowIso,
      },
      { onConflict: 'id' }
    );
    return otpInsertErr ? null : nextUpdatedAt;
  } catch {
    return null;
  }
}

export async function savePlatformSettingsToSupabase(
  payouts: AssetPayoutMap,
  otcControls: OtcControlMap,
  settingsUpdatedAt?: number,
  options?: { force?: boolean; leaderboardSettings?: AdminLeaderboardSettings }
): Promise<number | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const existing = await client
      .from('platform_settings')
      .select('id, settings_updated_at, otc_controls')
      .eq('id', 'default')
      .maybeSingle();

    if (existing.error) {
      return null;
    }

    const existingRow = existing.data as {
      settings_updated_at?: unknown;
      otc_controls?: unknown;
    } | null;
    const existingUpdatedAt = toNum(existingRow?.settings_updated_at, 0);
    const requestedAt = Math.floor(settingsUpdatedAt ?? Date.now());
    if (!options?.force && existingUpdatedAt > 0 && requestedAt > 0 && existingUpdatedAt > requestedAt) {
      return existingUpdatedAt;
    }
    const nextUpdatedAt = options?.force
      ? Math.max(requestedAt, existingUpdatedAt + 1)
      : requestedAt;
    const existingOtcObj =
      existingRow?.otc_controls && typeof existingRow.otc_controls === 'object'
        ? (existingRow.otc_controls as Record<string, unknown>)
        : null;
    const preservedAdminHash =
      existingOtcObj && typeof existingOtcObj._adminPasscodeHash === 'string'
        ? existingOtcObj._adminPasscodeHash
        : undefined;
    const otcControlsPayload = preservedAdminHash
      ? { ...otcControls, _adminPasscodeHash: preservedAdminHash }
      : otcControls;

    if (existing.data) {
      const { error: updateErr } = await client
        .from('platform_settings')
        .update({
          payouts,
          otc_controls: otcControlsPayload,
          settings_updated_at: nextUpdatedAt,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 'default');
      if (updateErr) {
        return null;
      }
    } else {
      const { error: upsertErr } = await client.from('platform_settings').upsert(
        {
          id: 'default',
          payouts,
          otc_controls: otcControlsPayload,
          settings_updated_at: nextUpdatedAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
      if (upsertErr) {
        return null;
      }
    }
    if (options?.leaderboardSettings) {
      await saveLeaderboardSettingsToSupabase(options.leaderboardSettings, nextUpdatedAt, {
        force: options?.force,
      });
    }
    return nextUpdatedAt;
  } catch {
    return null;
  }
}

export function extractAdminHashFromSettingsRow(
  raw: Record<string, unknown> | null | undefined
): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const colHash = raw.admin_passcode_hash;
  if (typeof colHash === 'string' && colHash.trim().length >= 10) {
    return colHash.trim();
  }
  const otpObj = raw.otp_settings;
  if (otpObj && typeof otpObj === 'object') {
    const otpHash = (otpObj as Record<string, unknown>)._adminPasscodeHash;
    if (typeof otpHash === 'string' && otpHash.trim().length >= 10) {
      return otpHash.trim();
    }
  }
  const otcObj = raw.otc_controls;
  if (otcObj && typeof otcObj === 'object') {
    const otcHash = (otcObj as Record<string, unknown>)._adminPasscodeHash;
    if (typeof otcHash === 'string' && otcHash.trim().length >= 10) {
      return otcHash.trim();
    }
  }
  return null;
}

export async function loadAdminSecurityFromSupabase(): Promise<{ passcodeHash: string } | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('platform_settings')
      .select(PLATFORM_SETTINGS_COLUMNS)
      .eq('id', 'default')
      .maybeSingle();
    if (error || !data) return null;
    const hash = extractAdminHashFromSettingsRow(data as Record<string, unknown>);
    if (hash) {
      return { passcodeHash: hash };
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveAdminSecurityToSupabase(
  passcodeHash: string
): Promise<'saved' | 'already_exists' | 'failed'> {
  const client = getSupabaseClient();
  const cleanHash = passcodeHash.trim();
  if (!client || cleanHash.length < 10) return 'failed';

  try {
    const { data: existingRow, error: readErr } = await client
      .from('platform_settings')
      .select(PLATFORM_SETTINGS_COLUMNS)
      .eq('id', 'default')
      .maybeSingle();

    if (readErr) {
      return 'failed';
    }

    const rowObj =
      existingRow && typeof existingRow === 'object'
        ? (existingRow as Record<string, unknown>)
        : null;
    const existingHash = extractAdminHashFromSettingsRow(rowObj);
    if (existingHash) {
      if (existingHash === cleanHash && typeof rowObj?.admin_passcode_hash !== 'string') {
        await client
          .from('platform_settings')
          .update({ admin_passcode_hash: cleanHash, updated_at: new Date().toISOString() })
          .eq('id', 'default')
          .then(() => undefined, () => undefined);
      }
      return 'already_exists';
    }

    const nowIso = new Date().toISOString();
    if (rowObj) {
      const { error: directErr } = await client
        .from('platform_settings')
        .update({
          admin_passcode_hash: cleanHash,
          updated_at: nowIso,
        })
        .eq('id', 'default');
      if (!directErr) return 'saved';

      const prevOtp =
        rowObj.otp_settings && typeof rowObj.otp_settings === 'object'
          ? (rowObj.otp_settings as Record<string, unknown>)
          : {};
      const { error: otpFallbackErr } = await client
        .from('platform_settings')
        .update({
          otp_settings: { ...prevOtp, _adminPasscodeHash: cleanHash },
          updated_at: nowIso,
        })
        .eq('id', 'default');
      if (!otpFallbackErr) return 'saved';

      const prevOtc =
        rowObj.otc_controls && typeof rowObj.otc_controls === 'object'
          ? (rowObj.otc_controls as Record<string, unknown>)
          : {};
      const { error: otcFallbackErr } = await client
        .from('platform_settings')
        .update({
          otc_controls: { ...prevOtc, _adminPasscodeHash: cleanHash },
          updated_at: nowIso,
        })
        .eq('id', 'default');
      return otcFallbackErr ? 'failed' : 'saved';
    }

    const { error: insertErr } = await client.from('platform_settings').upsert(
      {
        id: 'default',
        admin_passcode_hash: cleanHash,
        updated_at: nowIso,
      },
      { onConflict: 'id' }
    );
    if (!insertErr) return 'saved';

    const { error: otpInsertErr } = await client.from('platform_settings').upsert(
      {
        id: 'default',
        otp_settings: { _adminPasscodeHash: cleanHash },
        updated_at: nowIso,
      },
      { onConflict: 'id' }
    );
    if (!otpInsertErr) return 'saved';

    const { error: otcInsertErr } = await client.from('platform_settings').upsert(
      {
        id: 'default',
        otc_controls: { _adminPasscodeHash: cleanHash },
        updated_at: nowIso,
      },
      { onConflict: 'id' }
    );
    return otcInsertErr ? 'failed' : 'saved';
  } catch {
    return 'failed';
  }
}

// ============================================================================
// Payment Methods
// ============================================================================

async function syncPaymentScannerBackupsToPlatformSettings(
  updates: Array<{ id: string; hasCustomScanner: boolean; scannerDataUrl?: string; scannerUpdatedAt?: number }>
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || updates.length === 0) return;

  try {
    const { data: existing } = await client
      .from('platform_settings')
      .select('id,otp_settings')
      .eq('id', 'default')
      .maybeSingle();

    const prevOtp =
      existing && existing.otp_settings && typeof existing.otp_settings === 'object'
        ? { ...(existing.otp_settings as Record<string, unknown>) }
        : {};
    const prevScanners =
      prevOtp._paymentScanners && typeof prevOtp._paymentScanners === 'object'
        ? { ...(prevOtp._paymentScanners as Record<string, unknown>) }
        : {};

    let changed = false;
    for (const u of updates) {
      if (u.hasCustomScanner && u.scannerDataUrl) {
        const prevEntry = prevScanners[u.id] as { dataUrl?: string; updatedAt?: number } | undefined;
        if (!prevEntry || prevEntry.dataUrl !== u.scannerDataUrl) {
          prevScanners[u.id] = {
            dataUrl: u.scannerDataUrl,
            updatedAt: u.scannerUpdatedAt ?? Date.now(),
          };
          changed = true;
        }
      } else if (!u.hasCustomScanner && u.id in prevScanners) {
        delete prevScanners[u.id];
        changed = true;
      }
    }

    if (!changed) return;

    const nextOtp = { ...prevOtp, _paymentScanners: prevScanners };
    const nowIso = new Date().toISOString();
    if (existing) {
      await client
        .from('platform_settings')
        .update({ otp_settings: nextOtp, updated_at: nowIso })
        .eq('id', 'default');
    } else {
      await client
        .from('platform_settings')
        .upsert({ id: 'default', otp_settings: nextOtp, updated_at: nowIso }, { onConflict: 'id' });
    }
  } catch {
    // Non-fatal fallback mirror
  }
}

export async function loadPaymentMethodsFromSupabase(): Promise<
  Array<PaymentMethodConfig & { sortOrder?: number }>
> {
  const client = getSupabaseClient();
  if (!client || isSupabaseAnonBlocked()) return [];

  try {
    const { data, error } = await client
      .from('payment_methods')
      .select(PAYMENT_METHOD_COLUMNS)
      .order('sort_order', { ascending: true })
      .limit(100);

    if (error || !Array.isArray(data)) return [];
    const out: Array<PaymentMethodConfig & { sortOrder?: number }> = [];
    for (const row of data as Record<string, unknown>[]) {
      const parsed = paymentMethodRowToConfig(row);
      if (parsed) out.push(parsed);
    }

    if (out.some((m) => m.hasCustomScanner && !m.scannerDataUrl)) {
      try {
        const { data: settingsRow } = await client
          .from('platform_settings')
          .select('otp_settings')
          .eq('id', 'default')
          .maybeSingle();
        const scanners =
          settingsRow &&
          settingsRow.otp_settings &&
          typeof settingsRow.otp_settings === 'object'
            ? (settingsRow.otp_settings as Record<string, unknown>)._paymentScanners
            : null;
        if (scanners && typeof scanners === 'object') {
          const scannerMap = scanners as Record<string, { dataUrl?: unknown }>;
          for (const m of out) {
            if (!m.hasCustomScanner || m.scannerDataUrl) continue;
            const candidate = scannerMap[m.id]?.dataUrl;
            if (
              typeof candidate === 'string' &&
              /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(candidate.trim())
            ) {
              m.scannerDataUrl = candidate.trim();
            }
          }
        }
      } catch {
        // Ignore fallback lookup failure
      }
    }

    return out;
  } catch {
    return [];
  }
}

function buildSupabasePaymentMethodRow(
  method: PaymentMethodConfig,
  sortOrder: number,
  includeScannerDataUrl: boolean
): Record<string, unknown> {
  const row: Record<string, unknown> = {
    id: method.id,
    label: method.label,
    network_name: method.networkName,
    address: method.address,
    min_amount: roundUsd(Math.max(1, method.minAmount)),
    confirmations: method.confirmations,
    enabled: method.enabled,
    allow_deposit: method.allowDeposit,
    allow_withdraw: method.allowWithdraw,
    kind: method.kind,
    has_custom_scanner: Boolean(method.hasCustomScanner),
    scanner_updated_at: method.scannerUpdatedAt ? Math.floor(method.scannerUpdatedAt) : null,
    category: inferPaymentMethodCategory(method),
    popular: Boolean(method.popular),
    icon_key: method.iconKey ?? null,
    sort_order: sortOrder,
    updated_at: new Date(
      typeof method.updatedAt === 'number' && Number.isFinite(method.updatedAt) && method.updatedAt > 0
        ? method.updatedAt
        : Date.now()
    ).toISOString(),
  };
  if (includeScannerDataUrl) {
    row.scanner_data_url = method.hasCustomScanner ? (method.scannerDataUrl ?? null) : null;
  }
  return row;
}

export async function savePaymentMethodToSupabase(
  method: PaymentMethodConfig,
  sortOrder = 0
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase is not configured.' };

  try {
    let { error } = await client
      .from('payment_methods')
      .upsert(buildSupabasePaymentMethodRow(method, sortOrder, true), { onConflict: 'id' });

    if (error && /scanner_data_url/i.test(error.message ?? '')) {
      const retry = await client
        .from('payment_methods')
        .upsert(buildSupabasePaymentMethodRow(method, sortOrder, false), { onConflict: 'id' });
      error = retry.error;
    }

    if (method.hasCustomScanner || method.scannerUpdatedAt) {
      await syncPaymentScannerBackupsToPlatformSettings([
        {
          id: method.id,
          hasCustomScanner: Boolean(method.hasCustomScanner),
          scannerDataUrl: method.scannerDataUrl,
          scannerUpdatedAt: method.scannerUpdatedAt,
        },
      ]);
    }

    if (error) {
      return { ok: false, error: error.message || 'Failed to save payment method to Supabase.' };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save payment method to Supabase.',
    };
  }
}

export async function syncAllPaymentMethodsToSupabase(
  methods: PaymentMethodConfig[]
): Promise<{ ok: boolean; uploadedCount: number; error?: string }> {
  const client = getSupabaseClient();
  if (!client || methods.length === 0) {
    return { ok: false, uploadedCount: 0, error: 'Supabase is not configured.' };
  }

  try {
    let rows = methods.map((m, idx) => buildSupabasePaymentMethodRow(m, idx, true));
    let { error } = await client.from('payment_methods').upsert(rows, { onConflict: 'id' });

    if (error && /scanner_data_url/i.test(error.message ?? '')) {
      rows = methods.map((m, idx) => buildSupabasePaymentMethodRow(m, idx, false));
      const retry = await client.from('payment_methods').upsert(rows, { onConflict: 'id' });
      error = retry.error;
    }

    await syncPaymentScannerBackupsToPlatformSettings(
      methods.map((m) => ({
        id: m.id,
        hasCustomScanner: Boolean(m.hasCustomScanner),
        scannerDataUrl: m.scannerDataUrl,
        scannerUpdatedAt: m.scannerUpdatedAt,
      }))
    );

    if (error) {
      return { ok: false, uploadedCount: 0, error: error.message };
    }
    return { ok: true, uploadedCount: rows.length };
  } catch (err) {
    return {
      ok: false,
      uploadedCount: 0,
      error: err instanceof Error ? err.message : 'Failed to sync payment methods to Supabase.',
    };
  }
}

export async function deletePaymentMethodFromSupabase(
  methodId: string
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client || !methodId) return { ok: false, error: 'Supabase is not configured.' };
  try {
    const { error } = await client.from('payment_methods').delete().eq('id', methodId);
    await syncPaymentScannerBackupsToPlatformSettings([
      { id: methodId, hasCustomScanner: false },
    ]);
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to delete payment method in Supabase.',
    };
  }
}

// ============================================================================
// Notifications
// ============================================================================

export async function loadNotificationsFromSupabase(): Promise<AdminBroadcastNotification[]> {
  const client = getSupabaseClient();
  if (!client || isSupabaseAnonBlocked()) return [];

  try {
    const { data, error } = await client
      .from('notifications')
      .select(NOTIFICATION_COLUMNS)
      .order('created_at_ms', { ascending: false })
      .limit(50);

    if (error || !Array.isArray(data)) return [];
    return (data as Record<string, unknown>[])
      .filter((r) => typeof r.id === 'string' && typeof r.title === 'string')
      .map((r) => ({
        id: String(r.id),
        title: String(r.title),
        message: String(r.message ?? ''),
        category:
          r.category === 'IMPORTANT' || r.category === 'PROMO' ? r.category : 'INFO',
        createdAt: parseTimestampMs(r.created_at_ms) ?? Date.now(),
      }));
  } catch {
    return [];
  }
}

export async function saveNotificationToSupabase(
  notif: AdminBroadcastNotification
): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  try {
    await client.from('notifications').upsert(
      {
        id: notif.id,
        title: notif.title,
        message: notif.message,
        category: notif.category,
        created_at_ms: Math.floor(notif.createdAt || Date.now()),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
  } catch {
    // Non-fatal
  }
}

export async function deleteNotificationFromSupabase(notifId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !notifId) return;
  try {
    await client.from('notifications').delete().eq('id', notifId);
  } catch {
    // Non-fatal
  }
}

export async function syncAllNotificationsToSupabase(
  notifications: AdminBroadcastNotification[]
): Promise<{ syncedCount: number }> {
  const client = getSupabaseClient();
  if (!client || notifications.length === 0) return { syncedCount: 0 };

  const rows = notifications.slice(0, 50).map((n) => ({
    id: n.id,
    title: n.title,
    message: n.message,
    category: n.category,
    created_at_ms: Math.floor(n.createdAt || Date.now()),
    updated_at: new Date().toISOString(),
  }));

  try {
    const { error } = await client.from('notifications').upsert(rows, { onConflict: 'id' });
    return { syncedCount: error ? 0 : rows.length };
  } catch {
    return { syncedCount: 0 };
  }
}

// ============================================================================
// Bonus Codes
// ============================================================================

export async function loadBonusCodesFromSupabase(): Promise<BonusPromoCode[]> {
  const client = getSupabaseClient();
  if (!client) return [];

  try {
    const { data, error } = await client
      .from('bonus_codes')
      .select(BONUS_CODE_COLUMNS)
      .order('created_at_ms', { ascending: false })
      .limit(100);

    if (error || !Array.isArray(data)) return [];
    return (data as Record<string, unknown>[])
      .filter((r) => typeof r.id === 'string' && typeof r.code === 'string')
      .map((r) => ({
        id: String(r.id),
        code: String(r.code).toUpperCase(),
        bonusPercent: toNum(r.bonus_percent, 10),
        minDeposit: roundUsd(Math.max(1, toNum(r.min_deposit, 10))),
        enabled: r.enabled !== false,
        createdAt: parseTimestampMs(r.created_at_ms) ?? Date.now(),
        updatedAt: parseTimestampMs(r.updated_at_ms) ?? Date.now(),
      }));
  } catch {
    return [];
  }
}

export async function saveBonusCodeToSupabase(promo: BonusPromoCode): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;

  try {
    const upperCode = promo.code.toUpperCase();
    const { error } = await client.from('bonus_codes').upsert(
      {
        id: promo.id,
        code: upperCode,
        bonus_percent: promo.bonusPercent,
        min_deposit: roundUsd(Math.max(1, promo.minDeposit)),
        enabled: promo.enabled,
        created_at_ms: Math.floor(promo.createdAt || Date.now()),
        updated_at_ms: Math.floor(promo.updatedAt || Date.now()),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'code' }
    );
    if (error) {
      await client
        .from('bonus_codes')
        .update({
          bonus_percent: promo.bonusPercent,
          min_deposit: roundUsd(Math.max(1, promo.minDeposit)),
          enabled: promo.enabled,
          updated_at_ms: Math.floor(promo.updatedAt || Date.now()),
          updated_at: new Date().toISOString(),
        })
        .eq('code', upperCode);
    }
  } catch {
    // Non-fatal: keep local state intact
  }
}

export async function deleteBonusCodeFromSupabase(codeId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !codeId) return;
  try {
    await client.from('bonus_codes').delete().eq('id', codeId);
  } catch {
    // Non-fatal
  }
}

export async function syncAllBonusCodesToSupabase(
  codes: BonusPromoCode[]
): Promise<{ syncedCount: number }> {
  const client = getSupabaseClient();
  if (!client || codes.length === 0) return { syncedCount: 0 };

  // Deduplicate by uppercase code before bulk upsert so Postgres never hits 23505 within the same batch
  const byCode = new Map<string, BonusPromoCode>();
  for (const promo of codes.slice(0, 100)) {
    const key = promo.code.trim().toUpperCase();
    if (!key) continue;
    const prev = byCode.get(key);
    if (!prev || promo.updatedAt >= prev.updatedAt) {
      byCode.set(key, promo);
    }
  }

  const rows = Array.from(byCode.values()).map((promo) => ({
    id: promo.id,
    code: promo.code.trim().toUpperCase(),
    bonus_percent: promo.bonusPercent,
    min_deposit: roundUsd(Math.max(1, promo.minDeposit)),
    enabled: promo.enabled,
    created_at_ms: Math.floor(promo.createdAt || Date.now()),
    updated_at_ms: Math.floor(promo.updatedAt || Date.now()),
    updated_at: new Date().toISOString(),
  }));

  try {
    const { error } = await client.from('bonus_codes').upsert(rows, { onConflict: 'code' });
    return { syncedCount: error ? 0 : rows.length };
  } catch {
    return { syncedCount: 0 };
  }
}

// ============================================================================
// Admin Users, Profiles, KYC & Wallet Requests
// ============================================================================

function consolidateProfileRowsByEmail(
  rows: readonly Record<string, unknown>[]
): Record<string, unknown>[] {
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rawEmail = normalizeEmail(row.email as string | undefined);
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    const key = rawEmail ? canonicalizeEmail(rawEmail) : id ? `id:${id}` : '';
    if (!key) continue;
    const list = groups.get(key);
    if (list) {
      list.push(row);
    } else {
      groups.set(key, [row]);
    }
  }

  const consolidated: Record<string, unknown>[] = [];
  for (const group of groups.values()) {
    const primary = pickAuthoritativeProfileRow(group);
    if (!primary) continue;
    if (group.length === 1) {
      consolidated.push(primary);
      continue;
    }

    let bestVerifiedKyc = primary.kyc_status === 'VERIFIED' ? 'VERIFIED' : primary.kyc_status;
    let bestKycSubmission = primary.kyc_submission;
    let bestPasswordHash =
      typeof primary.password_hash === 'string' && primary.password_hash.trim().includes(':')
        ? primary.password_hash.trim()
        : '';
    let bestLedgerAt = Math.max(0, Math.floor(toNum(primary.ledger_updated_at, 0)));
    const methodSet = new Set<string>(
      Array.isArray(primary.deposited_method_ids)
        ? primary.deposited_method_ids.filter((m): m is string => typeof m === 'string')
        : []
    );

    for (const row of group) {
      if (row.kyc_status === 'VERIFIED') {
        bestVerifiedKyc = 'VERIFIED';
      }
      if (!bestKycSubmission && row.kyc_submission) {
        bestKycSubmission = row.kyc_submission;
      }
      if (!bestPasswordHash) {
        if (typeof row.password_hash === 'string' && row.password_hash.trim().includes(':')) {
          bestPasswordHash = row.password_hash.trim();
        } else if (
          row.kyc_submission &&
          typeof row.kyc_submission === 'object' &&
          typeof (row.kyc_submission as Record<string, unknown>)._authPasswordHash === 'string' &&
          String((row.kyc_submission as Record<string, unknown>)._authPasswordHash).includes(':')
        ) {
          bestPasswordHash = String(
            (row.kyc_submission as Record<string, unknown>)._authPasswordHash
          ).trim();
        }
      }
      const rowLedgerAt = Math.max(0, Math.floor(toNum(row.ledger_updated_at, 0)));
      if (rowLedgerAt > bestLedgerAt) bestLedgerAt = rowLedgerAt;
      if (Array.isArray(row.deposited_method_ids)) {
        for (const m of row.deposited_method_ids) {
          if (typeof m === 'string' && m.trim()) methodSet.add(m.trim());
        }
      }
    }

    consolidated.push({
      ...primary,
      kyc_status: bestVerifiedKyc,
      ...(bestKycSubmission ? { kyc_submission: bestKycSubmission } : {}),
      ...(bestPasswordHash ? { password_hash: bestPasswordHash } : {}),
      ledger_updated_at: bestLedgerAt,
      deposited_method_ids: Array.from(methodSet),
    });
  }
  return consolidated;
}

export async function loadAdminUsersFromSupabase(): Promise<CloudRestoredUser[]> {
  const client = getSupabaseClient();
  if (!client) return [];

  try {
    const initial = await client
      .from('profiles')
      .select(activeBulkProfileColumns())
      .order('updated_at', { ascending: false })
      .limit(150);
    let data: unknown = initial.data;
    let error: unknown = initial.error;
    if (error && isMissingColumnError(error)) {
      useCoreProfileColumnsOnly = true;
      const retry = await client
        .from('profiles')
        .select(PROFILE_CORE_COLUMNS)
        .order('updated_at', { ascending: false })
        .limit(150);
      data = retry.data;
      error = retry.error;
    }

    if (error || !Array.isArray(data)) return [];
    const consolidated = consolidateProfileRowsByEmail(data as Record<string, unknown>[]);
    const out: CloudRestoredUser[] = [];
    for (const row of consolidated) {
      const parsed = profileRowToCloudRestoredUser(row);
      if (parsed) out.push(parsed);
    }
    return out;
  } catch {
    return [];
  }
}

export async function loadUserAccountsFromSupabase(): Promise<CloudRestoredUserAccount[]> {
  const client = getSupabaseClient();
  if (!client) return [];

  try {
    const initial = await client
      .from('profiles')
      .select(activeBulkProfileColumns())
      .order('updated_at', { ascending: false })
      .limit(150);
    let data: unknown = initial.data;
    let error: unknown = initial.error;
    if (error && isMissingColumnError(error)) {
      useCoreProfileColumnsOnly = true;
      const retry = await client
        .from('profiles')
        .select(PROFILE_CORE_COLUMNS)
        .order('updated_at', { ascending: false })
        .limit(150);
      data = retry.data;
      error = retry.error;
    }

    if (error || !Array.isArray(data)) return [];
    const consolidated = consolidateProfileRowsByEmail(data as Record<string, unknown>[]);
    const out: CloudRestoredUserAccount[] = [];
    for (const row of consolidated) {
      const parsed = profileRowToUserAccount(row);
      if (parsed) out.push(parsed);
    }
    return out;
  } catch {
    return [];
  }
}

export async function loadAdminProfilesBundleFromSupabase(): Promise<{
  traders: CloudRestoredUser[];
  userAccounts: CloudRestoredUserAccount[];
  quotexUsers: QuotexUserDoc[];
  rawRows: Record<string, unknown>[];
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { traders: [], userAccounts: [], quotexUsers: [], rawRows: [] };
  }

  try {
    const initial = await client
      .from('profiles')
      .select(activeBulkProfileColumns())
      .order('updated_at', { ascending: false })
      .limit(150);
    let data: unknown = initial.data;
    let error: unknown = initial.error;
    if (error && isMissingColumnError(error)) {
      useCoreProfileColumnsOnly = true;
      const retry = await client
        .from('profiles')
        .select(PROFILE_CORE_COLUMNS)
        .order('updated_at', { ascending: false })
        .limit(150);
      data = retry.data;
      error = retry.error;
    }

    if (error || !Array.isArray(data)) {
      return { traders: [], userAccounts: [], quotexUsers: [], rawRows: [] };
    }
    const rawRows = data as Record<string, unknown>[];
    const consolidated = consolidateProfileRowsByEmail(rawRows);
    const traders: CloudRestoredUser[] = [];
    const userAccounts: CloudRestoredUserAccount[] = [];
    const quotexUsers: QuotexUserDoc[] = [];
    for (const row of consolidated) {
      const t = profileRowToCloudRestoredUser(row);
      if (t) traders.push(t);
      const a = profileRowToUserAccount(row);
      if (a) userAccounts.push(a);
      const q = profileRowToQuotexUser(row);
      if (q) quotexUsers.push(q);
    }
    return { traders, userAccounts, quotexUsers, rawRows };
  } catch {
    return { traders: [], userAccounts: [], quotexUsers: [], rawRows: [] };
  }
}

export async function loadAdminQuotexUsersFromSupabase(): Promise<QuotexUserDoc[]> {
  const bundle = await loadAdminProfilesBundleFromSupabase();
  return bundle.quotexUsers;
}

export async function syncAdminUsersToSupabase(
  traders: AdminUserBackupInput[],
  options?: { skipLiveBalanceOverwrite?: boolean; existingRawRows?: Record<string, unknown>[] }
): Promise<{ syncedCount: number }> {
  const client = getSupabaseClient();
  if (!client || traders.length === 0) return { syncedCount: 0 };

  try {
    let rawProfileRows = options?.existingRawRows;
    if (!Array.isArray(rawProfileRows)) {
      // Targeted lookup when syncing a small batch (e.g. single deposit/withdraw approval) avoids downloading 150-250 full profiles
      if (traders.length <= 5) {
        const fetchedRows: Record<string, unknown>[] = [];
        for (const t of traders) {
          const { allRows } = await resolveProfileRows(client, {
            uid: t.id,
            email: t.email,
          });
          for (const r of allRows) fetchedRows.push(r);
        }
        rawProfileRows = fetchedRows;
      } else {
        const initial = await client
          .from('profiles')
          .select(activeBulkProfileColumns())
          .order('updated_at', { ascending: false })
          .limit(150);
        let data: unknown = initial.data;
        let rawLoadError: unknown = initial.error;
        if (rawLoadError && isMissingColumnError(rawLoadError)) {
          useCoreProfileColumnsOnly = true;
          const retry = await client
            .from('profiles')
            .select(PROFILE_CORE_COLUMNS)
            .order('updated_at', { ascending: false })
            .limit(150);
          data = retry.data;
          rawLoadError = retry.error;
        }
        if (rawLoadError && !Array.isArray(data)) {
          return { syncedCount: 0 };
        }
        rawProfileRows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
      }
    }
    const consolidatedRows = consolidateProfileRowsByEmail(rawProfileRows);
    const byId = new Map<string, CloudRestoredUserAccount>();
    const byEmail = new Map<string, CloudRestoredUserAccount>();
    const byExactEmail = new Map<string, CloudRestoredUserAccount>();
    const rawById = new Map<string, Record<string, unknown>>();
    const rawByEmail = new Map<string, Record<string, unknown>>();
    const rawByExactEmail = new Map<string, Record<string, unknown>>();

    for (const row of consolidatedRows) {
      const parsed = profileRowToUserAccount(row);
      if (!parsed) continue;
      const cleanRowEmail = normalizeEmail(parsed.email);
      byId.set(parsed.uid, parsed);
      rawById.set(parsed.uid, row);
      if (cleanRowEmail) {
        byExactEmail.set(cleanRowEmail, parsed);
        byEmail.set(canonicalizeEmail(cleanRowEmail), parsed);
        rawByExactEmail.set(cleanRowEmail, row);
        rawByEmail.set(canonicalizeEmail(cleanRowEmail), row);
      }
    }

    const dedupedTraders = new Map<string, AdminUserBackupInput>();
    for (const trader of traders) {
      const cleanEmail = normalizeEmail(trader.email);
      if (!cleanEmail) continue;
      const canon = canonicalizeEmail(cleanEmail);
      const prevInBatch = dedupedTraders.get(canon);
      if (
        !prevInBatch ||
        (trader.liveTradesCount ?? 0) > (prevInBatch.liveTradesCount ?? 0) ||
        ((trader.liveTradesCount ?? 0) === (prevInBatch.liveTradesCount ?? 0) &&
          (trader.ledgerUpdatedAt ?? 0) > (prevInBatch.ledgerUpdatedAt ?? 0))
      ) {
        dedupedTraders.set(canon, trader);
      }
    }

    let syncedCount = 0;
    const pendingUpserts: Record<string, unknown>[] = [];
    for (const trader of Array.from(dedupedTraders.values()).slice(0, 250)) {
      const cleanEmail = normalizeEmail(trader.email);
      if (!cleanEmail) continue;
      const canon = canonicalizeEmail(cleanEmail);
      const prev =
        byId.get(trader.id) ??
        byExactEmail.get(cleanEmail) ??
        byEmail.get(canon);
      const prevRow =
        rawById.get(trader.id) ??
        rawByExactEmail.get(cleanEmail) ??
        rawByEmail.get(canon);
      const targetId = prev?.uid || trader.id;
      const prevLedgerAt = prev?.ledgerUpdatedAt ?? 0;
      const incomingLedgerAt = Math.floor(trader.ledgerUpdatedAt ?? 0);
      const prevTrades = prev?.liveTradesCount ?? 0;
      const incomingTrades = trader.liveTradesCount ?? 0;

      // CRITICAL: Never let a stale admin/server cache snapshot overwrite a newer live_balance or more-traded profile in Supabase!
      const incomingFewerTrades = Boolean(prev && prevTrades > incomingTrades);
      const incomingIsStale = Boolean(
        prev && (incomingFewerTrades || (prevLedgerAt > incomingLedgerAt && incomingTrades <= prevTrades))
      );
      const preserveExistingLive = Boolean(options?.skipLiveBalanceOverwrite && prev);

      let liveBalance = (incomingIsStale || preserveExistingLive) && prev
        ? prev.liveBalance
        : roundUsd(Math.max(0, Number(trader.liveBalance) || 0));
      if (
        !incomingIsStale &&
        !preserveExistingLive &&
        prev &&
        prev.liveBalance > 0 &&
        liveBalance === 0 &&
        trader.hasLiveDebitActivity !== true
      ) {
        liveBalance = prev.liveBalance;
      }

      const demoBalance = (incomingIsStale || preserveExistingLive) && prev
        ? prev.demoBalance
        : safeFiniteBalance(trader.demoBalance, prev?.demoBalance ?? 10000);
      const activeMode =
        (incomingIsStale || preserveExistingLive) && prev
          ? prev.activeMode
          : trader.activeMode === 'LIVE'
            ? 'LIVE'
            : 'DEMO';

      const ledgerUpdatedAt = Math.max(prevLedgerAt, incomingLedgerAt);
      const depositedMethods = Array.isArray(trader.depositedMethodIds)
        ? Array.from(new Set([...(prev?.depositedMethodIds ?? []), ...trader.depositedMethodIds])).slice(0, 20)
        : prev?.depositedMethodIds ?? [];

      const nextDisplayName = (trader.fullName || prev?.fullName || 'Trader').trim().slice(0, 80) || 'Trader';
      const nextCountry = (trader.country || 'BD').trim().slice(0, 60) || 'BD';
      const nextPhone = trader.phone || '';
      const nextDob = trader.dateOfBirth || '';
      const nextKycStatus = trader.kycStatus || 'UNVERIFIED';

      // Fast skip: if the existing Supabase profile already matches all synced fields,
      // do not re-upload the row (especially avoiding redundant base64 ID photo uploads!).
      if (prev && prevRow) {
        const prevSubObj =
          prevRow.kyc_submission && typeof prevRow.kyc_submission === 'object'
            ? (prevRow.kyc_submission as Record<string, unknown>)
            : null;
        const sameKycDoc =
          (prevSubObj?.maskedDocumentNumber ?? '') === (trader.kycSubmission?.maskedDocumentNumber ?? '') &&
          (prevSubObj?.documentType ?? '') === (trader.kycSubmission?.documentType ?? '');
        const unchanged =
          prev.fullName === nextDisplayName &&
          (typeof prevRow.country === 'string' ? prevRow.country : '') === nextCountry &&
          (typeof prevRow.phone === 'string' ? prevRow.phone : '') === nextPhone &&
          (typeof prevRow.date_of_birth === 'string' ? prevRow.date_of_birth : '') === nextDob &&
          (typeof prevRow.kyc_status === 'string' ? prevRow.kyc_status : 'UNVERIFIED') === nextKycStatus &&
          prev.activeMode === activeMode &&
          Math.abs(prev.demoBalance - demoBalance) < 0.005 &&
          Math.abs(prev.liveBalance - liveBalance) < 0.005 &&
          prevLedgerAt >= ledgerUpdatedAt &&
          sameKycDoc;
        if (unchanged) {
          syncedCount += 1;
          continue;
        }
      }

      const preservedMeta: Record<string, unknown> = {};
      if (prevRow?.kyc_submission && typeof prevRow.kyc_submission === 'object') {
        const prevSub = prevRow.kyc_submission as Record<string, unknown>;
        for (const k of ['_authPasswordHash', '_deviceName', '_ipAddress', '_frontDataUrl', '_backDataUrl']) {
          if (typeof prevSub[k] === 'string' && prevSub[k]) {
            preservedMeta[k] = prevSub[k];
          }
        }
      }
      const hasMeta = Object.keys(preservedMeta).length > 0;
      const mergedKycSubmission = trader.kycSubmission
        ? hasMeta
          ? { ...trader.kycSubmission, ...preservedMeta }
          : trader.kycSubmission
        : hasMeta
          ? preservedMeta
          : null;

      const shouldIncludeKyc = Boolean(
        (prevRow && 'kyc_submission' in prevRow) || (!prevRow && trader.kycSubmission)
      );
      const nextPayload: Record<string, unknown> = {
        id: targetId,
        email: prev?.email || cleanEmail,
        display_name: nextDisplayName,
        country: nextCountry,
        phone: nextPhone,
        date_of_birth: nextDob,
        kyc_status: nextKycStatus,
        active_mode: activeMode,
        demo_balance: demoBalance,
        live_balance: liveBalance,
        deposited_method_ids: depositedMethods,
        ledger_updated_at: ledgerUpdatedAt,
        updated_at: new Date().toISOString(),
      };
      if (shouldIncludeKyc) {
        nextPayload.kyc_submission = mergedKycSubmission;
      }
      pendingUpserts.push(nextPayload);
    }

    // Batch changed upserts in parallel groups of 5 for fast completion
    const batchSize = 5;
    for (let i = 0; i < pendingUpserts.length; i += batchSize) {
      const batch = pendingUpserts.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map((payload) =>
          client
            .from('profiles')
            .upsert(payload, { onConflict: 'id' })
            .then(({ error }) => !error)
        )
      );
      for (const ok of results) {
        if (ok) syncedCount += 1;
      }
    }

    return { syncedCount };
  } catch {
    return { syncedCount: 0 };
  }
}

export async function saveKycRegistryToSupabase(params: {
  userId?: string;
  email: string;
  kycStatus: 'VERIFIED' | 'UNVERIFIED' | 'PENDING_REVIEW';
  documentType?: IdDocumentType;
  maskedDocumentNumber?: string;
  issuingCountry?: string;
  verifiedAt?: number;
  hasFrontPhoto?: boolean;
  hasBackPhoto?: boolean;
  hasDocumentFile?: boolean;
  frontMime?: string;
  backMime?: string;
  frontDataUrl?: string;
  backDataUrl?: string;
}): Promise<boolean> {
  const client = getSupabaseClient();
  const cleanId = typeof params.userId === 'string' ? params.userId.trim() : '';
  const cleanEmail = normalizeEmail(params.email);
  if (!client || (!cleanId && !cleanEmail)) return false;

  const normalizeSafeKycImage = (url?: string): string | null => {
    if (typeof url !== 'string') return null;
    const match = url
      .trim()
      .match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) return null;
    const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const compact = match[2].replace(/\s+/g, '');
    if (!compact) return null;
    const normalized = `data:${mime};base64,${compact}`;
    return normalized.length <= 2_400_000 ? normalized : null;
  };
  const safeFrontUrl = normalizeSafeKycImage(params.frontDataUrl);
  const safeBackUrl = normalizeSafeKycImage(params.backDataUrl);

  try {
    const resolved = await resolveProfileRows(client, {
      uid: cleanId || undefined,
      email: cleanEmail || undefined,
    });
    if (!resolved.primary || resolved.allRows.length === 0) return false;

    const prevSub =
      resolved.primary.kyc_submission && typeof resolved.primary.kyc_submission === 'object'
        ? (resolved.primary.kyc_submission as Record<string, unknown>)
        : {};

    const nextSubmission = {
      ...prevSub,
      ...(params.documentType ? { documentType: params.documentType } : {}),
      ...(params.maskedDocumentNumber
        ? { maskedDocumentNumber: params.maskedDocumentNumber }
        : {}),
      ...(params.issuingCountry ? { issuingCountry: params.issuingCountry } : {}),
      ...(typeof params.hasFrontPhoto === 'boolean' ? { hasFrontPhoto: params.hasFrontPhoto } : {}),
      ...(typeof params.hasBackPhoto === 'boolean' ? { hasBackPhoto: params.hasBackPhoto } : {}),
      ...(typeof params.hasDocumentFile === 'boolean'
        ? { hasDocumentFile: params.hasDocumentFile }
        : {}),
      ...(params.frontMime ? { frontMime: params.frontMime } : {}),
      ...(params.backMime ? { backMime: params.backMime } : {}),
      ...(safeFrontUrl ? { _frontDataUrl: safeFrontUrl } : {}),
      ...(safeBackUrl ? { _backDataUrl: safeBackUrl } : {}),
      submittedAt:
        typeof prevSub.submittedAt === 'number'
          ? prevSub.submittedAt
          : params.verifiedAt ?? Date.now(),
    };

    const rowIds = Array.from(
      new Set(
        resolved.allRows
          .map((r) => (typeof r.id === 'string' ? r.id.trim() : ''))
          .filter(Boolean)
      )
    );
    if (rowIds.length === 0) return false;

    const { error } = await client
      .from('profiles')
      .update({
        kyc_status: params.kycStatus,
        kyc_submission: Object.keys(nextSubmission).length > 0 ? nextSubmission : null,
        updated_at: new Date().toISOString(),
      })
      .in('id', rowIds);
    return !error;
  } catch {
    return false;
  }
}

export async function loadKycPhotosFromSupabase(params: {
  userId?: string;
  email?: string;
}): Promise<{ frontDataUrl?: string; backDataUrl?: string } | null> {
  const client = getSupabaseClient();
  const cleanId = typeof params.userId === 'string' ? params.userId.trim() : '';
  const cleanEmail = normalizeEmail(params.email);
  if (!client || (!cleanId && !cleanEmail)) return null;

  const normalize = (val: unknown): string | undefined => {
    if (typeof val !== 'string') return undefined;
    const match = val
      .trim()
      .match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) return undefined;
    const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const compact = match[2].replace(/\s+/g, '');
    if (!compact) return undefined;
    const normalized = `data:${mime};base64,${compact}`;
    return normalized.length <= 2_400_000 ? normalized : undefined;
  };

  try {
    const resolved = await resolveProfileRows(client, {
      uid: cleanId || undefined,
      email: cleanEmail || undefined,
    });
    const rows = [resolved.primary, ...resolved.allRows].filter(Boolean);
    let frontDataUrl: string | undefined;
    let backDataUrl: string | undefined;
    for (const row of rows) {
      const sub =
        row && row.kyc_submission && typeof row.kyc_submission === 'object'
          ? (row.kyc_submission as Record<string, unknown>)
          : null;
      if (!sub) continue;
      if (!frontDataUrl) frontDataUrl = normalize(sub._frontDataUrl);
      if (!backDataUrl) backDataUrl = normalize(sub._backDataUrl);
      if (frontDataUrl && backDataUrl) break;
    }
    if (!frontDataUrl && !backDataUrl) return null;
    return { frontDataUrl, backDataUrl };
  } catch {
    return null;
  }
}

export async function loadWalletRequestsFromSupabase(): Promise<CloudRestoredWalletRequest[]> {
  const client = getSupabaseClient();
  if (!client) return [];

  try {
    const { data, error } = await client
      .from('wallet_requests')
      .select(WALLET_REQUEST_COLUMNS)
      .order('created_at_ms', { ascending: false })
      .limit(150);

    if (error || !Array.isArray(data)) return [];
    const out: CloudRestoredWalletRequest[] = [];
    for (const row of data as Record<string, unknown>[]) {
      const item = walletRequestRowToItem(row);
      if (item) out.push(item);
    }
    return out;
  } catch {
    return [];
  }
}

export function filterMonotonicWalletRowsForUpsert<
  T extends { id: string; status: string },
>(rows: readonly T[], existingStatusById: ReadonlyMap<string, string>): T[] {
  return rows.filter((row) => {
    const existingStatus = existingStatusById.get(row.id);
    if (!existingStatus) return true;
    const isExistingFinal = existingStatus === 'APPROVED' || existingStatus === 'REJECTED';
    if (!isExistingFinal) return true;
    // Never let a stale PENDING snapshot downgrade a finalized APPROVED/REJECTED request,
    // and never flip between APPROVED and REJECTED on sync.
    return false;
  });
}

export async function syncWalletRequestsToSupabase(
  requests: AdminWalletRequestBackupInput[]
): Promise<{ syncedCount: number; ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client || requests.length === 0) {
    return {
      syncedCount: 0,
      ok: requests.length === 0,
      ...(requests.length > 0 && !client ? { error: 'Supabase client is not configured.' } : {}),
    };
  }

  const rows = requests.slice(0, 200).map((item) => ({
    id: item.id,
    request_kind: item.requestKind,
    user_id: item.userId,
    user_name: (item.userName || 'Trader').slice(0, 80),
    user_email: (item.userEmail || '').trim().toLowerCase(),
    method_id: item.methodId || 'usdt_trc20',
    network: item.network || 'Crypto',
    address_or_wallet: item.addressOrWallet || '',
    amount: roundUsd(Math.max(0, item.amount)),
    tx_hash: item.txHash ?? '',
    promo_code: item.promoCode ?? null,
    bonus_percent: item.bonusPercent ?? null,
    bonus_amount: item.bonusAmount ?? null,
    status: item.status || 'PENDING',
    review_note: item.reviewNote ?? null,
    created_at_ms: Math.floor(item.createdAt || Date.now()),
    reviewed_at_ms: item.reviewedAt ? Math.floor(item.reviewedAt) : null,
    updated_at: new Date().toISOString(),
  }));

  try {
    const existingStatusById = new Map<string, string>();
    const ids = rows.map((r) => r.id);
    const { data: existingRows, error: lookupErr } = await client
      .from('wallet_requests')
      .select('id,status')
      .in('id', ids);
    if (!lookupErr && Array.isArray(existingRows)) {
      for (const raw of existingRows as Record<string, unknown>[]) {
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        const status = typeof raw.status === 'string' ? raw.status.trim().toUpperCase() : '';
        if (id && status) existingStatusById.set(id, status);
      }
    }

    const safeRows = filterMonotonicWalletRowsForUpsert(rows, existingStatusById);
    if (safeRows.length === 0) {
      return { syncedCount: 0, ok: true };
    }
    const { error } = await client.from('wallet_requests').upsert(safeRows, { onConflict: 'id' });
    if (error) {
      const errMsg = `${error.code ? `[${error.code}] ` : ''}${error.message}`.slice(0, 220);
      console.warn('[supabaseStore] syncWalletRequestsToSupabase failed:', errMsg);
      return { syncedCount: 0, ok: false, error: errMsg };
    }
    return { syncedCount: safeRows.length, ok: true };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message.slice(0, 220) : 'wallet_requests sync failed';
    console.warn('[supabaseStore] syncWalletRequestsToSupabase unexpected error:', errMsg);
    return { syncedCount: 0, ok: false, error: errMsg };
  }
}

export async function syncAdminWalletReviewToUserAccountSupabase(params: {
  userEmail: string;
  liveBalance: number;
  ledgerUpdatedAt: number;
  depositedMethodIds?: string[];
  depositRequest?: CryptoDepositRequest;
  withdrawalRequest?: CryptoWithdrawalRequest;
  skipLiveBalanceOverwrite?: boolean;
}): Promise<void> {
  const client = getSupabaseClient();
  const cleanEmail = normalizeEmail(params.userEmail);
  if (!client || !cleanEmail) return;

  try {
    const existing = await resolveProfileRow(client, { email: cleanEmail });
    if (existing) {
      const nextLive = roundUsd(Math.max(0, Number(params.liveBalance) || 0));
      const prevMethods = Array.isArray(existing.deposited_method_ids)
        ? existing.deposited_method_ids.filter((m): m is string => typeof m === 'string')
        : [];
      const nextMethods = Array.isArray(params.depositedMethodIds)
        ? Array.from(new Set([...prevMethods, ...params.depositedMethodIds])).slice(0, 20)
        : prevMethods;

      const patchPayload: Record<string, unknown> = {
        deposited_method_ids: nextMethods,
        ledger_updated_at: Math.max(
          toNum(existing.ledger_updated_at, 0),
          Math.floor(params.ledgerUpdatedAt || Date.now())
        ),
        updated_at: new Date().toISOString(),
      };
      if (!params.skipLiveBalanceOverwrite) {
        patchPayload.live_balance = nextLive;
      }

      const { error: patchErr } = await client
        .from('profiles')
        .update(patchPayload)
        .eq('id', String(existing.id));
      if (patchErr && isMissingColumnError(patchErr)) {
        useCoreProfileColumnsOnly = true;
        delete patchPayload.deposited_method_ids;
        await client.from('profiles').update(patchPayload).eq('id', String(existing.id));
      }
    }

    const walletUpdates: AdminWalletRequestBackupInput[] = [];
    if (params.depositRequest) {
      const d = params.depositRequest;
      walletUpdates.push({
        id: d.id,
        requestKind: 'DEPOSIT',
        userId: d.userId,
        userName: d.userName,
        userEmail: d.userEmail,
        methodId: d.methodId,
        network: d.network,
        addressOrWallet: d.walletAddress,
        amount: d.amount,
        txHash: d.txHash,
        promoCode: d.promoCode,
        bonusPercent: d.bonusPercent,
        bonusAmount: d.bonusAmount,
        status: d.status,
        reviewNote: d.reviewNote,
        createdAt: d.createdAt,
        reviewedAt: d.reviewedAt,
      });
    }
    if (params.withdrawalRequest) {
      const w = params.withdrawalRequest;
      walletUpdates.push({
        id: w.id,
        requestKind: 'WITHDRAWAL',
        userId: w.userId,
        userName: w.userName,
        userEmail: w.userEmail,
        methodId: w.methodId,
        network: w.network,
        addressOrWallet: w.destinationAddress,
        amount: w.amount,
        status: w.status,
        reviewNote: w.reviewNote,
        createdAt: w.createdAt,
        reviewedAt: w.reviewedAt,
      });
    }
    if (walletUpdates.length > 0) {
      await syncWalletRequestsToSupabase(walletUpdates);
    }
  } catch {
    // Non-fatal
  }
}

// ============================================================================
// Affiliate Program Tables
// ============================================================================

export async function loadAffiliateProgramConfigFromSupabase(): Promise<AffiliateProgramSettings | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from('affiliates')
      .select('data')
      .eq('id', AFFILIATE_PROGRAM_ROW_ID)
      .maybeSingle();

    if (error || !data) return null;
    const raw = (data as { data?: unknown }).data;
    if (!raw || typeof raw !== 'object') return null;
    return (
      cloudAffiliateProgramConfigDocToItem(raw as Record<string, unknown>) ??
      DEFAULT_AFFILIATE_PROGRAM_SETTINGS
    );
  } catch {
    return null;
  }
}

export async function saveAffiliateProgramConfigToSupabase(
  settings: AffiliateProgramSettings
): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;

  try {
    await client.from('affiliates').upsert(
      {
        id: AFFILIATE_PROGRAM_ROW_ID,
        data: settings,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
  } catch {
    // Non-fatal
  }
}

export async function loadAffiliatesFromSupabase(): Promise<AffiliatePartner[]> {
  const client = getSupabaseClient();
  if (!client) return [];

  try {
    const { data, error } = await client
      .from('affiliates')
      .select('id, data')
      .neq('id', AFFILIATE_PROGRAM_ROW_ID)
      .limit(200);

    if (error || !Array.isArray(data)) return [];
    const out: AffiliatePartner[] = [];
    for (const row of data as Array<{ id: string; data?: Record<string, unknown> }>) {
      if (!row.data) continue;
      const item = cloudAdminAffiliateDocToItem(row.data);
      if (item) out.push(item);
    }
    return out;
  } catch {
    return [];
  }
}

export async function syncAllAffiliatesToSupabase(
  partners: AffiliatePartner[]
): Promise<{ syncedCount: number }> {
  const client = getSupabaseClient();
  if (!client || partners.length === 0) return { syncedCount: 0 };

  const rows = partners.slice(0, 150).map((partner) => ({
    id: partner.id,
    data: partner,
    updated_at: new Date().toISOString(),
  }));

  try {
    const { error } = await client.from('affiliates').upsert(rows, { onConflict: 'id' });
    return { syncedCount: error ? 0 : rows.length };
  } catch {
    return { syncedCount: 0 };
  }
}

export async function loadAffiliatePayoutsFromSupabase(): Promise<AffiliatePayoutRequest[]> {
  const client = getSupabaseClient();
  if (!client) return [];

  try {
    const { data, error } = await client.from('affiliate_payouts').select('id, data').limit(200);
    if (error || !Array.isArray(data)) return [];
    const out: AffiliatePayoutRequest[] = [];
    for (const row of data as Array<{ id: string; data?: Record<string, unknown> }>) {
      if (!row.data) continue;
      const item = cloudAdminAffiliatePayoutDocToItem(row.data);
      if (item) out.push(item);
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out;
  } catch {
    return [];
  }
}

export async function syncAllAffiliatePayoutsToSupabase(
  payouts: AffiliatePayoutRequest[]
): Promise<{ syncedCount: number }> {
  const client = getSupabaseClient();
  if (!client || payouts.length === 0) return { syncedCount: 0 };

  const rows = payouts.slice(0, 150).map((payout) => ({
    id: payout.id,
    data: payout,
    updated_at: new Date().toISOString(),
  }));

  try {
    const { error } = await client.from('affiliate_payouts').upsert(rows, { onConflict: 'id' });
    return { syncedCount: error ? 0 : rows.length };
  } catch {
    return { syncedCount: 0 };
  }
}

export async function loadAffiliateAttributionsFromSupabase(): Promise<
  AffiliateReferralAttribution[]
> {
  const client = getSupabaseClient();
  if (!client) return [];

  try {
    const { data, error } = await client
      .from('affiliate_attributions')
      .select('id, data')
      .limit(250);
    if (error || !Array.isArray(data)) return [];
    const out: AffiliateReferralAttribution[] = [];
    for (const row of data as Array<{ id: string; data?: Record<string, unknown> }>) {
      if (!row.data) continue;
      const item = cloudAdminAffiliateAttributionDocToItem(row.data);
      if (item) out.push(item);
    }
    out.sort((a, b) => b.registeredAt - a.registeredAt);
    return out;
  } catch {
    return [];
  }
}

export async function syncAllAffiliateAttributionsToSupabase(
  attributions: AffiliateReferralAttribution[]
): Promise<{ syncedCount: number }> {
  const client = getSupabaseClient();
  if (!client || attributions.length === 0) return { syncedCount: 0 };

  const rows = attributions.slice(0, 200).map((attr) => ({
    id: attr.traderUserId,
    data: attr,
    updated_at: new Date().toISOString(),
  }));

  try {
    const { error } = await client
      .from('affiliate_attributions')
      .upsert(rows, { onConflict: 'id' });
    return { syncedCount: error ? 0 : rows.length };
  } catch {
    return { syncedCount: 0 };
  }
}

// ============================================================================
// Root Supabase Realtime Subscriptions
// ============================================================================

function matchesRealtimeRow(
  payload: { new?: Record<string, unknown>; old?: Record<string, unknown> },
  matchIds: ReadonlySet<string>,
  matchCanonEmail: string
): boolean {
  const row = payload.new && Object.keys(payload.new).length > 0 ? payload.new : payload.old;
  if (!row || typeof row !== 'object') return true;
  const rowUid =
    typeof row.user_id === 'string'
      ? row.user_id.trim()
      : typeof row.id === 'string'
        ? row.id.trim()
        : '';
  const rowEmail =
    typeof row.email === 'string'
      ? row.email
      : typeof row.user_email === 'string'
        ? row.user_email
        : '';
  if (!rowUid && !rowEmail) return true;
  if (rowUid && matchIds.has(rowUid)) return true;
  if (matchCanonEmail && rowEmail && canonicalizeEmail(rowEmail) === matchCanonEmail) return true;
  return false;
}

function profileMeaningfulSignature(row: Record<string, unknown> | undefined): string {
  if (!row || typeof row !== 'object') return '';
  const pendingIds = Array.isArray(row.pending_live_trades)
    ? row.pending_live_trades
        .map((t) =>
          t && typeof t === 'object' && typeof (t as { id?: unknown }).id === 'string'
            ? (t as { id: string }).id
            : ''
        )
        .filter(Boolean)
        .join(',')
    : typeof row.pending_live_trades === 'string'
      ? row.pending_live_trades
      : '';
  const depIds = Array.isArray(row.deposited_method_ids)
    ? row.deposited_method_ids.join(',')
    : '';
  return [
    String(row.live_balance ?? ''),
    String(row.demo_balance ?? ''),
    String(row.active_mode ?? ''),
    String(row.total_profit ?? ''),
    String(row.total_turnover ?? ''),
    String(row.wins ?? ''),
    String(row.losses ?? ''),
    String(row.kyc_status ?? ''),
    String(row.display_name ?? ''),
    String(row.country ?? ''),
    String(row.is_public_leaderboard ?? ''),
    pendingIds,
    depIds,
  ].join('|');
}

function createProfileMeaningfulFilter(
  extraPredicate?: (payload: {
    new?: Record<string, unknown>;
    old?: Record<string, unknown>;
  }) => boolean
) {
  const sigById = new Map<string, string>();
  return {
    seed(rows: readonly Record<string, unknown>[]) {
      for (const r of rows) {
        const id = typeof r.id === 'string' ? r.id.trim() : '';
        if (id) sigById.set(id, profileMeaningfulSignature(r));
      }
    },
    shouldTrigger(payload: { new?: Record<string, unknown>; old?: Record<string, unknown> }) {
      if (extraPredicate && !extraPredicate(payload)) return false;
      const row = payload.new;
      if (!row || typeof row !== 'object') return true;
      const id = typeof row.id === 'string' ? row.id.trim() : '';
      if (!id) return true;
      const nextSig = profileMeaningfulSignature(row);
      const prevSig = sigById.get(id);
      if (prevSig !== undefined && prevSig === nextSig) {
        return false;
      }
      sigById.set(id, nextSig);
      return true;
    },
  };
}

export function subscribeSupabaseUserRealtime(
  params: { uid: string; email?: string },
  onDoc: (userDoc: QuotexUserDoc) => void,
  onAccount?: (account: CloudRestoredUserAccount) => void
): () => void {
  const client = getSupabaseClient();
  const cleanUid = params.uid.trim();
  const cleanEmail = normalizeEmail(params.email);
  const canonEmail = cleanEmail ? canonicalizeEmail(cleanEmail) : '';
  if (!client || (!cleanUid && !cleanEmail) || isSupabaseAnonBlocked()) return () => {};

  const knownIds = new Set<string>(cleanUid ? [cleanUid] : []);
  const sigFilter = createProfileMeaningfulFilter((payload) =>
    matchesRealtimeRow(payload, knownIds, canonEmail)
  );

  const refresh = async () => {
    try {
      const { primary: row, allRows, allIds } = await resolveProfileRows(client, {
        uid: params.uid,
        email: params.email,
      });
      for (const id of allIds) knownIds.add(id);
      sigFilter.seed(allRows);
      if (!row) return;
      const qUser = profileRowToQuotexUser(row);
      if (qUser) onDoc(qUser);
      const acc = profileRowToUserAccount(row);
      if (acc && onAccount) onAccount(acc);
    } catch {
      // Non-fatal: keep local state
    }
  };

  void refresh();
  const serverFilter =
    cleanUid && isSafeRealtimeFilterValue(cleanUid) ? `id=eq.${cleanUid}` : undefined;
  return subscribeTableChanges(
    client,
    'profiles',
    () => {
      void refresh();
    },
    serverFilter,
    (payload) => sigFilter.shouldTrigger(payload),
    1200
  );
}

export function subscribeSupabaseTradesRealtime(
  params: { uid: string; email?: string },
  onTrades: (trades: QuotexTradeDoc[]) => void
): () => void {
  const client = getSupabaseClient();
  const cleanUid = params.uid.trim();
  const cleanEmail = normalizeEmail(params.email);
  const canonEmail = cleanEmail ? canonicalizeEmail(cleanEmail) : '';
  if (!client || (!cleanUid && !cleanEmail) || isSupabaseAnonBlocked()) return () => {};

  const knownIds = new Set<string>(cleanUid ? [cleanUid] : []);

  const refresh = async () => {
    try {
      const { allIds, allEmails } = await resolveProfileRows(client, {
        uid: cleanUid,
        email: cleanEmail,
      });
      for (const id of allIds) knownIds.add(id);
      const filters: string[] = [];
      if (allIds.length > 0) filters.push(`user_id.in.(${encodePostgrestInList(allIds)})`);
      if (allEmails.length > 0) filters.push(`email.in.(${encodePostgrestInList(allEmails)})`);
      if (filters.length === 0) return;

      const { data, error } = await client
        .from('trades')
        .select(TRADE_COLUMNS)
        .or(filters.join(','))
        .order('settled_at', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(500);
      if (error || !Array.isArray(data)) return;

      const out: QuotexTradeDoc[] = [];
      for (const row of data as Record<string, unknown>[]) {
        const parsed = tradeRowToQuotexTradeDoc(row);
        if (parsed) out.push(parsed);
      }
      out.sort((a, b) => (b.settledAt ?? b.createdAtMs) - (a.settledAt ?? a.createdAtMs));
      onTrades(out);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  const serverFilter =
    cleanUid && isSafeRealtimeFilterValue(cleanUid) ? `user_id=eq.${cleanUid}` : undefined;
  return subscribeTableChanges(
    client,
    'trades',
    () => {
      void refresh();
    },
    serverFilter,
    (payload) => matchesRealtimeRow(payload, knownIds, canonEmail),
    2500
  );
}

export function subscribeSupabaseDailyBalancesRealtime(
  params: { uid: string; email?: string },
  onDailyBalances: (rows: DailyBalanceDoc[]) => void
): () => void {
  const client = getSupabaseClient();
  const cleanUid = params.uid.trim();
  const cleanEmail = normalizeEmail(params.email);
  const canonEmail = cleanEmail ? canonicalizeEmail(cleanEmail) : '';
  if (!client || (!cleanUid && !cleanEmail)) return () => {};

  const knownIds = new Set<string>(cleanUid ? [cleanUid] : []);

  const refresh = async () => {
    try {
      const { allIds } = await resolveProfileRows(client, { uid: cleanUid, email: cleanEmail });
      for (const id of allIds) knownIds.add(id);
      if (allIds.length === 0) return;

      const { data, error } = await client
        .from('daily_balances')
        .select(DAILY_BALANCE_COLUMNS)
        .in('user_id', allIds)
        .order('date_key', { ascending: false })
        .limit(30);
      if (error || !Array.isArray(data)) return;

      const out: DailyBalanceDoc[] = [];
      for (const row of data as Record<string, unknown>[]) {
        const parsed = dailyBalanceRowToDoc(row);
        if (parsed) out.push(parsed);
      }
      onDailyBalances(out);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  const serverFilter =
    cleanUid && isSafeRealtimeFilterValue(cleanUid) ? `user_id=eq.${cleanUid}` : undefined;
  return subscribeTableChanges(
    client,
    'daily_balances',
    () => {
      void refresh();
    },
    serverFilter,
    (payload) => matchesRealtimeRow(payload, knownIds, canonEmail),
    4000
  );
}

export function subscribeDailyLeaderboardFromSupabase(
  onEntries: (entries: CloudRestoredLeaderboardDailyEntry[]) => void,
  dayKey: string = getUtcDayKey()
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const refresh = async () => {
    try {
      const result = await loadDailyLeaderboardFromSupabaseSafe(dayKey);
      if (result.ok) {
        onEntries(result.entries);
      }
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  const serverFilter = isSafeRealtimeFilterValue(dayKey) ? `day_key=eq.${dayKey}` : undefined;
  return subscribeTableChanges(
    client,
    'leaderboard_daily',
    () => {
      void refresh();
    },
    serverFilter,
    undefined,
    10_000
  );
}

export function subscribeSupabaseLeaderboardUsersRealtime(
  onUsers: (users: QuotexUserDoc[]) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const sigFilter = createProfileMeaningfulFilter();

  const refresh = async () => {
    try {
      const { data, error } = await client
        .from('profiles')
        .select(LEADERBOARD_PROFILE_COLUMNS)
        .eq('is_public_leaderboard', true)
        .order('total_profit', { ascending: false })
        .limit(50);
      if (error || !Array.isArray(data)) return;
      sigFilter.seed(data as Record<string, unknown>[]);
      const out: QuotexUserDoc[] = [];
      for (const row of data as Record<string, unknown>[]) {
        const parsed = profileRowToQuotexUser(row);
        if (parsed) out.push(parsed);
      }
      onUsers(out);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'profiles',
    () => {
      void refresh();
    },
    'is_public_leaderboard=eq.true',
    (payload) => sigFilter.shouldTrigger(payload),
    15_000
  );
}

export function subscribePlatformSettingsFromSupabase(
  onData: (data: {
    payouts?: AssetPayoutMap;
    otcControls?: OtcControlMap;
    leaderboardSettings?: AdminLeaderboardSettings;
    settingsUpdatedAt?: number;
  }) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const refresh = async () => {
    try {
      const settings = await loadPlatformSettingsFromSupabase();
      if (settings) onData(settings);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'platform_settings',
    () => {
      void refresh();
    },
    'id=eq.default',
    undefined,
    5_000
  );
}

export function subscribePaymentMethodsFromSupabase(
  onMethods: (methods: Array<PaymentMethodConfig & { sortOrder?: number }>) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const refresh = async () => {
    try {
      const methods = await loadPaymentMethodsFromSupabase();
      if (methods.length > 0) onMethods(methods);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'payment_methods',
    () => {
      void refresh();
    },
    undefined,
    undefined,
    5_000
  );
}

export function subscribeNotificationsFromSupabase(
  onNotifications: (items: AdminBroadcastNotification[]) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const refresh = async () => {
    try {
      const items = await loadNotificationsFromSupabase();
      if (items.length > 0) onNotifications(items);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'notifications',
    () => {
      void refresh();
    },
    undefined,
    undefined,
    5_000
  );
}

export function subscribeBonusCodesFromSupabase(
  onCodes: (codes: BonusPromoCode[]) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const refresh = async () => {
    try {
      const codes = await loadBonusCodesFromSupabase();
      if (codes.length > 0) onCodes(codes);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'bonus_codes',
    () => {
      void refresh();
    },
    undefined,
    undefined,
    5_000
  );
}

export function subscribeAffiliateProgramConfigFromSupabase(
  onConfig: (settings: AffiliateProgramSettings) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const refresh = async () => {
    try {
      const cfg = await loadAffiliateProgramConfigFromSupabase();
      if (cfg) onConfig(cfg);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'affiliates',
    () => {
      void refresh();
    },
    `id=eq.${AFFILIATE_PROGRAM_ROW_ID}`,
    undefined,
    10_000
  );
}

/**
 * Single consolidated admin Realtime subscription for `profiles` — replaces 3 duplicate
 * channels and 3 redundant full-table fetches (cutting admin egress by ~3x).
 */
export function subscribeAdminProfilesBundleFromSupabase(
  onBundle: (bundle: {
    traders: CloudRestoredUser[];
    userAccounts: CloudRestoredUserAccount[];
    quotexUsers: QuotexUserDoc[];
  }) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const sigFilter = createProfileMeaningfulFilter();

  const refresh = async () => {
    try {
      const bundle = await loadAdminProfilesBundleFromSupabase();
      if (bundle.rawRows.length > 0) {
        sigFilter.seed(bundle.rawRows);
        onBundle({
          traders: bundle.traders,
          userAccounts: bundle.userAccounts,
          quotexUsers: bundle.quotexUsers,
        });
      }
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'profiles',
    () => {
      void refresh();
    },
    undefined,
    (payload) => sigFilter.shouldTrigger(payload),
    5_000
  );
}

export function subscribeAdminUsersFromSupabase(
  onUsers: (users: CloudRestoredUser[]) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const sigFilter = createProfileMeaningfulFilter();

  const refresh = async () => {
    try {
      const users = await loadAdminUsersFromSupabase();
      if (users.length > 0) onUsers(users);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'profiles',
    () => {
      void refresh();
    },
    undefined,
    (payload) => sigFilter.shouldTrigger(payload),
    5_000
  );
}

export function subscribeAdminUserAccountsFromSupabase(
  onAccounts: (accounts: CloudRestoredUserAccount[]) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const sigFilter = createProfileMeaningfulFilter();

  const refresh = async () => {
    try {
      const accounts = await loadUserAccountsFromSupabase();
      if (accounts.length > 0) onAccounts(accounts);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'profiles',
    () => {
      void refresh();
    },
    undefined,
    (payload) => sigFilter.shouldTrigger(payload),
    5_000
  );
}

export function subscribeAdminQuotexUsersRealtimeFromSupabase(
  onUsers: (users: QuotexUserDoc[]) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const sigFilter = createProfileMeaningfulFilter();

  const refresh = async () => {
    try {
      const users = await loadAdminQuotexUsersFromSupabase();
      if (users.length > 0) onUsers(users);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'profiles',
    () => {
      void refresh();
    },
    undefined,
    (payload) => sigFilter.shouldTrigger(payload),
    5_000
  );
}

export function subscribeWalletRequestsFromSupabase(
  onRequests: (items: CloudRestoredWalletRequest[]) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const refresh = async () => {
    try {
      const items = await loadWalletRequestsFromSupabase();
      if (items.length > 0) onRequests(items);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'wallet_requests',
    () => {
      void refresh();
    },
    undefined,
    undefined,
    3_000
  );
}

export function subscribeAdminAffiliatesFromSupabase(
  onPartners: (partners: AffiliatePartner[]) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const refresh = async () => {
    try {
      const partners = await loadAffiliatesFromSupabase();
      if (partners.length > 0) onPartners(partners);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'affiliates',
    () => {
      void refresh();
    },
    undefined,
    undefined,
    10_000
  );
}

export function subscribeAdminAffiliatePayoutsFromSupabase(
  onPayouts: (payouts: AffiliatePayoutRequest[]) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const refresh = async () => {
    try {
      const payouts = await loadAffiliatePayoutsFromSupabase();
      if (payouts.length > 0) onPayouts(payouts);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'affiliate_payouts',
    () => {
      void refresh();
    },
    undefined,
    undefined,
    10_000
  );
}

export function subscribeAdminAffiliateAttributionsFromSupabase(
  onAttributions: (attributions: AffiliateReferralAttribution[]) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const refresh = async () => {
    try {
      const attributions = await loadAffiliateAttributionsFromSupabase();
      if (attributions.length > 0) onAttributions(attributions);
    } catch {
      // Non-fatal
    }
  };

  void refresh();
  return subscribeTableChanges(
    client,
    'affiliate_attributions',
    () => {
      void refresh();
    },
    undefined,
    undefined,
    10_000
  );
}

export async function auditUserBalanceInSupabase(params: {
  uid?: string;
  email?: string;
}): Promise<{ ok: boolean; audit?: Record<string, unknown>; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase client is not configured.' };
  const cleanId = (params.uid ?? '').trim() || null;
  const cleanEmail = normalizeEmail(params.email) ?? null;
  if (!cleanId && !cleanEmail) {
    return { ok: false, error: 'Missing user id or email.' };
  }
  try {
    const { data, error } = await client.rpc('reconcile_user_balance_audit', {
      p_user_id: cleanId,
      p_email: cleanEmail,
    });
    if (error) {
      return { ok: false, error: error.message };
    }
    const parsed = data as Record<string, unknown> | null;
    if (!parsed || parsed.ok !== true) {
      return { ok: false, error: (parsed?.error as string) || 'Balance audit failed.' };
    }
    return { ok: true, audit: parsed };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function cleanupStalePendingTradesInSupabase(
  uid?: string
): Promise<{ ok: boolean; profilesCleaned?: number; openedTradesMarkedSettled?: number; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: 'Supabase client is not configured.' };
  try {
    const { data, error } = await client.rpc('cleanup_stale_pending_trades', {
      p_user_id: (uid ?? '').trim() || null,
    });
    if (error) {
      return { ok: false, error: error.message };
    }
    const parsed = data as Record<string, unknown> | null;
    if (!parsed || parsed.ok !== true) {
      return { ok: false, error: 'Cleanup failed.' };
    }
    return {
      ok: true,
      profilesCleaned: toNum(parsed.profiles_cleaned, 0),
      openedTradesMarkedSettled: toNum(parsed.opened_trades_marked_settled, 0),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

