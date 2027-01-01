import {
  ASSET_MAP,
  DEFAULT_ASSET_PAYOUTS,
  DEFAULT_OTC_CONTROLS,
  DEFAULT_PAYMENT_METHODS,
  OTC_SYMBOLS,
  inferPaymentMethodCategory,
  isValidAccountMode,
  isValidExpiration,
  isValidTradeDurationSeconds,
  isValidNotificationCategory,
  isValidOtcCandleSizeMode,
  isValidOtcControlMode,
  isValidOtcMarketPattern,
  isValidOtcSmoothnessMode,
  isValidPayoutPercent,
  isValidPromoCodeFormat,
  normalizePromoCode,
  type AccountMode,
  type ActiveTrade,
  type AdminBroadcastNotification,
  type AssetPayoutMap,
  type AssetSymbol,
  type BonusPromoCode,
  type ClosedTrade,
  type CryptoDepositRequest,
  type CryptoWithdrawalRequest,
  type ExpirationSeconds,
  type NotificationCategory,
  type OtcControlMap,
  type OtcSymbol,
  type PaymentMethodCategory,
  type PaymentMethodConfig,
  type PaymentMethodKind,
  type RequestStatus,
  type TradeDirection,
  type TradeOutcome,
  type WalletTransaction,
} from './trading.ts';
import {
  isValidIdDocumentType,
  type IdDocumentType,
  type KycStatus,
  type KycSubmissionSummary,
} from './auth.ts';
import {
  DEFAULT_AFFILIATE_PROGRAM_SETTINGS,
  isValidPartnerCode,
  normalizeCampaignSlug,
  normalizePartnerCode,
  type AffiliateCommissionModel,
  type AffiliatePartner,
  type AffiliatePartnerStatus,
  type AffiliatePayoutRequest,
  type AffiliatePayoutStatus,
  type AffiliateProgramSettings,
  type AffiliateReferralAttribution,
} from './affiliate.ts';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'shifatfx86@gmail.com';
export const AUTHORIZED_ADMIN_EMAILS = [
  'shifatfx86@gmail.com',
  'sadiaafrinakhi616@gmail.com',
] as const;

const ID_PATTERN = /^[a-zA-Z0-9_-]{2,40}$/;
const USER_ID_PATTERN = /^[a-zA-Z0-9_-]{2,64}$/;
const FIREBASE_UID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{4,80}$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

export interface CloudPaymentMethodPayload {
  id: string;
  label: string;
  networkName: string;
  address: string;
  minAmount: number;
  confirmations: string;
  enabled: boolean;
  allowDeposit: boolean;
  allowWithdraw: boolean;
  kind: PaymentMethodKind;
  hasCustomScanner: boolean;
  scannerUpdatedAt?: number;
  category?: PaymentMethodCategory;
  popular?: boolean;
  iconKey?: string;
  sortOrder?: number;
  isPublicCatalog: true;
  updatedByUid: string;
}

export interface CloudPlatformSettingsPayload {
  payouts: AssetPayoutMap;
  otcControls: OtcControlMap;
  settingsUpdatedAt?: number;
  isPublicCatalog: true;
  updatedByUid: string;
}

export interface CloudKycRegistryPayload {
  emailHash: string;
  kycStatus: 'VERIFIED' | 'UNVERIFIED';
  documentType?: IdDocumentType;
  maskedDocumentNumber?: string;
  issuingCountry?: string;
  verifiedAt?: number;
  isVerifiedRegistry: true;
  updatedByUid: string;
}

export interface AdminUserBackupInput {
  id: string;
  fullName: string;
  email: string;
  passwordHash: string;
  country: string;
  phone: string;
  dateOfBirth: string;
  createdAt: number;
  kycStatus: KycStatus;
  kycSubmission: KycSubmissionSummary | null;
  demoBalance: number;
  liveBalance: number;
  activeMode: AccountMode;
  ledgerUpdatedAt?: number;
  depositedMethodIds?: string[];
  /** Client/cloud-sync guard only; never written to Firestore document fields. */
  hasLiveDebitActivity?: boolean;
  liveTradesCount?: number;
  totalTurnover?: number;
}

export interface CloudAdminUserBackupPayload {
  id: string;
  fullName: string;
  email: string;
  passwordHash: string;
  country: string;
  phone?: string;
  dateOfBirth?: string;
  kycStatus: KycStatus;
  demoBalance: number;
  liveBalance: number;
  activeMode: AccountMode;
  accountCreatedAt: number;
  documentType?: IdDocumentType;
  maskedDocumentNumber?: string;
  issuingCountry?: string;
  submittedAt?: number;
  ledgerUpdatedAt?: number;
  depositedMethodIds?: string[];
  isAdminBackup: true;
  updatedByUid: string;
}

export type WalletRequestKind = 'DEPOSIT' | 'WITHDRAWAL';

export interface AdminWalletRequestBackupInput {
  id: string;
  requestKind: WalletRequestKind;
  userId: string;
  userName: string;
  userEmail: string;
  methodId?: string;
  network: string;
  addressOrWallet: string;
  txHash?: string;
  promoCode?: string;
  bonusPercent?: number;
  bonusAmount?: number;
  amount: number;
  status: RequestStatus;
  createdAt: number;
  reviewedAt?: number;
  reviewNote?: string;
}

export interface CloudWalletRequestBackupPayload {
  id: string;
  requestKind: WalletRequestKind;
  userId: string;
  userName: string;
  userEmail: string;
  methodId?: string;
  network: string;
  addressOrWallet: string;
  txHash?: string;
  promoCode?: string;
  bonusPercent?: number;
  bonusAmount?: number;
  amount: number;
  status: RequestStatus;
  requestCreatedAt: number;
  reviewedAt?: number;
  reviewNote?: string;
  isAdminBackup: true;
  updatedByUid: string;
}

export interface CloudRestoredWalletRequest {
  id: string;
  requestKind: WalletRequestKind;
  userId: string;
  userName: string;
  userEmail: string;
  methodId?: string;
  network: string;
  addressOrWallet: string;
  txHash?: string;
  promoCode?: string;
  bonusPercent?: number;
  bonusAmount?: number;
  amount: number;
  status: RequestStatus;
  createdAt: number;
  reviewedAt?: number;
  reviewNote?: string;
}

export function toWalletRequestBackupInputs(params: {
  deposits: CryptoDepositRequest[];
  withdrawals: CryptoWithdrawalRequest[];
}): AdminWalletRequestBackupInput[] {
  const deposits: AdminWalletRequestBackupInput[] = params.deposits.map((d) => ({
    id: d.id,
    requestKind: 'DEPOSIT',
    userId: d.userId,
    userName: d.userName,
    userEmail: d.userEmail,
    methodId: d.methodId,
    network: d.network,
    addressOrWallet: d.walletAddress,
    txHash: d.txHash,
    promoCode: d.promoCode,
    bonusPercent: d.bonusPercent,
    bonusAmount: d.bonusAmount,
    amount: d.amount,
    status: d.status,
    createdAt: d.createdAt,
    reviewedAt: d.reviewedAt,
    reviewNote: d.reviewNote,
  }));
  const withdrawals: AdminWalletRequestBackupInput[] = params.withdrawals.map((w) => ({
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
    createdAt: w.createdAt,
    reviewedAt: w.reviewedAt,
    reviewNote: w.reviewNote,
  }));
  return [...deposits, ...withdrawals].sort((a, b) => b.createdAt - a.createdAt);
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen);
}

export function sanitizePaymentMethodForCloud(
  method: PaymentMethodConfig,
  uid: string,
  sortOrder = 0
): CloudPaymentMethodPayload | null {
  if (!ID_PATTERN.test(method.id)) return null;
  const cleanUid = clampString(uid, 128);
  if (!cleanUid) return null;

  const label = clampString(method.label, 60);
  const networkName = clampString(method.networkName, 80, 'Payment Channel');
  const address = clampString(method.address, 180);
  if (label.length < 2 || networkName.length < 2 || address.length < 4) return null;

  const minAmountNum = Number(method.minAmount);
  const minAmount =
    Number.isFinite(minAmountNum) && minAmountNum >= 1 && minAmountNum <= 10000
      ? Math.round(minAmountNum * 100) / 100
      : 10;

  const confirmations = clampString(method.confirmations, 100, 'Manual verification');
  const kind: PaymentMethodKind =
    method.kind === 'TRC20' || method.kind === 'BEP20' || method.kind === 'CUSTOM'
      ? method.kind
      : 'CUSTOM';

  const payload: CloudPaymentMethodPayload = {
    id: method.id,
    label,
    networkName,
    address,
    minAmount,
    confirmations: confirmations.length >= 2 ? confirmations : 'Manual verification',
    enabled: method.enabled !== false,
    allowDeposit: method.allowDeposit !== false,
    allowWithdraw: method.allowWithdraw !== false,
    kind,
    hasCustomScanner: Boolean(method.hasCustomScanner),
    category: inferPaymentMethodCategory(method),
    popular: Boolean(method.popular),
    sortOrder: Math.max(0, Math.min(1000, Math.round(sortOrder))),
    isPublicCatalog: true,
    updatedByUid: cleanUid,
  };

  if (
    typeof method.scannerUpdatedAt === 'number' &&
    Number.isFinite(method.scannerUpdatedAt) &&
    method.scannerUpdatedAt >= 0
  ) {
    payload.scannerUpdatedAt = Math.floor(method.scannerUpdatedAt);
  }
  if (typeof method.iconKey === 'string' && method.iconKey.trim().length > 0) {
    payload.iconKey = method.iconKey.trim().slice(0, 40);
  }

  return payload;
}

export function sanitizeWalletRequestBackupForCloud(
  req: AdminWalletRequestBackupInput,
  uid: string
): CloudWalletRequestBackupPayload | null {
  if (!REQUEST_ID_PATTERN.test(req.id)) return null;
  if (!USER_ID_PATTERN.test(req.userId)) return null;
  const cleanUid = clampString(uid, 128);
  if (!cleanUid) return null;

  const userName = clampString(req.userName, 80, 'Trader');
  const userEmail = clampString(req.userEmail, 160);
  const network = clampString(req.network, 80);
  const addressOrWallet = clampString(req.addressOrWallet, 180);
  if (userName.length < 1 || userEmail.length < 3 || network.length < 1) return null;

  const amountNum = Number(req.amount);
  if (!Number.isFinite(amountNum) || amountNum < 1 || amountNum > 100000) return null;

  const requestKind: WalletRequestKind =
    req.requestKind === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'DEPOSIT';
  const status: RequestStatus =
    req.status === 'APPROVED' || req.status === 'REJECTED' ? req.status : 'PENDING';

  const payload: CloudWalletRequestBackupPayload = {
    id: req.id,
    requestKind,
    userId: req.userId,
    userName,
    userEmail,
    network,
    addressOrWallet,
    amount: Math.round(amountNum * 100) / 100,
    status,
    requestCreatedAt:
      typeof req.createdAt === 'number' && Number.isFinite(req.createdAt) && req.createdAt >= 0
        ? Math.floor(req.createdAt)
        : Date.now(),
    isAdminBackup: true,
    updatedByUid: cleanUid,
  };

  if (typeof req.methodId === 'string' && req.methodId.trim().length > 0) {
    payload.methodId = req.methodId.trim().slice(0, 40);
  }
  if (typeof req.txHash === 'string' && req.txHash.trim().length > 0) {
    payload.txHash = req.txHash.trim().slice(0, 160);
  }
  const promoCode = normalizePromoCode(req.promoCode);
  if (isValidPromoCodeFormat(promoCode)) {
    payload.promoCode = promoCode;
  }
  if (
    typeof req.bonusPercent === 'number' &&
    Number.isFinite(req.bonusPercent) &&
    req.bonusPercent >= 0 &&
    req.bonusPercent <= 500
  ) {
    payload.bonusPercent = Math.round(req.bonusPercent * 100) / 100;
  }
  if (
    typeof req.bonusAmount === 'number' &&
    Number.isFinite(req.bonusAmount) &&
    req.bonusAmount >= 0 &&
    req.bonusAmount <= 500000
  ) {
    payload.bonusAmount = Math.round(req.bonusAmount * 100) / 100;
  }
  if (
    typeof req.reviewedAt === 'number' &&
    Number.isFinite(req.reviewedAt) &&
    req.reviewedAt >= 0
  ) {
    payload.reviewedAt = Math.floor(req.reviewedAt);
  }
  const note = clampString(req.reviewNote, 200);
  if (note.length > 0) {
    payload.reviewNote = note;
  }

  return payload;
}

export function cloudWalletRequestDocToItem(
  raw: Record<string, unknown>
): CloudRestoredWalletRequest | null {
  const id = typeof raw.id === 'string' && REQUEST_ID_PATTERN.test(raw.id) ? raw.id : '';
  const userId =
    typeof raw.userId === 'string' && USER_ID_PATTERN.test(raw.userId) ? raw.userId : '';
  if (!id || !userId) return null;

  const requestKind: WalletRequestKind | null =
    raw.requestKind === 'DEPOSIT' || raw.requestKind === 'WITHDRAWAL' ? raw.requestKind : null;
  if (!requestKind) return null;

  const status: RequestStatus =
    raw.status === 'APPROVED' || raw.status === 'REJECTED' ? raw.status : 'PENDING';
  const amount = Number(raw.amount);
  if (!Number.isFinite(amount) || amount < 1 || amount > 100000) return null;

  const userName = clampString(raw.userName, 80, 'Trader');
  const userEmail = clampString(raw.userEmail, 160);
  const network = clampString(raw.network, 80);
  if (userName.length < 1 || userEmail.length < 3 || network.length < 1) return null;

  const promoCode = normalizePromoCode(raw.promoCode);
  const bonusPercentRaw = Number(raw.bonusPercent);
  const bonusAmountRaw = Number(raw.bonusAmount);

  return {
    id,
    requestKind,
    userId,
    userName,
    userEmail,
    methodId:
      typeof raw.methodId === 'string' && raw.methodId.trim().length > 0
        ? raw.methodId.trim().slice(0, 40)
        : undefined,
    network,
    addressOrWallet: clampString(raw.addressOrWallet, 180),
    txHash:
      typeof raw.txHash === 'string' && raw.txHash.trim().length > 0
        ? raw.txHash.trim().slice(0, 160)
        : undefined,
    promoCode: isValidPromoCodeFormat(promoCode) ? promoCode : undefined,
    bonusPercent:
      Number.isFinite(bonusPercentRaw) && bonusPercentRaw >= 0 && bonusPercentRaw <= 500
        ? Math.round(bonusPercentRaw * 100) / 100
        : undefined,
    bonusAmount:
      Number.isFinite(bonusAmountRaw) && bonusAmountRaw >= 0 && bonusAmountRaw <= 500000
        ? Math.round(bonusAmountRaw * 100) / 100
        : undefined,
    amount: Math.round(amount * 100) / 100,
    status,
    createdAt:
      typeof raw.requestCreatedAt === 'number' &&
      Number.isFinite(raw.requestCreatedAt) &&
      raw.requestCreatedAt >= 0
        ? Math.floor(raw.requestCreatedAt)
        : Date.now(),
    reviewedAt:
      typeof raw.reviewedAt === 'number' && Number.isFinite(raw.reviewedAt) && raw.reviewedAt >= 0
        ? Math.floor(raw.reviewedAt)
        : undefined,
    reviewNote:
      typeof raw.reviewNote === 'string' && raw.reviewNote.trim().length > 0
        ? raw.reviewNote.trim().slice(0, 200)
        : undefined,
  };
}

export function sanitizePlatformSettingsForCloud(params: {
  payouts: AssetPayoutMap;
  otcControls: OtcControlMap;
  settingsUpdatedAt?: number;
  uid: string;
}): CloudPlatformSettingsPayload | null {
  const cleanUid = clampString(params.uid, 128);
  if (!cleanUid) return null;

  const payouts: AssetPayoutMap = { ...DEFAULT_ASSET_PAYOUTS };
  for (const sym of Object.keys(ASSET_MAP) as AssetSymbol[]) {
    const rawVal = params.payouts[sym];
    if (isValidPayoutPercent(rawVal)) {
      payouts[sym] = Math.round(rawVal);
    }
  }

  let maxControlUpdatedAt = 0;
  const otcControls = Object.fromEntries(
    OTC_SYMBOLS.map((sym: OtcSymbol) => {
      const src = params.otcControls[sym] ?? DEFAULT_OTC_CONTROLS[sym];
      const controlUpdatedAt =
        typeof src.controlUpdatedAt === 'number' &&
        Number.isFinite(src.controlUpdatedAt) &&
        src.controlUpdatedAt >= 0
          ? Math.floor(src.controlUpdatedAt)
          : undefined;
      if (controlUpdatedAt && controlUpdatedAt > maxControlUpdatedAt) {
        maxControlUpdatedAt = controlUpdatedAt;
      }
      return [
        sym,
        {
          symbol: sym,
          enabled: typeof src.enabled === 'boolean' ? src.enabled : true,
          controlMode: isValidOtcControlMode(src.controlMode) ? src.controlMode : 'NEUTRAL',
          ...(typeof src.upDownMode === 'boolean'
            ? { upDownMode: src.upDownMode }
            : src.controlMode === 'AUTO_MINOR_SIDE'
              ? { upDownMode: true }
              : {}),
          biasStrength:
            typeof src.biasStrength === 'number' &&
            Number.isFinite(src.biasStrength) &&
            src.biasStrength >= 1 &&
            src.biasStrength <= 5
              ? Math.round(src.biasStrength)
              : 4,
          marketPattern: isValidOtcMarketPattern(src.marketPattern)
            ? src.marketPattern
            : 'AUTO_MIXED',
          smoothnessMode: isValidOtcSmoothnessMode(src.smoothnessMode)
            ? src.smoothnessMode
            : 'SMOOTH',
          candleSizeMode: isValidOtcCandleSizeMode(src.candleSizeMode)
            ? src.candleSizeMode
            : 'REALISTIC',
          ...(typeof src.srtrMode === 'boolean' ? { srtrMode: src.srtrMode } : {}),
          ...(controlUpdatedAt !== undefined ? { controlUpdatedAt } : {}),
          ...(typeof src.carryOffset === 'number' &&
          Number.isFinite(src.carryOffset) &&
          Math.abs(src.carryOffset) > 1e-12
            ? { carryOffset: src.carryOffset }
            : {}),
        },
      ];
    })
  ) as OtcControlMap;

  const explicitUpdatedAt =
    typeof params.settingsUpdatedAt === 'number' &&
    Number.isFinite(params.settingsUpdatedAt) &&
    params.settingsUpdatedAt >= 0
      ? Math.floor(params.settingsUpdatedAt)
      : undefined;
  const settingsUpdatedAt =
    explicitUpdatedAt !== undefined
      ? explicitUpdatedAt
      : maxControlUpdatedAt > 0
        ? maxControlUpdatedAt
        : Date.now();

  return {
    payouts,
    otcControls,
    settingsUpdatedAt,
    isPublicCatalog: true,
    updatedByUid: cleanUid,
  };
}

export function sanitizeKycRegistryForCloud(params: {
  emailHash: string;
  kycStatus: 'VERIFIED' | 'UNVERIFIED';
  documentType?: unknown;
  maskedDocumentNumber?: unknown;
  issuingCountry?: unknown;
  verifiedAt?: number;
  uid: string;
}): CloudKycRegistryPayload | null {
  const cleanHash = params.emailHash.trim().toLowerCase();
  if (!SHA256_HEX_PATTERN.test(cleanHash)) return null;
  const cleanUid = clampString(params.uid, 128);
  if (!cleanUid) return null;

  const payload: CloudKycRegistryPayload = {
    emailHash: cleanHash,
    kycStatus: params.kycStatus === 'VERIFIED' ? 'VERIFIED' : 'UNVERIFIED',
    verifiedAt:
      typeof params.verifiedAt === 'number' && Number.isFinite(params.verifiedAt) && params.verifiedAt >= 0
        ? Math.floor(params.verifiedAt)
        : Date.now(),
    isVerifiedRegistry: true,
    updatedByUid: cleanUid,
  };

  if (isValidIdDocumentType(params.documentType)) {
    payload.documentType = params.documentType;
  }
  const masked = clampString(params.maskedDocumentNumber, 30);
  if (masked.length > 0) {
    payload.maskedDocumentNumber = masked;
  }
  const country = clampString(params.issuingCountry, 60);
  if (country.length > 0) {
    payload.issuingCountry = country;
  }

  return payload;
}

export function sanitizeAdminUserBackupForCloud(
  trader: AdminUserBackupInput,
  uid: string
): CloudAdminUserBackupPayload | null {
  if (!USER_ID_PATTERN.test(trader.id)) return null;
  const cleanUid = clampString(uid, 128);
  if (!cleanUid) return null;

  const fullName = clampString(trader.fullName, 80);
  const email = clampString(trader.email, 160);
  const passwordHash = clampString(trader.passwordHash, 220);
  const country = clampString(trader.country, 60, 'United States');

  if (fullName.length < 2 || email.length < 3 || passwordHash.length < 10) {
    return null;
  }

  const kycStatus: KycStatus =
    trader.kycStatus === 'VERIFIED' || trader.kycStatus === 'PENDING_REVIEW'
      ? trader.kycStatus
      : 'UNVERIFIED';

  const payload: CloudAdminUserBackupPayload = {
    id: trader.id,
    fullName,
    email,
    passwordHash,
    country,
    kycStatus,
    demoBalance:
      typeof trader.demoBalance === 'number' && Number.isFinite(trader.demoBalance) && trader.demoBalance >= 0
        ? Math.round(trader.demoBalance * 100) / 100
        : 10000,
    liveBalance:
      typeof trader.liveBalance === 'number' && Number.isFinite(trader.liveBalance) && trader.liveBalance >= 0
        ? Math.round(trader.liveBalance * 100) / 100
        : 0,
    activeMode: isValidAccountMode(trader.activeMode) ? trader.activeMode : 'DEMO',
    accountCreatedAt:
      typeof trader.createdAt === 'number' && Number.isFinite(trader.createdAt) && trader.createdAt >= 0
        ? Math.floor(trader.createdAt)
        : Date.now(),
    isAdminBackup: true,
    updatedByUid: cleanUid,
  };

  const phone = clampString(trader.phone, 40);
  if (phone.length > 0) payload.phone = phone;

  const dob = clampString(trader.dateOfBirth, 20);
  if (dob.length > 0) payload.dateOfBirth = dob;

  if (trader.kycSubmission) {
    if (isValidIdDocumentType(trader.kycSubmission.documentType)) {
      payload.documentType = trader.kycSubmission.documentType;
    }
    const masked = clampString(trader.kycSubmission.maskedDocumentNumber, 30);
    if (masked.length > 0) payload.maskedDocumentNumber = masked;
    const issuingCountry = clampString(trader.kycSubmission.issuingCountry, 60);
    if (issuingCountry.length > 0) payload.issuingCountry = issuingCountry;
    if (
      typeof trader.kycSubmission.submittedAt === 'number' &&
      Number.isFinite(trader.kycSubmission.submittedAt) &&
      trader.kycSubmission.submittedAt >= 0
    ) {
      payload.submittedAt = Math.floor(trader.kycSubmission.submittedAt);
    }
  }

  if (
    typeof trader.ledgerUpdatedAt === 'number' &&
    Number.isFinite(trader.ledgerUpdatedAt) &&
    trader.ledgerUpdatedAt >= 0
  ) {
    payload.ledgerUpdatedAt = Math.floor(trader.ledgerUpdatedAt);
  }
  if (Array.isArray(trader.depositedMethodIds)) {
    const cleanMethods = Array.from(
      new Set(
        trader.depositedMethodIds
          .filter((m): m is string => typeof m === 'string' && ID_PATTERN.test(m.trim()))
          .map((m) => m.trim().slice(0, 40))
      )
    ).slice(0, 20);
    if (cleanMethods.length > 0) {
      payload.depositedMethodIds = cleanMethods;
    }
  }

  return payload;
}

export function sanitizeInlineScannerDataUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (
    trimmed.length < 32 ||
    trimmed.length > 750_000 ||
    !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

export function cloudMethodDocToConfig(
  raw: Record<string, unknown>
): (PaymentMethodConfig & { sortOrder?: number }) | null {
  const id = typeof raw.id === 'string' && ID_PATTERN.test(raw.id) ? raw.id : '';
  const label = clampString(raw.label, 60);
  const address = clampString(raw.address, 180);
  if (!id || label.length < 2 || address.length < 4) return null;

  const defaultMeta = DEFAULT_PAYMENT_METHODS.find((m) => m.id === id);
  const kind: PaymentMethodKind =
    raw.kind === 'TRC20' || raw.kind === 'BEP20' || raw.kind === 'CUSTOM'
      ? raw.kind
      : defaultMeta?.kind ?? 'CUSTOM';

  const cat: PaymentMethodCategory | undefined =
    raw.category === 'E_PAY' || raw.category === 'BANKS' || raw.category === 'CRYPTO'
      ? raw.category
      : defaultMeta?.category;

  const minRaw = Number(raw.minAmount);
  const minAmount =
    Number.isFinite(minRaw) && minRaw >= 1 && minRaw <= 10000
      ? Math.round(minRaw * 100) / 100
      : defaultMeta?.minAmount ?? 10;

  const hasCustomScanner = Boolean(raw.hasCustomScanner);
  const scannerUpdatedAt =
    typeof raw.scannerUpdatedAt === 'number' && Number.isFinite(raw.scannerUpdatedAt)
      ? raw.scannerUpdatedAt
      : undefined;
  const scannerDataUrl = hasCustomScanner
    ? sanitizeInlineScannerDataUrl(raw.scannerDataUrl)
    : undefined;
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
      ? Math.floor(raw.updatedAt)
      : undefined;

  const item: PaymentMethodConfig & { sortOrder?: number } = {
    id,
    label,
    networkName: clampString(raw.networkName, 80, defaultMeta?.networkName ?? 'Payment Network'),
    address,
    minAmount,
    confirmations: clampString(
      raw.confirmations,
      100,
      defaultMeta?.confirmations ?? 'Manual verification'
    ),
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    allowDeposit: typeof raw.allowDeposit === 'boolean' ? raw.allowDeposit : true,
    allowWithdraw: typeof raw.allowWithdraw === 'boolean' ? raw.allowWithdraw : true,
    kind,
    hasCustomScanner,
    scannerUpdatedAt,
    ...(scannerDataUrl ? { scannerDataUrl } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    category: cat,
    popular: typeof raw.popular === 'boolean' ? raw.popular : defaultMeta?.popular,
    iconKey:
      typeof raw.iconKey === 'string' && raw.iconKey.trim()
        ? raw.iconKey.trim().slice(0, 40)
        : defaultMeta?.iconKey,
    sortOrder:
      typeof raw.sortOrder === 'number' && Number.isFinite(raw.sortOrder)
        ? raw.sortOrder
        : undefined,
  };
  item.category = inferPaymentMethodCategory(item);
  return item;
}

export function mergePaymentMethodsWithCloud(params: {
  localMethods: PaymentMethodConfig[];
  cloudMethods: Array<PaymentMethodConfig & { sortOrder?: number }>;
  hasLocalPaymentEdits: boolean;
  deletedIds?: readonly string[];
}): PaymentMethodConfig[] {
  const { localMethods, cloudMethods, hasLocalPaymentEdits, deletedIds } = params;
  if (cloudMethods.length === 0) {
    return localMethods.map((m) => ({ ...m }));
  }

  const deletedSet = new Set(deletedIds ?? []);
  const orderedCloud = [...cloudMethods]
    .filter((cm) => !deletedSet.has(cm.id))
    .sort((a, b) => {
      const sa = typeof a.sortOrder === 'number' ? a.sortOrder : 9999;
      const sb = typeof b.sortOrder === 'number' ? b.sortOrder : 9999;
      return sa - sb;
    });

  if (hasLocalPaymentEdits) {
    // Keep active local modifications while backfilling any custom Cloud channels absent locally
    const localIds = new Set(localMethods.map((m) => m.id));
    const extras = orderedCloud
      .filter((cm) => !localIds.has(cm.id))
      .map(({ sortOrder: _omit, ...rest }) => rest);
    return [...localMethods.map((m) => ({ ...m })), ...extras];
  }

  const cloudMap = new Map<string, PaymentMethodConfig>();
  for (const raw of orderedCloud) {
    const { sortOrder: _omit, ...clean } = raw;
    cloudMap.set(clean.id, clean);
  }

  const merged: PaymentMethodConfig[] = [];
  const seenIds = new Set<string>();

  for (const local of localMethods) {
    const cloudMatch = cloudMap.get(local.id);
    if (cloudMatch) {
      const localTs =
        typeof local.updatedAt === 'number' && Number.isFinite(local.updatedAt)
          ? local.updatedAt
          : 0;
      const cloudTs =
        typeof cloudMatch.updatedAt === 'number' && Number.isFinite(cloudMatch.updatedAt)
          ? cloudMatch.updatedAt
          : 0;

      if (localTs > 0 && localTs > cloudTs) {
        // Local edit is strictly newer than cloud record — never revert!
        merged.push({ ...local });
      } else {
        const useCloudScanner =
          cloudTs > 0 || cloudTs >= localTs
            ? Boolean(cloudMatch.hasCustomScanner)
            : Boolean(local.hasCustomScanner || cloudMatch.hasCustomScanner);
        const nextScannerUpdatedAt = useCloudScanner
          ? (cloudMatch.scannerUpdatedAt ?? local.scannerUpdatedAt)
          : (cloudMatch.scannerUpdatedAt ?? local.scannerUpdatedAt);
        const nextScannerDataUrl = useCloudScanner
          ? (cloudMatch.scannerDataUrl ??
            (local.hasCustomScanner &&
            (!cloudMatch.scannerUpdatedAt ||
              !local.scannerUpdatedAt ||
              cloudMatch.scannerUpdatedAt === local.scannerUpdatedAt)
              ? local.scannerDataUrl
              : undefined))
          : undefined;
        const maxUpdatedAt = Math.max(localTs, cloudTs);

        merged.push({
          ...local,
          ...cloudMatch,
          hasCustomScanner: useCloudScanner,
          scannerUpdatedAt: nextScannerUpdatedAt,
          ...(nextScannerDataUrl ? { scannerDataUrl: nextScannerDataUrl } : { scannerDataUrl: undefined }),
          ...(maxUpdatedAt > 0 ? { updatedAt: maxUpdatedAt } : {}),
        });
      }
    } else {
      merged.push({ ...local });
    }
    seenIds.add(local.id);
  }

  for (const raw of orderedCloud) {
    if (!seenIds.has(raw.id)) {
      const { sortOrder: _omit, ...clean } = raw;
      merged.push(clean);
      seenIds.add(raw.id);
    }
  }

  return merged;
}

export function mergePaymentMethodListsMonotonic(
  current: readonly PaymentMethodConfig[],
  incoming: readonly PaymentMethodConfig[]
): PaymentMethodConfig[] {
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return current.map((m) => ({ ...m }));
  }
  const currentById = new Map(current.map((m) => [m.id, m]));
  return incoming.map((next) => {
    const prev = currentById.get(next.id);
    if (!prev) return { ...next };
    const prevTs =
      typeof prev.updatedAt === 'number' && Number.isFinite(prev.updatedAt) ? prev.updatedAt : 0;
    const nextTs =
      typeof next.updatedAt === 'number' && Number.isFinite(next.updatedAt) ? next.updatedAt : 0;
    if (prevTs > 0 && prevTs > nextTs) {
      return { ...prev };
    }
    if (next.hasCustomScanner && !next.scannerDataUrl && prev.hasCustomScanner && prev.scannerDataUrl) {
      const sameScannerVersion =
        !next.scannerUpdatedAt || !prev.scannerUpdatedAt || next.scannerUpdatedAt === prev.scannerUpdatedAt;
      if (sameScannerVersion) {
        return { ...next, scannerDataUrl: prev.scannerDataUrl };
      }
    }
    return { ...next };
  });
}

export function isSamePaymentMethodCatalogData(
  a: PaymentMethodConfig,
  b: PaymentMethodConfig
): boolean {
  return (
    a.id === b.id &&
    a.label === b.label &&
    a.networkName === b.networkName &&
    a.address === b.address &&
    a.minAmount === b.minAmount &&
    a.confirmations === b.confirmations &&
    a.enabled === b.enabled &&
    a.allowDeposit === b.allowDeposit &&
    a.allowWithdraw === b.allowWithdraw &&
    a.kind === b.kind &&
    Boolean(a.hasCustomScanner) === Boolean(b.hasCustomScanner) &&
    (a.scannerUpdatedAt ?? 0) === (b.scannerUpdatedAt ?? 0) &&
    inferPaymentMethodCategory(a) === inferPaymentMethodCategory(b) &&
    Boolean(a.popular) === Boolean(b.popular)
  );
}

export interface CloudAdminNotificationPayload {
  id: string;
  title: string;
  message: string;
  category: NotificationCategory;
  sentAt: number;
  isPublicNotification: true;
  updatedByUid: string;
}

export function sanitizeNotificationForCloud(
  notif: AdminBroadcastNotification,
  uid: string
): CloudAdminNotificationPayload | null {
  if (!REQUEST_ID_PATTERN.test(notif.id)) return null;
  const cleanUid = clampString(uid, 128);
  if (!cleanUid) return null;

  const title = clampString(notif.title, 90);
  const message = clampString(notif.message, 600);
  if (title.length < 2 || message.length < 3) return null;

  const category: NotificationCategory = isValidNotificationCategory(notif.category)
    ? notif.category
    : 'INFO';

  return {
    id: notif.id,
    title,
    message,
    category,
    sentAt:
      typeof notif.createdAt === 'number' && Number.isFinite(notif.createdAt) && notif.createdAt >= 0
        ? Math.floor(notif.createdAt)
        : Date.now(),
    isPublicNotification: true,
    updatedByUid: cleanUid,
  };
}

export function cloudNotificationDocToItem(
  raw: Record<string, unknown>
): AdminBroadcastNotification | null {
  const id = typeof raw.id === 'string' && REQUEST_ID_PATTERN.test(raw.id) ? raw.id : '';
  if (!id) return null;
  const title = clampString(raw.title, 90);
  const message = clampString(raw.message, 600);
  if (title.length < 2 || message.length < 3) return null;

  const category: NotificationCategory = isValidNotificationCategory(raw.category)
    ? raw.category
    : 'INFO';
  const createdAt =
    typeof raw.sentAt === 'number' && Number.isFinite(raw.sentAt) && raw.sentAt >= 0
      ? Math.floor(raw.sentAt)
      : Date.now();

  return {
    id,
    title,
    message,
    category,
    createdAt,
  };
}

export interface CloudBonusCodePayload {
  id: string;
  code: string;
  bonusPercent: number;
  minDeposit: number;
  enabled: boolean;
  codeCreatedAt: number;
  codeUpdatedAt: number;
  isPublicPromo: true;
  updatedByUid: string;
}

export function sanitizeBonusCodeForCloud(
  promo: BonusPromoCode,
  uid: string
): CloudBonusCodePayload | null {
  if (!REQUEST_ID_PATTERN.test(promo.id)) return null;
  const cleanUid = clampString(uid, 128);
  if (!cleanUid) return null;

  const code = normalizePromoCode(promo.code);
  if (!isValidPromoCodeFormat(code)) return null;

  const pct = Number(promo.bonusPercent);
  if (!Number.isFinite(pct) || pct < 1 || pct > 500) return null;

  const minDep = Number(promo.minDeposit);
  const safeMinDep =
    Number.isFinite(minDep) && minDep >= 1 && minDep <= 100000
      ? Math.round(minDep * 100) / 100
      : 1;

  const now = Date.now();
  return {
    id: promo.id,
    code,
    bonusPercent: Math.round(pct * 100) / 100,
    minDeposit: safeMinDep,
    enabled: promo.enabled !== false,
    codeCreatedAt:
      typeof promo.createdAt === 'number' && Number.isFinite(promo.createdAt) && promo.createdAt >= 0
        ? Math.floor(promo.createdAt)
        : now,
    codeUpdatedAt:
      typeof promo.updatedAt === 'number' && Number.isFinite(promo.updatedAt) && promo.updatedAt >= 0
        ? Math.floor(promo.updatedAt)
        : now,
    isPublicPromo: true,
    updatedByUid: cleanUid,
  };
}

export function cloudBonusCodeDocToItem(
  raw: Record<string, unknown>
): BonusPromoCode | null {
  const id = typeof raw.id === 'string' && REQUEST_ID_PATTERN.test(raw.id) ? raw.id : '';
  if (!id) return null;

  const code = normalizePromoCode(raw.code);
  if (!isValidPromoCodeFormat(code)) return null;

  const pct = Number(raw.bonusPercent);
  if (!Number.isFinite(pct) || pct < 1 || pct > 500) return null;

  const minDep = Number(raw.minDeposit);
  const safeMinDep =
    Number.isFinite(minDep) && minDep >= 1 && minDep <= 100000
      ? Math.round(minDep * 100) / 100
      : 1;

  const now = Date.now();
  const createdAt =
    typeof raw.codeCreatedAt === 'number' && Number.isFinite(raw.codeCreatedAt) && raw.codeCreatedAt >= 0
      ? Math.floor(raw.codeCreatedAt)
      : now;
  const updatedAt =
    typeof raw.codeUpdatedAt === 'number' && Number.isFinite(raw.codeUpdatedAt) && raw.codeUpdatedAt >= 0
      ? Math.floor(raw.codeUpdatedAt)
      : createdAt;

  return {
    id,
    code,
    bonusPercent: Math.round(pct * 100) / 100,
    minDeposit: safeMinDep,
    enabled: raw.enabled !== false,
    createdAt,
    updatedAt,
  };
}

export interface CloudAffiliateProgramConfigPayload {
  enabled: boolean;
  defaultModel: AffiliateCommissionModel;
  subAffiliatePercent: number;
  minPayout: number;
  weeklyPayoutDay: string;
  autoApprovePartners: boolean;
  isPublicCatalog: true;
  updatedByUid: string;
}

export function sanitizeAffiliateProgramConfigForCloud(
  settings: AffiliateProgramSettings,
  uid: string
): CloudAffiliateProgramConfigPayload | null {
  const cleanUid = clampString(uid, 128);
  if (!cleanUid) return null;

  const defaultModel: AffiliateCommissionModel =
    settings.defaultModel === 'REVSHARE' || settings.defaultModel === 'TURNOVER'
      ? settings.defaultModel
      : 'HYBRID';

  const subRaw = Number(settings.subAffiliatePercent);
  const subAffiliatePercent =
    Number.isFinite(subRaw) && subRaw >= 0 && subRaw <= 50
      ? Math.round(subRaw * 100) / 100
      : DEFAULT_AFFILIATE_PROGRAM_SETTINGS.subAffiliatePercent;

  const minRaw = Number(settings.minPayout);
  const minPayout =
    Number.isFinite(minRaw) && minRaw >= 1 && minRaw <= 10000
      ? Math.round(minRaw * 100) / 100
      : DEFAULT_AFFILIATE_PROGRAM_SETTINGS.minPayout;

  const weeklyPayoutDay = clampString(
    settings.weeklyPayoutDay,
    40,
    DEFAULT_AFFILIATE_PROGRAM_SETTINGS.weeklyPayoutDay
  );

  return {
    enabled: settings.enabled !== false,
    defaultModel,
    subAffiliatePercent,
    minPayout,
    weeklyPayoutDay: weeklyPayoutDay.length >= 2 ? weeklyPayoutDay : 'Every Tuesday',
    autoApprovePartners: settings.autoApprovePartners !== false,
    isPublicCatalog: true,
    updatedByUid: cleanUid,
  };
}

export function cloudAffiliateProgramConfigDocToItem(
  raw: Record<string, unknown>
): AffiliateProgramSettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const defaultModel: AffiliateCommissionModel =
    raw.defaultModel === 'REVSHARE' || raw.defaultModel === 'TURNOVER'
      ? raw.defaultModel
      : 'HYBRID';

  const subRaw = Number(raw.subAffiliatePercent);
  const minRaw = Number(raw.minPayout);

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    defaultModel,
    subAffiliatePercent:
      Number.isFinite(subRaw) && subRaw >= 0 && subRaw <= 50
        ? Math.round(subRaw * 100) / 100
        : DEFAULT_AFFILIATE_PROGRAM_SETTINGS.subAffiliatePercent,
    minPayout:
      Number.isFinite(minRaw) && minRaw >= 1 && minRaw <= 10000
        ? Math.round(minRaw * 100) / 100
        : DEFAULT_AFFILIATE_PROGRAM_SETTINGS.minPayout,
    weeklyPayoutDay: clampString(
      raw.weeklyPayoutDay,
      40,
      DEFAULT_AFFILIATE_PROGRAM_SETTINGS.weeklyPayoutDay
    ),
    autoApprovePartners:
      typeof raw.autoApprovePartners === 'boolean' ? raw.autoApprovePartners : true,
  };
}

export interface CloudAdminAffiliateBackupPayload {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  partnerCode: string;
  status: AffiliatePartnerStatus;
  commissionModel: AffiliateCommissionModel;
  level: number;
  customRevSharePercent?: number | null;
  customTurnoverPercent?: number | null;
  parentPartnerId?: string;
  parentPartnerCode?: string;
  clicksCount: number;
  registrationsCount: number;
  ftdCount: number;
  totalDepositsAmount: number;
  totalTurnoverAmount: number;
  revShareEarned: number;
  turnoverEarned: number;
  subAffiliateEarned: number;
  manualAdjustment: number;
  totalWithdrawn: number;
  pendingWithdrawal: number;
  partnerCreatedAt: number;
  isAdminBackup: true;
  updatedByUid: string;
}

export function sanitizeAdminAffiliateForCloud(
  partner: AffiliatePartner,
  uid: string
): CloudAdminAffiliateBackupPayload | null {
  if (!USER_ID_PATTERN.test(partner.id)) return null;
  if (!USER_ID_PATTERN.test(partner.userId)) return null;
  const cleanUid = clampString(uid, 128);
  if (!cleanUid) return null;

  const fullName = clampString(partner.fullName, 80, 'Partner');
  const email = clampString(partner.email, 160);
  const partnerCode = normalizePartnerCode(partner.partnerCode);
  if (fullName.length < 1 || email.length < 3 || !isValidPartnerCode(partnerCode)) return null;

  const status: AffiliatePartnerStatus =
    partner.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE';
  const commissionModel: AffiliateCommissionModel =
    partner.commissionModel === 'REVSHARE' || partner.commissionModel === 'TURNOVER'
      ? partner.commissionModel
      : 'HYBRID';
  const levelNum = Math.round(Number(partner.level) || 1);
  const level = Math.max(1, Math.min(7, levelNum));

  const payload: CloudAdminAffiliateBackupPayload = {
    id: partner.id,
    userId: partner.userId,
    fullName,
    email,
    partnerCode,
    status,
    commissionModel,
    level,
    customRevSharePercent:
      typeof partner.customRevSharePercent === 'number' &&
      Number.isFinite(partner.customRevSharePercent) &&
      partner.customRevSharePercent >= 0 &&
      partner.customRevSharePercent <= 95
        ? Math.round(partner.customRevSharePercent * 100) / 100
        : null,
    customTurnoverPercent:
      typeof partner.customTurnoverPercent === 'number' &&
      Number.isFinite(partner.customTurnoverPercent) &&
      partner.customTurnoverPercent >= 0 &&
      partner.customTurnoverPercent <= 15
        ? Math.round(partner.customTurnoverPercent * 100) / 100
        : null,
    clicksCount: Math.max(0, Math.floor(Number(partner.clicksCount) || 0)),
    registrationsCount: Math.max(0, Math.floor(Number(partner.registrationsCount) || 0)),
    ftdCount: Math.max(0, Math.floor(Number(partner.ftdCount) || 0)),
    totalDepositsAmount: Math.max(0, Math.round((Number(partner.totalDepositsAmount) || 0) * 100) / 100),
    totalTurnoverAmount: Math.max(0, Math.round((Number(partner.totalTurnoverAmount) || 0) * 100) / 100),
    revShareEarned: Math.round((Number(partner.revShareEarned) || 0) * 100) / 100,
    turnoverEarned: Math.max(0, Math.round((Number(partner.turnoverEarned) || 0) * 100) / 100),
    subAffiliateEarned: Math.max(0, Math.round((Number(partner.subAffiliateEarned) || 0) * 100) / 100),
    manualAdjustment: Math.round((Number(partner.manualAdjustment) || 0) * 100) / 100,
    totalWithdrawn: Math.max(0, Math.round((Number(partner.totalWithdrawn) || 0) * 100) / 100),
    pendingWithdrawal: Math.max(0, Math.round((Number(partner.pendingWithdrawal) || 0) * 100) / 100),
    partnerCreatedAt:
      typeof partner.createdAt === 'number' && Number.isFinite(partner.createdAt) && partner.createdAt >= 0
        ? Math.floor(partner.createdAt)
        : Date.now(),
    isAdminBackup: true,
    updatedByUid: cleanUid,
  };

  if (typeof partner.parentPartnerId === 'string' && partner.parentPartnerId.trim().length > 0) {
    payload.parentPartnerId = partner.parentPartnerId.trim().slice(0, 64);
  }
  const parentCode = normalizePartnerCode(partner.parentPartnerCode);
  if (isValidPartnerCode(parentCode)) {
    payload.parentPartnerCode = parentCode;
  }

  return payload;
}

export function cloudAdminAffiliateDocToItem(
  raw: Record<string, unknown>
): AffiliatePartner | null {
  const id = typeof raw.id === 'string' && USER_ID_PATTERN.test(raw.id) ? raw.id : '';
  const userId = typeof raw.userId === 'string' && USER_ID_PATTERN.test(raw.userId) ? raw.userId : '';
  const partnerCode = normalizePartnerCode(raw.partnerCode);
  const fullName = clampString(raw.fullName, 80, 'Partner');
  const email = clampString(raw.email, 160);
  if (!id || !userId || !isValidPartnerCode(partnerCode) || email.length < 3) return null;

  const status: AffiliatePartnerStatus =
    raw.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE';
  const commissionModel: AffiliateCommissionModel =
    raw.commissionModel === 'REVSHARE' || raw.commissionModel === 'TURNOVER'
      ? raw.commissionModel
      : 'HYBRID';
  const level = Math.max(1, Math.min(7, Math.round(Number(raw.level) || 1)));
  const createdAt =
    typeof raw.partnerCreatedAt === 'number' &&
    Number.isFinite(raw.partnerCreatedAt) &&
    raw.partnerCreatedAt >= 0
      ? Math.floor(raw.partnerCreatedAt)
      : Date.now();

  return {
    id,
    userId,
    fullName,
    email,
    partnerCode,
    status,
    commissionModel,
    level,
    customRevSharePercent:
      typeof raw.customRevSharePercent === 'number' &&
      Number.isFinite(raw.customRevSharePercent) &&
      raw.customRevSharePercent >= 0 &&
      raw.customRevSharePercent <= 95
        ? Math.round(raw.customRevSharePercent * 100) / 100
        : null,
    customTurnoverPercent:
      typeof raw.customTurnoverPercent === 'number' &&
      Number.isFinite(raw.customTurnoverPercent) &&
      raw.customTurnoverPercent >= 0 &&
      raw.customTurnoverPercent <= 15
        ? Math.round(raw.customTurnoverPercent * 100) / 100
        : null,
    parentPartnerId:
      typeof raw.parentPartnerId === 'string' && raw.parentPartnerId.trim().length > 0
        ? raw.parentPartnerId.trim().slice(0, 64)
        : null,
    parentPartnerCode:
      typeof raw.parentPartnerCode === 'string' && isValidPartnerCode(normalizePartnerCode(raw.parentPartnerCode))
        ? normalizePartnerCode(raw.parentPartnerCode)
        : null,
    clicksCount: Math.max(0, Math.floor(Number(raw.clicksCount) || 0)),
    registrationsCount: Math.max(0, Math.floor(Number(raw.registrationsCount) || 0)),
    ftdCount: Math.max(0, Math.floor(Number(raw.ftdCount) || 0)),
    totalDepositsAmount: Math.max(0, Math.round((Number(raw.totalDepositsAmount) || 0) * 100) / 100),
    totalTurnoverAmount: Math.max(0, Math.round((Number(raw.totalTurnoverAmount) || 0) * 100) / 100),
    revShareEarned: Math.round((Number(raw.revShareEarned) || 0) * 100) / 100,
    turnoverEarned: Math.max(0, Math.round((Number(raw.turnoverEarned) || 0) * 100) / 100),
    subAffiliateEarned: Math.max(0, Math.round((Number(raw.subAffiliateEarned) || 0) * 100) / 100),
    manualAdjustment: Math.round((Number(raw.manualAdjustment) || 0) * 100) / 100,
    totalWithdrawn: Math.max(0, Math.round((Number(raw.totalWithdrawn) || 0) * 100) / 100),
    pendingWithdrawal: Math.max(0, Math.round((Number(raw.pendingWithdrawal) || 0) * 100) / 100),
    campaigns: [],
    createdAt,
    updatedAt: createdAt,
  };
}

export interface CloudAdminAffiliatePayoutBackupPayload {
  id: string;
  partnerId: string;
  userId: string;
  partnerName: string;
  partnerEmail: string;
  partnerCode: string;
  methodId: string;
  network: string;
  destinationAddress: string;
  amount: number;
  status: AffiliatePayoutStatus;
  requestCreatedAt: number;
  reviewedAt?: number;
  reviewNote?: string;
  isAdminBackup: true;
  updatedByUid: string;
}

export function sanitizeAdminAffiliatePayoutForCloud(
  payout: AffiliatePayoutRequest,
  uid: string
): CloudAdminAffiliatePayoutBackupPayload | null {
  if (!REQUEST_ID_PATTERN.test(payout.id)) return null;
  if (!USER_ID_PATTERN.test(payout.partnerId)) return null;
  if (!USER_ID_PATTERN.test(payout.userId)) return null;
  const cleanUid = clampString(uid, 128);
  if (!cleanUid) return null;

  const partnerName = clampString(payout.partnerName, 80, 'Partner');
  const partnerEmail = clampString(payout.partnerEmail, 160);
  const partnerCode = normalizePartnerCode(payout.partnerCode);
  const methodId = clampString(payout.methodId, 40);
  const network = clampString(payout.network, 80);
  const destinationAddress = clampString(payout.destinationAddress, 180);
  if (
    partnerName.length < 1 ||
    partnerEmail.length < 3 ||
    !isValidPartnerCode(partnerCode) ||
    methodId.length < 1 ||
    network.length < 1 ||
    destinationAddress.length < 3
  ) {
    return null;
  }

  const amount = Number(payout.amount);
  if (!Number.isFinite(amount) || amount < 1 || amount > 500000) return null;

  const status: AffiliatePayoutStatus =
    payout.status === 'APPROVED' || payout.status === 'REJECTED' ? payout.status : 'PENDING';

  const payload: CloudAdminAffiliatePayoutBackupPayload = {
    id: payout.id,
    partnerId: payout.partnerId,
    userId: payout.userId,
    partnerName,
    partnerEmail,
    partnerCode,
    methodId,
    network,
    destinationAddress,
    amount: Math.round(amount * 100) / 100,
    status,
    requestCreatedAt:
      typeof payout.createdAt === 'number' && Number.isFinite(payout.createdAt) && payout.createdAt >= 0
        ? Math.floor(payout.createdAt)
        : Date.now(),
    isAdminBackup: true,
    updatedByUid: cleanUid,
  };

  if (typeof payout.reviewedAt === 'number' && Number.isFinite(payout.reviewedAt) && payout.reviewedAt >= 0) {
    payload.reviewedAt = Math.floor(payout.reviewedAt);
  }
  const note = clampString(payout.reviewNote, 200);
  if (note.length > 0) {
    payload.reviewNote = note;
  }

  return payload;
}

export function cloudAdminAffiliatePayoutDocToItem(
  raw: Record<string, unknown>
): AffiliatePayoutRequest | null {
  const id = typeof raw.id === 'string' && REQUEST_ID_PATTERN.test(raw.id) ? raw.id : '';
  const partnerId = typeof raw.partnerId === 'string' && USER_ID_PATTERN.test(raw.partnerId) ? raw.partnerId : '';
  const userId = typeof raw.userId === 'string' && USER_ID_PATTERN.test(raw.userId) ? raw.userId : '';
  const partnerCode = normalizePartnerCode(raw.partnerCode);
  const amount = Number(raw.amount);
  if (!id || !partnerId || !userId || !isValidPartnerCode(partnerCode) || !Number.isFinite(amount) || amount < 1) {
    return null;
  }

  const status: AffiliatePayoutStatus =
    raw.status === 'APPROVED' || raw.status === 'REJECTED' ? raw.status : 'PENDING';

  return {
    id,
    partnerId,
    userId,
    partnerName: clampString(raw.partnerName, 80, 'Partner'),
    partnerEmail: clampString(raw.partnerEmail, 160),
    partnerCode,
    methodId: clampString(raw.methodId, 40),
    network: clampString(raw.network, 80),
    destinationAddress: clampString(raw.destinationAddress, 180),
    amount: Math.round(amount * 100) / 100,
    status,
    createdAt:
      typeof raw.requestCreatedAt === 'number' &&
      Number.isFinite(raw.requestCreatedAt) &&
      raw.requestCreatedAt >= 0
        ? Math.floor(raw.requestCreatedAt)
        : Date.now(),
    reviewedAt:
      typeof raw.reviewedAt === 'number' && Number.isFinite(raw.reviewedAt) && raw.reviewedAt >= 0
        ? Math.floor(raw.reviewedAt)
        : undefined,
    reviewNote:
      typeof raw.reviewNote === 'string' && raw.reviewNote.trim().length > 0
        ? raw.reviewNote.trim().slice(0, 200)
        : undefined,
  };
}

export interface CloudAdminAffiliateAttributionBackupPayload {
  traderUserId: string;
  traderNameMasked: string;
  traderEmailMasked: string;
  partnerId: string;
  partnerCode: string;
  campaignId?: string;
  campaignSlug?: string;
  registeredAt: number;
  ftdTriggered: boolean;
  ftdAt?: number;
  totalDeposited: number;
  liveTradesCount: number;
  liveTurnover: number;
  commissionGenerated: number;
  isAdminBackup: true;
  updatedByUid: string;
}

export function sanitizeAdminAffiliateAttributionForCloud(
  attr: AffiliateReferralAttribution,
  uid: string
): CloudAdminAffiliateAttributionBackupPayload | null {
  if (!USER_ID_PATTERN.test(attr.traderUserId)) return null;
  if (!USER_ID_PATTERN.test(attr.partnerId)) return null;
  const cleanUid = clampString(uid, 128);
  if (!cleanUid) return null;

  const partnerCode = normalizePartnerCode(attr.partnerCode);
  const traderNameMasked = clampString(attr.traderNameMasked, 80, 'Trader');
  const traderEmailMasked = clampString(attr.traderEmailMasked, 160, '***');
  if (!isValidPartnerCode(partnerCode) || traderNameMasked.length < 1 || traderEmailMasked.length < 3) {
    return null;
  }

  const payload: CloudAdminAffiliateAttributionBackupPayload = {
    traderUserId: attr.traderUserId,
    traderNameMasked,
    traderEmailMasked,
    partnerId: attr.partnerId,
    partnerCode,
    registeredAt:
      typeof attr.registeredAt === 'number' && Number.isFinite(attr.registeredAt) && attr.registeredAt >= 0
        ? Math.floor(attr.registeredAt)
        : Date.now(),
    ftdTriggered: Boolean(attr.ftdTriggered),
    totalDeposited: Math.max(0, Math.round((Number(attr.totalDeposited) || 0) * 100) / 100),
    liveTradesCount: Math.max(0, Math.floor(Number(attr.liveTradesCount) || 0)),
    liveTurnover: Math.max(0, Math.round((Number(attr.liveTurnover) || 0) * 100) / 100),
    commissionGenerated: Math.round((Number(attr.commissionGenerated) || 0) * 100) / 100,
    isAdminBackup: true,
    updatedByUid: cleanUid,
  };

  if (typeof attr.campaignId === 'string' && attr.campaignId.trim().length > 0) {
    payload.campaignId = attr.campaignId.trim().slice(0, 64);
  }
  const slug = normalizeCampaignSlug(attr.campaignSlug);
  if (slug.length > 0) {
    payload.campaignSlug = slug.slice(0, 40);
  }
  if (typeof attr.ftdAt === 'number' && Number.isFinite(attr.ftdAt) && attr.ftdAt >= 0) {
    payload.ftdAt = Math.floor(attr.ftdAt);
  }

  return payload;
}

export function cloudAdminAffiliateAttributionDocToItem(
  raw: Record<string, unknown>
): AffiliateReferralAttribution | null {
  const traderUserId =
    typeof raw.traderUserId === 'string' && USER_ID_PATTERN.test(raw.traderUserId)
      ? raw.traderUserId
      : '';
  const partnerId =
    typeof raw.partnerId === 'string' && USER_ID_PATTERN.test(raw.partnerId)
      ? raw.partnerId
      : '';
  const partnerCode = normalizePartnerCode(raw.partnerCode);
  if (!traderUserId || !partnerId || !isValidPartnerCode(partnerCode)) return null;

  return {
    traderUserId,
    traderNameMasked: clampString(raw.traderNameMasked, 80, 'Trader'),
    traderEmailMasked: clampString(raw.traderEmailMasked, 160, '***'),
    partnerId,
    partnerCode,
    campaignId:
      typeof raw.campaignId === 'string' && raw.campaignId.trim().length > 0
        ? raw.campaignId.trim().slice(0, 64)
        : undefined,
    campaignSlug:
      typeof raw.campaignSlug === 'string' && normalizeCampaignSlug(raw.campaignSlug).length > 0
        ? normalizeCampaignSlug(raw.campaignSlug)
        : undefined,
    registeredAt:
      typeof raw.registeredAt === 'number' &&
      Number.isFinite(raw.registeredAt) &&
      raw.registeredAt >= 0
        ? Math.floor(raw.registeredAt)
        : Date.now(),
    ftdTriggered: Boolean(raw.ftdTriggered),
    ftdAt:
      typeof raw.ftdAt === 'number' && Number.isFinite(raw.ftdAt) && raw.ftdAt >= 0
        ? Math.floor(raw.ftdAt)
        : undefined,
    totalDeposited: Math.max(0, Math.round((Number(raw.totalDeposited) || 0) * 100) / 100),
    liveTradesCount: Math.max(0, Math.floor(Number(raw.liveTradesCount) || 0)),
    liveTurnover: Math.max(0, Math.round((Number(raw.liveTurnover) || 0) * 100) / 100),
    commissionGenerated: Math.round((Number(raw.commissionGenerated) || 0) * 100) / 100,
  };
}

export function encodePendingTradesJson(trades: readonly ActiveTrade[]): string {
  if (!Array.isArray(trades) || trades.length === 0) return '[]';
  const compact: ActiveTrade[] = [];
  for (const tr of trades) {
    const symbol =
      tr && typeof tr.symbol === 'string' && tr.symbol in ASSET_MAP
        ? (tr.symbol as AssetSymbol)
        : null;
    if (
      !tr ||
      typeof tr.id !== 'string' ||
      !REQUEST_ID_PATTERN.test(tr.id) ||
      !symbol ||
      (tr.direction !== 'UP' && tr.direction !== 'DOWN')
    ) {
      continue;
    }
    const amount = Math.round(Number(tr.amount) * 100) / 100;
    const payoutPercent = Math.round(Number(tr.payoutPercent) * 100) / 100;
    const entryPrice = Number(tr.entryPrice);
    const openedAt = Math.floor(Number(tr.openedAt));
    const expiresAt = Math.floor(Number(tr.expiresAt));
    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > 100000 ||
      !Number.isFinite(payoutPercent) ||
      payoutPercent < 1 ||
      payoutPercent > 200 ||
      !Number.isFinite(entryPrice) ||
      entryPrice <= 0 ||
      !Number.isFinite(openedAt) ||
      openedAt < 0 ||
      !Number.isFinite(expiresAt) ||
      expiresAt < openedAt
    ) {
      continue;
    }
    compact.push({
      id: tr.id,
      symbol,
      pair: ASSET_MAP[symbol].pair,
      direction: tr.direction,
      amount,
      payoutPercent,
      entryPrice,
      openedAt,
      expiresAt,
      durationSeconds: isValidTradeDurationSeconds(tr.durationSeconds)
        ? tr.durationSeconds
        : isValidExpiration(tr.durationSeconds)
          ? tr.durationSeconds
          : 60,
      ...(tr.stakeDeducted === true ? { stakeDeducted: true } : {}),
    });
    if (compact.length >= 50) break;
  }
  const encoded = JSON.stringify(compact);
  if (encoded.length <= 60000) return encoded;
  const fallback = compact.slice(0, 30);
  const fallbackEncoded = JSON.stringify(fallback);
  return fallbackEncoded.length <= 60000 ? fallbackEncoded : JSON.stringify(compact.slice(0, 15));
}

export function decodePendingTradesJson(raw: unknown): ActiveTrade[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const result: ActiveTrade[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const tr = item as Record<string, unknown>;
      const id = typeof tr.id === 'string' && REQUEST_ID_PATTERN.test(tr.id) ? tr.id : '';
      const symbol =
        typeof tr.symbol === 'string' && tr.symbol in ASSET_MAP ? (tr.symbol as AssetSymbol) : null;
      const direction = tr.direction === 'UP' || tr.direction === 'DOWN' ? tr.direction : null;
      if (!id || seen.has(id) || !symbol || !direction) continue;
      const amount = Math.round(Number(tr.amount) * 100) / 100;
      const payoutPercent = Math.round(Number(tr.payoutPercent) * 100) / 100;
      const entryPrice = Number(tr.entryPrice);
      const openedAt = Math.floor(Number(tr.openedAt));
      const expiresAt = Math.floor(Number(tr.expiresAt));
      if (
        !Number.isFinite(amount) ||
        amount <= 0 ||
        amount > 100000 ||
        !Number.isFinite(payoutPercent) ||
        payoutPercent < 1 ||
        payoutPercent > 200 ||
        !Number.isFinite(entryPrice) ||
        entryPrice <= 0 ||
        !Number.isFinite(openedAt) ||
        openedAt < 0 ||
        !Number.isFinite(expiresAt) ||
        expiresAt < openedAt
      ) {
        continue;
      }
      seen.add(id);
      result.push({
        id,
        symbol,
        pair: ASSET_MAP[symbol].pair,
        direction,
        amount,
        payoutPercent,
        entryPrice,
        openedAt,
        expiresAt,
        durationSeconds: isValidTradeDurationSeconds(tr.durationSeconds)
          ? tr.durationSeconds
          : isValidExpiration(tr.durationSeconds)
            ? tr.durationSeconds
            : 60,
        ...(tr.stakeDeducted === true ? { stakeDeducted: true } : {}),
      });
      if (result.length >= 50) break;
    }
    return result;
  } catch {
    return [];
  }
}

export interface UserAccountCloudInput {
  uid: string;
  email: string;
  fullName: string;
  demoBalance: number;
  liveBalance: number;
  activeMode: AccountMode;
  ledgerUpdatedAt?: number;
  depositedMethodIds?: string[];
  pendingLiveTradesJson?: string;
  pendingDemoTradesJson?: string;
  /** Client/cloud-sync guard only; never written to Firestore document fields. */
  allowZeroLiveOverwrite?: boolean;
}

export interface CloudUserAccountPayload {
  uid: string;
  email: string;
  fullName: string;
  demoBalance: number;
  liveBalance: number;
  activeMode: AccountMode;
  ledgerUpdatedAt: number;
  depositedMethodIds?: string[];
  pendingLiveTradesJson?: string;
  pendingDemoTradesJson?: string;
  isUserAccount: true;
  updatedByUid: string;
}

export interface CloudRestoredUserAccount {
  uid: string;
  email: string;
  fullName: string;
  demoBalance: number;
  liveBalance: number;
  activeMode: AccountMode;
  ledgerUpdatedAt: number;
  depositedMethodIds: string[];
  pendingLiveTradesJson?: string;
  pendingDemoTradesJson?: string;
  liveTradesCount?: number;
  wins?: number;
  losses?: number;
  totalTurnover?: number;
}

export function sanitizeUserAccountForCloud(
  input: UserAccountCloudInput,
  authUid: string
): CloudUserAccountPayload | null {
  const cleanAuthUid = clampString(authUid, 128);
  const cleanUid = clampString(input.uid, 128);
  if (!cleanAuthUid || !cleanUid || cleanAuthUid !== cleanUid) return null;
  if (!FIREBASE_UID_PATTERN.test(cleanUid)) return null;

  const email = clampString(input.email, 160).toLowerCase();
  const fullName = clampString(input.fullName, 80);
  if (email.length < 3 || !email.includes('@') || fullName.length < 2) return null;

  const demoRaw = Number(input.demoBalance);
  const liveRaw = Number(input.liveBalance);
  const demoBalance =
    Number.isFinite(demoRaw) && demoRaw >= 0 && demoRaw <= 100000000
      ? Math.round(demoRaw * 100) / 100
      : 10000;
  const liveBalance =
    Number.isFinite(liveRaw) && liveRaw >= 0 && liveRaw <= 100000000
      ? Math.round(liveRaw * 100) / 100
      : 0;
  const ledgerUpdatedAt =
    typeof input.ledgerUpdatedAt === 'number' &&
    Number.isFinite(input.ledgerUpdatedAt) &&
    input.ledgerUpdatedAt >= 0
      ? Math.floor(input.ledgerUpdatedAt)
      : Date.now();

  const payload: CloudUserAccountPayload = {
    uid: cleanUid,
    email,
    fullName,
    demoBalance,
    liveBalance,
    activeMode: isValidAccountMode(input.activeMode) ? input.activeMode : 'DEMO',
    ledgerUpdatedAt,
    isUserAccount: true,
    updatedByUid: cleanAuthUid,
  };

  if (Array.isArray(input.depositedMethodIds)) {
    const cleanMethods = Array.from(
      new Set(
        input.depositedMethodIds
          .filter((m): m is string => typeof m === 'string' && ID_PATTERN.test(m.trim()))
          .map((m) => m.trim().slice(0, 40))
      )
    ).slice(0, 20);
    if (cleanMethods.length > 0) {
      payload.depositedMethodIds = cleanMethods;
    }
  }

  if (typeof input.pendingLiveTradesJson === 'string') {
    const normalized = encodePendingTradesJson(decodePendingTradesJson(input.pendingLiveTradesJson));
    payload.pendingLiveTradesJson = normalized.slice(0, 15500);
  }
  if (typeof input.pendingDemoTradesJson === 'string') {
    const normalized = encodePendingTradesJson(decodePendingTradesJson(input.pendingDemoTradesJson));
    payload.pendingDemoTradesJson = normalized.slice(0, 15500);
  }

  return payload;
}

export function cloudUserAccountDocToItem(
  raw: Record<string, unknown>
): CloudRestoredUserAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const uid = clampString(raw.uid, 128);
  const email = clampString(raw.email, 160).toLowerCase();
  const fullName = clampString(raw.fullName, 80);
  if (!uid || !FIREBASE_UID_PATTERN.test(uid) || email.length < 3 || fullName.length < 1) {
    return null;
  }

  const demoRaw = Number(raw.demoBalance);
  const liveRaw = Number(raw.liveBalance);
  const demoBalance =
    Number.isFinite(demoRaw) && demoRaw >= 0 ? Math.round(demoRaw * 100) / 100 : 10000;
  const liveBalance =
    Number.isFinite(liveRaw) && liveRaw >= 0 ? Math.round(liveRaw * 100) / 100 : 0;
  const ledgerUpdatedAt =
    typeof raw.ledgerUpdatedAt === 'number' &&
    Number.isFinite(raw.ledgerUpdatedAt) &&
    raw.ledgerUpdatedAt >= 0
      ? Math.floor(raw.ledgerUpdatedAt)
      : 0;

  return {
    uid,
    email,
    fullName,
    demoBalance,
    liveBalance,
    activeMode: isValidAccountMode(raw.activeMode) ? raw.activeMode : 'DEMO',
    ledgerUpdatedAt,
    depositedMethodIds: Array.isArray(raw.depositedMethodIds)
      ? raw.depositedMethodIds.filter((m): m is string => typeof m === 'string')
      : [],
    pendingLiveTradesJson:
      typeof raw.pendingLiveTradesJson === 'string' && raw.pendingLiveTradesJson.length <= 16000
        ? raw.pendingLiveTradesJson
        : undefined,
    pendingDemoTradesJson:
      typeof raw.pendingDemoTradesJson === 'string' && raw.pendingDemoTradesJson.length <= 16000
        ? raw.pendingDemoTradesJson
        : undefined,
  };
}

export function getUtcDayKey(nowMs: number = Date.now()): string {
  const safe = Number.isFinite(nowMs) ? Math.max(0, nowMs) : Date.now();
  return new Date(safe).toISOString().slice(0, 10);
}

const UTC_DAY_KEY_PATTERN = /^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/;

export interface CloudUserDepositPayload {
  id: string;
  uid: string;
  methodId: string;
  network: string;
  address: string;
  txHash?: string;
  amount: number;
  promoCode?: string;
  bonusPercent?: number;
  bonusAmount?: number;
  status: RequestStatus;
  requestCreatedAt: number;
  reviewedAt?: number;
  reviewNote?: string;
  isOwnerRecord: true;
  updatedByUid: string;
}

export function sanitizeUserDepositForCloud(
  req: CryptoDepositRequest,
  ownerUid: string,
  actorUid: string = ownerUid
): CloudUserDepositPayload | null {
  const cleanUid = clampString(ownerUid, 128);
  const cleanActorUid = clampString(actorUid, 128);
  const id = clampString(req.id, 80);
  if (
    !FIREBASE_UID_PATTERN.test(cleanUid) ||
    !FIREBASE_UID_PATTERN.test(cleanActorUid) ||
    !REQUEST_ID_PATTERN.test(id)
  ) {
    return null;
  }

  const amount = Math.round(Number(req.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 1 || amount > 100000) return null;

  const methodId = clampString(req.methodId, 40, 'custom') || 'custom';
  const network = clampString(req.network, 80, 'USDT') || 'USDT';
  const address = clampString(req.walletAddress, 180, '');
  const status: RequestStatus =
    req.status === 'APPROVED' || req.status === 'REJECTED' ? req.status : 'PENDING';
  const requestCreatedAt =
    typeof req.createdAt === 'number' && Number.isFinite(req.createdAt) && req.createdAt >= 0
      ? Math.floor(req.createdAt)
      : Date.now();

  const payload: CloudUserDepositPayload = {
    id,
    uid: cleanUid,
    methodId,
    network,
    address,
    amount,
    status,
    requestCreatedAt,
    isOwnerRecord: true,
    updatedByUid: cleanActorUid,
  };

  if (typeof req.txHash === 'string' && req.txHash.trim().length > 0) {
    payload.txHash = req.txHash.trim().slice(0, 160);
  }
  if (typeof req.promoCode === 'string') {
    const code = normalizePromoCode(req.promoCode);
    if (isValidPromoCodeFormat(code)) {
      payload.promoCode = code;
    }
  }
  if (
    typeof req.bonusPercent === 'number' &&
    Number.isFinite(req.bonusPercent) &&
    req.bonusPercent >= 0 &&
    req.bonusPercent <= 500
  ) {
    payload.bonusPercent = Math.round(req.bonusPercent * 100) / 100;
  }
  if (
    typeof req.bonusAmount === 'number' &&
    Number.isFinite(req.bonusAmount) &&
    req.bonusAmount >= 0 &&
    req.bonusAmount <= 500000
  ) {
    payload.bonusAmount = Math.round(req.bonusAmount * 100) / 100;
  }
  if (typeof req.reviewedAt === 'number' && Number.isFinite(req.reviewedAt) && req.reviewedAt >= 0) {
    payload.reviewedAt = Math.floor(req.reviewedAt);
  }
  if (typeof req.reviewNote === 'string' && req.reviewNote.trim().length > 0) {
    payload.reviewNote = req.reviewNote.trim().slice(0, 200);
  }

  return payload;
}

export function cloudUserDepositDocToItem(
  raw: Record<string, unknown>,
  fallbackUser: { userId?: string; userName?: string; userEmail?: string } = {}
): CryptoDepositRequest | null {
  const id = typeof raw.id === 'string' && REQUEST_ID_PATTERN.test(raw.id) ? raw.id : '';
  const uid = typeof raw.uid === 'string' && FIREBASE_UID_PATTERN.test(raw.uid) ? raw.uid : '';
  if (!id || !uid) return null;

  const amount = Math.round(Number(raw.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 1 || amount > 100000) return null;

  const status: RequestStatus =
    raw.status === 'APPROVED' || raw.status === 'REJECTED' ? raw.status : 'PENDING';
  const createdAt =
    typeof raw.requestCreatedAt === 'number' &&
    Number.isFinite(raw.requestCreatedAt) &&
    raw.requestCreatedAt >= 0
      ? Math.floor(raw.requestCreatedAt)
      : Date.now();

  return {
    id,
    userId: clampString(fallbackUser.userId || uid, 64, uid),
    userName: clampString(fallbackUser.userName, 80, 'Trader'),
    userEmail: clampString(fallbackUser.userEmail, 160, `${uid}@user.local`),
    methodId:
      typeof raw.methodId === 'string' && raw.methodId.trim().length > 0
        ? raw.methodId.trim().slice(0, 40)
        : undefined,
    network: clampString(raw.network, 80, 'USDT'),
    walletAddress: clampString(raw.address, 180, ''),
    txHash: typeof raw.txHash === 'string' ? raw.txHash.trim().slice(0, 160) : '',
    amount,
    promoCode:
      typeof raw.promoCode === 'string' && isValidPromoCodeFormat(raw.promoCode)
        ? normalizePromoCode(raw.promoCode)
        : undefined,
    bonusPercent:
      typeof raw.bonusPercent === 'number' && Number.isFinite(raw.bonusPercent)
        ? Math.round(raw.bonusPercent * 100) / 100
        : undefined,
    bonusAmount:
      typeof raw.bonusAmount === 'number' && Number.isFinite(raw.bonusAmount)
        ? Math.round(raw.bonusAmount * 100) / 100
        : undefined,
    status,
    createdAt,
    reviewedAt:
      typeof raw.reviewedAt === 'number' && Number.isFinite(raw.reviewedAt) && raw.reviewedAt >= 0
        ? Math.floor(raw.reviewedAt)
        : undefined,
    reviewNote:
      typeof raw.reviewNote === 'string' && raw.reviewNote.trim().length > 0
        ? raw.reviewNote.trim().slice(0, 200)
        : undefined,
  };
}

export interface CloudUserWithdrawalPayload {
  id: string;
  uid: string;
  methodId: string;
  network: string;
  destinationAddress: string;
  amount: number;
  status: RequestStatus;
  requestCreatedAt: number;
  reviewedAt?: number;
  reviewNote?: string;
  isOwnerRecord: true;
  updatedByUid: string;
}

export function sanitizeUserWithdrawalForCloud(
  req: CryptoWithdrawalRequest,
  ownerUid: string,
  actorUid: string = ownerUid
): CloudUserWithdrawalPayload | null {
  const cleanUid = clampString(ownerUid, 128);
  const cleanActorUid = clampString(actorUid, 128);
  const id = clampString(req.id, 80);
  if (
    !FIREBASE_UID_PATTERN.test(cleanUid) ||
    !FIREBASE_UID_PATTERN.test(cleanActorUid) ||
    !REQUEST_ID_PATTERN.test(id)
  ) {
    return null;
  }

  const amount = Math.round(Number(req.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 1 || amount > 100000) return null;

  const destinationAddress = clampString(req.destinationAddress, 180);
  if (destinationAddress.length < 3) return null;

  const methodId = clampString(req.methodId, 40, 'custom') || 'custom';
  const network = clampString(req.network, 80, 'USDT') || 'USDT';
  const status: RequestStatus =
    req.status === 'APPROVED' || req.status === 'REJECTED' ? req.status : 'PENDING';
  const requestCreatedAt =
    typeof req.createdAt === 'number' && Number.isFinite(req.createdAt) && req.createdAt >= 0
      ? Math.floor(req.createdAt)
      : Date.now();

  const payload: CloudUserWithdrawalPayload = {
    id,
    uid: cleanUid,
    methodId,
    network,
    destinationAddress,
    amount,
    status,
    requestCreatedAt,
    isOwnerRecord: true,
    updatedByUid: cleanActorUid,
  };

  if (typeof req.reviewedAt === 'number' && Number.isFinite(req.reviewedAt) && req.reviewedAt >= 0) {
    payload.reviewedAt = Math.floor(req.reviewedAt);
  }
  if (typeof req.reviewNote === 'string' && req.reviewNote.trim().length > 0) {
    payload.reviewNote = req.reviewNote.trim().slice(0, 200);
  }

  return payload;
}

export function cloudUserWithdrawalDocToItem(
  raw: Record<string, unknown>,
  fallbackUser: { userId?: string; userName?: string; userEmail?: string } = {}
): CryptoWithdrawalRequest | null {
  const id = typeof raw.id === 'string' && REQUEST_ID_PATTERN.test(raw.id) ? raw.id : '';
  const uid = typeof raw.uid === 'string' && FIREBASE_UID_PATTERN.test(raw.uid) ? raw.uid : '';
  if (!id || !uid) return null;

  const amount = Math.round(Number(raw.amount) * 100) / 100;
  const destinationAddress = clampString(raw.destinationAddress, 180);
  if (!Number.isFinite(amount) || amount < 1 || amount > 100000 || destinationAddress.length < 3) {
    return null;
  }

  const status: RequestStatus =
    raw.status === 'APPROVED' || raw.status === 'REJECTED' ? raw.status : 'PENDING';
  const createdAt =
    typeof raw.requestCreatedAt === 'number' &&
    Number.isFinite(raw.requestCreatedAt) &&
    raw.requestCreatedAt >= 0
      ? Math.floor(raw.requestCreatedAt)
      : Date.now();

  return {
    id,
    userId: clampString(fallbackUser.userId || uid, 64, uid),
    userName: clampString(fallbackUser.userName, 80, 'Trader'),
    userEmail: clampString(fallbackUser.userEmail, 160, `${uid}@user.local`),
    methodId:
      typeof raw.methodId === 'string' && raw.methodId.trim().length > 0
        ? raw.methodId.trim().slice(0, 40)
        : undefined,
    network: clampString(raw.network, 80, 'USDT'),
    destinationAddress,
    amount,
    status,
    createdAt,
    reviewedAt:
      typeof raw.reviewedAt === 'number' && Number.isFinite(raw.reviewedAt) && raw.reviewedAt >= 0
        ? Math.floor(raw.reviewedAt)
        : undefined,
    reviewNote:
      typeof raw.reviewNote === 'string' && raw.reviewNote.trim().length > 0
        ? raw.reviewNote.trim().slice(0, 200)
        : undefined,
  };
}

export type CloudFinancialTxType =
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'WITHDRAWAL_REFUND'
  | 'ADMIN_ADJUSTMENT'
  | 'AFFILIATE_TRANSFER';

export interface CloudUserTransactionPayload {
  id: string;
  uid: string;
  txType: CloudFinancialTxType;
  amount: number;
  status: 'PENDING' | 'COMPLETED' | 'REJECTED';
  note: string;
  txCreatedAt: number;
  relatedRequestId?: string;
  isOwnerRecord: true;
  updatedByUid: string;
}

export function isFinancialWalletTx(tx: WalletTransaction): boolean {
  return tx.type === 'DEPOSIT' || tx.type === 'WITHDRAWAL';
}

export function sanitizeUserTransactionForCloud(
  tx: WalletTransaction,
  ownerUid: string,
  actorUid: string = ownerUid
): CloudUserTransactionPayload | null {
  if (!isFinancialWalletTx(tx)) return null;
  const cleanUid = clampString(ownerUid, 128);
  const cleanActorUid = clampString(actorUid, 128);
  const id = clampString(tx.id, 80);
  if (
    !FIREBASE_UID_PATTERN.test(cleanUid) ||
    !FIREBASE_UID_PATTERN.test(cleanActorUid) ||
    !REQUEST_ID_PATTERN.test(id)
  ) {
    return null;
  }

  const amount = Math.round(Number(tx.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount < -1000000 || amount > 1000000) return null;

  let txType: CloudFinancialTxType = tx.type === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'DEPOSIT';
  const noteLower = (tx.note || '').toLowerCase();
  const assetLower = (tx.methodOrAsset || '').toLowerCase();
  if (txType === 'DEPOSIT' && (noteLower.includes('refund') || assetLower.includes('refund'))) {
    txType = 'WITHDRAWAL_REFUND';
  }

  const status: 'PENDING' | 'COMPLETED' | 'REJECTED' =
    tx.status === 'PENDING' || tx.status === 'REJECTED' ? tx.status : 'COMPLETED';
  const txCreatedAt =
    typeof tx.timestamp === 'number' && Number.isFinite(tx.timestamp) && tx.timestamp >= 0
      ? Math.floor(tx.timestamp)
      : Date.now();
  const rawNote =
    typeof tx.note === 'string' && tx.note.trim().length > 0
      ? tx.note.trim()
      : tx.methodOrAsset || txType;

  const payload: CloudUserTransactionPayload = {
    id,
    uid: cleanUid,
    txType,
    amount,
    status,
    note: clampString(rawNote, 240, txType),
    txCreatedAt,
    isOwnerRecord: true,
    updatedByUid: cleanActorUid,
  };

  if (typeof tx.requestId === 'string' && tx.requestId.trim().length > 0) {
    payload.relatedRequestId = tx.requestId.trim().slice(0, 80);
  }

  return payload;
}

export function cloudUserTransactionDocToItem(
  raw: Record<string, unknown>
): WalletTransaction | null {
  const id = typeof raw.id === 'string' && REQUEST_ID_PATTERN.test(raw.id) ? raw.id : '';
  const uid = typeof raw.uid === 'string' && FIREBASE_UID_PATTERN.test(raw.uid) ? raw.uid : '';
  if (!id || !uid) return null;

  const txType = raw.txType;
  if (
    txType !== 'DEPOSIT' &&
    txType !== 'WITHDRAWAL' &&
    txType !== 'WITHDRAWAL_REFUND' &&
    txType !== 'ADMIN_ADJUSTMENT' &&
    txType !== 'AFFILIATE_TRANSFER'
  ) {
    return null;
  }

  const amount = Math.round(Number(raw.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount < -1000000 || amount > 1000000) return null;

  const status: 'PENDING' | 'COMPLETED' | 'REJECTED' =
    raw.status === 'PENDING' || raw.status === 'REJECTED' ? raw.status : 'COMPLETED';
  const timestamp =
    typeof raw.txCreatedAt === 'number' && Number.isFinite(raw.txCreatedAt) && raw.txCreatedAt >= 0
      ? Math.floor(raw.txCreatedAt)
      : Date.now();

  const methodOrAsset =
    txType === 'WITHDRAWAL'
      ? 'Live Withdrawal'
      : txType === 'WITHDRAWAL_REFUND'
        ? 'Withdrawal Refund'
        : txType === 'AFFILIATE_TRANSFER'
          ? 'Affiliate Transfer'
          : txType === 'ADMIN_ADJUSTMENT'
            ? 'Balance Adjustment'
            : 'Live Deposit';

  return {
    id,
    type: txType === 'WITHDRAWAL' || amount < 0 ? 'WITHDRAWAL' : 'DEPOSIT',
    amount,
    balanceAfter: 0,
    methodOrAsset,
    status,
    timestamp,
    note: clampString(raw.note, 240, methodOrAsset),
    requestId:
      typeof raw.relatedRequestId === 'string' && raw.relatedRequestId.trim().length > 0
        ? raw.relatedRequestId.trim().slice(0, 80)
        : undefined,
  };
}

export interface CloudUserClosedTradePayload {
  id: string;
  uid: string;
  symbol: AssetSymbol;
  accountType: AccountMode;
  side: 'BUY' | 'SELL';
  amount: number;
  payoutPercent: number;
  entryPrice: number;
  exitPrice: number;
  openedAt: number;
  expiresAt: number;
  settledAt: number;
  status: 'WON' | 'LOST' | 'TIED';
  profitLoss: number;
  isOwnerRecord: true;
  updatedByUid: string;
}

export function sanitizeUserClosedTradeForCloud(
  trade: ClosedTrade,
  accountType: AccountMode,
  ownerUid: string,
  actorUid: string = ownerUid
): CloudUserClosedTradePayload | null {
  const cleanUid = clampString(ownerUid, 128);
  const cleanActorUid = clampString(actorUid, 128);
  const id = clampString(trade.id, 80);
  if (
    !FIREBASE_UID_PATTERN.test(cleanUid) ||
    !FIREBASE_UID_PATTERN.test(cleanActorUid) ||
    !REQUEST_ID_PATTERN.test(id)
  ) {
    return null;
  }

  const symbol = trade.symbol;
  if (!(symbol in ASSET_MAP)) return null;

  const amount = Math.round(Number(trade.amount) * 100) / 100;
  const payoutPercent = Math.round(Number(trade.payoutPercent) * 100) / 100;
  const entryPrice = Number(trade.entryPrice);
  const exitPrice = Number(trade.closePrice);
  const profitLoss = Math.round(Number(trade.profitLoss) * 100) / 100;
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > 100000 ||
    !Number.isFinite(payoutPercent) ||
    payoutPercent < 1 ||
    payoutPercent > 200 ||
    !Number.isFinite(entryPrice) ||
    entryPrice <= 0 ||
    !Number.isFinite(exitPrice) ||
    exitPrice <= 0 ||
    !Number.isFinite(profitLoss)
  ) {
    return null;
  }

  const openedAt =
    typeof trade.openedAt === 'number' && Number.isFinite(trade.openedAt) && trade.openedAt >= 0
      ? Math.floor(trade.openedAt)
      : Date.now();
  const expiresAt =
    typeof trade.expiresAt === 'number' && Number.isFinite(trade.expiresAt) && trade.expiresAt >= 0
      ? Math.floor(trade.expiresAt)
      : openedAt + 30_000;
  const settledAt =
    typeof trade.settledAt === 'number' && Number.isFinite(trade.settledAt) && trade.settledAt >= 0
      ? Math.floor(trade.settledAt)
      : expiresAt;

  return {
    id,
    uid: cleanUid,
    symbol,
    accountType: isValidAccountMode(accountType) ? accountType : 'DEMO',
    side: trade.direction === 'DOWN' ? 'SELL' : 'BUY',
    amount,
    payoutPercent,
    entryPrice,
    exitPrice,
    openedAt,
    expiresAt,
    settledAt,
    status: trade.outcome === 'WON' ? 'WON' : trade.outcome === 'TIE' ? 'TIED' : 'LOST',
    profitLoss,
    isOwnerRecord: true,
    updatedByUid: cleanActorUid,
  };
}

export function cloudUserClosedTradeDocToItem(
  raw: Record<string, unknown>
): { accountType: AccountMode; trade: ClosedTrade } | null {
  const id = typeof raw.id === 'string' && REQUEST_ID_PATTERN.test(raw.id) ? raw.id : '';
  const symbol = typeof raw.symbol === 'string' && raw.symbol in ASSET_MAP ? (raw.symbol as AssetSymbol) : null;
  if (!id || !symbol) return null;

  const amount = Math.round(Number(raw.amount) * 100) / 100;
  const payoutPercent = Math.round(Number(raw.payoutPercent) * 100) / 100;
  const entryPrice = Number(raw.entryPrice);
  const exitPrice = Number(raw.exitPrice);
  const profitLoss = Math.round(Number(raw.profitLoss) * 100) / 100;
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !Number.isFinite(payoutPercent) ||
    !Number.isFinite(entryPrice) ||
    entryPrice <= 0 ||
    !Number.isFinite(exitPrice) ||
    exitPrice <= 0 ||
    !Number.isFinite(profitLoss)
  ) {
    return null;
  }

  const openedAt =
    typeof raw.openedAt === 'number' && Number.isFinite(raw.openedAt) && raw.openedAt >= 0
      ? Math.floor(raw.openedAt)
      : Date.now();
  const expiresAt =
    typeof raw.expiresAt === 'number' && Number.isFinite(raw.expiresAt) && raw.expiresAt >= 0
      ? Math.floor(raw.expiresAt)
      : openedAt + 60_000;
  const settledAt =
    typeof raw.settledAt === 'number' && Number.isFinite(raw.settledAt) && raw.settledAt >= 0
      ? Math.floor(raw.settledAt)
      : expiresAt;

  const direction: TradeDirection = raw.side === 'SELL' ? 'DOWN' : 'UP';
  const outcome: TradeOutcome =
    raw.status === 'WON' ? 'WON' : raw.status === 'TIED' ? 'TIE' : 'LOST';
  const totalReturn =
    outcome === 'WON'
      ? Math.round((amount + profitLoss) * 100) / 100
      : outcome === 'TIE'
        ? amount
        : 0;
  const rawDur = Math.max(5, Math.round((expiresAt - openedAt) / 1000));
  const durationSeconds = (
    rawDur <= 5 ? 5 : rawDur <= 15 ? 15 : rawDur <= 30 ? 30 : rawDur <= 60 ? 60 : rawDur
  ) as ExpirationSeconds;
  const accountType: AccountMode = isValidAccountMode(raw.accountType) ? raw.accountType : 'DEMO';

  return {
    accountType,
    trade: {
      id,
      symbol,
      pair: ASSET_MAP[symbol].pair,
      direction,
      amount,
      payoutPercent,
      entryPrice,
      closePrice: exitPrice,
      openedAt,
      expiresAt,
      settledAt,
      durationSeconds,
      outcome,
      profitLoss,
      totalReturn,
    },
  };
}

export interface LeaderboardDailyCloudInput {
  uid: string;
  dayKey: string;
  displayName: string;
  country?: string;
  netProfitUsd: number;
  tradesCount: number;
  winCount: number;
  turnoverUsd: number;
}

export interface CloudLeaderboardDailyPayload {
  uid: string;
  dayKey: string;
  displayName: string;
  country?: string;
  netProfitUsd: number;
  tradesCount: number;
  winCount: number;
  turnoverUsd: number;
  isPublicLeaderboard: true;
  updatedByUid: string;
}

export interface CloudRestoredLeaderboardDailyEntry {
  uid: string;
  dayKey: string;
  displayName: string;
  country: string;
  netProfitUsd: number;
  tradesCount: number;
  winCount: number;
  turnoverUsd: number;
}

export function sanitizeLeaderboardDailyForCloud(
  input: LeaderboardDailyCloudInput,
  actorUid: string = input.uid
): { entryId: string; payload: CloudLeaderboardDailyPayload } | null {
  const cleanUid = clampString(input.uid, 128);
  const cleanActorUid = clampString(actorUid, 128);
  const dayKey = typeof input.dayKey === 'string' ? input.dayKey.trim() : '';
  if (
    !FIREBASE_UID_PATTERN.test(cleanUid) ||
    !FIREBASE_UID_PATTERN.test(cleanActorUid) ||
    !UTC_DAY_KEY_PATTERN.test(dayKey)
  ) {
    return null;
  }

  const displayName = clampString(input.displayName, 60, 'Trader');
  if (displayName.length < 1) return null;

  const netProfitUsd = Math.round(Number(input.netProfitUsd) * 100) / 100;
  const tradesCount = Math.max(0, Math.floor(Number(input.tradesCount) || 0));
  const winCount = Math.max(0, Math.min(tradesCount, Math.floor(Number(input.winCount) || 0)));
  const turnoverUsd = Math.max(0, Math.round((Number(input.turnoverUsd) || 0) * 100) / 100);
  if (!Number.isFinite(netProfitUsd)) return null;

  const payload: CloudLeaderboardDailyPayload = {
    uid: cleanUid,
    dayKey,
    displayName,
    netProfitUsd,
    tradesCount,
    winCount,
    turnoverUsd,
    isPublicLeaderboard: true,
    updatedByUid: cleanActorUid,
  };

  if (typeof input.country === 'string' && input.country.trim().length > 0) {
    payload.country = input.country.trim().slice(0, 60);
  }

  return {
    entryId: `${dayKey}_${cleanUid}`,
    payload,
  };
}

export function cloudLeaderboardDailyDocToItem(
  raw: Record<string, unknown>
): CloudRestoredLeaderboardDailyEntry | null {
  if (!raw || raw.isPublicLeaderboard !== true) return null;
  const uid = typeof raw.uid === 'string' && FIREBASE_UID_PATTERN.test(raw.uid) ? raw.uid : '';
  const dayKey =
    typeof raw.dayKey === 'string' && UTC_DAY_KEY_PATTERN.test(raw.dayKey) ? raw.dayKey : '';
  if (!uid || !dayKey) return null;

  const netProfitUsd = Math.round(Number(raw.netProfitUsd) * 100) / 100;
  const tradesCount = Math.max(0, Math.floor(Number(raw.tradesCount) || 0));
  const winCount = Math.max(0, Math.min(tradesCount, Math.floor(Number(raw.winCount) || 0)));
  const turnoverUsd = Math.max(0, Math.round((Number(raw.turnoverUsd) || 0) * 100) / 100);
  if (!Number.isFinite(netProfitUsd)) return null;

  return {
    uid,
    dayKey,
    displayName: clampString(raw.displayName, 60, 'Trader'),
    country: clampString(raw.country, 60, 'BD') || 'BD',
    netProfitUsd,
    tradesCount,
    winCount,
    turnoverUsd,
  };
}

export interface UntradedCloudBackfillCheck {
  cloudLiveBalance: number;
  cloudWins: number;
  cloudLosses: number;
  cloudTotalTurnover: number;
  cloudClosedTradesCount: number;
  cloudPendingLiveTradesCount: number;
  cloudOpenedTradeIdsCount?: number;
  hasLegacySeedAlreadyApplied?: boolean;
  hasActiveCloudWithdrawals: boolean;
  authoritativeLocalLiveBalance: number;
  localClosedTradesCount?: number;
  hasPendingLocalMutations?: boolean;
}

export function shouldBackfillUntradedCloudBalance(params: UntradedCloudBackfillCheck): boolean {
  if (params.hasPendingLocalMutations) return false;
  if (!Number.isFinite(params.authoritativeLocalLiveBalance) || params.authoritativeLocalLiveBalance <= 0) {
    return false;
  }
  if (params.hasActiveCloudWithdrawals) {
    return false;
  }
  if (params.hasLegacySeedAlreadyApplied) {
    return false;
  }
  if (params.cloudPendingLiveTradesCount > 0) {
    return false;
  }
  if ((params.cloudOpenedTradeIdsCount ?? 0) > 0) {
    return false;
  }
  const safeCloudBalance = Number.isFinite(params.cloudLiveBalance)
    ? Math.max(0, params.cloudLiveBalance)
    : 0;
  // CRITICAL: Only migrate legacy balance into an account with ZERO Supabase trading history.
  // Never backfill or re-credit when cloud has any settled trades, wins, losses, turnover, or opened trades,
  // even if a stale Express/local cache has a higher localClosedTradesCount or higher balance.
  return (
    safeCloudBalance === 0 &&
    params.cloudWins === 0 &&
    params.cloudLosses === 0 &&
    params.cloudTotalTurnover === 0 &&
    params.cloudClosedTradesCount === 0
  );
}
