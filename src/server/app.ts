import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createCompressionMiddleware } from './httpCompression.ts';
import {
  ASSET_MAP,
  CLIENT_TRADE_ID_PATTERN,
  DEMO_REFILL_TARGET,
  calculateDemoRefillAmount,
  calculateDepositBonus,
  calculatePayout,
  capTransactionsPreservingWalletHistory,
  evaluateFloatingOutcome,
  getDepositedMethodIds,
  getTimeframeSeconds,
  isForexMarketOpenUtc,
  isOtcSymbol,
  isRealMarketSymbol,
  isUpDownModeEnabled,
  isValidAccountMode,
  isValidAssetSymbol,
  isValidClockExpiryTimestamp,
  isValidExpiration,
  isValidTimeframe,
  isValidTradeDurationSeconds,
  mergeActiveTradesMonotonic,
  mergeClosedTradesById,
  validateDepositForMethod,
  validateTradeOrder,
  validateWithdrawalForMethod,
  type AccountMode,
  type AccountState,
  type ActiveTrade,
  type AssetSymbol,
  type ClosedTrade,
  type ExpirationSeconds,
  type OtcSymbol,
  type Timeframe,
  type WalletTransaction,
} from '../shared/trading.ts';
import {
  buildLiveDailyLeaderboard,
  compareLeaderboardEntries,
  getLeaderboardUtcDayKey,
  getLeaderboardWindowBounds,
  isSyntheticLeaderboardUid,
  normalizeLeaderboardCountryCode,
  type CloudDailyLeaderboardRow,
  type LiveTraderParticipant,
} from '../shared/leaderboard.ts';
import {
  buildOtcControlSignature,
  computeDeterministicOtcLiveBar,
  resolveLedgerSettlementPrice,
  roundToDecimals,
} from '../shared/otcEngine.ts';
import { type Candle } from '../utils/candles.ts';
import {
  canonicalizeEmail,
  extractClientIp,
  isOwnerAdminEmail,
  isValidEmail,
  parseDeviceNameFromUserAgent,
  validateAvatarDataUrl,
  validateKycPayload,
  validateLoginInput,
  validateSignupInput,
} from '../shared/auth.ts';
import {
  applyKycRegistryToUser,
  createRememberToken,
  createSessionToken,
  createUserAsync,
  findOrCreateGoogleUser,
  findUserByEmail,
  findUserById,
  getAllUsers,
  hasRealLiveDebitOrTradeActivity,
  mergeCloudUserAccountIntoLocal,
  mergeCloudUserSubcollectionsIntoLocal,
  mergeQuotexUsersIntoLocal,
  readKycFileForUser,
  removeUserById,
  restoreOrMergeCloudTraders,
  revokeUserSessions,
  saveKycDocumentsForUser,
  saveUsersToDisk,
  setUserPasswordAsync,
  signTokenPayload,
  toPublicUserProfile,
  touchUserLedger,
  verifyPasswordAsync,
  verifyRememberToken,
  verifySessionToken,
  verifySignedTokenPayload,
  type CloudTraderImportItem,
  type QuotexUserImportItem,
  type StoredUser,
  type UserAccountData,
  type WalletLedger,
} from './authStore.ts';
import {
  getUtcDayKey,
  shouldBackfillUntradedCloudBalance,
  toWalletRequestBackupInputs,
  type CloudRestoredUserAccount,
  type CloudRestoredWalletRequest,
} from '../shared/firestorePayload.ts';
import {
  getAdminEmailOutbox,
  getEmailTransportStatus,
  issueLoginOtpChallenge,
  issuePasswordResetOtpChallenge,
  issueWithdrawOtpChallenge,
  resendLoginOtpChallenge,
  sendCompleteWithdrawEmail,
  sendDepositCompleteEmail,
  sendPendingWithdrawEmail,
  verifyLoginOtpChallenge,
  verifyPasswordResetOtpChallenge,
  verifyWithdrawOtpChallenge,
} from './emailService.ts';
import {
  fetchAdminSecurityStatusWithIdTokenRest,
  fetchAdminSecurityWithIdTokenRest,
  fetchAdminSecurityWithMetadataRest,
  fetchCloudBonusCodesRest,
  fetchCloudDailyLeaderboardRest,
  fetchCloudNotificationsRest,
  fetchCloudPaymentMethodsRest,
  fetchCloudPlatformSettingsRest,
  getCloudDatabaseConfigServer,
  lookupCloudKycRegistryRest,
  probePublicFirestoreConnectionRest,
  saveAdminSecurityWithIdTokenRest,
  verifyFirebaseIdTokenRest,
} from './firestoreRestHydrate.ts';
import { computeAvailableLiveBalance } from '../shared/quotexPersistence.ts';
import {
  atomicWriteJsonFile,
  preserveCorruptFileIfPresent,
  readJsonWithBackup,
} from './diskStorage.ts';
import { resolveFirebaseConfigPath, resolveServerDataDir } from './dataDir.ts';
import {
  buildClearCookieHeaders,
  buildCookieHeader,
  isAllowedCorsOrigin,
  isHttpsRequest,
  isSameOriginMutation,
  parseCookies,
} from './httpSecurity.ts';
import {
  addAdminNotification,
  addPaymentMethod,
  applyCloudPaymentMethods,
  applyCloudPlatformSettings,
  claimInitialAdminPasscode,
  computePlatformStats,
  createAdminToken,
  createDepositRequest,
  createWithdrawalRequest,
  deleteAdminNotification,
  deleteBonusCode,
  deletePaymentMethod,
  findBonusCodeByCode,
  findDepositByTxHash,
  getAdminCloudExportTraderById,
  getAdminCloudExportTraders,
  getAdminCloudExportWalletRequests,
  getAdminLeaderboardSettings,
  getAdminPasscodeHash,
  getAdminPasscodeStatus,
  getAdminRegisteredTraders,
  getAllAdminRequests,
  getAssetPayout,
  getAssetPayouts,
  getBonusCodes,
  getCloudSyncFlags,
  getOtcControl,
  getOtcControls,
  getOtpSecuritySettings,
  getPaymentMethods,
  getPublicNotifications,
  getRequestsForUser,
  getSettingsUpdatedAt,
  hydrateCloudAdminPasscodeHash,
  hydrateVerifiedScryptAdminPasscodeHash,
  isMarketEnabled,
  markCloudSynced,
  mergeCloudBonusCodes,
  mergeCloudNotifications,
  mergeCloudUserWalletRequestsIntoPlatform,
  readPaymentScannerFile,
  reconcileMissingApprovedDepositBalances,
  resolvePaymentMethod,
  restoreOrMergeCloudWalletRequests,
  reviewDepositRequest,
  reviewTraderKyc,
  reviewWithdrawalRequest,
  revokeAdminToken,
  updateAdminLeaderboardSettings,
  updateAllOtcControls,
  updateAssetPayouts,
  updateBonusCode,
  updateOtcControl,
  updateOtpSecuritySettings,
  updatePaymentMethod,
  upsertBonusCode,
  verifyAdminPasscode,
  verifyAdminToken,
} from './platformStore.ts';
import {
  applyWalletDeltaInSupabaseRest,
  auditUserBalanceInSupabaseRest,
  cleanupStalePendingTradesInSupabaseRest,
  deletePaymentMethodFromSupabaseRest,
  ensureUserProfileInSupabaseRest,
  extractCleanKycSubmissionFromProfileRow,
  extractDeviceNameFromProfileRow,
  extractIpAddressFromProfileRow,
  extractPasswordHashFromProfileRow,
  extractValidSupabaseHeaderConfig,
  fetchActivePendingTradesFromSupabaseRest,
  fetchAdminUsersAndWalletsFromSupabaseRest,
  fetchAdminSecurityFromSupabaseRest,
  fetchDailyLeaderboardFromSupabaseRest,
  fetchKycFileDetailedFromSupabaseRest,
  fetchKycFileFromSupabaseRest,
  fetchPaymentMethodsFromSupabaseRest,
  fetchPlatformSettingsFromSupabaseRest,
  fetchSingleProfileFromSupabaseRest,
  fetchUserProfileAndTradesFromSupabaseRest,
  getPublicSupabaseClientConfigServer,
  getServerSupabaseAdminSyncStatus,
  isServerSupabaseAdminConfigured,
  isServerSupabaseConfigured,
  openLiveTradeInSupabaseRest,
  runWithSupabaseRequestConfig,
  saveAdminSecurityToSupabaseRest,
  saveLeaderboardSettingsToSupabaseRest,
  savePaymentMethodToSupabaseRest,
  savePlatformSettingsToSupabaseRest,
  saveUserClientMetaToSupabaseRest,
  saveUserPasswordHashToSupabaseRest,
  settleTradeAtomicInSupabaseRest,
  syncAllPaymentMethodsToSupabaseRest,
  syncUserSessionStateInSupabaseRest,
  syncWalletRequestToSupabaseRest,
  syncWalletRequestToSupabaseRestDetailed,
  updateTraderKycDetailedInSupabaseRest,
  updateTraderKycInSupabaseRest,
} from './supabaseRest.ts';
import {
  ADMIN_SESSION_IDLE_TTL_MS,
  ADMIN_SESSION_MAX_TTL_MS,
  checkAdminLoginRateLimit,
  clearAdminLoginFailures,
  extractAdminClientKey,
  recordAdminLoginFailure,
} from './adminSecurity.ts';
import {
  applyExternalOtcTicks,
  broadcastExternalMarketUpdate,
  getAdminOtcExposures,
  getCombinedMarketTickers,
  getEngineCandles,
  getEngineCandlesPage,
  initializeMarketBooks,
  latestMarketPrices,
  refreshLiveFxAnchors,
  stepSimulatedMarkets,
  subscribeMarketStream,
} from './marketEngine.ts';
import {
  getOtcExternalFeedStatus,
  parseExternalQuotesPayload,
  pollExternalOtcFeed,
  recordExternalOtcTick,
  verifyIngestApiKey,
} from './otcExternalFeed.ts';
import {
  ensureFreshRealForexQuotes,
  getRealForexCandles,
  getRealForexCandlesPage,
  getRealForexLiveBar,
  getRealForexLivePrice,
  getRealForexPrevBar,
  getRealForexProviderSymbol,
  initializeRealForexEngine,
  pollRealForexMarkets,
} from './realForexEngine.ts';
import {
  adminPromoteUserToPartner,
  adminUpdatePartner,
  attributeTraderSignup,
  createCampaignLink,
  enrollOrGetPartnerForUser,
  findPartnerByUserId,
  getAdminAffiliateOverview,
  getAffiliateCloudExport,
  getPartnerDashboardData,
  getPublicAffiliateProgramOverview,
  hydrateAffiliateProgramSettingsFromCloud,
  recordLiveTradeAffiliateSettlement,
  recordReferredTraderDeposit,
  requestPartnerPayout,
  restoreOrMergeCloudAffiliates,
  reviewAffiliatePayoutRequest,
  trackReferralClick,
  updateAffiliateProgramSettings,
} from './affiliateStore.ts';
import type {
  AffiliatePartner,
  AffiliatePayoutRequest,
  AffiliateProgramSettings,
  AffiliateReferralAttribution,
} from '../shared/affiliate.ts';

interface PersistedData extends UserAccountData {
  pendingDemoTrade: boolean;
}

export interface BrokerAppContext {
  app: express.Express;
  stepMarketsOnly: () => void;
  settleTradesOnly: () => Promise<void>;
  pollExternalOtc: () => Promise<void>;
  pollRealForex: () => Promise<void>;
  refreshFxAnchors: () => Promise<void>;
}

export function normalizeServerlessApiPath(rawUrl: string): string {
  const [rawPath = '/', rawQuery = ''] = rawUrl.split('?');
  const cleanedPath = rawPath.replace(/\/{2,}/g, '/');
  let normalizedPath = cleanedPath;
  let finalQuery = rawQuery;

  const fnPrefix = '/.netlify/functions/api';
  if (normalizedPath === fnPrefix || normalizedPath === `${fnPrefix}/`) {
    normalizedPath = '/api';
  } else if (normalizedPath.startsWith(`${fnPrefix}/`)) {
    const rest = normalizedPath.slice(fnPrefix.length);
    normalizedPath = rest === '/api' || rest.startsWith('/api/') ? rest : `/api${rest}`;
  } else if (rawQuery.includes('__vercel_path=')) {
    const params = new URLSearchParams(rawQuery);
    const vercelPath = params.get('__vercel_path');
    params.delete('__vercel_path');
    finalQuery = params.toString();

    if (
      vercelPath !== null &&
      (normalizedPath === '/' ||
        normalizedPath === '/api' ||
        normalizedPath === '/api/' ||
        normalizedPath === '/api/index' ||
        normalizedPath === '/api/index/' ||
        normalizedPath.startsWith('/api/index/'))
    ) {
      const cleanedSub = vercelPath
        .replace(/\/{2,}/g, '/')
        .replace(/^\/+/, '')
        .replace(/\/+$/, '');
      if (!cleanedSub || cleanedSub === 'index') {
        normalizedPath = '/api';
      } else if (cleanedSub === 'api' || cleanedSub.startsWith('api/')) {
        normalizedPath = `/${cleanedSub}`;
      } else {
        normalizedPath = `/api/${cleanedSub}`;
      }
    }
  } else if (normalizedPath === '/api/index' || normalizedPath === '/api/index/') {
    normalizedPath = '/api';
  } else if (normalizedPath.startsWith('/api/index/')) {
    const rest = normalizedPath.slice('/api/index'.length);
    normalizedPath = rest === '/api' || rest.startsWith('/api/') ? rest : `/api${rest}`;
  } else if (normalizedPath !== '/api' && !normalizedPath.startsWith('/api/')) {
    normalizedPath = normalizedPath === '/' ? '/api' : `/api${normalizedPath.startsWith('/') ? '' : '/'}${normalizedPath}`;
  }

  return finalQuery ? `${normalizedPath}?${finalQuery}` : normalizedPath;
}

function getDataDir(): string {
  return resolveServerDataDir();
}

function getStateFile(): string {
  return path.resolve(getDataDir(), 'trading-state.json');
}

let cachedFirebaseApiKey: string | null | undefined;
function resolveCachedFirebaseApiKey(): string | null {
  const envKey = process.env.FIREBASE_API_KEY?.trim();
  if (envKey) return envKey;
  if (cachedFirebaseApiKey !== undefined) return cachedFirebaseApiKey;
  try {
    const cfgPath = resolveFirebaseConfigPath();
    if (!fs.existsSync(cfgPath)) {
      cachedFirebaseApiKey = null;
      return null;
    }
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: unknown };
    cachedFirebaseApiKey = typeof cfg.apiKey === 'string' && cfg.apiKey.trim() ? cfg.apiKey.trim() : null;
    return cachedFirebaseApiKey;
  } catch {
    cachedFirebaseApiKey = null;
    return null;
  }
}

function createInitialPersistedData(): PersistedData {
  const now = Date.now();
  return {
    activeMode: 'DEMO',
    demo: {
      balance: 9650,
      activeTrades: [],
      closedTrades: [
        {
          id: 'tr-seed-closed-1',
          symbol: 'EURUSD_OTC',
          pair: 'EUR/USD (OTC)',
          direction: 'UP',
          amount: 500,
          payoutPercent: ASSET_MAP.EURUSD_OTC.payoutPercent,
          entryPrice: 1.09125,
          closePrice: 1.09102,
          openedAt: now - 120_000,
          expiresAt: now - 90_000,
          settledAt: now - 90_000,
          durationSeconds: 30,
          outcome: 'LOST',
          profitLoss: -500,
          totalReturn: 0,
        },
      ],
      transactions: [
        {
          id: 'tx-seed-4',
          type: 'TRADE_LOSS',
          amount: -500,
          balanceAfter: 9650,
          methodOrAsset: 'EUR/USD (OTC) (UP)',
          status: 'COMPLETED',
          timestamp: now - 90_000,
          note: 'Expired out of the money (-$500.00)',
        },
        {
          id: 'tx-seed-3',
          type: 'WITHDRAWAL',
          amount: -100,
          balanceAfter: 10150,
          methodOrAsset: 'USDT (TRC-20)',
          status: 'COMPLETED',
          timestamp: now - 600_000,
          note: 'Withdrawal to TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
        },
        {
          id: 'tx-seed-2',
          type: 'DEPOSIT',
          amount: 250,
          balanceAfter: 10250,
          methodOrAsset: 'USDT (TRC-20)',
          status: 'COMPLETED',
          timestamp: now - 1200_000,
          note: 'Instant deposit via USDT (TRC-20)',
        },
        {
          id: 'tx-init-1',
          type: 'DEPOSIT',
          amount: 10000,
          balanceAfter: 10000,
          methodOrAsset: 'Demo Practice Account',
          status: 'COMPLETED',
          timestamp: now - 3600_000,
          note: 'Opening demo account funding',
        },
      ],
    },
    live: {
      balance: 0,
      activeTrades: [],
      closedTrades: [],
      transactions: [],
    },
    pendingDemoTrade: true,
  };
}

function loadState(): PersistedData {
  try {
    const dataDir = getDataDir();
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const parsed = readJsonWithBackup<Record<string, unknown>>(getStateFile());
    if (parsed) {
      if (parsed.demo && typeof parsed.demo === 'object' && parsed.live && typeof parsed.live === 'object') {
        const demo = parsed.demo as Partial<WalletLedger>;
        const live = parsed.live as Partial<WalletLedger>;
        return {
          activeMode: isValidAccountMode(parsed.activeMode) ? parsed.activeMode : 'DEMO',
          ledgerUpdatedAt:
            typeof parsed.ledgerUpdatedAt === 'number' &&
            Number.isFinite(parsed.ledgerUpdatedAt) &&
            parsed.ledgerUpdatedAt >= 0
              ? parsed.ledgerUpdatedAt
              : undefined,
          demo: {
            balance: typeof demo.balance === 'number' ? demo.balance : 10000,
            activeTrades: Array.isArray(demo.activeTrades) ? demo.activeTrades : [],
            closedTrades: Array.isArray(demo.closedTrades) ? demo.closedTrades : [],
            transactions: Array.isArray(demo.transactions) ? demo.transactions : [],
          },
          live: {
            balance: typeof live.balance === 'number' ? live.balance : 0,
            activeTrades: Array.isArray(live.activeTrades) ? live.activeTrades : [],
            closedTrades: Array.isArray(live.closedTrades) ? live.closedTrades : [],
            transactions: Array.isArray(live.transactions) ? live.transactions : [],
          },
          pendingDemoTrade: Boolean(parsed.pendingDemoTrade),
        };
      }
      if (
        typeof parsed.balance === 'number' &&
        Array.isArray(parsed.activeTrades) &&
        Array.isArray(parsed.closedTrades) &&
        Array.isArray(parsed.transactions)
      ) {
        return {
          activeMode: 'DEMO',
          demo: {
            balance: parsed.balance,
            activeTrades: parsed.activeTrades as ActiveTrade[],
            closedTrades: parsed.closedTrades as ClosedTrade[],
            transactions: parsed.transactions as WalletTransaction[],
          },
          live: {
            balance: 0,
            activeTrades: [],
            closedTrades: [],
            transactions: [],
          },
          pendingDemoTrade: Boolean(parsed.pendingDemoTrade),
        };
      }
    }
  } catch (err) {
    console.error('Failed to read persisted trading state:', err);
  }
  preserveCorruptFileIfPresent(getStateFile());
  const initial = createInitialPersistedData();
  saveState(initial);
  return initial;
}

function saveState(data: PersistedData): void {
  try {
    const dataDir = getDataDir();
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    atomicWriteJsonFile(getStateFile(), data);
  } catch (err) {
    console.error('Failed to persist trading state:', err);
  }
}

export async function createBrokerApp(
  options: { serverless?: boolean } = {}
): Promise<BrokerAppContext> {
  const isServerless = Boolean(options.serverless);
  const store: PersistedData = loadState();

  let cloudLivePendingTradesCache: ActiveTrade[] = [];
  let cloudLivePendingFetchedAt = 0;
  let cloudLivePendingInFlight: Promise<void> | null = null;
  const recentlySettledCloudTradeIds = new Map<string, number>();

  function markCloudTradeSettledLocally(tradeId: string): void {
    recentlySettledCloudTradeIds.set(tradeId, Date.now());
    cloudLivePendingTradesCache = cloudLivePendingTradesCache.filter((t) => t.id !== tradeId);
  }

  async function refreshCloudLivePendingTrades(force = false): Promise<void> {
    if (!isServerSupabaseConfigured()) return;
    const now = Date.now();
    // Poll pending live trades at most once every 15s (instead of 1.2s) to protect Supabase egress quota
    if (!force && now - cloudLivePendingFetchedAt < 15_000) return;
    if (cloudLivePendingInFlight) {
      await cloudLivePendingInFlight;
      return;
    }
    cloudLivePendingInFlight = (async () => {
      try {
        const fetched = await fetchActivePendingTradesFromSupabaseRest(Date.now());
        if (fetched !== null) {
          const pruneCutoff = Date.now() - 25_000;
          for (const [id, ts] of recentlySettledCloudTradeIds.entries()) {
            if (ts < pruneCutoff) recentlySettledCloudTradeIds.delete(id);
          }
          cloudLivePendingTradesCache = fetched.filter(
            (t) => !recentlySettledCloudTradeIds.has(t.id)
          );
          cloudLivePendingFetchedAt = Date.now();
        }
      } catch {
        // Non-fatal
      } finally {
        cloudLivePendingInFlight = null;
      }
    })();
    await cloudLivePendingInFlight;
  }

  function hasAnySteeredOtcControl(): boolean {
    const controls = getOtcControls();
    return Object.values(controls).some(
      (c) => c.enabled !== false && (c.controlMode !== 'NEUTRAL' || isUpDownModeEnabled(c))
    );
  }

  function getAllPlatformLiveActiveTrades(): ActiveTrade[] {
    const nowMs = Date.now();
    const byId = new Map<string, ActiveTrade>();
    for (const t of store.live.activeTrades) {
      if (t.expiresAt > nowMs) {
        byId.set(t.id, t);
      }
    }
    for (const u of getAllUsers()) {
      for (const t of u.account.live.activeTrades) {
        if (t.expiresAt > nowMs) {
          byId.set(t.id, t);
        }
      }
    }
    for (const t of cloudLivePendingTradesCache) {
      if (t.expiresAt > nowMs && !recentlySettledCloudTradeIds.has(t.id) && !byId.has(t.id)) {
        byId.set(t.id, t);
      }
    }
    return Array.from(byId.values());
  }

  function getLedger(target: UserAccountData, mode: AccountMode = target.activeMode): WalletLedger {
    return mode === 'LIVE' ? target.live : target.demo;
  }

  let cloudDailyLeaderboardCache: {
    dayKey: string;
    entries: CloudDailyLeaderboardRow[];
    fetchedAt: number;
  } = { dayKey: '', entries: [], fetchedAt: 0 };
  let cloudDailyLeaderboardInFlight: Promise<void> | null = null;

  async function hydrateDailyLeaderboardFromCloud(
    dayKey: string = getUtcDayKey(),
    force = false
  ): Promise<void> {
    const now = Date.now();
    if (
      !force &&
      cloudDailyLeaderboardCache.dayKey === dayKey &&
      now - cloudDailyLeaderboardCache.fetchedAt < 20_000
    ) {
      return;
    }
    if (cloudDailyLeaderboardCache.dayKey !== dayKey) {
      cloudDailyLeaderboardCache = { dayKey, entries: [], fetchedAt: 0 };
    }
    if (cloudDailyLeaderboardInFlight) {
      await cloudDailyLeaderboardInFlight;
      return;
    }
    cloudDailyLeaderboardInFlight = (async () => {
      try {
        const fetched = isServerSupabaseConfigured()
          ? (await fetchDailyLeaderboardFromSupabaseRest(dayKey)) ??
            (await fetchCloudDailyLeaderboardRest(dayKey))
          : await fetchCloudDailyLeaderboardRest(dayKey);
        if (fetched !== null) {
          cloudDailyLeaderboardCache = {
            dayKey,
            entries: fetched.filter((row) => row.dayKey === dayKey),
            fetchedAt: Date.now(),
          };
        }
      } catch {
        // Non-fatal
      } finally {
        cloudDailyLeaderboardInFlight = null;
      }
    })();
    await cloudDailyLeaderboardInFlight;
  }

  function updateCloudDailyLeaderboardCacheForUser(
    user: StoredUser,
    firebaseUid?: string,
    nowMs = Date.now()
  ): void {
    const uid = firebaseUid || userFirebaseUidByEmail.get(canonicalizeEmail(user.email));
    if (!uid) return;
    const bounds = getLeaderboardWindowBounds(nowMs);
    const currentDayKey = getLeaderboardUtcDayKey(bounds.periodStartMs);
    if (cloudDailyLeaderboardCache.dayKey !== currentDayKey) return;
    const todayLive = user.account.live.closedTrades.filter(
      (t) => t.settledAt >= bounds.periodStartMs && t.settledAt < bounds.nextResetAtMs
    );
    const normName = user.fullName.trim().toLowerCase();
    const existingCloudRow = cloudDailyLeaderboardCache.entries.find(
      (row) => row.uid === uid || row.displayName.trim().toLowerCase() === normName
    );
    if (existingCloudRow && todayLive.length < existingCloudRow.tradesCount) {
      return;
    }
    const filtered = cloudDailyLeaderboardCache.entries.filter(
      (row) => row.uid !== uid && row.displayName.trim().toLowerCase() !== normName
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
      filtered.push({
        uid,
        dayKey: currentDayKey,
        displayName: user.fullName,
        country: user.country || 'BD',
        netProfitUsd: Math.round(netProfitUsd * 100) / 100,
        tradesCount: todayLive.length,
        winCount,
        turnoverUsd: Math.round(turnoverUsd * 100) / 100,
      });
    }
    cloudDailyLeaderboardCache = {
      dayKey: currentDayKey,
      entries: filtered,
      fetchedAt: cloudDailyLeaderboardCache.fetchedAt,
    };
  }

  function computePlatformLiveLeaderboard(
    target: UserAccountData,
    userLabel: string,
    nowMs: number
  ) {
    const registeredUsers = getAllUsers();
    const matchedUser = registeredUsers.find((u) => u.account === target) ?? null;

    const dedupedUsers = new Map<
      string,
      {
        user: StoredUser;
        liveClosedTrades: ClosedTrade[];
        isCurrentUser: boolean;
      }
    >();
    for (const u of registeredUsers) {
      const emailKey = canonicalizeEmail(u.email) || u.id;
      const isCurrent = matchedUser ? u.id === matchedUser.id : false;
      const existing = dedupedUsers.get(emailKey);
      if (!existing) {
        dedupedUsers.set(emailKey, {
          user: u,
          liveClosedTrades: [...u.account.live.closedTrades],
          isCurrentUser: isCurrent,
        });
      } else {
        const mergedById = new Map(existing.liveClosedTrades.map((t) => [t.id, t]));
        for (const t of u.account.live.closedTrades) {
          if (!mergedById.has(t.id)) mergedById.set(t.id, t);
        }
        existing.liveClosedTrades = Array.from(mergedById.values());
        if (isCurrent) {
          existing.user = u;
          existing.isCurrentUser = true;
        }
      }
    }

    const bounds = getLeaderboardWindowBounds(nowMs);
    const currentDayKey = getLeaderboardUtcDayKey(nowMs);
    const cloudEntries =
      cloudDailyLeaderboardCache.dayKey === currentDayKey
        ? cloudDailyLeaderboardCache.entries
        : [];
    if (
      cloudDailyLeaderboardCache.dayKey !== currentDayKey ||
      Date.now() - cloudDailyLeaderboardCache.fetchedAt >= 120_000
    ) {
      void hydrateDailyLeaderboardFromCloud(currentDayKey);
    }

    // Build lookup so a truncated server 400-trade closedTrades slice never masks a fuller
    // cloud leaderboard_daily row (which has all UTC-day trades summed accurately).
    const cloudByUid = new Map(cloudEntries.map((r) => [r.uid, r]));
    const cloudByName = new Map(cloudEntries.map((r) => [r.displayName.trim().toLowerCase(), r]));
    const registeredNameCounts = new Map<string, number>();
    const registeredOwnedUids = new Set<string>();
    for (const entry of dedupedUsers.values()) {
      const normName = entry.user.fullName.trim().toLowerCase();
      if (normName) {
        registeredNameCounts.set(normName, (registeredNameCounts.get(normName) ?? 0) + 1);
      }
      if (entry.user.id) registeredOwnedUids.add(entry.user.id);
      const mappedUid = userFirebaseUidByEmail.get(canonicalizeEmail(entry.user.email));
      if (mappedUid) registeredOwnedUids.add(mappedUid);
    }

    const participants: LiveTraderParticipant[] = [];
    for (const entry of dedupedUsers.values()) {
      const cloudUid = userFirebaseUidByEmail.get(canonicalizeEmail(entry.user.email));
      const todayLocalCount = entry.liveClosedTrades.filter(
        (t) => t.settledAt >= bounds.periodStartMs && t.settledAt < bounds.nextResetAtMs
      ).length;
      const normEntryName = entry.user.fullName.trim().toLowerCase();
      const normEntryCountry = normalizeLeaderboardCountryCode(entry.user.country || 'BD');
      const nameCandidate = cloudByName.get(normEntryName);
      const isUniqueUnlinkedNameMatch = Boolean(
        nameCandidate &&
          !cloudUid &&
          registeredNameCounts.get(normEntryName) === 1 &&
          normalizeLeaderboardCountryCode(nameCandidate.country) === normEntryCountry &&
          (!nameCandidate.uid ||
            nameCandidate.uid === entry.user.id ||
            !registeredOwnedUids.has(nameCandidate.uid))
      );
      const matchingCloud =
        (cloudUid ? cloudByUid.get(cloudUid) : undefined) ??
        cloudByUid.get(entry.user.id) ??
        (nameCandidate &&
        (isUniqueUnlinkedNameMatch ||
          !nameCandidate.uid ||
          nameCandidate.uid === cloudUid ||
          nameCandidate.uid === entry.user.id)
          ? nameCandidate
          : undefined);
      const useCloudInstead = Boolean(matchingCloud && matchingCloud.tradesCount > todayLocalCount);
      if (useCloudInstead && !entry.isCurrentUser) {
        // Skip truncated non-current server slice so buildLiveDailyLeaderboard renders the full cloudRow directly
        continue;
      }
      const aliasUids = [
        entry.user.id,
        ...(cloudUid ? [cloudUid] : []),
        ...(matchingCloud?.uid && !isSyntheticLeaderboardUid(matchingCloud.uid) ? [matchingCloud.uid] : []),
      ];
      participants.push({
        id: entry.user.id,
        cloudUid: cloudUid ?? (isUniqueUnlinkedNameMatch ? matchingCloud?.uid : undefined),
        aliasUids,
        traderName: entry.user.fullName,
        country: entry.user.country || 'BD',
        avatarUrl: entry.user.avatarUrl || undefined,
        liveClosedTrades: useCloudInstead ? [] : entry.liveClosedTrades,
        isCurrentUser: entry.isCurrentUser,
      });
    }

    if (!matchedUser) {
      participants.push({
        id: 'guest-live',
        traderName: userLabel,
        country: 'BD',
        liveClosedTrades: target.live.closedTrades,
        isCurrentUser: true,
      });
    } else if (store.live.closedTrades.length > 0) {
      participants.push({
        id: 'guest-live',
        traderName: '#97112216',
        country: 'BD',
        liveClosedTrades: store.live.closedTrades,
        isCurrentUser: false,
      });
    }

    const built = buildLiveDailyLeaderboard(
      participants,
      nowMs,
      cloudEntries,
      getAdminLeaderboardSettings()
    );

    // Ensure any participant whose truncated server list was bypassed still displays the exact
    // cloud row (with isCurrentUser preserved cleanly).
    const patchedEntries = built.entries.map((row) => {
      if (!row.isCurrentUser || row.tradesCount > 0) return row;
      const matchingParticipant = matchedUser
        ? cloudByUid.get(userFirebaseUidByEmail.get(canonicalizeEmail(matchedUser.email)) || '') ??
          cloudByUid.get(matchedUser.id) ??
          cloudByName.get(matchedUser.fullName.trim().toLowerCase())
        : undefined;
      if (!matchingParticipant || matchingParticipant.tradesCount <= 0) return row;
      const winRate =
        Math.round((matchingParticipant.winCount / matchingParticipant.tradesCount) * 1000) / 10;
      const netProfit = Math.round(matchingParticipant.netProfitUsd * 100) / 100;
      return {
        ...row,
        tradesCount: matchingParticipant.tradesCount,
        winRate,
        netProfit,
        grossProfit24h: netProfit > 0 ? netProfit : 0,
        grossLoss24h: netProfit < 0 ? Math.abs(netProfit) : 0,
      };
    });
    const patchedCurrentUser = patchedEntries.find(
      (e) => e.isCurrentUser && e.tradesCount > 0 && e.netProfit > 0
    );
    const patchedCurrentName = patchedCurrentUser
      ? patchedCurrentUser.traderName.trim().toLowerCase()
      : '';
    const patchedCurrentCountry = patchedCurrentUser
      ? normalizeLeaderboardCountryCode(patchedCurrentUser.country)
      : '';
    const dedupedPatchedEntries = patchedCurrentUser
      ? patchedEntries.filter((e) => {
          if (e.isCurrentUser) return true;
          if (e.traderName.trim().toLowerCase() !== patchedCurrentName) return true;
          if (isSyntheticLeaderboardUid(e.uid)) return false;
          if (
            normalizeLeaderboardCountryCode(e.country) === patchedCurrentCountry &&
            Math.abs(e.netProfit - patchedCurrentUser.netProfit) < 0.01
          ) {
            return false;
          }
          return true;
        })
      : patchedEntries;
    const winners = dedupedPatchedEntries
      .filter((e) => e.tradesCount > 0 && e.netProfit > 0)
      .sort(compareLeaderboardEntries)
      .map((entry, idx) => ({ ...entry, rank: idx + 1 }));
    const others = dedupedPatchedEntries
      .filter((e) => !(e.tradesCount > 0 && e.netProfit > 0))
      .sort(compareLeaderboardEntries)
      .map((entry) => ({ ...entry, rank: 0 }));

    return {
      ...built,
      entries: [...winners, ...others],
    };
  }

  function toAccountState(target: UserAccountData = store, userLabel = 'You (Active Trader)'): AccountState {
    const activeMode = target.activeMode;
    const ledger = getLedger(target, activeMode);
    const nowMs = Date.now();
    const dailyBoard = computePlatformLiveLeaderboard(target, userLabel, nowMs);
    return {
      accountMode: activeMode,
      balance: Number.isFinite(ledger.balance) ? Math.max(0, Math.round(ledger.balance * 100) / 100) : 0,
      demoBalance: Math.round(target.demo.balance * 100) / 100,
      liveBalance: Math.round(target.live.balance * 100) / 100,
      activeTrades: ledger.activeTrades,
      closedTrades: ledger.closedTrades,
      transactions: ledger.transactions,
      leaderboard: dailyBoard.entries,
      leaderboardResetAt: dailyBoard.resetAtMs,
      leaderboardSettings: getAdminLeaderboardSettings(),
      payouts: getAssetPayouts(),
      otcControls: getOtcControls(),
      paymentMethods: getPaymentMethods(),
      ledgerUpdatedAt: target.ledgerUpdatedAt ?? 0,
      settingsUpdatedAt: getSettingsUpdatedAt(),
      serverTime: nowMs,
    };
  }

  interface ClientSettledTradeHint {
    id?: unknown;
    symbol?: unknown;
    entryPrice?: unknown;
    closePrice?: unknown;
    settledAt?: unknown;
  }

  async function getAuthoritativePrice(
    symbol: AssetSymbol,
    clientHint?: number,
    forceFreshReal = false
  ): Promise<number> {
    const decimals = ASSET_MAP[symbol]?.decimals ?? 4;
    if (isRealMarketSymbol(symbol)) {
      const liveReal = await getRealForexLivePrice(symbol, forceFreshReal);
      if (typeof liveReal === 'number' && Number.isFinite(liveReal) && liveReal > 0) {
        if (
          typeof clientHint === 'number' &&
          Number.isFinite(clientHint) &&
          clientHint > 0 &&
          Math.abs(clientHint - liveReal) / liveReal <= 0.002
        ) {
          const synced = roundToDecimals(clientHint, decimals);
          latestMarketPrices[symbol] = synced;
          return synced;
        }
        latestMarketPrices[symbol] = liveReal;
        return roundToDecimals(liveReal, decimals);
      }
    }
    const cached = latestMarketPrices[symbol];
    if (
      isOtcSymbol(symbol) &&
      getOtcExternalFeedStatus().mode !== 'EXTERNAL_API_LIVE' &&
      typeof clientHint === 'number' &&
      Number.isFinite(clientHint) &&
      clientHint > 0
    ) {
      const refPrice =
        typeof cached === 'number' && Number.isFinite(cached) && cached > 0
          ? cached
          : ASSET_MAP[symbol]?.basePrice ?? clientHint;
      if (refPrice > 0 && Math.abs(clientHint - refPrice) / refPrice <= 0.004) {
        const synced = roundToDecimals(clientHint, decimals);
        latestMarketPrices[symbol] = synced;
        return synced;
      }
    }
    if (typeof cached === 'number' && Number.isFinite(cached) && cached > 0) {
      return roundToDecimals(cached, decimals);
    }
    if (typeof clientHint === 'number' && Number.isFinite(clientHint) && clientHint > 0) {
      return roundToDecimals(clientHint, decimals);
    }
    return ASSET_MAP[symbol]?.basePrice ?? 1;
  }

  async function settleExpiredTradesForLedger(
    ledger: WalletLedger,
    accountMode: AccountMode,
    clientPrices?: Partial<Record<AssetSymbol, number>>,
    userId?: string,
    options?: {
      graceMs?: number;
      clientSettledTrades?: readonly ClientSettledTradeHint[];
    }
  ): Promise<ClosedTrade[]> {
    const now = Date.now();
    const graceMs = options?.graceMs ?? 0;
    const clientSettledMap = new Map<string, number>();
    if (Array.isArray(options?.clientSettledTrades)) {
      for (const item of options.clientSettledTrades) {
        if (
          item &&
          typeof item.id === 'string' &&
          typeof item.closePrice === 'number' &&
          Number.isFinite(item.closePrice) &&
          item.closePrice > 0
        ) {
          clientSettledMap.set(item.id, item.closePrice);
        }
      }
    }

    const expired = ledger.activeTrades.filter((t) => {
      if (clientSettledMap.has(t.id)) {
        return t.expiresAt <= now;
      }
      return t.expiresAt + graceMs <= now;
    });

    const newlyClosed: ClosedTrade[] = [];
    const newTransactions: WalletTransaction[] = [];

    if (expired.length > 0) {
      const platformLiveSnapshot = accountMode === 'LIVE' ? getAllPlatformLiveActiveTrades() : [];
      const symbolsToFetch = Array.from(new Set(expired.map((t) => t.symbol)));
      const resolvedPrices: Record<string, number> = {};
      await Promise.all(
        symbolsToFetch.map(async (sym) => {
          if (!isValidAssetSymbol(sym)) {
            resolvedPrices[sym as string] =
              clientPrices?.[sym] ?? expired.find((t) => t.symbol === sym)?.entryPrice ?? 1;
            return;
          }
          const decimals = ASSET_MAP[sym].decimals;
          let basePrice = await getAuthoritativePrice(sym, clientPrices?.[sym], isRealMarketSymbol(sym));
          if (!isOtcSymbol(sym)) {
            resolvedPrices[sym] = roundToDecimals(basePrice, decimals);
            latestMarketPrices[sym] = resolvedPrices[sym];
            return;
          }
          const clientHint = clientPrices?.[sym];
          const control = getOtcControl(sym);
          if (
            (isServerless ||
              (control.controlMode === 'NEUTRAL' && !isUpDownModeEnabled(control)) ||
              !control.enabled) &&
            getOtcExternalFeedStatus().mode !== 'EXTERNAL_API_LIVE' &&
            typeof clientHint === 'number' &&
            Number.isFinite(clientHint) &&
            clientHint > 0 &&
            basePrice > 0 &&
            Math.abs(clientHint - basePrice) / basePrice <= 0.006
          ) {
            basePrice = roundToDecimals(clientHint, decimals);
          }
          const symExpired = expired.filter((t) => t.symbol === sym);
          const symLiveActive = platformLiveSnapshot.filter((t) => t.symbol === sym);
          const settledPrice = resolveLedgerSettlementPrice({
            accountMode,
            symbol: sym,
            livePrice: basePrice,
            expiringTrades: symExpired,
            allLiveActiveTrades: symLiveActive.length > 0 ? symLiveActive : symExpired,
            control,
          });
          resolvedPrices[sym] = roundToDecimals(settledPrice, decimals);
        })
      );

      const expiredIdSet = new Set(expired.map((t) => t.id));
      const existingClosedIds = new Set(ledger.closedTrades.map((t) => t.id));
      const processedInBatch = new Set<string>();
      const remainingActive: ActiveTrade[] = [];

      for (const trade of ledger.activeTrades) {
        if (!expiredIdSet.has(trade.id)) {
          remainingActive.push(trade);
          continue;
        }
        // Prevent duplicate settlement or double-crediting if trade was already closed
        if (existingClosedIds.has(trade.id) || processedInBatch.has(trade.id)) {
          continue;
        }
        processedInBatch.add(trade.id);
        const decimals = isValidAssetSymbol(trade.symbol) ? ASSET_MAP[trade.symbol].decimals : 4;
        const authoritativeClose =
          resolvedPrices[trade.symbol] ?? latestMarketPrices[trade.symbol] ?? trade.entryPrice;
        let closePrice = authoritativeClose;
        const hintedClose = clientSettledMap.get(trade.id);
        if (
          typeof hintedClose === 'number' &&
          Number.isFinite(hintedClose) &&
          hintedClose > 0 &&
          authoritativeClose > 0 &&
          Math.abs(hintedClose - authoritativeClose) / authoritativeClose <= 0.015
        ) {
          const roundedHint = roundToDecimals(hintedClose, decimals);
          if (isValidAssetSymbol(trade.symbol) && isOtcSymbol(trade.symbol)) {
            const control = getOtcControl(trade.symbol);
            if (control.enabled && (control.controlMode !== 'NEUTRAL' || isUpDownModeEnabled(control))) {
              closePrice = roundToDecimals(
                resolveLedgerSettlementPrice({
                  accountMode,
                  symbol: trade.symbol,
                  livePrice: roundedHint,
                  expiringTrades: [trade],
                  allLiveActiveTrades:
                    platformLiveSnapshot.length > 0 ? platformLiveSnapshot : [trade],
                  control,
                }),
                decimals
              );
            } else {
              closePrice = roundedHint;
            }
          } else {
            closePrice = roundedHint;
          }
        }

        const outcomeResult = evaluateFloatingOutcome(
          trade.direction,
          trade.entryPrice,
          closePrice,
          trade.amount,
          trade.payoutPercent
        );

        const safeCurrentBalance = Number.isFinite(ledger.balance) ? ledger.balance : 0;
        const balanceDelta =
          trade.stakeDeducted === false ? outcomeResult.profitLoss : outcomeResult.totalReturn;
        ledger.balance = Math.max(0, Math.round((safeCurrentBalance + balanceDelta) * 100) / 100);

        const closed: ClosedTrade = {
          ...trade,
          closePrice,
          settledAt: now,
          outcome: outcomeResult.outcome,
          profitLoss: outcomeResult.profitLoss,
          totalReturn: outcomeResult.totalReturn,
        };
        newlyClosed.push(closed);
        if (accountMode === 'LIVE' && userId) {
          recordLiveTradeAffiliateSettlement({
            traderUserId: userId,
            amount: closed.amount,
            outcome: closed.outcome,
            profitLoss: closed.profitLoss,
            pair: closed.pair,
          });
        }

        const txType =
          outcomeResult.outcome === 'WON'
            ? 'TRADE_WIN'
            : outcomeResult.outcome === 'TIE'
              ? 'TRADE_TIE'
              : 'TRADE_LOSS';
        newTransactions.push({
          id: `tx-${crypto.randomUUID()}`,
          type: txType,
          amount: outcomeResult.outcome === 'LOST' ? -trade.amount : outcomeResult.totalReturn,
          balanceAfter: ledger.balance,
          methodOrAsset: `${trade.pair} (${trade.direction})`,
          status: 'COMPLETED',
          timestamp: now,
          note:
            outcomeResult.outcome === 'WON'
              ? `Won +$${outcomeResult.profitLoss.toFixed(2)} payout`
              : outcomeResult.outcome === 'TIE'
                ? 'Tie refund returned to balance'
                : `Expired out of the money (-$${trade.amount.toFixed(2)})`,
        });
      }

      for (const closed of newlyClosed) {
        markCloudTradeSettledLocally(closed.id);
      }
      ledger.activeTrades = remainingActive;
      ledger.closedTrades = [...newlyClosed.reverse(), ...ledger.closedTrades].slice(0, 400);
      ledger.transactions = capTransactionsPreservingWalletHistory([
        ...newTransactions.reverse(),
        ...ledger.transactions,
      ]);
    }

    // Reconcile trades that background sweep settled within the last 30s before POST /api/trades/settle arrived
    if (accountMode === 'LIVE' && clientSettledMap.size > 0) {
      const freshlySettledIds = new Set(newlyClosed.map((t) => t.id));
      for (let i = 0; i < ledger.closedTrades.length; i += 1) {
        const closed = ledger.closedTrades[i];
        if (freshlySettledIds.has(closed.id)) continue;
        const hintedClose = clientSettledMap.get(closed.id);
        if (typeof hintedClose !== 'number') continue;
        if (now - closed.settledAt > 30_000) continue;
        const refPrice = closed.closePrice > 0 ? closed.closePrice : closed.entryPrice;
        if (refPrice <= 0 || Math.abs(hintedClose - refPrice) / refPrice > 0.015) continue;

        const decimals = isValidAssetSymbol(closed.symbol) ? ASSET_MAP[closed.symbol].decimals : 4;
        const roundedHint = roundToDecimals(hintedClose, decimals);
        let finalClosePrice = roundedHint;
        if (isValidAssetSymbol(closed.symbol) && isOtcSymbol(closed.symbol)) {
          const control = getOtcControl(closed.symbol);
          if (control.enabled && (control.controlMode !== 'NEUTRAL' || isUpDownModeEnabled(control))) {
            finalClosePrice = roundToDecimals(
              resolveLedgerSettlementPrice({
                accountMode,
                symbol: closed.symbol,
                livePrice: roundedHint,
                expiringTrades: [closed],
                allLiveActiveTrades: [closed],
                control,
              }),
              decimals
            );
          }
        }
        const nextOutcome = evaluateFloatingOutcome(
          closed.direction,
          closed.entryPrice,
          finalClosePrice,
          closed.amount,
          closed.payoutPercent
        );
        if (
          finalClosePrice === closed.closePrice &&
          nextOutcome.outcome === closed.outcome &&
          nextOutcome.totalReturn === closed.totalReturn
        ) {
          continue;
        }

        const returnDelta = Math.round((nextOutcome.totalReturn - closed.totalReturn) * 100) / 100;
        ledger.balance = Math.max(0, Math.round((ledger.balance + returnDelta) * 100) / 100);
        const updatedClosed: ClosedTrade = {
          ...closed,
          closePrice: finalClosePrice,
          outcome: nextOutcome.outcome,
          profitLoss: nextOutcome.profitLoss,
          totalReturn: nextOutcome.totalReturn,
        };
        ledger.closedTrades[i] = updatedClosed;
        newlyClosed.push(updatedClosed);

        const expectedMethod = `${closed.pair} (${closed.direction})`;
        const txIdx = ledger.transactions.findIndex(
          (tx) =>
            tx.type.startsWith('TRADE_') &&
            tx.methodOrAsset === expectedMethod &&
            Math.abs(tx.timestamp - closed.settledAt) <= 2_000
        );
        if (txIdx !== -1) {
          const nextTxType =
            nextOutcome.outcome === 'WON'
              ? 'TRADE_WIN'
              : nextOutcome.outcome === 'TIE'
                ? 'TRADE_TIE'
                : 'TRADE_LOSS';
          ledger.transactions[txIdx] = {
            ...ledger.transactions[txIdx],
            type: nextTxType,
            amount: nextOutcome.outcome === 'LOST' ? -closed.amount : nextOutcome.totalReturn,
            balanceAfter: ledger.balance,
            note:
              nextOutcome.outcome === 'WON'
                ? `Won +$${nextOutcome.profitLoss.toFixed(2)} payout`
                : nextOutcome.outcome === 'TIE'
                  ? 'Tie refund returned to balance'
                  : `Expired out of the money (-$${closed.amount.toFixed(2)})`,
          };
        }
      }
    }

    return newlyClosed;
  }

  async function settleExpiredTradesForAccount(
    target: UserAccountData,
    persist: () => void,
    clientPrices?: Partial<Record<AssetSymbol, number>>,
    userId?: string,
    options?: {
      graceMs?: number;
      clientSettledTrades?: readonly ClientSettledTradeHint[];
    }
  ): Promise<{
    changed: boolean;
    newlyClosedDemo: ClosedTrade[];
    newlyClosedLive: ClosedTrade[];
  }> {
    const newlyClosedDemo = await settleExpiredTradesForLedger(
      target.demo,
      'DEMO',
      clientPrices,
      undefined,
      { graceMs: options?.graceMs }
    );
    const newlyClosedLive = await settleExpiredTradesForLedger(
      target.live,
      'LIVE',
      clientPrices,
      userId,
      options
    );
    if (newlyClosedDemo.length > 0 || newlyClosedLive.length > 0) {
      if (
        newlyClosedLive.length > 0 ||
        target.live.balance > 0 ||
        hasRealLiveDebitOrTradeActivity(target)
      ) {
        touchUserLedger(target);
      }
      if (newlyClosedLive.length > 0 && userId) {
        const matched = findUserById(userId);
        if (matched) {
          updateCloudDailyLeaderboardCacheForUser(matched);
        }
      }
      persist();
      return { changed: true, newlyClosedDemo, newlyClosedLive };
    }
    return { changed: false, newlyClosedDemo: [], newlyClosedLive: [] };
  }

  async function settleExpiredTrades(
    clientPrices?: Partial<Record<AssetSymbol, number>>,
    graceMs = 0
  ): Promise<void> {
    await settleExpiredTradesForAccount(store, () => saveState(store), clientPrices, undefined, {
      graceMs,
    });
    let usersDirty = false;
    for (const user of getAllUsers()) {
      const settlement = await settleExpiredTradesForAccount(
        user.account,
        () => {
          usersDirty = true;
        },
        clientPrices,
        user.id,
        { graceMs }
      );
      if (settlement.changed) usersDirty = true;
    }
    if (usersDirty) saveUsersToDisk();
  }

  const CORS_ALLOWED_ORIGINS = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  function checkRequestSameOriginMutation(req: express.Request): boolean {
    return isSameOriginMutation({
      method: req.method,
      headers: req.headers,
      appUrl: process.env.APP_URL,
      extraAllowedOrigins: CORS_ALLOWED_ORIGINS,
    });
  }

  function checkRequestIsHttps(req: express.Request): boolean {
    return isHttpsRequest({
      secure: req.secure,
      headers: req.headers,
    });
  }

  function resolveSessionUser(req: express.Request): {
    user: StoredUser | null;
    viaRememberCookie: boolean;
    hasValidSessionCookie: boolean;
  } {
    const userAuthHeader = req.headers['x-user-authorization'];
    if (typeof userAuthHeader === 'string' && userAuthHeader.startsWith('Bearer ')) {
      const token = userAuthHeader.slice(7).trim();
      const userId = verifySessionToken(token);
      if (userId) {
        const matched = findUserById(userId) ?? null;
        if (matched) {
          return { user: matched, viaRememberCookie: false, hasValidSessionCookie: true };
        }
      }
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      const userId = verifySessionToken(token);
      if (userId) {
        const matched = findUserById(userId) ?? null;
        if (matched) {
          return { user: matched, viaRememberCookie: false, hasValidSessionCookie: true };
        }
      }
    }

    const cookies = parseCookies(req.headers.cookie);
    if (!checkRequestSameOriginMutation(req)) {
      return { user: null, viaRememberCookie: false, hasValidSessionCookie: false };
    }

    const sessionToken = cookies.ot_session;
    if (sessionToken) {
      const userId = verifySessionToken(sessionToken);
      if (userId) {
        const matched = findUserById(userId) ?? null;
        if (matched) {
          return { user: matched, viaRememberCookie: false, hasValidSessionCookie: true };
        }
      }
    }

    const rememberToken = cookies.ot_remember;
    if (rememberToken) {
      const userId = verifyRememberToken(rememberToken);
      if (userId) {
        const matched = findUserById(userId) ?? null;
        if (matched) {
          return { user: matched, viaRememberCookie: true, hasValidSessionCookie: false };
        }
      }
    }

    const fbRestoredUser = verifiedFirebaseRequestUser.get(req) ?? null;
    if (fbRestoredUser) {
      return { user: fbRestoredUser, viaRememberCookie: false, hasValidSessionCookie: true };
    }

    return { user: null, viaRememberCookie: false, hasValidSessionCookie: false };
  }

  function resolveAdminOwnerSession(req: express.Request): StoredUser | null {
    const { user } = resolveSessionUser(req);
    if (!user || !isOwnerAdminEmail(user.email)) {
      return null;
    }
    return user;
  }

  function setUserAuthCookies(
    req: express.Request,
    res: express.Response,
    sessionToken: string,
    rememberToken?: string
  ): void {
    const isHttps = checkRequestIsHttps(req);
    res.append(
      'Set-Cookie',
      buildCookieHeader({
        name: 'ot_session',
        value: sessionToken,
        isHttps,
        maxAgeSeconds: 7 * 24 * 60 * 60,
      })
    );
    if (rememberToken) {
      res.append(
        'Set-Cookie',
        buildCookieHeader({
          name: 'ot_remember',
          value: rememberToken,
          isHttps,
          maxAgeSeconds: 90 * 24 * 60 * 60,
        })
      );
    }
  }

  function clearUserAuthCookies(req: express.Request, res: express.Response): void {
    const isHttps = checkRequestIsHttps(req);
    for (const header of buildClearCookieHeaders({ name: 'ot_session', isHttps })) {
      res.append('Set-Cookie', header);
    }
    for (const header of buildClearCookieHeaders({ name: 'ot_remember', isHttps })) {
      res.append('Set-Cookie', header);
    }
  }

  function setAdminSessionCookie(req: express.Request, res: express.Response, token: string): void {
    const isHttps = checkRequestIsHttps(req);
    res.append(
      'Set-Cookie',
      buildCookieHeader({
        name: 'ot_admin',
        value: token,
        isHttps,
        maxAgeSeconds: Math.floor(ADMIN_SESSION_MAX_TTL_MS / 1000),
      })
    );
  }

  function clearAdminSessionCookie(req: express.Request, res: express.Response): void {
    const isHttps = checkRequestIsHttps(req);
    res.append(
      'Set-Cookie',
      buildCookieHeader({
        name: 'ot_admin',
        value: '',
        isHttps,
        maxAgeSeconds: 0,
      })
    );
  }

  function getActiveAccountContext(req: express.Request): {
    user: StoredUser | null;
    account: UserAccountData;
    ledger: WalletLedger;
    persist: () => void;
    label: string;
    viaRememberCookie: boolean;
  } {
    const resolved = resolveSessionUser(req);
    if (resolved.user) {
      return {
        user: resolved.user,
        account: resolved.user.account,
        ledger: getLedger(resolved.user.account),
        persist: () => saveUsersToDisk(),
        label: resolved.user.fullName,
        viaRememberCookie: resolved.viaRememberCookie,
      };
    }
    return {
      user: null,
      account: store,
      ledger: getLedger(store),
      persist: () => saveState(store),
      label: 'You (Guest Trader)',
      viaRememberCookie: false,
    };
  }

  const verifiedFirebaseRequestUser = new WeakMap<express.Request, StoredUser>();
  const verifiedFirebaseRequestAuth = new WeakMap<
    express.Request,
    { uid: string; idToken: string }
  >();
  const userFirebaseUidByEmail = new Map<string, string>();
  const userCloudHydrationCache = new Map<string, number>();
  const inFlightUserCloudHydrations = new Map<string, Promise<void>>();

  let adminSecurityCloudSynced = false;

  async function syncAdminSecurityWithCloud(
    req?: express.Request
  ): Promise<{ configured: boolean; restoredFromCloud: boolean; backedUpToCloud: boolean }> {
    let status = getAdminPasscodeStatus();
    const fbAuth = req ? verifiedFirebaseRequestAuth.get(req) : undefined;
    let restoredFromCloud = false;
    let backedUpToCloud = false;

    if (!status.configured) {
      if (fbAuth?.idToken) {
        const res = await fetchAdminSecurityStatusWithIdTokenRest(fbAuth.idToken).catch(
          () => ({ status: 'error' as const })
        );
        if (res.status === 'found') {
          hydrateCloudAdminPasscodeHash(res.passcodeHash);
          adminSecurityCloudSynced = true;
          restoredFromCloud = true;
        }
      }
      if (!getAdminPasscodeStatus().configured && (!isServerless || !fbAuth?.idToken)) {
        const fromMeta = await fetchAdminSecurityWithMetadataRest().catch(() => null);
        if (fromMeta?.passcodeHash) {
          hydrateCloudAdminPasscodeHash(fromMeta.passcodeHash);
          adminSecurityCloudSynced = true;
          restoredFromCloud = true;
        }
      }
      if (!getAdminPasscodeStatus().configured && isServerSupabaseConfigured()) {
        const fromSupabase = await fetchAdminSecurityFromSupabaseRest().catch(() => null);
        if (fromSupabase?.passcodeHash) {
          hydrateCloudAdminPasscodeHash(fromSupabase.passcodeHash);
          adminSecurityCloudSynced = true;
          restoredFromCloud = true;
        }
      }
      status = getAdminPasscodeStatus();
      return { configured: status.configured, restoredFromCloud, backedUpToCloud };
    }

    const localHash = getAdminPasscodeHash();
    if (!adminSecurityCloudSynced && localHash) {
      if (fbAuth?.idToken) {
        const saveRes = await saveAdminSecurityWithIdTokenRest(
          fbAuth.idToken,
          localHash,
          fbAuth.uid
        ).catch(() => 'failed' as const);
        if (saveRes === 'saved') {
          adminSecurityCloudSynced = true;
          backedUpToCloud = true;
        } else if (saveRes === 'already_exists') {
          adminSecurityCloudSynced = true;
        }
      }
      if (isServerSupabaseConfigured()) {
        const sbSave = await saveAdminSecurityToSupabaseRest(localHash).catch(
          () => 'failed' as const
        );
        if (sbSave === 'saved') {
          adminSecurityCloudSynced = true;
          backedUpToCloud = true;
        } else if (sbSave === 'already_exists') {
          adminSecurityCloudSynced = true;
        }
      }
    }

    return {
      configured: status.configured,
      restoredFromCloud,
      backedUpToCloud,
    };
  }

  function applySupabaseSnapshotToUser(
    user: StoredUser,
    sbSnapshot: NonNullable<Awaited<ReturnType<typeof fetchUserProfileAndTradesFromSupabaseRest>>>
  ): void {
    if (sbSnapshot.deposits.length > 0 || sbSnapshot.withdrawals.length > 0) {
      mergeCloudUserWalletRequestsIntoPlatform(
        user,
        sbSnapshot.deposits,
        sbSnapshot.withdrawals
      );
    }
    const sbUpdatedAt = sbSnapshot.account.ledgerUpdatedAt ?? 0;
    const localUpdatedAt = user.account.ledgerUpdatedAt ?? 0;
    const hasActiveSbWithdrawals = sbSnapshot.withdrawals.some((w) => w.status !== 'REJECTED');
    const isUntradedZeroSbSnapshot = shouldBackfillUntradedCloudBalance({
      cloudLiveBalance: sbSnapshot.account.liveBalance,
      cloudWins: sbSnapshot.wins,
      cloudLosses: sbSnapshot.losses,
      cloudTotalTurnover: sbSnapshot.totalTurnover,
      cloudClosedTradesCount: sbSnapshot.liveClosedTrades.length,
      cloudPendingLiveTradesCount: sbSnapshot.pendingLiveTrades.length,
      hasActiveCloudWithdrawals: hasActiveSbWithdrawals,
      authoritativeLocalLiveBalance: user.account.live.balance,
      localClosedTradesCount: user.account.live.closedTrades.length,
    });
    const sbHasTradesOrActivity =
      sbSnapshot.wins + sbSnapshot.losses > 0 ||
      sbSnapshot.liveClosedTrades.length > 0 ||
      sbSnapshot.pendingLiveTrades.length > 0 ||
      sbSnapshot.totalTurnover > 0;
    const snapNowMs = Date.now();
    const sbPendingIds = new Set(sbSnapshot.pendingLiveTrades.map((t) => t.id));
    const localHasNewerPendingTrades = user.account.live.activeTrades.some(
      (t) =>
        !recentlySettledCloudTradeIds.has(t.id) &&
        !sbPendingIds.has(t.id) &&
        t.expiresAt > snapNowMs - 5_000
    );
    const localHasMoreTradesAndNewer =
      localUpdatedAt > sbUpdatedAt &&
      user.account.live.closedTrades.length > sbSnapshot.liveClosedTrades.length;
    const preferServerSupabase =
      isServerSupabaseAdminConfigured() &&
      !isUntradedZeroSbSnapshot &&
      !localHasNewerPendingTrades;
    const shouldAdoptSbState =
      !isUntradedZeroSbSnapshot &&
      (preferServerSupabase ||
        localUpdatedAt === 0 ||
        sbUpdatedAt >= localUpdatedAt ||
        (sbHasTradesOrActivity && !localHasMoreTradesAndNewer && !localHasNewerPendingTrades));

    const mergedClosedMap = new Map<string, ClosedTrade>();
    if (shouldAdoptSbState) {
      for (const t of sbSnapshot.liveClosedTrades) mergedClosedMap.set(t.id, t);
      for (const t of user.account.live.closedTrades) {
        if (!mergedClosedMap.has(t.id) && t.settledAt > sbUpdatedAt) {
          mergedClosedMap.set(t.id, t);
        }
      }
      user.account.live.closedTrades = Array.from(mergedClosedMap.values())
        .sort((a, b) => b.settledAt - a.settledAt)
        .slice(0, 500);
    } else {
      for (const t of user.account.live.closedTrades) mergedClosedMap.set(t.id, t);
      for (const t of sbSnapshot.liveClosedTrades) mergedClosedMap.set(t.id, t);
      const mergedClosed = Array.from(mergedClosedMap.values())
        .sort((a, b) => b.settledAt - a.settledAt)
        .slice(0, 500);
      if (mergedClosed.length > 0) {
        user.account.live.closedTrades = mergedClosed;
      }
    }
    const allClosedIds = new Set(user.account.live.closedTrades.map((t) => t.id));

    if (shouldAdoptSbState) {
      const normalizedIncoming = sbSnapshot.pendingLiveTrades.map((t) => ({
        ...t,
        stakeDeducted: true,
      }));
      const mergedActive = mergeActiveTradesMonotonic({
        incoming: normalizedIncoming,
        existing: user.account.live.activeTrades,
        closedIds: allClosedIds,
        failedIds: new Set(recentlySettledCloudTradeIds.keys()),
        nowMs: snapNowMs,
        expiryGraceMs: 5_000,
      });
      user.account.live.activeTrades = mergedActive.activeTrades;
      if (mergedActive.retainedMissingCount === 0) {
        user.account.live.balance = computeAvailableLiveBalance(
          sbSnapshot.account.liveBalance,
          user.account.live.activeTrades
        );
      }
      user.account.demo.balance = sbSnapshot.account.demoBalance;
      const keepLiveMode =
        sbSnapshot.account.activeMode === 'DEMO' &&
        user.account.activeMode === 'LIVE' &&
        (localUpdatedAt > sbUpdatedAt ||
          mergedActive.retainedMissingCount > 0 ||
          localHasNewerPendingTrades ||
          user.account.live.activeTrades.some((t) => t.expiresAt > snapNowMs - 5_000));
      user.account.activeMode = keepLiveMode ? 'LIVE' : sbSnapshot.account.activeMode;
      user.account.ledgerUpdatedAt = Math.max(localUpdatedAt, sbUpdatedAt);
    } else {
      user.account.live.activeTrades = user.account.live.activeTrades.filter(
        (t) => !allClosedIds.has(t.id)
      );
    }
    if (sbSnapshot.transactions.length > 0) {
      mergeCloudUserSubcollectionsIntoLocal(user, {
        transactions: sbSnapshot.transactions,
        demoClosedTrades: [],
        liveClosedTrades: [],
      });
    }
    const sbLiveCount = Math.max(
      sbSnapshot.wins + sbSnapshot.losses + sbSnapshot.pendingLiveTrades.length,
      sbSnapshot.liveClosedTrades.length + sbSnapshot.pendingLiveTrades.length
    );
    if (sbLiveCount > (user.account.cloudLiveTradesCount ?? 0)) {
      user.account.cloudLiveTradesCount = sbLiveCount;
    }
    if (sbSnapshot.totalTurnover > (user.account.cloudTotalTurnover ?? 0)) {
      user.account.cloudTotalTurnover = sbSnapshot.totalTurnover;
    }
    saveUsersToDisk();
  }

  function invalidateUserCloudHydrationCache(
    user: StoredUser | null,
    req?: express.Request
  ): void {
    if (req) {
      const fbAuth = verifiedFirebaseRequestAuth.get(req);
      if (fbAuth?.uid) userCloudHydrationCache.delete(fbAuth.uid);
    }
    if (!user) return;
    userCloudHydrationCache.delete(user.id);
    const mappedUid = userFirebaseUidByEmail.get(canonicalizeEmail(user.email));
    if (mappedUid) userCloudHydrationCache.delete(mappedUid);
  }

  async function persistTradeMutationToCloudIfVerified(
    req: express.Request,
    user: StoredUser | null,
    _newlyClosedDemo: readonly ClosedTrade[] = [],
    newlyClosedLive: readonly ClosedTrade[] = [],
    awaitInForeground = isServerless || newlyClosedLive.length > 0,
    options?: { skipPendingTradesOverwrite?: boolean }
  ): Promise<void> {
    if (!user) return;
    const auth = verifiedFirebaseRequestAuth.get(req);
    if (newlyClosedLive.length > 0) {
      updateCloudDailyLeaderboardCacheForUser(user, auth?.uid);
    }
    if (!isServerSupabaseConfigured()) return;
    const targetUid =
      auth?.uid || userFirebaseUidByEmail.get(canonicalizeEmail(user.email)) || user.id;
    const depositedMethodIds = getDepositedMethodIds(
      getPaymentMethods(),
      getRequestsForUser(user.id, user.email).deposits,
      user.account.live.transactions
    );
    const syncTask = (async () => {
      let allSettledInSql = true;
      if (newlyClosedLive.length > 0) {
        let latestSbBalance: number | undefined;
        for (const trade of newlyClosedLive) {
          const settledRes = await settleTradeAtomicInSupabaseRest({
            uid: targetUid,
            trade,
            email: user.email,
            displayName: user.fullName,
            country: user.country,
            seedInitialBalance: user.account.live.balance,
            stakeAlreadyDeducted: true,
          }).catch(() => ({ ok: false as const }));
          if (settledRes.ok) {
            if (typeof settledRes.newBalance === 'number') {
              latestSbBalance = settledRes.newBalance;
            }
          } else {
            allSettledInSql = false;
          }
        }
        if (typeof latestSbBalance === 'number') {
          user.account.live.balance = computeAvailableLiveBalance(
            latestSbBalance,
            user.account.live.activeTrades
          );
          saveUsersToDisk();
        }
        await hydrateDailyLeaderboardFromCloud(getUtcDayKey(), true).catch(() => {});
      }
      const skipPendingOverwrite =
        Boolean(options?.skipPendingTradesOverwrite) ||
        (newlyClosedLive.length > 0 && allSettledInSql);
      await syncUserSessionStateInSupabaseRest({
        uid: targetUid,
        email: user.email,
        displayName: user.fullName,
        country: user.country,
        activeMode: user.account.activeMode,
        demoBalance: user.account.demo.balance,
        ...(skipPendingOverwrite
          ? {}
          : { pendingLiveTrades: user.account.live.activeTrades }),
        depositedMethodIds,
        ledgerUpdatedAt: user.account.ledgerUpdatedAt ?? Date.now(),
        lastSeenAt: Date.now(),
      });
    })();
    if (awaitInForeground) {
      await syncTask.catch(() => false);
    } else {
      void syncTask.catch(() => false);
    }
  }

  function resolveRequestClientMeta(req: express.Request): {
    deviceName: string;
    ipAddress: string;
  } {
    const deviceName = parseDeviceNameFromUserAgent(
      typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
      typeof req.headers['sec-ch-ua-model'] === 'string' ? req.headers['sec-ch-ua-model'] : '',
      typeof req.headers['sec-ch-ua-platform'] === 'string' ? req.headers['sec-ch-ua-platform'] : ''
    );
    const ipAddress = extractClientIp(
      req.headers as Record<string, string | string[] | undefined>,
      req.ip || req.socket?.remoteAddress || ''
    );
    return { deviceName, ipAddress };
  }

  async function hydrateAuthenticatedUserFromHeaders(
    req: express.Request,
    force = false
  ): Promise<StoredUser | null> {
    const rawToken = req.headers['x-firebase-id-token'];
    const idToken = typeof rawToken === 'string' ? rawToken.trim() : '';

    let user: StoredUser | null = null;
    let supabaseUid = '';

    if (idToken.length >= 20) {
      const verified = await verifyFirebaseIdTokenRest(idToken).catch(() => null);
      if (verified) {
        user = findOrCreateGoogleUser({
          email: verified.email,
          fullName: verified.displayName,
        });
        verifiedFirebaseRequestUser.set(req, user);
        verifiedFirebaseRequestAuth.set(req, { uid: verified.uid, idToken });
        userFirebaseUidByEmail.set(canonicalizeEmail(user.email), verified.uid);
        supabaseUid = verified.uid;
      }
    }

    if (!user) {
      const resolved = resolveSessionUser(req);
      user = resolved.user;
      if (user) {
        supabaseUid = userFirebaseUidByEmail.get(canonicalizeEmail(user.email)) ?? user.id;
      }
    }

    const clientMeta = resolveRequestClientMeta(req);
    const applyLocalClientMeta = (target: StoredUser): boolean => {
      let changed = false;
      if (
        clientMeta.deviceName &&
        clientMeta.deviceName !== 'Unknown Device' &&
        target.deviceName !== clientMeta.deviceName
      ) {
        target.deviceName = clientMeta.deviceName;
        changed = true;
      }
      if (clientMeta.ipAddress && target.ipAddress !== clientMeta.ipAddress) {
        target.ipAddress = clientMeta.ipAddress;
        changed = true;
      }
      if (changed) saveUsersToDisk();
      return changed;
    };

    if (!user) return null;
    const localMetaChanged = applyLocalClientMeta(user);
    const cacheKey = supabaseUid || user.id;
    const now = Date.now();
    const lastHydratedAt = userCloudHydrationCache.get(cacheKey) ?? 0;
    const isFreshUserRecord = user.account.ledgerUpdatedAt === undefined;
    if (localMetaChanged && isServerSupabaseConfigured()) {
      void saveUserClientMetaToSupabaseRest({
        uid: cacheKey,
        email: user.email,
        deviceName: user.deviceName || undefined,
        ipAddress: user.ipAddress || undefined,
      }).catch(() => false);
    }
    if (!isServerless && !force && !isFreshUserRecord && now - lastHydratedAt < 4_000) {
      return user;
    }

    const existingInFlight = inFlightUserCloudHydrations.get(cacheKey);
    if (existingInFlight) {
      await existingInFlight;
      return user;
    }

    const activeUser = user;
    const hydrateTask = (async () => {
      try {
        const [sbSnapshot] = await Promise.all([
          fetchUserProfileAndTradesFromSupabaseRest(supabaseUid || activeUser.id, activeUser.email).catch(
            () => null
          ),
          syncUserKycFromCloudIfNeeded(activeUser, false).catch(() => {}),
        ]);

        if (sbSnapshot) {
          applySupabaseSnapshotToUser(activeUser, sbSnapshot);
          if (
            isServerSupabaseConfigured() &&
            ((activeUser.deviceName && activeUser.deviceName !== 'Unknown Device') ||
              activeUser.ipAddress)
          ) {
            const lastMetaSyncKey = `meta:${cacheKey}:${activeUser.deviceName || ''}:${activeUser.ipAddress || ''}`;
            const lastMetaSyncAt = userCloudHydrationCache.get(lastMetaSyncKey) ?? 0;
            if (Date.now() - lastMetaSyncAt > 5 * 60_000) {
              userCloudHydrationCache.set(lastMetaSyncKey, Date.now());
              void saveUserClientMetaToSupabaseRest({
                uid: sbSnapshot.account.uid || supabaseUid || activeUser.id,
                email: activeUser.email,
                deviceName:
                  activeUser.deviceName && activeUser.deviceName !== 'Unknown Device'
                    ? activeUser.deviceName
                    : undefined,
                ipAddress: activeUser.ipAddress || undefined,
              }).catch(() => false);
            }
          }
        } else if (isServerSupabaseConfigured()) {
          await ensureUserProfileInSupabaseRest({
            uid: supabaseUid || activeUser.id,
            email: activeUser.email,
            fullName: activeUser.fullName,
            country: activeUser.country,
            deviceName:
              activeUser.deviceName && activeUser.deviceName !== 'Unknown Device'
                ? activeUser.deviceName
                : undefined,
            ipAddress: activeUser.ipAddress || undefined,
            demoBalance: activeUser.account.demo.balance,
            liveBalance: activeUser.account.live.balance,
          }).catch(() => null);
        }

        reconcileMissingApprovedDepositBalances(store, () => saveState(store));
        userCloudHydrationCache.set(cacheKey, Date.now());
        if (userCloudHydrationCache.size > 400) {
          const oldest = userCloudHydrationCache.keys().next().value;
          if (oldest) userCloudHydrationCache.delete(oldest);
        }
      } catch {
        // Non-fatal: continue with verified local user
      } finally {
        inFlightUserCloudHydrations.delete(cacheKey);
      }
    })();

    inFlightUserCloudHydrations.set(cacheKey, hydrateTask);
    await hydrateTask;
    return activeUser;
  }

  let cloudHydrationPromise: Promise<void> | null = null;
  let cloudHydratedOnce = false;
  let cloudAdminHydratedOnce = false;
  let lastCloudHydrationAt = 0;
  let lastCloudAdminHydrationAt = 0;
  const kycRegistryCheckTimestamps = new Map<string, number>();

  async function hydratePlatformFromCloud(
    force = false,
    options?: { adminMaxAgeMs?: number; skipAdmin?: boolean }
  ): Promise<void> {
    const now = Date.now();
    const skipAdmin = Boolean(options?.skipAdmin);
    const adminMaxAge =
      typeof options?.adminMaxAgeMs === 'number' && options.adminMaxAgeMs >= 0
        ? options.adminMaxAgeMs
        : 900_000;
    const publicFresh =
      !force &&
      (cloudHydratedOnce
        ? now - lastCloudHydrationAt < 900_000
        : lastCloudHydrationAt > 0 && now - lastCloudHydrationAt < 180_000);
    const adminFresh =
      skipAdmin ||
      (!force &&
        (cloudAdminHydratedOnce
          ? now - lastCloudAdminHydrationAt < adminMaxAge
          : lastCloudAdminHydrationAt > 0 && now - lastCloudAdminHydrationAt < adminMaxAge));
    if (publicFresh && adminFresh) {
      return;
    }
    if (cloudHydrationPromise) {
      await cloudHydrationPromise;
      if (!force) {
        return;
      }
    }

    cloudHydrationPromise = (async () => {
      try {
        const [
          sbPaymentMethods,
          cloudMethods,
          cloudSettings,
          sbPlatformSettings,
          cloudNotifications,
          cloudBonusCodes,
          affiliateHydrate,
          sbAdminData,
        ] = await Promise.all([
          publicFresh
            ? Promise.resolve(null)
            : fetchPaymentMethodsFromSupabaseRest().catch(() => null),
          publicFresh ? Promise.resolve(null) : fetchCloudPaymentMethodsRest().catch(() => null),
          publicFresh ? Promise.resolve(null) : fetchCloudPlatformSettingsRest().catch(() => null),
          publicFresh
            ? Promise.resolve(null)
            : fetchPlatformSettingsFromSupabaseRest().catch(() => null),
          publicFresh ? Promise.resolve(null) : fetchCloudNotificationsRest().catch(() => null),
          publicFresh ? Promise.resolve(null) : fetchCloudBonusCodesRest().catch(() => null),
          publicFresh
            ? Promise.resolve({ hydrated: false })
            : hydrateAffiliateProgramSettingsFromCloud().catch(() => ({ hydrated: false })),
          adminFresh
            ? Promise.resolve(null)
            : fetchAdminUsersAndWalletsFromSupabaseRest().catch(() => null),
        ]);
        if (sbPaymentMethods !== null && sbPaymentMethods.length > 0) {
          applyCloudPaymentMethods(sbPaymentMethods);
          cloudHydratedOnce = true;
        } else if (cloudMethods !== null) {
          applyCloudPaymentMethods(cloudMethods);
          cloudHydratedOnce = true;
        }
        if (cloudSettings !== null) {
          applyCloudPlatformSettings(cloudSettings);
          cloudHydratedOnce = true;
        }
        if (sbPlatformSettings !== null) {
          applyCloudPlatformSettings(sbPlatformSettings);
          cloudHydratedOnce = true;
        }
        if (cloudNotifications !== null) {
          mergeCloudNotifications(cloudNotifications);
          cloudHydratedOnce = true;
        }
        if (cloudBonusCodes !== null) {
          mergeCloudBonusCodes(cloudBonusCodes);
          cloudHydratedOnce = true;
        }
        if (affiliateHydrate.hydrated) {
          cloudHydratedOnce = true;
        }
        if (sbAdminData !== null) {
          if (sbAdminData.users.length > 0) {
            restoreOrMergeCloudTraders(
              sbAdminData.users
                .filter(
                  (row) =>
                    typeof row.id === 'string' &&
                    typeof row.email === 'string' &&
                    row.email.includes('@')
                )
                .map((row) => ({
                  id: String(row.id),
                  email: String(row.email),
                  passwordHash: extractPasswordHashFromProfileRow(row as Record<string, unknown>),
                  fullName:
                    typeof row.display_name === 'string' && row.display_name.trim()
                      ? row.display_name
                      : 'Trader',
                  country: typeof row.country === 'string' ? row.country : 'BD',
                  phone: typeof row.phone === 'string' ? row.phone : '',
                  dateOfBirth: typeof row.date_of_birth === 'string' ? row.date_of_birth : '',
                  deviceName: extractDeviceNameFromProfileRow(row as Record<string, unknown>),
                  ipAddress: extractIpAddressFromProfileRow(row as Record<string, unknown>),
                  kycStatus:
                    row.kyc_status === 'VERIFIED' || row.kyc_status === 'PENDING_REVIEW'
                      ? row.kyc_status
                      : 'UNVERIFIED',
                  kycSubmission: extractCleanKycSubmissionFromProfileRow(
                    row as Record<string, unknown>
                  ),
                  demoBalance: Number(row.demo_balance ?? 10000),
                  liveBalance: Number(row.live_balance ?? 0),
                  activeMode: row.active_mode === 'LIVE' ? 'LIVE' : 'DEMO',
                  ledgerUpdatedAt:
                    (Number(row.ledger_updated_at ?? 0) ||
                      (typeof row.updated_at === 'string' ? Date.parse(row.updated_at) : 0) ||
                      0) ||
                    undefined,
                  depositedMethodIds: Array.isArray(row.deposited_method_ids)
                    ? (row.deposited_method_ids as string[])
                    : [],
                  liveTradesCount:
                    Math.max(0, Math.floor(Number(row.wins ?? 0) || 0)) +
                    Math.max(0, Math.floor(Number(row.losses ?? 0) || 0)) +
                    (Array.isArray(row.pending_live_trades) ? row.pending_live_trades.length : 0),
                  totalTurnover: Math.max(0, Number(row.total_turnover ?? 0) || 0),
                })),
              {
                allowMissingPasswordHash: true,
                preferCloudAuthoritativeBalances: isServerSupabaseAdminConfigured(),
              }
            );
          }
          if (sbAdminData.walletRequests.length > 0) {
            restoreOrMergeCloudWalletRequests(sbAdminData.walletRequests, store, () => saveState(store));
          }
          cloudAdminHydratedOnce = true;
        }
        reconcileMissingApprovedDepositBalances(store, () => saveState(store));
        if (!publicFresh) {
          lastCloudHydrationAt =
            cloudHydratedOnce || sbPaymentMethods !== null || sbPlatformSettings !== null
              ? Date.now()
              : Date.now() - (900_000 - 15_000);
        }
        if (!adminFresh) {
          lastCloudAdminHydrationAt =
            sbAdminData !== null || !isServerSupabaseAdminConfigured()
              ? Date.now()
              : Date.now() - Math.max(0, adminMaxAge - 15_000);
        }
      } catch {
        // Non-fatal: continue with disk defaults if Firestore REST is unreachable
      } finally {
        cloudHydrationPromise = null;
      }
    })();

    await cloudHydrationPromise;
  }

  async function syncUserKycFromCloudIfNeeded(
    user: StoredUser,
    force = false
  ): Promise<void> {
    if (user.kycStatus === 'VERIFIED') return;
    const key = canonicalizeEmail(user.email);
    const now = Date.now();
    const prevCheck = kycRegistryCheckTimestamps.get(key) ?? 0;
    if (!force && now - prevCheck < 20_000) {
      return;
    }
    kycRegistryCheckTimestamps.set(key, now);
    try {
      const registry = await lookupCloudKycRegistryRest(user.email);
      applyKycRegistryToUser(user, registry);
    } catch {
      // Non-fatal lookup failure
    }
  }

  const app = express();
  app.set('trust proxy', 1);

  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    const original = app[method].bind(app);
    app[method] = ((pathArg: unknown, ...handlers: unknown[]) => {
      if (handlers.length === 0) {
        return (original as (...args: unknown[]) => unknown)(pathArg);
      }
      const wrapped = handlers.map((h) => {
        if (typeof h !== 'function' || h.length >= 4) return h;
        return function wrappedAsyncHandler(
          req: express.Request,
          res: express.Response,
          next: express.NextFunction
        ) {
          try {
            const out = (h as express.RequestHandler)(req, res, next) as unknown;
            if (out && typeof (out as Promise<unknown>).catch === 'function') {
              (out as Promise<unknown>).catch(next);
            }
            return out;
          } catch (err) {
            next(err);
          }
        };
      });
      return (original as (...args: unknown[]) => unknown)(pathArg, ...wrapped);
    }) as (typeof app)[typeof method];
  }

  app.use((req, _res, next) => {
    runWithSupabaseRequestConfig(
      extractValidSupabaseHeaderConfig(req.headers as Record<string, unknown>),
      next
    );
  });

  app.use((_req, res, next) => {
    res.setHeader('Accept-CH', 'Sec-CH-UA-Model, Sec-CH-UA-Platform');
    next();
  });

  app.use(createCompressionMiddleware());

  if (isServerless) {
    app.use((req, _res, next) => {
      req.url = normalizeServerlessApiPath(req.url || '/');
      next();
    });
  }

  if (CORS_ALLOWED_ORIGINS.length > 0) {
    app.use('/api', (req, res, next) => {
      const reqOrigin = typeof req.headers.origin === 'string'
        ? req.headers.origin.trim().replace(/\/+$/, '')
        : '';
      if (reqOrigin && isAllowedCorsOrigin(reqOrigin, CORS_ALLOWED_ORIGINS)) {
        res.setHeader('Access-Control-Allow-Origin', reqOrigin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-User-Authorization, X-Firebase-Id-Token, X-Firebase-Uid, X-Requested-With, X-Admin-Tab-Unlocked, X-Supabase-Url, X-Supabase-Key'
        );
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
    });
  }

  app.use('/api/profile/verify', express.json({ limit: '24mb' }));
  app.use('/api/profile', express.json({ limit: '2mb' }));
  app.use('/api/admin/payment-methods', express.json({ limit: '8mb' }));
  app.use('/api/admin/cloud-sync', express.json({ limit: '4mb' }));
  app.use((req, res, next) => {
    if (
      req.path === '/api/profile/verify' ||
      req.path === '/api/profile' ||
      req.path.startsWith('/api/profile/avatar') ||
      req.path.startsWith('/api/admin/payment-methods') ||
      req.path.startsWith('/api/admin/cloud-sync')
    ) {
      next();
      return;
    }
    express.json({ limit: '64kb' })(req, res, next);
  });

  // Restore saved OTC candle books BEFORE syncing anchors so saved OTC pairs stay identical on restart
  initializeMarketBooks();

  const initBoot = Promise.all([
    hydratePlatformFromCloud(true).catch(() => {}),
    refreshLiveFxAnchors().catch(() => {}),
    initializeRealForexEngine({
      serverless: isServerless,
      onUpdate: broadcastExternalMarketUpdate,
    }).catch(() => {}),
    pollExternalOtcFeed(applyExternalOtcTicks).catch(() => {}),
  ]);
  await Promise.race([
    initBoot,
    new Promise<void>((resolve) => setTimeout(resolve, isServerless ? 2500 : 1500)),
  ]);
  reconcileMissingApprovedDepositBalances(store, () => saveState(store));

  let lastLazyStepMs = 0;
  function maybeLazyStepMarkets(): void {
    if (!isServerless) return;
    const now = Date.now();
    const elapsed = now - lastLazyStepMs;
    if (elapsed >= 280) {
      const steps =
        lastLazyStepMs === 0
          ? 1
          : Math.min(6, Math.max(1, Math.floor(elapsed / 320)));
      lastLazyStepMs = now;
      for (let i = 0; i < steps; i += 1) {
        stepSimulatedMarkets(getAllPlatformLiveActiveTrades);
      }
    }
  }

  const stepMarketsOnly = (): void => {
    if (isServerSupabaseConfigured() && hasAnySteeredOtcControl()) {
      void refreshCloudLivePendingTrades(false);
    }
    stepSimulatedMarkets(getAllPlatformLiveActiveTrades);
  };

  const settleTradesOnly = async (): Promise<void> => {
    await settleExpiredTrades(undefined, 1_500);
  };

  const pollExternalOtc = async (): Promise<void> => {
    await pollExternalOtcFeed(applyExternalOtcTicks);
  };

  const pollRealForex = async (): Promise<void> => {
    await pollRealForexMarkets(broadcastExternalMarketUpdate);
  };

  const refreshFxAnchors = async (): Promise<void> => {
    await refreshLiveFxAnchors();
  };

  // Auth & Profile Routes
  app.get('/api/auth/me', async (req, res) => {
    maybeLazyStepMarkets();
    if (isServerSupabaseConfigured()) {
      // Hydrate platform first so a cached platform snapshot never overwrites fresh user balance/trades.
      await hydratePlatformFromCloud(false, { skipAdmin: true });
      await hydrateAuthenticatedUserFromHeaders(req, true);
    } else {
      await hydrateAuthenticatedUserFromHeaders(req);
    }
    const ctx = getActiveAccountContext(req);
    const settled = await settleExpiredTradesForAccount(
      ctx.account,
      ctx.persist,
      undefined,
      ctx.user?.id
    );
    if (settled.newlyClosedLive.length > 0) {
      invalidateUserCloudHydrationCache(ctx.user, req);
      await persistTradeMutationToCloudIfVerified(
        req,
        ctx.user,
        [],
        settled.newlyClosedLive
      );
    }
    if (ctx.user) {
      await syncUserKycFromCloudIfNeeded(ctx.user, false);
    }
    let freshToken: string | undefined;
    if (ctx.user) {
      freshToken = createSessionToken(ctx.user.id);
      if (ctx.viaRememberCookie) {
        setUserAuthCookies(req, res, freshToken, createRememberToken(ctx.user.id));
      } else {
        setUserAuthCookies(req, res, freshToken);
      }
    }
    res.json({
      authenticated: Boolean(ctx.user),
      token: freshToken,
      user: ctx.user ? toPublicUserProfile(ctx.user) : null,
      state: toAccountState(ctx.account, ctx.label),
      otpSettings: getOtpSecuritySettings(),
    });
  });

  function mergeSingleSupabaseProfileRow(sbRow: Record<string, unknown> | null | undefined): void {
    if (
      !sbRow ||
      typeof sbRow.id !== 'string' ||
      typeof sbRow.email !== 'string' ||
      !sbRow.email.includes('@')
    ) {
      return;
    }
    restoreOrMergeCloudTraders(
      [
        {
          id: String(sbRow.id),
          email: String(sbRow.email),
          passwordHash: extractPasswordHashFromProfileRow(sbRow),
          fullName:
            typeof sbRow.display_name === 'string' && sbRow.display_name.trim()
              ? sbRow.display_name
              : 'Trader',
          country: typeof sbRow.country === 'string' ? sbRow.country : 'BD',
          phone: typeof sbRow.phone === 'string' ? sbRow.phone : '',
          dateOfBirth: typeof sbRow.date_of_birth === 'string' ? sbRow.date_of_birth : '',
          deviceName: extractDeviceNameFromProfileRow(sbRow),
          ipAddress: extractIpAddressFromProfileRow(sbRow),
          kycStatus:
            sbRow.kyc_status === 'VERIFIED' || sbRow.kyc_status === 'PENDING_REVIEW'
              ? sbRow.kyc_status
              : 'UNVERIFIED',
          kycSubmission: extractCleanKycSubmissionFromProfileRow(sbRow),
          demoBalance: Number(sbRow.demo_balance ?? 10000),
          liveBalance: Number(sbRow.live_balance ?? 0),
          activeMode: sbRow.active_mode === 'LIVE' ? 'LIVE' : 'DEMO',
          ledgerUpdatedAt: Number(sbRow.ledger_updated_at ?? 0) || undefined,
          depositedMethodIds: Array.isArray(sbRow.deposited_method_ids)
            ? (sbRow.deposited_method_ids as string[])
            : [],
          liveTradesCount:
            Math.max(0, Math.floor(Number(sbRow.wins ?? 0) || 0)) +
            Math.max(0, Math.floor(Number(sbRow.losses ?? 0) || 0)) +
            (Array.isArray(sbRow.pending_live_trades) ? sbRow.pending_live_trades.length : 0),
          totalTurnover: Math.max(0, Number(sbRow.total_turnover ?? 0) || 0),
        },
      ],
      { allowMissingPasswordHash: true }
    );
  }

  function schedulePasswordHashCloudRetry(params: {
    uid: string;
    email: string;
    passwordHash: string;
    supabaseCfg: ReturnType<typeof extractValidSupabaseHeaderConfig>;
    attempt?: number;
  }): void {
    const attempt = params.attempt ?? 0;
    const delaysMs = [1500, 4000, 10000];
    if (attempt >= delaysMs.length) return;
    if (!params.passwordHash || !params.email) return;
    const timer = setTimeout(() => {
      void runWithSupabaseRequestConfig(params.supabaseCfg, async () => {
        if (!isServerSupabaseConfigured()) return;
        const ok = await saveUserPasswordHashToSupabaseRest({
          uid: params.uid,
          email: params.email,
          passwordHash: params.passwordHash,
        }).catch(() => false);
        if (!ok) {
          schedulePasswordHashCloudRetry({ ...params, attempt: attempt + 1 });
        }
      });
    }, delaysMs[attempt]);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  app.post('/api/auth/signup', async (req, res) => {
    const {
      fullName,
      email,
      password,
      confirmPassword,
      country,
      rememberMe,
      referralCode,
      campaignSlug,
    } = req.body ?? {};
    const validation = validateSignupInput({
      fullName: typeof fullName === 'string' ? fullName : '',
      email: typeof email === 'string' ? email : '',
      password: typeof password === 'string' ? password : '',
      confirmPassword: typeof confirmPassword === 'string' ? confirmPassword : '',
      country: typeof country === 'string' ? country : undefined,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const cleanEmail = typeof email === 'string' ? email.trim() : '';
    const reqSbCfg = extractValidSupabaseHeaderConfig(req.headers as Record<string, unknown>);
    if (!findUserByEmail(cleanEmail) && isServerSupabaseConfigured()) {
      await Promise.race([
        (async () => {
          const row = await fetchSingleProfileFromSupabaseRest(undefined, cleanEmail).catch(
            () => null
          );
          mergeSingleSupabaseProfileRow(row);
          if (!findUserByEmail(cleanEmail)) {
            await hydratePlatformFromCloud().catch(() => {});
          }
        })(),
        new Promise<void>((resolve) => setTimeout(resolve, 3500)),
      ]);
    }
    if (findUserByEmail(cleanEmail)) {
      res.status(409).json({
        error:
          'An account with this Gmail/email already exists. You cannot create a second account — please log in instead.',
        code: 'EMAIL_EXISTS',
        canonicalEmail: canonicalizeEmail(cleanEmail),
      });
      return;
    }

    const signupMeta = resolveRequestClientMeta(req);
    let user: StoredUser;
    try {
      user = await createUserAsync({
        fullName,
        email: cleanEmail,
        password,
        country: typeof country === 'string' ? country : undefined,
        deviceName: signupMeta.deviceName !== 'Unknown Device' ? signupMeta.deviceName : undefined,
        ipAddress: signupMeta.ipAddress || undefined,
      });
    } catch (err) {
      if ((err as { code?: string })?.code === 'EMAIL_EXISTS') {
        res.status(409).json({
          error:
            'An account with this Gmail/email already exists. You cannot create a second account — please log in instead.',
          code: 'EMAIL_EXISTS',
          canonicalEmail: canonicalizeEmail(cleanEmail),
        });
        return;
      }
      throw err;
    }
    const cookies = parseCookies(req.headers.cookie);
    const effectiveRef =
      typeof referralCode === 'string' && referralCode.trim()
        ? referralCode
        : cookies.ot_ref;
    const effectiveCmp =
      typeof campaignSlug === 'string' && campaignSlug.trim()
        ? campaignSlug
        : cookies.ot_cmp;
    if (effectiveRef) {
      attributeTraderSignup({
        userId: user.id,
        fullName: user.fullName,
        email: user.email,
        partnerCode: effectiveRef,
        campaignSlug: effectiveCmp,
      });
    }
    let cloudPasswordSaved = !isServerSupabaseConfigured();
    await Promise.all([
      syncUserKycFromCloudIfNeeded(user, true),
      Promise.race([
        (async () => {
          if (!isServerSupabaseConfigured()) return;
          for (let attempt = 0; attempt < 2; attempt += 1) {
            if (attempt > 0) {
              await new Promise<void>((resolve) => setTimeout(resolve, 250));
            }
            const row = await ensureUserProfileInSupabaseRest({
              uid: user.id,
              email: user.email,
              passwordHash: user.passwordHash,
              fullName: user.fullName,
              country: user.country,
              deviceName: user.deviceName,
              ipAddress: user.ipAddress,
              role: 'user',
              demoBalance: 10000,
              liveBalance: 0,
              skipInitialSelect: attempt === 0,
            }).catch(() => null);
            if (row && extractPasswordHashFromProfileRow(row)) {
              cloudPasswordSaved = true;
              return;
            }
            if (user.passwordHash) {
              const patched = await saveUserPasswordHashToSupabaseRest({
                uid: typeof row?.id === 'string' ? row.id : user.id,
                email: user.email,
                passwordHash: user.passwordHash,
              }).catch(() => false);
              if (patched) {
                cloudPasswordSaved = true;
                return;
              }
            }
          }
        })(),
        new Promise<void>((resolve) => setTimeout(resolve, 9000)),
      ]),
    ]);
    if (!cloudPasswordSaved && isServerSupabaseConfigured() && user.passwordHash) {
      if (isServerless) {
        removeUserById(user.id);
        res.status(503).json({
          error:
            'Unable to save your account to the cloud database right now. Please try again in a few seconds.',
          code: 'CLOUD_SAVE_FAILED',
        });
        return;
      }
      schedulePasswordHashCloudRetry({
        uid: user.id,
        email: user.email,
        passwordHash: user.passwordHash,
        supabaseCfg: reqSbCfg,
      });
    }
    const token = createSessionToken(user.id);
    const rememberToken = rememberMe !== false ? createRememberToken(user.id) : undefined;
    setUserAuthCookies(req, res, token, rememberToken);
    res.status(201).json({
      token,
      user: toPublicUserProfile(user),
      state: toAccountState(user.account, user.fullName),
    });
  });

  app.post('/api/auth/login', async (req, res) => {
    const { email, password, rememberMe } = req.body ?? {};
    const validation = validateLoginInput({
      email: typeof email === 'string' ? email : '',
      password: typeof password === 'string' ? password : '',
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }
    const cleanEmail = typeof email === 'string' ? email.trim() : '';
    const reqSbCfg = extractValidSupabaseHeaderConfig(req.headers as Record<string, unknown>);
    let user = findUserByEmail(cleanEmail);
    let lastCheckedSbRow: Record<string, unknown> | null = null;
    if ((!user || !user.passwordHash) && isServerSupabaseConfigured()) {
      await Promise.race([
        (async () => {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            if (attempt > 0) {
              await new Promise<void>((resolve) => setTimeout(resolve, 250));
            }
            const sbRow = await fetchSingleProfileFromSupabaseRest(user?.id, cleanEmail).catch(
              () => null
            );
            if (sbRow) {
              lastCheckedSbRow = sbRow;
              mergeSingleSupabaseProfileRow(sbRow);
              break;
            }
          }
          user = findUserByEmail(cleanEmail);
          if (!user || !user.passwordHash) {
            await hydratePlatformFromCloud(true).catch(() => {});
          }
        })(),
        new Promise<void>((resolve) => setTimeout(resolve, 6500)),
      ]);
      user = findUserByEmail(cleanEmail);
    } else if (isServerSupabaseConfigured()) {
      void hydratePlatformFromCloud().catch(() => {});
    }

    // If local password check fails, verify against latest cloud password hash before rejecting
    // (handles cross-instance signups, password resets, and cold-start cache desync).
    let passwordMatched = Boolean(
      user && user.passwordHash && (await verifyPasswordAsync(password, user.passwordHash))
    );
    if (user && !passwordMatched && isServerSupabaseConfigured()) {
      const sbRow =
        lastCheckedSbRow && extractPasswordHashFromProfileRow(lastCheckedSbRow)
          ? lastCheckedSbRow
          : await Promise.race([
              fetchSingleProfileFromSupabaseRest(user.id, cleanEmail).catch(() => null),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500)),
            ]);
      const cloudHash = extractPasswordHashFromProfileRow(sbRow);
      if (
        cloudHash &&
        cloudHash !== user.passwordHash &&
        (await verifyPasswordAsync(password, cloudHash))
      ) {
        user.passwordHash = cloudHash;
        user.passwordUpdatedAt = Date.now();
        saveUsersToDisk();
        passwordMatched = true;
      } else if (!user.passwordHash && cloudHash) {
        user.passwordHash = cloudHash;
        saveUsersToDisk();
        passwordMatched = await verifyPasswordAsync(password, cloudHash);
      }
    }

    if (user && !user.passwordHash) {
      res.status(401).json({
        error:
          'No password is saved for this account yet. Sign in with Google below or click "Forgot your password?" to set a password.',
      });
      return;
    }
    if (!user && isServerless && !isServerSupabaseConfigured()) {
      res.status(503).json({
        error:
          'Account sync is temporarily unavailable on this server. Please sign in with Google or try again after the database is connected.',
        code: 'CLOUD_DB_NOT_CONFIGURED',
      });
      return;
    }
    if (!user || !passwordMatched) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const loggedInUser = user;

    const loginMeta = resolveRequestClientMeta(req);
    let loginMetaChanged = false;
    if (
      loginMeta.deviceName &&
      loginMeta.deviceName !== 'Unknown Device' &&
      loggedInUser.deviceName !== loginMeta.deviceName
    ) {
      loggedInUser.deviceName = loginMeta.deviceName;
      loginMetaChanged = true;
    }
    if (loginMeta.ipAddress && loggedInUser.ipAddress !== loginMeta.ipAddress) {
      loggedInUser.ipAddress = loginMeta.ipAddress;
      loginMetaChanged = true;
    }
    if (loginMetaChanged) {
      saveUsersToDisk();
    }
    if (!getOtpSecuritySettings().loginOtpEnabled) {
      await Promise.all([
        settleExpiredTradesForAccount(
          loggedInUser.account,
          () => saveUsersToDisk(),
          undefined,
          loggedInUser.id
        ),
        Promise.race([
          syncUserKycFromCloudIfNeeded(loggedInUser, true).catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 2000)),
        ]),
        Promise.race([
          fetchUserProfileAndTradesFromSupabaseRest(loggedInUser.id, loggedInUser.email)
            .then(async (sbSnap) => {
              if (sbSnap) {
                applySupabaseSnapshotToUser(loggedInUser, sbSnap);
                if (loggedInUser.passwordHash && !sbSnap.passwordHash) {
                  const ok = await saveUserPasswordHashToSupabaseRest({
                    uid: sbSnap.account.uid || loggedInUser.id,
                    email: loggedInUser.email,
                    passwordHash: loggedInUser.passwordHash,
                  }).catch(() => false);
                  if (!ok) {
                    schedulePasswordHashCloudRetry({
                      uid: sbSnap.account.uid || loggedInUser.id,
                      email: loggedInUser.email,
                      passwordHash: loggedInUser.passwordHash,
                      supabaseCfg: reqSbCfg,
                    });
                  }
                }
                if ((loginMeta.deviceName && loginMeta.deviceName !== 'Unknown Device') || loginMeta.ipAddress) {
                  await saveUserClientMetaToSupabaseRest({
                    uid: sbSnap.account.uid || loggedInUser.id,
                    email: loggedInUser.email,
                    deviceName:
                      loginMeta.deviceName && loginMeta.deviceName !== 'Unknown Device'
                        ? loginMeta.deviceName
                        : undefined,
                    ipAddress: loginMeta.ipAddress || undefined,
                  }).catch(() => false);
                }
              } else {
                const ensured = await ensureUserProfileInSupabaseRest({
                  uid: loggedInUser.id,
                  email: loggedInUser.email,
                  passwordHash: loggedInUser.passwordHash,
                  fullName: loggedInUser.fullName,
                  country: loggedInUser.country,
                  deviceName: loggedInUser.deviceName,
                  ipAddress: loggedInUser.ipAddress,
                  demoBalance: loggedInUser.account.demo.balance,
                  liveBalance: loggedInUser.account.live.balance,
                }).catch(() => null);
                if (
                  loggedInUser.passwordHash &&
                  (!ensured || !extractPasswordHashFromProfileRow(ensured))
                ) {
                  schedulePasswordHashCloudRetry({
                    uid: loggedInUser.id,
                    email: loggedInUser.email,
                    passwordHash: loggedInUser.passwordHash,
                    supabaseCfg: reqSbCfg,
                  });
                }
              }
              return null;
            })
            .catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
        ]),
      ]);
      const token = createSessionToken(loggedInUser.id);
      const rememberToken =
        rememberMe !== false ? createRememberToken(loggedInUser.id) : undefined;
      setUserAuthCookies(req, res, token, rememberToken);
      res.json({
        otpRequired: false,
        token,
        user: toPublicUserProfile(loggedInUser),
        state: toAccountState(loggedInUser.account, loggedInUser.fullName),
      });
      return;
    }

    const otpPrompt = await issueLoginOtpChallenge({
      userId: loggedInUser.id,
      fullName: loggedInUser.fullName,
      email: loggedInUser.email,
      rememberMe: rememberMe !== false,
    });
    res.json({
      otpRequired: true,
      ...otpPrompt,
    });
  });

  app.post('/api/auth/login/resend-otp', async (req, res) => {
    const { challengeToken } = req.body ?? {};
    if (typeof challengeToken !== 'string' || !challengeToken.trim()) {
      res.status(400).json({ error: 'Missing login verification session.' });
      return;
    }
    const parsed = verifySignedTokenPayload(challengeToken);
    const uid = parsed && typeof parsed.uid === 'string' ? parsed.uid : '';
    const user = uid ? findUserById(uid) : undefined;
    const resent = await resendLoginOtpChallenge({
      challengeToken,
      fullName: user?.fullName ?? 'Trader',
      email: user?.email,
    });
    if (!resent.ok) {
      if (resent.retryAfterSeconds) {
        res.setHeader('Retry-After', String(resent.retryAfterSeconds));
      }
      res.status(resent.status).json({ error: resent.error });
      return;
    }
    res.json({
      otpRequired: true,
      ...resent.prompt,
    });
  });

  app.post('/api/auth/login/verify-otp', async (req, res) => {
    const { challengeToken, otpCode } = req.body ?? {};
    if (typeof challengeToken !== 'string' || !challengeToken.trim()) {
      res.status(400).json({ error: 'Missing login verification session.' });
      return;
    }
    const check = verifyLoginOtpChallenge({ challengeToken, otpCode });
    if (!check.ok) {
      res.status(check.status).json({ error: check.error });
      return;
    }
    const user = findUserById(check.userId);
    if (!user) {
      res.status(404).json({ error: 'Trader account was not found.' });
      return;
    }

    const reqSbCfg = extractValidSupabaseHeaderConfig(req.headers as Record<string, unknown>);
    await Promise.all([
      settleExpiredTradesForAccount(user.account, () => saveUsersToDisk(), undefined, user.id),
      syncUserKycFromCloudIfNeeded(user, true),
      Promise.race([
        fetchUserProfileAndTradesFromSupabaseRest(user.id, user.email)
          .then(async (sbSnap) => {
            if (sbSnap) {
              applySupabaseSnapshotToUser(user, sbSnap);
              if (user.passwordHash && !sbSnap.passwordHash) {
                const ok = await saveUserPasswordHashToSupabaseRest({
                  uid: sbSnap.account.uid || user.id,
                  email: user.email,
                  passwordHash: user.passwordHash,
                }).catch(() => false);
                if (!ok) {
                  schedulePasswordHashCloudRetry({
                    uid: sbSnap.account.uid || user.id,
                    email: user.email,
                    passwordHash: user.passwordHash,
                    supabaseCfg: reqSbCfg,
                  });
                }
              }
            } else {
              const ensured = await ensureUserProfileInSupabaseRest({
                uid: user.id,
                email: user.email,
                passwordHash: user.passwordHash,
                fullName: user.fullName,
                country: user.country,
                deviceName: user.deviceName,
                ipAddress: user.ipAddress,
                demoBalance: user.account.demo.balance,
                liveBalance: user.account.live.balance,
              }).catch(() => null);
              if (user.passwordHash && (!ensured || !extractPasswordHashFromProfileRow(ensured))) {
                schedulePasswordHashCloudRetry({
                  uid: user.id,
                  email: user.email,
                  passwordHash: user.passwordHash,
                  supabaseCfg: reqSbCfg,
                });
              }
            }
            return null;
          })
          .catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
      ]),
    ]);
    const token = createSessionToken(user.id);
    const rememberToken = check.rememberMe ? createRememberToken(user.id) : undefined;
    setUserAuthCookies(req, res, token, rememberToken);
    res.json({
      token,
      user: toPublicUserProfile(user),
      state: toAccountState(user.account, user.fullName),
    });
  });

  app.post('/api/auth/forgot-password/request', async (req, res) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    if (!isValidEmail(rawEmail)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    let user = findUserByEmail(rawEmail);
    if (!user) {
      await Promise.race([
        (async () => {
          if (isServerSupabaseConfigured()) {
            const sbRow = await fetchSingleProfileFromSupabaseRest(undefined, rawEmail).catch(
              () => null
            );
            mergeSingleSupabaseProfileRow(sbRow);
          }
          user = findUserByEmail(rawEmail);
          if (!user) {
            await hydratePlatformFromCloud(true).catch(() => {});
          }
        })(),
        new Promise<void>((resolve) => setTimeout(resolve, 2500)),
      ]);
      user = findUserByEmail(rawEmail);
    }
    if (!user) {
      res.status(404).json({ error: 'No registered account was found with this email address.' });
      return;
    }
    const prompt = await issuePasswordResetOtpChallenge({
      userId: user.id,
      fullName: user.fullName,
      email: user.email,
    });
    res.json(prompt);
  });

  app.post('/api/auth/forgot-password/verify', async (req, res) => {
    const { challengeToken, otpCode, newPassword, confirmPassword } = req.body ?? {};
    if (typeof challengeToken !== 'string' || !challengeToken.trim()) {
      res.status(400).json({ error: 'Missing password reset verification session.' });
      return;
    }
    const cleanNew = typeof newPassword === 'string' ? newPassword : '';
    const cleanConfirm = typeof confirmPassword === 'string' ? confirmPassword : '';
    if (cleanNew.length < 8 || cleanNew.length > 128) {
      res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
      return;
    }
    if (cleanNew !== cleanConfirm) {
      res.status(400).json({ error: 'New password and confirmation do not match.' });
      return;
    }

    const check = verifyPasswordResetOtpChallenge({ challengeToken, otpCode });
    if (!check.ok) {
      res.status(check.status).json({ error: check.error });
      return;
    }

    let user = findUserById(check.userId) ?? (check.email ? findUserByEmail(check.email) : undefined);
    if (!user && check.email) {
      if (isServerSupabaseConfigured()) {
        const sbRow = await fetchSingleProfileFromSupabaseRest(check.userId, check.email).catch(
          () => null
        );
        mergeSingleSupabaseProfileRow(sbRow);
      }
      user = findUserById(check.userId) ?? findUserByEmail(check.email);
    }
    if (!user) {
      res.status(404).json({ error: 'Account was not found.' });
      return;
    }

    const reqSbCfg = extractValidSupabaseHeaderConfig(req.headers as Record<string, unknown>);
    await setUserPasswordAsync(user, cleanNew);
    let resetSaved = !isServerSupabaseConfigured();
    if (isServerSupabaseConfigured()) {
      resetSaved = await Promise.race([
        saveUserPasswordHashToSupabaseRest({
          uid: user.id,
          email: user.email,
          passwordHash: user.passwordHash,
        }).catch(() => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000)),
      ]);
      if (!resetSaved) {
        schedulePasswordHashCloudRetry({
          uid: user.id,
          email: user.email,
          passwordHash: user.passwordHash,
          supabaseCfg: reqSbCfg,
        });
      }
    }

    res.json({
      ok: true,
      email: user.email,
      message: 'Your password has been updated. You can now log in with your new password.',
    });
  });

  app.post('/api/auth/google', async (req, res) => {
    const { idToken, rememberMe, referralCode, campaignSlug } = req.body ?? {};
    if (typeof idToken !== 'string' || idToken.trim().length < 20) {
      res.status(400).json({ error: 'Missing Google sign-in token.' });
      return;
    }

    try {
      const firebaseApiKey = resolveCachedFirebaseApiKey();
      if (!firebaseApiKey) {
        res.status(503).json({ error: 'Google sign-in is not configured.' });
        return;
      }

      const verifyController = new AbortController();
      const verifyTimer = setTimeout(() => verifyController.abort(), 8000);
      let verifyRes: Response;
      try {
        verifyRes = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken: idToken.trim() }),
            signal: verifyController.signal,
          }
        );
      } finally {
        clearTimeout(verifyTimer);
      }
      if (!verifyRes.ok) {
        res.status(401).json({ error: 'Google authentication could not be verified.' });
        return;
      }
      const verifyJson = (await verifyRes.json()) as {
        users?: Array<{
          localId?: string;
          email?: string;
          emailVerified?: boolean;
          displayName?: string;
        }>;
      };
      const verifiedUser = verifyJson.users?.[0];
      if (!verifiedUser?.email || !verifiedUser.emailVerified) {
        res.status(401).json({ error: 'Verified Gmail address is required for Google sign-in.' });
        return;
      }

      const googleMeta = resolveRequestClientMeta(req);
      await hydratePlatformFromCloud();
      const user = findOrCreateGoogleUser({
        email: verifiedUser.email,
        fullName: verifiedUser.displayName,
        deviceName: googleMeta.deviceName !== 'Unknown Device' ? googleMeta.deviceName : undefined,
        ipAddress: googleMeta.ipAddress || undefined,
      });
      if (Date.now() - user.createdAt < 60_000) {
        const cookies = parseCookies(req.headers.cookie);
        const effectiveRef =
          typeof referralCode === 'string' && referralCode.trim()
            ? referralCode
            : cookies.ot_ref;
        const effectiveCmp =
          typeof campaignSlug === 'string' && campaignSlug.trim()
            ? campaignSlug
            : cookies.ot_cmp;
        if (effectiveRef) {
          attributeTraderSignup({
            userId: user.id,
            fullName: user.fullName,
            email: user.email,
            partnerCode: effectiveRef,
            campaignSlug: effectiveCmp,
          });
        }
      }

      if (verifiedUser.localId) {
        const cleanIdToken = idToken.trim();
        verifiedFirebaseRequestAuth.set(req, { uid: verifiedUser.localId, idToken: cleanIdToken });
        userFirebaseUidByEmail.set(canonicalizeEmail(user.email), verifiedUser.localId);
        const sbSnapshot = await fetchUserProfileAndTradesFromSupabaseRest(
          verifiedUser.localId,
          user.email
        ).catch(() => null);
        if (sbSnapshot) {
          applySupabaseSnapshotToUser(user, sbSnapshot);
          if ((googleMeta.deviceName && googleMeta.deviceName !== 'Unknown Device') || googleMeta.ipAddress) {
            await saveUserClientMetaToSupabaseRest({
              uid: verifiedUser.localId,
              email: user.email,
              deviceName:
                googleMeta.deviceName && googleMeta.deviceName !== 'Unknown Device'
                  ? googleMeta.deviceName
                  : undefined,
              ipAddress: googleMeta.ipAddress || undefined,
            }).catch(() => false);
          }
        } else if (isServerSupabaseConfigured()) {
          await ensureUserProfileInSupabaseRest({
            uid: verifiedUser.localId,
            email: user.email,
            fullName: user.fullName,
            country: user.country,
            deviceName: user.deviceName,
            ipAddress: user.ipAddress,
            demoBalance: user.account.demo.balance,
            liveBalance: user.account.live.balance,
          }).catch(() => null);
        }
        userCloudHydrationCache.set(verifiedUser.localId, Date.now());
      }

      await Promise.all([
        settleExpiredTradesForAccount(user.account, () => saveUsersToDisk(), undefined, user.id),
        syncUserKycFromCloudIfNeeded(user, true),
        hydrateDailyLeaderboardFromCloud(getUtcDayKey()),
      ]);
      reconcileMissingApprovedDepositBalances(store, () => saveState(store));
      const token = createSessionToken(user.id);
      const rememberToken = rememberMe !== false ? createRememberToken(user.id) : undefined;
      setUserAuthCookies(req, res, token, rememberToken);
      res.json({
        token,
        user: toPublicUserProfile(user),
        state: toAccountState(user.account, user.fullName),
      });
    } catch {
      res.status(500).json({ error: 'Unable to complete Google sign-in right now.' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const revokedUserIds = new Set<string>();
    const resolved = resolveSessionUser(req);
    if (resolved.user) {
      revokedUserIds.add(resolved.user.id);
    }
    const cookies = parseCookies(req.headers.cookie);
    const candidateSessionTokens = [
      typeof req.headers['x-user-authorization'] === 'string' &&
      req.headers['x-user-authorization'].startsWith('Bearer ')
        ? req.headers['x-user-authorization'].slice(7).trim()
        : '',
      typeof req.headers.authorization === 'string' &&
      req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : '',
      cookies.ot_session ?? '',
    ].filter(Boolean);
    for (const tok of candidateSessionTokens) {
      const uid = verifySessionToken(tok);
      if (uid) revokedUserIds.add(uid);
    }
    if (cookies.ot_remember) {
      const uid = verifyRememberToken(cookies.ot_remember);
      if (uid) revokedUserIds.add(uid);
    }
    for (const uid of revokedUserIds) {
      revokeUserSessions(uid);
    }
    clearUserAuthCookies(req, res);
    res.json({
      ok: true,
      state: toAccountState(store, 'You (Guest Trader)'),
    });
  });

  app.patch('/api/profile', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    const { user } = resolveSessionUser(req);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to update your profile.' });
      return;
    }
    const { fullName, country, phone, dateOfBirth, avatarUrl } = req.body ?? {};
    if (fullName !== undefined) {
      if (typeof fullName === 'string' && fullName.trim().length >= 2) {
        user.fullName = fullName.trim().slice(0, 80);
      } else {
        res.status(400).json({ error: 'Full name must be at least 2 characters.' });
        return;
      }
    }
    if (typeof country === 'string' && country.trim().length >= 2) {
      user.country = country.trim().slice(0, 60);
    }
    if (typeof phone === 'string') {
      user.phone = phone.trim().slice(0, 28);
    }
    if (typeof dateOfBirth === 'string') {
      user.dateOfBirth = dateOfBirth.trim().slice(0, 20);
    }
    if (avatarUrl !== undefined) {
      const validatedAvatar = validateAvatarDataUrl(avatarUrl);
      if (validatedAvatar === undefined) {
        res.status(400).json({ error: 'Avatar must be a valid JPG, PNG, or WebP image (max 512 KB).' });
        return;
      }
      user.avatarUrl = validatedAvatar;
    }
    saveUsersToDisk();
    res.json({ user: toPublicUserProfile(user) });
  });

  app.post('/api/profile/avatar', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    const { user } = resolveSessionUser(req);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to update your profile photo.' });
      return;
    }
    const validatedAvatar = validateAvatarDataUrl(req.body?.avatarUrl);
    if (validatedAvatar === undefined) {
      res.status(400).json({ error: 'Avatar must be a valid JPG, PNG, or WebP image (max 512 KB).' });
      return;
    }
    user.avatarUrl = validatedAvatar;
    saveUsersToDisk();
    res.json({ user: toPublicUserProfile(user) });
  });

  app.delete('/api/profile/avatar', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    const { user } = resolveSessionUser(req);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to remove your profile photo.' });
      return;
    }
    user.avatarUrl = null;
    saveUsersToDisk();
    res.json({ user: toPublicUserProfile(user) });
  });

  app.post('/api/profile/verify', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    const { user } = resolveSessionUser(req);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to submit verification documents.' });
      return;
    }
    if (user.kycStatus === 'VERIFIED') {
      res.status(409).json({
        error: 'Your account is already verified and locked in VERIFIED status.',
        user: toPublicUserProfile(user),
      });
      return;
    }
    const parsed = validateKycPayload(req.body ?? {});
    if (!parsed.valid) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    try {
      const updatedUser = saveKycDocumentsForUser(user, {
        documentType: parsed.documentType,
        documentNumber: parsed.documentNumber,
        issuingCountry: parsed.issuingCountry,
        front: parsed.front,
        back: parsed.back,
      });
      let kycCloudSaved = !isServerSupabaseConfigured();
      let kycCloudReason = isServerSupabaseConfigured() ? 'UNKNOWN' : 'NOT_CONFIGURED';
      if (isServerSupabaseConfigured()) {
        const verifyMeta = resolveRequestClientMeta(req);
        const effectiveDevice =
          (verifyMeta.deviceName && verifyMeta.deviceName !== 'Unknown Device'
            ? verifyMeta.deviceName
            : '') || user.deviceName || '';
        const effectiveIp = verifyMeta.ipAddress || user.ipAddress || '';
        let metaChanged = false;
        if (effectiveDevice && user.deviceName !== effectiveDevice) {
          user.deviceName = effectiveDevice;
          metaChanged = true;
        }
        if (effectiveIp && user.ipAddress !== effectiveIp) {
          user.ipAddress = effectiveIp;
          metaChanged = true;
        }
        if (metaChanged) saveUsersToDisk();
        const frontDataUrl = `data:${parsed.front.mime};base64,${parsed.front.buffer.toString('base64')}`;
        const backDataUrl = `data:${parsed.back.mime};base64,${parsed.back.buffer.toString('base64')}`;
        const cloudResult = await updateTraderKycDetailedInSupabaseRest({
          userId: user.id,
          email: user.email,
          kycStatus: 'PENDING_REVIEW',
          kycSubmission: updatedUser.kycSubmission ?? null,
          frontDataUrl,
          backDataUrl,
          deviceName: effectiveDevice || undefined,
          ipAddress: effectiveIp || undefined,
        }).catch(() => ({ ok: false, reason: 'EXCEPTION' }));
        kycCloudSaved = cloudResult.ok;
        kycCloudReason = cloudResult.reason;
        if (!cloudResult.ok) {
          console.error('[kyc-upload] Cloud backup failed:', {
            userId: user.id,
            reason: cloudResult.reason,
          });
        }
      }
      res.status(201).json({ user: updatedUser, kycCloudSaved, kycCloudReason });
    } catch {
      res.status(500).json({ error: 'Unable to save verification documents.' });
    }
  });

  app.get('/api/profile/kyc-file/:slot', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    const { user } = resolveSessionUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const slot = req.params.slot;
    if (slot !== 'front' && slot !== 'back' && slot !== 'document') {
      res.status(400).json({ error: 'Invalid document slot.' });
      return;
    }
    let file = readKycFileForUser(user, slot);
    if (!file && (slot === 'front' || slot === 'back') && isServerSupabaseConfigured()) {
      file = await fetchKycFileFromSupabaseRest(user.id, user.email, slot).catch(() => null);
    }
    if (!file) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.setHeader('Content-Type', file.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(file.buffer);
  });

  app.get('/api/state', async (req, res) => {
    maybeLazyStepMarkets();
    // Hydrate platform first so a cached platform snapshot never overwrites fresh user balance/trades.
    await hydratePlatformFromCloud();
    await hydrateAuthenticatedUserFromHeaders(req);
    const ctx = getActiveAccountContext(req);
    if (!ctx.user && store.pendingDemoTrade) {
      store.pendingDemoTrade = false;
      const entryPrice = await getAuthoritativePrice('EURUSD_OTC');
      const openedAt = Date.now();
      const amount = 100;
      if (store.demo.balance >= amount) {
        store.demo.balance = Math.round((store.demo.balance - amount) * 100) / 100;
        store.demo.activeTrades = [
          {
            id: `tr-${crypto.randomUUID()}`,
            symbol: 'EURUSD_OTC',
            pair: ASSET_MAP.EURUSD_OTC.pair,
            direction: 'UP',
            amount,
            payoutPercent: ASSET_MAP.EURUSD_OTC.payoutPercent,
            entryPrice,
            openedAt,
            expiresAt: openedAt + 30_000,
            durationSeconds: 30,
          },
          ...store.demo.activeTrades,
        ];
      }
      saveState(store);
    }
    const settled = await settleExpiredTradesForAccount(
      ctx.account,
      ctx.persist,
      undefined,
      ctx.user?.id
    );
    if (settled.newlyClosedLive.length > 0) {
      invalidateUserCloudHydrationCache(ctx.user, req);
      await persistTradeMutationToCloudIfVerified(
        req,
        ctx.user,
        [],
        settled.newlyClosedLive
      );
    }
    res.json(toAccountState(ctx.account, ctx.label));
  });

  app.get('/api/leaderboard', async (req, res) => {
    const nowMs = Date.now();
    await Promise.all([
      hydratePlatformFromCloud(req.query.fresh === '1'),
      hydrateAuthenticatedUserFromHeaders(req),
      hydrateDailyLeaderboardFromCloud(getUtcDayKey(nowMs), req.query.fresh === '1'),
    ]);
    const ctx = getActiveAccountContext(req);
    const settled = await settleExpiredTradesForAccount(
      ctx.account,
      ctx.persist,
      undefined,
      ctx.user?.id
    );
    if (settled.changed) {
      await persistTradeMutationToCloudIfVerified(
        req,
        ctx.user,
        settled.newlyClosedDemo,
        settled.newlyClosedLive
      );
    }
    const resolvedNow = Date.now();
    const dailyBoard = computePlatformLiveLeaderboard(ctx.account, ctx.label, resolvedNow);
    res.json({
      leaderboard: dailyBoard.entries,
      leaderboardSettings: getAdminLeaderboardSettings(),
      settingsUpdatedAt: getSettingsUpdatedAt(),
      resetAtMs: dailyBoard.resetAtMs,
      periodStartMs: dailyBoard.periodStartMs,
      dayKey: dailyBoard.dayKey,
      serverTime: resolvedNow,
    });
  });

  app.post('/api/account/mode', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    const ctx = getActiveAccountContext(req);
    const { mode } = req.body ?? {};
    if (!isValidAccountMode(mode)) {
      res.status(400).json({ error: 'Account mode must be DEMO or LIVE.' });
      return;
    }
    ctx.account.activeMode = mode;
    touchUserLedger(ctx.account);
    ctx.persist();
    const settled = await settleExpiredTradesForAccount(
      ctx.account,
      ctx.persist,
      undefined,
      ctx.user?.id
    );
    await persistTradeMutationToCloudIfVerified(
      req,
      ctx.user,
      settled.newlyClosedDemo,
      settled.newlyClosedLive
    );
    const fbAuthMode = verifiedFirebaseRequestAuth.get(req);
    if (fbAuthMode) userCloudHydrationCache.delete(fbAuthMode.uid);
    res.json({
      accountMode: mode,
      state: toAccountState(ctx.account, ctx.label),
    });
  });

  app.post('/api/account/sync-cloud', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    const { user } = resolveSessionUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const body = (req.body ?? {}) as {
      liveBalance?: unknown;
      demoBalance?: unknown;
      activeMode?: unknown;
      wins?: unknown;
      losses?: unknown;
      totalTurnover?: unknown;
      ledgerUpdatedAt?: unknown;
      closedTrades?: unknown;
      activeTrades?: unknown;
    };

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const cloudLive =
      typeof body.liveBalance === 'number' &&
      Number.isFinite(body.liveBalance) &&
      body.liveBalance >= 0
        ? round2(body.liveBalance)
        : null;
    const cloudDemo =
      typeof body.demoBalance === 'number' &&
      Number.isFinite(body.demoBalance) &&
      body.demoBalance >= 0
        ? round2(body.demoBalance)
        : null;
    const cloudWins =
      typeof body.wins === 'number' && Number.isFinite(body.wins)
        ? Math.max(0, Math.floor(body.wins))
        : 0;
    const cloudLosses =
      typeof body.losses === 'number' && Number.isFinite(body.losses)
        ? Math.max(0, Math.floor(body.losses))
        : 0;
    const cloudTurnover =
      typeof body.totalTurnover === 'number' && Number.isFinite(body.totalTurnover)
        ? round2(Math.max(0, body.totalTurnover))
        : 0;
    const cloudLedgerAt =
      typeof body.ledgerUpdatedAt === 'number' &&
      Number.isFinite(body.ledgerUpdatedAt) &&
      body.ledgerUpdatedAt > 0
        ? Math.floor(body.ledgerUpdatedAt)
        : Date.now();

    let changed = false;
    if (Array.isArray(body.closedTrades) && body.closedTrades.length > 0) {
      const validClosed: ClosedTrade[] = [];
      for (const item of body.closedTrades) {
        if (!item || typeof item !== 'object') continue;
        const ct = item as Partial<ClosedTrade>;
        if (
          typeof ct.id === 'string' &&
          typeof ct.symbol === 'string' &&
          (ct.direction === 'UP' || ct.direction === 'DOWN') &&
          typeof ct.amount === 'number' &&
          Number.isFinite(ct.amount) &&
          ct.amount > 0 &&
          typeof ct.entryPrice === 'number' &&
          Number.isFinite(ct.entryPrice) &&
          typeof ct.closePrice === 'number' &&
          Number.isFinite(ct.closePrice) &&
          (ct.outcome === 'WON' || ct.outcome === 'LOST' || ct.outcome === 'TIE')
        ) {
          validClosed.push({
            id: ct.id,
            symbol: ct.symbol as AssetSymbol,
            pair: typeof ct.pair === 'string' ? ct.pair : ct.symbol,
            direction: ct.direction,
            amount: round2(ct.amount),
            payoutPercent: typeof ct.payoutPercent === 'number' ? ct.payoutPercent : 85,
            entryPrice: ct.entryPrice,
            closePrice: ct.closePrice,
            openedAt: typeof ct.openedAt === 'number' ? ct.openedAt : Date.now() - 60_000,
            expiresAt: typeof ct.expiresAt === 'number' ? ct.expiresAt : Date.now(),
            settledAt: typeof ct.settledAt === 'number' ? ct.settledAt : Date.now(),
            durationSeconds: isValidExpiration(ct.durationSeconds) ? ct.durationSeconds : 60,
            outcome: ct.outcome,
            profitLoss: typeof ct.profitLoss === 'number' ? round2(ct.profitLoss) : 0,
            totalReturn: typeof ct.totalReturn === 'number' ? round2(ct.totalReturn) : 0,
          });
        }
      }
      if (validClosed.length > 0) {
        const merged = mergeClosedTradesById(user.account.live.closedTrades, validClosed, 400);
        if (
          merged.length !== user.account.live.closedTrades.length ||
          merged[0]?.id !== user.account.live.closedTrades[0]?.id
        ) {
          user.account.live.closedTrades = merged;
          changed = true;
        }
      }
    }

    const closedIdSet = new Set(user.account.live.closedTrades.map((t) => t.id));
    if (Array.isArray(body.activeTrades)) {
      const validActive: ActiveTrade[] = [];
      for (const item of body.activeTrades) {
        if (!item || typeof item !== 'object') continue;
        const at = item as Partial<ActiveTrade>;
        if (
          typeof at.id === 'string' &&
          !closedIdSet.has(at.id) &&
          typeof at.symbol === 'string' &&
          (at.direction === 'UP' || at.direction === 'DOWN') &&
          typeof at.amount === 'number' &&
          Number.isFinite(at.amount) &&
          at.amount > 0 &&
          typeof at.entryPrice === 'number' &&
          Number.isFinite(at.entryPrice) &&
          typeof at.openedAt === 'number' &&
          typeof at.expiresAt === 'number'
        ) {
          validActive.push({
            id: at.id,
            symbol: at.symbol as AssetSymbol,
            pair: typeof at.pair === 'string' ? at.pair : at.symbol,
            direction: at.direction,
            amount: round2(at.amount),
            payoutPercent: typeof at.payoutPercent === 'number' ? at.payoutPercent : 85,
            entryPrice: at.entryPrice,
            openedAt: at.openedAt,
            expiresAt: at.expiresAt,
            durationSeconds: isValidExpiration(at.durationSeconds) ? at.durationSeconds : 60,
            stakeDeducted: true,
          });
        }
      }
      if (validActive.length > 0 || user.account.live.activeTrades.some((t) => closedIdSet.has(t.id))) {
        const nowSyncMs = Date.now();
        const { activeTrades: nextActive } = mergeActiveTradesMonotonic({
          incoming: validActive,
          existing: user.account.live.activeTrades,
          closedIds: closedIdSet,
          failedIds: new Set(recentlySettledCloudTradeIds.keys()),
          nowMs: nowSyncMs,
          expiryGraceMs: 5_000,
        });
        if (nextActive.map((t) => t.id).join('|') !== user.account.live.activeTrades.map((t) => t.id).join('|')) {
          user.account.live.activeTrades = nextActive;
          changed = true;
        }
      }
    }

    const localLiveCount = Math.max(
      user.account.live.activeTrades.length + user.account.live.closedTrades.length,
      user.account.cloudLiveTradesCount ?? 0
    );
    const incomingLiveCount = Math.max(
      cloudWins + cloudLosses + user.account.live.activeTrades.length,
      user.account.live.closedTrades.length + user.account.live.activeTrades.length
    );
    if (incomingLiveCount > (user.account.cloudLiveTradesCount ?? 0)) {
      user.account.cloudLiveTradesCount = incomingLiveCount;
      changed = true;
    }
    if (cloudTurnover > (user.account.cloudTotalTurnover ?? 0)) {
      user.account.cloudTotalTurnover = cloudTurnover;
      changed = true;
    }

    const cloudHasMoreOrEqualTrades = incomingLiveCount >= localLiveCount;
    if (
      cloudLive !== null &&
      (incomingLiveCount > localLiveCount ||
        (cloudHasMoreOrEqualTrades && cloudLedgerAt >= (user.account.ledgerUpdatedAt ?? 0)) ||
        (user.account.live.balance === 0 && cloudLive > 0))
    ) {
      const availableLive = computeAvailableLiveBalance(cloudLive, user.account.live.activeTrades);
      if (user.account.live.balance !== availableLive) {
        user.account.live.balance = availableLive;
        changed = true;
      }
      user.account.ledgerUpdatedAt = Math.max(user.account.ledgerUpdatedAt ?? 0, cloudLedgerAt);
    }

    if (
      cloudDemo !== null &&
      cloudLedgerAt >= (user.account.ledgerUpdatedAt ?? 0) &&
      user.account.demo.activeTrades.length === 0 &&
      user.account.demo.balance !== cloudDemo
    ) {
      user.account.demo.balance = cloudDemo;
      changed = true;
    }

    if (isValidAccountMode(body.activeMode) && user.account.activeMode !== body.activeMode) {
      user.account.activeMode = body.activeMode;
      changed = true;
    }

    if (changed) {
      saveUsersToDisk();
    }

    res.json({
      ok: true,
      state: toAccountState(user.account, user.fullName),
    });
  });

  app.post('/api/account/demo-refill', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    const ctx = getActiveAccountContext(req);
    await settleExpiredTradesForAccount(ctx.account, ctx.persist, undefined, ctx.user?.id);
    const refillAmount = calculateDemoRefillAmount(ctx.account.demo.balance);
    if (refillAmount <= 0) {
      res.json({
        refilled: 0,
        state: toAccountState(ctx.account, ctx.label),
      });
      return;
    }

    ctx.account.demo.balance = DEMO_REFILL_TARGET;
    const tx: WalletTransaction = {
      id: `tx-${crypto.randomUUID()}`,
      type: 'DEPOSIT',
      amount: refillAmount,
      balanceAfter: ctx.account.demo.balance,
      methodOrAsset: 'Demo Account Refill',
      status: 'COMPLETED',
      timestamp: Date.now(),
      note: 'Virtual demo balance replenished to $10,000.00',
    };
    ctx.account.demo.transactions = capTransactionsPreservingWalletHistory([
      tx,
      ...ctx.account.demo.transactions,
    ]);
    if (ctx.account.live.balance > 0 || hasRealLiveDebitOrTradeActivity(ctx.account)) {
      touchUserLedger(ctx.account);
    }
    ctx.persist();
    res.json({
      refilled: refillAmount,
      state: toAccountState(ctx.account, ctx.label),
    });
  });

  app.get('/api/notifications', (_req, res) => {
    res.json({
      notifications: getPublicNotifications(),
      serverTime: Date.now(),
    });
  });

  app.get('/api/market/tickers', async (req, res) => {
    maybeLazyStepMarkets();
    const symbolParam = req.query.symbol;
    const intervalParam = req.query.interval;
    const interval: Timeframe = isValidTimeframe(intervalParam) ? intervalParam : '1m';

    let activeBar: Candle | null = null;
    let activePrevBar: Candle | null = null;
    const allLiveTrades = getAllPlatformLiveActiveTrades();
    if (isValidAssetSymbol(symbolParam)) {
      if (isRealMarketSymbol(symbolParam)) {
        await ensureFreshRealForexQuotes(500).catch(() => {});
        const realCandles = await getRealForexCandles(symbolParam, interval);
        activeBar = realCandles.length > 0 ? realCandles[realCandles.length - 1] : null;
        activePrevBar = realCandles.length >= 2 ? realCandles[realCandles.length - 2] : null;
      } else {
        if (isServerless) {
          await ensureFreshRealForexQuotes(3000).catch(() => {});
        }
        const otcCandles = getEngineCandles(symbolParam, interval, allLiveTrades);
        activeBar = otcCandles.length > 0 ? otcCandles[otcCandles.length - 1] : null;
      }
    } else if (isServerless) {
      await ensureFreshRealForexQuotes(3000).catch(() => {});
    }

    res.json({
      tickers: getCombinedMarketTickers(allLiveTrades),
      bar: activeBar,
      prevBar: activePrevBar,
      symbol: isValidAssetSymbol(symbolParam) ? symbolParam : undefined,
      interval: isValidAssetSymbol(symbolParam) ? interval : undefined,
      otcControls: getOtcControls(),
      leaderboardSettings: getAdminLeaderboardSettings(),
      settingsUpdatedAt: getSettingsUpdatedAt(),
      otcFeedMode: getOtcExternalFeedStatus().mode,
      forexMarketStatus: isForexMarketOpenUtc(),
      notifications: getPublicNotifications(),
      streamSupported: !isServerless,
      serverTime: Date.now(),
    });
  });

  app.post('/api/otc/external-tick', (req, res) => {
    const expectedKey = process.env.QUOTEX_OTC_API_KEY?.trim();
    if (!expectedKey) {
      res.status(503).json({
        error:
          'External OTC ingest requires QUOTEX_OTC_API_KEY configured in server environment secrets.',
      });
      return;
    }

    const authHeader = req.headers.authorization;
    const headerKey =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : typeof req.headers['x-api-key'] === 'string'
          ? req.headers['x-api-key'].trim()
          : undefined;

    if (!verifyIngestApiKey(headerKey, expectedKey)) {
      res.status(401).json({ error: 'Invalid or missing Quotex OTC API key.' });
      return;
    }

    const parsed = parseExternalQuotesPayload(req.body);
    const entries = Object.entries(parsed) as Array<[OtcSymbol, number]>;
    if (entries.length === 0) {
      res.status(400).json({
        error: 'Provide at least one valid OTC symbol and positive price (e.g. { "symbol": "EURUSD_OTC", "price": 1.09221 }).',
      });
      return;
    }

    const ts =
      typeof req.body?.timestamp === 'number' && Number.isFinite(req.body.timestamp)
        ? req.body.timestamp > 1e12
          ? req.body.timestamp
          : req.body.timestamp * 1000
        : Date.now();

    const accepted: Partial<Record<OtcSymbol, number>> = {};
    for (const [sym, price] of entries) {
      const saved = recordExternalOtcTick(sym, price, 'push_ingest', ts);
      if (saved !== null) accepted[sym] = saved;
    }

    applyExternalOtcTicks(accepted, ts);
    res.json({
      ok: true,
      updatedCount: Object.keys(accepted).length,
      ticks: accepted,
      serverTime: Date.now(),
    });
  });

  app.get('/api/market/stream', (req, res) => {
    if (isServerless) {
      res.status(204).end();
      return;
    }
    const symbolParam = req.query.symbol;
    const intervalParam = req.query.interval;
    const activeSymbol: AssetSymbol | null = isValidAssetSymbol(symbolParam) ? symbolParam : null;
    const activeInterval: Timeframe = isValidTimeframe(intervalParam) ? intervalParam : '1m';

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let unsubscribe: () => void = () => {};

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      unsubscribe();
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.end();
        } catch {
          // Ignore already-closed stream errors
        }
      }
    };

    const safeWrite = (chunk: string): boolean => {
      if (closed || res.writableEnded || res.destroyed) {
        cleanup();
        return false;
      }
      try {
        res.write(chunk);
        return true;
      } catch {
        cleanup();
        return false;
      }
    };

    safeWrite(': connected\n\n');

    let lastSentBarSig = '';

    unsubscribe = subscribeMarketStream((payload) => {
      if (closed) return;
      if (activeSymbol && !payload.bars[activeSymbol]) {
        return;
      }
      const data: {
        tickers: typeof payload.tickers;
        bar?: Candle;
        prevBar?: Candle;
        symbol?: AssetSymbol;
        controlSig?: string;
        serverTime: number;
      } = {
        tickers:
          activeSymbol && payload.tickers[activeSymbol]
            ? { [activeSymbol]: payload.tickers[activeSymbol] }
            : payload.tickers,
        serverTime: payload.serverTime,
      };
      if (activeSymbol && payload.bars[activeSymbol]) {
        const baseBars = payload.bars[activeSymbol]!;
        let bar: Candle | undefined =
          activeInterval === '15s' || activeInterval === '1m' || activeInterval === '5m'
            ? baseBars[activeInterval]
            : undefined;
        let prevBar: Candle | undefined =
          activeInterval === '15s' || activeInterval === '1m' || activeInterval === '5m'
            ? payload.prevBars?.[activeSymbol]?.[activeInterval]
            : undefined;
        if (!bar) {
          if (isRealMarketSymbol(activeSymbol)) {
            bar = getRealForexLiveBar(activeSymbol, activeInterval) ?? undefined;
            prevBar = getRealForexPrevBar(activeSymbol, activeInterval) ?? undefined;
            if (!bar) {
              return;
            }
          } else {
            const symTrades = getAllPlatformLiveActiveTrades().filter((t) => t.symbol === activeSymbol);
            const otcControl = getOtcControl(activeSymbol);
            bar = computeDeterministicOtcLiveBar({
              symbol: activeSymbol,
              timeframe: activeInterval,
              nowMs: payload.serverTime,
              control: otcControl,
              activeTrades: symTrades,
            });
            // Keep bucket alignment guaranteed even if control switched externally
            const sec = getTimeframeSeconds(activeInterval);
            if (!bar || !Number.isFinite(bar.time)) {
              const p = baseBars['15s']?.close ?? payload.tickers[activeSymbol]?.price;
              if (typeof p === 'number' && p > 0) {
                bar = {
                  time: Math.floor(payload.serverTime / 1000 / sec) * sec,
                  open: p,
                  high: p,
                  low: p,
                  close: p,
                  volume: 0,
                };
              }
            }
          }
        } else if (!prevBar && isRealMarketSymbol(activeSymbol)) {
          prevBar = getRealForexPrevBar(activeSymbol, activeInterval) ?? undefined;
        }
        const controlSig = isOtcSymbol(activeSymbol)
          ? buildOtcControlSignature(getOtcControl(activeSymbol))
          : '';
        if (isRealMarketSymbol(activeSymbol) && bar) {
          const sig = `${bar.time}|${bar.open}|${bar.high}|${bar.low}|${bar.close}|${bar.volume ?? 0}|${
            prevBar
              ? `${prevBar.time}|${prevBar.open}|${prevBar.high}|${prevBar.low}|${prevBar.close}|${prevBar.volume ?? 0}`
              : ''
          }`;
          if (sig === lastSentBarSig) {
            return;
          }
          lastSentBarSig = sig;
        }
        data.symbol = activeSymbol;
        data.bar = bar;
        if (prevBar) {
          data.prevBar = prevBar;
        }
        if (controlSig) {
          data.controlSig = controlSig;
        }
      }
      safeWrite(`data: ${JSON.stringify(data)}\n\n`);
    });

    heartbeatTimer = setInterval(() => {
      safeWrite(': ping\n\n');
    }, 15_000);
    if (typeof heartbeatTimer.unref === 'function') {
      heartbeatTimer.unref();
    }

    req.on('close', cleanup);
    req.on('error', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  });

  app.get('/api/market/klines', async (req, res) => {
    maybeLazyStepMarkets();
    const symbolParam = req.query.symbol;
    const intervalParam = req.query.interval as Timeframe | undefined;
    const rawLimit = Number(req.query.limit);
    const rawBefore = Number(req.query.before);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 1000) : undefined;
    const before =
      Number.isFinite(rawBefore) && rawBefore > 0 ? Math.floor(rawBefore) : undefined;

    if (!isValidAssetSymbol(symbolParam)) {
      res.status(400).json({ error: 'Invalid symbol parameter.' });
      return;
    }

    const interval: Timeframe = isValidTimeframe(intervalParam) ? intervalParam : '1m';

    const forexMarketStatus = isForexMarketOpenUtc();

    if (isRealMarketSymbol(symbolParam)) {
      // Load authoritative broker history FIRST so cold serverless starts never race a single
      // scanner/fallback tick in front of the real OANDA candle series.
      const page = await getRealForexCandlesPage(symbolParam, interval, { limit, before });
      if (forexMarketStatus.open && before === undefined) {
        await ensureFreshRealForexQuotes(1000).catch(() => {});
      }
      res.json({
        symbol: symbolParam,
        interval,
        source: 'live_fx',
        providerSymbol: getRealForexProviderSymbol(symbolParam),
        forexMarketStatus,
        candles: page.candles,
        hasMore: page.hasMore,
        streamSupported: !isServerless,
        serverTime: Date.now(),
      });
      return;
    }

    // Ensure cold instances hydrate real Supabase otc_controls before returning OTC candles,
    // preventing the chart from rendering with defaults and changing shape right after refresh.
    await hydratePlatformFromCloud(false, { skipAdmin: true }).catch(() => {});
    const otcControl = getOtcControl(symbolParam);
    const page = getEngineCandlesPage(symbolParam, interval, getAllPlatformLiveActiveTrades(), {
      limit,
      before,
    });
    res.json({
      symbol: symbolParam,
      interval,
      source: 'otc',
      control: otcControl,
      controlSig: buildOtcControlSignature(otcControl),
      forexMarketStatus,
      candles: page.candles,
      hasMore: page.hasMore,
      streamSupported: !isServerless,
      serverTime: Date.now(),
    });
  });

  const userTradeOpenLocks = new Map<string, Promise<void>>();
  const userLastCloudBalanceTs = new Map<string, number>();
  async function withUserTradeOpenLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = userTradeOpenLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    userTradeOpenLocks.set(key, chained);
    try {
      await prev;
      return await fn();
    } finally {
      release();
      if (userTradeOpenLocks.get(key) === chained) {
        userTradeOpenLocks.delete(key);
      }
    }
  }

  app.post('/api/trades', async (req, res) => {
    maybeLazyStepMarkets();
    const {
      symbol,
      direction,
      amount,
      durationSeconds,
      expiresAt: clientExpiresAt,
      entryPrice,
      clientTradeId,
      clientOpenedAt,
      accountMode: requestedAccountModeRaw,
      cloudStakeDeducted,
      cloudBalanceAfter,
      cloudLedgerUpdatedAt,
    } = req.body ?? {};
    const requestedAccountMode: AccountMode | null = isValidAccountMode(requestedAccountModeRaw)
      ? requestedAccountModeRaw
      : null;
    const alreadyDeductedInSupabase = cloudStakeDeducted === true;
    const hasWarmCloudHint =
      alreadyDeductedInSupabase &&
      typeof cloudBalanceAfter === 'number' &&
      Number.isFinite(cloudBalanceAfter) &&
      cloudBalanceAfter >= 0 &&
      typeof cloudLedgerUpdatedAt === 'number' &&
      Number.isFinite(cloudLedgerUpdatedAt) &&
      cloudLedgerUpdatedAt > 0;
    await hydrateAuthenticatedUserFromHeaders(req, alreadyDeductedInSupabase && !hasWarmCloudHint);
    const ctx = getActiveAccountContext(req);
    const settled = await settleExpiredTradesForAccount(
      ctx.account,
      ctx.persist,
      undefined,
      ctx.user?.id
    );
    const tradeMode: AccountMode = requestedAccountMode ?? ctx.account.activeMode;
    const tradeLedger = getLedger(ctx.account, tradeMode);
    if (requestedAccountMode && ctx.account.activeMode !== requestedAccountMode) {
      ctx.account.activeMode = requestedAccountMode;
      touchUserLedger(ctx.account);
    }

    const validClientTradeId =
      typeof clientTradeId === 'string' && CLIENT_TRADE_ID_PATTERN.test(clientTradeId)
        ? clientTradeId
        : null;
    if (validClientTradeId) {
      const existingActive = tradeLedger.activeTrades.find((t) => t.id === validClientTradeId);
      if (existingActive) {
        res.status(200).json({
          trade: existingActive,
          payout: calculatePayout(existingActive.amount, existingActive.payoutPercent),
          state: toAccountState(ctx.account, ctx.label),
        });
        return;
      }
      const existingClosed = tradeLedger.closedTrades.find((t) => t.id === validClientTradeId);
      if (existingClosed) {
        res.status(200).json({
          duplicate: true,
          state: toAccountState(ctx.account, ctx.label),
        });
        return;
      }
    }

    const parsedAmount = typeof amount === 'number' ? Math.round(amount * 100) / 100 : Number.NaN;
    const parsedEntry = typeof entryPrice === 'number' ? entryPrice : Number.NaN;
    const marketEnabled = isValidAssetSymbol(symbol) ? isMarketEnabled(symbol) : true;
    const fxStatus = isForexMarketOpenUtc();

    const cloudPostOpenBalance =
      typeof cloudBalanceAfter === 'number' && Number.isFinite(cloudBalanceAfter) && cloudBalanceAfter >= 0
        ? Math.round(cloudBalanceAfter * 100) / 100
        : null;
    const alreadyCloudDeductedLive = alreadyDeductedInSupabase && tradeMode === 'LIVE';
    const balanceForValidation =
      alreadyCloudDeductedLive && Number.isFinite(parsedAmount) && parsedAmount > 0
        ? Math.round(
            (cloudPostOpenBalance !== null ? cloudPostOpenBalance + parsedAmount : tradeLedger.balance + parsedAmount) *
              100
          ) / 100
        : tradeLedger.balance;

    const serverNow = Date.now();
    // Allow up to 30s drift for queued rapid multi-trade bursts carrying a clientTradeId
    // so clock-mode expiries aren't shifted past the minute cutoff and falsely rejected.
    const maxBackdateMs = validClientTradeId ? 30_000 : 4_000;
    const openedAt =
      typeof clientOpenedAt === 'number' && Number.isFinite(clientOpenedAt)
        ? Math.max(serverNow - maxBackdateMs, Math.min(serverNow + 1_000, Math.round(clientOpenedAt)))
        : serverNow;
    const clockGraceMs = validClientTradeId ? 15_000 : 3_000;
    const validClockExpiresAt =
      typeof clientExpiresAt === 'number' &&
      isValidClockExpiryTimestamp(clientExpiresAt, openedAt, clockGraceMs)
        ? Math.round(clientExpiresAt / 60_000) * 60_000
        : undefined;

    const validation = validateTradeOrder({
      symbol,
      direction,
      amount: parsedAmount,
      durationSeconds,
      expiresAt: validClockExpiresAt,
      nowMs: openedAt,
      entryPrice: parsedEntry,
      balance: balanceForValidation,
      marketEnabled,
      forexMarketOpen: fxStatus.open,
    });

    if (
      !validation.valid ||
      !isValidAssetSymbol(symbol) ||
      (direction !== 'UP' && direction !== 'DOWN') ||
      (validClockExpiresAt === undefined && !isValidExpiration(durationSeconds)) ||
      (validClockExpiresAt !== undefined && !isValidTradeDurationSeconds(durationSeconds))
    ) {
      if (settled.changed) {
        await persistTradeMutationToCloudIfVerified(
          req,
          ctx.user,
          settled.newlyClosedDemo,
          settled.newlyClosedLive
        );
      }
      res.status(400).json({ error: validation.valid ? 'Invalid order parameters.' : validation.error });
      return;
    }

    const asset = ASSET_MAP[symbol];
    const payoutPercent = getAssetPayout(symbol);
    const authoritativeEntry = await getAuthoritativePrice(symbol, parsedEntry, isRealMarketSymbol(symbol));
    const finalExpiresAt =
      validClockExpiresAt !== undefined
        ? validClockExpiresAt
        : openedAt + durationSeconds * 1000;
    const finalDurationSeconds = (
      validClockExpiresAt !== undefined
        ? Math.max(25, Math.round((finalExpiresAt - openedAt) / 1000))
        : durationSeconds
    ) as ExpirationSeconds;
    const trade: ActiveTrade = {
      id: validClientTradeId ?? `tr-${crypto.randomUUID()}`,
      symbol,
      pair: asset.pair,
      direction,
      amount: parsedAmount,
      payoutPercent,
      entryPrice: authoritativeEntry,
      openedAt,
      expiresAt: finalExpiresAt,
      durationSeconds: finalDurationSeconds,
      stakeDeducted: true,
    };

    const usesSupabaseAtomicOpen =
      !alreadyCloudDeductedLive &&
      tradeMode === 'LIVE' &&
      Boolean(ctx.user) &&
      isServerSupabaseConfigured() &&
      isServerSupabaseAdminConfigured();

    let sbOpenSucceeded = false;
    let sbOpenUpdatedAtMs: number | undefined;
    let sbOpenNewBalance: number | undefined;
    const lockKey = `${ctx.user?.id ?? 'guest'}:${tradeMode}`;

    if (usesSupabaseAtomicOpen && ctx.user) {
      const fbAuth = verifiedFirebaseRequestAuth.get(req);
      const targetUid =
        fbAuth?.uid || userFirebaseUidByEmail.get(canonicalizeEmail(ctx.user.email)) || ctx.user.id;
      const safeSeedBalance = Number.isFinite(tradeLedger.balance) ? tradeLedger.balance : 0;
      const sbOpen = await openLiveTradeInSupabaseRest({
        uid: targetUid,
        amount: parsedAmount,
        displayName: ctx.user.fullName,
        country: ctx.user.country,
        email: ctx.user.email,
        seedInitialBalance: safeSeedBalance,
        tradeId: trade.id,
        pendingTrade: trade,
      });
      if (!sbOpen.ok && sbOpen.reason === 'INSUFFICIENT_BALANCE') {
        if (typeof sbOpen.currentBalance === 'number' && Number.isFinite(sbOpen.currentBalance)) {
          tradeLedger.balance = Math.max(0, Math.round(sbOpen.currentBalance * 100) / 100);
          ctx.persist();
        }
        res.status(400).json({ error: 'Insufficient Live balance for this trade.' });
        return;
      }
      if (!sbOpen.ok) {
        res.status(503).json({
          error:
            sbOpen.reason === 'RLS_BLOCKED'
              ? 'Server database key lacks permission for live trades. Set SUPABASE_SERVICE_ROLE_KEY to your service_role or sb_secret_* key.'
              : 'Could not lock live trade balance in database. Please try again.',
        });
        return;
      }
      sbOpenSucceeded = true;
      sbOpenUpdatedAtMs = sbOpen.updatedAtMs;
      if (typeof sbOpen.newBalance === 'number' && Number.isFinite(sbOpen.newBalance)) {
        sbOpenNewBalance = Math.max(0, Math.round(sbOpen.newBalance * 100) / 100);
      }
    } else if (
      !alreadyCloudDeductedLive &&
      tradeMode === 'LIVE' &&
      ctx.user &&
      isServerSupabaseConfigured() &&
      !isServerSupabaseAdminConfigured() &&
      isServerless
    ) {
      res.status(503).json({
        error:
          'Server database key missing or not privileged. Set SUPABASE_SERVICE_ROLE_KEY to your service_role or sb_secret_* key.',
      });
      return;
    }

    const commitOutcome = await withUserTradeOpenLock(lockKey, async () => {
      if (validClientTradeId) {
        const dupActive = tradeLedger.activeTrades.find((t) => t.id === validClientTradeId);
        if (dupActive) {
          return { kind: 'duplicate_active' as const, trade: dupActive };
        }
        const dupClosed = tradeLedger.closedTrades.find((t) => t.id === validClientTradeId);
        if (dupClosed) {
          return { kind: 'duplicate_closed' as const };
        }
      }

      if (alreadyCloudDeductedLive) {
        const incomingCloudTs =
          typeof cloudLedgerUpdatedAt === 'number' &&
          Number.isFinite(cloudLedgerUpdatedAt) &&
          cloudLedgerUpdatedAt > 0
            ? Math.floor(cloudLedgerUpdatedAt)
            : 0;
        const prevCloudTs = userLastCloudBalanceTs.get(lockKey) ?? 0;
        const canApplyCloudBalance =
          cloudPostOpenBalance !== null &&
          (incomingCloudTs > 0
            ? incomingCloudTs >= prevCloudTs || tradeLedger.balance === 0
            : prevCloudTs === 0 || tradeLedger.balance === 0);
        if (canApplyCloudBalance && cloudPostOpenBalance !== null) {
          tradeLedger.balance = cloudPostOpenBalance;
          if (incomingCloudTs > 0) {
            userLastCloudBalanceTs.set(lockKey, Math.max(prevCloudTs, incomingCloudTs));
          }
        }
      } else if (sbOpenSucceeded) {
        if (sbOpenNewBalance !== undefined) {
          const prevCloudTs = userLastCloudBalanceTs.get(lockKey) ?? 0;
          const isMonotonicBalance =
            sbOpenUpdatedAtMs !== undefined
              ? sbOpenUpdatedAtMs >= prevCloudTs || tradeLedger.balance === 0
              : settled.newlyClosedLive.length > 0 || sbOpenNewBalance <= tradeLedger.balance;
          if (isMonotonicBalance) {
            tradeLedger.balance = sbOpenNewBalance;
            if (sbOpenUpdatedAtMs !== undefined) {
              userLastCloudBalanceTs.set(lockKey, Math.max(prevCloudTs, sbOpenUpdatedAtMs));
            }
          }
        }
      } else {
        const safeBalance = Number.isFinite(tradeLedger.balance) ? tradeLedger.balance : 0;
        if (parsedAmount > safeBalance) {
          return { kind: 'insufficient' as const };
        }
        tradeLedger.balance = Math.max(0, Math.round((safeBalance - parsedAmount) * 100) / 100);
      }

      tradeLedger.activeTrades = [
        trade,
        ...tradeLedger.activeTrades.filter((t) => t.id !== trade.id),
      ];
      if (
        tradeMode === 'LIVE' ||
        ctx.account.live.balance > 0 ||
        (ctx.account.ledgerUpdatedAt ?? 0) > 0 ||
        hasRealLiveDebitOrTradeActivity(ctx.account)
      ) {
        touchUserLedger(ctx.account);
        const authoritativeTs = Math.max(
          typeof cloudLedgerUpdatedAt === 'number' &&
            Number.isFinite(cloudLedgerUpdatedAt) &&
            cloudLedgerUpdatedAt > 0
            ? Math.floor(cloudLedgerUpdatedAt)
            : 0,
          sbOpenUpdatedAtMs ?? 0
        );
        if (authoritativeTs > 0) {
          ctx.account.ledgerUpdatedAt = Math.max(
            ctx.account.ledgerUpdatedAt ?? 0,
            authoritativeTs
          );
        }
      }
      ctx.persist();
      return { kind: 'created' as const, trade };
    });

    if (commitOutcome.kind === 'duplicate_active') {
      res.status(200).json({
        trade: commitOutcome.trade,
        payout: calculatePayout(commitOutcome.trade.amount, commitOutcome.trade.payoutPercent),
        state: toAccountState(ctx.account, ctx.label),
      });
      return;
    }
    if (commitOutcome.kind === 'duplicate_closed') {
      res.status(200).json({
        duplicate: true,
        state: toAccountState(ctx.account, ctx.label),
      });
      return;
    }
    if (commitOutcome.kind === 'insufficient') {
      res.status(400).json({ error: 'Insufficient balance for this investment.' });
      return;
    }

    const cacheUid =
      verifiedFirebaseRequestAuth.get(req)?.uid ||
      (ctx.user ? userFirebaseUidByEmail.get(canonicalizeEmail(ctx.user.email)) || ctx.user.id : '');
    if (settled.newlyClosedLive.length > 0) {
      invalidateUserCloudHydrationCache(ctx.user, req);
    } else if ((sbOpenSucceeded || alreadyCloudDeductedLive) && cacheUid) {
      // Keep hydration cache warm during rapid multi-trade bursts after an atomic DB open
      // so trade #2..#10 don't each trigger a redundant full Supabase profile/trades reload.
      userCloudHydrationCache.set(cacheUid, Date.now());
      if (ctx.user) {
        userCloudHydrationCache.set(ctx.user.id, Date.now());
      }
    } else {
      invalidateUserCloudHydrationCache(ctx.user, req);
    }

    const needsCloudSessionSync =
      settled.newlyClosedLive.length > 0 ||
      (tradeMode === 'LIVE' && !sbOpenSucceeded && !alreadyCloudDeductedLive);
    if (needsCloudSessionSync) {
      await persistTradeMutationToCloudIfVerified(
        req,
        ctx.user,
        [],
        settled.newlyClosedLive,
        undefined,
        { skipPendingTradesOverwrite: tradeMode === 'LIVE' }
      );
    }
    if (tradeMode === 'LIVE') {
      recentlySettledCloudTradeIds.delete(trade.id);
      cloudLivePendingTradesCache = [
        trade,
        ...cloudLivePendingTradesCache.filter((t) => t.id !== trade.id),
      ];
      stepMarketsOnly();
    }

    const payout = calculatePayout(parsedAmount, payoutPercent);
    res.status(201).json({
      trade,
      payout,
      state: toAccountState(ctx.account, ctx.label),
    });
  });

  app.post('/api/trades/settle', async (req, res) => {
    maybeLazyStepMarkets();
    await hydrateAuthenticatedUserFromHeaders(req);
    const ctx = getActiveAccountContext(req);
    const clientPrices = req.body?.prices as Partial<Record<AssetSymbol, number>> | undefined;
    const clientSettledTrades = Array.isArray(req.body?.settledTrades)
      ? (req.body.settledTrades as ClientSettledTradeHint[])
      : undefined;
    const settled = await settleExpiredTradesForAccount(
      ctx.account,
      ctx.persist,
      clientPrices,
      ctx.user?.id,
      { clientSettledTrades }
    );
    const cloudSettledApplied = req.body?.cloudSettledApplied === true;
    const cloudBalanceAfterRaw = Number(req.body?.cloudBalanceAfter);
    const cloudWinsRaw = Number(req.body?.cloudWins);
    const cloudLossesRaw = Number(req.body?.cloudLosses);
    const cloudTurnoverRaw = Number(req.body?.cloudTotalTurnover);
    const cloudClosedList = Array.isArray(req.body?.cloudClosedTrades)
      ? (req.body.cloudClosedTrades as ClosedTrade[])
      : [];

    if (ctx.user && ctx.account.activeMode === 'LIVE' && (cloudSettledApplied || cloudClosedList.length > 0)) {
      let extraChanged = false;
      const round2 = (n: number) => Math.round(n * 100) / 100;
      const validCloudClosed = cloudClosedList.filter(
        (t) =>
          t &&
          typeof t.id === 'string' &&
          typeof t.amount === 'number' &&
          Number.isFinite(t.amount) &&
          t.amount > 0 &&
          (t.outcome === 'WON' || t.outcome === 'LOST' || t.outcome === 'TIE')
      );
      if (validCloudClosed.length > 0) {
        for (const t of validCloudClosed) {
          markCloudTradeSettledLocally(t.id);
        }
        const closedIdSet = new Set(validCloudClosed.map((t) => t.id));
        const filteredActive = ctx.account.live.activeTrades.filter((t) => !closedIdSet.has(t.id));
        if (filteredActive.length !== ctx.account.live.activeTrades.length) {
          ctx.account.live.activeTrades = filteredActive;
          extraChanged = true;
        }
        const mergedClosed = mergeClosedTradesById(ctx.account.live.closedTrades, validCloudClosed, 400);
        if (
          mergedClosed.length !== ctx.account.live.closedTrades.length ||
          mergedClosed[0]?.id !== ctx.account.live.closedTrades[0]?.id
        ) {
          ctx.account.live.closedTrades = mergedClosed;
          extraChanged = true;
        }
      }
      const incomingCloudCount =
        (Number.isFinite(cloudWinsRaw) ? Math.max(0, Math.floor(cloudWinsRaw)) : 0) +
        (Number.isFinite(cloudLossesRaw) ? Math.max(0, Math.floor(cloudLossesRaw)) : 0);
      const existingCloudCount = ctx.account.cloudLiveTradesCount ?? 0;
      const hasNewerActiveOpen = validCloudClosed.length > 0
        ? (() => {
            const maxSettledAt = Math.max(...validCloudClosed.map((t) => t.settledAt || 0));
            return maxSettledAt > 0 && ctx.account.live.activeTrades.some((t) => t.openedAt > maxSettledAt);
          })()
        : false;
      if (
        Number.isFinite(cloudBalanceAfterRaw) &&
        cloudBalanceAfterRaw >= 0 &&
        !hasNewerActiveOpen &&
        (incomingCloudCount === 0 || incomingCloudCount + ctx.account.live.activeTrades.length >= existingCloudCount) &&
        (cloudSettledApplied || settled.newlyClosedLive.length === 0)
      ) {
        const nextAvail = computeAvailableLiveBalance(
          round2(cloudBalanceAfterRaw),
          ctx.account.live.activeTrades
        );
        if (ctx.account.live.balance !== nextAvail) {
          ctx.account.live.balance = nextAvail;
          extraChanged = true;
        }
      }
      const cloudCount =
        (Number.isFinite(cloudWinsRaw) ? Math.max(0, Math.floor(cloudWinsRaw)) : 0) +
        (Number.isFinite(cloudLossesRaw) ? Math.max(0, Math.floor(cloudLossesRaw)) : 0) +
        ctx.account.live.activeTrades.length;
      if (cloudCount > (ctx.account.cloudLiveTradesCount ?? 0)) {
        ctx.account.cloudLiveTradesCount = cloudCount;
        extraChanged = true;
      }
      if (Number.isFinite(cloudTurnoverRaw) && cloudTurnoverRaw > (ctx.account.cloudTotalTurnover ?? 0)) {
        ctx.account.cloudTotalTurnover = round2(cloudTurnoverRaw);
        extraChanged = true;
      }
      if (extraChanged) {
        touchUserLedger(ctx.account);
        ctx.persist();
      }
    }
    invalidateUserCloudHydrationCache(ctx.user, req);
    if (settled.newlyClosedLive.length > 0) {
      await persistTradeMutationToCloudIfVerified(
        req,
        ctx.user,
        [],
        settled.newlyClosedLive
      );
    }
    res.json(toAccountState(ctx.account, ctx.label));
  });

  app.get('/api/config/supabase', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getPublicSupabaseClientConfigServer());
  });

  app.get('/api/config/payouts', async (_req, res) => {
    await hydratePlatformFromCloud();
    res.json({ payouts: getAssetPayouts() });
  });

  app.get('/api/config/otc-controls', async (_req, res) => {
    await hydratePlatformFromCloud();
    res.json({ otcControls: getOtcControls() });
  });

  app.get('/api/config/payment-methods', async (_req, res) => {
    await hydratePlatformFromCloud();
    res.json({ paymentMethods: getPaymentMethods() });
  });

  app.get('/api/payment-methods/:id/scanner', (req, res) => {
    const file = readPaymentScannerFile(req.params.id);
    if (!file) {
      res.status(404).json({ error: 'Scanner QR image not found.' });
      return;
    }
    res.setHeader('Content-Type', file.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.send(file.buffer);
  });

  app.get('/api/wallet/requests', async (req, res) => {
    const forceFresh = req.query.fresh === '1';
    await Promise.all([
      hydratePlatformFromCloud(forceFresh, { adminMaxAgeMs: 15_000 }),
      hydrateAuthenticatedUserFromHeaders(req),
    ]);
    const ctx = getActiveAccountContext(req);
    const userId = ctx.user?.id ?? 'guest';
    res.json(getRequestsForUser(userId, ctx.user?.email));
  });

  app.get('/api/bonus-codes/validate', async (req, res) => {
    await hydratePlatformFromCloud();
    const rawCode = typeof req.query.code === 'string' ? req.query.code : '';
    const amountRaw = req.query.amount !== undefined ? Number(req.query.amount) : 100;
    if (!rawCode.trim()) {
      res.status(400).json({ valid: false, error: 'Enter a promo code.' });
      return;
    }
    const found = findBonusCodeByCode(rawCode);
    if (!found) {
      res.status(404).json({ valid: false, error: 'Invalid promo code.' });
      return;
    }
    const calc = calculateDepositBonus(amountRaw, found);
    if (!calc.ok) {
      res.status(400).json({ valid: false, error: calc.error });
      return;
    }
    res.json({
      valid: true,
      code: calc.code,
      bonusPercent: calc.bonusPercent,
      minDeposit: calc.minDeposit,
      bonusAmount: calc.bonusAmount,
      totalAmount: calc.totalAmount,
    });
  });

  app.post('/api/wallet/deposit', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    const ctx = getActiveAccountContext(req);
    const { amount, methodId, network, txHash, promoCode } = req.body ?? {};
    const parsedAmount = typeof amount === 'number' ? amount : Number(amount);

    const method = resolvePaymentMethod(methodId, network);
    if (!method) {
      res.status(400).json({ error: 'Selected deposit payment method was not found.' });
      return;
    }

    const validation = validateDepositForMethod({
      method,
      amount: parsedAmount,
      txHash,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    if (findDepositByTxHash(validation.normalizedTxHash)) {
      res.status(409).json({
        error: 'This Transaction Hash / Reference ID has already been submitted for verification.',
      });
      return;
    }

    let appliedPromo:
      | { promoCode: string; bonusPercent: number; bonusAmount: number }
      | undefined;
    if (typeof promoCode === 'string' && promoCode.trim().length > 0) {
      await hydratePlatformFromCloud();
      const promoRecord = findBonusCodeByCode(promoCode);
      if (!promoRecord) {
        res.status(400).json({ error: 'Invalid promo code.' });
        return;
      }
      const bonusCalc = calculateDepositBonus(validation.normalizedAmount, promoRecord);
      if (!bonusCalc.ok) {
        res.status(400).json({ error: bonusCalc.error });
        return;
      }
      appliedPromo = {
        promoCode: bonusCalc.code,
        bonusPercent: bonusCalc.bonusPercent,
        bonusAmount: bonusCalc.bonusAmount,
      };
    }

    const networkDisplay = method.kind === 'CUSTOM' ? method.label : method.kind;
    const depositReq = createDepositRequest({
      userId: ctx.user?.id ?? 'guest',
      userName: ctx.user?.fullName ?? 'Guest Trader',
      userEmail: ctx.user?.email ?? 'guest@optiontrading.app',
      methodId: method.id,
      network: networkDisplay,
      walletAddress: method.address,
      amount: validation.normalizedAmount,
      txHash: validation.normalizedTxHash,
      promoCode: appliedPromo?.promoCode,
      bonusPercent: appliedPromo?.bonusPercent,
      bonusAmount: appliedPromo?.bonusAmount,
    });

    const totalDisplayAmount = appliedPromo
      ? Math.round((validation.normalizedAmount + appliedPromo.bonusAmount) * 100) / 100
      : validation.normalizedAmount;

    const tx: WalletTransaction = {
      id: `tx-${crypto.randomUUID()}`,
      type: 'DEPOSIT',
      amount: totalDisplayAmount,
      balanceAfter: ctx.account.live.balance,
      methodOrAsset: method.label,
      status: 'PENDING',
      timestamp: depositReq.createdAt,
      note: appliedPromo
        ? `Pending verification ($${validation.normalizedAmount.toFixed(2)} + $${appliedPromo.bonusAmount.toFixed(2)} bonus · ${appliedPromo.promoCode}) · TxID ${depositReq.txHash.slice(0, 14)}...`
        : `Pending verification · TxID ${depositReq.txHash.slice(0, 14)}...`,
      txHash: depositReq.txHash,
      network: depositReq.network,
      requestId: depositReq.id,
    };
    ctx.account.live.transactions = capTransactionsPreservingWalletHistory([
      tx,
      ...ctx.account.live.transactions,
    ]);
    touchUserLedger(ctx.account);
    ctx.persist();

    let supabaseSynced = false;
    let supabaseError: string | undefined;
    if (ctx.user && isServerSupabaseConfigured()) {
      const targetUid =
        verifiedFirebaseRequestAuth.get(req)?.uid ||
        userFirebaseUidByEmail.get(canonicalizeEmail(ctx.user.email)) ||
        ctx.user.id;
      const depositedMethodIds = getDepositedMethodIds(
        getPaymentMethods(),
        getRequestsForUser(ctx.user.id, ctx.user.email).deposits,
        ctx.account.live.transactions
      );
      const [walletRes] = await Promise.all([
        syncWalletRequestToSupabaseRestDetailed(depositReq, 'DEPOSIT', { insertOnly: true }).catch(
          (err) => ({ ok: false as const, error: err instanceof Error ? err.message : 'Supabase sync failed' })
        ),
        syncUserSessionStateInSupabaseRest({
          uid: targetUid,
          email: ctx.user.email,
          displayName: ctx.user.fullName,
          country: ctx.user.country,
          activeMode: ctx.account.activeMode,
          demoBalance: ctx.account.demo.balance,
          depositedMethodIds,
          ledgerUpdatedAt: ctx.account.ledgerUpdatedAt ?? Date.now(),
          lastSeenAt: Date.now(),
        }).catch(() => false),
      ]);
      supabaseSynced = Boolean(walletRes.ok);
      if (!walletRes.ok && walletRes.error) {
        supabaseError = walletRes.error;
      }
    }

    res.status(201).json({
      request: depositReq,
      transaction: tx,
      state: toAccountState(ctx.account, ctx.label),
      supabaseSynced,
      ...(supabaseError ? { supabaseError } : {}),
    });
  });

  app.post('/api/wallet/withdraw/request-otp', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    const ctx = getActiveAccountContext(req);
    if (!ctx.user) {
      res.status(401).json({
        error: 'Please log in with your Gmail account before requesting a withdrawal OTP.',
      });
      return;
    }
    const { amount, methodId, network, destinationAddress } = req.body ?? {};
    const parsedAmount = typeof amount === 'number' ? amount : Number(amount);

    const method = resolvePaymentMethod(methodId, network);
    if (!method) {
      res.status(400).json({ error: 'Selected withdrawal payment method was not found.' });
      return;
    }

    const depositedMethodIds = getDepositedMethodIds(
      getPaymentMethods(),
      getRequestsForUser(ctx.user.id).deposits,
      ctx.account.live.transactions
    );
    if (!depositedMethodIds.includes(method.id)) {
      res.status(403).json({
        error: `Withdrawals are only available for methods you have deposited with. Please deposit via ${method.label} first.`,
      });
      return;
    }

    const validation = validateWithdrawalForMethod({
      method,
      amount: parsedAmount,
      destinationAddress,
      liveBalance: ctx.account.live.balance,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    if (!getOtpSecuritySettings().withdrawOtpEnabled) {
      res.json({
        otpRequired: false,
      });
      return;
    }

    const prompt = await issueWithdrawOtpChallenge({
      userId: ctx.user.id,
      fullName: ctx.user.fullName,
      email: ctx.user.email,
      methodId: method.id,
      methodLabel: method.label,
      amount: validation.normalizedAmount,
      destinationAddress: validation.normalizedAddress,
    });

    res.json({
      otpRequired: true,
      ...prompt,
    });
  });

  app.post('/api/wallet/withdraw', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    const ctx = getActiveAccountContext(req);
    if (!ctx.user) {
      res.status(401).json({
        error: 'Please log in with your Gmail account to verify your withdrawal OTP.',
      });
      return;
    }
    const {
      amount,
      methodId,
      network,
      destinationAddress,
      otpChallengeToken,
      otpCode,
    } = req.body ?? {};
    const parsedAmount = typeof amount === 'number' ? amount : Number(amount);

    const method = resolvePaymentMethod(methodId, network);
    if (!method) {
      res.status(400).json({ error: 'Selected withdrawal payment method was not found.' });
      return;
    }

    const userId = ctx.user.id;
    const depositedMethodIds = getDepositedMethodIds(
      getPaymentMethods(),
      getRequestsForUser(userId).deposits,
      ctx.account.live.transactions
    );
    if (!depositedMethodIds.includes(method.id)) {
      res.status(403).json({
        error: `Withdrawals are only available for methods you have deposited with. Please deposit via ${method.label} first.`,
      });
      return;
    }

    const preWithdrawUid =
      verifiedFirebaseRequestAuth.get(req)?.uid ||
      userFirebaseUidByEmail.get(canonicalizeEmail(ctx.user.email)) ||
      ctx.user.id;
    let authoritativeLiveBalance = ctx.account.live.balance;
    if (isServerSupabaseConfigured()) {
      const freshProfile = await fetchSingleProfileFromSupabaseRest(
        preWithdrawUid,
        ctx.user.email
      ).catch(() => null);
      if (freshProfile) {
        const rawBal = Number(freshProfile.live_balance);
        if (Number.isFinite(rawBal) && rawBal >= 0) {
          authoritativeLiveBalance = Math.round(rawBal * 100) / 100;
          ctx.account.live.balance = authoritativeLiveBalance;
        }
      }
    }

    const availableForWithdraw = computeAvailableLiveBalance(
      authoritativeLiveBalance,
      ctx.account.live.activeTrades
    );

    const validation = validateWithdrawalForMethod({
      method,
      amount: parsedAmount,
      destinationAddress,
      liveBalance: availableForWithdraw,
    });

    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    if (getOtpSecuritySettings().withdrawOtpEnabled) {
      const otpCheck = verifyWithdrawOtpChallenge({
        challengeToken: typeof otpChallengeToken === 'string' ? otpChallengeToken : '',
        otpCode,
        userId: ctx.user.id,
        methodId: method.id,
        amount: validation.normalizedAmount,
        destinationAddress: validation.normalizedAddress,
      });
      if (!otpCheck.ok) {
        res.status(otpCheck.status).json({ error: otpCheck.error });
        return;
      }
    }

    const targetWithdrawUid =
      verifiedFirebaseRequestAuth.get(req)?.uid ||
      userFirebaseUidByEmail.get(canonicalizeEmail(ctx.user.email)) ||
      ctx.user.id;
    let confirmedSupabaseBalance: number | undefined;
    const withdrawIdempotencyKey = `withdraw_debit:${ctx.user.id}:${method.id}:${validation.normalizedAmount}:${typeof otpChallengeToken === 'string' && otpChallengeToken ? otpChallengeToken.slice(0, 24) : crypto.randomUUID()}`;

    if (isServerSupabaseConfigured()) {
      userCloudHydrationCache.delete(targetWithdrawUid);
      const deltaRes = await applyWalletDeltaInSupabaseRest({
        uid: targetWithdrawUid,
        email: ctx.user.email,
        deltaUsd: -validation.normalizedAmount,
        displayName: ctx.user.fullName,
        country: ctx.user.country,
        idempotencyKey: withdrawIdempotencyKey,
      }).catch(() => ({ ok: false as const, reason: undefined as string | undefined, error: undefined as string | undefined }));
      if (!deltaRes || !deltaRes.ok) {
        if (deltaRes && deltaRes.reason === 'INSUFFICIENT_BALANCE') {
          res.status(400).json({
            error: 'Insufficient Live balance for this withdrawal amount.',
          });
          return;
        }
        res.status(502).json({
          error: 'Could not deduct balance in database. Please try again shortly.',
        });
        return;
      }
      if (typeof deltaRes.newBalance === 'number' && Number.isFinite(deltaRes.newBalance)) {
        confirmedSupabaseBalance = Math.max(0, Math.round(deltaRes.newBalance * 100) / 100);
        ctx.account.live.balance = confirmedSupabaseBalance;
      } else {
        ctx.account.live.balance =
          Math.round((ctx.account.live.balance - validation.normalizedAmount) * 100) / 100;
      }
    } else {
      ctx.account.live.balance =
        Math.round((ctx.account.live.balance - validation.normalizedAmount) * 100) / 100;
    }

    const networkDisplay = method.kind === 'CUSTOM' ? method.label : method.kind;
    const withdrawalReq = createWithdrawalRequest({
      userId: ctx.user.id,
      userName: ctx.user.fullName,
      userEmail: ctx.user.email,
      methodId: method.id,
      network: networkDisplay,
      destinationAddress: validation.normalizedAddress,
      amount: validation.normalizedAmount,
    });

    const tx: WalletTransaction = {
      id: `tx-${crypto.randomUUID()}`,
      type: 'WITHDRAWAL',
      amount: -validation.normalizedAmount,
      balanceAfter: ctx.account.live.balance,
      methodOrAsset: method.label,
      status: 'PENDING',
      timestamp: withdrawalReq.createdAt,
      note: `Pending payout to ${validation.normalizedAddress}`,
      network: withdrawalReq.network,
      requestId: withdrawalReq.id,
    };
    ctx.account.live.transactions = capTransactionsPreservingWalletHistory([
      tx,
      ...ctx.account.live.transactions,
    ]);
    touchUserLedger(ctx.account);
    ctx.persist();

    const [emailNotification] = await Promise.all([
      sendPendingWithdrawEmail({
        email: ctx.user.email,
        fullName: ctx.user.fullName,
        amount: validation.normalizedAmount,
        methodLabel: method.label,
        destinationAddress: validation.normalizedAddress,
        liveBalance: ctx.account.live.balance,
      }),
      isServerSupabaseConfigured()
        ? syncWalletRequestToSupabaseRest(withdrawalReq, 'WITHDRAWAL', { insertOnly: true }).catch(() => false)
        : Promise.resolve(false),
    ]);

    res.status(201).json({
      request: withdrawalReq,
      transaction: tx,
      state: toAccountState(ctx.account, ctx.label),
      ...(confirmedSupabaseBalance !== undefined
        ? { supabaseBalance: confirmedSupabaseBalance }
        : {}),
      emailNotification,
    });
  });

  // Protected Admin Panel API routes
  app.use('/api/admin', (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  const extractAdminBearer = (req: express.Request): string | undefined => {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) return token;
    }
    return undefined;
  };

  const resolveAdminAuth = (
    req: express.Request,
    options: { touch?: boolean } = { touch: true }
  ): boolean => {
    const bearer = extractAdminBearer(req);
    if (bearer && verifyAdminToken(bearer, options)) {
      return true;
    }
    const cookies = parseCookies(req.headers.cookie);
    if (!cookies.ot_admin) return false;
    if (!checkRequestSameOriginMutation(req)) return false;
    return verifyAdminToken(cookies.ot_admin, options);
  };

  const requireAdmin: express.RequestHandler = (req, res, next) => {
    void (async () => {
      await hydrateAuthenticatedUserFromHeaders(req);
      if (!resolveAdminOwnerSession(req)) {
        res.status(403).json({
          error: 'Admin panel access is restricted to shifatfx86@gmail.com.',
          code: 'OWNER_ADMIN_REQUIRED',
        });
        return;
      }
      if (!resolveAdminAuth(req, { touch: true })) {
        res.status(401).json({ error: 'Admin authentication required.' });
        return;
      }
      next();
    })().catch(next);
  };

  app.get('/api/admin/status', async (req, res) => {
    await hydrateAuthenticatedUserFromHeaders(req);
    if (!resolveAdminOwnerSession(req)) {
      clearAdminSessionCookie(req, res);
      res.status(403).json({
        error: 'Admin panel access is restricted to shifatfx86@gmail.com.',
        code: 'OWNER_ADMIN_REQUIRED',
      });
      return;
    }
    const cloudDbCfg = getCloudDatabaseConfigServer();
    const withStatusProbeTimeout = <T,>(promise: Promise<T>, fallback: T, ms = 3500): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      return Promise.race([
        promise.catch(() => fallback),
        new Promise<T>((resolve) => {
          timer = setTimeout(() => resolve(fallback), ms);
          if (typeof (timer as { unref?: () => void }).unref === 'function') {
            (timer as { unref: () => void }).unref();
          }
        }),
      ]).finally(() => {
        if (timer !== undefined) clearTimeout(timer);
      });
    };
    const [, cloudConnected] = await Promise.all([
      withStatusProbeTimeout(syncAdminSecurityWithCloud(req), null),
      cloudDbCfg.configured
        ? withStatusProbeTimeout(probePublicFirestoreConnectionRest(), false)
        : Promise.resolve(false),
    ]);
    const status = getAdminPasscodeStatus();
    const existingBearer = extractAdminBearer(req);
    const hasTabUnlockHeader =
      String(req.headers['x-admin-tab-unlocked'] ?? '').trim() === '1' ||
      Boolean(existingBearer);
    const authenticated =
      status.configured && hasTabUnlockHeader && resolveAdminAuth(req, { touch: true });
    let adminToken: string | undefined;
    if (authenticated) {
      const cookies = parseCookies(req.headers.cookie);
      const validBearer =
        existingBearer && verifyAdminToken(existingBearer, { touch: false })
          ? existingBearer
          : undefined;
      const validCookie =
        cookies.ot_admin && verifyAdminToken(cookies.ot_admin, { touch: false })
          ? cookies.ot_admin
          : undefined;
      adminToken = validBearer ?? validCookie ?? createAdminToken();
      setAdminSessionCookie(req, res, adminToken);
    }
    res.json({
      configured: status.configured,
      source: status.source,
      authenticated,
      idleTimeoutMs: ADMIN_SESSION_IDLE_TTL_MS,
      adminToken,
      cloudDatabase: {
        configured: cloudDbCfg.configured,
        connected: cloudConnected,
        projectId: cloudDbCfg.projectId,
        databaseId: cloudDbCfg.databaseId,
      },
    });
  });

  app.post('/api/admin/cloud-sync/security', async (req, res) => {
    if (!checkRequestSameOriginMutation(req)) {
      res.status(403).json({ error: 'Cross-origin request blocked.' });
      return;
    }
    await hydrateAuthenticatedUserFromHeaders(req);
    if (!resolveAdminOwnerSession(req)) {
      clearAdminSessionCookie(req, res);
      res.status(403).json({
        error: 'Admin panel access is restricted to shifatfx86@gmail.com.',
        code: 'OWNER_ADMIN_REQUIRED',
      });
      return;
    }
    let syncResult = await syncAdminSecurityWithCloud(req);
    const clientSupabaseHash = req.body?.supabasePasscodeHash;
    if (
      !syncResult.configured &&
      typeof clientSupabaseHash === 'string' &&
      hydrateVerifiedScryptAdminPasscodeHash(clientSupabaseHash)
    ) {
      adminSecurityCloudSynced = true;
      syncResult = {
        configured: true,
        restoredFromCloud: true,
        backedUpToCloud: false,
      };
    }
    const status = getAdminPasscodeStatus();
    res.json({
      configured: status.configured,
      source: status.source,
      restoredFromCloud: syncResult.restoredFromCloud,
      backedUpToCloud: syncResult.backedUpToCloud,
    });
  });

  app.post('/api/admin/bootstrap', async (req, res) => {
    if (!checkRequestSameOriginMutation(req)) {
      res.status(403).json({ error: 'Cross-origin request blocked.' });
      return;
    }
    await hydrateAuthenticatedUserFromHeaders(req);
    if (!resolveAdminOwnerSession(req)) {
      clearAdminSessionCookie(req, res);
      res.status(403).json({
        error: 'Admin panel access is restricted to shifatfx86@gmail.com.',
        code: 'OWNER_ADMIN_REQUIRED',
      });
      return;
    }
    await syncAdminSecurityWithCloud(req);
    const status = getAdminPasscodeStatus();
    if (status.configured) {
      res.status(409).json({
        error: 'Admin passcode is already configured. Please sign in with your passcode.',
      });
      return;
    }
    const { passcode, confirmPasscode } = req.body ?? {};
    if (typeof passcode !== 'string' || passcode.trim().length < 8) {
      res.status(400).json({ error: 'Admin passcode must be at least 8 characters.' });
      return;
    }
    if (passcode !== confirmPasscode) {
      res.status(400).json({ error: 'Passcodes do not match.' });
      return;
    }
    const claimed = claimInitialAdminPasscode(passcode);
    if (!claimed) {
      res.status(409).json({ error: 'Admin passcode is already claimed.' });
      return;
    }
    const passcodeHash = getAdminPasscodeHash();
    const fbAuth = verifiedFirebaseRequestAuth.get(req);
    if (fbAuth && passcodeHash) {
      const saveResult = await saveAdminSecurityWithIdTokenRest(
        fbAuth.idToken,
        passcodeHash,
        fbAuth.uid
      );
      if (saveResult === 'saved') {
        adminSecurityCloudSynced = true;
      } else if (saveResult === 'already_exists') {
        const cloudSecurity = await fetchAdminSecurityWithIdTokenRest(fbAuth.idToken).catch(
          () => null
        );
        if (cloudSecurity?.passcodeHash) {
          hydrateCloudAdminPasscodeHash(cloudSecurity.passcodeHash);
        }
        res.status(409).json({
          error: 'Admin passcode is already configured. Please sign in with your passcode.',
        });
        return;
      }
    }
    if (passcodeHash && isServerSupabaseConfigured()) {
      const sbSave = await saveAdminSecurityToSupabaseRest(passcodeHash).catch(
        () => 'failed' as const
      );
      if (sbSave === 'saved') {
        adminSecurityCloudSynced = true;
      } else if (sbSave === 'already_exists') {
        const existingSb = await fetchAdminSecurityFromSupabaseRest().catch(() => null);
        if (existingSb?.passcodeHash) {
          hydrateCloudAdminPasscodeHash(existingSb.passcodeHash);
        }
        res.status(409).json({
          error: 'Admin passcode is already configured. Please sign in with your passcode.',
        });
        return;
      }
    }
    const adminToken = createAdminToken();
    setAdminSessionCookie(req, res, adminToken);
    res.status(201).json({
      adminToken,
      idleTimeoutMs: ADMIN_SESSION_IDLE_TTL_MS,
      ...(passcodeHash ? { passcodeHash } : {}),
    });
  });

  app.post('/api/admin/login', async (req, res) => {
    if (!checkRequestSameOriginMutation(req)) {
      res.status(403).json({ error: 'Cross-origin request blocked.' });
      return;
    }
    await hydrateAuthenticatedUserFromHeaders(req);
    if (!resolveAdminOwnerSession(req)) {
      clearAdminSessionCookie(req, res);
      res.status(403).json({
        error: 'Admin panel access is restricted to shifatfx86@gmail.com.',
        code: 'OWNER_ADMIN_REQUIRED',
      });
      return;
    }
    await syncAdminSecurityWithCloud(req);
    const status = getAdminPasscodeStatus();
    if (!status.configured) {
      res.status(400).json({ error: 'Admin passcode is not configured yet.' });
      return;
    }
    const clientKey = extractAdminClientKey({ ip: req.ip, headers: req.headers });
    const rateCheck = checkAdminLoginRateLimit(clientKey);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
      res.status(429).json({ error: rateCheck.error });
      return;
    }
    const { passcode } = req.body ?? {};
    if (typeof passcode !== 'string' || passcode.length === 0) {
      res.status(400).json({ error: 'Enter the admin passcode.' });
      return;
    }
    if (!verifyAdminPasscode(passcode)) {
      const failure = recordAdminLoginFailure(clientKey);
      if (failure.locked) {
        if (failure.retryAfterSeconds) {
          res.setHeader('Retry-After', String(failure.retryAfterSeconds));
        }
        res.status(429).json({
          error: 'Too many incorrect passcode attempts. Admin login locked for 15 minutes.',
        });
        return;
      }
      res.status(401).json({
        error: `Invalid admin passcode. ${failure.attemptsRemaining} attempt(s) remaining before temporary lock.`,
      });
      return;
    }
    clearAdminLoginFailures(clientKey);
    const adminToken = createAdminToken();
    setAdminSessionCookie(req, res, adminToken);
    const claimedHash = status.source === 'claimed' ? getAdminPasscodeHash() : null;
    if (claimedHash && !adminSecurityCloudSynced && isServerSupabaseConfigured()) {
      void saveAdminSecurityToSupabaseRest(claimedHash)
        .then((r) => {
          if (r === 'saved' || r === 'already_exists') {
            adminSecurityCloudSynced = true;
          }
        })
        .catch(() => undefined);
    }
    res.json({
      adminToken,
      idleTimeoutMs: ADMIN_SESSION_IDLE_TTL_MS,
      ...(claimedHash ? { passcodeHash: claimedHash } : {}),
    });
  });

  app.post('/api/admin/logout', (req, res) => {
    if (!checkRequestSameOriginMutation(req)) {
      res.status(403).json({ error: 'Cross-origin request blocked.' });
      return;
    }
    const bearer = extractAdminBearer(req);
    const cookies = parseCookies(req.headers.cookie);
    if (bearer) revokeAdminToken(bearer);
    if (cookies.ot_admin) revokeAdminToken(cookies.ot_admin);
    clearAdminSessionCookie(req, res);
    res.json({ ok: true, locked: true });
  });

  // Affiliate Partner Routes
  app.get('/api/affiliate/program', async (_req, res) => {
    await hydratePlatformFromCloud();
    res.json(getPublicAffiliateProgramOverview());
  });

  app.post('/api/affiliate/track-click', (req, res) => {
    const partnerCode = typeof req.body?.partnerCode === 'string' ? req.body.partnerCode : '';
    const campaignSlug = typeof req.body?.campaignSlug === 'string' ? req.body.campaignSlug : undefined;
    const tracked = trackReferralClick(partnerCode, campaignSlug);
    if (tracked.ok && tracked.partnerCode) {
      const isHttps = checkRequestIsHttps(req);
      const maxAgeSeconds = 30 * 24 * 60 * 60;
      res.append(
        'Set-Cookie',
        buildCookieHeader({
          name: 'ot_ref',
          value: tracked.partnerCode,
          isHttps,
          maxAgeSeconds,
        })
      );
      if (campaignSlug && campaignSlug.trim()) {
        res.append(
          'Set-Cookie',
          buildCookieHeader({
            name: 'ot_cmp',
            value: campaignSlug.trim().slice(0, 32),
            isHttps,
            maxAgeSeconds,
          })
        );
      }
    }
    res.json(tracked);
  });

  const requireAuth: express.RequestHandler = (req, res, next) => {
    void (async () => {
      await hydrateAuthenticatedUserFromHeaders(req);
      const resolved = resolveSessionUser(req);
      if (!resolved.user) {
        res.status(401).json({ error: 'Please sign in to access your partner account.' });
        return;
      }
      (req as express.Request & { authUser: StoredUser }).authUser = resolved.user;
      next();
    })().catch(next);
  };

  app.get('/api/affiliate/me', requireAuth, async (req, res) => {
    await hydratePlatformFromCloud();
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    res.json(getPartnerDashboardData(user.id));
  });

  app.post('/api/affiliate/join', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const { desiredCode, parentPartnerCode, commissionModel } = req.body ?? {};
    const cookies = parseCookies(req.headers.cookie);
    const effectiveParent =
      typeof parentPartnerCode === 'string' && parentPartnerCode.trim()
        ? parentPartnerCode
        : cookies.ot_sub;
    const result = enrollOrGetPartnerForUser({
      userId: user.id,
      fullName: user.fullName,
      email: user.email,
      desiredCode: typeof desiredCode === 'string' ? desiredCode : undefined,
      parentPartnerCode: effectiveParent,
      commissionModel,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(result.created ? 201 : 200).json({
      created: result.created,
      dashboard: getPartnerDashboardData(user.id),
    });
  });

  app.post('/api/affiliate/campaigns', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const partner = findPartnerByUserId(user.id);
    if (!partner) {
      res.status(404).json({ error: 'Join the partner program first to create tracking links.' });
      return;
    }
    const { name, slug, target, promoCode } = req.body ?? {};
    const result = createCampaignLink(partner.id, {
      name: typeof name === 'string' ? name : '',
      slug: typeof slug === 'string' ? slug : undefined,
      target,
      promoCode: typeof promoCode === 'string' ? promoCode : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json({
      campaign: result.campaign,
      dashboard: getPartnerDashboardData(user.id),
    });
  });

  app.post('/api/affiliate/payouts', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const partner = findPartnerByUserId(user.id);
    if (!partner) {
      res.status(404).json({ error: 'Join the partner program first to withdraw commissions.' });
      return;
    }
    const { methodId, network, destinationAddress, amount } = req.body ?? {};
    const resolvedMethod = resolvePaymentMethod(
      typeof methodId === 'string' ? methodId : undefined,
      typeof network === 'string' ? network : undefined
    );
    if (!resolvedMethod || !resolvedMethod.enabled || !resolvedMethod.allowWithdraw) {
      res.status(400).json({ error: 'Selected payout channel is not currently enabled.' });
      return;
    }
    const parsedAmount = typeof amount === 'number' ? amount : Number(amount);
    const result = requestPartnerPayout({
      partnerId: partner.id,
      methodId: resolvedMethod.id,
      network: resolvedMethod.networkName || resolvedMethod.label,
      destinationAddress: typeof destinationAddress === 'string' ? destinationAddress : '',
      amount: parsedAmount,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json({
      payout: result.payout,
      dashboard: getPartnerDashboardData(user.id),
    });
  });

  app.get('/api/admin/overview', requireAdmin, async (req, res) => {
    await hydratePlatformFromCloud(req.query.fresh === '1');
    const requests = getAllAdminRequests();
    const liveActiveTrades = getAllPlatformLiveActiveTrades();
    res.json({
      volumeStats: computePlatformStats(store),
      deposits: requests.deposits,
      withdrawals: requests.withdrawals,
      payouts: getAssetPayouts(),
      otcControls: getOtcControls(),
      settingsUpdatedAt: getSettingsUpdatedAt(),
      otcExposures: getAdminOtcExposures(liveActiveTrades),
      otcFeedStatus: getOtcExternalFeedStatus(),
      paymentMethods: getPaymentMethods(),
      traders: getAdminRegisteredTraders(),
      notifications: getPublicNotifications(),
      bonusCodes: getBonusCodes(),
      affiliates: getAdminAffiliateOverview(),
      cloudSyncFlags: getCloudSyncFlags(),
      emailStatus: getEmailTransportStatus(),
      emailOutbox: getAdminEmailOutbox(),
      otpSettings: getOtpSecuritySettings(),
      leaderboardSettings: getAdminLeaderboardSettings(),
      supabaseAdminSync: getServerSupabaseAdminSyncStatus(),
    });
  });

  app.get('/api/admin/leaderboard', requireAdmin, async (req, res) => {
    await hydratePlatformFromCloud(req.query.fresh === '1');
    const dailyBoard = computePlatformLiveLeaderboard(store, 'You (Active Trader)', Date.now());
    res.json({
      leaderboardSettings: getAdminLeaderboardSettings(),
      leaderboard: dailyBoard.entries,
      resetAtMs: dailyBoard.resetAtMs,
      settingsUpdatedAt: getSettingsUpdatedAt(),
    });
  });

  app.put('/api/admin/leaderboard', requireAdmin, async (req, res) => {
    if (!cloudHydratedOnce) {
      await hydratePlatformFromCloud();
    }
    const result = updateAdminLeaderboardSettings(req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const savedAt = await saveLeaderboardSettingsToSupabaseRest(
      result.leaderboardSettings,
      result.settingsUpdatedAt,
      { force: true }
    );
    if (savedAt && savedAt > 0) {
      markCloudSynced({ settings: true });
      lastCloudHydrationAt = Date.now();
    }
    const dailyBoard = computePlatformLiveLeaderboard(store, 'You (Active Trader)', Date.now());
    res.json({
      leaderboardSettings: result.leaderboardSettings,
      leaderboard: dailyBoard.entries,
      resetAtMs: dailyBoard.resetAtMs,
      settingsUpdatedAt:
        savedAt && savedAt > result.settingsUpdatedAt ? savedAt : result.settingsUpdatedAt,
    });
  });

  app.get('/api/admin/bonus-codes', requireAdmin, (_req, res) => {
    res.json({ bonusCodes: getBonusCodes() });
  });

  app.post('/api/admin/bonus-codes', requireAdmin, (req, res) => {
    const result = upsertBonusCode(req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(result.updatedExisting ? 200 : 201).json({
      bonusCode: result.bonusCode,
      bonusCodes: result.bonusCodes,
      updatedExisting: result.updatedExisting,
    });
  });

  app.patch('/api/admin/bonus-codes/:id', requireAdmin, (req, res) => {
    const result = updateBonusCode(req.params.id, req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      bonusCode: result.bonusCode,
      bonusCodes: result.bonusCodes,
    });
  });

  app.delete('/api/admin/bonus-codes/:id', requireAdmin, (req, res) => {
    const result = deleteBonusCode(req.params.id);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      deletedId: req.params.id,
      bonusCodes: result.bonusCodes,
    });
  });

  app.get('/api/admin/notifications', requireAdmin, (_req, res) => {
    res.json({ notifications: getPublicNotifications() });
  });

  app.post('/api/admin/notifications', requireAdmin, (req, res) => {
    const result = addAdminNotification(req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({
      notification: result.notification,
      notifications: result.notifications,
    });
  });

  app.delete('/api/admin/notifications/:id', requireAdmin, (req, res) => {
    const result = deleteAdminNotification(req.params.id);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      deletedId: req.params.id,
      notifications: result.notifications,
    });
  });

  app.get('/api/admin/email-outbox', requireAdmin, (_req, res) => {
    res.json({
      emailStatus: getEmailTransportStatus(),
      emailOutbox: getAdminEmailOutbox(),
      otpSettings: getOtpSecuritySettings(),
    });
  });

  app.patch('/api/admin/otp-settings', requireAdmin, (req, res) => {
    const body = (req.body ?? {}) as {
      loginOtpEnabled?: unknown;
      withdrawOtpEnabled?: unknown;
    };
    if (
      body.loginOtpEnabled !== undefined &&
      typeof body.loginOtpEnabled !== 'boolean'
    ) {
      res.status(400).json({ error: 'loginOtpEnabled must be a boolean.' });
      return;
    }
    if (
      body.withdrawOtpEnabled !== undefined &&
      typeof body.withdrawOtpEnabled !== 'boolean'
    ) {
      res.status(400).json({ error: 'withdrawOtpEnabled must be a boolean.' });
      return;
    }
    const otpSettings = updateOtpSecuritySettings({
      loginOtpEnabled:
        typeof body.loginOtpEnabled === 'boolean' ? body.loginOtpEnabled : undefined,
      withdrawOtpEnabled:
        typeof body.withdrawOtpEnabled === 'boolean' ? body.withdrawOtpEnabled : undefined,
    });
    res.json({ otpSettings });
  });

  app.get('/api/admin/affiliates', requireAdmin, (_req, res) => {
    res.json(getAdminAffiliateOverview());
  });

  app.patch('/api/admin/affiliates/settings', requireAdmin, (req, res) => {
    const settings = updateAffiliateProgramSettings(req.body ?? {});
    res.json({
      settings,
      affiliates: getAdminAffiliateOverview(),
    });
  });

  app.post('/api/admin/affiliates/promote', requireAdmin, (req, res) => {
    const { userId, partnerCode, level, commissionModel } = req.body ?? {};
    const targetUser = typeof userId === 'string' ? findUserById(userId) : undefined;
    if (!targetUser) {
      res.status(404).json({ error: 'Registered trader account was not found.' });
      return;
    }
    const result = adminPromoteUserToPartner({
      userId: targetUser.id,
      fullName: targetUser.fullName,
      email: targetUser.email,
      partnerCode: typeof partnerCode === 'string' ? partnerCode : undefined,
      level: typeof level === 'number' ? level : undefined,
      commissionModel,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(result.created ? 201 : 200).json({
      partner: result.partner,
      affiliates: getAdminAffiliateOverview(),
    });
  });

  app.patch('/api/admin/affiliates/:id', requireAdmin, (req, res) => {
    const result = adminUpdatePartner(req.params.id, req.body ?? {});
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      partner: result.partner,
      affiliates: getAdminAffiliateOverview(),
    });
  });

  app.post('/api/admin/affiliates/payouts/:id/approve', requireAdmin, (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    const result = reviewAffiliatePayoutRequest(req.params.id, 'APPROVED', note);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      payout: result.payout,
      affiliates: getAdminAffiliateOverview(),
    });
  });

  app.post('/api/admin/affiliates/payouts/:id/reject', requireAdmin, (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    const result = reviewAffiliatePayoutRequest(req.params.id, 'REJECTED', note);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      payout: result.payout,
      affiliates: getAdminAffiliateOverview(),
    });
  });

  app.get('/api/admin/cloud-sync/export', requireAdmin, (_req, res) => {
    const affiliateExport = getAffiliateCloudExport();
    const passcodeStatus = getAdminPasscodeStatus();
    const claimedPasscodeHash =
      passcodeStatus.source === 'claimed' ? getAdminPasscodeHash() : null;
    res.json({
      paymentMethods: getPaymentMethods(),
      payouts: getAssetPayouts(),
      otcControls: getOtcControls(),
      leaderboardSettings: getAdminLeaderboardSettings(),
      settingsUpdatedAt: getSettingsUpdatedAt(),
      traders: getAdminCloudExportTraders(),
      walletRequests: getAdminCloudExportWalletRequests(),
      notifications: getPublicNotifications(),
      bonusCodes: getBonusCodes(),
      affiliateProgramSettings: affiliateExport.programSettings,
      affiliatePartners: affiliateExport.partners,
      affiliatePayouts: affiliateExport.payouts,
      affiliateAttributions: affiliateExport.attributions,
      ...(claimedPasscodeHash ? { adminPasscodeHash: claimedPasscodeHash } : {}),
      ...getCloudSyncFlags(),
    });
  });

  app.post('/api/admin/cloud-sync/import', requireAdmin, (req, res) => {
    const body = (req.body ?? {}) as {
      paymentMethods?: unknown;
      payouts?: unknown;
      otcControls?: unknown;
      leaderboardSettings?: unknown;
      settingsUpdatedAt?: unknown;
      traders?: unknown;
      userAccounts?: unknown;
      quotexUsers?: unknown;
      walletRequests?: unknown;
      notifications?: unknown;
      bonusCodes?: unknown;
      affiliateProgramSettings?: unknown;
      affiliatePartners?: unknown;
      affiliatePayouts?: unknown;
      affiliateAttributions?: unknown;
      forceCloudOverwrite?: unknown;
      markSynced?: unknown;
    };
    const forceCloudOverwrite = body.forceCloudOverwrite === true;
    let methodsApplied = false;
    let settingsApplied = false;
    let tradersRestored = { added: 0, updated: 0 };
    let quotexUsersRestored = { updated: 0 };
    let walletRequestsRestored = { added: 0, updated: 0, hydratedTransactions: 0 };

    if (Array.isArray(body.paymentMethods) && body.paymentMethods.length > 0) {
      methodsApplied = applyCloudPaymentMethods(
        body.paymentMethods as Array<import('../shared/trading.ts').PaymentMethodConfig & { sortOrder?: number }>,
        { forceCloudOverwrite }
      );
    }
    if (body.payouts || body.otcControls || body.leaderboardSettings) {
      settingsApplied = applyCloudPlatformSettings(
        {
          payouts: body.payouts,
          otcControls: body.otcControls,
          leaderboardSettings: body.leaderboardSettings,
          settingsUpdatedAt: body.settingsUpdatedAt,
        },
        { forceCloudOverwrite }
      );
    }
    if (Array.isArray(body.traders) && body.traders.length > 0) {
      tradersRestored = restoreOrMergeCloudTraders(body.traders as CloudTraderImportItem[]);
    }
    if (Array.isArray(body.userAccounts) && body.userAccounts.length > 0) {
      for (const ua of body.userAccounts as CloudRestoredUserAccount[]) {
        if (!ua || typeof ua.email !== 'string') continue;
        const matched = findUserByEmail(ua.email);
        if (matched) {
          mergeCloudUserAccountIntoLocal(matched, ua);
        }
      }
    }
    if (Array.isArray(body.quotexUsers) && body.quotexUsers.length > 0) {
      quotexUsersRestored = mergeQuotexUsersIntoLocal(
        body.quotexUsers as QuotexUserImportItem[],
        userFirebaseUidByEmail
      );
    }
    if (Array.isArray(body.walletRequests) && body.walletRequests.length > 0) {
      walletRequestsRestored = restoreOrMergeCloudWalletRequests(
        body.walletRequests as CloudRestoredWalletRequest[],
        store,
        () => saveState(store)
      );
    }
    reconcileMissingApprovedDepositBalances(store, () => saveState(store));
    if (Array.isArray(body.notifications) && body.notifications.length > 0) {
      mergeCloudNotifications(
        body.notifications as import('../shared/trading.ts').AdminBroadcastNotification[]
      );
    }
    if (Array.isArray(body.bonusCodes) && body.bonusCodes.length > 0) {
      mergeCloudBonusCodes(
        body.bonusCodes as import('../shared/trading.ts').BonusPromoCode[]
      );
    }
    if (
      body.affiliateProgramSettings ||
      Array.isArray(body.affiliatePartners) ||
      Array.isArray(body.affiliatePayouts) ||
      Array.isArray(body.affiliateAttributions)
    ) {
      restoreOrMergeCloudAffiliates({
        programSettings: body.affiliateProgramSettings as AffiliateProgramSettings | undefined,
        partners: Array.isArray(body.affiliatePartners)
          ? (body.affiliatePartners as AffiliatePartner[])
          : undefined,
        payouts: Array.isArray(body.affiliatePayouts)
          ? (body.affiliatePayouts as AffiliatePayoutRequest[])
          : undefined,
        attributions: Array.isArray(body.affiliateAttributions)
          ? (body.affiliateAttributions as AffiliateReferralAttribution[])
          : undefined,
        forceReplace: forceCloudOverwrite,
      });
    }
    if (body.markSynced === true) {
      markCloudSynced({ payment: true, settings: true });
    }

    const adminReqs = getAllAdminRequests();
    const affiliateExport = getAffiliateCloudExport();
    res.json({
      methodsApplied,
      settingsApplied,
      tradersRestored,
      quotexUsersRestored,
      walletRequestsRestored,
      paymentMethods: getPaymentMethods(),
      payouts: getAssetPayouts(),
      otcControls: getOtcControls(),
      leaderboardSettings: getAdminLeaderboardSettings(),
      settingsUpdatedAt: getSettingsUpdatedAt(),
      traders: getAdminRegisteredTraders(),
      deposits: adminReqs.deposits,
      withdrawals: adminReqs.withdrawals,
      notifications: getPublicNotifications(),
      bonusCodes: getBonusCodes(),
      affiliates: getAdminAffiliateOverview(),
      exportTraders: getAdminCloudExportTraders(),
      exportWalletRequests: getAdminCloudExportWalletRequests(),
      exportAffiliateProgramSettings: affiliateExport.programSettings,
      exportAffiliatePartners: affiliateExport.partners,
      exportAffiliatePayouts: affiliateExport.payouts,
      exportAffiliateAttributions: affiliateExport.attributions,
      volumeStats: computePlatformStats(store),
      ...getCloudSyncFlags(),
    });
  });

  app.post('/api/admin/cloud-sync/mark-synced', requireAdmin, (req, res) => {
    const { payment, settings } = (req.body ?? {}) as {
      payment?: boolean;
      settings?: boolean;
    };
    markCloudSynced({ payment: Boolean(payment), settings: Boolean(settings) });
    res.json(getCloudSyncFlags());
  });

  app.get('/api/admin/otc-feed-status', requireAdmin, (_req, res) => {
    res.json({
      otcFeedStatus: getOtcExternalFeedStatus(),
      serverTime: Date.now(),
    });
  });

  app.get('/api/admin/otc-controls', requireAdmin, async (_req, res) => {
    if (!cloudHydratedOnce) {
      await hydratePlatformFromCloud();
    }
    await refreshCloudLivePendingTrades(false);
    res.json({
      otcControls: getOtcControls(),
      settingsUpdatedAt: getSettingsUpdatedAt(),
      otcExposures: getAdminOtcExposures(getAllPlatformLiveActiveTrades()),
      otcFeedStatus: getOtcExternalFeedStatus(),
    });
  });

  app.patch('/api/admin/otc-controls/:symbol', requireAdmin, async (req, res) => {
    if (!cloudHydratedOnce) {
      await hydratePlatformFromCloud();
    }
    const result = updateOtcControl(req.params.symbol, req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    stepMarketsOnly();
    const savedAt = await savePlatformSettingsToSupabaseRest(
      getAssetPayouts(),
      result.otcControls,
      result.settingsUpdatedAt,
      { force: true }
    );
    if (savedAt && savedAt > 0) {
      markCloudSynced({ settings: true });
      lastCloudHydrationAt = Date.now();
    }
    res.json({
      control: result.control,
      otcControls: result.otcControls,
      settingsUpdatedAt: savedAt && savedAt > result.settingsUpdatedAt ? savedAt : result.settingsUpdatedAt,
      cloudSynced: Boolean(savedAt && savedAt > 0),
      otcExposures: getAdminOtcExposures(getAllPlatformLiveActiveTrades()),
    });
  });

  app.patch('/api/admin/otc-controls-all', requireAdmin, async (req, res) => {
    if (!cloudHydratedOnce) {
      await hydratePlatformFromCloud();
    }
    const result = updateAllOtcControls(req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    stepMarketsOnly();
    const savedAt = await savePlatformSettingsToSupabaseRest(
      getAssetPayouts(),
      result.otcControls,
      result.settingsUpdatedAt,
      { force: true }
    );
    if (savedAt && savedAt > 0) {
      markCloudSynced({ settings: true });
      lastCloudHydrationAt = Date.now();
    }
    res.json({
      otcControls: result.otcControls,
      settingsUpdatedAt: savedAt && savedAt > result.settingsUpdatedAt ? savedAt : result.settingsUpdatedAt,
      cloudSynced: Boolean(savedAt && savedAt > 0),
      otcExposures: getAdminOtcExposures(getAllPlatformLiveActiveTrades()),
    });
  });

  app.get('/api/admin/traders', requireAdmin, async (_req, res) => {
    await hydratePlatformFromCloud();
    res.json({ traders: getAdminRegisteredTraders() });
  });

  app.get('/api/admin/audit-balance', requireAdmin, async (req, res) => {
    const rawUserId = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
    const rawEmail = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
    if (!rawUserId && !rawEmail) {
      res.status(400).json({ error: 'Provide userId or email query parameter.' });
      return;
    }
    if (rawUserId.length > 128 || rawEmail.length > 180) {
      res.status(400).json({ error: 'Invalid query parameter length.' });
      return;
    }
    const result = await auditUserBalanceInSupabaseRest({
      uid: rawUserId || undefined,
      email: rawEmail || undefined,
    });
    if (!result.ok) {
      res.status(404).json({ ok: false, error: result.error || 'Balance audit failed.' });
      return;
    }
    res.json({ ok: true, audit: result.audit });
  });

  app.post('/api/admin/cleanup-pending-trades', requireAdmin, async (req, res) => {
    const rawUserId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    if (rawUserId.length > 128) {
      res.status(400).json({ error: 'Invalid userId.' });
      return;
    }
    const result = await cleanupStalePendingTradesInSupabaseRest(rawUserId || undefined);
    if (!result.ok) {
      res.status(502).json({ ok: false, error: result.error || 'Pending trade cleanup failed.' });
      return;
    }
    res.json({
      ok: true,
      profilesCleaned: result.profilesCleaned ?? 0,
      openedTradesMarkedSettled: result.openedTradesMarkedSettled ?? 0,
    });
  });

  app.post('/api/admin/traders/:id/kyc', requireAdmin, async (req, res) => {
    const decision = req.body?.decision;
    if (decision !== 'VERIFIED' && decision !== 'UNVERIFIED') {
      res.status(400).json({ error: 'Decision must be VERIFIED or UNVERIFIED.' });
      return;
    }
    const emailHint = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const hasLocal =
      Boolean(findUserById(req.params.id)) || Boolean(emailHint && findUserByEmail(emailHint));
    if (!hasLocal) {
      await hydratePlatformFromCloud(true);
      const afterHydrate =
        Boolean(findUserById(req.params.id)) || Boolean(emailHint && findUserByEmail(emailHint));
      if (!afterHydrate && isServerSupabaseConfigured()) {
        const sbRow = await fetchSingleProfileFromSupabaseRest(req.params.id, emailHint);
        if (
          sbRow &&
          typeof sbRow.id === 'string' &&
          typeof sbRow.email === 'string' &&
          sbRow.email.includes('@')
        ) {
          restoreOrMergeCloudTraders(
            [
              {
                id: String(sbRow.id),
                email: String(sbRow.email),
                passwordHash: extractPasswordHashFromProfileRow(sbRow),
                fullName:
                  typeof sbRow.display_name === 'string' && sbRow.display_name.trim()
                    ? sbRow.display_name
                    : 'Trader',
                country: typeof sbRow.country === 'string' ? sbRow.country : 'BD',
                phone: typeof sbRow.phone === 'string' ? sbRow.phone : '',
                dateOfBirth: typeof sbRow.date_of_birth === 'string' ? sbRow.date_of_birth : '',
                deviceName: extractDeviceNameFromProfileRow(sbRow),
                ipAddress: extractIpAddressFromProfileRow(sbRow),
                kycStatus:
                  sbRow.kyc_status === 'VERIFIED' || sbRow.kyc_status === 'PENDING_REVIEW'
                    ? sbRow.kyc_status
                    : 'UNVERIFIED',
                kycSubmission: extractCleanKycSubmissionFromProfileRow(sbRow),
                demoBalance: Number(sbRow.demo_balance ?? 10000),
                liveBalance: Number(sbRow.live_balance ?? 0),
                activeMode: sbRow.active_mode === 'LIVE' ? 'LIVE' : 'DEMO',
                ledgerUpdatedAt: Number(sbRow.ledger_updated_at ?? 0) || undefined,
              },
            ],
            { allowMissingPasswordHash: true }
          );
        }
      }
    }

    const result = reviewTraderKyc(req.params.id, decision, emailHint);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (isServerSupabaseConfigured()) {
      await updateTraderKycInSupabaseRest({
        userId: result.trader.id,
        email: result.trader.email,
        kycStatus: decision,
        kycSubmission: result.trader.kycSubmission,
      }).catch(() => false);
    }
    res.json({
      trader: result.trader,
      traders: result.traders,
    });
  });

  app.get('/api/admin/traders/:id/kyc-file/:slot', requireAdmin, async (req, res) => {
    const slot = req.params.slot;
    if (slot !== 'front' && slot !== 'back' && slot !== 'document') {
      res.status(400).json({ error: 'Invalid document slot.' });
      return;
    }
    const emailHint = typeof req.query.email === 'string' ? req.query.email.trim() : '';
    let targetUser =
      findUserById(req.params.id) ?? (emailHint ? findUserByEmail(emailHint) : undefined);
    if (!targetUser) {
      await hydratePlatformFromCloud();
      targetUser =
        findUserById(req.params.id) ?? (emailHint ? findUserByEmail(emailHint) : undefined);
    }
    let file = targetUser ? readKycFileForUser(targetUser, slot) : null;
    let cloudReason: string | undefined;
    let cloudDetail: string | undefined;
    if (!file && (slot === 'front' || slot === 'back')) {
      if (isServerSupabaseConfigured()) {
        const fetched = await fetchKycFileDetailedFromSupabaseRest(
          req.params.id,
          targetUser?.email || emailHint,
          slot
        ).catch(() => ({
          file: null,
          reason: 'CLOUD_FETCH_ERROR' as const,
          detail: undefined as string | undefined,
        }));
        file = fetched.file;
        cloudReason = fetched.reason;
        cloudDetail = fetched.detail;
      } else {
        cloudReason = 'NOT_CONFIGURED';
      }
    }
    if (!file) {
      res.status(404).json({
        error: targetUser ? 'KYC document not found.' : 'Trader not found.',
        reason: cloudReason ?? 'LOCAL_MISSING',
        ...(cloudDetail ? { detail: cloudDetail } : {}),
      });
      return;
    }
    res.setHeader('Content-Type', file.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(file.buffer);
  });

  app.get('/api/admin/traders/:id/kyc-files', requireAdmin, async (req, res) => {
    const emailHint = typeof req.query.email === 'string' ? req.query.email.trim() : '';
    let targetUser =
      findUserById(req.params.id) ?? (emailHint ? findUserByEmail(emailHint) : undefined);
    if (!targetUser) {
      await hydratePlatformFromCloud();
      targetUser =
        findUserById(req.params.id) ?? (emailHint ? findUserByEmail(emailHint) : undefined);
    }

    const resolveSlot = async (
      slot: 'front' | 'back'
    ): Promise<{ dataUrl?: string; reason: string; detail?: string }> => {
      const localFile = targetUser ? readKycFileForUser(targetUser, slot) : null;
      if (localFile && localFile.buffer.length > 0) {
        return {
          dataUrl: `data:${localFile.mime};base64,${localFile.buffer.toString('base64')}`,
          reason: 'OK',
        };
      }
      if (isServerSupabaseConfigured()) {
        const fetched = await fetchKycFileDetailedFromSupabaseRest(
          req.params.id,
          targetUser?.email || emailHint,
          slot
        ).catch(() => ({
          file: null,
          reason: 'CLOUD_FETCH_ERROR' as const,
          detail: undefined as string | undefined,
        }));
        if (fetched.file && fetched.file.buffer.length > 0) {
          return {
            dataUrl: `data:${fetched.file.mime};base64,${fetched.file.buffer.toString('base64')}`,
            reason: 'OK',
          };
        }
        return { reason: fetched.reason, detail: fetched.detail };
      }
      return { reason: 'NOT_CONFIGURED' };
    };

    const [front, back] = await Promise.all([resolveSlot('front'), resolveSlot('back')]);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      front: front.dataUrl ?? null,
      back: back.dataUrl ?? null,
      frontReason: front.reason,
      backReason: back.reason,
      ...(front.detail ? { frontDetail: front.detail } : {}),
      ...(back.detail ? { backDetail: back.detail } : {}),
    });
  });

  app.post('/api/admin/deposits/:id/approve', requireAdmin, async (req, res) => {
    await hydratePlatformFromCloud(false, { adminMaxAgeMs: 120_000 });
    let pendingDep = getAllAdminRequests().deposits.find((d) => d.id === req.params.id);
    if (!pendingDep && isServerSupabaseConfigured()) {
      await hydratePlatformFromCloud(true);
      pendingDep = getAllAdminRequests().deposits.find((d) => d.id === req.params.id);
    }
    if (pendingDep && pendingDep.userId !== 'guest' && isServerSupabaseConfigured()) {
      const targetBefore =
        findUserById(pendingDep.userId) ?? findUserByEmail(pendingDep.userEmail);
      const sbSnap = await fetchUserProfileAndTradesFromSupabaseRest(
        pendingDep.userId,
        pendingDep.userEmail
      ).catch(() => null);
      if (targetBefore && sbSnap) {
        const sbAt = sbSnap.account.ledgerUpdatedAt ?? 0;
        const localAt = targetBefore.account.ledgerUpdatedAt ?? 0;
        if (localAt === 0 || sbAt >= localAt) {
          targetBefore.account.live.balance = computeAvailableLiveBalance(
            sbSnap.account.liveBalance,
            targetBefore.account.live.activeTrades
          );
          targetBefore.account.ledgerUpdatedAt = Math.max(localAt, sbAt);
        }
      }
    }
    const result = reviewDepositRequest({
      requestId: req.params.id,
      decision: 'APPROVED',
      note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      guestAccount: store,
      persistGuest: () => saveState(store),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const targetUser =
      result.request.userId !== 'guest'
        ? findUserById(result.request.userId) ?? findUserByEmail(result.request.userEmail)
        : undefined;
    if (targetUser) {
      const targetUid = userFirebaseUidByEmail.get(canonicalizeEmail(targetUser.email));
      if (targetUid) userCloudHydrationCache.delete(targetUid);
    }
    const liveBalance = targetUser ? targetUser.account.live.balance : store.live.balance;
    const methodLabel =
      resolvePaymentMethod(result.request.methodId, result.request.network)?.label ??
      result.request.network;
    const totalDepositedAmount =
      Math.round((result.request.amount + (result.request.bonusAmount ?? 0)) * 100) / 100;
    if (result.request.userId !== 'guest') {
      recordReferredTraderDeposit({
        traderUserId: targetUser?.id ?? result.request.userId,
        amount: result.request.amount,
      });
    }
    const emailNotification = await sendDepositCompleteEmail({
      email: result.request.userEmail,
      fullName: result.request.userName,
      amount: totalDepositedAmount,
      methodLabel,
      txHash: result.request.txHash,
      liveBalance,
    });
    const exportTrader = targetUser
      ? getAdminCloudExportTraderById(targetUser.id)
      : null;
    const exportWalletRequest = toWalletRequestBackupInputs({
      deposits: [result.request],
      withdrawals: [],
    })[0];
    let supabaseCreditOk = false;
    let supabaseWalletSyncOk = false;
    let supabaseBalance: number | undefined;
    let supabaseError: string | undefined;
    if (isServerSupabaseConfigured()) {
      const targetUid = targetUser
        ? userFirebaseUidByEmail.get(canonicalizeEmail(targetUser.email)) || targetUser.id
        : result.request.userId;
      const [walletRes, deltaRes] = await Promise.all([
        syncWalletRequestToSupabaseRestDetailed(result.request, 'DEPOSIT').catch((err) => ({
          ok: false as const,
          error: err instanceof Error ? err.message : 'wallet_requests sync failed',
        })),
        targetUid && targetUid !== 'guest'
          ? applyWalletDeltaInSupabaseRest({
              uid: targetUid,
              email: result.request.userEmail,
              deltaUsd: totalDepositedAmount,
              displayName: result.request.userName,
              country: targetUser?.country ?? 'BD',
              idempotencyKey: `deposit_approve:${result.request.id}`,
            }).catch((err) => ({
              ok: false as const,
              error: err instanceof Error ? err.message : 'Supabase balance credit failed',
            }))
          : Promise.resolve({ ok: false as const, error: undefined }),
      ]);
      supabaseWalletSyncOk = Boolean(walletRes.ok);
      if (deltaRes && deltaRes.ok) {
        supabaseCreditOk = true;
        if (typeof deltaRes.newBalance === 'number' && Number.isFinite(deltaRes.newBalance)) {
          supabaseBalance = Math.max(0, Math.round(deltaRes.newBalance * 100) / 100);
          if (targetUser) {
            targetUser.account.live.balance = supabaseBalance;
            for (const tx of targetUser.account.live.transactions) {
              if (tx.requestId === result.request.id && tx.type === 'DEPOSIT') {
                tx.balanceAfter = supabaseBalance;
              }
            }
            touchUserLedger(targetUser.account);
            saveUsersToDisk();
          }
        }
      }
      const errParts = [
        !deltaRes.ok && deltaRes.error ? `Balance: ${deltaRes.error}` : '',
        !walletRes.ok && walletRes.error ? `History: ${walletRes.error}` : '',
      ].filter(Boolean);
      if (errParts.length > 0) supabaseError = errParts.join(' | ');
    }
    res.json({
      request: result.request,
      volumeStats: computePlatformStats(store),
      deposits: getAllAdminRequests().deposits,
      traders: getAdminRegisteredTraders(),
      affiliates: getAdminAffiliateOverview(),
      exportTrader,
      exportWalletRequest,
      emailNotification,
      emailOutbox: getAdminEmailOutbox(),
      supabaseCreditOk,
      supabaseWalletSyncOk,
      ...(supabaseBalance !== undefined ? { supabaseBalance } : {}),
      ...(supabaseError ? { supabaseError } : {}),
    });
  });

  app.post('/api/admin/deposits/:id/reject', requireAdmin, async (req, res) => {
    await hydratePlatformFromCloud(false, { adminMaxAgeMs: 120_000 });
    if (!getAllAdminRequests().deposits.some((d) => d.id === req.params.id) && isServerSupabaseConfigured()) {
      await hydratePlatformFromCloud(true);
    }
    const result = reviewDepositRequest({
      requestId: req.params.id,
      decision: 'REJECTED',
      note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      guestAccount: store,
      persistGuest: () => saveState(store),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const targetRejectDepUser =
      result.request.userId !== 'guest'
        ? findUserById(result.request.userId) ?? findUserByEmail(result.request.userEmail)
        : undefined;
    const exportTrader = targetRejectDepUser
      ? getAdminCloudExportTraderById(targetRejectDepUser.id)
      : null;
    const exportWalletRequest = toWalletRequestBackupInputs({
      deposits: [result.request],
      withdrawals: [],
    })[0];
    let supabaseWalletSyncOk = false;
    let supabaseError: string | undefined;
    if (isServerSupabaseConfigured()) {
      const walletRes = await syncWalletRequestToSupabaseRestDetailed(result.request, 'DEPOSIT').catch(
        (err) => ({ ok: false as const, error: err instanceof Error ? err.message : 'wallet_requests sync failed' })
      );
      supabaseWalletSyncOk = Boolean(walletRes.ok);
      if (!walletRes.ok && walletRes.error) supabaseError = walletRes.error;
    }
    res.json({
      request: result.request,
      volumeStats: computePlatformStats(store),
      deposits: getAllAdminRequests().deposits,
      exportTrader,
      exportWalletRequest,
      supabaseWalletSyncOk,
      ...(supabaseError ? { supabaseError } : {}),
    });
  });

  app.post('/api/admin/withdrawals/:id/approve', requireAdmin, async (req, res) => {
    await hydratePlatformFromCloud(false, { adminMaxAgeMs: 120_000 });
    if (!getAllAdminRequests().withdrawals.some((w) => w.id === req.params.id) && isServerSupabaseConfigured()) {
      await hydratePlatformFromCloud(true);
    }
    const result = reviewWithdrawalRequest({
      requestId: req.params.id,
      decision: 'APPROVED',
      note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      guestAccount: store,
      persistGuest: () => saveState(store),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const methodLabel =
      resolvePaymentMethod(result.request.methodId, result.request.network)?.label ??
      result.request.network;
    const emailNotification = await sendCompleteWithdrawEmail({
      email: result.request.userEmail,
      fullName: result.request.userName,
      amount: result.request.amount,
      methodLabel,
      destinationAddress: result.request.destinationAddress,
    });
    const targetApproveWdUser =
      result.request.userId !== 'guest'
        ? findUserById(result.request.userId) ?? findUserByEmail(result.request.userEmail)
        : undefined;
    const exportTrader = targetApproveWdUser
      ? getAdminCloudExportTraderById(targetApproveWdUser.id)
      : null;
    const exportWalletRequest = toWalletRequestBackupInputs({
      deposits: [],
      withdrawals: [result.request],
    })[0];
    let supabaseWalletSyncOk = false;
    let supabaseError: string | undefined;
    if (isServerSupabaseConfigured()) {
      const walletRes = await syncWalletRequestToSupabaseRestDetailed(result.request, 'WITHDRAWAL').catch(
        (err) => ({ ok: false as const, error: err instanceof Error ? err.message : 'wallet_requests sync failed' })
      );
      supabaseWalletSyncOk = Boolean(walletRes.ok);
      if (!walletRes.ok && walletRes.error) supabaseError = walletRes.error;
    }
    res.json({
      request: result.request,
      volumeStats: computePlatformStats(store),
      withdrawals: getAllAdminRequests().withdrawals,
      traders: getAdminRegisteredTraders(),
      exportTrader,
      exportWalletRequest,
      emailNotification,
      emailOutbox: getAdminEmailOutbox(),
      supabaseWalletSyncOk,
      ...(supabaseError ? { supabaseError } : {}),
    });
  });

  app.post('/api/admin/withdrawals/:id/reject', requireAdmin, async (req, res) => {
    await hydratePlatformFromCloud(false, { adminMaxAgeMs: 120_000 });
    let pendingWd = getAllAdminRequests().withdrawals.find((w) => w.id === req.params.id);
    if (!pendingWd && isServerSupabaseConfigured()) {
      await hydratePlatformFromCloud(true);
      pendingWd = getAllAdminRequests().withdrawals.find((w) => w.id === req.params.id);
    }
    if (pendingWd && pendingWd.userId !== 'guest' && isServerSupabaseConfigured()) {
      const targetBefore =
        findUserById(pendingWd.userId) ?? findUserByEmail(pendingWd.userEmail);
      const sbSnap = await fetchUserProfileAndTradesFromSupabaseRest(
        pendingWd.userId,
        pendingWd.userEmail
      ).catch(() => null);
      if (targetBefore && sbSnap) {
        const sbAt = sbSnap.account.ledgerUpdatedAt ?? 0;
        const localAt = targetBefore.account.ledgerUpdatedAt ?? 0;
        if (localAt === 0 || sbAt >= localAt) {
          targetBefore.account.live.balance = computeAvailableLiveBalance(
            sbSnap.account.liveBalance,
            targetBefore.account.live.activeTrades
          );
          targetBefore.account.ledgerUpdatedAt = Math.max(localAt, sbAt);
        }
      }
    }
    const result = reviewWithdrawalRequest({
      requestId: req.params.id,
      decision: 'REJECTED',
      note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      guestAccount: store,
      persistGuest: () => saveState(store),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const targetRejectWdUser =
      result.request.userId !== 'guest'
        ? findUserById(result.request.userId) ?? findUserByEmail(result.request.userEmail)
        : undefined;
    if (targetRejectWdUser) {
      const targetUid = userFirebaseUidByEmail.get(canonicalizeEmail(targetRejectWdUser.email));
      if (targetUid) userCloudHydrationCache.delete(targetUid);
    }
    const exportTrader = targetRejectWdUser
      ? getAdminCloudExportTraderById(targetRejectWdUser.id)
      : null;
    const exportWalletRequest = toWalletRequestBackupInputs({
      deposits: [],
      withdrawals: [result.request],
    })[0];
    let supabaseWalletSyncOk = false;
    let supabaseRefundOk = false;
    let supabaseBalance: number | undefined;
    let supabaseError: string | undefined;
    if (isServerSupabaseConfigured()) {
      const targetUid = targetRejectWdUser
        ? userFirebaseUidByEmail.get(canonicalizeEmail(targetRejectWdUser.email)) ||
          targetRejectWdUser.id
        : result.request.userId;
      const [walletRes, deltaRes] = await Promise.all([
        syncWalletRequestToSupabaseRestDetailed(result.request, 'WITHDRAWAL').catch((err) => ({
          ok: false as const,
          error: err instanceof Error ? err.message : 'wallet_requests sync failed',
        })),
        targetUid && targetUid !== 'guest'
          ? applyWalletDeltaInSupabaseRest({
              uid: targetUid,
              email: result.request.userEmail,
              deltaUsd: result.request.amount,
              displayName: result.request.userName,
              country: targetRejectWdUser?.country ?? 'BD',
              idempotencyKey: `withdraw_reject_refund:${result.request.id}`,
            }).catch((err) => ({
              ok: false as const,
              error: err instanceof Error ? err.message : 'Supabase refund failed',
            }))
          : Promise.resolve({ ok: false as const, error: undefined }),
      ]);
      supabaseWalletSyncOk = Boolean(walletRes.ok);
      if (deltaRes && deltaRes.ok) {
        supabaseRefundOk = true;
        if (typeof deltaRes.newBalance === 'number' && Number.isFinite(deltaRes.newBalance)) {
          supabaseBalance = Math.max(0, Math.round(deltaRes.newBalance * 100) / 100);
          if (targetRejectWdUser) {
            targetRejectWdUser.account.live.balance = supabaseBalance;
            for (const tx of targetRejectWdUser.account.live.transactions) {
              if (tx.requestId === result.request.id && tx.type === 'WITHDRAWAL') {
                tx.balanceAfter = supabaseBalance;
              }
            }
            touchUserLedger(targetRejectWdUser.account);
            saveUsersToDisk();
          }
        }
      }
      const errParts = [
        !deltaRes.ok && deltaRes.error ? `Refund: ${deltaRes.error}` : '',
        !walletRes.ok && walletRes.error ? `History: ${walletRes.error}` : '',
      ].filter(Boolean);
      if (errParts.length > 0) supabaseError = errParts.join(' | ');
    }
    res.json({
      request: result.request,
      volumeStats: computePlatformStats(store),
      withdrawals: getAllAdminRequests().withdrawals,
      traders: getAdminRegisteredTraders(),
      exportTrader,
      exportWalletRequest,
      supabaseWalletSyncOk,
      supabaseRefundOk,
      ...(supabaseBalance !== undefined ? { supabaseBalance } : {}),
      ...(supabaseError ? { supabaseError } : {}),
    });
  });

  app.patch('/api/admin/payouts', requireAdmin, async (req, res) => {
    if (!cloudHydratedOnce) {
      await hydratePlatformFromCloud();
    }
    const result = updateAssetPayouts(req.body?.payouts ?? req.body ?? {});
    if (!result.valid) {
      res.status(400).json({ error: result.error });
      return;
    }
    const savedAt = await savePlatformSettingsToSupabaseRest(
      result.payouts,
      getOtcControls(),
      result.settingsUpdatedAt,
      { force: true }
    );
    if (savedAt && savedAt > 0) {
      markCloudSynced({ settings: true });
      lastCloudHydrationAt = Date.now();
    }
    res.json({
      payouts: result.payouts,
      settingsUpdatedAt: savedAt && savedAt > result.settingsUpdatedAt ? savedAt : result.settingsUpdatedAt,
    });
  });

  app.post('/api/admin/payment-methods', requireAdmin, async (req, res) => {
    if (!cloudHydratedOnce) {
      await hydratePlatformFromCloud();
    }
    const result = addPaymentMethod(req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const idx = Math.max(0, result.paymentMethods.length - 1);
    const cloudSynced = await syncAllPaymentMethodsToSupabaseRest(result.paymentMethods).catch(
      async () => savePaymentMethodToSupabaseRest(result.method, idx).catch(() => false)
    );
    if (cloudSynced) {
      markCloudSynced({ payment: true });
      lastCloudHydrationAt = Date.now();
    }
    res.status(201).json({
      method: result.method,
      paymentMethods: result.paymentMethods,
      cloudSynced,
    });
  });

  app.patch('/api/admin/payment-methods/:id', requireAdmin, async (req, res) => {
    if (!cloudHydratedOnce) {
      await hydratePlatformFromCloud();
    }
    const result = updatePaymentMethod(req.params.id, req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const idx = Math.max(
      0,
      result.paymentMethods.findIndex((m) => m.id === result.method.id)
    );
    const cloudSynced = await savePaymentMethodToSupabaseRest(result.method, idx).catch(() => false);
    if (cloudSynced) {
      lastCloudHydrationAt = Date.now();
    }
    res.json({
      method: result.method,
      paymentMethods: result.paymentMethods,
      cloudSynced,
    });
  });

  app.delete('/api/admin/payment-methods/:id', requireAdmin, async (req, res) => {
    if (!cloudHydratedOnce) {
      await hydratePlatformFromCloud();
    }
    const result = deletePaymentMethod(req.params.id);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const cloudSynced = await deletePaymentMethodFromSupabaseRest(req.params.id).catch(() => false);
    if (cloudSynced) {
      lastCloudHydrationAt = Date.now();
    }
    res.json({
      deletedId: req.params.id,
      paymentMethods: result.paymentMethods,
      cloudSynced,
    });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      if (req.path.startsWith('/api')) {
        const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
        const status =
          errObj?.type === 'entity.too.large'
            ? 413
            : typeof errObj?.status === 'number'
              ? errObj.status
              : typeof errObj?.statusCode === 'number'
                ? errObj.statusCode
                : 500;
        const message =
          status === 413
            ? 'Uploaded files are too large. Please upload smaller photos and try again.'
            : status === 400
              ? 'Invalid request payload.'
              : 'Internal server error.';
        res.status(status).json({ error: message });
        return;
      }
      next(err);
    }
  );

  return {
    app,
    stepMarketsOnly,
    settleTradesOnly,
    pollExternalOtc,
    pollRealForex,
    refreshFxAnchors,
  };
}
