import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Handshake,
  History,
  ReceiptText,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { TopBar } from './components/TopBar';
import { Sidebar, type NavTab } from './components/Sidebar';
import { SettingsPanel } from './components/SettingsPanel';
import { MobileBottomNav, type MobileNavAction } from './components/MobileBottomNav';
import { TradingChart } from './components/TradingChart';
import { TradeExecutionPanel } from './components/TradeExecutionPanel';
import { TradesHistoryPanel } from './components/TradesHistoryPanel';
import { DepositModal } from './components/DepositModal';
import { WithdrawalModal } from './components/WithdrawalModal';
import { AdminDashboard } from './components/AdminDashboard';
import { AffiliatePortal } from './components/AffiliatePortal';
import { TransactionsView } from './components/TransactionsView';
import { LeaderboardView } from './components/LeaderboardView';
import { onIdTokenChanged, signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import { AuthView, type AuthMode } from './components/AuthView';
import { LandingAuthPage } from './components/LandingAuthPage';
import { InAppBrowserBanner } from './components/InAppBrowserBanner';
import { Logo } from './components/Logo';
import { ProfileView } from './components/ProfileView';
import { AssetSelector, type TickerQuote } from './components/AssetSelector';
import {
  auth,
  googleProvider,
  subscribeFirebaseAdminAuth,
} from './firebase';
import firebaseConfig from '../firebase-applet-config.json';
import { parseFirebaseGoogleAuthError } from './shared/firebaseAuthHelpers';
import { detectInAppBrowser } from './shared/browserCompat';
import {
  decodePendingTradesJson,
  encodePendingTradesJson,
  getUtcDayKey,
  mergePaymentMethodListsMonotonic,
  shouldBackfillUntradedCloudBalance,
} from './shared/firestorePayload';
import {
  buildLiveDailyLeaderboard,
  compareDailyLeaderboardRows,
  compareLeaderboardEntries,
  getLeaderboardWindowBounds,
  isSyntheticLeaderboardUid,
  normalizeLeaderboardCountryCode,
  reconcileCurrentUserLeaderboardEntries,
  resolveAuthoritativeDailyUserSummary,
} from './shared/leaderboard';
import {
  fetchWithTimeout,
  hasExternalApiBase,
  parseApiResponse,
  resolveApiUrl,
} from './utils/apiClient';
import {
  getSupabaseConfig,
  getSupabaseConfigVersion,
  hydrateSupabaseConfigFromRuntime,
  subscribeSupabaseConfigChange,
  testSupabaseConnection,
  type SupabaseConnectionCheckResult,
} from './lib/supabase';
import {
  clearInMemoryPendingCloudTradeSync,
  enqueuePendingCloudTradeSync,
  loadPendingCloudTradeSync,
  removePendingCloudTradeSync,
} from './lib/localBackup';
import {
  applyWalletDeltaToSupabaseUser,
  ensureSupabaseUserInitialized,
  fetchFreshLiveStateAndLeaderboardFromSupabase,
  loadDailyBalancesFromSupabase,
  loadDailyLeaderboardFromSupabase,
  loadDailyLeaderboardFromSupabaseSafe,
  loadNotificationsFromSupabase,
  loadPaymentMethodsFromSupabase,
  loadPlatformSettingsFromSupabase,
  loadUserAccountFromSupabase,
  loadUserProfileFromSupabase,
  loadUserProfileSnapshotFromSupabase,
  loadUserSubcollectionsFromSupabase,
  openLiveTradeInSupabase,
  saveKycRegistryToSupabase,
  settleTradeAtomicallyInSupabase,
  subscribeAdminAffiliateAttributionsFromSupabase,
  subscribeAdminAffiliatePayoutsFromSupabase,
  subscribeAdminAffiliatesFromSupabase,
  subscribeAdminProfilesBundleFromSupabase,
  subscribeAffiliateProgramConfigFromSupabase,
  subscribeBonusCodesFromSupabase,
  subscribeDailyLeaderboardFromSupabase,
  subscribeNotificationsFromSupabase,
  subscribePaymentMethodsFromSupabase,
  subscribePlatformSettingsFromSupabase,
  subscribeSupabaseDailyBalancesRealtime,
  subscribeSupabaseLeaderboardUsersRealtime,
  subscribeSupabaseTradesRealtime,
  subscribeSupabaseUserRealtime,
  subscribeWalletRequestsFromSupabase,
  syncAuthoritativeBalanceToSupabaseUser,
  syncSessionStateAtomicallyInSupabase,
  syncUserDepositsBatchToSupabase,
  isSupabaseAnonBlocked,
  markSupabaseAnonBlocked,
  syncUserLiveLeaderboardDailyToSupabase,
  syncUserWithdrawalsBatchToSupabase,
} from './lib/supabaseStore';
import {
  useRealtimePersistence,
  type RealtimePersistenceSnapshot,
} from './hooks/useRealtimePersistence';
import type { CloudRestoredLeaderboardDailyEntry } from './shared/firestorePayload';
import {
  applyOptimisticSettlementsToLiveBalance,
  computeAtomicQuotexSettlement,
  computeAvailableLiveBalance,
  getUtcDateKey,
  pickMostAdvancedQuotexUser,
  quotexTradeDocToClosedTrade,
  quotexUsersToLeaderboardEntries,
  reconcileDailyBalancesFromClosedTrades,
  roundUsd,
  runWithBoundedConcurrency,
  shouldAcceptRealtimeProfileSnapshot,
  type DailyBalanceDoc,
  type QuotexTradeDoc,
  type QuotexUserDoc,
} from './shared/quotexPersistence';
import {
  clearPersistedAdminSnapshot,
  loadPersistedAdminSnapshot,
  mergeTraderFromCloudEmail,
  savePersistedAdminSnapshot,
  type AdminAffiliateOverviewData,
  type AdminSharedStore,
  type AdminTab,
  type PersistedAdminSnapshot,
  type PlatformVolumeStats,
} from './utils/adminSharedStore';
import {
  playTradeOutcomeSound,
  playTradeSound,
  primeTradeAudio,
  resolveBatchTradeOutcomeSound,
} from './utils/sound';
import {
  loadPlatformSettings,
  savePlatformSettings,
  type PlatformSettings,
} from './utils/platformSettings';
import {
  loadChartBgFromIndexedDb,
  saveChartBgToIndexedDb,
} from './utils/chartBgStorage';
import {
  ASSET_MAP,
  ASSETS,
  DEMO_REFILL_TARGET,
  DEFAULT_ASSET_PAYOUTS,
  DEFAULT_ADMIN_LEADERBOARD_SETTINGS,
  DEFAULT_LEADERBOARD_DISPLAY_LIMIT,
  DEFAULT_OTC_CONTROLS,
  DEFAULT_PAYMENT_METHODS,
  applyOptimisticTradeToState,
  calculateDemoRefillAmount,
  evaluateFloatingOutcome,
  generateClientTradeId,
  getFirstAvailableClockExpiryMs,
  isForexMarketOpenUtc,
  isOtcSymbol,
  isValidAssetSymbol,
  isValidExpiration,
  mergeActiveTradesMonotonic,
  mergeClosedTradesById,
  mergeWalletRequestsById,
  mergeWalletTransactionsById,
  reconcileAccountStateWithPendingTrades,
  reconcileTransactionsWithWalletRequests,
  resolveClockExpiryFromSelection,
  rollbackOptimisticTradeFromState,
  validateTradeOrder,
  type AccountMode,
  type AccountState,
  type ActiveTrade,
  type AdminBroadcastNotification,
  type AdminLeaderboardSettings,
  type AssetPayoutMap,
  type AssetSymbol,
  type BonusPromoCode,
  type ClosedTrade,
  type CryptoDepositRequest,
  type CryptoWithdrawalRequest,
  type ExpirationSeconds,
  type ExpiryMode,
  type OtcControlMap,
  type OtcLiveExposure,
  type PaymentMethodConfig,
  type PendingOptimisticTrade,
  isValidTimeframe,
  type Timeframe,
  type TradeDirection,
  type WalletTransaction,
} from './shared/trading';
import { resolveLedgerSettlementPrice, roundToDecimals } from './shared/otcEngine';
import {
  canonicalizeEmail,
  isOwnerAdminEmail,
  type AdminTraderSummary,
  type IdDocumentType,
  type SavedAccountEntry,
  type UserProfile,
} from './shared/auth';
import {
  DEFAULT_OTP_SECURITY_SETTINGS,
  type EmailOutboxEntry,
  type EmailTransportStatus,
  type LoginSubmitResult,
  type OtpChallengePrompt,
  type OtpSecuritySettings,
} from './shared/emailAlerts';
import {
  DEFAULT_AFFILIATE_PROGRAM_SETTINGS,
  extractReferralParamsFromLocation,
  normalizeCampaignSlug,
  normalizePartnerCode,
  type AffiliateProgramSettings,
} from './shared/affiliate';
import {
  loadSavedAccounts,
  removeSavedAccount,
  upsertSavedAccount,
} from './utils/savedAccounts';

const INITIAL_QUOTES: Record<AssetSymbol, TickerQuote> = Object.fromEntries(
  ASSETS.map((a) => [a.symbol, { price: a.basePrice, change24h: a.initialChange24h }])
) as Record<AssetSymbol, TickerQuote>;

const TERMINAL_PREFS_KEY = 'ot_terminal_prefs_v1';
const READ_NOTIFICATIONS_KEY = 'ot_read_notif_ids_v1';
const REFERRAL_ATTRIBUTION_KEY = 'ot_referral_attribution_v1';
const SUB_AFFILIATE_KEY = 'ot_sub_affiliate_v1';
interface LocalDemoLedger {
  demoBalance: number;
  activeTrades: ActiveTrade[];
  closedTrades: ClosedTrade[];
  transactions: WalletTransaction[];
}

function createDefaultDemoLedger(): LocalDemoLedger {
  return {
    demoBalance: DEMO_REFILL_TARGET,
    activeTrades: [],
    closedTrades: [],
    transactions: [],
  };
}

const DEMO_LEDGER_STORAGE_PREFIX = 'ot_demo_ledger_v2:';

let activeServerTradeMirrors = 0;
const serverTradeMirrorWaiters: Array<() => void> = [];

async function runLimitedServerTradeMirror<T>(fn: () => Promise<T>, maxConcurrency = 4): Promise<T> {
  if (activeServerTradeMirrors >= maxConcurrency) {
    await new Promise<void>((resolve) => serverTradeMirrorWaiters.push(resolve));
  }
  activeServerTradeMirrors += 1;
  try {
    return await fn();
  } finally {
    activeServerTradeMirrors = Math.max(0, activeServerTradeMirrors - 1);
    const next = serverTradeMirrorWaiters.shift();
    if (next) next();
  }
}

function loadPersistedDemoLedger(ownerKey: string): LocalDemoLedger | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${DEMO_LEDGER_STORAGE_PREFIX}${ownerKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalDemoLedger> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const demoBalance =
      typeof parsed.demoBalance === 'number' && Number.isFinite(parsed.demoBalance) && parsed.demoBalance >= 0
        ? Math.round(parsed.demoBalance * 100) / 100
        : DEMO_REFILL_TARGET;
    const activeTrades = Array.isArray(parsed.activeTrades)
      ? parsed.activeTrades.filter(
          (t): t is ActiveTrade =>
            Boolean(t) &&
            typeof t === 'object' &&
            typeof t.id === 'string' &&
            typeof t.symbol === 'string' &&
            typeof t.amount === 'number' &&
            Number.isFinite(t.amount) &&
            t.amount > 0 &&
            typeof t.expiresAt === 'number' &&
            Number.isFinite(t.expiresAt)
        )
      : [];
    const closedTrades = Array.isArray(parsed.closedTrades)
      ? parsed.closedTrades
          .filter(
            (t): t is ClosedTrade =>
              Boolean(t) && typeof t === 'object' && typeof t.id === 'string' && typeof t.settledAt === 'number'
          )
          .slice(0, 200)
      : [];
    const transactions = Array.isArray(parsed.transactions)
      ? parsed.transactions
          .filter((tx): tx is WalletTransaction => Boolean(tx) && typeof tx === 'object' && typeof tx.id === 'string')
          .slice(0, 200)
      : [];
    return { demoBalance, activeTrades, closedTrades, transactions };
  } catch {
    return null;
  }
}

function savePersistedDemoLedger(ownerKey: string, ledger: LocalDemoLedger): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: LocalDemoLedger = {
      demoBalance:
        typeof ledger.demoBalance === 'number' && Number.isFinite(ledger.demoBalance) && ledger.demoBalance >= 0
          ? Math.round(ledger.demoBalance * 100) / 100
          : DEMO_REFILL_TARGET,
      activeTrades: ledger.activeTrades.slice(0, 100),
      closedTrades: ledger.closedTrades.slice(0, 200),
      transactions: ledger.transactions.slice(0, 200),
    };
    window.localStorage.setItem(`${DEMO_LEDGER_STORAGE_PREFIX}${ownerKey}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota/access errors
  }
}

function purgeLegacyDemoLedgerStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith('ot_demo_ledger_v1')) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors
  }
}

const EXPLICIT_LOGOUT_STORAGE_KEY = 'ot_explicit_logout';

function readExplicitLogoutFlag(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(EXPLICIT_LOGOUT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeExplicitLogoutFlag(loggedOut: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (loggedOut) {
      window.sessionStorage.setItem(EXPLICIT_LOGOUT_STORAGE_KEY, '1');
    } else {
      window.sessionStorage.removeItem(EXPLICIT_LOGOUT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

interface StoredReferralAttribution {
  partnerCode: string;
  campaignSlug?: string;
}

function isAffiliatePath(pathname: string): boolean {
  return pathname === '/affiliate' || pathname === '/partner';
}

function loadStoredReferralAttribution(): StoredReferralAttribution | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(REFERRAL_ATTRIBUTION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredReferralAttribution>;
    const partnerCode = normalizePartnerCode(parsed.partnerCode);
    if (!partnerCode) return null;
    const campaignSlug = normalizeCampaignSlug(parsed.campaignSlug);
    return {
      partnerCode,
      campaignSlug: campaignSlug || undefined,
    };
  } catch {
    return null;
  }
}

function saveStoredReferralAttribution(attr: StoredReferralAttribution | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!attr) {
      window.localStorage.removeItem(REFERRAL_ATTRIBUTION_KEY);
    } else {
      window.localStorage.setItem(REFERRAL_ATTRIBUTION_KEY, JSON.stringify(attr));
    }
  } catch {
    // Ignore storage access errors
  }
}

function loadStoredSubAffiliateCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizePartnerCode(window.localStorage.getItem(SUB_AFFILIATE_KEY));
  } catch {
    return '';
  }
}

function loadReadNotificationIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(READ_NOTIFICATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string').slice(-100)
      : [];
  } catch {
    return [];
  }
}

const DELETED_NOTIFICATIONS_KEY = 'option_trading_deleted_notifications_v1';

function loadDeletedNotificationIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(DELETED_NOTIFICATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string').slice(-150)
      : [];
  } catch {
    return [];
  }
}

function saveDeletedNotificationIds(ids: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      DELETED_NOTIFICATIONS_KEY,
      JSON.stringify(Array.from(ids).slice(-150))
    );
  } catch {
    // Ignore storage quota errors
  }
}

function mergeNotificationsStable(
  prev: AdminBroadcastNotification[],
  incoming: readonly AdminBroadcastNotification[],
  deletedIds?: ReadonlySet<string>
): AdminBroadcastNotification[] {
  if (incoming.length === 0) return prev;
  const map = new Map<string, AdminBroadcastNotification>();
  for (const item of prev) {
    if (!deletedIds || !deletedIds.has(item.id)) {
      map.set(item.id, item);
    }
  }
  for (const item of incoming) {
    if (!item || typeof item.id !== 'string' || !item.id) continue;
    if (deletedIds && deletedIds.has(item.id)) continue;
    map.set(item.id, item);
  }
  const next = Array.from(map.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 50);

  if (next.length === prev.length) {
    let identical = true;
    for (let i = 0; i < next.length; i += 1) {
      const a = next[i];
      const b = prev[i];
      if (
        a.id !== b.id ||
        a.title !== b.title ||
        a.message !== b.message ||
        a.category !== b.category ||
        a.createdAt !== b.createdAt
      ) {
        identical = false;
        break;
      }
    }
    if (identical) return prev;
  }
  return next;
}

const USER_SESSION_TOKEN_KEY = 'option_trading_session_token_v1';
const LAST_ACTIVE_USER_KEY = 'option_trading_active_user_v1';

function readStoredSessionToken(): string | null {
  if (typeof window === 'undefined' || readExplicitLogoutFlag()) return null;
  try {
    const raw = window.localStorage.getItem(USER_SESSION_TOKEN_KEY);
    return raw && raw.trim().length > 10 ? raw.trim() : null;
  } catch {
    return null;
  }
}

function readStoredActiveUser(): UserProfile | null {
  if (typeof window === 'undefined' || readExplicitLogoutFlag()) return null;
  try {
    const raw = window.localStorage.getItem(LAST_ACTIVE_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserProfile> | null;
    if (!parsed || typeof parsed.id !== 'string' || typeof parsed.email !== 'string') {
      return null;
    }
    if (!parsed.id.trim() || !parsed.email.includes('@')) return null;
    return {
      id: parsed.id,
      fullName: typeof parsed.fullName === 'string' && parsed.fullName.trim() ? parsed.fullName : 'Trader',
      email: parsed.email,
      country: typeof parsed.country === 'string' && parsed.country.trim() ? parsed.country : 'BD',
      phone: typeof parsed.phone === 'string' ? parsed.phone : '',
      dateOfBirth: typeof parsed.dateOfBirth === 'string' ? parsed.dateOfBirth : '',
      createdAt:
        typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt)
          ? parsed.createdAt
          : Date.now(),
      kycStatus:
        parsed.kycStatus === 'VERIFIED' || parsed.kycStatus === 'PENDING_REVIEW'
          ? parsed.kycStatus
          : 'UNVERIFIED',
      kycSubmission: null,
    };
  } catch {
    return null;
  }
}

function persistActiveSession(token: string | null, profile: UserProfile | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token && token.trim().length > 10) {
      window.localStorage.setItem(USER_SESSION_TOKEN_KEY, token.trim());
    } else if (token === null) {
      window.localStorage.removeItem(USER_SESSION_TOKEN_KEY);
    }
    if (profile && profile.id && profile.email) {
      const sanitized: UserProfile = {
        id: profile.id,
        fullName: profile.fullName,
        email: profile.email,
        country: profile.country,
        phone: profile.phone,
        dateOfBirth: profile.dateOfBirth,
        createdAt: profile.createdAt,
        kycStatus: profile.kycStatus,
        kycSubmission: null,
      };
      window.localStorage.setItem(LAST_ACTIVE_USER_KEY, JSON.stringify(sanitized));
    } else if (profile === null) {
      window.localStorage.removeItem(LAST_ACTIVE_USER_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

interface TerminalPrefs {
  selectedSymbol: AssetSymbol;
  timeframe: Timeframe;
  durationSeconds: ExpirationSeconds;
  expiryMode: ExpiryMode;
  investment: number;
}

function loadTerminalPrefs(): TerminalPrefs {
  const defaults: TerminalPrefs = {
    selectedSymbol: 'EURUSD_OTC',
    timeframe: '1m',
    durationSeconds: 60,
    expiryMode: 'timer',
    investment: 100,
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(TERMINAL_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<TerminalPrefs>;
    const resolvedSymbol = isValidAssetSymbol(parsed.selectedSymbol)
      ? parsed.selectedSymbol
      : defaults.selectedSymbol;
    const rawDuration = isValidExpiration(parsed.durationSeconds)
      ? parsed.durationSeconds
      : defaults.durationSeconds;
    return {
      selectedSymbol: resolvedSymbol,
      timeframe: isValidTimeframe(parsed.timeframe) ? parsed.timeframe : defaults.timeframe,
      durationSeconds:
        !isOtcSymbol(resolvedSymbol) && rawDuration < 60 ? 60 : rawDuration,
      expiryMode: parsed.expiryMode === 'clock' ? 'clock' : 'timer',
      investment:
        typeof parsed.investment === 'number' &&
        Number.isFinite(parsed.investment) &&
        parsed.investment >= 1 &&
        parsed.investment <= 50000
          ? Math.round(parsed.investment * 100) / 100
          : defaults.investment,
    };
  } catch {
    return defaults;
  }
}

async function waitForFirebaseAuthReady(): Promise<void> {
  const maybeReady = (auth as unknown as { authStateReady?: () => Promise<void> }).authStateReady;
  if (typeof maybeReady === 'function') {
    await Promise.race([
      maybeReady.call(auth).catch(() => undefined),
      new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
    ]);
  }
}

async function withBootTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: number | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = window.setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    if (timer !== null) {
      window.clearTimeout(timer);
    }
  }
}

export default function App() {
  const initialPrefsRef = useRef<TerminalPrefs | null>(null);
  if (initialPrefsRef.current === null) {
    initialPrefsRef.current = loadTerminalPrefs();
  }
  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(
    () => typeof window !== 'undefined' && window.location.pathname === '/admin'
  );
  const isAdminRouteRef = useRef<boolean>(isAdminRoute);
  isAdminRouteRef.current = isAdminRoute;
  const [isAffiliateRoute, setIsAffiliateRoute] = useState<boolean>(
    () => typeof window !== 'undefined' && isAffiliatePath(window.location.pathname)
  );
  const [isAffiliatePartner, setIsAffiliatePartner] = useState<boolean>(false);
  const returnToAffiliateAfterAuthRef = useRef<boolean>(false);
  const [referralAttribution, setReferralAttribution] = useState<StoredReferralAttribution | null>(
    () => loadStoredReferralAttribution()
  );
  const [subAffiliateCodeHint, setSubAffiliateCodeHint] = useState<string>(
    () => loadStoredSubAffiliateCode()
  );
  const trackedClickKeyRef = useRef<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('trade');
  const activeTabRef = useRef<NavTab>('trade');
  activeTabRef.current = activeTab;
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings>(() =>
    loadPlatformSettings()
  );
  const platformSettingsRef = useRef<PlatformSettings>(platformSettings);
  platformSettingsRef.current = platformSettings;
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileStripVisible, setMobileStripVisible] = useState(true);
  const [mobileHelpOpen, setMobileHelpOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [mobileTradesOpen, setMobileTradesOpen] = useState(false);
  const [mobileAssetSheetOpen, setMobileAssetSheetOpen] = useState(false);
  const [depositModalOpen, setDepositModalOpen] = useState(false);
  const [withdrawModalOpen, setWithdrawModalOpen] = useState(false);
  const initialAdminSnapRef = useRef<PersistedAdminSnapshot | null | undefined>(undefined);
  if (initialAdminSnapRef.current === undefined) {
    initialAdminSnapRef.current = loadPersistedAdminSnapshot();
  }
  const initialAdminSnap = initialAdminSnapRef.current;

  const [notifications, setNotifications] = useState<AdminBroadcastNotification[]>(
    initialAdminSnap?.notifications ?? []
  );
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>(() =>
    loadReadNotificationIds()
  );
  const deletedNotificationIdsRef = useRef<Set<string>>(new Set(loadDeletedNotificationIds()));
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const applyNotificationsUpdate = useCallback(
    (incoming: AdminBroadcastNotification[], options?: { deletedId?: string }) => {
      if (options?.deletedId) {
        const cleanId = options.deletedId.trim();
        if (cleanId) {
          deletedNotificationIdsRef.current.add(cleanId);
          saveDeletedNotificationIds(deletedNotificationIdsRef.current);
          setNotifications((prev) => prev.filter((item) => item.id !== cleanId));
          return;
        }
      }
      setNotifications((prev) =>
        mergeNotificationsStable(prev, incoming, deletedNotificationIdsRef.current)
      );
    },
    []
  );

  const initialStoredUserRef = useRef<UserProfile | null>(readStoredActiveUser());
  const initialStoredTokenRef = useRef<string | null>(readStoredSessionToken());
  const [user, setUser] = useState<UserProfile | null>(() =>
    initialStoredTokenRef.current ? initialStoredUserRef.current : null
  );
  const currentUserRef = useRef<UserProfile | null>(
    initialStoredTokenRef.current ? initialStoredUserRef.current : null
  );
  currentUserRef.current = user;
  const accountStateOwnerRef = useRef<string | null>(
    initialStoredTokenRef.current && initialStoredUserRef.current
      ? initialStoredUserRef.current.id
      : null
  );
  const walletRequestsOwnerRef = useRef<string | null>(
    initialStoredTokenRef.current && initialStoredUserRef.current
      ? initialStoredUserRef.current.id
      : null
  );
  const isOwnerAdmin = isOwnerAdminEmail(user?.email);
  const [authChecked, setAuthChecked] = useState(false);
  const [isHydratingAccount, setIsHydratingAccount] = useState(false);
  const [liveBalanceLoaded, setLiveBalanceLoaded] = useState(false);
  const liveBalanceLoadedRef = useRef(false);
  liveBalanceLoadedRef.current = liveBalanceLoaded;
  const [demoAccessGranted, setDemoAccessGranted] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') === '1' || params.get('demo') === '1';
  });
  const [savedAccounts, setSavedAccounts] = useState<SavedAccountEntry[]>(() =>
    loadSavedAccounts()
  );
  const authTokenRef = useRef<string | null>(initialStoredTokenRef.current);
  const firebaseIdTokenRef = useRef<string | null>(null);
  const [firebaseIdToken, setFirebaseIdToken] = useState<string | null>(null);
  const firebaseUidRef = useRef<string | null>(null);
  const [firebaseActiveUser, setFirebaseActiveUser] = useState<{
    uid: string;
    email: string | null;
    displayName: string;
    isAnonymous: boolean;
    emailVerified: boolean;
  } | null>(null);
  const firebaseActiveUserRef = useRef(firebaseActiveUser);
  firebaseActiveUserRef.current = firebaseActiveUser;
  const [quotexUser, setQuotexUser] = useState<QuotexUserDoc | null>(null);
  const quotexUserRef = useRef<QuotexUserDoc | null>(null);
  quotexUserRef.current = quotexUser;
  const [quotexTrades, setQuotexTrades] = useState<QuotexTradeDoc[]>([]);
  const quotexTradesRef = useRef<QuotexTradeDoc[]>([]);
  quotexTradesRef.current = quotexTrades;
  const [dailyBalances, setDailyBalances] = useState<DailyBalanceDoc[]>([]);
  const dailyBalancesRef = useRef<DailyBalanceDoc[]>([]);
  dailyBalancesRef.current = dailyBalances;
  const [quotexLeaderboardUsers, setQuotexLeaderboardUsers] = useState<QuotexUserDoc[]>([]);
  const [dailyLeaderboardEntries, setDailyLeaderboardEntries] = useState<CloudRestoredLeaderboardDailyEntry[]>([]);
  const lastHealedLeaderboardSigRef = useRef<string>('');
  const [utcDayKey, setUtcDayKey] = useState<string>(() => getUtcDayKey(Date.now()));
  const commitDailyLeaderboardEntries = useCallback(
    (incoming: readonly CloudRestoredLeaderboardDailyEntry[], options?: { singleRow?: boolean }) => {
      setDailyLeaderboardEntries((prev) => {
        const currentDay = getUtcDayKey(Date.now() + clockOffsetMsRef.current);
        if (options?.singleRow) {
          if (incoming.length === 0) return prev;
          const row = incoming[0];
          const existing = prev.find((r) => r.dayKey === row.dayKey && r.uid === row.uid);
          if (existing && row.tradesCount < existing.tradesCount) {
            return prev;
          }
          const next = [
            ...prev.filter((r) => !(r.dayKey === row.dayKey && r.uid === row.uid)),
            row,
          ].sort(compareDailyLeaderboardRows);
          if (
            next.length === prev.length &&
            next.every((r, idx) => {
              const p = prev[idx];
              return (
                p &&
                p.uid === r.uid &&
                p.dayKey === r.dayKey &&
                p.displayName === r.displayName &&
                p.country === r.country &&
                p.tradesCount === r.tradesCount &&
                p.winCount === r.winCount &&
                Math.abs(p.netProfitUsd - r.netProfitUsd) < 0.005
              );
            })
          ) {
            return prev;
          }
          return next;
        }

        // Ignore spurious empty snapshot on the same active UTC day (e.g., transient empty read/RLS hiccup)
        if (incoming.length === 0) {
          const prevHasCurrentDay = prev.some((r) => r.dayKey === currentDay);
          if (prevHasCurrentDay) return prev;
          return prev.length === 0 ? prev : [];
        }

        const prevByKey = new Map(prev.map((r) => [`${r.dayKey}::${r.uid}`, r]));
        const nextByKey = new Map<string, CloudRestoredLeaderboardDailyEntry>();
        for (const row of incoming) {
          if (!row?.uid || !row?.dayKey) continue;
          const k = `${row.dayKey}::${row.uid}`;
          const existing = prevByKey.get(k);
          // Within the same UTC day, tradesCount is monotonically non-decreasing:
          // never let a stale replica row regress a trader's rank or profit upward/downward!
          if (existing && row.tradesCount < existing.tradesCount) {
            nextByKey.set(k, existing);
          } else {
            nextByKey.set(k, row);
          }
        }
        const sorted = Array.from(nextByKey.values()).sort(compareDailyLeaderboardRows);
        if (
          sorted.length === prev.length &&
          sorted.every((r, idx) => {
            const p = prev[idx];
            return (
              p &&
              p.uid === r.uid &&
              p.dayKey === r.dayKey &&
              p.displayName === r.displayName &&
              p.country === r.country &&
              p.tradesCount === r.tradesCount &&
              p.winCount === r.winCount &&
              Math.abs(p.netProfitUsd - r.netProfitUsd) < 0.005
            );
          })
        ) {
          return prev;
        }
        return sorted;
      });
    },
    []
  );
  const quotexHydratedUidRef = useRef<string | null>(null);
  const quotexAccountModeRef = useRef<AccountMode | null>(null);
  const quotexSubsLoadedUidRef = useRef<string | null>(null);
  const quotexServerMissingUidRef = useRef<string | null>(null);
  const quotexInitAttemptedUidRef = useRef<string | null>(null);
  const settledTradeIdsRef = useRef<Set<string>>(new Set());
  const confirmedCloudSettledIdsRef = useRef<Set<string>>(new Set());
  const pendingCloudSettlementIdsRef = useRef<Set<string>>(new Set());
  const pendingCloudOpenIdsRef = useRef<Set<string>>(new Set());
  const inFlightOpenPromisesRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const deductedLiveTradeIdsRef = useRef<Set<string>>(new Set());
  const cloudCommittedOpenIdsRef = useRef<Set<string>>(new Set());
  const uncloudedOpenTradeIdsRef = useRef<Set<string>>(new Set());
  const failedOpenTradeIdsRef = useRef<Set<string>>(new Set());
  const lastLocalLiveSettleAtRef = useRef<number>(0);
  const lastLocalLiveOpenAtRef = useRef<number>(0);
  const lastConfirmedCloudUpdatedAtMsRef = useRef<number>(0);
  const settleCloudQueueRef = useRef<Promise<void>>(Promise.resolve());
  const hasExplicitlyLoggedOutRef = useRef<boolean>(readExplicitLogoutFlag());
  const authRequestEpochRef = useRef<number>(0);
  const ledgerUpdatedAtRef = useRef<number>(0);
  const lastSavedCloudLedgerAtRef = useRef<number>(0);
  const ensuredCloudAccountUidRef = useRef<string | null>(null);
  const lastCloudSyncSigsRef = useRef({
    deposits: '',
    withdrawals: '',
    liveTransactions: '',
    closedTrades: '',
    leaderboard: '',
    pendingTrades: '',
    liveState: '',
  });
  const latestLiveClosedTradesRef = useRef<ClosedTrade[]>([]);
  const pendingCloudSyncBusyRef = useRef<boolean>(false);
  const lastQuotexCloudTotalsRef = useRef<Map<string, { trades: number; turnover: number }>>(new Map());
  const pendingLoginRememberMeRef = useRef<boolean>(true);
  const hasHydratedUserAccountRef = useRef(false);
  const supabaseDirectReadBlockedRef = useRef(false);
  const silentGoogleReauthBusyRef = useRef(false);
  const staticHostDetectedRef = useRef(false);
  const [authMode, setAuthMode] = useState<AuthMode>(() => {
    if (typeof window === 'undefined') return 'login';
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'signup') return 'signup';
    const extracted = extractReferralParamsFromLocation(
      window.location.pathname,
      window.location.search
    );
    if (extracted.partnerCode && params.get('demo') !== '1') return 'signup';
    return 'login';
  });
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [selectedSymbol, setSelectedSymbol] = useState<AssetSymbol>(
    initialPrefsRef.current.selectedSymbol
  );
  const selectedSymbolRef = useRef<AssetSymbol>(selectedSymbol);
  selectedSymbolRef.current = selectedSymbol;
  const chartMountedRef = useRef<boolean>(false);
  chartMountedRef.current = Boolean((user || demoAccessGranted) && activeTab === 'trade' && !isAdminRoute && !isAffiliateRoute);
  const serverStreamSupportedRef = useRef<boolean>(true);
  const [timeframe, setTimeframe] = useState<Timeframe>(
    initialPrefsRef.current.timeframe
  );
  const [durationSeconds, setDurationSeconds] = useState<ExpirationSeconds>(
    initialPrefsRef.current.durationSeconds
  );
  const [expiryMode, setExpiryMode] = useState<ExpiryMode>(
    initialPrefsRef.current.expiryMode
  );
  const [selectedClockExpiryMs, setSelectedClockExpiryMs] = useState<number | null>(() =>
    getFirstAvailableClockExpiryMs(Date.now())
  );
  const expiryModeRef = useRef<ExpiryMode>(expiryMode);
  expiryModeRef.current = expiryMode;
  const selectedClockExpiryMsRef = useRef<number | null>(selectedClockExpiryMs);
  selectedClockExpiryMsRef.current = selectedClockExpiryMs;
  const [investment, setInvestment] = useState<number>(
    initialPrefsRef.current.investment
  );
  const [payouts, setPayouts] = useState<AssetPayoutMap>(
    () => initialAdminSnap?.payouts ?? { ...DEFAULT_ASSET_PAYOUTS }
  );
  const [otcControls, setOtcControls] = useState<OtcControlMap>(
    () => initialAdminSnap?.otcControls ?? { ...DEFAULT_OTC_CONTROLS }
  );
  const otcControlsRef = useRef<OtcControlMap>(otcControls);
  otcControlsRef.current = otcControls;
  const settingsUpdatedAtRef = useRef<number>(0);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodConfig[]>(
    () =>
      initialAdminSnap?.paymentMethods && initialAdminSnap.paymentMethods.length > 0
        ? initialAdminSnap.paymentMethods
        : DEFAULT_PAYMENT_METHODS
  );
  const [otpSettings, setOtpSettings] = useState<OtpSecuritySettings>(
    () => initialAdminSnap?.otpSettings ?? { ...DEFAULT_OTP_SECURITY_SETTINGS }
  );
  const [leaderboardSettings, setLeaderboardSettings] = useState<AdminLeaderboardSettings>(
    () =>
      initialAdminSnap?.leaderboardSettings ?? {
        ...DEFAULT_ADMIN_LEADERBOARD_SETTINGS,
        customEntries: [],
      }
  );
  const leaderboardSettingsRef = useRef<AdminLeaderboardSettings>(leaderboardSettings);
  leaderboardSettingsRef.current = leaderboardSettings;

  // Shared Admin state owned at root App.tsx so switching between Terminal & Admin never resets or unsubscribes data
  const [adminStats, setAdminStats] = useState<PlatformVolumeStats | null>(
    initialAdminSnap?.stats ?? null
  );
  const [adminDeposits, setAdminDeposits] = useState<CryptoDepositRequest[]>(
    initialAdminSnap?.deposits ?? []
  );
  const [adminWithdrawals, setAdminWithdrawals] = useState<CryptoWithdrawalRequest[]>(
    initialAdminSnap?.withdrawals ?? []
  );
  const [adminTraders, setAdminTraders] = useState<AdminTraderSummary[]>(
    initialAdminSnap?.traders ?? []
  );
  const [adminBonusCodes, setAdminBonusCodes] = useState<BonusPromoCode[]>(
    initialAdminSnap?.bonusCodes ?? []
  );
  const [adminAffiliateData, setAdminAffiliateData] = useState<AdminAffiliateOverviewData | null>(
    initialAdminSnap?.affiliateData ?? null
  );
  const [adminAffiliateSettings, setAdminAffiliateSettings] = useState<AffiliateProgramSettings>(
    () =>
      initialAdminSnap?.affiliateSettings ??
      initialAdminSnap?.affiliateData?.settings ?? { ...DEFAULT_AFFILIATE_PROGRAM_SETTINGS }
  );
  const [adminEmailStatus, setAdminEmailStatus] = useState<EmailTransportStatus | null>(
    initialAdminSnap?.emailStatus ?? null
  );
  const [adminEmailOutbox, setAdminEmailOutbox] = useState<EmailOutboxEntry[]>(
    initialAdminSnap?.emailOutbox ?? []
  );
  const [adminOtcExposures, setAdminOtcExposures] = useState<OtcLiveExposure[]>([]);
  const [adminTab, setAdminTab] = useState<AdminTab>(initialAdminSnap?.activeTab ?? 'deposits');
  const [cloudUser, setCloudUser] = useState<FirebaseUser | null>(null);
  const [isCloudAdmin, setIsCloudAdmin] = useState(false);
  const [supabaseConfigVersion, setSupabaseConfigVersion] = useState<number>(() =>
    getSupabaseConfigVersion()
  );
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseConnectionCheckResult | null>(null);
  const [cloudDbConnected, setCloudDbConnected] = useState<boolean>(
    () => getSupabaseConfig().configured
  );
  const [cloudLastSyncedAt, setCloudLastSyncedAt] = useState<number | null>(() => {
    try {
      const raw =
        window.localStorage.getItem('ot_admin_cloud_sync_at') ||
        window.sessionStorage.getItem('ot_admin_cloud_sync_at');
      const parsed = raw ? Number(raw) : NaN;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    } catch {
      return null;
    }
  });
  const effectiveIsCloudAdmin = isCloudAdmin || (isOwnerAdmin && cloudDbConnected);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        READ_NOTIFICATIONS_KEY,
        JSON.stringify(readNotificationIds.slice(-100))
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [readNotificationIds]);

  const unreadNotificationsCount = notifications.filter(
    (n) => !readNotificationIds.includes(n.id)
  ).length;

  const handleMarkNotificationRead = useCallback((id: string) => {
    setReadNotificationIds((prev) => (prev.includes(id) ? prev : [...prev, id].slice(-100)));
  }, []);

  const handleMarkAllNotificationsRead = useCallback(() => {
    setReadNotificationIds((prev) => {
      const next = new Set(prev);
      for (const n of notifications) {
        next.add(n.id);
      }
      return Array.from(next).slice(-100);
    });
  }, [notifications]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        TERMINAL_PREFS_KEY,
        JSON.stringify({ selectedSymbol, timeframe, durationSeconds, expiryMode, investment })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [selectedSymbol, timeframe, durationSeconds, expiryMode, investment]);

  // 5s, 15s, and 30s timer expirations are OTC-only; reset to 01:00 on Real Forex pairs
  useEffect(() => {
    if (!isOtcSymbol(selectedSymbol) && durationSeconds < 60) {
      setDurationSeconds(60);
    }
  }, [selectedSymbol, durationSeconds]);

  useEffect(() => {
    if (expiryMode !== 'clock') return;
    const syncMinSlot = () => {
      const alignedNow = Date.now() + clockOffsetMsRef.current;
      const minExpiry = getFirstAvailableClockExpiryMs(alignedNow);
      setSelectedClockExpiryMs((prev) =>
        prev === null || prev < minExpiry ? minExpiry : prev
      );
    };
    syncMinSlot();
    const id = window.setInterval(syncMinSlot, 1000);
    return () => window.clearInterval(id);
  }, [expiryMode]);

  useEffect(() => {
    savePlatformSettings(platformSettings);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', platformSettings.themeTemplate);
    }
  }, [platformSettings]);

  // Hydrate large chart background photo (up to 2 MB) from IndexedDB on startup
  useEffect(() => {
    let cancelled = false;
    void loadChartBgFromIndexedDb().then((storedBg) => {
      if (cancelled || !storedBg) return;
      setPlatformSettings((prev) =>
        prev.chartBgImage === storedBg ? prev : { ...prev, chartBgImage: storedBg }
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const updatePlatformSettings = useCallback((patch: Partial<PlatformSettings>) => {
    setPlatformSettings((prev) => ({ ...prev, ...patch }));
    if ('chartBgImage' in patch) {
      void saveChartBgToIndexedDb(patch.chartBgImage ?? null);
    }
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen permissions errors inside iframes
    }
  }, []);

  const handleToggleSettings = useCallback(() => {
    setAuthNotice(null);
    if (activeTab !== 'trade') {
      setActiveTab('trade');
      setLeaderboardOpen(false);
      setSettingsOpen(true);
    } else {
      setSettingsOpen((prev) => {
        const next = !prev;
        if (next) setLeaderboardOpen(false);
        return next;
      });
    }
  }, [activeTab]);

  const [quotes, setQuotes] = useState<Record<AssetSymbol, TickerQuote>>(INITIAL_QUOTES);
  const quotesRef = useRef(quotes);
  quotesRef.current = quotes;

  const demoLedgersByOwnerRef = useRef<Map<string, LocalDemoLedger>>(new Map());
  const initialDemoLedgerRef = useRef<LocalDemoLedger | null>(null);
  if (initialDemoLedgerRef.current === null) {
    purgeLegacyDemoLedgerStorage();
    const def = loadPersistedDemoLedger('guest') ?? createDefaultDemoLedger();
    demoLedgersByOwnerRef.current.set('guest', def);
    initialDemoLedgerRef.current = def;
  }
  const demoLedgerOwnerRef = useRef<string | null>(null);
  const demoLedgerRef = useRef<LocalDemoLedger>(initialDemoLedgerRef.current);
  const liveLedgerRef = useRef<{
    liveBalance: number;
    activeTrades: ActiveTrade[];
    closedTrades: ClosedTrade[];
    transactions: WalletTransaction[];
  }>({
    liveBalance: 0,
    activeTrades: [],
    closedTrades: [],
    transactions: [],
  });
  const syncDemoLedger = useCallback((next: LocalDemoLedger, explicitOwnerId?: string | null) => {
    const ownerId =
      explicitOwnerId !== undefined
        ? explicitOwnerId
        : demoLedgerOwnerRef.current ?? currentUserRef.current?.id ?? null;
    const ownerKey = typeof ownerId === 'string' && ownerId.trim() ? ownerId.trim() : 'guest';
    demoLedgerRef.current = next;
    demoLedgersByOwnerRef.current.set(ownerKey, next);
    savePersistedDemoLedger(ownerKey, next);
  }, []);

  const switchDemoLedgerOwner = useCallback((userId: string | null): LocalDemoLedger => {
    const cleanId = typeof userId === 'string' && userId.trim() ? userId.trim() : null;
    const ownerKey = cleanId ?? 'guest';
    demoLedgerOwnerRef.current = cleanId;
    const existing = demoLedgersByOwnerRef.current.get(ownerKey);
    const loaded = existing ?? loadPersistedDemoLedger(ownerKey) ?? createDefaultDemoLedger();
    demoLedgersByOwnerRef.current.set(ownerKey, loaded);
    demoLedgerRef.current = loaded;
    return loaded;
  }, []);

  const PREFERRED_ACCOUNT_MODE_KEY_PREFIX = 'ot_account_mode_';
  const readPreferredAccountMode = useCallback((userId?: string | null): AccountMode | null => {
    if (typeof window === 'undefined' || !userId) return null;
    try {
      const raw = window.localStorage.getItem(`${PREFERRED_ACCOUNT_MODE_KEY_PREFIX}${userId}`);
      return raw === 'LIVE' || raw === 'DEMO' ? raw : null;
    } catch {
      return null;
    }
  }, []);
  const writePreferredAccountMode = useCallback((userId: string | null | undefined, mode: AccountMode) => {
    if (typeof window === 'undefined' || !userId) return;
    try {
      window.localStorage.setItem(`${PREFERRED_ACCOUNT_MODE_KEY_PREFIX}${userId}`, mode);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, []);

  const [account, setAccount] = useState<AccountState>(() => {
    const remembered = readStoredActiveUser();
    let initialMode: AccountMode = 'DEMO';
    if (remembered?.id && typeof window !== 'undefined' && !readExplicitLogoutFlag()) {
      try {
        const pref = window.localStorage.getItem(`${PREFERRED_ACCOUNT_MODE_KEY_PREFIX}${remembered.id}`);
        if (pref === 'LIVE') initialMode = 'LIVE';
      } catch {
        // Ignore storage errors
      }
    }
    return {
      accountMode: initialMode,
      balance: initialMode === 'LIVE' ? 0 : initialDemoLedgerRef.current!.demoBalance,
      demoBalance: initialDemoLedgerRef.current!.demoBalance,
      liveBalance: 0,
      activeTrades: [],
      closedTrades: [],
      transactions: [],
      leaderboard: [],
      leaderboardResetAt: undefined,
      payouts: { ...DEFAULT_ASSET_PAYOUTS },
      otcControls: { ...DEFAULT_OTC_CONTROLS },
      paymentMethods: DEFAULT_PAYMENT_METHODS,
      serverTime: Date.now(),
    };
  });
  const accountRef = useRef<AccountState>(account);
  accountRef.current = account;

  const applyInitialAccountHint = useCallback(
    (profile: UserProfile, state?: AccountState | null) => {
      const sameOwner = accountStateOwnerRef.current === profile.id;
      // When Supabase is configured and browser direct reads are available, still show a
      // server-confirmed balance immediately instead of wiping liveBalance back to $0.00.
      if (
        getSupabaseConfig().configured &&
        !supabaseDirectReadBlockedRef.current &&
        !isSupabaseAnonBlocked()
      ) {
        const hasConfirmedServerHint = Boolean(
          state &&
            ((typeof state.liveBalance === 'number' && Number.isFinite(state.liveBalance) && state.liveBalance > 0) ||
              (typeof state.ledgerUpdatedAt === 'number' && state.ledgerUpdatedAt > 0))
        );
        accountStateOwnerRef.current = profile.id;
        if (!sameOwner || hasConfirmedServerHint) {
          const preferredMode = readPreferredAccountMode(profile.id);
          const hintMode: AccountMode =
            preferredMode === 'LIVE' || state?.accountMode === 'LIVE' ? 'LIVE' : 'DEMO';
          const hintLiveBalance =
            hasConfirmedServerHint && typeof state?.liveBalance === 'number' && Number.isFinite(state.liveBalance)
              ? Math.max(0, state.liveBalance)
              : sameOwner
                ? liveLedgerRef.current.liveBalance
                : 0;
          const hintDemoBalance =
            typeof state?.demoBalance === 'number' && Number.isFinite(state.demoBalance)
              ? Math.max(0, state.demoBalance)
              : demoLedgerRef.current.demoBalance;
          if (!sameOwner) {
            liveLedgerRef.current = {
              liveBalance: hintLiveBalance,
              activeTrades: hasConfirmedServerHint && Array.isArray(state?.activeTrades) ? state.activeTrades : [],
              closedTrades: hasConfirmedServerHint && Array.isArray(state?.closedTrades) ? state.closedTrades : [],
              transactions: hasConfirmedServerHint && Array.isArray(state?.transactions) ? state.transactions : [],
            };
            latestLiveClosedTradesRef.current =
              hasConfirmedServerHint && Array.isArray(state?.closedTrades)
                ? mergeClosedTradesById(state.closedTrades, [], 500)
                : [];
          } else if (hasConfirmedServerHint && liveLedgerRef.current.liveBalance === 0 && hintLiveBalance > 0) {
            liveLedgerRef.current = {
              ...liveLedgerRef.current,
              liveBalance: hintLiveBalance,
            };
          }
          if (hasConfirmedServerHint) {
            liveBalanceLoadedRef.current = true;
            setLiveBalanceLoaded(true);
          }
          setAccount((prev) => {
            const nextLive =
              hasConfirmedServerHint && (prev.liveBalance === 0 || !sameOwner)
                ? hintLiveBalance
                : prev.liveBalance;
            const updated: AccountState = {
              ...prev,
              accountMode: sameOwner ? prev.accountMode : hintMode,
              demoBalance: hintDemoBalance,
              liveBalance: nextLive,
              balance: (sameOwner ? prev.accountMode : hintMode) === 'LIVE' ? nextLive : hintDemoBalance,
              activeTrades:
                sameOwner
                  ? prev.activeTrades
                  : hintMode === 'LIVE'
                    ? liveLedgerRef.current.activeTrades
                    : demoLedgerRef.current.activeTrades,
              closedTrades:
                sameOwner
                  ? prev.closedTrades
                  : hintMode === 'LIVE'
                    ? liveLedgerRef.current.closedTrades
                    : demoLedgerRef.current.closedTrades,
              transactions:
                sameOwner
                  ? prev.transactions
                  : hintMode === 'LIVE'
                    ? liveLedgerRef.current.transactions
                    : demoLedgerRef.current.transactions,
              ledgerUpdatedAt: sameOwner
                ? Math.max(prev.ledgerUpdatedAt ?? 0, state?.ledgerUpdatedAt ?? 0)
                : state?.ledgerUpdatedAt ?? 0,
            };
            accountRef.current = updated;
            return updated;
          });
        }
        return;
      }
      const preferredMode = readPreferredAccountMode(profile.id);
      const serverMode =
        state?.accountMode === 'LIVE' || state?.accountMode === 'DEMO' ? state.accountMode : null;
      const resolvedMode: AccountMode =
        serverMode === 'LIVE' || (preferredMode === 'LIVE' && (!state || (state.ledgerUpdatedAt ?? 0) === 0))
          ? 'LIVE'
          : serverMode ?? preferredMode ?? 'DEMO';
      const prevOwnerLiveBalance = sameOwner ? liveLedgerRef.current.liveBalance : 0;
      const prevOwnerActive = sameOwner ? liveLedgerRef.current.activeTrades : [];
      const prevOwnerClosed = sameOwner ? liveLedgerRef.current.closedTrades : [];
      const prevOwnerTxs = sameOwner ? liveLedgerRef.current.transactions : [];
      const safeLiveBalance =
        typeof state?.liveBalance === 'number' && Number.isFinite(state.liveBalance)
          ? Math.max(0, state.liveBalance)
          : prevOwnerLiveBalance;
      const safeDemoBalance =
        typeof state?.demoBalance === 'number' && Number.isFinite(state.demoBalance)
          ? Math.max(0, state.demoBalance)
          : demoLedgerRef.current.demoBalance;
      const serverClosed = Array.isArray(state?.closedTrades) ? state.closedTrades : [];
      const serverActive = Array.isArray(state?.activeTrades) ? state.activeTrades : [];
      const serverTxs = Array.isArray(state?.transactions) ? state.transactions : [];
      quotexAccountModeRef.current = resolvedMode;
      accountStateOwnerRef.current = profile.id;
      if (resolvedMode === 'LIVE' && serverClosed.length > 0 && (!sameOwner || latestLiveClosedTradesRef.current.length === 0)) {
        latestLiveClosedTradesRef.current = mergeClosedTradesById(serverClosed, [], 500);
      } else if (!sameOwner) {
        latestLiveClosedTradesRef.current = [];
      }
      if (resolvedMode === 'LIVE') {
        liveLedgerRef.current = {
          liveBalance: safeLiveBalance,
          activeTrades: serverActive.length > 0 ? serverActive : prevOwnerActive,
          closedTrades:
            serverClosed.length > 0
              ? mergeClosedTradesById(serverClosed, prevOwnerClosed, 500)
              : prevOwnerClosed,
          transactions:
            serverTxs.length > 0
              ? mergeWalletTransactionsById(serverTxs, prevOwnerTxs, 250, 120)
              : prevOwnerTxs,
        };
      } else if (!sameOwner) {
        liveLedgerRef.current = {
          liveBalance: safeLiveBalance,
          activeTrades: serverActive,
          closedTrades: serverClosed,
          transactions: serverTxs,
        };
      }
      setAccount((prev) => {
        const isLive = resolvedMode === 'LIVE';
        const nextActive = isLive ? liveLedgerRef.current.activeTrades : demoLedgerRef.current.activeTrades;
        const nextClosed = isLive ? liveLedgerRef.current.closedTrades : demoLedgerRef.current.closedTrades;
        const nextTxs = isLive ? liveLedgerRef.current.transactions : demoLedgerRef.current.transactions;
        const updated: AccountState = {
          ...prev,
          accountMode: resolvedMode,
          demoBalance: safeDemoBalance,
          liveBalance: safeLiveBalance,
          balance: isLive ? safeLiveBalance : safeDemoBalance,
          activeTrades: nextActive,
          closedTrades: nextClosed,
          transactions: nextTxs,
          ledgerUpdatedAt: sameOwner
            ? Math.max(prev.ledgerUpdatedAt ?? 0, state?.ledgerUpdatedAt ?? 0)
            : state?.ledgerUpdatedAt ?? 0,
        };
        accountRef.current = updated;
        return updated;
      });
    },
    [readPreferredAccountMode]
  );
  const pendingOptimisticTradesRef = useRef<Map<string, PendingOptimisticTrade>>(new Map());
  const tradeSubmitQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [recentDeposits, setRecentDeposits] = useState<CryptoDepositRequest[]>([]);
  const recentDepositsRef = useRef<CryptoDepositRequest[]>([]);
  recentDepositsRef.current = recentDeposits;
  const [recentWithdrawals, setRecentWithdrawals] = useState<CryptoWithdrawalRequest[]>([]);
  const recentWithdrawalsRef = useRef<CryptoWithdrawalRequest[]>([]);
  recentWithdrawalsRef.current = recentWithdrawals;

  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const clockOffsetMsRef = useRef(0);
  clockOffsetMsRef.current = clockOffsetMs;
  const applyClockOffset = useCallback((serverTimeMs: number) => {
    if (!Number.isFinite(serverTimeMs)) return;
    const nextOffset = serverTimeMs - Date.now();
    // Only update React state on meaningful drift (> 2s) to prevent periodic leaderboard/UI jitter
    setClockOffsetMs((prev) => (Math.abs(nextOffset - prev) > 2000 ? nextOffset : prev));
  }, []);
  const [forexMarketOpen, setForexMarketOpen] = useState<boolean>(
    () => isForexMarketOpenUtc().open
  );
  const [otcFeedMode, setOtcFeedMode] = useState<'EXTERNAL_API_LIVE' | 'SMOOTH_INTERNAL_ENGINE'>(
    'SMOOTH_INTERNAL_ENGINE'
  );
  const [isSubmittingTrade, setIsSubmittingTrade] = useState(false);
  const isSubmittingTradeRef = useRef(false);
  const [isSwitchingAccount, setIsSwitchingAccount] = useState(false);
  const [tradeError, setTradeError] = useState<string | null>(null);
  const settlingRef = useRef(false);
  const [toast, setToast] = useState<{
    id: number;
    kind: 'error' | 'success' | 'info';
    message: string;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((kind: 'error' | 'success' | 'info', message: string) => {
    const clean = message.trim();
    if (!clean) return;
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    const id = Date.now();
    setToast({ id, kind, message: clean });
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev && prev.id === id ? null : prev));
      toastTimerRef.current = null;
    }, kind === 'error' ? 5500 : 3800);
  }, []);

  const prevAdminRouteRef = useRef<boolean>(isAdminRoute);

  useEffect(() => {
    const handlePopState = () => {
      setIsAdminRoute(window.location.pathname === '/admin');
      setIsAffiliateRoute(isAffiliatePath(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const { partnerCode: refParam, campaignSlug: cmpParam, subAffiliateCode: subParam } =
      extractReferralParamsFromLocation(window.location.pathname, window.location.search);

    if (subParam) {
      setSubAffiliateCodeHint(subParam);
      try {
        window.localStorage.setItem(SUB_AFFILIATE_KEY, subParam);
      } catch {
        // Ignore storage quota errors
      }
    }

    if (refParam) {
      const nextAttr: StoredReferralAttribution = {
        partnerCode: refParam,
        campaignSlug: cmpParam || undefined,
      };
      setReferralAttribution(nextAttr);
      saveStoredReferralAttribution(nextAttr);

      const clickKey = `${refParam}:${cmpParam}`;
      if (trackedClickKeyRef.current !== clickKey) {
        trackedClickKeyRef.current = clickKey;
        void fetch(resolveApiUrl('/api/affiliate/track-click'), {
          method: 'POST',
          credentials: hasExternalApiBase() ? 'include' : 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            partnerCode: refParam,
            campaignSlug: cmpParam || undefined,
          }),
        }).catch(() => undefined);
      }
    }
  }, []);

  useEffect(() => {
    const leftAdminViaRoute = prevAdminRouteRef.current && !isAdminRoute;
    prevAdminRouteRef.current = isAdminRoute;
    let tabMarkedUnlocked = false;
    try {
      tabMarkedUnlocked = window.sessionStorage.getItem('ot_admin_tab_unlocked') === '1';
      if (!isAdminRoute && tabMarkedUnlocked) {
        window.sessionStorage.removeItem('ot_admin_tab_unlocked');
      }
    } catch {
      // Ignore storage access errors
    }
    if (!isAdminRoute && (leftAdminViaRoute || tabMarkedUnlocked)) {
      void fetch(resolveApiUrl('/api/admin/logout'), {
        method: 'POST',
        credentials: hasExternalApiBase() ? 'include' : 'same-origin',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        keepalive: true,
      }).catch(() => undefined);
    }
  }, [isAdminRoute]);

  const navigateToPath = useCallback((path: '/' | '/admin' | '/affiliate') => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setIsAdminRoute(path === '/admin');
    setIsAffiliateRoute(isAffiliatePath(path));
  }, []);

  useEffect(() => {
    if (authChecked && isAdminRoute && !isOwnerAdmin) {
      navigateToPath('/');
    }
  }, [authChecked, isAdminRoute, isOwnerAdmin, navigateToPath]);

  // If user initiated Login/Sign Up from the standalone Partner Program, return them straight to /affiliate
  useEffect(() => {
    if (user && returnToAffiliateAfterAuthRef.current) {
      returnToAffiliateAfterAuthRef.current = false;
      navigateToPath('/affiliate');
    }
  }, [user, navigateToPath]);

  const apiFetch = useCallback((url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (!headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', 'XMLHttpRequest');
    }
    if (authTokenRef.current && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${authTokenRef.current}`);
    }
    if (firebaseIdTokenRef.current && !headers.has('X-Firebase-Id-Token')) {
      headers.set('X-Firebase-Id-Token', firebaseIdTokenRef.current);
    }
    if (firebaseUidRef.current && !headers.has('X-Firebase-Uid')) {
      headers.set('X-Firebase-Uid', firebaseUidRef.current);
    }
    const sbCfg = getSupabaseConfig();
    if (sbCfg.configured && sbCfg.url && sbCfg.anonKey) {
      if (!headers.has('X-Supabase-Url')) {
        headers.set('X-Supabase-Url', sbCfg.url);
      }
      if (!headers.has('X-Supabase-Key')) {
        headers.set('X-Supabase-Key', sbCfg.anonKey);
      }
    }
    return fetch(resolveApiUrl(url), {
      ...init,
      headers,
      credentials: hasExternalApiBase() ? 'include' : 'same-origin',
    });
  }, []);

  // Show the Trade screen Partners shortcut ONLY when this logged-in account has an opened Partner account
  useEffect(() => {
    if (!authChecked) return;
    if (!user?.id) {
      setIsAffiliatePartner(false);
      return;
    }
    if (isAffiliateRoute) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/affiliate/me');
        const parsed = await parseApiResponse<{ isPartner?: boolean }>(
          res,
          'Failed to check partner status.'
        );
        if (!cancelled) {
          setIsAffiliatePartner(parsed.ok && parsed.data?.isPartner === true);
        }
      } catch {
        if (!cancelled) {
          setIsAffiliatePartner(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authChecked, user?.id, isAffiliateRoute, apiFetch]);

  const apiAuthFetchWithRetry = useCallback(
    async (url: string, init: RequestInit = {}): Promise<Response> => {
      try {
        const first = await apiFetch(url, init);
        if (first.status !== 502 && first.status !== 503 && first.status !== 504) {
          return first;
        }
      } catch {
        // Retry once after transient connection reset during server restart
      }
      await new Promise<void>((resolve) => window.setTimeout(resolve, 750));
      return apiFetch(url, init);
    },
    [apiFetch]
  );

  const applySettingsWithTimestamp = useCallback(
    (next: {
      payouts?: AssetPayoutMap;
      otcControls?: OtcControlMap;
      leaderboardSettings?: AdminLeaderboardSettings;
      settingsUpdatedAt?: number;
    }) => {
      const incomingTs =
        typeof next.settingsUpdatedAt === 'number' && Number.isFinite(next.settingsUpdatedAt)
          ? next.settingsUpdatedAt
          : 0;
      if (settingsUpdatedAtRef.current > 0 && (incomingTs === 0 || settingsUpdatedAtRef.current >= incomingTs)) {
        return;
      }
      if (incomingTs > settingsUpdatedAtRef.current) {
        settingsUpdatedAtRef.current = incomingTs;
      }
      if (next.payouts) {
        setPayouts(next.payouts);
      }
      if (next.otcControls) {
        otcControlsRef.current = next.otcControls;
        setOtcControls(next.otcControls);
      }
      if (next.leaderboardSettings) {
        leaderboardSettingsRef.current = next.leaderboardSettings;
        setLeaderboardSettings(next.leaderboardSettings);
      }
    },
    []
  );

  const mergeLiveClosedTradesList = useCallback(
    (prev: readonly ClosedTrade[], incoming: readonly ClosedTrade[]): ClosedTrade[] =>
      mergeClosedTradesById(incoming, prev, 400),
    []
  );

  const applyServerMetadataOnly = useCallback(
    (data: Partial<AccountState> | null | undefined) => {
      if (!data) return;
      if (typeof data.serverTime === 'number' && Number.isFinite(data.serverTime)) {
        applyClockOffset(data.serverTime);
      }
      applySettingsWithTimestamp({
        payouts: data.payouts,
        otcControls: data.otcControls,
        leaderboardSettings: data.leaderboardSettings,
        settingsUpdatedAt: data.settingsUpdatedAt,
      });
      if (Array.isArray(data.paymentMethods) && data.paymentMethods.length > 0) {
        const incomingMethods = data.paymentMethods;
        setPaymentMethods((prev) => mergePaymentMethodListsMonotonic(prev, incomingMethods));
      }
      if (
        (typeof data.leaderboardResetAt === 'number' && Number.isFinite(data.leaderboardResetAt)) ||
        (typeof data.serverTime === 'number' && Number.isFinite(data.serverTime))
      ) {
        setAccount((prev) => {
          const nextResetAt =
            typeof data.leaderboardResetAt === 'number' && Number.isFinite(data.leaderboardResetAt)
              ? data.leaderboardResetAt
              : prev.leaderboardResetAt;
          const nextServerTime =
            typeof data.serverTime === 'number' && Number.isFinite(data.serverTime)
              ? data.serverTime
              : prev.serverTime;
          if (prev.leaderboardResetAt === nextResetAt && prev.serverTime === nextServerTime) {
            return prev;
          }
          const updated: AccountState = {
            ...prev,
            leaderboardResetAt: nextResetAt,
            serverTime: nextServerTime,
          };
          accountRef.current = updated;
          return updated;
        });
      }
    },
    [applySettingsWithTimestamp]
  );

  const applyAccountState = useCallback(
    (
      data: AccountState,
      options?: {
        authoritativeMutation?: boolean;
        explicitUserModeSwitch?: boolean;
        preserveLocalLiveBalance?: boolean;
        preserveLocalClosedTrades?: boolean;
        preserveCloudHydratedState?: boolean;
      }
    ) => {
      applyServerMetadataOnly(data);
      const currentUser = currentUserRef.current;
      const supabaseConfigured = getSupabaseConfig().configured;
      if (isSupabaseAnonBlocked()) {
        supabaseDirectReadBlockedRef.current = true;
      }
      // When Supabase is configured and direct browser reads work, Express must not overwrite
      // browser-hydrated live_balance. When RLS blocks browser anon reads, fall back to Express (service_role).
      if (
        supabaseConfigured &&
        !supabaseDirectReadBlockedRef.current &&
        (currentUser || options?.preserveCloudHydratedState)
      ) {
        return;
      }

      const ownerKey = currentUser?.id ?? 'guest';
      const sameOwner = accountStateOwnerRef.current === ownerKey;
      const incomingLedgerAt =
        typeof data.ledgerUpdatedAt === 'number' && Number.isFinite(data.ledgerUpdatedAt)
          ? data.ledgerUpdatedAt
          : 0;
      if (
        !options?.authoritativeMutation &&
        sameOwner &&
        hasHydratedUserAccountRef.current &&
        ledgerUpdatedAtRef.current > 0 &&
        (incomingLedgerAt === 0 || incomingLedgerAt < ledgerUpdatedAtRef.current)
      ) {
        return;
      }
      accountStateOwnerRef.current = ownerKey;
      if (incomingLedgerAt > ledgerUpdatedAtRef.current) {
        ledgerUpdatedAtRef.current = incomingLedgerAt;
      }

      if (!sameOwner) {
        latestLiveClosedTradesRef.current =
          data.accountMode === 'LIVE' ? mergeClosedTradesById(data.closedTrades, [], 400) : [];
      }

      const pendingEntries = Array.from(pendingOptimisticTradesRef.current.values());

      setAccount((prev) => {
        const allowMerge = sameOwner && prev.accountMode === data.accountMode;

        if (data.accountMode === 'LIVE') {
          const safeClosedTrades = Array.isArray(data.closedTrades) ? data.closedTrades : [];
          const safeTransactions = Array.isArray(data.transactions) ? data.transactions : [];
          const safeLeaderboard = Array.isArray(data.leaderboard) ? data.leaderboard : prev.leaderboard;
          const nextClosed =
            options?.preserveLocalClosedTrades && allowMerge
              ? mergeClosedTradesById(prev.closedTrades, safeClosedTrades, 400)
              : mergeClosedTradesById(safeClosedTrades, allowMerge ? prev.closedTrades : [], 400);
          const nextTransactions = mergeWalletTransactionsById(
            safeTransactions,
            allowMerge ? prev.transactions : [],
            250,
            120
          );
          latestLiveClosedTradesRef.current = mergeClosedTradesById(
            nextClosed,
            sameOwner ? latestLiveClosedTradesRef.current : [],
            400
          );
          const nextLeaderboard = currentUser
            ? reconcileCurrentUserLeaderboardEntries({
                entries: safeLeaderboard,
                userId: currentUser.id,
                currentUserIds: [
                  currentUser.id,
                  quotexUserRef.current?.uid ?? '',
                  firebaseUidRef.current ?? '',
                ].filter(Boolean),
                traderName: currentUser.fullName,
                currentUserAliases: [
                  currentUser.fullName,
                  quotexUserRef.current?.displayName ?? '',
                  firebaseActiveUserRef.current?.displayName ?? '',
                ],
                country: currentUser.country,
                avatarUrl: currentUser.avatarUrl ?? null,
                liveClosedTrades: nextClosed,
                nowMs: data.serverTime ?? Date.now(),
                adminLeaderboardSettings: leaderboardSettingsRef.current,
              })
            : safeLeaderboard;

          const hasAnyLocalDemoHistory =
            demoLedgerRef.current.activeTrades.length > 0 ||
            demoLedgerRef.current.closedTrades.length > 0 ||
            demoLedgerRef.current.transactions.length > 0;
          const resolvedLiveModeDemo =
            supabaseDirectReadBlockedRef.current &&
            !hasAnyLocalDemoHistory &&
            typeof data.demoBalance === 'number' &&
            Number.isFinite(data.demoBalance)
              ? data.demoBalance
              : demoLedgerRef.current.demoBalance;
          if (resolvedLiveModeDemo !== demoLedgerRef.current.demoBalance) {
            demoLedgerRef.current = {
              ...demoLedgerRef.current,
              demoBalance: resolvedLiveModeDemo,
            };
          }
          const closedIds = new Set(nextClosed.map((t) => t.id));
          for (const sid of settledTradeIdsRef.current) closedIds.add(sid);
          const mergedIncomingActive = Array.isArray(data.activeTrades) ? data.activeTrades : prev.activeTrades;
          const hasInFlightOpens =
            pendingCloudOpenIdsRef.current.size > 0 ||
            uncloudedOpenTradeIdsRef.current.size > 0 ||
            inFlightOpenPromisesRef.current.size > 0;
          const nowGuardMs = Date.now() + clockOffsetMsRef.current;
          const protectedIds = new Set<string>();
          for (const id of pendingCloudOpenIdsRef.current) protectedIds.add(id);
          for (const id of uncloudedOpenTradeIdsRef.current) protectedIds.add(id);
          for (const id of inFlightOpenPromisesRef.current.keys()) protectedIds.add(id);
          for (const id of pendingOptimisticTradesRef.current.keys()) protectedIds.add(id);
          const mergedActiveResult = allowMerge
            ? mergeActiveTradesMonotonic({
                incoming: mergedIncomingActive,
                existing: prev.activeTrades,
                closedIds,
                failedIds: failedOpenTradeIdsRef.current,
                protectedIds,
                nowMs: nowGuardMs,
                expiryGraceMs: 5_000,
              })
            : {
                activeTrades: mergedIncomingActive.filter(
                  (t) => !closedIds.has(t.id) && !failedOpenTradeIdsRef.current.has(t.id)
                ),
                retainedMissingCount: 0,
              };
          const activeTradesBase = mergedActiveResult.activeTrades;
          const baseMerged: AccountState = {
            ...data,
            accountMode: 'LIVE',
            demoBalance: resolvedLiveModeDemo,
            activeTrades: activeTradesBase,
            closedTrades: nextClosed,
            transactions: nextTransactions,
            leaderboard: Array.isArray(nextLeaderboard) ? nextLeaderboard : [],
          };
          const reconciled = reconcileAccountStateWithPendingTrades(
            baseMerged,
            pendingEntries,
            cloudCommittedOpenIdsRef.current
          );
          if (closedIds.size > 0) {
            reconciled.activeTrades = reconciled.activeTrades.filter((t) => !closedIds.has(t.id));
          }
          if (
            allowMerge &&
            (options?.preserveLocalLiveBalance ||
              hasInFlightOpens ||
              mergedActiveResult.retainedMissingCount > 0 ||
              pendingCloudSettlementIdsRef.current.size > 0 ||
              lastLocalLiveSettleAtRef.current > (data.ledgerUpdatedAt ?? 0) ||
              (data.ledgerUpdatedAt ?? 0) < ledgerUpdatedAtRef.current)
          ) {
            reconciled.liveBalance = prev.liveBalance;
            reconciled.balance = prev.liveBalance;
          }
          liveLedgerRef.current = {
            liveBalance: reconciled.liveBalance,
            activeTrades: reconciled.activeTrades,
            closedTrades: reconciled.closedTrades,
            transactions: reconciled.transactions,
          };
          quotexAccountModeRef.current = 'LIVE';
          liveBalanceLoadedRef.current = true;
          setLiveBalanceLoaded(true);
          accountRef.current = reconciled;
          return reconciled;
        }

        // Prevent stale DEMO snapshots from flipping an active LIVE session and swapping activeTrades
        if (
          sameOwner &&
          !options?.explicitUserModeSwitch &&
          (prev.accountMode === 'LIVE' || quotexAccountModeRef.current === 'LIVE')
        ) {
          const hasLiveActivityOrInFlight =
            pendingCloudOpenIdsRef.current.size > 0 ||
            uncloudedOpenTradeIdsRef.current.size > 0 ||
            inFlightOpenPromisesRef.current.size > 0 ||
            pendingOptimisticTradesRef.current.size > 0 ||
            pendingCloudSettlementIdsRef.current.size > 0 ||
            prev.activeTrades.some((t) => !settledTradeIdsRef.current.has(t.id));
          const preferredLive = readPreferredAccountMode(currentUser?.id) === 'LIVE';
          if (hasLiveActivityOrInFlight || preferredLive || !options?.authoritativeMutation) {
            const localDemo = demoLedgerRef.current;
            const localDemoHasHistory =
              localDemo.activeTrades.length > 0 ||
              localDemo.closedTrades.length > 0 ||
              localDemo.transactions.length > 0;
            const resolvedDemoBalance =
              supabaseDirectReadBlockedRef.current &&
              !localDemoHasHistory &&
              typeof data.demoBalance === 'number' &&
              Number.isFinite(data.demoBalance)
                ? data.demoBalance
                : localDemo.demoBalance;
            if (resolvedDemoBalance !== localDemo.demoBalance) {
              demoLedgerRef.current = {
                ...localDemo,
                demoBalance: resolvedDemoBalance,
              };
            }
            const preserved: AccountState = {
              ...prev,
              demoBalance: resolvedDemoBalance,
              leaderboard:
                supabaseConfigured && !supabaseDirectReadBlockedRef.current
                  ? prev.leaderboard
                  : Array.isArray(data.leaderboard)
                    ? data.leaderboard
                    : prev.leaderboard,
              serverTime: data.serverTime ?? prev.serverTime,
            };
            accountRef.current = preserved;
            return preserved;
          }
        }

        const localDemo = demoLedgerRef.current;
        const localDemoHasHistory =
          localDemo.activeTrades.length > 0 ||
          localDemo.closedTrades.length > 0 ||
          localDemo.transactions.length > 0;
        const resolvedDemoBalance =
          supabaseDirectReadBlockedRef.current &&
          !localDemoHasHistory &&
          typeof data.demoBalance === 'number' &&
          Number.isFinite(data.demoBalance)
            ? data.demoBalance
            : localDemo.demoBalance;
        if (resolvedDemoBalance !== localDemo.demoBalance) {
          demoLedgerRef.current = {
            ...localDemo,
            demoBalance: resolvedDemoBalance,
          };
        }
        const reconciled: AccountState = {
          ...data,
          accountMode: 'DEMO',
          demoBalance: resolvedDemoBalance,
          balance: resolvedDemoBalance,
          activeTrades: localDemo.activeTrades,
          closedTrades: localDemo.closedTrades,
          transactions: localDemo.transactions,
          leaderboard:
            supabaseConfigured && !supabaseDirectReadBlockedRef.current
              ? []
              : Array.isArray(data.leaderboard)
                ? data.leaderboard
                : prev.leaderboard,
        };
        quotexAccountModeRef.current = 'DEMO';
        accountRef.current = reconciled;
        return reconciled;
      });
    },
    [applyServerMetadataOnly, readPreferredAccountMode]
  );

  const hydratePublicSupabaseFallback = useCallback(async () => {
    try {
      const [cloudMethods, cloudSettings, cloudNotifications] = await Promise.all([
        loadPaymentMethodsFromSupabase().catch(() => null),
        loadPlatformSettingsFromSupabase().catch(() => null),
        loadNotificationsFromSupabase().catch(() => null),
      ]);
      if (cloudMethods && cloudMethods.length > 0) {
        setPaymentMethods((prev) => mergePaymentMethodListsMonotonic(prev, cloudMethods));
      }
      if (cloudSettings) {
        applySettingsWithTimestamp({
          payouts: cloudSettings.payouts,
          otcControls: cloudSettings.otcControls,
          leaderboardSettings: cloudSettings.leaderboardSettings,
          settingsUpdatedAt: cloudSettings.settingsUpdatedAt,
        });
      }
      if (cloudNotifications && cloudNotifications.length > 0) {
        setNotifications((prev) =>
          mergeNotificationsStable(prev, cloudNotifications, deletedNotificationIdsRef.current)
        );
      }
    } catch {
      // Non-fatal fallback
    }
  }, [applySettingsWithTimestamp]);

  const refreshWalletRequests = useCallback(async (fresh = false) => {
    try {
      const res = await apiFetch(fresh ? '/api/wallet/requests?fresh=1' : '/api/wallet/requests');
      const parsed = await parseApiResponse<{
        deposits?: CryptoDepositRequest[];
        withdrawals?: CryptoWithdrawalRequest[];
      }>(res, 'Failed to load wallet requests.');
      if (!parsed.ok || !parsed.data) return;
      const ownerKey = currentUserRef.current?.id ?? 'guest';
      const sameOwner = walletRequestsOwnerRef.current === ownerKey;
      walletRequestsOwnerRef.current = ownerKey;
      if (Array.isArray(parsed.data.deposits)) {
        const incomingDeps = parsed.data.deposits;
        setRecentDeposits((prev) =>
          mergeWalletRequestsById(incomingDeps, sameOwner ? prev : [], 250)
        );
      }
      if (Array.isArray(parsed.data.withdrawals)) {
        const incomingWds = parsed.data.withdrawals;
        setRecentWithdrawals((prev) =>
          mergeWalletRequestsById(incomingWds, sameOwner ? prev : [], 250)
        );
      }
    } catch {
      // Ignore transient wallet request fetch errors
    }
  }, [apiFetch]);

  const refreshPaymentMethods = useCallback(async () => {
    try {
      const res = await apiFetch('/api/config/payment-methods');
      const parsed = await parseApiResponse<{ paymentMethods?: PaymentMethodConfig[] }>(
        res,
        'Failed to load payment methods.'
      );
      if (parsed.ok && parsed.data && Array.isArray(parsed.data.paymentMethods) && parsed.data.paymentMethods.length > 0) {
        const incomingMethods = parsed.data.paymentMethods;
        setPaymentMethods((prev) => mergePaymentMethodListsMonotonic(prev, incomingMethods));
      } else if (parsed.isBackendUnavailable) {
        void hydratePublicSupabaseFallback();
      }
    } catch {
      // Ignore transient payment config fetch errors
    }
  }, [apiFetch, hydratePublicSupabaseFallback]);

  const refreshLiveStateFromSupabase = useCallback(
    async (options?: {
      profile?: UserProfile | null;
      forceRefreshLeaderboard?: boolean;
      ignoreLocalGuard?: boolean;
    }) => {
      if (!getSupabaseConfig().configured) return;
      if (isSupabaseAnonBlocked() || supabaseDirectReadBlockedRef.current) {
        supabaseDirectReadBlockedRef.current = true;
        return;
      }
      const activeProfile = options?.profile ?? currentUserRef.current;
      const activeUid =
        firebaseActiveUserRef.current?.uid ?? activeProfile?.id ?? quotexUserRef.current?.uid ?? '';
      const activeEmail =
        activeProfile?.email ?? firebaseActiveUserRef.current?.email ?? quotexUserRef.current?.email;
      const refreshEpoch = authRequestEpochRef.current;
      const expectedUserId = activeProfile?.id ?? null;
      const dayKey = getUtcDayKey(Date.now() + clockOffsetMsRef.current);

      try {
        const fresh = await fetchFreshLiveStateAndLeaderboardFromSupabase({
          uid: activeUid || undefined,
          email: activeEmail,
          userName: activeProfile?.fullName,
          dayKey,
        });

        if (
          authRequestEpochRef.current !== refreshEpoch ||
          (expectedUserId && currentUserRef.current?.id !== expectedUserId)
        ) {
          return;
        }

        if (fresh.leaderboardOk) {
          commitDailyLeaderboardEntries(fresh.leaderboardEntries);
        }

        if (fresh.dailyBalances.length > 0) {
          setDailyBalances((prev) => {
            const byDate = new Map(prev.map((d) => [d.dateKey, d]));
            for (const row of fresh.dailyBalances) {
              const existing = byDate.get(row.dateKey);
              if (
                !existing ||
                row.tradesCount >= existing.tradesCount ||
                (row.updatedAtMs ?? 0) >= (existing.updatedAtMs ?? 0)
              ) {
                byDate.set(row.dateKey, row);
              }
            }
            return Array.from(byDate.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
          });
        }

        if (!activeUid && !activeEmail) return;
        const queuedAtRefresh = loadPendingCloudTradeSync({
          userId: activeUid,
          email: activeEmail,
        });
        const hasPendingMutations =
          settlingRef.current ||
          pendingCloudSettlementIdsRef.current.size > 0 ||
          pendingCloudOpenIdsRef.current.size > 0 ||
          uncloudedOpenTradeIdsRef.current.size > 0 ||
          inFlightOpenPromisesRef.current.size > 0 ||
          lastLocalLiveOpenAtRef.current > 0 ||
          lastLocalLiveSettleAtRef.current > 0 ||
          queuedAtRefresh.length > 0;
        if (hasPendingMutations && !options?.ignoreLocalGuard) return;

        if (fresh.subcollections !== null && !fresh.subcollections.hadTradesError) {
          quotexSubsLoadedUidRef.current = activeUid || fresh.snapshot.quotexUser?.uid || null;
          if (!fresh.subcollections.hadWalletError) {
            if (fresh.subcollections.deposits.length > 0) {
              setRecentDeposits((prev) =>
                mergeWalletRequestsById(fresh.subcollections!.deposits, prev, 250)
              );
            }
            if (fresh.subcollections.withdrawals.length > 0) {
              setRecentWithdrawals((prev) =>
                mergeWalletRequestsById(fresh.subcollections!.withdrawals, prev, 250)
              );
            }
          }
          const queuedLocalTrades = loadPendingCloudTradeSync({
            userId: activeUid,
            email: activeEmail,
          }).map((item) => item.trade);
          const unconfirmedLocalClosed = latestLiveClosedTradesRef.current.filter((t) =>
            pendingCloudSettlementIdsRef.current.has(t.id)
          );
          const mergedClosed = mergeClosedTradesById(
            mergeClosedTradesById(queuedLocalTrades, unconfirmedLocalClosed, 500),
            fresh.subcollections.liveClosedTrades,
            500
          );
          const cloudQTrades: QuotexTradeDoc[] = mergedClosed.map((t) => ({
            id: t.id,
            uid: fresh.snapshot.quotexUser?.uid ?? activeUid,
            symbol: t.symbol,
            pair: t.pair,
            direction: t.direction === 'DOWN' ? 'SELL' : 'BUY',
            amount: t.amount,
            payoutPercent: t.payoutPercent,
            entryPrice: t.entryPrice,
            exitPrice: t.closePrice,
            result: t.outcome === 'WON' ? 'WIN' : t.outcome === 'LOST' ? 'LOSS' : 'DRAW',
            pnl: t.profitLoss,
            balanceAfter: fresh.snapshot.quotexUser?.balance ?? fresh.snapshot.account?.liveBalance ?? 0,
            openedAt: t.openedAt,
            expiresAt: t.expiresAt,
            settledAt: t.settledAt,
            createdAtMs: t.settledAt,
          }));
          if (mergedClosed.length > 0 || latestLiveClosedTradesRef.current.length === 0) {
            quotexTradesRef.current = cloudQTrades;
            setQuotexTrades(cloudQTrades);
            latestLiveClosedTradesRef.current = mergedClosed;
          }
          for (const t of fresh.subcollections.liveClosedTrades) {
            settledTradeIdsRef.current.add(t.id);
            pendingCloudSettlementIdsRef.current.delete(t.id);
          }
        } else if (fresh.subcollections !== null && !fresh.subcollections.hadWalletError) {
          if (fresh.subcollections.deposits.length > 0) {
            setRecentDeposits((prev) =>
              mergeWalletRequestsById(fresh.subcollections!.deposits, prev, 250)
            );
          }
          if (fresh.subcollections.withdrawals.length > 0) {
            setRecentWithdrawals((prev) =>
              mergeWalletRequestsById(fresh.subcollections!.withdrawals, prev, 250)
            );
          }
        }

        const cloudAccount = fresh.snapshot.account;
        const cloudQuotexUser = fresh.snapshot.quotexUser;
        if (cloudAccount) {
          supabaseDirectReadBlockedRef.current = false;
        } else {
          supabaseDirectReadBlockedRef.current = true;
        }
        let acceptedCloudProfile = true;
        if (cloudQuotexUser) {
          acceptedCloudProfile =
            Boolean(options?.ignoreLocalGuard) ||
            shouldAcceptRealtimeProfileSnapshot({
              incoming: cloudQuotexUser,
              prevDoc: quotexUserRef.current,
              hasPendingCloudOpen:
                pendingCloudOpenIdsRef.current.size > 0 ||
                uncloudedOpenTradeIdsRef.current.size > 0 ||
                inFlightOpenPromisesRef.current.size > 0,
              hasPendingCloudSettlement: pendingCloudSettlementIdsRef.current.size > 0,
              isSettling: settlingRef.current,
              lastLocalMutationAtMs: Math.max(
                lastLocalLiveSettleAtRef.current,
                lastLocalLiveOpenAtRef.current
              ),
              lastConfirmedCloudUpdatedAtMs: lastConfirmedCloudUpdatedAtMsRef.current,
              isLoggedOut: hasExplicitlyLoggedOutRef.current,
              hasCurrentUser: Boolean(currentUserRef.current),
            });
          if (acceptedCloudProfile) {
            if (Array.isArray(cloudQuotexUser.committedOpenTradeIds)) {
              for (const cid of cloudQuotexUser.committedOpenTradeIds) {
                cloudCommittedOpenIdsRef.current.add(cid);
              }
            }
            const incomingUpdatedAt = cloudQuotexUser.updatedAtMs ?? 0;
            if (incomingUpdatedAt > 0) {
              lastConfirmedCloudUpdatedAtMsRef.current = Math.max(
                lastConfirmedCloudUpdatedAtMsRef.current,
                incomingUpdatedAt
              );
            }
            quotexHydratedUidRef.current = activeUid || cloudQuotexUser.uid;
            quotexUserRef.current = cloudQuotexUser;
            setQuotexUser(cloudQuotexUser);
          }
        }

        if (cloudAccount && acceptedCloudProfile) {
          quotexHydratedUidRef.current = activeUid || cloudAccount.uid;
          quotexAccountModeRef.current = accountRef.current.accountMode;
          const pendingLive = decodePendingTradesJson(cloudAccount.pendingLiveTradesJson).map((t) => {
            deductedLiveTradeIdsRef.current.add(t.id);
            return { ...t, stakeDeducted: true };
          });
          const closedLive = latestLiveClosedTradesRef.current;
          const closedIds = new Set(closedLive.map((t) => t.id));
          for (const sid of settledTradeIdsRef.current) closedIds.add(sid);
          const localQueuedItems = loadPendingCloudTradeSync({
            userId: activeUid,
            email: activeEmail,
          });
          for (const item of localQueuedItems) {
            if (closedIds.has(item.trade.id)) {
              removePendingCloudTradeSync({
                userId: activeUid,
                email: activeEmail,
                tradeId: item.trade.id,
              });
            }
          }
          const pendingOpenSnap = new Set(pendingCloudOpenIdsRef.current);
          const nowGuardMs = Date.now() + clockOffsetMsRef.current;
          const protectedOpenIds = new Set<string>(pendingOpenSnap);
          for (const id of uncloudedOpenTradeIdsRef.current) protectedOpenIds.add(id);
          for (const id of inFlightOpenPromisesRef.current.keys()) protectedOpenIds.add(id);
          for (const id of pendingOptimisticTradesRef.current.keys()) protectedOpenIds.add(id);
          const mergedRefreshResult = mergeActiveTradesMonotonic({
            incoming: pendingLive,
            existing:
              accountRef.current.accountMode === 'LIVE' ? accountRef.current.activeTrades : [],
            closedIds,
            failedIds: failedOpenTradeIdsRef.current,
            protectedIds: protectedOpenIds,
            nowMs: nowGuardMs,
            expiryGraceMs: 5_000,
          });
          const nextLiveActive = mergedRefreshResult.activeTrades;
          const mergedCommittedIds = new Set<string>(cloudCommittedOpenIdsRef.current);
          if (Array.isArray(cloudQuotexUser?.committedOpenTradeIds)) {
            for (const cid of cloudQuotexUser.committedOpenTradeIds) mergedCommittedIds.add(cid);
          }
          const availableLive = computeAvailableLiveBalance(
            cloudAccount.liveBalance,
            nextLiveActive,
            pendingOpenSnap,
            mergedCommittedIds
          );

          if (
            demoLedgerRef.current.activeTrades.length === 0 &&
            demoLedgerRef.current.closedTrades.length === 0 &&
            demoLedgerRef.current.transactions.length === 0 &&
            typeof cloudAccount.demoBalance === 'number' &&
            Number.isFinite(cloudAccount.demoBalance)
          ) {
            syncDemoLedger(
              {
                ...demoLedgerRef.current,
                demoBalance: cloudAccount.demoBalance,
              },
              activeUid || activeProfile?.id || null
            );
          }

          setAccount((prev) => {
            if (
              authRequestEpochRef.current !== refreshEpoch ||
              (expectedUserId && currentUserRef.current?.id !== expectedUserId)
            ) {
              return prev;
            }
            const isLive = prev.accountMode === 'LIVE';
            const guardNow = Date.now() + clockOffsetMsRef.current;
            const liveProtectedIds = new Set<string>(pendingCloudOpenIdsRef.current);
            for (const id of uncloudedOpenTradeIdsRef.current) liveProtectedIds.add(id);
            for (const id of inFlightOpenPromisesRef.current.keys()) liveProtectedIds.add(id);
            for (const id of pendingOptimisticTradesRef.current.keys()) liveProtectedIds.add(id);
            const liveMergeAtCommit = isLive
              ? mergeActiveTradesMonotonic({
                  incoming: nextLiveActive,
                  existing: prev.activeTrades,
                  closedIds,
                  failedIds: failedOpenTradeIdsRef.current,
                  protectedIds: liveProtectedIds,
                  nowMs: guardNow,
                  expiryGraceMs: 5_000,
                })
              : { activeTrades: prev.activeTrades, retainedMissingCount: 0 };
            const nextActive = isLive ? liveMergeAtCommit.activeTrades : prev.activeTrades;
            const keepPrevLiveBalance =
              isLive &&
              (mergedRefreshResult.retainedMissingCount > 0 ||
                liveMergeAtCommit.retainedMissingCount > 0 ||
                pendingCloudOpenIdsRef.current.size > 0 ||
                uncloudedOpenTradeIdsRef.current.size > 0 ||
                inFlightOpenPromisesRef.current.size > 0);
            const resolvedLiveBalance = keepPrevLiveBalance ? prev.liveBalance : availableLive;
            const nextClosed = isLive
              ? fresh.subcollections !== null && !fresh.subcollections.hadTradesError
                ? mergeClosedTradesById(closedLive, prev.closedTrades.filter((t) => pendingCloudSettlementIdsRef.current.has(t.id)), 500)
                : prev.closedTrades
              : prev.closedTrades;
            const nextDemoBalance = demoLedgerRef.current.demoBalance;
            const nextTransactions =
              isLive && fresh.subcollections !== null
                ? mergeWalletTransactionsById(
                    fresh.subcollections.transactions,
                    prev.transactions,
                    250,
                    120
                  )
                : prev.transactions;

            liveLedgerRef.current = {
              liveBalance: resolvedLiveBalance,
              activeTrades: isLive ? nextActive : nextLiveActive,
              closedTrades: closedLive,
              transactions:
                fresh.subcollections !== null
                  ? mergeWalletTransactionsById(
                      fresh.subcollections.transactions,
                      liveLedgerRef.current.transactions,
                      250,
                      120
                    )
                  : liveLedgerRef.current.transactions,
            };

            const updated: AccountState = {
              ...prev,
              demoBalance: nextDemoBalance,
              liveBalance: resolvedLiveBalance,
              balance: isLive ? resolvedLiveBalance : nextDemoBalance,
              activeTrades: nextActive,
              closedTrades: nextClosed,
              transactions: nextTransactions,
              ledgerUpdatedAt: Math.max(prev.ledgerUpdatedAt ?? 0, cloudAccount.ledgerUpdatedAt),
            };
            accountRef.current = updated;
            return updated;
          });
        }
      } catch {
        // Non-fatal Supabase refresh error
      }
    },
    [syncDemoLedger]
  );

  const pushCloudStateToServer = useCallback(
    async (params: {
      liveBalance: number;
      demoBalance?: number;
      activeMode?: AccountMode;
      wins?: number;
      losses?: number;
      totalTurnover?: number;
      ledgerUpdatedAt?: number;
      closedTrades?: readonly ClosedTrade[];
      activeTrades?: readonly ActiveTrade[];
    }) => {
      if (staticHostDetectedRef.current && !hasExternalApiBase()) return;
      if (!currentUserRef.current) return;
      try {
        await apiFetch('/api/account/sync-cloud', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            liveBalance: params.liveBalance,
            demoBalance: params.demoBalance,
            activeMode: params.activeMode,
            wins: params.wins,
            losses: params.losses,
            totalTurnover: params.totalTurnover,
            ledgerUpdatedAt: params.ledgerUpdatedAt,
            closedTrades: params.closedTrades?.slice(0, 400),
            activeTrades: params.activeTrades?.slice(0, 50),
          }),
        });
      } catch {
        // Non-fatal server reconciliation error
      }
    },
    [apiFetch]
  );

  const flushPendingCloudTrades = useCallback(async () => {
    if (pendingCloudSyncBusyRef.current) return;
    if (!getSupabaseConfig().configured) return;
    const curUser = currentUserRef.current;
    const activeFb = firebaseActiveUserRef.current;
    const effectiveUid = activeFb?.uid ?? curUser?.id ?? quotexUserRef.current?.uid ?? null;
    const effectiveEmail =
      curUser?.email?.trim() || activeFb?.email?.trim() || quotexUserRef.current?.email || undefined;
    if (!effectiveUid) return;

    const queued = loadPendingCloudTradeSync({ userId: curUser?.id ?? effectiveUid, email: effectiveEmail });
    if (queued.length === 0) return;

    pendingCloudSyncBusyRef.current = true;
    try {
      const settledResults: Array<NonNullable<Awaited<ReturnType<typeof settleTradeAtomicallyInSupabase>>>> = [];
      const flushOutcomes = await runWithBoundedConcurrency(queued, 6, async (item) => {
        const remainingOpenStakes = accountRef.current.activeTrades.reduce(
          (s, t) => (t.stakeDeducted === true || deductedLiveTradeIdsRef.current.has(t.id) ? s + t.amount : s),
          0
        );
        const res = await settleTradeAtomicallyInSupabase({
          uid: effectiveUid,
          tradeId: item.trade.id,
          email: effectiveEmail,
          emailVerified: true,
          displayName: curUser?.fullName || activeFb?.displayName || 'Trader',
          country: curUser?.country || 'BD',
          symbol: item.trade.symbol,
          pair: item.trade.pair,
          direction: item.trade.direction,
          amount: item.trade.amount,
          payoutPercent: item.trade.payoutPercent,
          entryPrice: item.trade.entryPrice,
          exitPrice: item.trade.closePrice,
          openedAt: item.trade.openedAt,
          expiresAt: item.trade.expiresAt,
          settledAtMs: item.trade.settledAt,
          seedInitialBalance: item.seedInitialBalance,
          stakeAlreadyDeducted: item.stakeAlreadyDeducted,
          otherOpenDeductedStakes: remainingOpenStakes,
        }).catch(() => null);
        return { item, res };
      });

      for (const outcome of flushOutcomes) {
        if (!outcome.ok || !outcome.value.res) continue;
        const { item, res } = outcome.value;
        removePendingCloudTradeSync({
          userId: curUser?.id ?? effectiveUid,
          email: effectiveEmail,
          tradeId: item.trade.id,
        });
        settledTradeIdsRef.current.add(item.trade.id);
        confirmedCloudSettledIdsRef.current.add(item.trade.id);
        pendingCloudSettlementIdsRef.current.delete(item.trade.id);
        settledResults.push(res);
      }

      if (settledResults.length > 0) {
        const lastSettled = pickMostAdvancedQuotexUser(settledResults) ?? settledResults[settledResults.length - 1];
        const confirmedFlushMs = Math.max(Date.now(), lastSettled.nextTrade.settledAt ?? 0);
        const persistedUser: QuotexUserDoc = {
          ...lastSettled.nextUser,
          createdAtMs: quotexUserRef.current?.createdAtMs ?? Date.now(),
          updatedAtMs: confirmedFlushMs,
        };
        const prevQ = quotexUserRef.current;
        const canUpdateFlushedUser =
          pendingCloudOpenIdsRef.current.size === 0 &&
          pendingCloudSettlementIdsRef.current.size === 0 &&
          !settlingRef.current &&
          (!prevQ ||
            persistedUser.wins + persistedUser.losses >= prevQ.wins + prevQ.losses);
        if (canUpdateFlushedUser) {
          lastConfirmedCloudUpdatedAtMsRef.current = Math.max(
            lastConfirmedCloudUpdatedAtMsRef.current,
            confirmedFlushMs
          );
          quotexHydratedUidRef.current = effectiveUid;
          quotexUserRef.current = persistedUser;
          setQuotexUser(persistedUser);
        }
        setQuotexTrades((prev) => {
          const byId = new Map(prev.map((t) => [t.id, t]));
          for (const s of settledResults) byId.set(s.nextTrade.id, s.nextTrade);
          const nextList = Array.from(byId.values()).sort(
            (a, b) => (b.settledAt ?? b.createdAtMs) - (a.settledAt ?? a.createdAtMs)
          );
          quotexTradesRef.current = nextList;
          return nextList;
        });
        const currClosed = mergeLiveClosedTradesList(
          latestLiveClosedTradesRef.current,
          settledResults.map((s) => quotexTradeDocToClosedTrade(s.nextTrade))
        );
        latestLiveClosedTradesRef.current = currClosed;
        void pushCloudStateToServer({
          liveBalance: persistedUser.balance,
          wins: persistedUser.wins,
          losses: persistedUser.losses,
          totalTurnover: persistedUser.totalTurnover,
          ledgerUpdatedAt: persistedUser.updatedAtMs,
          closedTrades: currClosed,
          activeTrades: accountRef.current.activeTrades,
        });
      }
    } finally {
      pendingCloudSyncBusyRef.current = false;
    }
  }, [mergeLiveClosedTradesList, pushCloudStateToServer]);

  const hydrateUserFromSupabase = useCallback(
    async (
      profile: UserProfile,
      seedHint?: {
        liveBalance?: number;
        demoBalance?: number;
        accountMode?: AccountMode;
        closedTradesCount?: number;
      }
    ): Promise<boolean> => {
      if (!profile.id || !profile.email) {
        switchDemoLedgerOwner(null);
        hasHydratedUserAccountRef.current = true;
        return true;
      }
      const hydrationEpoch = authRequestEpochRef.current;
      if (
        hasExplicitlyLoggedOutRef.current ||
        readExplicitLogoutFlag() ||
        currentUserRef.current?.id !== profile.id
      ) {
        return true;
      }
      const hadSessionDemoLedger = demoLedgersByOwnerRef.current.has(profile.id);
      switchDemoLedgerOwner(profile.id);
      const isSupabaseConfigured = getSupabaseConfig().configured;
      if (isSupabaseConfigured && (isSupabaseAnonBlocked() || supabaseDirectReadBlockedRef.current)) {
        supabaseDirectReadBlockedRef.current = true;
        return false;
      }
      const seededLiveHint = isSupabaseConfigured
        ? 0
        : roundUsd(Math.max(0, Number(seedHint?.liveBalance ?? accountRef.current.liveBalance) || 0));
      const localClosedCountHint = isSupabaseConfigured
        ? 0
        : Math.max(0, Math.floor(seedHint?.closedTradesCount ?? accountRef.current.closedTrades.length));
      const todayKey = getUtcDayKey(Date.now() + clockOffsetMsRef.current);
      try {
        // Start secondary daily-history and leaderboard fetches in parallel without blocking balance hydration.
        const dailyBalancesPromise = loadDailyBalancesFromSupabase(profile.id, profile.email).catch(
          () => []
        );
        const leaderboardPromise = loadDailyLeaderboardFromSupabaseSafe(todayKey).catch(() => ({
          ok: false,
          entries: [] as CloudRestoredLeaderboardDailyEntry[],
        }));
        let [snapshot, cloudSubs] = await Promise.all([
          loadUserProfileSnapshotFromSupabase(profile.id, profile.email).catch(() => ({
            quotexUser: null,
            account: null,
            profile: null,
            rlsBlocked: false,
          })),
          loadUserSubcollectionsFromSupabase(profile.id, {
            userId: profile.id,
            userName: profile.fullName,
            userEmail: profile.email,
          }).catch(() => null),
        ]);
        let cloudDailyRows: DailyBalanceDoc[] = [];
        let cloudLeaderboard: CloudRestoredLeaderboardDailyEntry[] = [];
        let cloudLeaderboardOk = false;

        // Apply daily balances & leaderboard asynchronously once ready (never delays showing liveBalance).
        let skipAsyncSecondary = false;
        void dailyBalancesPromise.then((rows) => {
          if (skipAsyncSecondary || currentUserRef.current?.id !== profile.id || rows.length === 0) return;
          setDailyBalances((prev) => {
            const byDate = new Map(prev.map((d) => [d.dateKey, d]));
            for (const row of rows) {
              const existing = byDate.get(row.dateKey);
              if (
                !existing ||
                row.tradesCount >= existing.tradesCount ||
                (row.updatedAtMs ?? 0) >= (existing.updatedAtMs ?? 0)
              ) {
                byDate.set(row.dateKey, row);
              }
            }
            return Array.from(byDate.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
          });
        });
        void leaderboardPromise.then((res) => {
          if (skipAsyncSecondary || currentUserRef.current?.id !== profile.id || !res.ok || !isSupabaseConfigured) {
            return;
          }
          commitDailyLeaderboardEntries(res.entries);
        });

        if (currentUserRef.current?.id !== profile.id) {
          return true;
        }

        // Abort immediately if Supabase anon key is blocked by RLS — Express service_role handles LIVE reads.
        if (snapshot.rlsBlocked || isSupabaseAnonBlocked()) {
          markSupabaseAnonBlocked();
          supabaseDirectReadBlockedRef.current = true;
          return false;
        }

        // Guarantee brand-new users have an atomic Supabase profile row with demo_balance=10000 & live_balance=0
        if (!snapshot.account && isSupabaseConfigured) {
          await ensureSupabaseUserInitialized({
            uid: profile.id,
            email: profile.email,
            emailVerified: true,
            displayName: profile.fullName,
            country: profile.country,
            seedInitialBalance: 0,
            seedDemoBalance: demoLedgerRef.current.demoBalance,
          }).catch(() => null);
          if (currentUserRef.current?.id !== profile.id) {
            return true;
          }
          snapshot = await loadUserProfileSnapshotFromSupabase(profile.id, profile.email).catch(
            () => snapshot
          );
          if (currentUserRef.current?.id !== profile.id) {
            return true;
          }
        }

        // Settle any expired unsettled pending_live_trades on page load / refresh via atomic RPC
        const initialClosedIds = new Set((cloudSubs?.liveClosedTrades ?? []).map((t) => t.id));
        const pendingBeforeSettle = snapshot.account
          ? decodePendingTradesJson(snapshot.account.pendingLiveTradesJson)
          : [];
        const checkNowMs = Date.now() + clockOffsetMsRef.current;
        const expiredUnsettled = pendingBeforeSettle.filter(
          (t) => !initialClosedIds.has(t.id) && t.expiresAt <= checkNowMs
        );
        if (expiredUnsettled.length > 0 && isSupabaseConfigured) {
          if (!staticHostDetectedRef.current || hasExternalApiBase()) {
            try {
              const tickRes = await fetch(resolveApiUrl('/api/market/tickers'));
              const tickParsed = await parseApiResponse<{
                tickers?: Record<AssetSymbol, { price: number; change24h: number }>;
                otcControls?: OtcControlMap;
                leaderboardSettings?: AdminLeaderboardSettings;
                settingsUpdatedAt?: number;
                serverTime?: number;
              }>(tickRes, 'Failed to fetch market prices.');
              if (tickParsed.ok && tickParsed.data?.tickers) {
                quotesRef.current = { ...quotesRef.current, ...tickParsed.data.tickers };
                setQuotes((prev) => ({ ...prev, ...tickParsed.data!.tickers }));
                if (tickParsed.data.otcControls || tickParsed.data.leaderboardSettings) {
                  applySettingsWithTimestamp({
                    otcControls: tickParsed.data.otcControls,
                    leaderboardSettings: tickParsed.data.leaderboardSettings,
                    settingsUpdatedAt: tickParsed.data.settingsUpdatedAt,
                  });
                }
              }
            } catch {
              // Fall back to existing quotesRef
            }
          }

          const settleUid = snapshot.account?.uid || snapshot.quotexUser?.uid || profile.id;
          for (const expiredTrade of expiredUnsettled) {
            let rawMarketPrice = quotesRef.current[expiredTrade.symbol]?.price;
            if (
              (typeof rawMarketPrice !== 'number' || !Number.isFinite(rawMarketPrice) || rawMarketPrice <= 0) &&
              (!staticHostDetectedRef.current || hasExternalApiBase())
            ) {
              try {
                const klineRes = await fetch(
                  resolveApiUrl(
                    `/api/market/klines?symbol=${encodeURIComponent(expiredTrade.symbol)}&interval=1m&limit=2`
                  )
                );
                const klineParsed = await parseApiResponse<{
                  candles?: Array<{ close?: number }>;
                }>(klineRes, 'Failed to fetch settlement price.');
                const candles = klineParsed.ok && Array.isArray(klineParsed.data?.candles)
                  ? klineParsed.data!.candles!
                  : [];
                const latestClose = candles.length > 0 ? candles[candles.length - 1]?.close : undefined;
                if (typeof latestClose === 'number' && Number.isFinite(latestClose) && latestClose > 0) {
                  rawMarketPrice = latestClose;
                }
              } catch {
                // Keep rawMarketPrice undefined so we never force a fake DRAW at entryPrice
              }
            }
            if (typeof rawMarketPrice !== 'number' || !Number.isFinite(rawMarketPrice) || rawMarketPrice <= 0) {
              continue;
            }
            const control = isOtcSymbol(expiredTrade.symbol)
              ? otcControlsRef.current[expiredTrade.symbol]
              : undefined;
            const rawExit = control
              ? resolveLedgerSettlementPrice({
                  accountMode: 'LIVE',
                  symbol: expiredTrade.symbol,
                  livePrice: rawMarketPrice,
                  expiringTrades: [expiredTrade],
                  allLiveActiveTrades: pendingBeforeSettle,
                  control,
                })
              : rawMarketPrice;
            const decimals = ASSET_MAP[expiredTrade.symbol]?.decimals ?? 4;
            const exitPrice = roundToDecimals(rawExit, decimals);
            const settledOnHydrate = await settleTradeAtomicallyInSupabase({
              uid: settleUid,
              tradeId: expiredTrade.id,
              email: profile.email,
              emailVerified: true,
              displayName: profile.fullName,
              country: profile.country,
              symbol: expiredTrade.symbol,
              pair: expiredTrade.pair,
              direction: expiredTrade.direction,
              amount: expiredTrade.amount,
              payoutPercent: expiredTrade.payoutPercent,
              entryPrice: expiredTrade.entryPrice,
              exitPrice,
              openedAt: expiredTrade.openedAt,
              expiresAt: expiredTrade.expiresAt,
              settledAtMs: Math.min(checkNowMs, expiredTrade.expiresAt),
              seedInitialBalance: snapshot.account?.liveBalance ?? 0,
              stakeAlreadyDeducted: true,
            }).catch(() => null);
            if (settledOnHydrate) {
              settledTradeIdsRef.current.add(expiredTrade.id);
              pendingCloudSettlementIdsRef.current.delete(expiredTrade.id);
            }
          }

          // Immediately re-fetch fresh profiles, trades, daily_balances & leaderboard_daily after settlement
          const refreshedAfterSettle = await fetchFreshLiveStateAndLeaderboardFromSupabase({
            uid: profile.id,
            email: profile.email,
            userName: profile.fullName,
            dayKey: getUtcDayKey(Date.now() + clockOffsetMsRef.current),
          }).catch(() => null);
          if (currentUserRef.current?.id !== profile.id) {
            return true;
          }
          if (refreshedAfterSettle) {
            skipAsyncSecondary = true;
            snapshot = refreshedAfterSettle.snapshot;
            cloudSubs = refreshedAfterSettle.subcollections;
            cloudDailyRows = refreshedAfterSettle.dailyBalances;
            cloudLeaderboard = refreshedAfterSettle.leaderboardEntries;
            cloudLeaderboardOk = refreshedAfterSettle.leaderboardOk;
          }
        }

        if (isSupabaseConfigured && cloudLeaderboardOk) {
          commitDailyLeaderboardEntries(cloudLeaderboard);
        }
        if (cloudDailyRows.length > 0) {
          setDailyBalances((prev) => {
            const byDate = new Map(prev.map((d) => [d.dateKey, d]));
            for (const row of cloudDailyRows) {
              const existing = byDate.get(row.dateKey);
              if (
                !existing ||
                row.tradesCount >= existing.tradesCount ||
                (row.updatedAtMs ?? 0) >= (existing.updatedAtMs ?? 0)
              ) {
                byDate.set(row.dateKey, row);
              }
            }
            return Array.from(byDate.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
          });
        }

        const cloudProfile = snapshot.profile;
        const cloudAccount = snapshot.account;
        const cloudQuotexUser = snapshot.quotexUser;

        const precheckClosed = cloudSubs?.liveClosedTrades ?? [];
        const precheckPending = cloudAccount
          ? decodePendingTradesJson(cloudAccount.pendingLiveTradesJson)
          : [];
        const hasActiveCloudWithdrawals = Boolean(
          cloudSubs?.withdrawals.some((w) => w.status !== 'REJECTED')
        );
        if (
          !isSupabaseConfigured &&
          cloudAccount &&
          shouldBackfillUntradedCloudBalance({
            cloudLiveBalance: cloudAccount.liveBalance,
            cloudWins: cloudQuotexUser?.wins ?? 0,
            cloudLosses: cloudQuotexUser?.losses ?? 0,
            cloudTotalTurnover: cloudQuotexUser?.totalTurnover ?? 0,
            cloudClosedTradesCount: precheckClosed.length,
            cloudPendingLiveTradesCount: precheckPending.length,
            cloudOpenedTradeIdsCount: cloudQuotexUser?.openedTradeIdsCount ?? 0,
            hasLegacySeedAlreadyApplied: cloudQuotexUser?.hasLegacySeedApplied ?? false,
            hasActiveCloudWithdrawals,
            authoritativeLocalLiveBalance: seededLiveHint,
            localClosedTradesCount: localClosedCountHint,
            hasPendingLocalMutations:
              pendingCloudOpenIdsRef.current.size > 0 ||
              pendingCloudSettlementIdsRef.current.size > 0,
          })
        ) {
          const synced = await syncAuthoritativeBalanceToSupabaseUser({
            targetUid: cloudAccount.uid || profile.id,
            email: profile.email,
            balance: seededLiveHint,
            knownCloudBalance: cloudAccount.liveBalance,
            displayName: profile.fullName,
            country: profile.country,
            activeMode: seedHint?.accountMode,
            onlyIfUntraded: true,
          }).catch(() => false);
          if (currentUserRef.current?.id !== profile.id) {
            return true;
          }
          if (synced) {
            const syncNow = Date.now();
            cloudAccount.liveBalance = seededLiveHint;
            cloudAccount.ledgerUpdatedAt = Math.max(cloudAccount.ledgerUpdatedAt ?? 0, syncNow);
            if (cloudQuotexUser) {
              cloudQuotexUser.balance = seededLiveHint;
              cloudQuotexUser.updatedAtMs = Math.max(cloudQuotexUser.updatedAtMs ?? 0, syncNow);
            }
          }
        }

        if (
          currentUserRef.current?.id !== profile.id ||
          hasExplicitlyLoggedOutRef.current ||
          readExplicitLogoutFlag() ||
          authRequestEpochRef.current !== hydrationEpoch
        ) {
          return true;
        }

        if (cloudProfile && cloudProfile.kycStatus === 'VERIFIED' && currentUserRef.current.kycStatus !== 'VERIFIED') {
          const upgraded: UserProfile = {
            ...currentUserRef.current,
            kycStatus: 'VERIFIED',
            kycSubmission: currentUserRef.current.kycSubmission ?? cloudProfile.kycSubmission,
          };
          currentUserRef.current = upgraded;
          setUser(upgraded);
          persistActiveSession(authTokenRef.current, upgraded);
        }

        if (cloudSubs) {
          if (!cloudSubs.hadTradesError) {
            quotexSubsLoadedUidRef.current = profile.id;
          }
          for (const ct of cloudSubs.liveClosedTrades) {
            removePendingCloudTradeSync({
              userId: profile.id,
              email: profile.email,
              tradeId: ct.id,
            });
          }
          if (cloudSubs.deposits.length > 0) {
            setRecentDeposits((prev) => mergeWalletRequestsById(cloudSubs.deposits, prev, 250));
          }
          if (cloudSubs.withdrawals.length > 0) {
            setRecentWithdrawals((prev) => mergeWalletRequestsById(cloudSubs.withdrawals, prev, 250));
          }
          const queuedLocalTrades = loadPendingCloudTradeSync({
            userId: profile.id,
            email: profile.email,
          }).map((item) => item.trade);
          if (!cloudSubs.hadTradesError) {
            const pendingUnconfirmedLocal = latestLiveClosedTradesRef.current.filter((t) =>
              pendingCloudSettlementIdsRef.current.has(t.id)
            );
            const mergedHydratedClosed = mergeClosedTradesById(
              mergeClosedTradesById(queuedLocalTrades, pendingUnconfirmedLocal, 500),
              cloudSubs.liveClosedTrades,
              500
            );
            if (mergedHydratedClosed.length > 0) {
              const targetBalance = cloudQuotexUser?.balance ?? cloudAccount?.liveBalance ?? 0;
              const nextQTrades: QuotexTradeDoc[] = mergedHydratedClosed.map((t) => ({
                id: t.id,
                uid: cloudQuotexUser?.uid ?? profile.id,
                symbol: t.symbol,
                pair: t.pair,
                direction: t.direction === 'DOWN' ? 'SELL' : 'BUY',
                amount: t.amount,
                payoutPercent: t.payoutPercent,
                entryPrice: t.entryPrice,
                exitPrice: t.closePrice,
                result: t.outcome === 'WON' ? 'WIN' : t.outcome === 'LOST' ? 'LOSS' : 'DRAW',
                pnl: t.profitLoss,
                balanceAfter: targetBalance,
                openedAt: t.openedAt,
                expiresAt: t.expiresAt,
                settledAt: t.settledAt,
                createdAtMs: t.settledAt,
              }));
              quotexTradesRef.current = nextQTrades;
              setQuotexTrades(nextQTrades);
              for (const t of cloudSubs.liveClosedTrades) {
                settledTradeIdsRef.current.add(t.id);
                confirmedCloudSettledIdsRef.current.add(t.id);
                pendingCloudSettlementIdsRef.current.delete(t.id);
              }
              latestLiveClosedTradesRef.current = mergedHydratedClosed;
            } else {
              quotexTradesRef.current = [];
              setQuotexTrades([]);
              latestLiveClosedTradesRef.current = [];
            }
          }
        }

        const pendingOpenSnapAtHydrate = new Set(pendingCloudOpenIdsRef.current);
        const hasInFlightLiveMutationsAtHydrate =
          pendingOpenSnapAtHydrate.size > 0 ||
          uncloudedOpenTradeIdsRef.current.size > 0 ||
          inFlightOpenPromisesRef.current.size > 0 ||
          pendingCloudSettlementIdsRef.current.size > 0 ||
          settlingRef.current ||
          lastLocalLiveOpenAtRef.current > 0 ||
          lastLocalLiveSettleAtRef.current > 0;

        let hydrateProfileAccepted = true;
        if (cloudQuotexUser && !hasInFlightLiveMutationsAtHydrate) {
          const prevQ = quotexUserRef.current;
          hydrateProfileAccepted =
            !prevQ ||
            prevQ.uid !== cloudQuotexUser.uid
              ? !prevQ ||
                cloudQuotexUser.wins + cloudQuotexUser.losses >= prevQ.wins + prevQ.losses
              : shouldAcceptRealtimeProfileSnapshot({
                  incoming: cloudQuotexUser,
                  prevDoc: prevQ,
                  hasPendingCloudOpen: false,
                  hasPendingCloudSettlement: false,
                  isSettling: false,
                  lastLocalMutationAtMs: Math.max(
                    lastLocalLiveSettleAtRef.current,
                    lastLocalLiveOpenAtRef.current
                  ),
                  lastConfirmedCloudUpdatedAtMs: lastConfirmedCloudUpdatedAtMsRef.current,
                  isLoggedOut: hasExplicitlyLoggedOutRef.current,
                  hasCurrentUser: Boolean(currentUserRef.current),
                });
          if (hydrateProfileAccepted) {
            if (Array.isArray(cloudQuotexUser.committedOpenTradeIds)) {
              for (const cid of cloudQuotexUser.committedOpenTradeIds) {
                cloudCommittedOpenIdsRef.current.add(cid);
              }
            }
            lastConfirmedCloudUpdatedAtMsRef.current = Math.max(
              lastConfirmedCloudUpdatedAtMsRef.current,
              cloudQuotexUser.updatedAtMs ?? 0
            );
            quotexUserRef.current = cloudQuotexUser;
            setQuotexUser(cloudQuotexUser);
          }
        } else if (!cloudQuotexUser && !hasInFlightLiveMutationsAtHydrate) {
          lastConfirmedCloudUpdatedAtMsRef.current = 0;
        }

        if (cloudAccount && hydrateProfileAccepted) {
          quotexHydratedUidRef.current = profile.id;
          const cloudLedgerAt = Math.max(1, cloudAccount.ledgerUpdatedAt ?? 0);
          const preferredMode = readPreferredAccountMode(profile.id);
          const hintMode = seedHint?.accountMode;
          const hasActiveLocalLiveTrades =
            accountRef.current.accountMode === 'LIVE' &&
            accountRef.current.activeTrades.some(
              (t) =>
                !failedOpenTradeIdsRef.current.has(t.id) &&
                !settledTradeIdsRef.current.has(t.id) &&
                t.expiresAt > Date.now() + clockOffsetMsRef.current - 5_000
            );
          const effectiveAccountMode: AccountMode =
            (hasInFlightLiveMutationsAtHydrate || hasActiveLocalLiveTrades) &&
            accountRef.current.accountMode === 'LIVE'
              ? 'LIVE'
              : cloudAccount.activeMode === 'LIVE'
                ? 'LIVE'
                : (hintMode === 'LIVE' || preferredMode === 'LIVE') && cloudLedgerAt <= 1
                  ? 'LIVE'
                  : cloudAccount.activeMode;
          quotexAccountModeRef.current = effectiveAccountMode;
          writePreferredAccountMode(profile.id, effectiveAccountMode);
          accountStateOwnerRef.current = profile.id;
          if (!hasInFlightLiveMutationsAtHydrate) {
            lastLocalLiveOpenAtRef.current = 0;
            lastLocalLiveSettleAtRef.current = 0;
          }
          const pendingLive = decodePendingTradesJson(cloudAccount.pendingLiveTradesJson).map((t) => {
            deductedLiveTradeIdsRef.current.add(t.id);
            return { ...t, stakeDeducted: true };
          });
          const cloudClosed = cloudSubs?.hadTradesError
            ? latestLiveClosedTradesRef.current
            : latestLiveClosedTradesRef.current.length > 0
              ? mergeClosedTradesById(
                  latestLiveClosedTradesRef.current,
                  cloudSubs?.liveClosedTrades ?? [],
                  500
                )
              : cloudSubs?.liveClosedTrades ?? [];
          const cloudClosedIds = new Set(cloudClosed.map((t) => t.id));
          for (const sid of settledTradeIdsRef.current) cloudClosedIds.add(sid);
          const nowHydrateGuardMs = Date.now() + clockOffsetMsRef.current;
          const hydrateProtectedIds = new Set<string>(pendingOpenSnapAtHydrate);
          for (const id of uncloudedOpenTradeIdsRef.current) hydrateProtectedIds.add(id);
          for (const id of inFlightOpenPromisesRef.current.keys()) hydrateProtectedIds.add(id);
          for (const id of pendingOptimisticTradesRef.current.keys()) hydrateProtectedIds.add(id);
          for (const id of deductedLiveTradeIdsRef.current) {
            if (!cloudClosedIds.has(id) && !failedOpenTradeIdsRef.current.has(id)) {
              const existing = accountRef.current.activeTrades.find((t) => t.id === id);
              if (existing && existing.expiresAt > nowHydrateGuardMs - 5_000) {
                hydrateProtectedIds.add(id);
              }
            }
          }
          const mergedHydrateResult = mergeActiveTradesMonotonic({
            incoming: pendingLive,
            existing:
              accountRef.current.accountMode === 'LIVE' ? accountRef.current.activeTrades : [],
            closedIds: cloudClosedIds,
            failedIds: failedOpenTradeIdsRef.current,
            protectedIds: hydrateProtectedIds,
            nowMs: nowHydrateGuardMs,
            expiryGraceMs: 5_000,
          });
          const nextLiveActive = mergedHydrateResult.activeTrades;
          const mergedHydrateCommittedIds = new Set<string>(cloudCommittedOpenIdsRef.current);
          if (Array.isArray(cloudQuotexUser?.committedOpenTradeIds)) {
            for (const cid of cloudQuotexUser.committedOpenTradeIds) {
              mergedHydrateCommittedIds.add(cid);
            }
          }
          const cloudAvailableLive =
            hasInFlightLiveMutationsAtHydrate || mergedHydrateResult.retainedMissingCount > 0
              ? accountRef.current.liveBalance
              : computeAvailableLiveBalance(
                  cloudAccount.liveBalance,
                  nextLiveActive,
                  pendingOpenSnapAtHydrate,
                  mergedHydrateCommittedIds
                );

          if (
            (!hadSessionDemoLedger ||
              (demoLedgerRef.current.activeTrades.length === 0 &&
                demoLedgerRef.current.closedTrades.length === 0 &&
                demoLedgerRef.current.transactions.length === 0)) &&
            typeof cloudAccount.demoBalance === 'number' &&
            Number.isFinite(cloudAccount.demoBalance)
          ) {
            syncDemoLedger(
              {
                ...demoLedgerRef.current,
                demoBalance: cloudAccount.demoBalance,
              },
              profile.id
            );
          }

          ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current, cloudLedgerAt);
          lastSavedCloudLedgerAtRef.current = Math.max(
            lastSavedCloudLedgerAtRef.current,
            cloudLedgerAt
          );
          ensuredCloudAccountUidRef.current = profile.id;

          setAccount((prev) => {
            const isLive = effectiveAccountMode === 'LIVE';
            const commitGuardNow = Date.now() + clockOffsetMsRef.current;
            const commitProtectedIds = new Set<string>(pendingCloudOpenIdsRef.current);
            for (const id of uncloudedOpenTradeIdsRef.current) commitProtectedIds.add(id);
            for (const id of inFlightOpenPromisesRef.current.keys()) commitProtectedIds.add(id);
            for (const id of pendingOptimisticTradesRef.current.keys()) commitProtectedIds.add(id);
            const commitMergeResult =
              isLive && prev.accountMode === 'LIVE'
                ? mergeActiveTradesMonotonic({
                    incoming: nextLiveActive,
                    existing: prev.activeTrades,
                    closedIds: cloudClosedIds,
                    failedIds: failedOpenTradeIdsRef.current,
                    protectedIds: commitProtectedIds,
                    nowMs: commitGuardNow,
                    expiryGraceMs: 5_000,
                  })
                : { activeTrades: nextLiveActive, retainedMissingCount: 0 };
            const finalLiveActive = commitMergeResult.activeTrades;
            const keepOptimisticBalance =
              hasInFlightLiveMutationsAtHydrate ||
              mergedHydrateResult.retainedMissingCount > 0 ||
              commitMergeResult.retainedMissingCount > 0;
            const effectiveLiveBalance = keepOptimisticBalance
              ? prev.liveBalance
              : cloudAvailableLive;
            const nextActive = isLive ? finalLiveActive : demoLedgerRef.current.activeTrades;
            const nextClosed = isLive ? cloudClosed : demoLedgerRef.current.closedTrades;
            const nextTransactions = isLive
              ? mergeWalletTransactionsById(
                  cloudSubs?.transactions ?? [],
                  prev.transactions,
                  250,
                  120
                )
              : demoLedgerRef.current.transactions;
            const nextDemoBalance = demoLedgerRef.current.demoBalance;
            liveLedgerRef.current = {
              liveBalance: effectiveLiveBalance,
              activeTrades: finalLiveActive,
              closedTrades: cloudClosed,
              transactions: isLive ? nextTransactions : liveLedgerRef.current.transactions,
            };
            const liveActiveSig = finalLiveActive.map((t) => t.id).join(',');
            if (!keepOptimisticBalance) {
              lastCloudSyncSigsRef.current.liveState = `${effectiveAccountMode}:${effectiveLiveBalance}:${liveActiveSig}:${cloudClosed.length}`;
            }

            const updated: AccountState = {
              ...prev,
              accountMode: effectiveAccountMode,
              demoBalance: nextDemoBalance,
              liveBalance: effectiveLiveBalance,
              balance: isLive ? effectiveLiveBalance : nextDemoBalance,
              activeTrades: nextActive,
              closedTrades: nextClosed,
              transactions: nextTransactions,
              ledgerUpdatedAt: Math.max(prev.ledgerUpdatedAt ?? 0, cloudLedgerAt),
            };
            accountRef.current = updated;
            return updated;
          });
          liveBalanceLoadedRef.current = true;
          setLiveBalanceLoaded(true);
          supabaseDirectReadBlockedRef.current = false;
          return true;
        }
        if (isSupabaseConfigured && !cloudAccount) {
          supabaseDirectReadBlockedRef.current = true;
          return false;
        }
        liveBalanceLoadedRef.current = true;
        setLiveBalanceLoaded(true);
        return true;
      } finally {
        hasHydratedUserAccountRef.current = true;
      }
    },
    [applySettingsWithTimestamp, readPreferredAccountMode, switchDemoLedgerOwner, syncDemoLedger, writePreferredAccountMode]
  );

  const lastVisibilitySyncRef = useRef<number>(0);

  const bootstrapSessionAndMarket = useCallback(async () => {
    const bootstrapEpoch = authRequestEpochRef.current;
    const isBootstrapAborted = () =>
      hasExplicitlyLoggedOutRef.current ||
      readExplicitLogoutFlag() ||
      authRequestEpochRef.current !== bootstrapEpoch;
    const delays = [0, 400, 900];
    try {
      const runtimeConfigPromise = hydrateSupabaseConfigFromRuntime(
        resolveApiUrl('/api/config/supabase')
      ).catch(() => getSupabaseConfig());
      const earlyTickersPromise =
        !staticHostDetectedRef.current || hasExternalApiBase()
          ? fetchWithTimeout(resolveApiUrl('/api/market/tickers'), {}, 6000)
              .then((res) =>
                parseApiResponse<{
                  tickers?: Record<AssetSymbol, { price: number; change24h: number }>;
                  otcControls?: OtcControlMap;
                  leaderboardSettings?: AdminLeaderboardSettings;
                  settingsUpdatedAt?: number;
                  serverTime?: number;
                }>(res, 'Failed to fetch market prices.')
              )
              .then((parsed) => {
                if (parsed.ok && parsed.data?.tickers) {
                  quotesRef.current = { ...quotesRef.current, ...parsed.data.tickers };
                  setQuotes((prev) => ({ ...prev, ...parsed.data!.tickers }));
                  if (parsed.data.otcControls || parsed.data.leaderboardSettings) {
                    applySettingsWithTimestamp({
                      otcControls: parsed.data.otcControls,
                      leaderboardSettings: parsed.data.leaderboardSettings,
                      settingsUpdatedAt: parsed.data.settingsUpdatedAt,
                    });
                  }
                  if (
                    typeof parsed.data.serverTime === 'number' &&
                    Number.isFinite(parsed.data.serverTime)
                  ) {
                    applyClockOffset(parsed.data.serverTime);
                  }
                }
              })
              .catch(() => undefined)
          : Promise.resolve();

      const authMeInitialPromise =
        !isBootstrapAborted()
          ? withBootTimeout<Response | null>(apiFetch('/api/auth/me').catch(() => null), 8000, null)
          : Promise.resolve(null);

      // Never block auth/balance hydration on market tickers; tickers stream in asynchronously.
      void earlyTickersPromise;
      await withBootTimeout(runtimeConfigPromise, 1200, getSupabaseConfig());
      if (isBootstrapAborted()) {
        if (authRequestEpochRef.current !== bootstrapEpoch) {
          return;
        }
        firebaseIdTokenRef.current = null;
        firebaseUidRef.current = null;
        authTokenRef.current = null;
        currentUserRef.current = null;
        persistActiveSession(null, null);
        if (getSupabaseConfig().configured && !isSupabaseAnonBlocked()) {
          const dayKey = getUtcDayKey(Date.now() + clockOffsetMsRef.current);
          void Promise.all([
            loadDailyLeaderboardFromSupabaseSafe(dayKey)
              .then((cloudBoardRes) => {
                if (cloudBoardRes.ok && authRequestEpochRef.current === bootstrapEpoch) {
                  commitDailyLeaderboardEntries(cloudBoardRes.entries);
                }
              })
              .catch(() => undefined),
            hydratePublicSupabaseFallback(),
          ]);
        }
        return;
      }

      const initialFbUser = auth.currentUser;
      if (initialFbUser && initialFbUser.emailVerified) {
        const initialToken = await initialFbUser.getIdToken().catch(() => null);
        if (isBootstrapAborted()) {
          return;
        }
        if (initialToken) {
          firebaseIdTokenRef.current = initialToken;
          firebaseUidRef.current = initialFbUser.uid;
        }
      }
      for (let attempt = 0; attempt < delays.length; attempt += 1) {
        if (delays[attempt] > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, delays[attempt]));
        }
        if (isBootstrapAborted()) {
          return;
        }
        try {
          const authRes =
            attempt === 0
              ? await authMeInitialPromise
              : await withBootTimeout<Response | null>(
                  apiFetch('/api/auth/me').catch(() => null),
                  8000,
                  null
                );
          if (isBootstrapAborted()) {
            return;
          }
          if (!authRes) {
            if (attempt < delays.length - 1) continue;
            // On transient timeout/offline refresh, preserve active logged-in session and hydrate from Supabase
            if (currentUserRef.current && getSupabaseConfig().configured) {
              void hydrateUserFromSupabase(currentUserRef.current).catch(() => undefined);
            }
            return;
          }
          if (authRes.status >= 500 && attempt < delays.length - 1) {
            continue;
          }
          if (authRes.status >= 500) {
            if (currentUserRef.current && getSupabaseConfig().configured) {
              void hydrateUserFromSupabase(currentUserRef.current).catch(() => undefined);
            }
            return;
          }
          const authParsed = await parseApiResponse<{
            authenticated: boolean;
            token?: string;
            user: UserProfile | null;
            state: AccountState;
            otpSettings?: OtpSecuritySettings;
          }>(authRes, 'Unable to verify session.');
          if (isBootstrapAborted()) {
            return;
          }
          if (authParsed.ok && authParsed.data) {
            const authData = authParsed.data;
            if (authData.otpSettings) {
              setOtpSettings(authData.otpSettings);
            }
            if (authData.authenticated && authData.token) {
              authTokenRef.current = authData.token;
            }
            if (authData.authenticated && authData.user) {
              if (isBootstrapAborted()) {
                return;
              }
              const hasConfirmedServerBalance = Boolean(
                authData.state &&
                  ((typeof authData.state.liveBalance === 'number' &&
                    Number.isFinite(authData.state.liveBalance) &&
                    authData.state.liveBalance > 0) ||
                    (typeof authData.state.ledgerUpdatedAt === 'number' &&
                      authData.state.ledgerUpdatedAt > 0) ||
                    !getSupabaseConfig().configured)
              );
              const shouldShowHydrationLoader =
                !hasHydratedUserAccountRef.current &&
                !currentUserRef.current &&
                !hasConfirmedServerBalance;
              currentUserRef.current = authData.user;
              persistActiveSession(authData.token ?? authTokenRef.current, authData.user);
              // Apply server-confirmed balance immediately so mobile users never see fake $0.00.
              applyInitialAccountHint(authData.user, authData.state);
              if (hasConfirmedServerBalance) {
                liveBalanceLoadedRef.current = true;
                setLiveBalanceLoaded(true);
              }
              if (shouldShowHydrationLoader) {
                setIsHydratingAccount(true);
              }
              setUser(authData.user);
              setAuthChecked(true);
              try {
                let hydrationFailed = false;
                const shouldBypassBrowserCloud =
                  isSupabaseAnonBlocked() || supabaseDirectReadBlockedRef.current;
                if (getSupabaseConfig().configured && !shouldBypassBrowserCloud && hasConfirmedServerBalance) {
                  // Already displaying real server-confirmed balance — reconcile direct Supabase in background!
                  applyServerMetadataOnly(authData.state);
                  void hydrateUserFromSupabase(authData.user, {
                    liveBalance: authData.state?.liveBalance,
                    demoBalance: authData.state?.demoBalance,
                    accountMode: authData.state?.accountMode,
                    closedTradesCount: authData.state?.closedTrades?.length,
                  })
                    .then((ok) => {
                      if (!ok && authRequestEpochRef.current === bootstrapEpoch && authData.state) {
                        supabaseDirectReadBlockedRef.current = true;
                        applyAccountState(authData.state, { authoritativeMutation: true });
                      }
                      if (authRequestEpochRef.current === bootstrapEpoch) {
                        liveBalanceLoadedRef.current = true;
                        setLiveBalanceLoaded(true);
                      }
                    })
                    .catch(() => undefined);
                } else {
                  const hydratedFromBrowserCloud = shouldBypassBrowserCloud
                    ? false
                    : await withBootTimeout(
                        hydrateUserFromSupabase(authData.user, {
                          liveBalance: authData.state?.liveBalance,
                          demoBalance: authData.state?.demoBalance,
                          accountMode: authData.state?.accountMode,
                          closedTradesCount: authData.state?.closedTrades?.length,
                        }).catch(() => {
                          hydrationFailed = true;
                          return false;
                        }),
                        3500,
                        false
                      );
                  if (isBootstrapAborted()) {
                    return;
                  }
                  if (getSupabaseConfig().configured) {
                    if (!hydratedFromBrowserCloud && authData.state) {
                      supabaseDirectReadBlockedRef.current = true;
                      applyAccountState(authData.state, { authoritativeMutation: true });
                    } else if (hydrationFailed && !quotexUserRef.current && authData.state) {
                      applyAccountState(authData.state, { authoritativeMutation: true });
                      showToast('error', 'Could not reach Supabase balance. Showing server-confirmed balance.');
                    } else {
                      applyServerMetadataOnly(authData.state);
                      if (hydrationFailed) {
                        showToast('error', 'Could not refresh balance from database. Showing last confirmed state.');
                      }
                    }
                  } else {
                    applyAccountState(authData.state);
                  }
                  liveBalanceLoadedRef.current = true;
                  setLiveBalanceLoaded(true);
                }
              } finally {
                if (shouldShowHydrationLoader) {
                  setIsHydratingAccount(false);
                }
              }
            } else {
              await waitForFirebaseAuthReady();
              if (isBootstrapAborted()) {
                return;
              }
              const fbUser = auth.currentUser;
              let restoredViaGoogle = false;
              if (
                fbUser &&
                fbUser.email &&
                fbUser.emailVerified &&
                !silentGoogleReauthBusyRef.current &&
                !isBootstrapAborted()
              ) {
                silentGoogleReauthBusyRef.current = true;
                try {
                  const idToken = await fbUser.getIdToken();
                  if (isBootstrapAborted()) {
                    return;
                  }
                  firebaseIdTokenRef.current = idToken;
                  firebaseUidRef.current = fbUser.uid;
                  const googleRes = await apiFetch('/api/auth/google', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ idToken, rememberMe: true }),
                  });
                  if (isBootstrapAborted()) {
                    return;
                  }
                  const googleParsed = await parseApiResponse<{
                    token?: string;
                    user?: UserProfile;
                    state?: AccountState;
                  }>(googleRes, 'Session restore failed.');
                  if (isBootstrapAborted()) {
                    return;
                  }
                  if (googleParsed.ok && googleParsed.data?.user && googleParsed.data.token) {
                    authTokenRef.current = googleParsed.data.token;
                    persistActiveSession(googleParsed.data.token, googleParsed.data.user);
                    const shouldShowHydrationLoader =
                      !hasHydratedUserAccountRef.current && !currentUserRef.current;
                    currentUserRef.current = googleParsed.data.user;
                    if (!getSupabaseConfig().configured) {
                      applyInitialAccountHint(googleParsed.data.user, googleParsed.data.state);
                    }
                    if (shouldShowHydrationLoader) {
                      setIsHydratingAccount(true);
                    }
                    setUser(googleParsed.data.user);
                    try {
                      const hydratedFromBrowserCloud = await hydrateUserFromSupabase(googleParsed.data.user, {
                        liveBalance: googleParsed.data.state?.liveBalance,
                        demoBalance: googleParsed.data.state?.demoBalance,
                        accountMode: googleParsed.data.state?.accountMode,
                        closedTradesCount: googleParsed.data.state?.closedTrades?.length,
                      });
                      if (isBootstrapAborted()) {
                        return;
                      }
                      if (googleParsed.data.state) {
                        if (getSupabaseConfig().configured && hydratedFromBrowserCloud) {
                          applyServerMetadataOnly(googleParsed.data.state);
                        } else {
                          applyAccountState(googleParsed.data.state, { authoritativeMutation: true });
                        }
                      }
                      restoredViaGoogle = true;
                    } finally {
                      if (shouldShowHydrationLoader) {
                        setIsHydratingAccount(false);
                      }
                    }
                  }
                } catch {
                  // Fall back cleanly if silent re-auth fails
                } finally {
                  silentGoogleReauthBusyRef.current = false;
                }
              }

              if (isBootstrapAborted()) {
                return;
              }

              if (!restoredViaGoogle) {
                // Only clear persisted session if server explicitly responded HTTP 200 unauthenticated
                authTokenRef.current = null;
                persistActiveSession(null, null);
                currentUserRef.current = authData.user;
                setUser(authData.user);
                if (getSupabaseConfig().configured) {
                  const dayKey = getUtcDayKey(Date.now() + clockOffsetMsRef.current);
                  void Promise.all([
                    loadDailyLeaderboardFromSupabaseSafe(dayKey)
                      .then((cloudBoardRes) => {
                        if (cloudBoardRes.ok && authRequestEpochRef.current === bootstrapEpoch) {
                          commitDailyLeaderboardEntries(cloudBoardRes.entries);
                        }
                      })
                      .catch(() => undefined),
                    hydratePublicSupabaseFallback(),
                  ]);
                  applyServerMetadataOnly(authData.state);
                } else {
                  const stateRes = await withBootTimeout<Response | null>(
                    apiFetch('/api/state').catch(() => null),
                    2500,
                    null
                  );
                  if (authRequestEpochRef.current !== bootstrapEpoch) {
                    return;
                  }
                  if (stateRes) {
                    const stateParsed = await parseApiResponse<AccountState>(
                      stateRes,
                      'Unable to load account state.'
                    );
                    if (authRequestEpochRef.current !== bootstrapEpoch) {
                      return;
                    }
                    if (stateParsed.ok && stateParsed.data) {
                      applyAccountState(stateParsed.data);
                    } else {
                      applyAccountState(authData.state);
                    }
                  } else {
                    applyAccountState(authData.state);
                  }
                }
              }
            }
            if (!isBootstrapAborted()) {
              void refreshWalletRequests();
            }
          } else if (authParsed.isBackendUnavailable) {
            if (!hasExternalApiBase()) {
              staticHostDetectedRef.current = true;
            }
            await waitForFirebaseAuthReady();
            if (isBootstrapAborted()) {
              return;
            }
            const fbUser = auth.currentUser;
            if (fbUser && fbUser.email && fbUser.emailVerified) {
              const fallbackProfile: UserProfile = {
                id: fbUser.uid,
                fullName: fbUser.displayName?.trim() || fbUser.email.split('@')[0] || 'Google Trader',
                email: fbUser.email,
                country: 'Global',
                phone: fbUser.phoneNumber ?? '',
                dateOfBirth: '',
                createdAt: Date.now(),
                kycStatus: 'UNVERIFIED',
                kycSubmission: null,
              };
              const sameWalletOwner = walletRequestsOwnerRef.current === fallbackProfile.id;
              accountStateOwnerRef.current = fallbackProfile.id;
              walletRequestsOwnerRef.current = fallbackProfile.id;
              if (!sameWalletOwner) {
                setRecentDeposits([]);
                setRecentWithdrawals([]);
              }
              currentUserRef.current = fallbackProfile;
              persistActiveSession(authTokenRef.current, fallbackProfile);
              setUser(fallbackProfile);
              await hydrateUserFromSupabase(fallbackProfile);
              if (isBootstrapAborted()) {
                return;
              }
            } else if (getSupabaseConfig().configured) {
              const dayKey = getUtcDayKey(Date.now() + clockOffsetMsRef.current);
              const cloudBoardRes = await loadDailyLeaderboardFromSupabaseSafe(dayKey).catch(() => ({
                ok: false,
                entries: [] as CloudRestoredLeaderboardDailyEntry[],
              }));
              if (authRequestEpochRef.current !== bootstrapEpoch) {
                return;
              }
              if (cloudBoardRes.ok) {
                commitDailyLeaderboardEntries(cloudBoardRes.entries);
              }
            }
            await hydratePublicSupabaseFallback();
            return;
          }
          void apiFetch('/api/notifications')
            .then((notifRes) =>
              parseApiResponse<{
                notifications?: AdminBroadcastNotification[];
              }>(notifRes, 'Failed to load notifications.')
            )
            .then((notifParsed) => {
              if (notifParsed.ok && notifParsed.data && Array.isArray(notifParsed.data.notifications)) {
                const incoming = notifParsed.data.notifications;
                setNotifications((prev) =>
                  mergeNotificationsStable(prev, incoming, deletedNotificationIdsRef.current)
                );
              }
            })
            .catch(() => undefined);
          return;
        } catch {
          if (attempt === delays.length - 1) {
            return;
          }
        }
      }
    } finally {
      setAuthChecked(true);
    }
  }, [
    apiFetch,
    applyAccountState,
    applyInitialAccountHint,
    applyServerMetadataOnly,
    applySettingsWithTimestamp,
    hydratePublicSupabaseFallback,
    hydrateUserFromSupabase,
    refreshWalletRequests,
  ]);

  const refreshAccountState = useCallback(async () => {
    try {
      if (getSupabaseConfig().configured && currentUserRef.current) {
        const [, stateRes] = await Promise.all([
          refreshLiveStateFromSupabase({ profile: currentUserRef.current, forceRefreshLeaderboard: true }),
          apiFetch('/api/state').catch(() => null),
        ]);
        if (stateRes) {
          const parsed = await parseApiResponse<AccountState>(stateRes, 'Failed to refresh state.');
          if (parsed.ok && parsed.data) {
            if (supabaseDirectReadBlockedRef.current || !quotexUserRef.current) {
              applyAccountState(parsed.data);
            } else {
              applyServerMetadataOnly(parsed.data);
            }
          }
        }
        return;
      }
      const stateRes = await apiFetch('/api/state');
      const parsed = await parseApiResponse<AccountState>(stateRes, 'Failed to refresh state.');
      if (parsed.ok && parsed.data) {
        applyAccountState(parsed.data);
      }
    } catch {
      // Ignore transient refresh errors
    }
  }, [apiFetch, applyAccountState, applyServerMetadataOnly, refreshLiveStateFromSupabase]);

  const refreshLeaderboardState = useCallback(
    async (options: { allowCloudFallback?: boolean } = {}) => {
      const allowCloudFallback = options.allowCloudFallback !== false;
      const localAdjustedNowMs = Date.now() + clockOffsetMs;
      const localDayKey = getUtcDayKey(localAdjustedNowMs);
      const liveTradesSnapshot =
        account.accountMode === 'LIVE'
          ? mergeLiveClosedTradesList(latestLiveClosedTradesRef.current, account.closedTrades)
          : latestLiveClosedTradesRef.current;

      const supabaseReady = getSupabaseConfig().configured;

      if (supabaseReady) {
        try {
          const [cloudBoardRes, serverRes] = await Promise.all([
            loadDailyLeaderboardFromSupabaseSafe(localDayKey),
            apiFetch('/api/leaderboard?fresh=1').catch(() => null),
          ]);
          let resolvedNow = localAdjustedNowMs;
          let serverLeaderboard: AccountState['leaderboard'] = [];
          let activeLbSettings = leaderboardSettingsRef.current;
          if (serverRes) {
            const serverParsed = await parseApiResponse<{
              leaderboard?: AccountState['leaderboard'];
              leaderboardSettings?: AdminLeaderboardSettings;
              settingsUpdatedAt?: number;
              resetAtMs?: number;
              serverTime?: number;
            }>(serverRes, 'Failed to sync leaderboard clock.').catch(() => null);
            if (serverParsed?.ok && serverParsed.data) {
              if (serverParsed.data.leaderboardSettings) {
                applySettingsWithTimestamp({
                  leaderboardSettings: serverParsed.data.leaderboardSettings,
                  settingsUpdatedAt: serverParsed.data.settingsUpdatedAt,
                });
                activeLbSettings = serverParsed.data.leaderboardSettings;
              }
              if (
                typeof serverParsed.data.serverTime === 'number' &&
                Number.isFinite(serverParsed.data.serverTime)
              ) {
                applyClockOffset(serverParsed.data.serverTime);
                resolvedNow = serverParsed.data.serverTime;
              }
              if (Array.isArray(serverParsed.data.leaderboard)) {
                serverLeaderboard = serverParsed.data.leaderboard;
              }
            }
          }
          const cloudEntries = cloudBoardRes.ok ? cloudBoardRes.entries : [];
          if (cloudBoardRes.ok) {
            commitDailyLeaderboardEntries(cloudEntries);
          }
          const ownedIds = [
            user?.id ?? '',
            quotexUserRef.current?.uid ?? '',
            firebaseUidRef.current ?? '',
          ].filter(Boolean);
          const ownedUidSet = new Set(ownedIds);
          const activeCustomKeys = new Set<string>(
            activeLbSettings.enabled
              ? activeLbSettings.customEntries.map(
                  (c) =>
                    `${c.traderName.trim().toLowerCase()}::${normalizeLeaderboardCountryCode(c.country)}`
                )
              : []
          );
          const mergedCloudEntries = [...cloudEntries];
          const seenCloudUids = new Set(
            cloudEntries
              .map((c) => c.uid?.trim() || '')
              .filter((id) => Boolean(id) && !isSyntheticLeaderboardUid(id))
          );
          const seenCloudNames = new Set(
            cloudEntries.map(
              (c) =>
                `${c.displayName.trim().toLowerCase()}::${normalizeLeaderboardCountryCode(c.country)}`
            )
          );
          for (const se of serverLeaderboard) {
            if (se.isCurrentUser || se.tradesCount <= 0) continue;
            const seUid = se.uid?.trim() || '';
            const isSyntheticUid = isSyntheticLeaderboardUid(seUid);
            if (!isSyntheticUid && ownedUidSet.has(seUid)) continue;
            const nameKey = `${se.traderName.trim().toLowerCase()}::${normalizeLeaderboardCountryCode(se.country)}`;
            // Custom admin entries are already injected from activeLbSettings — never synthesize fake UIDs for them
            if (isSyntheticUid && activeCustomKeys.has(nameKey)) continue;
            if ((!isSyntheticUid && seenCloudUids.has(seUid)) || seenCloudNames.has(nameKey)) continue;
            if (!isSyntheticUid) seenCloudUids.add(seUid);
            seenCloudNames.add(nameKey);
            const approxWins = Math.round((Math.max(0, Math.min(100, se.winRate)) / 100) * se.tradesCount);
            mergedCloudEntries.push({
              uid: isSyntheticUid ? '' : seUid,
              dayKey: localDayKey,
              displayName: se.traderName,
              country: se.country || 'BD',
              netProfitUsd: se.netProfit,
              tradesCount: se.tradesCount,
              winCount: approxWins,
              turnoverUsd: 0,
            });
          }
          if (!cloudBoardRes.ok && serverLeaderboard.length === 0) {
            return;
          }
          const participants =
            user && (account.accountMode === 'LIVE' || liveTradesSnapshot.length > 0)
              ? [
                  {
                    id: user.id,
                    cloudUid: quotexUserRef.current?.uid ?? firebaseUidRef.current ?? user.id,
                    aliasUids: ownedIds,
                    traderName: user.fullName,
                    country: user.country,
                    liveClosedTrades: liveTradesSnapshot,
                    isCurrentUser: true,
                  },
                ]
              : [];
          const built = buildLiveDailyLeaderboard(
            participants,
            resolvedNow,
            mergedCloudEntries,
            activeLbSettings
          );
          setAccount((prev) => ({
            ...prev,
            leaderboard: built.entries,
            leaderboardResetAt: built.resetAtMs,
            serverTime: resolvedNow,
          }));
          return;
        } catch {
          // Fall through to Express fallback below if Supabase query fails
        }
      }

      try {
        const res = await apiFetch('/api/leaderboard?fresh=1');
        const parsed = await parseApiResponse<{
          leaderboard?: AccountState['leaderboard'];
          leaderboardSettings?: AdminLeaderboardSettings;
          settingsUpdatedAt?: number;
          resetAtMs?: number;
          dayKey?: string;
          serverTime?: number;
        }>(res, 'Failed to load leaderboard.');
        if (parsed.ok && parsed.data && Array.isArray(parsed.data.leaderboard)) {
          if (parsed.data.leaderboardSettings) {
            applySettingsWithTimestamp({
              leaderboardSettings: parsed.data.leaderboardSettings,
              settingsUpdatedAt: parsed.data.settingsUpdatedAt,
            });
          }
          if (typeof parsed.data.serverTime === 'number' && Number.isFinite(parsed.data.serverTime)) {
            applyClockOffset(parsed.data.serverTime);
          }
          const resolvedNow = parsed.data.serverTime ?? localAdjustedNowMs;
          const resolvedDayKey = parsed.data.dayKey ?? getUtcDayKey(resolvedNow);
          const bounds = getLeaderboardWindowBounds(resolvedNow);
          const activeLbSettings =
            parsed.data.leaderboardSettings ?? leaderboardSettingsRef.current;
          if (resolvedDayKey === getUtcDayKey(resolvedNow)) {
            const reconciled =
              user && (account.accountMode === 'LIVE' || liveTradesSnapshot.length > 0)
                ? reconcileCurrentUserLeaderboardEntries({
                    entries: parsed.data.leaderboard,
                    userId: user.id,
                    currentUserIds: [
                      user.id,
                      quotexUserRef.current?.uid ?? '',
                      firebaseUidRef.current ?? '',
                    ].filter(Boolean),
                    traderName: user.fullName,
                    currentUserAliases: [
                      user.fullName,
                      quotexUserRef.current?.displayName ?? '',
                      firebaseActiveUserRef.current?.displayName ?? '',
                    ],
                    country: user.country,
                    avatarUrl: user.avatarUrl ?? null,
                    liveClosedTrades: liveTradesSnapshot,
                    nowMs: resolvedNow,
                    adminLeaderboardSettings: activeLbSettings,
                  })
                : parsed.data.leaderboard;
            setAccount((prev) => ({
              ...prev,
              leaderboard: reconciled,
              leaderboardResetAt: parsed.data!.resetAtMs ?? bounds.nextResetAtMs,
              serverTime: resolvedNow,
            }));
            return;
          }
        }
      } catch {
        // Fall back to direct Supabase daily leaderboard query below
      }

      if (!allowCloudFallback) {
        return;
      }

      try {
        const cloudBoardRes = await loadDailyLeaderboardFromSupabaseSafe(localDayKey);
        if (!cloudBoardRes.ok) return;
        const cloudEntries = cloudBoardRes.entries;
        commitDailyLeaderboardEntries(cloudEntries);
        const ownedFallbackIds = user
          ? [
              user.id,
              quotexUserRef.current?.uid ?? '',
              firebaseUidRef.current ?? '',
            ].filter(Boolean)
          : [];
        const participants =
          user && (account.accountMode === 'LIVE' || liveTradesSnapshot.length > 0)
            ? [
                {
                  id: user.id,
                  cloudUid: quotexUserRef.current?.uid ?? firebaseUidRef.current ?? user.id,
                  aliasUids: ownedFallbackIds,
                  traderName: user.fullName,
                  country: user.country,
                  liveClosedTrades: liveTradesSnapshot,
                  isCurrentUser: true,
                },
              ]
            : [];
        const built = buildLiveDailyLeaderboard(
          participants,
          localAdjustedNowMs,
          cloudEntries,
          leaderboardSettingsRef.current
        );
        setAccount((prev) => ({
          ...prev,
          leaderboard: built.entries,
          leaderboardResetAt: built.resetAtMs,
          serverTime: localAdjustedNowMs,
        }));
      } catch {
        // Ignore transient Cloud leaderboard fallback errors
      }
    },
    [
      account.accountMode,
      account.closedTrades,
      apiFetch,
      applySettingsWithTimestamp,
      clockOffsetMs,
      mergeLiveClosedTradesList,
      user,
    ]
  );

  useEffect(() => {
    const unsub = onIdTokenChanged(auth, (fbUser) => {
      if (
        !fbUser ||
        fbUser.isAnonymous ||
        hasExplicitlyLoggedOutRef.current ||
        readExplicitLogoutFlag()
      ) {
        firebaseIdTokenRef.current = null;
        firebaseUidRef.current = null;
        setFirebaseIdToken(null);
        setFirebaseActiveUser(null);
        return;
      }

      const activeDisplayName =
        fbUser.displayName?.trim() ||
        fbUser.email?.split('@')[0] ||
        'Trader';

      firebaseUidRef.current = fbUser.uid;
      setFirebaseActiveUser({
        uid: fbUser.uid,
        email: fbUser.email ?? null,
        displayName: activeDisplayName,
        isAnonymous: fbUser.isAnonymous,
        emailVerified: fbUser.emailVerified,
      });

      if (fbUser.emailVerified && fbUser.email) {
        void fbUser
          .getIdToken()
          .then((tok) => {
            if (
              auth.currentUser?.uid === fbUser.uid &&
              !hasExplicitlyLoggedOutRef.current &&
              !readExplicitLogoutFlag()
            ) {
              firebaseIdTokenRef.current = tok;
              setFirebaseIdToken(tok);
            }
          })
          .catch(() => undefined);
      } else {
        firebaseIdTokenRef.current = null;
        setFirebaseIdToken(null);
      }
    });
    return () => unsub();
  }, []);

  // Persist root-level Admin snapshot cleanly so lock/exit/reload never wipes operational data
  useEffect(() => {
    const hasMeaningfulData =
      adminStats !== null ||
      adminDeposits.length > 0 ||
      adminWithdrawals.length > 0 ||
      adminTraders.length > 0 ||
      notifications.length > 0 ||
      adminBonusCodes.length > 0 ||
      paymentMethods.length > 0 ||
      adminAffiliateData !== null ||
      adminEmailOutbox.length > 0;
    if (!hasMeaningfulData) return;

    savePersistedAdminSnapshot({
      stats: adminStats,
      deposits: adminDeposits,
      withdrawals: adminWithdrawals,
      traders: adminTraders,
      notifications,
      bonusCodes: adminBonusCodes,
      paymentMethods,
      otcControls,
      payouts,
      leaderboardSettings,
      affiliateData: adminAffiliateData,
      affiliateSettings: adminAffiliateSettings,
      emailStatus: adminEmailStatus,
      emailOutbox: adminEmailOutbox,
      otpSettings,
      activeTab: adminTab,
      updatedAt: Date.now(),
    });
  }, [
    adminAffiliateData,
    adminAffiliateSettings,
    adminBonusCodes,
    adminDeposits,
    adminEmailOutbox,
    adminEmailStatus,
    adminStats,
    adminTab,
    adminTraders,
    adminWithdrawals,
    leaderboardSettings,
    notifications,
    otcControls,
    otpSettings,
    paymentMethods,
    payouts,
  ]);

  // Watch live Supabase credential saves from Admin Panel (or runtime env hydration) and reconnect immediately
  useEffect(() => {
    return subscribeSupabaseConfigChange(() => {
      const nextVersion = getSupabaseConfigVersion();
      setSupabaseConfigVersion(nextVersion);
      if (getSupabaseConfig().configured && currentUserRef.current) {
        void refreshLiveStateFromSupabase({ profile: currentUserRef.current });
      }
    });
  }, [refreshLiveStateFromSupabase]);

  // Single shared public Supabase connection & Realtime subscriptions kept active at root App.tsx across all views
  useEffect(() => {
    let active = true;
    const probeConnection = () => {
      if (!getSupabaseConfig().configured) {
        if (active) setCloudDbConnected(false);
        return;
      }
      void testSupabaseConnection()
        .then((res) => {
          if (!active) return;
          setSupabaseStatus(res);
          if (res.connected || !res.configured) {
            setCloudDbConnected(res.connected);
          }
        })
        .catch(() => undefined);
    };
    probeConnection();

    let lastProbeAt = Date.now();
    const onRecoverConnection = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastProbeAt < 60_000) return;
      lastProbeAt = now;
      probeConnection();
    };
    window.addEventListener('online', onRecoverConnection);
    document.addEventListener('visibilitychange', onRecoverConnection);

    const unsubSettings = subscribePlatformSettingsFromSupabase((cloudSettings) => {
      if (!active) return;
      setCloudDbConnected(true);
      applySettingsWithTimestamp(cloudSettings);
    });

    const unsubMethods = subscribePaymentMethodsFromSupabase((methods) => {
      if (!active || methods.length === 0) return;
      setPaymentMethods((prev) => mergePaymentMethodListsMonotonic(prev, methods));
    });

    const unsubNotifications = subscribeNotificationsFromSupabase((cloudNotifs) => {
      if (!active) return;
      setNotifications((prev) =>
        mergeNotificationsStable(prev, cloudNotifs, deletedNotificationIdsRef.current)
      );
    });

    const unsubBonusCodes = subscribeBonusCodesFromSupabase((cloudCodes) => {
      if (!active) return;
      setAdminBonusCodes((prev) => {
        if (cloudCodes.length === 0 && prev.length > 0) return prev;
        const map = new Map<string, BonusPromoCode>();
        for (const c of prev) map.set(c.id, c);
        for (const c of cloudCodes) {
          const existing = map.get(c.id);
          if (!existing || c.updatedAt >= existing.updatedAt) {
            map.set(c.id, c);
          }
        }
        return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
      });
    });

    const unsubAffConfig = subscribeAffiliateProgramConfigFromSupabase((cfg) => {
      if (!active) return;
      setAdminAffiliateSettings(cfg);
      setAdminAffiliateData((prev) => (prev ? { ...prev, settings: cfg } : prev));
    });

    const unsubAdminAuth = subscribeFirebaseAdminAuth(({ user: fbAdminUser, isAdmin }) => {
      if (!active) return;
      setCloudUser(fbAdminUser);
      setIsCloudAdmin(isAdmin);
    });

    return () => {
      active = false;
      window.removeEventListener('online', onRecoverConnection);
      document.removeEventListener('visibilitychange', onRecoverConnection);
      unsubSettings();
      unsubMethods();
      unsubNotifications();
      unsubBonusCodes();
      unsubAffConfig();
      unsubAdminAuth();
    };
  }, [applySettingsWithTimestamp, supabaseConfigVersion]);

  // Single shared admin-gated Supabase Realtime listeners — NEVER unsubscribed on Admin lock/exit
  useEffect(() => {
    if (!effectiveIsCloudAdmin) return;
    let active = true;

    // Single consolidated admin Realtime channel for `profiles` (replaces 3 duplicate channels & 3x fetches)
    const unsubAdminProfiles = subscribeAdminProfilesBundleFromSupabase(
      ({ traders: cloudUsers, userAccounts: cloudAccounts, quotexUsers: qUsers }) => {
        if (!active) return;
        if (qUsers.length > 0) {
          let tradesDelta = 0;
          let turnoverDelta = 0;
          for (const qu of qUsers) {
            const key = qu.email ? canonicalizeEmail(qu.email) : qu.uid;
            if (!key) continue;
            const trades = qu.wins + qu.losses;
            const prev = lastQuotexCloudTotalsRef.current.get(key);
            if (prev) {
              if (trades > prev.trades) tradesDelta += trades - prev.trades;
              if (qu.totalTurnover > prev.turnover) turnoverDelta += qu.totalTurnover - prev.turnover;
            }
            lastQuotexCloudTotalsRef.current.set(key, {
              trades: Math.max(prev?.trades ?? 0, trades),
              turnover: Math.max(prev?.turnover ?? 0, qu.totalTurnover),
            });
          }
          if (tradesDelta > 0 || turnoverDelta > 0) {
            setAdminStats((prev) =>
              prev
                ? {
                    ...prev,
                    liveTradingVolume: roundUsd(prev.liveTradingVolume + turnoverDelta),
                    totalPlatformVolume: roundUsd(prev.totalPlatformVolume + turnoverDelta),
                    totalTradesCount: prev.totalTradesCount + tradesDelta,
                  }
                : prev
            );
          }
        }
        setAdminTraders((prev) => {
          let next = prev;
          if (cloudUsers.length > 0) {
            next = mergeTraderFromCloudEmail(
              next,
              cloudUsers.map((u) => ({
                id: u.id,
                email: u.email,
                fullName: u.fullName,
                country: u.country,
                phone: u.phone,
                dateOfBirth: u.dateOfBirth,
                deviceName: u.deviceName || '',
                ipAddress: u.ipAddress || '',
                createdAt: u.createdAt,
                kycStatus: u.kycStatus,
                kycSubmission: u.kycSubmission,
                demoBalance: u.demoBalance,
                liveBalance: u.liveBalance,
                activeMode: u.activeMode,
                liveTradesCount: u.liveTradesCount,
                totalTradesCount: u.liveTradesCount,
                ledgerUpdatedAt: u.ledgerUpdatedAt,
              }))
            );
          }
          if (cloudAccounts.length > 0) {
            next = mergeTraderFromCloudEmail(
              next,
              cloudAccounts.map((acc) => ({
                id: acc.uid,
                email: acc.email,
                fullName: acc.fullName,
                demoBalance: acc.demoBalance,
                liveBalance: acc.liveBalance,
                activeMode: acc.activeMode,
                liveTradesCount: acc.liveTradesCount,
                totalTradesCount: acc.liveTradesCount,
                ledgerUpdatedAt: acc.ledgerUpdatedAt,
              }))
            );
          }
          if (qUsers.length > 0) {
            next = mergeTraderFromCloudEmail(
              next,
              qUsers.map((qu) => ({
                id: qu.uid,
                email: qu.email,
                fullName: qu.displayName,
                country: qu.country,
                liveBalance: qu.balance,
                liveTradesCount: qu.wins + qu.losses,
                totalTradesCount: qu.wins + qu.losses,
                ledgerUpdatedAt: qu.updatedAtMs,
              }))
            );
          }
          return next;
        });
      }
    );

    const unsubWallets = subscribeWalletRequestsFromSupabase((items) => {
      if (!active || items.length === 0) return;
      const depItems: CryptoDepositRequest[] = [];
      const wdItems: CryptoWithdrawalRequest[] = [];
      for (const item of items) {
        if (item.requestKind === 'DEPOSIT') {
          depItems.push({
            id: item.id,
            userId: item.userId,
            userName: item.userName,
            userEmail: item.userEmail,
            methodId: item.methodId,
            network: item.network,
            walletAddress: item.addressOrWallet,
            amount: item.amount,
            ...(item.promoCode
              ? {
                  promoCode: item.promoCode,
                  bonusPercent: item.bonusPercent,
                  bonusAmount: item.bonusAmount,
                }
              : {}),
            txHash: item.txHash ?? '',
            status: item.status,
            createdAt: item.createdAt,
            reviewedAt: item.reviewedAt,
            reviewNote: item.reviewNote,
          });
        } else {
          wdItems.push({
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
        }
      }

      setAdminDeposits((prev) => {
        const map = new Map(prev.map((d) => [d.id, d]));
        for (const d of depItems) {
          const existing = map.get(d.id);
          if (!existing || (existing.status === 'PENDING' && d.status !== 'PENDING')) {
            map.set(d.id, d);
          }
        }
        return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
      });

      setAdminWithdrawals((prev) => {
        const map = new Map(prev.map((w) => [w.id, w]));
        for (const w of wdItems) {
          const existing = map.get(w.id);
          if (!existing || (existing.status === 'PENDING' && w.status !== 'PENDING')) {
            map.set(w.id, w);
          }
        }
        return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
      });
    });

    const unsubAffPartners = subscribeAdminAffiliatesFromSupabase((cloudPartners) => {
      if (!active || cloudPartners.length === 0) return;
      setAdminAffiliateData((prev) => {
        if (!prev) return prev;
        const map = new Map(prev.partners.map((p) => [p.id, p]));
        for (const cp of cloudPartners) {
          const existing = map.get(cp.id);
          if (existing) {
            map.set(cp.id, { ...existing, ...cp });
          }
        }
        const partners = Array.from(map.values());
        return {
          ...prev,
          partners,
          summary: {
            ...prev.summary,
            totalPartners: partners.length,
            activePartners: partners.filter((p) => p.status === 'ACTIVE').length,
          },
        };
      });
    });

    const unsubAffPayouts = subscribeAdminAffiliatePayoutsFromSupabase((cloudPayouts) => {
      if (!active || cloudPayouts.length === 0) return;
      setAdminAffiliateData((prev) => {
        if (!prev) return prev;
        const map = new Map(prev.payouts.map((p) => [p.id, p]));
        for (const cp of cloudPayouts) {
          const existing = map.get(cp.id);
          if (!existing || (existing.status === 'PENDING' && cp.status !== 'PENDING')) {
            map.set(cp.id, cp);
          }
        }
        const payouts = Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
        const pending = payouts.filter((p) => p.status === 'PENDING');
        return {
          ...prev,
          payouts,
          summary: {
            ...prev.summary,
            pendingPayoutsCount: pending.length,
            pendingPayoutsAmount: pending.reduce((s, p) => s + p.amount, 0),
          },
        };
      });
    });

    const unsubAffAttributions = subscribeAdminAffiliateAttributionsFromSupabase((cloudAttrs) => {
      if (!active || cloudAttrs.length === 0) return;
      setAdminAffiliateData((prev) => {
        if (!prev) return prev;
        const map = new Map(prev.attributions.map((a) => [a.traderUserId, a]));
        for (const ca of cloudAttrs) {
          const existing = map.get(ca.traderUserId);
          if (!existing || ca.liveTradesCount >= existing.liveTradesCount) {
            map.set(ca.traderUserId, ca);
          }
        }
        return {
          ...prev,
          attributions: Array.from(map.values()).sort((a, b) => b.registeredAt - a.registeredAt),
        };
      });
    });

    return () => {
      active = false;
      unsubAdminProfiles();
      unsubWallets();
      unsubAffPartners();
      unsubAffPayouts();
      unsubAffAttributions();
    };
  }, [effectiveIsCloudAdmin, supabaseConfigVersion]);

  // Keep UTC day key synchronized across server clock skew and UTC midnight rollover
  useEffect(() => {
    const adjustedNow = Date.now() + clockOffsetMs;
    const currentKey = getUtcDayKey(adjustedNow);
    setUtcDayKey((prev) => (prev === currentKey ? prev : currentKey));
    const nextResetAtMs = getLeaderboardWindowBounds(adjustedNow).nextResetAtMs;
    const delayMs = Math.max(1_000, Math.min(86_460_000, nextResetAtMs - adjustedNow + 500));
    const timer = window.setTimeout(() => {
      setUtcDayKey(getUtcDayKey(Date.now() + clockOffsetMsRef.current));
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [clockOffsetMs, utcDayKey]);

  // Real-time public Supabase leaderboard listeners (`leaderboard_daily` + `profiles` fallback)
  useEffect(() => {
    const unsubDailyBoard = subscribeDailyLeaderboardFromSupabase((entries) => {
      commitDailyLeaderboardEntries(entries);
    }, utcDayKey);
    const unsubUsersBoard = subscribeSupabaseLeaderboardUsersRealtime((users) => {
      setQuotexLeaderboardUsers(users);
    });
    return () => {
      unsubDailyBoard();
      unsubUsersBoard();
    };
  }, [commitDailyLeaderboardEntries, supabaseConfigVersion, utcDayKey]);

  // Per-user real-time Supabase listeners (Balance, Trades History, UTC Daily Balances)
  useEffect(() => {
    const uid = firebaseActiveUser?.uid ?? user?.id ?? null;
    const email = user?.email ?? firebaseActiveUser?.email ?? undefined;
    if (!uid) {
      quotexHydratedUidRef.current = null;
      quotexServerMissingUidRef.current = null;
      quotexInitAttemptedUidRef.current = null;
      if (hasExplicitlyLoggedOutRef.current || !currentUserRef.current) {
        settledTradeIdsRef.current.clear();
        confirmedCloudSettledIdsRef.current.clear();
        pendingCloudSettlementIdsRef.current.clear();
        inFlightOpenPromisesRef.current.clear();
        setQuotexUser(null);
        setQuotexTrades([]);
        setDailyBalances([]);
      }
      return;
    }

    const unsubUser = subscribeSupabaseUserRealtime(
      { uid, email },
      (docData) => {
        if (currentUserRef.current?.id !== uid && firebaseActiveUserRef.current?.uid !== uid) {
          return;
        }
        quotexHydratedUidRef.current = uid;
        quotexServerMissingUidRef.current = null;
        const shouldAccept = shouldAcceptRealtimeProfileSnapshot({
          incoming: docData,
          prevDoc: quotexUserRef.current,
          hasPendingCloudOpen:
            pendingCloudOpenIdsRef.current.size > 0 ||
            uncloudedOpenTradeIdsRef.current.size > 0 ||
            inFlightOpenPromisesRef.current.size > 0,
          hasPendingCloudSettlement: pendingCloudSettlementIdsRef.current.size > 0,
          isSettling: settlingRef.current,
          lastLocalMutationAtMs: Math.max(
            lastLocalLiveSettleAtRef.current,
            lastLocalLiveOpenAtRef.current
          ),
          lastConfirmedCloudUpdatedAtMs: lastConfirmedCloudUpdatedAtMsRef.current,
          isLoggedOut: hasExplicitlyLoggedOutRef.current,
          hasCurrentUser: Boolean(currentUserRef.current),
        });
        if (!shouldAccept) {
          return;
        }
        if (typeof docData.updatedAtMs === 'number' && docData.updatedAtMs > 0) {
          lastConfirmedCloudUpdatedAtMsRef.current = Math.max(
            lastConfirmedCloudUpdatedAtMsRef.current,
            docData.updatedAtMs
          );
        }
        quotexUserRef.current = docData;
        setQuotexUser(docData);
      }
    );

    const unsubTrades = subscribeSupabaseTradesRealtime({ uid, email }, (trades) => {
      if (currentUserRef.current?.id !== uid && firebaseActiveUserRef.current?.uid !== uid) {
        return;
      }
      if (trades.length === 0) return;
      for (const t of trades) {
        settledTradeIdsRef.current.add(t.id);
        confirmedCloudSettledIdsRef.current.add(t.id);
      }
      const queuedIds = new Set(
        loadPendingCloudTradeSync({ userId: uid, email }).map((item) => item.trade.id)
      );
      setQuotexTrades((prev) => {
        const byId = new Map<string, QuotexTradeDoc>();
        for (const existing of prev) {
          if (pendingCloudSettlementIdsRef.current.has(existing.id) || queuedIds.has(existing.id)) {
            byId.set(existing.id, existing);
          }
        }
        for (const incoming of trades) {
          byId.set(incoming.id, incoming);
        }
        const merged = Array.from(byId.values()).sort(
          (a, b) => (b.settledAt ?? b.createdAtMs) - (a.settledAt ?? a.createdAtMs)
        );
        quotexTradesRef.current = merged;
        return merged;
      });
    });

    const unsubDaily = subscribeSupabaseDailyBalancesRealtime({ uid, email }, (rows) => {
      if (rows.length > 0) {
        const todayUtcKey = getUtcDateKey(Date.now() + clockOffsetMsRef.current);
        setDailyBalances((prev) => {
          const byDate = new Map(prev.map((d) => [d.dateKey, d]));
          for (const r of rows) {
            const existing = byDate.get(r.dateKey);
            if (
              existing &&
              r.dateKey === todayUtcKey &&
              pendingCloudSettlementIdsRef.current.size > 0 &&
              (existing.updatedAtMs ?? 0) > (r.updatedAtMs ?? 0)
            ) {
              continue;
            }
            if (
              !existing ||
              r.tradesCount > existing.tradesCount ||
              (r.tradesCount === existing.tradesCount &&
                (r.updatedAtMs ?? 0) >= (existing.updatedAtMs ?? 0))
            ) {
              byDate.set(r.dateKey, r);
            }
          }
          return Array.from(byDate.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
        });
      }
    });

    return () => {
      unsubUser();
      unsubTrades();
      unsubDaily();
    };
  }, [firebaseActiveUser?.email, firebaseActiveUser?.uid, supabaseConfigVersion, user?.email, user?.id]);

  // Finish one-time initialization ONLY after backend/fallback hydration (or switching to LIVE)
  useEffect(() => {
    const uid = firebaseActiveUser?.uid ?? user?.id;
    if (!uid || !authChecked || !hasHydratedUserAccountRef.current) return;
    if (quotexInitAttemptedUidRef.current === uid) return;
    if (quotexUser !== null) return;
    if (account.accountMode !== 'LIVE' && !user) return;
    quotexInitAttemptedUidRef.current = uid;
    const seedLive = accountRef.current.liveBalance > 0 ? accountRef.current.liveBalance : 0;
    void ensureSupabaseUserInitialized({
      uid,
      email: user?.email || firebaseActiveUser?.email || undefined,
      emailVerified: true,
      displayName: user?.fullName || firebaseActiveUser?.displayName || 'Trader',
      country: user?.country || 'BD',
      seedInitialBalance: seedLive,
    })
      .then((initialized) => {
        const activeId = firebaseActiveUserRef.current?.uid ?? currentUserRef.current?.id;
        if (initialized && activeId === uid) {
          if (typeof initialized.updatedAtMs === 'number' && initialized.updatedAtMs > 0) {
            lastConfirmedCloudUpdatedAtMsRef.current = Math.max(
              lastConfirmedCloudUpdatedAtMsRef.current,
              initialized.updatedAtMs
            );
          }
          quotexHydratedUidRef.current = uid;
          quotexUserRef.current = initialized;
          setQuotexUser(initialized);
        }
      })
      .catch(() => undefined);
  }, [account.accountMode, authChecked, firebaseActiveUser, quotexUser, supabaseConfigVersion, user]);

  // Synchronize authoritative Supabase user balance & immutable trades into terminal AccountState
  useEffect(() => {
    const activeUid = firebaseActiveUser?.uid ?? user?.id ?? null;
    if (!activeUid || !quotexUser) return;
    const ownerMatches =
      quotexHydratedUidRef.current === activeUid ||
      (user?.id && quotexHydratedUidRef.current === user.id) ||
      (user?.email &&
        quotexUser.email &&
        canonicalizeEmail(user.email) === canonicalizeEmail(quotexUser.email));
    if (!ownerMatches) return;
    const queuedPending = loadPendingCloudTradeSync({
      userId: user?.id ?? activeUid,
      email: user?.email ?? quotexUser.email,
    });
    if (
      settlingRef.current ||
      pendingCloudSettlementIdsRef.current.size > 0 ||
      pendingCloudOpenIdsRef.current.size > 0 ||
      uncloudedOpenTradeIdsRef.current.size > 0 ||
      inFlightOpenPromisesRef.current.size > 0 ||
      queuedPending.length > 0 ||
      (lastConfirmedCloudUpdatedAtMsRef.current > 0 &&
        ((quotexUser.updatedAtMs ?? 0) === 0 ||
          lastConfirmedCloudUpdatedAtMsRef.current > (quotexUser.updatedAtMs ?? 0)))
    ) {
      return;
    }

    const convertedClosed = quotexTrades.map(quotexTradeDocToClosedTrade);

    // If user had a live balance while `profiles` row is un-traded at $0, preserve & backfill once
    const hasActiveCloudWithdrawals = recentWithdrawals.some((w) => w.status !== 'REJECTED');
    if (
      shouldBackfillUntradedCloudBalance({
        cloudLiveBalance: quotexUser.balance,
        cloudWins: quotexUser.wins,
        cloudLosses: quotexUser.losses,
        cloudTotalTurnover: quotexUser.totalTurnover,
        cloudClosedTradesCount: quotexTrades.length,
        cloudPendingLiveTradesCount: 0,
        cloudOpenedTradeIdsCount: quotexUser.openedTradeIdsCount ?? 0,
        hasLegacySeedAlreadyApplied: quotexUser.hasLegacySeedApplied ?? false,
        hasActiveCloudWithdrawals,
        authoritativeLocalLiveBalance: accountRef.current.liveBalance,
        localClosedTradesCount: accountRef.current.closedTrades.length,
        hasPendingLocalMutations:
          lastLocalLiveOpenAtRef.current > 0 ||
          lastLocalLiveSettleAtRef.current > 0 ||
          settledTradeIdsRef.current.size > 0 ||
          accountRef.current.activeTrades.length > 0,
      })
    ) {
      const authoritativeBalance = accountRef.current.liveBalance;
      void syncAuthoritativeBalanceToSupabaseUser({
        targetUid: quotexUser.uid,
        email: user?.email ?? quotexUser.email,
        balance: authoritativeBalance,
        knownCloudBalance: quotexUser.balance,
        displayName: user?.fullName || quotexUser.displayName,
        country: user?.country || quotexUser.country,
        activeMode: accountRef.current.accountMode,
        onlyIfUntraded: true,
      }).then((ok) => {
        if (!ok) return;
        const syncNow = Date.now();
        setQuotexUser((prev) => {
          if (!prev || prev.uid !== quotexUser.uid || prev.balance >= authoritativeBalance) return prev;
          const updatedQ: QuotexUserDoc = {
            ...prev,
            balance: authoritativeBalance,
            updatedAtMs: Math.max(prev.updatedAtMs ?? 0, syncNow),
          };
          quotexUserRef.current = updatedQ;
          return updatedQ;
        });
      });
      return;
    }

    // Protect BOTH wins and losses from stale/cached snapshots arriving while local RPC mutation is still in flight
    const lastLocalLiveMutationAt = Math.max(
      lastLocalLiveSettleAtRef.current,
      lastLocalLiveOpenAtRef.current
    );
    const hasUnconfirmedLocalSettlement = pendingCloudSettlementIdsRef.current.size > 0;
    const incomingUpdatedAt = quotexUser.updatedAtMs ?? 0;
    if (
      (lastLocalLiveMutationAt > 0 &&
        (incomingUpdatedAt === 0 || incomingUpdatedAt < lastLocalLiveMutationAt)) ||
      hasUnconfirmedLocalSettlement
    ) {
      return;
    }

    const pendingOpenSnapForEffect = new Set(pendingCloudOpenIdsRef.current);
    const committedOpenIdsForEffect = quotexUser.committedOpenTradeIds;
    if (Array.isArray(committedOpenIdsForEffect)) {
      for (const cid of committedOpenIdsForEffect) {
        cloudCommittedOpenIdsRef.current.add(cid);
      }
    }

    setAccount((prev) => {
      const settledQuotexIds = new Set(convertedClosed.map((t) => t.id));
      for (const sid of settledTradeIdsRef.current) settledQuotexIds.add(sid);
      const nextActive = (
        prev.accountMode === 'LIVE' && settledQuotexIds.size > 0
          ? prev.activeTrades.filter((t) => !settledQuotexIds.has(t.id))
          : prev.activeTrades
      ).map((t) =>
        deductedLiveTradeIdsRef.current.has(t.id) || t.stakeDeducted === true
          ? { ...t, stakeDeducted: true }
          : t
      );
      const availableLive = computeAvailableLiveBalance(
        quotexUser.balance,
        prev.accountMode === 'LIVE' ? nextActive : liveLedgerRef.current.activeTrades,
        pendingOpenSnapForEffect,
        committedOpenIdsForEffect
      );
      let nextClosed = prev.closedTrades;
      if (prev.accountMode === 'LIVE' && convertedClosed.length > 0) {
        const cloudClosedIds = new Set(convertedClosed.map((t) => t.id));
        const unconfirmedLocalClosed = prev.closedTrades.filter(
          (t) => pendingCloudSettlementIdsRef.current.has(t.id) && !cloudClosedIds.has(t.id)
        );
        nextClosed = mergeClosedTradesById(unconfirmedLocalClosed, convertedClosed, 500);
        latestLiveClosedTradesRef.current = nextClosed;
      } else if (
        prev.accountMode === 'LIVE' &&
        (quotexSubsLoadedUidRef.current === activeUid ||
          (user?.id && quotexSubsLoadedUidRef.current === user.id)) &&
        convertedClosed.length === 0 &&
        quotexUser.wins === 0 &&
        quotexUser.losses === 0
      ) {
        const unconfirmedLocalClosed = prev.closedTrades.filter((t) =>
          pendingCloudSettlementIdsRef.current.has(t.id)
        );
        nextClosed = unconfirmedLocalClosed;
        latestLiveClosedTradesRef.current = unconfirmedLocalClosed;
      }

      const nextBalance = prev.accountMode === 'LIVE' ? availableLive : prev.balance;
      if (prev.accountMode === 'LIVE') {
        liveLedgerRef.current = {
          liveBalance: availableLive,
          activeTrades: nextActive,
          closedTrades: nextClosed,
          transactions: prev.transactions,
        };
      } else {
        liveLedgerRef.current = {
          ...liveLedgerRef.current,
          liveBalance: availableLive,
          closedTrades: convertedClosed.length > 0 ? convertedClosed : liveLedgerRef.current.closedTrades,
        };
        if (convertedClosed.length > 0) {
          latestLiveClosedTradesRef.current = convertedClosed;
        }
      }

      if (
        prev.liveBalance === availableLive &&
        prev.balance === nextBalance &&
        nextActive.length === prev.activeTrades.length &&
        nextClosed.length === prev.closedTrades.length &&
        (nextClosed[0]?.id ?? '') === (prev.closedTrades[0]?.id ?? '')
      ) {
        return prev;
      }

      const updated: AccountState = {
        ...prev,
        liveBalance: availableLive,
        balance: nextBalance,
        activeTrades: nextActive,
        closedTrades: nextClosed,
      };
      accountRef.current = updated;
      return updated;
    });
  }, [firebaseActiveUser?.uid, quotexTrades, quotexUser, recentWithdrawals, user?.country, user?.email, user?.fullName, user?.id]);

  useEffect(() => {
    if (!leaderboardOpen || activeTab !== 'trade') return;
    if (quotexLeaderboardUsers.length === 0) {
      void refreshLeaderboardState({ allowCloudFallback: true });
    }
  }, [activeTab, leaderboardOpen, quotexLeaderboardUsers.length, refreshLeaderboardState]);

  // Continuous 1-second non-blocking local + Supabase persistence & session heartbeat engine
  const buildPersistenceSnapshot = useCallback((): RealtimePersistenceSnapshot | null => {
    const curUser = currentUserRef.current;
    if (!curUser || !hasHydratedUserAccountRef.current) return null;
    const effectiveUid = firebaseActiveUserRef.current?.uid ?? curUser.id;
    const effectiveEmail = curUser.email || firebaseActiveUserRef.current?.email || '';
    if (!effectiveUid || !effectiveEmail) return null;

    const currAccount = accountRef.current;
    const currDeposits = recentDepositsRef.current;
    const currWithdrawals = recentWithdrawalsRef.current;
    const currDaily = dailyBalancesRef.current;
    const currQuotex = quotexUserRef.current;
    const mergedLiveClosed = mergeLiveClosedTradesList(
      latestLiveClosedTradesRef.current,
      currAccount.accountMode === 'LIVE' ? currAccount.closedTrades : []
    );
    const currentLedgerAt = Math.max(
      ledgerUpdatedAtRef.current,
      typeof currAccount.ledgerUpdatedAt === 'number' && Number.isFinite(currAccount.ledgerUpdatedAt)
        ? currAccount.ledgerUpdatedAt
        : 0
    );
    const approvedMethods = currDeposits
      .filter((d) => d.status === 'APPROVED')
      .map((d) => d.methodId)
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
    const hasPendingTradeMutations =
      pendingCloudOpenIdsRef.current.size > 0 ||
      uncloudedOpenTradeIdsRef.current.size > 0 ||
      inFlightOpenPromisesRef.current.size > 0 ||
      pendingCloudSettlementIdsRef.current.size > 0 ||
      settlingRef.current;
    const safeBackupLiveBalance =
      currQuotex &&
      !hasPendingTradeMutations &&
      (currQuotex.wins + currQuotex.losses > 0 ||
        currQuotex.totalTurnover > 0 ||
        (currQuotex.openedTradeIdsCount ?? 0) > 0 ||
        currQuotex.balance > 0)
        ? currQuotex.balance
        : currAccount.liveBalance;

    return {
      uid: effectiveUid,
      email: effectiveEmail,
      displayName: curUser.fullName,
      country: curUser.country,
      cloudConfigured: getSupabaseConfig().configured,
      accountMode: currAccount.accountMode,
      demoBalance: currAccount.demoBalance,
      liveBalance: safeBackupLiveBalance,
      activeTrades: currAccount.activeTrades,
      liveClosedTrades: mergedLiveClosed,
      approvedMethodIds: approvedMethods,
      deposits: currDeposits,
      withdrawals: currWithdrawals,
      ledgerUpdatedAt: currentLedgerAt,
      hasPendingTradeMutations,
      excludeTradeIds: Array.from(confirmedCloudSettledIdsRef.current),
      localBackup: {
        userId: curUser.id,
        email: curUser.email,
        displayName: curUser.fullName,
        country: curUser.country,
        activeMode: currAccount.accountMode,
        demoBalance: currAccount.demoBalance,
        liveBalance: safeBackupLiveBalance,
        activeTrades: currAccount.activeTrades,
        closedTrades: mergedLiveClosed,
        transactions: currAccount.transactions,
        dailyBalances: currDaily,
        recentDeposits: currDeposits,
        recentWithdrawals: currWithdrawals,
        stats: currQuotex
          ? {
              totalProfit: currQuotex.totalProfit,
              totalTurnover: currQuotex.totalTurnover,
              wins: currQuotex.wins,
              losses: currQuotex.losses,
            }
          : undefined,
        ledgerUpdatedAt: currentLedgerAt,
        savedAt: Date.now(),
      },
    };
  }, [mergeLiveClosedTradesList]);

  useRealtimePersistence({
    enabled: Boolean(user && authChecked && !hasExplicitlyLoggedOutRef.current),
    intervalMs: 60000,
    getSnapshot: buildPersistenceSnapshot,
    onSyncSessionState: syncSessionStateAtomicallyInSupabase,
    onSyncDeposits: async (uid, deps) => {
      await syncUserDepositsBatchToSupabase(uid, [...deps]);
      lastCloudSyncSigsRef.current.deposits = deps
        .map((d) => `${d.id}:${d.status}:${d.txHash}`)
        .join('|');
    },
    onSyncWithdrawals: async (uid, wds) => {
      await syncUserWithdrawalsBatchToSupabase(uid, [...wds]);
      lastCloudSyncSigsRef.current.withdrawals = wds.map((w) => `${w.id}:${w.status}`).join('|');
    },
    onSyncLeaderboardDaily: async (payload) => {
      if (
        !getSupabaseConfig().configured ||
        pendingCloudOpenIdsRef.current.size > 0 ||
        uncloudedOpenTradeIdsRef.current.size > 0 ||
        inFlightOpenPromisesRef.current.size > 0 ||
        pendingCloudSettlementIdsRef.current.size > 0 ||
        settlingRef.current ||
        quotexSubsLoadedUidRef.current !== payload.uid
      ) {
        return;
      }
      const healed = await syncUserLiveLeaderboardDailyToSupabase({
        uid: payload.uid,
        email: currentUserRef.current?.email,
        displayName: payload.displayName,
        country: payload.country,
        liveClosedTrades: payload.liveClosedTrades,
        nowMs: payload.nowMs,
      });
      if (healed) {
        commitDailyLeaderboardEntries([healed], { singleRow: true });
      }
    },
    onSessionSynced: (saved, sent) => {
      ensuredCloudAccountUidRef.current = sent.uid;
      lastSavedCloudLedgerAtRef.current = Math.max(
        lastSavedCloudLedgerAtRef.current,
        saved.ledgerUpdatedAt ?? sent.ledgerUpdatedAt ?? 0
      );
    },
  });

  // Automatically flush any pending un-synced live settlements to Supabase & Express server
  // and guard browser refresh/tab close while trade open/settlement RPCs are still in flight.
  useEffect(() => {
    if (!user || !authChecked || hasExplicitlyLoggedOutRef.current) return;
    void flushPendingCloudTrades();
    const timer = window.setInterval(() => {
      void flushPendingCloudTrades();
    }, 5000);
    const onOnline = () => {
      void flushPendingCloudTrades();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (
        pendingCloudOpenIdsRef.current.size > 0 ||
        pendingCloudSettlementIdsRef.current.size > 0
      ) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [authChecked, flushPendingCloudTrades, supabaseConfigVersion, user]);

  // Load initial session, account state, and refresh all market tickers periodically
  useEffect(() => {
    // Hard safety net: never leave mobile users stuck on the splash spinner if cloud/network stalls
    const bootFailsafe = window.setTimeout(() => {
      setAuthChecked(true);
    }, 5000);
    void bootstrapSessionAndMarket().finally(() => {
      window.clearTimeout(bootFailsafe);
    });
    const handleVisibilityOrOnline = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (isAdminRouteRef.current) return;
      if (hasExplicitlyLoggedOutRef.current || readExplicitLogoutFlag() || !currentUserRef.current) {
        return;
      }
      const now = Date.now();
      if (now - lastVisibilitySyncRef.current < 15000) return;
      if (
        settlingRef.current ||
        pendingCloudOpenIdsRef.current.size > 0 ||
        pendingCloudSettlementIdsRef.current.size > 0 ||
        accountRef.current.activeTrades.length > 0
      ) {
        return;
      }
      lastVisibilitySyncRef.current = now;
      void bootstrapSessionAndMarket();
    };
    window.addEventListener('online', handleVisibilityOrOnline);
    document.addEventListener('visibilitychange', handleVisibilityOrOnline);
    const syncTickers = async () => {
      if (isAdminRouteRef.current) {
        return;
      }
      if (staticHostDetectedRef.current && !hasExternalApiBase()) {
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      try {
        const res = await fetchWithTimeout(resolveApiUrl('/api/market/tickers'), {}, 6000);
        const parsed = await parseApiResponse<{
          tickers?: Record<AssetSymbol, { price: number; change24h: number }>;
          otcControls?: OtcControlMap;
          leaderboardSettings?: AdminLeaderboardSettings;
          settingsUpdatedAt?: number;
          otcFeedMode?: 'EXTERNAL_API_LIVE' | 'SMOOTH_INTERNAL_ENGINE';
          forexMarketStatus?: { open: boolean; reason: string };
          notifications?: AdminBroadcastNotification[];
          streamSupported?: boolean;
          serverTime?: number;
        }>(res, 'Failed to load tickers.');
        if (parsed.isBackendUnavailable && !hasExternalApiBase()) {
          staticHostDetectedRef.current = true;
          return;
        }
        if (!parsed.ok || !parsed.data) return;
        const data = parsed.data;
        if (typeof data.streamSupported === 'boolean') {
          serverStreamSupportedRef.current = data.streamSupported;
        }
        if (typeof data.serverTime === 'number' && Number.isFinite(data.serverTime)) {
          applyClockOffset(data.serverTime);
        }
        if (data.tickers) {
          const incomingTickers = data.tickers;
          setQuotes((prev) => {
            if (chartMountedRef.current) {
              const activeSym = selectedSymbolRef.current;
              const next: Record<AssetSymbol, TickerQuote> = { ...prev };
              for (const symKey of Object.keys(incomingTickers) as AssetSymbol[]) {
                if (symKey === activeSym && prev[activeSym]) continue;
                const quote = incomingTickers[symKey];
                if (quote) next[symKey] = quote;
              }
              return next;
            }
            return {
              ...prev,
              ...incomingTickers,
            };
          });
        }
        if (data.otcControls || data.leaderboardSettings) {
          applySettingsWithTimestamp({
            otcControls: data.otcControls,
            leaderboardSettings: data.leaderboardSettings,
            settingsUpdatedAt: data.settingsUpdatedAt,
          });
        }
        if (
          data.otcFeedMode === 'EXTERNAL_API_LIVE' ||
          data.otcFeedMode === 'SMOOTH_INTERNAL_ENGINE'
        ) {
          setOtcFeedMode(data.otcFeedMode);
        }
        if (typeof data.forexMarketStatus?.open === 'boolean') {
          setForexMarketOpen(data.forexMarketStatus.open);
        }
        if (Array.isArray(data.notifications) && data.notifications.length > 0) {
          const incomingNotifs = data.notifications;
          setNotifications((prev) =>
            mergeNotificationsStable(prev, incomingNotifs, deletedNotificationIdsRef.current)
          );
        }
      } catch {
        // Fallback to SSE stream / client simulation updates
      }
    };
    void syncTickers();
    const timer = window.setInterval(() => void syncTickers(), 15000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', handleVisibilityOrOnline);
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
    };
  }, [applySettingsWithTimestamp, bootstrapSessionAndMarket]);

  const settleExpiredTradesLocally = useCallback(() => {
    const now = Date.now() + clockOffsetMsRef.current;
    ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current + 1, now);
    let settledBatch: ClosedTrade[] = [];
    setAccount((prev) => {
      if (prev.activeTrades.length === 0) return prev;
      const existingClosedIds = new Set(prev.closedTrades.map((t) => t.id));
      const processedInBatch = new Set<string>();
      const remaining: ActiveTrade[] = [];
      const newlyClosed: ClosedTrade[] = [];
      const newTxs: WalletTransaction[] = [];
      let runningBalance =
        prev.accountMode === 'DEMO'
          ? Number.isFinite(prev.demoBalance) ? Math.max(0, prev.demoBalance) : 0
          : Number.isFinite(prev.liveBalance) ? Math.max(0, prev.liveBalance) : 0;

      for (const trade of prev.activeTrades) {
        if (trade.expiresAt > now) {
          remaining.push(trade);
          continue;
        }
        if (
          existingClosedIds.has(trade.id) ||
          processedInBatch.has(trade.id) ||
          (prev.accountMode === 'LIVE' && settledTradeIdsRef.current.has(trade.id))
        ) {
          continue;
        }
        processedInBatch.add(trade.id);
        if (prev.accountMode === 'LIVE') {
          settledTradeIdsRef.current.add(trade.id);
        }
        const closePrice = quotesRef.current[trade.symbol]?.price ?? trade.entryPrice;
        const { outcome, profitLoss, totalReturn } = evaluateFloatingOutcome(
          trade.direction,
          trade.entryPrice,
          closePrice,
          trade.amount,
          trade.payoutPercent
        );
        const balanceDelta = trade.stakeDeducted === false ? profitLoss : totalReturn;
        runningBalance = Math.max(0, Math.round((runningBalance + balanceDelta) * 100) / 100);
        newlyClosed.unshift({
          ...trade,
          closePrice,
          settledAt: now,
          outcome,
          profitLoss,
          totalReturn,
        });
        newTxs.unshift({
          id: `tx-settle-${trade.id}`,
          type: outcome === 'WON' ? 'TRADE_WIN' : outcome === 'TIE' ? 'TRADE_TIE' : 'TRADE_LOSS',
          amount: outcome === 'LOST' ? -trade.amount : totalReturn,
          balanceAfter: runningBalance,
          methodOrAsset: `${trade.pair} (${trade.direction})`,
          status: 'COMPLETED',
          timestamp: now,
          note:
            outcome === 'WON'
              ? `Won +$${profitLoss.toFixed(2)} payout`
              : outcome === 'TIE'
                ? 'Draw refund returned to balance'
                : `Expired out of the money (-$${trade.amount.toFixed(2)})`,
        });
      }

      if (newlyClosed.length === 0) return prev;
      settledBatch = newlyClosed;
      const nextDemo = prev.accountMode === 'DEMO' ? runningBalance : prev.demoBalance;
      const nextLive = prev.accountMode === 'LIVE' ? runningBalance : prev.liveBalance;
      const nextClosedList = mergeClosedTradesById(newlyClosed, prev.closedTrades, 400);
      const nextTransactions = mergeWalletTransactionsById(newTxs, prev.transactions, 250, 120);

      if (prev.accountMode === 'DEMO') {
        syncDemoLedger({
          demoBalance: nextDemo,
          activeTrades: remaining,
          closedTrades: nextClosedList,
          transactions: nextTransactions,
        });
      } else {
        latestLiveClosedTradesRef.current = mergeLiveClosedTradesList(
          latestLiveClosedTradesRef.current,
          nextClosedList
        );
        liveLedgerRef.current = {
          liveBalance: nextLive,
          activeTrades: remaining,
          closedTrades: nextClosedList,
          transactions: nextTransactions,
        };
      }

      const nextAccount: AccountState = {
        ...prev,
        demoBalance: nextDemo,
        liveBalance: nextLive,
        balance: prev.accountMode === 'DEMO' ? nextDemo : nextLive,
        activeTrades: remaining,
        closedTrades: nextClosedList,
        transactions: nextTransactions,
        ledgerUpdatedAt: ledgerUpdatedAtRef.current,
      };
      accountRef.current = nextAccount;
      return nextAccount;
    });
    if (settledBatch.length > 0 && platformSettingsRef.current.soundEnabled) {
      const outcomeSound = resolveBatchTradeOutcomeSound(settledBatch);
      if (outcomeSound) {
        playTradeOutcomeSound(outcomeSound);
      }
    }
  }, [mergeLiveClosedTradesList, syncDemoLedger]);

  // Instant 0ms expiry settlement + background atomic Firestore/server persistence
  useEffect(() => {
    if (account.activeTrades.length === 0) return;

    let cancelled = false;

    const runSettlementCheck = () => {
      if (cancelled || settlingRef.current) return;
      const now = Date.now() + clockOffsetMsRef.current;
      const activeModeSnapshot = accountRef.current.accountMode;
      const expiredTrades = accountRef.current.activeTrades.filter(
        (t) =>
          t.expiresAt <= now &&
          (activeModeSnapshot === 'DEMO' || !settledTradeIdsRef.current.has(t.id))
      );
      if (expiredTrades.length === 0) return;

      settlingRef.current = true;
      let bgJob:
        | {
            expiredTrades: ActiveTrade[];
            optimisticOutputs: Array<ReturnType<typeof computeAtomicQuotexSettlement>>;
            resolvedExitPrices: Record<string, number>;
            resolvedSymbolPrices: Partial<Record<AssetSymbol, number>>;
            currentPrices: Record<AssetSymbol, number>;
            now: number;
            seedLiveBalance: number;
            remainingOpenDeductedStakes: number;
            activeUid: string;
            effectiveCloudUid: string | null;
            curUser: UserProfile | null;
            activeEmail: string | undefined;
            isEmailVerified: boolean;
            displayName: string;
            country: string;
          }
        | null = null;

      try {
        // DEMO trades settle strictly locally into localStorage (0 cloud reads/writes)
        if (activeModeSnapshot === 'DEMO') {
          settleExpiredTradesLocally();
          return;
        }

        const currentPrices = Object.fromEntries(
          ASSETS.map((a) => [a.symbol, quotesRef.current[a.symbol].price])
        ) as Record<AssetSymbol, number>;
        const activeFb = firebaseActiveUserRef.current;
        const curUser = currentUserRef.current;
        const activeUid = activeFb?.uid ?? quotexUserRef.current?.uid ?? curUser?.id ?? 'live-trader';
        const displayName =
          curUser?.fullName?.trim() ||
          activeFb?.displayName?.trim() ||
          quotexUserRef.current?.displayName ||
          'Trader';
        const activeEmail =
          curUser?.email?.trim() || activeFb?.email?.trim() || quotexUserRef.current?.email || undefined;
        const isEmailVerified = activeFb?.emailVerified === true || quotexUserRef.current?.emailVerified === true;
        const country = curUser?.country || quotexUserRef.current?.country || 'BD';

        for (const t of expiredTrades) {
          settledTradeIdsRef.current.add(t.id);
          pendingCloudSettlementIdsRef.current.add(t.id);
        }

        const expiredIdSet = new Set(expiredTrades.map((t) => t.id));
        const isStakeDeducted = (t: ActiveTrade): boolean =>
          !uncloudedOpenTradeIdsRef.current.has(t.id) &&
          !pendingCloudOpenIdsRef.current.has(t.id) &&
          (t.stakeDeducted === true || deductedLiveTradeIdsRef.current.has(t.id));

        const unDeductedExpiredStakes = expiredTrades.reduce(
          (sum, item) => (isStakeDeducted(item) ? sum : sum + item.amount),
          0
        );
        const remainingOpenUnDeductedStakes = accountRef.current.activeTrades.reduce(
          (sum, item) => (!expiredIdSet.has(item.id) && !isStakeDeducted(item) ? sum + item.amount : sum),
          0
        );
        const remainingOpenDeductedStakes = accountRef.current.activeTrades.reduce(
          (sum, item) => (!expiredIdSet.has(item.id) && isStakeDeducted(item) ? sum + item.amount : sum),
          0
        );

        const preSettleLiveTotal = Math.max(
          0,
          roundUsd(accountRef.current.liveBalance + unDeductedExpiredStakes + remainingOpenUnDeductedStakes)
        );
        const hasUncommittedCloudOpen =
          pendingCloudOpenIdsRef.current.size > 0 ||
          uncloudedOpenTradeIdsRef.current.size > 0 ||
          inFlightOpenPromisesRef.current.size > 0;
        const allExpiredWereDeducted = expiredTrades.every(isStakeDeducted);
        const quotexMatchesExpectedBase =
          !hasUncommittedCloudOpen &&
          quotexUserRef.current &&
          (quotexUserRef.current.balance > 0 ||
            quotexUserRef.current.wins > 0 ||
            quotexUserRef.current.losses > 0 ||
            quotexUserRef.current.totalTurnover > 0 ||
            (quotexUserRef.current.openedTradeIdsCount ?? 0) > 0 ||
            allExpiredWereDeducted);
        const seedLiveBalance = quotexMatchesExpectedBase
          ? quotexUserRef.current!.balance
          : preSettleLiveTotal;

        // 1) SYNCHRONOUSLY compute and apply exact Quotex settlement to UI state at 0ms expiry
        const optimisticOutputs: Array<
          ReturnType<typeof computeAtomicQuotexSettlement>
        > = [];
        let rollingUser: Pick<
          QuotexUserDoc,
          'balance' | 'totalProfit' | 'totalTurnover' | 'wins' | 'losses' | 'displayName' | 'country' | 'email' | 'emailVerified'
        > | null = quotexUserRef.current
          ? {
              ...quotexUserRef.current,
              balance: seedLiveBalance,
            }
          : null;

        const todayKey = getUtcDateKey(now);
        const existingTodayRow = dailyBalancesRef.current.find((d) => d.dateKey === todayKey) ?? null;
        let rollingDaily: Pick<
          DailyBalanceDoc,
          'dateKey' | 'openingBalance' | 'closingBalance' | 'netPnl' | 'tradesCount'
        > | null = existingTodayRow;

        // Compute authoritative exitPrice ONCE per trade (respecting OTC control & asset decimals)
        const resolvedExitPrices: Record<string, number> = {};
        const resolvedSymbolPrices: Partial<Record<AssetSymbol, number>> = {};
        for (const trade of expiredTrades) {
          const rawMarketPrice = currentPrices[trade.symbol] ?? trade.entryPrice;
          const control = isOtcSymbol(trade.symbol) ? otcControlsRef.current[trade.symbol] : undefined;
          const rawExit = control
            ? resolveLedgerSettlementPrice({
                accountMode: 'LIVE',
                symbol: trade.symbol,
                livePrice: rawMarketPrice,
                expiringTrades: [trade],
                allLiveActiveTrades: accountRef.current.activeTrades,
                control,
              })
            : rawMarketPrice;
          const decimals = ASSET_MAP[trade.symbol]?.decimals ?? 4;
          const roundedExit = roundToDecimals(rawExit, decimals);
          resolvedExitPrices[trade.id] = roundedExit;
          resolvedSymbolPrices[trade.symbol] = roundedExit;
        }

        for (let idx = 0; idx < expiredTrades.length; idx += 1) {
          const trade = expiredTrades[idx];
          const tradeDeducted = isStakeDeducted(trade);
          const otherUnsettledDeductedInBatch = expiredTrades
            .slice(idx + 1)
            .reduce((s, item) => (isStakeDeducted(item) ? s + item.amount : s), 0);
          const exitPrice = resolvedExitPrices[trade.id] ?? currentPrices[trade.symbol] ?? trade.entryPrice;
          const computed = computeAtomicQuotexSettlement({
            uid: activeUid,
            tradeId: trade.id,
            email: activeEmail,
            emailVerified: isEmailVerified,
            displayName,
            country,
            symbol: trade.symbol,
            pair: trade.pair,
            direction: trade.direction,
            amount: trade.amount,
            payoutPercent: trade.payoutPercent,
            entryPrice: trade.entryPrice,
            exitPrice,
            openedAt: trade.openedAt,
            expiresAt: trade.expiresAt,
            settledAtMs: now,
            seedInitialBalance: seedLiveBalance,
            stakeAlreadyDeducted: tradeDeducted,
            otherOpenDeductedStakes: remainingOpenDeductedStakes + otherUnsettledDeductedInBatch,
            existingUser: rollingUser,
            existingDailyBalance: rollingDaily,
          });
          optimisticOutputs.push(computed);
          rollingUser = {
            email: computed.nextUser.email,
            emailVerified: computed.nextUser.emailVerified,
            balance: computed.nextUser.balance,
            totalProfit: computed.nextUser.totalProfit,
            totalTurnover: computed.nextUser.totalTurnover,
            wins: computed.nextUser.wins,
            losses: computed.nextUser.losses,
            displayName: computed.nextUser.displayName,
            country: computed.nextUser.country,
          };
          rollingDaily = computed.nextDailyBalance;
        }

        if (optimisticOutputs.length > 0) {
          const lastOptimistic = optimisticOutputs[optimisticOutputs.length - 1];
          const settledClosed = optimisticOutputs.map((s) =>
            quotexTradeDocToClosedTrade(s.nextTrade)
          );
          const settledIds = new Set(optimisticOutputs.map((s) => s.nextTrade.id));
          const newTxs: WalletTransaction[] = optimisticOutputs.map((s) => ({
            id: `tx-settle-${s.nextTrade.id}`,
            type:
              s.result === 'WIN'
                ? 'TRADE_WIN'
                : s.result === 'DRAW'
                  ? 'TRADE_TIE'
                  : 'TRADE_LOSS',
            amount:
              s.result === 'LOSS'
                ? -s.nextTrade.amount
                : roundUsd(s.nextTrade.amount + s.pnl),
            balanceAfter: s.newBalance,
            methodOrAsset: `${s.nextTrade.pair} (${s.nextTrade.direction})`,
            status: 'COMPLETED',
            timestamp: s.nextTrade.settledAt ?? now,
            note:
              s.result === 'WIN'
                ? `Won +$${s.pnl.toFixed(2)} payout`
                : s.result === 'DRAW'
                  ? 'Draw refund returned to balance'
                  : `Expired out of the money (-$${s.nextTrade.amount.toFixed(2)})`,
          }));

          lastLocalLiveSettleAtRef.current = Math.max(lastLocalLiveSettleAtRef.current + 1, now);
          ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current + 1, now);

          const nextQuotexUserDoc: QuotexUserDoc = {
            ...lastOptimistic.nextUser,
            ...(quotexUserRef.current?.committedOpenTradeIds
              ? { committedOpenTradeIds: quotexUserRef.current.committedOpenTradeIds }
              : {}),
            createdAtMs: quotexUserRef.current?.createdAtMs ?? now,
            updatedAtMs: now,
          };
          quotexUserRef.current = nextQuotexUserDoc;
          setQuotexUser(nextQuotexUserDoc);

          setQuotexLeaderboardUsers((prev) => {
            const idx = prev.findIndex((u) => u.uid === nextQuotexUserDoc.uid);
            if (idx === -1) {
              return nextQuotexUserDoc.emailVerified ? [nextQuotexUserDoc, ...prev] : prev;
            }
            const next = [...prev];
            next[idx] = nextQuotexUserDoc;
            return next;
          });

          setQuotexTrades((prev) => {
            const byId = new Map(prev.map((t) => [t.id, t]));
            for (const s of optimisticOutputs) {
              byId.set(s.nextTrade.id, s.nextTrade);
            }
            const nextList = Array.from(byId.values()).sort(
              (a, b) => (b.settledAt ?? b.createdAtMs) - (a.settledAt ?? a.createdAtMs)
            );
            quotexTradesRef.current = nextList;
            return nextList;
          });

          setDailyBalances((prev) => {
            const byDate = new Map(prev.map((d) => [d.dateKey, d]));
            for (const s of optimisticOutputs) {
              byDate.set(s.nextDailyBalance.dateKey, {
                ...s.nextDailyBalance,
                updatedAtMs: now,
              });
            }
            return Array.from(byDate.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
          });

          const optimisticSettlementItems = optimisticOutputs.map((s, idx) => {
            const origTrade = expiredTrades[idx];
            return {
              amount: s.nextTrade.amount,
              result: s.result,
              pnl: s.pnl,
              stakeAlreadyDeductedLocally:
                origTrade?.stakeDeducted !== false ||
                deductedLiveTradeIdsRef.current.has(s.nextTrade.id),
            };
          });
          let availableLiveAfterSettle = applyOptimisticSettlementsToLiveBalance(
            accountRef.current.liveBalance,
            optimisticSettlementItems
          );

          setAccount((prev) => {
            const remainingActive = prev.activeTrades
              .filter((t) => !settledIds.has(t.id))
              .map((t) =>
                deductedLiveTradeIdsRef.current.has(t.id) || t.stakeDeducted === true
                  ? { ...t, stakeDeducted: true }
                  : t
              );
            const nextClosed = mergeClosedTradesById(settledClosed, prev.closedTrades, 400);
            const nextTransactions = mergeWalletTransactionsById(
              newTxs,
              prev.transactions,
              250,
              120
            );
            // Move liveBalance directly by the exact settlement credit of the expired trades
            // so overlapping rapid opens/retries can NEVER double-subtract active stakes.
            const availableLive = applyOptimisticSettlementsToLiveBalance(
              prev.liveBalance,
              optimisticSettlementItems
            );
            availableLiveAfterSettle = availableLive;
            const mergedAllLiveClosed = mergeLiveClosedTradesList(
              latestLiveClosedTradesRef.current,
              nextClosed
            );
            latestLiveClosedTradesRef.current = mergedAllLiveClosed;
            const nextLeaderboard =
              curUser
                ? reconcileCurrentUserLeaderboardEntries({
                    entries: prev.leaderboard,
                    userId: curUser.id,
                    currentUserIds: [
                      curUser.id,
                      quotexUserRef.current?.uid ?? '',
                      firebaseUidRef.current ?? '',
                    ].filter(Boolean),
                    traderName: displayName,
                    currentUserAliases: [
                      displayName,
                      curUser.fullName,
                      quotexUserRef.current?.displayName ?? '',
                      firebaseActiveUserRef.current?.displayName ?? '',
                    ],
                    country,
                    avatarUrl: curUser.avatarUrl ?? null,
                    liveClosedTrades: mergedAllLiveClosed,
                    nowMs: now,
                    adminLeaderboardSettings: leaderboardSettingsRef.current,
                  })
                : prev.leaderboard;
            liveLedgerRef.current = {
              liveBalance: availableLive,
              activeTrades: remainingActive,
              closedTrades: nextClosed,
              transactions: nextTransactions,
            };
            const updated: AccountState = {
              ...prev,
              liveBalance: availableLive,
              balance: prev.accountMode === 'LIVE' ? availableLive : prev.balance,
              activeTrades: remainingActive,
              closedTrades: nextClosed,
              transactions: nextTransactions,
              leaderboard: nextLeaderboard,
              ledgerUpdatedAt: ledgerUpdatedAtRef.current,
            };
            accountRef.current = updated;
            return updated;
          });

          if (platformSettingsRef.current.soundEnabled) {
            const outcomeSound = resolveBatchTradeOutcomeSound(
              optimisticOutputs.map((s) => ({ outcome: s.result, profitLoss: s.pnl }))
            );
            if (outcomeSound) {
              playTradeOutcomeSound(outcomeSound);
            }
          }

          // Immediately update shared root Admin state so switching to Admin shows exact balance & volume
          const settledVolumeDelta = roundUsd(
            optimisticOutputs.reduce((sum, s) => sum + s.nextTrade.amount, 0)
          );
          if (activeEmail) {
            setAdminTraders((prev) =>
              mergeTraderFromCloudEmail(prev, [
                {
                  id: curUser?.id ?? activeUid,
                  email: activeEmail,
                  fullName: displayName,
                  country,
                  activeMode: 'LIVE',
                  liveBalance: availableLiveAfterSettle,
                  liveTradesCount: lastOptimistic.nextUser.wins + lastOptimistic.nextUser.losses,
                  totalTradesCount: lastOptimistic.nextUser.wins + lastOptimistic.nextUser.losses,
                },
              ])
            );
          }
          for (let idx = 0; idx < optimisticOutputs.length; idx += 1) {
            const out = optimisticOutputs[idx];
            const srcTrade = expiredTrades[idx];
            enqueuePendingCloudTradeSync({
              userId: curUser?.id ?? activeUid,
              email: activeEmail,
              item: {
                trade: quotexTradeDocToClosedTrade(out.nextTrade),
                stakeAlreadyDeducted: Boolean(srcTrade && isStakeDeducted(srcTrade)),
                seedInitialBalance: seedLiveBalance,
                queuedAt: now,
              },
            });
          }

          setAdminStats((prev) =>
            prev
              ? {
                  ...prev,
                  liveTradingVolume: roundUsd(prev.liveTradingVolume + settledVolumeDelta),
                  totalPlatformVolume: roundUsd(prev.totalPlatformVolume + settledVolumeDelta),
                  totalTradesCount: prev.totalTradesCount + optimisticOutputs.length,
                }
              : prev
          );
        }

        const effectiveCloudUid = activeFb?.uid ?? curUser?.id ?? quotexUserRef.current?.uid ?? null;
        bgJob = {
          expiredTrades,
          optimisticOutputs,
          resolvedExitPrices,
          resolvedSymbolPrices,
          currentPrices,
          now,
          seedLiveBalance,
          remainingOpenDeductedStakes,
          activeUid,
          effectiveCloudUid,
          curUser,
          activeEmail,
          isEmailVerified,
          displayName,
          country,
        };
      } finally {
        // Release synchronous guard immediately at 0ms so subsequent expiries never wait on cloud RPCs
        settlingRef.current = false;
      }

      if (!bgJob) return;
      const job = bgJob;

      // 2) Persist atomically to Supabase (`settle_trade_atomic`) & backend with bounded parallelism
      // so rapid 13+ trade bursts finish in <1s instead of stalling serially and losing trades on refresh.
      settleCloudQueueRef.current = settleCloudQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            const settledOutputs: Array<
              NonNullable<Awaited<ReturnType<typeof settleTradeAtomicallyInSupabase>>>
            > = [];
            let failedCount = 0;

            const canUseBackendForSettle = !staticHostDetectedRef.current || hasExternalApiBase();
            const bypassDirectBrowserSettle =
              canUseBackendForSettle &&
              (supabaseDirectReadBlockedRef.current || isSupabaseAnonBlocked());

            if (bypassDirectBrowserSettle) {
              for (const trade of job.expiredTrades) {
                const ownOpenPromise = inFlightOpenPromisesRef.current.get(trade.id);
                if (ownOpenPromise) {
                  await ownOpenPromise.catch(() => false);
                }
                if (failedOpenTradeIdsRef.current.has(trade.id)) {
                  removePendingCloudTradeSync({
                    userId: job.curUser?.id ?? job.effectiveCloudUid,
                    email: job.activeEmail,
                    tradeId: trade.id,
                  });
                  pendingCloudSettlementIdsRef.current.delete(trade.id);
                  deductedLiveTradeIdsRef.current.delete(trade.id);
                  uncloudedOpenTradeIdsRef.current.delete(trade.id);
                }
              }
            }

            if (job.effectiveCloudUid && !bypassDirectBrowserSettle) {
              const knownResolvedUid = quotexUserRef.current?.uid || undefined;
              const settleItems = job.expiredTrades.map((trade, idx) => ({ trade, idx }));
              const outcomes = await runWithBoundedConcurrency(
                settleItems,
                6,
                async ({ trade, idx }) => {
                  // Wait strictly for THIS trade's own open RPC (never stall behind unrelated opens)
                  const ownOpenPromise = inFlightOpenPromisesRef.current.get(trade.id);
                  if (ownOpenPromise) {
                    await ownOpenPromise.catch(() => false);
                  }
                  if (failedOpenTradeIdsRef.current.has(trade.id)) {
                    removePendingCloudTradeSync({
                      userId: job.curUser?.id ?? job.effectiveCloudUid,
                      email: job.activeEmail,
                      tradeId: trade.id,
                    });
                    pendingCloudSettlementIdsRef.current.delete(trade.id);
                    deductedLiveTradeIdsRef.current.delete(trade.id);
                    uncloudedOpenTradeIdsRef.current.delete(trade.id);
                    return { trade, skipped: true as const, settled: null };
                  }
                  const tradeDeducted =
                    cloudCommittedOpenIdsRef.current.has(trade.id) ||
                    (!uncloudedOpenTradeIdsRef.current.has(trade.id) &&
                      (trade.stakeDeducted === true || deductedLiveTradeIdsRef.current.has(trade.id)));
                  const otherUnsettledDeductedInBatch = job.expiredTrades
                    .slice(idx + 1)
                    .reduce(
                      (s, item) =>
                        cloudCommittedOpenIdsRef.current.has(item.id) ||
                        (!uncloudedOpenTradeIdsRef.current.has(item.id) &&
                          (item.stakeDeducted === true || deductedLiveTradeIdsRef.current.has(item.id)))
                          ? s + item.amount
                          : s,
                      0
                    );
                  const exitPrice =
                    job.resolvedExitPrices[trade.id] ?? job.currentPrices[trade.symbol] ?? trade.entryPrice;
                  const settled = await settleTradeAtomicallyInSupabase({
                    uid: job.effectiveCloudUid!,
                    knownResolvedUid,
                    tradeId: trade.id,
                    email: job.activeEmail,
                    emailVerified: job.isEmailVerified,
                    displayName: job.displayName,
                    country: job.country,
                    symbol: trade.symbol,
                    pair: trade.pair,
                    direction: trade.direction,
                    amount: trade.amount,
                    payoutPercent: trade.payoutPercent,
                    entryPrice: trade.entryPrice,
                    exitPrice,
                    openedAt: trade.openedAt,
                    expiresAt: trade.expiresAt,
                    settledAtMs: job.now,
                    seedInitialBalance: job.seedLiveBalance,
                    stakeAlreadyDeducted: tradeDeducted,
                    otherOpenDeductedStakes: job.remainingOpenDeductedStakes + otherUnsettledDeductedInBatch,
                  }).catch(() => null);
                  return { trade, skipped: false as const, settled };
                }
              );

              for (const outcome of outcomes) {
                if (!outcome.ok) {
                  failedCount += 1;
                  continue;
                }
                const { trade, skipped, settled } = outcome.value;
                if (skipped) continue;
                if (settled) {
                  removePendingCloudTradeSync({
                    userId: job.curUser?.id ?? job.effectiveCloudUid,
                    email: job.activeEmail,
                    tradeId: trade.id,
                  });
                  confirmedCloudSettledIdsRef.current.add(trade.id);
                  pendingCloudSettlementIdsRef.current.delete(trade.id);
                  deductedLiveTradeIdsRef.current.delete(trade.id);
                  uncloudedOpenTradeIdsRef.current.delete(trade.id);
                  settledOutputs.push(settled);
                } else if (!getSupabaseConfig().configured) {
                  pendingCloudSettlementIdsRef.current.delete(trade.id);
                  deductedLiveTradeIdsRef.current.delete(trade.id);
                } else {
                  failedCount += 1;
                }
              }
            } else if (!getSupabaseConfig().configured) {
              for (const trade of job.expiredTrades) {
                pendingCloudSettlementIdsRef.current.delete(trade.id);
                deductedLiveTradeIdsRef.current.delete(trade.id);
              }
            }

            if (failedCount > 0 && getSupabaseConfig().configured) {
              window.setTimeout(() => {
                void flushPendingCloudTrades();
              }, 1500);
            }

            if (settledOutputs.length > 0 && job.effectiveCloudUid) {
              const lastSettled =
                pickMostAdvancedQuotexUser(settledOutputs) ?? settledOutputs[settledOutputs.length - 1];
              quotexHydratedUidRef.current = job.effectiveCloudUid;
              const settledTs =
                typeof lastSettled.nextTrade.settledAt === 'number' &&
                Number.isFinite(lastSettled.nextTrade.settledAt) &&
                lastSettled.nextTrade.settledAt > 0
                  ? lastSettled.nextTrade.settledAt
                  : job.now;
              const confirmedAtMs = Math.max(job.now, settledTs);
              lastConfirmedCloudUpdatedAtMsRef.current = Math.max(
                lastConfirmedCloudUpdatedAtMsRef.current,
                confirmedAtMs
              );
              ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current, confirmedAtMs);

              const persistedUser: QuotexUserDoc = {
                ...lastSettled.nextUser,
                createdAtMs: quotexUserRef.current?.createdAtMs ?? job.now,
                updatedAtMs: confirmedAtMs,
              };

              setQuotexTrades((prev) => {
                const byId = new Map(prev.map((t) => [t.id, t]));
                for (const s of settledOutputs) {
                  byId.set(s.nextTrade.id, s.nextTrade);
                }
                const nextList = Array.from(byId.values()).sort(
                  (a, b) => (b.settledAt ?? b.createdAtMs) - (a.settledAt ?? a.createdAtMs)
                );
                quotexTradesRef.current = nextList;
                return nextList;
              });
              setDailyBalances((prev) => {
                const byDate = new Map(prev.map((d) => [d.dateKey, d]));
                for (const s of settledOutputs) {
                  byDate.set(s.nextDailyBalance.dateKey, {
                    ...s.nextDailyBalance,
                    updatedAtMs: confirmedAtMs,
                  });
                }
                return Array.from(byDate.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
              });

              const noOtherCloudMutationsInFlight =
                pendingCloudSettlementIdsRef.current.size === 0 &&
                pendingCloudOpenIdsRef.current.size === 0 &&
                uncloudedOpenTradeIdsRef.current.size === 0 &&
                inFlightOpenPromisesRef.current.size === 0 &&
                !settlingRef.current;

              const prevQAtSettle = quotexUserRef.current;
              const isMonotonicSettleUser =
                !prevQAtSettle ||
                persistedUser.wins + persistedUser.losses >=
                  prevQAtSettle.wins + prevQAtSettle.losses;

              if (Array.isArray(persistedUser.committedOpenTradeIds)) {
                for (const cid of persistedUser.committedOpenTradeIds) {
                  cloudCommittedOpenIdsRef.current.add(cid);
                }
              }

              if (noOtherCloudMutationsInFlight && isMonotonicSettleUser) {
                const pendingOpenSnapAtCommit = new Set(pendingCloudOpenIdsRef.current);
                const committedAtCommit = persistedUser.committedOpenTradeIds;
                quotexUserRef.current = persistedUser;
                setQuotexUser(persistedUser);
                setAccount((prev) => {
                  const availableAfterCommit = computeAvailableLiveBalance(
                    persistedUser.balance,
                    prev.accountMode === 'LIVE' ? prev.activeTrades : [],
                    pendingOpenSnapAtCommit,
                    committedAtCommit
                  );
                  if (
                    prev.liveBalance === availableAfterCommit &&
                    (prev.accountMode !== 'LIVE' || prev.balance === availableAfterCommit)
                  ) {
                    return prev;
                  }
                  const syncedState: AccountState = {
                    ...prev,
                    liveBalance: availableAfterCommit,
                    balance: prev.accountMode === 'LIVE' ? availableAfterCommit : prev.balance,
                    ledgerUpdatedAt: Math.max(prev.ledgerUpdatedAt ?? 0, confirmedAtMs),
                  };
                  accountRef.current = syncedState;
                  if (prev.accountMode === 'LIVE') {
                    liveLedgerRef.current = {
                      ...liveLedgerRef.current,
                      liveBalance: availableAfterCommit,
                    };
                  }
                  return syncedState;
                });
                setQuotexLeaderboardUsers((prev) => {
                  const idx = prev.findIndex((u) => u.uid === persistedUser.uid);
                  if (idx === -1) {
                    return [persistedUser, ...prev];
                  }
                  const next = [...prev];
                  next[idx] = persistedUser;
                  return next;
                });
                lastLocalLiveSettleAtRef.current = 0;
              } else {
                lastLocalLiveSettleAtRef.current = Math.max(
                  lastLocalLiveSettleAtRef.current,
                  confirmedAtMs
                );
              }

              if (
                job.curUser &&
                job.activeEmail &&
                pendingCloudSettlementIdsRef.current.size === 0
              ) {
                const currAccount = accountRef.current;
                const liveAvailableNow = computeAvailableLiveBalance(
                  persistedUser.balance,
                  currAccount.accountMode === 'LIVE' ? currAccount.activeTrades : [],
                  pendingCloudOpenIdsRef.current,
                  persistedUser.committedOpenTradeIds
                );
                const approvedMethods = recentDepositsRef.current
                  .filter((d) => d.status === 'APPROVED')
                  .map((d) => d.methodId)
                  .filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
                const liveActiveSig =
                  currAccount.accountMode === 'LIVE'
                    ? currAccount.activeTrades.map((t) => t.id).join(',')
                    : '';
                const nextLiveStateSig = `${currAccount.accountMode}:${liveAvailableNow}:${liveActiveSig}:${currAccount.closedTrades.length}`;
                // settle_trade_atomic already removed only the settled trade ID inside Postgres FOR UPDATE.
                // Never send pendingLiveTrades here or older SQL deployments will wipe concurrently opened trades.
                void syncSessionStateAtomicallyInSupabase({
                  uid: job.effectiveCloudUid,
                  email: job.activeEmail,
                  displayName: job.displayName,
                  country: job.country,
                  demoBalance: currAccount.demoBalance,
                  activeMode: currAccount.accountMode,
                  ledgerUpdatedAt: ledgerUpdatedAtRef.current,
                  depositedMethodIds: approvedMethods,
                })
                  .then((savedParent) => {
                    ensuredCloudAccountUidRef.current = job.effectiveCloudUid;
                    lastCloudSyncSigsRef.current.liveState = nextLiveStateSig;
                    lastSavedCloudLedgerAtRef.current = Math.max(
                      lastSavedCloudLedgerAtRef.current,
                      savedParent?.ledgerUpdatedAt ?? ledgerUpdatedAtRef.current
                    );
                  })
                  .catch(() => undefined);
              }
            }

            if (!staticHostDetectedRef.current || hasExternalApiBase()) {
              const lastSettledOut =
                settledOutputs.length > 0
                  ? pickMostAdvancedQuotexUser(settledOutputs) ?? settledOutputs[settledOutputs.length - 1]
                  : null;
              const lastOptOut =
                job.optimisticOutputs.length > 0
                  ? job.optimisticOutputs[job.optimisticOutputs.length - 1]
                  : null;
              const authoritativeUserSnapshot = lastSettledOut?.nextUser ?? (bypassDirectBrowserSettle ? undefined : lastOptOut?.nextUser);
              const settleBody = JSON.stringify({
                prices: { ...job.currentPrices, ...job.resolvedSymbolPrices },
                settledTrades: job.optimisticOutputs.map((s) => ({
                  id: s.nextTrade.id,
                  symbol: s.nextTrade.symbol,
                  entryPrice: s.nextTrade.entryPrice,
                  closePrice: s.nextTrade.exitPrice,
                  settledAt: s.nextTrade.settledAt ?? job.now,
                })),
                ...(authoritativeUserSnapshot
                  ? {
                      cloudSettledApplied: true,
                      cloudBalanceAfter: authoritativeUserSnapshot.balance,
                      cloudWins: authoritativeUserSnapshot.wins,
                      cloudLosses: authoritativeUserSnapshot.losses,
                      cloudTotalTurnover: authoritativeUserSnapshot.totalTurnover,
                      cloudClosedTrades: job.optimisticOutputs.map((s) =>
                        quotexTradeDocToClosedTrade(s.nextTrade)
                      ),
                    }
                  : {}),
              });
              const res = await apiFetch('/api/trades/settle', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: settleBody,
                ...(settleBody.length < 58_000 ? { keepalive: true } : {}),
              });
              const parsed = await parseApiResponse<AccountState>(res, 'Failed to settle trades.');
              if (parsed.ok && parsed.data) {
                if (bypassDirectBrowserSettle) {
                  for (const trade of job.expiredTrades) {
                    removePendingCloudTradeSync({
                      userId: job.curUser?.id ?? job.effectiveCloudUid,
                      email: job.activeEmail,
                      tradeId: trade.id,
                    });
                    confirmedCloudSettledIdsRef.current.add(trade.id);
                    pendingCloudSettlementIdsRef.current.delete(trade.id);
                    deductedLiveTradeIdsRef.current.delete(trade.id);
                    uncloudedOpenTradeIdsRef.current.delete(trade.id);
                  }
                  if (typeof parsed.data.ledgerUpdatedAt === 'number' && parsed.data.ledgerUpdatedAt > 0) {
                    lastConfirmedCloudUpdatedAtMsRef.current = Math.max(
                      lastConfirmedCloudUpdatedAtMsRef.current,
                      parsed.data.ledgerUpdatedAt
                    );
                    ledgerUpdatedAtRef.current = Math.max(
                      ledgerUpdatedAtRef.current,
                      parsed.data.ledgerUpdatedAt
                    );
                  }
                  lastLocalLiveSettleAtRef.current = 0;
                }
                if (getSupabaseConfig().configured && !supabaseDirectReadBlockedRef.current) {
                  applyServerMetadataOnly(parsed.data);
                } else {
                  applyAccountState(parsed.data, {
                    authoritativeMutation: true,
                    preserveLocalLiveBalance: !bypassDirectBrowserSettle,
                    preserveLocalClosedTrades: true,
                  });
                }
              } else if (parsed.isBackendUnavailable && !hasExternalApiBase()) {
                staticHostDetectedRef.current = true;
              }
            }

            if (
              getSupabaseConfig().configured &&
              job.effectiveCloudUid &&
              settledOutputs.length > 0
            ) {
              const boardDayKey = getUtcDayKey(Date.now() + clockOffsetMsRef.current);
              void loadDailyLeaderboardFromSupabaseSafe(boardDayKey)
                .then((res) => {
                  if (res.ok && res.entries.length > 0) {
                    commitDailyLeaderboardEntries(res.entries);
                  }
                })
                .catch(() => undefined);
            }
          } catch {
            // Keep failed Supabase settlements marked pending so flushPendingCloudTrades retries
            // and stale realtime snapshots cannot revert balance or remove trade history.
            if (getSupabaseConfig().configured) {
              showToast('error', 'Trade settlement sync delayed. Retrying safely in background.');
            } else {
              for (const t of job.expiredTrades) {
                pendingCloudSettlementIdsRef.current.delete(t.id);
              }
            }
          }
        });
    };

    const alignedNow = Date.now() + clockOffsetMsRef.current;
    const earliestExpiresAt = Math.min(...account.activeTrades.map((t) => t.expiresAt));
    const msUntilExpiry = Math.max(0, earliestExpiresAt - alignedNow + 2);
    const exactTimer = window.setTimeout(() => {
      runSettlementCheck();
    }, msUntilExpiry);
    const intervalTimer = window.setInterval(() => {
      runSettlementCheck();
    }, 1000);

    return () => {
      cancelled = true;
      window.clearTimeout(exactTimer);
      window.clearInterval(intervalTimer);
    };
  }, [
    account.activeTrades,
    apiFetch,
    applyAccountState,
    applyServerMetadataOnly,
    mergeLiveClosedTradesList,
    refreshLiveStateFromSupabase,
    settleExpiredTradesLocally,
  ]);

  const handleLivePrice = useCallback((symbol: AssetSymbol, price: number) => {
    setQuotes((prev) => {
      if (prev[symbol].price === price) return prev;
      return {
        ...prev,
        [symbol]: {
          ...prev[symbol],
          price,
        },
      };
    });
  }, []);

  const handleNavigateAuth = useCallback((mode: AuthMode, notice: string | null = null) => {
    setAuthMode(mode);
    setAuthNotice(notice);
    setActiveTab('auth');
  }, []);

  const handleNavigateProfile = useCallback(() => {
    if (user) {
      setAuthNotice(null);
      setActiveTab('profile');
      void refreshAccountState();
      void refreshWalletRequests();
    } else {
      handleNavigateAuth(
        'login',
        'Sign in or create an account to view your profile and complete ID verification.'
      );
    }
  }, [user, handleNavigateAuth, refreshAccountState, refreshWalletRequests]);

  const handleSelectTab = useCallback(
    (tab: NavTab) => {
      if (tab === 'deposit') {
        setWithdrawModalOpen(false);
        setDepositModalOpen(true);
        void refreshPaymentMethods();
        void refreshWalletRequests(true);
        if (getSupabaseConfig().configured && currentUserRef.current) {
          void refreshLiveStateFromSupabase();
        }
        return;
      }
      if (tab === 'withdraw') {
        setDepositModalOpen(false);
        setWithdrawModalOpen(true);
        void refreshPaymentMethods();
        void refreshWalletRequests(true);
        if (getSupabaseConfig().configured && currentUserRef.current) {
          void refreshLiveStateFromSupabase();
        }
        return;
      }
      if (tab === 'transactions') {
        setAuthNotice(null);
        setSettingsOpen(false);
        setActiveTab(tab);
        void refreshWalletRequests(true);
        if (getSupabaseConfig().configured && currentUserRef.current) {
          void refreshLiveStateFromSupabase();
        }
        return;
      }
      if (tab === 'leaderboard') {
        setAuthNotice(null);
        setSettingsOpen(false);
        const willOpen = activeTab !== 'trade' || !leaderboardOpen;
        if (activeTab !== 'trade') {
          setActiveTab('trade');
          setLeaderboardOpen(true);
        } else {
          setLeaderboardOpen((prev) => !prev);
        }
        if (willOpen) {
          void refreshAccountState();
        }
        return;
      }
      if (tab === 'profile') {
        setSettingsOpen(false);
        handleNavigateProfile();
        return;
      }
      if (tab !== 'auth') {
        setAuthNotice(null);
      }
      setSettingsOpen(false);
      setActiveTab(tab);
    },
    [
      activeTab,
      handleNavigateProfile,
      leaderboardOpen,
      refreshAccountState,
      refreshLiveStateFromSupabase,
      refreshPaymentMethods,
      refreshWalletRequests,
    ]
  );

  const saveAccountIfRemembered = useCallback(
    (profile: UserProfile, rememberMe: boolean) => {
      if (!rememberMe) return;
      const updated = upsertSavedAccount({
        userId: profile.id,
        fullName: profile.fullName,
        email: profile.email,
        savedAt: Date.now(),
      });
      setSavedAccounts(updated);
    },
    []
  );

  const resetLiveSessionStateForUserSwitch = useCallback(
    (
      nextUserId: string,
      nextDemoLedger: LocalDemoLedger,
      options?: { clearFirebaseAuth?: boolean }
    ) => {
      if (options?.clearFirebaseAuth) {
        firebaseIdTokenRef.current = null;
        setFirebaseIdToken(null);
        firebaseUidRef.current = null;
        setFirebaseActiveUser(null);
        if (auth.currentUser) {
          void signOut(auth).catch(() => undefined);
        }
      }
      clearInMemoryPendingCloudTradeSync();
      settledTradeIdsRef.current.clear();
      confirmedCloudSettledIdsRef.current.clear();
      pendingCloudSettlementIdsRef.current.clear();
      pendingCloudOpenIdsRef.current.clear();
      inFlightOpenPromisesRef.current.clear();
      deductedLiveTradeIdsRef.current.clear();
      cloudCommittedOpenIdsRef.current.clear();
      uncloudedOpenTradeIdsRef.current.clear();
      failedOpenTradeIdsRef.current.clear();
      pendingOptimisticTradesRef.current.clear();
      lastLocalLiveSettleAtRef.current = 0;
      lastLocalLiveOpenAtRef.current = 0;
      lastConfirmedCloudUpdatedAtMsRef.current = 0;
      ledgerUpdatedAtRef.current = 0;
      lastSavedCloudLedgerAtRef.current = 0;
      ensuredCloudAccountUidRef.current = null;
      quotexHydratedUidRef.current = null;
      quotexServerMissingUidRef.current = null;
      quotexInitAttemptedUidRef.current = null;
      quotexSubsLoadedUidRef.current = null;
      lastHealedLeaderboardSigRef.current = '';
      lastCloudSyncSigsRef.current = {
        deposits: '',
        withdrawals: '',
        liveTransactions: '',
        closedTrades: '',
        leaderboard: '',
        pendingTrades: '',
        liveState: '',
      };
      quotexUserRef.current = null;
      setQuotexUser(null);
      quotexTradesRef.current = [];
      setQuotexTrades([]);
      setDailyBalances([]);
      latestLiveClosedTradesRef.current = [];
      liveLedgerRef.current = {
        liveBalance: 0,
        activeTrades: [],
        closedTrades: [],
        transactions: [],
      };
      if (walletRequestsOwnerRef.current !== nextUserId) {
        setRecentDeposits([]);
        setRecentWithdrawals([]);
      }
      walletRequestsOwnerRef.current = nextUserId;
      accountStateOwnerRef.current = nextUserId;
      liveBalanceLoadedRef.current = false;
      setLiveBalanceLoaded(false);
      quotexAccountModeRef.current = 'DEMO';
      setAccount((prev) => {
        const updated: AccountState = {
          ...prev,
          accountMode: 'DEMO',
          balance: nextDemoLedger.demoBalance,
          demoBalance: nextDemoLedger.demoBalance,
          liveBalance: 0,
          activeTrades: nextDemoLedger.activeTrades,
          closedTrades: nextDemoLedger.closedTrades,
          transactions: nextDemoLedger.transactions,
          ledgerUpdatedAt: 0,
        };
        accountRef.current = updated;
        return updated;
      });
    },
    []
  );

  const handleLogin = async (
    email: string,
    password: string,
    rememberMe: boolean
  ): Promise<LoginSubmitResult> => {
    pendingLoginRememberMeRef.current = rememberMe;
    const res = await apiAuthFetchWithRetry('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe }),
    });
    const parsed = await parseApiResponse<
      Partial<OtpChallengePrompt> & {
        error?: string;
        otpRequired?: boolean;
        token?: string;
        user?: UserProfile;
        state?: AccountState;
      }
    >(res, 'Unable to sign in.');
    const json = parsed.data;
    if (!parsed.ok || !json) {
      throw new Error(parsed.error ?? 'Unable to sign in.');
    }
    if (json.otpRequired === false && json.user && json.token) {
      const loginEpoch = ++authRequestEpochRef.current;
      hasExplicitlyLoggedOutRef.current = false;
      writeExplicitLogoutFlag(false);
      hasHydratedUserAccountRef.current = false;
      authTokenRef.current = json.token;
      persistActiveSession(json.token, json.user);
      const scopedDemo = switchDemoLedgerOwner(json.user.id);
      resetLiveSessionStateForUserSwitch(json.user.id, scopedDemo, {
        clearFirebaseAuth: true,
      });
      currentUserRef.current = json.user;
      applyInitialAccountHint(json.user, json.state);
      setIsHydratingAccount(true);
      setUser(json.user);
      saveAccountIfRemembered(json.user, rememberMe);
      try {
        const hydratedFromBrowserCloud = await hydrateUserFromSupabase(json.user, {
          liveBalance: json.state?.liveBalance,
          demoBalance: json.state?.demoBalance,
          accountMode: json.state?.accountMode,
          closedTradesCount: json.state?.closedTrades?.length,
        });
        if (hasExplicitlyLoggedOutRef.current || authRequestEpochRef.current !== loginEpoch) {
          return { otpRequired: false };
        }
        if (json.state) {
          if (getSupabaseConfig().configured && hydratedFromBrowserCloud) {
            applyServerMetadataOnly(json.state);
          } else {
            applyAccountState(json.state, { authoritativeMutation: true });
          }
        }
      } finally {
        setIsHydratingAccount(false);
      }
      const redirectToProfile = Boolean(authNotice);
      setAuthNotice(null);
      setActiveTab(redirectToProfile ? 'profile' : 'trade');
      void refreshWalletRequests();
      return { otpRequired: false };
    }
    if (!json.otpRequired || !json.challengeToken || !json.maskedEmail) {
      throw new Error(parsed.error ?? 'Failed to send login OTP.');
    }
    return {
      otpRequired: true,
      prompt: {
        challengeToken: json.challengeToken,
        maskedEmail: json.maskedEmail,
        expiresInSeconds: json.expiresInSeconds ?? 300,
        resendCooldownSeconds: json.resendCooldownSeconds ?? 30,
        deliveryMode: json.deliveryMode ?? 'PREVIEW_ONLY',
        provider: json.provider ?? 'NONE',
        emailError: json.emailError,
      },
    };
  };

  const handleVerifyLoginOtp = async (challengeToken: string, otpCode: string) => {
    const res = await apiAuthFetchWithRetry('/api/auth/login/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeToken, otpCode }),
    });
    const parsed = await parseApiResponse<{
      error?: string;
      token?: string;
      user?: UserProfile;
      state?: AccountState;
    }>(res, 'Invalid OTP code.');
    const json = parsed.data;
    if (!parsed.ok || !json?.user || !json.token) {
      throw new Error(parsed.error ?? 'Invalid OTP code.');
    }
    const verifyEpoch = ++authRequestEpochRef.current;
    hasExplicitlyLoggedOutRef.current = false;
    writeExplicitLogoutFlag(false);
    hasHydratedUserAccountRef.current = false;
    authTokenRef.current = json.token;
    persistActiveSession(json.token, json.user);
    const scopedDemo = switchDemoLedgerOwner(json.user.id);
    resetLiveSessionStateForUserSwitch(json.user.id, scopedDemo, {
      clearFirebaseAuth: true,
    });
    currentUserRef.current = json.user;
    applyInitialAccountHint(json.user, json.state);
    setIsHydratingAccount(true);
    setUser(json.user);
    saveAccountIfRemembered(json.user, pendingLoginRememberMeRef.current);
    try {
      const hydratedFromBrowserCloud = await hydrateUserFromSupabase(json.user, {
        liveBalance: json.state?.liveBalance,
        demoBalance: json.state?.demoBalance,
        accountMode: json.state?.accountMode,
        closedTradesCount: json.state?.closedTrades?.length,
      });
      if (hasExplicitlyLoggedOutRef.current || authRequestEpochRef.current !== verifyEpoch) {
        return;
      }
      if (json.state) {
        if (getSupabaseConfig().configured && hydratedFromBrowserCloud) {
          applyServerMetadataOnly(json.state);
        } else {
          applyAccountState(json.state, { authoritativeMutation: true });
        }
      }
    } finally {
      setIsHydratingAccount(false);
    }
    const redirectToProfile = Boolean(authNotice);
    setAuthNotice(null);
    setActiveTab(redirectToProfile ? 'profile' : 'trade');
    void refreshWalletRequests();
  };

  const handleResendLoginOtp = async (challengeToken: string): Promise<OtpChallengePrompt> => {
    const res = await apiAuthFetchWithRetry('/api/auth/login/resend-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeToken }),
    });
    const parsed = await parseApiResponse<
      Partial<OtpChallengePrompt> & {
        error?: string;
        otpRequired?: boolean;
      }
    >(res, 'Unable to resend OTP code.');
    const json = parsed.data;
    if (!parsed.ok || !json?.challengeToken || !json.maskedEmail) {
      throw new Error(parsed.error ?? 'Unable to resend OTP code.');
    }
    return {
      challengeToken: json.challengeToken,
      maskedEmail: json.maskedEmail,
      expiresInSeconds: json.expiresInSeconds ?? 300,
      resendCooldownSeconds: json.resendCooldownSeconds ?? 30,
      deliveryMode: json.deliveryMode ?? 'PREVIEW_ONLY',
      provider: json.provider ?? 'NONE',
      emailError: json.emailError,
    };
  };

  const handleRequestPasswordReset = async (email: string): Promise<OtpChallengePrompt> => {
    const res = await apiAuthFetchWithRetry('/api/auth/forgot-password/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const parsed = await parseApiResponse<Partial<OtpChallengePrompt> & { error?: string }>(
      res,
      'Unable to start password reset.'
    );
    const json = parsed.data;
    if (!parsed.ok || !json?.challengeToken || !json.maskedEmail) {
      throw new Error(parsed.error ?? 'Unable to start password reset.');
    }
    return {
      challengeToken: json.challengeToken,
      maskedEmail: json.maskedEmail,
      expiresInSeconds: json.expiresInSeconds ?? 300,
      resendCooldownSeconds: json.resendCooldownSeconds ?? 30,
      deliveryMode: json.deliveryMode ?? 'PREVIEW_ONLY',
      provider: json.provider ?? 'NONE',
      emailError: json.emailError,
    };
  };

  const handleVerifyPasswordReset = async (params: {
    challengeToken: string;
    otpCode: string;
    newPassword: string;
    confirmPassword: string;
  }): Promise<{ email: string; message: string }> => {
    const res = await apiAuthFetchWithRetry('/api/auth/forgot-password/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const parsed = await parseApiResponse<{
      ok?: boolean;
      email?: string;
      message?: string;
      error?: string;
    }>(res, 'Unable to update password.');
    if (!parsed.ok || !parsed.data?.ok) {
      throw new Error(parsed.error ?? 'Unable to update password.');
    }
    return {
      email: parsed.data.email ?? '',
      message:
        parsed.data.message ??
        'Your password has been updated. You can now log in with your new password.',
    };
  };

  const handleRemoveSavedAccount = useCallback((userId: string) => {
    setSavedAccounts(removeSavedAccount(userId));
  }, []);

  const handleSignup = async (params: {
    fullName: string;
    email: string;
    password: string;
    confirmPassword: string;
    country: string;
    rememberMe: boolean;
  }) => {
    const currentAttr = referralAttribution ?? loadStoredReferralAttribution();
    const res = await apiAuthFetchWithRetry('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...params,
        referralCode: currentAttr?.partnerCode,
        campaignSlug: currentAttr?.campaignSlug,
      }),
    });
    const parsed = await parseApiResponse<{
      error?: string;
      token?: string;
      user?: UserProfile;
      state?: AccountState;
    }>(res, 'Failed to create account.');
    const json = parsed.data;
    if (!parsed.ok || !json?.user || !json.token) {
      throw new Error(parsed.error ?? 'Failed to create account.');
    }
    const signupEpoch = ++authRequestEpochRef.current;
    hasExplicitlyLoggedOutRef.current = false;
    writeExplicitLogoutFlag(false);
    hasHydratedUserAccountRef.current = false;
    authTokenRef.current = json.token;
    persistActiveSession(json.token, json.user);
    const scopedDemo = switchDemoLedgerOwner(json.user.id);
    resetLiveSessionStateForUserSwitch(json.user.id, scopedDemo, {
      clearFirebaseAuth: true,
    });
    currentUserRef.current = json.user;
    applyInitialAccountHint(json.user, json.state);
    setIsHydratingAccount(true);
    setUser(json.user);
    saveAccountIfRemembered(json.user, params.rememberMe);
    saveStoredReferralAttribution(null);
    setReferralAttribution(null);
    try {
      // Atomically create & hydrate Supabase profiles row BEFORE rendering terminal (demo_balance: 10000, live_balance: 0, role: 'user')
      await ensureSupabaseUserInitialized({
        uid: json.user.id,
        email: json.user.email,
        emailVerified: true,
        displayName: json.user.fullName,
        country: json.user.country,
        seedInitialBalance: 0,
        seedDemoBalance: scopedDemo.demoBalance,
      }).catch(() => null);
      if (hasExplicitlyLoggedOutRef.current || authRequestEpochRef.current !== signupEpoch) {
        return;
      }
      const hydratedFromBrowserCloud = await hydrateUserFromSupabase(json.user, {
        liveBalance: json.state?.liveBalance,
        demoBalance: json.state?.demoBalance,
        accountMode: json.state?.accountMode,
        closedTradesCount: json.state?.closedTrades?.length,
      });
      if (hasExplicitlyLoggedOutRef.current || authRequestEpochRef.current !== signupEpoch) {
        return;
      }
      if (json.state) {
        if (getSupabaseConfig().configured && hydratedFromBrowserCloud) {
          applyServerMetadataOnly(json.state);
        } else {
          applyAccountState(json.state, { authoritativeMutation: true });
        }
      }
    } finally {
      setIsHydratingAccount(false);
    }
    setAuthNotice(null);
    setActiveTab('profile');
    void refreshWalletRequests();
  };

  const handleGoogleLogin = async (rememberMe: boolean) => {
    const browserInfo = detectInAppBrowser();
    if (browserInfo.isInApp) {
      throw new Error(
        `Google sign-in is blocked inside ${browserInfo.label || 'this in-app browser'}. Please log in with Email & Password here, or copy the link and open it in ${browserInfo.recommendedBrowser}.`
      );
    }
    let credential;
    try {
      credential = await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      const parsedError = parseFirebaseGoogleAuthError(err, host, firebaseConfig.projectId);
      throw new Error(parsedError.message);
    }

    const idToken = await credential.user.getIdToken();
    const googleEpoch = ++authRequestEpochRef.current;
    hasExplicitlyLoggedOutRef.current = false;
    writeExplicitLogoutFlag(false);
    firebaseIdTokenRef.current = idToken;
    setFirebaseIdToken(idToken);
    firebaseUidRef.current = credential.user.uid;
    ledgerUpdatedAtRef.current = 0;
    lastSavedCloudLedgerAtRef.current = 0;
    ensuredCloudAccountUidRef.current = null;
    latestLiveClosedTradesRef.current = [];
    lastCloudSyncSigsRef.current = {
      deposits: '',
      withdrawals: '',
      liveTransactions: '',
      closedTrades: '',
      leaderboard: '',
      pendingTrades: '',
      liveState: '',
    };
    const currentAttr = referralAttribution ?? loadStoredReferralAttribution();
    const res = await apiFetch('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken,
        rememberMe,
        referralCode: currentAttr?.partnerCode,
        campaignSlug: currentAttr?.campaignSlug,
      }),
    });
    if (hasExplicitlyLoggedOutRef.current || authRequestEpochRef.current !== googleEpoch) {
      return;
    }
    const parsed = await parseApiResponse<{
      error?: string;
      token?: string;
      user?: UserProfile;
      state?: AccountState;
    }>(res, 'Google authentication failed.');
    if (hasExplicitlyLoggedOutRef.current || authRequestEpochRef.current !== googleEpoch) {
      return;
    }
    if (parsed.isBackendUnavailable && credential.user.email) {
      const fbUser = credential.user;
      const fallbackProfile: UserProfile = {
        id: fbUser.uid,
        fullName: fbUser.displayName?.trim() || fbUser.email!.split('@')[0] || 'Google Trader',
        email: fbUser.email!,
        country: 'Global',
        phone: fbUser.phoneNumber ?? '',
        dateOfBirth: '',
        createdAt: Date.now(),
        kycStatus: 'UNVERIFIED',
        kycSubmission: null,
      };
      const sameWalletOwner = walletRequestsOwnerRef.current === fallbackProfile.id;
      accountStateOwnerRef.current = fallbackProfile.id;
      walletRequestsOwnerRef.current = fallbackProfile.id;
      if (!sameWalletOwner) {
        setRecentDeposits([]);
        setRecentWithdrawals([]);
      }
      hasHydratedUserAccountRef.current = false;
      const scopedFallbackDemo = switchDemoLedgerOwner(fallbackProfile.id);
      resetLiveSessionStateForUserSwitch(fallbackProfile.id, scopedFallbackDemo, {
        clearFirebaseAuth: false,
      });
      currentUserRef.current = fallbackProfile;
      setIsHydratingAccount(true);
      setUser(fallbackProfile);
      saveAccountIfRemembered(fallbackProfile, rememberMe);
      try {
        await hydrateUserFromSupabase(fallbackProfile);
      } finally {
        setIsHydratingAccount(false);
      }
      if (hasExplicitlyLoggedOutRef.current || authRequestEpochRef.current !== googleEpoch) {
        return;
      }
      setAuthNotice(null);
      setActiveTab('trade');
      void hydratePublicSupabaseFallback();
      return;
    }

    const json = parsed.data;
    if (!parsed.ok || !json?.user || !json.token) {
      throw new Error(parsed.error ?? 'Google authentication failed.');
    }
    authTokenRef.current = json.token;
    persistActiveSession(json.token, json.user);
    hasHydratedUserAccountRef.current = false;
    const scopedGoogleDemo = switchDemoLedgerOwner(json.user.id);
    resetLiveSessionStateForUserSwitch(json.user.id, scopedGoogleDemo, {
      clearFirebaseAuth: false,
    });
    currentUserRef.current = json.user;
    applyInitialAccountHint(json.user, json.state);
    setIsHydratingAccount(true);
    setUser(json.user);
    saveAccountIfRemembered(json.user, rememberMe);
    saveStoredReferralAttribution(null);
    setReferralAttribution(null);
    try {
      const hydratedFromBrowserCloud = await hydrateUserFromSupabase(json.user, {
        liveBalance: json.state?.liveBalance,
        demoBalance: json.state?.demoBalance,
        accountMode: json.state?.accountMode,
        closedTradesCount: json.state?.closedTrades?.length,
      });
      if (hasExplicitlyLoggedOutRef.current || authRequestEpochRef.current !== googleEpoch) {
        return;
      }
      if (json.state) {
        if (getSupabaseConfig().configured && hydratedFromBrowserCloud) {
          applyServerMetadataOnly(json.state);
        } else {
          applyAccountState(json.state, { authoritativeMutation: true });
        }
      }
    } finally {
      setIsHydratingAccount(false);
    }
    setAuthNotice(null);
    setActiveTab('trade');
    void refreshWalletRequests();
  };

  const handleLogout = async () => {
    const logoutEpoch = ++authRequestEpochRef.current;
    hasExplicitlyLoggedOutRef.current = true;
    writeExplicitLogoutFlag(true);
    // Initiate server logout BEFORE clearing authTokenRef so the Bearer token is included for revocation
    const logoutRequestPromise = apiFetch('/api/auth/logout', { method: 'POST' });

    authTokenRef.current = null;
    persistActiveSession(null, null);
    firebaseIdTokenRef.current = null;
    setFirebaseIdToken(null);
    firebaseUidRef.current = null;
    setFirebaseActiveUser(null);
    setIsHydratingAccount(false);
    liveBalanceLoadedRef.current = false;
    setLiveBalanceLoaded(false);
    hasHydratedUserAccountRef.current = false;
    accountStateOwnerRef.current = null;
    walletRequestsOwnerRef.current = null;
    currentUserRef.current = null;
    clearInMemoryPendingCloudTradeSync();
    const guestDemo = switchDemoLedgerOwner(null);
    liveLedgerRef.current = {
      liveBalance: 0,
      activeTrades: [],
      closedTrades: [],
      transactions: [],
    };
    setAccount((prev) => {
      const updated: AccountState = {
        ...prev,
        accountMode: 'DEMO',
        balance: guestDemo.demoBalance,
        demoBalance: guestDemo.demoBalance,
        liveBalance: 0,
        activeTrades: guestDemo.activeTrades,
        closedTrades: guestDemo.closedTrades,
        transactions: guestDemo.transactions,
      };
      accountRef.current = updated;
      return updated;
    });
    ledgerUpdatedAtRef.current = 0;
    lastSavedCloudLedgerAtRef.current = 0;
    lastLocalLiveSettleAtRef.current = 0;
    ensuredCloudAccountUidRef.current = null;
    quotexHydratedUidRef.current = null;
    quotexServerMissingUidRef.current = null;
    quotexInitAttemptedUidRef.current = null;
    settledTradeIdsRef.current.clear();
    confirmedCloudSettledIdsRef.current.clear();
    pendingCloudSettlementIdsRef.current.clear();
    pendingCloudOpenIdsRef.current.clear();
    inFlightOpenPromisesRef.current.clear();
    deductedLiveTradeIdsRef.current.clear();
    cloudCommittedOpenIdsRef.current.clear();
    uncloudedOpenTradeIdsRef.current.clear();
    failedOpenTradeIdsRef.current.clear();
    setQuotexUser(null);
    setQuotexTrades([]);
    setDailyBalances([]);
    latestLiveClosedTradesRef.current = [];
    lastLocalLiveOpenAtRef.current = 0;
    lastConfirmedCloudUpdatedAtMsRef.current = 0;
    lastCloudSyncSigsRef.current = {
      deposits: '',
      withdrawals: '',
      liveTransactions: '',
      closedTrades: '',
      leaderboard: '',
      pendingTrades: '',
      liveState: '',
    };
    setRecentDeposits([]);
    setRecentWithdrawals([]);
    clearPersistedAdminSnapshot();
    setAdminStats(null);
    setAdminDeposits([]);
    setAdminWithdrawals([]);
    setAdminTraders([]);
    setAdminBonusCodes([]);
    setAdminAffiliateData(null);
    setAdminEmailStatus(null);
    setAdminEmailOutbox([]);
    setUser(null);
    setAuthMode('login');
    setDemoAccessGranted(false);
    setActiveTab('trade');

    await Promise.all([
      logoutRequestPromise
        .then(async (res) => {
          if (authRequestEpochRef.current !== logoutEpoch) return;
          const parsed = await parseApiResponse<{ state?: AccountState }>(res, 'Logout failed.');
          if (parsed.ok && parsed.data?.state && authRequestEpochRef.current === logoutEpoch) {
            if (getSupabaseConfig().configured) {
              applyServerMetadataOnly(parsed.data.state);
            } else {
              applyAccountState(parsed.data.state);
            }
          }
        })
        .catch(() => undefined),
      signOut(auth).catch(() => undefined),
    ]);
    if (authRequestEpochRef.current === logoutEpoch) {
      void refreshWalletRequests();
    }
  };

  const handleUpdateProfile = async (params: {
    fullName: string;
    country: string;
    phone: string;
    dateOfBirth: string;
  }) => {
    const res = await apiFetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const parsed = await parseApiResponse<{ error?: string; user?: UserProfile }>(
      res,
      'Failed to update profile.'
    );
    if (!parsed.ok || !parsed.data?.user) {
      throw new Error(parsed.error ?? 'Failed to update profile.');
    }
    setUser(parsed.data.user);
    persistActiveSession(authTokenRef.current, parsed.data.user);
  };

  const handleUpdateAvatar = async (avatarUrl: string | null) => {
    const res =
      avatarUrl === null
        ? await apiFetch('/api/profile/avatar', { method: 'DELETE' })
        : await apiFetch('/api/profile/avatar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ avatarUrl }),
          });
    const parsed = await parseApiResponse<{ error?: string; user?: UserProfile }>(
      res,
      'Failed to update profile photo.'
    );
    if (!parsed.ok || !parsed.data?.user) {
      throw new Error(parsed.error ?? 'Failed to update profile photo.');
    }
    setUser(parsed.data.user);
    persistActiveSession(authTokenRef.current, parsed.data.user);
  };

  const handleSubmitVerification = async (params: {
    documentType: IdDocumentType;
    documentNumber: string;
    issuingCountry: string;
    frontPhotoDataUrl: string;
    backPhotoDataUrl: string;
  }) => {
    const res = await apiFetch('/api/profile/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const parsed = await parseApiResponse<{
      error?: string;
      user?: UserProfile;
      kycCloudSaved?: boolean;
      kycCloudReason?: string;
    }>(res, 'Failed to submit ID verification.');
    if (!parsed.ok || !parsed.data?.user) {
      throw new Error(parsed.error ?? 'Failed to submit ID verification.');
    }
    const updatedUser = parsed.data.user;
    setUser(updatedUser);
    persistActiveSession(authTokenRef.current, updatedUser);
    if (getSupabaseConfig().configured && parsed.data.kycCloudSaved === false) {
      const fallbackSaved = await saveKycRegistryToSupabase({
        userId: updatedUser.id,
        email: updatedUser.email,
        kycStatus: updatedUser.kycStatus,
        documentType: updatedUser.kycSubmission?.documentType,
        maskedDocumentNumber: updatedUser.kycSubmission?.maskedDocumentNumber,
        issuingCountry: updatedUser.kycSubmission?.issuingCountry,
        verifiedAt: updatedUser.kycSubmission?.submittedAt,
        hasFrontPhoto: updatedUser.kycSubmission?.hasFrontPhoto,
        hasBackPhoto: updatedUser.kycSubmission?.hasBackPhoto,
        hasDocumentFile: updatedUser.kycSubmission?.hasDocumentFile,
        frontMime: updatedUser.kycSubmission?.frontMime,
        backMime: updatedUser.kycSubmission?.backMime,
        frontDataUrl: params.frontPhotoDataUrl,
        backDataUrl: params.backPhotoDataUrl,
      }).catch(() => false);
      if (!fallbackSaved) {
        console.warn('[kyc-upload] Both server and browser cloud photo backups failed:', parsed.data.kycCloudReason);
      }
    }
    setAdminTraders((prev) =>
      mergeTraderFromCloudEmail(prev, [
        {
          id: updatedUser.id,
          email: updatedUser.email,
          fullName: updatedUser.fullName,
          country: updatedUser.country,
          phone: updatedUser.phone,
          dateOfBirth: updatedUser.dateOfBirth,
          kycStatus: updatedUser.kycStatus,
          kycSubmission: updatedUser.kycSubmission,
        },
      ])
    );
  };

  const handlePlaceTrade = useCallback(
    (direction: TradeDirection) => {
      if (isSubmittingTradeRef.current) {
        return Promise.resolve();
      }
      primeTradeAudio();
      setTradeError(null);

      const snapshotAccount = accountRef.current;
      const mode = snapshotAccount.accountMode;
      const currentModeBalance =
        mode === 'DEMO' ? snapshotAccount.demoBalance : snapshotAccount.liveBalance;
      const entryPrice = quotesRef.current[selectedSymbol].price;
      const marketEnabled = isOtcSymbol(selectedSymbol)
        ? (otcControls[selectedSymbol]?.enabled ?? true)
        : true;

      const clientNowMs = Date.now();
      const serverAlignedNowMs = clientNowMs + clockOffsetMsRef.current;
      const isClockMode = expiryModeRef.current === 'clock';
      const resolvedClock = isClockMode
        ? resolveClockExpiryFromSelection({
            nowMs: serverAlignedNowMs,
            selectedExpiresAtMs: selectedClockExpiryMsRef.current,
          })
        : null;
      const effectiveDurationSeconds: ExpirationSeconds = resolvedClock
        ? resolvedClock.durationSeconds
        : durationSeconds;
      const effectiveExpiresAt: number = resolvedClock
        ? resolvedClock.expiresAtMs
        : serverAlignedNowMs + durationSeconds * 1000;

      const orderCheck = validateTradeOrder({
        symbol: selectedSymbol,
        direction,
        amount: investment,
        durationSeconds: effectiveDurationSeconds,
        expiresAt: resolvedClock ? effectiveExpiresAt : undefined,
        nowMs: serverAlignedNowMs,
        entryPrice,
        balance: currentModeBalance,
        marketEnabled,
        forexMarketOpen,
      });
      if (!orderCheck.valid) {
        setTradeError(orderCheck.error);
        showToast('error', orderCheck.error);
        return Promise.resolve();
      }

      isSubmittingTradeRef.current = true;

      const payoutPct = payouts[selectedSymbol] ?? ASSET_MAP[selectedSymbol].payoutPercent;
      const localTrade: ActiveTrade = {
        id: generateClientTradeId(serverAlignedNowMs),
        symbol: selectedSymbol,
        pair: ASSET_MAP[selectedSymbol].pair,
        direction,
        amount: Math.round(investment * 100) / 100,
        payoutPercent: payoutPct,
        entryPrice,
        openedAt: serverAlignedNowMs,
        expiresAt: effectiveExpiresAt,
        durationSeconds: effectiveDurationSeconds,
        stakeDeducted: true,
      };
      if (mode === 'LIVE') {
        deductedLiveTradeIdsRef.current.add(localTrade.id);
      }

      const optimisticNext = applyOptimisticTradeToState(accountRef.current, localTrade);
      accountRef.current = optimisticNext;
      setAccount((prev) => {
        const next = applyOptimisticTradeToState(prev, localTrade);
        accountRef.current = next;
        return next;
      });

      if (platformSettings.soundEnabled) {
        playTradeSound(direction);
      }

      // DEMO trades persist purely in localStorage with 0 backend/Firestore calls
      if (mode === 'DEMO') {
        syncDemoLedger({
          demoBalance: optimisticNext.demoBalance,
          activeTrades: optimisticNext.activeTrades,
          closedTrades: optimisticNext.closedTrades,
          transactions: optimisticNext.transactions,
        });
        isSubmittingTradeRef.current = false;
        return Promise.resolve();
      }

      liveLedgerRef.current = {
        liveBalance: optimisticNext.liveBalance,
        activeTrades: optimisticNext.activeTrades,
        closedTrades: optimisticNext.closedTrades,
        transactions: optimisticNext.transactions,
      };
      if (isAdminRouteRef.current && currentUserRef.current?.email) {
        setAdminTraders((prev) =>
          mergeTraderFromCloudEmail(prev, [
            {
              id: currentUserRef.current!.id,
              email: currentUserRef.current!.email,
              fullName: currentUserRef.current!.fullName,
              country: currentUserRef.current!.country,
              activeMode: 'LIVE',
              liveBalance: optimisticNext.liveBalance,
            },
          ])
        );
      }

      const activeFb = firebaseActiveUserRef.current;
      const effectiveCloudUid = activeFb?.uid ?? currentUserRef.current?.id ?? null;
      if (effectiveCloudUid) {
        pendingCloudOpenIdsRef.current.add(localTrade.id);
        lastLocalLiveOpenAtRef.current = Math.max(lastLocalLiveOpenAtRef.current + 1, serverAlignedNowMs);
        ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current + 1, serverAlignedNowMs);
      }

      const backendAvailableOnStart = !(staticHostDetectedRef.current && !hasExternalApiBase());
      if (backendAvailableOnStart) {
        pendingOptimisticTradesRef.current.set(localTrade.id, {
          trade: localTrade,
          accountMode: mode,
        });
      }

      // Release button lock immediately for 0ms instant placement.
      // Run open_live_trade_atomic directly (Postgres FOR UPDATE locks per user in ~1ms)
      // so 13+ rapid trades finish in <1s instead of stalling behind a 13-deep serial queue.
      isSubmittingTradeRef.current = false;

      let resolveOwnOpen: ((ok: boolean) => void) | null = null;
      if (effectiveCloudUid) {
        const ownOpenPromise = new Promise<boolean>((resolve) => {
          resolveOwnOpen = resolve;
        });
        inFlightOpenPromisesRef.current.set(localTrade.id, ownOpenPromise);
      }

      const task = (async () => {
          let cloudOpenSucceeded = false;
          let cloudOpenBalanceAfter: number | undefined;
          let cloudOpenUpdatedAt: number | undefined;

          const canUseBackendForOpen = !(staticHostDetectedRef.current && !hasExternalApiBase());
          const bypassDirectBrowserOpen =
            canUseBackendForOpen &&
            (supabaseDirectReadBlockedRef.current || isSupabaseAnonBlocked());

          if (effectiveCloudUid && !bypassDirectBrowserOpen) {
            try {
              const tradeEmail = currentUserRef.current?.email || activeFb?.email || undefined;
              const tradeDisplayName = currentUserRef.current?.fullName || activeFb?.displayName || 'Trader';
              const tradeCountry = currentUserRef.current?.country || 'BD';
              const knownResolvedUid = quotexUserRef.current?.uid || undefined;
              let openRes = await openLiveTradeInSupabase({
                uid: effectiveCloudUid,
                knownResolvedUid,
                amount: localTrade.amount,
                displayName: tradeDisplayName,
                country: tradeCountry,
                email: tradeEmail,
                emailVerified: true,
                seedInitialBalance: snapshotAccount.liveBalance,
                tradeId: localTrade.id,
                pendingTrade: localTrade,
              });
              // One fast idempotent retry for transient hiccups during rapid multi-trade bursts
              if (!openRes.ok && openRes.reason === 'UNAVAILABLE') {
                await new Promise<void>((resolve) => window.setTimeout(resolve, 200));
                openRes = await openLiveTradeInSupabase({
                  uid: effectiveCloudUid,
                  knownResolvedUid,
                  amount: localTrade.amount,
                  displayName: tradeDisplayName,
                  country: tradeCountry,
                  email: tradeEmail,
                  emailVerified: true,
                  seedInitialBalance: snapshotAccount.liveBalance,
                  tradeId: localTrade.id,
                  pendingTrade: localTrade,
                });
              }
              if (
                !openRes.ok &&
                openRes.reason === 'INSUFFICIENT_BALANCE' &&
                openRes.currentBalance < localTrade.amount &&
                snapshotAccount.liveBalance >= localTrade.amount &&
                shouldBackfillUntradedCloudBalance({
                  cloudLiveBalance: openRes.currentBalance,
                  cloudWins: quotexUserRef.current?.wins ?? 0,
                  cloudLosses: quotexUserRef.current?.losses ?? 0,
                  cloudTotalTurnover: quotexUserRef.current?.totalTurnover ?? 0,
                  cloudClosedTradesCount: quotexTradesRef.current.length,
                  cloudPendingLiveTradesCount: 0,
                  cloudOpenedTradeIdsCount: quotexUserRef.current?.openedTradeIdsCount ?? 0,
                  hasLegacySeedAlreadyApplied: quotexUserRef.current?.hasLegacySeedApplied ?? false,
                  hasActiveCloudWithdrawals: recentWithdrawalsRef.current.some(
                    (w) => w.status !== 'REJECTED'
                  ),
                  authoritativeLocalLiveBalance: snapshotAccount.liveBalance,
                  localClosedTradesCount: snapshotAccount.closedTrades.length,
                })
              ) {
                const synced = await syncAuthoritativeBalanceToSupabaseUser({
                  targetUid: effectiveCloudUid,
                  email: tradeEmail,
                  balance: snapshotAccount.liveBalance,
                  knownCloudBalance: openRes.currentBalance,
                  displayName: tradeDisplayName,
                  country: tradeCountry,
                  activeMode: 'LIVE',
                  onlyIfUntraded: true,
                }).catch(() => false);
                if (synced) {
                  openRes = await openLiveTradeInSupabase({
                    uid: effectiveCloudUid,
                    knownResolvedUid,
                    amount: localTrade.amount,
                    displayName: tradeDisplayName,
                    country: tradeCountry,
                    email: tradeEmail,
                    emailVerified: true,
                    seedInitialBalance: snapshotAccount.liveBalance,
                    tradeId: localTrade.id,
                    pendingTrade: localTrade,
                  });
                }
              }
              if (openRes.ok) {
                cloudOpenSucceeded = true;
                cloudOpenBalanceAfter = openRes.newBalance;
                const confirmedOpenMs =
                  typeof openRes.nextUser.updatedAtMs === 'number' &&
                  Number.isFinite(openRes.nextUser.updatedAtMs) &&
                  openRes.nextUser.updatedAtMs > 0
                    ? openRes.nextUser.updatedAtMs
                    : serverAlignedNowMs;
                cloudOpenUpdatedAt = confirmedOpenMs;
                deductedLiveTradeIdsRef.current.add(localTrade.id);
                cloudCommittedOpenIdsRef.current.add(localTrade.id);
                if (Array.isArray(openRes.nextUser.committedOpenTradeIds)) {
                  for (const cid of openRes.nextUser.committedOpenTradeIds) {
                    cloudCommittedOpenIdsRef.current.add(cid);
                  }
                }
                uncloudedOpenTradeIdsRef.current.delete(localTrade.id);
                // Delete BEFORE snapshotting remaining pending opens so React updaters never see stale mutations
                pendingCloudOpenIdsRef.current.delete(localTrade.id);
                const pendingOpenSnapshot = new Set(pendingCloudOpenIdsRef.current);
                const committedAtOpen = openRes.nextUser.committedOpenTradeIds;
                const otherOpensInFlight = Array.from(inFlightOpenPromisesRef.current.keys()).some(
                  (id) => id !== localTrade.id
                );
                const isLastPendingOpen =
                  pendingOpenSnapshot.size === 0 &&
                  uncloudedOpenTradeIdsRef.current.size === 0 &&
                  !otherOpensInFlight;
                const hasPendingSettlement =
                  pendingCloudSettlementIdsRef.current.size > 0 || settlingRef.current;
                const isStaleComparedToConfirmed =
                  lastConfirmedCloudUpdatedAtMsRef.current > 0 &&
                  confirmedOpenMs < lastConfirmedCloudUpdatedAtMsRef.current;

                lastConfirmedCloudUpdatedAtMsRef.current = Math.max(
                  lastConfirmedCloudUpdatedAtMsRef.current,
                  confirmedOpenMs
                );
                if (isLastPendingOpen) {
                  lastLocalLiveOpenAtRef.current = 0;
                }
                ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current, confirmedOpenMs);

                const alreadySettled = settledTradeIdsRef.current.has(localTrade.id);
                const hasNewerLocalSettle =
                  lastLocalLiveSettleAtRef.current > 0 &&
                  confirmedOpenMs <= lastLocalLiveSettleAtRef.current;
                const currentQUser = quotexUserRef.current;
                const hasLowerTradeCount =
                  currentQUser !== null &&
                  openRes.nextUser.wins + openRes.nextUser.losses <
                    currentQUser.wins + currentQUser.losses;
                // Only reconcile balance & quotexUser once the rapid burst drains and no settlement is newer/in-flight
                if (
                  !alreadySettled &&
                  isLastPendingOpen &&
                  !hasPendingSettlement &&
                  !isStaleComparedToConfirmed &&
                  !hasNewerLocalSettle &&
                  !hasLowerTradeCount
                ) {
                  const updatedQUser: QuotexUserDoc = {
                    ...openRes.nextUser,
                    updatedAtMs: confirmedOpenMs,
                  };
                  quotexHydratedUidRef.current = effectiveCloudUid;
                  quotexUserRef.current = updatedQUser;
                  setQuotexUser(updatedQUser);
                  setAccount((prev) => {
                    if (
                      settledTradeIdsRef.current.has(localTrade.id) ||
                      pendingCloudSettlementIdsRef.current.size > 0 ||
                      settlingRef.current ||
                      (lastLocalLiveSettleAtRef.current > 0 &&
                        confirmedOpenMs <= lastLocalLiveSettleAtRef.current)
                    ) {
                      return prev;
                    }
                    const hasTrade = prev.activeTrades.some((t) => t.id === localTrade.id);
                    const baseActive = hasTrade
                      ? prev.activeTrades
                      : [{ ...localTrade, stakeDeducted: true }, ...prev.activeTrades];
                    const nextActive = baseActive.map((t) =>
                      t.id === localTrade.id ? { ...t, stakeDeducted: true } : t
                    );
                    const syncedAvailableLive = computeAvailableLiveBalance(
                      openRes.newBalance,
                      prev.accountMode === 'LIVE' ? nextActive : [],
                      pendingOpenSnapshot,
                      committedAtOpen
                    );
                    const nextClosed = prev.closedTrades;
                    const nextState: AccountState = {
                      ...prev,
                      liveBalance: syncedAvailableLive,
                      balance: prev.accountMode === 'LIVE' ? syncedAvailableLive : prev.balance,
                      activeTrades: nextActive,
                      ledgerUpdatedAt: Math.max(prev.ledgerUpdatedAt ?? 0, confirmedOpenMs),
                    };
                    accountRef.current = nextState;
                    if (prev.accountMode === 'LIVE') {
                      liveLedgerRef.current = {
                        liveBalance: syncedAvailableLive,
                        activeTrades: nextActive,
                        closedTrades: nextClosed,
                        transactions: prev.transactions,
                      };
                    }
                    return nextState;
                  });
                } else if (
                  !alreadySettled &&
                  !accountRef.current.activeTrades.some((t) => t.id === localTrade.id)
                ) {
                  setAccount((prev) => {
                    if (
                      settledTradeIdsRef.current.has(localTrade.id) ||
                      prev.activeTrades.some((t) => t.id === localTrade.id)
                    ) {
                      return prev;
                    }
                    const nextActive = [
                      { ...localTrade, stakeDeducted: true },
                      ...prev.activeTrades,
                    ];
                    const nextState: AccountState = {
                      ...prev,
                      activeTrades: nextActive,
                    };
                    accountRef.current = nextState;
                    if (prev.accountMode === 'LIVE') {
                      liveLedgerRef.current = {
                        ...liveLedgerRef.current,
                        activeTrades: nextActive,
                      };
                    }
                    return nextState;
                  });
                }
              } else if (openRes.reason === 'INSUFFICIENT_BALANCE' || !canUseBackendForOpen) {
                pendingOptimisticTradesRef.current.delete(localTrade.id);
                deductedLiveTradeIdsRef.current.delete(localTrade.id);
                uncloudedOpenTradeIdsRef.current.delete(localTrade.id);
                pendingCloudOpenIdsRef.current.delete(localTrade.id);
                failedOpenTradeIdsRef.current.add(localTrade.id);
                const pendingSnapshotOnFail = new Set(pendingCloudOpenIdsRef.current);
                const otherOpensInFlightOnFail = Array.from(inFlightOpenPromisesRef.current.keys()).some(
                  (id) => id !== localTrade.id
                );
                if (
                  pendingSnapshotOnFail.size === 0 &&
                  uncloudedOpenTradeIdsRef.current.size === 0 &&
                  !otherOpensInFlightOnFail
                ) {
                  lastLocalLiveOpenAtRef.current = 0;
                }
                setAccount((prev) => {
                  const rolledBack = rollbackOptimisticTradeFromState(
                    prev,
                    localTrade.id,
                    mode,
                    localTrade.amount
                  );
                  if (
                    openRes.reason === 'INSUFFICIENT_BALANCE' &&
                    pendingCloudSettlementIdsRef.current.size === 0 &&
                    !settlingRef.current
                  ) {
                    const correctedLive = computeAvailableLiveBalance(
                      Math.max(0, openRes.currentBalance),
                      rolledBack.accountMode === 'LIVE' ? rolledBack.activeTrades : [],
                      pendingSnapshotOnFail
                    );
                    rolledBack.liveBalance = correctedLive;
                    if (rolledBack.accountMode === 'LIVE') {
                      rolledBack.balance = correctedLive;
                    }
                  }
                  accountRef.current = rolledBack;
                  liveLedgerRef.current = {
                    ...liveLedgerRef.current,
                    liveBalance: rolledBack.liveBalance,
                    activeTrades: rolledBack.activeTrades,
                  };
                  return rolledBack;
                });
                const errMsg =
                  openRes.reason === 'INSUFFICIENT_BALANCE'
                    ? 'Insufficient Live balance for this trade.'
                    : 'Unable to open live trade in database. Please try again.';
                setTradeError(errMsg);
                showToast('error', errMsg);
                return;
              } else {
                // Direct browser RPC was blocked (e.g. RLS on anon key) or unavailable;
                // fall through to POST /api/trades so the server opens the trade via service_role.
                if (openRes.rlsBlocked) {
                  markSupabaseAnonBlocked();
                  supabaseDirectReadBlockedRef.current = true;
                }
                uncloudedOpenTradeIdsRef.current.add(localTrade.id);
                pendingCloudOpenIdsRef.current.delete(localTrade.id);
                const otherOpensOnFallback = Array.from(inFlightOpenPromisesRef.current.keys()).some(
                  (id) => id !== localTrade.id
                );
                if (
                  pendingCloudOpenIdsRef.current.size === 0 &&
                  uncloudedOpenTradeIdsRef.current.size === 0 &&
                  !otherOpensOnFallback
                ) {
                  lastLocalLiveOpenAtRef.current = 0;
                }
              }
            } catch {
              if (!canUseBackendForOpen && getSupabaseConfig().configured) {
                pendingOptimisticTradesRef.current.delete(localTrade.id);
                deductedLiveTradeIdsRef.current.delete(localTrade.id);
                pendingCloudOpenIdsRef.current.delete(localTrade.id);
                failedOpenTradeIdsRef.current.add(localTrade.id);
                const otherOpensOnCatch = Array.from(inFlightOpenPromisesRef.current.keys()).some(
                  (id) => id !== localTrade.id
                );
                if (
                  pendingCloudOpenIdsRef.current.size === 0 &&
                  uncloudedOpenTradeIdsRef.current.size === 0 &&
                  !otherOpensOnCatch
                ) {
                  lastLocalLiveOpenAtRef.current = 0;
                }
                setAccount((prev) => {
                  const rolledBack = rollbackOptimisticTradeFromState(
                    prev,
                    localTrade.id,
                    mode,
                    localTrade.amount
                  );
                  accountRef.current = rolledBack;
                  liveLedgerRef.current = {
                    ...liveLedgerRef.current,
                    liveBalance: rolledBack.liveBalance,
                    activeTrades: rolledBack.activeTrades,
                  };
                  return rolledBack;
                });
                const errMsg = 'Network error opening live trade. Please try again.';
                setTradeError(errMsg);
                showToast('error', errMsg);
                return;
              }
              uncloudedOpenTradeIdsRef.current.add(localTrade.id);
              pendingCloudOpenIdsRef.current.delete(localTrade.id);
              const otherOpensOnUnclouded = Array.from(inFlightOpenPromisesRef.current.keys()).some(
                (id) => id !== localTrade.id
              );
              if (
                pendingCloudOpenIdsRef.current.size === 0 &&
                uncloudedOpenTradeIdsRef.current.size === 0 &&
                !otherOpensOnUnclouded
              ) {
                lastLocalLiveOpenAtRef.current = 0;
              }
            }
          }

          if (staticHostDetectedRef.current && !hasExternalApiBase()) {
            pendingOptimisticTradesRef.current.delete(localTrade.id);
            return;
          }

          const payload = {
            accountMode: mode,
            symbol: localTrade.symbol,
            direction: localTrade.direction,
            amount: localTrade.amount,
            durationSeconds: localTrade.durationSeconds,
            expiresAt: localTrade.expiresAt,
            entryPrice: localTrade.entryPrice,
            clientTradeId: localTrade.id,
            clientOpenedAt: localTrade.openedAt,
            ...(cloudOpenSucceeded
              ? {
                  cloudStakeDeducted: true,
                  cloudBalanceAfter: cloudOpenBalanceAfter,
                  cloudLedgerUpdatedAt: cloudOpenUpdatedAt,
                }
              : {}),
          };

          const mirrorToBackend = async () => {
            try {
              const res = await apiFetch('/api/trades', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                keepalive: true,
              });
              const parsed = await parseApiResponse<{ error?: string; state?: AccountState }>(
                res,
                'Failed to execute trade.'
              );

              const serverConfirmedThisTrade =
                cloudOpenSucceeded ||
                settledTradeIdsRef.current.has(localTrade.id) ||
                Boolean(
                  parsed.data?.state?.activeTrades?.some((t) => t.id === localTrade.id) ||
                    parsed.data?.state?.closedTrades?.some((t) => t.id === localTrade.id)
                );
              if (parsed.ok && serverConfirmedThisTrade) {
                pendingOptimisticTradesRef.current.delete(localTrade.id);
              } else if (!parsed.ok && !cloudOpenSucceeded) {
                pendingOptimisticTradesRef.current.delete(localTrade.id);
              } else if (parsed.isBackendUnavailable) {
                pendingOptimisticTradesRef.current.delete(localTrade.id);
              }

              if (parsed.isBackendUnavailable) {
                if (!hasExternalApiBase()) {
                  staticHostDetectedRef.current = true;
                }
                return;
              }

              if (!parsed.ok) {
                if (!cloudOpenSucceeded) {
                  deductedLiveTradeIdsRef.current.delete(localTrade.id);
                  uncloudedOpenTradeIdsRef.current.delete(localTrade.id);
                  pendingCloudOpenIdsRef.current.delete(localTrade.id);
                  failedOpenTradeIdsRef.current.add(localTrade.id);
                  const otherOpensOnMirrorFail = Array.from(
                    inFlightOpenPromisesRef.current.keys()
                  ).some((id) => id !== localTrade.id);
                  if (
                    pendingCloudOpenIdsRef.current.size === 0 &&
                    uncloudedOpenTradeIdsRef.current.size === 0 &&
                    !otherOpensOnMirrorFail
                  ) {
                    lastLocalLiveOpenAtRef.current = 0;
                  }
                  setAccount((prev) => {
                    const rolledBack = rollbackOptimisticTradeFromState(
                      prev,
                      localTrade.id,
                      mode,
                      localTrade.amount
                    );
                    accountRef.current = rolledBack;
                    if (mode === 'LIVE') {
                      liveLedgerRef.current = {
                        ...liveLedgerRef.current,
                        liveBalance: rolledBack.liveBalance,
                        activeTrades: rolledBack.activeTrades,
                      };
                    }
                    return rolledBack;
                  });
                  const errMsg = parsed.error ?? 'Failed to execute trade.';
                  setTradeError(errMsg);
                  showToast('error', errMsg);
                }
                return;
              }

              if (!cloudOpenSucceeded && mode === 'LIVE') {
                deductedLiveTradeIdsRef.current.add(localTrade.id);
                cloudCommittedOpenIdsRef.current.add(localTrade.id);
                uncloudedOpenTradeIdsRef.current.delete(localTrade.id);
                pendingCloudOpenIdsRef.current.delete(localTrade.id);
                const otherOpensOnServerOk = Array.from(
                  inFlightOpenPromisesRef.current.keys()
                ).some((id) => id !== localTrade.id);
                if (
                  pendingCloudOpenIdsRef.current.size === 0 &&
                  uncloudedOpenTradeIdsRef.current.size === 0 &&
                  !otherOpensOnServerOk
                ) {
                  lastLocalLiveOpenAtRef.current = 0;
                }
                const serverUpdatedAt = parsed.data?.state?.ledgerUpdatedAt;
                if (typeof serverUpdatedAt === 'number' && serverUpdatedAt > 0) {
                  lastConfirmedCloudUpdatedAtMsRef.current = Math.max(
                    lastConfirmedCloudUpdatedAtMsRef.current,
                    serverUpdatedAt
                  );
                  ledgerUpdatedAtRef.current = Math.max(
                    ledgerUpdatedAtRef.current,
                    serverUpdatedAt
                  );
                }
              }

              if (parsed.data?.state) {
                const otherOpensInFlight = Array.from(inFlightOpenPromisesRef.current.keys()).some(
                  (id) => id !== localTrade.id
                );
                const isLastPendingOpenNow =
                  pendingCloudOpenIdsRef.current.size === 0 &&
                  uncloudedOpenTradeIdsRef.current.size === 0 &&
                  !otherOpensInFlight;
                const noSettlementInFlight =
                  pendingCloudSettlementIdsRef.current.size === 0 && !settlingRef.current;
                const stateUpdatedAt = parsed.data.state.ledgerUpdatedAt ?? 0;
                const isFreshState =
                  stateUpdatedAt === 0 || stateUpdatedAt >= ledgerUpdatedAtRef.current;
                if (getSupabaseConfig().configured && !supabaseDirectReadBlockedRef.current) {
                  applyServerMetadataOnly(parsed.data.state);
                } else if (isLastPendingOpenNow && noSettlementInFlight && isFreshState) {
                  applyAccountState(parsed.data.state, {
                    authoritativeMutation: true,
                  });
                } else {
                  applyServerMetadataOnly(parsed.data.state);
                }
              }
            } catch {
              pendingOptimisticTradesRef.current.delete(localTrade.id);
              if (!cloudOpenSucceeded) {
                deductedLiveTradeIdsRef.current.delete(localTrade.id);
                uncloudedOpenTradeIdsRef.current.delete(localTrade.id);
                pendingCloudOpenIdsRef.current.delete(localTrade.id);
                failedOpenTradeIdsRef.current.add(localTrade.id);
                const otherOpensOnMirrorCatch = Array.from(
                  inFlightOpenPromisesRef.current.keys()
                ).some((id) => id !== localTrade.id);
                if (
                  pendingCloudOpenIdsRef.current.size === 0 &&
                  uncloudedOpenTradeIdsRef.current.size === 0 &&
                  !otherOpensOnMirrorCatch
                ) {
                  lastLocalLiveOpenAtRef.current = 0;
                }
                setAccount((prev) => {
                  const rolledBack = rollbackOptimisticTradeFromState(
                    prev,
                    localTrade.id,
                    mode,
                    localTrade.amount
                  );
                  accountRef.current = rolledBack;
                  if (mode === 'LIVE') {
                    liveLedgerRef.current = {
                      ...liveLedgerRef.current,
                      liveBalance: rolledBack.liveBalance,
                      activeTrades: rolledBack.activeTrades,
                    };
                  }
                  return rolledBack;
                });
                const errMsg = 'Network error executing trade. Please try again.';
                setTradeError(errMsg);
                showToast('error', errMsg);
              }
            }
          };

          if (cloudOpenSucceeded) {
            void runLimitedServerTradeMirror(mirrorToBackend, 4);
            return;
          }

          if (mode === 'LIVE') {
            await runLimitedServerTradeMirror(mirrorToBackend, 4);
            return;
          }

          await mirrorToBackend();
        })()
          .finally(() => {
            if (resolveOwnOpen) {
              resolveOwnOpen(!failedOpenTradeIdsRef.current.has(localTrade.id));
            }
            inFlightOpenPromisesRef.current.delete(localTrade.id);
          });

      tradeSubmitQueueRef.current = Promise.all([
        tradeSubmitQueueRef.current.catch(() => undefined),
        task.catch(() => undefined),
      ]).then(() => undefined);
      return Promise.resolve();
    },
    [
      apiFetch,
      applyAccountState,
      applyServerMetadataOnly,
      durationSeconds,
      forexMarketOpen,
      investment,
      otcControls,
      payouts,
      platformSettings.soundEnabled,
      selectedSymbol,
      showToast,
      syncDemoLedger,
    ]
  );

  const handleSwitchAccountMode = useCallback(
    async (mode: AccountMode) => {
      const currentMode = accountRef.current.accountMode;
      if (currentMode === mode) return;
      setTradeError(null);

      if (currentMode === 'DEMO') {
        syncDemoLedger({
          demoBalance: accountRef.current.demoBalance,
          activeTrades: accountRef.current.activeTrades,
          closedTrades: accountRef.current.closedTrades,
          transactions: accountRef.current.transactions,
        });
      } else {
        liveLedgerRef.current = {
          liveBalance: accountRef.current.liveBalance,
          activeTrades: accountRef.current.activeTrades,
          closedTrades: accountRef.current.closedTrades,
          transactions: accountRef.current.transactions,
        };
      }

      if (mode === 'DEMO') {
        quotexAccountModeRef.current = 'DEMO';
        writePreferredAccountMode(currentUserRef.current?.id, 'DEMO');
        const localDemo = demoLedgerRef.current;
        setAccount((prev) => {
          const next: AccountState = {
            ...prev,
            accountMode: 'DEMO',
            demoBalance: localDemo.demoBalance,
            balance: localDemo.demoBalance,
            activeTrades: localDemo.activeTrades,
            closedTrades: localDemo.closedTrades,
            transactions: localDemo.transactions,
          };
          accountRef.current = next;
          return next;
        });
        setIsSwitchingAccount(false);
        if (getSupabaseConfig().configured && currentUserRef.current?.id) {
          void syncSessionStateAtomicallyInSupabase({
            uid: firebaseActiveUserRef.current?.uid ?? currentUserRef.current.id,
            email: currentUserRef.current.email,
            displayName: currentUserRef.current.fullName,
            country: currentUserRef.current.country,
            activeMode: 'DEMO',
            demoBalance: localDemo.demoBalance,
            ledgerUpdatedAt: Math.max(ledgerUpdatedAtRef.current, Date.now()),
          }).catch(() => undefined);
        }
        if (!staticHostDetectedRef.current || hasExternalApiBase()) {
          void apiFetch('/api/account/mode', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'DEMO' }),
          }).catch(() => undefined);
        }
        return;
      }

      // Switching to LIVE — update UI synchronously at 0ms, sync cloud/server in background
      quotexAccountModeRef.current = 'LIVE';
      writePreferredAccountMode(currentUserRef.current?.id, 'LIVE');
      setAccount((prev) => {
        const liveSnap = liveLedgerRef.current;
        const qClosed = quotexTradesRef.current.map(quotexTradeDocToClosedTrade);
        const mergedClosed =
          qClosed.length > 0
            ? mergeClosedTradesById(qClosed, liveSnap.closedTrades, 400)
            : liveSnap.closedTrades;
        const hasInFlightLiveSwitch =
          pendingCloudOpenIdsRef.current.size > 0 ||
          uncloudedOpenTradeIdsRef.current.size > 0 ||
          inFlightOpenPromisesRef.current.size > 0 ||
          pendingCloudSettlementIdsRef.current.size > 0 ||
          settlingRef.current;
        const avail =
          !hasInFlightLiveSwitch && quotexUserRef.current
            ? computeAvailableLiveBalance(
                quotexUserRef.current.balance,
                liveSnap.activeTrades,
                pendingCloudOpenIdsRef.current,
                quotexUserRef.current.committedOpenTradeIds
              )
            : liveSnap.liveBalance;
        const next: AccountState = {
          ...prev,
          accountMode: 'LIVE',
          liveBalance: avail,
          balance: avail,
          activeTrades: liveSnap.activeTrades,
          closedTrades: mergedClosed,
          transactions: liveSnap.transactions,
        };
        accountRef.current = next;
        return next;
      });
      setIsSwitchingAccount(false);

      if (getSupabaseConfig().configured && currentUserRef.current?.id) {
        void syncSessionStateAtomicallyInSupabase({
          uid: firebaseActiveUserRef.current?.uid ?? currentUserRef.current.id,
          email: currentUserRef.current.email,
          displayName: currentUserRef.current.fullName,
          country: currentUserRef.current.country,
          activeMode: 'LIVE',
          ledgerUpdatedAt: Math.max(ledgerUpdatedAtRef.current, Date.now()),
        }).catch(() => undefined);
      }

      const activeFb = firebaseActiveUserRef.current;
      const effectiveCloudUid = activeFb?.uid ?? currentUserRef.current?.id ?? null;
      if (effectiveCloudUid && !quotexUserRef.current) {
        void ensureSupabaseUserInitialized({
          uid: effectiveCloudUid,
          email: currentUserRef.current?.email || activeFb?.email || undefined,
          displayName: currentUserRef.current?.fullName || activeFb?.displayName || 'Trader',
          country: currentUserRef.current?.country || 'BD',
          seedInitialBalance: liveLedgerRef.current.liveBalance,
        })
          .then((initialized) => {
            const currentId = firebaseActiveUserRef.current?.uid ?? currentUserRef.current?.id;
            if (initialized && currentId === effectiveCloudUid) {
              quotexHydratedUidRef.current = effectiveCloudUid;
              setQuotexUser(initialized);
            }
          })
          .catch(() => undefined);
      }

      if (staticHostDetectedRef.current && !hasExternalApiBase()) {
        return;
      }

      void (async () => {
        try {
          const res = await apiFetch('/api/account/mode', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'LIVE' }),
          });
          if (quotexAccountModeRef.current !== 'LIVE') return;
          const parsed = await parseApiResponse<AccountState | { state?: AccountState }>(
            res,
            'Failed to switch account.'
          );
          if (quotexAccountModeRef.current !== 'LIVE') return;
          if (parsed.isBackendUnavailable || !parsed.ok || !parsed.data) return;
          const nextState =
            'state' in parsed.data && parsed.data.state
              ? parsed.data.state
              : (parsed.data as AccountState);
          if (nextState) {
            if (getSupabaseConfig().configured) {
              applyServerMetadataOnly(nextState);
            } else {
              applyAccountState(nextState, {
                authoritativeMutation: true,
                explicitUserModeSwitch: true,
              });
            }
          }
          if (
            getSupabaseConfig().configured &&
            currentUserRef.current &&
            quotexAccountModeRef.current === 'LIVE'
          ) {
            void refreshLiveStateFromSupabase({
              profile: currentUserRef.current,
              ignoreLocalGuard: false,
            }).catch(() => undefined);
          }
        } catch {
          // Background sync failure keeps optimistic local switch intact
        }
      })();
    },
    [
      apiFetch,
      applyAccountState,
      applyServerMetadataOnly,
      refreshLiveStateFromSupabase,
      syncDemoLedger,
      writePreferredAccountMode,
    ]
  );

  const handleRefillDemo = useCallback(async () => {
    const now = Date.now();
    const currentDemo = demoLedgerRef.current;
    const refillAmount = calculateDemoRefillAmount(currentDemo.demoBalance);
    if (refillAmount <= 0) return;

    const nextBalance = DEMO_REFILL_TARGET;
    const refillTx: WalletTransaction = {
      id: `tx-demo-refill-${now}`,
      type: 'DEPOSIT',
      amount: refillAmount,
      balanceAfter: nextBalance,
      methodOrAsset: 'Demo Account Refill',
      status: 'COMPLETED',
      timestamp: now,
      note: 'Virtual demo balance replenished to $10,000.00',
    };
    const nextLedger: LocalDemoLedger = {
      demoBalance: nextBalance,
      activeTrades: currentDemo.activeTrades,
      closedTrades: currentDemo.closedTrades,
      transactions: mergeWalletTransactionsById([refillTx], currentDemo.transactions, 200, 120),
    };
    syncDemoLedger(nextLedger);
    setAccount((prev) => {
      const next: AccountState = {
        ...prev,
        demoBalance: nextBalance,
        balance: prev.accountMode === 'DEMO' ? nextBalance : prev.balance,
        transactions: prev.accountMode === 'DEMO' ? nextLedger.transactions : prev.transactions,
      };
      accountRef.current = next;
      return next;
    });
  }, [syncDemoLedger]);

  const handleSubmitCryptoDeposit = async (params: {
    methodId: string;
    network: string;
    amount: number;
    txHash: string;
    promoCode?: string;
  }): Promise<CryptoDepositRequest> => {
    const res = await apiFetch('/api/wallet/deposit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const parsed = await parseApiResponse<{
      error?: string;
      request?: CryptoDepositRequest;
      transaction?: WalletTransaction;
      state?: AccountState;
      supabaseSynced?: boolean;
      supabaseError?: string;
    }>(res, 'Deposit submission failed.');
    if (!parsed.ok || !parsed.data?.request) {
      const errMsg = parsed.error ?? 'Deposit submission failed.';
      showToast('error', errMsg);
      throw new Error(errMsg);
    }
    if (parsed.data.state) {
      if (getSupabaseConfig().configured) {
        applyServerMetadataOnly(parsed.data.state);
      } else {
        applyAccountState(parsed.data.state);
      }
    }
    if (parsed.data.transaction) {
      const submittedTx = parsed.data.transaction;
      liveLedgerRef.current = {
        ...liveLedgerRef.current,
        transactions: mergeWalletTransactionsById(
          [submittedTx],
          liveLedgerRef.current.transactions,
          250,
          120
        ),
      };
      setAccount((prev) => {
        if (prev.accountMode !== 'LIVE') return prev;
        const nextTxs = mergeWalletTransactionsById([submittedTx], prev.transactions, 250, 120);
        const updated = { ...prev, transactions: nextTxs };
        accountRef.current = updated;
        return updated;
      });
    }
    setRecentDeposits((prev) => mergeWalletRequestsById([parsed.data!.request!], prev, 250));
    if (getSupabaseConfig().configured && parsed.data.supabaseSynced === false) {
      const targetUid =
        firebaseActiveUserRef.current?.uid ?? currentUserRef.current?.id ?? parsed.data.request.userId;
      let clientSynced = false;
      if (targetUid && targetUid !== 'guest') {
        try {
          const syncRes = await syncUserDepositsBatchToSupabase(targetUid, [parsed.data.request]);
          clientSynced = syncRes.syncedCount > 0;
        } catch {
          clientSynced = false;
        }
      }
      if (!clientSynced) {
        showToast(
          'error',
          `Deposit saved locally, but Supabase sync failed${parsed.data.supabaseError ? ` (${parsed.data.supabaseError})` : ''}.`
        );
        return parsed.data.request;
      }
    }
    showToast('success', 'Deposit request submitted for review.');
    return parsed.data.request;
  };

  const handleRequestWithdrawOtp = async (params: {
    methodId: string;
    network: string;
    amount: number;
    destinationAddress: string;
  }): Promise<{ otpRequired: true; prompt: OtpChallengePrompt } | { otpRequired: false }> => {
    const res = await apiFetch('/api/wallet/withdraw/request-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const parsed = await parseApiResponse<
      Partial<OtpChallengePrompt> & {
        error?: string;
        otpRequired?: boolean;
      }
    >(res, 'Unable to send withdrawal OTP.');
    const json = parsed.data;
    if (!parsed.ok || !json) {
      throw new Error(parsed.error ?? 'Unable to send withdrawal OTP.');
    }
    if (json.otpRequired === false) {
      return { otpRequired: false };
    }
    if (!json.challengeToken || !json.maskedEmail) {
      throw new Error(parsed.error ?? 'Unable to send withdrawal OTP.');
    }
    return {
      otpRequired: true,
      prompt: {
        challengeToken: json.challengeToken,
        maskedEmail: json.maskedEmail,
        expiresInSeconds: json.expiresInSeconds ?? 300,
        resendCooldownSeconds: json.resendCooldownSeconds ?? 30,
        deliveryMode: json.deliveryMode ?? 'PREVIEW_ONLY',
        provider: json.provider ?? 'NONE',
        emailError: json.emailError,
      },
    };
  };

  const handleSubmitCryptoWithdrawal = async (params: {
    methodId: string;
    network: string;
    amount: number;
    destinationAddress: string;
    otpChallengeToken: string;
    otpCode: string;
  }): Promise<CryptoWithdrawalRequest> => {
    const cleanAmount = Math.round(Number(params.amount) * 100) / 100;
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      const msg = 'Withdrawal amount must be greater than $0.';
      showToast('error', msg);
      throw new Error(msg);
    }
    if (cleanAmount > accountRef.current.liveBalance + 0.001) {
      const msg = 'Insufficient Live balance for this withdrawal.';
      showToast('error', msg);
      throw new Error(msg);
    }
    const res = await apiFetch('/api/wallet/withdraw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...params, amount: cleanAmount }),
    });
    const parsed = await parseApiResponse<{
      error?: string;
      request?: CryptoWithdrawalRequest;
      state?: AccountState;
      supabaseBalance?: number;
    }>(res, 'Withdrawal request failed.');
    if (!parsed.ok || !parsed.data?.request) {
      const msg = parsed.error ?? 'Withdrawal request failed.';
      showToast('error', msg);
      throw new Error(msg);
    }
    const confirmedBalance =
      typeof parsed.data.supabaseBalance === 'number' && Number.isFinite(parsed.data.supabaseBalance)
        ? Math.max(0, Math.round(parsed.data.supabaseBalance * 100) / 100)
        : undefined;
    if (confirmedBalance !== undefined) {
      setAccount((prev) => {
        const next: AccountState = {
          ...prev,
          liveBalance: confirmedBalance,
          balance: prev.accountMode === 'LIVE' ? confirmedBalance : prev.balance,
          transactions: parsed.data?.state?.transactions ?? prev.transactions,
          ledgerUpdatedAt: Math.max(
            prev.ledgerUpdatedAt ?? 0,
            parsed.data?.state?.ledgerUpdatedAt ?? Date.now()
          ),
        };
        accountRef.current = next;
        liveLedgerRef.current = {
          ...liveLedgerRef.current,
          liveBalance: confirmedBalance,
          transactions: next.transactions,
        };
        return next;
      });
      if (quotexUserRef.current) {
        const updated = { ...quotexUserRef.current, balance: confirmedBalance };
        quotexUserRef.current = updated;
        setQuotexUser(updated);
      }
    } else if (parsed.data.state) {
      applyAccountState(parsed.data.state, { authoritativeMutation: true });
    }
    setRecentWithdrawals((prev) => mergeWalletRequestsById([parsed.data!.request!], prev, 250));
    showToast('success', `Withdrawal of $${parsed.data.request.amount.toFixed(2)} submitted.`);
    return parsed.data.request;
  };

  const handleMobileBottomAction = useCallback(
    (action: MobileNavAction) => {
      if (action === 'chart') {
        setMobileHelpOpen(false);
        setMobileMoreOpen(false);
        setMobileTradesOpen(false);
        setLeaderboardOpen(false);
        setAuthNotice(null);
        setActiveTab('trade');
        return;
      }
      if (action === 'help') {
        setMobileMoreOpen(false);
        setMobileTradesOpen(false);
        setMobileHelpOpen((prev) => !prev);
        return;
      }
      if (action === 'profile') {
        setMobileHelpOpen(false);
        setMobileMoreOpen(false);
        setMobileTradesOpen(false);
        setLeaderboardOpen(false);
        handleNavigateProfile();
        return;
      }
      if (action === 'leaderboard') {
        setMobileHelpOpen(false);
        setMobileMoreOpen(false);
        setMobileTradesOpen(false);
        handleSelectTab('leaderboard');
        return;
      }
      if (action === 'more') {
        setMobileHelpOpen(false);
        setMobileTradesOpen(false);
        setMobileMoreOpen((prev) => !prev);
      }
    },
    [handleNavigateProfile, handleSelectTab]
  );

  const handleBackFromAdmin = useCallback(() => {
    navigateToPath('/');
    void bootstrapSessionAndMarket();
    void refreshPaymentMethods();
  }, [bootstrapSessionAndMarket, navigateToPath, refreshPaymentMethods]);

  const handleCloseDepositModal = useCallback(() => setDepositModalOpen(false), []);
  const handleCloseWithdrawModal = useCallback(() => setWithdrawModalOpen(false), []);
  const handleOpenDepositFromWithdraw = useCallback(() => setDepositModalOpen(true), []);
  const handleOpenLoginFromWithdraw = useCallback(() => {
    setWithdrawModalOpen(false);
    handleNavigateAuth(
      'login',
      'Sign in with your Gmail account to receive withdrawal OTP verification codes.'
    );
  }, [handleNavigateAuth]);
  const liveTransactionsForWithdraw = useMemo(
    () => (account.accountMode === 'LIVE' ? account.transactions : []),
    [account.accountMode, account.transactions]
  );

  const reconciledLeaderboardEntries = useMemo(() => {
    const adjustedNowMs = Date.now() + clockOffsetMs;
    const bounds = getLeaderboardWindowBounds(adjustedNowMs);
    const todayKey = getUtcDayKey(bounds.periodStartMs);
    const ownedQuotexUser =
      quotexUser &&
      ((user?.id && quotexHydratedUidRef.current === user.id) ||
        (firebaseActiveUser?.uid && quotexHydratedUidRef.current === firebaseActiveUser.uid) ||
        (user?.email && quotexUser.email && user.email.trim().toLowerCase() === quotexUser.email.trim().toLowerCase()))
        ? quotexUser
        : null;
    const ownedFirebaseUser =
      firebaseActiveUser &&
      (!user?.email ||
        !firebaseActiveUser.email ||
        user.email.trim().toLowerCase() === firebaseActiveUser.email.trim().toLowerCase())
        ? firebaseActiveUser
        : null;
    const activeTraderName =
      user?.fullName?.trim() ||
      ownedQuotexUser?.displayName?.trim() ||
      ownedFirebaseUser?.displayName?.trim() ||
      'You (Active Trader)';
    const activeTraderAliases = [
      activeTraderName,
      user?.fullName ?? '',
      ownedQuotexUser?.displayName ?? '',
      ownedFirebaseUser?.displayName ?? '',
    ]
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name.length > 0);
    const activeTraderAliasSet = new Set(activeTraderAliases);
    const activeTraderCountry = user?.country || ownedQuotexUser?.country || 'BD';
    const activeUid = ownedFirebaseUser?.uid ?? ownedQuotexUser?.uid ?? user?.id ?? null;
    const currentOwnedUidSet = new Set<string>(
      [activeUid, user?.id, ownedQuotexUser?.uid, ownedFirebaseUser?.uid].filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0
      )
    );

    const quotexClosed = quotexTrades.map(quotexTradeDocToClosedTrade);
    const liveTrades = mergeClosedTradesById(
      quotexClosed,
      mergeClosedTradesById(
        latestLiveClosedTradesRef.current,
        account.accountMode === 'LIVE' ? account.closedTrades : [],
        5000
      ),
      5000
    );

    const supabaseConfigured = getSupabaseConfig().configured;
    const dailyCloudAsQuotexUsers: QuotexUserDoc[] = dailyLeaderboardEntries
      .filter((d) => d.dayKey === todayKey)
      .map((d) => ({
        uid: d.uid,
        displayName: d.displayName,
        country: d.country || 'BD',
        balance: 0,
        totalProfit: d.netProfitUsd,
        totalTurnover: d.turnoverUsd,
        wins: d.winCount,
        losses: Math.max(0, d.tradesCount - d.winCount),
        isPublicLeaderboard: true as const,
        updatedAtMs: adjustedNowMs,
      }));

    // Daily UTC leaderboard MUST strictly use per-UTC-day rows (`dailyCloudAsQuotexUsers`)
    // and never overwrite them with all-time `profiles.totalProfit` from `quotexLeaderboardUsers`.
    const otherFirestoreUsersMap = new Map<string, QuotexUserDoc>();
    const cloudLeaderboardSources =
      supabaseConfigured || dailyCloudAsQuotexUsers.length > 0
        ? dailyCloudAsQuotexUsers
        : Array.isArray(account.leaderboard) && account.leaderboard.length > 0
          ? []
          : quotexLeaderboardUsers;
    for (const u of cloudLeaderboardSources) {
      if (currentOwnedUidSet.has(u.uid)) continue;
      // Skip uid-less or synthetic entries colliding with the active user's aliases
      if (isSyntheticLeaderboardUid(u.uid) && activeTraderAliasSet.has(u.displayName.trim().toLowerCase())) {
        continue;
      }
      const hasActivity = u.wins + u.losses > 0 || u.totalProfit !== 0;
      if (!hasActivity) continue;
      if (typeof u.updatedAtMs === 'number' && u.updatedAtMs < bounds.periodStartMs) {
        continue;
      }
      if (!otherFirestoreUsersMap.has(u.uid)) {
        otherFirestoreUsersMap.set(u.uid, u);
      }
    }
    const firestoreOtherEntries = quotexUsersToLeaderboardEntries(
      Array.from(otherFirestoreUsersMap.values()),
      null
    );
    const firestoreUidSet = new Set(
      firestoreOtherEntries
        .map((e) => e.uid?.trim() || '')
        .filter((id) => Boolean(id) && !isSyntheticLeaderboardUid(id))
    );
    const firestoreNameSet = new Set(
      firestoreOtherEntries.map(
        (e) => `${e.traderName.trim().toLowerCase()}::${normalizeLeaderboardCountryCode(e.country)}`
      )
    );
    const activeCustomEntryKeys = new Set(
      leaderboardSettings.enabled
        ? leaderboardSettings.customEntries.map(
            (c) =>
              `${c.traderName.trim().toLowerCase()}::${normalizeLeaderboardCountryCode(c.country)}`
          )
        : []
    );
    const serverOtherEntries = (Array.isArray(account.leaderboard) ? account.leaderboard : []).filter(
      (e) => {
        if (e.isCurrentUser || e.tradesCount <= 0) return false;
        const entryUid = e.uid?.trim() || '';
        const isSyntheticUid = isSyntheticLeaderboardUid(entryUid);
        const nameKey = `${e.traderName.trim().toLowerCase()}::${normalizeLeaderboardCountryCode(e.country)}`;
        if (!isSyntheticUid && currentOwnedUidSet.has(entryUid)) return false;
        if (isSyntheticUid && activeTraderAliasSet.has(e.traderName.trim().toLowerCase())) return false;
        // Skip uid-less/synthetic rows managed by leaderboardSettings (injected cleanly during reconcile)
        if (isSyntheticUid && activeCustomEntryKeys.has(nameKey)) return false;
        // Skip cross-backend duplicate if already present in Supabase dailyLeaderboardEntries
        if ((!isSyntheticUid && firestoreUidSet.has(entryUid)) || firestoreNameSet.has(nameKey)) return false;
        return true;
      }
    );
    // Always preserve real server-side entries missing from dailyLeaderboardEntries (fixes 15 -> 13 drops)
    const combinedOtherEntries = [...firestoreOtherEntries, ...serverOtherEntries];
    const currentOwnedUidList = Array.from(currentOwnedUidSet);

    const todayTrades = liveTrades.filter(
      (t) => t.settledAt >= bounds.periodStartMs && t.settledAt < bounds.nextResetAtMs
    );
    const todayDailyRow = dailyBalances.find((d) => d.dateKey === todayKey);
    const todayCloudLeaderboardRow = dailyLeaderboardEntries.find(
      (d) => d.dayKey === todayKey && currentOwnedUidSet.has(d.uid)
    );

    const authSummary = resolveAuthoritativeDailyUserSummary({
      todayTrades,
      dailyBalanceRow: todayDailyRow ?? null,
      cloudLeaderboardRow: todayCloudLeaderboardRow ?? null,
    });

    if (authSummary.source !== 'LOCAL_TRADES') {
      return reconcileCurrentUserLeaderboardEntries({
        entries: combinedOtherEntries,
        userId: user?.id || activeUid || 'current-user',
        currentUserIds: currentOwnedUidList,
        traderName: activeTraderName,
        currentUserAliases: activeTraderAliases,
        country: activeTraderCountry,
        avatarUrl: user?.avatarUrl ?? null,
        liveClosedTrades: [],
        nowMs: adjustedNowMs,
        adminLeaderboardSettings: leaderboardSettings,
        currentUserStatsOverride: {
          tradesCount: authSummary.tradesCount,
          winRate: authSummary.winRate,
          netProfit: authSummary.netProfit,
          grossProfit24h: authSummary.grossProfit24h,
          grossLoss24h: authSummary.grossLoss24h,
        },
      });
    }

    return reconcileCurrentUserLeaderboardEntries({
      entries: combinedOtherEntries,
      userId: user?.id || activeUid || 'current-user',
      currentUserIds: currentOwnedUidList,
      traderName: activeTraderName,
      currentUserAliases: activeTraderAliases,
      country: activeTraderCountry,
      avatarUrl: user?.avatarUrl ?? null,
      liveClosedTrades: liveTrades,
      nowMs: adjustedNowMs,
      adminLeaderboardSettings: leaderboardSettings,
    });
  }, [
    account.accountMode,
    account.closedTrades,
    account.leaderboard,
    clockOffsetMs,
    dailyBalances,
    dailyLeaderboardEntries,
    firebaseActiveUser?.displayName,
    firebaseActiveUser?.uid,
    leaderboardSettings,
    mergeLiveClosedTradesList,
    quotexLeaderboardUsers,
    quotexTrades,
    quotexUser,
    user,
  ]);

  // One-shot automatic self-heal for any drifted/corrupted leaderboard_daily row
  // (e.g. previously overwritten by a truncated 400-trade client slice).
  useEffect(() => {
    if (!getSupabaseConfig().configured) return;
    if (!user || !hasHydratedUserAccountRef.current) return;
    const ownedQuotexUid =
      quotexUser?.uid &&
      (quotexHydratedUidRef.current === user.id ||
        (firebaseActiveUser?.uid && quotexHydratedUidRef.current === firebaseActiveUser.uid))
        ? quotexUser.uid
        : undefined;
    const activeUid = firebaseActiveUser?.uid ?? ownedQuotexUid ?? user.id;
    if (!activeUid) return;
    if (
      pendingCloudOpenIdsRef.current.size > 0 ||
      uncloudedOpenTradeIdsRef.current.size > 0 ||
      inFlightOpenPromisesRef.current.size > 0 ||
      pendingCloudSettlementIdsRef.current.size > 0 ||
      settlingRef.current
    ) {
      return;
    }
    const adjustedNowMs = Date.now() + clockOffsetMs;
    const todayKey = getUtcDayKey(adjustedNowMs);
    const todayDailyRow = dailyBalances.find((d) => d.dateKey === todayKey);
    const todayCloudRow = dailyLeaderboardEntries.find(
      (d) =>
        d.dayKey === todayKey &&
        (d.uid === activeUid || d.uid === user.id || (ownedQuotexUid && d.uid === ownedQuotexUid))
    );
    const hasDrift = Boolean(
      todayDailyRow &&
        todayDailyRow.tradesCount > 0 &&
        (!todayCloudRow ||
          todayCloudRow.tradesCount !== todayDailyRow.tradesCount ||
          Math.abs(todayCloudRow.netProfitUsd - todayDailyRow.netPnl) >= 0.01)
    );
    if (!hasDrift) return;
    const sig = `${activeUid}:${todayKey}:${todayDailyRow!.tradesCount}:${todayDailyRow!.netPnl}:${todayCloudRow?.tradesCount ?? -1}:${todayCloudRow?.netProfitUsd ?? 'none'}`;
    if (lastHealedLeaderboardSigRef.current === sig) return;

    const timerId = window.setTimeout(() => {
      if (
        pendingCloudOpenIdsRef.current.size > 0 ||
        uncloudedOpenTradeIdsRef.current.size > 0 ||
        inFlightOpenPromisesRef.current.size > 0 ||
        pendingCloudSettlementIdsRef.current.size > 0 ||
        settlingRef.current
      ) {
        return;
      }
      lastHealedLeaderboardSigRef.current = sig;
      void syncUserLiveLeaderboardDailyToSupabase({
        uid: activeUid,
        email: user.email,
        displayName: user.fullName || quotexUser?.displayName || 'Trader',
        country: user.country || quotexUser?.country || 'BD',
        liveClosedTrades: latestLiveClosedTradesRef.current,
        nowMs: Date.now() + clockOffsetMsRef.current,
      })
        .then((healed) => {
          if (!healed) return;
          commitDailyLeaderboardEntries([healed], { singleRow: true });
        })
        .catch(() => undefined);
    }, 1500);
    return () => window.clearTimeout(timerId);
  }, [clockOffsetMs, commitDailyLeaderboardEntries, dailyBalances, dailyLeaderboardEntries, firebaseActiveUser?.uid, quotexUser, user]);

  const effectiveLeaderboardResetAt = useMemo(() => {
    const adjustedNow = Date.now() + clockOffsetMs;
    const nextWindowReset = getLeaderboardWindowBounds(adjustedNow).nextResetAtMs;
    if (
      typeof account.leaderboardResetAt === 'number' &&
      Number.isFinite(account.leaderboardResetAt) &&
      account.leaderboardResetAt > adjustedNow
    ) {
      return account.leaderboardResetAt;
    }
    return nextWindowReset;
  }, [account.leaderboardResetAt, clockOffsetMs]);

  const effectiveDailyBalances = useMemo(() => {
    if (dailyBalances.length > 0) return dailyBalances;
    const liveTrades = mergeLiveClosedTradesList(
      latestLiveClosedTradesRef.current,
      account.accountMode === 'LIVE' ? account.closedTrades : []
    );
    if (liveTrades.length === 0) return [];
    const activeUid = firebaseActiveUser?.uid ?? quotexUser?.uid;
    const hasHydratedQuotex =
      Boolean(quotexUser && activeUid && quotexHydratedUidRef.current === activeUid);
    const settledLiveBalance = hasHydratedQuotex
      ? quotexUser!.balance
      : roundUsd(
          Math.max(
            0,
            account.liveBalance +
              (account.accountMode === 'LIVE'
                ? account.activeTrades.reduce(
                    (sum, t) => sum + (t.stakeDeducted === true ? t.amount : 0),
                    0
                  )
                : 0)
          )
        );
    return reconcileDailyBalancesFromClosedTrades(liveTrades, settledLiveBalance);
  }, [
    account.accountMode,
    account.activeTrades,
    account.closedTrades,
    account.liveBalance,
    dailyBalances,
    firebaseActiveUser?.uid,
    mergeLiveClosedTradesList,
    quotexUser,
  ]);

  const adminSharedStore = useMemo<AdminSharedStore>(
    () => ({
      stats: adminStats,
      setStats: setAdminStats,
      deposits: adminDeposits,
      setDeposits: setAdminDeposits,
      withdrawals: adminWithdrawals,
      setWithdrawals: setAdminWithdrawals,
      traders: adminTraders,
      setTraders: setAdminTraders,
      paymentMethods,
      setPaymentMethods,
      payouts,
      otcControls,
      setOtcControls,
      otcExposures: adminOtcExposures,
      setOtcExposures: setAdminOtcExposures,
      notifications,
      setNotifications,
      bonusCodes: adminBonusCodes,
      setBonusCodes: setAdminBonusCodes,
      emailStatus: adminEmailStatus,
      setEmailStatus: setAdminEmailStatus,
      emailOutbox: adminEmailOutbox,
      setEmailOutbox: setAdminEmailOutbox,
      otpSettings,
      setOtpSettings,
      leaderboardSettings,
      setLeaderboardSettings,
      affiliateData: adminAffiliateData,
      setAffiliateData: setAdminAffiliateData,
      affiliateSettings: adminAffiliateSettings,
      setAffiliateSettings: setAdminAffiliateSettings,
      activeTab: adminTab,
      setActiveTab: setAdminTab,
      cloudUser,
      isCloudAdmin: effectiveIsCloudAdmin,
      cloudDbConnected,
      setCloudDbConnected,
      cloudLastSyncedAt,
      setCloudLastSyncedAt,
      firebaseIdToken,
      firebaseUid: firebaseActiveUser?.uid ?? null,
      supabaseStatus,
      setSupabaseStatus,
      supabaseConfigVersion,
    }),
    [
      adminAffiliateData,
      adminAffiliateSettings,
      adminBonusCodes,
      adminDeposits,
      adminEmailOutbox,
      adminEmailStatus,
      adminOtcExposures,
      adminStats,
      adminTab,
      adminTraders,
      adminWithdrawals,
      cloudDbConnected,
      cloudLastSyncedAt,
      cloudUser,
      effectiveIsCloudAdmin,
      firebaseActiveUser?.uid,
      firebaseIdToken,
      leaderboardSettings,
      notifications,
      otcControls,
      otpSettings,
      paymentMethods,
      payouts,
      supabaseConfigVersion,
      supabaseStatus,
    ]
  );

  if (isAdminRoute && !authChecked) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#04060b] text-white flex flex-col items-center justify-center gap-4">
        <Logo />
        <div className="w-6 h-6 rounded-full border-2 border-[#00e676] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (isAdminRoute && isOwnerAdmin) {
    return (
      <AdminDashboard
        userSessionToken={authTokenRef.current}
        sharedStore={adminSharedStore}
        onBackToTrade={handleBackFromAdmin}
        onPayoutsUpdated={(nextPayouts, nextUpdatedAt) =>
          applySettingsWithTimestamp({ payouts: nextPayouts, settingsUpdatedAt: nextUpdatedAt })
        }
        onOtcControlsUpdated={(nextControls, nextUpdatedAt) =>
          applySettingsWithTimestamp({ otcControls: nextControls, settingsUpdatedAt: nextUpdatedAt })
        }
        onLeaderboardSettingsUpdated={(nextLeaderboard, nextUpdatedAt) =>
          applySettingsWithTimestamp({
            leaderboardSettings: nextLeaderboard,
            settingsUpdatedAt: nextUpdatedAt,
          })
        }
        onPaymentMethodsUpdated={setPaymentMethods}
        onNotificationsUpdated={applyNotificationsUpdate}
        onOtpSettingsUpdated={setOtpSettings}
        onWalletUpdated={bootstrapSessionAndMarket}
      />
    );
  }

  if (!authChecked || isHydratingAccount) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#04060b] text-white flex flex-col items-center justify-center gap-4">
        <Logo />
        <div className="w-6 h-6 rounded-full border-2 border-[#00e676] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (isAffiliateRoute) {
    return (
      <>
        <InAppBrowserBanner />
        <AffiliatePortal
          user={user}
          paymentMethods={paymentMethods}
          subAffiliateCodeHint={subAffiliateCodeHint || undefined}
          apiFetch={apiFetch}
          onBackToApp={() => {
            returnToAffiliateAfterAuthRef.current = false;
            navigateToPath('/');
          }}
          onRequireAuth={(mode) => {
            returnToAffiliateAfterAuthRef.current = true;
            setAuthMode(mode);
            setDemoAccessGranted(false);
            navigateToPath('/');
          }}
          onPartnerStatusChange={setIsAffiliatePartner}
        />
      </>
    );
  }

  if (!user && !demoAccessGranted) {
    return (
      <div className="min-h-[100dvh] w-full flex flex-col bg-[#04060b]">
        <InAppBrowserBanner />
        <LandingAuthPage
          initialMode={authMode}
          language={platformSettings.language}
          savedAccounts={savedAccounts}
          paymentMethods={paymentMethods}
          topPayoutPercent={Math.max(92, ...Object.values(payouts))}
          onChangeLanguage={(language) => updatePlatformSettings({ language })}
          onEnterDemo={() => {
            returnToAffiliateAfterAuthRef.current = false;
            setDemoAccessGranted(true);
            setActiveTab('trade');
          }}
          onLogin={handleLogin}
          onVerifyLoginOtp={handleVerifyLoginOtp}
          onResendLoginOtp={handleResendLoginOtp}
          onGoogleLogin={handleGoogleLogin}
          onRemoveSavedAccount={handleRemoveSavedAccount}
          onSignup={handleSignup}
          onRequestPasswordReset={handleRequestPasswordReset}
          onVerifyPasswordReset={handleVerifyPasswordReset}
          onOpenAffiliate={() => navigateToPath('/affiliate')}
        />
      </div>
    );
  }

  return (
    <div
      className={`h-[100dvh] lg:h-screen flex flex-col bg-[#0b0e11] text-[#f1f5f9] overflow-x-hidden ${
        activeTab === 'trade' ? 'overflow-hidden' : 'lg:overflow-hidden'
      }`}
    >
      <InAppBrowserBanner />
      <TopBar
        accountMode={account.accountMode}
        balance={account.balance}
        demoBalance={account.demoBalance}
        liveBalance={account.liveBalance}
        balanceLoading={account.accountMode === 'LIVE' && Boolean(user) && !liveBalanceLoaded}
        activeTradesCount={account.activeTrades.length}
        user={user}
        switchingAccount={isSwitchingAccount}
        notifications={notifications}
        readNotificationIds={readNotificationIds}
        unreadNotificationsCount={unreadNotificationsCount}
        notificationsOpen={notificationsOpen}
        onToggleNotifications={() => {
          setMobileHelpOpen(false);
          setMobileMoreOpen(false);
          setNotificationsOpen((prev) => !prev);
        }}
        onCloseNotifications={() => setNotificationsOpen(false)}
        onMarkNotificationRead={handleMarkNotificationRead}
        onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
        onOpenActiveTrades={() => setMobileTradesOpen(true)}
        onSwitchAccountMode={handleSwitchAccountMode}
        onRefillDemo={handleRefillDemo}
        onNavigateDeposit={() => handleSelectTab('deposit')}
        onNavigateAuth={(mode) => handleNavigateAuth(mode)}
        onNavigateProfile={handleNavigateProfile}
        onToggleMobileMenu={() => setMobileMenuOpen((prev) => !prev)}
      />

      {/* Slim Dismissible Mobile Status Strip (32px height, hidden on lg+) */}
      {mobileStripVisible && activeTab === 'trade' && (
        <div
          data-testid="mobile-status-strip"
          className="lg:hidden h-8 shrink-0 bg-[#12161f] border-b border-white/[0.06] px-3 flex items-center justify-between gap-2 text-[11px]"
        >
          <button
            type="button"
            onClick={() => setMobileTradesOpen(true)}
            className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#00c853] shrink-0" aria-hidden="true" />
            <span className="text-slate-300 truncate">
              {account.activeTrades.length > 0
                ? `${account.activeTrades.length} Active Position${account.activeTrades.length === 1 ? '' : 's'} · Tap to view`
                : 'OTC 24/7 & Live FX · Instant Execution · Up to 92%'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMobileStripVisible(false)}
            aria-label="Dismiss status strip"
            data-testid="mobile-strip-dismiss"
            className="w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06] shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          leaderboardOpen={leaderboardOpen}
          settingsOpen={settingsOpen}
          onToggleSettings={handleToggleSettings}
          soundEnabled={platformSettings.soundEnabled}
          onToggleSound={() =>
            updatePlatformSettings({ soundEnabled: !platformSettings.soundEnabled })
          }
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => void handleToggleFullscreen()}
          language={platformSettings.language}
          onSelectTab={handleSelectTab}
          onOpenAdmin={() => navigateToPath('/admin')}
          onOpenAffiliate={isAffiliatePartner ? () => navigateToPath('/affiliate') : undefined}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          activeTradesCount={account.activeTrades.length}
          user={user}
          onNavigateAuth={(mode) => handleNavigateAuth(mode)}
        />

        {/* Docked Side Panel Leaderboard (beside chart on desktop, clean overlay drawer on mobile) */}
        {leaderboardOpen && activeTab === 'trade' && (
          <>
            <aside
              aria-label="Leader Board Side Panel"
              data-testid="leaderboard-docked-aside"
              className="hidden lg:flex w-[356px] 2xl:w-[405px] h-full shrink-0 border-r border-white/[0.08] bg-[#151a24]"
            >
              <LeaderboardView
                entries={reconciledLeaderboardEntries}
                user={user}
                resetAtMs={effectiveLeaderboardResetAt}
                clockOffsetMs={clockOffsetMs}
                maxDisplayCount={
                  leaderboardSettings.maxDisplayCount ?? DEFAULT_LEADERBOARD_DISPLAY_LIMIT
                }
                onAutoRefresh={() => void refreshLeaderboardState()}
                onClose={() => setLeaderboardOpen(false)}
              />
            </aside>

            <div className="fixed inset-0 z-40 lg:hidden flex">
              <div
                className="fixed inset-0 bg-black/70"
                onClick={() => setLeaderboardOpen(false)}
                aria-hidden="true"
              />
              <aside className="relative w-full max-w-[440px] h-full bg-[#151a24] sm:border-r sm:border-white/[0.08] z-10">
                <LeaderboardView
                  entries={reconciledLeaderboardEntries}
                  user={user}
                  resetAtMs={effectiveLeaderboardResetAt}
                  clockOffsetMs={clockOffsetMs}
                  maxDisplayCount={
                    leaderboardSettings.maxDisplayCount ?? DEFAULT_LEADERBOARD_DISPLAY_LIMIT
                  }
                  onAutoRefresh={() => void refreshLeaderboardState()}
                  onClose={() => setLeaderboardOpen(false)}
                />
              </aside>
            </div>
          </>
        )}

        {/* Responsive Docked Settings Drawer (docked beside sidebar on desktop, overlay drawer on mobile) */}
        {settingsOpen && activeTab === 'trade' && (
          <>
            <div
              className="fixed inset-0 z-30 bg-black/70 lg:hidden"
              onClick={() => setSettingsOpen(false)}
              aria-hidden="true"
            />
            <aside
              aria-label="Platform Settings Side Panel"
              data-testid="settings-docked-aside"
              className="fixed inset-y-0 left-0 z-40 w-[min(320px,88vw)] lg:static lg:z-auto lg:w-[276px] xl:w-[292px] h-full shrink-0 border-r border-white/[0.08]"
            >
              <SettingsPanel
                settings={platformSettings}
                onUpdateSettings={updatePlatformSettings}
                onClose={() => setSettingsOpen(false)}
              />
            </aside>
          </>
        )}

        <main
          className={`flex-1 flex flex-col lg:flex-row min-w-0 min-h-0 ${
            activeTab === 'trade' ? 'overflow-hidden' : 'overflow-y-auto lg:overflow-hidden'
          }`}
        >
          {activeTab === 'trade' && (
            <>
              <div className="flex-1 flex flex-col min-w-0 min-h-0">
                <TradingChart
                  selectedSymbol={selectedSymbol}
                  onSelectSymbol={setSelectedSymbol}
                  timeframe={timeframe}
                  onChangeTimeframe={setTimeframe}
                  quotes={quotes}
                  payouts={payouts}
                  otcControls={otcControls}
                  onLivePrice={handleLivePrice}
                  activeTrades={account.activeTrades}
                  closedTrades={account.closedTrades}
                  clockOffsetMs={clockOffsetMs}
                  accountMode={account.accountMode}
                  forexMarketOpen={forexMarketOpen}
                  otcFeedMode={otcFeedMode}
                  onOpenMobileTrades={() => {
                    setMobileHelpOpen(false);
                    setMobileMoreOpen(false);
                    setMobileAssetSheetOpen(false);
                    setMobileTradesOpen(true);
                  }}
                  mobileTradesCount={account.activeTrades.length}
                  chartStyle={platformSettings.chartStyle}
                  onChangeChartStyle={(chartStyle) =>
                    updatePlatformSettings({ chartStyle })
                  }
                  themeTemplate={platformSettings.themeTemplate}
                  gridOpacity={platformSettings.gridOpacity}
                  autoScrolling={platformSettings.autoScrolling}
                  timezoneOffsetMinutes={platformSettings.timezoneOffsetMinutes}
                  upCandleColor={platformSettings.upCandleColor}
                  downCandleColor={platformSettings.downCandleColor}
                  chartBgImage={platformSettings.chartBgImage}
                  chartBgOpacity={platformSettings.chartBgOpacity}
                />
              </div>

              <TradeExecutionPanel
                accountMode={account.accountMode}
                selectedSymbol={selectedSymbol}
                payoutPercent={payouts[selectedSymbol]}
                livePrice={quotes[selectedSymbol].price}
                balance={account.balance}
                durationSeconds={durationSeconds}
                onChangeDuration={setDurationSeconds}
                expiryMode={expiryMode}
                onChangeExpiryMode={(mode) => {
                  setExpiryMode(mode);
                  if (mode === 'clock') {
                    setSelectedClockExpiryMs(
                      getFirstAvailableClockExpiryMs(Date.now() + clockOffsetMsRef.current)
                    );
                  }
                }}
                selectedClockExpiryMs={selectedClockExpiryMs}
                onChangeClockExpiryMs={setSelectedClockExpiryMs}
                investment={investment}
                onChangeInvestment={(amt) => {
                  setTradeError(null);
                  setInvestment(amt);
                }}
                onPlaceTrade={handlePlaceTrade}
                isSubmitting={isSubmittingTrade}
                errorMessage={tradeError}
                marketEnabled={!isOtcSymbol(selectedSymbol) || otcControls[selectedSymbol]?.enabled !== false}
                forexMarketOpen={forexMarketOpen}
                onSwitchToOtc={() => setSelectedSymbol('EURUSD_OTC')}
                onOpenMobileAssetPicker={() => {
                  setMobileHelpOpen(false);
                  setMobileMoreOpen(false);
                  setMobileTradesOpen(false);
                  setMobileAssetSheetOpen(true);
                }}
                activeTrades={account.activeTrades}
                closedTrades={account.closedTrades}
                quotes={quotes}
                oneClickTrade={platformSettings.oneClickTrade}
                timezoneOffsetMinutes={platformSettings.timezoneOffsetMinutes}
                clockOffsetMs={clockOffsetMs}
                language={platformSettings.language}
              />
            </>
          )}

          {activeTab === 'transactions' && (
            <TransactionsView
              transactions={reconcileTransactionsWithWalletRequests(
                account.transactions,
                recentDeposits,
                recentWithdrawals,
                account.liveBalance
              )}
              dailyBalances={account.accountMode === 'LIVE' ? effectiveDailyBalances : []}
            />
          )}

          {activeTab === 'auth' && (
            <AuthView
              initialMode={authMode}
              noticeMessage={authNotice}
              savedAccounts={savedAccounts}
              onLogin={handleLogin}
              onVerifyLoginOtp={handleVerifyLoginOtp}
              onResendLoginOtp={handleResendLoginOtp}
              onRemoveSavedAccount={handleRemoveSavedAccount}
              onSignup={handleSignup}
              onGoogleLogin={handleGoogleLogin}
              onCancelToTrade={() => handleSelectTab('trade')}
            />
          )}

          {activeTab === 'profile' && user && (
            <ProfileView
              key={user.id}
              user={user}
              liveBalance={account.liveBalance}
              onUpdateProfile={handleUpdateProfile}
              onUpdateAvatar={handleUpdateAvatar}
              onSubmitVerification={handleSubmitVerification}
              onLogout={handleLogout}
            />
          )}
        </main>
      </div>

      {/* Slim 54px Mobile Bottom Navigation Bar */}
      <MobileBottomNav
        activeTab={activeTab}
        leaderboardOpen={leaderboardOpen}
        helpOpen={mobileHelpOpen}
        moreOpen={mobileMoreOpen}
        activeTradesCount={account.activeTrades.length}
        onAction={handleMobileBottomAction}
      />

      {/* Mobile Active / Closed Trades History Drawer */}
      {mobileTradesOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex flex-col justify-end">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileTradesOpen(false)}
            aria-hidden="true"
          />
          <div
            data-testid="mobile-trades-drawer"
            className="relative bg-[#151a21] border-t border-white/[0.1] rounded-t-2xl max-h-[75vh] flex flex-col overflow-hidden z-10 pb-2"
          >
            <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between shrink-0">
              <span className="text-sm font-bold text-white">Trade History &amp; Positions</span>
              <button
                type="button"
                onClick={() => setMobileTradesOpen(false)}
                aria-label="Close trades drawer"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <TradesHistoryPanel
              key={`mob-trades-${account.activeTrades.length > 0 ? 'active' : 'closed'}`}
              activeTrades={account.activeTrades}
              closedTrades={account.closedTrades}
              quotes={quotes}
              defaultTab={account.activeTrades.length > 0 ? 'active' : 'closed'}
              drawerMode
              clockOffsetMs={clockOffsetMs}
            />
          </div>
        </div>
      )}

      {/* Mobile Asset Picker Drawer (replaces top market selector on mobile) */}
      {mobileAssetSheetOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex flex-col justify-end">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileAssetSheetOpen(false)}
            aria-hidden="true"
          />
          <div
            data-testid="mobile-asset-sheet"
            className="relative bg-[#151a21] border-t border-white/[0.1] rounded-t-2xl max-h-[78vh] flex flex-col overflow-hidden z-10"
          >
            <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between shrink-0">
              <span className="text-sm font-bold text-white">Select Market</span>
              <button
                type="button"
                onClick={() => setMobileAssetSheetOpen(false)}
                aria-label="Close market selector"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <AssetSelector
              selectedSymbol={selectedSymbol}
              onSelectSymbol={setSelectedSymbol}
              quotes={quotes}
              payouts={payouts}
              otcControls={otcControls}
              forexMarketOpen={forexMarketOpen}
              variant="inline"
              onSelectDone={() => setMobileAssetSheetOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Mobile Help / Trading Guide Sheet */}
      {mobileHelpOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex flex-col justify-end">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileHelpOpen(false)}
            aria-hidden="true"
          />
          <div
            data-testid="mobile-help-sheet"
            className="relative bg-[#151a21] border-t border-white/[0.1] rounded-t-2xl p-4 space-y-3 z-10"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">Quick Trading Guide</h2>
              <button
                type="button"
                onClick={() => setMobileHelpOpen(false)}
                aria-label="Close help sheet"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 text-xs text-slate-300">
              <div className="bg-[#0b0e11] border border-white/[0.07] rounded-xl p-3">
                <div className="font-semibold text-white mb-0.5">1. Choose Market &amp; Expiration</div>
                <p className="text-slate-400">
                  Switch between 24/7 OTC markets and Live Forex pairs in the top pair selector, then pick 30s, 1m, 2m, or 5m duration.
                </p>
              </div>
              <div className="bg-[#0b0e11] border border-white/[0.07] rounded-xl p-3">
                <div className="font-semibold text-white mb-0.5">2. Set Stake &amp; Execute Buy / Sell</div>
                <p className="text-slate-400">
                  Tap SWITCH to toggle between $1 and $10 steppers, verify your exact payout return, and tap Buy (↑) or Sell (↓).
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile More Actions Sheet */}
      {mobileMoreOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex flex-col justify-end">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMoreOpen(false)}
            aria-hidden="true"
          />
          <div
            data-testid="mobile-more-sheet"
            className="relative bg-[#151a21] border-t border-white/[0.1] rounded-t-2xl p-4 space-y-2 z-10"
          >
            <div className="flex items-center justify-between pb-1">
              <span className="text-sm font-bold text-white">Account &amp; Tools</span>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                aria-label="Close more sheet"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setMobileTradesOpen(true);
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-[#0b0e11] border border-white/[0.08] text-xs font-semibold text-white cursor-pointer"
              >
                <History className="w-4 h-4 text-[#00c853]" />
                <span>Trades ({account.activeTrades.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  handleSelectTab('deposit');
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-[#0b0e11] border border-white/[0.08] text-xs font-semibold text-white cursor-pointer"
              >
                <ArrowDownToLine className="w-4 h-4 text-[#00c853]" />
                <span>Deposit</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  handleSelectTab('withdraw');
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-[#0b0e11] border border-white/[0.08] text-xs font-semibold text-white cursor-pointer"
              >
                <ArrowUpFromLine className="w-4 h-4 text-sky-400" />
                <span>Withdraw</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  handleSelectTab('transactions');
                }}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-[#0b0e11] border border-white/[0.08] text-xs font-semibold text-white cursor-pointer"
              >
                <ReceiptText className="w-4 h-4 text-amber-300" />
                <span>Transactions</span>
              </button>
            </div>
            <div className={`grid ${isOwnerAdmin ? 'grid-cols-3' : 'grid-cols-2'} gap-2`}>
              <button
                type="button"
                data-testid="mobile-more-settings-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setLeaderboardOpen(false);
                  setSettingsOpen(true);
                }}
                className="flex items-center justify-center gap-1.5 p-3 rounded-xl bg-[#0b0e11] border border-white/[0.08] text-xs font-semibold text-white cursor-pointer"
              >
                <Settings className="w-4 h-4 text-[#0284c7] shrink-0" />
                <span>Settings</span>
              </button>
              {isAffiliatePartner && (
                <button
                  type="button"
                  data-testid="mobile-more-affiliate-btn"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    navigateToPath('/affiliate');
                  }}
                  className="flex items-center justify-center gap-1.5 p-3 rounded-xl bg-[#0b0e11] border border-white/[0.08] text-xs font-semibold text-[#00c853] hover:text-white cursor-pointer"
                >
                  <Handshake className="w-4 h-4 text-[#00c853] shrink-0" />
                  <span>Partners</span>
                </button>
              )}
              {isOwnerAdmin && (
                <button
                  type="button"
                  data-testid="mobile-more-admin-btn"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    navigateToPath('/admin');
                  }}
                  className="flex items-center justify-center gap-1.5 p-3 rounded-xl bg-[#0b0e11] border border-white/[0.08] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>Admin</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <DepositModal
        open={depositModalOpen}
        accountMode={account.accountMode}
        demoBalance={account.demoBalance}
        liveBalance={account.liveBalance}
        paymentMethods={paymentMethods}
        recentDeposits={recentDeposits}
        onClose={handleCloseDepositModal}
        onRefillDemo={handleRefillDemo}
        onSubmitDeposit={handleSubmitCryptoDeposit}
      />

      <WithdrawalModal
        open={withdrawModalOpen}
        userEmail={user?.email ?? null}
        withdrawOtpEnabled={otpSettings.withdrawOtpEnabled}
        liveBalance={account.liveBalance}
        paymentMethods={paymentMethods}
        recentDeposits={recentDeposits}
        liveTransactions={liveTransactionsForWithdraw}
        recentWithdrawals={recentWithdrawals}
        onClose={handleCloseWithdrawModal}
        onOpenDeposit={handleOpenDepositFromWithdraw}
        onOpenLogin={handleOpenLoginFromWithdraw}
        onRequestWithdrawOtp={handleRequestWithdrawOtp}
        onSubmitWithdrawal={handleSubmitCryptoWithdrawal}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          data-testid="app-toast"
          className={`fixed bottom-4 right-4 z-[120] max-w-sm flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border shadow-xl text-xs font-medium backdrop-blur-md transition-all ${
            toast.kind === 'error'
              ? 'bg-[#2a1215]/95 border-rose-500/45 text-rose-100'
              : toast.kind === 'success'
                ? 'bg-[#0f291c]/95 border-emerald-500/45 text-emerald-100'
                : 'bg-[#161c28]/95 border-sky-500/45 text-sky-100'
          }`}
        >
          <span className="leading-snug">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="shrink-0 p-0.5 rounded hover:bg-white/10 text-current opacity-80 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
