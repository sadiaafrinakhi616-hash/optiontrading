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
import { onIdTokenChanged, signInWithPopup, signOut } from 'firebase/auth';
import { AuthView, type AuthMode } from './components/AuthView';
import { LandingAuthPage } from './components/LandingAuthPage';
import { Logo } from './components/Logo';
import { ProfileView } from './components/ProfileView';
import { AssetSelector, type TickerQuote } from './components/AssetSelector';
import { auth, googleProvider, isFirestoreQuotaPaused, testConnection } from './firebase';
import firebaseConfig from '../firebase-applet-config.json';
import { parseFirebaseGoogleAuthError } from './shared/firebaseAuthHelpers';
import {
  decodePendingTradesJson,
  encodePendingTradesJson,
  getUtcDayKey,
} from './shared/firestorePayload';
import {
  buildLiveDailyLeaderboard,
  getLeaderboardWindowBounds,
  reconcileCurrentUserLeaderboardEntries,
} from './shared/leaderboard';
import {
  hasExternalApiBase,
  parseApiResponse,
  resolveApiUrl,
} from './utils/apiClient';
import {
  loadDailyLeaderboardFromCloud,
  loadNotificationsFromCloud,
  loadPaymentMethodsFromCloud,
  loadPlatformSettingsFromCloud,
  loadUserAccountFromCloud,
  loadUserSubcollectionsFromCloud,
  saveUserAccountToCloud,
  subscribePlatformSettingsFromCloud,
  syncUserClosedTradesBatchToCloud,
  syncUserDepositsBatchToCloud,
  syncUserLiveLeaderboardDailyToCloud,
  syncUserTransactionsBatchToCloud,
  syncUserWithdrawalsBatchToCloud,
} from './utils/firebaseConfigStore';
import {
  computeAvailableLiveBalance,
  quotexTradeDocToClosedTrade,
  quotexUsersToLeaderboardEntries,
  type DailyBalanceDoc,
  type QuotexTradeDoc,
  type QuotexUserDoc,
} from './shared/quotexPersistence';
import {
  applyWalletDeltaToQuotexUser,
  ensureQuotexUserInitialized,
  settleTradeAtomicallyInFirestore,
  subscribeDailyBalancesRealtime,
  subscribeQuotexLeaderboardRealtime,
  subscribeQuotexTradesRealtime,
  subscribeQuotexUserRealtime,
  syncAuthoritativeBalanceToQuotexUser,
} from './utils/quotexFirestore';
import { playTradeSound, primeTradeAudio } from './utils/sound';
import {
  loadPlatformSettings,
  savePlatformSettings,
  type PlatformSettings,
} from './utils/platformSettings';
import {
  ASSET_MAP,
  ASSETS,
  DEMO_REFILL_TARGET,
  DEFAULT_ASSET_PAYOUTS,
  DEFAULT_OTC_CONTROLS,
  DEFAULT_PAYMENT_METHODS,
  applyOptimisticTradeToState,
  calculateDemoRefillAmount,
  evaluateFloatingOutcome,
  generateClientTradeId,
  isForexMarketOpenUtc,
  isOtcSymbol,
  isValidAssetSymbol,
  isValidExpiration,
  mergeClosedTradesById,
  mergeWalletRequestsById,
  mergeWalletTransactionsById,
  reconcileAccountStateWithPendingTrades,
  reconcileTransactionsWithWalletRequests,
  rollbackOptimisticTradeFromState,
  validateTradeOrder,
  type AccountMode,
  type AccountState,
  type ActiveTrade,
  type AdminBroadcastNotification,
  type AssetPayoutMap,
  type AssetSymbol,
  type ClosedTrade,
  type CryptoDepositRequest,
  type CryptoWithdrawalRequest,
  type ExpirationSeconds,
  type OtcControlMap,
  type PaymentMethodConfig,
  type PendingOptimisticTrade,
  type Timeframe,
  type TradeDirection,
} from './shared/trading';
import {
  canonicalizeEmail,
  isOwnerAdminEmail,
  type IdDocumentType,
  type SavedAccountEntry,
  type UserProfile,
} from './shared/auth';
import {
  DEFAULT_OTP_SECURITY_SETTINGS,
  type LoginSubmitResult,
  type OtpChallengePrompt,
  type OtpSecuritySettings,
} from './shared/emailAlerts';
import {
  extractReferralParamsFromLocation,
  normalizeCampaignSlug,
  normalizePartnerCode,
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

interface TerminalPrefs {
  selectedSymbol: AssetSymbol;
  timeframe: Timeframe;
  durationSeconds: ExpirationSeconds;
  investment: number;
}

function loadTerminalPrefs(): TerminalPrefs {
  const defaults: TerminalPrefs = {
    selectedSymbol: 'EURUSD_OTC',
    timeframe: '1m',
    durationSeconds: 60,
    investment: 100,
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(TERMINAL_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<TerminalPrefs>;
    return {
      selectedSymbol: isValidAssetSymbol(parsed.selectedSymbol)
        ? parsed.selectedSymbol
        : defaults.selectedSymbol,
      timeframe:
        parsed.timeframe === '15s' || parsed.timeframe === '1m' || parsed.timeframe === '5m'
          ? parsed.timeframe
          : defaults.timeframe,
      durationSeconds: isValidExpiration(parsed.durationSeconds)
        ? parsed.durationSeconds
        : defaults.durationSeconds,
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
      new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
    ]);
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
  const [isAffiliateRoute, setIsAffiliateRoute] = useState<boolean>(
    () => typeof window !== 'undefined' && isAffiliatePath(window.location.pathname)
  );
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileStripVisible, setMobileStripVisible] = useState(true);
  const [mobileHelpOpen, setMobileHelpOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [mobileTradesOpen, setMobileTradesOpen] = useState(false);
  const [mobileAssetSheetOpen, setMobileAssetSheetOpen] = useState(false);
  const [depositModalOpen, setDepositModalOpen] = useState(false);
  const [withdrawModalOpen, setWithdrawModalOpen] = useState(false);
  const [notifications, setNotifications] = useState<AdminBroadcastNotification[]>([]);
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>(() =>
    loadReadNotificationIds()
  );
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const [user, setUser] = useState<UserProfile | null>(null);
  const currentUserRef = useRef<UserProfile | null>(null);
  currentUserRef.current = user;
  const accountStateOwnerRef = useRef<string | null>(null);
  const walletRequestsOwnerRef = useRef<string | null>(null);
  const isOwnerAdmin = isOwnerAdminEmail(user?.email);
  const [authChecked, setAuthChecked] = useState(false);
  const [demoAccessGranted, setDemoAccessGranted] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') === '1' || params.get('demo') === '1';
  });
  const [savedAccounts, setSavedAccounts] = useState<SavedAccountEntry[]>(() =>
    loadSavedAccounts()
  );
  const authTokenRef = useRef<string | null>(null);
  const firebaseIdTokenRef = useRef<string | null>(null);
  const firebaseUidRef = useRef<string | null>(null);
  const [firebaseVerifiedUser, setFirebaseVerifiedUser] = useState<{
    uid: string;
    email: string;
    displayName: string;
  } | null>(null);
  const firebaseVerifiedUserRef = useRef(firebaseVerifiedUser);
  firebaseVerifiedUserRef.current = firebaseVerifiedUser;
  const [quotexUser, setQuotexUser] = useState<QuotexUserDoc | null>(null);
  const quotexUserRef = useRef<QuotexUserDoc | null>(null);
  quotexUserRef.current = quotexUser;
  const [quotexTrades, setQuotexTrades] = useState<QuotexTradeDoc[]>([]);
  const quotexTradesRef = useRef<QuotexTradeDoc[]>([]);
  quotexTradesRef.current = quotexTrades;
  const [dailyBalances, setDailyBalances] = useState<DailyBalanceDoc[]>([]);
  const [quotexLeaderboardUsers, setQuotexLeaderboardUsers] = useState<QuotexUserDoc[]>([]);
  const quotexHydratedUidRef = useRef<string | null>(null);
  const quotexServerMissingUidRef = useRef<string | null>(null);
  const quotexInitAttemptedUidRef = useRef<string | null>(null);
  const settledTradeIdsRef = useRef<Set<string>>(new Set());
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
  });
  const latestLiveClosedTradesRef = useRef<ClosedTrade[]>([]);
  const [cloudSyncRetryTick, setCloudSyncRetryTick] = useState(0);
  const cloudSyncRetryTimerRef = useRef<number | null>(null);
  const cloudSyncRetryCountRef = useRef(0);
  const cloudSyncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingLoginRememberMeRef = useRef<boolean>(true);
  const hasHydratedUserAccountRef = useRef(false);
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
  const [investment, setInvestment] = useState<number>(
    initialPrefsRef.current.investment
  );
  const [payouts, setPayouts] = useState<AssetPayoutMap>({ ...DEFAULT_ASSET_PAYOUTS });
  const [otcControls, setOtcControls] = useState<OtcControlMap>({ ...DEFAULT_OTC_CONTROLS });
  const settingsUpdatedAtRef = useRef<number>(0);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodConfig[]>(
    DEFAULT_PAYMENT_METHODS
  );
  const [otpSettings, setOtpSettings] = useState<OtpSecuritySettings>({
    ...DEFAULT_OTP_SECURITY_SETTINGS,
  });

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
        JSON.stringify({ selectedSymbol, timeframe, durationSeconds, investment })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [selectedSymbol, timeframe, durationSeconds, investment]);

  useEffect(() => {
    savePlatformSettings(platformSettings);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', platformSettings.themeTemplate);
    }
  }, [platformSettings]);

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

  const [account, setAccount] = useState<AccountState>({
    accountMode: 'DEMO',
    balance: 10000,
    demoBalance: 10000,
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
  });
  const accountRef = useRef<AccountState>(account);
  accountRef.current = account;
  const pendingOptimisticTradesRef = useRef<Map<string, PendingOptimisticTrade>>(new Map());
  const tradeSubmitQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [recentDeposits, setRecentDeposits] = useState<CryptoDepositRequest[]>([]);
  const [recentWithdrawals, setRecentWithdrawals] = useState<CryptoWithdrawalRequest[]>([]);

  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const clockOffsetMsRef = useRef(0);
  clockOffsetMsRef.current = clockOffsetMs;
  const [forexMarketOpen, setForexMarketOpen] = useState<boolean>(
    () => isForexMarketOpenUtc().open
  );
  const [otcFeedMode, setOtcFeedMode] = useState<'EXTERNAL_API_LIVE' | 'SMOOTH_INTERNAL_ENGINE'>(
    'SMOOTH_INTERNAL_ENGINE'
  );
  const isSubmittingTrade = false;
  const [isSwitchingAccount, setIsSwitchingAccount] = useState(false);
  const [tradeError, setTradeError] = useState<string | null>(null);
  const settlingRef = useRef(false);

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
    return fetch(resolveApiUrl(url), {
      ...init,
      headers,
      credentials: hasExternalApiBase() ? 'include' : 'same-origin',
    });
  }, []);

  const applySettingsWithTimestamp = useCallback(
    (next: {
      payouts?: AssetPayoutMap;
      otcControls?: OtcControlMap;
      settingsUpdatedAt?: number;
    }) => {
      const incomingTs =
        typeof next.settingsUpdatedAt === 'number' && Number.isFinite(next.settingsUpdatedAt)
          ? next.settingsUpdatedAt
          : 0;
      if (incomingTs > 0 && settingsUpdatedAtRef.current > incomingTs) {
        return;
      }
      if (incomingTs > settingsUpdatedAtRef.current) {
        settingsUpdatedAtRef.current = incomingTs;
      }
      if (next.payouts) {
        setPayouts(next.payouts);
      }
      if (next.otcControls) {
        setOtcControls(next.otcControls);
      }
    },
    []
  );

  const mergeLiveClosedTradesList = useCallback(
    (prev: readonly ClosedTrade[], incoming: readonly ClosedTrade[]): ClosedTrade[] =>
      mergeClosedTradesById(incoming, prev, 400),
    []
  );

  const applyAccountState = useCallback(
    (data: AccountState, options?: { authoritativeMutation?: boolean }) => {
      if (typeof data.serverTime === 'number' && Number.isFinite(data.serverTime)) {
        setClockOffsetMs(data.serverTime - Date.now());
      }
      applySettingsWithTimestamp({
        payouts: data.payouts,
        otcControls: data.otcControls,
        settingsUpdatedAt: data.settingsUpdatedAt,
      });
      if (Array.isArray(data.paymentMethods) && data.paymentMethods.length > 0) {
        setPaymentMethods(data.paymentMethods);
      }
      const currentUser = currentUserRef.current;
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
        const verifiedFbUid = firebaseVerifiedUserRef.current?.uid ?? null;
        const activeQuotexUser =
          verifiedFbUid && quotexHydratedUidRef.current === verifiedFbUid
            ? quotexUserRef.current
            : null;
        const quotexClosedTrades =
          data.accountMode === 'LIVE' && verifiedFbUid
            ? quotexTradesRef.current.map(quotexTradeDocToClosedTrade)
            : [];

        const nextClosed = mergeClosedTradesById(
          quotexClosedTrades.length > 0 ? quotexClosedTrades : data.closedTrades,
          quotexClosedTrades.length > 0
            ? mergeClosedTradesById(data.closedTrades, allowMerge ? prev.closedTrades : [], 400)
            : allowMerge
              ? prev.closedTrades
              : [],
          400
        );
        const nextTransactions =
          data.accountMode === 'LIVE'
            ? mergeWalletTransactionsById(
                data.transactions,
                allowMerge ? prev.transactions : [],
                250,
                120
              )
            : data.transactions;

        if (data.accountMode === 'LIVE') {
          latestLiveClosedTradesRef.current = mergeClosedTradesById(
            nextClosed,
            sameOwner ? latestLiveClosedTradesRef.current : [],
            400
          );
        }

        const liveForLeaderboard =
          data.accountMode === 'LIVE' ? nextClosed : latestLiveClosedTradesRef.current;
        const nextLeaderboard =
          currentUser && (data.accountMode === 'LIVE' || liveForLeaderboard.length > 0)
            ? reconcileCurrentUserLeaderboardEntries({
                entries: data.leaderboard,
                userId: currentUser.id,
                traderName: currentUser.fullName,
                country: currentUser.country,
                liveClosedTrades: liveForLeaderboard,
                nowMs: data.serverTime ?? Date.now(),
              })
            : data.leaderboard;

        const baseMerged: AccountState = {
          ...data,
          closedTrades: nextClosed,
          transactions: nextTransactions,
          leaderboard: nextLeaderboard,
        };
        const reconciled = reconcileAccountStateWithPendingTrades(baseMerged, pendingEntries);
        if (data.accountMode === 'LIVE' && quotexClosedTrades.length > 0) {
          const quotexIds = new Set(quotexClosedTrades.map((t) => t.id));
          reconciled.activeTrades = reconciled.activeTrades.filter((t) => !quotexIds.has(t.id));
        }
        if (activeQuotexUser && (activeQuotexUser.balance > 0 || quotexTradesRef.current.length > 0)) {
          const availableLive = computeAvailableLiveBalance(
            activeQuotexUser.balance,
            reconciled.accountMode === 'LIVE' ? reconciled.activeTrades : []
          );
          reconciled.liveBalance = availableLive;
          if (reconciled.accountMode === 'LIVE') {
            reconciled.balance = availableLive;
          }
        }
        accountRef.current = reconciled;
        return reconciled;
      });
    },
    [applySettingsWithTimestamp]
  );

  const hydratePublicFirestoreFallback = useCallback(async () => {
    try {
      const [cloudMethods, cloudSettings, cloudNotifications] = await Promise.all([
        loadPaymentMethodsFromCloud().catch(() => null),
        loadPlatformSettingsFromCloud().catch(() => null),
        loadNotificationsFromCloud().catch(() => null),
      ]);
      if (cloudMethods && cloudMethods.length > 0) {
        setPaymentMethods(cloudMethods);
      }
      if (cloudSettings) {
        applySettingsWithTimestamp({
          payouts: cloudSettings.payouts,
          otcControls: cloudSettings.otcControls,
          settingsUpdatedAt: cloudSettings.settingsUpdatedAt,
        });
      }
      if (cloudNotifications && cloudNotifications.length > 0) {
        setNotifications(cloudNotifications);
      }
    } catch {
      // Non-fatal fallback
    }
  }, [applySettingsWithTimestamp]);

  const refreshWalletRequests = useCallback(async () => {
    try {
      const res = await apiFetch('/api/wallet/requests');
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
        setPaymentMethods(parsed.data.paymentMethods);
      } else if (parsed.isBackendUnavailable) {
        void hydratePublicFirestoreFallback();
      }
    } catch {
      // Ignore transient payment config fetch errors
    }
  }, [apiFetch, hydratePublicFirestoreFallback]);

  const lastVisibilitySyncRef = useRef<number>(0);

  const bootstrapSessionAndMarket = useCallback(async () => {
    const delays = [0, 400, 900];
    try {
      await waitForFirebaseAuthReady();
      const initialFbUser = auth.currentUser;
      if (initialFbUser && initialFbUser.emailVerified) {
        const initialToken = await initialFbUser.getIdToken().catch(() => null);
        if (initialToken) {
          firebaseIdTokenRef.current = initialToken;
          firebaseUidRef.current = initialFbUser.uid;
        }
      }
      for (let attempt = 0; attempt < delays.length; attempt += 1) {
        if (delays[attempt] > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, delays[attempt]));
        }
        try {
          const authRes = await apiFetch('/api/auth/me');
          if (authRes.status >= 500 && attempt < delays.length - 1) {
            continue;
          }
          const authParsed = await parseApiResponse<{
            authenticated: boolean;
            token?: string;
            user: UserProfile | null;
            state: AccountState;
            otpSettings?: OtpSecuritySettings;
          }>(authRes, 'Unable to verify session.');
          if (authParsed.ok && authParsed.data) {
            const authData = authParsed.data;
            if (authData.otpSettings) {
              setOtpSettings(authData.otpSettings);
            }
            if (authData.authenticated && authData.token) {
              authTokenRef.current = authData.token;
            }
            if (authData.authenticated && authData.user) {
              hasHydratedUserAccountRef.current = true;
              currentUserRef.current = authData.user;
              setUser(authData.user);
              applyAccountState(authData.state);
            } else {
              await waitForFirebaseAuthReady();
              const fbUser = auth.currentUser;
              let restoredViaGoogle = false;
              if (fbUser && fbUser.email && fbUser.emailVerified && !silentGoogleReauthBusyRef.current) {
                silentGoogleReauthBusyRef.current = true;
                try {
                  const idToken = await fbUser.getIdToken();
                  firebaseIdTokenRef.current = idToken;
                  firebaseUidRef.current = fbUser.uid;
                  const googleRes = await apiFetch('/api/auth/google', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ idToken, rememberMe: true }),
                  });
                  const googleParsed = await parseApiResponse<{
                    token?: string;
                    user?: UserProfile;
                    state?: AccountState;
                  }>(googleRes, 'Session restore failed.');
                  if (googleParsed.ok && googleParsed.data?.user && googleParsed.data.token) {
                    authTokenRef.current = googleParsed.data.token;
                    hasHydratedUserAccountRef.current = true;
                    currentUserRef.current = googleParsed.data.user;
                    setUser(googleParsed.data.user);
                    if (googleParsed.data.state) {
                      applyAccountState(googleParsed.data.state);
                    }
                    restoredViaGoogle = true;
                  }
                } catch {
                  // Fall back cleanly if silent re-auth fails
                } finally {
                  silentGoogleReauthBusyRef.current = false;
                }
              }

              if (!restoredViaGoogle) {
                currentUserRef.current = authData.user;
                setUser(authData.user);
                const stateRes = await apiFetch('/api/state');
                const stateParsed = await parseApiResponse<AccountState>(
                  stateRes,
                  'Unable to load account state.'
                );
                if (stateParsed.ok && stateParsed.data) {
                  applyAccountState(stateParsed.data);
                } else {
                  applyAccountState(authData.state);
                }
              }
            }
            await refreshWalletRequests();
          } else if (authParsed.isBackendUnavailable) {
            if (!hasExternalApiBase()) {
              staticHostDetectedRef.current = true;
            }
            await waitForFirebaseAuthReady();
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
              const sameFallbackOwner = accountStateOwnerRef.current === fallbackProfile.id;
              accountStateOwnerRef.current = fallbackProfile.id;
              const sameWalletOwner = walletRequestsOwnerRef.current === fallbackProfile.id;
              walletRequestsOwnerRef.current = fallbackProfile.id;
              currentUserRef.current = fallbackProfile;
              setUser(fallbackProfile);
              let cloudReadSucceeded = false;
              const [cloudUserAccount, cloudSubs] = await Promise.all([
                loadUserAccountFromCloud(fbUser.uid)
                  .then((docData) => {
                    cloudReadSucceeded = true;
                    return docData;
                  })
                  .catch(() => null),
                loadUserSubcollectionsFromCloud(fbUser.uid, {
                  userId: fallbackProfile.id,
                  userName: fallbackProfile.fullName,
                  userEmail: fallbackProfile.email,
                }).catch(() => null),
              ]);
              if (cloudSubs?.liveClosedTrades) {
                latestLiveClosedTradesRef.current = mergeLiveClosedTradesList(
                  sameFallbackOwner ? latestLiveClosedTradesRef.current : [],
                  cloudSubs.liveClosedTrades
                );
              }
              if (cloudUserAccount) {
                const cloudLedgerAt = cloudUserAccount.ledgerUpdatedAt ?? 0;
                ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current, cloudLedgerAt);
                lastSavedCloudLedgerAtRef.current = Math.max(
                  lastSavedCloudLedgerAtRef.current,
                  cloudLedgerAt
                );
                ensuredCloudAccountUidRef.current = fbUser.uid;
                const pendingLive = decodePendingTradesJson(cloudUserAccount.pendingLiveTradesJson);
                const pendingDemo = decodePendingTradesJson(cloudUserAccount.pendingDemoTradesJson);
                setAccount((prev) => {
                  const allowMerge =
                    sameFallbackOwner && prev.accountMode === cloudUserAccount.activeMode;
                  const nextClosed =
                    cloudUserAccount.activeMode === 'LIVE'
                      ? mergeClosedTradesById(
                          cloudSubs?.liveClosedTrades ?? [],
                          allowMerge ? prev.closedTrades : [],
                          400
                        )
                      : mergeClosedTradesById(
                          cloudSubs?.demoClosedTrades ?? [],
                          allowMerge ? prev.closedTrades : [],
                          400
                        );
                  const closedIds = new Set(nextClosed.map((t) => t.id));
                  const nextActive = (
                    cloudUserAccount.activeMode === 'LIVE' ? pendingLive : pendingDemo
                  ).filter((t) => !closedIds.has(t.id));
                  const nextTransactions =
                    cloudUserAccount.activeMode === 'LIVE'
                      ? mergeWalletTransactionsById(
                          cloudSubs?.transactions ?? [],
                          allowMerge ? prev.transactions : [],
                          250,
                          120
                        )
                      : prev.transactions;
                  return {
                    ...prev,
                    accountMode: cloudUserAccount.activeMode,
                    demoBalance: cloudUserAccount.demoBalance,
                    liveBalance: cloudUserAccount.liveBalance,
                    balance:
                      cloudUserAccount.activeMode === 'LIVE'
                        ? cloudUserAccount.liveBalance
                        : cloudUserAccount.demoBalance,
                    activeTrades: nextActive.length > 0 ? nextActive : prev.activeTrades,
                    closedTrades: nextClosed,
                    transactions: nextTransactions,
                    ledgerUpdatedAt: cloudLedgerAt,
                  };
                });
              }
              if (cloudSubs) {
                if (cloudSubs.deposits.length > 0) {
                  setRecentDeposits((prev) =>
                    mergeWalletRequestsById(cloudSubs.deposits, sameWalletOwner ? prev : [], 250)
                  );
                }
                if (cloudSubs.withdrawals.length > 0) {
                  setRecentWithdrawals((prev) =>
                    mergeWalletRequestsById(
                      cloudSubs.withdrawals,
                      sameWalletOwner ? prev : [],
                      250
                    )
                  );
                }
              }
              if (cloudReadSucceeded) {
                hasHydratedUserAccountRef.current = true;
              }
            }
            await hydratePublicFirestoreFallback();
            return;
          }
          try {
            const notifRes = await apiFetch('/api/notifications');
            const notifParsed = await parseApiResponse<{
              notifications?: AdminBroadcastNotification[];
            }>(notifRes, 'Failed to load notifications.');
            if (notifParsed.ok && notifParsed.data && Array.isArray(notifParsed.data.notifications)) {
              setNotifications(notifParsed.data.notifications);
            }
          } catch {
            // Ignore transient notification fetch error
          }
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
  }, [apiFetch, applyAccountState, hydratePublicFirestoreFallback, refreshWalletRequests]);

  const refreshAccountState = useCallback(async () => {
    try {
      const stateRes = await apiFetch('/api/state');
      const parsed = await parseApiResponse<AccountState>(stateRes, 'Failed to refresh state.');
      if (parsed.ok && parsed.data) {
        applyAccountState(parsed.data);
      }
    } catch {
      // Ignore transient refresh errors
    }
  }, [apiFetch, applyAccountState]);

  const refreshLeaderboardState = useCallback(async (options: { allowCloudFallback?: boolean } = {}) => {
    const allowCloudFallback = options.allowCloudFallback !== false;
    const localAdjustedNowMs = Date.now() + clockOffsetMs;
    const localDayKey = getUtcDayKey(localAdjustedNowMs);
    const liveTradesSnapshot =
      account.accountMode === 'LIVE'
        ? mergeLiveClosedTradesList(latestLiveClosedTradesRef.current, account.closedTrades)
        : latestLiveClosedTradesRef.current;

    try {
      const res = await apiFetch('/api/leaderboard');
      const parsed = await parseApiResponse<{
        leaderboard?: AccountState['leaderboard'];
        resetAtMs?: number;
        dayKey?: string;
        serverTime?: number;
      }>(res, 'Failed to load leaderboard.');
      if (parsed.ok && parsed.data && Array.isArray(parsed.data.leaderboard)) {
        if (typeof parsed.data.serverTime === 'number' && Number.isFinite(parsed.data.serverTime)) {
          setClockOffsetMs(parsed.data.serverTime - Date.now());
        }
        const resolvedNow = parsed.data.serverTime ?? localAdjustedNowMs;
        const resolvedDayKey = parsed.data.dayKey ?? getUtcDayKey(resolvedNow);
        const bounds = getLeaderboardWindowBounds(resolvedNow);
        if (resolvedDayKey === getUtcDayKey(resolvedNow)) {
          const reconciled =
            user && (account.accountMode === 'LIVE' || liveTradesSnapshot.length > 0)
              ? reconcileCurrentUserLeaderboardEntries({
                  entries: parsed.data.leaderboard,
                  userId: user.id,
                  traderName: user.fullName,
                  country: user.country,
                  liveClosedTrades: liveTradesSnapshot,
                  nowMs: resolvedNow,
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
      // Fall back to direct Cloud Firestore daily leaderboard query below
    }

    if (!allowCloudFallback || isFirestoreQuotaPaused()) {
      return;
    }

    try {
      const cloudEntries = await loadDailyLeaderboardFromCloud(localDayKey);
      const participants =
        user && (account.accountMode === 'LIVE' || liveTradesSnapshot.length > 0)
          ? [
              {
                id: user.id,
                cloudUid: firebaseUidRef.current ?? undefined,
                traderName: user.fullName,
                country: user.country,
                liveClosedTrades: liveTradesSnapshot,
                isCurrentUser: true,
              },
            ]
          : [];
      const built = buildLiveDailyLeaderboard(participants, localAdjustedNowMs, cloudEntries);
      setAccount((prev) => ({
        ...prev,
        leaderboard: built.entries,
        leaderboardResetAt: built.resetAtMs,
        serverTime: localAdjustedNowMs,
      }));
    } catch {
      // Ignore transient Cloud leaderboard fallback errors
    }
  }, [account.accountMode, account.closedTrades, apiFetch, clockOffsetMs, mergeLiveClosedTradesList, user]);

  useEffect(() => {
    const unsub = onIdTokenChanged(auth, (fbUser) => {
      if (!fbUser || !fbUser.emailVerified || !fbUser.email) {
        firebaseIdTokenRef.current = null;
        firebaseUidRef.current = null;
        setFirebaseVerifiedUser(null);
        return;
      }
      firebaseUidRef.current = fbUser.uid;
      setFirebaseVerifiedUser({
        uid: fbUser.uid,
        email: fbUser.email,
        displayName:
          fbUser.displayName?.trim() || fbUser.email.split('@')[0] || 'Trader',
      });
      void fbUser
        .getIdToken()
        .then((tok) => {
          if (auth.currentUser?.uid === fbUser.uid) {
            firebaseIdTokenRef.current = tok;
          }
        })
        .catch(() => undefined);
    });
    return () => unsub();
  }, []);

  // Real-time public Quotex leaderboard listener (`users` ordered by totalProfit desc)
  useEffect(() => {
    const unsub = subscribeQuotexLeaderboardRealtime((users) => {
      setQuotexLeaderboardUsers(users);
    });
    return () => unsub();
  }, []);

  // Per-user real-time Quotex Firestore listeners (Balance, Trades History, UTC Daily Balances)
  useEffect(() => {
    const uid = firebaseVerifiedUser?.uid;
    if (!uid) {
      quotexHydratedUidRef.current = null;
      quotexServerMissingUidRef.current = null;
      quotexInitAttemptedUidRef.current = null;
      settledTradeIdsRef.current.clear();
      setQuotexUser(null);
      setQuotexTrades([]);
      setDailyBalances([]);
      return;
    }

    const unsubUser = subscribeQuotexUserRealtime(
      uid,
      (docData) => {
        quotexHydratedUidRef.current = uid;
        quotexServerMissingUidRef.current = null;
        setQuotexUser(docData);
      },
      () => {
        quotexServerMissingUidRef.current = uid;
        if (hasHydratedUserAccountRef.current && quotexInitAttemptedUidRef.current !== uid) {
          quotexInitAttemptedUidRef.current = uid;
          const curUser = currentUserRef.current;
          const seedLive =
            accountRef.current.liveBalance > 0 ? accountRef.current.liveBalance : 0;
          void ensureQuotexUserInitialized({
            uid,
            displayName: curUser?.fullName || firebaseVerifiedUser.displayName,
            country: curUser?.country || 'BD',
            seedInitialBalance: seedLive,
          })
            .then((initialized) => {
              if (initialized && firebaseVerifiedUserRef.current?.uid === uid) {
                quotexHydratedUidRef.current = uid;
                setQuotexUser(initialized);
              }
            })
            .catch(() => undefined);
        }
      }
    );

    const unsubTrades = subscribeQuotexTradesRealtime(uid, (trades) => {
      for (const t of trades) {
        settledTradeIdsRef.current.add(t.id);
      }
      setQuotexTrades(trades);
    });

    const unsubDaily = subscribeDailyBalancesRealtime(uid, (rows) => {
      setDailyBalances(rows);
    });

    return () => {
      unsubUser();
      unsubTrades();
      unsubDaily();
    };
  }, [firebaseVerifiedUser]);

  // Finish one-time initialization ONLY after backend/fallback hydration has completed if Firestore reported !exists()
  useEffect(() => {
    const uid = firebaseVerifiedUser?.uid;
    if (!uid || !authChecked || !user) return;
    if (quotexServerMissingUidRef.current !== uid) return;
    if (quotexInitAttemptedUidRef.current === uid) return;
    if (quotexUser !== null) return;
    quotexInitAttemptedUidRef.current = uid;
    const seedLive = accountRef.current.liveBalance > 0 ? accountRef.current.liveBalance : 0;
    void ensureQuotexUserInitialized({
      uid,
      displayName: user.fullName || firebaseVerifiedUser.displayName,
      country: user.country || 'BD',
      seedInitialBalance: seedLive,
    })
      .then((initialized) => {
        if (initialized && firebaseVerifiedUserRef.current?.uid === uid) {
          quotexHydratedUidRef.current = uid;
          setQuotexUser(initialized);
        }
      })
      .catch(() => undefined);
  }, [authChecked, firebaseVerifiedUser, quotexUser, user]);

  // Synchronize authoritative Quotex user balance & immutable trades into terminal AccountState
  useEffect(() => {
    if (!firebaseVerifiedUser?.uid || !quotexUser) return;
    if (quotexHydratedUidRef.current !== firebaseVerifiedUser.uid) return;

    const convertedClosed = quotexTrades.map(quotexTradeDocToClosedTrade);

    // If user had an approved deposit on legacy store while new `users/{uid}` started at $0 with zero trades, preserve & backfill once
    if (
      quotexUser.balance === 0 &&
      quotexTrades.length === 0 &&
      accountRef.current.liveBalance > 0 &&
      recentDeposits.some((d) => d.status === 'APPROVED') &&
      !recentWithdrawals.some((w) => w.status !== 'REJECTED')
    ) {
      void syncAuthoritativeBalanceToQuotexUser({
        targetUid: quotexUser.uid,
        balance: accountRef.current.liveBalance,
      });
      return;
    }

    setAccount((prev) => {
      const settledQuotexIds = new Set(convertedClosed.map((t) => t.id));
      const nextActive =
        prev.accountMode === 'LIVE' && settledQuotexIds.size > 0
          ? prev.activeTrades.filter((t) => !settledQuotexIds.has(t.id))
          : prev.activeTrades;
      const availableLive = computeAvailableLiveBalance(
        quotexUser.balance,
        prev.accountMode === 'LIVE' ? nextActive : []
      );
      const nextClosed =
        prev.accountMode === 'LIVE' && convertedClosed.length > 0
          ? mergeClosedTradesById(convertedClosed, prev.closedTrades, 400)
          : prev.closedTrades;

      if (prev.accountMode === 'LIVE' && convertedClosed.length > 0) {
        latestLiveClosedTradesRef.current = mergeClosedTradesById(
          convertedClosed,
          latestLiveClosedTradesRef.current,
          400
        );
      }

      const nextBalance = prev.accountMode === 'LIVE' ? availableLive : prev.balance;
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
  }, [firebaseVerifiedUser, quotexTrades, quotexUser, recentDeposits, recentWithdrawals]);

  useEffect(() => {
    if (!leaderboardOpen || activeTab !== 'trade') return;
    void refreshLeaderboardState({ allowCloudFallback: true });
    const timer = window.setInterval(() => {
      void refreshLeaderboardState({ allowCloudFallback: false });
    }, 15000);
    return () => window.clearInterval(timer);
  }, [activeTab, leaderboardOpen, refreshLeaderboardState]);

  useEffect(() => {
    if (!user || !hasHydratedUserAccountRef.current) return;
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified || !fbUser.email) return;
    if (canonicalizeEmail(fbUser.email) !== canonicalizeEmail(user.email)) return;
    if (quotexHydratedUidRef.current !== fbUser.uid) return;
    if (isFirestoreQuotaPaused()) return;
    if (quotexUserRef.current && quotexUserRef.current.balance > 0 && account.liveBalance === 0) {
      return;
    }

    const currentLedgerAt = Math.max(
      ledgerUpdatedAtRef.current,
      typeof account.ledgerUpdatedAt === 'number' && Number.isFinite(account.ledgerUpdatedAt)
        ? account.ledgerUpdatedAt
        : 0
    );
    const hasLiveDebitActivity =
      (account.accountMode === 'LIVE' &&
        (account.closedTrades.length > 0 ||
          account.activeTrades.length > 0 ||
          account.transactions.some(
            (tx) =>
              tx.type === 'TRADE_LOSS' ||
              tx.type === 'TRADE_WIN' ||
              tx.type === 'TRADE_TIE' ||
              tx.type === 'WITHDRAWAL'
          ))) ||
      recentWithdrawals.some((w) => w.status !== 'REJECTED');
    const hasApprovedDeposit = recentDeposits.some((d) => d.status === 'APPROVED');
    if (account.liveBalance === 0 && hasApprovedDeposit && !hasLiveDebitActivity) {
      return;
    }

    const approvedMethods = recentDeposits
      .filter((d) => d.status === 'APPROVED')
      .map((d) => d.methodId)
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0);

    const pendingTradesSig = `${account.accountMode}:${account.activeTrades
      .slice(0, 30)
      .map((t) => t.id)
      .join('|')}`;
    const needsParentSync =
      ensuredCloudAccountUidRef.current !== fbUser.uid ||
      currentLedgerAt > lastSavedCloudLedgerAtRef.current ||
      pendingTradesSig !== lastCloudSyncSigsRef.current.pendingTrades;

    const depositsSig = recentDeposits.map((d) => `${d.id}:${d.status}:${d.txHash}`).join('|');
    const withdrawalsSig = recentWithdrawals.map((w) => `${w.id}:${w.status}`).join('|');
    const liveTxSig =
      account.accountMode === 'LIVE'
        ? account.transactions.map((t) => `${t.id}:${t.status}`).join('|')
        : '';
    const closedTradesSig =
      account.accountMode === 'LIVE'
        ? `LIVE:${account.closedTrades
            .slice(0, 80)
            .map((t) => t.id)
            .join('|')}`
        : '';
    const todayLiveClosed =
      account.accountMode === 'LIVE'
        ? account.closedTrades.filter(
            (t) =>
              t.settledAt >= getLeaderboardWindowBounds(Date.now() + clockOffsetMs).periodStartMs
          )
        : [];
    const leaderboardSig =
      todayLiveClosed.length > 0
        ? `${getUtcDayKey(Date.now() + clockOffsetMs)}:${todayLiveClosed
            .map((t) => `${t.id}:${t.profitLoss}`)
            .join('|')}`
        : '';

    const shouldSyncDeposits =
      recentDeposits.length > 0 && depositsSig !== lastCloudSyncSigsRef.current.deposits;
    const shouldSyncWithdrawals =
      recentWithdrawals.length > 0 && withdrawalsSig !== lastCloudSyncSigsRef.current.withdrawals;
    const shouldSyncLiveTx =
      account.accountMode === 'LIVE' &&
      account.transactions.length > 0 &&
      liveTxSig !== lastCloudSyncSigsRef.current.liveTransactions;
    const shouldSyncClosed =
      account.accountMode === 'LIVE' &&
      account.closedTrades.length > 0 &&
      closedTradesSig !== lastCloudSyncSigsRef.current.closedTrades;
    const shouldSyncLeaderboard =
      todayLiveClosed.length > 0 && leaderboardSig !== lastCloudSyncSigsRef.current.leaderboard;

    if (
      !needsParentSync &&
      !shouldSyncDeposits &&
      !shouldSyncWithdrawals &&
      !shouldSyncLiveTx &&
      !shouldSyncClosed &&
      !shouldSyncLeaderboard
    ) {
      return;
    }

    const pendingLiveTradesJson =
      account.accountMode === 'LIVE' ? encodePendingTradesJson(account.activeTrades) : undefined;
    const pendingDemoTradesJson =
      account.accountMode === 'DEMO' ? encodePendingTradesJson(account.activeTrades) : undefined;

    const runSync = async () => {
      if (isFirestoreQuotaPaused()) return;
      let hadFailure = false;

      if (needsParentSync && !isFirestoreQuotaPaused()) {
        try {
          const savedParent = await saveUserAccountToCloud({
            uid: fbUser.uid,
            email: user.email,
            fullName: user.fullName,
            demoBalance: account.demoBalance,
            liveBalance: account.liveBalance,
            activeMode: account.accountMode,
            ledgerUpdatedAt: currentLedgerAt,
            depositedMethodIds: approvedMethods,
            pendingLiveTradesJson,
            pendingDemoTradesJson,
            allowZeroLiveOverwrite: hasLiveDebitActivity,
          });
          ensuredCloudAccountUidRef.current = fbUser.uid;
          lastSavedCloudLedgerAtRef.current = Math.max(
            lastSavedCloudLedgerAtRef.current,
            savedParent?.ledgerUpdatedAt ?? currentLedgerAt
          );
          lastCloudSyncSigsRef.current.pendingTrades = pendingTradesSig;
        } catch {
          hadFailure = true;
        }
      }

      if (shouldSyncDeposits && !isFirestoreQuotaPaused()) {
        try {
          await syncUserDepositsBatchToCloud(fbUser.uid, recentDeposits);
          lastCloudSyncSigsRef.current.deposits = depositsSig;
        } catch {
          hadFailure = true;
        }
      }
      if (shouldSyncWithdrawals && !isFirestoreQuotaPaused()) {
        try {
          await syncUserWithdrawalsBatchToCloud(fbUser.uid, recentWithdrawals);
          lastCloudSyncSigsRef.current.withdrawals = withdrawalsSig;
        } catch {
          hadFailure = true;
        }
      }
      if (shouldSyncLiveTx && !isFirestoreQuotaPaused()) {
        try {
          await syncUserTransactionsBatchToCloud(fbUser.uid, account.transactions);
          lastCloudSyncSigsRef.current.liveTransactions = liveTxSig;
        } catch {
          hadFailure = true;
        }
      }
      if (shouldSyncClosed && !isFirestoreQuotaPaused()) {
        try {
          await syncUserClosedTradesBatchToCloud(
            fbUser.uid,
            account.closedTrades,
            account.accountMode
          );
          lastCloudSyncSigsRef.current.closedTrades = closedTradesSig;
        } catch {
          hadFailure = true;
        }
      }
      if (shouldSyncLeaderboard && !isFirestoreQuotaPaused()) {
        try {
          await syncUserLiveLeaderboardDailyToCloud({
            uid: fbUser.uid,
            displayName: user.fullName,
            country: user.country,
            liveClosedTrades: account.closedTrades,
            nowMs: Date.now() + clockOffsetMs,
          });
          lastCloudSyncSigsRef.current.leaderboard = leaderboardSig;
        } catch {
          hadFailure = true;
        }
      }

      if (!hadFailure) {
        cloudSyncRetryCountRef.current = 0;
        return;
      }

      if (isFirestoreQuotaPaused() || cloudSyncRetryCountRef.current >= 3) {
        return;
      }

      const attempt = cloudSyncRetryCountRef.current;
      cloudSyncRetryCountRef.current += 1;
      const delayMs = 15_000 * Math.pow(2, attempt);
      if (cloudSyncRetryTimerRef.current !== null) {
        window.clearTimeout(cloudSyncRetryTimerRef.current);
      }
      cloudSyncRetryTimerRef.current = window.setTimeout(() => {
        cloudSyncRetryTimerRef.current = null;
        setCloudSyncRetryTick((tick) => tick + 1);
      }, delayMs);
    };

    const debounceTimer = window.setTimeout(() => {
      cloudSyncQueueRef.current = cloudSyncQueueRef.current
        .catch(() => undefined)
        .then(runSync);
    }, 1500);
    return () => {
      window.clearTimeout(debounceTimer);
    };
  }, [
    account.accountMode,
    account.activeTrades,
    account.closedTrades,
    account.demoBalance,
    account.ledgerUpdatedAt,
    account.liveBalance,
    account.transactions,
    clockOffsetMs,
    cloudSyncRetryTick,
    recentDeposits,
    recentWithdrawals,
    user,
  ]);

  useEffect(() => {
    void testConnection();
  }, []);

  // Load initial session, account state, and refresh all market tickers periodically
  useEffect(() => {
    void bootstrapSessionAndMarket();
    const handleVisibilityOrOnline = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastVisibilitySyncRef.current < 5000) return;
      lastVisibilitySyncRef.current = now;
      void bootstrapSessionAndMarket();
    };
    window.addEventListener('online', handleVisibilityOrOnline);
    document.addEventListener('visibilitychange', handleVisibilityOrOnline);
    const syncTickers = async () => {
      if (staticHostDetectedRef.current && !hasExternalApiBase()) {
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      try {
        const res = await fetch(resolveApiUrl('/api/market/tickers'));
        const parsed = await parseApiResponse<{
          tickers?: Record<AssetSymbol, { price: number; change24h: number }>;
          otcControls?: OtcControlMap;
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
          setClockOffsetMs(data.serverTime - Date.now());
        }
        if (data.tickers) {
          const incomingTickers = data.tickers;
          setQuotes((prev) => {
            if (!serverStreamSupportedRef.current && chartMountedRef.current) {
              const activeSym = selectedSymbolRef.current;
              const next: Record<AssetSymbol, TickerQuote> = { ...prev };
              for (const symKey of Object.keys(incomingTickers) as AssetSymbol[]) {
                if (symKey === activeSym) continue;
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
        if (data.otcControls) {
          applySettingsWithTimestamp({
            otcControls: data.otcControls,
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
        if (Array.isArray(data.notifications)) {
          setNotifications(data.notifications);
        }
      } catch {
        // Fallback to SSE stream / client simulation updates
      }
    };
    void syncTickers();
    const timer = window.setInterval(() => void syncTickers(), 3500);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', handleVisibilityOrOnline);
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
    };
  }, [applySettingsWithTimestamp, bootstrapSessionAndMarket]);

  useEffect(() => {
    const unsubscribe = subscribePlatformSettingsFromCloud((cloudSettings) => {
      applySettingsWithTimestamp(cloudSettings);
    });
    return () => unsubscribe();
  }, [applySettingsWithTimestamp]);

  const settleExpiredTradesLocally = useCallback(() => {
    const now = Date.now();
    ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current + 1, now);
    setAccount((prev) => {
      if (prev.activeTrades.length === 0) return prev;
      const remaining: ActiveTrade[] = [];
      const newlyClosed: ClosedTrade[] = [];
      let creditedReturn = 0;

      for (const trade of prev.activeTrades) {
        if (trade.expiresAt > now) {
          remaining.push(trade);
          continue;
        }
        const closePrice = quotesRef.current[trade.symbol]?.price ?? trade.entryPrice;
        const { outcome, profitLoss, totalReturn } = evaluateFloatingOutcome(
          trade.direction,
          trade.entryPrice,
          closePrice,
          trade.amount,
          trade.payoutPercent
        );
        creditedReturn += totalReturn;
        newlyClosed.unshift({
          ...trade,
          closePrice,
          settledAt: now,
          outcome,
          profitLoss,
          totalReturn,
        });
      }

      if (newlyClosed.length === 0) return prev;
      const nextDemo =
        prev.accountMode === 'DEMO'
          ? Math.round((prev.demoBalance + creditedReturn) * 100) / 100
          : prev.demoBalance;
      const nextLive =
        prev.accountMode === 'LIVE'
          ? Math.round((prev.liveBalance + creditedReturn) * 100) / 100
          : prev.liveBalance;
      const nextClosedList = [...newlyClosed, ...prev.closedTrades]
        .sort((a, b) => b.settledAt - a.settledAt)
        .slice(0, 400);
      if (prev.accountMode === 'LIVE') {
        latestLiveClosedTradesRef.current = mergeLiveClosedTradesList(
          latestLiveClosedTradesRef.current,
          nextClosedList
        );
      }
      return {
        ...prev,
        demoBalance: nextDemo,
        liveBalance: nextLive,
        balance: prev.accountMode === 'DEMO' ? nextDemo : nextLive,
        activeTrades: remaining,
        closedTrades: nextClosedList,
        ledgerUpdatedAt: ledgerUpdatedAtRef.current,
      };
    });
  }, [mergeLiveClosedTradesList]);

  // Periodic settlement check for expired active trades
  useEffect(() => {
    if (account.activeTrades.length === 0) return;

    const timer = window.setInterval(async () => {
      if (settlingRef.current) return;
      const now = Date.now();
      const expiredTrades = account.activeTrades.filter(
        (t) => t.expiresAt <= now && !settledTradeIdsRef.current.has(t.id)
      );
      if (expiredTrades.length === 0) return;

      settlingRef.current = true;
      try {
        const currentPrices = Object.fromEntries(
          ASSETS.map((a) => [a.symbol, quotesRef.current[a.symbol].price])
        ) as Record<AssetSymbol, number>;
        const activeModeSnapshot = accountRef.current.accountMode;
        const verifiedFb = firebaseVerifiedUserRef.current;

        for (const t of expiredTrades) {
          settledTradeIdsRef.current.add(t.id);
        }

        if (activeModeSnapshot === 'LIVE' && verifiedFb) {
          const curUser = currentUserRef.current;
          const totalOpenLiveStakes = accountRef.current.activeTrades.reduce(
            (sum, item) => sum + item.amount,
            0
          );
          const seedLiveBalance = Math.max(
            0,
            Math.round((accountRef.current.liveBalance + totalOpenLiveStakes) * 100) / 100
          );

          for (const trade of expiredTrades) {
            const exitPrice = currentPrices[trade.symbol] ?? trade.entryPrice;
            await settleTradeAtomicallyInFirestore({
              uid: verifiedFb.uid,
              tradeId: trade.id,
              displayName: curUser?.fullName || verifiedFb.displayName,
              country: curUser?.country || 'BD',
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
            }).catch(() => null);
          }
        }

        const res = await apiFetch('/api/trades/settle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prices: currentPrices }),
        });
        const parsed = await parseApiResponse<AccountState>(res, 'Failed to settle trades.');
        if (parsed.ok && parsed.data) {
          applyAccountState(parsed.data, { authoritativeMutation: true });
        } else if (parsed.isBackendUnavailable) {
          settleExpiredTradesLocally();
        }
      } catch {
        settleExpiredTradesLocally();
      } finally {
        settlingRef.current = false;
      }
    }, 500);

    return () => clearInterval(timer);
  }, [account.activeTrades, apiFetch, applyAccountState, settleExpiredTradesLocally]);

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
      void bootstrapSessionAndMarket();
    } else {
      handleNavigateAuth(
        'login',
        'Sign in or create an account to view your profile and complete ID verification.'
      );
    }
  }, [user, handleNavigateAuth, bootstrapSessionAndMarket]);

  const handleSelectTab = useCallback(
    (tab: NavTab) => {
      if (tab === 'deposit') {
        setWithdrawModalOpen(false);
        setDepositModalOpen(true);
        void refreshPaymentMethods();
        void refreshWalletRequests();
        return;
      }
      if (tab === 'withdraw') {
        setDepositModalOpen(false);
        setWithdrawModalOpen(true);
        void refreshPaymentMethods();
        void refreshWalletRequests();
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
    [activeTab, handleNavigateProfile, leaderboardOpen, refreshAccountState, refreshWalletRequests]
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

  const handleLogin = async (
    email: string,
    password: string,
    rememberMe: boolean
  ): Promise<LoginSubmitResult> => {
    pendingLoginRememberMeRef.current = rememberMe;
    const res = await apiFetch('/api/auth/login', {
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
      authTokenRef.current = json.token;
      ledgerUpdatedAtRef.current = 0;
      lastSavedCloudLedgerAtRef.current = 0;
      ensuredCloudAccountUidRef.current = null;
      latestLiveClosedTradesRef.current = [];
      hasHydratedUserAccountRef.current = true;
      currentUserRef.current = json.user;
      setUser(json.user);
      saveAccountIfRemembered(json.user, rememberMe);
      if (json.state) applyAccountState(json.state);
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
    const res = await apiFetch('/api/auth/login/verify-otp', {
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
    authTokenRef.current = json.token;
    ledgerUpdatedAtRef.current = 0;
    lastSavedCloudLedgerAtRef.current = 0;
    ensuredCloudAccountUidRef.current = null;
    latestLiveClosedTradesRef.current = [];
    hasHydratedUserAccountRef.current = true;
    currentUserRef.current = json.user;
    setUser(json.user);
    saveAccountIfRemembered(json.user, pendingLoginRememberMeRef.current);
    if (json.state) applyAccountState(json.state);
    const redirectToProfile = Boolean(authNotice);
    setAuthNotice(null);
    setActiveTab(redirectToProfile ? 'profile' : 'trade');
    void refreshWalletRequests();
  };

  const handleResendLoginOtp = async (challengeToken: string): Promise<OtpChallengePrompt> => {
    const res = await apiFetch('/api/auth/login/resend-otp', {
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
    const res = await apiFetch('/api/auth/signup', {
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
    authTokenRef.current = json.token;
    ledgerUpdatedAtRef.current = 0;
    lastSavedCloudLedgerAtRef.current = 0;
    ensuredCloudAccountUidRef.current = null;
    latestLiveClosedTradesRef.current = [];
    hasHydratedUserAccountRef.current = true;
    currentUserRef.current = json.user;
    setUser(json.user);
    saveAccountIfRemembered(json.user, params.rememberMe);
    saveStoredReferralAttribution(null);
    setReferralAttribution(null);
    if (json.state) applyAccountState(json.state);
    setAuthNotice(null);
    setActiveTab('profile');
    void refreshWalletRequests();
  };

  const handleGoogleLogin = async (rememberMe: boolean) => {
    let credential;
    try {
      credential = await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      const parsedError = parseFirebaseGoogleAuthError(err, host, firebaseConfig.projectId);
      throw new Error(parsedError.message);
    }

    const idToken = await credential.user.getIdToken();
    firebaseIdTokenRef.current = idToken;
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
    const parsed = await parseApiResponse<{
      error?: string;
      token?: string;
      user?: UserProfile;
      state?: AccountState;
    }>(res, 'Google authentication failed.');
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
      const sameFallbackOwner = accountStateOwnerRef.current === fallbackProfile.id;
      accountStateOwnerRef.current = fallbackProfile.id;
      const sameWalletOwner = walletRequestsOwnerRef.current === fallbackProfile.id;
      walletRequestsOwnerRef.current = fallbackProfile.id;
      currentUserRef.current = fallbackProfile;
      setUser(fallbackProfile);
      saveAccountIfRemembered(fallbackProfile, rememberMe);
      let cloudReadSucceeded = false;
      const [cloudUserAccount, cloudSubs] = await Promise.all([
        loadUserAccountFromCloud(fbUser.uid)
          .then((docData) => {
            cloudReadSucceeded = true;
            return docData;
          })
          .catch(() => null),
        loadUserSubcollectionsFromCloud(fbUser.uid, {
          userId: fallbackProfile.id,
          userName: fallbackProfile.fullName,
          userEmail: fallbackProfile.email,
        }).catch(() => null),
      ]);
      if (cloudSubs?.liveClosedTrades) {
        latestLiveClosedTradesRef.current = mergeLiveClosedTradesList(
          sameFallbackOwner ? latestLiveClosedTradesRef.current : [],
          cloudSubs.liveClosedTrades
        );
      }
      if (cloudUserAccount) {
        const cloudLedgerAt = cloudUserAccount.ledgerUpdatedAt ?? 0;
        ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current, cloudLedgerAt);
        lastSavedCloudLedgerAtRef.current = Math.max(
          lastSavedCloudLedgerAtRef.current,
          cloudLedgerAt
        );
        ensuredCloudAccountUidRef.current = fbUser.uid;
        const pendingLive = decodePendingTradesJson(cloudUserAccount.pendingLiveTradesJson);
        const pendingDemo = decodePendingTradesJson(cloudUserAccount.pendingDemoTradesJson);
        setAccount((prev) => {
          const allowMerge =
            sameFallbackOwner && prev.accountMode === cloudUserAccount.activeMode;
          const nextClosed =
            cloudUserAccount.activeMode === 'LIVE'
              ? mergeClosedTradesById(
                  cloudSubs?.liveClosedTrades ?? [],
                  allowMerge ? prev.closedTrades : [],
                  400
                )
              : mergeClosedTradesById(
                  cloudSubs?.demoClosedTrades ?? [],
                  allowMerge ? prev.closedTrades : [],
                  400
                );
          const closedIds = new Set(nextClosed.map((t) => t.id));
          const nextActive = (
            cloudUserAccount.activeMode === 'LIVE' ? pendingLive : pendingDemo
          ).filter((t) => !closedIds.has(t.id));
          const nextTransactions =
            cloudUserAccount.activeMode === 'LIVE'
              ? mergeWalletTransactionsById(
                  cloudSubs?.transactions ?? [],
                  allowMerge ? prev.transactions : [],
                  250,
                  120
                )
              : prev.transactions;
          return {
            ...prev,
            accountMode: cloudUserAccount.activeMode,
            demoBalance: cloudUserAccount.demoBalance,
            liveBalance: cloudUserAccount.liveBalance,
            balance:
              cloudUserAccount.activeMode === 'LIVE'
                ? cloudUserAccount.liveBalance
                : cloudUserAccount.demoBalance,
            activeTrades: nextActive.length > 0 ? nextActive : prev.activeTrades,
            closedTrades: nextClosed,
            transactions: nextTransactions,
            ledgerUpdatedAt: cloudLedgerAt,
          };
        });
      }
      if (cloudSubs) {
        if (cloudSubs.deposits.length > 0) {
          setRecentDeposits((prev) =>
            mergeWalletRequestsById(cloudSubs.deposits, sameWalletOwner ? prev : [], 250)
          );
        }
        if (cloudSubs.withdrawals.length > 0) {
          setRecentWithdrawals((prev) =>
            mergeWalletRequestsById(cloudSubs.withdrawals, sameWalletOwner ? prev : [], 250)
          );
        }
      }
      if (cloudReadSucceeded) {
        hasHydratedUserAccountRef.current = true;
      }
      setAuthNotice(null);
      setActiveTab('trade');
      void hydratePublicFirestoreFallback();
      return;
    }

    const json = parsed.data;
    if (!parsed.ok || !json?.user || !json.token) {
      throw new Error(parsed.error ?? 'Google authentication failed.');
    }
    authTokenRef.current = json.token;
    hasHydratedUserAccountRef.current = true;
    currentUserRef.current = json.user;
    setUser(json.user);
    saveAccountIfRemembered(json.user, rememberMe);
    saveStoredReferralAttribution(null);
    setReferralAttribution(null);
    if (json.state) applyAccountState(json.state);
    setAuthNotice(null);
    setActiveTab('trade');
    void refreshWalletRequests();
  };

  const handleLogout = async () => {
    hasHydratedUserAccountRef.current = false;
    accountStateOwnerRef.current = null;
    walletRequestsOwnerRef.current = null;
    currentUserRef.current = null;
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
    };
    firebaseIdTokenRef.current = null;
    firebaseUidRef.current = null;
    setRecentDeposits([]);
    setRecentWithdrawals([]);
    try {
      const res = await apiFetch('/api/auth/logout', { method: 'POST' });
      const parsed = await parseApiResponse<{ state?: AccountState }>(res, 'Logout failed.');
      if (parsed.ok && parsed.data?.state) {
        applyAccountState(parsed.data.state);
      }
    } catch {
      // Continue client logout cleanup
    }
    await signOut(auth).catch(() => undefined);
    authTokenRef.current = null;
    setUser(null);
    setDemoAccessGranted(false);
    setActiveTab('trade');
    void refreshWalletRequests();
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
    const parsed = await parseApiResponse<{ error?: string; user?: UserProfile }>(
      res,
      'Failed to submit ID verification.'
    );
    if (!parsed.ok || !parsed.data?.user) {
      throw new Error(parsed.error ?? 'Failed to submit ID verification.');
    }
    setUser(parsed.data.user);
  };

  const handlePlaceTrade = useCallback(
    (direction: TradeDirection) => {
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

      const orderCheck = validateTradeOrder({
        symbol: selectedSymbol,
        direction,
        amount: investment,
        durationSeconds,
        entryPrice,
        balance: currentModeBalance,
        marketEnabled,
        forexMarketOpen,
      });
      if (!orderCheck.valid) {
        setTradeError(orderCheck.error);
        return Promise.resolve();
      }

      const clientNowMs = Date.now();
      const serverAlignedNowMs = clientNowMs + clockOffsetMsRef.current;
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
        expiresAt: serverAlignedNowMs + durationSeconds * 1000,
        durationSeconds,
      };

      pendingOptimisticTradesRef.current.set(localTrade.id, {
        trade: localTrade,
        accountMode: mode,
      });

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

      const payload = {
        symbol: localTrade.symbol,
        direction: localTrade.direction,
        amount: localTrade.amount,
        durationSeconds: localTrade.durationSeconds,
        entryPrice: localTrade.entryPrice,
        clientTradeId: localTrade.id,
        clientOpenedAt: localTrade.openedAt,
      };

      const task = tradeSubmitQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            const res = await apiFetch('/api/trades', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            });
            const parsed = await parseApiResponse<{ error?: string; state?: AccountState }>(
              res,
              'Failed to execute trade.'
            );

            pendingOptimisticTradesRef.current.delete(localTrade.id);

            if (parsed.isBackendUnavailable && mode === 'DEMO') {
              ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current + 1, Date.now());
              setAccount((prev) => {
                const stamped = {
                  ...prev,
                  ledgerUpdatedAt: ledgerUpdatedAtRef.current,
                };
                accountRef.current = stamped;
                return stamped;
              });
              return;
            }

            if (!parsed.ok) {
              setAccount((prev) => {
                const rolledBack = rollbackOptimisticTradeFromState(
                  prev,
                  localTrade.id,
                  mode,
                  localTrade.amount
                );
                accountRef.current = rolledBack;
                return rolledBack;
              });
              setTradeError(parsed.error ?? 'Failed to execute trade.');
              return;
            }

            if (parsed.data?.state) {
              applyAccountState(parsed.data.state, { authoritativeMutation: true });
            }
          } catch {
            pendingOptimisticTradesRef.current.delete(localTrade.id);
            setAccount((prev) => {
              const rolledBack = rollbackOptimisticTradeFromState(
                prev,
                localTrade.id,
                mode,
                localTrade.amount
              );
              accountRef.current = rolledBack;
              return rolledBack;
            });
            setTradeError('Network error executing trade. Please try again.');
          }
        });

      tradeSubmitQueueRef.current = task;
      return task;
    },
    [
      apiFetch,
      applyAccountState,
      durationSeconds,
      forexMarketOpen,
      investment,
      otcControls,
      payouts,
      platformSettings.soundEnabled,
      selectedSymbol,
    ]
  );

  const handleSwitchAccountMode = useCallback(
    async (mode: AccountMode) => {
      setIsSwitchingAccount(true);
      setTradeError(null);
      try {
        const res = await apiFetch('/api/account/mode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode }),
        });
        const parsed = await parseApiResponse<AccountState | { state?: AccountState }>(
          res,
          'Failed to switch account.'
        );
        if (parsed.isBackendUnavailable) {
          ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current + 1, Date.now());
          setAccount((prev) => ({
            ...prev,
            accountMode: mode,
            balance: mode === 'DEMO' ? prev.demoBalance : prev.liveBalance,
            ledgerUpdatedAt: ledgerUpdatedAtRef.current,
          }));
          return;
        }
        if (!parsed.ok || !parsed.data) return;
        const nextState = 'state' in parsed.data && parsed.data.state ? parsed.data.state : (parsed.data as AccountState);
        if (nextState) applyAccountState(nextState, { authoritativeMutation: true });
      } finally {
        setIsSwitchingAccount(false);
      }
    },
    [apiFetch, applyAccountState]
  );

  const handleRefillDemo = useCallback(async () => {
    const res = await apiFetch('/api/account/demo-refill', {
      method: 'POST',
    });
    const parsed = await parseApiResponse<AccountState | { state?: AccountState }>(
      res,
      'Failed to refill demo balance.'
    );
    if (parsed.isBackendUnavailable) {
      ledgerUpdatedAtRef.current = Math.max(ledgerUpdatedAtRef.current + 1, Date.now());
      setAccount((prev) => {
        const refill = calculateDemoRefillAmount(prev.demoBalance);
        if (refill <= 0) return prev;
        const nextDemo = Math.max(DEMO_REFILL_TARGET, prev.demoBalance);
        return {
          ...prev,
          demoBalance: nextDemo,
          balance: prev.accountMode === 'DEMO' ? nextDemo : prev.balance,
          ledgerUpdatedAt: ledgerUpdatedAtRef.current,
        };
      });
      return;
    }
    if (!parsed.ok || !parsed.data) return;
    const nextState = 'state' in parsed.data && parsed.data.state ? parsed.data.state : (parsed.data as AccountState);
    if (nextState) applyAccountState(nextState);
  }, [apiFetch, applyAccountState]);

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
      state?: AccountState;
    }>(res, 'Deposit submission failed.');
    if (!parsed.ok || !parsed.data?.request) {
      throw new Error(parsed.error ?? 'Deposit submission failed.');
    }
    if (parsed.data.state) applyAccountState(parsed.data.state);
    setRecentDeposits((prev) => mergeWalletRequestsById([parsed.data!.request!], prev, 250));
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
    const res = await apiFetch('/api/wallet/withdraw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const parsed = await parseApiResponse<{
      error?: string;
      request?: CryptoWithdrawalRequest;
      state?: AccountState;
    }>(res, 'Withdrawal request failed.');
    if (!parsed.ok || !parsed.data?.request) {
      throw new Error(parsed.error ?? 'Withdrawal request failed.');
    }
    if (parsed.data.state) applyAccountState(parsed.data.state);
    setRecentWithdrawals((prev) => mergeWalletRequestsById([parsed.data!.request!], prev, 250));
    if (firebaseVerifiedUserRef.current) {
      void applyWalletDeltaToQuotexUser({
        uid: firebaseVerifiedUserRef.current.uid,
        deltaUsd: -parsed.data.request.amount,
      }).catch(() => undefined);
    }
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
    if (quotexLeaderboardUsers.length > 0) {
      const mergedUsers =
        quotexUser && !quotexLeaderboardUsers.some((u) => u.uid === quotexUser.uid)
          ? [...quotexLeaderboardUsers, quotexUser]
          : quotexLeaderboardUsers;
      return quotexUsersToLeaderboardEntries(mergedUsers, firebaseVerifiedUser?.uid ?? null);
    }
    if (!user || (account.accountMode !== 'LIVE' && latestLiveClosedTradesRef.current.length === 0)) {
      return account.leaderboard;
    }
    const liveTrades =
      account.accountMode === 'LIVE'
        ? mergeLiveClosedTradesList(latestLiveClosedTradesRef.current, account.closedTrades)
        : latestLiveClosedTradesRef.current;
    return reconcileCurrentUserLeaderboardEntries({
      entries: account.leaderboard,
      userId: user.id,
      traderName: user.fullName,
      country: user.country,
      liveClosedTrades: liveTrades,
      nowMs: Date.now() + clockOffsetMs,
    });
  }, [
    account.accountMode,
    account.closedTrades,
    account.leaderboard,
    clockOffsetMs,
    firebaseVerifiedUser?.uid,
    mergeLiveClosedTradesList,
    quotexLeaderboardUsers,
    quotexUser,
    user,
  ]);

  if (isAdminRoute && !authChecked) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#161b26] text-white flex flex-col items-center justify-center gap-4">
        <Logo />
        <div className="w-6 h-6 rounded-full border-2 border-[#1d9bf0] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (isAdminRoute && isOwnerAdmin) {
    return (
      <AdminDashboard
        userSessionToken={authTokenRef.current}
        onBackToTrade={handleBackFromAdmin}
        onPayoutsUpdated={(nextPayouts, nextUpdatedAt) =>
          applySettingsWithTimestamp({ payouts: nextPayouts, settingsUpdatedAt: nextUpdatedAt })
        }
        onOtcControlsUpdated={(nextControls, nextUpdatedAt) =>
          applySettingsWithTimestamp({ otcControls: nextControls, settingsUpdatedAt: nextUpdatedAt })
        }
        onPaymentMethodsUpdated={setPaymentMethods}
        onNotificationsUpdated={setNotifications}
        onOtpSettingsUpdated={setOtpSettings}
        onWalletUpdated={bootstrapSessionAndMarket}
      />
    );
  }

  if (!authChecked) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#161b26] text-white flex flex-col items-center justify-center gap-4">
        <Logo />
        <div className="w-6 h-6 rounded-full border-2 border-[#1d9bf0] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (isAffiliateRoute) {
    return (
      <AffiliatePortal
        user={user}
        paymentMethods={paymentMethods}
        subAffiliateCodeHint={subAffiliateCodeHint || undefined}
        apiFetch={apiFetch}
        onBackToApp={() => navigateToPath('/')}
        onRequireAuth={(mode) => {
          setAuthMode(mode);
          setDemoAccessGranted(false);
          navigateToPath('/');
        }}
      />
    );
  }

  if (!user && !demoAccessGranted) {
    return (
      <LandingAuthPage
        initialMode={authMode}
        language={platformSettings.language}
        savedAccounts={savedAccounts}
        onChangeLanguage={(language) => updatePlatformSettings({ language })}
        onEnterDemo={() => {
          setDemoAccessGranted(true);
          setActiveTab('trade');
        }}
        onLogin={handleLogin}
        onVerifyLoginOtp={handleVerifyLoginOtp}
        onResendLoginOtp={handleResendLoginOtp}
        onGoogleLogin={handleGoogleLogin}
        onRemoveSavedAccount={handleRemoveSavedAccount}
        onSignup={handleSignup}
        onOpenAffiliate={() => navigateToPath('/affiliate')}
      />
    );
  }

  return (
    <div
      className={`h-[100dvh] lg:h-screen flex flex-col bg-[#0b0e11] text-[#f1f5f9] overflow-x-hidden ${
        activeTab === 'trade' ? 'overflow-hidden' : 'lg:overflow-hidden'
      }`}
    >
      <TopBar
        accountMode={account.accountMode}
        balance={account.balance}
        demoBalance={account.demoBalance}
        liveBalance={account.liveBalance}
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
          onOpenAffiliate={() => navigateToPath('/affiliate')}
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
                resetAtMs={account.leaderboardResetAt}
                clockOffsetMs={clockOffsetMs}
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
                  resetAtMs={account.leaderboardResetAt}
                  clockOffsetMs={clockOffsetMs}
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
                language={platformSettings.language}
              />
            </>
          )}

          {activeTab === 'transactions' && (
            <TransactionsView
              transactions={
                account.accountMode === 'LIVE'
                  ? reconcileTransactionsWithWalletRequests(
                      account.transactions,
                      recentDeposits,
                      recentWithdrawals,
                      account.liveBalance
                    )
                  : account.transactions
              }
              dailyBalances={account.accountMode === 'LIVE' ? dailyBalances : []}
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
              onUpdateProfile={handleUpdateProfile}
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
    </div>
  );
}
