import type { Dispatch, SetStateAction } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import type { SupabaseConnectionCheckResult } from '../lib/supabase';
import type {
  AdminBroadcastNotification,
  AdminLeaderboardSettings,
  AssetPayoutMap,
  BonusPromoCode,
  CryptoDepositRequest,
  CryptoWithdrawalRequest,
  OtcControlMap,
  OtcLiveExposure,
  PaymentMethodConfig,
} from '../shared/trading';
import { canonicalizeEmail, type AdminTraderSummary } from '../shared/auth';
import type { EmailOutboxEntry, EmailTransportStatus, OtpSecuritySettings } from '../shared/emailAlerts';
import type {
  AffiliateCommissionModel,
  AffiliatePartner,
  AffiliatePayoutRequest,
  AffiliateProgramSettings,
  AffiliateReferralAttribution,
} from '../shared/affiliate';

export interface PlatformVolumeStats {
  totalPlatformVolume: number;
  liveTradingVolume: number;
  demoTradingVolume: number;
  totalTradesCount: number;
  totalApprovedDeposits: number;
  totalApprovedWithdrawals: number;
  pendingDepositsCount: number;
  pendingDepositsAmount: number;
  pendingWithdrawalsCount: number;
  pendingWithdrawalsAmount: number;
  registeredUsersCount: number;
}

export interface AdminAffiliatePartnerRow extends AffiliatePartner {
  effectiveRates: {
    level: number;
    tierName: string;
    revSharePercent: number;
    turnoverPercent: number;
  };
  earnings: {
    grossCommission: number;
    availableBalance: number;
  };
  subAffiliatesCount: number;
}

export interface AdminAffiliateOverviewData {
  settings: AffiliateProgramSettings;
  partners: AdminAffiliatePartnerRow[];
  payouts: AffiliatePayoutRequest[];
  attributions: AffiliateReferralAttribution[];
  summary: {
    totalPartners: number;
    activePartners: number;
    totalClicks: number;
    totalRegistrations: number;
    totalFtds: number;
    totalGrossCommissions: number;
    pendingPayoutsCount: number;
    pendingPayoutsAmount: number;
  };
}

export type AdminTab =
  | 'deposits'
  | 'withdrawals'
  | 'traders'
  | 'affiliates'
  | 'otc'
  | 'methods'
  | 'payouts'
  | 'leaderboard'
  | 'bonuses'
  | 'notifications'
  | 'emails';

export const ADMIN_PERSISTED_SNAPSHOT_KEY = 'ot_admin_persisted_snapshot_v1';

export interface PersistedAdminSnapshot {
  stats?: PlatformVolumeStats | null;
  deposits?: CryptoDepositRequest[];
  withdrawals?: CryptoWithdrawalRequest[];
  traders?: AdminTraderSummary[];
  notifications?: AdminBroadcastNotification[];
  bonusCodes?: BonusPromoCode[];
  paymentMethods?: PaymentMethodConfig[];
  otcControls?: OtcControlMap;
  payouts?: AssetPayoutMap;
  leaderboardSettings?: AdminLeaderboardSettings;
  affiliateData?: AdminAffiliateOverviewData | null;
  affiliateSettings?: AffiliateProgramSettings;
  emailStatus?: EmailTransportStatus | null;
  emailOutbox?: EmailOutboxEntry[];
  otpSettings?: OtpSecuritySettings;
  activeTab?: AdminTab;
  updatedAt?: number;
}

export interface AdminSharedStore {
  stats: PlatformVolumeStats | null;
  setStats: Dispatch<SetStateAction<PlatformVolumeStats | null>>;
  deposits: CryptoDepositRequest[];
  setDeposits: Dispatch<SetStateAction<CryptoDepositRequest[]>>;
  withdrawals: CryptoWithdrawalRequest[];
  setWithdrawals: Dispatch<SetStateAction<CryptoWithdrawalRequest[]>>;
  traders: AdminTraderSummary[];
  setTraders: Dispatch<SetStateAction<AdminTraderSummary[]>>;
  paymentMethods: PaymentMethodConfig[];
  setPaymentMethods: Dispatch<SetStateAction<PaymentMethodConfig[]>>;
  payouts: AssetPayoutMap;
  otcControls: OtcControlMap;
  setOtcControls: Dispatch<SetStateAction<OtcControlMap>>;
  otcExposures: OtcLiveExposure[];
  setOtcExposures: Dispatch<SetStateAction<OtcLiveExposure[]>>;
  notifications: AdminBroadcastNotification[];
  setNotifications: Dispatch<SetStateAction<AdminBroadcastNotification[]>>;
  bonusCodes: BonusPromoCode[];
  setBonusCodes: Dispatch<SetStateAction<BonusPromoCode[]>>;
  emailStatus: EmailTransportStatus | null;
  setEmailStatus: Dispatch<SetStateAction<EmailTransportStatus | null>>;
  emailOutbox: EmailOutboxEntry[];
  setEmailOutbox: Dispatch<SetStateAction<EmailOutboxEntry[]>>;
  otpSettings: OtpSecuritySettings;
  setOtpSettings: Dispatch<SetStateAction<OtpSecuritySettings>>;
  leaderboardSettings: AdminLeaderboardSettings;
  setLeaderboardSettings: Dispatch<SetStateAction<AdminLeaderboardSettings>>;
  affiliateData: AdminAffiliateOverviewData | null;
  setAffiliateData: Dispatch<SetStateAction<AdminAffiliateOverviewData | null>>;
  affiliateSettings: AffiliateProgramSettings;
  setAffiliateSettings: Dispatch<SetStateAction<AffiliateProgramSettings>>;
  activeTab: AdminTab;
  setActiveTab: Dispatch<SetStateAction<AdminTab>>;
  cloudUser: FirebaseUser | null;
  isCloudAdmin: boolean;
  cloudDbConnected: boolean;
  setCloudDbConnected: Dispatch<SetStateAction<boolean>>;
  cloudLastSyncedAt: number | null;
  setCloudLastSyncedAt: Dispatch<SetStateAction<number | null>>;
  firebaseIdToken: string | null;
  firebaseUid: string | null;
  supabaseStatus?: SupabaseConnectionCheckResult | null;
  setSupabaseStatus?: Dispatch<SetStateAction<SupabaseConnectionCheckResult | null>>;
  supabaseConfigVersion?: number;
}

export type AffiliateCommissionModelAlias = AffiliateCommissionModel;

export function loadPersistedAdminSnapshot(): PersistedAdminSnapshot | null {
  try {
    const raw = window.localStorage.getItem(ADMIN_PERSISTED_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as PersistedAdminSnapshot) : null;
  } catch {
    return null;
  }
}

export function savePersistedAdminSnapshot(snapshot: PersistedAdminSnapshot): void {
  try {
    window.localStorage.setItem(ADMIN_PERSISTED_SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearPersistedAdminSnapshot(): void {
  try {
    window.localStorage.removeItem(ADMIN_PERSISTED_SNAPSHOT_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function mergeTraderFromCloudEmail(
  existing: AdminTraderSummary[],
  updates: Array<{
    id?: string;
    email?: string;
    fullName?: string;
    country?: string;
    phone?: string;
    dateOfBirth?: string;
    deviceName?: string;
    ipAddress?: string;
    createdAt?: number;
    kycStatus?: AdminTraderSummary['kycStatus'];
    kycSubmission?: AdminTraderSummary['kycSubmission'];
    demoBalance?: number;
    liveBalance?: number;
    activeMode?: 'DEMO' | 'LIVE';
    liveTradesCount?: number;
    totalTradesCount?: number;
    ledgerUpdatedAt?: number;
  }>
): AdminTraderSummary[] {
  if (updates.length === 0) return existing;
  const byEmail = new Map<string, AdminTraderSummary>();
  const orderedKeys: string[] = [];

  for (const t of existing) {
    const key = canonicalizeEmail(t.email);
    if (!key) continue;
    const prev = byEmail.get(key);
    if (!prev) {
      byEmail.set(key, { ...t });
      orderedKeys.push(key);
    } else {
      const pickIncoming =
        t.liveTradesCount > prev.liveTradesCount ||
        (t.liveTradesCount === prev.liveTradesCount && t.liveBalance > prev.liveBalance);
      const base = pickIncoming ? t : prev;
      const other = pickIncoming ? prev : t;
      byEmail.set(key, {
        ...base,
        kycStatus:
          base.kycStatus === 'VERIFIED' || other.kycStatus === 'VERIFIED'
            ? 'VERIFIED'
            : base.kycStatus,
        kycSubmission: base.kycSubmission ?? other.kycSubmission ?? null,
        deviceName: base.deviceName || other.deviceName || '',
        ipAddress: base.ipAddress || other.ipAddress || '',
        liveTradesCount: Math.max(base.liveTradesCount, other.liveTradesCount),
        totalTradesCount: Math.max(base.totalTradesCount, other.totalTradesCount),
      });
    }
  }

  for (const u of updates) {
    const rawEmail = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
    const canonEmail = rawEmail ? canonicalizeEmail(rawEmail) : '';
    const matchById = !canonEmail && u.id ? existing.find((t) => t.id === u.id) : undefined;
    const key = canonEmail || (matchById ? canonicalizeEmail(matchById.email) : '');
    if (!key) continue;

    const prev = byEmail.get(key);
    if (!prev) {
      if (!u.id || !u.fullName) continue;
      byEmail.set(key, {
        id: u.id,
        fullName: u.fullName,
        email: rawEmail || key,
        country: u.country || 'BD',
        phone: u.phone ?? '',
        dateOfBirth: u.dateOfBirth ?? '',
        deviceName: u.deviceName ?? '',
        ipAddress: u.ipAddress ?? '',
        createdAt: u.createdAt ?? Date.now(),
        activeMode: u.activeMode === 'LIVE' ? 'LIVE' : 'DEMO',
        demoBalance: typeof u.demoBalance === 'number' ? u.demoBalance : 10000,
        liveBalance: typeof u.liveBalance === 'number' ? u.liveBalance : 0,
        totalTradesCount: Math.max(u.totalTradesCount ?? 0, u.liveTradesCount ?? 0),
        liveTradesCount: u.liveTradesCount ?? 0,
        kycStatus: u.kycStatus ?? 'UNVERIFIED',
        kycSubmission: u.kycSubmission ?? null,
      });
      orderedKeys.unshift(key);
      continue;
    }

    const incomingLacksTradeCountWhenPrevHasTrades =
      prev.liveTradesCount > 0 && typeof u.liveTradesCount !== 'number';
    const incomingIsBehindOnTrades =
      (typeof u.liveTradesCount === 'number' && u.liveTradesCount < prev.liveTradesCount) ||
      incomingLacksTradeCountWhenPrevHasTrades;
    const nextLive =
      !incomingIsBehindOnTrades &&
      typeof u.liveBalance === 'number' &&
      Number.isFinite(u.liveBalance) &&
      u.liveBalance >= 0
        ? u.liveBalance > 0 || prev.liveTradesCount > 0 || (u.liveTradesCount ?? 0) > 0
          ? u.liveBalance
          : prev.liveBalance
        : prev.liveBalance;
    const nextDemo =
      !incomingIsBehindOnTrades &&
      typeof u.demoBalance === 'number' &&
      Number.isFinite(u.demoBalance) &&
      u.demoBalance >= 0
        ? u.demoBalance
        : prev.demoBalance;
    const nextLiveTrades = Math.max(prev.liveTradesCount, u.liveTradesCount ?? 0);
    const nextTotalTrades = Math.max(prev.totalTradesCount, u.totalTradesCount ?? 0, nextLiveTrades);
    const nextKycStatus =
      u.kycStatus === 'VERIFIED' || prev.kycStatus === 'VERIFIED'
        ? 'VERIFIED'
        : u.kycStatus ?? prev.kycStatus;

    byEmail.set(key, {
      ...prev,
      fullName: u.fullName || prev.fullName,
      country: u.country || prev.country,
      phone: u.phone || prev.phone,
      dateOfBirth: u.dateOfBirth || prev.dateOfBirth,
      deviceName: u.deviceName || prev.deviceName || '',
      ipAddress: u.ipAddress || prev.ipAddress || '',
      activeMode: incomingIsBehindOnTrades ? prev.activeMode : (u.activeMode ?? prev.activeMode),
      demoBalance: nextDemo,
      liveBalance: nextLive,
      liveTradesCount: nextLiveTrades,
      totalTradesCount: nextTotalTrades,
      kycStatus: nextKycStatus,
      kycSubmission: prev.kycSubmission ?? u.kycSubmission ?? null,
    });
  }

  return Array.from(new Set(orderedKeys))
    .map((k) => byEmail.get(k))
    .filter((t): t is AdminTraderSummary => Boolean(t))
    .sort((a, b) => b.createdAt - a.createdAt);
}
