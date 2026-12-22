import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  canonicalizeEmail,
  isValidIdDocumentType,
  type IdDocumentType,
} from '../shared/auth.ts';
import {
  cloudAffiliateProgramConfigDocToItem,
  cloudBonusCodeDocToItem,
  cloudLeaderboardDailyDocToItem,
  cloudMethodDocToConfig,
  cloudNotificationDocToItem,
  cloudUserAccountDocToItem,
  cloudUserClosedTradeDocToItem,
  cloudUserDepositDocToItem,
  cloudUserTransactionDocToItem,
  cloudUserWithdrawalDocToItem,
  cloudWalletRequestDocToItem,
  encodePendingTradesJson,
  getUtcDayKey,
  sanitizeAdminUserBackupForCloud,
  sanitizeLeaderboardDailyForCloud,
  sanitizeUserAccountForCloud,
  sanitizeUserClosedTradeForCloud,
  sanitizeUserDepositForCloud,
  sanitizeUserTransactionForCloud,
  sanitizeUserWithdrawalForCloud,
  sanitizeWalletRequestBackupForCloud,
  type AdminUserBackupInput,
  type AdminWalletRequestBackupInput,
  type CloudRestoredLeaderboardDailyEntry,
  type CloudRestoredUserAccount,
  type CloudRestoredWalletRequest,
} from '../shared/firestorePayload.ts';
import type { CloudTraderImportItem } from './authStore.ts';
import {
  quotexTradeDocToClosedTrade,
  roundUsd,
  type QuotexTradeDirection,
  type QuotexTradeDoc,
  type QuotexTradeResult,
  type QuotexUserDoc,
} from '../shared/quotexPersistence.ts';
import type {
  AccountMode,
  ActiveTrade,
  AdminBroadcastNotification,
  BonusPromoCode,
  ClosedTrade,
  CryptoDepositRequest,
  CryptoWithdrawalRequest,
  PaymentMethodConfig,
  WalletTransaction,
} from '../shared/trading.ts';
import { getLeaderboardWindowBounds } from '../shared/leaderboard.ts';
import type { AffiliateProgramSettings } from '../shared/affiliate.ts';
import { resolveFirebaseConfigPath } from './dataDir.ts';

interface FirebaseClientConfig {
  projectId: string;
  firestoreDatabaseId: string;
  apiKey: string;
}

interface FirestoreRestValue {
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  timestampValue?: string;
  stringValue?: string;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

export interface CloudKycLookupResult {
  kycStatus: 'VERIFIED' | 'UNVERIFIED';
  documentType?: IdDocumentType;
  maskedDocumentNumber?: string;
  issuingCountry?: string;
  verifiedAt?: number;
}

const REQUEST_TIMEOUT_MS = 5000;

function readFirebaseClientConfig(): FirebaseClientConfig | null {
  try {
    const configPath = resolveFirebaseConfigPath();
    if (!fs.existsSync(configPath)) return null;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<FirebaseClientConfig>;
    if (!raw.projectId || !raw.apiKey) return null;
    return {
      projectId: raw.projectId.trim(),
      firestoreDatabaseId: (raw.firestoreDatabaseId || '(default)').trim(),
      apiKey: raw.apiKey.trim(),
    };
  } catch {
    return null;
  }
}

export function sha256CanonicalEmailServer(email: string): string {
  const canonical = canonicalizeEmail(email);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function decodeFirestoreValue(val: FirestoreRestValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if (typeof val.booleanValue === 'boolean') return val.booleanValue;
  if (typeof val.stringValue === 'string') return val.stringValue;
  if (typeof val.integerValue === 'string') {
    const parsed = Number(val.integerValue);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof val.doubleValue === 'number') return val.doubleValue;
  if (typeof val.timestampValue === 'string') {
    const ms = Date.parse(val.timestampValue);
    return Number.isFinite(ms) ? ms : val.timestampValue;
  }
  if (val.arrayValue && typeof val.arrayValue === 'object') {
    return (val.arrayValue.values ?? []).map((item) => decodeFirestoreValue(item));
  }
  if (val.mapValue && typeof val.mapValue === 'object') {
    return decodeFirestoreFields(val.mapValue.fields);
  }
  return undefined;
}

export function decodeFirestoreFields(
  fields: Record<string, FirestoreRestValue> | undefined
): Record<string, unknown> {
  if (!fields || typeof fields !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(fields)) {
    const decoded = decodeFirestoreValue(val);
    if (decoded !== undefined) {
      out[key] = decoded;
    }
  }
  return out;
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<{ status: number; json: unknown } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json', ...headers },
    });
    if (res.status === 404) {
      return { status: 404, json: null };
    }
    if (!res.ok) {
      return { status: res.status, json: null };
    }
    const json = (await res.json()) as unknown;
    return { status: res.status, json };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function postJsonWithTimeout(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<{ status: number; json: unknown } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      return { status: res.status, json: null };
    }
    const json = (await res.json()) as unknown;
    return { status: res.status, json };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function buildDocBaseUrl(cfg: FirebaseClientConfig): string {
  const proj = encodeURIComponent(cfg.projectId);
  const dbId = encodeURIComponent(cfg.firestoreDatabaseId);
  return `https://firestore.googleapis.com/v1/projects/${proj}/databases/${dbId}/documents`;
}

export async function fetchCloudPaymentMethodsRest(): Promise<
  Array<PaymentMethodConfig & { sortOrder?: number }> | null
> {
  const cfg = readFirebaseClientConfig();
  if (!cfg) return null;

  const base = buildDocBaseUrl(cfg);
  const url = `${base}/paymentMethods?pageSize=100&key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetchJsonWithTimeout(url);
  if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
    return null;
  }

  const body = res.json as { documents?: FirestoreRestDocument[] };
  const docs = Array.isArray(body.documents) ? body.documents : [];
  const methods: Array<PaymentMethodConfig & { sortOrder?: number }> = [];

  for (const docItem of docs) {
    if (!docItem.fields) continue;
    const decoded = decodeFirestoreFields(docItem.fields);
    if (decoded.isPublicCatalog !== true) continue;
    const converted = cloudMethodDocToConfig(decoded);
    if (converted) {
      methods.push(converted);
    }
  }

  methods.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
  return methods;
}

export async function fetchCloudPlatformSettingsRest(): Promise<{
  payouts?: Record<string, unknown>;
  otcControls?: Record<string, unknown>;
  settingsUpdatedAt?: number;
} | null> {
  const cfg = readFirebaseClientConfig();
  if (!cfg) return null;

  const base = buildDocBaseUrl(cfg);
  const url = `${base}/platformConfig/settings?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetchJsonWithTimeout(url);
  if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
    return null;
  }

  const docItem = res.json as FirestoreRestDocument;
  if (!docItem.fields) return null;
  const decoded = decodeFirestoreFields(docItem.fields);
  if (decoded.isPublicCatalog !== true) return null;

  return {
    payouts:
      decoded.payouts && typeof decoded.payouts === 'object'
        ? (decoded.payouts as Record<string, unknown>)
        : undefined,
    otcControls:
      decoded.otcControls && typeof decoded.otcControls === 'object'
        ? (decoded.otcControls as Record<string, unknown>)
        : undefined,
    settingsUpdatedAt:
      typeof decoded.settingsUpdatedAt === 'number' && Number.isFinite(decoded.settingsUpdatedAt)
        ? decoded.settingsUpdatedAt
        : undefined,
  };
}

export async function lookupCloudKycRegistryRest(
  email: string
): Promise<CloudKycLookupResult | null> {
  const cfg = readFirebaseClientConfig();
  if (!cfg || !email.trim()) return null;

  const emailHash = sha256CanonicalEmailServer(email);
  const base = buildDocBaseUrl(cfg);
  const url = `${base}/kycRegistry/${emailHash}?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetchJsonWithTimeout(url);
  if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
    return null;
  }

  const docItem = res.json as FirestoreRestDocument;
  if (!docItem.fields) return null;
  const decoded = decodeFirestoreFields(docItem.fields);
  if (decoded.isVerifiedRegistry !== true) return null;

  const status = decoded.kycStatus === 'VERIFIED' ? 'VERIFIED' : 'UNVERIFIED';
  return {
    kycStatus: status,
    documentType: isValidIdDocumentType(decoded.documentType) ? decoded.documentType : undefined,
    maskedDocumentNumber:
      typeof decoded.maskedDocumentNumber === 'string'
        ? decoded.maskedDocumentNumber
        : undefined,
    issuingCountry:
      typeof decoded.issuingCountry === 'string' ? decoded.issuingCountry : undefined,
    verifiedAt: typeof decoded.verifiedAt === 'number' ? decoded.verifiedAt : undefined,
  };
}

export async function fetchCloudNotificationsRest(): Promise<AdminBroadcastNotification[] | null> {
  const cfg = readFirebaseClientConfig();
  if (!cfg) return null;

  const base = buildDocBaseUrl(cfg);
  const url = `${base}/adminNotifications?pageSize=50&key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetchJsonWithTimeout(url);
  if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
    return null;
  }

  const body = res.json as { documents?: FirestoreRestDocument[] };
  const docs = Array.isArray(body.documents) ? body.documents : [];
  const items: AdminBroadcastNotification[] = [];

  for (const docItem of docs) {
    if (!docItem.fields) continue;
    const decoded = decodeFirestoreFields(docItem.fields);
    if (decoded.isPublicNotification !== true) continue;
    const item = cloudNotificationDocToItem(decoded);
    if (item) {
      items.push(item);
    }
  }

  items.sort((a, b) => b.createdAt - a.createdAt);
  return items.slice(0, 50);
}

export async function fetchCloudBonusCodesRest(): Promise<BonusPromoCode[] | null> {
  const cfg = readFirebaseClientConfig();
  if (!cfg) return null;

  const base = buildDocBaseUrl(cfg);
  const url = `${base}/bonusCodes?pageSize=100&key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetchJsonWithTimeout(url);
  if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
    return null;
  }

  const body = res.json as { documents?: FirestoreRestDocument[] };
  const docs = Array.isArray(body.documents) ? body.documents : [];
  const items: BonusPromoCode[] = [];

  for (const docItem of docs) {
    if (!docItem.fields) continue;
    const decoded = decodeFirestoreFields(docItem.fields);
    if (decoded.isPublicPromo !== true) continue;
    const item = cloudBonusCodeDocToItem(decoded);
    if (item) {
      items.push(item);
    }
  }

  items.sort((a, b) => b.createdAt - a.createdAt);
  return items.slice(0, 100);
}

export async function fetchCloudAffiliateProgramConfigRest(): Promise<AffiliateProgramSettings | null> {
  const cfg = readFirebaseClientConfig();
  if (!cfg) return null;

  const base = buildDocBaseUrl(cfg);
  const url = `${base}/affiliateProgramConfig/settings?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetchJsonWithTimeout(url);
  if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
    return null;
  }

  const docItem = res.json as FirestoreRestDocument;
  if (!docItem.fields) return null;
  const decoded = decodeFirestoreFields(docItem.fields);
  if (decoded.isPublicCatalog !== true) return null;

  return cloudAffiliateProgramConfigDocToItem(decoded);
}

export async function fetchCloudUserAccountWithIdTokenRest(
  firebaseUid: string,
  idToken: string
): Promise<CloudRestoredUserAccount | null> {
  const cfg = readFirebaseClientConfig();
  const cleanUid = firebaseUid.trim();
  const cleanToken = idToken.trim();
  if (!cfg || !cleanUid || !cleanToken) return null;

  const base = buildDocBaseUrl(cfg);
  const url = `${base}/userAccounts/${encodeURIComponent(cleanUid)}?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetchJsonWithTimeout(url, {
    Authorization: `Bearer ${cleanToken}`,
  });
  if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
    return null;
  }

  const docItem = res.json as FirestoreRestDocument;
  if (!docItem.fields) return null;
  const decoded = decodeFirestoreFields(docItem.fields);
  if (decoded.isUserAccount !== true) return null;

  return cloudUserAccountDocToItem(decoded);
}

export async function fetchQuotexUserWithIdTokenRest(
  firebaseUid: string,
  idToken: string
): Promise<QuotexUserDoc | null> {
  const cfg = readFirebaseClientConfig();
  const cleanUid = firebaseUid.trim();
  const cleanToken = idToken.trim();
  if (!cfg || !cleanUid || !cleanToken) return null;

  const base = buildDocBaseUrl(cfg);
  const url = `${base}/users/${encodeURIComponent(cleanUid)}?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetchJsonWithTimeout(url, {
    Authorization: `Bearer ${cleanToken}`,
  });
  if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
    return null;
  }

  const docItem = res.json as FirestoreRestDocument;
  if (!docItem.fields) return null;
  const decoded = decodeFirestoreFields(docItem.fields);
  const balance =
    typeof decoded.balance === 'number' && Number.isFinite(decoded.balance)
      ? roundUsd(Math.max(0, decoded.balance))
      : 0;
  const totalProfit =
    typeof decoded.totalProfit === 'number' && Number.isFinite(decoded.totalProfit)
      ? roundUsd(decoded.totalProfit)
      : 0;
  const totalTurnover =
    typeof decoded.totalTurnover === 'number' && Number.isFinite(decoded.totalTurnover)
      ? roundUsd(Math.max(0, decoded.totalTurnover))
      : 0;
  const wins =
    typeof decoded.wins === 'number' && Number.isFinite(decoded.wins)
      ? Math.max(0, Math.floor(decoded.wins))
      : 0;
  const losses =
    typeof decoded.losses === 'number' && Number.isFinite(decoded.losses)
      ? Math.max(0, Math.floor(decoded.losses))
      : 0;

  return {
    uid: typeof decoded.uid === 'string' && decoded.uid.trim() ? decoded.uid.trim() : cleanUid,
    ...(typeof decoded.email === 'string' && decoded.email.trim()
      ? { email: decoded.email.trim().toLowerCase().slice(0, 160) }
      : {}),
    ...(decoded.emailVerified === true ? { emailVerified: true } : {}),
    displayName:
      typeof decoded.displayName === 'string' && decoded.displayName.trim()
        ? decoded.displayName.trim().slice(0, 80)
        : 'Trader',
    country:
      typeof decoded.country === 'string' && decoded.country.trim()
        ? decoded.country.trim().slice(0, 60)
        : 'BD',
    balance,
    totalProfit,
    totalTurnover,
    wins,
    losses,
    isPublicLeaderboard: true,
    createdAtMs: typeof decoded.createdAt === 'number' ? decoded.createdAt : undefined,
    updatedAtMs: typeof decoded.updatedAt === 'number' ? decoded.updatedAt : undefined,
  };
}

export async function fetchQuotexTradesWithIdTokenRest(
  firebaseUid: string,
  idToken: string
): Promise<ClosedTrade[]> {
  const cfg = readFirebaseClientConfig();
  const cleanUid = firebaseUid.trim();
  const cleanToken = idToken.trim();
  if (!cfg || !cleanUid || !cleanToken) return [];

  const base = buildDocBaseUrl(cfg);
  const userPath = `${base}/users/${encodeURIComponent(cleanUid)}`;
  const tradeRes = await fetchLatestSubcollectionDocsWithIdTokenRest(
    userPath,
    'trades',
    'createdAt',
    150,
    cfg.apiKey,
    { Authorization: `Bearer ${cleanToken}` },
    2
  );
  if (tradeRes.status !== 200 || tradeRes.docs.length === 0) return [];

  const closed: ClosedTrade[] = [];
  for (const d of tradeRes.docs) {
    if (!d.fields) continue;
    const raw = decodeFirestoreFields(d.fields);
    const amount =
      typeof raw.amount === 'number' && Number.isFinite(raw.amount) ? roundUsd(raw.amount) : 0;
    const entryPrice =
      typeof raw.entryPrice === 'number' && Number.isFinite(raw.entryPrice) ? raw.entryPrice : 0;
    const exitPrice =
      typeof raw.exitPrice === 'number' && Number.isFinite(raw.exitPrice) ? raw.exitPrice : 0;
    if (amount <= 0 || entryPrice <= 0 || exitPrice <= 0) continue;

    const docNameParts = typeof d.name === 'string' ? d.name.split('/') : [];
    const fallbackId = docNameParts[docNameParts.length - 1] || '';
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : fallbackId;
    if (!id) continue;

    const direction: QuotexTradeDirection = raw.direction === 'SELL' ? 'SELL' : 'BUY';
    const result: QuotexTradeResult =
      raw.result === 'WIN' ? 'WIN' : raw.result === 'LOSS' ? 'LOSS' : 'DRAW';
    const settledAt =
      typeof raw.settledAt === 'number' && Number.isFinite(raw.settledAt)
        ? Math.floor(raw.settledAt)
        : undefined;
    const createdAtMs =
      typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
        ? Math.floor(raw.createdAt)
        : settledAt ?? Date.now();

    const tradeDoc: QuotexTradeDoc = {
      id,
      uid: cleanUid,
      ...(typeof raw.symbol === 'string' && raw.symbol.trim() ? { symbol: raw.symbol.trim() } : {}),
      pair: typeof raw.pair === 'string' && raw.pair.trim() ? raw.pair.trim() : 'EUR/USD (OTC)',
      direction,
      amount,
      payoutPercent:
        typeof raw.payoutPercent === 'number' && Number.isFinite(raw.payoutPercent)
          ? raw.payoutPercent
          : 85,
      entryPrice,
      exitPrice,
      result,
      pnl: typeof raw.pnl === 'number' && Number.isFinite(raw.pnl) ? roundUsd(raw.pnl) : 0,
      balanceAfter:
        typeof raw.balanceAfter === 'number' && Number.isFinite(raw.balanceAfter)
          ? roundUsd(Math.max(0, raw.balanceAfter))
          : 0,
      ...(typeof raw.openedAt === 'number' && Number.isFinite(raw.openedAt)
        ? { openedAt: Math.floor(raw.openedAt) }
        : {}),
      ...(typeof raw.expiresAt === 'number' && Number.isFinite(raw.expiresAt)
        ? { expiresAt: Math.floor(raw.expiresAt) }
        : {}),
      ...(settledAt !== undefined ? { settledAt } : {}),
      createdAtMs,
    };
    closed.push(quotexTradeDocToClosedTrade(tradeDoc));
  }
  closed.sort((a, b) => b.settledAt - a.settledAt);
  return closed;
}

let cachedMetadataToken: { token: string; expiresAt: number } | null = null;
let metadataCheckedAt = 0;

export async function getGcpMetadataAccessToken(): Promise<string | null> {
  const now = Date.now();
  if (cachedMetadataToken && cachedMetadataToken.expiresAt - 30_000 > now) {
    return cachedMetadataToken.token;
  }
  if (metadataCheckedAt > 0 && now - metadataCheckedAt < 3_600_000 && !cachedMetadataToken) {
    return null;
  }
  metadataCheckedAt = now;

  const res = await fetchJsonWithTimeout(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { 'Metadata-Flavor': 'Google' },
    1200
  );
  if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
    return null;
  }
  const body = res.json as { access_token?: unknown; expires_in?: unknown };
  if (typeof body.access_token !== 'string' || !body.access_token.trim()) {
    return null;
  }
  const expiresInSec = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 300;
  cachedMetadataToken = {
    token: body.access_token.trim(),
    expiresAt: now + expiresInSec * 1000,
  };
  return cachedMetadataToken.token;
}

export async function fetchCloudAdminUsersWithMetadataRest(): Promise<CloudTraderImportItem[] | null> {
  const cfg = readFirebaseClientConfig();
  if (!cfg) return null;
  const accessToken = await getGcpMetadataAccessToken();
  if (!accessToken) return null;

  const base = buildDocBaseUrl(cfg);
  const url = `${base}/adminUsers?pageSize=200`;
  const res = await fetchJsonWithTimeout(url, { Authorization: `Bearer ${accessToken}` });
  if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
    return null;
  }

  const body = res.json as { documents?: FirestoreRestDocument[] };
  const docs = Array.isArray(body.documents) ? body.documents : [];
  const items: CloudTraderImportItem[] = [];
  for (const docItem of docs) {
    if (!docItem.fields) continue;
    const raw = decodeFirestoreFields(docItem.fields);
    if (raw.isAdminBackup !== true) continue;
    if (typeof raw.id !== 'string' || typeof raw.email !== 'string' || typeof raw.passwordHash !== 'string' || typeof raw.fullName !== 'string') {
      continue;
    }
    const kycStatus =
      raw.kycStatus === 'VERIFIED' || raw.kycStatus === 'PENDING_REVIEW'
        ? raw.kycStatus
        : 'UNVERIFIED';
    items.push({
      id: raw.id,
      fullName: raw.fullName,
      email: raw.email,
      passwordHash: raw.passwordHash,
      country: typeof raw.country === 'string' ? raw.country : 'United States',
      phone: typeof raw.phone === 'string' ? raw.phone : '',
      dateOfBirth: typeof raw.dateOfBirth === 'string' ? raw.dateOfBirth : '',
      createdAt: typeof raw.accountCreatedAt === 'number' ? raw.accountCreatedAt : Date.now(),
      kycStatus,
      kycSubmission:
        typeof raw.documentType === 'string' && typeof raw.maskedDocumentNumber === 'string'
          ? {
              documentType: raw.documentType,
              maskedDocumentNumber: raw.maskedDocumentNumber,
              issuingCountry:
                typeof raw.issuingCountry === 'string' ? raw.issuingCountry : 'United States',
              submittedAt: typeof raw.submittedAt === 'number' ? raw.submittedAt : Date.now(),
            }
          : null,
      demoBalance: typeof raw.demoBalance === 'number' ? raw.demoBalance : 10000,
      liveBalance: typeof raw.liveBalance === 'number' ? raw.liveBalance : 0,
      activeMode: raw.activeMode === 'LIVE' ? 'LIVE' : 'DEMO',
      ledgerUpdatedAt: typeof raw.ledgerUpdatedAt === 'number' ? raw.ledgerUpdatedAt : 0,
      depositedMethodIds: Array.isArray(raw.depositedMethodIds)
        ? raw.depositedMethodIds.filter((m): m is string => typeof m === 'string')
        : undefined,
    });
  }
  return items;
}

export async function fetchCloudWalletRequestsWithMetadataRest(): Promise<
  CloudRestoredWalletRequest[] | null
> {
  const cfg = readFirebaseClientConfig();
  if (!cfg) return null;
  const accessToken = await getGcpMetadataAccessToken();
  if (!accessToken) return null;

  const base = buildDocBaseUrl(cfg);
  const url = `${base}/adminWalletRequests?pageSize=250`;
  const res = await fetchJsonWithTimeout(url, { Authorization: `Bearer ${accessToken}` });
  if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
    return null;
  }

  const body = res.json as { documents?: FirestoreRestDocument[] };
  const docs = Array.isArray(body.documents) ? body.documents : [];
  const items: CloudRestoredWalletRequest[] = [];
  for (const docItem of docs) {
    if (!docItem.fields) continue;
    const raw = decodeFirestoreFields(docItem.fields);
    if (raw.isAdminBackup !== true) continue;
    const item = cloudWalletRequestDocToItem(raw);
    if (item) items.push(item);
  }
  items.sort((a, b) => b.createdAt - a.createdAt);
  return items;
}

export interface VerifiedFirebaseTokenUser {
  uid: string;
  email: string;
  displayName?: string;
}

const verifiedIdTokenCache = new Map<
  string,
  { expiresAt: number; user: VerifiedFirebaseTokenUser | null }
>();
const verifiedIdTokenInFlight = new Map<string, Promise<VerifiedFirebaseTokenUser | null>>();

export async function verifyFirebaseIdTokenRest(
  idToken: string
): Promise<VerifiedFirebaseTokenUser | null> {
  const cleanToken = idToken.trim();
  if (cleanToken.length < 20) return null;
  const cfg = readFirebaseClientConfig();
  if (!cfg) return null;

  const cacheKey = crypto.createHash('sha256').update(cleanToken).digest('hex');
  const now = Date.now();
  const cached = verifiedIdTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }

  const existingInFlight = verifiedIdTokenInFlight.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const lookupPromise = (async (): Promise<VerifiedFirebaseTokenUser | null> => {
    const res = await postJsonWithTimeout(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
      { idToken: cleanToken }
    );
    if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
      return null;
    }

    const payload = res.json as {
      users?: Array<{
        localId?: unknown;
        email?: unknown;
        emailVerified?: unknown;
        displayName?: unknown;
      }>;
    };
    const first = Array.isArray(payload.users) ? payload.users[0] : undefined;
    const uid = typeof first?.localId === 'string' ? first.localId.trim() : '';
    const email = typeof first?.email === 'string' ? first.email.trim() : '';
    const verified = first?.emailVerified === true;
    if (!uid || !email || !verified) {
      verifiedIdTokenCache.set(cacheKey, { expiresAt: Date.now() + 10_000, user: null });
      return null;
    }

    const user: VerifiedFirebaseTokenUser = {
      uid,
      email,
      displayName: typeof first?.displayName === 'string' ? first.displayName : undefined,
    };
    verifiedIdTokenCache.set(cacheKey, { expiresAt: Date.now() + 90_000, user });
    if (verifiedIdTokenCache.size > 400) {
      const oldestKey = verifiedIdTokenCache.keys().next().value;
      if (oldestKey) verifiedIdTokenCache.delete(oldestKey);
    }
    return user;
  })().finally(() => {
    verifiedIdTokenInFlight.delete(cacheKey);
  });

  verifiedIdTokenInFlight.set(cacheKey, lookupPromise);
  return lookupPromise;
}

export interface CloudRestoredUserSubcollections {
  deposits: CryptoDepositRequest[];
  withdrawals: CryptoWithdrawalRequest[];
  transactions: WalletTransaction[];
  demoClosedTrades: ClosedTrade[];
  liveClosedTrades: ClosedTrade[];
}

async function fetchPaginatedSubcollectionDocsWithIdTokenRest(
  collectionUrl: string,
  apiKey: string,
  headers: Record<string, string>,
  maxPages = 6
): Promise<{ status: number; docs: FirestoreRestDocument[] }> {
  const docs: FirestoreRestDocument[] = [];
  let pageToken = '';
  let firstStatus = 200;

  for (let page = 0; page < maxPages; page += 1) {
    const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const url = `${collectionUrl}?pageSize=300${tokenParam}&key=${encodeURIComponent(apiKey)}`;
    const res = await fetchJsonWithTimeout(url, headers);
    if (page === 0) {
      firstStatus = res?.status ?? 0;
    }
    if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
      break;
    }
    const body = res.json as { documents?: FirestoreRestDocument[]; nextPageToken?: unknown };
    if (Array.isArray(body.documents) && body.documents.length > 0) {
      docs.push(...body.documents);
    }
    if (typeof body.nextPageToken === 'string' && body.nextPageToken.trim()) {
      pageToken = body.nextPageToken.trim();
    } else {
      break;
    }
  }

  return { status: firstStatus, docs };
}

async function fetchLatestSubcollectionDocsWithIdTokenRest(
  userPath: string,
  collectionId: string,
  orderField: string,
  limitCount: number,
  apiKey: string,
  headers: Record<string, string>,
  fallbackMaxPages = 6
): Promise<{ status: number; docs: FirestoreRestDocument[] }> {
  const runQueryUrl = `${userPath}:runQuery?key=${encodeURIComponent(apiKey)}`;
  const res = await postJsonWithTimeout(
    runQueryUrl,
    {
      structuredQuery: {
        from: [{ collectionId }],
        orderBy: [{ field: { fieldPath: orderField }, direction: 'DESCENDING' }],
        limit: limitCount,
      },
    },
    headers
  );

  if (res && res.status === 200 && Array.isArray(res.json)) {
    const docs: FirestoreRestDocument[] = [];
    for (const row of res.json as Array<{ document?: FirestoreRestDocument }>) {
      if (row?.document?.fields) {
        docs.push(row.document);
      }
    }
    return { status: 200, docs };
  }

  if (res && (res.status === 401 || res.status === 403)) {
    return { status: res.status, docs: [] };
  }

  return fetchPaginatedSubcollectionDocsWithIdTokenRest(
    `${userPath}/${collectionId}`,
    apiKey,
    headers,
    fallbackMaxPages
  );
}

export async function fetchCloudUserSubcollectionsWithIdTokenRest(
  firebaseUid: string,
  idToken: string,
  fallbackUser: { userId?: string; userName?: string; userEmail?: string } = {}
): Promise<CloudRestoredUserSubcollections | null> {
  const cfg = readFirebaseClientConfig();
  const cleanUid = firebaseUid.trim();
  const cleanToken = idToken.trim();
  if (!cfg || !cleanUid || !cleanToken) return null;

  const base = buildDocBaseUrl(cfg);
  const headers = { Authorization: `Bearer ${cleanToken}` };
  const userPath = `${base}/userAccounts/${encodeURIComponent(cleanUid)}`;

  const [depRes, wdRes, txRes, tradeRes] = await Promise.all([
    fetchLatestSubcollectionDocsWithIdTokenRest(
      userPath,
      'deposits',
      'requestCreatedAt',
      300,
      cfg.apiKey,
      headers,
      3
    ),
    fetchLatestSubcollectionDocsWithIdTokenRest(
      userPath,
      'withdrawals',
      'requestCreatedAt',
      300,
      cfg.apiKey,
      headers,
      3
    ),
    fetchLatestSubcollectionDocsWithIdTokenRest(
      userPath,
      'transactions',
      'txCreatedAt',
      400,
      cfg.apiKey,
      headers,
      6
    ),
    fetchLatestSubcollectionDocsWithIdTokenRest(
      userPath,
      'closedTrades',
      'settledAt',
      400,
      cfg.apiKey,
      headers,
      6
    ),
  ]);

  if (
    (depRes.status === 0 || depRes.status === 401 || depRes.status === 403) &&
    (wdRes.status === 0 || wdRes.status === 401 || wdRes.status === 403)
  ) {
    return null;
  }

  const deposits: CryptoDepositRequest[] = [];
  for (const d of depRes.docs) {
    if (!d.fields) continue;
    const item = cloudUserDepositDocToItem(decodeFirestoreFields(d.fields), fallbackUser);
    if (item) deposits.push(item);
  }
  deposits.sort((a, b) => b.createdAt - a.createdAt);

  const withdrawals: CryptoWithdrawalRequest[] = [];
  for (const d of wdRes.docs) {
    if (!d.fields) continue;
    const item = cloudUserWithdrawalDocToItem(decodeFirestoreFields(d.fields), fallbackUser);
    if (item) withdrawals.push(item);
  }
  withdrawals.sort((a, b) => b.createdAt - a.createdAt);

  const transactions: WalletTransaction[] = [];
  for (const d of txRes.docs) {
    if (!d.fields) continue;
    const item = cloudUserTransactionDocToItem(decodeFirestoreFields(d.fields));
    if (item) transactions.push(item);
  }
  transactions.sort((a, b) => b.timestamp - a.timestamp);

  const demoClosedTrades: ClosedTrade[] = [];
  const liveClosedTrades: ClosedTrade[] = [];
  for (const d of tradeRes.docs) {
    if (!d.fields) continue;
    const parsed = cloudUserClosedTradeDocToItem(decodeFirestoreFields(d.fields));
    if (!parsed) continue;
    if (parsed.accountType === 'LIVE') liveClosedTrades.push(parsed.trade);
    else demoClosedTrades.push(parsed.trade);
  }
  demoClosedTrades.sort((a, b) => b.settledAt - a.settledAt);
  liveClosedTrades.sort((a, b) => b.settledAt - a.settledAt);

  return {
    deposits,
    withdrawals,
    transactions,
    demoClosedTrades,
    liveClosedTrades,
  };
}

export async function fetchCloudDailyLeaderboardRest(
  dayKey: string = getUtcDayKey()
): Promise<CloudRestoredLeaderboardDailyEntry[] | null> {
  const cfg = readFirebaseClientConfig();
  if (!cfg) return null;

  const base = buildDocBaseUrl(cfg);
  const url = `${base}:runQuery?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await postJsonWithTimeout(url, {
    structuredQuery: {
      from: [{ collectionId: 'leaderboardDaily' }],
      where: {
        compositeFilter: {
          op: 'AND',
          filters: [
            {
              fieldFilter: {
                field: { fieldPath: 'dayKey' },
                op: 'EQUAL',
                value: { stringValue: dayKey },
              },
            },
            {
              fieldFilter: {
                field: { fieldPath: 'isPublicLeaderboard' },
                op: 'EQUAL',
                value: { booleanValue: true },
              },
            },
          ],
        },
      },
      limit: 100,
    },
  });

  if (!res || res.status !== 200 || !Array.isArray(res.json)) {
    return null;
  }

  const out: CloudRestoredLeaderboardDailyEntry[] = [];
  for (const row of res.json as Array<{ document?: FirestoreRestDocument }>) {
    const fields = row?.document?.fields;
    if (!fields) continue;
    const item = cloudLeaderboardDailyDocToItem(decodeFirestoreFields(fields));
    if (item && item.dayKey === dayKey) {
      out.push(item);
    }
  }
  return out;
}

function encodeFirestoreValue(val: unknown): FirestoreRestValue | undefined {
  if (val === undefined) return undefined;
  if (val === null) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return undefined;
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    const values = val
      .map((item) => encodeFirestoreValue(item))
      .filter((item): item is FirestoreRestValue => item !== undefined);
    return { arrayValue: { values } };
  }
  if (typeof val === 'object') {
    return { mapValue: { fields: encodeFirestoreFields(val as Record<string, unknown>) } };
  }
  return undefined;
}

function encodeFirestoreFields(obj: Record<string, unknown>): Record<string, FirestoreRestValue> {
  const fields: Record<string, FirestoreRestValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    const encoded = encodeFirestoreValue(v);
    if (encoded !== undefined) {
      fields[k] = encoded;
    }
  }
  return fields;
}

function buildResourceDocName(cfg: FirebaseClientConfig, relativeDocPath: string): string {
  return `projects/${cfg.projectId}/databases/${cfg.firestoreDatabaseId}/documents/${relativeDocPath}`;
}

async function fetchDocStatusWithIdTokenRest(
  cfg: FirebaseClientConfig,
  relativeDocPath: string,
  idToken: string
): Promise<{ exists: boolean; raw?: Record<string, unknown> } | null> {
  const base = buildDocBaseUrl(cfg);
  const url = `${base}/${relativeDocPath}?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetchJsonWithTimeout(url, { Authorization: `Bearer ${idToken}` });
  if (!res) return null;
  if (res.status === 404) return { exists: false };
  if (res.status !== 200 || !res.json || typeof res.json !== 'object') return null;
  const doc = res.json as FirestoreRestDocument;
  return {
    exists: true,
    raw: doc.fields ? decodeFirestoreFields(doc.fields) : {},
  };
}

async function commitWritesDetailedWithIdTokenRest(
  cfg: FirebaseClientConfig,
  writes: unknown[],
  idToken: string
): Promise<{ ok: boolean; status: number }> {
  if (writes.length === 0) return { ok: true, status: 200 };
  const base = buildDocBaseUrl(cfg);
  const url = `${base}:commit?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await postJsonWithTimeout(
    url,
    { writes },
    { Authorization: `Bearer ${idToken}` }
  );
  return {
    ok: Boolean(res && res.status === 200),
    status: res?.status ?? 0,
  };
}

async function commitWritesWithIdTokenRest(
  cfg: FirebaseClientConfig,
  writes: unknown[],
  idToken: string
): Promise<boolean> {
  const result = await commitWritesDetailedWithIdTokenRest(cfg, writes, idToken);
  return result.ok;
}

export async function syncUserTradeStateWithIdTokenRest(params: {
  firebaseUid: string;
  idToken: string;
  email: string;
  fullName: string;
  country?: string;
  demoBalance: number;
  liveBalance: number;
  activeMode: AccountMode;
  ledgerUpdatedAt: number;
  pendingLiveTrades?: readonly ActiveTrade[];
  pendingDemoTrades?: readonly ActiveTrade[];
  newlyClosedDemo?: readonly ClosedTrade[];
  newlyClosedLive?: readonly ClosedTrade[];
  allLiveClosedTrades?: readonly ClosedTrade[];
  nowMs?: number;
}): Promise<boolean> {
  try {
    const cfg = readFirebaseClientConfig();
    const cleanUid = params.firebaseUid.trim();
    const cleanToken = params.idToken.trim();
    if (!cfg || !cleanUid || !cleanToken) return false;

    const pendingLiveTradesJson = encodePendingTradesJson(params.pendingLiveTrades ?? []);
    const pendingDemoTradesJson = encodePendingTradesJson(params.pendingDemoTrades ?? []);

    const accountPayload = sanitizeUserAccountForCloud(
      {
        uid: cleanUid,
        email: params.email,
        fullName: params.fullName,
        demoBalance: params.demoBalance,
        liveBalance: params.liveBalance,
        activeMode: params.activeMode,
        ledgerUpdatedAt: params.ledgerUpdatedAt,
        pendingLiveTradesJson,
        pendingDemoTradesJson,
      },
      cleanUid
    );
    if (!accountPayload) return false;

    const accountRelPath = `userAccounts/${encodeURIComponent(cleanUid)}`;
    const accountDocName = buildResourceDocName(cfg, `userAccounts/${cleanUid}`);
    const existingParent = await fetchDocStatusWithIdTokenRest(cfg, accountRelPath, cleanToken);
    if (!existingParent) return false;

    let parentReady = existingParent.exists;
    let allCriticalWritesSucceeded = true;
    if (!existingParent.exists) {
      parentReady = await commitWritesWithIdTokenRest(
        cfg,
        [
          {
            update: {
              name: accountDocName,
              fields: encodeFirestoreFields(accountPayload as unknown as Record<string, unknown>),
            },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
            currentDocument: { exists: false },
          },
        ],
        cleanToken
      );
      if (!parentReady) allCriticalWritesSucceeded = false;
    } else {
      const existingLedgerAt =
        typeof existingParent.raw?.ledgerUpdatedAt === 'number' &&
        Number.isFinite(existingParent.raw.ledgerUpdatedAt)
          ? existingParent.raw.ledgerUpdatedAt
          : 0;
      if (accountPayload.ledgerUpdatedAt >= existingLedgerAt) {
        const updatePayload: Record<string, unknown> = {
          fullName: accountPayload.fullName,
          demoBalance: accountPayload.demoBalance,
          liveBalance: accountPayload.liveBalance,
          activeMode: accountPayload.activeMode,
          ledgerUpdatedAt: accountPayload.ledgerUpdatedAt,
          pendingLiveTradesJson: accountPayload.pendingLiveTradesJson ?? '[]',
          pendingDemoTradesJson: accountPayload.pendingDemoTradesJson ?? '[]',
          isUserAccount: true,
          updatedByUid: cleanUid,
        };
        const updatedParent = await commitWritesWithIdTokenRest(
          cfg,
          [
            {
              update: {
                name: accountDocName,
                fields: encodeFirestoreFields(updatePayload),
              },
              updateMask: {
                fieldPaths: [
                  'fullName',
                  'demoBalance',
                  'liveBalance',
                  'activeMode',
                  'ledgerUpdatedAt',
                  'pendingLiveTradesJson',
                  'pendingDemoTradesJson',
                  'isUserAccount',
                  'updatedByUid',
                ],
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              currentDocument: { exists: true },
            },
          ],
          cleanToken
        );
        if (!updatedParent) allCriticalWritesSucceeded = false;
      }
    }

    if (!parentReady) return false;

    const tradesToWrite: Array<{ accountType: AccountMode; trade: ClosedTrade }> = [
      ...(params.newlyClosedLive ?? []).map((trade) => ({ accountType: 'LIVE' as const, trade })),
      ...(params.newlyClosedDemo ?? []).map((trade) => ({ accountType: 'DEMO' as const, trade })),
    ];

    if (tradesToWrite.length > 0) {
      const tradeWriteResults = await Promise.all(
        tradesToWrite.map(async ({ accountType, trade }) => {
          const payload = sanitizeUserClosedTradeForCloud(trade, accountType, cleanUid, cleanUid);
          if (!payload) return true;
          const docName = buildResourceDocName(
            cfg,
            `userAccounts/${cleanUid}/closedTrades/${payload.id}`
          );
          const writes = [
            {
              update: {
                name: docName,
                fields: encodeFirestoreFields(payload as unknown as Record<string, unknown>),
              },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
              currentDocument: { exists: false },
            },
          ];
          const firstTry = await commitWritesDetailedWithIdTokenRest(cfg, writes, cleanToken);
          if (firstTry.ok || firstTry.status === 409) return true;
          if (firstTry.status === 401 || firstTry.status === 403) return false;
          await new Promise<void>((resolve) => setTimeout(resolve, 120));
          const secondTry = await commitWritesDetailedWithIdTokenRest(cfg, writes, cleanToken);
          return secondTry.ok || secondTry.status === 409;
        })
      );
      if (tradeWriteResults.some((ok) => !ok)) {
        allCriticalWritesSucceeded = false;
      }
    }

    const allLive = params.allLiveClosedTrades ?? [];
    if ((params.newlyClosedLive?.length ?? 0) > 0 || allLive.length > 0) {
      const nowMs = params.nowMs ?? Date.now();
      const bounds = getLeaderboardWindowBounds(nowMs);
      const dayKey = getUtcDayKey(bounds.periodStartMs);
      const todayLive = allLive.filter(
        (t) => t.settledAt >= bounds.periodStartMs && t.settledAt < bounds.nextResetAtMs
      );
      if (todayLive.length > 0) {
        let netProfitUsd = 0;
        let winCount = 0;
        let turnoverUsd = 0;
        for (const t of todayLive) {
          netProfitUsd += t.profitLoss;
          if (t.outcome === 'WON') winCount += 1;
          turnoverUsd += t.amount;
        }
        const lbEntry = sanitizeLeaderboardDailyForCloud(
          {
            uid: cleanUid,
            dayKey,
            displayName: params.fullName,
            country: params.country || 'BD',
            netProfitUsd: Math.round(netProfitUsd * 100) / 100,
            tradesCount: todayLive.length,
            winCount,
            turnoverUsd: Math.round(turnoverUsd * 100) / 100,
          },
          cleanUid
        );
        if (lbEntry) {
          const lbRelPath = `leaderboardDaily/${encodeURIComponent(lbEntry.entryId)}`;
          const lbDocName = buildResourceDocName(cfg, `leaderboardDaily/${lbEntry.entryId}`);
          const existingLb = await fetchDocStatusWithIdTokenRest(cfg, lbRelPath, cleanToken);
          if (existingLb && !existingLb.exists) {
            await commitWritesWithIdTokenRest(
              cfg,
              [
                {
                  update: {
                    name: lbDocName,
                    fields: encodeFirestoreFields(
                      lbEntry.payload as unknown as Record<string, unknown>
                    ),
                  },
                  updateTransforms: [
                    { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                    { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                  ],
                  currentDocument: { exists: false },
                },
              ],
              cleanToken
            );
          } else if (existingLb?.exists) {
            const updateFields: Record<string, unknown> = {
              displayName: lbEntry.payload.displayName,
              netProfitUsd: lbEntry.payload.netProfitUsd,
              tradesCount: lbEntry.payload.tradesCount,
              winCount: lbEntry.payload.winCount,
              turnoverUsd: lbEntry.payload.turnoverUsd,
              isPublicLeaderboard: true,
              updatedByUid: cleanUid,
            };
            const fieldPaths = [
              'displayName',
              'netProfitUsd',
              'tradesCount',
              'winCount',
              'turnoverUsd',
              'isPublicLeaderboard',
              'updatedByUid',
            ];
            if (lbEntry.payload.country) {
              updateFields.country = lbEntry.payload.country;
              fieldPaths.push('country');
            }
            await commitWritesWithIdTokenRest(
              cfg,
              [
                {
                  update: {
                    name: lbDocName,
                    fields: encodeFirestoreFields(updateFields),
                  },
                  updateMask: { fieldPaths },
                  updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                  currentDocument: { exists: true },
                },
              ],
              cleanToken
            );
          }
        }
      }
    }

    return allCriticalWritesSucceeded;
  } catch {
    return false;
  }
}

export function getCloudDatabaseConfigServer(): {
  configured: boolean;
  projectId: string;
  databaseId: string;
} {
  const cfg = readFirebaseClientConfig();
  if (!cfg) {
    return { configured: false, projectId: '', databaseId: '' };
  }
  return {
    configured: true,
    projectId: cfg.projectId,
    databaseId: cfg.firestoreDatabaseId,
  };
}

export async function probePublicFirestoreConnectionRest(): Promise<boolean> {
  try {
    const cfg = readFirebaseClientConfig();
    if (!cfg) return false;
    const base = buildDocBaseUrl(cfg);
    const url = `${base}/test/connection?key=${encodeURIComponent(cfg.apiKey)}`;
    const res = await fetchJsonWithTimeout(url);
    return Boolean(res && (res.status === 200 || res.status === 404));
  } catch {
    return false;
  }
}

export type CloudAdminSecurityFetchResult =
  | { status: 'found'; passcodeHash: string }
  | { status: 'not_found' }
  | { status: 'error' };

export async function fetchAdminSecurityStatusWithIdTokenRest(
  idToken: string
): Promise<CloudAdminSecurityFetchResult> {
  try {
    const cfg = readFirebaseClientConfig();
    const cleanToken = idToken.trim();
    if (!cfg || !cleanToken) return { status: 'error' };
    const base = buildDocBaseUrl(cfg);
    const url = `${base}/adminSecurity/config?key=${encodeURIComponent(cfg.apiKey)}`;
    const res = await fetchJsonWithTimeout(url, { Authorization: `Bearer ${cleanToken}` });
    if (!res) return { status: 'error' };
    if (res.status === 404) return { status: 'not_found' };
    if (res.status !== 200 || !res.json || typeof res.json !== 'object') {
      return { status: 'error' };
    }
    const docItem = res.json as FirestoreRestDocument;
    if (!docItem.fields) return { status: 'not_found' };
    const decoded = decodeFirestoreFields(docItem.fields);
    if (decoded.isAdminSecurity !== true || typeof decoded.passcodeHash !== 'string') {
      return { status: 'not_found' };
    }
    const hash = decoded.passcodeHash.trim();
    return hash.length >= 10 ? { status: 'found', passcodeHash: hash } : { status: 'not_found' };
  } catch {
    return { status: 'error' };
  }
}

export async function fetchAdminSecurityWithIdTokenRest(
  idToken: string
): Promise<{ passcodeHash: string } | null> {
  const result = await fetchAdminSecurityStatusWithIdTokenRest(idToken);
  return result.status === 'found' ? { passcodeHash: result.passcodeHash } : null;
}

export async function fetchAdminSecurityWithMetadataRest(): Promise<{
  passcodeHash: string;
} | null> {
  try {
    const cfg = readFirebaseClientConfig();
    if (!cfg) return null;
    const accessToken = await getGcpMetadataAccessToken();
    if (!accessToken) return null;
    const base = buildDocBaseUrl(cfg);
    const url = `${base}/adminSecurity/config`;
    const res = await fetchJsonWithTimeout(url, { Authorization: `Bearer ${accessToken}` });
    if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
      return null;
    }
    const docItem = res.json as FirestoreRestDocument;
    if (!docItem.fields) return null;
    const decoded = decodeFirestoreFields(docItem.fields);
    if (decoded.isAdminSecurity !== true || typeof decoded.passcodeHash !== 'string') {
      return null;
    }
    const hash = decoded.passcodeHash.trim();
    return hash.length >= 10 ? { passcodeHash: hash } : null;
  } catch {
    return null;
  }
}

export async function saveAdminSecurityWithIdTokenRest(
  idToken: string,
  passcodeHash: string,
  actorUid: string
): Promise<'saved' | 'already_exists' | 'failed'> {
  try {
    const cfg = readFirebaseClientConfig();
    const cleanToken = idToken.trim();
    const cleanUid = actorUid.trim();
    const cleanHash = passcodeHash.trim();
    if (!cfg || !cleanToken || !cleanUid || cleanHash.length < 10 || cleanHash.length > 220) {
      return 'failed';
    }
    const docName = buildResourceDocName(cfg, 'adminSecurity/config');
    const result = await commitWritesDetailedWithIdTokenRest(
      cfg,
      [
        {
          update: {
            name: docName,
            fields: encodeFirestoreFields({
              passcodeHash: cleanHash,
              isAdminSecurity: true,
              updatedByUid: cleanUid,
            }),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: { exists: false },
        },
      ],
      cleanToken
    );
    if (result.ok) return 'saved';
    if (result.status === 409) return 'already_exists';
    return 'failed';
  } catch {
    return 'failed';
  }
}

async function ensureUserAccountParentForWalletRest(params: {
  cfg: FirebaseClientConfig;
  cleanUid: string;
  cleanToken: string;
  email: string;
  fullName: string;
  demoBalance: number;
  liveBalance: number;
  activeMode: AccountMode;
  ledgerUpdatedAt: number;
  depositedMethodIds?: string[];
}): Promise<boolean> {
  const { cfg, cleanUid, cleanToken } = params;
  const accountPayload = sanitizeUserAccountForCloud(
    {
      uid: cleanUid,
      email: params.email,
      fullName: params.fullName,
      demoBalance: params.demoBalance,
      liveBalance: params.liveBalance,
      activeMode: params.activeMode,
      ledgerUpdatedAt: params.ledgerUpdatedAt,
      depositedMethodIds: params.depositedMethodIds,
    },
    cleanUid
  );
  if (!accountPayload) return false;

  const accountRelPath = `userAccounts/${encodeURIComponent(cleanUid)}`;
  const accountDocName = buildResourceDocName(cfg, `userAccounts/${cleanUid}`);
  const existingParent = await fetchDocStatusWithIdTokenRest(cfg, accountRelPath, cleanToken);
  if (!existingParent) return false;

  if (!existingParent.exists) {
    return commitWritesWithIdTokenRest(
      cfg,
      [
        {
          update: {
            name: accountDocName,
            fields: encodeFirestoreFields(accountPayload as unknown as Record<string, unknown>),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: { exists: false },
        },
      ],
      cleanToken
    );
  }

  const updateFields: Record<string, unknown> = {
    liveBalance: accountPayload.liveBalance,
    ledgerUpdatedAt: Math.max(
      typeof existingParent.raw?.ledgerUpdatedAt === 'number'
        ? existingParent.raw.ledgerUpdatedAt
        : 0,
      accountPayload.ledgerUpdatedAt
    ),
    isUserAccount: true,
    updatedByUid: cleanUid,
  };
  const fieldPaths = ['liveBalance', 'ledgerUpdatedAt', 'isUserAccount', 'updatedByUid'];
  if (accountPayload.depositedMethodIds && accountPayload.depositedMethodIds.length > 0) {
    const prevMethods = Array.isArray(existingParent.raw?.depositedMethodIds)
      ? existingParent.raw.depositedMethodIds.filter((m): m is string => typeof m === 'string')
      : [];
    updateFields.depositedMethodIds = Array.from(
      new Set([...prevMethods, ...accountPayload.depositedMethodIds])
    ).slice(0, 20);
    fieldPaths.push('depositedMethodIds');
  }

  return commitWritesWithIdTokenRest(
    cfg,
    [
      {
        update: {
          name: accountDocName,
          fields: encodeFirestoreFields(updateFields),
        },
        updateMask: { fieldPaths },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      },
    ],
    cleanToken
  );
}

export async function syncUserWalletMutationWithIdTokenRest(params: {
  firebaseUid: string;
  idToken: string;
  email: string;
  fullName: string;
  demoBalance: number;
  liveBalance: number;
  activeMode: AccountMode;
  ledgerUpdatedAt: number;
  depositedMethodIds?: string[];
  depositRequest?: CryptoDepositRequest;
  withdrawalRequest?: CryptoWithdrawalRequest;
  transaction?: WalletTransaction;
}): Promise<boolean> {
  try {
    const cfg = readFirebaseClientConfig();
    const cleanUid = params.firebaseUid.trim();
    const cleanToken = params.idToken.trim();
    if (!cfg || !cleanUid || !cleanToken) return false;

    const parentOk = await ensureUserAccountParentForWalletRest({
      cfg,
      cleanUid,
      cleanToken,
      email: params.email,
      fullName: params.fullName,
      demoBalance: params.demoBalance,
      liveBalance: params.liveBalance,
      activeMode: params.activeMode,
      ledgerUpdatedAt: params.ledgerUpdatedAt,
      depositedMethodIds: params.depositedMethodIds,
    });
    if (!parentOk) return false;

    const writes: unknown[] = [];
    if (params.depositRequest) {
      const depPayload = sanitizeUserDepositForCloud(params.depositRequest, cleanUid, cleanUid);
      if (depPayload) {
        writes.push({
          update: {
            name: buildResourceDocName(cfg, `userAccounts/${cleanUid}/deposits/${depPayload.id}`),
            fields: encodeFirestoreFields(depPayload as unknown as Record<string, unknown>),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: { exists: false },
        });
      }
    }

    if (params.withdrawalRequest) {
      const wdPayload = sanitizeUserWithdrawalForCloud(
        params.withdrawalRequest,
        cleanUid,
        cleanUid
      );
      if (wdPayload) {
        writes.push({
          update: {
            name: buildResourceDocName(cfg, `userAccounts/${cleanUid}/withdrawals/${wdPayload.id}`),
            fields: encodeFirestoreFields(wdPayload as unknown as Record<string, unknown>),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: { exists: false },
        });
      }
    }

    if (params.transaction) {
      const txPayload = sanitizeUserTransactionForCloud(params.transaction, cleanUid, cleanUid);
      if (txPayload) {
        writes.push({
          update: {
            name: buildResourceDocName(
              cfg,
              `userAccounts/${cleanUid}/transactions/${txPayload.id}`
            ),
            fields: encodeFirestoreFields(txPayload as unknown as Record<string, unknown>),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: { exists: false },
        });
      }
    }

    if (writes.length === 0) return true;
    const res = await commitWritesDetailedWithIdTokenRest(cfg, writes, cleanToken);
    if (res.ok || res.status === 409) return true;
    await new Promise<void>((resolve) => setTimeout(resolve, 120));
    const retry = await commitWritesDetailedWithIdTokenRest(cfg, writes, cleanToken);
    return retry.ok || retry.status === 409;
  } catch {
    return false;
  }
}

async function resolveTargetFirebaseUidByEmailRest(
  cfg: FirebaseClientConfig,
  idToken: string,
  targetEmail: string
): Promise<CloudRestoredUserAccount | null> {
  const canonical = canonicalizeEmail(targetEmail);
  if (!canonical) return null;
  const base = buildDocBaseUrl(cfg);
  const res = await postJsonWithTimeout(
    `${base}:runQuery?key=${encodeURIComponent(cfg.apiKey)}`,
    {
      structuredQuery: {
        from: [{ collectionId: 'userAccounts' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'email' },
            op: 'EQUAL',
            value: { stringValue: canonical },
          },
        },
        limit: 5,
      },
    },
    { Authorization: `Bearer ${idToken}` }
  );
  if (!res || res.status !== 200 || !Array.isArray(res.json)) return null;
  for (const row of res.json as Array<{ document?: FirestoreRestDocument }>) {
    if (!row?.document?.fields) continue;
    const decoded = decodeFirestoreFields(row.document.fields);
    if (decoded.isUserAccount !== true) continue;
    const parsed = cloudUserAccountDocToItem(decoded);
    if (parsed && canonicalizeEmail(parsed.email) === canonical) {
      return parsed;
    }
  }
  return null;
}

export async function syncAdminWalletReviewWithIdTokenRest(params: {
  adminIdToken: string;
  adminUid: string;
  targetFirebaseUid?: string;
  targetEmail: string;
  liveBalance: number;
  ledgerUpdatedAt: number;
  depositedMethodIds?: string[];
  exportTrader?: AdminUserBackupInput | null;
  exportWalletRequest: AdminWalletRequestBackupInput;
  depositRequest?: CryptoDepositRequest;
  withdrawalRequest?: CryptoWithdrawalRequest;
  fallbackTransaction?: WalletTransaction;
}): Promise<boolean> {
  try {
    const cfg = readFirebaseClientConfig();
    const cleanToken = params.adminIdToken.trim();
    const adminUid = params.adminUid.trim();
    if (!cfg || !cleanToken || !adminUid) return false;

    // 1. Update adminWalletRequests/{id}
    const reqPayload = sanitizeWalletRequestBackupForCloud(params.exportWalletRequest, adminUid);
    let adminBackupOk = true;
    if (reqPayload) {
      const relPath = `adminWalletRequests/${encodeURIComponent(reqPayload.id)}`;
      const docName = buildResourceDocName(cfg, `adminWalletRequests/${reqPayload.id}`);
      const existing = await fetchDocStatusWithIdTokenRest(cfg, relPath, cleanToken);
      if (existing) {
        if (!existing.exists) {
          adminBackupOk = await commitWritesWithIdTokenRest(
            cfg,
            [
              {
                update: {
                  name: docName,
                  fields: encodeFirestoreFields(reqPayload as unknown as Record<string, unknown>),
                },
                updateTransforms: [
                  { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                  { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                ],
                currentDocument: { exists: false },
              },
            ],
            cleanToken
          );
        } else {
          const {
            id: _id,
            requestKind: _kind,
            userId: _uid,
            userEmail: _email,
            requestCreatedAt: _rca,
            ...updatable
          } = reqPayload;
          adminBackupOk = await commitWritesWithIdTokenRest(
            cfg,
            [
              {
                update: {
                  name: docName,
                  fields: encodeFirestoreFields(updatable as Record<string, unknown>),
                },
                updateMask: { fieldPaths: Object.keys(updatable) },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                currentDocument: { exists: true },
              },
            ],
            cleanToken
          );
        }
      }
    }

    // 2. Update adminUsers/{traderId} if provided
    if (params.exportTrader) {
      const traderPayload = sanitizeAdminUserBackupForCloud(params.exportTrader, adminUid);
      if (traderPayload) {
        const relPath = `adminUsers/${encodeURIComponent(traderPayload.id)}`;
        const docName = buildResourceDocName(cfg, `adminUsers/${traderPayload.id}`);
        const existing = await fetchDocStatusWithIdTokenRest(cfg, relPath, cleanToken);
        if (existing) {
          if (!existing.exists) {
            await commitWritesWithIdTokenRest(
              cfg,
              [
                {
                  update: {
                    name: docName,
                    fields: encodeFirestoreFields(
                      traderPayload as unknown as Record<string, unknown>
                    ),
                  },
                  updateTransforms: [
                    { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                    { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                  ],
                  currentDocument: { exists: false },
                },
              ],
              cleanToken
            );
          } else {
            const { id: _id, email: _email, ...updatable } = traderPayload;
            await commitWritesWithIdTokenRest(
              cfg,
              [
                {
                  update: {
                    name: docName,
                    fields: encodeFirestoreFields(updatable as Record<string, unknown>),
                  },
                  updateMask: { fieldPaths: Object.keys(updatable) },
                  updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                  currentDocument: { exists: true },
                },
              ],
              cleanToken
            );
          }
        }
      }
    }

    // 3. Update target user's userAccounts/{targetUid}, subcollection deposit/withdrawal, and transaction
    let resolvedAccount: CloudRestoredUserAccount | null = null;
    if (params.targetFirebaseUid?.trim()) {
      resolvedAccount = await fetchCloudUserAccountWithIdTokenRest(
        params.targetFirebaseUid.trim(),
        cleanToken
      );
    }
    if (!resolvedAccount) {
      resolvedAccount = await resolveTargetFirebaseUidByEmailRest(
        cfg,
        cleanToken,
        params.targetEmail
      );
    }
    if (!resolvedAccount) {
      return adminBackupOk;
    }

    const targetUid = resolvedAccount.uid;
    const parentFields: Record<string, unknown> = {
      liveBalance: Math.max(0, Math.round(params.liveBalance * 100) / 100),
      ledgerUpdatedAt: Math.max(
        resolvedAccount.ledgerUpdatedAt,
        Math.floor(params.ledgerUpdatedAt || Date.now())
      ),
      updatedByUid: adminUid,
    };
    const parentMask = ['liveBalance', 'ledgerUpdatedAt', 'updatedByUid'];
    const mergedMethods = Array.from(
      new Set([
        ...(resolvedAccount.depositedMethodIds ?? []),
        ...(params.depositedMethodIds ?? []),
      ])
    ).slice(0, 20);
    if (mergedMethods.length > 0) {
      parentFields.depositedMethodIds = mergedMethods;
      parentMask.push('depositedMethodIds');
    }

    const parentUpdateOk = await commitWritesWithIdTokenRest(
      cfg,
      [
        {
          update: {
            name: buildResourceDocName(cfg, `userAccounts/${targetUid}`),
            fields: encodeFirestoreFields(parentFields),
          },
          updateMask: { fieldPaths: parentMask },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: true },
        },
      ],
      cleanToken
    );

    // Keep users/{targetUid}.balance in sync when admin approves/rejects deposits or withdrawals
    const existingQuotexUserStatus = await fetchDocStatusWithIdTokenRest(
      cfg,
      `users/${encodeURIComponent(targetUid)}`,
      cleanToken
    ).catch(() => null);
    if (existingQuotexUserStatus?.exists) {
      await commitWritesWithIdTokenRest(
        cfg,
        [
          {
            update: {
              name: buildResourceDocName(cfg, `users/${targetUid}`),
              fields: encodeFirestoreFields({
                balance: Math.max(0, Math.round(params.liveBalance * 100) / 100),
              }),
            },
            updateMask: { fieldPaths: ['balance'] },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            currentDocument: { exists: true },
          },
        ],
        cleanToken
      ).catch(() => false);
    }

    if (params.depositRequest) {
      const depPayload = sanitizeUserDepositForCloud(params.depositRequest, targetUid, adminUid);
      if (depPayload) {
        const relPath = `userAccounts/${encodeURIComponent(targetUid)}/deposits/${encodeURIComponent(depPayload.id)}`;
        const docName = buildResourceDocName(
          cfg,
          `userAccounts/${targetUid}/deposits/${depPayload.id}`
        );
        const existing = await fetchDocStatusWithIdTokenRest(cfg, relPath, cleanToken);
        if (existing && !existing.exists) {
          await commitWritesWithIdTokenRest(
            cfg,
            [
              {
                update: {
                  name: docName,
                  fields: encodeFirestoreFields(depPayload as unknown as Record<string, unknown>),
                },
                updateTransforms: [
                  { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                  { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                ],
                currentDocument: { exists: false },
              },
            ],
            cleanToken
          );
        } else if (existing?.exists) {
          const updateFields: Record<string, unknown> = {
            status: depPayload.status,
            updatedByUid: adminUid,
          };
          const mask = ['status', 'updatedByUid'];
          if (depPayload.reviewedAt !== undefined) {
            updateFields.reviewedAt = depPayload.reviewedAt;
            mask.push('reviewedAt');
          }
          if (depPayload.reviewNote !== undefined) {
            updateFields.reviewNote = depPayload.reviewNote;
            mask.push('reviewNote');
          }
          await commitWritesWithIdTokenRest(
            cfg,
            [
              {
                update: {
                  name: docName,
                  fields: encodeFirestoreFields(updateFields),
                },
                updateMask: { fieldPaths: mask },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                currentDocument: { exists: true },
              },
            ],
            cleanToken
          );
        }
      }
    }

    if (params.withdrawalRequest) {
      const wdPayload = sanitizeUserWithdrawalForCloud(
        params.withdrawalRequest,
        targetUid,
        adminUid
      );
      if (wdPayload) {
        const relPath = `userAccounts/${encodeURIComponent(targetUid)}/withdrawals/${encodeURIComponent(wdPayload.id)}`;
        const docName = buildResourceDocName(
          cfg,
          `userAccounts/${targetUid}/withdrawals/${wdPayload.id}`
        );
        const existing = await fetchDocStatusWithIdTokenRest(cfg, relPath, cleanToken);
        if (existing && !existing.exists) {
          await commitWritesWithIdTokenRest(
            cfg,
            [
              {
                update: {
                  name: docName,
                  fields: encodeFirestoreFields(wdPayload as unknown as Record<string, unknown>),
                },
                updateTransforms: [
                  { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                  { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                ],
                currentDocument: { exists: false },
              },
            ],
            cleanToken
          );
        } else if (existing?.exists) {
          const updateFields: Record<string, unknown> = {
            status: wdPayload.status,
            updatedByUid: adminUid,
          };
          const mask = ['status', 'updatedByUid'];
          if (wdPayload.reviewedAt !== undefined) {
            updateFields.reviewedAt = wdPayload.reviewedAt;
            mask.push('reviewedAt');
          }
          if (wdPayload.reviewNote !== undefined) {
            updateFields.reviewNote = wdPayload.reviewNote;
            mask.push('reviewNote');
          }
          await commitWritesWithIdTokenRest(
            cfg,
            [
              {
                update: {
                  name: docName,
                  fields: encodeFirestoreFields(updateFields),
                },
                updateMask: { fieldPaths: mask },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                currentDocument: { exists: true },
              },
            ],
            cleanToken
          );
        }
      }
    }

    // 4. Update matching transaction doc(s) or create missing review/refund transaction
    const reviewedReqId = params.depositRequest?.id ?? params.withdrawalRequest?.id;
    const base = buildDocBaseUrl(cfg);
    if (reviewedReqId) {
      const userPath = `${base}/userAccounts/${encodeURIComponent(targetUid)}`;
      const txQueryRes = await postJsonWithTimeout(
        `${userPath}:runQuery?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          structuredQuery: {
            from: [{ collectionId: 'transactions' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'relatedRequestId' },
                op: 'EQUAL',
                value: { stringValue: reviewedReqId },
              },
            },
            limit: 10,
          },
        },
        { Authorization: `Bearer ${cleanToken}` }
      );

      let matchedPrimaryTx = false;
      if (txQueryRes && txQueryRes.status === 200 && Array.isArray(txQueryRes.json)) {
        const expectedTxType = params.depositRequest ? 'DEPOSIT' : 'WITHDRAWAL';
        const targetStatus: 'COMPLETED' | 'REJECTED' | 'PENDING' =
          (params.depositRequest?.status ?? params.withdrawalRequest?.status) === 'APPROVED'
            ? 'COMPLETED'
            : (params.depositRequest?.status ?? params.withdrawalRequest?.status) === 'REJECTED'
              ? 'REJECTED'
              : 'PENDING';
        for (const row of txQueryRes.json as Array<{ document?: FirestoreRestDocument }>) {
          if (!row?.document?.fields) continue;
          const decoded = decodeFirestoreFields(row.document.fields);
          if (decoded.txType !== expectedTxType || typeof decoded.id !== 'string') continue;
          matchedPrimaryTx = true;
          const txDocName = buildResourceDocName(
            cfg,
            `userAccounts/${targetUid}/transactions/${decoded.id}`
          );
          const note =
            params.fallbackTransaction?.note ||
            (typeof decoded.note === 'string' ? decoded.note : expectedTxType);
          await commitWritesWithIdTokenRest(
            cfg,
            [
              {
                update: {
                  name: txDocName,
                  fields: encodeFirestoreFields({
                    status: targetStatus,
                    note: note.slice(0, 240),
                    updatedByUid: adminUid,
                  }),
                },
                updateMask: { fieldPaths: ['status', 'note', 'updatedByUid'] },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
                currentDocument: { exists: true },
              },
            ],
            cleanToken
          );
        }
      }

      if (params.fallbackTransaction) {
        const shouldWriteFallback =
          !matchedPrimaryTx ||
          (params.withdrawalRequest?.status === 'REJECTED' &&
            params.fallbackTransaction.type === 'DEPOSIT');
        if (shouldWriteFallback) {
          const txPayload = sanitizeUserTransactionForCloud(
            params.fallbackTransaction,
            targetUid,
            adminUid
          );
          if (txPayload) {
            const txDocName = buildResourceDocName(
              cfg,
              `userAccounts/${targetUid}/transactions/${txPayload.id}`
            );
            await commitWritesWithIdTokenRest(
              cfg,
              [
                {
                  update: {
                    name: txDocName,
                    fields: encodeFirestoreFields(txPayload as unknown as Record<string, unknown>),
                  },
                  updateTransforms: [
                    { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                    { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                  ],
                  currentDocument: { exists: false },
                },
              ],
              cleanToken
            );
          }
        }
      }
    }

    return adminBackupOk && parentUpdateOk;
  } catch {
    return false;
  }
}

