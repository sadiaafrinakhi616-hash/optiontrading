import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import {
  canonicalizeEmail,
  isValidIdDocumentType,
  type KycStatus,
  type KycSubmissionSummary,
} from '../shared/auth.ts';
import {
  decodePendingTradesJson,
  encodePendingTradesJson,
  type CloudRestoredUserAccount,
  type CloudRestoredWalletRequest,
} from '../shared/firestorePayload.ts';
import { roundUsd } from '../shared/quotexPersistence.ts';
import {
  ASSET_MAP,
  DEFAULT_ASSET_PAYOUTS,
  DEFAULT_OTC_CONTROLS,
  OTC_SYMBOLS,
  inferPaymentMethodCategory,
  type AccountMode,
  type ActiveTrade,
  type AdminLeaderboardSettings,
  type AssetPayoutMap,
  type ClosedTrade,
  type CryptoDepositRequest,
  type CryptoWithdrawalRequest,
  type OtcControlMap,
  type PaymentMethodConfig,
  type WalletTransaction,
} from '../shared/trading.ts';
import {
  normalizeAdminLeaderboardSettings,
  type CloudDailyLeaderboardRow,
} from '../shared/leaderboard.ts';

const REST_TIMEOUT_MS = 4500;
const REST_KYC_TIMEOUT_MS = 15000;
export const DEFAULT_SUPABASE_URL = 'https://syzsbptsqwsjvbkmqmkm.supabase.co';

// Explicit column lists to minimize egress (bulk queries omit multi-MB base64 KYC images).
// PROFILE_CORE_COLUMNS omits optional ALTER TABLE columns so queries succeed even on older schemas.
const PROFILE_CORE_COLUMNS =
  'id,email,display_name,country,phone,date_of_birth,kyc_status,active_mode,demo_balance,live_balance,total_profit,total_turnover,wins,losses,pending_live_trades,deposited_method_ids,is_public_leaderboard,ledger_updated_at,created_at,updated_at';
const PROFILE_LIGHT_COLUMNS =
  'id,email,display_name,role,country,phone,date_of_birth,kyc_status,active_mode,demo_balance,live_balance,total_profit,total_turnover,wins,losses,pending_live_trades,deposited_method_ids,opened_trade_ids,applied_wallet_keys,is_public_leaderboard,ledger_updated_at,last_seen_at,created_at,updated_at';
const PROFILE_PASSWORD_COLUMNS = `${PROFILE_LIGHT_COLUMNS},password_hash`;
const PROFILE_PASSWORD_CORE_COLUMNS = `${PROFILE_CORE_COLUMNS},password_hash`;
const PROFILE_AUTH_COLUMNS = `${PROFILE_LIGHT_COLUMNS},password_hash,kyc_submission`;
const PROFILE_AUTH_CORE_COLUMNS = `${PROFILE_CORE_COLUMNS},password_hash,kyc_submission`;
const PROFILE_AUTH_LEGACY_COLUMNS = `${PROFILE_CORE_COLUMNS},kyc_submission`;
const TRADE_COLUMNS =
  'id,user_id,email,symbol,pair,direction,amount,payout_percent,entry_price,exit_price,result,pnl,balance_after,opened_at,expires_at,settled_at,created_at';
const WALLET_REQUEST_COLUMNS =
  'id,request_kind,user_id,user_name,user_email,method_id,network,address_or_wallet,amount,tx_hash,promo_code,bonus_percent,bonus_amount,status,review_note,created_at_ms,reviewed_at_ms,updated_at';
const PLATFORM_SETTINGS_COLUMNS =
  'id,payouts,otc_controls,otp_settings,leaderboard_settings,admin_passcode_hash,settings_updated_at,updated_at';
const PAYMENT_METHOD_COLUMNS =
  'id,label,network_name,address,min_amount,confirmations,enabled,allow_deposit,allow_withdraw,kind,has_custom_scanner,scanner_updated_at,scanner_data_url,category,popular,icon_key,sort_order,updated_at';

type ProfileSelectMode = 'light' | 'password' | 'auth';

let useCoreProfileColumnsOnlyRest = false;
let useLegacyNoPasswordHashColRest = false;

function buildProfileColsForMode(mode: ProfileSelectMode): string {
  if (mode === 'auth') {
    if (useLegacyNoPasswordHashColRest) return PROFILE_AUTH_LEGACY_COLUMNS;
    return useCoreProfileColumnsOnlyRest ? PROFILE_AUTH_CORE_COLUMNS : PROFILE_AUTH_COLUMNS;
  }
  if (mode === 'password') {
    if (useLegacyNoPasswordHashColRest) return PROFILE_CORE_COLUMNS;
    return useCoreProfileColumnsOnlyRest ? PROFILE_PASSWORD_CORE_COLUMNS : PROFILE_PASSWORD_COLUMNS;
  }
  return useCoreProfileColumnsOnlyRest ? PROFILE_CORE_COLUMNS : PROFILE_LIGHT_COLUMNS;
}

async function isMissingColumnRestError(res: Response): Promise<boolean> {
  if (res.status !== 400) return false;
  try {
    const reader = typeof res.clone === 'function' ? res.clone() : res;
    const text = (await reader.text()).toLowerCase();
    return (
      text.includes('42703') ||
      text.includes('pgrst204') ||
      text.includes('does not exist') ||
      text.includes('could not find')
    );
  } catch {
    return false;
  }
}

async function supabaseProfileGetWithFallback(
  pathBuilder: (selectCols: string) => string,
  withAuth: boolean | ProfileSelectMode = false
): Promise<Response | null> {
  const mode: ProfileSelectMode =
    withAuth === true ? 'auth' : withAuth === false ? 'light' : withAuth;
  const cols = buildProfileColsForMode(mode);
  const res = await supabaseRestFetch(pathBuilder(cols));
  if (!res || res.ok || !(await isMissingColumnRestError(res))) {
    return res;
  }

  // First downgrade optional ALTER TABLE columns while preserving password_hash when requested.
  if (!useCoreProfileColumnsOnlyRest) {
    useCoreProfileColumnsOnlyRest = true;
    const coreCols = buildProfileColsForMode(mode);
    const coreRes = await supabaseRestFetch(pathBuilder(coreCols));
    if (!coreRes || coreRes.ok || !(await isMissingColumnRestError(coreRes))) {
      return coreRes;
    }
  }

  // Final fallback for very old Supabase schemas that have not added profiles.password_hash yet.
  if ((mode === 'auth' || mode === 'password') && !useLegacyNoPasswordHashColRest) {
    useLegacyNoPasswordHashColRest = true;
    const legacyCols = mode === 'auth' ? PROFILE_AUTH_LEGACY_COLUMNS : PROFILE_CORE_COLUMNS;
    return supabaseRestFetch(pathBuilder(legacyCols));
  }

  return res;
}

export interface RuntimeSupabaseHeaderConfig {
  url: string;
  anonKey: string;
}

const supabaseRequestContext = new AsyncLocalStorage<RuntimeSupabaseHeaderConfig>();

export function extractValidSupabaseHeaderConfig(
  headers: Record<string, unknown> | undefined
): RuntimeSupabaseHeaderConfig | null {
  if (!headers) return null;
  const rawUrl = headers['x-supabase-url'];
  const rawKey = headers['x-supabase-key'];
  const url = (typeof rawUrl === 'string' ? rawUrl : '').trim().replace(/\/+$/, '');
  const anonKey = (typeof rawKey === 'string' ? rawKey : '').trim();
  if (!/^https:\/\/[a-zA-Z0-9.-]+\.supabase\.co$/i.test(url)) return null;
  if (anonKey.length < 20 || anonKey.length > 512) return null;
  return { url, anonKey };
}

export function runWithSupabaseRequestConfig<T>(
  cfg: RuntimeSupabaseHeaderConfig | null,
  fn: () => T
): T {
  if (!cfg) return fn();
  return supabaseRequestContext.run(cfg, fn);
}

function cleanEnvSecret(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isPrivilegedSupabaseKeyKind(kind: SupabaseKeyKind): boolean {
  return kind === 'sb_secret' || kind === 'jwt_service_role';
}

function resolveEnvSupabaseUrl(): string {
  return cleanEnvSecret(
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  ).replace(/\/+$/, '');
}

function resolvePreferredServerSupabaseKey(): string {
  const candidates = [
    cleanEnvSecret(process.env.SUPABASE_SERVICE_ROLE_KEY),
    cleanEnvSecret(process.env.SUPABASE_SECRET_KEY),
    cleanEnvSecret(process.env.SUPABASE_ANON_KEY),
    cleanEnvSecret(process.env.VITE_SUPABASE_ANON_KEY),
    cleanEnvSecret(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    cleanEnvSecret(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
  ].filter(Boolean);
  // Prefer an actual privileged key (sb_secret_* or service_role JWT) even if another env slot mistakenly holds sb_publishable_*
  const privileged = candidates.find((k) => isPrivilegedSupabaseKeyKind(detectSupabaseKeyKind(k)));
  return privileged || candidates[0] || '';
}

export function getServerSupabaseConfig(): { url: string; anonKey: string; configured: boolean } {
  const envUrl = resolveEnvSupabaseUrl();
  const envKey = resolvePreferredServerSupabaseKey();
  const reqCfg = supabaseRequestContext.getStore();
  const url = envUrl || reqCfg?.url || DEFAULT_SUPABASE_URL;
  const anonKey = envKey || reqCfg?.anonKey || '';
  const validUrl = /^https?:\/\/[a-zA-Z0-9.-]+/.test(url);
  return {
    url,
    anonKey,
    configured: validUrl && anonKey.length >= 20,
  };
}

export function getPublicSupabaseClientConfigServer(): {
  url: string;
  anonKey: string;
  configured: boolean;
} {
  const url = resolveEnvSupabaseUrl() || DEFAULT_SUPABASE_URL;
  const publicCandidates = [
    cleanEnvSecret(process.env.SUPABASE_ANON_KEY),
    cleanEnvSecret(process.env.VITE_SUPABASE_ANON_KEY),
    cleanEnvSecret(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    cleanEnvSecret(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
  ].filter(Boolean);
  // Never return a secret / service_role key from the public config endpoint
  const anonKey =
    publicCandidates.find((k) => !isPrivilegedSupabaseKeyKind(detectSupabaseKeyKind(k))) || '';
  const validUrl = /^https?:\/\/[a-zA-Z0-9.-]+/.test(url);
  return {
    url,
    anonKey,
    configured: validUrl && anonKey.length >= 20,
  };
}

export type SupabaseKeyKind =
  | 'sb_secret'
  | 'sb_publishable'
  | 'jwt_service_role'
  | 'jwt_anon'
  | 'jwt'
  | 'unknown';

const ADMIN_PERMISSION_DENIED_COOLDOWN_MS = 5 * 60_000;
const adminPermissionDeniedUntil = new Map<string, number>();
const adminKeyNoticeLogged = new Set<string>();

export function detectSupabaseKeyKind(rawKey: string | null | undefined): SupabaseKeyKind {
  const key = (rawKey ?? '').trim();
  if (!key) return 'unknown';
  if (/^sb_secret_/i.test(key)) return 'sb_secret';
  if (/^sb_publishable_/i.test(key)) return 'sb_publishable';
  if (key.startsWith('eyJ')) {
    const parts = key.split('.');
    if (parts.length === 3 && parts[1]) {
      try {
        const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
        const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as {
          role?: unknown;
        };
        if (payload?.role === 'service_role') return 'jwt_service_role';
        if (payload?.role === 'anon') return 'jwt_anon';
      } catch {
        // Fall through to generic jwt classification
      }
    }
    return 'jwt';
  }
  return 'unknown';
}

function isPublishableOrAnonKeyKind(kind: SupabaseKeyKind): boolean {
  return kind === 'sb_publishable' || kind === 'jwt_anon';
}

function fingerprintSupabaseConfig(url: string, key: string): string {
  return createHash('sha256').update(`${url}:${key}`).digest('hex').slice(0, 16);
}

function getServerSupabaseAdminConfig(): {
  url: string;
  key: string;
  keyKind: SupabaseKeyKind;
  fingerprint: string;
  configured: boolean;
  inCooldown: boolean;
} {
  const envUrl = resolveEnvSupabaseUrl();
  const envKey = resolvePreferredServerSupabaseKey();
  const url = envUrl || DEFAULT_SUPABASE_URL;
  const validUrl = /^https?:\/\/[a-zA-Z0-9.-]+/.test(url);
  const configured = validUrl && envKey.length >= 20;
  const keyKind = detectSupabaseKeyKind(envKey);
  const fingerprint = configured ? fingerprintSupabaseConfig(url, envKey) : '';
  const cooldownUntil = fingerprint ? adminPermissionDeniedUntil.get(fingerprint) ?? 0 : 0;
  return {
    url,
    key: envKey,
    keyKind,
    fingerprint,
    configured,
    inCooldown: configured && cooldownUntil > Date.now(),
  };
}

export function isServerSupabaseConfigured(): boolean {
  return getServerSupabaseConfig().configured;
}

export interface ServerSupabaseAdminSyncStatus {
  configured: boolean;
  syncReady: boolean;
  keyKind: SupabaseKeyKind;
  rlsBlocked: boolean;
}

export function getServerSupabaseAdminSyncStatus(): ServerSupabaseAdminSyncStatus {
  const adminCfg = getServerSupabaseAdminConfig();
  const isPublicKey = adminCfg.configured && isPublishableOrAnonKeyKind(adminCfg.keyKind);
  const rlsBlocked = isPublicKey || adminCfg.inCooldown;
  return {
    configured: adminCfg.configured,
    syncReady: adminCfg.configured && !rlsBlocked,
    keyKind: adminCfg.keyKind,
    rlsBlocked,
  };
}

export function isServerSupabaseAdminConfigured(): boolean {
  const adminCfg = getServerSupabaseAdminConfig();
  return (
    adminCfg.configured &&
    !isPublishableOrAnonKeyKind(adminCfg.keyKind) &&
    !adminCfg.inCooldown
  );
}

export function __resetSupabaseAdminFetchCooldownForTests(): void {
  adminPermissionDeniedUntil.clear();
  adminKeyNoticeLogged.clear();
}

async function supabaseRestFetch(
  pathAndQuery: string,
  init: RequestInit = {},
  timeoutMs: number = REST_TIMEOUT_MS
): Promise<Response | null> {
  const cfg = getServerSupabaseConfig();
  if (!cfg.configured) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init.headers);
    headers.set('apikey', cfg.anonKey);
    // Modern sb_secret_* / sb_publishable_* keys are not JWTs; sending them as Bearer tokens causes 401.
    if (!/^sb_(?:secret|publishable)_/i.test(cfg.anonKey)) {
      headers.set('Authorization', `Bearer ${cfg.anonKey}`);
    }
    if (!headers.has('Content-Type') && init.body) {
      headers.set('Content-Type', 'application/json');
    }
    return await fetch(`${cfg.url}/rest/v1/${pathAndQuery.replace(/^\/+/, '')}`, {
      ...init,
      headers,
      signal: controller.signal,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function toNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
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

function normalizeEmail(email?: string | null): string | undefined {
  if (typeof email !== 'string' || !email.trim()) return undefined;
  const clean = email.trim().toLowerCase().slice(0, 160);
  return clean.includes('@') ? clean : undefined;
}

export function pickAuthoritativeProfileRowRest(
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

  const primary = scored[0]?.row ?? rows[0];
  if (!extractPasswordHashFromProfileRow(primary)) {
    const withHash = scored.filter((item) => Boolean(extractPasswordHashFromProfileRow(item.row)));
    if (withHash.length > 0) {
      withHash.sort((a, b) => {
        const aUpd = parseTimestampMs(a.row.updated_at) ?? a.ledgerAt;
        const bUpd = parseTimestampMs(b.row.updated_at) ?? b.ledgerAt;
        if (bUpd !== aUpd) return bUpd - aUpd;
        return a.id.localeCompare(b.id);
      });
      const recoveredHash = extractPasswordHashFromProfileRow(withHash[0].row);
      if (recoveredHash) {
        return { ...primary, password_hash: recoveredHash };
      }
    }
  }
  return primary;
}

export function isValidScryptPasswordHash(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < 30 || trimmed.length > 250) return false;
  const parts = trimmed.split(':');
  return parts.length === 2 && /^[a-f0-9]{16,64}$/i.test(parts[0]) && /^[a-f0-9]{32,160}$/i.test(parts[1]);
}

export function extractPasswordHashFromProfileRow(
  raw: Record<string, unknown> | null | undefined
): string {
  if (!raw || typeof raw !== 'object') return '';
  if (isValidScryptPasswordHash(raw.password_hash)) {
    return raw.password_hash.trim();
  }
  const sub = raw.kyc_submission;
  if (sub && typeof sub === 'object') {
    const fallbackHash = (sub as Record<string, unknown>)._authPasswordHash;
    if (isValidScryptPasswordHash(fallbackHash)) {
      return fallbackHash.trim();
    }
  }
  return '';
}

const MAX_CLOUD_KYC_DATA_URL_LENGTH = 2_400_000;
const ALLOWED_KYC_IMAGE_DATA_URL_RE =
  /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;

function normalizeKycImageDataUrl(raw: unknown): {
  dataUrl: string;
  mime: string;
  base64: string;
  reason?: 'EMPTY' | 'TOO_LARGE' | 'INVALID_FORMAT';
} {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { dataUrl: '', mime: '', base64: '', reason: 'EMPTY' };
  }
  const trimmed = raw.trim();
  const match = trimmed.match(ALLOWED_KYC_IMAGE_DATA_URL_RE);
  if (!match) {
    return { dataUrl: '', mime: '', base64: '', reason: 'INVALID_FORMAT' };
  }
  const normalizedMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const compactBase64 = match[2].replace(/\s+/g, '');
  const normalizedUrl = `data:${normalizedMime};base64,${compactBase64}`;
  if (!compactBase64) {
    return { dataUrl: '', mime: '', base64: '', reason: 'INVALID_FORMAT' };
  }
  if (normalizedUrl.length > MAX_CLOUD_KYC_DATA_URL_LENGTH) {
    return { dataUrl: '', mime: '', base64: '', reason: 'TOO_LARGE' };
  }
  return { dataUrl: normalizedUrl, mime: normalizedMime, base64: compactBase64 };
}

export function extractDeviceNameFromProfileRow(
  raw: Record<string, unknown> | null | undefined
): string {
  if (!raw || typeof raw !== 'object') return '';
  if (typeof raw.device_name === 'string' && raw.device_name.trim()) {
    return raw.device_name.trim().slice(0, 80);
  }
  const sub = raw.kyc_submission;
  if (sub && typeof sub === 'object') {
    const dev = (sub as Record<string, unknown>)._deviceName;
    if (typeof dev === 'string' && dev.trim()) {
      return dev.trim().slice(0, 80);
    }
  }
  return '';
}

export function extractIpAddressFromProfileRow(
  raw: Record<string, unknown> | null | undefined
): string {
  if (!raw || typeof raw !== 'object') return '';
  if (typeof raw.ip_address === 'string' && raw.ip_address.trim()) {
    return raw.ip_address.trim().slice(0, 45);
  }
  const sub = raw.kyc_submission;
  if (sub && typeof sub === 'object') {
    const ip = (sub as Record<string, unknown>)._ipAddress;
    if (typeof ip === 'string' && ip.trim()) {
      return ip.trim().slice(0, 45);
    }
  }
  return '';
}

function preserveInternalKycKeys(
  prevSub: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!prevSub || typeof prevSub !== 'object') return out;
  for (const key of ['_authPasswordHash', '_deviceName', '_ipAddress', '_frontDataUrl', '_backDataUrl']) {
    const val = prevSub[key];
    if (typeof val === 'string' && val.length > 0) {
      out[key] = val;
    }
  }
  return out;
}

export function extractKycImageFromProfileRow(
  raw: Record<string, unknown> | null | undefined,
  slot: 'front' | 'back'
): { buffer: Buffer; mime: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const sub = raw.kyc_submission;
  if (!sub || typeof sub !== 'object') return null;
  const key = slot === 'front' ? '_frontDataUrl' : '_backDataUrl';
  const normalized = normalizeKycImageDataUrl((sub as Record<string, unknown>)[key]);
  if (!normalized.dataUrl) {
    return null;
  }
  try {
    const buffer = Buffer.from(normalized.base64, 'base64');
    if (buffer.length === 0 || buffer.length > 1_800_000) return null;
    return { buffer, mime: normalized.mime };
  } catch {
    return null;
  }
}

export type KycCloudFetchReason =
  | 'OK'
  | 'NOT_CONFIGURED'
  | 'INVALID_TARGET'
  | 'NO_PROFILE_ROW'
  | 'NO_PHOTO_IN_ROW'
  | 'PHOTO_INVALID_FORMAT'
  | 'CLOUD_HTTP_ERROR'
  | 'CLOUD_FETCH_ERROR';

export async function fetchKycFileDetailedFromSupabaseRest(
  userId?: string | null,
  email?: string | null,
  slot: 'front' | 'back' = 'front'
): Promise<{ file: { buffer: Buffer; mime: string } | null; reason: KycCloudFetchReason; detail?: string }> {
  if (!isServerSupabaseConfigured()) {
    return { file: null, reason: 'NOT_CONFIGURED' };
  }
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  const cleanEmail = normalizeEmail(email);
  const canonEmail = cleanEmail ? canonicalizeEmail(cleanEmail) : '';
  if (!cleanId && !cleanEmail) {
    return { file: null, reason: 'INVALID_TARGET' };
  }
  const key = slot === 'front' ? '_frontDataUrl' : '_backDataUrl';
  try {
    let anyRowFound = false;
    let sawInvalidFormat = false;
    let lastHttpStatus = 0;
    const checkedRows: Record<string, unknown>[] = [];
    const queries: Promise<Response | null>[] = [];
    if (cleanId) {
      queries.push(
        supabaseRestFetch(
          `profiles?id=eq.${encodeURIComponent(cleanId)}&select=id,email,kyc_submission&limit=5`,
          {},
          REST_KYC_TIMEOUT_MS
        )
      );
    }
    if (cleanEmail) {
      const candidates = Array.from(new Set([cleanEmail, canonEmail].filter(Boolean)));
      queries.push(
        supabaseRestFetch(
          `profiles?email=in.(${encodeURIComponent(encodeInFilter(candidates))})&select=id,email,kyc_submission&limit=10`,
          {},
          REST_KYC_TIMEOUT_MS
        )
      );
    }
    const responses = await Promise.all(queries);
    for (const res of responses) {
      if (!res) continue;
      if (!res.ok) {
        lastHttpStatus = res.status;
        continue;
      }
      const rows = (await res.json().catch(() => null)) as Record<string, unknown>[] | null;
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        anyRowFound = true;
        checkedRows.push(row);
        const found = extractKycImageFromProfileRow(row, slot);
        if (found) return { file: found, reason: 'OK' };
        const sub = row.kyc_submission;
        if (sub && typeof sub === 'object' && typeof (sub as Record<string, unknown>)[key] === 'string') {
          sawInvalidFormat = true;
        }
      }
    }

    // Fallback: lightweight Gmail canonical scan (select only id,email to avoid multi-MB downloads)
    if (canonEmail && canonEmail.endsWith('@gmail.com')) {
      const gmailRes = await supabaseRestFetch(
        'profiles?email=ilike.*%40gmail.com&select=id,email&limit=500',
        {},
        REST_KYC_TIMEOUT_MS
      );
      if (gmailRes && gmailRes.ok) {
        const rows = (await gmailRes.json().catch(() => null)) as Record<string, unknown>[] | null;
        if (Array.isArray(rows)) {
          const extraIds: string[] = [];
          for (const row of rows) {
            const rowEmail = normalizeEmail(row.email as string | undefined);
            const id = typeof row.id === 'string' ? row.id.trim() : '';
            if (id && !checkedRows.some((r) => r.id === id) && rowEmail && canonicalizeEmail(rowEmail) === canonEmail) {
              extraIds.push(id);
            }
          }
          if (extraIds.length > 0) {
            const extraRes = await supabaseRestFetch(
              `profiles?id=in.(${encodeURIComponent(encodeInFilter(extraIds))})&select=id,email,kyc_submission&limit=10`,
              {},
              REST_KYC_TIMEOUT_MS
            );
            if (extraRes && extraRes.ok) {
              const extraRows = (await extraRes.json().catch(() => null)) as Record<string, unknown>[] | null;
              if (Array.isArray(extraRows)) {
                for (const row of extraRows) {
                  anyRowFound = true;
                  const found = extractKycImageFromProfileRow(row, slot);
                  if (found) return { file: found, reason: 'OK' };
                  const sub = row.kyc_submission;
                  if (sub && typeof sub === 'object' && typeof (sub as Record<string, unknown>)[key] === 'string') {
                    sawInvalidFormat = true;
                  }
                }
              }
            }
          }
        }
      } else if (gmailRes && !gmailRes.ok) {
        lastHttpStatus = gmailRes.status;
      }
    }
    if (sawInvalidFormat) return { file: null, reason: 'PHOTO_INVALID_FORMAT' };
    if (anyRowFound) return { file: null, reason: 'NO_PHOTO_IN_ROW' };
    if (lastHttpStatus > 0) {
      return { file: null, reason: 'CLOUD_HTTP_ERROR', detail: `HTTP_${lastHttpStatus}` };
    }
    return { file: null, reason: 'NO_PROFILE_ROW' };
  } catch {
    return { file: null, reason: 'CLOUD_FETCH_ERROR' };
  }
}

export async function fetchKycFileFromSupabaseRest(
  userId?: string | null,
  email?: string | null,
  slot: 'front' | 'back' = 'front'
): Promise<{ buffer: Buffer; mime: string } | null> {
  const result = await fetchKycFileDetailedFromSupabaseRest(userId, email, slot);
  return result.file;
}

export async function saveUserClientMetaToSupabaseRest(params: {
  uid?: string | null;
  email?: string | null;
  deviceName?: string | null;
  ipAddress?: string | null;
}): Promise<boolean> {
  if (!isServerSupabaseConfigured()) return false;
  const cleanId = typeof params.uid === 'string' ? params.uid.trim() : '';
  const cleanEmail = normalizeEmail(params.email);
  const cleanDevice =
    typeof params.deviceName === 'string' ? params.deviceName.trim().slice(0, 80) : '';
  const cleanIp =
    typeof params.ipAddress === 'string' ? params.ipAddress.trim().slice(0, 45) : '';
  if ((!cleanDevice && !cleanIp) || (!cleanId && !cleanEmail)) return false;
  try {
    const existing = await fetchSingleProfileFromSupabaseRest(cleanId, cleanEmail);
    if (!existing || typeof existing.id !== 'string' || !existing.id.trim()) return false;
    const prevSub =
      existing.kyc_submission && typeof existing.kyc_submission === 'object'
        ? (existing.kyc_submission as Record<string, unknown>)
        : {};
    const deviceChanged = Boolean(cleanDevice && prevSub._deviceName !== cleanDevice);
    const ipChanged = Boolean(cleanIp && prevSub._ipAddress !== cleanIp);
    if (!deviceChanged && !ipChanged) return true;
    const nextSub: Record<string, unknown> = {
      ...prevSub,
      ...(deviceChanged ? { _deviceName: cleanDevice } : {}),
      ...(ipChanged ? { _ipAddress: cleanIp } : {}),
    };
    const patchRes = await supabaseRestFetch(
      `profiles?id=eq.${encodeURIComponent(existing.id.trim())}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          kyc_submission: nextSub,
          updated_at: new Date().toISOString(),
        }),
      }
    );
    return Boolean(patchRes && patchRes.ok);
  } catch {
    return false;
  }
}

export async function saveUserDeviceNameToSupabaseRest(params: {
  uid?: string | null;
  email?: string | null;
  deviceName: string;
}): Promise<boolean> {
  return saveUserClientMetaToSupabaseRest({
    uid: params.uid,
    email: params.email,
    deviceName: params.deviceName,
  });
}

export function extractCleanKycSubmissionFromProfileRow(
  raw: Record<string, unknown> | null | undefined
): KycSubmissionSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const sub = raw.kyc_submission;
  if (!sub || typeof sub !== 'object') return null;
  const obj = sub as Record<string, unknown>;
  if (!isValidIdDocumentType(obj.documentType)) return null;
  if (typeof obj.maskedDocumentNumber !== 'string' || !obj.maskedDocumentNumber.trim()) {
    return null;
  }
  return {
    documentType: obj.documentType,
    maskedDocumentNumber: obj.maskedDocumentNumber.trim().slice(0, 30),
    issuingCountry:
      typeof obj.issuingCountry === 'string' && obj.issuingCountry.trim()
        ? obj.issuingCountry.trim().slice(0, 60)
        : typeof raw.country === 'string' && raw.country.trim()
          ? raw.country.trim().slice(0, 60)
          : 'United States',
    submittedAt:
      typeof obj.submittedAt === 'number' && Number.isFinite(obj.submittedAt)
        ? obj.submittedAt
        : Date.now(),
    hasFrontPhoto: Boolean(obj.hasFrontPhoto),
    hasBackPhoto: Boolean(obj.hasBackPhoto),
    hasDocumentFile: Boolean(obj.hasDocumentFile),
    frontMime:
      typeof obj.frontMime === 'string' && obj.frontMime ? obj.frontMime : 'image/jpeg',
    backMime:
      typeof obj.backMime === 'string' && obj.backMime ? obj.backMime : 'image/jpeg',
  };
}

export function extractAdminHashFromRestRow(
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

export async function fetchAdminSecurityFromSupabaseRest(): Promise<{
  passcodeHash: string;
} | null> {
  try {
    const res = await supabaseRestFetch(`platform_settings?id=eq.default&select=${PLATFORM_SETTINGS_COLUMNS}`);
    if (!res || !res.ok) return null;
    const rows = (await res.json().catch(() => null)) as Array<Record<string, unknown>> | null;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const hash = extractAdminHashFromRestRow(rows[0]);
    return hash ? { passcodeHash: hash } : null;
  } catch {
    return null;
  }
}

export async function saveAdminSecurityToSupabaseRest(
  passcodeHash: string
): Promise<'saved' | 'already_exists' | 'failed'> {
  if (!isServerSupabaseConfigured()) return 'failed';
  const cleanHash = passcodeHash.trim();
  if (cleanHash.length < 10) return 'failed';

  try {
    const checkRes = await supabaseRestFetch(`platform_settings?id=eq.default&select=${PLATFORM_SETTINGS_COLUMNS}`);
    const nowIso = new Date().toISOString();
    if (checkRes && checkRes.ok) {
      const rows = (await checkRes.json().catch(() => null)) as Array<
        Record<string, unknown>
      > | null;
      if (Array.isArray(rows) && rows.length > 0) {
        const rowObj = rows[0];
        const existingHash = extractAdminHashFromRestRow(rowObj);
        if (existingHash) {
          return 'already_exists';
        }
        const patchRes = await supabaseRestFetch('platform_settings?id=eq.default', {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            admin_passcode_hash: cleanHash,
            updated_at: nowIso,
          }),
        });
        if (patchRes && patchRes.ok) return 'saved';

        const prevOtp =
          rowObj.otp_settings && typeof rowObj.otp_settings === 'object'
            ? (rowObj.otp_settings as Record<string, unknown>)
            : {};
        const otpPatchRes = await supabaseRestFetch('platform_settings?id=eq.default', {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            otp_settings: { ...prevOtp, _adminPasscodeHash: cleanHash },
            updated_at: nowIso,
          }),
        });
        if (otpPatchRes && otpPatchRes.ok) return 'saved';

        const prevOtc =
          rowObj.otc_controls && typeof rowObj.otc_controls === 'object'
            ? (rowObj.otc_controls as Record<string, unknown>)
            : {};
        const otcPatchRes = await supabaseRestFetch('platform_settings?id=eq.default', {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            otc_controls: { ...prevOtc, _adminPasscodeHash: cleanHash },
            updated_at: nowIso,
          }),
        });
        return otcPatchRes && otcPatchRes.ok ? 'saved' : 'failed';
      }
    }

    const insertRes = await supabaseRestFetch('platform_settings?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        id: 'default',
        admin_passcode_hash: cleanHash,
        updated_at: nowIso,
      }),
    });
    if (insertRes && insertRes.ok) return 'saved';

    const otpInsertRes = await supabaseRestFetch('platform_settings?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        id: 'default',
        otp_settings: { _adminPasscodeHash: cleanHash },
        updated_at: nowIso,
      }),
    });
    if (otpInsertRes && otpInsertRes.ok) return 'saved';

    const otcInsertRes = await supabaseRestFetch('platform_settings?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        id: 'default',
        otc_controls: { _adminPasscodeHash: cleanHash },
        updated_at: nowIso,
      }),
    });
    return otcInsertRes && otcInsertRes.ok ? 'saved' : 'failed';
  } catch {
    return 'failed';
  }
}

export function extractLeaderboardSettingsFromRestRow(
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

export async function fetchPlatformSettingsFromSupabaseRest(): Promise<{
  payouts?: AssetPayoutMap;
  otcControls?: OtcControlMap;
  leaderboardSettings?: AdminLeaderboardSettings;
  settingsUpdatedAt?: number;
} | null> {
  try {
    const res = await supabaseRestFetch(
      `platform_settings?id=eq.default&select=${PLATFORM_SETTINGS_COLUMNS}`
    );
    if (!res || !res.ok) return null;
    const rows = (await res.json().catch(() => null)) as Array<Record<string, unknown>> | null;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const raw = rows[0];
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
    return {
      payouts:
        raw.payouts && typeof raw.payouts === 'object'
          ? { ...DEFAULT_ASSET_PAYOUTS, ...(raw.payouts as AssetPayoutMap) }
          : undefined,
      otcControls: normalizedOtcControls,
      leaderboardSettings: extractLeaderboardSettingsFromRestRow(raw),
      settingsUpdatedAt: toNum(raw.settings_updated_at, 0) || undefined,
    };
  } catch {
    return null;
  }
}

export async function saveLeaderboardSettingsToSupabaseRest(
  leaderboardSettings: AdminLeaderboardSettings,
  settingsUpdatedAt?: number,
  options?: { force?: boolean }
): Promise<number | null> {
  if (!isServerSupabaseConfigured()) return null;
  const clean = normalizeAdminLeaderboardSettings(leaderboardSettings);
  try {
    const checkRes = await supabaseRestFetch(`platform_settings?id=eq.default&select=${PLATFORM_SETTINGS_COLUMNS}`);
    const existingRows =
      checkRes && checkRes.ok
        ? ((await checkRes.json().catch(() => null)) as Array<Record<string, unknown>> | null)
        : null;
    const existingRow = Array.isArray(existingRows) && existingRows.length > 0 ? existingRows[0] : null;
    const existingUpdatedAt = existingRow ? toNum(existingRow.settings_updated_at, 0) : 0;
    const requestedAt = Math.floor(settingsUpdatedAt ?? Date.now());
    if (!options?.force && existingUpdatedAt > 0 && requestedAt > 0 && existingUpdatedAt > requestedAt) {
      return existingUpdatedAt;
    }
    const nextUpdatedAt = options?.force
      ? Math.max(requestedAt, existingUpdatedAt + 1)
      : requestedAt;
    const withTs: AdminLeaderboardSettings = { ...clean, updatedAt: nextUpdatedAt };
    const nowIso = new Date().toISOString();

    if (existingRow) {
      const directPatch = await supabaseRestFetch('platform_settings?id=eq.default', {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          leaderboard_settings: withTs,
          settings_updated_at: nextUpdatedAt,
          updated_at: nowIso,
        }),
      });
      if (directPatch && directPatch.ok) return nextUpdatedAt;

      const prevOtp =
        existingRow.otp_settings && typeof existingRow.otp_settings === 'object'
          ? (existingRow.otp_settings as Record<string, unknown>)
          : {};
      const otpPatch = await supabaseRestFetch('platform_settings?id=eq.default', {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          otp_settings: { ...prevOtp, _leaderboardSettings: withTs },
          settings_updated_at: nextUpdatedAt,
          updated_at: nowIso,
        }),
      });
      return otpPatch && otpPatch.ok ? nextUpdatedAt : null;
    }

    const directUpsert = await supabaseRestFetch('platform_settings?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        id: 'default',
        leaderboard_settings: withTs,
        settings_updated_at: nextUpdatedAt,
        updated_at: nowIso,
      }),
    });
    if (directUpsert && directUpsert.ok) return nextUpdatedAt;

    const otpUpsert = await supabaseRestFetch('platform_settings?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        id: 'default',
        otp_settings: { _leaderboardSettings: withTs },
        settings_updated_at: nextUpdatedAt,
        updated_at: nowIso,
      }),
    });
    return otpUpsert && otpUpsert.ok ? nextUpdatedAt : null;
  } catch {
    return null;
  }
}

export async function savePlatformSettingsToSupabaseRest(
  payouts: AssetPayoutMap,
  otcControls: OtcControlMap,
  settingsUpdatedAt?: number,
  options?: { force?: boolean; leaderboardSettings?: AdminLeaderboardSettings }
): Promise<number | null> {
  if (!isServerSupabaseConfigured()) return null;
  try {
    const checkRes = await supabaseRestFetch(
      'platform_settings?id=eq.default&select=id,settings_updated_at,otc_controls'
    );
    const existingRows =
      checkRes && checkRes.ok
        ? ((await checkRes.json().catch(() => null)) as Array<Record<string, unknown>> | null)
        : null;
    const existingRow = Array.isArray(existingRows) && existingRows.length > 0 ? existingRows[0] : null;
    const existingUpdatedAt = existingRow ? toNum(existingRow.settings_updated_at, 0) : 0;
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
    const nowIso = new Date().toISOString();
    let savedOk = false;
    if (existingRow) {
      const patchRes = await supabaseRestFetch('platform_settings?id=eq.default', {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          payouts,
          otc_controls: otcControlsPayload,
          settings_updated_at: nextUpdatedAt,
          updated_at: nowIso,
        }),
      });
      savedOk = Boolean(patchRes && patchRes.ok);
    } else {
      const upsertRes = await supabaseRestFetch('platform_settings?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          id: 'default',
          payouts,
          otc_controls: otcControls,
          settings_updated_at: nextUpdatedAt,
          updated_at: nowIso,
        }),
      });
      savedOk = Boolean(upsertRes && upsertRes.ok);
    }
    if (savedOk && options?.leaderboardSettings) {
      await saveLeaderboardSettingsToSupabaseRest(options.leaderboardSettings, nextUpdatedAt, {
        force: options?.force,
      });
    }
    return savedOk ? nextUpdatedAt : null;
  } catch {
    return null;
  }
}

function encodeInFilter(values: readonly string[]): string {
  return values
    .map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
    .join(',');
}

export interface SupabaseServerHydratedUserSnapshot {
  account: CloudRestoredUserAccount;
  passwordHash?: string;
  wins: number;
  losses: number;
  totalTurnover: number;
  pendingLiveTrades: ActiveTrade[];
  liveClosedTrades: ClosedTrade[];
  deposits: CryptoDepositRequest[];
  withdrawals: CryptoWithdrawalRequest[];
  transactions: WalletTransaction[];
}

export async function fetchUserProfileAndTradesFromSupabaseRest(
  uid?: string | null,
  email?: string | null
): Promise<SupabaseServerHydratedUserSnapshot | null> {
  if (!isServerSupabaseConfigured()) return null;
  const cleanId = typeof uid === 'string' ? uid.trim() : '';
  const cleanEmail = normalizeEmail(email);
  const canonEmail = cleanEmail ? canonicalizeEmail(cleanEmail) : '';
  if (!cleanId && !cleanEmail) return null;

  try {
    const byId = new Map<string, Record<string, unknown>>();
    const queries: Array<Promise<Response | null>> = [];
    if (cleanId) {
      queries.push(
        supabaseProfileGetWithFallback(
          (cols) => `profiles?id=eq.${encodeURIComponent(cleanId)}&select=${cols}&limit=5`,
          'password'
        )
      );
    }
    if (cleanEmail) {
      const candidates = Array.from(new Set([cleanEmail, canonEmail].filter(Boolean)));
      queries.push(
        supabaseProfileGetWithFallback(
          (cols) =>
            `profiles?email=in.(${encodeURIComponent(encodeInFilter(candidates))})&select=${cols}&limit=10`,
          'password'
        )
      );
    }

    const responses = await Promise.all(queries);
    for (const res of responses) {
      if (!res || !res.ok) continue;
      const rows = (await res.json().catch(() => null)) as Record<string, unknown>[] | null;
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const id = typeof r.id === 'string' ? r.id.trim() : '';
          if (id) byId.set(id, r);
        }
      }
    }

    if (canonEmail && canonEmail.endsWith('@gmail.com') && byId.size <= (cleanId ? 1 : 0)) {
      const gmailRes = await supabaseRestFetch(
        `profiles?email=ilike.*%40gmail.com&select=id,email&limit=250`
      );
      if (gmailRes && gmailRes.ok) {
        const gmailRows = (await gmailRes.json().catch(() => null)) as
          | Record<string, unknown>[]
          | null;
        if (Array.isArray(gmailRows)) {
          const extraIds: string[] = [];
          for (const r of gmailRows) {
            const rowEmail = normalizeEmail(r.email as string | undefined);
            const id = typeof r.id === 'string' ? r.id.trim() : '';
            if (id && !byId.has(id) && rowEmail && canonicalizeEmail(rowEmail) === canonEmail) {
              extraIds.push(id);
            }
          }
          if (extraIds.length > 0) {
            const extraRes = await supabaseProfileGetWithFallback(
              (cols) =>
                `profiles?id=in.(${encodeURIComponent(encodeInFilter(extraIds))})&select=${cols}&limit=10`,
              'password'
            );
            if (extraRes && extraRes.ok) {
              const extraRows = (await extraRes.json().catch(() => null)) as
                | Record<string, unknown>[]
                | null;
              if (Array.isArray(extraRows)) {
                for (const r of extraRows) {
                  const id = typeof r.id === 'string' ? r.id.trim() : '';
                  if (id) byId.set(id, r);
                }
              }
            }
          }
        }
      }
    }

    const allRows = Array.from(byId.values());
    const primary = pickAuthoritativeProfileRowRest(allRows);
    if (!primary) return null;

    const primaryId = typeof primary.id === 'string' ? primary.id.trim() : '';
    const primaryEmail = normalizeEmail(primary.email as string | undefined) || cleanEmail || '';
    if (!primaryId || !primaryEmail) return null;

    const allIds = Array.from(
      new Set(
        [cleanId, ...allRows.map((r) => (typeof r.id === 'string' ? r.id.trim() : ''))].filter(
          Boolean
        )
      )
    );
    const allEmails = Array.from(
      new Set(
        [
          cleanEmail,
          canonEmail,
          ...allRows.map((r) => normalizeEmail(r.email as string | undefined)),
        ].filter((e): e is string => Boolean(e))
      )
    );

    const tradeOrParts: string[] = [];
    if (allIds.length > 0) tradeOrParts.push(`user_id.in.(${encodeInFilter(allIds)})`);
    if (allEmails.length > 0) tradeOrParts.push(`email.in.(${encodeInFilter(allEmails)})`);

    const walletOrParts: string[] = [];
    if (allIds.length > 0) walletOrParts.push(`user_id.in.(${encodeInFilter(allIds)})`);
    if (allEmails.length > 0) walletOrParts.push(`user_email.in.(${encodeInFilter(allEmails)})`);

    const [tradesRes, walletRes] = await Promise.all([
      tradeOrParts.length > 0
        ? supabaseRestFetch(
            `trades?or=${encodeURIComponent(`(${tradeOrParts.join(',')})`)}&select=${TRADE_COLUMNS}&order=created_at.desc,settled_at.desc&limit=500`
          )
        : Promise.resolve(null),
      walletOrParts.length > 0
        ? supabaseRestFetch(
            `wallet_requests?or=${encodeURIComponent(`(${walletOrParts.join(',')})`)}&select=${WALLET_REQUEST_COLUMNS}&order=created_at_ms.desc&limit=200`
          )
        : Promise.resolve(null),
    ]);

    const liveClosedTrades: ClosedTrade[] = [];
    const closedIds = new Set<string>();
    if (tradesRes && tradesRes.ok) {
      const tradeRows = (await tradesRes.json().catch(() => null)) as
        | Record<string, unknown>[]
        | null;
      if (Array.isArray(tradeRows)) {
        for (const row of tradeRows) {
          const id = typeof row.id === 'string' ? row.id.trim() : '';
          const amount = roundUsd(toNum(row.amount, 0));
          const entryPrice = toNum(row.entry_price, 0);
          const exitPrice = toNum(row.exit_price, 0);
          if (!id || amount <= 0 || entryPrice <= 0 || exitPrice <= 0) continue;
          closedIds.add(id);
          const settledAt = parseTimestampMs(row.settled_at) ?? Date.now();
          const openedAt = parseTimestampMs(row.opened_at) ?? Math.max(0, settledAt - 60_000);
          const expiresAt = parseTimestampMs(row.expires_at) ?? settledAt;
          const durationSeconds = Math.max(
            30,
            Math.round((expiresAt - openedAt) / 1000)
          ) as ClosedTrade['durationSeconds'];
          const rawSym = typeof row.symbol === 'string' ? row.symbol.trim() : '';
          const symbol =
            rawSym && rawSym in ASSET_MAP
              ? (rawSym as ClosedTrade['symbol'])
              : 'EURUSD_OTC';
          const outcome: ClosedTrade['outcome'] =
            row.result === 'WIN' ? 'WON' : row.result === 'LOSS' ? 'LOST' : 'TIE';
          const pnl = roundUsd(toNum(row.pnl, 0));
          const totalReturn =
            outcome === 'WON' ? roundUsd(amount + pnl) : outcome === 'TIE' ? roundUsd(amount) : 0;

          liveClosedTrades.push({
            id,
            symbol,
            pair:
              typeof row.pair === 'string' && row.pair.trim()
                ? row.pair.trim()
                : 'EUR/USD (OTC)',
            direction: row.direction === 'SELL' ? 'DOWN' : 'UP',
            amount,
            payoutPercent: Math.round(toNum(row.payout_percent, 85)),
            entryPrice,
            openedAt,
            expiresAt,
            durationSeconds,
            closePrice: exitPrice,
            settledAt,
            outcome,
            profitLoss: pnl,
            totalReturn,
          });
        }
      }
    }
    liveClosedTrades.sort((a, b) => b.settledAt - a.settledAt);

    const liveBalance = roundUsd(Math.max(0, toNum(primary.live_balance, 0)));
    const demoBalance = roundUsd(Math.max(0, toNum(primary.demo_balance, 10000)));
    const activeMode: AccountMode = primary.active_mode === 'LIVE' ? 'LIVE' : 'DEMO';
    const ledgerUpdatedAt =
      Math.max(0, Math.floor(toNum(primary.ledger_updated_at, 0))) ||
      parseTimestampMs(primary.updated_at) ||
      0;
    const fullName =
      typeof primary.display_name === 'string' && primary.display_name.trim()
        ? primary.display_name.trim().slice(0, 80)
        : primaryEmail.split('@')[0] || 'Trader';
    const depositedMethodIds = Array.isArray(primary.deposited_method_ids)
      ? primary.deposited_method_ids.filter(
          (m): m is string => typeof m === 'string' && m.trim().length > 0
        )
      : [];

    let pendingRaw: ActiveTrade[] = [];
    if (Array.isArray(primary.pending_live_trades)) {
      pendingRaw = decodePendingTradesJson(JSON.stringify(primary.pending_live_trades));
    } else if (typeof primary.pending_live_trades === 'string') {
      pendingRaw = decodePendingTradesJson(primary.pending_live_trades);
    }
    const pendingLiveTrades = pendingRaw
      .filter((t) => !closedIds.has(t.id))
      .map((t) => ({ ...t, stakeDeducted: true }));

    const deposits: CryptoDepositRequest[] = [];
    const withdrawals: CryptoWithdrawalRequest[] = [];
    const transactions: WalletTransaction[] = [];

    if (walletRes && walletRes.ok) {
      const walletRows = (await walletRes.json().catch(() => null)) as
        | Record<string, unknown>[]
        | null;
      if (Array.isArray(walletRows)) {
        for (const row of walletRows) {
          const id = typeof row.id === 'string' ? row.id.trim() : '';
          const userId = typeof row.user_id === 'string' ? row.user_id.trim() : primaryId;
          const userEmail = normalizeEmail(row.user_email as string | undefined) || primaryEmail;
          if (!id) continue;
          const kind = row.request_kind === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'DEPOSIT';
          const status =
            row.status === 'APPROVED' || row.status === 'REJECTED' ? row.status : 'PENDING';
          const network =
            typeof row.network === 'string' && row.network.trim() ? row.network.trim() : 'Crypto';
          const amount = roundUsd(Math.max(0, toNum(row.amount, 0)));
          const createdAt = parseTimestampMs(row.created_at_ms) ?? Date.now();
          const reviewedAt = parseTimestampMs(row.reviewed_at_ms);
          const reviewNote = typeof row.review_note === 'string' ? row.review_note : undefined;
          const userName =
            typeof row.user_name === 'string' && row.user_name.trim()
              ? row.user_name.trim()
              : fullName;
          const methodId = typeof row.method_id === 'string' ? row.method_id : 'usdt_trc20';
          const addr =
            typeof row.address_or_wallet === 'string' ? row.address_or_wallet : '';
          const txHash = typeof row.tx_hash === 'string' ? row.tx_hash : '';
          if (kind === 'DEPOSIT') {
            deposits.push({
              id,
              userId,
              userName,
              userEmail,
              methodId,
              network,
              walletAddress: addr,
              amount,
              txHash,
              promoCode: typeof row.promo_code === 'string' ? row.promo_code : undefined,
              bonusPercent:
                row.bonus_percent !== null && row.bonus_percent !== undefined
                  ? toNum(row.bonus_percent, 0)
                  : undefined,
              bonusAmount:
                row.bonus_amount !== null && row.bonus_amount !== undefined
                  ? toNum(row.bonus_amount, 0)
                  : undefined,
              status,
              createdAt,
              reviewedAt,
              reviewNote,
            });
            transactions.push({
              id: `tx_${id}`,
              type: 'DEPOSIT',
              amount,
              balanceAfter: liveBalance,
              methodOrAsset: network,
              status:
                status === 'APPROVED' ? 'COMPLETED' : status === 'REJECTED' ? 'REJECTED' : 'PENDING',
              timestamp: reviewedAt ?? createdAt,
              note:
                status === 'APPROVED'
                  ? `Approved ${network} deposit · TxID ${txHash || id}`
                  : status === 'REJECTED'
                    ? reviewNote || `Deposit rejected · TxID ${txHash || id}`
                    : `Pending verification · TxID ${txHash || id}`,
              txHash,
              network,
              requestId: id,
            });
          } else {
            withdrawals.push({
              id,
              userId,
              userName,
              userEmail,
              methodId,
              network,
              destinationAddress: addr,
              amount,
              status,
              createdAt,
              reviewedAt,
              reviewNote,
            });
            transactions.push({
              id: `tx_${id}`,
              type: 'WITHDRAWAL',
              amount: -Math.abs(amount),
              balanceAfter: liveBalance,
              methodOrAsset: network,
              status:
                status === 'APPROVED' ? 'COMPLETED' : status === 'REJECTED' ? 'REJECTED' : 'PENDING',
              timestamp: reviewedAt ?? createdAt,
              note:
                status === 'APPROVED'
                  ? `Approved ${network} withdrawal · ${addr}`
                  : status === 'REJECTED'
                    ? reviewNote || 'Withdrawal rejected & refunded'
                    : `Pending payout to ${addr}`,
              network,
              requestId: id,
            });
          }
        }
      }
    }

    return {
      account: {
        uid: primaryId,
        email: primaryEmail,
        fullName,
        demoBalance,
        liveBalance,
        activeMode,
        ledgerUpdatedAt,
        depositedMethodIds,
        ...(pendingLiveTrades.length > 0
          ? { pendingLiveTradesJson: encodePendingTradesJson(pendingLiveTrades) }
          : {}),
      },
      ...(extractPasswordHashFromProfileRow(primary)
        ? { passwordHash: extractPasswordHashFromProfileRow(primary) }
        : {}),
      wins: Math.max(0, Math.floor(toNum(primary.wins, 0))),
      losses: Math.max(0, Math.floor(toNum(primary.losses, 0))),
      totalTurnover: roundUsd(Math.max(0, toNum(primary.total_turnover, 0))),
      pendingLiveTrades,
      liveClosedTrades,
      deposits,
      withdrawals,
      transactions,
    };
  } catch {
    return null;
  }
}

export async function saveUserPasswordHashToSupabaseRest(params: {
  uid?: string | null;
  email?: string | null;
  passwordHash: string;
}): Promise<boolean> {
  if (!isServerSupabaseConfigured() || !isValidScryptPasswordHash(params.passwordHash)) {
    return false;
  }
  const cleanId = typeof params.uid === 'string' ? params.uid.trim() : '';
  const cleanEmail = normalizeEmail(params.email);
  const canonEmail = cleanEmail ? canonicalizeEmail(cleanEmail) : '';
  if (!cleanId && !cleanEmail) return false;

  const cleanHash = params.passwordHash.trim();
  const nowIso = new Date().toISOString();

  try {
    const matchedRows = new Map<string, Record<string, unknown>>();
    const queries: Array<Promise<Response | null>> = [];
    if (cleanId) {
      queries.push(
        supabaseRestFetch(`profiles?id=eq.${encodeURIComponent(cleanId)}&select=id,email&limit=5`)
      );
    }
    if (cleanEmail) {
      const candidates = Array.from(new Set([cleanEmail, canonEmail].filter(Boolean)));
      queries.push(
        supabaseRestFetch(
          `profiles?email=in.(${encodeURIComponent(encodeInFilter(candidates))})&select=id,email&limit=10`
        )
      );
    }
    const responses = await Promise.all(queries);
    for (const res of responses) {
      if (!res || !res.ok) continue;
      const rows = (await res.json().catch(() => null)) as Record<string, unknown>[] | null;
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        const id = typeof row.id === 'string' ? row.id.trim() : '';
        if (id) matchedRows.set(id, row);
      }
    }

    if (canonEmail && canonEmail.endsWith('@gmail.com') && matchedRows.size === 0) {
      const gmailRes = await supabaseRestFetch(
        'profiles?email=ilike.*%40gmail.com&select=id,email&limit=500'
      );
      if (gmailRes && gmailRes.ok) {
        const rows = (await gmailRes.json().catch(() => null)) as Record<string, unknown>[] | null;
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const rowEmail = normalizeEmail(row.email as string | undefined);
            const id = typeof row.id === 'string' ? row.id.trim() : '';
            if (id && rowEmail && canonicalizeEmail(rowEmail) === canonEmail) {
              matchedRows.set(id, row);
            }
          }
        }
      }
    } else if (cleanEmail && matchedRows.size === 0) {
      const ilikeEmail = cleanEmail.replace(/[%_\\]/g, '\\$&');
      const ciRes = await supabaseRestFetch(
        `profiles?email=ilike.${encodeURIComponent(ilikeEmail)}&select=id,email&limit=5`
      );
      if (ciRes && ciRes.ok) {
        const rows = (await ciRes.json().catch(() => null)) as Record<string, unknown>[] | null;
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const id = typeof row.id === 'string' ? row.id.trim() : '';
            if (id) matchedRows.set(id, row);
          }
        }
      }
    }

    const idsToUpdate = Array.from(matchedRows.keys());
    if (idsToUpdate.length === 0) return false;

    const directPatchRes = await supabaseRestFetch(
      `profiles?id=in.(${encodeURIComponent(encodeInFilter(idsToUpdate))})`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          password_hash: cleanHash,
          updated_at: nowIso,
        }),
      }
    );
    if (directPatchRes && directPatchRes.ok) {
      const updatedRows = (await directPatchRes.json().catch(() => null)) as
        | Record<string, unknown>[]
        | null;
      if (Array.isArray(updatedRows) && updatedRows.length > 0) {
        return true;
      }
    }

    // Fallback if profiles.password_hash column has not yet been migrated in Supabase:
    // fetch kyc_submission only for the matched IDs and merge _authPasswordHash safely.
    const kycById = new Map<string, Record<string, unknown>>();
    const subRes = await supabaseRestFetch(
      `profiles?id=in.(${encodeURIComponent(encodeInFilter(idsToUpdate))})&select=id,kyc_submission&limit=15`,
      {},
      REST_KYC_TIMEOUT_MS
    );
    if (subRes && subRes.ok) {
      const subRows = (await subRes.json().catch(() => null)) as Record<string, unknown>[] | null;
      if (Array.isArray(subRows)) {
        for (const r of subRows) {
          const rid = typeof r.id === 'string' ? r.id.trim() : '';
          if (rid && r.kyc_submission && typeof r.kyc_submission === 'object') {
            kycById.set(rid, r.kyc_submission as Record<string, unknown>);
          }
        }
      }
    }
    let anyFallbackSaved = false;
    for (const targetId of idsToUpdate) {
      const prevSub = kycById.get(targetId) ?? {};
      const fallbackRes = await supabaseRestFetch(`profiles?id=eq.${encodeURIComponent(targetId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          kyc_submission: {
            ...prevSub,
            _authPasswordHash: cleanHash,
          },
          updated_at: nowIso,
        }),
      });
      if (fallbackRes && fallbackRes.ok) {
        const updatedRows = (await fallbackRes.json().catch(() => null)) as
          | Record<string, unknown>[]
          | null;
        if (Array.isArray(updatedRows) && updatedRows.length > 0) {
          anyFallbackSaved = true;
        }
      }
    }
    return anyFallbackSaved;
  } catch {
    return false;
  }
}

export async function ensureUserProfileInSupabaseRest(params: {
  uid: string;
  email: string;
  passwordHash?: string;
  fullName?: string;
  country?: string;
  deviceName?: string;
  ipAddress?: string;
  role?: string;
  demoBalance?: number;
  liveBalance?: number;
  skipInitialSelect?: boolean;
}): Promise<Record<string, unknown> | null> {
  if (!isServerSupabaseConfigured()) return null;
  const cleanId = params.uid.trim();
  const cleanEmail = normalizeEmail(params.email);
  if (!cleanId || !cleanEmail) return null;
  const validHash = isValidScryptPasswordHash(params.passwordHash)
    ? params.passwordHash.trim()
    : '';
  const cleanDevice =
    typeof params.deviceName === 'string' && params.deviceName.trim()
      ? params.deviceName.trim().slice(0, 80)
      : '';
  const cleanIp =
    typeof params.ipAddress === 'string' && params.ipAddress.trim()
      ? params.ipAddress.trim().slice(0, 45)
      : '';

  const nowMs = Date.now();
  try {
    if (!params.skipInitialSelect) {
      const existing = await fetchSingleProfileFromSupabaseRest(cleanId, cleanEmail);
      if (existing) {
        if (validHash && !extractPasswordHashFromProfileRow(existing)) {
          const saved = await saveUserPasswordHashToSupabaseRest({
            uid: typeof existing.id === 'string' ? existing.id : cleanId,
            email: cleanEmail,
            passwordHash: validHash,
          }).catch(() => false);
          if (saved) {
            if (
              (cleanDevice && !extractDeviceNameFromProfileRow(existing)) ||
              (cleanIp && !extractIpAddressFromProfileRow(existing))
            ) {
              await saveUserClientMetaToSupabaseRest({
                uid: typeof existing.id === 'string' ? existing.id : cleanId,
                email: cleanEmail,
                deviceName: cleanDevice || undefined,
                ipAddress: cleanIp || undefined,
              }).catch(() => false);
            }
            return { ...existing, password_hash: validHash };
          }
        }
        if (
          (cleanDevice && !extractDeviceNameFromProfileRow(existing)) ||
          (cleanIp && !extractIpAddressFromProfileRow(existing))
        ) {
          await saveUserClientMetaToSupabaseRest({
            uid: typeof existing.id === 'string' ? existing.id : cleanId,
            email: cleanEmail,
            deviceName: cleanDevice || undefined,
            ipAddress: cleanIp || undefined,
          }).catch(() => false);
        }
        return existing;
      }
    }

    const basePayload: Record<string, unknown> = {
      id: cleanId,
      email: cleanEmail,
      display_name: (params.fullName || cleanEmail.split('@')[0] || 'Trader').trim().slice(0, 80),
      role: (params.role || 'user').trim(),
      country: (params.country || 'BD').trim().slice(0, 60) || 'BD',
      active_mode: 'DEMO',
      demo_balance: roundUsd(Math.max(0, params.demoBalance ?? 10000)),
      live_balance: roundUsd(Math.max(0, params.liveBalance ?? 0)),
      is_public_leaderboard: true,
      ledger_updated_at: nowMs,
      last_seen_at: nowMs,
      updated_at: new Date().toISOString(),
    };
    const initialMeta: Record<string, unknown> = {};
    if (cleanDevice) initialMeta._deviceName = cleanDevice;
    if (cleanIp) initialMeta._ipAddress = cleanIp;
    const payload: Record<string, unknown> = {
      ...basePayload,
      ...(validHash ? { password_hash: validHash } : {}),
      ...(Object.keys(initialMeta).length > 0 ? { kyc_submission: initialMeta } : {}),
    };
    const insertRes = await supabaseRestFetch('profiles?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify(payload),
    });
    if (insertRes && insertRes.ok) {
      const inserted = (await insertRes.json().catch(() => null)) as
        | Record<string, unknown>[]
        | null;
      if (Array.isArray(inserted) && inserted.length > 0) {
        return inserted[0];
      }
    }

    if ((validHash || cleanDevice || cleanIp) && (!insertRes || !insertRes.ok)) {
      const fallbackMeta: Record<string, unknown> = { ...initialMeta };
      if (validHash) fallbackMeta._authPasswordHash = validHash;
      const fallbackInsertRes = await supabaseRestFetch('profiles?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
        body: JSON.stringify({
          ...basePayload,
          kyc_submission: fallbackMeta,
        }),
      });
      if (fallbackInsertRes && fallbackInsertRes.ok) {
        const inserted = (await fallbackInsertRes.json().catch(() => null)) as
          | Record<string, unknown>[]
          | null;
        if (Array.isArray(inserted) && inserted.length > 0) {
          return inserted[0];
        }
      }

      // Final minimal-schema fallback for older Supabase profiles tables missing role/last_seen_at/password_hash
      if (!fallbackInsertRes || !fallbackInsertRes.ok) {
        const minimalInsertRes = await supabaseRestFetch('profiles?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
          body: JSON.stringify({
            id: cleanId,
            email: cleanEmail,
            display_name: basePayload.display_name,
            country: basePayload.country,
            active_mode: 'DEMO',
            demo_balance: basePayload.demo_balance,
            live_balance: basePayload.live_balance,
            is_public_leaderboard: true,
            ledger_updated_at: nowMs,
            kyc_submission: fallbackMeta,
            updated_at: basePayload.updated_at,
          }),
        });
        if (minimalInsertRes && minimalInsertRes.ok) {
          const inserted = (await minimalInsertRes.json().catch(() => null)) as
            | Record<string, unknown>[]
            | null;
          if (Array.isArray(inserted) && inserted.length > 0) {
            return inserted[0];
          }
        }
      }
    }

    // If insert hit an existing row conflict (e.g. client race or unique email), look up and patch hash
    const afterConflict = await fetchSingleProfileFromSupabaseRest(cleanId, cleanEmail);
    if (afterConflict) {
      if (validHash && !extractPasswordHashFromProfileRow(afterConflict)) {
        const saved = await saveUserPasswordHashToSupabaseRest({
          uid: typeof afterConflict.id === 'string' ? afterConflict.id : cleanId,
          email: cleanEmail,
          passwordHash: validHash,
        }).catch(() => false);
        if (saved) {
          return { ...afterConflict, password_hash: validHash };
        }
      }
      return afterConflict;
    }
    return null;
  } catch {
    return null;
  }
}

async function formatSupabaseRestError(res: Response | null, fallback: string): Promise<string> {
  if (!res) return `${fallback} (network error or timeout)`;
  try {
    const text = await res.text();
    if (text) {
      try {
        const parsed = JSON.parse(text) as { code?: unknown; message?: unknown; error?: unknown; details?: unknown };
        const msg =
          (typeof parsed.message === 'string' && parsed.message) ||
          (typeof parsed.error === 'string' && parsed.error) ||
          (typeof parsed.details === 'string' && parsed.details) ||
          '';
        const code = typeof parsed.code === 'string' && parsed.code ? `[${parsed.code}] ` : '';
        if (msg) {
          return `HTTP ${res.status}: ${code}${msg}`.slice(0, 220);
        }
      } catch {
        return `HTTP ${res.status}: ${text.slice(0, 180)}`;
      }
    }
    return `HTTP ${res.status}: ${fallback}`;
  } catch {
    return `HTTP ${res.status}: ${fallback}`;
  }
}

export async function applyWalletDeltaInSupabaseRest(params: {
  uid: string;
  email?: string;
  deltaUsd: number;
  displayName?: string;
  country?: string;
  idempotencyKey?: string;
}): Promise<{ ok: boolean; newBalance?: number; alreadyApplied?: boolean; reason?: string; error?: string }> {
  if (!isServerSupabaseAdminConfigured()) {
    return {
      ok: false,
      error: 'Server Supabase service_role / secret key required for wallet mutations.',
    };
  }
  const cleanId = params.uid.trim();
  if (!cleanId) return { ok: false, error: 'Missing user id' };
  const roundedDelta = roundUsd(params.deltaUsd);
  if (!Number.isFinite(roundedDelta) || Math.abs(roundedDelta) > 10_000_000) {
    return { ok: false, reason: 'INVALID_AMOUNT', error: 'Wallet delta is out of allowed bounds.' };
  }
  const cleanEmail = normalizeEmail(params.email) ?? null;

  let rpcErrorDetail: string | undefined;
  const cleanKey = params.idempotencyKey?.trim() || null;
  try {
    const rpcBody: Record<string, unknown> = {
      p_user_id: cleanId,
      p_delta: roundedDelta,
      p_email: cleanEmail,
      p_display_name: (params.displayName || 'Trader').trim().slice(0, 80),
      p_country: (params.country || 'BD').trim().toUpperCase().slice(0, 8),
      p_idempotency_key: cleanKey,
    };
    let res = await supabaseRestFetch('rpc/apply_wallet_delta_atomic', {
      method: 'POST',
      body: JSON.stringify(rpcBody),
    });
    // NEVER drop p_idempotency_key when calling an older 5-arg RPC (would risk double-credit/refund)
    if (!cleanKey && res && !res.ok && res.status === 404) {
      delete rpcBody.p_idempotency_key;
      res = await supabaseRestFetch('rpc/apply_wallet_delta_atomic', {
        method: 'POST',
        body: JSON.stringify(rpcBody),
      });
    }
    if (res && res.ok) {
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (data && data.ok === true) {
        return {
          ok: true,
          alreadyApplied: data.already_applied === true,
          newBalance:
            typeof data.new_balance === 'number' || typeof data.new_balance === 'string'
              ? roundUsd(Math.max(0, toNum(data.new_balance, 0)))
              : undefined,
        };
      }
      if (data && data.ok === false) {
        const reason = typeof data.reason === 'string' ? data.reason : undefined;
        if (reason === 'INSUFFICIENT_BALANCE' || reason === 'INVALID_AMOUNT') {
          return {
            ok: false,
            reason,
            error:
              typeof data.error === 'string' && data.error
                ? data.error
                : reason === 'INSUFFICIENT_BALANCE'
                  ? 'Insufficient Live balance for this debit.'
                  : 'Wallet delta is out of allowed bounds.',
          };
        }
      }
      if (data && typeof data.error === 'string' && data.error) {
        rpcErrorDetail = data.error;
      }
    } else {
      rpcErrorDetail = await formatSupabaseRestError(res, 'apply_wallet_delta_atomic RPC failed');
    }

    // Direct-table fallback with optimistic concurrency lock (up to 4 retries)
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const existingRes = await supabaseProfileGetWithFallback(
        (cols) =>
          `profiles?id=eq.${encodeURIComponent(cleanId)}&select=${cols}&limit=1`
      );
      let existingRow: Record<string, unknown> | null = null;
      if (existingRes && existingRes.ok) {
        const rows = (await existingRes.json().catch(() => [])) as Record<string, unknown>[];
        if (Array.isArray(rows) && rows.length > 0) existingRow = rows[0];
      } else if (existingRes && !existingRes.ok) {
        const lookupErr = await formatSupabaseRestError(existingRes, 'profiles lookup failed');
        return { ok: false, error: lookupErr };
      }
      if (!existingRow && cleanEmail) {
        const byEmailRes = await supabaseProfileGetWithFallback(
          (cols) =>
            `profiles?email=eq.${encodeURIComponent(cleanEmail)}&select=${cols}&limit=5`
        );
        if (byEmailRes && byEmailRes.ok) {
          const rows = (await byEmailRes.json().catch(() => [])) as Record<string, unknown>[];
          if (Array.isArray(rows) && rows.length > 0) {
            existingRow = pickAuthoritativeProfileRowRest(rows);
          }
        }
        if (!existingRow) {
          const byIlikeRes = await supabaseProfileGetWithFallback(
            (cols) =>
              `profiles?email=ilike.${encodeURIComponent(cleanEmail)}&select=${cols}&limit=5`
          );
          if (byIlikeRes && byIlikeRes.ok) {
            const rows = (await byIlikeRes.json().catch(() => [])) as Record<string, unknown>[];
            if (Array.isArray(rows) && rows.length > 0) {
              existingRow = pickAuthoritativeProfileRowRest(rows);
            }
          }
        }
      }

      const nowMs = Date.now();

      if (!existingRow) {
        if (roundedDelta <= 0) {
          return { ok: false, error: rpcErrorDetail || 'User profile not found in Supabase' };
        }
        const initialBal = roundUsd(Math.max(0, roundedDelta));
        const insertPayload: Record<string, unknown> = {
          id: cleanId,
          email: cleanEmail,
          display_name: (params.displayName || 'Trader').trim().slice(0, 80),
          country: (params.country || 'BD').trim().toUpperCase().slice(0, 8),
          active_mode: 'LIVE',
          live_balance: initialBal,
          ledger_updated_at: nowMs,
          updated_at: new Date().toISOString(),
        };
        if (cleanKey && !useCoreProfileColumnsOnlyRest) {
          insertPayload.applied_wallet_keys = [cleanKey];
        }
        let insRes = await supabaseRestFetch('profiles?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify(insertPayload),
        });
        if (insRes && !insRes.ok && insRes.status === 400 && insertPayload.applied_wallet_keys) {
          useCoreProfileColumnsOnlyRest = true;
          delete insertPayload.applied_wallet_keys;
          insRes = await supabaseRestFetch('profiles?on_conflict=id', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
            body: JSON.stringify(insertPayload),
          });
        }
        if (insRes && insRes.ok) {
          const insRows = (await insRes.json().catch(() => [])) as Record<string, unknown>[];
          const newBal =
            Array.isArray(insRows) && insRows[0]
              ? roundUsd(Math.max(0, toNum(insRows[0].live_balance, initialBal)))
              : initialBal;
          return { ok: true, alreadyApplied: false, newBalance: newBal };
        }
        return { ok: false, error: await formatSupabaseRestError(insRes, 'profiles insert failed') };
      }

      const targetId = typeof existingRow.id === 'string' && existingRow.id.trim()
        ? existingRow.id.trim()
        : cleanId;
      const existingKeys = Array.isArray(existingRow.applied_wallet_keys)
        ? existingRow.applied_wallet_keys.filter((k): k is string => typeof k === 'string')
        : [];
      const rawPrevLiveVal = existingRow.live_balance;
      const baseBal = roundUsd(Math.max(0, toNum(rawPrevLiveVal, 0)));
      if (cleanKey && existingKeys.includes(cleanKey)) {
        return { ok: true, alreadyApplied: true, newBalance: baseBal };
      }
      if (roundedDelta < 0 && baseBal + roundedDelta < -0.001) {
        return {
          ok: false,
          reason: 'INSUFFICIENT_BALANCE',
          error: 'Insufficient Live balance for this debit.',
        };
      }
      const nextBal = roundUsd(Math.max(0, baseBal + roundedDelta));
      const patchBody: Record<string, unknown> = {
        live_balance: nextBal,
        ledger_updated_at: Math.max(toNum(existingRow.ledger_updated_at, 0), nowMs),
        updated_at: new Date().toISOString(),
      };
      if (cleanKey && !useCoreProfileColumnsOnlyRest) {
        const deduped = Array.from(new Set([...existingKeys, cleanKey]));
        patchBody.applied_wallet_keys = deduped.slice(-200);
      }
      const liveGuard =
        rawPrevLiveVal === null || rawPrevLiveVal === undefined
          ? '&live_balance=is.null'
          : `&live_balance=eq.${encodeURIComponent(String(rawPrevLiveVal))}`;
      const patchPath = `profiles?id=eq.${encodeURIComponent(targetId)}${liveGuard}`;
      let patchRes = await supabaseRestFetch(patchPath, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(patchBody),
      });
      if (patchRes && !patchRes.ok && patchRes.status === 400 && patchBody.applied_wallet_keys) {
        useCoreProfileColumnsOnlyRest = true;
        delete patchBody.applied_wallet_keys;
        patchRes = await supabaseRestFetch(patchPath, {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(patchBody),
        });
      }
      if (patchRes && patchRes.ok) {
        const rows = (await patchRes.json().catch(() => [])) as Record<string, unknown>[];
        if (Array.isArray(rows) && rows.length > 0) {
          const confirmed = roundUsd(Math.max(0, toNum(rows[0].live_balance, nextBal)));
          return { ok: true, alreadyApplied: false, newBalance: confirmed };
        }
        // 0 rows matched live_balance guard — concurrent mutation occurred; re-read and retry
        continue;
      }
      return {
        ok: false,
        error: await formatSupabaseRestError(patchRes, rpcErrorDetail || 'profiles balance update failed'),
      };
    }
    return {
      ok: false,
      error: rpcErrorDetail || 'Concurrent balance conflict in Supabase. Please retry.',
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 180) : rpcErrorDetail || 'Supabase wallet update failed',
    };
  }
}

export async function syncUserSessionStateInSupabaseRest(params: {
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
}): Promise<boolean> {
  if (!isServerSupabaseAdminConfigured()) return false;
  const cleanId = params.uid.trim();
  if (!cleanId) return false;
  try {
    const res = await supabaseRestFetch('rpc/sync_user_session_state_atomic', {
      method: 'POST',
      body: JSON.stringify({
        p_user_id: cleanId,
        p_email: normalizeEmail(params.email) ?? null,
        p_display_name: params.displayName ? params.displayName.trim().slice(0, 80) : null,
        p_country: params.country ? params.country.trim().toUpperCase().slice(0, 8) : null,
        p_active_mode: params.activeMode ?? null,
        p_demo_balance:
          typeof params.demoBalance === 'number' && Number.isFinite(params.demoBalance)
            ? roundUsd(Math.max(0, params.demoBalance))
            : null,
        p_pending_live_trades: params.pendingLiveTrades ?? null,
        p_deposited_method_ids: params.depositedMethodIds ?? null,
        p_ledger_updated_at: Math.max(0, Math.floor(params.ledgerUpdatedAt ?? Date.now())),
        p_last_seen_at: Math.max(0, Math.floor(params.lastSeenAt ?? Date.now())),
      }),
    });
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

export async function syncWalletRequestToSupabaseRestDetailed(
  req: CryptoDepositRequest | CryptoWithdrawalRequest,
  kind: 'DEPOSIT' | 'WITHDRAWAL',
  options?: { insertOnly?: boolean }
): Promise<{ ok: boolean; error?: string }> {
  if (!isServerSupabaseConfigured()) return { ok: false, error: 'Supabase not configured on server' };
  try {
    const isDeposit = kind === 'DEPOSIT';
    const dep = req as CryptoDepositRequest;
    const wd = req as CryptoWithdrawalRequest;
    const payload = {
      id: req.id,
      request_kind: kind,
      user_id: req.userId,
      user_name: req.userName,
      user_email: req.userEmail.toLowerCase(),
      method_id: req.methodId,
      network: req.network,
      address_or_wallet: isDeposit ? dep.walletAddress : wd.destinationAddress,
      amount: roundUsd(req.amount),
      tx_hash: isDeposit ? dep.txHash : '',
      promo_code: isDeposit ? dep.promoCode ?? null : null,
      bonus_percent: isDeposit ? dep.bonusPercent ?? null : null,
      bonus_amount: isDeposit ? dep.bonusAmount ?? null : null,
      status: req.status,
      review_note: req.reviewNote ?? null,
      created_at_ms: req.createdAt,
      reviewed_at_ms: req.reviewedAt ?? null,
      updated_at: new Date().toISOString(),
    };
    const res = await supabaseRestFetch('wallet_requests?on_conflict=id', {
      method: 'POST',
      headers: {
        Prefer: options?.insertOnly
          ? 'resolution=ignore-duplicates,return=minimal'
          : 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(payload),
    });
    if (res && res.ok) return { ok: true };
    return {
      ok: false,
      error: await formatSupabaseRestError(res, 'wallet_requests sync failed'),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 180) : 'wallet_requests sync failed',
    };
  }
}

export async function syncWalletRequestToSupabaseRest(
  req: CryptoDepositRequest | CryptoWithdrawalRequest,
  kind: 'DEPOSIT' | 'WITHDRAWAL',
  options?: { insertOnly?: boolean }
): Promise<boolean> {
  const res = await syncWalletRequestToSupabaseRestDetailed(req, kind, options);
  return res.ok;
}

export async function fetchAdminUsersAndWalletsFromSupabaseRest(): Promise<{
  users: Record<string, unknown>[];
  walletRequests: CloudRestoredWalletRequest[];
} | null> {
  const adminCfg = getServerSupabaseAdminConfig();
  if (!adminCfg.configured) return null;

  if (isPublishableOrAnonKeyKind(adminCfg.keyKind)) {
    if (!adminKeyNoticeLogged.has(adminCfg.fingerprint)) {
      adminKeyNoticeLogged.add(adminCfg.fingerprint);
      console.info(
        `[supabaseRest] skipping admin profiles sync because keyKind=${adminCfg.keyKind} cannot read RLS-protected tables; set SUPABASE_SERVICE_ROLE_KEY to your server-side service_role or sb_secret_* key.`
      );
    }
    return null;
  }

  if (adminCfg.inCooldown) {
    return null;
  }

  try {
    const [profilesRes, walletsRes] = await Promise.all([
      supabaseProfileGetWithFallback(
        (cols) => `profiles?select=${cols}&order=updated_at.desc&limit=200`
      ),
      supabaseRestFetch(`wallet_requests?select=${WALLET_REQUEST_COLUMNS}&order=created_at_ms.desc&limit=200`),
    ]);
    if (profilesRes && profilesRes.ok) {
      adminPermissionDeniedUntil.delete(adminCfg.fingerprint);
    }
    const checkPermissionDeniedAndRecord = async (res: Response | null): Promise<string> => {
      const detail = res ? await res.clone().text().catch(() => '') : 'no-response';
      const lower = detail.toLowerCase();
      const isDenied =
        Boolean(res) &&
        (res!.status === 401 || res!.status === 403) &&
        (lower.includes('42501') || lower.includes('permission denied'));
      if (isDenied) {
        adminPermissionDeniedUntil.set(
          adminCfg.fingerprint,
          Date.now() + ADMIN_PERMISSION_DENIED_COOLDOWN_MS
        );
      }
      return detail;
    };
    if ((!profilesRes || !profilesRes.ok) && (!walletsRes || !walletsRes.ok)) {
      const detail = await checkPermissionDeniedAndRecord(profilesRes);
      if (!adminKeyNoticeLogged.has(adminCfg.fingerprint)) {
        adminKeyNoticeLogged.add(adminCfg.fingerprint);
        console.warn(
          `[supabaseRest] admin profiles fetch failed: status=${profilesRes?.status ?? 'none'} keyKind=${adminCfg.keyKind} detail=${detail.slice(0, 180)} (set SUPABASE_SERVICE_ROLE_KEY to your server-side service_role or sb_secret_* key)`
        );
      }
      return null;
    }
    if (profilesRes && !profilesRes.ok) {
      const detail = await checkPermissionDeniedAndRecord(profilesRes);
      if (!adminKeyNoticeLogged.has(adminCfg.fingerprint)) {
        adminKeyNoticeLogged.add(adminCfg.fingerprint);
        console.warn(
          `[supabaseRest] profiles fetch returned ${profilesRes.status}: ${detail.slice(0, 180)}`
        );
      }
    }
    const users =
      profilesRes && profilesRes.ok
        ? ((await profilesRes.json().catch(() => [])) as Record<string, unknown>[])
        : [];
    const walletRows =
      walletsRes && walletsRes.ok
        ? ((await walletsRes.json().catch(() => [])) as Record<string, unknown>[])
        : [];

    const walletRequests: CloudRestoredWalletRequest[] = [];
    for (const row of walletRows) {
      const id = typeof row.id === 'string' ? row.id.trim() : '';
      const userId = typeof row.user_id === 'string' ? row.user_id.trim() : '';
      const userEmail = normalizeEmail(row.user_email as string | undefined) || '';
      if (!id || !userId || !userEmail) continue;
      const requestKind = row.request_kind === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'DEPOSIT';
      const status =
        row.status === 'APPROVED' || row.status === 'REJECTED' ? row.status : 'PENDING';
      walletRequests.push({
        id,
        requestKind,
        userId,
        userName:
          typeof row.user_name === 'string' && row.user_name.trim() ? row.user_name.trim() : 'Trader',
        userEmail,
        methodId: typeof row.method_id === 'string' ? row.method_id : 'usdt_trc20',
        network: typeof row.network === 'string' && row.network.trim() ? row.network.trim() : 'Crypto',
        addressOrWallet: typeof row.address_or_wallet === 'string' ? row.address_or_wallet : '',
        amount: roundUsd(Math.max(0, toNum(row.amount, 0))),
        txHash: typeof row.tx_hash === 'string' ? row.tx_hash : '',
        promoCode: typeof row.promo_code === 'string' ? row.promo_code : undefined,
        bonusPercent:
          row.bonus_percent !== null && row.bonus_percent !== undefined
            ? toNum(row.bonus_percent, 0)
            : undefined,
        bonusAmount:
          row.bonus_amount !== null && row.bonus_amount !== undefined
            ? toNum(row.bonus_amount, 0)
            : undefined,
        status,
        reviewNote: typeof row.review_note === 'string' ? row.review_note : undefined,
        createdAt: parseTimestampMs(row.created_at_ms) ?? Date.now(),
        reviewedAt: parseTimestampMs(row.reviewed_at_ms),
      });
    }

    return { users, walletRequests };
  } catch {
    return null;
  }
}

export async function fetchDailyLeaderboardFromSupabaseRest(
  dayKey: string
): Promise<CloudDailyLeaderboardRow[] | null> {
  if (!isServerSupabaseConfigured()) return null;
  const cleanDayKey = dayKey.trim();
  if (!cleanDayKey) return null;

  try {
    const res = await supabaseRestFetch(
      `leaderboard_daily?day_key=eq.${encodeURIComponent(
        cleanDayKey
      )}&is_public_leaderboard=eq.true&order=net_profit_usd.desc&limit=100`
    );
    if (!res || !res.ok) return null;
    const rows = (await res.json().catch(() => null)) as Record<string, unknown>[] | null;
    if (!Array.isArray(rows)) return null;

    const out: CloudDailyLeaderboardRow[] = [];
    for (const row of rows) {
      const uid = typeof row.user_id === 'string' ? row.user_id.trim() : '';
      if (!uid) continue;
      out.push({
        uid,
        dayKey: typeof row.day_key === 'string' && row.day_key ? row.day_key : cleanDayKey,
        displayName:
          typeof row.display_name === 'string' && row.display_name.trim()
            ? row.display_name.trim().slice(0, 80)
            : 'Trader',
        country:
          typeof row.country === 'string' && row.country.trim()
            ? row.country.trim().slice(0, 60)
            : 'BD',
        netProfitUsd: roundUsd(toNum(row.net_profit_usd, 0)),
        tradesCount: Math.max(0, Math.floor(toNum(row.trades_count, 0))),
        winCount: Math.max(0, Math.floor(toNum(row.win_count, 0))),
        turnoverUsd: roundUsd(Math.max(0, toNum(row.turnover_usd, 0))),
      });
    }
    return out;
  } catch {
    return null;
  }
}

export async function openLiveTradeInSupabaseRest(params: {
  uid: string;
  amount: number;
  displayName?: string;
  country?: string;
  email?: string;
  seedInitialBalance?: number;
  tradeId?: string;
  pendingTrade?: ActiveTrade;
}): Promise<{
  ok: boolean;
  reason?: 'INSUFFICIENT_BALANCE' | 'RLS_BLOCKED' | 'UNAVAILABLE';
  newBalance?: number;
  currentBalance?: number;
  updatedAtMs?: number;
  alreadyOpened?: boolean;
}> {
  if (!isServerSupabaseAdminConfigured()) {
    return { ok: false, reason: 'RLS_BLOCKED' };
  }
  const cleanId = params.uid.trim();
  if (!cleanId) return { ok: false, reason: 'UNAVAILABLE' };

  const cleanEmail = normalizeEmail(params.email) ?? null;
  const requestedName = (params.displayName || '').trim().slice(0, 80) || 'Trader';
  const requestedCountry = (params.country || '').trim().slice(0, 60) || 'BD';
  const baseArgs = {
    p_user_id: cleanId,
    p_amount: roundUsd(Math.max(0.01, Number(params.amount) || 0)),
    p_display_name: requestedName,
    p_country: requestedCountry,
    p_email: cleanEmail,
    p_seed_balance: roundUsd(Math.max(0, Number(params.seedInitialBalance ?? 0) || 0)),
  };
  const cleanTradeId = params.tradeId?.trim() || params.pendingTrade?.id?.trim() || null;
  const sanitizedPending =
    params.pendingTrade && params.pendingTrade.id
      ? { ...params.pendingTrade, stakeDeducted: true }
      : null;

  try {
    const retryDelays = [0, 180, 420];
    let res: Response | null = null;
    for (let attempt = 0; attempt < retryDelays.length; attempt += 1) {
      if (retryDelays[attempt] > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
      }
      res = await supabaseRestFetch('rpc/open_live_trade_atomic', {
        method: 'POST',
        body: JSON.stringify({
          ...baseArgs,
          p_trade_id: cleanTradeId,
          p_pending_trade: sanitizedPending,
        }),
      });
      if (res && !res.ok && (res.status === 404 || res.status === 400)) {
        res = await supabaseRestFetch('rpc/open_live_trade_atomic', {
          method: 'POST',
          body: JSON.stringify({
            ...baseArgs,
            p_trade_id: cleanTradeId,
          }),
        });
      }
      if (res && !res.ok && (res.status === 404 || res.status === 400)) {
        res = await supabaseRestFetch('rpc/open_live_trade_atomic', {
          method: 'POST',
          body: JSON.stringify(baseArgs),
        });
      }
      if (res && res.ok) break;
      if (res && res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        break;
      }
    }
    if (!res || !res.ok) {
      if (res) {
        const detail = await formatSupabaseRestError(res, 'open_live_trade_atomic failed');
        const isPermissionDenied =
          (res.status === 401 || res.status === 403) &&
          (detail.includes('42501') || detail.toLowerCase().includes('permission denied'));
        if (isPermissionDenied) {
          const adminCfg = getServerSupabaseAdminConfig();
          if (adminCfg.fingerprint) {
            adminPermissionDeniedUntil.set(
              adminCfg.fingerprint,
              Date.now() + ADMIN_PERMISSION_DENIED_COOLDOWN_MS
            );
          }
          console.warn(`[supabaseRest] ${detail} (set SUPABASE_SERVICE_ROLE_KEY to your service_role or sb_secret_* key)`);
          return { ok: false, reason: 'RLS_BLOCKED' };
        }
        console.warn(`[supabaseRest] ${detail}`);
      } else {
        console.warn('[supabaseRest] open_live_trade_atomic failed: no response');
      }
      return { ok: false, reason: 'UNAVAILABLE' };
    }

    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data) return { ok: false, reason: 'UNAVAILABLE' };
    if (data.ok !== true) {
      return {
        ok: false,
        reason: data.reason === 'INSUFFICIENT_BALANCE' ? 'INSUFFICIENT_BALANCE' : 'UNAVAILABLE',
        currentBalance: roundUsd(Math.max(0, toNum(data.current_balance, 0))),
      };
    }

    const profileObj =
      data.profile && typeof data.profile === 'object'
        ? (data.profile as Record<string, unknown>)
        : null;
    const rawUpdatedAt = profileObj ? toNum(profileObj.ledger_updated_at, 0) : 0;
    const updatedAtMs = rawUpdatedAt > 0 ? Math.floor(rawUpdatedAt) : undefined;

    return {
      ok: true,
      newBalance: roundUsd(Math.max(0, toNum(data.new_balance, 0))),
      ...(updatedAtMs ? { updatedAtMs } : {}),
      ...(data.already_opened === true ? { alreadyOpened: true } : {}),
    };
  } catch {
    return { ok: false, reason: 'UNAVAILABLE' };
  }
}

export async function settleTradeAtomicInSupabaseRest(params: {
  uid: string;
  trade: ClosedTrade;
  email?: string;
  displayName?: string;
  country?: string;
  seedInitialBalance?: number;
  stakeAlreadyDeducted?: boolean;
}): Promise<{
  ok: boolean;
  alreadySettled?: boolean;
  newBalance?: number;
  pnl?: number;
}> {
  if (!isServerSupabaseAdminConfigured()) return { ok: false };
  const cleanId = params.uid.trim();
  const trade = params.trade;
  if (!cleanId || !trade.id) return { ok: false };

  try {
    const rpcBody = JSON.stringify({
      p_user_id: cleanId,
      p_trade_id: trade.id,
      p_email: normalizeEmail(params.email) ?? null,
      p_display_name: (params.displayName || '').trim().slice(0, 80) || 'Trader',
      p_country: (params.country || '').trim().slice(0, 60) || 'BD',
      p_symbol: (trade.symbol || 'EURUSD_OTC').slice(0, 24),
      p_pair: (trade.pair || 'EUR/USD (OTC)').slice(0, 40),
      p_direction: trade.direction === 'DOWN' ? 'SELL' : 'BUY',
      p_amount: roundUsd(Math.max(0.01, trade.amount)),
      p_payout_percent: Number.isFinite(trade.payoutPercent) ? trade.payoutPercent : 85,
      p_entry_price: trade.entryPrice > 0 ? trade.entryPrice : 1,
      p_exit_price: trade.closePrice > 0 ? trade.closePrice : trade.entryPrice || 1,
      p_opened_at: Math.floor(trade.openedAt || trade.settledAt - 60_000),
      p_expires_at: Math.floor(trade.expiresAt || trade.settledAt),
      p_settled_at: Math.floor(trade.settledAt || Date.now()),
      p_seed_balance: roundUsd(Math.max(0, Number(params.seedInitialBalance ?? 0) || 0)),
      p_stake_already_deducted: params.stakeAlreadyDeducted !== false,
    });
    const retryDelays = [0, 180, 420];
    let res: Response | null = null;
    for (let attempt = 0; attempt < retryDelays.length; attempt += 1) {
      if (retryDelays[attempt] > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
      }
      res = await supabaseRestFetch('rpc/settle_trade_atomic', {
        method: 'POST',
        body: rpcBody,
      });
      if (res && res.ok) break;
      if (res && res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        break;
      }
    }
    if (!res || !res.ok) return { ok: false };
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || data.ok === false) return { ok: false };
    return {
      ok: true,
      alreadySettled: data.already_settled === true,
      newBalance:
        data.new_balance !== undefined ? roundUsd(Math.max(0, toNum(data.new_balance, 0))) : undefined,
      pnl: data.pnl !== undefined ? roundUsd(toNum(data.pnl, 0)) : undefined,
    };
  } catch {
    return { ok: false };
  }
}

export async function fetchSingleProfileFromSupabaseRest(
  userId?: string | null,
  email?: string | null
): Promise<Record<string, unknown> | null> {
  if (!isServerSupabaseConfigured()) return null;
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  const cleanEmail = normalizeEmail(email);
  const canonEmail = cleanEmail ? canonicalizeEmail(cleanEmail) : '';
  if (!cleanId && !cleanEmail) return null;

  try {
    const queries: Promise<Response | null>[] = [];
    if (cleanId) {
      queries.push(
        supabaseProfileGetWithFallback(
          (cols) => `profiles?id=eq.${encodeURIComponent(cleanId)}&select=${cols}&limit=5`,
          true
        )
      );
    }
    if (cleanEmail) {
      const candidates = Array.from(new Set([cleanEmail, canonEmail].filter(Boolean)));
      queries.push(
        supabaseProfileGetWithFallback(
          (cols) =>
            `profiles?email=in.(${encodeURIComponent(encodeInFilter(candidates))})&select=${cols}&limit=10`,
          true
        )
      );
    }
    const responses = await Promise.all(queries);
    const byId = new Map<string, Record<string, unknown>>();
    for (const res of responses) {
      if (!res || !res.ok) continue;
      const rows = (await res.json().catch(() => null)) as Record<string, unknown>[] | null;
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        const id = typeof row.id === 'string' ? row.id.trim() : '';
        if (id) byId.set(id, row);
      }
    }
    if (canonEmail && canonEmail.endsWith('@gmail.com') && byId.size <= (cleanId ? 1 : 0)) {
      const gmailRes = await supabaseRestFetch(
        'profiles?email=ilike.*%40gmail.com&select=id,email&limit=500'
      );
      if (gmailRes && gmailRes.ok) {
        const rows = (await gmailRes.json().catch(() => null)) as Record<string, unknown>[] | null;
        if (Array.isArray(rows)) {
          const extraIds: string[] = [];
          for (const row of rows) {
            const rowEmail = normalizeEmail(row.email as string | undefined);
            const id = typeof row.id === 'string' ? row.id.trim() : '';
            if (id && !byId.has(id) && rowEmail && canonicalizeEmail(rowEmail) === canonEmail) {
              extraIds.push(id);
            }
          }
          if (extraIds.length > 0) {
            const extraRes = await supabaseProfileGetWithFallback(
              (cols) =>
                `profiles?id=in.(${encodeURIComponent(encodeInFilter(extraIds))})&select=${cols}&limit=10`,
              true
            );
            if (extraRes && extraRes.ok) {
              const extraRows = (await extraRes.json().catch(() => null)) as Record<string, unknown>[] | null;
              if (Array.isArray(extraRows)) {
                for (const er of extraRows) {
                  const id = typeof er.id === 'string' ? er.id.trim() : '';
                  if (id) byId.set(id, er);
                }
              }
            }
          }
        }
      }
    } else if (cleanEmail && byId.size === 0) {
      const ilikeEmail = cleanEmail.replace(/[%_\\]/g, '\\$&');
      const ciRes = await supabaseProfileGetWithFallback(
        (cols) => `profiles?email=ilike.${encodeURIComponent(ilikeEmail)}&select=${cols}&limit=5`,
        true
      );
      if (ciRes && ciRes.ok) {
        const rows = (await ciRes.json().catch(() => null)) as Record<string, unknown>[] | null;
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const id = typeof row.id === 'string' ? row.id.trim() : '';
            if (id) byId.set(id, row);
          }
        }
      }
    }
    const allRows = Array.from(byId.values());
    return pickAuthoritativeProfileRowRest(allRows);
  } catch {
    return null;
  }
}

export async function updateTraderKycDetailedInSupabaseRest(params: {
  userId?: string | null;
  email?: string | null;
  kycStatus: KycStatus;
  kycSubmission?: KycSubmissionSummary | null;
  frontDataUrl?: string | null;
  backDataUrl?: string | null;
  deviceName?: string | null;
  ipAddress?: string | null;
}): Promise<{ ok: boolean; reason: string }> {
  if (!isServerSupabaseConfigured()) return { ok: false, reason: 'NOT_CONFIGURED' };
  const cleanId = typeof params.userId === 'string' ? params.userId.trim() : '';
  const cleanEmail = normalizeEmail(params.email);
  const canonEmail = cleanEmail ? canonicalizeEmail(cleanEmail) : '';
  if (!cleanId && !cleanEmail) return { ok: false, reason: 'INVALID_TARGET' };

  try {
    const rowIds = new Set<string>();
    let preservedMeta: Record<string, unknown> = {};
    const mergePrevMeta = (rawSub: unknown) => {
      if (!rawSub || typeof rawSub !== 'object') return;
      const kept = preserveInternalKycKeys(rawSub as Record<string, unknown>);
      for (const [k, v] of Object.entries(kept)) {
        if (!preservedMeta[k]) preservedMeta[k] = v;
      }
    };
    const queries: Promise<Response | null>[] = [];
    if (cleanId) {
      queries.push(
        supabaseRestFetch(
          `profiles?id=eq.${encodeURIComponent(cleanId)}&select=id,email,kyc_submission&limit=5`,
          {},
          REST_KYC_TIMEOUT_MS
        )
      );
    }
    if (cleanEmail) {
      const candidates = Array.from(new Set([cleanEmail, canonEmail].filter(Boolean)));
      queries.push(
        supabaseRestFetch(
          `profiles?email=in.(${encodeURIComponent(encodeInFilter(candidates))})&select=id,email,kyc_submission&limit=10`,
          {},
          REST_KYC_TIMEOUT_MS
        )
      );
    }
    const responses = await Promise.all(queries);
    for (const res of responses) {
      if (!res || !res.ok) continue;
      const rows = (await res.json().catch(() => null)) as Record<string, unknown>[] | null;
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        const id = typeof row.id === 'string' ? row.id.trim() : '';
        if (id) rowIds.add(id);
        mergePrevMeta(row.kyc_submission);
      }
    }
    // Lightweight Gmail canonical scan: only fetch id,email (never bulk kyc_submission!)
    if (rowIds.size === 0 && canonEmail && canonEmail.endsWith('@gmail.com')) {
      const gmailRes = await supabaseRestFetch(
        'profiles?email=ilike.*%40gmail.com&select=id,email&limit=500',
        {},
        REST_KYC_TIMEOUT_MS
      );
      if (gmailRes && gmailRes.ok) {
        const rows = (await gmailRes.json().catch(() => null)) as Record<string, unknown>[] | null;
        if (Array.isArray(rows)) {
          const matchedExtraIds: string[] = [];
          for (const row of rows) {
            const rowEmail = normalizeEmail(row.email as string | undefined);
            const id = typeof row.id === 'string' ? row.id.trim() : '';
            if (id && rowEmail && canonicalizeEmail(rowEmail) === canonEmail) {
              rowIds.add(id);
              matchedExtraIds.push(id);
            }
          }
          if (matchedExtraIds.length > 0) {
            const extraRes = await supabaseRestFetch(
              `profiles?id=in.(${encodeURIComponent(encodeInFilter(matchedExtraIds))})&select=id,email,kyc_submission&limit=10`,
              {},
              REST_KYC_TIMEOUT_MS
            );
            if (extraRes && extraRes.ok) {
              const extraRows = (await extraRes.json().catch(() => null)) as Record<string, unknown>[] | null;
              if (Array.isArray(extraRows)) {
                for (const er of extraRows) mergePrevMeta(er.kyc_submission);
              }
            }
          }
        }
      }
    }
    if (cleanId && rowIds.size === 0) {
      rowIds.add(cleanId);
    }

    const idsToUpdate = Array.from(rowIds);
    if (idsToUpdate.length === 0) return { ok: false, reason: 'NO_PROFILE_ROW' };

    const patchBody: Record<string, unknown> = {
      kyc_status: params.kycStatus,
      updated_at: new Date().toISOString(),
    };
    const nextMeta: Record<string, unknown> = { ...preservedMeta };
    if (typeof params.deviceName === 'string' && params.deviceName.trim()) {
      nextMeta._deviceName = params.deviceName.trim().slice(0, 80);
    }
    if (typeof params.ipAddress === 'string' && params.ipAddress.trim()) {
      nextMeta._ipAddress = params.ipAddress.trim().slice(0, 45);
    }
    const frontProvided = typeof params.frontDataUrl === 'string' && params.frontDataUrl.trim().length > 0;
    const backProvided = typeof params.backDataUrl === 'string' && params.backDataUrl.trim().length > 0;
    const frontNorm = normalizeKycImageDataUrl(params.frontDataUrl);
    const backNorm = normalizeKycImageDataUrl(params.backDataUrl);
    if (frontProvided && !frontNorm.dataUrl) {
      return {
        ok: false,
        reason: frontNorm.reason === 'TOO_LARGE' ? 'PHOTO_TOO_LARGE' : 'PHOTO_INVALID_FORMAT',
      };
    }
    if (backProvided && !backNorm.dataUrl) {
      return {
        ok: false,
        reason: backNorm.reason === 'TOO_LARGE' ? 'PHOTO_TOO_LARGE' : 'PHOTO_INVALID_FORMAT',
      };
    }
    if (frontNorm.dataUrl) nextMeta._frontDataUrl = frontNorm.dataUrl;
    if (backNorm.dataUrl) nextMeta._backDataUrl = backNorm.dataUrl;

    if (params.kycSubmission !== undefined && params.kycSubmission !== null) {
      patchBody.kyc_submission = {
        ...params.kycSubmission,
        ...nextMeta,
      };
    } else if (frontNorm.dataUrl || backNorm.dataUrl) {
      patchBody.kyc_submission = {
        ...nextMeta,
      };
    }

    let lastStatus = 0;
    const tryPatch = async (path: string, body: Record<string, unknown>): Promise<boolean> => {
      const res = await supabaseRestFetch(
        path,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(body),
        },
        REST_KYC_TIMEOUT_MS
      );
      if (!res) return false;
      if (!res.ok) {
        lastStatus = res.status;
        return false;
      }
      const updated = (await res.json().catch(() => null)) as Record<string, unknown>[] | null;
      return Array.isArray(updated) && updated.length > 0;
    };

    const patchUrl = `profiles?id=in.(${encodeURIComponent(encodeInFilter(idsToUpdate))})&select=id`;
    if (await tryPatch(patchUrl, patchBody)) {
      return { ok: true, reason: 'OK' };
    }

    // Fallback 1: retry per-row if multi-row IN patch timed out or returned 0 rows
    let anyRowSaved = false;
    for (const id of idsToUpdate) {
      if (await tryPatch(`profiles?id=eq.${encodeURIComponent(id)}&select=id`, patchBody)) {
        anyRowSaved = true;
      }
    }
    if (anyRowSaved) return { ok: true, reason: 'OK' };

    // Fallback 2: if profile row didn't exist in Supabase yet, create it and patch once
    if (cleanId && cleanEmail) {
      const created = await ensureUserProfileInSupabaseRest({
        uid: cleanId,
        email: cleanEmail,
        deviceName: params.deviceName || undefined,
        ipAddress: params.ipAddress || undefined,
        skipInitialSelect: true,
      }).catch(() => null);
      if (created && typeof created.id === 'string' && created.id.trim()) {
        if (await tryPatch(`profiles?id=eq.${encodeURIComponent(created.id.trim())}&select=id`, patchBody)) {
          return { ok: true, reason: 'OK' };
        }
      }
    }

    return {
      ok: false,
      reason: lastStatus > 0 ? `HTTP_${lastStatus}` : 'NO_ROWS_UPDATED',
    };
  } catch {
    return { ok: false, reason: 'EXCEPTION' };
  }
}

export async function updateTraderKycInSupabaseRest(params: {
  userId?: string | null;
  email?: string | null;
  kycStatus: KycStatus;
  kycSubmission?: KycSubmissionSummary | null;
  frontDataUrl?: string | null;
  backDataUrl?: string | null;
  deviceName?: string | null;
  ipAddress?: string | null;
}): Promise<boolean> {
  const res = await updateTraderKycDetailedInSupabaseRest(params);
  return res.ok;
}

function paymentMethodRestRowToConfig(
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

async function syncPaymentScannersInPlatformSettingsRest(
  updates: Array<{ id: string; hasCustomScanner: boolean; scannerDataUrl?: string; scannerUpdatedAt?: number }>
): Promise<void> {
  if (!isServerSupabaseConfigured() || updates.length === 0) return;
  try {
    const checkRes = await supabaseRestFetch('platform_settings?id=eq.default&select=id,otp_settings');
    const existingRows =
      checkRes && checkRes.ok
        ? ((await checkRes.json().catch(() => null)) as Array<Record<string, unknown>> | null)
        : null;
    const existingRow = Array.isArray(existingRows) && existingRows.length > 0 ? existingRows[0] : null;
    const prevOtp =
      existingRow && existingRow.otp_settings && typeof existingRow.otp_settings === 'object'
        ? { ...(existingRow.otp_settings as Record<string, unknown>) }
        : {};
    const prevScanners =
      prevOtp._paymentScanners && typeof prevOtp._paymentScanners === 'object'
        ? { ...(prevOtp._paymentScanners as Record<string, unknown>) }
        : {};

    let changed = false;
    for (const u of updates) {
      if (u.hasCustomScanner && u.scannerDataUrl) {
        const prevEntry = prevScanners[u.id] as { dataUrl?: string } | undefined;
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
    if (existingRow) {
      await supabaseRestFetch('platform_settings?id=eq.default', {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ otp_settings: nextOtp, updated_at: nowIso }),
      });
    } else {
      await supabaseRestFetch('platform_settings?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ id: 'default', otp_settings: nextOtp, updated_at: nowIso }),
      });
    }
  } catch {
    // Non-fatal fallback mirror
  }
}

export async function fetchPaymentMethodsFromSupabaseRest(): Promise<
  Array<PaymentMethodConfig & { sortOrder?: number }> | null
> {
  if (!isServerSupabaseConfigured()) return null;
  try {
    const res = await supabaseRestFetch(`payment_methods?select=${PAYMENT_METHOD_COLUMNS}&order=sort_order.asc&limit=100`);
    if (!res || !res.ok) return null;
    const rows = (await res.json().catch(() => null)) as Array<Record<string, unknown>> | null;
    if (!Array.isArray(rows)) return null;
    const out: Array<PaymentMethodConfig & { sortOrder?: number }> = [];
    for (const r of rows) {
      const parsed = paymentMethodRestRowToConfig(r);
      if (parsed) out.push(parsed);
    }

    if (out.some((m) => m.hasCustomScanner && !m.scannerDataUrl)) {
      const settingsRes = await supabaseRestFetch('platform_settings?id=eq.default&select=otp_settings');
      if (settingsRes && settingsRes.ok) {
        const sRows = (await settingsRes.json().catch(() => null)) as Array<Record<string, unknown>> | null;
        const scanners =
          Array.isArray(sRows) &&
          sRows[0]?.otp_settings &&
          typeof sRows[0].otp_settings === 'object'
            ? (sRows[0].otp_settings as Record<string, unknown>)._paymentScanners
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
      }
    }

    return out;
  } catch {
    return null;
  }
}

function buildRestPaymentMethodRow(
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

export async function savePaymentMethodToSupabaseRest(
  method: PaymentMethodConfig,
  sortOrder = 0
): Promise<boolean> {
  if (!isServerSupabaseConfigured()) return false;
  try {
    let res = await supabaseRestFetch('payment_methods?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(buildRestPaymentMethodRow(method, sortOrder, true)),
    });
    if (res && !res.ok && res.status === 400) {
      res = await supabaseRestFetch('payment_methods?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(buildRestPaymentMethodRow(method, sortOrder, false)),
      });
    }
    if (method.hasCustomScanner || method.scannerUpdatedAt) {
      await syncPaymentScannersInPlatformSettingsRest([
        {
          id: method.id,
          hasCustomScanner: Boolean(method.hasCustomScanner),
          scannerDataUrl: method.scannerDataUrl,
          scannerUpdatedAt: method.scannerUpdatedAt,
        },
      ]);
    }
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

export async function syncAllPaymentMethodsToSupabaseRest(
  methods: PaymentMethodConfig[]
): Promise<boolean> {
  if (!isServerSupabaseConfigured() || methods.length === 0) return false;
  try {
    let res = await supabaseRestFetch('payment_methods?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(methods.map((m, idx) => buildRestPaymentMethodRow(m, idx, true))),
    });
    if (res && !res.ok && res.status === 400) {
      res = await supabaseRestFetch('payment_methods?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(methods.map((m, idx) => buildRestPaymentMethodRow(m, idx, false))),
      });
    }
    await syncPaymentScannersInPlatformSettingsRest(
      methods.map((m) => ({
        id: m.id,
        hasCustomScanner: Boolean(m.hasCustomScanner),
        scannerDataUrl: m.scannerDataUrl,
        scannerUpdatedAt: m.scannerUpdatedAt,
      }))
    );
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

export async function deletePaymentMethodFromSupabaseRest(methodId: string): Promise<boolean> {
  if (!isServerSupabaseConfigured() || !methodId) return false;
  try {
    const res = await supabaseRestFetch(`payment_methods?id=eq.${encodeURIComponent(methodId)}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
    await syncPaymentScannersInPlatformSettingsRest([
      { id: methodId, hasCustomScanner: false },
    ]);
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

export async function fetchActivePendingTradesFromSupabaseRest(
  nowMs: number = Date.now()
): Promise<ActiveTrade[] | null> {
  if (!isServerSupabaseConfigured()) return null;
  try {
    const res = await supabaseRestFetch(
      'profiles?select=id,pending_live_trades&pending_live_trades=not.is.null&limit=50'
    );
    if (!res || !res.ok) return null;
    const rows = (await res.json().catch(() => null)) as Array<Record<string, unknown>> | null;
    if (!Array.isArray(rows)) return null;

    const byId = new Map<string, ActiveTrade>();
    for (const row of rows) {
      let decoded: ActiveTrade[] = [];
      if (Array.isArray(row.pending_live_trades)) {
        decoded = decodePendingTradesJson(JSON.stringify(row.pending_live_trades));
      } else if (typeof row.pending_live_trades === 'string') {
        decoded = decodePendingTradesJson(row.pending_live_trades);
      }
      for (const trade of decoded) {
        if (trade.expiresAt > nowMs) {
          byId.set(trade.id, trade);
        }
      }
    }
    return Array.from(byId.values());
  } catch {
    return null;
  }
}

export async function auditUserBalanceInSupabaseRest(params: {
  uid?: string;
  email?: string;
}): Promise<{ ok: boolean; audit?: Record<string, unknown>; error?: string }> {
  if (!isServerSupabaseAdminConfigured()) {
    return {
      ok: false,
      error: 'Server Supabase service_role / secret key required for balance audit.',
    };
  }
  const cleanId = (params.uid ?? '').trim();
  const cleanEmail = normalizeEmail(params.email) ?? null;
  if (!cleanId && !cleanEmail) {
    return { ok: false, error: 'Provide a userId or email to audit.' };
  }
  try {
    const res = await supabaseRestFetch('rpc/reconcile_user_balance_audit', {
      method: 'POST',
      body: JSON.stringify({
        p_user_id: cleanId || null,
        p_email: cleanEmail,
      }),
    });
    if (!res || !res.ok) {
      return {
        ok: false,
        error: await formatSupabaseRestError(res, 'Balance audit RPC not available yet — run latest supabase/setup.sql'),
      };
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || data.ok !== true) {
      return {
        ok: false,
        error: (data && typeof data.error === 'string' && data.error) || 'Balance audit failed',
      };
    }
    return { ok: true, audit: data };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 180) : 'Balance audit failed',
    };
  }
}

export async function cleanupStalePendingTradesInSupabaseRest(
  uid?: string
): Promise<{ ok: boolean; profilesCleaned?: number; openedTradesMarkedSettled?: number; error?: string }> {
  if (!isServerSupabaseAdminConfigured()) {
    return {
      ok: false,
      error: 'Server Supabase service_role / secret key required for stale pending cleanup.',
    };
  }
  const cleanId = (uid ?? '').trim() || null;
  try {
    const res = await supabaseRestFetch('rpc/cleanup_stale_pending_trades', {
      method: 'POST',
      body: JSON.stringify({ p_user_id: cleanId }),
    });
    if (!res || !res.ok) {
      return {
        ok: false,
        error: await formatSupabaseRestError(res, 'Cleanup RPC not available yet — run latest supabase/setup.sql'),
      };
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || data.ok !== true) {
      return { ok: false, error: 'Stale pending trade cleanup failed' };
    }
    return {
      ok: true,
      profilesCleaned: toNum(data.profiles_cleaned, 0),
      openedTradesMarkedSettled: toNum(data.opened_trades_marked_settled, 0),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 180) : 'Cleanup failed',
    };
  }
}

