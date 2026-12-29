import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  auth,
  signInAdminWithGoogle,
  signOutAdminFirebase,
} from '../firebase';
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  Award,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  CloudOff,
  Code2,
  Copy,
  CreditCard,
  Database,
  ExternalLink,
  Eye,
  FileCheck2,
  Handshake,
  ImagePlus,
  Lock,
  LogOut,
  Mail,
  MailCheck,
  Megaphone,
  Percent,
  Plus,
  Power,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sliders,
  Globe,
  Smartphone,
  Tag,
  Trash2,
  Trophy,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  ASSETS,
  ASSET_MAP,
  DEFAULT_ADMIN_LEADERBOARD_SETTINGS,
  DEFAULT_ASSET_PAYOUTS,
  DEFAULT_LEADERBOARD_DISPLAY_LIMIT,
  DEFAULT_OTC_CONTROLS,
  MAX_ADMIN_LEADERBOARD_ENTRIES,
  MAX_LEADERBOARD_DISPLAY_LIMIT,
  OTC_SYMBOLS,
  formatAssetPrice,
  formatCurrency,
  inferPaymentMethodCategory,
  isUpDownModeEnabled,
  type AdminBroadcastNotification,
  type AdminLeaderboardCustomEntry,
  type AdminLeaderboardSettings,
  type AssetPayoutMap,
  type AssetSymbol,
  type BonusPromoCode,
  type CryptoDepositRequest,
  type CryptoWithdrawalRequest,
  type NotificationCategory,
  type OtcCandleSizeMode,
  type OtcControlMap,
  type OtcControlMode,
  type OtcLiveExposure,
  type OtcMarketPattern,
  type OtcSmoothnessMode,
  type OtcSymbol,
  type PaymentMethodCategory,
  type PaymentMethodConfig,
} from '../shared/trading';
import {
  LEADERBOARD_COUNTRY_OPTIONS,
  getSampleTop20LeaderboardEntries,
  normalizeAdminLeaderboardSettings,
} from '../shared/leaderboard';
import {
  DOCUMENT_TYPE_LABELS,
  filterAdminTraders,
  isOwnerAdminEmail,
  type AdminTraderSummary,
} from '../shared/auth';
import {
  DEFAULT_OTP_SECURITY_SETTINGS,
  formatEmailDollarAmount,
  type EmailOutboxEntry,
  type EmailTransportStatus,
  type OtpSecuritySettings,
} from '../shared/emailAlerts';
import {
  AFFILIATE_TIERS,
  type AffiliateCommissionModel,
  type AffiliatePartner,
  type AffiliatePartnerStatus,
  type AffiliatePayoutRequest,
  type AffiliateProgramSettings,
  type AffiliateReferralAttribution,
} from '../shared/affiliate';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  type AdminUserBackupInput,
  type AdminWalletRequestBackupInput,
} from '../shared/firestorePayload';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  FirebasePopupAuthError,
  buildFirebaseAuthorizedDomainsUrl,
} from '../shared/firebaseAuthHelpers';
import {
  ALL_SUPABASE_TABLES,
  clearSupabaseCredentials,
  getSupabaseConfig,
  hydrateSupabaseConfigFromRuntime,
  REQUIRED_CORE_TABLES,
  saveSupabaseCredentials,
  SUPABASE_SETUP_SQL,
  testSupabaseConnection,
  type SupabaseConnectionCheckResult,
} from '../lib/supabase';
import {
  applyWalletDeltaToSupabaseUserDetailed,
  deleteBonusCodeFromSupabase,
  deleteNotificationFromSupabase,
  deletePaymentMethodFromSupabase,
  loadAdminProfilesBundleFromSupabase,
  loadAdminQuotexUsersFromSupabase,
  loadAdminSecurityFromSupabase,
  loadAdminUsersFromSupabase,
  loadAffiliateAttributionsFromSupabase,
  loadAffiliatePayoutsFromSupabase,
  loadAffiliateProgramConfigFromSupabase,
  loadAffiliatesFromSupabase,
  loadBonusCodesFromSupabase,
  loadKycPhotosFromSupabase,
  loadNotificationsFromSupabase,
  loadPaymentMethodsFromSupabase,
  loadPlatformSettingsFromSupabase,
  loadUserAccountsFromSupabase,
  loadWalletRequestsFromSupabase,
  saveAffiliateProgramConfigToSupabase,
  saveAdminSecurityToSupabase,
  saveBonusCodeToSupabase,
  saveKycRegistryToSupabase,
  saveLeaderboardSettingsToSupabase,
  saveNotificationToSupabase,
  savePaymentMethodToSupabase,
  savePlatformSettingsToSupabase,
  syncAdminUsersToSupabase,
  syncAdminWalletReviewToUserAccountSupabase,
  syncAllAffiliateAttributionsToSupabase,
  syncAllAffiliatePayoutsToSupabase,
  syncAllAffiliatesToSupabase,
  syncAllBonusCodesToSupabase,
  syncAllNotificationsToSupabase,
  syncAllPaymentMethodsToSupabase,
  syncWalletRequestsToSupabase,
} from '../lib/supabaseStore';
import {
  ADMIN_PERSISTED_SNAPSHOT_KEY,
  clearPersistedAdminSnapshot,
  mergeTraderFromCloudEmail,
  type AdminAffiliateOverviewData,
  type AdminAffiliatePartnerRow,
  type AdminSharedStore,
  type AdminTab,
  type PlatformVolumeStats,
} from '../utils/adminSharedStore';
import { Logo } from './Logo';
import { CurrencyPairBadge } from './CurrencyPairBadge';
import { CountryFlagCircle } from './LeaderboardView';
import { hasExternalApiBase, parseApiResponse, resolveApiUrl } from '../utils/apiClient';

export { ADMIN_PERSISTED_SNAPSHOT_KEY };

interface AdminDashboardProps {
  userSessionToken?: string | null;
  sharedStore: AdminSharedStore;
  onBackToTrade: () => void;
  onPayoutsUpdated: (payouts: AssetPayoutMap, settingsUpdatedAt?: number) => void;
  onOtcControlsUpdated?: (controls: OtcControlMap, settingsUpdatedAt?: number) => void;
  onLeaderboardSettingsUpdated?: (
    settings: AdminLeaderboardSettings,
    settingsUpdatedAt?: number
  ) => void;
  onPaymentMethodsUpdated: (methods: PaymentMethodConfig[]) => void;
  onNotificationsUpdated?: (
    notifications: AdminBroadcastNotification[],
    options?: { deletedId?: string }
  ) => void;
  onOtpSettingsUpdated?: (settings: OtpSecuritySettings) => void;
  onWalletUpdated: () => Promise<void>;
}

interface MethodDraft {
  label: string;
  networkName: string;
  address: string;
  minAmount: string;
}

const MAX_DIRECT_QR_DATA_URL_LENGTH = 480_000;

function readRawFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read selected image.'));
    reader.readAsDataURL(file);
  });
}

async function readQrImageAsDataUrl(file: File): Promise<string> {
  const raw = await readRawFileAsDataUrl(file);
  if (raw.length <= MAX_DIRECT_QR_DATA_URL_LENGTH) {
    return raw;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 820;
        const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
        const width = Math.max(64, Math.round((img.width || maxDim) * scale));
        const height = Math.max(64, Math.round((img.height || maxDim) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(raw);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        const pngOut = canvas.toDataURL('image/png');
        if (pngOut.length <= MAX_DIRECT_QR_DATA_URL_LENGTH) {
          resolve(pngOut);
          return;
        }
        const webpOut = canvas.toDataURL('image/webp', 0.92);
        if (webpOut.startsWith('data:image/webp') && webpOut.length <= MAX_DIRECT_QR_DATA_URL_LENGTH) {
          resolve(webpOut);
          return;
        }
        const jpg90 = canvas.toDataURL('image/jpeg', 0.9);
        if (jpg90.length <= MAX_DIRECT_QR_DATA_URL_LENGTH) {
          resolve(jpg90);
          return;
        }
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      } catch {
        resolve(raw);
      }
    };
    img.onerror = () => resolve(raw);
    img.src = raw;
  });
}

function formatMethodLabel(network: string): string {
  return network === 'TRC20' || network === 'BEP20' ? `USDT (${network})` : network;
}

const ADMIN_TAB_UNLOCKED_KEY = 'ot_admin_tab_unlocked';
const DEFAULT_IDLE_LOCK_MS = 2 * 60 * 60 * 1000;

function markAdminTabUnlocked(unlocked: boolean): void {
  try {
    if (unlocked) {
      window.sessionStorage.setItem(ADMIN_TAB_UNLOCKED_KEY, '1');
    } else {
      window.sessionStorage.removeItem(ADMIN_TAB_UNLOCKED_KEY);
    }
  } catch {
    // Ignore storage access failures in restricted environments
  }
}

function isAdminTabMarkedUnlocked(): boolean {
  try {
    return window.sessionStorage.getItem(ADMIN_TAB_UNLOCKED_KEY) === '1';
  } catch {
    return false;
  }
}

let activeUserSessionToken: string | null = null;
let activeAdminFirebaseIdToken: string | null = null;
let activeAdminFirebaseUid: string | null = null;

function adminFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (activeUserSessionToken && !headers.has('X-User-Authorization')) {
    headers.set('X-User-Authorization', `Bearer ${activeUserSessionToken}`);
  }
  if (activeAdminFirebaseIdToken && !headers.has('X-Firebase-Id-Token')) {
    headers.set('X-Firebase-Id-Token', activeAdminFirebaseIdToken);
  }
  if (activeAdminFirebaseUid && !headers.has('X-Firebase-Uid')) {
    headers.set('X-Firebase-Uid', activeAdminFirebaseUid);
  }
  const sbCfg = getSupabaseConfig();
  if (sbCfg.configured) {
    if (!headers.has('X-Supabase-Url')) {
      headers.set('X-Supabase-Url', sbCfg.url);
    }
    if (!headers.has('X-Supabase-Key')) {
      headers.set('X-Supabase-Key', sbCfg.anonKey);
    }
  }
  return fetch(resolveApiUrl(path), {
    ...init,
    headers,
    credentials: hasExternalApiBase() ? 'include' : 'same-origin',
  });
}

async function readAdminJson<T>(res: Response, fallbackError: string): Promise<T> {
  const parsed = await parseApiResponse<T>(res, fallbackError);
  if (!parsed.ok || !parsed.data) {
    throw new Error(parsed.error ?? fallbackError);
  }
  return parsed.data;
}

function fireAdminLogoutBeacon(bearerToken?: string | null): void {
  markAdminTabUnlocked(false);
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }
  void adminFetch('/api/admin/logout', {
    method: 'POST',
    headers,
    keepalive: true,
  }).catch(() => {
    // Ignore transient network errors during unload/unmount
  });
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  userSessionToken,
  sharedStore,
  onBackToTrade,
  onPayoutsUpdated,
  onOtcControlsUpdated,
  onLeaderboardSettingsUpdated,
  onPaymentMethodsUpdated,
  onNotificationsUpdated,
  onOtpSettingsUpdated,
  onWalletUpdated,
}) => {
  const {
    stats,
    setStats,
    deposits,
    setDeposits,
    withdrawals,
    setWithdrawals,
    traders,
    setTraders,
    paymentMethods,
    setPaymentMethods,
    payouts,
    otcControls,
    setOtcControls,
    otcExposures,
    setOtcExposures,
    notifications,
    setNotifications,
    bonusCodes,
    setBonusCodes,
    emailStatus,
    setEmailStatus,
    emailOutbox,
    setEmailOutbox,
    otpSettings,
    setOtpSettings,
    leaderboardSettings,
    setLeaderboardSettings,
    affiliateData,
    setAffiliateData,
    affiliateSettings,
    setAffiliateSettings,
    activeTab,
    setActiveTab,
    cloudUser,
    isCloudAdmin,
    cloudDbConnected,
    setCloudDbConnected,
    cloudLastSyncedAt,
    setCloudLastSyncedAt,
    firebaseIdToken,
    firebaseUid,
    supabaseStatus: sharedSupabaseStatus,
    setSupabaseStatus: setSharedSupabaseStatus,
    supabaseConfigVersion,
  } = sharedStore;

  activeUserSessionToken = userSessionToken ?? null;
  activeAdminFirebaseIdToken = firebaseIdToken;
  activeAdminFirebaseUid = firebaseUid;

  const [adminToken, setAdminToken] = useState<string | null>(null);
  const adminTokenRef = useRef<string | null>(null);
  adminTokenRef.current = adminToken;
  const [idleTimeoutMs, setIdleTimeoutMs] = useState<number>(DEFAULT_IDLE_LOCK_MS);
  const [statusLoading, setStatusLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [restoringCloudPasscode, setRestoringCloudPasscode] = useState(false);

  // Supabase connection & SQL setup modal state
  const [localSupabaseStatus, setLocalSupabaseStatus] =
    useState<SupabaseConnectionCheckResult | null>(null);
  const effectiveSupabaseStatus = sharedSupabaseStatus ?? localSupabaseStatus;
  const currentSupabaseCfg = getSupabaseConfig();
  const supabaseHostLabel = (() => {
    if (!currentSupabaseCfg.url) return 'Not configured';
    try {
      return new URL(currentSupabaseCfg.url).host;
    } catch {
      return currentSupabaseCfg.url;
    }
  })();
  const [dbModalOpen, setDbModalOpen] = useState(false);
  const [supabaseUrlInput, setSupabaseUrlInput] = useState(() => getSupabaseConfig().url);
  const [supabaseKeyInput, setSupabaseKeyInput] = useState(() => getSupabaseConfig().anonKey);
  const [dbSetupBusy, setDbSetupBusy] = useState(false);
  const [dbSetupErr, setDbSetupErr] = useState<string | null>(null);
  const [dbSetupMsg, setDbSetupMsg] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);
  const [showSqlPreview, setShowSqlPreview] = useState(false);

  const applySupabaseCheckResult = useCallback(
    (result: SupabaseConnectionCheckResult) => {
      setLocalSupabaseStatus(result);
      setSharedSupabaseStatus?.(result);
      if (result.connected || !result.configured) {
        setCloudDbConnected(result.connected);
      }
    },
    [setCloudDbConnected, setSharedSupabaseStatus]
  );

  // Auth form state
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [lockNotice, setLockNotice] = useState<string | null>(null);

  // Ephemeral UI form/filter state (domain data is owned by root sharedStore)
  const [statusFilter, setStatusFilter] = useState<'PENDING' | 'ALL'>('PENDING');
  const [loadingData, setLoadingData] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const [traderSearch, setTraderSearch] = useState('');
  const [traderBalanceFilter, setTraderBalanceFilter] = useState<'all' | 'funded'>('all');
  const [traderSortBy, setTraderSortBy] = useState<'live_desc' | 'newest' | 'demo_desc'>('live_desc');
  const [supabaseAdminSync, setSupabaseAdminSync] = useState<{
    configured: boolean;
    syncReady: boolean;
    keyKind: string;
    rlsBlocked: boolean;
  } | null>(null);
  const [inspectingTrader, setInspectingTrader] = useState<AdminTraderSummary | null>(null);
  const [kycPreviewUrls, setKycPreviewUrls] = useState<{
    front?: string;
    back?: string;
  }>({});
  const [zoomedKycImage, setZoomedKycImage] = useState<{ label: string; url: string } | null>(null);
  const [copiedTraderEmail, setCopiedTraderEmail] = useState<string | null>(null);
  const [copiedTraderIp, setCopiedTraderIp] = useState<string | null>(null);
  const [kycPreviewError, setKycPreviewError] = useState<{ front?: string; back?: string }>({});
  const [kycPreviewLoading, setKycPreviewLoading] = useState(false);

  // Payment methods draft state
  const [methodDrafts, setMethodDrafts] = useState<Record<string, MethodDraft>>(() => {
    const out: Record<string, MethodDraft> = {};
    for (const m of paymentMethods) {
      out[m.id] = {
        label: m.label,
        networkName: m.networkName,
        address: m.address,
        minAmount: String(m.minAmount),
      };
    }
    return out;
  });
  const [methodBusyId, setMethodBusyId] = useState<string | null>(null);
  const [methodCategoryFilter, setMethodCategoryFilter] = useState<'ALL' | 'POPULAR' | PaymentMethodCategory>('ALL');
  const [methodSearch, setMethodSearch] = useState('');

  // Add payment method state
  const [newLabel, setNewLabel] = useState('');
  const [newNetworkName, setNewNetworkName] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newMinAmount, setNewMinAmount] = useState('10');
  const [newCategory, setNewCategory] = useState<PaymentMethodCategory>('CRYPTO');
  const [newPopular, setNewPopular] = useState(false);
  const [newAllowDeposit, setNewAllowDeposit] = useState(true);
  const [newAllowWithdraw, setNewAllowWithdraw] = useState(true);
  const [newScannerDataUrl, setNewScannerDataUrl] = useState<string | null>(null);
  const [creatingMethod, setCreatingMethod] = useState(false);

  // Market payout percentages draft state (synced with root payouts)
  const [payoutDraft, setPayoutDraft] = useState<Record<AssetSymbol, string>>(
    () =>
      Object.fromEntries(
        ASSETS.map((a) => [a.symbol, String(payouts[a.symbol] ?? a.payoutPercent)])
      ) as Record<AssetSymbol, string>
  );
  const [bulkPayout, setBulkPayout] = useState('88');
  const [savingPayouts, setSavingPayouts] = useState(false);

  // Admin Top 20 Leaderboard Editor draft state
  const [lbDraft, setLbDraft] = useState<AdminLeaderboardSettings>(() =>
    normalizeAdminLeaderboardSettings(leaderboardSettings)
  );
  const [lbDirty, setLbDirty] = useState(false);
  const lbDirtyRef = useRef(false);
  lbDirtyRef.current = lbDirty;
  const [savingLeaderboard, setSavingLeaderboard] = useState(false);

  // OTC market busy & inline feedback state
  const [otcBusySymbol, setOtcBusySymbol] = useState<OtcSymbol | null>(null);
  const [otcFeedback, setOtcFeedback] = useState<{
    kind: 'saving' | 'success' | 'error';
    message: string;
  } | null>(null);

  // Broadcast notifications draft state
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMessage, setNotifMessage] = useState('');
  const [notifCategory, setNotifCategory] = useState<NotificationCategory>('INFO');
  const [sendingNotif, setSendingNotif] = useState(false);

  // Deposit bonus promo codes draft state
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [promoPercentInput, setPromoPercentInput] = useState('50');
  const [promoMinDepositInput, setPromoMinDepositInput] = useState('10');
  const [savingBonusCode, setSavingBonusCode] = useState(false);

  // Email & OTP Outbox action state
  const [refreshingEmails, setRefreshingEmails] = useState(false);
  const [savingOtpSettings, setSavingOtpSettings] = useState(false);

  // Affiliate Partner System form state
  const effectiveAffSettings = affiliateData?.settings ?? affiliateSettings;
  const [affEnabled, setAffEnabled] = useState<boolean>(effectiveAffSettings.enabled);
  const [affAutoApprove, setAffAutoApprove] = useState<boolean>(
    effectiveAffSettings.autoApprovePartners
  );
  const [affDefaultModel, setAffDefaultModel] = useState<AffiliateCommissionModel>(
    effectiveAffSettings.defaultModel
  );
  const [affSubPercent, setAffSubPercent] = useState<string>(
    String(effectiveAffSettings.subAffiliatePercent)
  );
  const [affMinPayout, setAffMinPayout] = useState<string>(
    String(effectiveAffSettings.minPayout)
  );
  const [affPayoutDay, setAffPayoutDay] = useState<string>(
    effectiveAffSettings.weeklyPayoutDay
  );
  const [savingAffSettings, setSavingAffSettings] = useState(false);
  const [promoteUserId, setPromoteUserId] = useState('');
  const [promoteCode, setPromoteCode] = useState('');
  const [promoteLevel, setPromoteLevel] = useState('1');
  const [promoteModel, setPromoteModel] = useState<AffiliateCommissionModel>('HYBRID');
  const [promotingPartner, setPromotingPartner] = useState(false);
  const [partnerSearch, setPartnerSearch] = useState('');
  const [inspectingPartnerId, setInspectingPartnerId] = useState<string | null>(null);
  const [editingPartner, setEditingPartner] = useState<AdminAffiliatePartnerRow | null>(null);
  const [editPartnerStatus, setEditPartnerStatus] = useState<AffiliatePartnerStatus>('ACTIVE');
  const [editPartnerLevel, setEditPartnerLevel] = useState('1');
  const [editPartnerModel, setEditPartnerModel] = useState<AffiliateCommissionModel>('HYBRID');
  const [editPartnerCode, setEditPartnerCode] = useState('');
  const [editCustomRev, setEditCustomRev] = useState('');
  const [editCustomTurn, setEditCustomTurn] = useState('');
  const [editManualDelta, setEditManualDelta] = useState('');
  const [editManualNote, setEditManualNote] = useState('');
  const [savingPartnerEdit, setSavingPartnerEdit] = useState(false);

  const [cloudSyncBusy, setCloudSyncBusy] = useState(false);
  const [unauthorizedDomainInfo, setUnauthorizedDomainInfo] = useState<{
    host: string;
    authorizedDomainsUrl: string;
  } | null>(null);
  const [copiedDomainHost, setCopiedDomainHost] = useState(false);
  const [failedScannerIds, setFailedScannerIds] = useState<Record<string, boolean>>({});
  const scannerSigRef = useRef<string>('');
  const autoSyncedCloudSessionRef = useRef(false);
  const loadedOverviewOnceRef = useRef(false);
  const kycInspectSeqRef = useRef(0);
  const cloudSyncBusyRef = useRef(false);
  const hasCheckedStatusRef = useRef(false);
  const statusLoadingRef = useRef(true);
  statusLoadingRef.current = statusLoading;
  const pendingStatusRecheckRef = useRef(false);
  const checkAdminStatusRef = useRef<() => Promise<void>>(async () => {});
  const recheckedAdminTokenForUidRef = useRef<string | null>(null);

  const onBackToTradeRef = useRef(onBackToTrade);
  onBackToTradeRef.current = onBackToTrade;
  const onWalletUpdatedRef = useRef(onWalletUpdated);
  onWalletUpdatedRef.current = onWalletUpdated;
  const onPayoutsUpdatedRef = useRef(onPayoutsUpdated);
  onPayoutsUpdatedRef.current = onPayoutsUpdated;
  const onOtcControlsUpdatedRef = useRef(onOtcControlsUpdated);
  onOtcControlsUpdatedRef.current = onOtcControlsUpdated;
  const onLeaderboardSettingsUpdatedRef = useRef(onLeaderboardSettingsUpdated);
  onLeaderboardSettingsUpdatedRef.current = onLeaderboardSettingsUpdated;
  const onPaymentMethodsUpdatedRef = useRef(onPaymentMethodsUpdated);
  onPaymentMethodsUpdatedRef.current = onPaymentMethodsUpdated;
  const onNotificationsUpdatedRef = useRef(onNotificationsUpdated);
  onNotificationsUpdatedRef.current = onNotificationsUpdated;
  const onOtpSettingsUpdatedRef = useRef(onOtpSettingsUpdated);
  onOtpSettingsUpdatedRef.current = onOtpSettingsUpdated;
  const otcMutationSeqRef = useRef<number>(0);
  const latestSettingsUpdatedAtRef = useRef<number>(0);
  const refreshOtcInFlightRef = useRef<boolean>(false);

  const payoutsFromDraft = useCallback(
    (draft: Record<AssetSymbol, string>): AssetPayoutMap =>
      Object.fromEntries(
        ASSETS.map((a) => [a.symbol, Number(draft[a.symbol]) || a.payoutPercent])
      ) as AssetPayoutMap,
    []
  );

  const syncPayoutInputs = useCallback((nextPayouts: AssetPayoutMap) => {
    setPayoutDraft(
      Object.fromEntries(
        ASSETS.map((a) => [a.symbol, String(nextPayouts[a.symbol] ?? a.payoutPercent)])
      ) as Record<AssetSymbol, string>
    );
  }, []);

  const syncMethodDraftsOnly = useCallback(
    (methods: PaymentMethodConfig[], syncedMethodIds?: string[]) => {
      const syncedSet = syncedMethodIds ? new Set(syncedMethodIds) : null;
      setMethodDrafts((prevDrafts) => {
        const nextDrafts: Record<string, MethodDraft> = {};
        for (const m of methods) {
          const prev = prevDrafts[m.id];
          const shouldOverwrite = !prev || (syncedSet !== null && syncedSet.has(m.id));
          if (shouldOverwrite) {
            nextDrafts[m.id] = {
              label: m.label,
              networkName: m.networkName,
              address: m.address,
              minAmount: String(m.minAmount),
            };
          } else {
            nextDrafts[m.id] = prev;
          }
        }
        return nextDrafts;
      });
    },
    []
  );

  const syncMethodDrafts = useCallback(
    (methods: PaymentMethodConfig[], syncedMethodIds?: string[]) => {
      setPaymentMethods(methods);
      syncMethodDraftsOnly(methods, syncedMethodIds);
    },
    [setPaymentMethods, syncMethodDraftsOnly]
  );

  const applyAffiliateOverview = useCallback(
    (overview: AdminAffiliateOverviewData) => {
      setAffiliateData(overview);
      setAffiliateSettings(overview.settings);
      setAffEnabled(overview.settings.enabled);
      setAffAutoApprove(overview.settings.autoApprovePartners);
      setAffDefaultModel(overview.settings.defaultModel);
      setAffSubPercent(String(overview.settings.subAffiliatePercent));
      setAffMinPayout(String(overview.settings.minPayout));
      setAffPayoutDay(overview.settings.weeklyPayoutDay);
    },
    [setAffiliateData, setAffiliateSettings]
  );

  // Lock Admin session UI cleanly WITHOUT clearing any shared trader/wallet/stats data or listeners.
  const lockSessionPreservingData = useCallback(() => {
    setAdminToken(null);
    adminTokenRef.current = null;
    autoSyncedCloudSessionRef.current = false;
    loadedOverviewOnceRef.current = false;
    setPasscode('');
    setConfirmPasscode('');
    setInspectingPartnerId(null);
    setEditingPartner(null);
    setActionMsg(null);
    setActionErr(null);
    setUnauthorizedDomainInfo(null);
    setInspectingTrader(null);
    setKycPreviewUrls((prev) => {
      if (prev.front) URL.revokeObjectURL(prev.front);
      if (prev.back) URL.revokeObjectURL(prev.back);
      return {};
    });
  }, []);

  // Full clear used ONLY when access is rejected as unauthorized (403 non-owner).
  const clearAllOnUnauthorized = useCallback(() => {
    lockSessionPreservingData();
    clearPersistedAdminSnapshot();
    setDeposits([]);
    setWithdrawals([]);
    setTraders([]);
    setNotifications([]);
    setBonusCodes([]);
    setEmailStatus(null);
    setEmailOutbox([]);
    setOtpSettings({ ...DEFAULT_OTP_SECURITY_SETTINGS });
    setLeaderboardSettings({ ...DEFAULT_ADMIN_LEADERBOARD_SETTINGS, customEntries: [] });
    setLbDraft({ ...DEFAULT_ADMIN_LEADERBOARD_SETTINGS, customEntries: [] });
    setLbDirty(false);
    setAffiliateData(null);
    setStats(null);
  }, [
    lockSessionPreservingData,
    setAffiliateData,
    setBonusCodes,
    setDeposits,
    setEmailOutbox,
    setEmailStatus,
    setLeaderboardSettings,
    setNotifications,
    setOtpSettings,
    setStats,
    setTraders,
    setWithdrawals,
  ]);

  // Keep draft inputs aligned with shared root state updates pushed by root listeners.
  useEffect(() => {
    if (!savingPayouts) {
      syncPayoutInputs(payouts);
    }
  }, [payouts, savingPayouts, syncPayoutInputs]);

  useEffect(() => {
    if (!savingLeaderboard && !lbDirty) {
      setLbDraft(normalizeAdminLeaderboardSettings(leaderboardSettings));
    }
  }, [leaderboardSettings, savingLeaderboard, lbDirty]);

  useEffect(() => {
    syncMethodDraftsOnly(paymentMethods);
    const nextSig = paymentMethods
      .map((m) => `${m.id}:${m.scannerUpdatedAt ?? 0}:${m.hasCustomScanner ? 1 : 0}`)
      .join('|');
    if (scannerSigRef.current !== nextSig) {
      scannerSigRef.current = nextSig;
      setFailedScannerIds({});
    }
  }, [paymentMethods, syncMethodDraftsOnly]);

  useEffect(() => {
    const nextCfg = affiliateData?.settings ?? affiliateSettings;
    setAffEnabled(nextCfg.enabled);
    setAffAutoApprove(nextCfg.autoApprovePartners);
    setAffDefaultModel(nextCfg.defaultModel);
    setAffSubPercent(String(nextCfg.subAffiliatePercent));
    setAffMinPayout(String(nextCfg.minPayout));
    setAffPayoutDay(nextCfg.weeklyPayoutDay);
  }, [affiliateData?.settings, affiliateSettings]);

  useEffect(() => {
    if (isCloudAdmin) {
      setUnauthorizedDomainInfo(null);
    }
  }, [isCloudAdmin]);

  useEffect(() => {
    if (!firebaseIdToken || !firebaseUid) {
      recheckedAdminTokenForUidRef.current = null;
      return;
    }
    const email = cloudUser?.email ?? auth.currentUser?.email;
    const sig = `${firebaseUid}:${firebaseIdToken.slice(-16)}`;
    if (!adminTokenRef.current && isOwnerAdminEmail(email)) {
      if (statusLoadingRef.current) {
        pendingStatusRecheckRef.current = true;
      } else if (recheckedAdminTokenForUidRef.current !== sig) {
        recheckedAdminTokenForUidRef.current = sig;
        void checkAdminStatusRef.current();
      }
    }
  }, [cloudUser?.email, firebaseIdToken, firebaseUid]);

  const checkAdminStatus = useCallback(async () => {
    statusLoadingRef.current = true;
    setStatusLoading(true);
    setStatusError(null);
    try {
      const maybeReady = (auth as unknown as { authStateReady?: () => Promise<void> }).authStateReady;
      if (typeof maybeReady === 'function') {
        await Promise.race([
          maybeReady.call(auth).catch(() => undefined),
          new Promise<void>((resolve) => window.setTimeout(resolve, 2500)),
        ]);
      }
      const currentFb = auth.currentUser;
      if (currentFb && currentFb.emailVerified) {
        const tok = await currentFb.getIdToken().catch(() => null);
        if (tok) {
          activeAdminFirebaseIdToken = tok;
          activeAdminFirebaseUid = currentFb.uid;
          recheckedAdminTokenForUidRef.current = `${currentFb.uid}:${tok.slice(-16)}`;
        }
      }
      const tabMarked = isAdminTabMarkedUnlocked();
      if (!tabMarked && !adminTokenRef.current) {
        // Fresh entry or new tab: revoke any leftover admin session on the server first,
        // without stalling status verification if the backend is still warming up.
        await Promise.race([
          adminFetch('/api/admin/logout', {
            method: 'POST',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
          }).catch(() => undefined),
          new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
        ]);
      }
      if (adminTokenRef.current) {
        return;
      }
      const headers: Record<string, string> = {
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (tabMarked) {
        headers['X-Admin-Tab-Unlocked'] = '1';
      }
      type AdminStatusPayload = {
        configured?: boolean;
        authenticated?: boolean;
        idleTimeoutMs?: number;
        adminToken?: string;
        cloudDatabase?: {
          configured?: boolean;
          connected?: boolean;
          projectId?: string;
          databaseId?: string;
        };
      };
      const retryDelaysMs = [1200, 2200, 3200, 4200];
      let parsed: Awaited<ReturnType<typeof parseApiResponse<AdminStatusPayload>>> | null = null;
      let sawNetworkError = false;
      for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
        if (adminTokenRef.current) {
          return;
        }
        try {
          const res = await adminFetch('/api/admin/status', { headers });
          if (res.status === 403) {
            markAdminTabUnlocked(false);
            clearAllOnUnauthorized();
            onBackToTradeRef.current();
            return;
          }
          parsed = await parseApiResponse<AdminStatusPayload>(
            res,
            'Unable to verify admin backend status.'
          );
          sawNetworkError = false;
          const isTransientGateway =
            !parsed.ok &&
            (parsed.status === 502 || parsed.status === 503 || parsed.status === 504);
          if (!isTransientGateway || attempt === retryDelaysMs.length) {
            break;
          }
        } catch {
          sawNetworkError = true;
          parsed = null;
          if (attempt === retryDelaysMs.length) {
            break;
          }
        }
        await new Promise<void>((resolve) => window.setTimeout(resolve, retryDelaysMs[attempt]));
      }
      if (adminTokenRef.current) {
        return;
      }
      if (parsed && parsed.ok && parsed.data) {
        let data = parsed.data;
        if (!data.configured) {
          const sbSec = await loadAdminSecurityFromSupabase().catch(() => null);
          if (sbSec?.passcodeHash) {
            const syncRes = await adminFetch('/api/admin/cloud-sync/security', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
              },
              body: JSON.stringify({ supabasePasscodeHash: sbSec.passcodeHash }),
            }).catch(() => null);
            if (syncRes && syncRes.ok) {
              const syncJson = (await syncRes.json().catch(() => null)) as {
                configured?: boolean;
              } | null;
              if (syncJson?.configured) {
                data = { ...data, configured: true };
              }
            }
          }
        }
        if (data.cloudDatabase?.connected) {
          setCloudDbConnected(true);
        }
        setConfigured(Boolean(data.configured));
        setStatusError(null);
        if (typeof data.idleTimeoutMs === 'number' && data.idleTimeoutMs > 0) {
          setIdleTimeoutMs(data.idleTimeoutMs);
        }
        if (tabMarked && data.authenticated && data.adminToken) {
          adminTokenRef.current = data.adminToken;
          setAdminToken(data.adminToken);
          setLockNotice(null);
        } else {
          markAdminTabUnlocked(false);
          lockSessionPreservingData();
        }
      } else if (parsed?.isBackendUnavailable) {
        setStatusError(
          'Admin API server is not connected on this host. Ensure /api/* rewrites are deployed or set VITE_API_BASE_URL.'
        );
      } else if (sawNetworkError) {
        setStatusError('Network error checking admin access. Please retry.');
      } else {
        setStatusError(parsed?.error ?? 'Unable to verify admin status. Please retry.');
      }
    } catch {
      setStatusError('Network error checking admin access. Please retry.');
    } finally {
      statusLoadingRef.current = false;
      setStatusLoading(false);
      if (pendingStatusRecheckRef.current && !adminTokenRef.current) {
        pendingStatusRecheckRef.current = false;
        void checkAdminStatusRef.current();
      }
    }
  }, [clearAllOnUnauthorized, lockSessionPreservingData]);
  checkAdminStatusRef.current = checkAdminStatus;

  useEffect(() => {
    if (hasCheckedStatusRef.current) return;
    hasCheckedStatusRef.current = true;
    void checkAdminStatus();
  }, [checkAdminStatus]);

  useEffect(() => {
    if (configured || adminToken || statusLoading || statusError) return;
    if (!getSupabaseConfig().configured) return;
    let active = true;
    void loadAdminSecurityFromSupabase()
      .then(async (sbSec) => {
        if (!active || !sbSec?.passcodeHash) return;
        const syncRes = await adminFetch('/api/admin/cloud-sync/security', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ supabasePasscodeHash: sbSec.passcodeHash }),
        }).catch(() => null);
        if (!active || !syncRes || !syncRes.ok) return;
        const syncJson = (await syncRes.json().catch(() => null)) as {
          configured?: boolean;
        } | null;
        if (active && syncJson?.configured) {
          setConfigured(true);
          setLockNotice((prev) =>
            prev ?? 'Saved passcode restored from Supabase. Enter your passcode to unlock.'
          );
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [adminToken, cloudDbConnected, configured, statusError, statusLoading, supabaseConfigVersion]);

  const loadOverview = useCallback(
    async (token: string, options: { fresh?: boolean } = {}) => {
      const reqSeq = otcMutationSeqRef.current;
      setLoadingData(true);
      setActionErr(null);
      try {
        const url = options.fresh ? '/api/admin/overview?fresh=1' : '/api/admin/overview';
        const res = await adminFetch(url, {
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Requested-With': 'XMLHttpRequest',
          },
        });
        if (res.status === 403) {
          markAdminTabUnlocked(false);
          clearAllOnUnauthorized();
          onBackToTradeRef.current();
          return;
        }
        if (res.status === 401) {
          markAdminTabUnlocked(false);
          lockSessionPreservingData();
          setLockNotice('Admin session locked or expired. Enter your passcode again.');
          return;
        }
        const data = await readAdminJson<{
          error?: string;
          volumeStats?: PlatformVolumeStats;
          deposits?: CryptoDepositRequest[];
          withdrawals?: CryptoWithdrawalRequest[];
          payouts?: AssetPayoutMap;
          otcControls?: OtcControlMap;
          settingsUpdatedAt?: number;
          otcExposures?: OtcLiveExposure[];
          paymentMethods?: PaymentMethodConfig[];
          traders?: AdminTraderSummary[];
          notifications?: AdminBroadcastNotification[];
          bonusCodes?: BonusPromoCode[];
          affiliates?: AdminAffiliateOverviewData;
          emailStatus?: EmailTransportStatus;
          emailOutbox?: EmailOutboxEntry[];
          otpSettings?: OtpSecuritySettings;
          leaderboardSettings?: AdminLeaderboardSettings;
          supabaseAdminSync?: {
            configured: boolean;
            syncReady: boolean;
            keyKind: string;
            rlsBlocked: boolean;
          };
        }>(res, 'Failed to load admin overview.');
        if (data.supabaseAdminSync) {
          setSupabaseAdminSync(data.supabaseAdminSync);
        }
        if (data.volumeStats) {
          const nextStats = data.volumeStats;
          setStats((prev) =>
            prev && prev.totalTradesCount > nextStats.totalTradesCount
              ? {
                  ...nextStats,
                  totalTradesCount: prev.totalTradesCount,
                  liveTradingVolume: Math.max(prev.liveTradingVolume, nextStats.liveTradingVolume),
                  totalPlatformVolume: Math.max(prev.totalPlatformVolume, nextStats.totalPlatformVolume),
                }
              : nextStats
          );
        }
        if (data.deposits) setDeposits(data.deposits);
        if (data.withdrawals) setWithdrawals(data.withdrawals);
        if (data.traders) {
          const incomingTraders = data.traders;
          const serverSyncedFromSupabase = Boolean(data.supabaseAdminSync?.syncReady);
          setTraders((prev) =>
            prev.length === 0 || serverSyncedFromSupabase
              ? incomingTraders
              : mergeTraderFromCloudEmail(prev, incomingTraders)
          );
        }
        if (Array.isArray(data.notifications) && data.notifications.length > 0) {
          const incomingNotifs = data.notifications;
          setNotifications((prev) => {
            const map = new Map<string, AdminBroadcastNotification>();
            for (const item of prev) map.set(item.id, item);
            for (const item of incomingNotifs) map.set(item.id, item);
            return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
          });
          onNotificationsUpdatedRef.current?.(incomingNotifs);
        }
        if (Array.isArray(data.bonusCodes)) {
          setBonusCodes(data.bonusCodes);
        }
        if (data.affiliates) {
          applyAffiliateOverview(data.affiliates);
        }
        if (data.emailStatus) setEmailStatus(data.emailStatus);
        if (Array.isArray(data.emailOutbox)) setEmailOutbox(data.emailOutbox);
        if (data.otpSettings) {
          setOtpSettings(data.otpSettings);
          onOtpSettingsUpdatedRef.current?.(data.otpSettings);
        }
        const incomingSettingsTs =
          typeof data.settingsUpdatedAt === 'number' && Number.isFinite(data.settingsUpdatedAt)
            ? data.settingsUpdatedAt
            : 0;
        const canApplySettings =
          reqSeq === otcMutationSeqRef.current &&
          (incomingSettingsTs === 0
            ? latestSettingsUpdatedAtRef.current === 0
            : incomingSettingsTs >= latestSettingsUpdatedAtRef.current);
        if (canApplySettings) {
          if (incomingSettingsTs > latestSettingsUpdatedAtRef.current) {
            latestSettingsUpdatedAtRef.current = incomingSettingsTs;
          }
          if (data.payouts) {
            syncPayoutInputs(data.payouts);
            onPayoutsUpdatedRef.current(data.payouts, data.settingsUpdatedAt);
          }
          if (data.otcControls) {
            setOtcControls(data.otcControls);
            onOtcControlsUpdatedRef.current?.(data.otcControls, data.settingsUpdatedAt);
          }
          if (data.leaderboardSettings) {
            const normalizedLb = normalizeAdminLeaderboardSettings(data.leaderboardSettings);
            setLeaderboardSettings(normalizedLb);
            if (!lbDirtyRef.current) {
              setLbDraft(normalizedLb);
            }
            onLeaderboardSettingsUpdatedRef.current?.(normalizedLb, data.settingsUpdatedAt);
          }
        }
        if (data.otcExposures) {
          setOtcExposures(data.otcExposures);
        }
        if (data.paymentMethods) {
          syncMethodDrafts(data.paymentMethods, data.paymentMethods.map((m) => m.id));
          onPaymentMethodsUpdatedRef.current(data.paymentMethods);
        }
      } catch (err) {
        setActionErr(err instanceof Error ? err.message : 'Unable to load dashboard data.');
      } finally {
        setLoadingData(false);
      }
    },
    [
      applyAffiliateOverview,
      clearAllOnUnauthorized,
      lockSessionPreservingData,
      setLeaderboardSettings,
      syncMethodDrafts,
      syncPayoutInputs,
    ]
  );

  const handleRefreshEmailOutbox = useCallback(async () => {
    if (!adminToken) return;
    setRefreshingEmails(true);
    try {
      const res = await adminFetch('/api/admin/email-outbox', {
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      if (res.status === 401) {
        markAdminTabUnlocked(false);
        lockSessionPreservingData();
        setLockNotice('Admin session locked or expired. Enter your passcode again.');
        return;
      }
      const parsed = await parseApiResponse<{
        emailStatus?: EmailTransportStatus;
        emailOutbox?: EmailOutboxEntry[];
        otpSettings?: OtpSecuritySettings;
      }>(res, 'Failed to refresh email outbox.');
      if (!parsed.ok || !parsed.data) return;
      const data = parsed.data;
      if (data.emailStatus) setEmailStatus(data.emailStatus);
      if (Array.isArray(data.emailOutbox)) setEmailOutbox(data.emailOutbox);
      if (data.otpSettings) {
        setOtpSettings(data.otpSettings);
        onOtpSettingsUpdatedRef.current?.(data.otpSettings);
      }
    } finally {
      setRefreshingEmails(false);
    }
  }, [adminToken, lockSessionPreservingData]);

  const handleToggleOtpSetting = async (
    key: 'loginOtpEnabled' | 'withdrawOtpEnabled'
  ) => {
    if (!adminToken || savingOtpSettings) return;
    setSavingOtpSettings(true);
    setActionMsg(null);
    setActionErr(null);
    const nextValue = !otpSettings[key];
    try {
      const res = await adminFetch('/api/admin/otp-settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ [key]: nextValue }),
      });
      if (res.status === 401) {
        markAdminTabUnlocked(false);
        lockSessionPreservingData();
        setLockNotice('Admin session locked or expired. Enter your passcode again.');
        return;
      }
      const data = await readAdminJson<{
        error?: string;
        otpSettings?: OtpSecuritySettings;
      }>(res, 'Failed to update Gmail OTP settings.');
      if (data.otpSettings) {
        setOtpSettings(data.otpSettings);
        onOtpSettingsUpdatedRef.current?.(data.otpSettings);
        const label = key === 'loginOtpEnabled' ? 'Login Gmail OTP' : 'Withdrawal Gmail OTP';
        setActionMsg(
          `${label} is now ${data.otpSettings[key] ? 'ON (6-digit Gmail OTP required)' : 'OFF (Direct access without OTP)'}.`
        );
      }
    } catch (err) {
      setActionErr(
        err instanceof Error ? err.message : 'Unable to update Gmail OTP setting.'
      );
    } finally {
      setSavingOtpSettings(false);
    }
  };

  const markServerCloudSynced = useCallback(
    async (token: string, scope: { payment?: boolean; settings?: boolean }) => {
      await adminFetch('/api/admin/cloud-sync/mark-synced', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(scope),
      }).catch(() => undefined);
    },
    []
  );

  const fetchServerCloudExport = useCallback(async (token: string) => {
    const res = await adminFetch('/api/admin/cloud-sync/export', {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    return readAdminJson<{
      paymentMethods: PaymentMethodConfig[];
      payouts: AssetPayoutMap;
      otcControls: OtcControlMap;
      leaderboardSettings?: AdminLeaderboardSettings;
      settingsUpdatedAt?: number;
      traders: AdminUserBackupInput[];
      walletRequests: AdminWalletRequestBackupInput[];
      notifications: AdminBroadcastNotification[];
      bonusCodes: BonusPromoCode[];
      affiliateProgramSettings: AffiliateProgramSettings;
      affiliatePartners: AffiliatePartner[];
      affiliatePayouts: AffiliatePayoutRequest[];
      affiliateAttributions: AffiliateReferralAttribution[];
      adminPasscodeHash?: string;
      hasLocalPaymentEdits: boolean;
      hasLocalSettingsEdits: boolean;
    }>(res, 'Failed to export local platform catalog for cloud sync.');
  }, []);

  const runBidirectionalCloudSync = useCallback(
    async (token: string, silent = false) => {
      const cfg = getSupabaseConfig();
      if (!cfg.configured) {
        if (!silent) {
          setActionErr('Supabase is not configured yet. Click "Database Setup" to connect your project.');
        }
        return;
      }
      if ((!isCloudAdmin && !cloudDbConnected) || cloudSyncBusyRef.current) return;
      const reqSeq = otcMutationSeqRef.current;
      cloudSyncBusyRef.current = true;
      setCloudSyncBusy(true);
      if (!silent) {
        setActionErr(null);
      }
      const withSyncTimeout = async <T,>(promise: Promise<T>, ms: number, fallback: T): Promise<T> => {
        let timer: number | null = null;
        try {
          return await Promise.race([
            promise,
            new Promise<T>((resolve) => {
              timer = window.setTimeout(() => resolve(fallback), ms);
            }),
          ]);
        } finally {
          if (timer !== null) window.clearTimeout(timer);
        }
      };

      const failsafeTimer = window.setTimeout(() => {
        cloudSyncBusyRef.current = false;
        setCloudSyncBusy(false);
      }, 20000);

      try {
        const [
          cloudMethods,
          cloudSettings,
          profileBundle,
          cloudWalletRequests,
          cloudNotifications,
          cloudBonusCodes,
          cloudAffiliateConfig,
          cloudAffiliates,
          cloudAffiliatePayouts,
          cloudAffiliateAttributions,
        ] = await Promise.all([
          withSyncTimeout(loadPaymentMethodsFromSupabase().catch(() => []), 9000, []),
          withSyncTimeout(loadPlatformSettingsFromSupabase().catch(() => null), 9000, null),
          withSyncTimeout(
            loadAdminProfilesBundleFromSupabase().catch(() => ({
              traders: [],
              userAccounts: [],
              quotexUsers: [],
              rawRows: [],
            })),
            10000,
            { traders: [], userAccounts: [], quotexUsers: [], rawRows: [] }
          ),
          withSyncTimeout(loadWalletRequestsFromSupabase().catch(() => []), 9000, []),
          withSyncTimeout(loadNotificationsFromSupabase().catch(() => []), 9000, []),
          withSyncTimeout(loadBonusCodesFromSupabase().catch(() => []), 9000, []),
          withSyncTimeout(loadAffiliateProgramConfigFromSupabase().catch(() => null), 9000, null),
          withSyncTimeout(loadAffiliatesFromSupabase().catch(() => []), 9000, []),
          withSyncTimeout(loadAffiliatePayoutsFromSupabase().catch(() => []), 9000, []),
          withSyncTimeout(loadAffiliateAttributionsFromSupabase().catch(() => []), 9000, []),
        ]);

        const cloudTraders = profileBundle.traders;
        const cloudUserAccounts = profileBundle.userAccounts;
        const cloudQuotexUsers = profileBundle.quotexUsers;

        const importRes = await adminFetch('/api/admin/cloud-sync/import', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            paymentMethods: cloudMethods,
            payouts: cloudSettings?.payouts,
            otcControls: cloudSettings?.otcControls,
            leaderboardSettings: cloudSettings?.leaderboardSettings,
            settingsUpdatedAt: cloudSettings?.settingsUpdatedAt,
            traders: cloudTraders,
            userAccounts: cloudUserAccounts,
            quotexUsers: cloudQuotexUsers,
            walletRequests: cloudWalletRequests,
            notifications: cloudNotifications,
            bonusCodes: cloudBonusCodes,
            affiliateProgramSettings: cloudAffiliateConfig,
            affiliatePartners: cloudAffiliates,
            affiliatePayouts: cloudAffiliatePayouts,
            affiliateAttributions: cloudAffiliateAttributions,
          }),
        });
        const importData = await readAdminJson<{
          paymentMethods?: PaymentMethodConfig[];
          payouts?: AssetPayoutMap;
          otcControls?: OtcControlMap;
          leaderboardSettings?: AdminLeaderboardSettings;
          settingsUpdatedAt?: number;
          traders?: AdminTraderSummary[];
          deposits?: CryptoDepositRequest[];
          withdrawals?: CryptoWithdrawalRequest[];
          notifications?: AdminBroadcastNotification[];
          bonusCodes?: BonusPromoCode[];
          affiliates?: AdminAffiliateOverviewData;
          volumeStats?: PlatformVolumeStats;
        }>(importRes, 'Failed to merge Supabase Cloud data with local server.');

        const exported = await fetchServerCloudExport(token);
        await withSyncTimeout<void>(
          Promise.all([
            syncAllPaymentMethodsToSupabase(exported.paymentMethods).catch(() => undefined),
            savePlatformSettingsToSupabase(
              exported.payouts,
              exported.otcControls,
              exported.settingsUpdatedAt,
              { leaderboardSettings: exported.leaderboardSettings }
            ).catch(() => undefined),
            ...(exported.adminPasscodeHash
              ? [saveAdminSecurityToSupabase(exported.adminPasscodeHash).catch(() => undefined)]
              : []),
            syncAdminUsersToSupabase(exported.traders, {
              skipLiveBalanceOverwrite: true,
              existingRawRows: profileBundle.rawRows,
            }).catch(() => ({ syncedCount: 0 })),
            syncWalletRequestsToSupabase(exported.walletRequests ?? []).catch(() => undefined),
            syncAllNotificationsToSupabase(exported.notifications ?? []).catch(() => undefined),
            syncAllBonusCodesToSupabase(exported.bonusCodes ?? []).catch(() => undefined),
            saveAffiliateProgramConfigToSupabase(exported.affiliateProgramSettings).catch(() => undefined),
            syncAllAffiliatesToSupabase(exported.affiliatePartners ?? []).catch(() => undefined),
            syncAllAffiliatePayoutsToSupabase(exported.affiliatePayouts ?? []).catch(() => undefined),
            syncAllAffiliateAttributionsToSupabase(exported.affiliateAttributions ?? []).catch(() => undefined),
          ]).then(() => undefined),
          12000,
          undefined
        );

        await withSyncTimeout(
          markServerCloudSynced(token, { payment: true, settings: true }).catch(() => undefined),
          4000,
          undefined
        );
        if (importData.paymentMethods) {
          syncMethodDrafts(
            importData.paymentMethods,
            importData.paymentMethods.map((m) => m.id)
          );
          onPaymentMethodsUpdatedRef.current(importData.paymentMethods);
        }
        const incomingCloudSettingsTs =
          typeof importData.settingsUpdatedAt === 'number' &&
          Number.isFinite(importData.settingsUpdatedAt)
            ? importData.settingsUpdatedAt
            : 0;
        const canApplyCloudSettings =
          reqSeq === otcMutationSeqRef.current &&
          (incomingCloudSettingsTs === 0
            ? latestSettingsUpdatedAtRef.current === 0
            : incomingCloudSettingsTs >= latestSettingsUpdatedAtRef.current);
        if (canApplyCloudSettings) {
          if (incomingCloudSettingsTs > latestSettingsUpdatedAtRef.current) {
            latestSettingsUpdatedAtRef.current = incomingCloudSettingsTs;
          }
          if (importData.payouts) {
            syncPayoutInputs(importData.payouts);
            onPayoutsUpdatedRef.current(importData.payouts, importData.settingsUpdatedAt);
          }
          if (importData.otcControls) {
            setOtcControls(importData.otcControls);
            onOtcControlsUpdatedRef.current?.(importData.otcControls, importData.settingsUpdatedAt);
          }
          if (importData.leaderboardSettings) {
            const normalizedLb = normalizeAdminLeaderboardSettings(importData.leaderboardSettings);
            setLeaderboardSettings(normalizedLb);
            if (!lbDirtyRef.current) {
              setLbDraft(normalizedLb);
            }
            onLeaderboardSettingsUpdatedRef.current?.(normalizedLb, importData.settingsUpdatedAt);
          }
        }
        if (importData.traders) {
          const incomingTraders = importData.traders;
          setTraders((prev) =>
            prev.length === 0 ? incomingTraders : mergeTraderFromCloudEmail(prev, incomingTraders)
          );
        }
        if (importData.deposits) {
          setDeposits(importData.deposits);
        }
        if (importData.withdrawals) {
          setWithdrawals(importData.withdrawals);
        }
        if (Array.isArray(importData.notifications)) {
          setNotifications(importData.notifications);
          onNotificationsUpdatedRef.current?.(importData.notifications);
        }
        if (Array.isArray(importData.bonusCodes)) {
          setBonusCodes(importData.bonusCodes);
        }
        if (importData.affiliates) {
          applyAffiliateOverview(importData.affiliates);
        }
        if (importData.volumeStats) {
          const nextStats = importData.volumeStats;
          setStats((prev) =>
            prev && prev.totalTradesCount > nextStats.totalTradesCount
              ? {
                  ...nextStats,
                  totalTradesCount: prev.totalTradesCount,
                  liveTradingVolume: Math.max(prev.liveTradingVolume, nextStats.liveTradingVolume),
                  totalPlatformVolume: Math.max(prev.totalPlatformVolume, nextStats.totalPlatformVolume),
                }
              : nextStats
          );
        }
        const syncedNow = Date.now();
        setCloudLastSyncedAt(syncedNow);
        try {
          window.sessionStorage.setItem('ot_admin_cloud_sync_at', String(syncedNow));
          window.localStorage.setItem('ot_admin_cloud_sync_at', String(syncedNow));
        } catch {
          // Ignore storage access errors
        }
        if (!silent) {
          void onWalletUpdatedRef.current();
          setActionMsg(
            'Supabase sync completed — balances, deposits, withdrawals, affiliates, payment channels, and verified accounts are safely backed up.'
          );
        }
      } catch (err) {
        if (!silent) {
          setActionErr(
            err instanceof Error ? err.message : 'Unable to sync data with Supabase.'
          );
        }
      } finally {
        window.clearTimeout(failsafeTimer);
        cloudSyncBusyRef.current = false;
        setCloudSyncBusy(false);
      }
    },
    [
      applyAffiliateOverview,
      cloudDbConnected,
      fetchServerCloudExport,
      isCloudAdmin,
      markServerCloudSynced,
      setBonusCodes,
      setCloudLastSyncedAt,
      setDeposits,
      setLeaderboardSettings,
      setNotifications,
      setOtcControls,
      setStats,
      setTraders,
      setWithdrawals,
      syncMethodDrafts,
      syncPayoutInputs,
    ]
  );

  const openDbSetupModal = useCallback(() => {
    const cfg = getSupabaseConfig();
    setSupabaseUrlInput(cfg.url);
    setSupabaseKeyInput(cfg.anonKey);
    setDbSetupErr(null);
    setDbSetupMsg(null);
    setDbModalOpen(true);
    setDbSetupBusy(true);
    void hydrateSupabaseConfigFromRuntime(resolveApiUrl('/api/config/supabase'))
      .then((hydratedCfg) => {
        setSupabaseUrlInput(hydratedCfg.url);
        setSupabaseKeyInput(hydratedCfg.anonKey);
        if (hydratedCfg.configured) {
          return testSupabaseConnection().then((res) => {
            applySupabaseCheckResult(res);
          });
        }
        return undefined;
      })
      .finally(() => setDbSetupBusy(false));
  }, [applySupabaseCheckResult]);

  const handleSaveAndConnectSupabase = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setDbSetupBusy(true);
    setDbSetupErr(null);
    setDbSetupMsg(null);
    try {
      saveSupabaseCredentials(supabaseUrlInput, supabaseKeyInput);
      const res = await testSupabaseConnection();
      applySupabaseCheckResult(res);
      if (res.connected && res.missingTables.length === 0 && res.rpcSettleReady) {
        setDbSetupMsg(
          'Connected to Supabase! All 12 tables and settle_trade_atomic RPC are live.'
        );
        if (adminTokenRef.current) {
          void runBidirectionalCloudSync(adminTokenRef.current, true);
        } else {
          void onWalletUpdatedRef.current();
        }
      } else if (res.connected) {
        setDbSetupMsg(
          'Credentials saved & connected, but some SQL tables or RPC functions are missing. Click "Copy SQL Setup Script" and run it in your Supabase SQL Editor, then click Test Connection.'
        );
      } else {
        setDbSetupErr(
          res.error ||
            'Credentials saved, but could not reach Supabase. Verify Project URL, Anon Key, and run the SQL script.'
        );
      }
    } catch (err) {
      setDbSetupErr(
        err instanceof Error ? err.message : 'Unable to save Supabase credentials.'
      );
    } finally {
      setDbSetupBusy(false);
    }
  };

  const handleTestSupabaseConnection = async () => {
    setDbSetupBusy(true);
    setDbSetupErr(null);
    setDbSetupMsg(null);
    try {
      const res = await testSupabaseConnection();
      applySupabaseCheckResult(res);
      if (res.connected && res.missingTables.length === 0 && res.rpcSettleReady) {
        setDbSetupMsg('All 12 tables and atomic RPC verified ready.');
        if (adminTokenRef.current) {
          void runBidirectionalCloudSync(adminTokenRef.current, true);
        } else {
          void onWalletUpdatedRef.current();
        }
      } else if (res.connected) {
        setDbSetupMsg(
          `Supabase reachable, ${res.missingTables.length} table(s) still missing${
            res.rpcSettleReady ? '' : ' and settle_trade_atomic RPC missing'
          }. Run the SQL Setup Script in Supabase SQL Editor.`
        );
      } else {
        setDbSetupErr(res.error || 'Could not verify Supabase connection.');
      }
    } catch (err) {
      setDbSetupErr(
        err instanceof Error ? err.message : 'Supabase connection test failed.'
      );
    } finally {
      setDbSetupBusy(false);
    }
  };

  const handleClearSupabaseCredentials = async () => {
    setDbSetupBusy(true);
    setDbSetupErr(null);
    setDbSetupMsg(null);
    try {
      const nextCfg = clearSupabaseCredentials();
      setSupabaseUrlInput(nextCfg.url);
      setSupabaseKeyInput(nextCfg.anonKey);
      const res = await testSupabaseConnection();
      applySupabaseCheckResult(res);
      setDbSetupMsg(
        nextCfg.configured
          ? 'Cleared custom browser credentials; reverted to built-in/environment Supabase config.'
          : 'Cleared custom browser keys; Project URL defaulted cleanly.'
      );
    } finally {
      setDbSetupBusy(false);
    }
  };

  const handleCopySqlScript = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SETUP_SQL);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = SUPABASE_SETUP_SQL;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopiedSql(true);
        window.setTimeout(() => setCopiedSql(false), 2500);
      } catch {
        setShowSqlPreview(true);
        setDbSetupErr('Clipboard unavailable — copy the SQL script manually from the preview below.');
      }
    }
  };

  useEffect(() => {
    if (getSupabaseConfig().configured) {
      void testSupabaseConnection().then(applySupabaseCheckResult).catch(() => undefined);
    }
  }, [applySupabaseCheckResult, supabaseConfigVersion]);

  const handleConnectGoogleCloudSync = async () => {
    setActionErr(null);
    setActionMsg(null);
    setUnauthorizedDomainInfo(null);
    try {
      await signInAdminWithGoogle();
    } catch (err) {
      if (err instanceof FirebasePopupAuthError && err.isUnauthorizedDomain) {
        setUnauthorizedDomainInfo({
          host: err.host,
          authorizedDomainsUrl: err.authorizedDomainsUrl,
        });
        setActionErr(err.message);
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Failed to connect Google Admin Auth.';
      if (message.toLowerCase().includes('unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setUnauthorizedDomainInfo({
          host,
          authorizedDomainsUrl: buildFirebaseAuthorizedDomainsUrl(firebaseConfig.projectId),
        });
      }
      setActionErr(message);
    }
  };

  const handleCopyUnauthorizedHost = async () => {
    if (!unauthorizedDomainInfo) return;
    try {
      await navigator.clipboard.writeText(unauthorizedDomainInfo.host);
      setCopiedDomainHost(true);
      window.setTimeout(() => setCopiedDomainHost(false), 2000);
    } catch {
      // Ignore clipboard permission errors in restricted contexts
    }
  };

  const handleDisconnectGoogleCloudSync = async () => {
    await signOutAdminFirebase().catch(() => undefined);
    setUnauthorizedDomainInfo(null);
    setActionMsg('Disconnected Google Cloud Sync session.');
  };

  const handleSendBroadcastNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || sendingNotif) return;
    setSendingNotif(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch('/api/admin/notifications', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          title: notifTitle,
          message: notifMessage,
          category: notifCategory,
        }),
      });
      const data = await readAdminJson<{
        error?: string;
        notification?: AdminBroadcastNotification;
        notifications?: AdminBroadcastNotification[];
      }>(res, 'Failed to broadcast notification.');
      if (Array.isArray(data.notifications)) {
        setNotifications(data.notifications);
        onNotificationsUpdatedRef.current?.(data.notifications);
      }
      if ((getSupabaseConfig().configured || isCloudAdmin) && data.notification) {
        await saveNotificationToSupabase(data.notification);
        setCloudLastSyncedAt(Date.now());
      }
      setNotifTitle('');
      setNotifMessage('');
      setNotifCategory('INFO');
      setActionMsg('Notification broadcast sent to all desktop & mobile users.');
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to send notification.');
    } finally {
      setSendingNotif(false);
    }
  };

  const handleDeleteBroadcastNotification = async (notifId: string) => {
    if (!adminToken) return;
    setActionBusyId(notifId);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch(`/api/admin/notifications/${encodeURIComponent(notifId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      const data = await readAdminJson<{
        error?: string;
        notifications?: AdminBroadcastNotification[];
      }>(res, 'Failed to remove notification.');
      if (Array.isArray(data.notifications)) {
        setNotifications(data.notifications);
        onNotificationsUpdatedRef.current?.(data.notifications, { deletedId: notifId });
      }
      if (getSupabaseConfig().configured || isCloudAdmin) {
        await deleteNotificationFromSupabase(notifId);
        setCloudLastSyncedAt(Date.now());
      }
      setActionMsg('Notification removed from user feeds.');
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to remove notification.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleSaveBonusCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || savingBonusCode) return;
    setSavingBonusCode(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch('/api/admin/bonus-codes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          code: promoCodeInput,
          bonusPercent: Number(promoPercentInput),
          minDeposit: Number(promoMinDepositInput) || 1,
          enabled: true,
        }),
      });
      const data = await readAdminJson<{
        error?: string;
        bonusCode?: BonusPromoCode;
        bonusCodes?: BonusPromoCode[];
        updatedExisting?: boolean;
      }>(res, 'Failed to save bonus promo code.');
      if (!data.bonusCode) {
        throw new Error(data.error ?? 'Failed to save bonus promo code.');
      }
      if (Array.isArray(data.bonusCodes)) {
        setBonusCodes(data.bonusCodes);
      }
      if (getSupabaseConfig().configured || isCloudAdmin) {
        await saveBonusCodeToSupabase(data.bonusCode);
        setCloudLastSyncedAt(Date.now());
      }
      setPromoCodeInput('');
      setActionMsg(
        data.updatedExisting
          ? `Updated promo code ${data.bonusCode.code} (+${data.bonusCode.bonusPercent}% bonus on deposits).`
          : `Created promo code ${data.bonusCode.code} (+${data.bonusCode.bonusPercent}% bonus on all deposit methods).`
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to save bonus promo code.');
    } finally {
      setSavingBonusCode(false);
    }
  };

  const handleToggleBonusCode = async (item: BonusPromoCode) => {
    if (!adminToken) return;
    setActionBusyId(item.id);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch(`/api/admin/bonus-codes/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ enabled: !item.enabled }),
      });
      const data = await readAdminJson<{
        error?: string;
        bonusCode?: BonusPromoCode;
        bonusCodes?: BonusPromoCode[];
      }>(res, 'Failed to update promo code status.');
      if (!data.bonusCode) {
        throw new Error(data.error ?? 'Failed to update promo code status.');
      }
      if (Array.isArray(data.bonusCodes)) {
        setBonusCodes(data.bonusCodes);
      }
      if (getSupabaseConfig().configured || isCloudAdmin) {
        await saveBonusCodeToSupabase(data.bonusCode);
        setCloudLastSyncedAt(Date.now());
      }
      setActionMsg(
        data.bonusCode.enabled
          ? `Promo code ${data.bonusCode.code} is now ACTIVE.`
          : `Promo code ${data.bonusCode.code} has been PAUSED.`
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to toggle promo code.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDeleteBonusCode = async (item: BonusPromoCode) => {
    if (!adminToken) return;
    setActionBusyId(item.id);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch(`/api/admin/bonus-codes/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      const data = await readAdminJson<{
        error?: string;
        bonusCodes?: BonusPromoCode[];
      }>(res, 'Failed to delete promo code.');
      if (Array.isArray(data.bonusCodes)) {
        setBonusCodes(data.bonusCodes);
      }
      if (getSupabaseConfig().configured || isCloudAdmin) {
        await deleteBonusCodeFromSupabase(item.id);
        setCloudLastSyncedAt(Date.now());
      }
      setActionMsg(`Deleted promo code ${item.code}.`);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to delete promo code.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleSaveAffiliateSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || savingAffSettings) return;
    setSavingAffSettings(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch('/api/admin/affiliates/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          enabled: affEnabled,
          autoApprovePartners: affAutoApprove,
          defaultModel: affDefaultModel,
          subAffiliatePercent: Number(affSubPercent),
          minPayout: Number(affMinPayout),
          weeklyPayoutDay: affPayoutDay,
        }),
      });
      const data = await readAdminJson<{
        error?: string;
        settings?: AffiliateProgramSettings;
        affiliates?: AdminAffiliateOverviewData;
      }>(res, 'Failed to update affiliate program settings.');
      if (!data.affiliates) {
        throw new Error(data.error ?? 'Failed to update affiliate program settings.');
      }
      applyAffiliateOverview(data.affiliates);
      if (isCloudAdmin && data.settings) {
        await saveAffiliateProgramConfigToSupabase(data.settings);
        setCloudLastSyncedAt(Date.now());
      }
      setActionMsg('Affiliate program commission rules saved.');
    } catch (err) {
      setActionErr(
        err instanceof Error ? err.message : 'Unable to save affiliate program settings.'
      );
    } finally {
      setSavingAffSettings(false);
    }
  };

  const handlePromoteTraderToPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || promotingPartner || !promoteUserId) return;
    setPromotingPartner(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch('/api/admin/affiliates/promote', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          userId: promoteUserId,
          partnerCode: promoteCode.trim() || undefined,
          level: Number(promoteLevel) || 1,
          commissionModel: promoteModel,
        }),
      });
      const data = await readAdminJson<{
        error?: string;
        partner?: AffiliatePartner;
        affiliates?: AdminAffiliateOverviewData;
      }>(res, 'Failed to promote trader to partner.');
      if (!data.affiliates) {
        throw new Error(data.error ?? 'Failed to promote trader to partner.');
      }
      applyAffiliateOverview(data.affiliates);
      if (isCloudAdmin && data.partner) {
        await syncAllAffiliatesToSupabase([data.partner]);
        setCloudLastSyncedAt(Date.now());
      }
      setPromoteUserId('');
      setPromoteCode('');
      setPromoteLevel('1');
      setActionMsg(
        `Partner ${data.partner?.partnerCode ?? ''} is active on ${promoteModel} (Level ${promoteLevel}).`
      );
    } catch (err) {
      setActionErr(
        err instanceof Error ? err.message : 'Unable to promote trader to affiliate partner.'
      );
    } finally {
      setPromotingPartner(false);
    }
  };

  const openEditPartnerModal = (partner: AdminAffiliatePartnerRow) => {
    setEditingPartner(partner);
    setEditPartnerStatus(partner.status);
    setEditPartnerLevel(String(partner.level));
    setEditPartnerModel(partner.commissionModel);
    setEditPartnerCode(partner.partnerCode);
    setEditCustomRev(
      typeof partner.customRevSharePercent === 'number'
        ? String(partner.customRevSharePercent)
        : ''
    );
    setEditCustomTurn(
      typeof partner.customTurnoverPercent === 'number'
        ? String(partner.customTurnoverPercent)
        : ''
    );
    setEditManualDelta('');
    setEditManualNote('');
  };

  const handleSavePartnerEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || !editingPartner || savingPartnerEdit) return;
    setSavingPartnerEdit(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const payload: Record<string, unknown> = {
        status: editPartnerStatus,
        level: Number(editPartnerLevel) || 1,
        commissionModel: editPartnerModel,
        partnerCode: editPartnerCode.trim(),
        customRevSharePercent: editCustomRev.trim() === '' ? null : Number(editCustomRev),
        customTurnoverPercent: editCustomTurn.trim() === '' ? null : Number(editCustomTurn),
      };
      const deltaNum = Number(editManualDelta);
      if (editManualDelta.trim() !== '' && Number.isFinite(deltaNum) && deltaNum !== 0) {
        payload.manualAdjustmentDelta = deltaNum;
        payload.adjustmentNote = editManualNote.trim() || 'Admin balance adjustment';
      }

      const res = await adminFetch(`/api/admin/affiliates/${encodeURIComponent(editingPartner.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(payload),
      });
      const data = await readAdminJson<{
        error?: string;
        partner?: AffiliatePartner;
        affiliates?: AdminAffiliateOverviewData;
      }>(res, 'Failed to update partner account.');
      if (!data.affiliates) {
        throw new Error(data.error ?? 'Failed to update partner account.');
      }
      applyAffiliateOverview(data.affiliates);
      if (isCloudAdmin && data.partner) {
        await syncAllAffiliatesToSupabase([data.partner]);
        setCloudLastSyncedAt(Date.now());
      }
      setEditingPartner(null);
      setActionMsg(`Updated affiliate partner ${data.partner?.partnerCode ?? ''}.`);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to update partner account.');
    } finally {
      setSavingPartnerEdit(false);
    }
  };

  const handleReviewAffiliatePayout = async (
    payoutId: string,
    action: 'approve' | 'reject'
  ) => {
    if (!adminToken) return;
    setActionBusyId(payoutId);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch(
        `/api/admin/affiliates/payouts/${encodeURIComponent(payoutId)}/${action}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({}),
        }
      );
      const data = await readAdminJson<{
        error?: string;
        payout?: AffiliatePayoutRequest;
        affiliates?: AdminAffiliateOverviewData;
      }>(res, `Failed to ${action} affiliate payout.`);
      if (!data.affiliates) {
        throw new Error(data.error ?? `Failed to ${action} affiliate payout.`);
      }
      applyAffiliateOverview(data.affiliates);
      if (isCloudAdmin) {
        const tasks: Promise<unknown>[] = [];
        if (data.payout) {
          tasks.push(syncAllAffiliatePayoutsToSupabase([data.payout]));
        }
        const partnerRow = data.payout
          ? data.affiliates.partners.find((p) => p.id === data.payout?.partnerId)
          : undefined;
        if (partnerRow) {
          tasks.push(syncAllAffiliatesToSupabase([partnerRow]));
        }
        if (tasks.length > 0) {
          await Promise.all(tasks);
          setCloudLastSyncedAt(Date.now());
        }
      }
      setActionMsg(
        action === 'approve'
          ? 'Partner commission payout approved.'
          : 'Partner payout rejected and returned to partner balance.'
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Affiliate payout action failed.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleReviewTraderKyc = async (
    traderId: string,
    decision: 'VERIFIED' | 'UNVERIFIED',
    traderEmail?: string
  ) => {
    if (!adminToken) return;
    setActionBusyId(traderId);
    setActionMsg(null);
    setActionErr(null);
    const matchedLocal =
      traders.find((t) => t.id === traderId) ??
      (traderEmail ? traders.find((t) => t.email.toLowerCase() === traderEmail.toLowerCase()) : undefined);
    const effectiveEmail = traderEmail || matchedLocal?.email || '';
    const hasSupabase = getSupabaseConfig().configured || isCloudAdmin;

    try {
      const res = await adminFetch(`/api/admin/traders/${encodeURIComponent(traderId)}/kyc`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          decision,
          ...(effectiveEmail ? { email: effectiveEmail } : {}),
        }),
      });
      const parsed = await parseApiResponse<{
        error?: string;
        trader?: AdminTraderSummary;
        traders?: AdminTraderSummary[];
      }>(res, 'Failed to update KYC status.');

      if (parsed.ok && parsed.data) {
        const data = parsed.data;
        const resolvedTrader = data.trader ?? matchedLocal;
        setTraders((prev) => {
          const base =
            prev.length > 0
              ? mergeTraderFromCloudEmail(prev, data.traders ?? [])
              : (data.traders ?? []);
          return base.map((t) =>
            t.id === traderId ||
            (resolvedTrader && t.id === resolvedTrader.id) ||
            (effectiveEmail && t.email.toLowerCase() === effectiveEmail.toLowerCase())
              ? { ...t, kycStatus: decision }
              : t
          );
        });
        if (inspectingTrader?.id === traderId) {
          setInspectingTrader((prev) => (prev ? { ...prev, kycStatus: decision } : prev));
        }
        if (hasSupabase && resolvedTrader) {
          await saveKycRegistryToSupabase({
            userId: resolvedTrader.id,
            email: resolvedTrader.email,
            kycStatus: decision,
            documentType: resolvedTrader.kycSubmission?.documentType,
            maskedDocumentNumber: resolvedTrader.kycSubmission?.maskedDocumentNumber,
            issuingCountry: resolvedTrader.kycSubmission?.issuingCountry,
          });
          const exported = await fetchServerCloudExport(adminToken).catch(() => null);
          const match = exported?.traders.find(
            (u) =>
              u.id === resolvedTrader.id ||
              u.email.toLowerCase() === resolvedTrader.email.toLowerCase()
          );
          if (match) {
            await syncAdminUsersToSupabase([match], { skipLiveBalanceOverwrite: true });
          }
          setCloudLastSyncedAt(Date.now());
        }
        setActionMsg(
          decision === 'VERIFIED'
            ? hasSupabase
              ? 'Trader KYC verification approved & permanently backed up to Supabase.'
              : 'Trader KYC approved locally. Connect Supabase Database to keep it across updates.'
            : 'Trader KYC status reset to unverified.'
        );
        return;
      }

      // Cloud fallback when trader exists in Supabase profiles even if missing on local server disk
      if (hasSupabase && (effectiveEmail || traderId)) {
        const savedCloud = await saveKycRegistryToSupabase({
          userId: traderId,
          email: effectiveEmail,
          kycStatus: decision,
          documentType: matchedLocal?.kycSubmission?.documentType,
          maskedDocumentNumber: matchedLocal?.kycSubmission?.maskedDocumentNumber,
          issuingCountry: matchedLocal?.kycSubmission?.issuingCountry,
        });
        if (savedCloud) {
          setTraders((prev) =>
            prev.map((t) =>
              t.id === traderId ||
              (effectiveEmail && t.email.toLowerCase() === effectiveEmail.toLowerCase())
                ? { ...t, kycStatus: decision }
                : t
            )
          );
          if (inspectingTrader?.id === traderId) {
            setInspectingTrader((prev) => (prev ? { ...prev, kycStatus: decision } : prev));
          }
          setCloudLastSyncedAt(Date.now());
          setActionMsg(
            decision === 'VERIFIED'
              ? 'Trader KYC verification approved & saved directly to Supabase.'
              : 'Trader KYC status reset to unverified in Supabase.'
          );
          return;
        }
      }

      throw new Error(parsed.error ?? 'Failed to update KYC status.');
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'KYC review failed.');
    } finally {
      setActionBusyId(null);
    }
  };

  const closeKycInspector = useCallback(() => {
    kycInspectSeqRef.current += 1;
    setZoomedKycImage(null);
    setKycPreviewUrls((prev) => {
      if (prev.front && prev.front.startsWith('blob:')) URL.revokeObjectURL(prev.front);
      if (prev.back && prev.back.startsWith('blob:')) URL.revokeObjectURL(prev.back);
      return {};
    });
    setKycPreviewError({});
    setKycPreviewLoading(false);
    setInspectingTrader(null);
  }, []);

  const handleCopyTraderEmail = useCallback((email: string) => {
    if (!email) return;
    navigator.clipboard?.writeText(email).catch(() => {});
    setCopiedTraderEmail(email);
    window.setTimeout(() => {
      setCopiedTraderEmail((prev) => (prev === email ? null : prev));
    }, 1800);
  }, []);

  const handleCopyTraderIp = useCallback((ip: string) => {
    if (!ip) return;
    navigator.clipboard?.writeText(ip).catch(() => {});
    setCopiedTraderIp(ip);
    window.setTimeout(() => {
      setCopiedTraderIp((prev) => (prev === ip ? null : prev));
    }, 1800);
  }, []);

  const handleInspectTrader = async (
    trader: AdminTraderSummary,
    options: { preserveExisting?: boolean } = {}
  ) => {
    const keepFront = options.preserveExisting && inspectingTrader?.id === trader.id ? kycPreviewUrls.front : undefined;
    const keepBack = options.preserveExisting && inspectingTrader?.id === trader.id ? kycPreviewUrls.back : undefined;
    if (!options.preserveExisting || inspectingTrader?.id !== trader.id) {
      closeKycInspector();
    } else {
      kycInspectSeqRef.current += 1;
      setKycPreviewError({});
    }
    const mySeq = kycInspectSeqRef.current;
    setInspectingTrader(trader);
    if (!adminToken || !trader.kycSubmission) return;
    setKycPreviewLoading(true);

    const formatReasonErr = (reason?: string, detail?: string): string => {
      const reasonTag = detail ? `${reason || 'MISSING'} · ${detail}` : reason || '';
      if (reason === 'NOT_CONFIGURED') {
        return 'Cloud photo storage is not connected on this server (NOT_CONFIGURED).';
      }
      if (reason === 'NO_PROFILE_ROW') {
        return 'User profile row not found in cloud database (NO_PROFILE_ROW).';
      }
      if (reason === 'PHOTO_INVALID_FORMAT') {
        return 'Saved photo format is invalid (PHOTO_INVALID_FORMAT). Click "Set Unverified" and re-upload.';
      }
      if (reason === 'CLOUD_HTTP_ERROR' || reason === 'CLOUD_FETCH_ERROR') {
        return `Cloud read failed (${reasonTag}). Please retry.`;
      }
      return reasonTag
        ? `Photo not found in cloud backup (${reasonTag}). Click "Set Unverified" so this user can re-upload.`
        : 'Submitted before cloud photo backup (or image missing). Click "Set Unverified" so this user can re-upload.';
    };

    try {
      const emailParam = trader.email ? `?email=${encodeURIComponent(trader.email)}` : '';
      let front: { url?: string; err?: string; reason?: string } = keepFront ? { url: keepFront } : {};
      let back: { url?: string; err?: string; reason?: string } = keepBack ? { url: keepBack } : {};

      // Primary path: single authenticated request returning BOTH front & back together
      const authHeaders = {
        Authorization: `Bearer ${adminToken}`,
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (!front.url || !back.url) {
        const tryCombined = async () =>
          adminFetch(`/api/admin/traders/${encodeURIComponent(trader.id)}/kyc-files${emailParam}`, {
            headers: authHeaders,
          });
        let combinedRes = await tryCombined().catch(() => null);
        if (combinedRes && (combinedRes.status === 401 || combinedRes.status === 403 || combinedRes.status >= 500)) {
          await new Promise<void>((r) => window.setTimeout(r, 350));
          combinedRes = await tryCombined().catch(() => null);
        }
        if (combinedRes && combinedRes.ok) {
          const data = (await combinedRes.json().catch(() => null)) as {
            front?: string | null;
            back?: string | null;
            frontReason?: string;
            backReason?: string;
            frontDetail?: string;
            backDetail?: string;
          } | null;
          if (data) {
            if (!front.url) {
              front = data.front
                ? { url: data.front }
                : { err: formatReasonErr(data.frontReason, data.frontDetail), reason: data.frontReason || 'MISSING' };
            }
            if (!back.url) {
              back = data.back
                ? { url: data.back }
                : { err: formatReasonErr(data.backReason, data.backDetail), reason: data.backReason || 'MISSING' };
            }
          }
        }
      }

      // Secondary fallback: load any missing slot sequentially with 1 retry (avoids parallel race)
      const loadSlotWithRetry = async (slot: 'front' | 'back'): Promise<{ url?: string; err?: string; reason?: string }> => {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          if (attempt > 0) {
            await new Promise<void>((r) => window.setTimeout(r, 350));
          }
          const res = await adminFetch(
            `/api/admin/traders/${encodeURIComponent(trader.id)}/kyc-file/${slot}${emailParam}`,
            { headers: authHeaders }
          ).catch(() => null);
          if (!res) {
            if (attempt === 1) return { err: 'Network error while loading photo. Please retry.', reason: 'NETWORK' };
            continue;
          }
          if (!res.ok) {
            if ((res.status === 401 || res.status === 403 || res.status >= 500) && attempt === 0) {
              continue;
            }
            if (res.status === 401 || res.status === 403) {
              return { err: 'Admin session expired. Please unlock Admin Panel again.', reason: 'AUTH' };
            }
            if (res.status >= 500) {
              return { err: `Server error (${res.status}) while loading photo. Please retry.`, reason: 'SERVER' };
            }
            const payload = (await res.json().catch(() => null)) as {
              reason?: string;
              detail?: string;
            } | null;
            return {
              err: formatReasonErr(payload?.reason, payload?.detail),
              reason: payload?.reason || 'MISSING',
            };
          }
          const blob = await res.blob();
          if (!blob || blob.size === 0) {
            return { err: 'Empty image response. Please ask the user to re-upload.', reason: 'EMPTY' };
          }
          return { url: URL.createObjectURL(blob) };
        }
        return { err: 'Unable to load photo. Please retry.', reason: 'MISSING' };
      };

      if (!front.url) {
        front = await loadSlotWithRetry('front');
      }
      if (!back.url) {
        back = await loadSlotWithRetry('back');
      }

      // Direct browser Supabase fallback whenever either photo is still missing
      if ((!front.url || !back.url) && getSupabaseConfig().configured) {
        const directPhotos = await loadKycPhotosFromSupabase({
          userId: trader.id,
          email: trader.email,
        }).catch(() => null);
        if (directPhotos) {
          if (!front.url && directPhotos.frontDataUrl) {
            front = { url: directPhotos.frontDataUrl };
          }
          if (!back.url && directPhotos.backDataUrl) {
            back = { url: directPhotos.backDataUrl };
          }
        }
      }

      if (kycInspectSeqRef.current !== mySeq) {
        if (front.url && front.url !== keepFront && front.url.startsWith('blob:')) URL.revokeObjectURL(front.url);
        if (back.url && back.url !== keepBack && back.url.startsWith('blob:')) URL.revokeObjectURL(back.url);
        return;
      }
      setKycPreviewUrls({ front: front.url, back: back.url });
      setKycPreviewError({ front: front.err, back: back.err });
    } catch {
      if (kycInspectSeqRef.current !== mySeq) return;
      setKycPreviewError({
        front: keepFront ? undefined : 'Network error while loading photo. Please retry.',
        back: keepBack ? undefined : 'Network error while loading photo. Please retry.',
      });
    } finally {
      if (kycInspectSeqRef.current === mySeq) {
        setKycPreviewLoading(false);
      }
    }
  };

  useEffect(() => {
    if (adminToken && !loadedOverviewOnceRef.current) {
      loadedOverviewOnceRef.current = true;
      void loadOverview(adminToken, { fresh: true });
    }
  }, [adminToken, loadOverview]);

  useEffect(() => {
    if (adminToken && isCloudAdmin && !autoSyncedCloudSessionRef.current) {
      autoSyncedCloudSessionRef.current = true;
      void runBidirectionalCloudSync(adminToken, true);
    }
  }, [adminToken, isCloudAdmin, runBidirectionalCloudSync]);

  // Live refresh of OTC exposure & active trade volumes while viewing OTC Control tab
  useEffect(() => {
    if (!adminToken || activeTab !== 'otc') return;
    const refreshOtc = async () => {
      if (refreshOtcInFlightRef.current) return;
      refreshOtcInFlightRef.current = true;
      const reqSeq = otcMutationSeqRef.current;
      try {
        const res = await adminFetch('/api/admin/otc-controls', {
          headers: {
            Authorization: `Bearer ${adminToken}`,
            'X-Requested-With': 'XMLHttpRequest',
          },
        });
        const parsed = await parseApiResponse<{
          otcControls?: OtcControlMap;
          settingsUpdatedAt?: number;
          otcExposures?: OtcLiveExposure[];
        }>(res, 'Failed to refresh OTC controls.');
        if (!parsed.ok || !parsed.data) return;
        const data = parsed.data;
        if (data.otcExposures) setOtcExposures(data.otcExposures);
        const incomingTs =
          typeof data.settingsUpdatedAt === 'number' && Number.isFinite(data.settingsUpdatedAt)
            ? data.settingsUpdatedAt
            : 0;
        if (
          data.otcControls &&
          reqSeq === otcMutationSeqRef.current &&
          (incomingTs === 0
            ? latestSettingsUpdatedAtRef.current === 0
            : incomingTs >= latestSettingsUpdatedAtRef.current)
        ) {
          if (incomingTs > latestSettingsUpdatedAtRef.current) {
            latestSettingsUpdatedAtRef.current = incomingTs;
            setOtcControls(data.otcControls);
            onOtcControlsUpdatedRef.current?.(data.otcControls, data.settingsUpdatedAt);
          }
        }
      } catch {
        // Ignore transient poll errors
      } finally {
        refreshOtcInFlightRef.current = false;
      }
    };
    void refreshOtc();
    const timer = window.setInterval(() => void refreshOtc(), 15000);
    return () => clearInterval(timer);
  }, [adminToken, activeTab, setOtcControls, setOtcExposures]);

  const withOtcClientTimeout = async <T,>(
    promise: Promise<T>,
    ms: number,
    fallback: T
  ): Promise<T> => {
    let timer: number | null = null;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((resolve) => {
          timer = window.setTimeout(() => resolve(fallback), ms);
        }),
      ]);
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  };

  const applyOtcPatchRequest = async (
    url: string,
    busyKey: OtcSymbol,
    payload: Record<string, unknown>,
    fallbackError: string,
    msg: string
  ) => {
    if (!adminToken) {
      const errMsg = 'Admin session is locked. Unlock admin panel to update OTC controls.';
      setOtcFeedback({ kind: 'error', message: errMsg });
      setActionErr(errMsg);
      return;
    }
    otcMutationSeqRef.current += 1;
    const mySeq = otcMutationSeqRef.current;
    setOtcBusySymbol(busyKey);
    setOtcFeedback({ kind: 'saving', message: 'Saving OTC setting...' });
    setActionMsg(null);
    setActionErr(null);

    const controller = new AbortController();
    const abortTimer = window.setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await adminFetch(url, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (res.status === 401) {
        const errMsg = 'Admin session expired. Enter your passcode again to change OTC controls.';
        markAdminTabUnlocked(false);
        lockSessionPreservingData();
        setLockNotice(errMsg);
        setOtcFeedback({ kind: 'error', message: errMsg });
        setActionErr(errMsg);
        return;
      }
      if (res.status === 403) {
        const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
        const errMsg =
          errBody?.error ||
          'Admin owner session expired. Please sign in again as the owner account.';
        setOtcFeedback({ kind: 'error', message: errMsg });
        setActionErr(errMsg);
        return;
      }
      const data = await readAdminJson<{
        error?: string;
        otcControls?: OtcControlMap;
        settingsUpdatedAt?: number;
        cloudSynced?: boolean;
        otcExposures?: OtcLiveExposure[];
      }>(res, fallbackError);
      if (!data.otcControls) {
        throw new Error(data.error ?? fallbackError);
      }
      const incomingTs =
        typeof data.settingsUpdatedAt === 'number' && Number.isFinite(data.settingsUpdatedAt)
          ? data.settingsUpdatedAt
          : 0;
      if (mySeq === otcMutationSeqRef.current || incomingTs >= latestSettingsUpdatedAtRef.current) {
        if (incomingTs > latestSettingsUpdatedAtRef.current) {
          latestSettingsUpdatedAtRef.current = incomingTs;
        }
        setOtcControls(data.otcControls);
        onOtcControlsUpdatedRef.current?.(data.otcControls, incomingTs || data.settingsUpdatedAt);
      }
      if (data.otcExposures) setOtcExposures(data.otcExposures);

      const hasSupabase = getSupabaseConfig().configured;
      if (data.cloudSynced) {
        setCloudLastSyncedAt(Date.now());
        const successMsg = `${msg} (Synced to Supabase)`;
        setOtcFeedback({ kind: 'success', message: successMsg });
        setActionMsg(successMsg);
      } else if (hasSupabase || isCloudAdmin) {
        const persistedTs = await withOtcClientTimeout(
          savePlatformSettingsToSupabase(
            payoutsFromDraft(payoutDraft),
            data.otcControls,
            data.settingsUpdatedAt,
            { force: true }
          ),
          8_000,
          null
        );
        if (persistedTs && persistedTs > 0) {
          const effectiveTs = Math.max(incomingTs, persistedTs);
          if (effectiveTs > latestSettingsUpdatedAtRef.current) {
            latestSettingsUpdatedAtRef.current = effectiveTs;
            onOtcControlsUpdatedRef.current?.(data.otcControls, effectiveTs);
          }
          void markServerCloudSynced(adminToken, { settings: true }).catch(() => undefined);
          setCloudLastSyncedAt(Date.now());
          const successMsg = `${msg} (Synced to Supabase)`;
          setOtcFeedback({ kind: 'success', message: successMsg });
          setActionMsg(successMsg);
        } else {
          const warnMsg = `${msg} (Saved on server; Supabase sync failed — check database connection/quota.)`;
          setOtcFeedback({ kind: 'error', message: warnMsg });
          setActionErr(warnMsg);
        }
      } else {
        const successMsg = `${msg} (Saved on live server)`;
        setOtcFeedback({ kind: 'success', message: successMsg });
        setActionMsg(successMsg);
      }
    } catch (err) {
      const errMsg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Request timed out while saving OTC setting. Please try again.'
          : err instanceof Error
            ? err.message
            : fallbackError;
      setOtcFeedback({ kind: 'error', message: errMsg });
      setActionErr(errMsg);
    } finally {
      window.clearTimeout(abortTimer);
      setOtcBusySymbol(null);
    }
  };

  const handlePatchOtcControl = async (
    symbol: OtcSymbol,
    payload: {
      enabled?: boolean;
      controlMode?: OtcControlMode;
      upDownMode?: boolean;
      biasStrength?: number;
      marketPattern?: OtcMarketPattern;
      smoothnessMode?: OtcSmoothnessMode;
      candleSizeMode?: OtcCandleSizeMode;
      srtrMode?: boolean;
    },
    msg: string
  ) => {
    await applyOtcPatchRequest(
      `/api/admin/otc-controls/${symbol}`,
      symbol,
      payload,
      'Failed to update OTC market setting.',
      msg
    );
  };

  const handlePatchAllOtcControls = async (
    payload: {
      controlMode?: OtcControlMode;
      upDownMode?: boolean;
      marketPattern?: OtcMarketPattern;
      smoothnessMode?: OtcSmoothnessMode;
      candleSizeMode?: OtcCandleSizeMode;
      srtrMode?: boolean;
    },
    msg: string
  ) => {
    await applyOtcPatchRequest(
      '/api/admin/otc-controls-all',
      'EURUSD_OTC',
      payload,
      'Failed to update all OTC markets.',
      msg
    );
  };

  const handleRestoreCloudPasscode = async () => {
    setAuthError(null);
    setRestoringCloudPasscode(true);
    try {
      const sbSecurity = await loadAdminSecurityFromSupabase().catch(() => null);
      if (sbSecurity?.passcodeHash) {
        const sbSyncRes = await adminFetch('/api/admin/cloud-sync/security', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ supabasePasscodeHash: sbSecurity.passcodeHash }),
        });
        const sbSyncJson = await readAdminJson<{
          configured?: boolean;
          restoredFromCloud?: boolean;
          error?: string;
        }>(sbSyncRes, 'Could not restore passcode from Supabase.');
        if (sbSyncJson.configured) {
          setConfigured(true);
          setLockNotice('Saved passcode restored from Supabase. Enter your passcode to unlock.');
          return;
        }
      }

      let currentFb = auth.currentUser;
      if (!currentFb || !currentFb.emailVerified || !isOwnerAdminEmail(currentFb.email)) {
        await signInAdminWithGoogle();
        currentFb = auth.currentUser;
      }
      if (currentFb && currentFb.emailVerified) {
        const tok = await currentFb.getIdToken().catch(() => null);
        if (tok) {
          activeAdminFirebaseIdToken = tok;
          activeAdminFirebaseUid = currentFb.uid;
        }
      }
      const res = await adminFetch('/api/admin/cloud-sync/security', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(
          sbSecurity?.passcodeHash ? { supabasePasscodeHash: sbSecurity.passcodeHash } : {}
        ),
      });
      const json = await readAdminJson<{
        configured?: boolean;
        restoredFromCloud?: boolean;
        error?: string;
      }>(res, 'Could not check Cloud passcode.');
      if (json.configured) {
        setConfigured(true);
        setLockNotice('Saved passcode restored from Cloud Database. Enter your passcode to unlock.');
      } else {
        setAuthError(
          'No saved passcode exists yet in Cloud Database for this owner account. Create one below.'
        );
      }
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to restore passcode from Cloud Database.'
      );
    } finally {
      setRestoringCloudPasscode(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const currentFb = auth.currentUser;
      if (!activeAdminFirebaseIdToken && currentFb && currentFb.emailVerified) {
        const tok = await currentFb.getIdToken().catch(() => null);
        if (tok) {
          activeAdminFirebaseIdToken = tok;
          activeAdminFirebaseUid = currentFb.uid;
        }
      }
      const existingSbSec = await loadAdminSecurityFromSupabase().catch(() => null);
      if (existingSbSec?.passcodeHash) {
        const preSyncRes = await adminFetch('/api/admin/cloud-sync/security', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ supabasePasscodeHash: existingSbSec.passcodeHash }),
        }).catch(() => null);
        if (preSyncRes && preSyncRes.ok) {
          const preSyncJson = (await preSyncRes.json().catch(() => null)) as {
            configured?: boolean;
          } | null;
          if (preSyncJson?.configured) {
            setConfigured(true);
            setPasscode('');
            setConfirmPasscode('');
            setLockNotice('Saved passcode restored from Supabase. Enter your existing passcode to unlock.');
            return;
          }
        }
      }
      const res = await adminFetch('/api/admin/bootstrap', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ passcode, confirmPasscode }),
      });
      if (res.status === 403) {
        markAdminTabUnlocked(false);
        clearAllOnUnauthorized();
        onBackToTradeRef.current();
        return;
      }
      if (res.status === 409) {
        setConfigured(true);
        setPasscode('');
        setConfirmPasscode('');
        setAuthError('Admin passcode is already configured. Enter your passcode to unlock.');
        return;
      }
      const json = await readAdminJson<{
        error?: string;
        adminToken?: string;
        idleTimeoutMs?: number;
        passcodeHash?: string;
      }>(res, 'Failed to set admin passcode.');
      if (!json.adminToken) {
        throw new Error(json.error ?? 'Failed to set admin passcode.');
      }
      if (typeof json.idleTimeoutMs === 'number' && json.idleTimeoutMs > 0) {
        setIdleTimeoutMs(json.idleTimeoutMs);
      }
      if (json.passcodeHash) {
        const sbSaveResult = await saveAdminSecurityToSupabase(json.passcodeHash).catch(
          () => 'failed' as const
        );
        if (sbSaveResult === 'failed' && getSupabaseConfig().configured) {
          setActionErr(
            'Admin passcode set on server, but saving to Supabase failed. Open Database Setup, run the latest SQL Setup Script, then click Sync Cloud Now.'
          );
        }
      }
      void adminFetch('/api/admin/cloud-sync/security', {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      }).catch(() => undefined);
      markAdminTabUnlocked(true);
      setConfigured(true);
      setPasscode('');
      setConfirmPasscode('');
      setLockNotice(null);
      adminTokenRef.current = json.adminToken;
      setAdminToken(json.adminToken);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to configure admin access.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const currentFb = auth.currentUser;
      if (!activeAdminFirebaseIdToken && currentFb && currentFb.emailVerified) {
        const tok = await currentFb.getIdToken().catch(() => null);
        if (tok) {
          activeAdminFirebaseIdToken = tok;
          activeAdminFirebaseUid = currentFb.uid;
        }
      }
      const submitLogin = () =>
        adminFetch('/api/admin/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ passcode }),
        });

      let res = await submitLogin();
      if (res.status === 403) {
        markAdminTabUnlocked(false);
        clearAllOnUnauthorized();
        onBackToTradeRef.current();
        return;
      }
      if (res.status === 400) {
        const sbSec = await loadAdminSecurityFromSupabase().catch(() => null);
        if (sbSec?.passcodeHash) {
          const syncRes = await adminFetch('/api/admin/cloud-sync/security', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'XMLHttpRequest',
            },
            body: JSON.stringify({ supabasePasscodeHash: sbSec.passcodeHash }),
          }).catch(() => null);
          if (syncRes && syncRes.ok) {
            res = await submitLogin();
          }
        }
      }
      const json = await readAdminJson<{
        error?: string;
        adminToken?: string;
        idleTimeoutMs?: number;
        passcodeHash?: string;
      }>(res, 'Invalid admin passcode.');
      if (!json.adminToken) {
        throw new Error(json.error ?? 'Invalid admin passcode.');
      }
      if (typeof json.idleTimeoutMs === 'number' && json.idleTimeoutMs > 0) {
        setIdleTimeoutMs(json.idleTimeoutMs);
      }
      if (json.passcodeHash) {
        await saveAdminSecurityToSupabase(json.passcodeHash).catch(() => 'failed');
      }
      markAdminTabUnlocked(true);
      setPasscode('');
      setLockNotice(null);
      adminTokenRef.current = json.adminToken;
      setAdminToken(json.adminToken);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Admin sign-in failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLockAdmin = useCallback(
    async (notice = 'Admin panel locked. Enter your passcode to unlock.') => {
      const currentToken = adminTokenRef.current;
      markAdminTabUnlocked(false);
      lockSessionPreservingData();
      setLockNotice(notice);
      try {
        const headers: Record<string, string> = {
          'X-Requested-With': 'XMLHttpRequest',
        };
        if (currentToken) {
          headers.Authorization = `Bearer ${currentToken}`;
        }
        await adminFetch('/api/admin/logout', {
          method: 'POST',
          headers,
          keepalive: true,
        });
      } catch {
        // Ignore network errors on lock
      }
    },
    [lockSessionPreservingData]
  );

  const handleExitToTrade = useCallback(async () => {
    await handleLockAdmin('Admin panel locked automatically when you exited.');
    onBackToTrade();
  }, [handleLockAdmin, onBackToTrade]);

  // Auto-lock on component unmount (browser Back/Forward or route switch away from /admin).
  useEffect(() => {
    return () => {
      if (adminTokenRef.current || isAdminTabMarkedUnlocked()) {
        fireAdminLogoutBeacon(adminTokenRef.current);
      }
    };
  }, []);

  // Auto-lock after inactivity inside the admin panel and keep active server sessions alive.
  useEffect(() => {
    if (!adminToken) return;
    let lastInteractionAt = Date.now();
    let lastResetAt = lastInteractionAt;
    let timer = window.setTimeout(() => {
      void handleLockAdmin('Admin session locked automatically due to inactivity.');
    }, idleTimeoutMs);

    const scheduleIdleTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void handleLockAdmin('Admin session locked automatically due to inactivity.');
      }, idleTimeoutMs);
    };

    const resetIdleTimer = () => {
      const now = Date.now();
      lastInteractionAt = now;
      if (now - lastResetAt < 1000) return;
      lastResetAt = now;
      scheduleIdleTimer();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const now = Date.now();
        if (now - lastInteractionAt < idleTimeoutMs) {
          lastInteractionAt = now;
          lastResetAt = now;
          scheduleIdleTimer();
        }
      }
    };

    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'mousemove',
      'wheel',
      'keydown',
      'scroll',
      'touchstart',
    ];
    for (const ev of events) {
      window.addEventListener(ev, resetIdleTimer, { passive: true });
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Keep server-side admin session alive while the panel is open and recently used.
    const keepaliveTimer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastInteractionAt >= idleTimeoutMs) return;
      const currentToken = adminTokenRef.current;
      if (!currentToken) return;
      void adminFetch('/api/admin/status', {
        headers: {
          Authorization: `Bearer ${currentToken}`,
          'X-Admin-Tab-Unlocked': '1',
          'X-Requested-With': 'XMLHttpRequest',
        },
      })
        .then(async (res) => {
          if (res.status === 403) {
            markAdminTabUnlocked(false);
            clearAllOnUnauthorized();
            onBackToTradeRef.current();
            return;
          }
          if (!res.ok) return;
          const json = (await res.json().catch(() => null)) as {
            authenticated?: boolean;
            idleTimeoutMs?: number;
            adminToken?: string;
          } | null;
          if (!json) return;
          if (typeof json.idleTimeoutMs === 'number' && json.idleTimeoutMs > 0) {
            setIdleTimeoutMs(json.idleTimeoutMs);
          }
          if (json.authenticated === false) {
            markAdminTabUnlocked(false);
            lockSessionPreservingData();
            setLockNotice('Admin session locked or expired. Enter your passcode again.');
          } else if (json.adminToken && json.adminToken !== adminTokenRef.current) {
            adminTokenRef.current = json.adminToken;
            setAdminToken(json.adminToken);
          }
        })
        .catch(() => undefined);
    }, 4 * 60 * 1000);

    return () => {
      window.clearTimeout(timer);
      window.clearInterval(keepaliveTimer);
      for (const ev of events) {
        window.removeEventListener(ev, resetIdleTimer);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [adminToken, clearAllOnUnauthorized, handleLockAdmin, idleTimeoutMs, lockSessionPreservingData]);

  const handleReviewDeposit = async (id: string, action: 'approve' | 'reject') => {
    if (!adminToken) return;
    setActionBusyId(id);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch(`/api/admin/deposits/${id}/${action}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({}),
      });
      const data = await readAdminJson<{
        error?: string;
        request?: CryptoDepositRequest;
        volumeStats?: PlatformVolumeStats;
        deposits?: CryptoDepositRequest[];
        traders?: AdminTraderSummary[];
        affiliates?: AdminAffiliateOverviewData;
        exportTrader?: AdminUserBackupInput | null;
        exportWalletRequest?: AdminWalletRequestBackupInput | null;
        emailNotification?: { deliveryMode?: string } | null;
        emailOutbox?: EmailOutboxEntry[];
        supabaseCreditOk?: boolean;
        supabaseWalletSyncOk?: boolean;
        supabaseBalance?: number;
        supabaseError?: string;
      }>(res, `Failed to ${action} deposit.`);
      if (data.volumeStats) setStats(data.volumeStats);
      if (data.deposits) setDeposits(data.deposits);
      if (data.traders) setTraders(data.traders);
      if (data.affiliates) applyAffiliateOverview(data.affiliates);
      if (Array.isArray(data.emailOutbox)) setEmailOutbox(data.emailOutbox);
      const canSyncSupabase = isCloudAdmin || cloudDbConnected || getSupabaseConfig().configured;
      let cloudCreditVerified = Boolean(data.supabaseCreditOk);
      let cloudWalletVerified = Boolean(data.supabaseWalletSyncOk);
      let cloudCreditErr: string | undefined;
      let cloudWalletErr: string | undefined;
      let confirmedNewBalance: number | undefined =
        typeof data.supabaseBalance === 'number' && Number.isFinite(data.supabaseBalance)
          ? data.supabaseBalance
          : undefined;
      if (canSyncSupabase) {
        const cloudTasks: Promise<unknown>[] = [];
        const walletBackup: AdminWalletRequestBackupInput | null =
          data.exportWalletRequest ??
          (data.request
            ? {
                id: data.request.id,
                requestKind: 'DEPOSIT',
                userId: data.request.userId,
                userName: data.request.userName,
                userEmail: data.request.userEmail,
                methodId: data.request.methodId,
                network: data.request.network,
                addressOrWallet: data.request.walletAddress,
                amount: data.request.amount,
                txHash: data.request.txHash,
                promoCode: data.request.promoCode,
                bonusPercent: data.request.bonusPercent,
                bonusAmount: data.request.bonusAmount,
                status: data.request.status,
                reviewNote: data.request.reviewNote,
                createdAt: data.request.createdAt,
                reviewedAt: data.request.reviewedAt,
              }
            : null);
        if (walletBackup && !data.supabaseWalletSyncOk) {
          cloudTasks.push(
            syncWalletRequestsToSupabase([walletBackup]).then((syncRes) => {
              if (syncRes.ok) cloudWalletVerified = true;
              else if (syncRes.error) cloudWalletErr = syncRes.error;
              return syncRes;
            })
          );
        }
        if (action === 'approve' && data.request && !data.supabaseCreditOk) {
          const totalCredited =
            Math.round((data.request.amount + (data.request.bonusAmount ?? 0)) * 100) / 100;
          const creditUid = data.exportTrader?.id || data.request.userId;
          const creditEmail = data.exportTrader?.email || data.request.userEmail;
          if (creditUid && creditUid !== 'guest') {
            cloudTasks.push(
              applyWalletDeltaToSupabaseUserDetailed({
                uid: creditUid,
                email: creditEmail,
                deltaUsd: totalCredited,
                displayName: data.exportTrader?.fullName || data.request.userName,
                country: data.exportTrader?.country || 'BD',
                idempotencyKey: `deposit_approve:${data.request.id}`,
              }).then((creditRes) => {
                if (creditRes.ok && typeof creditRes.newBalance === 'number' && Number.isFinite(creditRes.newBalance)) {
                  cloudCreditVerified = true;
                  confirmedNewBalance = Math.max(0, Math.round(creditRes.newBalance * 100) / 100);
                } else if (!creditRes.ok && creditRes.error) {
                  cloudCreditErr = creditRes.error;
                }
                return creditRes;
              })
            );
          }
        }
        if (data.exportTrader) {
          cloudTasks.push(
            syncAdminUsersToSupabase([data.exportTrader], { skipLiveBalanceOverwrite: true })
          );
          cloudTasks.push(
            syncAdminWalletReviewToUserAccountSupabase({
              userEmail: data.exportTrader.email,
              liveBalance: confirmedNewBalance ?? data.exportTrader.liveBalance,
              ledgerUpdatedAt: data.exportTrader.ledgerUpdatedAt ?? Date.now(),
              depositedMethodIds: data.exportTrader.depositedMethodIds,
              skipLiveBalanceOverwrite: true,
            })
          );
        }
        if (data.affiliates) {
          cloudTasks.push(syncAllAffiliatesToSupabase(data.affiliates.partners));
          cloudTasks.push(syncAllAffiliateAttributionsToSupabase(data.affiliates.attributions));
        }
        if (cloudTasks.length > 0) {
          await Promise.all(cloudTasks);
          setCloudLastSyncedAt(Date.now());
        }
        if (confirmedNewBalance !== undefined && data.request) {
          const targetEmailLower = (data.exportTrader?.email || data.request.userEmail || '').toLowerCase();
          const targetId = data.exportTrader?.id || data.request.userId;
          setTraders((prev) =>
            prev.map((t) =>
              t.id === targetId || (targetEmailLower && t.email.toLowerCase() === targetEmailLower)
                ? { ...t, liveBalance: confirmedNewBalance! }
                : t
            )
          );
        }
      }
      await onWalletUpdated();
      const errDetailSuffix = [cloudCreditErr || cloudWalletErr || data.supabaseError]
        .filter(Boolean)
        .join(' · ');
      if (action === 'approve') {
        const totalCredited = data.request
          ? Math.round((data.request.amount + (data.request.bonusAmount ?? 0)) * 100) / 100
          : 0;
        const amtText = data.request ? formatEmailDollarAmount(totalCredited) : '';
        if (canSyncSupabase && !cloudCreditVerified && data.request?.userId !== 'guest') {
          setActionErr(
            `Deposit ${amtText} marked approved locally, but Supabase balance update failed${errDetailSuffix ? ` (${errDetailSuffix})` : ''}. Check Supabase SQL/RLS permissions and retry.`
          );
        } else if (canSyncSupabase && !cloudWalletVerified) {
          setActionErr(
            `Deposit ${amtText} credited, but Supabase deposit history update failed${errDetailSuffix ? ` (${errDetailSuffix})` : ''}. Click Sync Cloud to keep history in sync.`
          );
        } else {
          const emailSuffix =
            data.emailNotification?.deliveryMode === 'SENT'
              ? `"${amtText} deposit complete" email sent to user Gmail.`
              : `"${amtText} deposit complete" email logged in Email & OTP Alerts.`;
          const balSuffix =
            confirmedNewBalance !== undefined
              ? ` New Live Balance: ${formatEmailDollarAmount(confirmedNewBalance)}.`
              : '';
          const filterSuffix =
            statusFilter === 'PENDING' ? ' Switch to "All Requests" to view approved history.' : '';
          setActionMsg(`Deposit approved & credited to Live Balance.${balSuffix} ${emailSuffix}${filterSuffix}`);
        }
      } else {
        if (canSyncSupabase && !cloudWalletVerified) {
          setActionErr(
            `Deposit rejected locally, but Supabase status sync failed${errDetailSuffix ? ` (${errDetailSuffix})` : ''}.`
          );
        } else {
          setActionMsg('Deposit request rejected.');
        }
      }
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Deposit action failed.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleReviewWithdrawal = async (id: string, action: 'approve' | 'reject') => {
    if (!adminToken) return;
    setActionBusyId(id);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch(`/api/admin/withdrawals/${id}/${action}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({}),
      });
      const data = await readAdminJson<{
        error?: string;
        request?: CryptoWithdrawalRequest;
        volumeStats?: PlatformVolumeStats;
        withdrawals?: CryptoWithdrawalRequest[];
        traders?: AdminTraderSummary[];
        exportTrader?: AdminUserBackupInput | null;
        exportWalletRequest?: AdminWalletRequestBackupInput | null;
        emailNotification?: { deliveryMode?: string } | null;
        emailOutbox?: EmailOutboxEntry[];
        supabaseWalletSyncOk?: boolean;
        supabaseRefundOk?: boolean;
        supabaseBalance?: number;
        supabaseError?: string;
      }>(res, `Failed to ${action} withdrawal.`);
      if (data.volumeStats) setStats(data.volumeStats);
      if (data.withdrawals) setWithdrawals(data.withdrawals);
      if (data.traders) setTraders(data.traders);
      if (Array.isArray(data.emailOutbox)) setEmailOutbox(data.emailOutbox);
      const canSyncSupabase = isCloudAdmin || cloudDbConnected || getSupabaseConfig().configured;
      let cloudWalletVerified = Boolean(data.supabaseWalletSyncOk);
      let cloudRefundVerified = Boolean(data.supabaseRefundOk);
      let cloudRefundErr: string | undefined;
      let cloudWalletErr: string | undefined;
      let confirmedNewBalance: number | undefined =
        typeof data.supabaseBalance === 'number' && Number.isFinite(data.supabaseBalance)
          ? data.supabaseBalance
          : undefined;
      if (canSyncSupabase) {
        const cloudTasks: Promise<unknown>[] = [];
        const walletBackup: AdminWalletRequestBackupInput | null =
          data.exportWalletRequest ??
          (data.request
            ? {
                id: data.request.id,
                requestKind: 'WITHDRAWAL',
                userId: data.request.userId,
                userName: data.request.userName,
                userEmail: data.request.userEmail,
                methodId: data.request.methodId,
                network: data.request.network,
                addressOrWallet: data.request.destinationAddress,
                amount: data.request.amount,
                status: data.request.status,
                reviewNote: data.request.reviewNote,
                createdAt: data.request.createdAt,
                reviewedAt: data.request.reviewedAt,
              }
            : null);
        if (walletBackup && !data.supabaseWalletSyncOk) {
          cloudTasks.push(
            syncWalletRequestsToSupabase([walletBackup]).then((syncRes) => {
              if (syncRes.ok) cloudWalletVerified = true;
              else if (syncRes.error) cloudWalletErr = syncRes.error;
              return syncRes;
            })
          );
        }
        if (action === 'reject' && data.request && !data.supabaseRefundOk) {
          const refundUid = data.exportTrader?.id || data.request.userId;
          const refundEmail = data.exportTrader?.email || data.request.userEmail;
          if (refundUid && refundUid !== 'guest') {
            cloudTasks.push(
              applyWalletDeltaToSupabaseUserDetailed({
                uid: refundUid,
                email: refundEmail,
                deltaUsd: data.request.amount,
                displayName: data.exportTrader?.fullName || data.request.userName,
                country: data.exportTrader?.country || 'BD',
                idempotencyKey: `withdraw_reject_refund:${data.request.id}`,
              }).then((refundRes) => {
                if (refundRes.ok && typeof refundRes.newBalance === 'number' && Number.isFinite(refundRes.newBalance)) {
                  cloudRefundVerified = true;
                  confirmedNewBalance = Math.max(0, Math.round(refundRes.newBalance * 100) / 100);
                } else if (!refundRes.ok && refundRes.error) {
                  cloudRefundErr = refundRes.error;
                }
                return refundRes;
              })
            );
          }
        }
        if (data.exportTrader && !data.supabaseRefundOk) {
          cloudTasks.push(
            syncAdminUsersToSupabase([data.exportTrader], { skipLiveBalanceOverwrite: true })
          );
          cloudTasks.push(
            syncAdminWalletReviewToUserAccountSupabase({
              userEmail: data.exportTrader.email,
              liveBalance: confirmedNewBalance ?? data.exportTrader.liveBalance,
              ledgerUpdatedAt: data.exportTrader.ledgerUpdatedAt ?? Date.now(),
              depositedMethodIds: data.exportTrader.depositedMethodIds,
              skipLiveBalanceOverwrite: true,
            })
          );
        }
        if (cloudTasks.length > 0) {
          await Promise.all(cloudTasks);
          setCloudLastSyncedAt(Date.now());
        }
        if (confirmedNewBalance !== undefined && data.request) {
          const targetEmailLower = (data.exportTrader?.email || data.request.userEmail || '').toLowerCase();
          const targetId = data.exportTrader?.id || data.request.userId;
          setTraders((prev) =>
            prev.map((t) =>
              t.id === targetId || (targetEmailLower && t.email.toLowerCase() === targetEmailLower)
                ? { ...t, liveBalance: confirmedNewBalance! }
                : t
            )
          );
        }
      }
      await onWalletUpdated();
      const errDetailSuffix = [cloudRefundErr || cloudWalletErr || data.supabaseError]
        .filter(Boolean)
        .join(' · ');
      if (action === 'approve') {
        if (canSyncSupabase && !cloudWalletVerified) {
          setActionErr(
            `Withdrawal approved locally, but Supabase status sync failed${errDetailSuffix ? ` (${errDetailSuffix})` : ''}.`
          );
        } else {
          const emailSuffix =
            data.emailNotification?.deliveryMode === 'SENT'
              ? '"Complete Withdraw" email sent to user Gmail.'
              : '"Complete Withdraw" email logged in Email & OTP Alerts.';
          setActionMsg(`Withdrawal approved for payout. ${emailSuffix}`);
        }
      } else {
        if (canSyncSupabase && !cloudRefundVerified && data.request?.userId !== 'guest') {
          setActionErr(
            `Withdrawal rejected locally, but Supabase refund failed${errDetailSuffix ? ` (${errDetailSuffix})` : ''}.`
          );
        } else {
          const balSuffix =
            confirmedNewBalance !== undefined
              ? ` New Live Balance: ${formatEmailDollarAmount(confirmedNewBalance)}.`
              : '';
          setActionMsg(`Withdrawal rejected and funds refunded to user Live Balance.${balSuffix}`);
        }
      }
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Withdrawal action failed.');
    } finally {
      setActionBusyId(null);
    }
  };

  const patchPaymentMethod = async (
    id: string,
    payload: Record<string, unknown>,
    successMessage: string,
    syncEditedMethodDraft = false
  ) => {
    if (!adminToken) return;
    setMethodBusyId(id);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch(`/api/admin/payment-methods/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(payload),
      });
      const data = await readAdminJson<{
        error?: string;
        cloudSynced?: boolean;
        paymentMethods?: PaymentMethodConfig[];
      }>(res, 'Failed to update payment method.');
      if (!data.paymentMethods) {
        throw new Error(data.error ?? 'Failed to update payment method.');
      }
      syncMethodDrafts(data.paymentMethods, syncEditedMethodDraft ? [id] : []);
      onPaymentMethodsUpdatedRef.current(data.paymentMethods);
      const sbConfigured = getSupabaseConfig().configured;
      const canSyncSupabase = sbConfigured && (isCloudAdmin || cloudDbConnected);
      let syncedToCloud = Boolean(data.cloudSynced);
      let sbSyncError: string | undefined;
      if (canSyncSupabase) {
        const idx = data.paymentMethods.findIndex((m) => m.id === id);
        if (idx >= 0) {
          const sbRes = await savePaymentMethodToSupabase(data.paymentMethods[idx], idx);
          if (sbRes.ok) {
            syncedToCloud = true;
          } else {
            sbSyncError = sbRes.error;
          }
        }
      }
      if (syncedToCloud) {
        await markServerCloudSynced(adminToken, { payment: true });
        setCloudLastSyncedAt(Date.now());
      }
      await onWalletUpdated();
      setActionMsg(
        syncedToCloud
          ? `${successMessage} (Saved & synced to Supabase)`
          : sbConfigured && sbSyncError
            ? `${successMessage} (Saved locally; Supabase sync notice: ${sbSyncError})`
            : `${successMessage} (Saved permanently on server)`
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to update payment method.');
    } finally {
      setMethodBusyId(null);
    }
  };

  const handleSaveMethodDetails = async (method: PaymentMethodConfig) => {
    const draft = methodDrafts[method.id];
    if (!draft) return;
    await patchPaymentMethod(
      method.id,
      {
        label: draft.label,
        networkName: draft.networkName,
        address: draft.address,
        minAmount: Number(draft.minAmount),
      },
      `${draft.label} details and deposit address saved permanently.`,
      true
    );
  };

  const isMethodDraftDirty = (method: PaymentMethodConfig): boolean => {
    const draft = methodDrafts[method.id];
    if (!draft) return false;
    return (
      draft.label.trim() !== method.label ||
      draft.networkName.trim() !== method.networkName ||
      draft.address.trim() !== method.address ||
      Number(draft.minAmount) !== method.minAmount
    );
  };

  const handleSaveAllDirtyMethods = async () => {
    if (!adminToken) return;
    const dirty = paymentMethods.filter((m) => isMethodDraftDirty(m));
    if (dirty.length === 0) return;
    setMethodBusyId('ALL');
    setActionMsg(null);
    setActionErr(null);
    try {
      let latestMethods = paymentMethods;
      const savedIds: string[] = [];
      let serverCloudSynced = false;
      for (const method of dirty) {
        const draft = methodDrafts[method.id];
        if (!draft) continue;
        const res = await adminFetch(`/api/admin/payment-methods/${method.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            label: draft.label,
            networkName: draft.networkName,
            address: draft.address,
            minAmount: Number(draft.minAmount),
          }),
        });
        const data = await readAdminJson<{
          error?: string;
          cloudSynced?: boolean;
          paymentMethods?: PaymentMethodConfig[];
        }>(res, `Failed to save ${method.label}.`);
        if (!data.paymentMethods) {
          throw new Error(data.error ?? `Failed to save ${method.label}.`);
        }
        latestMethods = data.paymentMethods;
        if (data.cloudSynced) serverCloudSynced = true;
        savedIds.push(method.id);
      }
      syncMethodDrafts(latestMethods, savedIds);
      onPaymentMethodsUpdatedRef.current(latestMethods);
      const sbConfigured = getSupabaseConfig().configured;
      const canSyncSupabase = sbConfigured && (isCloudAdmin || cloudDbConnected);
      let syncedToCloud = serverCloudSynced;
      let sbSyncError: string | undefined;
      if (canSyncSupabase) {
        const sbRes = await syncAllPaymentMethodsToSupabase(latestMethods);
        if (sbRes.ok) {
          syncedToCloud = true;
        } else {
          sbSyncError = sbRes.error;
        }
      }
      if (syncedToCloud) {
        await markServerCloudSynced(adminToken, { payment: true });
        setCloudLastSyncedAt(Date.now());
      }
      await onWalletUpdated();
      setActionMsg(
        syncedToCloud
          ? `Saved & synced updated deposit addresses for ${savedIds.length} payment method(s) to Supabase.`
          : sbConfigured && sbSyncError
            ? `Saved ${savedIds.length} method(s) locally (Supabase sync notice: ${sbSyncError}).`
            : `Saved updated deposit addresses for ${savedIds.length} payment method(s) permanently.`
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to save all modified methods.');
    } finally {
      setMethodBusyId(null);
    }
  };

  const handleUploadMethodScanner = async (method: PaymentMethodConfig, file: File) => {
    try {
      const dataUrl = await readQrImageAsDataUrl(file);
      setFailedScannerIds((prev) => ({ ...prev, [method.id]: false }));
      await patchPaymentMethod(
        method.id,
        { scannerDataUrl: dataUrl },
        `Exact QR scanner uploaded and locked for ${method.label}.`
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Could not read scanner image.');
    }
  };

  const handleCreatePaymentMethod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setCreatingMethod(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch('/api/admin/payment-methods', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          label: newLabel,
          networkName: newNetworkName || 'Custom Payment Channel',
          address: newAddress,
          minAmount: Number(newMinAmount) || 10,
          category: newCategory,
          popular: newPopular,
          enabled: true,
          allowDeposit: newAllowDeposit,
          allowWithdraw: newAllowWithdraw,
          scannerDataUrl: newScannerDataUrl ?? undefined,
        }),
      });
      const data = await readAdminJson<{
        error?: string;
        cloudSynced?: boolean;
        method?: PaymentMethodConfig;
        paymentMethods?: PaymentMethodConfig[];
      }>(res, 'Failed to add payment method.');
      if (!data.paymentMethods) {
        throw new Error(data.error ?? 'Failed to add payment method.');
      }
      syncMethodDrafts(data.paymentMethods, data.method ? [data.method.id] : []);
      onPaymentMethodsUpdatedRef.current(data.paymentMethods);
      const sbConfigured = getSupabaseConfig().configured;
      const canSyncSupabase = sbConfigured && (isCloudAdmin || cloudDbConnected);
      let syncedToCloud = Boolean(data.cloudSynced);
      let sbSyncError: string | undefined;
      if (canSyncSupabase && data.method) {
        const sbRes = await savePaymentMethodToSupabase(
          data.method,
          data.paymentMethods.length - 1
        );
        if (sbRes.ok) {
          syncedToCloud = true;
        } else {
          sbSyncError = sbRes.error;
        }
      }
      if (syncedToCloud) {
        await markServerCloudSynced(adminToken, { payment: true });
        setCloudLastSyncedAt(Date.now());
      }
      await onWalletUpdated();
      setNewLabel('');
      setNewNetworkName('');
      setNewAddress('');
      setNewMinAmount('10');
      setNewCategory('CRYPTO');
      setNewPopular(false);
      setNewAllowDeposit(true);
      setNewAllowWithdraw(true);
      setNewScannerDataUrl(null);
      setMethodCategoryFilter('ALL');
      setMethodSearch('');
      setActionMsg(
        syncedToCloud
          ? `Added & synced new payment method "${data.method?.label ?? 'Custom'}" to Supabase.`
          : sbConfigured && sbSyncError
            ? `Added "${data.method?.label ?? 'Custom'}" locally (Supabase sync notice: ${sbSyncError}).`
            : `Added new payment method "${data.method?.label ?? 'Custom'}" permanently.`
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to create payment method.');
    } finally {
      setCreatingMethod(false);
    }
  };

  const handleDeletePaymentMethod = async (method: PaymentMethodConfig) => {
    if (!adminToken) return;
    setMethodBusyId(method.id);
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await adminFetch(`/api/admin/payment-methods/${method.id}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      const data = await readAdminJson<{
        error?: string;
        cloudSynced?: boolean;
        paymentMethods?: PaymentMethodConfig[];
      }>(res, 'Failed to delete payment method.');
      if (!data.paymentMethods) {
        throw new Error(data.error ?? 'Failed to delete payment method.');
      }
      syncMethodDrafts(data.paymentMethods);
      onPaymentMethodsUpdatedRef.current(data.paymentMethods);
      const sbConfigured = getSupabaseConfig().configured;
      const canSyncSupabase = sbConfigured && (isCloudAdmin || cloudDbConnected);
      let syncedToCloud = Boolean(data.cloudSynced);
      if (canSyncSupabase && method.kind === 'CUSTOM') {
        const sbRes = await deletePaymentMethodFromSupabase(method.id);
        if (sbRes.ok) {
          syncedToCloud = true;
        }
      }
      if (syncedToCloud) {
        await markServerCloudSynced(adminToken, { payment: true });
        setCloudLastSyncedAt(Date.now());
      }
      await onWalletUpdated();
      setActionMsg(`Removed payment method "${method.label}".`);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Could not delete payment method.');
    } finally {
      setMethodBusyId(null);
    }
  };

  const handleApplyBulkPayout = () => {
    const val = Math.max(10, Math.min(99, Math.round(Number(bulkPayout) || 88)));
    const strVal = String(val);
    setBulkPayout(strVal);
    setPayoutDraft(
      Object.fromEntries(ASSETS.map((a) => [a.symbol, strVal])) as Record<AssetSymbol, string>
    );
  };

  const handleSavePayouts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setSavingPayouts(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const payload = Object.fromEntries(
        ASSETS.map((a) => [a.symbol, Number(payoutDraft[a.symbol])])
      ) as Record<AssetSymbol, number>;
      const res = await adminFetch('/api/admin/payouts', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ payouts: payload }),
      });
      const data = await readAdminJson<{
        error?: string;
        payouts?: AssetPayoutMap;
        settingsUpdatedAt?: number;
      }>(
        res,
        'Failed to update payouts.'
      );
      if (!data.payouts) {
        throw new Error(data.error ?? 'Failed to update payouts.');
      }
      const incomingTs =
        typeof data.settingsUpdatedAt === 'number' && Number.isFinite(data.settingsUpdatedAt)
          ? data.settingsUpdatedAt
          : 0;
      if (incomingTs > latestSettingsUpdatedAtRef.current) {
        latestSettingsUpdatedAtRef.current = incomingTs;
      }
      syncPayoutInputs(data.payouts);
      onPayoutsUpdatedRef.current(data.payouts, data.settingsUpdatedAt);
      if (getSupabaseConfig().configured || isCloudAdmin) {
        const persistedTs = await savePlatformSettingsToSupabase(
          data.payouts,
          otcControls,
          data.settingsUpdatedAt,
          { force: true }
        );
        if (persistedTs && persistedTs > latestSettingsUpdatedAtRef.current) {
          latestSettingsUpdatedAtRef.current = persistedTs;
          onPayoutsUpdatedRef.current(data.payouts, persistedTs);
        }
        await markServerCloudSynced(adminToken, { settings: true }).catch(() => undefined);
        setCloudLastSyncedAt(Date.now());
      }
      await onWalletUpdated();
      setActionMsg(
        getSupabaseConfig().configured || isCloudAdmin
          ? 'All market payout percentages updated & synced to Supabase.'
          : 'All market payout percentages updated locally (connect Supabase DB to push across browsers).'
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Could not update asset payouts.');
    } finally {
      setSavingPayouts(false);
    }
  };

  const handleAddLeaderboardRow = () => {
    setActionMsg(null);
    setActionErr(null);
    setLbDraft((prev) => {
      if (prev.customEntries.length >= MAX_ADMIN_LEADERBOARD_ENTRIES) {
        return prev;
      }
      const nextIndex = prev.customEntries.length + 1;
      const newRow: AdminLeaderboardCustomEntry = {
        id: `lb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        traderName: `Top Trader #${nextIndex}`,
        country: 'BD',
        netProfit: Math.max(500, 21000 - nextIndex * 900),
      };
      return {
        ...prev,
        customEntries: [...prev.customEntries, newRow],
      };
    });
    setLbDirty(true);
  };

  const handleFillSampleTop20 = () => {
    setActionMsg(null);
    setActionErr(null);
    setLbDraft((prev) => ({
      ...prev,
      enabled: true,
      customEntries: getSampleTop20LeaderboardEntries(),
    }));
    setLbDirty(true);
  };

  const handleSortLeaderboardDraft = () => {
    setLbDraft((prev) => ({
      ...prev,
      customEntries: [...prev.customEntries].sort((a, b) => b.netProfit - a.netProfit),
    }));
    setLbDirty(true);
  };

  const handleClearLeaderboardDraft = () => {
    setLbDraft((prev) => ({
      ...prev,
      customEntries: [],
    }));
    setLbDirty(true);
  };

  const handleUpdateLeaderboardRow = (
    rowId: string,
    patch: Partial<Pick<AdminLeaderboardCustomEntry, 'traderName' | 'country' | 'netProfit'>>
  ) => {
    setLbDraft((prev) => ({
      ...prev,
      customEntries: prev.customEntries.map((row) =>
        row.id === rowId ? { ...row, ...patch } : row
      ),
    }));
    setLbDirty(true);
  };

  const handleRemoveLeaderboardRow = (rowId: string) => {
    setLbDraft((prev) => ({
      ...prev,
      customEntries: prev.customEntries.filter((row) => row.id !== rowId),
    }));
    setLbDirty(true);
  };

  const handleSaveLeaderboard = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!adminToken || savingLeaderboard) return;
    setActionMsg(null);
    setActionErr(null);

    if (lbDraft.customEntries.length > MAX_ADMIN_LEADERBOARD_ENTRIES) {
      setActionErr(`Maximum ${MAX_ADMIN_LEADERBOARD_ENTRIES} custom leaderboard traders allowed.`);
      return;
    }
    for (let i = 0; i < lbDraft.customEntries.length; i += 1) {
      const row = lbDraft.customEntries[i];
      const trimmedName = row.traderName.trim();
      if (trimmedName.length < 2 || trimmedName.length > 40) {
        setActionErr(`Row #${i + 1}: Trader name must be between 2 and 40 characters.`);
        return;
      }
      if (!Number.isFinite(row.netProfit) || row.netProfit < 0 || row.netProfit > 9_999_999.99) {
        setActionErr(`Row #${i + 1}: Profit balance must be between $0 and $9,999,999.99.`);
        return;
      }
    }

    setSavingLeaderboard(true);
    otcMutationSeqRef.current += 1;
    try {
      const res = await adminFetch('/api/admin/leaderboard', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          enabled: lbDraft.enabled,
          mergeWithAutomatic: lbDraft.mergeWithAutomatic,
          maxDisplayCount: Math.min(
            MAX_LEADERBOARD_DISPLAY_LIMIT,
            Math.max(
              1,
              Math.floor(
                Number(lbDraft.maxDisplayCount) || DEFAULT_LEADERBOARD_DISPLAY_LIMIT
              )
            )
          ),
          customEntries: lbDraft.customEntries.map((row) => ({
            id: row.id,
            traderName: row.traderName.trim(),
            country: row.country,
            netProfit: Number(row.netProfit) || 0,
            ...(row.tradesCount ? { tradesCount: row.tradesCount } : {}),
            ...(row.winRate !== undefined ? { winRate: row.winRate } : {}),
          })),
        }),
      });
      if (res.status === 401) {
        markAdminTabUnlocked(false);
        lockSessionPreservingData();
        setLockNotice('Admin session locked or expired. Enter your passcode again.');
        return;
      }
      const data = await readAdminJson<{
        error?: string;
        leaderboardSettings?: AdminLeaderboardSettings;
        settingsUpdatedAt?: number;
      }>(res, 'Failed to save leaderboard settings.');
      if (!data.leaderboardSettings) {
        throw new Error(data.error ?? 'Failed to save leaderboard settings.');
      }

      const savedSettings = normalizeAdminLeaderboardSettings(data.leaderboardSettings);
      let effectiveTs =
        typeof data.settingsUpdatedAt === 'number' && Number.isFinite(data.settingsUpdatedAt)
          ? data.settingsUpdatedAt
          : Date.now();
      if (effectiveTs > latestSettingsUpdatedAtRef.current) {
        latestSettingsUpdatedAtRef.current = effectiveTs;
      }

      if (getSupabaseConfig().configured || isCloudAdmin) {
        const persistedTs = await saveLeaderboardSettingsToSupabase(
          savedSettings,
          effectiveTs,
          { force: true }
        );
        if (persistedTs && persistedTs > effectiveTs) {
          effectiveTs = persistedTs;
        }
        if (effectiveTs > latestSettingsUpdatedAtRef.current) {
          latestSettingsUpdatedAtRef.current = effectiveTs;
        }
        await markServerCloudSynced(adminToken, { settings: true }).catch(() => undefined);
        setCloudLastSyncedAt(Date.now());
      }

      setLeaderboardSettings(savedSettings);
      setLbDraft(savedSettings);
      setLbDirty(false);
      onLeaderboardSettingsUpdatedRef.current?.(savedSettings, effectiveTs);
      await onWalletUpdated();
      setActionMsg(
        `Leaderboard saved (${savedSettings.customEntries.length}/20 custom traders, Custom Top 20 ${
          savedSettings.enabled ? 'ON' : 'OFF'
        }, Automatic Live System ${savedSettings.mergeWithAutomatic ? 'ON' : 'OFF'}).`
      );
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to save leaderboard settings.');
    } finally {
      setSavingLeaderboard(false);
    }
  };

  if (!adminToken) {
    return (
      <div className="min-h-screen bg-[#0b0e11] text-[#f1f5f9] flex flex-col">
        <header className="h-14 bg-[#151a21] border-b border-white/[0.08] px-4 sm:px-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Logo />
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 border-l border-white/[0.1] pl-3">
              Admin Panel
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleExitToTrade()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Terminal</span>
          </button>
        </header>

        <div className="flex-1 flex items-center justify-center p-4">
          <div
            data-testid="admin-auth-card"
            className="w-full max-w-md bg-[#151a21] border border-white/[0.08] rounded-2xl p-6 sm:p-8 flex flex-col gap-5"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#00c853]/15 border border-[#00c853]/35 flex items-center justify-center text-[#00c853]">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h1
                  className="text-xl font-bold text-white"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {statusLoading
                    ? 'Checking Admin Access...'
                    : statusError
                      ? 'Admin Access Verification'
                      : configured
                        ? 'Owner Admin Sign In'
                        : 'Claim Owner Admin Access'}
                </h1>
                <p className="text-xs text-slate-400 mt-0.5">
                  {statusError
                    ? 'Retry status verification before entering or updating your admin passcode.'
                    : configured
                      ? 'Enter your platform admin passcode to unlock. Panel auto-locks on exit.'
                      : 'Set an initial owner passcode (min 8 characters) to lock and protect /admin.'}
                </p>
              </div>
            </div>

            <div
              data-testid="admin-lock-cloud-status"
              className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
                cloudDbConnected
                  ? 'bg-[#00c853]/10 border-[#00c853]/30 text-[#00c853]'
                  : 'bg-amber-500/10 border-amber-400/35 text-amber-200'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {cloudDbConnected ? (
                  <Database className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <CloudOff className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="font-semibold truncate">
                  {cloudDbConnected
                    ? 'Supabase Database Connected'
                    : currentSupabaseCfg.configured
                      ? 'Verifying Supabase Connection...'
                      : 'Supabase Setup Needed (Configure Inside)'}
                </span>
              </div>
              <span className="text-[10px] font-mono text-slate-400 truncate max-w-[140px]">
                {supabaseHostLabel}
              </span>
            </div>

            {lockNotice && !authError && (
              <div
                data-testid="admin-lock-notice"
                className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2"
              >
                {lockNotice}
              </div>
            )}

            {!statusLoading && statusError && (
              <div className="flex flex-col gap-3">
                <div
                  role="alert"
                  className="text-xs text-[#ff6b81] bg-[#ff1744]/10 border border-[#ff1744]/30 rounded-lg px-3 py-2"
                >
                  {statusError}
                </div>
                <button
                  type="button"
                  onClick={() => void checkAdminStatus()}
                  className="h-10 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry Status Check</span>
                </button>
              </div>
            )}

            {!statusLoading && !statusError && !configured && (
              <form onSubmit={(e) => void handleBootstrap(e)} className="flex flex-col gap-4">
                <div>
                  <label
                    htmlFor="admin-setup-passcode"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Create Admin Passcode
                  </label>
                  <input
                    id="admin-setup-passcode"
                    type="password"
                    required
                    minLength={8}
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full h-11 bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-xl px-3.5 text-sm text-white focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="admin-setup-confirm"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Confirm Admin Passcode
                  </label>
                  <input
                    id="admin-setup-confirm"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPasscode}
                    onChange={(e) => setConfirmPasscode(e.target.value)}
                    placeholder="Re-enter passcode"
                    className="w-full h-11 bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-xl px-3.5 text-sm text-white focus:outline-none"
                  />
                </div>

                {authError && (
                  <div
                    role="alert"
                    className="text-xs text-[#ff6b81] bg-[#ff1744]/10 border border-[#ff1744]/30 rounded-lg px-3 py-2"
                  >
                    {authError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={authSubmitting}
                  data-testid="admin-bootstrap-btn"
                  className="h-11 rounded-xl bg-[#00c853] hover:bg-[#00db5b] disabled:opacity-50 text-[#04140a] font-bold text-sm cursor-pointer"
                >
                  {authSubmitting ? 'Securing Admin...' : 'Set Passcode & Open Admin Panel'}
                </button>

                <button
                  type="button"
                  data-testid="admin-restore-cloud-passcode-btn"
                  disabled={restoringCloudPasscode}
                  onClick={() => void handleRestoreCloudPasscode()}
                  className="h-10 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-xs font-semibold text-slate-300 hover:text-white flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Cloud className={`w-3.5 h-3.5 text-[#00c853] ${restoringCloudPasscode ? 'animate-pulse' : ''}`} />
                  <span>
                    {restoringCloudPasscode ? 'Checking Cloud...' : 'Restore Saved Passcode from Cloud'}
                  </span>
                </button>
              </form>
            )}

            {!statusLoading && !statusError && configured && (
              <form onSubmit={(e) => void handleLogin(e)} className="flex flex-col gap-4">
                <div>
                  <label
                    htmlFor="admin-login-passcode"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Admin Passcode
                  </label>
                  <input
                    id="admin-login-passcode"
                    type="password"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter admin passcode"
                    className="w-full h-11 bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-xl px-3.5 text-sm text-white focus:outline-none"
                  />
                </div>

                {authError && (
                  <div
                    role="alert"
                    className="text-xs text-[#ff6b81] bg-[#ff1744]/10 border border-[#ff1744]/30 rounded-lg px-3 py-2"
                  >
                    {authError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={authSubmitting}
                  data-testid="admin-login-btn"
                  className="h-11 rounded-xl bg-[#00c853] hover:bg-[#00db5b] disabled:opacity-50 text-[#04140a] font-bold text-sm cursor-pointer"
                >
                  {authSubmitting ? 'Verifying...' : 'Unlock Admin Dashboard'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  const visibleDeposits =
    statusFilter === 'PENDING' ? deposits.filter((d) => d.status === 'PENDING') : deposits;
  const visibleWithdrawals =
    statusFilter === 'PENDING' ? withdrawals.filter((w) => w.status === 'PENDING') : withdrawals;

  return (
    <div
      data-testid="admin-dashboard"
      className="min-h-screen bg-[#0b0e11] text-[#f1f5f9] flex flex-col"
    >
      {/* Top Bar */}
      <header className="min-h-14 py-2 sm:py-0 sm:h-14 shrink-0 bg-[#151a21] border-b border-white/[0.08] px-3 sm:px-6 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <Logo />
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-[#00c853] border-l border-white/[0.1] pl-3">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Admin Control Center</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
          {cloudDbConnected ? (
            <span
              data-testid="admin-header-cloud-db-badge"
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg bg-[#00c853]/15 border border-[#00c853]/35 text-xs font-semibold text-[#00c853]"
              title={`Supabase Connected (${supabaseHostLabel})`}
            >
              <Database className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Supabase Connected</span>
              <span className="lg:hidden">Supabase</span>
            </span>
          ) : (
            <span
              data-testid="admin-header-cloud-db-badge"
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-400/35 text-xs font-semibold text-amber-200"
              title="Connect your Supabase Project URL & Anon Key"
            >
              <CloudOff className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Supabase Disconnected</span>
              <span className="lg:hidden">No DB</span>
            </span>
          )}

          <button
            type="button"
            data-testid="admin-database-setup-btn"
            onClick={openDbSetupModal}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0284c7]/20 hover:bg-[#0284c7]/35 border border-[#38bdf8]/40 text-xs font-semibold text-[#7dd3fc] cursor-pointer"
            title="Configure Supabase URL, Anon Key & SQL Setup Script"
          >
            <Database className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Database Setup</span>
            <span className="sm:hidden">DB Setup</span>
          </button>

          {isCloudAdmin || cloudDbConnected ? (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                data-testid="admin-cloud-sync-btn"
                disabled={cloudSyncBusy}
                onClick={() => void runBidirectionalCloudSync(adminToken, false)}
                className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg bg-[#00c853]/15 hover:bg-[#00c853]/25 border border-[#00c853]/35 text-xs font-semibold text-[#00c853] cursor-pointer"
                title={`Synced as ${cloudUser?.email ?? BOOTSTRAPPED_ADMIN_EMAIL}`}
              >
                <Cloud className={`w-3.5 h-3.5 ${cloudSyncBusy ? 'animate-pulse' : ''}`} />
                <span className="hidden sm:inline">
                  {cloudSyncBusy ? 'Syncing...' : 'Cloud Synced'}
                </span>
              </button>
              {cloudUser && (
                <button
                  type="button"
                  onClick={() => void handleDisconnectGoogleCloudSync()}
                  title="Disconnect Google Admin Auth"
                  className="p-1.5 rounded-lg bg-[#0b0e11] hover:bg-white/[0.06] border border-white/[0.09] text-slate-400 hover:text-white cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              data-testid="admin-cloud-sync-btn"
              onClick={() => void handleConnectGoogleCloudSync()}
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-xs font-semibold text-slate-200 cursor-pointer"
            >
              <Cloud className="w-3.5 h-3.5 text-[#00c853]" />
              <span className="hidden sm:inline">Sync Backup Account</span>
              <span className="sm:hidden">Sync</span>
            </button>
          )}

          <span
            data-testid="admin-autolock-badge"
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#00c853]/10 border border-[#00c853]/25 text-[11px] font-medium text-[#00c853]"
          >
            <ShieldCheck className="w-3 h-3" />
            <span>Auto-locks on exit</span>
          </span>

          <button
            type="button"
            onClick={() => void loadOverview(adminToken, { fresh: true })}
            disabled={loadingData}
            aria-label="Refresh admin overview"
            className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg bg-[#0b0e11] hover:bg-white/[0.06] border border-white/[0.09] text-xs font-medium text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExitToTrade()}
            data-testid="admin-back-to-trade"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#0b0e11] hover:bg-white/[0.06] border border-white/[0.09] text-xs font-medium text-slate-200 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Trading Terminal</span>
            <span className="sm:hidden">Trade</span>
          </button>

          <button
            type="button"
            onClick={() => void handleLockAdmin()}
            data-testid="admin-lock-btn"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Lock</span>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto flex flex-col gap-6">
          {/* KPI Stats Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Total Platform Volume</span>
                <Activity className="w-4 h-4 text-[#00c853]" />
              </div>
              <div
                data-testid="admin-total-volume"
                className="text-2xl font-bold font-mono tabular-nums text-white mt-2"
              >
                {formatCurrency(stats?.totalPlatformVolume ?? 0)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                Live: {formatCurrency(stats?.liveTradingVolume ?? 0)} ·{' '}
                {stats?.totalTradesCount ?? 0} trades
              </div>
            </div>

            <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Pending Deposits</span>
                <ArrowDownToLine className="w-4 h-4 text-amber-400" />
              </div>
              <div
                data-testid="admin-pending-deposits-count"
                className="text-2xl font-bold font-mono tabular-nums text-white mt-2"
              >
                {stats?.pendingDepositsCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                Awaiting approval: {formatCurrency(stats?.pendingDepositsAmount ?? 0)}
              </div>
            </div>

            <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Pending Withdrawals</span>
                <ArrowUpFromLine className="w-4 h-4 text-[#38bdf8]" />
              </div>
              <div
                data-testid="admin-pending-withdrawals-count"
                className="text-2xl font-bold font-mono tabular-nums text-white mt-2"
              >
                {stats?.pendingWithdrawalsCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                Requested: {formatCurrency(stats?.pendingWithdrawalsAmount ?? 0)}
              </div>
            </div>

            <button
              type="button"
              data-testid="admin-registered-traders-card"
              onClick={() => setActiveTab('traders')}
              className={`bg-[#151a21] border rounded-2xl p-4 sm:p-5 text-left transition-colors cursor-pointer ${
                activeTab === 'traders'
                  ? 'border-[#00c853]/65 ring-1 ring-[#00c853]/35'
                  : 'border-white/[0.08] hover:border-[#00c853]/45'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Registered Traders</span>
                <Users className="w-4 h-4 text-[#00c853]" />
              </div>
              <div
                data-testid="admin-registered-traders-count"
                className="text-2xl font-bold font-mono tabular-nums text-white mt-2"
              >
                {traders.length > 0 ? traders.length : (stats?.registeredUsersCount ?? 0)}
              </div>
              <div className="text-[11px] text-[#00c853] mt-1 font-medium">
                Click to view all trader accounts →
              </div>
            </button>
          </div>

          <div
            data-testid="cloud-sync-banner"
            className={`${
              cloudDbConnected
                ? 'bg-[#00c853]/10 border-[#00c853]/30'
                : 'bg-amber-500/10 border-amber-400/35'
            } border rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3`}
          >
            <div className="flex items-center gap-2.5 text-xs text-slate-200">
              <Database
                className={`w-4 h-4 shrink-0 ${
                  cloudDbConnected ? 'text-[#00c853]' : 'text-amber-300'
                }`}
              />
              <span>
                <span className="font-semibold text-white">
                  {cloudDbConnected
                    ? 'Supabase Database Connected'
                    : currentSupabaseCfg.configured
                      ? 'Supabase Schema Check Required'
                      : 'Supabase Not Connected Yet'}
                </span>{' '}
                ({supabaseHostLabel}
                {cloudUser?.email ? ` · ${cloudUser.email}` : ''})
                {effectiveSupabaseStatus?.configured
                  ? ` · ${
                      ALL_SUPABASE_TABLES.length - effectiveSupabaseStatus.missingTables.length
                    }/${ALL_SUPABASE_TABLES.length} tables${
                      effectiveSupabaseStatus.rpcSettleReady ? ' · Atomic RPC ready' : ' · RPC needed'
                    }`
                  : ' · Click Database Setup to connect & copy SQL'}
                {cloudLastSyncedAt
                  ? ` · Synced ${new Date(cloudLastSyncedAt).toLocaleTimeString()}`
                  : ''}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="cloud-sync-banner-setup-btn"
                onClick={openDbSetupModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0284c7]/20 hover:bg-[#0284c7]/35 border border-[#38bdf8]/40 text-xs font-semibold text-[#7dd3fc] cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                <span>Database Setup</span>
              </button>
              {isCloudAdmin || cloudDbConnected ? (
                <button
                  type="button"
                  disabled={cloudSyncBusy}
                  data-testid="cloud-sync-banner-btn"
                  onClick={() => void runBidirectionalCloudSync(adminToken, false)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#00c853]/20 hover:bg-[#00c853]/30 border border-[#00c853]/40 text-xs font-semibold text-[#00c853] cursor-pointer"
                >
                  {cloudSyncBusy ? 'Syncing...' : 'Sync Cloud Now'}
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="cloud-sync-banner-btn"
                  onClick={() => void handleConnectGoogleCloudSync()}
                  className="px-3.5 py-1.5 rounded-lg bg-[#00c853]/20 hover:bg-[#00c853]/30 border border-[#00c853]/40 text-xs font-semibold text-[#00c853] cursor-pointer"
                >
                  Enable Google Admin Auth
                </button>
              )}
            </div>
          </div>

          {actionMsg && (
            <div
              role="status"
              data-testid="admin-action-status"
              className="flex items-center gap-2 text-xs text-[#00c853] bg-[#00c853]/10 border border-[#00c853]/30 rounded-xl px-4 py-3"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{actionMsg}</span>
            </div>
          )}

          {actionErr && (
            <div
              role="alert"
              className="text-xs text-[#ff6b81] bg-[#ff1744]/10 border border-[#ff1744]/30 rounded-xl px-4 py-3"
            >
              {actionErr}
            </div>
          )}

          {unauthorizedDomainInfo && !isCloudAdmin && (
            <div
              data-testid="firebase-domain-fix-card"
              className="bg-[#151a21] border border-amber-400/35 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-amber-200">
                    Authorize This Netlify Domain in Firebase (One-Time Setup)
                  </div>
                  <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                    Google Sign-In popups are blocked on new hosting domains until added to Firebase Console. Add the domain below once, then both Connect Google Cloud Sync and user Google Sign-In will work immediately.
                  </p>
                </div>
                <a
                  href={unauthorizedDomainInfo.authorizedDomainsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="open-firebase-domains-link"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#0b0e11] text-xs font-bold shrink-0"
                >
                  <span>Open Firebase Authorized Domains</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    Domain to Add:
                  </span>
                  <code
                    data-testid="firebase-unauthorized-host"
                    className="text-xs font-mono text-white font-semibold truncate"
                  >
                    {unauthorizedDomainInfo.host}
                  </code>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="copy-firebase-domain-btn"
                    onClick={() => void handleCopyUnauthorizedHost()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-semibold text-white cursor-pointer"
                  >
                    {copiedDomainHost ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#00c853]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Domain</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="retry-cloud-sync-btn"
                    onClick={() => void handleConnectGoogleCloudSync()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00c853]/15 hover:bg-[#00c853]/25 border border-[#00c853]/40 text-xs font-semibold text-[#00c853] cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Connect</span>
                  </button>
                </div>
              </div>

              <ol className="text-xs text-slate-300 list-decimal list-inside space-y-1">
                <li>Click <strong>Open Firebase Authorized Domains</strong> above (Authentication → Settings → Authorized domains).</li>
                <li>Click <strong>Add domain</strong>, paste <code className="text-white font-mono">{unauthorizedDomainInfo.host}</code>, and save.</li>
                <li>Return here and click <strong>Retry Connect</strong>.</li>
              </ol>
            </div>
          )}

          {/* Navigation Tabs & Filter */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Admin sections"
              className="flex flex-wrap items-center gap-1 p-1 bg-[#151a21] border border-white/[0.08] rounded-xl"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'deposits'}
                data-testid="admin-tab-deposits"
                onClick={() => {
                  setActiveTab('deposits');
                  if (adminToken) void loadOverview(adminToken, { fresh: true });
                }}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  activeTab === 'deposits'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                <span>Deposits ({deposits.filter((d) => d.status === 'PENDING').length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'withdrawals'}
                data-testid="admin-tab-withdrawals"
                onClick={() => {
                  setActiveTab('withdrawals');
                  if (adminToken) void loadOverview(adminToken, { fresh: true });
                }}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  activeTab === 'withdrawals'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <ArrowUpFromLine className="w-3.5 h-3.5" />
                <span>Withdrawals ({withdrawals.filter((w) => w.status === 'PENDING').length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'traders'}
                data-testid="admin-tab-traders"
                onClick={() => setActiveTab('traders')}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  activeTab === 'traders'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Registered Traders ({traders.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'otc'}
                data-testid="admin-tab-otc"
                onClick={() => setActiveTab('otc')}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  activeTab === 'otc'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Activity className="w-3.5 h-3.5 text-amber-300" />
                <span>OTC Control ({OTC_SYMBOLS.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'methods'}
                data-testid="admin-tab-methods"
                onClick={() => setActiveTab('methods')}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  activeTab === 'methods'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>Payment Methods & Scanner ({paymentMethods.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'payouts'}
                data-testid="admin-tab-payouts"
                onClick={() => setActiveTab('payouts')}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  activeTab === 'payouts'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>All Market Percentages</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'leaderboard'}
                data-testid="admin-tab-leaderboard"
                onClick={() => setActiveTab('leaderboard')}
                className={`px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  activeTab === 'leaderboard'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Trophy className="w-3.5 h-3.5 text-amber-400" />
                <span>Leaderboard ({lbDraft.customEntries.length}/20)</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'bonuses'}
                data-testid="admin-tab-bonuses"
                onClick={() => setActiveTab('bonuses')}
                className={`px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  activeTab === 'bonuses'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Tag className="w-3.5 h-3.5 text-[#00c853]" />
                <span>Bonus Codes ({bonusCodes.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'notifications'}
                data-testid="admin-tab-notifications"
                onClick={() => setActiveTab('notifications')}
                className={`px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  activeTab === 'notifications'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Bell className="w-3.5 h-3.5 text-[#ff5238]" />
                <span>Notifications ({notifications.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'emails'}
                data-testid="admin-tab-emails"
                onClick={() => {
                  setActiveTab('emails');
                  void handleRefreshEmailOutbox();
                }}
                className={`px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  activeTab === 'emails'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Mail className="w-3.5 h-3.5 text-[#00c853]" />
                <span>Email &amp; OTP Alerts ({emailOutbox.length})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'affiliates'}
                data-testid="admin-tab-affiliates"
                onClick={() => setActiveTab('affiliates')}
                className={`px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                  activeTab === 'affiliates'
                    ? 'bg-white/[0.12] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Handshake className="w-3.5 h-3.5 text-[#00c853]" />
                <span>
                  Affiliates ({affiliateData?.summary.totalPartners ?? 0}
                  {(affiliateData?.summary.pendingPayoutsCount ?? 0) > 0
                    ? ` · ${affiliateData?.summary.pendingPayoutsCount} pending`
                    : ''}
                  )
                </span>
              </button>
            </div>

            {(activeTab === 'deposits' || activeTab === 'withdrawals') && (
              <div className="flex items-center gap-1 p-1 bg-[#151a21] border border-white/[0.08] rounded-xl">
                {(['PENDING', 'ALL'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setStatusFilter(f)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      statusFilter === f
                        ? 'bg-[#00c853]/18 text-[#00c853]'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {f === 'PENDING' ? 'Pending Only' : 'All Requests'}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Deposits Queue */}
          {activeTab === 'deposits' && (
            <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl overflow-hidden">
              {visibleDeposits.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-400 flex flex-col items-center gap-3">
                  <div>
                    No {statusFilter === 'PENDING' ? 'pending ' : ''}deposit requests.
                    {statusFilter === 'PENDING' && deposits.length > 0 && (
                      <span className="block text-xs text-slate-500 mt-1">
                        {deposits.length} reviewed deposit request{deposits.length === 1 ? '' : 's'} saved in history.
                      </span>
                    )}
                  </div>
                  {statusFilter === 'PENDING' && deposits.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setStatusFilter('ALL')}
                      className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#00c853]/15 text-[#00c853] hover:bg-[#00c853]/25 transition-colors cursor-pointer"
                    >
                      View All History ({deposits.length})
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[720px]">
                    <thead className="border-b border-white/[0.07] text-xs font-medium text-slate-400">
                      <tr>
                        <th className="py-3 px-4">Trader</th>
                        <th className="py-3 px-4">Method</th>
                        <th className="py-3 px-4">TxID / Ref</th>
                        <th className="py-3 px-4 text-right">Amount</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05] text-xs">
                      {visibleDeposits.map((dep) => {
                        const busy = actionBusyId === dep.id;
                        return (
                          <tr
                            key={dep.id}
                            data-testid={`admin-deposit-row-${dep.id}`}
                            className="hover:bg-white/[0.02]"
                          >
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-white">{dep.userName}</div>
                              <div className="text-[11px] text-slate-400">{dep.userEmail}</div>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-slate-200 whitespace-nowrap">
                              {formatMethodLabel(dep.network)}
                            </td>
                            <td className="py-3.5 px-4 font-mono text-slate-300 max-w-[220px] truncate">
                              {dep.txHash}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                              <div className="font-bold text-[#00c853]">
                                +{formatCurrency(dep.amount)}
                              </div>
                              {(dep.bonusAmount ?? 0) > 0 && (
                                <div className="text-[11px] font-semibold text-amber-300 mt-0.5">
                                  +{formatCurrency(dep.bonusAmount!)} ({dep.bonusPercent}% · {dep.promoCode})
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                  dep.status === 'APPROVED'
                                    ? 'bg-[#00c853]/15 text-[#00c853]'
                                    : dep.status === 'REJECTED'
                                      ? 'bg-[#ff1744]/15 text-[#ff6b81]'
                                      : 'bg-amber-400/15 text-amber-300'
                                }`}
                              >
                                {dep.status === 'APPROVED' ? (
                                  <CheckCircle2 className="w-3 h-3" />
                                ) : dep.status === 'REJECTED' ? (
                                  <XCircle className="w-3 h-3" />
                                ) : (
                                  <Clock className="w-3 h-3" />
                                )}
                                <span>{dep.status}</span>
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              {dep.status === 'PENDING' ? (
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    data-testid={`approve-deposit-${dep.id}`}
                                    onClick={() => void handleReviewDeposit(dep.id, 'approve')}
                                    className="px-3 py-1.5 rounded-lg bg-[#00c853] hover:bg-[#00e676] disabled:opacity-50 text-[#04140a] font-bold cursor-pointer"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    data-testid={`reject-deposit-${dep.id}`}
                                    onClick={() => void handleReviewDeposit(dep.id, 'reject')}
                                    className="px-3 py-1.5 rounded-lg bg-[#ff1744]/18 hover:bg-[#ff1744]/30 border border-[#ff1744]/40 disabled:opacity-50 text-[#ff6b81] font-semibold cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                </div>
                              ) : (
                                <span className="text-slate-500">Reviewed</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Withdrawals Queue */}
          {activeTab === 'withdrawals' && (
            <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl overflow-hidden">
              {visibleWithdrawals.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-400 flex flex-col items-center gap-3">
                  <div>
                    No {statusFilter === 'PENDING' ? 'pending ' : ''}withdrawal requests.
                    {statusFilter === 'PENDING' && withdrawals.length > 0 && (
                      <span className="block text-xs text-slate-500 mt-1">
                        {withdrawals.length} reviewed withdrawal request{withdrawals.length === 1 ? '' : 's'} saved in history.
                      </span>
                    )}
                  </div>
                  {statusFilter === 'PENDING' && withdrawals.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setStatusFilter('ALL')}
                      className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#00c853]/15 text-[#00c853] hover:bg-[#00c853]/25 transition-colors cursor-pointer"
                    >
                      View All History ({withdrawals.length})
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[720px]">
                    <thead className="border-b border-white/[0.07] text-xs font-medium text-slate-400">
                      <tr>
                        <th className="py-3 px-4">Trader</th>
                        <th className="py-3 px-4">Method</th>
                        <th className="py-3 px-4">Destination Address / ID</th>
                        <th className="py-3 px-4 text-right">Amount</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05] text-xs">
                      {visibleWithdrawals.map((wd) => {
                        const busy = actionBusyId === wd.id;
                        return (
                          <tr
                            key={wd.id}
                            data-testid={`admin-withdrawal-row-${wd.id}`}
                            className="hover:bg-white/[0.02]"
                          >
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-white">{wd.userName}</div>
                              <div className="text-[11px] text-slate-400">{wd.userEmail}</div>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-slate-200 whitespace-nowrap">
                              {formatMethodLabel(wd.network)}
                            </td>
                            <td className="py-3.5 px-4 font-mono text-slate-300 max-w-[230px] truncate">
                              {wd.destinationAddress}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums font-bold text-white whitespace-nowrap">
                              {formatCurrency(wd.amount)}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                  wd.status === 'APPROVED'
                                    ? 'bg-[#00c853]/15 text-[#00c853]'
                                    : wd.status === 'REJECTED'
                                      ? 'bg-[#ff1744]/15 text-[#ff6b81]'
                                      : 'bg-amber-400/15 text-amber-300'
                                }`}
                              >
                                {wd.status === 'APPROVED' ? (
                                  <CheckCircle2 className="w-3 h-3" />
                                ) : wd.status === 'REJECTED' ? (
                                  <XCircle className="w-3 h-3" />
                                ) : (
                                  <Clock className="w-3 h-3" />
                                )}
                                <span>{wd.status}</span>
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              {wd.status === 'PENDING' ? (
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    data-testid={`approve-withdrawal-${wd.id}`}
                                    onClick={() => void handleReviewWithdrawal(wd.id, 'approve')}
                                    className="px-3 py-1.5 rounded-lg bg-[#00c853] hover:bg-[#00e676] disabled:opacity-50 text-[#04140a] font-bold cursor-pointer"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    data-testid={`reject-withdrawal-${wd.id}`}
                                    onClick={() => void handleReviewWithdrawal(wd.id, 'reject')}
                                    className="px-3 py-1.5 rounded-lg bg-[#ff1744]/18 hover:bg-[#ff1744]/30 border border-[#ff1744]/40 disabled:opacity-50 text-[#ff6b81] font-semibold cursor-pointer"
                                  >
                                    Reject & Refund
                                  </button>
                                </div>
                              ) : (
                                <span className="text-slate-500">Reviewed</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Payment Methods, Deposit Address & Scanner QR Management */}
          {activeTab === 'methods' && (
            <div className="flex flex-col gap-6">
              {/* Add Custom Payment Method */}
              <form
                data-testid="add-payment-method-form"
                onSubmit={(e) => void handleCreatePaymentMethod(e)}
                className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-5 sm:p-6 flex flex-col gap-4"
              >
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2
                      className="text-lg font-bold text-white flex items-center gap-2"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      <Plus className="w-4 h-4 text-[#00c853]" />
                      <span>Add New Deposit / Withdrawal Method</span>
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Add any payment gateway, crypto wallet, Binance Pay, bKash/Nagad, or bank channel with a custom QR scanner image.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Method Name
                    </label>
                    <input
                      type="text"
                      required
                      data-testid="new-method-label"
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                      placeholder="e.g. Binance Pay"
                      className="w-full h-10 bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-lg px-3 text-xs text-white focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Network / Subtitle
                    </label>
                    <input
                      type="text"
                      data-testid="new-method-network"
                      value={newNetworkName}
                      onChange={(e) => setNewNetworkName(e.target.value)}
                      placeholder="e.g. Instant Pay ID"
                      className="w-full h-10 bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-lg px-3 text-xs text-white focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Deposit Address / Account Number
                    </label>
                    <input
                      type="text"
                      required
                      data-testid="new-method-address"
                      value={newAddress}
                      onChange={(e) => setNewAddress(e.target.value)}
                      placeholder="Wallet address, Pay ID, or number"
                      className="w-full h-10 bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-lg px-3 text-xs font-mono text-white focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Minimum Amount ($)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      step="1"
                      data-testid="new-method-min"
                      value={newMinAmount}
                      onChange={(e) => setNewMinAmount(e.target.value)}
                      className="w-full h-10 bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-lg px-3 text-xs font-mono text-white focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-200">
                      <span className="text-slate-400">Category:</span>
                      <select
                        data-testid="new-method-category"
                        value={newCategory}
                        onChange={(e) => setNewCategory(e.target.value as PaymentMethodCategory)}
                        className="h-8 bg-[#0b0e11] border border-white/[0.1] rounded-lg px-2.5 text-xs text-white focus:outline-none"
                      >
                        <option value="CRYPTO">Crypto</option>
                        <option value="E_PAY">E-Pay</option>
                        <option value="BANKS">Banks</option>
                      </select>
                    </label>

                    <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="new-method-popular"
                        checked={newPopular}
                        onChange={(e) => setNewPopular(e.target.checked)}
                        className="rounded border-white/20 bg-[#0b0e11] text-[#00c853]"
                      />
                      <span>Popular</span>
                    </label>

                    <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="new-method-allow-deposit"
                        checked={newAllowDeposit}
                        onChange={(e) => setNewAllowDeposit(e.target.checked)}
                        className="rounded border-white/20 bg-[#0b0e11] text-[#00c853]"
                      />
                      <span>Enable for Deposit</span>
                    </label>

                    <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="new-method-allow-withdraw"
                        checked={newAllowWithdraw}
                        onChange={(e) => setNewAllowWithdraw(e.target.checked)}
                        className="rounded border-white/20 bg-[#0b0e11] text-[#00c853]"
                      />
                      <span>Enable for Withdrawal</span>
                    </label>

                    <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0b0e11] hover:bg-white/[0.06] border border-white/[0.1] text-xs font-medium text-slate-200 cursor-pointer">
                      <ImagePlus className="w-3.5 h-3.5 text-[#00c853]" />
                      <span>
                        {newScannerDataUrl ? 'Scanner Image Ready' : 'Upload QR Scanner (Optional)'}
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        data-testid="new-method-scanner-input"
                        className="hidden"
                          onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          void readQrImageAsDataUrl(file)
                            .then((url) => setNewScannerDataUrl(url))
                            .catch((err) =>
                              setActionErr(
                                err instanceof Error ? err.message : 'Unable to read image.'
                              )
                            );
                        }}
                      />
                    </label>

                    {newScannerDataUrl && (
                      <div className="flex items-center gap-2">
                        <img
                          src={newScannerDataUrl}
                          alt="New method scanner preview"
                          className="w-9 h-9 rounded-md object-contain bg-white p-0.5"
                        />
                        <button
                          type="button"
                          onClick={() => setNewScannerDataUrl(null)}
                          className="text-[11px] text-[#ff6b81] hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={creatingMethod}
                    data-testid="create-payment-method-btn"
                    className="px-4 h-10 rounded-xl bg-[#00c853] hover:bg-[#00db5b] disabled:opacity-50 text-[#04140a] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{creatingMethod ? 'Adding Method...' : 'Add Payment Method'}</span>
                  </button>
                </div>
              </form>

              {/* Filter & Search Bar for Payment Methods */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: `All (${paymentMethods.length})` },
                      {
                        id: 'POPULAR',
                        label: `Popular (${paymentMethods.filter((m) => m.popular).length})`,
                      },
                      {
                        id: 'CRYPTO',
                        label: `Crypto (${paymentMethods.filter((m) => inferPaymentMethodCategory(m) === 'CRYPTO').length})`,
                      },
                      {
                        id: 'E_PAY',
                        label: `E-Pay (${paymentMethods.filter((m) => inferPaymentMethodCategory(m) === 'E_PAY').length})`,
                      },
                      {
                        id: 'BANKS',
                        label: `Banks (${paymentMethods.filter((m) => inferPaymentMethodCategory(m) === 'BANKS').length})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setMethodCategoryFilter(f.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                        methodCategoryFilter === f.id
                          ? 'bg-[#00c853]/15 border-[#00c853]/45 text-[#00c853]'
                          : 'bg-[#151a21] border-white/[0.08] text-slate-300 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={methodSearch}
                    onChange={(e) => setMethodSearch(e.target.value)}
                    placeholder="Filter payment methods..."
                    className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#151a21] border border-white/[0.08] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00c853]/50"
                  />
                </div>
              </div>

              {/* Save-All Banner whenever 1+ deposit addresses have unsaved changes */}
              {(() => {
                const dirtyCount = paymentMethods.filter((m) => isMethodDraftDirty(m)).length;
                if (dirtyCount === 0) return null;
                return (
                  <div
                    data-testid="unsaved-methods-banner"
                    className="bg-amber-500/12 border border-amber-400/40 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <span className="text-xs font-semibold text-amber-200">
                      You have unsaved deposit address edits on {dirtyCount}{' '}
                      {dirtyCount === 1 ? 'method' : 'methods'}. Save so changes stay permanently after refresh.
                    </span>
                    <button
                      type="button"
                      disabled={methodBusyId !== null}
                      data-testid="save-all-methods-btn"
                      onClick={() => void handleSaveAllDirtyMethods()}
                      className="px-4 py-1.5 rounded-lg bg-[#00c853] hover:bg-[#00e676] disabled:opacity-50 text-[#04140a] text-xs font-bold cursor-pointer"
                    >
                      {methodBusyId === 'ALL'
                        ? 'Saving All...'
                        : `Save All Changes (${dirtyCount})`}
                    </button>
                  </div>
                );
              })()}

              {/* Existing Payment Methods List */}
              <div className="flex flex-col gap-4">
                {paymentMethods
                  .filter((method) => {
                    if (methodCategoryFilter === 'POPULAR' && !method.popular) return false;
                    if (
                      methodCategoryFilter !== 'ALL' &&
                      methodCategoryFilter !== 'POPULAR' &&
                      inferPaymentMethodCategory(method) !== methodCategoryFilter
                    ) {
                      return false;
                    }
                    if (methodSearch.trim()) {
                      const q = methodSearch.trim().toLowerCase();
                      return (
                        method.label.toLowerCase().includes(q) ||
                        method.networkName.toLowerCase().includes(q) ||
                        method.id.toLowerCase().includes(q)
                      );
                    }
                    return true;
                  })
                  .map((method) => {
                  const draft = methodDrafts[method.id] ?? {
                    label: method.label,
                    networkName: method.networkName,
                    address: method.address,
                    minAmount: String(method.minAmount),
                  };
                  const busy = methodBusyId === method.id || methodBusyId === 'ALL';
                  const isDirty = isMethodDraftDirty(method);

                  return (
                    <div
                      key={method.id}
                      data-testid={`admin-method-card-${method.id}`}
                      className={`bg-[#151a21] border rounded-2xl p-5 flex flex-col gap-4 transition-colors ${
                        isDirty
                          ? 'border-amber-400/55'
                          : method.enabled
                            ? 'border-white/[0.09]'
                            : 'border-white/[0.05] opacity-80'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-base font-bold text-white truncate">
                            {method.label}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                              method.enabled
                                ? 'bg-[#00c853]/15 text-[#00c853]'
                                : 'bg-slate-700/60 text-slate-400'
                            }`}
                          >
                            {method.enabled ? 'ACTIVE' : 'OFF'}
                          </span>
                          {isDirty && (
                            <span
                              data-testid={`dirty-badge-${method.id}`}
                              className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/20 text-amber-300"
                            >
                              Unsaved
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            data-testid={`toggle-method-enabled-${method.id}`}
                            onClick={() =>
                              void patchPaymentMethod(
                                method.id,
                                { enabled: !method.enabled },
                                `${method.label} turned ${!method.enabled ? 'ON' : 'OFF'}.`
                              )
                            }
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border cursor-pointer ${
                              method.enabled
                                ? 'bg-[#00c853]/15 border-[#00c853]/45 text-[#00c853]'
                                : 'bg-[#ff1744]/12 border-[#ff1744]/35 text-[#ff6b81]'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                            <span>{method.enabled ? 'Method ON' : 'Method OFF'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            data-testid={`toggle-method-deposit-${method.id}`}
                            onClick={() =>
                              void patchPaymentMethod(
                                method.id,
                                { allowDeposit: !method.allowDeposit },
                                `${method.label} deposits turned ${!method.allowDeposit ? 'ON' : 'OFF'}.`
                              )
                            }
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                              method.allowDeposit
                                ? 'bg-white/[0.08] border-white/[0.15] text-white'
                                : 'bg-[#0b0e11] border-white/[0.08] text-slate-400'
                            }`}
                          >
                            Deposit: {method.allowDeposit ? 'ON' : 'OFF'}
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            data-testid={`toggle-method-withdraw-${method.id}`}
                            onClick={() =>
                              void patchPaymentMethod(
                                method.id,
                                { allowWithdraw: !method.allowWithdraw },
                                `${method.label} withdrawals turned ${!method.allowWithdraw ? 'ON' : 'OFF'}.`
                              )
                            }
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                              method.allowWithdraw
                                ? 'bg-white/[0.08] border-white/[0.15] text-white'
                                : 'bg-[#0b0e11] border-white/[0.08] text-slate-400'
                            }`}
                          >
                            Withdraw: {method.allowWithdraw ? 'ON' : 'OFF'}
                          </button>

                          {method.kind === 'CUSTOM' && (
                            <button
                              type="button"
                              disabled={busy}
                              data-testid={`delete-method-${method.id}`}
                              onClick={() => void handleDeletePaymentMethod(method)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#ff1744]/15 hover:bg-[#ff1744]/25 border border-[#ff1744]/35 text-xs font-semibold text-[#ff6b81] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-[1fr_240px] gap-4 items-start">
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleSaveMethodDetails(method);
                          }}
                          className="flex flex-col gap-3"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                                Method Title
                              </label>
                              <input
                                type="text"
                                data-testid={`edit-method-label-${method.id}`}
                                value={draft.label}
                                onChange={(e) =>
                                  setMethodDrafts((prev) => ({
                                    ...prev,
                                    [method.id]: { ...draft, label: e.target.value },
                                  }))
                                }
                                className="w-full h-9 bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-lg px-3 text-xs text-white focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                                Network / Channel Info
                              </label>
                              <input
                                type="text"
                                data-testid={`edit-method-network-${method.id}`}
                                value={draft.networkName}
                                onChange={(e) =>
                                  setMethodDrafts((prev) => ({
                                    ...prev,
                                    [method.id]: { ...draft, networkName: e.target.value },
                                  }))
                                }
                                className="w-full h-9 bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-lg px-3 text-xs text-white focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                                Min Deposit / Withdraw ($)
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={10000}
                                data-testid={`edit-method-min-${method.id}`}
                                value={draft.minAmount}
                                onChange={(e) =>
                                  setMethodDrafts((prev) => ({
                                    ...prev,
                                    [method.id]: { ...draft, minAmount: e.target.value },
                                  }))
                                }
                                className="w-full h-9 bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-lg px-3 text-xs font-mono text-white focus:outline-none"
                              />
                            </div>
                          </div>

                          <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
                            <div className="flex-1">
                              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                                Deposit Wallet Address / Receiving ID
                              </label>
                              <input
                                type="text"
                                data-testid={`edit-method-address-${method.id}`}
                                value={draft.address}
                                onChange={(e) =>
                                  setMethodDrafts((prev) => ({
                                    ...prev,
                                    [method.id]: { ...draft, address: e.target.value },
                                  }))
                                }
                                className="w-full h-10 bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-lg px-3 text-xs font-mono text-white focus:outline-none"
                              />
                            </div>
                            <button
                              type="submit"
                              disabled={busy}
                              data-testid={`save-method-${method.id}`}
                              className={`h-10 px-4 rounded-lg disabled:opacity-50 text-xs font-bold shrink-0 cursor-pointer ${
                                isDirty
                                  ? 'bg-[#00e676] hover:bg-[#19f085] text-[#04140a] ring-2 ring-[#00c853]/40'
                                  : 'bg-[#00c853] hover:bg-[#00db5b] text-[#04140a]'
                              }`}
                            >
                              {busy ? 'Saving...' : 'Save Changes'}
                            </button>
                          </div>
                        </form>

                        {/* Scanner QR Upload Panel */}
                        <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-3 flex items-center gap-3">
                          <div className="w-16 h-16 rounded-lg bg-white p-1 flex items-center justify-center shrink-0 overflow-hidden">
                            {method.hasCustomScanner &&
                            (method.scannerDataUrl || !failedScannerIds[method.id]) ? (
                              <img
                                src={
                                  method.scannerDataUrl ||
                                  resolveApiUrl(
                                    `/api/payment-methods/${method.id}/scanner?v=${method.scannerUpdatedAt ?? 1}`
                                  )
                                }
                                alt={`${method.label} uploaded scanner`}
                                data-testid={`admin-scanner-preview-${method.id}`}
                                onError={() => {
                                  if (!method.scannerDataUrl) {
                                    setFailedScannerIds((prev) => ({ ...prev, [method.id]: true }));
                                  }
                                }}
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <QrCode className="w-8 h-8 text-[#0b0e11]" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                            <div className="text-[11px] font-semibold text-white flex items-center gap-1.5">
                              <span>
                                {method.hasCustomScanner ? 'Exact QR Locked' : 'Auto-Generated QR'}
                              </span>
                              {method.hasCustomScanner && (
                                <span className="px-1.5 py-0.5 rounded bg-[#00c853]/15 text-[#00c853] text-[9px] font-bold">
                                  SAVED
                                </span>
                              )}
                            </div>
                            <label className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.15] text-[11px] font-semibold text-white cursor-pointer">
                              <ImagePlus className="w-3 h-3 text-[#00c853]" />
                              <span>{method.hasCustomScanner ? 'Change Scanner' : 'Upload Scanner'}</span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                data-testid={`upload-scanner-${method.id}`}
                                className="hidden"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (!file) return;
                                  void handleUploadMethodScanner(method, file);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                            {method.hasCustomScanner && (
                              <button
                                type="button"
                                disabled={busy}
                                data-testid={`clear-scanner-${method.id}`}
                                onClick={() =>
                                  void patchPaymentMethod(
                                    method.id,
                                    { clearScanner: true },
                                    `Removed custom scanner for ${method.label}; reverted to auto QR.`
                                  )
                                }
                                className="text-[11px] text-[#ff6b81] hover:underline text-left cursor-pointer"
                              >
                                Use Auto QR Instead
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* OTC Markets Control */}
          {activeTab === 'otc' && (
            <div data-testid="admin-otc-section" className="flex flex-col gap-5">
              <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2
                      className="text-lg font-bold text-white"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      OTC Markets, 3 Control Modes, Smoothness &amp; Candle Size ({OTC_SYMBOLS.length})
                    </h2>
                    <p className="text-xs text-slate-400 mt-1">
                      Choose between <span className="text-[#00c853] font-semibold">Simple Mode</span> (smooth, natural market behavior regardless of UP/DOWN trades),{' '}
                      <span className="text-amber-300 font-semibold">Up/Down Move</span> (if $500 is on UP and $200 on DOWN, market moves DOWN so majority loses), or{' '}
                      <span className="text-sky-300 font-semibold">Manual Force UP / DOWN</span>.
                    </p>
                  </div>
                  {otcBusySymbol !== null && (
                    <span className="text-[11px] font-semibold text-sky-300 shrink-0">
                      Saving...
                    </span>
                  )}
                </div>

                {otcFeedback && (
                  <div
                    role={otcFeedback.kind === 'error' ? 'alert' : 'status'}
                    data-testid="otc-control-feedback"
                    className={`rounded-xl px-3.5 py-2.5 text-xs border flex items-center gap-2 ${
                      otcFeedback.kind === 'error'
                        ? 'bg-[#ff1744]/10 border-[#ff1744]/35 text-[#ff6b81]'
                        : otcFeedback.kind === 'saving'
                          ? 'bg-sky-500/10 border-sky-400/35 text-sky-200'
                          : 'bg-[#00c853]/10 border-[#00c853]/35 text-[#00c853]'
                    }`}
                  >
                    {otcFeedback.kind === 'success' && (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    )}
                    <span>{otcFeedback.message}</span>
                  </div>
                )}

                {/* Global 3-Mode Control Bar (Applies to All OTC Markets) */}
                {(() => {
                  const activeModes = new Set(
                    OTC_SYMBOLS.map((sym) => {
                      const c = otcControls[sym] ?? DEFAULT_OTC_CONTROLS[sym];
                      return c.controlMode === 'AUTO_MINOR_SIDE' ? 'NEUTRAL' : c.controlMode;
                    })
                  );
                  const upDownStates = OTC_SYMBOLS.map((sym) =>
                    isUpDownModeEnabled(otcControls[sym] ?? DEFAULT_OTC_CONTROLS[sym])
                  );
                  const allUpDownOn = upDownStates.every(Boolean);
                  const someUpDownOn = upDownStates.some(Boolean);
                  const allSimple = activeModes.size === 1 && activeModes.has('NEUTRAL');
                  const allForceUp = activeModes.size === 1 && activeModes.has('FORCE_UP');
                  const allForceDown = activeModes.size === 1 && activeModes.has('FORCE_DOWN');
                  const baseLabel = allSimple
                    ? 'Simple Mode'
                    : allForceUp
                      ? 'Manual Force UP ↑'
                      : allForceDown
                        ? 'Manual Force DOWN ↓'
                        : 'Custom Modes';
                  const activeSummary = allUpDownOn
                    ? `${baseLabel} + Last-Second Up/Down ON`
                    : someUpDownOn
                      ? `${baseLabel} + Up/Down CUSTOM`
                      : baseLabel;
                  return (
                    <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white">
                          All Markets Mode (3 Modes — Up/Down combines with ANY Mood)
                        </span>
                        <span className="text-[11px] text-slate-400">
                          Active: {activeSummary}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                        <button
                          type="button"
                          disabled={otcBusySymbol !== null}
                          data-testid="otc-all-mode-NEUTRAL"
                          onClick={() =>
                            void handlePatchAllOtcControls(
                              { controlMode: 'NEUTRAL' },
                              'All OTC markets set to Simple Mode (smooth natural candles).'
                            )
                          }
                          className={`p-3 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
                            allSimple
                              ? 'bg-[#00c853]/15 border-[#00c853]/60 text-white'
                              : 'bg-[#151a21] border-white/[0.08] text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#00c853]">1. Simple Mode</span>
                            {allSimple && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#00c853]/20 text-[#00c853]">
                                ON
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1">
                            Smooth natural candles. Works standalone or together with Up/Down Move.
                          </p>
                        </button>

                        <button
                          type="button"
                          disabled={otcBusySymbol !== null}
                          data-testid="otc-all-mode-AUTO_MINOR_SIDE"
                          onClick={() =>
                            void handlePatchAllOtcControls(
                              { upDownMode: !allUpDownOn },
                              !allUpDownOn
                                ? 'Up/Down Mode turned ON with current mood (normal candles, last-second loss).'
                                : 'Up/Down Mode turned OFF across all OTC markets.'
                            )
                          }
                          className={`p-3 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
                            allUpDownOn
                              ? 'bg-amber-500/15 border-amber-400/60 text-white'
                              : someUpDownOn
                                ? 'bg-amber-500/10 border-amber-400/40 text-slate-200'
                                : 'bg-[#151a21] border-white/[0.08] text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-amber-300">2. Up/Down Move</span>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                allUpDownOn
                                  ? 'bg-amber-500/25 text-amber-300'
                                  : someUpDownOn
                                    ? 'bg-amber-500/15 text-amber-200'
                                    : 'bg-white/[0.06] text-slate-400'
                              }`}
                            >
                              {allUpDownOn ? 'ON' : someUpDownOn ? 'CUSTOM' : 'OFF'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1">
                            Works with ANY mood &amp; keeps the exact same candle size — only the last 2s gently slips so the larger Live side loses.
                          </p>
                        </button>

                        <div
                          className={`p-3 rounded-xl border flex flex-col justify-between gap-2 ${
                            allForceUp || allForceDown
                              ? 'bg-sky-500/12 border-sky-400/55'
                              : 'bg-[#151a21] border-white/[0.08]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-sky-300">3. Manual Force ↑ / ↓</span>
                            {(allForceUp || allForceDown) && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">
                                {allForceUp ? 'UP ↑' : 'DOWN ↓'}
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              disabled={otcBusySymbol !== null}
                              data-testid="otc-all-mode-FORCE_UP"
                              onClick={() =>
                                void handlePatchAllOtcControls(
                                  { controlMode: 'FORCE_UP' },
                                  'All OTC markets forced UP ↑.'
                                )
                              }
                              className={`px-2 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                                allForceUp
                                  ? 'bg-[#00c853]/25 border-[#00c853] text-[#00c853]'
                                  : 'bg-[#0b0e11] border-white/[0.1] text-slate-200 hover:border-[#00c853]/60'
                              }`}
                            >
                              Force UP ↑
                            </button>
                            <button
                              type="button"
                              disabled={otcBusySymbol !== null}
                              data-testid="otc-all-mode-FORCE_DOWN"
                              onClick={() =>
                                void handlePatchAllOtcControls(
                                  { controlMode: 'FORCE_DOWN' },
                                  'All OTC markets forced DOWN ↓.'
                                )
                              }
                              className={`px-2 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                                allForceDown
                                  ? 'bg-[#ff1744]/25 border-[#ff1744] text-[#ff6b81]'
                                  : 'bg-[#0b0e11] border-white/[0.1] text-slate-200 hover:border-[#ff1744]/60'
                              }`}
                            >
                              Force DOWN ↓
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Global Smooth vs Realistic 2-Option Bar */}
                {(() => {
                  const smoothOnCount = OTC_SYMBOLS.filter(
                    (sym) => (otcControls[sym] ?? DEFAULT_OTC_CONTROLS[sym]).smoothnessMode === 'SMOOTH'
                  ).length;
                  const allSmoothOn = smoothOnCount === OTC_SYMBOLS.length;
                  const someSmoothOn = smoothOnCount > 0 && !allSmoothOn;

                  const realisticOnCount = OTC_SYMBOLS.filter(
                    (sym) => (otcControls[sym] ?? DEFAULT_OTC_CONTROLS[sym]).candleSizeMode === 'REALISTIC'
                  ).length;
                  const allRealisticOn = realisticOnCount === OTC_SYMBOLS.length;
                  const someRealisticOn = realisticOnCount > 0 && !allRealisticOn;

                  return (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                      <button
                        type="button"
                        disabled={otcBusySymbol !== null}
                        data-testid="otc-all-smooth-SMOOTH"
                        onClick={() =>
                          void handlePatchAllOtcControls(
                            { smoothnessMode: allSmoothOn ? 'NORMAL' : 'SMOOTH' },
                            allSmoothOn
                              ? 'Smooth mode turned OFF across all OTC markets.'
                              : 'Smooth mode turned ON across all OTC markets.'
                          )
                        }
                        className={`rounded-xl p-3 border flex items-center justify-between gap-3 transition-colors cursor-pointer text-left ${
                          allSmoothOn
                            ? 'bg-sky-500/15 border-sky-400/60 text-white shadow-[0_0_12px_rgba(56,189,248,0.18)]'
                            : someSmoothOn
                              ? 'bg-amber-500/10 border-amber-400/45 text-slate-200'
                              : 'bg-[#0b0e11] border-white/[0.08] text-slate-300 hover:border-sky-400/50'
                        }`}
                      >
                        <div>
                          <div className="text-xs font-bold text-sky-300">Smooth</div>
                          <div className="text-[11px] text-slate-400">
                            All Markets Smooth Movement
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold border ${
                            allSmoothOn
                              ? 'bg-sky-500/25 border-sky-400 text-sky-200'
                              : someSmoothOn
                                ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                                : 'bg-[#151a21] border-white/[0.1] text-slate-400'
                          }`}
                        >
                          {allSmoothOn ? 'ON' : someSmoothOn ? 'CUSTOM' : 'OFF'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={otcBusySymbol !== null}
                        data-testid="otc-all-size-REALISTIC"
                        onClick={() =>
                          void handlePatchAllOtcControls(
                            { candleSizeMode: allRealisticOn ? 'MEDIUM' : 'REALISTIC' },
                            allRealisticOn
                              ? 'Realistic candle style turned OFF across all OTC markets.'
                              : 'Realistic candle style turned ON across all OTC markets.'
                          )
                        }
                        className={`rounded-xl p-3 border flex items-center justify-between gap-3 transition-colors cursor-pointer text-left ${
                          allRealisticOn
                            ? 'bg-emerald-500/15 border-emerald-400/60 text-white shadow-[0_0_12px_rgba(16,185,129,0.18)]'
                            : someRealisticOn
                              ? 'bg-amber-500/10 border-amber-400/45 text-slate-200'
                              : 'bg-[#0b0e11] border-white/[0.08] text-slate-300 hover:border-emerald-400/50'
                        }`}
                      >
                        <div>
                          <div className="text-xs font-bold text-emerald-300">Realistic</div>
                          <div className="text-[11px] text-slate-400">
                            All Markets Realistic Candles
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold border ${
                            allRealisticOn
                              ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                              : someRealisticOn
                                ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                                : 'bg-[#151a21] border-white/[0.1] text-slate-400'
                          }`}
                        >
                          {allRealisticOn ? 'ON' : someRealisticOn ? 'CUSTOM' : 'OFF'}
                        </span>
                      </button>
                    </div>
                  );
                })()}

                {/* Global Market Mood Selector: Up Trend / Down Trend / Ranging Market */}
                {(() => {
                  const patterns = OTC_SYMBOLS.map(
                    (sym) => (otcControls[sym] ?? DEFAULT_OTC_CONTROLS[sym]).marketPattern ?? 'AUTO_MIXED'
                  );
                  const allUp = patterns.every((p) => p === 'UPTREND');
                  const allDown = patterns.every((p) => p === 'DOWNTREND');
                  const allRanging = patterns.every((p) => p === 'RANGING');
                  const allAutoMixed = patterns.every((p) => p === 'AUTO_MIXED');
                  const activeMoodLabel = allUp
                    ? 'UP TREND'
                    : allDown
                      ? 'DOWN TREND'
                      : allRanging
                        ? 'RANGING'
                        : allAutoMixed
                          ? 'AUTO MIXED'
                          : 'CUSTOM';

                  return (
                    <div
                      data-testid="otc-all-mood-panel"
                      className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-3.5 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-white">
                            All Markets Mood (Trend &amp; Range)
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                              allUp
                                ? 'bg-[#00c853]/20 text-[#00c853]'
                                : allDown
                                  ? 'bg-[#ff3d57]/20 text-[#ff3d57]'
                                  : allRanging
                                    ? 'bg-sky-500/20 text-sky-300'
                                    : allAutoMixed
                                      ? 'bg-white/[0.08] text-slate-300'
                                      : 'bg-amber-500/20 text-amber-300'
                            }`}
                          >
                            {activeMoodLabel}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={otcBusySymbol !== null}
                          data-testid="otc-all-pattern-AUTO_MIXED"
                          onClick={() =>
                            void handlePatchAllOtcControls(
                              { marketPattern: 'AUTO_MIXED' },
                              'All OTC markets set to Auto Mixed (Reversal & Continuation chart patterns).'
                            )
                          }
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                            allAutoMixed
                              ? 'bg-white/[0.14] border-white/25 text-white'
                              : 'bg-[#151a21] border-white/[0.1] text-slate-300 hover:text-white hover:border-white/25'
                          }`}
                        >
                          Auto Mixed
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <button
                          type="button"
                          disabled={otcBusySymbol !== null}
                          data-testid="otc-all-pattern-UPTREND"
                          onClick={() =>
                            void handlePatchAllOtcControls(
                              { marketPattern: 'UPTREND' },
                              'All OTC markets set to Up Trend mood.'
                            )
                          }
                          className={`text-left px-3.5 py-2.5 rounded-xl border transition-all cursor-pointer flex flex-col gap-1 ${
                            allUp
                              ? 'bg-[#00c853]/18 border-[#00c853] text-white shadow-[0_0_14px_rgba(0,200,83,0.18)]'
                              : 'bg-[#151a21] border-white/[0.09] text-slate-200 hover:border-[#00c853]/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-[#00c853]">Up Trend</span>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                allUp ? 'bg-[#00c853] text-[#04140a]' : 'bg-white/[0.06] text-slate-400'
                              }`}
                            >
                              {allUp ? 'ACTIVE' : 'SET'}
                            </span>
                          </div>
                          <span className="text-[11px] leading-snug text-slate-400">
                            Ascending momentum with realistic pullback candles.
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={otcBusySymbol !== null}
                          data-testid="otc-all-pattern-DOWNTREND"
                          onClick={() =>
                            void handlePatchAllOtcControls(
                              { marketPattern: 'DOWNTREND' },
                              'All OTC markets set to Down Trend mood.'
                            )
                          }
                          className={`text-left px-3.5 py-2.5 rounded-xl border transition-all cursor-pointer flex flex-col gap-1 ${
                            allDown
                              ? 'bg-[#ff3d57]/18 border-[#ff3d57] text-white shadow-[0_0_14px_rgba(255,61,87,0.18)]'
                              : 'bg-[#151a21] border-white/[0.09] text-slate-200 hover:border-[#ff3d57]/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-[#ff3d57]">Down Trend</span>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                allDown ? 'bg-[#ff3d57] text-white' : 'bg-white/[0.06] text-slate-400'
                              }`}
                            >
                              {allDown ? 'ACTIVE' : 'SET'}
                            </span>
                          </div>
                          <span className="text-[11px] leading-snug text-slate-400">
                            Descending momentum with brief relief bounces.
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={otcBusySymbol !== null}
                          data-testid="otc-all-pattern-RANGING"
                          onClick={() =>
                            void handlePatchAllOtcControls(
                              { marketPattern: 'RANGING' },
                              'All OTC markets set to Ranging Market (sideways Support/Resistance bounce).'
                            )
                          }
                          className={`text-left px-3.5 py-2.5 rounded-xl border transition-all cursor-pointer flex flex-col gap-1 ${
                            allRanging
                              ? 'bg-sky-500/20 border-sky-400 text-white shadow-[0_0_14px_rgba(56,189,248,0.18)]'
                              : 'bg-[#151a21] border-white/[0.09] text-slate-200 hover:border-sky-400/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-sky-300">Ranging Market</span>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                allRanging ? 'bg-sky-400 text-[#04131c]' : 'bg-white/[0.06] text-slate-400'
                              }`}
                            >
                              {allRanging ? 'ACTIVE' : 'SET'}
                            </span>
                          </div>
                          <span className="text-[11px] leading-snug text-slate-400">
                            Sideways chop bouncing between Support &amp; Resistance with no trend momentum.
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* Global SR/TR Mode Toggle Bar */}
                {(() => {
                  const srtrStates = OTC_SYMBOLS.map((sym) =>
                    Boolean((otcControls[sym] ?? DEFAULT_OTC_CONTROLS[sym]).srtrMode)
                  );
                  const allSrtrOn = srtrStates.every(Boolean);
                  const someSrtrOn = srtrStates.some(Boolean);
                  return (
                    <div
                      className={`border rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                        allSrtrOn
                          ? 'bg-[#00c853]/10 border-[#00c853]/45'
                          : someSrtrOn
                            ? 'bg-amber-500/10 border-amber-400/40'
                            : 'bg-[#0b0e11] border-white/[0.08]'
                      }`}
                    >
                      <div className="space-y-0.5 max-w-2xl">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white">
                            All Markets SR/TR Mode (Support/Resistance &amp; Trendline)
                          </span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              allSrtrOn
                                ? 'bg-[#00c853]/20 text-[#00c853]'
                                : someSrtrOn
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-white/[0.07] text-slate-400'
                            }`}
                          >
                            {allSrtrOn ? 'ON' : someSrtrOn ? 'CUSTOM' : 'OFF'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400">
                          When ON, all OTC markets follow horizontal Support/Resistance levels and Trendlines, bouncing on 3–4 touches before breaking out cleanly.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={otcBusySymbol !== null}
                          data-testid="otc-all-srtr-ON"
                          onClick={() =>
                            void handlePatchAllOtcControls(
                              { srtrMode: true },
                              'SR/TR Mode enabled for all OTC markets (S/R + Trendline 3–4 touch breakouts).'
                            )
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                            allSrtrOn
                              ? 'bg-[#00c853] border-[#00c853] text-[#04140a]'
                              : 'bg-[#151a21] border-white/[0.1] text-slate-200 hover:border-[#00c853]/60'
                          }`}
                        >
                          SR/TR ON
                        </button>
                        <button
                          type="button"
                          disabled={otcBusySymbol !== null}
                          data-testid="otc-all-srtr-OFF"
                          onClick={() =>
                            void handlePatchAllOtcControls(
                              { srtrMode: false },
                              'SR/TR Mode disabled for all OTC markets.'
                            )
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                            !someSrtrOn
                              ? 'bg-white/[0.12] border-white/25 text-white'
                              : 'bg-[#151a21] border-white/[0.1] text-slate-300 hover:border-white/25'
                          }`}
                        >
                          SR/TR OFF
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {OTC_SYMBOLS.map((sym) => {
                  const asset = ASSET_MAP[sym];
                  const ctrl = otcControls[sym] ?? DEFAULT_OTC_CONTROLS[sym];
                  const exposure = otcExposures.find((e) => e.symbol === sym);
                  const busy = otcBusySymbol === sym;
                  const upVol = exposure?.upVolume ?? 0;
                  const downVol = exposure?.downVolume ?? 0;
                  const totalVol = upVol + downVol;
                  const upShare = totalVol > 0 ? Math.round((upVol / totalVol) * 100) : 50;
                  const currentPattern = ctrl.marketPattern ?? 'AUTO_MIXED';
                  const activePhase = exposure?.activePattern ?? 'RANGING';

                  return (
                    <div
                      key={sym}
                      data-testid={`admin-otc-card-${sym}`}
                      className={`bg-[#151a21] border rounded-2xl p-5 flex flex-col gap-4 ${
                        ctrl.enabled ? 'border-white/[0.09]' : 'border-white/[0.05] opacity-75'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <CurrencyPairBadge base={asset.base} quote={asset.quote} />
                          <div>
                            <div className="text-sm font-bold text-white flex items-center gap-2">
                              <span>{asset.pair}</span>
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                  ctrl.enabled
                                    ? 'bg-[#00c853]/15 text-[#00c853]'
                                    : 'bg-slate-700/60 text-slate-400'
                                }`}
                              >
                                {ctrl.enabled ? 'LIVE 24/7' : 'PAUSED'}
                              </span>
                            </div>
                            <div className="text-xs font-mono tabular-nums text-slate-400 mt-0.5 flex items-center gap-2">
                              <span>
                                Spot:{' '}
                                <span className="text-white font-semibold">
                                  {formatAssetPrice(exposure?.price ?? asset.basePrice, sym)}
                                </span>
                              </span>
                              <span className="text-slate-600">·</span>
                              <span className="text-[11px] font-sans text-sky-300 font-medium">
                                Phase: {activePhase}
                              </span>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={busy}
                          data-testid={`toggle-otc-enabled-${sym}`}
                          onClick={() =>
                            void handlePatchOtcControl(
                              sym,
                              { enabled: !ctrl.enabled },
                              `${asset.pair} turned ${!ctrl.enabled ? 'ON' : 'OFF'}.`
                            )
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border cursor-pointer ${
                            ctrl.enabled
                              ? 'bg-[#00c853]/15 border-[#00c853]/45 text-[#00c853]'
                              : 'bg-[#ff1744]/12 border-[#ff1744]/35 text-[#ff6b81]'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                          <span>{ctrl.enabled ? 'Market ON' : 'Market OFF'}</span>
                        </button>
                      </div>

                      {/* Live Exposure Meter */}
                      <div className="bg-[#0b0e11] border border-white/[0.07] rounded-xl p-3 flex flex-col gap-2">
                        <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                          <span className="text-[#00c853] font-semibold">
                            UP: {formatCurrency(upVol)} ({exposure?.upCount ?? 0})
                          </span>
                          <span className="text-[#ff6b81] font-semibold">
                            DOWN: {formatCurrency(downVol)} ({exposure?.downCount ?? 0})
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#1c232d] overflow-hidden flex">
                          <div
                            className="bg-[#00c853] transition-all"
                            style={{ width: `${upShare}%` }}
                          />
                          <div
                            className="bg-[#ff1744] transition-all"
                            style={{ width: `${100 - upShare}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-400">
                            {exposure?.reason ?? 'Waiting for OTC positions'}
                          </span>
                          <span
                            className={`font-semibold ${
                              exposure?.effectiveBias === 'UP'
                                ? 'text-[#00c853]'
                                : exposure?.effectiveBias === 'DOWN'
                                  ? 'text-[#ff6b81]'
                                  : 'text-slate-400'
                            }`}
                          >
                            {exposure?.effectiveBias === 'UP'
                              ? 'Steering UP ↑'
                              : exposure?.effectiveBias === 'DOWN'
                                ? 'Steering DOWN ↓'
                                : 'Balanced'}
                          </span>
                        </div>
                      </div>

                      {/* Market Pattern Selector */}
                      <div className="flex flex-col gap-2">
                        <div className="text-[11px] font-medium text-slate-400">
                          Market Pattern (Trend &amp; Structure)
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                          {(
                            [
                              { id: 'AUTO_MIXED', label: 'Auto Mixed' },
                              { id: 'UPTREND', label: 'Up Trend' },
                              { id: 'DOWNTREND', label: 'Down Trend' },
                              { id: 'RANGING', label: 'Ranging' },
                              { id: 'SIDEWAYS', label: 'Sideways' },
                            ] as const
                          ).map((opt) => {
                            const active = currentPattern === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={busy}
                                data-testid={`otc-pattern-${sym}-${opt.id}`}
                                onClick={() =>
                                  void handlePatchOtcControl(
                                    sym,
                                    { marketPattern: opt.id },
                                    `${asset.pair} pattern set to "${opt.label}".`
                                  )
                                }
                                className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-sky-500/20 border-sky-400/55 text-sky-300'
                                    : 'bg-[#0b0e11] border-white/[0.08] text-slate-300 hover:text-white'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Price Control Mode (3 Modes — Up/Down combines with ANY Mood) */}
                      <div className="flex flex-col gap-2">
                        {(() => {
                          const upDownOn = isUpDownModeEnabled(ctrl);
                          const baseMode =
                            ctrl.controlMode === 'AUTO_MINOR_SIDE' ? 'NEUTRAL' : ctrl.controlMode;
                          const modeText =
                            baseMode === 'FORCE_UP'
                              ? 'Manual Force UP ↑'
                              : baseMode === 'FORCE_DOWN'
                                ? 'Manual Force DOWN ↓'
                                : 'Simple Mode';
                          return (
                            <>
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="font-medium text-slate-400">
                                  Price Control Mode
                                </span>
                                <span className="text-[10.5px] font-semibold text-slate-300">
                                  {upDownOn ? `${modeText} + Up/Down ON` : modeText}
                                </span>
                              </div>
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  data-testid={`otc-mode-${sym}-NEUTRAL`}
                                  onClick={() =>
                                    void handlePatchOtcControl(
                                      sym,
                                      { controlMode: 'NEUTRAL' },
                                      `${asset.pair} set to Simple Mode.`
                                    )
                                  }
                                  className={`px-2 py-2 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                                    baseMode === 'NEUTRAL'
                                      ? 'bg-[#00c853]/18 border-[#00c853]/60 text-[#00c853]'
                                      : 'bg-[#0b0e11] border-white/[0.08] text-slate-300 hover:text-white'
                                  }`}
                                >
                                  Simple Mode
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  data-testid={`otc-mode-${sym}-AUTO_MINOR_SIDE`}
                                  onClick={() =>
                                    void handlePatchOtcControl(
                                      sym,
                                      { upDownMode: !upDownOn },
                                      `${asset.pair} Up/Down Mode turned ${!upDownOn ? 'ON (last-second loss, same candles)' : 'OFF'}.`
                                    )
                                  }
                                  className={`px-2 py-2 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                                    upDownOn
                                      ? 'bg-amber-500/18 border-amber-400/60 text-amber-300'
                                      : 'bg-[#0b0e11] border-white/[0.08] text-slate-300 hover:text-white'
                                  }`}
                                >
                                  {upDownOn ? 'Up/Down: ON' : 'Up/Down: OFF'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  data-testid={`otc-mode-${sym}-FORCE_UP`}
                                  onClick={() =>
                                    void handlePatchOtcControl(
                                      sym,
                                      { controlMode: 'FORCE_UP' },
                                      `${asset.pair} mode set to "Force UP ↑".`
                                    )
                                  }
                                  className={`px-2 py-2 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                                    baseMode === 'FORCE_UP'
                                      ? 'bg-[#00c853]/18 border-[#00c853]/60 text-[#00c853]'
                                      : 'bg-[#0b0e11] border-white/[0.08] text-slate-300 hover:text-white'
                                  }`}
                                >
                                  Force UP ↑
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  data-testid={`otc-mode-${sym}-FORCE_DOWN`}
                                  onClick={() =>
                                    void handlePatchOtcControl(
                                      sym,
                                      { controlMode: 'FORCE_DOWN' },
                                      `${asset.pair} mode set to "Force DOWN ↓".`
                                    )
                                  }
                                  className={`px-2 py-2 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                                    baseMode === 'FORCE_DOWN'
                                      ? 'bg-[#ff1744]/18 border-[#ff1744]/60 text-[#ff6b81]'
                                      : 'bg-[#0b0e11] border-white/[0.08] text-slate-300 hover:text-white'
                                  }`}
                                >
                                  Force DOWN ↓
                                </button>
                              </div>
                            </>
                          );
                        })()}
                      </div>

                      {/* Smooth vs Realistic 2-Option Row */}
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        {(() => {
                          const isSmoothOn = (ctrl.smoothnessMode ?? 'SMOOTH') === 'SMOOTH';
                          const isRealisticOn = (ctrl.candleSizeMode ?? 'REALISTIC') === 'REALISTIC';
                          return (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                data-testid={`otc-smooth-${sym}-SMOOTH`}
                                onClick={() =>
                                  void handlePatchOtcControl(
                                    sym,
                                    { smoothnessMode: isSmoothOn ? 'NORMAL' : 'SMOOTH' },
                                    `${asset.pair} Smooth mode turned ${isSmoothOn ? 'OFF' : 'ON'}.`
                                  )
                                }
                                className={`px-3 py-2 rounded-lg text-[11px] font-semibold border flex items-center justify-between transition-colors cursor-pointer ${
                                  isSmoothOn
                                    ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                                    : 'bg-[#0b0e11] border-white/[0.08] text-slate-400 hover:text-white'
                                }`}
                              >
                                <span>Smooth</span>
                                <span
                                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                    isSmoothOn
                                      ? 'bg-sky-500/25 text-sky-200'
                                      : 'bg-white/[0.06] text-slate-400'
                                  }`}
                                >
                                  {isSmoothOn ? 'ON' : 'OFF'}
                                </span>
                              </button>

                              <button
                                type="button"
                                disabled={busy}
                                data-testid={`otc-size-${sym}-REALISTIC`}
                                onClick={() =>
                                  void handlePatchOtcControl(
                                    sym,
                                    { candleSizeMode: isRealisticOn ? 'MEDIUM' : 'REALISTIC' },
                                    `${asset.pair} Realistic candle style turned ${isRealisticOn ? 'OFF' : 'ON'}.`
                                  )
                                }
                                className={`px-3 py-2 rounded-lg text-[11px] font-semibold border flex items-center justify-between transition-colors cursor-pointer ${
                                  isRealisticOn
                                    ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                                    : 'bg-[#0b0e11] border-white/[0.08] text-slate-400 hover:text-white'
                                }`}
                              >
                                <span>Realistic</span>
                                <span
                                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                    isRealisticOn
                                      ? 'bg-emerald-500/25 text-emerald-200'
                                      : 'bg-white/[0.06] text-slate-400'
                                  }`}
                                >
                                  {isRealisticOn ? 'ON' : 'OFF'}
                                </span>
                              </button>
                            </>
                          );
                        })()}
                      </div>

                      {/* Bias Strength & SR/TR Mode */}
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div className="flex items-center gap-2.5">
                          <span className="text-[11px] font-medium text-slate-400">
                            Steering Strength:
                          </span>
                          <div className="flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map((lvl) => (
                              <button
                                key={lvl}
                                type="button"
                                disabled={busy}
                                data-testid={`otc-strength-${sym}-${lvl}`}
                                onClick={() =>
                                  void handlePatchOtcControl(
                                    sym,
                                    { biasStrength: lvl },
                                    `${asset.pair} steering strength set to Level ${lvl}.`
                                  )
                                }
                                className={`w-7 h-7 rounded-md text-xs font-mono font-bold border cursor-pointer ${
                                  ctrl.biasStrength === lvl
                                    ? 'bg-[#00c853] border-[#00c853] text-[#04140a]'
                                    : 'bg-[#0b0e11] border-white/[0.09] text-slate-300 hover:text-white'
                                }`}
                              >
                                {lvl}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-medium text-slate-400">
                            SR/TR Mode:
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            data-testid={`otc-srtr-${sym}`}
                            onClick={() =>
                              void handlePatchOtcControl(
                                sym,
                                { srtrMode: !Boolean(ctrl.srtrMode) },
                                `${asset.pair} SR/TR Mode ${!Boolean(ctrl.srtrMode) ? 'enabled (S/R + Trendline 3–4 touch breakouts)' : 'disabled'}.`
                              )
                            }
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                              ctrl.srtrMode
                                ? 'bg-[#00c853]/20 border-[#00c853] text-[#00c853]'
                                : 'bg-[#0b0e11] border-white/[0.1] text-slate-400 hover:text-white'
                            }`}
                          >
                            {ctrl.srtrMode ? 'SR/TR: ON' : 'SR/TR: OFF'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* All Market Percentages */}
          {activeTab === 'payouts' && (
            <form
              onSubmit={(e) => void handleSavePayouts(e)}
              className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-5 sm:p-6 flex flex-col gap-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2
                    className="text-lg font-bold text-white"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    All Market Payout Percentages
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Edit payout return percentages (10% – 99%) individually per market or apply a single rate across all markets.
                  </p>
                </div>

                {/* Quick Apply to All Markets */}
                <div className="flex items-center gap-2 bg-[#0b0e11] border border-white/[0.08] rounded-xl px-3 py-2">
                  <span className="text-xs text-slate-300 whitespace-nowrap">All Markets:</span>
                  <div className="flex items-center bg-[#151a21] border border-white/[0.1] rounded-lg px-2.5 h-8 w-20">
                    <input
                      type="number"
                      min={10}
                      max={99}
                      step={1}
                      data-testid="bulk-payout-input"
                      value={bulkPayout}
                      onChange={(e) => setBulkPayout(e.target.value)}
                      className="w-full bg-transparent text-xs font-mono tabular-nums font-bold text-[#00c853] focus:outline-none text-right"
                    />
                    <Percent className="w-3 h-3 text-slate-400 ml-1 shrink-0" />
                  </div>
                  <button
                    type="button"
                    data-testid="apply-bulk-payout-btn"
                    onClick={handleApplyBulkPayout}
                    className="px-2.5 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    Apply to All
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {ASSETS.map((asset) => {
                  const sym = asset.symbol as AssetSymbol;
                  const val = payoutDraft[sym] ?? String(asset.payoutPercent);
                  return (
                    <div
                      key={sym}
                      className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <CurrencyPairBadge base={asset.base} quote={asset.quote} size="sm" />
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-white truncate">{asset.pair}</div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {asset.category} · {asset.name}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="flex items-center bg-[#151a21] border border-white/[0.1] focus-within:border-[#00c853]/60 rounded-lg px-3 h-10 w-24">
                          <input
                            type="number"
                            min={10}
                            max={99}
                            step={1}
                            aria-label={`${asset.pair} payout percentage`}
                            data-testid={`payout-input-${sym}`}
                            value={val}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setPayoutDraft((prev) => ({
                                ...prev,
                                [sym]: nextVal,
                              }));
                            }}
                            className="w-full bg-transparent text-sm font-mono tabular-nums font-bold text-[#00c853] focus:outline-none text-right"
                          />
                          <Percent className="w-3.5 h-3.5 text-slate-400 ml-1 shrink-0" />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingPayouts}
                  data-testid="save-payouts-btn"
                  className="px-5 h-11 rounded-xl bg-[#00c853] hover:bg-[#00db5b] disabled:opacity-50 text-[#04140a] font-bold text-sm cursor-pointer"
                >
                  {savingPayouts ? 'Saving Market Percentages...' : 'Save All Market Percentages'}
                </button>
              </div>
            </form>
          )}

          {/* Top 20 Leaderboard Editor */}
          {activeTab === 'leaderboard' && (() => {
            const rankOrderById = new Map<string, number>();
            [...lbDraft.customEntries]
              .sort((a, b) => b.netProfit - a.netProfit)
              .forEach((item, idx) => {
                rankOrderById.set(item.id, idx + 1);
              });

            return (
              <form
                onSubmit={(e) => void handleSaveLeaderboard(e)}
                data-testid="admin-leaderboard-section"
                className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-5 sm:p-6 flex flex-col gap-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <Trophy className="w-5 h-5 text-amber-400" />
                      <h2
                        className="text-lg font-bold text-white"
                        style={{ fontFamily: 'var(--font-display)' }}
                      >
                        Top 20 Leaderboard Editor
                      </h2>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 tabular-nums">
                        {lbDraft.customEntries.length} / {MAX_ADMIN_LEADERBOARD_ENTRIES} Traders
                      </span>
                      {lbDirty && (
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                          Unsaved changes
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      Set up to 20 custom Top Leaderboard traders (Name, Country Flag/Logo, and 24h Profit Balance) while keeping the existing Automatic 24h Live System active.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="add-lb-trader-btn"
                      disabled={lbDraft.customEntries.length >= MAX_ADMIN_LEADERBOARD_ENTRIES}
                      onClick={handleAddLeaderboardRow}
                      className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-45 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Trader</span>
                    </button>

                    <button
                      type="button"
                      data-testid="fill-lb-top20-btn"
                      onClick={handleFillSampleTop20}
                      className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-xs font-semibold text-amber-300 cursor-pointer"
                    >
                      <Award className="w-3.5 h-3.5" />
                      <span>Auto-Fill 20 Traders</span>
                    </button>

                    <button
                      type="button"
                      data-testid="sort-lb-btn"
                      disabled={lbDraft.customEntries.length < 2}
                      onClick={handleSortLeaderboardDraft}
                      className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-xs font-semibold text-slate-200 cursor-pointer"
                    >
                      <span>Sort by Profit</span>
                    </button>

                    {lbDraft.customEntries.length > 0 && (
                      <button
                        type="button"
                        data-testid="clear-lb-btn"
                        onClick={handleClearLeaderboardDraft}
                        className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-xs font-semibold text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Clear</span>
                      </button>
                    )}

                    <button
                      type="submit"
                      disabled={savingLeaderboard}
                      data-testid="save-lb-btn"
                      className="inline-flex items-center gap-1.5 px-4 h-9 rounded-xl bg-[#00c853] hover:bg-[#00db5b] disabled:opacity-50 text-[#04140a] font-bold text-xs cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{savingLeaderboard ? 'Saving...' : 'Save Leaderboard'}</span>
                    </button>
                  </div>
                </div>

                {/* Dual Mode Toggles */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-bold text-white flex items-center gap-2">
                        <span>Custom Top 20 Entries</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                            lbDraft.enabled
                              ? 'bg-[#00c853]/15 text-[#00c853]'
                              : 'bg-slate-700/60 text-slate-300'
                          }`}
                        >
                          {lbDraft.enabled ? 'ON' : 'OFF'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">
                        Turn ON to display your custom Top 20 traders (name, country logo, and profit) on the terminal Leaderboard.
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="toggle-lb-enabled-btn"
                      aria-pressed={lbDraft.enabled}
                      onClick={() => {
                        setLbDraft((prev) => ({ ...prev, enabled: !prev.enabled }));
                        setLbDirty(true);
                      }}
                      className={`px-4 h-9 rounded-xl text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                        lbDraft.enabled
                          ? 'bg-[#00c853] text-[#04140a]'
                          : 'bg-white/[0.08] text-slate-300 hover:text-white'
                      }`}
                    >
                      {lbDraft.enabled ? 'Active' : 'Enable'}
                    </button>
                  </div>

                  <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-bold text-white flex items-center gap-2">
                        <span>Automatic Live Leaderboard System</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                            lbDraft.mergeWithAutomatic
                              ? 'bg-sky-500/20 text-sky-300'
                              : 'bg-slate-700/60 text-slate-300'
                          }`}
                        >
                          {lbDraft.mergeWithAutomatic ? 'ACTIVE' : 'CUSTOM ONLY'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">
                        Keep ON so real user live trades & 24h UTC automatic rankings stay active alongside your custom Top 20 list.
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="toggle-lb-automerge-btn"
                      aria-pressed={lbDraft.mergeWithAutomatic}
                      onClick={() => {
                        setLbDraft((prev) => ({
                          ...prev,
                          mergeWithAutomatic: !prev.mergeWithAutomatic,
                        }));
                        setLbDirty(true);
                      }}
                      className={`px-4 h-9 rounded-xl text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                        lbDraft.mergeWithAutomatic
                          ? 'bg-sky-500 text-[#041421]'
                          : 'bg-white/[0.08] text-slate-300 hover:text-white'
                      }`}
                    >
                      {lbDraft.mergeWithAutomatic ? 'Keep ON' : 'Custom Only'}
                    </button>
                  </div>
                </div>

                {/* Visible Leaderboard Positions Limit (default Top 15) */}
                <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-bold text-white flex items-center gap-2">
                      <span>Visible Leaderboard Positions</span>
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-amber-500/15 text-amber-300 tabular-nums">
                        Top {lbDraft.maxDisplayCount ?? DEFAULT_LEADERBOARD_DISPLAY_LIMIT}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      Default shows up to Top {DEFAULT_LEADERBOARD_DISPLAY_LIMIT} profitable traders on the terminal leaderboard. Increase here to display more positions (1–{MAX_LEADERBOARD_DISPLAY_LIMIT}).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {[10, 15, 20, 50].map((preset) => {
                      const active =
                        (lbDraft.maxDisplayCount ?? DEFAULT_LEADERBOARD_DISPLAY_LIMIT) === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          data-testid={`lb-limit-preset-${preset}`}
                          onClick={() => {
                            setLbDraft((prev) => ({ ...prev, maxDisplayCount: preset }));
                            setLbDirty(true);
                          }}
                          className={`px-2.5 h-8 rounded-lg text-xs font-bold tabular-nums cursor-pointer transition-colors ${
                            active
                              ? 'bg-amber-400 text-[#1b1200]'
                              : 'bg-white/[0.07] text-slate-300 hover:bg-white/[0.14] hover:text-white'
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                    <input
                      type="number"
                      min={1}
                      max={MAX_LEADERBOARD_DISPLAY_LIMIT}
                      step={1}
                      aria-label="Visible leaderboard positions limit"
                      data-testid="lb-max-display-input"
                      value={lbDraft.maxDisplayCount ?? DEFAULT_LEADERBOARD_DISPLAY_LIMIT}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        const nextLimit = Number.isFinite(raw)
                          ? Math.min(MAX_LEADERBOARD_DISPLAY_LIMIT, Math.max(1, Math.floor(raw)))
                          : DEFAULT_LEADERBOARD_DISPLAY_LIMIT;
                        setLbDraft((prev) => ({ ...prev, maxDisplayCount: nextLimit }));
                        setLbDirty(true);
                      }}
                      className="w-16 h-8 px-2 rounded-lg bg-[#151a21] border border-white/[0.14] text-xs font-bold font-mono tabular-nums text-white text-center focus:outline-none focus:border-amber-400/60"
                    />
                  </div>
                </div>

                {/* Trader Rows */}
                {lbDraft.customEntries.length === 0 ? (
                  <div className="bg-[#0b0e11] border border-dashed border-white/[0.12] rounded-xl p-8 text-center flex flex-col items-center gap-3">
                    <Trophy className="w-8 h-8 text-slate-500" />
                    <div className="text-sm font-semibold text-white">
                      No custom Top 20 traders configured yet
                    </div>
                    <p className="text-xs text-slate-400 max-w-md">
                      Right now the leaderboard runs purely on the automatic 24h live system. Click &quot;Auto-Fill 20 Traders&quot; or &quot;Add Trader&quot; to customize names, country flags, and profits.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    <div className="hidden lg:grid grid-cols-[56px_220px_1fr_190px_44px] gap-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>Rank</span>
                      <span>Country Logo</span>
                      <span>Trader User Name</span>
                      <span>Profit Balance (USD)</span>
                      <span className="text-right">Del</span>
                    </div>

                    {lbDraft.customEntries.map((row, idx) => {
                      const rankPos = rankOrderById.get(row.id) ?? idx + 1;
                      const rankBadgeClass =
                        rankPos === 1
                          ? 'bg-amber-400/20 text-amber-300 border-amber-400/40'
                          : rankPos === 2
                            ? 'bg-slate-300/20 text-slate-200 border-slate-300/40'
                            : rankPos === 3
                              ? 'bg-orange-400/20 text-orange-300 border-orange-400/40'
                              : 'bg-white/[0.06] text-slate-300 border-white/[0.1]';

                      return (
                        <div
                          key={row.id}
                          data-testid={`lb-row-${idx}`}
                          className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-3 grid grid-cols-1 lg:grid-cols-[56px_220px_1fr_190px_44px] gap-3 items-center"
                        >
                          <div className="flex items-center justify-between lg:justify-start">
                            <span
                              className={`inline-flex items-center justify-center w-10 h-8 rounded-lg border text-xs font-bold tabular-nums ${rankBadgeClass}`}
                            >
                              #{rankPos}
                            </span>
                            <button
                              type="button"
                              aria-label={`Remove trader ${idx + 1}`}
                              onClick={() => handleRemoveLeaderboardRow(row.id)}
                              className="lg:hidden w-8 h-8 rounded-lg bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {/* Country Flag Preview + Selector */}
                          <div className="flex items-center gap-2.5 bg-[#151a21] border border-white/[0.08] rounded-lg px-2.5 h-10">
                            <CountryFlagCircle code={row.country} className="w-6 h-6" />
                            <select
                              aria-label={`Row ${idx + 1} country`}
                              data-testid={`lb-row-country-${idx}`}
                              value={row.country}
                              onChange={(e) =>
                                handleUpdateLeaderboardRow(row.id, { country: e.target.value })
                              }
                              className="w-full bg-transparent text-xs font-medium text-white focus:outline-none cursor-pointer"
                            >
                              {LEADERBOARD_COUNTRY_OPTIONS.map((opt) => (
                                <option
                                  key={opt.code}
                                  value={opt.code}
                                  className="bg-[#151a21] text-white"
                                >
                                  {opt.name} ({opt.code})
                                </option>
                              ))}
                            </select>
                          </div>

                          {/* Trader User Name */}
                          <input
                            type="text"
                            maxLength={40}
                            aria-label={`Row ${idx + 1} trader name`}
                            data-testid={`lb-row-name-${idx}`}
                            value={row.traderName}
                            placeholder="Trader Name or #UserID"
                            onChange={(e) =>
                              handleUpdateLeaderboardRow(row.id, { traderName: e.target.value })
                            }
                            className="w-full bg-[#151a21] border border-white/[0.08] focus:border-[#00c853]/60 rounded-lg px-3 h-10 text-sm font-semibold text-white placeholder:text-slate-500 focus:outline-none"
                          />

                          {/* Profit Balance */}
                          <div className="flex items-center bg-[#151a21] border border-white/[0.08] focus-within:border-[#00c853]/60 rounded-lg px-3 h-10">
                            <span className="text-xs font-bold text-[#00c853] mr-1">$</span>
                            <input
                              type="number"
                              min={0}
                              max={9999999.99}
                              step="0.01"
                              aria-label={`Row ${idx + 1} profit balance`}
                              data-testid={`lb-row-profit-${idx}`}
                              value={Number.isFinite(row.netProfit) ? String(row.netProfit) : '0'}
                              onChange={(e) => {
                                const parsed = e.target.value === '' ? 0 : Number(e.target.value);
                                handleUpdateLeaderboardRow(row.id, {
                                  netProfit: Number.isFinite(parsed) ? parsed : 0,
                                });
                              }}
                              className="w-full bg-transparent text-sm font-mono tabular-nums font-bold text-[#00c853] focus:outline-none text-right"
                            />
                          </div>

                          {/* Delete Row */}
                          <button
                            type="button"
                            aria-label={`Remove trader ${idx + 1}`}
                            data-testid={`lb-row-delete-${idx}`}
                            onClick={() => handleRemoveLeaderboardRow(row.id)}
                            className="hidden lg:flex w-10 h-10 rounded-lg bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 border border-rose-500/20 items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.07]">
                  <span className="text-xs text-slate-400">
                    Entries automatically rank highest-to-lowest by Profit Balance when saved.
                  </span>
                  <button
                    type="submit"
                    disabled={savingLeaderboard}
                    className="px-5 h-11 rounded-xl bg-[#00c853] hover:bg-[#00db5b] disabled:opacity-50 text-[#04140a] font-bold text-sm cursor-pointer"
                  >
                    {savingLeaderboard ? 'Saving Leaderboard...' : 'Save Leaderboard Changes'}
                  </button>
                </div>
              </form>
            );
          })()}

          {/* Registered Traders Directory */}
          {activeTab === 'traders' && (
            <div
              data-testid="admin-traders-section"
              className="bg-[#151a21] border border-white/[0.08] rounded-2xl overflow-hidden flex flex-col"
            >
              <div className="p-4 sm:p-5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2
                    className="text-lg font-bold text-white"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Registered Trader Accounts ({traders.length})
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Every signed-up user account, email, live &amp; demo balance, trading activity, and KYC verification status.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <div className="inline-flex items-center rounded-xl bg-[#0b0e11] border border-white/[0.09] p-0.5 text-[11px] font-semibold">
                    <button
                      type="button"
                      data-testid="admin-traders-filter-all"
                      onClick={() => setTraderBalanceFilter('all')}
                      className={`px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                        traderBalanceFilter === 'all'
                          ? 'bg-white/[0.12] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      data-testid="admin-traders-filter-funded"
                      onClick={() => setTraderBalanceFilter('funded')}
                      className={`px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                        traderBalanceFilter === 'funded'
                          ? 'bg-[#00c853]/20 text-[#00c853]'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Funded only
                    </button>
                  </div>

                  <select
                    aria-label="Sort traders"
                    data-testid="admin-traders-sort"
                    value={traderSortBy}
                    onChange={(e) =>
                      setTraderSortBy(e.target.value as 'live_desc' | 'newest' | 'demo_desc')
                    }
                    className="bg-[#0b0e11] border border-white/[0.09] focus:border-[#00c853]/60 rounded-xl px-2.5 h-10 text-xs text-slate-200 focus:outline-none cursor-pointer"
                  >
                    <option value="live_desc">Highest Live Balance</option>
                    <option value="newest">Newest Joined</option>
                    <option value="demo_desc">Highest Demo Balance</option>
                  </select>

                  <div className="flex items-center bg-[#0b0e11] border border-white/[0.09] focus-within:border-[#00c853]/60 rounded-xl px-3 h-10 w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 mr-2 shrink-0" />
                    <input
                      type="text"
                      value={traderSearch}
                      onChange={(e) => setTraderSearch(e.target.value)}
                      data-testid="admin-traders-search"
                      placeholder="Search name, Gmail, country..."
                      className="w-full bg-transparent text-xs text-white placeholder:text-slate-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {supabaseAdminSync && !supabaseAdminSync.syncReady && (
                <div
                  data-testid="admin-traders-supabase-sync-warning"
                  className="mx-4 sm:mx-5 mt-4 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100 flex items-start gap-2.5"
                >
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <span>
                    <strong className="font-semibold text-white">
                      Showing saved account snapshot.
                    </strong>{' '}
                    Live Supabase profile sync is disabled on this server (
                    {supabaseAdminSync.rlsBlocked
                      ? `key type "${supabaseAdminSync.keyKind}" cannot read RLS-protected profiles`
                      : 'server key not configured'}
                    ). Set <code className="font-mono text-amber-200">SUPABASE_SERVICE_ROLE_KEY</code>{' '}
                    (or <code className="font-mono text-amber-200">SUPABASE_SECRET_KEY</code>) to your{' '}
                    <code className="font-mono text-amber-200">sb_secret_*</code> /{' '}
                    <code className="font-mono text-amber-200">service_role</code> key in server
                    environment variables and redeploy to pull newer Supabase balances.
                  </span>
                </div>
              )}

              {(() => {
                const totalLiveBalance = traders.reduce(
                  (sum, t) => sum + (Number.isFinite(t.liveBalance) ? t.liveBalance : 0),
                  0
                );
                const totalDemoBalance = traders.reduce(
                  (sum, t) => sum + (Number.isFinite(t.demoBalance) ? t.demoBalance : 0),
                  0
                );
                const fundedCount = traders.filter((t) => t.liveBalance > 0).length;

                const searched = filterAdminTraders(traders, traderSearch);
                const filtered =
                  traderBalanceFilter === 'funded'
                    ? searched.filter((t) => t.liveBalance > 0)
                    : searched;
                const visibleTraders = [...filtered].sort((a, b) => {
                  if (traderSortBy === 'live_desc') {
                    if (b.liveBalance !== a.liveBalance) return b.liveBalance - a.liveBalance;
                    return b.createdAt - a.createdAt;
                  }
                  if (traderSortBy === 'demo_desc') {
                    if (b.demoBalance !== a.demoBalance) return b.demoBalance - a.demoBalance;
                    return b.createdAt - a.createdAt;
                  }
                  return b.createdAt - a.createdAt;
                });

                const summaryBar = (
                  <div className="px-4 sm:px-5 py-3 border-b border-white/[0.06] grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white/[0.015]">
                    <div className="flex items-center justify-between sm:block">
                      <span className="text-[11px] text-slate-400">Total Live Balance</span>
                      <div
                        data-testid="admin-traders-total-live"
                        className="text-sm sm:text-base font-bold font-mono tabular-nums text-[#00c853]"
                      >
                        {formatCurrency(totalLiveBalance)}
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:block">
                      <span className="text-[11px] text-slate-400">Funded Accounts</span>
                      <div
                        data-testid="admin-traders-funded-count"
                        className="text-sm sm:text-base font-bold font-mono tabular-nums text-white"
                      >
                        {fundedCount} / {traders.length}
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:block">
                      <span className="text-[11px] text-slate-400">Total Demo Balance</span>
                      <div
                        data-testid="admin-traders-total-demo"
                        className="text-sm sm:text-base font-bold font-mono tabular-nums text-slate-200"
                      >
                        {formatCurrency(totalDemoBalance)}
                      </div>
                    </div>
                  </div>
                );

                if (visibleTraders.length === 0) {
                  return (
                    <>
                      {summaryBar}
                      <div className="p-10 text-center text-sm text-slate-400">
                        No registered trader accounts match your current filter.
                      </div>
                    </>
                  );
                }

                return (
                  <>
                    {summaryBar}
                    <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="border-b border-white/[0.07] text-xs font-medium text-slate-400">
                        <tr>
                          <th className="py-3 px-3">Trader</th>
                          <th className="py-3 px-3">Gmail &amp; Contact</th>
                          <th className="py-3 px-3">Device &amp; IP</th>
                          <th className="py-3 px-3 text-right">Balances</th>
                          <th className="py-3 px-3">Activity</th>
                          <th className="py-3 px-3">ID Card / KYC</th>
                          <th className="py-3 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05] text-xs">
                        {visibleTraders.map((trader) => {
                          const busy = actionBusyId === trader.id;
                          return (
                            <tr
                              key={trader.id}
                              data-testid={`admin-trader-row-${trader.id}`}
                              className="hover:bg-white/[0.02]"
                            >
                              <td className="py-3 px-3 whitespace-nowrap">
                                <div className="font-semibold text-white">{trader.fullName}</div>
                                <div
                                  title={`${trader.country} · ${trader.id}`}
                                  className="text-[11px] text-slate-400"
                                >
                                  {trader.country} ·{' '}
                                  <span className="font-mono">
                                    {trader.id.length > 10 ? `${trader.id.slice(0, 8)}…` : trader.id}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 px-3 max-w-[230px]">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    title={trader.email}
                                    className="font-mono text-slate-200 truncate"
                                  >
                                    {trader.email}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyTraderEmail(trader.email)}
                                    aria-label={`Copy email ${trader.email}`}
                                    title="Copy Gmail"
                                    className="p-0.5 rounded text-slate-500 hover:text-white shrink-0 cursor-pointer"
                                  >
                                    {copiedTraderEmail === trader.email ? (
                                      <Check className="w-3 h-3 text-[#00c853]" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                  </button>
                                </div>
                                <div className="text-[11px] text-slate-400 font-mono truncate">
                                  {trader.phone || 'No phone'}
                                </div>
                              </td>
                              <td className="py-3 px-3 max-w-[210px]">
                                <div
                                  title={trader.deviceName || 'Not captured yet'}
                                  className="inline-flex items-center gap-1.5 text-slate-200 max-w-full"
                                >
                                  <Smartphone className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                  <span className="truncate font-medium">
                                    {trader.deviceName || 'Not recorded'}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex items-center gap-1 text-[11px] font-mono text-slate-400 min-w-0">
                                  <Globe className="w-3 h-3 text-emerald-400 shrink-0" />
                                  <span
                                    title={trader.ipAddress || 'IP not captured yet'}
                                    className="truncate"
                                  >
                                    {trader.ipAddress || 'No IP yet'}
                                  </span>
                                  {trader.ipAddress && (
                                    <button
                                      type="button"
                                      onClick={() => handleCopyTraderIp(trader.ipAddress!)}
                                      aria-label={`Copy IP ${trader.ipAddress}`}
                                      title="Copy IP"
                                      className="p-0.5 rounded text-slate-500 hover:text-white shrink-0 cursor-pointer"
                                    >
                                      {copiedTraderIp === trader.ipAddress ? (
                                        <Check className="w-3 h-3 text-[#00c853]" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                <div className="font-bold text-[#00c853]">
                                  Live: {formatCurrency(trader.liveBalance)}
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  Demo: {formatCurrency(trader.demoBalance)}
                                </div>
                              </td>
                              <td className="py-3 px-3 whitespace-nowrap">
                                <div className="font-mono tabular-nums text-slate-200">
                                  {trader.totalTradesCount} trades ({trader.activeMode})
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  Joined {new Date(trader.createdAt).toLocaleDateString()}
                                </div>
                              </td>
                              <td className="py-3 px-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                    trader.kycStatus === 'VERIFIED'
                                      ? 'bg-[#00c853]/15 text-[#00c853]'
                                      : trader.kycStatus === 'PENDING_REVIEW'
                                        ? 'bg-amber-400/15 text-amber-300'
                                        : 'bg-slate-700/60 text-slate-300'
                                  }`}
                                >
                                  {trader.kycStatus === 'VERIFIED' ? (
                                    <CheckCircle2 className="w-3 h-3" />
                                  ) : trader.kycStatus === 'PENDING_REVIEW' ? (
                                    <Clock className="w-3 h-3" />
                                  ) : (
                                    <FileCheck2 className="w-3 h-3" />
                                  )}
                                  <span>{trader.kycStatus}</span>
                                </span>
                                {trader.kycSubmission && (
                                  <div className="text-[11px] text-slate-400 mt-0.5">
                                    {DOCUMENT_TYPE_LABELS[trader.kycSubmission.documentType]} ·{' '}
                                    {trader.kycSubmission.maskedDocumentNumber}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    data-testid={`inspect-trader-${trader.id}`}
                                    onClick={() => void handleInspectTrader(trader)}
                                    className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-200 font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Eye className="w-3 h-3" />
                                    <span>{trader.kycSubmission ? 'View ID' : 'View'}</span>
                                  </button>
                                  {trader.kycStatus === 'PENDING_REVIEW' && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        data-testid={`verify-trader-kyc-${trader.id}`}
                                        onClick={() =>
                                          void handleReviewTraderKyc(trader.id, 'VERIFIED', trader.email)
                                        }
                                        className="px-2.5 py-1.5 rounded-lg bg-[#00c853] hover:bg-[#00e676] disabled:opacity-50 text-[#04140a] font-bold cursor-pointer"
                                      >
                                        Verify
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        data-testid={`reject-trader-kyc-${trader.id}`}
                                        onClick={() =>
                                          void handleReviewTraderKyc(trader.id, 'UNVERIFIED', trader.email)
                                        }
                                        className="px-2.5 py-1.5 rounded-lg bg-[#ff1744]/18 hover:bg-[#ff1744]/30 border border-[#ff1744]/40 disabled:opacity-50 text-[#ff6b81] font-semibold cursor-pointer"
                                      >
                                        Reject
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {/* Deposit Bonus Promo Codes Management */}
          {activeTab === 'bonuses' && (
            <div
              data-testid="admin-bonuses-section"
              className="grid grid-cols-1 lg:grid-cols-5 gap-5"
            >
              {/* Create / Update Bonus Code Form */}
              <form
                onSubmit={(e) => void handleSaveBonusCode(e)}
                className="lg:col-span-2 bg-[#151a21] border border-white/[0.08] rounded-2xl p-4 sm:p-5 flex flex-col gap-4 self-start"
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#00c853]/15 border border-[#00c853]/35 flex items-center justify-center shrink-0">
                    <Tag className="w-5 h-5 text-[#00c853]" />
                  </div>
                  <div>
                    <h2
                      className="text-base sm:text-lg font-bold text-white"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Create Deposit Bonus Code
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                      Every user who enters this promo code receives the exact bonus percentage on top of any deposit method (Crypto, E-Pay, or Bank).
                    </p>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="admin-bonus-code"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5"
                  >
                    Promo Code
                  </label>
                  <input
                    id="admin-bonus-code"
                    data-testid="admin-bonus-code-input"
                    type="text"
                    required
                    minLength={3}
                    maxLength={24}
                    value={promoCodeInput}
                    onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                    placeholder="e.g. VIP50 or BONUS100"
                    className="w-full h-10 rounded-xl bg-[#0b0e11] border border-white/[0.1] focus:border-[#00c853] px-3 text-sm font-mono uppercase text-white placeholder:text-slate-500 placeholder:normal-case outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="admin-bonus-percent"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5"
                  >
                    Bonus Percentage (%)
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 flex items-center bg-[#0b0e11] border border-white/[0.1] focus-within:border-[#00c853] rounded-xl px-3 h-10">
                      <input
                        id="admin-bonus-percent"
                        data-testid="admin-bonus-percent-input"
                        type="number"
                        required
                        min={1}
                        max={500}
                        step="1"
                        value={promoPercentInput}
                        onChange={(e) => setPromoPercentInput(e.target.value)}
                        className="w-full bg-transparent text-sm font-mono tabular-nums font-bold text-[#00c853] outline-none"
                      />
                      <Percent className="w-3.5 h-3.5 text-slate-400 ml-1 shrink-0" />
                    </div>
                    {[20, 50, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setPromoPercentInput(String(pct))}
                        className={`px-2.5 h-10 rounded-xl border text-xs font-mono font-bold cursor-pointer ${
                          promoPercentInput === String(pct)
                            ? 'bg-[#00c853]/20 border-[#00c853]/60 text-[#00c853]'
                            : 'bg-[#0b0e11] border-white/[0.08] text-slate-300 hover:text-white'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="admin-bonus-min"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5"
                  >
                    Minimum Deposit ($)
                  </label>
                  <div className="flex items-center bg-[#0b0e11] border border-white/[0.1] focus-within:border-[#00c853] rounded-xl px-3 h-10">
                    <span className="text-sm font-mono text-slate-400 mr-1.5">$</span>
                    <input
                      id="admin-bonus-min"
                      data-testid="admin-bonus-min-input"
                      type="number"
                      required
                      min={1}
                      max={100000}
                      step="1"
                      value={promoMinDepositInput}
                      onChange={(e) => setPromoMinDepositInput(e.target.value)}
                      className="w-full bg-transparent text-sm font-mono tabular-nums font-semibold text-white outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingBonusCode}
                  data-testid="save-bonus-code-btn"
                  className="w-full h-11 rounded-xl bg-[#00c853] hover:bg-[#00e676] disabled:opacity-50 text-[#04140a] text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>{savingBonusCode ? 'Saving Code...' : 'Save Bonus Promo Code'}</span>
                </button>
              </form>

              {/* Active Bonus Codes List */}
              <div className="lg:col-span-3 bg-[#151a21] border border-white/[0.08] rounded-2xl overflow-hidden flex flex-col">
                <div className="p-4 sm:p-5 border-b border-white/[0.07] flex items-center justify-between gap-3">
                  <div>
                    <h3
                      className="text-base sm:text-lg font-bold text-white"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Deposit Bonus Codes ({bonusCodes.length})
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Share active codes with traders. Pause or delete any promo code anytime.
                    </p>
                  </div>
                </div>

                {bonusCodes.length === 0 ? (
                  <div
                    data-testid="admin-bonuses-empty"
                    className="p-10 text-center text-sm text-slate-400"
                  >
                    No bonus promo codes created yet. Create a code like VIP50 or BONUS100 on the left.
                  </div>
                ) : (
                  <div data-testid="admin-bonuses-list" className="divide-y divide-white/[0.06]">
                    {bonusCodes.map((item) => {
                      const busy = actionBusyId === item.id;
                      return (
                        <div
                          key={item.id}
                          data-testid={`admin-bonus-row-${item.id}`}
                          className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 hover:bg-white/[0.02]"
                        >
                          <div className="flex flex-col gap-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2.5 py-1 rounded-lg bg-[#0b0e11] border border-white/[0.1] font-mono text-sm font-bold text-white">
                                {item.code}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-[#00c853]/18 border border-[#00c853]/35 text-[#00e676] text-xs font-bold font-mono tabular-nums">
                                +{item.bonusPercent}% BONUS
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${
                                  item.enabled
                                    ? 'bg-[#00c853]/15 text-[#00c853]'
                                    : 'bg-slate-700/60 text-slate-300'
                                }`}
                              >
                                {item.enabled ? 'ACTIVE' : 'PAUSED'}
                              </span>
                            </div>
                            <div className="text-xs text-slate-400 font-mono tabular-nums">
                              Min Deposit: {formatCurrency(item.minDeposit)} · All Payment Methods
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={busy}
                              data-testid={`toggle-bonus-code-${item.id}`}
                              onClick={() => void handleToggleBonusCode(item)}
                              aria-label={`${item.enabled ? 'Pause' : 'Activate'} bonus code ${item.code}`}
                              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                                item.enabled
                                  ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/35 text-amber-200'
                                  : 'bg-[#00c853]/15 hover:bg-[#00c853]/25 border-[#00c853]/40 text-[#00c853]'
                              }`}
                            >
                              <Power className="w-3.5 h-3.5" />
                              <span>{item.enabled ? 'Pause' : 'Activate'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={busy}
                              data-testid={`delete-bonus-code-${item.id}`}
                              onClick={() => void handleDeleteBonusCode(item)}
                              aria-label={`Delete bonus code ${item.code}`}
                              className="p-2 rounded-lg bg-[#ff1744]/15 hover:bg-[#ff1744]/30 border border-[#ff1744]/35 text-[#ff6b81] disabled:opacity-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Broadcast Notification Message Center (Desktop & Phone) */}
          {activeTab === 'notifications' && (
            <div
              data-testid="admin-notifications-section"
              className="grid grid-cols-1 lg:grid-cols-5 gap-5"
            >
              {/* Composer */}
              <form
                onSubmit={handleSendBroadcastNotification}
                className="lg:col-span-2 bg-[#151a21] border border-white/[0.08] rounded-2xl p-4 sm:p-5 flex flex-col gap-4 self-start"
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#ff5238]/15 border border-[#ff5238]/35 flex items-center justify-center shrink-0">
                    <Megaphone className="w-5 h-5 text-[#ff5238]" />
                  </div>
                  <div>
                    <h2
                      className="text-base sm:text-lg font-bold text-white"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Send Notification to All Users
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                      Broadcast alerts immediately appear inside every trader&apos;s Notification Bell on Desktop &amp; Phone.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                    Priority / Category
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        {
                          id: 'INFO',
                          label: 'Info',
                          activeCls:
                            'bg-sky-500/20 border-sky-400/60 text-sky-200',
                        },
                        {
                          id: 'IMPORTANT',
                          label: 'Important',
                          activeCls:
                            'bg-[#ff5238]/20 border-[#ff5238]/60 text-rose-200',
                        },
                        {
                          id: 'PROMO',
                          label: 'Promo',
                          activeCls:
                            'bg-[#00c853]/20 border-[#00c853]/60 text-emerald-200',
                        },
                      ] as const
                    ).map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        data-testid={`notif-category-${cat.id}`}
                        onClick={() => setNotifCategory(cat.id)}
                        className={`py-2 px-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                          notifCategory === cat.id
                            ? cat.activeCls
                            : 'bg-[#0b0e11] border-white/[0.08] text-slate-400 hover:text-white'
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="admin-notif-title"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5"
                  >
                    Notification Title
                  </label>
                  <input
                    id="admin-notif-title"
                    data-testid="admin-notif-title-input"
                    type="text"
                    required
                    minLength={2}
                    maxLength={90}
                    value={notifTitle}
                    onChange={(e) => setNotifTitle(e.target.value)}
                    placeholder="e.g. Fast Deposit & Bonus Active"
                    className="w-full h-10 rounded-xl bg-[#0b0e11] border border-white/[0.1] focus:border-[#00c853] px-3 text-sm text-white placeholder:text-slate-500 outline-none"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="admin-notif-message"
                      className="text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                    >
                      Message Body
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {notifMessage.length}/600
                    </span>
                  </div>
                  <textarea
                    id="admin-notif-message"
                    data-testid="admin-notif-message-input"
                    required
                    minLength={3}
                    maxLength={600}
                    rows={4}
                    value={notifMessage}
                    onChange={(e) => setNotifMessage(e.target.value)}
                    placeholder="Write announcement for all traders..."
                    className="w-full rounded-xl bg-[#0b0e11] border border-white/[0.1] focus:border-[#00c853] p-3 text-sm text-white placeholder:text-slate-500 outline-none resize-y min-h-[104px]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={sendingNotif}
                  data-testid="send-admin-notification-btn"
                  className="w-full h-11 rounded-xl bg-[#00c853] hover:bg-[#00e676] disabled:opacity-50 text-[#04140a] text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {sendingNotif ? 'Broadcasting...' : 'Send Notification to All Users'}
                  </span>
                </button>
              </form>

              {/* Broadcast History */}
              <div className="lg:col-span-3 bg-[#151a21] border border-white/[0.08] rounded-2xl overflow-hidden flex flex-col">
                <div className="p-4 sm:p-5 border-b border-white/[0.07] flex items-center justify-between gap-3">
                  <div>
                    <h3
                      className="text-base sm:text-lg font-bold text-white"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Active User Broadcasts ({notifications.length})
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Every notification below is live for all desktop &amp; phone accounts.
                    </p>
                  </div>
                </div>

                {notifications.length === 0 ? (
                  <div
                    data-testid="admin-notifications-empty"
                    className="p-10 text-center text-sm text-slate-400"
                  >
                    No broadcast messages sent yet. Use the form to push your first notification to all traders.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {notifications.map((item) => {
                      const catCls =
                        item.category === 'IMPORTANT'
                          ? 'bg-[#ff5238]/18 text-[#ff6b81] border-[#ff5238]/35'
                          : item.category === 'PROMO'
                            ? 'bg-[#00c853]/18 text-[#00e676] border-[#00c853]/35'
                            : 'bg-sky-500/15 text-sky-300 border-sky-400/30';
                      return (
                        <div
                          key={item.id}
                          data-testid={`admin-notif-row-${item.id}`}
                          className="p-4 sm:p-5 flex flex-col gap-2 hover:bg-white/[0.02]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wider ${catCls}`}
                              >
                                {item.category}
                              </span>
                              <span className="text-sm font-bold text-white">
                                {item.title}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-slate-400 font-mono">
                                {new Date(item.createdAt).toLocaleString()}
                              </span>
                              <button
                                type="button"
                                disabled={actionBusyId === item.id}
                                data-testid={`delete-admin-notif-${item.id}`}
                                onClick={() => void handleDeleteBroadcastNotification(item.id)}
                                title="Remove notification"
                                className="p-1.5 rounded-lg bg-[#ff1744]/15 hover:bg-[#ff1744]/30 border border-[#ff1744]/35 text-[#ff6b81] disabled:opacity-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">
                            {item.message}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Email & OTP Alerts Outbox */}
          {activeTab === 'emails' && (
            <div
              data-testid="admin-emails-section"
              className="flex flex-col gap-5"
            >
              {/* Gmail OTP Security Controls */}
              <div
                data-testid="admin-otp-controls-card"
                className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-4 sm:p-5 flex flex-col gap-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <ShieldCheck className="w-5 h-5 text-[#00c853] shrink-0 mt-0.5" />
                    <div>
                      <h2
                        className="text-base font-bold text-white"
                        style={{ fontFamily: 'var(--font-display)' }}
                      >
                        Gmail OTP Verification Controls
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                        Turn Gmail OTP ON or OFF anytime. When OFF, users sign in and submit withdrawals directly without needing a Gmail OTP code or SMTP secrets.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Lock className="w-4 h-4 text-sky-400 shrink-0" />
                        <span className="text-sm font-bold text-white">Login Gmail OTP</span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">
                        {otpSettings.loginOtpEnabled
                          ? 'ON — Users must verify a 6-digit Gmail OTP after password login.'
                          : 'OFF — Users sign in directly with email and password.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={otpSettings.loginOtpEnabled}
                      disabled={savingOtpSettings}
                      data-testid="toggle-login-otp-btn"
                      onClick={() => void handleToggleOtpSetting('loginOtpEnabled')}
                      className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                        otpSettings.loginOtpEnabled
                          ? 'bg-[#00c853]/15 border-[#00c853]/40 text-[#00c853]'
                          : 'bg-white/[0.04] border-white/[0.12] text-slate-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{otpSettings.loginOtpEnabled ? 'ON' : 'OFF'}</span>
                    </button>
                  </div>

                  <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <ArrowUpFromLine className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span className="text-sm font-bold text-white">Withdrawal Gmail OTP</span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">
                        {otpSettings.withdrawOtpEnabled
                          ? 'ON — Users must verify a 6-digit Gmail OTP before withdrawing.'
                          : 'OFF — Users submit withdrawal requests directly without OTP.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={otpSettings.withdrawOtpEnabled}
                      disabled={savingOtpSettings}
                      data-testid="toggle-withdraw-otp-btn"
                      onClick={() => void handleToggleOtpSetting('withdrawOtpEnabled')}
                      className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                        otpSettings.withdrawOtpEnabled
                          ? 'bg-[#00c853]/15 border-[#00c853]/40 text-[#00c853]'
                          : 'bg-white/[0.04] border-white/[0.12] text-slate-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{otpSettings.withdrawOtpEnabled ? 'ON' : 'OFF'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div
                className={`border rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 ${
                  emailStatus?.configured
                    ? 'bg-[#00c853]/10 border-[#00c853]/30'
                    : 'bg-amber-500/10 border-amber-400/35'
                }`}
              >
                <div className="flex items-start gap-3">
                  <MailCheck
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      emailStatus?.configured ? 'text-[#00c853]' : 'text-amber-300'
                    }`}
                  />
                  <div>
                    <div className="text-sm font-bold text-white">
                      {emailStatus?.configured
                        ? `Live Email Delivery Active (${emailStatus.provider === 'GMAIL_SMTP' ? 'Gmail SMTP' : emailStatus.provider === 'RESEND' ? 'Resend API' : 'Custom SMTP'})`
                        : 'Email Preview Mode Active (Live Gmail Secrets Not Configured Yet)'}
                    </div>
                    <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                      {emailStatus?.configured
                        ? `All Login OTP, Withdraw OTP, Deposit Complete, Pending Withdraw, and Complete Withdraw emails are delivered from ${emailStatus.senderAddress ?? 'configured sender'}.`
                        : 'To deliver real emails to user Gmail inboxes, add GMAIL_USER and a Gmail App Password as GMAIL_APP_PASSWORD (or RESEND_API_KEY) in Netlify Environment Variables (with Functions scope, then redeploy) or AI Studio Secrets. Until configured, generated OTPs appear safely below for testing.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={refreshingEmails}
                  data-testid="refresh-email-outbox-btn"
                  onClick={() => void handleRefreshEmailOutbox()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0b0e11] hover:bg-white/[0.06] border border-white/[0.1] text-xs font-semibold text-white cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshingEmails ? 'animate-spin' : ''}`} />
                  <span>{refreshingEmails ? 'Refreshing...' : 'Refresh Outbox'}</span>
                </button>
              </div>

              <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-white/[0.07] flex items-center justify-between gap-3">
                  <div>
                    <h2
                      className="text-lg font-bold text-white"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Recent OTP &amp; Transaction Email Alerts ({emailOutbox.length})
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Logs every Login OTP, Withdrawal OTP, Deposit Complete, Pending Withdraw, and Complete Withdraw email dispatch.
                    </p>
                  </div>
                </div>

                {emailOutbox.length === 0 ? (
                  <div
                    data-testid="admin-emails-empty"
                    className="p-10 text-center text-sm text-slate-400"
                  >
                    No OTP or transaction emails dispatched yet. Try logging in, requesting a withdrawal, or approving a deposit/withdrawal.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {emailOutbox.map((entry) => {
                      const kindLabel =
                        entry.kind === 'LOGIN_OTP'
                          ? 'Login OTP'
                          : entry.kind === 'WITHDRAW_OTP'
                            ? 'Withdraw OTP'
                            : entry.kind === 'DEPOSIT_COMPLETE'
                              ? 'Deposit Complete'
                              : entry.kind === 'PENDING_WITHDRAW'
                                ? 'Pending Withdraw'
                                : 'Complete Withdraw';
                      const statusCls =
                        entry.deliveryMode === 'SENT'
                          ? 'bg-[#00c853]/15 text-[#00c853]'
                          : entry.deliveryMode === 'FAILED'
                            ? 'bg-[#ff1744]/15 text-[#ff6b81]'
                            : 'bg-amber-400/15 text-amber-300';
                      return (
                        <div
                          key={entry.id}
                          data-testid={`email-outbox-row-${entry.id}`}
                          className="p-4 sm:p-5 flex flex-col gap-2 hover:bg-white/[0.02]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2 py-0.5 rounded-md bg-white/[0.08] text-white text-[11px] font-bold">
                                {kindLabel}
                              </span>
                              <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${statusCls}`}>
                                {entry.deliveryMode === 'SENT'
                                  ? `SENT (${entry.provider})`
                                  : entry.deliveryMode === 'FAILED'
                                    ? 'FAILED'
                                    : 'PREVIEW ONLY'}
                              </span>
                              <span className="text-xs font-mono text-slate-300">
                                To: {entry.to}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-400 font-mono">
                              {new Date(entry.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <div className="text-sm font-semibold text-white">{entry.subject}</div>
                          <pre className="text-xs text-slate-300 bg-[#0b0e11] border border-white/[0.06] rounded-xl p-3 whitespace-pre-wrap font-sans leading-relaxed">
                            {entry.messagePreview}
                          </pre>
                          {entry.errorMessage && (
                            <div className="text-xs text-[#ff6b81]">
                              Delivery Error: {entry.errorMessage}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Affiliate Partners Management */}
          {activeTab === 'affiliates' && (
            <div data-testid="admin-affiliates-section" className="flex flex-col gap-5">
              {/* Affiliate Summary Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-4">
                  <div className="text-xs text-slate-400">Active Partners</div>
                  <div
                    data-testid="admin-aff-total-partners"
                    className="text-2xl font-bold font-mono tabular-nums text-white mt-1.5"
                  >
                    {affiliateData?.summary.totalPartners ?? 0}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                    {affiliateData?.summary.activePartners ?? 0} active · {affDefaultModel} default
                  </div>
                </div>

                <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-4">
                  <div className="text-xs text-slate-400">Referred FTDs</div>
                  <div
                    data-testid="admin-aff-total-ftds"
                    className="text-2xl font-bold font-mono tabular-nums text-[#00c853] mt-1.5"
                  >
                    {affiliateData?.summary.totalFtds ?? 0}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                    {affiliateData?.summary.totalClicks ?? 0} clicks ·{' '}
                    {affiliateData?.summary.totalRegistrations ?? 0} signups
                  </div>
                </div>

                <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-4">
                  <div className="text-xs text-slate-400">Total Commissions</div>
                  <div
                    data-testid="admin-aff-total-commissions"
                    className="text-2xl font-bold font-mono tabular-nums text-white mt-1.5"
                  >
                    {formatCurrency(affiliateData?.summary.totalGrossCommissions ?? 0)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                    Sub-affiliate bonus: {affSubPercent}%
                  </div>
                </div>

                <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-4">
                  <div className="text-xs text-slate-400">Partner Payout Queue</div>
                  <div
                    data-testid="admin-aff-pending-payouts"
                    className="text-2xl font-bold font-mono tabular-nums text-amber-300 mt-1.5"
                  >
                    {affiliateData?.summary.pendingPayoutsCount ?? 0}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                    Awaiting payout: {formatCurrency(affiliateData?.summary.pendingPayoutsAmount ?? 0)}
                  </div>
                </div>
              </div>

              {/* Program Rules + Promote Registered Trader */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <form
                  onSubmit={(e) => void handleSaveAffiliateSettings(e)}
                  className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-5 flex flex-col gap-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2
                        className="text-base font-bold text-white"
                        style={{ fontFamily: 'var(--font-display)' }}
                      >
                        Program Rules &amp; Commission Engine
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Configure global defaults for RevShare (up to 80%), Turnover (up to 5%), and Sub-Affiliate payouts.
                      </p>
                    </div>
                    <Award className="w-5 h-5 text-[#00c853] shrink-0" />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="flex items-center justify-between gap-2 bg-[#0b0e11] border border-white/[0.08] rounded-xl px-3.5 py-2.5 cursor-pointer">
                      <span className="text-xs font-semibold text-slate-200">
                        Affiliate Program Enabled
                      </span>
                      <input
                        type="checkbox"
                        checked={affEnabled}
                        data-testid="admin-aff-enabled-toggle"
                        onChange={(e) => setAffEnabled(e.target.checked)}
                        className="w-4 h-4 accent-[#00c853]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 bg-[#0b0e11] border border-white/[0.08] rounded-xl px-3.5 py-2.5 cursor-pointer">
                      <span className="text-xs font-semibold text-slate-200">
                        Auto-Approve Signups
                      </span>
                      <input
                        type="checkbox"
                        checked={affAutoApprove}
                        data-testid="admin-aff-autoapprove-toggle"
                        onChange={(e) => setAffAutoApprove(e.target.checked)}
                        className="w-4 h-4 accent-[#00c853]"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Default Commission Model
                      </label>
                      <select
                        value={affDefaultModel}
                        data-testid="admin-aff-default-model"
                        onChange={(e) =>
                          setAffDefaultModel(e.target.value as AffiliateCommissionModel)
                        }
                        className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs text-white outline-none"
                      >
                        <option value="HYBRID">Hybrid (RevShare + Turnover)</option>
                        <option value="REVSHARE">RevShare Only</option>
                        <option value="TURNOVER">Turnover Only</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Payout Schedule
                      </label>
                      <input
                        type="text"
                        value={affPayoutDay}
                        data-testid="admin-aff-payout-day"
                        onChange={(e) => setAffPayoutDay(e.target.value)}
                        className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Sub-Affiliate Share (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        step="0.5"
                        value={affSubPercent}
                        data-testid="admin-aff-sub-percent"
                        onChange={(e) => setAffSubPercent(e.target.value)}
                        className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs font-mono text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Minimum Payout ($)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10000}
                        step="1"
                        value={affMinPayout}
                        data-testid="admin-aff-min-payout"
                        onChange={(e) => setAffMinPayout(e.target.value)}
                        className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs font-mono text-white outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={savingAffSettings}
                    data-testid="admin-aff-save-settings-btn"
                    className="h-10 rounded-xl bg-[#00c853] hover:bg-[#00e676] disabled:opacity-50 text-[#04140a] text-xs font-bold cursor-pointer"
                  >
                    {savingAffSettings ? 'Saving Settings...' : 'Save Affiliate Program Rules'}
                  </button>
                </form>

                {/* Promote Registered Trader to Partner */}
                <form
                  onSubmit={(e) => void handlePromoteTraderToPartner(e)}
                  className="bg-[#151a21] border border-white/[0.08] rounded-2xl p-5 flex flex-col gap-4"
                >
                  <div>
                    <h2
                      className="text-base font-bold text-white"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Promote Trader to Affiliate Partner
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Assign a partner code, VIP starting level (1–7), and commission model to any registered trader.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Select Registered Trader
                      </label>
                      <select
                        required
                        value={promoteUserId}
                        data-testid="admin-aff-promote-select"
                        onChange={(e) => setPromoteUserId(e.target.value)}
                        className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs text-white outline-none"
                      >
                        <option value="">Choose a trader account...</option>
                        {traders.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.fullName} ({t.email})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Partner Code (Optional)
                      </label>
                      <input
                        type="text"
                        value={promoteCode}
                        data-testid="admin-aff-promote-code"
                        onChange={(e) => setPromoteCode(e.target.value.toUpperCase())}
                        placeholder="Auto-generate if empty"
                        className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs font-mono uppercase text-white placeholder:normal-case placeholder:text-slate-500 outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Starting Tier Level (1–7)
                      </label>
                      <select
                        value={promoteLevel}
                        data-testid="admin-aff-promote-level"
                        onChange={(e) => setPromoteLevel(e.target.value)}
                        className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs text-white outline-none"
                      >
                        {AFFILIATE_TIERS.map((tier) => (
                          <option key={tier.level} value={String(tier.level)}>
                            L{tier.level} {tier.name} ({tier.revSharePercent}% Rev / {tier.turnoverPercent}% Turn)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Commission Model
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {(['HYBRID', 'REVSHARE', 'TURNOVER'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setPromoteModel(m)}
                            className={`h-9 rounded-xl border text-xs font-semibold cursor-pointer ${
                              promoteModel === m
                                ? 'bg-[#00c853]/18 border-[#00c853]/60 text-[#00c853]'
                                : 'bg-[#0b0e11] border-white/[0.08] text-slate-300'
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={promotingPartner || !promoteUserId}
                    data-testid="admin-aff-promote-btn"
                    className="h-10 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] disabled:opacity-45 text-white text-xs font-bold cursor-pointer mt-auto"
                  >
                    {promotingPartner ? 'Activating Partner...' : 'Activate / Update Partner'}
                  </button>
                </form>
              </div>

              {/* Affiliate Payout Requests Queue */}
              <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-white/[0.07] flex items-center justify-between gap-3">
                  <div>
                    <h3
                      className="text-base font-bold text-white"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Affiliate Commission Payout Requests ({affiliateData?.payouts.length ?? 0})
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Approve or reject partner commission payout requests across enabled channels.
                    </p>
                  </div>
                </div>

                {!affiliateData || affiliateData.payouts.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">
                    No affiliate commission payout requests submitted yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[720px]">
                      <thead className="border-b border-white/[0.07] text-xs font-medium text-slate-400">
                        <tr>
                          <th className="py-3 px-4">Partner</th>
                          <th className="py-3 px-4">Channel &amp; Destination</th>
                          <th className="py-3 px-4 text-right">Amount</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05] text-xs">
                        {affiliateData.payouts.map((pay) => {
                          const busy = actionBusyId === pay.id;
                          return (
                            <tr
                              key={pay.id}
                              data-testid={`admin-aff-payout-row-${pay.id}`}
                              className="hover:bg-white/[0.02]"
                            >
                              <td className="py-3 px-4">
                                <div className="font-semibold text-white">
                                  {pay.partnerName}{' '}
                                  <span className="font-mono text-[#00c853]">
                                    ({pay.partnerCode})
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-400">{pay.partnerEmail}</div>
                              </td>
                              <td className="py-3 px-4">
                                <div className="text-slate-200 font-medium">{pay.network}</div>
                                <div className="text-[11px] font-mono text-slate-400 max-w-[240px] truncate">
                                  {pay.destinationAddress}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-white">
                                {formatCurrency(pay.amount)}
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                    pay.status === 'APPROVED'
                                      ? 'bg-[#00c853]/15 text-[#00c853]'
                                      : pay.status === 'REJECTED'
                                        ? 'bg-[#ff1744]/15 text-[#ff6b81]'
                                        : 'bg-amber-400/15 text-amber-300'
                                  }`}
                                >
                                  {pay.status}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                {pay.status === 'PENDING' ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      data-testid={`admin-aff-approve-payout-${pay.id}`}
                                      onClick={() =>
                                        void handleReviewAffiliatePayout(pay.id, 'approve')
                                      }
                                      className="px-2.5 py-1.5 rounded-lg bg-[#00c853] hover:bg-[#00e676] disabled:opacity-50 text-[#04140a] font-bold cursor-pointer"
                                    >
                                      Approve
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      data-testid={`admin-aff-reject-payout-${pay.id}`}
                                      onClick={() =>
                                        void handleReviewAffiliatePayout(pay.id, 'reject')
                                      }
                                      className="px-2.5 py-1.5 rounded-lg bg-[#ff1744]/15 hover:bg-[#ff1744]/25 border border-[#ff1744]/35 disabled:opacity-50 text-[#ff6b81] font-semibold cursor-pointer"
                                    >
                                      Reject
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-slate-500">
                                    {pay.reviewedAt
                                      ? new Date(pay.reviewedAt).toLocaleDateString()
                                      : 'Reviewed'}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Affiliate Partners Directory */}
              <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3
                      className="text-base font-bold text-white"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Affiliate Partners Directory ({affiliateData?.partners.length ?? 0})
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Adjust tier levels, custom RevShare/Turnover overrides, manual bonuses, or inspect referred traders.
                    </p>
                  </div>
                  <div className="flex items-center bg-[#0b0e11] border border-white/[0.09] focus-within:border-[#00c853]/60 rounded-xl px-3 h-9 w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 mr-2 shrink-0" />
                    <input
                      type="text"
                      value={partnerSearch}
                      data-testid="admin-aff-search"
                      onChange={(e) => setPartnerSearch(e.target.value)}
                      placeholder="Search partner name or code..."
                      className="w-full bg-transparent text-xs text-white placeholder:text-slate-500 focus:outline-none"
                    />
                  </div>
                </div>

                {(() => {
                  const q = partnerSearch.trim().toLowerCase();
                  const filtered = (affiliateData?.partners ?? []).filter((p) => {
                    if (!q) return true;
                    return (
                      p.fullName.toLowerCase().includes(q) ||
                      p.email.toLowerCase().includes(q) ||
                      p.partnerCode.toLowerCase().includes(q)
                    );
                  });

                  if (filtered.length === 0) {
                    return (
                      <div className="p-8 text-center text-xs text-slate-400">
                        No affiliate partners found. Promote a trader above or sign up via /affiliate.
                      </div>
                    );
                  }

                  return (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse min-w-[820px]">
                        <thead className="border-b border-white/[0.07] text-xs font-medium text-slate-400">
                          <tr>
                            <th className="py-3 px-4">Partner &amp; Code</th>
                            <th className="py-3 px-4">Tier &amp; Rates</th>
                            <th className="py-3 px-4 text-right">Funnel</th>
                            <th className="py-3 px-4 text-right">Earnings &amp; Balance</th>
                            <th className="py-3 px-4">Status</th>
                            <th className="py-3 px-4 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05] text-xs">
                          {filtered.map((partner) => (
                            <tr
                              key={partner.id}
                              data-testid={`admin-aff-partner-row-${partner.id}`}
                              className="hover:bg-white/[0.02]"
                            >
                              <td className="py-3 px-4">
                                <div className="font-semibold text-white">{partner.fullName}</div>
                                <div className="text-[11px] text-slate-400 font-mono">
                                  <span className="text-[#00c853] font-bold">
                                    {partner.partnerCode}
                                  </span>{' '}
                                  · {partner.email}
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <div className="text-white font-semibold">
                                  L{partner.effectiveRates.level} {partner.effectiveRates.tierName} (
                                  {partner.commissionModel})
                                </div>
                                <div className="text-[11px] font-mono tabular-nums text-slate-400">
                                  Rev {partner.effectiveRates.revSharePercent}% · Turn{' '}
                                  {partner.effectiveRates.turnoverPercent}%
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                <div className="text-white font-semibold">
                                  {partner.ftdCount} FTDs
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  {partner.clicksCount} clicks · {partner.registrationsCount} reg
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                <div className="font-bold text-[#00c853]">
                                  Avail: {formatCurrency(partner.earnings.availableBalance)}
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  Total: {formatCurrency(partner.earnings.grossCommission)}
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                    partner.status === 'ACTIVE'
                                      ? 'bg-[#00c853]/15 text-[#00c853]'
                                      : 'bg-[#ff1744]/15 text-[#ff6b81]'
                                  }`}
                                >
                                  {partner.status}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    data-testid={`admin-aff-edit-${partner.id}`}
                                    onClick={() => openEditPartnerModal(partner)}
                                    className="px-2.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-white font-semibold cursor-pointer"
                                  >
                                    Edit / Bonus
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInspectingPartnerId((prev) =>
                                        prev === partner.id ? null : partner.id
                                      )
                                    }
                                    className={`px-2.5 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                                      inspectingPartnerId === partner.id
                                        ? 'bg-[#00c853]/15 border-[#00c853]/45 text-[#00c853]'
                                        : 'bg-[#0b0e11] border-white/[0.09] text-slate-300 hover:text-white'
                                    }`}
                                  >
                                    Referrals
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>

              {/* Referred Traders Attribution Log */}
              <div className="bg-[#151a21] border border-white/[0.08] rounded-2xl overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3
                      className="text-base font-bold text-white"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Referred Traders &amp; FTD Attributions (
                      {
                        (affiliateData?.attributions ?? []).filter((a) =>
                          inspectingPartnerId ? a.partnerId === inspectingPartnerId : true
                        ).length
                      }
                      )
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Live attribution from referral links (?ref=) through first-time deposits and settled Live volume.
                    </p>
                  </div>
                  {inspectingPartnerId && (
                    <button
                      type="button"
                      onClick={() => setInspectingPartnerId(null)}
                      className="px-3 py-1.5 rounded-lg bg-white/[0.08] text-xs font-semibold text-white cursor-pointer"
                    >
                      Show All Partners
                    </button>
                  )}
                </div>

                {(() => {
                  const rows = (affiliateData?.attributions ?? []).filter((a) =>
                    inspectingPartnerId ? a.partnerId === inspectingPartnerId : true
                  );
                  if (rows.length === 0) {
                    return (
                      <div className="p-8 text-center text-xs text-slate-400">
                        No referred trader attributions recorded yet.
                      </div>
                    );
                  }
                  return (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse min-w-[760px]">
                        <thead className="border-b border-white/[0.07] text-xs font-medium text-slate-400">
                          <tr>
                            <th className="py-3 px-4">Referred Trader</th>
                            <th className="py-3 px-4">Partner / Campaign</th>
                            <th className="py-3 px-4">FTD Status</th>
                            <th className="py-3 px-4 text-right">Deposited</th>
                            <th className="py-3 px-4 text-right">Live Turnover</th>
                            <th className="py-3 px-4 text-right">Partner Commission</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05] text-xs">
                          {rows.map((attr) => (
                            <tr key={attr.traderUserId} className="hover:bg-white/[0.02]">
                              <td className="py-3 px-4">
                                <div className="font-semibold text-white">
                                  {attr.traderNameMasked}
                                </div>
                                <div className="text-[11px] font-mono text-slate-400">
                                  {attr.traderEmailMasked}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono">
                                <span className="text-[#00c853] font-bold">{attr.partnerCode}</span>
                                {attr.campaignSlug ? (
                                  <span className="text-slate-400"> · {attr.campaignSlug}</span>
                                ) : null}
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                    attr.ftdTriggered
                                      ? 'bg-[#00c853]/15 text-[#00c853]'
                                      : 'bg-slate-700/60 text-slate-300'
                                  }`}
                                >
                                  {attr.ftdTriggered ? 'FTD Qualified' : 'Registered'}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums text-white">
                                {formatCurrency(attr.totalDeposited)}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                                {formatCurrency(attr.liveTurnover)} ({attr.liveTradesCount})
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-[#00c853]">
                                {formatCurrency(attr.commissionGenerated)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Edit Affiliate Partner Modal */}
      {editingPartner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={() => setEditingPartner(null)}
            aria-hidden="true"
          />
          <form
            role="dialog"
            aria-modal="true"
            data-testid="admin-aff-edit-modal"
            onSubmit={(e) => void handleSavePartnerEdit(e)}
            className="relative z-10 w-full max-w-lg bg-[#151a21] border border-white/[0.1] rounded-2xl shadow-2xl p-6 flex flex-col gap-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-white">
                  Edit Partner — {editingPartner.fullName}
                </h3>
                <p className="text-xs text-slate-400 font-mono mt-0.5">
                  {editingPartner.email} · Avail:{' '}
                  {formatCurrency(editingPartner.earnings.availableBalance)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPartner(null)}
                aria-label="Close partner editor"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Partner Code
                </label>
                <input
                  type="text"
                  required
                  value={editPartnerCode}
                  data-testid="admin-aff-edit-code"
                  onChange={(e) => setEditPartnerCode(e.target.value.toUpperCase())}
                  className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs font-mono uppercase text-white outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Account Status
                </label>
                <select
                  value={editPartnerStatus}
                  data-testid="admin-aff-edit-status"
                  onChange={(e) =>
                    setEditPartnerStatus(e.target.value as AffiliatePartnerStatus)
                  }
                  className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs text-white outline-none"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="SUSPENDED">SUSPENDED</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Commission Model
                </label>
                <select
                  value={editPartnerModel}
                  data-testid="admin-aff-edit-model"
                  onChange={(e) =>
                    setEditPartnerModel(e.target.value as AffiliateCommissionModel)
                  }
                  className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs text-white outline-none"
                >
                  <option value="HYBRID">HYBRID</option>
                  <option value="REVSHARE">REVSHARE</option>
                  <option value="TURNOVER">TURNOVER</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Tier Level (1–7)
                </label>
                <select
                  value={editPartnerLevel}
                  data-testid="admin-aff-edit-level"
                  onChange={(e) => setEditPartnerLevel(e.target.value)}
                  className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs text-white outline-none"
                >
                  {AFFILIATE_TIERS.map((tier) => (
                    <option key={tier.level} value={String(tier.level)}>
                      L{tier.level} {tier.name} ({tier.revSharePercent}% / {tier.turnoverPercent}%)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Custom RevShare % (blank = tier)
                </label>
                <input
                  type="number"
                  min={0}
                  max={95}
                  step="0.5"
                  value={editCustomRev}
                  data-testid="admin-aff-edit-custom-rev"
                  onChange={(e) => setEditCustomRev(e.target.value)}
                  placeholder="Use tier rate"
                  className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs font-mono text-white placeholder:text-slate-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Custom Turnover % (blank = tier)
                </label>
                <input
                  type="number"
                  min={0}
                  max={15}
                  step="0.1"
                  value={editCustomTurn}
                  data-testid="admin-aff-edit-custom-turn"
                  onChange={(e) => setEditCustomTurn(e.target.value)}
                  placeholder="Use tier rate"
                  className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs font-mono text-white placeholder:text-slate-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Manual Bonus / Adjustment ($ +/-)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={editManualDelta}
                  data-testid="admin-aff-edit-delta"
                  onChange={(e) => setEditManualDelta(e.target.value)}
                  placeholder="e.g. 50 or -20"
                  className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs font-mono text-white placeholder:text-slate-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Adjustment Note
                </label>
                <input
                  type="text"
                  value={editManualNote}
                  data-testid="admin-aff-edit-note"
                  onChange={(e) => setEditManualNote(e.target.value)}
                  placeholder="Bonus credit reason"
                  className="w-full h-10 bg-[#0b0e11] border border-white/[0.1] rounded-xl px-3 text-xs text-white placeholder:text-slate-500 outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.07]">
              <button
                type="button"
                onClick={() => setEditingPartner(null)}
                className="px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPartnerEdit}
                data-testid="admin-aff-save-partner-btn"
                className="px-4 py-2 rounded-xl bg-[#00c853] hover:bg-[#00e676] disabled:opacity-50 text-[#04140a] text-xs font-bold cursor-pointer"
              >
                {savingPartnerEdit ? 'Saving...' : 'Save Partner Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* KYC Document Inspection Modal */}
      {inspectingTrader && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={closeKycInspector}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            data-testid="admin-kyc-inspector-modal"
            className="relative z-10 w-full max-w-2xl bg-[#151a21] border border-white/[0.1] rounded-2xl shadow-2xl p-6 flex flex-col gap-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-white">
                  {inspectingTrader.fullName} — Account & ID Verification
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  {inspectingTrader.email} · {inspectingTrader.country}
                </p>
              </div>
              <button
                type="button"
                onClick={closeKycInspector}
                aria-label="Close trader inspector"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  Gmail / Email
                </div>
                <div className="mt-1 flex items-center gap-2 min-w-0">
                  <Mail className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="font-mono text-white truncate">{inspectingTrader.email}</span>
                  <button
                    type="button"
                    onClick={() => handleCopyTraderEmail(inspectingTrader.email)}
                    className="ml-auto p-1 rounded hover:bg-white/[0.08] text-slate-400 hover:text-white shrink-0 cursor-pointer"
                    title="Copy Gmail"
                  >
                    {copiedTraderEmail === inspectingTrader.email ? (
                      <Check className="w-3.5 h-3.5 text-[#00c853]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
              <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  Device Name &amp; IP
                </div>
                <div className="mt-1 flex items-center gap-2 min-w-0">
                  <Smartphone className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="text-white font-medium truncate">
                    {inspectingTrader.deviceName || 'Not recorded yet'}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-1.5 min-w-0 text-[11px] font-mono text-slate-300">
                  <Globe className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span className="truncate">
                    {inspectingTrader.ipAddress || 'IP not recorded yet'}
                  </span>
                  {inspectingTrader.ipAddress && (
                    <button
                      type="button"
                      onClick={() => handleCopyTraderIp(inspectingTrader.ipAddress!)}
                      className="ml-auto p-1 rounded hover:bg-white/[0.08] text-slate-400 hover:text-white shrink-0 cursor-pointer"
                      title="Copy IP Address"
                    >
                      {copiedTraderIp === inspectingTrader.ipAddress ? (
                        <Check className="w-3 h-3 text-[#00c853]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  )}
                </div>
              </div>
              <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  Account Info
                </div>
                <div className="mt-1 text-slate-200 font-mono">
                  {inspectingTrader.country} · {inspectingTrader.phone || 'No phone'}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Joined {new Date(inspectingTrader.createdAt).toLocaleString()}
                  {inspectingTrader.dateOfBirth ? ` · DOB ${inspectingTrader.dateOfBirth}` : ''}
                </div>
              </div>
              <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  Wallet &amp; Trades
                </div>
                <div className="mt-1 font-mono text-[#00c853] font-bold">
                  Live: {formatCurrency(inspectingTrader.liveBalance)}
                  <span className="text-slate-400 font-normal ml-2">
                    Demo: {formatCurrency(inspectingTrader.demoBalance)}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {inspectingTrader.totalTradesCount} total trades · {inspectingTrader.activeMode} mode
                </div>
              </div>
            </div>

            {inspectingTrader.kycSubmission ? (
              <div className="flex flex-col gap-3">
                <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-slate-200 font-semibold">
                    {DOCUMENT_TYPE_LABELS[inspectingTrader.kycSubmission.documentType]} ·{' '}
                    <span className="font-mono text-sky-300">
                      {inspectingTrader.kycSubmission.maskedDocumentNumber}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {inspectingTrader.kycSubmission.issuingCountry} · Submitted{' '}
                    {new Date(inspectingTrader.kycSubmission.submittedAt).toLocaleDateString()}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
                      <span>ID Front Photo</span>
                      {kycPreviewUrls.front && (
                        <button
                          type="button"
                          onClick={() =>
                            setZoomedKycImage({
                              label: `${inspectingTrader.fullName} — ID Front`,
                              url: kycPreviewUrls.front!,
                            })
                          }
                          className="text-[11px] text-sky-300 hover:text-sky-200 cursor-pointer"
                        >
                          Zoom
                        </button>
                      )}
                    </div>
                    {kycPreviewUrls.front ? (
                      <button
                        type="button"
                        onClick={() =>
                          setZoomedKycImage({
                            label: `${inspectingTrader.fullName} — ID Front`,
                            url: kycPreviewUrls.front!,
                          })
                        }
                        className="w-full h-44 rounded-lg bg-black/40 overflow-hidden cursor-zoom-in"
                      >
                        <img
                          src={kycPreviewUrls.front}
                          alt="ID Front"
                          className="w-full h-full object-contain"
                        />
                      </button>
                    ) : (
                      <div className="w-full h-44 rounded-lg bg-black/40 flex flex-col items-center justify-center gap-2 text-xs text-slate-400 text-center px-4">
                        <span>
                          {kycPreviewLoading
                            ? 'Loading front ID photo...'
                            : kycPreviewError.front ||
                              'Submitted before cloud photo backup. Click "Set Unverified" so this user can re-upload their ID card.'}
                        </span>
                        {!kycPreviewLoading && inspectingTrader && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleInspectTrader(inspectingTrader, { preserveExisting: true })
                            }
                            className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-slate-200 text-[11px] font-semibold cursor-pointer transition-colors"
                          >
                            Retry Load
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
                      <span>ID Back Photo</span>
                      {kycPreviewUrls.back && (
                        <button
                          type="button"
                          onClick={() =>
                            setZoomedKycImage({
                              label: `${inspectingTrader.fullName} — ID Back`,
                              url: kycPreviewUrls.back!,
                            })
                          }
                          className="text-[11px] text-sky-300 hover:text-sky-200 cursor-pointer"
                        >
                          Zoom
                        </button>
                      )}
                    </div>
                    {kycPreviewUrls.back ? (
                      <button
                        type="button"
                        onClick={() =>
                          setZoomedKycImage({
                            label: `${inspectingTrader.fullName} — ID Back`,
                            url: kycPreviewUrls.back!,
                          })
                        }
                        className="w-full h-44 rounded-lg bg-black/40 overflow-hidden cursor-zoom-in"
                      >
                        <img
                          src={kycPreviewUrls.back}
                          alt="ID Back"
                          className="w-full h-full object-contain"
                        />
                      </button>
                    ) : (
                      <div className="w-full h-44 rounded-lg bg-black/40 flex flex-col items-center justify-center gap-2 text-xs text-slate-400 text-center px-4">
                        <span>
                          {kycPreviewLoading
                            ? 'Loading back ID photo...'
                            : kycPreviewError.back ||
                              'Submitted before cloud photo backup. Click "Set Unverified" so this user can re-upload their ID card.'}
                        </span>
                        {!kycPreviewLoading && inspectingTrader && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleInspectTrader(inspectingTrader, { preserveExisting: true })
                            }
                            className="px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-slate-200 text-[11px] font-semibold cursor-pointer transition-colors"
                          >
                            Retry Load
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-[#0b0e11] border border-dashed border-white/[0.12] rounded-xl p-6 text-center text-xs text-slate-400">
                This user has not uploaded an ID card yet. When they submit verification in Profile, the front and back ID card photos will appear here automatically.
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.07]">
              {inspectingTrader.kycStatus !== 'VERIFIED' && (
                <button
                  type="button"
                  onClick={() =>
                    void handleReviewTraderKyc(inspectingTrader.id, 'VERIFIED', inspectingTrader.email)
                  }
                  className="px-4 py-2 rounded-xl bg-[#00c853] hover:bg-[#00db5b] text-[#04140a] text-xs font-bold cursor-pointer"
                >
                  Approve KYC Verification
                </button>
              )}
              {inspectingTrader.kycStatus !== 'UNVERIFIED' && (
                <button
                  type="button"
                  onClick={() =>
                    void handleReviewTraderKyc(inspectingTrader.id, 'UNVERIFIED', inspectingTrader.email)
                  }
                  className="px-4 py-2 rounded-xl bg-[#ff1744]/18 hover:bg-[#ff1744]/30 border border-[#ff1744]/40 text-[#ff6b81] text-xs font-semibold cursor-pointer"
                >
                  Set Unverified
                </button>
              )}
              <button
                type="button"
                onClick={closeKycInspector}
                className="px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Size ID Card Lightbox Preview */}
      {zoomedKycImage && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/90 backdrop-blur-xs"
          onClick={() => setZoomedKycImage(null)}
        >
          <div
            className="relative max-w-4xl w-full flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between text-sm text-white">
              <span className="font-semibold">{zoomedKycImage.label}</span>
              <button
                type="button"
                onClick={() => setZoomedKycImage(null)}
                aria-label="Close zoomed ID image"
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={zoomedKycImage.url}
              alt={zoomedKycImage.label}
              className="max-h-[80vh] w-auto object-contain rounded-xl border border-white/15 bg-black"
            />
          </div>
        </div>
      )}
      {/* Supabase Connection & SQL Setup Modal */}
      {dbModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={() => setDbModalOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            data-testid="admin-supabase-setup-modal"
            className="relative z-10 w-full max-w-2xl bg-[#151a21] border border-white/[0.1] rounded-2xl shadow-2xl p-6 flex flex-col gap-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#0284c7]/20 border border-[#38bdf8]/40 flex items-center justify-center text-[#7dd3fc] shrink-0">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white">
                    Supabase Connection &amp; SQL Setup
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Connect your Supabase project right here without editing code or .env files. Credentials save securely in your browser.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDbModalOpen(false)}
                aria-label="Close database setup modal"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveAndConnectSupabase(e)}
              className="flex flex-col gap-4 bg-[#0b0e11] border border-white/[0.08] rounded-xl p-4"
            >
              <div>
                <label
                  htmlFor="supabase-url-input"
                  className="block text-xs font-semibold text-slate-300 mb-1.5"
                >
                  Supabase Project URL
                </label>
                <input
                  id="supabase-url-input"
                  data-testid="supabase-url-input"
                  type="url"
                  required
                  value={supabaseUrlInput}
                  onChange={(e) => setSupabaseUrlInput(e.target.value)}
                  placeholder="https://your-project-id.supabase.co"
                  className="w-full h-10 bg-[#151a21] border border-white/[0.1] focus:border-[#38bdf8] rounded-xl px-3.5 text-xs font-mono text-white placeholder:text-slate-500 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="supabase-key-input"
                  className="block text-xs font-semibold text-slate-300 mb-1.5"
                >
                  Supabase Anon Public Key
                </label>
                <input
                  id="supabase-key-input"
                  data-testid="supabase-key-input"
                  type="password"
                  required
                  value={supabaseKeyInput}
                  onChange={(e) => setSupabaseKeyInput(e.target.value)}
                  placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                  className="w-full h-10 bg-[#151a21] border border-white/[0.1] focus:border-[#38bdf8] rounded-xl px-3.5 text-xs font-mono text-white placeholder:text-slate-500 outline-none"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Active source:{' '}
                  <span className="font-mono text-slate-300">
                    {currentSupabaseCfg.source === 'localStorage'
                      ? 'Saved Browser Setup (localStorage)'
                      : currentSupabaseCfg.source === 'env'
                        ? 'Environment (VITE_SUPABASE_*)'
                        : currentSupabaseCfg.source === 'default' && currentSupabaseCfg.configured
                          ? 'Default Config'
                          : currentSupabaseCfg.source === 'default'
                            ? 'Default Project URL (Anon Key required)'
                            : 'Not set'}
                  </span>
                </p>
              </div>

              {dbSetupMsg && (
                <div
                  role="status"
                  data-testid="supabase-setup-status"
                  className="flex items-start gap-2 text-xs text-[#00c853] bg-[#00c853]/10 border border-[#00c853]/30 rounded-xl px-3.5 py-2.5"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{dbSetupMsg}</span>
                </div>
              )}

              {dbSetupErr && (
                <div
                  role="alert"
                  data-testid="supabase-setup-error"
                  className="flex items-start gap-2 text-xs text-[#ff6b81] bg-[#ff1744]/10 border border-[#ff1744]/30 rounded-xl px-3.5 py-2.5"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{dbSetupErr}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={dbSetupBusy}
                  data-testid="supabase-save-connect-btn"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00c853] hover:bg-[#00e676] disabled:opacity-50 text-[#04140a] text-xs font-bold cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>{dbSetupBusy ? 'Connecting...' : 'Save & Connect'}</span>
                </button>

                <button
                  type="button"
                  disabled={dbSetupBusy}
                  data-testid="supabase-test-btn"
                  onClick={() => void handleTestSupabaseConnection()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${dbSetupBusy ? 'animate-spin' : ''}`} />
                  <span>Test Connection</span>
                </button>

                {currentSupabaseCfg.source === 'localStorage' && (
                  <button
                    type="button"
                    disabled={dbSetupBusy}
                    data-testid="supabase-clear-btn"
                    onClick={() => void handleClearSupabaseCredentials()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#ff1744]/15 hover:bg-[#ff1744]/25 border border-[#ff1744]/35 text-[#ff6b81] text-xs font-semibold cursor-pointer ml-auto"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear Saved Keys</span>
                  </button>
                )}
              </div>
            </form>

            {/* One-Click SQL Setup Script */}
            <div className="bg-[#0b0e11] border border-white/[0.08] rounded-xl p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Code2 className="w-4 h-4 text-[#38bdf8]" />
                    <span>Step 2: Initialize Tables, Atomic RPC &amp; Realtime</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Copy this SQL script and paste it into Supabase Dashboard → SQL Editor → Run.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSqlPreview((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-semibold text-slate-200 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{showSqlPreview ? 'Hide SQL' : 'Preview SQL'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="copy-supabase-sql-btn"
                    onClick={() => void handleCopySqlScript()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold cursor-pointer"
                  >
                    {copiedSql ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#a7f3d0]" />
                        <span>Copied SQL!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy SQL Setup Script</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {showSqlPreview && (
                <pre className="w-full max-h-56 overflow-auto bg-[#151a21] border border-white/[0.08] rounded-lg p-3 text-[11px] font-mono text-slate-300 leading-relaxed select-all">
                  {SUPABASE_SETUP_SQL}
                </pre>
              )}

              {/* Schema verification checklist */}
              {effectiveSupabaseStatus && (
                <div className="pt-2 border-t border-white/[0.07] flex flex-col gap-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-300">
                      Schema Verification Checklist
                    </span>
                    <span className="font-mono text-slate-400">
                      Core:{' '}
                      {REQUIRED_CORE_TABLES.filter((t) => effectiveSupabaseStatus.tables[t]?.exists).length}
                      /{REQUIRED_CORE_TABLES.length} · All:{' '}
                      {ALL_SUPABASE_TABLES.length - effectiveSupabaseStatus.missingTables.length}/
                      {ALL_SUPABASE_TABLES.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {ALL_SUPABASE_TABLES.map((table) => {
                      const ok = Boolean(effectiveSupabaseStatus.tables[table]?.exists);
                      return (
                        <div
                          key={table}
                          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono ${
                            ok
                              ? 'bg-[#00c853]/10 border-[#00c853]/30 text-[#00c853]'
                              : 'bg-white/[0.03] border-white/[0.08] text-slate-400'
                          }`}
                        >
                          {ok ? (
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                          ) : (
                            <XCircle className="w-3 h-3 shrink-0 text-amber-400" />
                          )}
                          <span className="truncate">{table}</span>
                        </div>
                      );
                    })}
                    <div
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono col-span-2 sm:col-span-3 ${
                        effectiveSupabaseStatus.rpcSettleReady
                          ? 'bg-[#00c853]/10 border-[#00c853]/30 text-[#00c853]'
                          : 'bg-white/[0.03] border-white/[0.08] text-slate-400'
                      }`}
                    >
                      {effectiveSupabaseStatus.rpcSettleReady ? (
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                      ) : (
                        <XCircle className="w-3 h-3 shrink-0 text-amber-400" />
                      )}
                      <span>RPC: settle_trade_atomic &amp; open_live_trade_atomic</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
