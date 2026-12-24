import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ASSET_MAP,
  DEFAULT_ASSET_PAYOUTS,
  DEFAULT_ADMIN_LEADERBOARD_SETTINGS,
  DEFAULT_OTC_CONTROLS,
  DEFAULT_PAYMENT_METHODS,
  OTC_SYMBOLS,
  USDT_NETWORK_CONFIG,
  capTransactionsPreservingWalletHistory,
  getDepositedMethodIds,
  inferPaymentMethodCategory,
  isOtcSymbol,
  isValidAssetSymbol,
  isValidNotificationCategory,
  isValidOtcControlMode,
  isValidOtcMarketPattern,
  isValidOtcSmoothnessMode,
  isValidOtcCandleSizeMode,
  isValidPayoutPercent,
  isValidUsdtNetwork,
  isValidPromoCodeFormat,
  normalizePromoCode,
  reconcileTransactionsWithWalletRequests,
  validateAdminNotificationInput,
  validateBonusCodeInput,
  type AdminBroadcastNotification,
  type AdminLeaderboardSettings,
  type AssetPayoutMap,
  type AssetSymbol,
  type BonusPromoCode,
  type CryptoDepositRequest,
  type CryptoWithdrawalRequest,
  type OtcControlMap,
  type OtcMarketControl,
  type OtcSymbol,
  type PaymentMethodCategory,
  type PaymentMethodConfig,
  type PaymentMethodKind,
} from '../shared/trading.ts';
import {
  normalizeAdminLeaderboardSettings,
  validateAdminLeaderboardSettingsInput,
} from '../shared/leaderboard.ts';
import {
  canonicalizeEmail,
  parseBase64DataUrl,
  type AdminTraderSummary,
} from '../shared/auth.ts';
import { computeDeterministicOtcPrice } from '../shared/otcEngine.ts';
import {
  mergePaymentMethodsWithCloud,
  sanitizeInlineScannerDataUrl,
  toWalletRequestBackupInputs,
  type AdminUserBackupInput,
  type AdminWalletRequestBackupInput,
  type CloudRestoredWalletRequest,
} from '../shared/firestorePayload.ts';
import {
  findUserByEmail,
  findUserById,
  getAllUsers,
  hasRealLiveDebitOrTradeActivity,
  hashPassword,
  saveUsersToDisk,
  signTokenPayload,
  touchUserLedger,
  verifyPassword,
  verifySignedTokenPayload,
  type StoredUser,
  type UserAccountData,
} from './authStore.ts';
import {
  atomicWriteJsonFile,
  preserveCorruptFileIfPresent,
  readJsonWithBackup,
} from './diskStorage.ts';
import { isServerlessRuntime, resolveServerDataDir } from './dataDir.ts';
import {
  ADMIN_SESSION_MAX_TTL_MS,
  registerAdminSession,
  revokeAdminSession,
  validateAdminSession,
} from './adminSecurity.ts';
import {
  DEFAULT_OTP_SECURITY_SETTINGS,
  type OtpSecuritySettings,
} from '../shared/emailAlerts.ts';

export interface ScannerFileMeta {
  fileName: string;
  mime: string;
  dataUrl?: string;
}

export interface PlatformData {
  adminPasscodeHash: string | null;
  assetPayouts: AssetPayoutMap;
  otcControls: OtcControlMap;
  otcControlVersion?: number;
  paymentMethodsVersion?: number;
  paymentMethods: PaymentMethodConfig[];
  deletedPaymentMethodIds?: string[];
  scannerFiles: Record<string, ScannerFileMeta>;
  depositRequests: CryptoDepositRequest[];
  withdrawalRequests: CryptoWithdrawalRequest[];
  notifications?: AdminBroadcastNotification[];
  deletedNotificationIds?: string[];
  bonusCodes?: BonusPromoCode[];
  deletedBonusCodeIds?: string[];
  otpSettings?: OtpSecuritySettings;
  leaderboardSettings?: AdminLeaderboardSettings;
  hasLocalPaymentEdits?: boolean;
  hasLocalSettingsEdits?: boolean;
  settingsUpdatedAt?: number;
}

const CURRENT_OTC_CONTROL_VERSION = 2;
const CURRENT_PAYMENT_METHODS_VERSION = 3;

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

function getDataDir(): string {
  return resolveServerDataDir();
}

function getScannersDir(): string {
  return path.resolve(getDataDir(), 'scanners');
}

function getPlatformFile(): string {
  return path.resolve(getDataDir(), 'platform-data.json');
}

function ensureDataDir(): void {
  const dataDir = getDataDir();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
}

function ensureScannersDir(): void {
  ensureDataDir();
  const scannersDir = getScannersDir();
  if (!fs.existsSync(scannersDir)) {
    fs.mkdirSync(scannersDir, { recursive: true });
  }
}

function mimeToExt(mime: string): string {
  switch (mime) {
    case 'image/png':
      return '.png';
    case 'image/webp':
      return '.webp';
    default:
      return '.jpg';
  }
}

function cloneDefaultMethods(): PaymentMethodConfig[] {
  return DEFAULT_PAYMENT_METHODS.map((m) => ({ ...m }));
}

function normalizePayouts(raw: unknown): AssetPayoutMap {
  const next: AssetPayoutMap = { ...DEFAULT_ASSET_PAYOUTS };
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const sym of Object.keys(ASSET_MAP) as AssetSymbol[]) {
      if (isValidPayoutPercent(obj[sym])) {
        next[sym] = Math.round(obj[sym]);
      }
    }
  }
  return next;
}

function cloneDefaultOtcControls(): OtcControlMap {
  return Object.fromEntries(
    OTC_SYMBOLS.map((sym) => [sym, { ...DEFAULT_OTC_CONTROLS[sym] }])
  ) as OtcControlMap;
}

function normalizeOtcControls(raw: unknown): OtcControlMap {
  const next = cloneDefaultOtcControls();
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const sym of OTC_SYMBOLS) {
      const entry = obj[sym];
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as Partial<OtcMarketControl>;
      next[sym] = {
        symbol: sym,
        enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
        controlMode: isValidOtcControlMode(item.controlMode)
          ? item.controlMode
          : 'NEUTRAL',
        upDownMode:
          typeof item.upDownMode === 'boolean'
            ? item.upDownMode
            : item.controlMode === 'AUTO_MINOR_SIDE',
        biasStrength:
          typeof item.biasStrength === 'number' &&
          Number.isFinite(item.biasStrength) &&
          item.biasStrength >= 1 &&
          item.biasStrength <= 5
            ? Math.round(item.biasStrength)
            : 4,
        marketPattern: isValidOtcMarketPattern(item.marketPattern)
          ? item.marketPattern
          : 'AUTO_MIXED',
        smoothnessMode: isValidOtcSmoothnessMode(item.smoothnessMode)
          ? item.smoothnessMode
          : 'SMOOTH',
        candleSizeMode: isValidOtcCandleSizeMode(item.candleSizeMode)
          ? item.candleSizeMode
          : 'REALISTIC',
        srtrMode: typeof item.srtrMode === 'boolean' ? item.srtrMode : false,
        ...(typeof item.controlUpdatedAt === 'number' &&
        Number.isFinite(item.controlUpdatedAt) &&
        item.controlUpdatedAt >= 0
          ? { controlUpdatedAt: Math.floor(item.controlUpdatedAt) }
          : {}),
        ...(typeof item.carryOffset === 'number' &&
        Number.isFinite(item.carryOffset) &&
        Math.abs(item.carryOffset) > 1e-12
          ? { carryOffset: item.carryOffset }
          : {}),
      };
    }
  }
  return next;
}

function normalizePaymentMethods(raw: unknown): PaymentMethodConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return cloneDefaultMethods();
  }
  const normalized: PaymentMethodConfig[] = [];
  const seenIds = new Set<string>();

  for (const rawItem of raw) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const obj = rawItem as Partial<PaymentMethodConfig>;
    const id = typeof obj.id === 'string' && /^[a-zA-Z0-9_-]{2,40}$/.test(obj.id) ? obj.id : '';
    if (!id || seenIds.has(id)) continue;
    const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 60) : '';
    const networkName =
      typeof obj.networkName === 'string' && obj.networkName.trim()
        ? obj.networkName.trim().slice(0, 80)
        : 'Payment Network';
    const address = typeof obj.address === 'string' ? obj.address.trim().slice(0, 180) : '';
    if (!label || !address) continue;

    const kind: PaymentMethodKind =
      obj.kind === 'TRC20' || obj.kind === 'BEP20' || obj.kind === 'CUSTOM'
        ? obj.kind
        : 'CUSTOM';

    const cat: PaymentMethodCategory | undefined =
      obj.category === 'E_PAY' || obj.category === 'BANKS' || obj.category === 'CRYPTO'
        ? obj.category
        : undefined;

    const hasCustomScanner = Boolean(obj.hasCustomScanner);
    const scannerUpdatedAt =
      typeof obj.scannerUpdatedAt === 'number' && Number.isFinite(obj.scannerUpdatedAt)
        ? obj.scannerUpdatedAt
        : undefined;
    const inlineScanner = hasCustomScanner
      ? sanitizeInlineScannerDataUrl(obj.scannerDataUrl)
      : undefined;
    const updatedAt =
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt > 0
        ? Math.floor(obj.updatedAt)
        : undefined;

    seenIds.add(id);
    const defaultMeta = DEFAULT_PAYMENT_METHODS.find((d) => d.id === id);
    const item: PaymentMethodConfig = {
      id,
      label,
      networkName,
      address,
      minAmount:
        typeof obj.minAmount === 'number' && Number.isFinite(obj.minAmount) && obj.minAmount >= 1
          ? Math.round(obj.minAmount * 100) / 100
          : 10,
      confirmations:
        typeof obj.confirmations === 'string' && obj.confirmations.trim()
          ? obj.confirmations.trim().slice(0, 100)
          : 'Manual verification by admin',
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
      allowDeposit: typeof obj.allowDeposit === 'boolean' ? obj.allowDeposit : true,
      allowWithdraw: typeof obj.allowWithdraw === 'boolean' ? obj.allowWithdraw : true,
      kind,
      hasCustomScanner,
      scannerUpdatedAt,
      ...(inlineScanner ? { scannerDataUrl: inlineScanner } : {}),
      ...(updatedAt ? { updatedAt } : {}),
      category: cat ?? defaultMeta?.category,
      popular: typeof obj.popular === 'boolean' ? obj.popular : defaultMeta?.popular,
      iconKey: typeof obj.iconKey === 'string' ? obj.iconKey : defaultMeta?.iconKey,
    };
    item.category = inferPaymentMethodCategory(item);
    normalized.push(item);
  }

  return normalized.length > 0 ? normalized : cloneDefaultMethods();
}

function backfillPaymentCatalog(existing: PaymentMethodConfig[]): PaymentMethodConfig[] {
  const existingById = new Map(existing.map((m) => [m.id, m]));
  const merged: PaymentMethodConfig[] = [];
  const addedIds = new Set<string>();

  for (const def of DEFAULT_PAYMENT_METHODS) {
    const prev = existingById.get(def.id);
    if (prev) {
      const legacyLabel =
        (def.id === 'trc20' && prev.label === 'USDT (TRC20)') ||
        (def.id === 'bep20' && prev.label === 'USDT (BEP20)');
      merged.push({
        ...prev,
        label: legacyLabel ? def.label : prev.label,
        category: def.category,
        popular: def.popular,
        iconKey: def.iconKey,
      });
    } else {
      merged.push({ ...def });
    }
    addedIds.add(def.id);
  }

  for (const prev of existing) {
    if (!addedIds.has(prev.id)) {
      merged.push({
        ...prev,
        category: inferPaymentMethodCategory(prev),
      });
    }
  }
  return merged;
}

function normalizeNotifications(raw: unknown): AdminBroadcastNotification[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: AdminBroadcastNotification[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<AdminBroadcastNotification>;
    const id = typeof obj.id === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(obj.id) ? obj.id : '';
    if (!id || seen.has(id)) continue;
    const validated = validateAdminNotificationInput({
      title: obj.title,
      message: obj.message,
      category: obj.category,
    });
    if (!validated.valid) continue;
    seen.add(id);
    out.push({
      id,
      title: validated.normalized.title,
      message: validated.normalized.message,
      category: isValidNotificationCategory(validated.normalized.category)
        ? validated.normalized.category
        : 'INFO',
      createdAt:
        typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) && obj.createdAt >= 0
          ? Math.floor(obj.createdAt)
          : Date.now(),
    });
  }
  out.sort((a, b) => b.createdAt - a.createdAt);
  return out.slice(0, 50);
}

function normalizeBonusCodes(raw: unknown): BonusPromoCode[] {
  if (!Array.isArray(raw)) return [];
  const byCode = new Map<string, BonusPromoCode>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<BonusPromoCode>;
    const id = typeof obj.id === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(obj.id) ? obj.id : '';
    if (!id) continue;
    const validated = validateBonusCodeInput({
      code: typeof obj.code === 'string' ? obj.code : '',
      bonusPercent: Number(obj.bonusPercent),
      minDeposit: obj.minDeposit === undefined ? 1 : Number(obj.minDeposit),
    });
    if (!validated.ok) continue;
    const updatedAt =
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt >= 0
        ? Math.floor(obj.updatedAt)
        : Date.now();
    const createdAt =
      typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) && obj.createdAt >= 0
        ? Math.floor(obj.createdAt)
        : updatedAt;
    const candidate: BonusPromoCode = {
      id,
      code: validated.code,
      bonusPercent: validated.bonusPercent,
      minDeposit: validated.minDeposit,
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
      createdAt,
      updatedAt,
    };
    const prev = byCode.get(candidate.code);
    if (!prev || candidate.updatedAt >= prev.updatedAt) {
      byCode.set(candidate.code, candidate);
    }
  }
  return Array.from(byCode.values()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
}

function normalizeOtpSettings(raw: unknown): OtpSecuritySettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_OTP_SECURITY_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    loginOtpEnabled: obj.loginOtpEnabled === true,
    withdrawOtpEnabled: obj.withdrawOtpEnabled === true,
  };
}

function loadPlatformData(): PlatformData {
  ensureDataDir();
  try {
    const raw = readJsonWithBackup<Partial<PlatformData>>(getPlatformFile());
    if (raw) {
      const otcControls = normalizeOtcControls(raw.otcControls);
      let needsMigrationSave = false;
      if (raw.otcControlVersion !== CURRENT_OTC_CONTROL_VERSION) {
        for (const sym of OTC_SYMBOLS) {
          if (otcControls[sym].controlMode === 'AUTO_MINOR_SIDE') {
            otcControls[sym] = { ...otcControls[sym], controlMode: 'NEUTRAL' };
          }
        }
        needsMigrationSave = true;
      }
      let paymentMethods = normalizePaymentMethods(raw.paymentMethods);
      let migratedHasLocalPaymentEdits = Boolean(raw.hasLocalPaymentEdits);
      const prevPaymentVersion =
        typeof raw.paymentMethodsVersion === 'number' && Number.isFinite(raw.paymentMethodsVersion)
          ? raw.paymentMethodsVersion
          : 0;
      if (prevPaymentVersion !== CURRENT_PAYMENT_METHODS_VERSION) {
        if (prevPaymentVersion < 2) {
          paymentMethods = backfillPaymentCatalog(paymentMethods);
        }
        if (prevPaymentVersion < 3) {
          const migrationNow = Date.now();
          paymentMethods = paymentMethods.map((m) => {
            const def = DEFAULT_PAYMENT_METHODS.find((d) => d.id === m.id);
            if (m.id === 'binance-pay') {
              return {
                ...m,
                address: '1192955300',
                updatedAt: Math.max(m.updatedAt ?? 0, migrationNow),
              };
            }
            const differsFromDefault =
              !def ||
              m.label !== def.label ||
              m.networkName !== def.networkName ||
              m.address !== def.address ||
              m.minAmount !== def.minAmount ||
              m.enabled !== def.enabled ||
              m.allowDeposit !== def.allowDeposit ||
              m.allowWithdraw !== def.allowWithdraw ||
              Boolean(m.hasCustomScanner);
            if (differsFromDefault && !(m.updatedAt && m.updatedAt > 0)) {
              return { ...m, updatedAt: migrationNow };
            }
            return m;
          });
          migratedHasLocalPaymentEdits = true;
        }
        needsMigrationSave = true;
      }

      const rawScannerFiles =
        raw.scannerFiles && typeof raw.scannerFiles === 'object' ? { ...raw.scannerFiles } : {};
      for (const pm of paymentMethods) {
        if (pm.hasCustomScanner && pm.scannerDataUrl) {
          const existingMeta = rawScannerFiles[pm.id];
          if (!existingMeta?.dataUrl) {
            const parsedInline = parseBase64DataUrl(pm.scannerDataUrl, false);
            const mime = parsedInline.valid ? parsedInline.mime : 'image/png';
            rawScannerFiles[pm.id] = {
              fileName: existingMeta?.fileName ?? `${pm.id}${mimeToExt(mime)}`,
              mime,
              dataUrl: pm.scannerDataUrl,
            };
          }
          delete pm.scannerDataUrl;
        }
      }

      const loaded: PlatformData = {
        adminPasscodeHash: typeof raw.adminPasscodeHash === 'string' ? raw.adminPasscodeHash : null,
        assetPayouts: normalizePayouts(raw.assetPayouts),
        otcControls,
        otcControlVersion: CURRENT_OTC_CONTROL_VERSION,
        paymentMethodsVersion: CURRENT_PAYMENT_METHODS_VERSION,
        paymentMethods,
        deletedPaymentMethodIds: Array.isArray(raw.deletedPaymentMethodIds)
          ? raw.deletedPaymentMethodIds
              .filter((id): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{2,40}$/.test(id))
              .slice(-100)
          : [],
        scannerFiles: rawScannerFiles,
        depositRequests: Array.isArray(raw.depositRequests) ? raw.depositRequests : [],
        withdrawalRequests: Array.isArray(raw.withdrawalRequests) ? raw.withdrawalRequests : [],
        notifications: normalizeNotifications(raw.notifications),
        deletedNotificationIds: Array.isArray(raw.deletedNotificationIds)
          ? raw.deletedNotificationIds
              .filter((id): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(id))
              .slice(-100)
          : [],
        bonusCodes: normalizeBonusCodes(raw.bonusCodes),
        deletedBonusCodeIds: Array.isArray(raw.deletedBonusCodeIds)
          ? raw.deletedBonusCodeIds
              .filter((id): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(id))
              .slice(-150)
          : [],
        otpSettings: normalizeOtpSettings(raw.otpSettings),
        leaderboardSettings: normalizeAdminLeaderboardSettings(raw.leaderboardSettings),
        hasLocalPaymentEdits: migratedHasLocalPaymentEdits,
        hasLocalSettingsEdits: Boolean(raw.hasLocalSettingsEdits),
        settingsUpdatedAt:
          typeof raw.settingsUpdatedAt === 'number' &&
          Number.isFinite(raw.settingsUpdatedAt) &&
          raw.settingsUpdatedAt >= 0
            ? Math.floor(raw.settingsUpdatedAt)
            : 0,
      };
      if (needsMigrationSave) {
        savePlatformData(loaded);
      }
      return loaded;
    }
  } catch (err) {
    console.error('Failed to read platform data:', err);
  }

  preserveCorruptFileIfPresent(getPlatformFile());

  const initial: PlatformData = {
    adminPasscodeHash: null,
    assetPayouts: { ...DEFAULT_ASSET_PAYOUTS },
    otcControls: cloneDefaultOtcControls(),
    otcControlVersion: CURRENT_OTC_CONTROL_VERSION,
    paymentMethodsVersion: CURRENT_PAYMENT_METHODS_VERSION,
    paymentMethods: cloneDefaultMethods(),
    deletedPaymentMethodIds: [],
    scannerFiles: {},
    depositRequests: [],
    withdrawalRequests: [],
    notifications: [],
    deletedNotificationIds: [],
    bonusCodes: [],
    deletedBonusCodeIds: [],
    otpSettings: { ...DEFAULT_OTP_SECURITY_SETTINGS },
    leaderboardSettings: { ...DEFAULT_ADMIN_LEADERBOARD_SETTINGS, customEntries: [] },
    hasLocalPaymentEdits: false,
    hasLocalSettingsEdits: false,
    settingsUpdatedAt: 0,
  };
  savePlatformData(initial);
  return initial;
}

let platformCache: PlatformData = loadPlatformData();

export function reloadPlatformDataFromDisk(): PlatformData {
  platformCache = loadPlatformData();
  return platformCache;
}

export function savePlatformData(data: PlatformData = platformCache): void {
  ensureDataDir();
  atomicWriteJsonFile(getPlatformFile(), data);
}

function resolveScannerPath(fileName: string): string {
  const scannersDir = getScannersDir();
  const safeBase = path.basename(fileName);
  const fullPath = path.resolve(scannersDir, safeBase);
  if (!fullPath.startsWith(scannersDir + path.sep)) {
    throw new Error('Invalid scanner path');
  }
  return fullPath;
}

function writeScannerImage(
  methodId: string,
  mime: string,
  buffer: Buffer,
  rawDataUrl?: string
): ScannerFileMeta {
  const safeId = methodId.replace(/[^a-zA-Z0-9_-]/g, '');
  const oldMeta = platformCache.scannerFiles[safeId];
  if (oldMeta) {
    try {
      const oldPath = resolveScannerPath(oldMeta.fileName);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    } catch {
      // Ignore stale cleanup failure
    }
  }
  const fileName = `${safeId}${mimeToExt(mime)}`;
  try {
    ensureScannersDir();
    const targetPath = resolveScannerPath(fileName);
    fs.writeFileSync(targetPath, buffer);
  } catch {
    // Non-fatal in read-only serverless environments; dataUrl fallback remains in JSON/cloud
  }
  const dataUrl =
    rawDataUrl && rawDataUrl.startsWith('data:image/')
      ? rawDataUrl
      : `data:${mime};base64,${buffer.toString('base64')}`;
  const meta: ScannerFileMeta = { fileName, mime, dataUrl };
  platformCache.scannerFiles[safeId] = meta;
  return meta;
}

function deleteScannerImage(methodId: string): void {
  const safeId = methodId.replace(/[^a-zA-Z0-9_-]/g, '');
  const oldMeta = platformCache.scannerFiles[safeId];
  if (oldMeta) {
    try {
      const oldPath = resolveScannerPath(oldMeta.fileName);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    } catch {
      // Ignore cleanup errors
    }
    delete platformCache.scannerFiles[safeId];
  }
}

function getInlineScannerDataUrl(methodId: string, method?: PaymentMethodConfig): string | undefined {
  const safeId = methodId.replace(/[^a-zA-Z0-9_-]/g, '');
  const meta = platformCache.scannerFiles[safeId];
  if (meta?.dataUrl && meta.dataUrl.startsWith('data:image/')) {
    return meta.dataUrl;
  }
  if (method?.scannerDataUrl && method.scannerDataUrl.startsWith('data:image/')) {
    return method.scannerDataUrl;
  }
  if (meta) {
    try {
      const filePath = resolveScannerPath(meta.fileName);
      if (fs.existsSync(filePath)) {
        const buffer = fs.readFileSync(filePath);
        const recoveredUrl = `data:${meta.mime};base64,${buffer.toString('base64')}`;
        meta.dataUrl = recoveredUrl;
        return recoveredUrl;
      }
    } catch {
      // Ignore disk read error
    }
  }
  return undefined;
}

export function readPaymentScannerFile(
  methodId: string
): { mime: string; buffer: Buffer } | null {
  const method = findPaymentMethodById(methodId);
  if (!method || !method.hasCustomScanner) return null;
  const meta = platformCache.scannerFiles[method.id];
  if (meta) {
    try {
      const filePath = resolveScannerPath(meta.fileName);
      if (fs.existsSync(filePath)) {
        return { mime: meta.mime, buffer: fs.readFileSync(filePath) };
      }
    } catch {
      // Fall through to inline dataUrl recovery
    }
  }
  const inlineUrl = meta?.dataUrl ?? method.scannerDataUrl;
  if (inlineUrl) {
    const parsed = parseBase64DataUrl(inlineUrl, false);
    if (parsed.valid) {
      try {
        ensureScannersDir();
        const fileName = meta?.fileName ?? `${method.id}${mimeToExt(parsed.mime)}`;
        fs.writeFileSync(resolveScannerPath(fileName), parsed.buffer);
      } catch {
        // Non-fatal on read-only FS
      }
      return { mime: parsed.mime, buffer: parsed.buffer };
    }
  }
  return null;
}

export function getAdminPasscodeHash(): string | null {
  return platformCache.adminPasscodeHash ?? null;
}

export function isValidScryptPasscodeHash(hash: unknown): hash is string {
  if (typeof hash !== 'string') return false;
  const trimmed = hash.trim();
  return /^[0-9a-f]{16,64}:[0-9a-f]{64,256}$/i.test(trimmed);
}

export function hydrateCloudAdminPasscodeHash(cloudHash: string | null | undefined): boolean {
  if (typeof cloudHash !== 'string') return false;
  const trimmed = cloudHash.trim();
  if (trimmed.length < 10 || trimmed.length > 340) return false;
  if (platformCache.adminPasscodeHash === trimmed) return false;
  platformCache.adminPasscodeHash = trimmed;
  savePlatformData();
  return true;
}

export function hydrateVerifiedScryptAdminPasscodeHash(cloudHash: unknown): boolean {
  if (!isValidScryptPasscodeHash(cloudHash)) return false;
  return hydrateCloudAdminPasscodeHash(cloudHash);
}

export function getAdminPasscodeStatus(): {
  configured: boolean;
  source: 'env' | 'claimed' | 'unclaimed';
} {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode && envPasscode.length > 0) {
    return { configured: true, source: 'env' };
  }
  if (platformCache.adminPasscodeHash) {
    return { configured: true, source: 'claimed' };
  }
  return { configured: false, source: 'unclaimed' };
}

export function claimInitialAdminPasscode(passcode: string): boolean {
  const status = getAdminPasscodeStatus();
  if (status.configured) return false;
  platformCache.adminPasscodeHash = hashPassword(passcode);
  savePlatformData();
  return true;
}

export function verifyAdminPasscode(passcode: string): boolean {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode && envPasscode.length > 0) {
    const a = Buffer.from(passcode, 'utf8');
    const b = Buffer.from(envPasscode, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (!platformCache.adminPasscodeHash) return false;
  return verifyPassword(passcode, platformCache.adminPasscodeHash);
}

export function createAdminToken(): string {
  const session = registerAdminSession(crypto.randomUUID(), Date.now(), ADMIN_SESSION_MAX_TTL_MS);
  return signTokenPayload({
    kind: 'admin',
    sid: session.sessionId,
    exp: session.expiresAt,
  });
}

export function extractAdminSessionId(token: string): string | null {
  const parsed = verifySignedTokenPayload(token);
  if (
    !parsed ||
    parsed.kind !== 'admin' ||
    typeof parsed.sid !== 'string' ||
    typeof parsed.exp !== 'number' ||
    parsed.exp <= Date.now()
  ) {
    return null;
  }
  return parsed.sid;
}

const revokedAdminSessionIds = new Set<string>();

export function verifyAdminToken(
  token: string,
  options: { touch?: boolean } = {}
): boolean {
  const sid = extractAdminSessionId(token);
  if (!sid || revokedAdminSessionIds.has(sid)) return false;
  if (validateAdminSession(sid, { touch: options.touch })) {
    return true;
  }
  if (isServerlessRuntime()) {
    return true;
  }
  return false;
}

export function revokeAdminToken(token: string | undefined): boolean {
  if (!token) return false;
  const sid = extractAdminSessionId(token);
  if (!sid) return false;
  if (revokedAdminSessionIds.size > 500) {
    revokedAdminSessionIds.clear();
  }
  revokedAdminSessionIds.add(sid);
  return revokeAdminSession(sid) || isServerlessRuntime();
}

export function getOtpSecuritySettings(): OtpSecuritySettings {
  return normalizeOtpSettings(platformCache.otpSettings);
}

export function updateOtpSecuritySettings(
  updates: Partial<OtpSecuritySettings>
): OtpSecuritySettings {
  const current = getOtpSecuritySettings();
  const next: OtpSecuritySettings = {
    loginOtpEnabled:
      typeof updates.loginOtpEnabled === 'boolean'
        ? updates.loginOtpEnabled
        : current.loginOtpEnabled,
    withdrawOtpEnabled:
      typeof updates.withdrawOtpEnabled === 'boolean'
        ? updates.withdrawOtpEnabled
        : current.withdrawOtpEnabled,
  };
  platformCache.otpSettings = next;
  savePlatformData();
  return { ...next };
}

export function getAdminLeaderboardSettings(): AdminLeaderboardSettings {
  return normalizeAdminLeaderboardSettings(platformCache.leaderboardSettings);
}

export function updateAdminLeaderboardSettings(
  input: unknown
):
  | { ok: true; leaderboardSettings: AdminLeaderboardSettings; settingsUpdatedAt: number }
  | { ok: false; status: number; error: string } {
  const validated = validateAdminLeaderboardSettingsInput(input);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }
  const now = Math.max(Date.now(), (platformCache.settingsUpdatedAt ?? 0) + 1);
  const nextSettings: AdminLeaderboardSettings = {
    ...validated.settings,
    updatedAt: now,
  };
  platformCache.leaderboardSettings = nextSettings;
  platformCache.hasLocalSettingsEdits = true;
  platformCache.settingsUpdatedAt = now;
  savePlatformData();
  return {
    ok: true,
    leaderboardSettings: normalizeAdminLeaderboardSettings(nextSettings),
    settingsUpdatedAt: now,
  };
}

export function getSettingsUpdatedAt(): number {
  return platformCache.settingsUpdatedAt ?? 0;
}

export function getAssetPayouts(): AssetPayoutMap {
  return { ...platformCache.assetPayouts };
}

export function getAssetPayout(symbol: AssetSymbol): number {
  return platformCache.assetPayouts[symbol] ?? ASSET_MAP[symbol].payoutPercent;
}

export function updateAssetPayouts(
  updates: Partial<Record<AssetSymbol, unknown>>
): { valid: true; payouts: AssetPayoutMap; settingsUpdatedAt: number } | { valid: false; error: string } {
  const next = { ...platformCache.assetPayouts };
  let touched = false;
  for (const [key, value] of Object.entries(updates)) {
    if (!isValidAssetSymbol(key)) {
      return { valid: false, error: `Unsupported trading asset: ${key}` };
    }
    const num = typeof value === 'number' ? value : Number(value);
    if (!isValidPayoutPercent(num)) {
      return {
        valid: false,
        error: `Payout percentage for ${ASSET_MAP[key].pair} must be between 10% and 99%.`,
      };
    }
    next[key] = Math.round(num);
    touched = true;
  }
  if (!touched) {
    return { valid: false, error: 'Provide at least one asset payout percentage to update.' };
  }
  const now = Math.max(Date.now(), (platformCache.settingsUpdatedAt ?? 0) + 1);
  platformCache.assetPayouts = next;
  platformCache.hasLocalSettingsEdits = true;
  platformCache.settingsUpdatedAt = now;
  savePlatformData();
  return { valid: true, payouts: { ...next }, settingsUpdatedAt: now };
}

export function getOtcControls(): OtcControlMap {
  return normalizeOtcControls(platformCache.otcControls);
}

export function getOtcControl(symbol: OtcSymbol): OtcMarketControl {
  return { ...platformCache.otcControls[symbol] };
}

export function isMarketEnabled(symbol: AssetSymbol): boolean {
  if (!isOtcSymbol(symbol)) return true;
  return platformCache.otcControls[symbol]?.enabled !== false;
}

export function updateOtcControl(
  symbol: unknown,
  updates: {
    enabled?: unknown;
    controlMode?: unknown;
    upDownMode?: unknown;
    biasStrength?: unknown;
    marketPattern?: unknown;
    smoothnessMode?: unknown;
    candleSizeMode?: unknown;
    srtrMode?: unknown;
  },
  overrideTimestamp?: number
):
  | { ok: true; control: OtcMarketControl; otcControls: OtcControlMap; settingsUpdatedAt: number }
  | { ok: false; status: number; error: string } {
  if (!isOtcSymbol(symbol)) {
    return { ok: false, status: 400, error: 'Unsupported OTC market symbol.' };
  }
  const current = platformCache.otcControls[symbol] ?? DEFAULT_OTC_CONTROLS[symbol];
  const next: OtcMarketControl = { ...current };

  if (updates.enabled !== undefined) {
    if (typeof updates.enabled !== 'boolean') {
      return { ok: false, status: 400, error: 'Enabled flag must be boolean.' };
    }
    next.enabled = updates.enabled;
  }
  if (updates.controlMode !== undefined) {
    if (!isValidOtcControlMode(updates.controlMode)) {
      return { ok: false, status: 400, error: 'Invalid OTC control mode.' };
    }
    next.controlMode = updates.controlMode;
    if (updates.controlMode === 'AUTO_MINOR_SIDE' && updates.upDownMode === undefined) {
      next.upDownMode = true;
    }
  }
  if (updates.upDownMode !== undefined) {
    if (typeof updates.upDownMode !== 'boolean') {
      return { ok: false, status: 400, error: 'Up/Down mode must be boolean.' };
    }
    next.upDownMode = updates.upDownMode;
    if (!updates.upDownMode && next.controlMode === 'AUTO_MINOR_SIDE') {
      next.controlMode = 'NEUTRAL';
    }
  }
  if (updates.biasStrength !== undefined) {
    const num = Number(updates.biasStrength);
    if (!Number.isFinite(num) || num < 1 || num > 5) {
      return { ok: false, status: 400, error: 'Bias strength must be between 1 and 5.' };
    }
    next.biasStrength = Math.round(num);
  }
  if (updates.marketPattern !== undefined) {
    if (!isValidOtcMarketPattern(updates.marketPattern)) {
      return { ok: false, status: 400, error: 'Invalid OTC market pattern.' };
    }
    next.marketPattern = updates.marketPattern;
  }
  if (updates.smoothnessMode !== undefined) {
    if (!isValidOtcSmoothnessMode(updates.smoothnessMode)) {
      return { ok: false, status: 400, error: 'Invalid OTC smoothness mode.' };
    }
    next.smoothnessMode = updates.smoothnessMode;
  }
  if (updates.candleSizeMode !== undefined) {
    if (!isValidOtcCandleSizeMode(updates.candleSizeMode)) {
      return { ok: false, status: 400, error: 'Invalid OTC candle size mode.' };
    }
    next.candleSizeMode = updates.candleSizeMode;
  }
  if (updates.srtrMode !== undefined) {
    if (typeof updates.srtrMode !== 'boolean') {
      return { ok: false, status: 400, error: 'SR/TR mode must be boolean.' };
    }
    next.srtrMode = updates.srtrMode;
  }

  const now =
    typeof overrideTimestamp === 'number' && overrideTimestamp > 0
      ? overrideTimestamp
      : Math.max(Date.now(), (platformCache.settingsUpdatedAt ?? 0) + 1);

  const curveChanged =
    next.controlMode !== current.controlMode ||
    next.biasStrength !== current.biasStrength ||
    next.marketPattern !== current.marketPattern ||
    next.smoothnessMode !== current.smoothnessMode ||
    next.candleSizeMode !== current.candleSizeMode ||
    Boolean(next.srtrMode) !== Boolean(current.srtrMode) ||
    (next.enabled !== current.enabled && next.enabled === false) ||
    !current.controlUpdatedAt;

  if (curveChanged) {
    const prevPrice = computeDeterministicOtcPrice({
      symbol,
      nowMs: now,
      control: current,
    });
    const nextWithoutCarry: OtcMarketControl = {
      ...next,
      controlUpdatedAt: now,
    };
    delete nextWithoutCarry.carryOffset;
    const nextBasePrice = computeDeterministicOtcPrice({
      symbol,
      nowMs: now,
      control: nextWithoutCarry,
    });
    const delta = prevPrice - nextBasePrice;
    next.controlUpdatedAt = now;
    if (
      Number.isFinite(delta) &&
      Math.abs(delta) > 1e-10 &&
      Math.abs(delta) < ASSET_MAP[symbol].basePrice * 0.25
    ) {
      next.carryOffset = delta;
    } else {
      delete next.carryOffset;
    }
  } else {
    next.controlUpdatedAt = current.controlUpdatedAt;
    if (typeof current.carryOffset === 'number' && Number.isFinite(current.carryOffset)) {
      next.carryOffset = current.carryOffset;
    } else {
      delete next.carryOffset;
    }
  }

  platformCache.otcControls[symbol] = next;
  platformCache.hasLocalSettingsEdits = true;
  platformCache.settingsUpdatedAt = now;
  savePlatformData();
  return {
    ok: true,
    control: { ...next },
    otcControls: getOtcControls(),
    settingsUpdatedAt: now,
  };
}

export function updateAllOtcControls(updates: {
  controlMode?: unknown;
  upDownMode?: unknown;
  biasStrength?: unknown;
  marketPattern?: unknown;
  smoothnessMode?: unknown;
  candleSizeMode?: unknown;
  srtrMode?: unknown;
}):
  | { ok: true; otcControls: OtcControlMap; settingsUpdatedAt: number }
  | { ok: false; status: number; error: string } {
  const now = Math.max(Date.now(), (platformCache.settingsUpdatedAt ?? 0) + 1);
  for (const sym of OTC_SYMBOLS) {
    const res = updateOtcControl(sym, updates, now);
    if (!res.ok) return res;
  }
  return { ok: true, otcControls: getOtcControls(), settingsUpdatedAt: now };
}

export function getPaymentMethods(): PaymentMethodConfig[] {
  return platformCache.paymentMethods.map((m) => {
    if (!m.hasCustomScanner) {
      const copy: PaymentMethodConfig = { ...m };
      delete copy.scannerDataUrl;
      return copy;
    }
    const scannerDataUrl = getInlineScannerDataUrl(m.id, m);
    return {
      ...m,
      ...(scannerDataUrl ? { scannerDataUrl } : {}),
    };
  });
}

export function findPaymentMethodById(id: string): PaymentMethodConfig | undefined {
  return platformCache.paymentMethods.find((m) => m.id === id);
}

export function resolvePaymentMethod(
  methodId?: unknown,
  network?: unknown
): PaymentMethodConfig | undefined {
  if (typeof methodId === 'string' && methodId.trim()) {
    const found = findPaymentMethodById(methodId.trim());
    if (found) return found;
  }
  if (typeof network === 'string' && network.trim()) {
    const cleanNet = network.trim().toLowerCase();
    const byId = platformCache.paymentMethods.find((m) => m.id.toLowerCase() === cleanNet);
    if (byId) return byId;
    const byKindOrLabel = platformCache.paymentMethods.find(
      (m) => m.kind.toLowerCase() === cleanNet || m.label.toLowerCase() === cleanNet
    );
    if (byKindOrLabel) return byKindOrLabel;
  }
  return undefined;
}

export function addPaymentMethod(params: {
  label: unknown;
  networkName?: unknown;
  address: unknown;
  minAmount?: unknown;
  confirmations?: unknown;
  enabled?: unknown;
  allowDeposit?: unknown;
  allowWithdraw?: unknown;
  scannerDataUrl?: unknown;
  category?: unknown;
  popular?: unknown;
}):
  | { ok: true; method: PaymentMethodConfig; paymentMethods: PaymentMethodConfig[] }
  | { ok: false; status: number; error: string } {
  const label = typeof params.label === 'string' ? params.label.trim() : '';
  if (label.length < 2 || label.length > 60) {
    return { ok: false, status: 400, error: 'Payment method name must be 2–60 characters.' };
  }
  const address = typeof params.address === 'string' ? params.address.trim() : '';
  if (address.length < 4 || address.length > 180) {
    return {
      ok: false,
      status: 400,
      error: 'Deposit address or account number must be 4–180 characters.',
    };
  }
  const networkName =
    typeof params.networkName === 'string' && params.networkName.trim()
      ? params.networkName.trim().slice(0, 80)
      : 'Custom Payment Channel';

  const parsedMin =
    params.minAmount !== undefined ? Number(params.minAmount) : 10;
  if (!Number.isFinite(parsedMin) || parsedMin < 1 || parsedMin > 10000) {
    return { ok: false, status: 400, error: 'Minimum amount must be between $1 and $10,000.' };
  }

  const confirmations =
    typeof params.confirmations === 'string' && params.confirmations.trim()
      ? params.confirmations.trim().slice(0, 100)
      : 'Verified by platform admin';

  const id = `pm-${crypto.randomUUID().slice(0, 8)}`;
  const now = Date.now();
  let hasCustomScanner = false;
  let scannerUpdatedAt: number | undefined;

  if (typeof params.scannerDataUrl === 'string' && params.scannerDataUrl.trim()) {
    const trimmedUrl = params.scannerDataUrl.trim();
    const parsedImg = parseBase64DataUrl(trimmedUrl, false);
    if (!parsedImg.valid) {
      return { ok: false, status: 400, error: `Scanner image: ${parsedImg.error}` };
    }
    writeScannerImage(id, parsedImg.mime, parsedImg.buffer, trimmedUrl);
    hasCustomScanner = true;
    scannerUpdatedAt = now;
  }

  const explicitCategory: PaymentMethodCategory | undefined =
    params.category === 'E_PAY' || params.category === 'BANKS' || params.category === 'CRYPTO'
      ? params.category
      : undefined;

  const created: PaymentMethodConfig = {
    id,
    label,
    networkName,
    address,
    minAmount: Math.round(parsedMin * 100) / 100,
    confirmations,
    enabled: params.enabled !== false,
    allowDeposit: params.allowDeposit !== false,
    allowWithdraw: params.allowWithdraw !== false,
    kind: 'CUSTOM',
    hasCustomScanner,
    scannerUpdatedAt,
    updatedAt: now,
    category: explicitCategory,
    popular: params.popular === true,
  };
  created.category = inferPaymentMethodCategory(created);

  platformCache.paymentMethods.push(created);
  platformCache.hasLocalPaymentEdits = true;
  savePlatformData();
  const hydratedCreated = getPaymentMethods().find((m) => m.id === created.id) ?? { ...created };
  return {
    ok: true,
    method: hydratedCreated,
    paymentMethods: getPaymentMethods(),
  };
}

export function updatePaymentMethod(
  id: string,
  updates: {
    label?: unknown;
    networkName?: unknown;
    address?: unknown;
    minAmount?: unknown;
    confirmations?: unknown;
    enabled?: unknown;
    allowDeposit?: unknown;
    allowWithdraw?: unknown;
    scannerDataUrl?: unknown;
    clearScanner?: unknown;
  }
):
  | { ok: true; method: PaymentMethodConfig; paymentMethods: PaymentMethodConfig[] }
  | { ok: false; status: number; error: string } {
  const method = findPaymentMethodById(id);
  if (!method) {
    return { ok: false, status: 404, error: 'Payment method not found.' };
  }

  if (updates.label !== undefined) {
    if (typeof updates.label !== 'string' || updates.label.trim().length < 2) {
      return { ok: false, status: 400, error: 'Method name must be at least 2 characters.' };
    }
    method.label = updates.label.trim().slice(0, 60);
  }
  if (updates.networkName !== undefined) {
    if (typeof updates.networkName !== 'string' || updates.networkName.trim().length < 2) {
      return { ok: false, status: 400, error: 'Network description must be at least 2 characters.' };
    }
    method.networkName = updates.networkName.trim().slice(0, 80);
  }
  if (updates.address !== undefined) {
    if (typeof updates.address !== 'string' || updates.address.trim().length < 4) {
      return {
        ok: false,
        status: 400,
        error: 'Deposit address or account number must be at least 4 characters.',
      };
    }
    method.address = updates.address.trim().slice(0, 180);
  }
  if (updates.minAmount !== undefined) {
    const parsedMin = Number(updates.minAmount);
    if (!Number.isFinite(parsedMin) || parsedMin < 1 || parsedMin > 10000) {
      return { ok: false, status: 400, error: 'Minimum amount must be between $1 and $10,000.' };
    }
    method.minAmount = Math.round(parsedMin * 100) / 100;
  }
  if (updates.confirmations !== undefined && typeof updates.confirmations === 'string') {
    method.confirmations = updates.confirmations.trim().slice(0, 100) || method.confirmations;
  }
  if (typeof updates.enabled === 'boolean') {
    method.enabled = updates.enabled;
  }
  if (typeof updates.allowDeposit === 'boolean') {
    method.allowDeposit = updates.allowDeposit;
  }
  if (typeof updates.allowWithdraw === 'boolean') {
    method.allowWithdraw = updates.allowWithdraw;
  }

  const mutationTs = Math.max(Date.now(), (method.updatedAt ?? 0) + 1);

  if (updates.clearScanner === true) {
    deleteScannerImage(method.id);
    delete method.scannerDataUrl;
    method.hasCustomScanner = false;
    method.scannerUpdatedAt = mutationTs;
  } else if (typeof updates.scannerDataUrl === 'string' && updates.scannerDataUrl.trim()) {
    const trimmedUrl = updates.scannerDataUrl.trim();
    const parsedImg = parseBase64DataUrl(trimmedUrl, false);
    if (!parsedImg.valid) {
      return { ok: false, status: 400, error: `Scanner image: ${parsedImg.error}` };
    }
    writeScannerImage(method.id, parsedImg.mime, parsedImg.buffer, trimmedUrl);
    delete method.scannerDataUrl;
    method.hasCustomScanner = true;
    method.scannerUpdatedAt = mutationTs;
  }

  method.updatedAt = mutationTs;
  platformCache.hasLocalPaymentEdits = true;
  savePlatformData();
  const hydratedMethod = getPaymentMethods().find((m) => m.id === method.id) ?? { ...method };
  return {
    ok: true,
    method: hydratedMethod,
    paymentMethods: getPaymentMethods(),
  };
}

export function deletePaymentMethod(
  id: string
):
  | { ok: true; paymentMethods: PaymentMethodConfig[] }
  | { ok: false; status: number; error: string } {
  const idx = platformCache.paymentMethods.findIndex((m) => m.id === id);
  if (idx === -1) {
    return { ok: false, status: 404, error: 'Payment method not found.' };
  }
  const target = platformCache.paymentMethods[idx];
  if (target.kind !== 'CUSTOM') {
    return {
      ok: false,
      status: 400,
      error: 'Default TRC20/BEP20 channels cannot be deleted; turn them OFF instead.',
    };
  }
  deleteScannerImage(target.id);
  platformCache.paymentMethods.splice(idx, 1);
  const deleted = new Set(platformCache.deletedPaymentMethodIds ?? []);
  deleted.add(target.id);
  platformCache.deletedPaymentMethodIds = Array.from(deleted).slice(-100);
  platformCache.hasLocalPaymentEdits = true;
  savePlatformData();
  return { ok: true, paymentMethods: getPaymentMethods() };
}

export function findDepositByTxHash(txHash: string): CryptoDepositRequest | undefined {
  const normalized = txHash.trim().toLowerCase();
  return platformCache.depositRequests.find(
    (d) => d.txHash.toLowerCase() === normalized && d.status !== 'REJECTED'
  );
}

export function createDepositRequest(params: {
  userId: string;
  userName: string;
  userEmail: string;
  methodId?: string;
  network: string;
  walletAddress?: string;
  amount: number;
  txHash: string;
  promoCode?: string;
  bonusPercent?: number;
  bonusAmount?: number;
}): CryptoDepositRequest {
  const fallbackAddress = isValidUsdtNetwork(params.network)
    ? USDT_NETWORK_CONFIG[params.network].address
    : '';
  const hasBonus =
    typeof params.promoCode === 'string' &&
    isValidPromoCodeFormat(params.promoCode) &&
    typeof params.bonusPercent === 'number' &&
    Number.isFinite(params.bonusPercent) &&
    params.bonusPercent > 0 &&
    typeof params.bonusAmount === 'number' &&
    Number.isFinite(params.bonusAmount) &&
    params.bonusAmount > 0;
  const req: CryptoDepositRequest = {
    id: `dep-${crypto.randomUUID()}`,
    userId: params.userId,
    userName: params.userName,
    userEmail: params.userEmail,
    methodId: params.methodId,
    network: params.network,
    walletAddress: params.walletAddress ?? fallbackAddress,
    amount: Math.round(params.amount * 100) / 100,
    ...(hasBonus
      ? {
          promoCode: normalizePromoCode(params.promoCode!),
          bonusPercent: Math.round(params.bonusPercent! * 100) / 100,
          bonusAmount: Math.round(params.bonusAmount! * 100) / 100,
        }
      : {}),
    txHash: params.txHash.trim(),
    status: 'PENDING',
    createdAt: Date.now(),
  };
  platformCache.depositRequests = [req, ...platformCache.depositRequests].slice(0, 500);
  savePlatformData();
  return req;
}

export function createWithdrawalRequest(params: {
  userId: string;
  userName: string;
  userEmail: string;
  methodId?: string;
  network: string;
  destinationAddress: string;
  amount: number;
}): CryptoWithdrawalRequest {
  const req: CryptoWithdrawalRequest = {
    id: `wd-${crypto.randomUUID()}`,
    userId: params.userId,
    userName: params.userName,
    userEmail: params.userEmail,
    methodId: params.methodId,
    network: params.network,
    destinationAddress: params.destinationAddress.trim(),
    amount: Math.round(params.amount * 100) / 100,
    status: 'PENDING',
    createdAt: Date.now(),
  };
  platformCache.withdrawalRequests = [req, ...platformCache.withdrawalRequests].slice(0, 500);
  savePlatformData();
  return req;
}

export function getRequestsForUser(
  userId: string,
  fallbackEmail?: string
): {
  deposits: CryptoDepositRequest[];
  withdrawals: CryptoWithdrawalRequest[];
} {
  const user = userId !== 'guest' ? findUserById(userId) : undefined;
  const resolvedEmail = user?.email ?? fallbackEmail;
  const userCanonicalEmail = resolvedEmail ? canonicalizeEmail(resolvedEmail) : null;
  const matchesUser = (req: { userId: string; userEmail: string }) =>
    req.userId === userId ||
    (userCanonicalEmail !== null && canonicalizeEmail(req.userEmail) === userCanonicalEmail);
  return {
    deposits: platformCache.depositRequests.filter(matchesUser),
    withdrawals: platformCache.withdrawalRequests.filter(matchesUser),
  };
}

export function getAllAdminRequests(): {
  deposits: CryptoDepositRequest[];
  withdrawals: CryptoWithdrawalRequest[];
} {
  return {
    deposits: platformCache.depositRequests,
    withdrawals: platformCache.withdrawalRequests,
  };
}

function resolveRequestMethodLabel(req: { methodId?: string; network: string }): string {
  if (req.methodId) {
    const method = findPaymentMethodById(req.methodId);
    if (method) return method.label;
  }
  if (isValidUsdtNetwork(req.network)) {
    return USDT_NETWORK_CONFIG[req.network].label;
  }
  return req.network;
}

function resolveTargetAccount(
  userId: string,
  userEmail: string | undefined,
  guestAccount: UserAccountData,
  persistGuest: () => void
): { account: UserAccountData; persist: () => void } | null {
  if (userId === 'guest') {
    return { account: guestAccount, persist: persistGuest };
  }
  const user = findUserById(userId) ?? (userEmail ? findUserByEmail(userEmail) : undefined);
  if (!user) return null;
  return { account: user.account, persist: () => saveUsersToDisk() };
}

export function reviewDepositRequest(params: {
  requestId: string;
  decision: 'APPROVED' | 'REJECTED';
  note?: string;
  guestAccount: UserAccountData;
  persistGuest: () => void;
}):
  | { ok: true; request: CryptoDepositRequest }
  | { ok: false; status: number; error: string } {
  const req = platformCache.depositRequests.find((d) => d.id === params.requestId);
  if (!req) {
    return { ok: false, status: 404, error: 'Deposit request not found.' };
  }
  if (req.status !== 'PENDING') {
    return { ok: false, status: 409, error: `Deposit request was already ${req.status.toLowerCase()}.` };
  }

  const target = resolveTargetAccount(req.userId, req.userEmail, params.guestAccount, params.persistGuest);
  if (!target) {
    return { ok: false, status: 404, error: 'User account for this deposit was not found.' };
  }

  req.status = params.decision;
  req.reviewedAt = Date.now();
  if (params.note?.trim()) {
    req.reviewNote = params.note.trim().slice(0, 140);
  }

  const existingTx = target.account.live.transactions.find((t) => t.requestId === req.id);
  const netLabel = resolveRequestMethodLabel(req);

  if (params.decision === 'APPROVED') {
    const bonusAmt =
      typeof req.bonusAmount === 'number' && Number.isFinite(req.bonusAmount) && req.bonusAmount > 0
        ? Math.round(req.bonusAmount * 100) / 100
        : 0;
    const totalCredit = Math.round((req.amount + bonusAmt) * 100) / 100;
    const approvedNote =
      bonusAmt > 0 && req.promoCode
        ? `Approved ${netLabel} deposit ($${req.amount.toFixed(2)} + $${bonusAmt.toFixed(2)} bonus · ${req.promoCode}) · TxID ${req.txHash.slice(0, 14)}...`
        : `Approved ${netLabel} deposit · TxID ${req.txHash.slice(0, 14)}...`;

    target.account.live.balance =
      Math.round((target.account.live.balance + totalCredit) * 100) / 100;
    if (existingTx) {
      existingTx.status = 'COMPLETED';
      existingTx.amount = totalCredit;
      existingTx.balanceAfter = target.account.live.balance;
      existingTx.note = approvedNote;
    } else {
      target.account.live.transactions = capTransactionsPreservingWalletHistory([
        {
          id: `tx-${crypto.randomUUID()}`,
          type: 'DEPOSIT' as const,
          amount: totalCredit,
          balanceAfter: target.account.live.balance,
          methodOrAsset: netLabel,
          status: 'COMPLETED' as const,
          timestamp: Date.now(),
          note: approvedNote,
          txHash: req.txHash,
          network: req.network,
          requestId: req.id,
        },
        ...target.account.live.transactions,
      ]);
    }
  } else if (existingTx) {
    existingTx.status = 'REJECTED';
    existingTx.amount = 0;
    existingTx.note = req.reviewNote
      ? `Deposit rejected: ${req.reviewNote}`
      : `Deposit rejected · TxID ${req.txHash.slice(0, 14)}...`;
  }

  touchUserLedger(target.account);
  target.persist();
  savePlatformData();
  return { ok: true, request: req };
}

export function reviewWithdrawalRequest(params: {
  requestId: string;
  decision: 'APPROVED' | 'REJECTED';
  note?: string;
  guestAccount: UserAccountData;
  persistGuest: () => void;
}):
  | { ok: true; request: CryptoWithdrawalRequest }
  | { ok: false; status: number; error: string } {
  const req = platformCache.withdrawalRequests.find((w) => w.id === params.requestId);
  if (!req) {
    return { ok: false, status: 404, error: 'Withdrawal request not found.' };
  }
  if (req.status !== 'PENDING') {
    return { ok: false, status: 409, error: `Withdrawal request was already ${req.status.toLowerCase()}.` };
  }

  const target = resolveTargetAccount(req.userId, req.userEmail, params.guestAccount, params.persistGuest);
  if (!target) {
    return { ok: false, status: 404, error: 'User account for this withdrawal was not found.' };
  }

  req.status = params.decision;
  req.reviewedAt = Date.now();
  if (params.note?.trim()) {
    req.reviewNote = params.note.trim().slice(0, 140);
  }

  const existingTx = target.account.live.transactions.find((t) => t.requestId === req.id);
  const netLabel = resolveRequestMethodLabel(req);

  if (params.decision === 'APPROVED') {
    if (existingTx) {
      existingTx.status = 'COMPLETED';
      existingTx.note = `Sent ${netLabel} to ${req.destinationAddress}`;
    }
  } else {
    // Refund held live balance on rejection
    target.account.live.balance =
      Math.round((target.account.live.balance + req.amount) * 100) / 100;
    if (existingTx) {
      existingTx.status = 'REJECTED';
      existingTx.note = req.reviewNote
        ? `Rejected (${req.reviewNote}) — funds refunded`
        : 'Withdrawal rejected — funds refunded to Live Balance';
    }
    target.account.live.transactions = capTransactionsPreservingWalletHistory([
      {
        id: `tx-${crypto.randomUUID()}`,
        type: 'DEPOSIT' as const,
        amount: req.amount,
        balanceAfter: target.account.live.balance,
        methodOrAsset: `${netLabel} Refund`,
        status: 'COMPLETED' as const,
        timestamp: Date.now(),
        note: `Refunded rejected withdrawal (${req.destinationAddress.slice(0, 10)}...)`,
        network: req.network,
        requestId: req.id,
      },
      ...target.account.live.transactions,
    ]);
  }

  touchUserLedger(target.account);
  target.persist();
  savePlatformData();
  return { ok: true, request: req };
}

export function computePlatformStats(guestAccount: UserAccountData): PlatformVolumeStats {
  const allAccounts: UserAccountData[] = [
    guestAccount,
    ...getAllUsers().map((u) => u.account),
  ];

  let liveTradingVolume = 0;
  let demoTradingVolume = 0;
  let totalTradesCount = 0;

  for (const acc of allAccounts) {
    let accLiveVolume = 0;
    let accLiveCount = 0;
    for (const tr of acc.live.activeTrades) {
      accLiveVolume += tr.amount;
      accLiveCount += 1;
    }
    for (const tr of acc.live.closedTrades) {
      accLiveVolume += tr.amount;
      accLiveCount += 1;
    }
    const effectiveLiveCount = Math.max(accLiveCount, acc.cloudLiveTradesCount ?? 0);
    const effectiveLiveVolume = Math.max(accLiveVolume, acc.cloudTotalTurnover ?? 0);
    liveTradingVolume += effectiveLiveVolume;
    totalTradesCount += effectiveLiveCount;

    for (const tr of acc.demo.activeTrades) {
      demoTradingVolume += tr.amount;
      totalTradesCount += 1;
    }
    for (const tr of acc.demo.closedTrades) {
      demoTradingVolume += tr.amount;
      totalTradesCount += 1;
    }
  }

  const pendingDeposits = platformCache.depositRequests.filter((d) => d.status === 'PENDING');
  const approvedDeposits = platformCache.depositRequests.filter((d) => d.status === 'APPROVED');
  const pendingWithdrawals = platformCache.withdrawalRequests.filter((w) => w.status === 'PENDING');
  const approvedWithdrawals = platformCache.withdrawalRequests.filter((w) => w.status === 'APPROVED');

  const round2 = (n: number) => Math.round(n * 100) / 100;

  return {
    totalPlatformVolume: round2(liveTradingVolume + demoTradingVolume),
    liveTradingVolume: round2(liveTradingVolume),
    demoTradingVolume: round2(demoTradingVolume),
    totalTradesCount,
    totalApprovedDeposits: round2(approvedDeposits.reduce((s, d) => s + d.amount, 0)),
    totalApprovedWithdrawals: round2(approvedWithdrawals.reduce((s, w) => s + w.amount, 0)),
    pendingDepositsCount: pendingDeposits.length,
    pendingDepositsAmount: round2(pendingDeposits.reduce((s, d) => s + d.amount, 0)),
    pendingWithdrawalsCount: pendingWithdrawals.length,
    pendingWithdrawalsAmount: round2(pendingWithdrawals.reduce((s, w) => s + w.amount, 0)),
    registeredUsersCount: getAdminRegisteredTraders().length,
  };
}

function toAdminTraderSummary(user: StoredUser): AdminTraderSummary {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const localLiveTradesCount =
    user.account.live.activeTrades.length + user.account.live.closedTrades.length;
  const liveTradesCount = Math.max(
    localLiveTradesCount,
    user.account.cloudLiveTradesCount ?? 0
  );
  const demoTradesCount =
    user.account.demo.activeTrades.length + user.account.demo.closedTrades.length;

  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    country: user.country,
    phone: user.phone,
    dateOfBirth: user.dateOfBirth,
    deviceName: user.deviceName || '',
    ipAddress: user.ipAddress || '',
    createdAt: user.createdAt,
    activeMode: user.account.activeMode,
    demoBalance: round2(user.account.demo.balance),
    liveBalance: round2(user.account.live.balance),
    totalTradesCount: liveTradesCount + demoTradesCount,
    liveTradesCount,
    kycStatus: user.kycStatus,
    kycSubmission: user.kycSubmission,
  };
}

export function getAdminRegisteredTraders(): AdminTraderSummary[] {
  const byEmail = new Map<string, AdminTraderSummary>();
  for (const user of getAllUsers()) {
    const summary = toAdminTraderSummary(user);
    const key = canonicalizeEmail(summary.email) || summary.id;
    const prev = byEmail.get(key);
    if (!prev) {
      byEmail.set(key, summary);
      continue;
    }
    const pickIncoming =
      summary.liveTradesCount > prev.liveTradesCount ||
      (summary.liveTradesCount === prev.liveTradesCount && summary.liveBalance > prev.liveBalance);
    const base = pickIncoming ? summary : prev;
    const other = pickIncoming ? prev : summary;
    byEmail.set(key, {
      ...base,
      kycStatus:
        base.kycStatus === 'VERIFIED' || other.kycStatus === 'VERIFIED'
          ? 'VERIFIED'
          : base.kycStatus,
      kycSubmission: base.kycSubmission ?? other.kycSubmission ?? null,
      liveTradesCount: Math.max(base.liveTradesCount, other.liveTradesCount),
      totalTradesCount: Math.max(base.totalTradesCount, other.totalTradesCount),
    });
  }
  return Array.from(byEmail.values()).sort((a, b) => b.createdAt - a.createdAt);
}

export function reviewTraderKyc(
  userId: string,
  decision: 'VERIFIED' | 'UNVERIFIED',
  emailHint?: string
):
  | { ok: true; trader: AdminTraderSummary; traders: AdminTraderSummary[] }
  | { ok: false; status: number; error: string } {
  const user =
    findUserById(userId) ??
    (typeof emailHint === 'string' && emailHint.trim() ? findUserByEmail(emailHint) : undefined);
  if (!user) {
    return { ok: false, status: 404, error: 'Registered trader account not found.' };
  }
  user.kycStatus = decision;
  saveUsersToDisk();
  return {
    ok: true,
    trader: toAdminTraderSummary(user),
    traders: getAdminRegisteredTraders(),
  };
}

export function getCloudSyncFlags(): {
  hasLocalPaymentEdits: boolean;
  hasLocalSettingsEdits: boolean;
} {
  return {
    hasLocalPaymentEdits: Boolean(platformCache.hasLocalPaymentEdits),
    hasLocalSettingsEdits: Boolean(platformCache.hasLocalSettingsEdits),
  };
}

export function markCloudSynced(scope: { payment?: boolean; settings?: boolean }): void {
  let changed = false;
  if (scope.payment && platformCache.hasLocalPaymentEdits) {
    platformCache.hasLocalPaymentEdits = false;
    changed = true;
  }
  if (scope.settings && platformCache.hasLocalSettingsEdits) {
    platformCache.hasLocalSettingsEdits = false;
    changed = true;
  }
  if (changed) {
    savePlatformData();
  }
}

export function applyCloudPaymentMethods(
  cloudMethods: Array<PaymentMethodConfig & { sortOrder?: number }>,
  options: { forceCloudOverwrite?: boolean } = {}
): boolean {
  if (!Array.isArray(cloudMethods) || cloudMethods.length === 0) return false;
  const effectiveLocalDirty = options.forceCloudOverwrite
    ? false
    : Boolean(platformCache.hasLocalPaymentEdits);

  const localHydrated = getPaymentMethods();
  const merged = mergePaymentMethodsWithCloud({
    localMethods: localHydrated,
    cloudMethods,
    hasLocalPaymentEdits: effectiveLocalDirty,
    deletedIds: platformCache.deletedPaymentMethodIds,
  });

  let scannerChanged = false;
  const cleanedMerged: PaymentMethodConfig[] = merged.map((item) => {
    const copy: PaymentMethodConfig = { ...item };
    if (copy.hasCustomScanner && copy.scannerDataUrl) {
      const existingDataUrl = platformCache.scannerFiles[copy.id]?.dataUrl;
      if (existingDataUrl !== copy.scannerDataUrl) {
        const parsedImg = parseBase64DataUrl(copy.scannerDataUrl, false);
        if (parsedImg.valid) {
          writeScannerImage(copy.id, parsedImg.mime, parsedImg.buffer, copy.scannerDataUrl);
          scannerChanged = true;
        }
      }
      delete copy.scannerDataUrl;
    } else if (!copy.hasCustomScanner) {
      if (platformCache.scannerFiles[copy.id]) {
        deleteScannerImage(copy.id);
        scannerChanged = true;
      }
      delete copy.scannerDataUrl;
    }
    return copy;
  });

  const methodsChanged =
    JSON.stringify(cleanedMerged) !== JSON.stringify(platformCache.paymentMethods);
  if (!methodsChanged && !scannerChanged) {
    return false;
  }
  platformCache.paymentMethods = cleanedMerged;
  savePlatformData();
  return true;
}

export function applyCloudPlatformSettings(
  cloudSettings: {
    payouts?: unknown;
    otcControls?: unknown;
    leaderboardSettings?: unknown;
    settingsUpdatedAt?: unknown;
  } | null,
  options: { forceCloudOverwrite?: boolean } = {}
): boolean {
  if (!cloudSettings) return false;

  const nextOtc =
    cloudSettings.otcControls && typeof cloudSettings.otcControls === 'object'
      ? normalizeOtcControls(cloudSettings.otcControls)
      : null;

  let maxCtrlTs = 0;
  if (nextOtc) {
    for (const sym of OTC_SYMBOLS) {
      const ts = nextOtc[sym]?.controlUpdatedAt ?? 0;
      if (ts > maxCtrlTs) maxCtrlTs = ts;
    }
  }
  const rawSettingsTs =
    typeof cloudSettings.settingsUpdatedAt === 'number' &&
    Number.isFinite(cloudSettings.settingsUpdatedAt) &&
    cloudSettings.settingsUpdatedAt >= 0
      ? Math.floor(cloudSettings.settingsUpdatedAt)
      : 0;
  const nextLeaderboard =
    cloudSettings.leaderboardSettings && typeof cloudSettings.leaderboardSettings === 'object'
      ? normalizeAdminLeaderboardSettings(cloudSettings.leaderboardSettings)
      : null;
  const lbTs = nextLeaderboard?.updatedAt ?? 0;
  const cloudUpdatedAt = Math.max(rawSettingsTs, maxCtrlTs, lbTs);
  const localUpdatedAt = platformCache.settingsUpdatedAt ?? 0;

  if (!options.forceCloudOverwrite) {
    if (localUpdatedAt > 0 && (cloudUpdatedAt === 0 || localUpdatedAt > cloudUpdatedAt)) {
      return false;
    }
    if (cloudUpdatedAt === 0 && platformCache.hasLocalSettingsEdits) {
      return false;
    }
  }

  let changed = false;
  if (cloudSettings.payouts && typeof cloudSettings.payouts === 'object') {
    const nextPayouts = normalizePayouts(cloudSettings.payouts);
    if (JSON.stringify(nextPayouts) !== JSON.stringify(platformCache.assetPayouts)) {
      platformCache.assetPayouts = nextPayouts;
      changed = true;
    }
  }
  if (nextOtc && JSON.stringify(nextOtc) !== JSON.stringify(platformCache.otcControls)) {
    platformCache.otcControls = nextOtc;
    changed = true;
  }
  if (
    nextLeaderboard &&
    JSON.stringify(nextLeaderboard) !== JSON.stringify(getAdminLeaderboardSettings())
  ) {
    platformCache.leaderboardSettings = nextLeaderboard;
    changed = true;
  }
  if (cloudUpdatedAt > localUpdatedAt) {
    platformCache.settingsUpdatedAt = cloudUpdatedAt;
    platformCache.hasLocalSettingsEdits = false;
    changed = true;
  } else if (changed) {
    platformCache.hasLocalSettingsEdits = false;
  }
  if (changed) {
    savePlatformData();
  }
  return changed;
}

export function getPublicNotifications(): AdminBroadcastNotification[] {
  const list = platformCache.notifications ?? [];
  return [...list].sort((a, b) => b.createdAt - a.createdAt).map((item) => ({ ...item }));
}

export function addAdminNotification(input: {
  title?: unknown;
  message?: unknown;
  category?: unknown;
}):
  | { ok: true; notification: AdminBroadcastNotification; notifications: AdminBroadcastNotification[] }
  | { ok: false; status: number; error: string } {
  const validated = validateAdminNotificationInput(input);
  if (!validated.valid) {
    return { ok: false, status: 400, error: validated.error };
  }
  const notification: AdminBroadcastNotification = {
    id: `notif-${crypto.randomUUID().slice(0, 16)}`,
    title: validated.normalized.title,
    message: validated.normalized.message,
    category: validated.normalized.category,
    createdAt: Date.now(),
  };
  const next = [notification, ...(platformCache.notifications ?? [])].slice(0, 50);
  platformCache.notifications = next;
  savePlatformData();
  return {
    ok: true,
    notification,
    notifications: getPublicNotifications(),
  };
}

export function deleteAdminNotification(
  notifId: string
):
  | { ok: true; notifications: AdminBroadcastNotification[] }
  | { ok: false; status: number; error: string } {
  const cleanId = notifId.trim();
  const prev = platformCache.notifications ?? [];
  const exists = prev.some((n) => n.id === cleanId);
  if (!exists) {
    return { ok: false, status: 404, error: 'Notification not found.' };
  }
  platformCache.notifications = prev.filter((n) => n.id !== cleanId);
  const deleted = new Set(platformCache.deletedNotificationIds ?? []);
  deleted.add(cleanId);
  platformCache.deletedNotificationIds = Array.from(deleted).slice(-100);
  savePlatformData();
  return {
    ok: true,
    notifications: getPublicNotifications(),
  };
}

export function mergeCloudNotifications(
  cloudNotifications: AdminBroadcastNotification[]
): boolean {
  if (!Array.isArray(cloudNotifications) || cloudNotifications.length === 0) {
    return false;
  }
  const normalizedCloud = normalizeNotifications(cloudNotifications);
  if (normalizedCloud.length === 0) return false;

  const deletedSet = new Set(platformCache.deletedNotificationIds ?? []);
  const current = platformCache.notifications ?? [];
  const existingIds = new Set(current.map((n) => n.id));
  const additions: AdminBroadcastNotification[] = [];

  for (const item of normalizedCloud) {
    if (!existingIds.has(item.id) && !deletedSet.has(item.id)) {
      additions.push(item);
      existingIds.add(item.id);
    }
  }
  if (additions.length === 0) return false;

  platformCache.notifications = [...current, ...additions]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 50);
  savePlatformData();
  return true;
}

export function getBonusCodes(): BonusPromoCode[] {
  const list = platformCache.bonusCodes ?? [];
  return [...list].sort((a, b) => b.createdAt - a.createdAt).map((item) => ({ ...item }));
}

export function findBonusCodeByCode(rawCode: string): BonusPromoCode | undefined {
  const normalized = normalizePromoCode(rawCode);
  if (!normalized) return undefined;
  return (platformCache.bonusCodes ?? []).find((b) => b.code === normalized);
}

export function upsertBonusCode(input: {
  code?: unknown;
  bonusPercent?: unknown;
  minDeposit?: unknown;
  enabled?: unknown;
}):
  | { ok: true; bonusCode: BonusPromoCode; bonusCodes: BonusPromoCode[]; updatedExisting: boolean }
  | { ok: false; status: number; error: string } {
  const validated = validateBonusCodeInput({
    code: typeof input.code === 'string' ? input.code : '',
    bonusPercent: Number(input.bonusPercent),
    minDeposit: input.minDeposit === undefined || input.minDeposit === '' ? 1 : Number(input.minDeposit),
  });
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }
  const now = Date.now();
  const list = [...(platformCache.bonusCodes ?? [])];
  const existingIdx = list.findIndex((b) => b.code === validated.code);
  const enabled = typeof input.enabled === 'boolean' ? input.enabled : true;

  if (existingIdx >= 0) {
    const updated: BonusPromoCode = {
      ...list[existingIdx],
      bonusPercent: validated.bonusPercent,
      minDeposit: validated.minDeposit,
      enabled,
      updatedAt: now,
    };
    list[existingIdx] = updated;
    platformCache.bonusCodes = list;
    savePlatformData();
    return {
      ok: true,
      bonusCode: { ...updated },
      bonusCodes: getBonusCodes(),
      updatedExisting: true,
    };
  }

  const created: BonusPromoCode = {
    id: `bonus-${crypto.randomUUID().slice(0, 12)}`,
    code: validated.code,
    bonusPercent: validated.bonusPercent,
    minDeposit: validated.minDeposit,
    enabled,
    createdAt: now,
    updatedAt: now,
  };
  platformCache.bonusCodes = [created, ...list].slice(0, 100);
  savePlatformData();
  return {
    ok: true,
    bonusCode: { ...created },
    bonusCodes: getBonusCodes(),
    updatedExisting: false,
  };
}

export function updateBonusCode(
  id: string,
  updates: {
    code?: unknown;
    bonusPercent?: unknown;
    minDeposit?: unknown;
    enabled?: unknown;
  }
):
  | { ok: true; bonusCode: BonusPromoCode; bonusCodes: BonusPromoCode[] }
  | { ok: false; status: number; error: string } {
  const cleanId = id.trim();
  const list = [...(platformCache.bonusCodes ?? [])];
  const idx = list.findIndex((b) => b.id === cleanId);
  if (idx < 0) {
    return { ok: false, status: 404, error: 'Promo code not found.' };
  }
  const current = list[idx];
  const nextCodeRaw = typeof updates.code === 'string' ? updates.code : current.code;
  const nextPctRaw =
    updates.bonusPercent !== undefined ? Number(updates.bonusPercent) : current.bonusPercent;
  const nextMinRaw =
    updates.minDeposit !== undefined ? Number(updates.minDeposit) : current.minDeposit;

  const validated = validateBonusCodeInput({
    code: nextCodeRaw,
    bonusPercent: nextPctRaw,
    minDeposit: nextMinRaw,
  });
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const duplicate = list.find((b, i) => i !== idx && b.code === validated.code);
  if (duplicate) {
    return { ok: false, status: 409, error: `Promo code ${validated.code} already exists.` };
  }

  const updated: BonusPromoCode = {
    ...current,
    code: validated.code,
    bonusPercent: validated.bonusPercent,
    minDeposit: validated.minDeposit,
    enabled: typeof updates.enabled === 'boolean' ? updates.enabled : current.enabled,
    updatedAt: Date.now(),
  };
  list[idx] = updated;
  platformCache.bonusCodes = list;
  savePlatformData();
  return {
    ok: true,
    bonusCode: { ...updated },
    bonusCodes: getBonusCodes(),
  };
}

export function deleteBonusCode(
  id: string
):
  | { ok: true; bonusCodes: BonusPromoCode[] }
  | { ok: false; status: number; error: string } {
  const cleanId = id.trim();
  const prev = platformCache.bonusCodes ?? [];
  if (!prev.some((b) => b.id === cleanId)) {
    return { ok: false, status: 404, error: 'Promo code not found.' };
  }
  platformCache.bonusCodes = prev.filter((b) => b.id !== cleanId);
  const deleted = new Set(platformCache.deletedBonusCodeIds ?? []);
  deleted.add(cleanId);
  platformCache.deletedBonusCodeIds = Array.from(deleted).slice(-150);
  savePlatformData();
  return {
    ok: true,
    bonusCodes: getBonusCodes(),
  };
}

export function mergeCloudBonusCodes(cloudCodes: BonusPromoCode[]): boolean {
  if (!Array.isArray(cloudCodes) || cloudCodes.length === 0) {
    return false;
  }
  const normalizedCloud = normalizeBonusCodes(cloudCodes);
  if (normalizedCloud.length === 0) return false;

  const deletedSet = new Set(platformCache.deletedBonusCodeIds ?? []);
  const current = [...(platformCache.bonusCodes ?? [])];
  const byId = new Map(current.map((c) => [c.id, c]));
  const byCode = new Map(current.map((c) => [c.code, c]));
  let changed = false;

  for (const item of normalizedCloud) {
    if (deletedSet.has(item.id)) continue;
    const matchById = byId.get(item.id);
    const matchByCode = byCode.get(item.code);
    const existing = matchById ?? matchByCode;

    if (!existing) {
      byId.set(item.id, item);
      byCode.set(item.code, item);
      changed = true;
    } else if (item.updatedAt > existing.updatedAt) {
      byId.delete(existing.id);
      byCode.delete(existing.code);
      byId.set(item.id, item);
      byCode.set(item.code, item);
      changed = true;
    }
  }

  if (!changed) return false;
  platformCache.bonusCodes = Array.from(byId.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 100);
  savePlatformData();
  return true;
}

export function getAdminCloudExportTraderById(userId: string): AdminUserBackupInput | null {
  const u = findUserById(userId);
  if (!u) return null;
  const round2 = (n: number) => Math.round(n * 100) / 100;
  return {
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    passwordHash: u.passwordHash,
    country: u.country,
    phone: u.phone,
    dateOfBirth: u.dateOfBirth,
    createdAt: u.createdAt,
    kycStatus: u.kycStatus,
    kycSubmission: u.kycSubmission,
    demoBalance: round2(u.account.demo.balance),
    liveBalance: round2(u.account.live.balance),
    activeMode: u.account.activeMode,
    ledgerUpdatedAt: u.account.ledgerUpdatedAt ?? 0,
    depositedMethodIds: getDepositedMethodIds(
      platformCache.paymentMethods,
      getRequestsForUser(u.id).deposits,
      u.account.live.transactions
    ),
    hasLiveDebitActivity: hasRealLiveDebitOrTradeActivity(u.account),
    liveTradesCount: Math.max(
      u.account.live.activeTrades.length + u.account.live.closedTrades.length,
      u.account.cloudLiveTradesCount ?? 0
    ),
    totalTurnover: round2(
      Math.max(
        u.account.live.activeTrades.reduce((s, t) => s + t.amount, 0) +
          u.account.live.closedTrades.reduce((s, t) => s + t.amount, 0),
        u.account.cloudTotalTurnover ?? 0
      )
    ),
  };
}

export function getAdminCloudExportTraders(): AdminUserBackupInput[] {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const byCanonicalEmail = new Map<string, StoredUser>();
  for (const u of getAllUsers()) {
    const key = canonicalizeEmail(u.email);
    const prev = byCanonicalEmail.get(key);
    if (!prev) {
      byCanonicalEmail.set(key, u);
      continue;
    }
    const uScore =
      (u.account.live.balance > 0 ? 10 : 0) +
      (u.kycStatus === 'VERIFIED' ? 4 : 0) +
      (u.account.live.transactions.length > 0 ? 2 : 0) +
      Math.max(u.account.live.closedTrades.length, u.account.cloudLiveTradesCount ?? 0);
    const prevScore =
      (prev.account.live.balance > 0 ? 10 : 0) +
      (prev.kycStatus === 'VERIFIED' ? 4 : 0) +
      (prev.account.live.transactions.length > 0 ? 2 : 0) +
      Math.max(prev.account.live.closedTrades.length, prev.account.cloudLiveTradesCount ?? 0);
    if (uScore > prevScore || (uScore === prevScore && u.createdAt < prev.createdAt)) {
      byCanonicalEmail.set(key, u);
    }
  }

  return Array.from(byCanonicalEmail.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((u) => ({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      passwordHash: u.passwordHash,
      country: u.country,
      phone: u.phone,
      dateOfBirth: u.dateOfBirth,
      createdAt: u.createdAt,
      kycStatus: u.kycStatus,
      kycSubmission: u.kycSubmission,
      demoBalance: round2(u.account.demo.balance),
      liveBalance: round2(u.account.live.balance),
      activeMode: u.account.activeMode,
      ledgerUpdatedAt: u.account.ledgerUpdatedAt ?? 0,
      depositedMethodIds: getDepositedMethodIds(
        platformCache.paymentMethods,
        getRequestsForUser(u.id).deposits,
        u.account.live.transactions
      ),
      hasLiveDebitActivity: hasRealLiveDebitOrTradeActivity(u.account),
      liveTradesCount: Math.max(
        u.account.live.activeTrades.length + u.account.live.closedTrades.length,
        u.account.cloudLiveTradesCount ?? 0
      ),
      totalTurnover: round2(
        Math.max(
          u.account.live.activeTrades.reduce((s, t) => s + t.amount, 0) +
            u.account.live.closedTrades.reduce((s, t) => s + t.amount, 0),
          u.account.cloudTotalTurnover ?? 0
        )
      ),
    }));
}

export function getAdminCloudExportWalletRequests(): AdminWalletRequestBackupInput[] {
  return toWalletRequestBackupInputs({
    deposits: platformCache.depositRequests,
    withdrawals: platformCache.withdrawalRequests,
  });
}

export function restoreOrMergeCloudWalletRequests(
  items: CloudRestoredWalletRequest[],
  guestAccount?: UserAccountData,
  persistGuest?: () => void
): { added: number; updated: number; hydratedTransactions: number } {
  if (!Array.isArray(items) || items.length === 0) {
    return { added: 0, updated: 0, hydratedTransactions: 0 };
  }

  let added = 0;
  let updated = 0;
  let hydratedTransactions = 0;
  let usersDirty = false;
  let guestDirty = false;

  const depMap = new Map(platformCache.depositRequests.map((d) => [d.id, d]));
  const wdMap = new Map(platformCache.withdrawalRequests.map((w) => [w.id, w]));

  for (const item of items) {
    if (!item || typeof item.id !== 'string' || typeof item.userId !== 'string') continue;
    const status =
      item.status === 'APPROVED' || item.status === 'REJECTED' ? item.status : 'PENDING';
    const amount = Number(item.amount);
    if (!Number.isFinite(amount) || amount < 1 || amount > 100000) continue;

    if (item.requestKind === 'DEPOSIT') {
      const existing = depMap.get(item.id);
      if (!existing) {
        const restored: CryptoDepositRequest = {
          id: item.id,
          userId: item.userId,
          userName: item.userName,
          userEmail: item.userEmail,
          methodId: item.methodId,
          network: item.network,
          walletAddress: item.addressOrWallet,
          amount: Math.round(amount * 100) / 100,
          ...(item.promoCode && typeof item.bonusAmount === 'number' && item.bonusAmount > 0
            ? {
                promoCode: item.promoCode,
                bonusPercent: item.bonusPercent,
                bonusAmount: Math.round(item.bonusAmount * 100) / 100,
              }
            : {}),
          txHash: item.txHash ?? `RESTORED-${item.id.slice(0, 12)}`,
          status,
          createdAt: item.createdAt,
          reviewedAt: item.reviewedAt,
          reviewNote: item.reviewNote,
        };
        platformCache.depositRequests.push(restored);
        depMap.set(restored.id, restored);
        added += 1;
      } else if (existing.status === 'PENDING' && status !== 'PENDING') {
        existing.status = status;
        existing.reviewedAt = item.reviewedAt ?? Date.now();
        if (item.reviewNote) existing.reviewNote = item.reviewNote;
        updated += 1;
      }
    } else if (item.requestKind === 'WITHDRAWAL') {
      const existing = wdMap.get(item.id);
      if (!existing) {
        const restored: CryptoWithdrawalRequest = {
          id: item.id,
          userId: item.userId,
          userName: item.userName,
          userEmail: item.userEmail,
          methodId: item.methodId,
          network: item.network,
          destinationAddress: item.addressOrWallet,
          amount: Math.round(amount * 100) / 100,
          status,
          createdAt: item.createdAt,
          reviewedAt: item.reviewedAt,
          reviewNote: item.reviewNote,
        };
        platformCache.withdrawalRequests.push(restored);
        wdMap.set(restored.id, restored);
        added += 1;
      } else if (existing.status === 'PENDING' && status !== 'PENDING') {
        existing.status = status;
        existing.reviewedAt = item.reviewedAt ?? Date.now();
        if (item.reviewNote) existing.reviewNote = item.reviewNote;
        updated += 1;
      }
    }
  }

  if (added > 0) {
    platformCache.depositRequests.sort((a, b) => b.createdAt - a.createdAt);
    platformCache.depositRequests = platformCache.depositRequests.slice(0, 500);
    platformCache.withdrawalRequests.sort((a, b) => b.createdAt - a.createdAt);
    platformCache.withdrawalRequests = platformCache.withdrawalRequests.slice(0, 500);
  }

  // Ensure every user has matching COMPLETED deposit transactions & status alignment
  // without double-crediting live.balance (which is restored authoritatively via AdminTraderBackup).
  const resolveTarget = (
    userId: string,
    userEmail?: string
  ): { account: UserAccountData; isGuest: boolean } | null => {
    if (userId === 'guest') {
      return guestAccount ? { account: guestAccount, isGuest: true } : null;
    }
    const u = findUserById(userId) ?? (userEmail ? findUserByEmail(userEmail) : undefined);
    return u ? { account: u.account, isGuest: false } : null;
  };

  for (const dep of platformCache.depositRequests) {
    const target = resolveTarget(dep.userId, dep.userEmail);
    if (!target) continue;
    const netLabel = resolveRequestMethodLabel(dep);
    const existingTx = target.account.live.transactions.find(
      (t) => t.requestId === dep.id || (dep.txHash && t.txHash === dep.txHash)
    );
    if (!existingTx && dep.status === 'APPROVED') {
      const bonusAmt =
        typeof dep.bonusAmount === 'number' && dep.bonusAmount > 0 ? dep.bonusAmount : 0;
      const totalAmt = Math.round((dep.amount + bonusAmt) * 100) / 100;
      target.account.live.transactions = capTransactionsPreservingWalletHistory([
        {
          id: `tx-${crypto.randomUUID()}`,
          type: 'DEPOSIT' as const,
          amount: totalAmt,
          balanceAfter: target.account.live.balance,
          methodOrAsset: netLabel,
          status: 'COMPLETED' as const,
          timestamp: dep.reviewedAt ?? dep.createdAt,
          note:
            bonusAmt > 0 && dep.promoCode
              ? `Approved ${netLabel} deposit ($${dep.amount.toFixed(2)} + $${bonusAmt.toFixed(2)} bonus · ${dep.promoCode}) · TxID ${dep.txHash.slice(0, 14)}...`
              : `Approved ${netLabel} deposit · TxID ${dep.txHash.slice(0, 14)}...`,
          txHash: dep.txHash,
          network: dep.network,
          requestId: dep.id,
        },
        ...target.account.live.transactions,
      ]);
      hydratedTransactions += 1;
      if (target.isGuest) guestDirty = true;
      else usersDirty = true;
    } else if (existingTx && existingTx.status === 'PENDING' && dep.status !== 'PENDING') {
      existingTx.status = dep.status === 'APPROVED' ? 'COMPLETED' : 'REJECTED';
      existingTx.balanceAfter = target.account.live.balance;
      if (dep.status === 'REJECTED') {
        existingTx.amount = 0;
      }
      hydratedTransactions += 1;
      if (target.isGuest) guestDirty = true;
      else usersDirty = true;
    }
  }

  for (const wd of platformCache.withdrawalRequests) {
    const target = resolveTarget(wd.userId, wd.userEmail);
    if (!target) continue;
    const existingTx = target.account.live.transactions.find((t) => t.requestId === wd.id);
    if (existingTx && existingTx.status === 'PENDING' && wd.status !== 'PENDING') {
      existingTx.status = wd.status === 'APPROVED' ? 'COMPLETED' : 'REJECTED';
      hydratedTransactions += 1;
      if (target.isGuest) guestDirty = true;
      else usersDirty = true;
    }
  }

  if (added > 0 || updated > 0) {
    savePlatformData();
  }
  if (usersDirty) {
    saveUsersToDisk();
  }
  if (guestDirty && persistGuest) {
    persistGuest();
  }

  reconcileMissingApprovedDepositBalances(guestAccount, persistGuest);

  return { added, updated, hydratedTransactions };
}

/**
 * Recovers missing live balances for users whose live wallet reads $0 despite having
 * APPROVED deposits (and zero live trades/withdrawals that could explain spending it).
 */
export function reconcileMissingApprovedDepositBalances(
  guestAccount?: UserAccountData,
  persistGuest?: () => void
): number {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  let repaired = 0;

  const reconcileAccount = (
    account: UserAccountData,
    matchingDeposits: CryptoDepositRequest[],
    matchingWithdrawals: CryptoWithdrawalRequest[]
  ): boolean => {
    if (account.live.balance > 0) return false;
    if (hasRealLiveDebitOrTradeActivity(account)) return false;
    const hasNonRejectedWithdrawals = matchingWithdrawals.some((w) => w.status !== 'REJECTED');
    if (hasNonRejectedWithdrawals) return false;

    const approvedDeps = matchingDeposits.filter((d) => d.status === 'APPROVED');
    let recoveredTotal = 0;
    let latestTs = 0;

    if (approvedDeps.length > 0) {
      for (const dep of approvedDeps) {
        const bonusAmt =
          typeof dep.bonusAmount === 'number' && Number.isFinite(dep.bonusAmount) && dep.bonusAmount > 0
            ? dep.bonusAmount
            : 0;
        recoveredTotal += dep.amount + bonusAmt;
        const depTs = dep.reviewedAt ?? dep.createdAt ?? 0;
        if (depTs > latestTs) latestTs = depTs;
      }
    } else {
      for (const tx of account.live.transactions) {
        if (
          tx.type === 'DEPOSIT' &&
          tx.status === 'COMPLETED' &&
          tx.amount > 0 &&
          !tx.note.toLowerCase().includes('refund')
        ) {
          recoveredTotal += tx.amount;
          if (tx.timestamp > latestTs) latestTs = tx.timestamp;
        }
      }
    }

    recoveredTotal = round2(recoveredTotal);
    if (recoveredTotal <= 0) return false;
    const hasPoisonedZeroDepositTx = account.live.transactions.some(
      (tx) => tx.type === 'DEPOSIT' && tx.status === 'COMPLETED' && tx.balanceAfter === 0
    );
    // Never resurrect historical deposits if the account already has a ledger timestamp newer than the deposits
    // (unless recovering a poisoned deposit tx whose balanceAfter was wiped to 0).
    if (!hasPoisonedZeroDepositTx && latestTs > 0 && (account.ledgerUpdatedAt ?? 0) > latestTs) {
      return false;
    }

    account.live.balance = recoveredTotal;
    for (const tx of account.live.transactions) {
      if (tx.type === 'DEPOSIT' && tx.status === 'COMPLETED' && tx.balanceAfter === 0) {
        tx.balanceAfter = recoveredTotal;
      }
    }
    account.ledgerUpdatedAt = Math.max(account.ledgerUpdatedAt ?? 0, latestTs || Date.now());
    return true;
  };

  let usersDirty = false;
  for (const user of getAllUsers()) {
    const reqs = getRequestsForUser(user.id);
    if (reconcileAccount(user.account, reqs.deposits, reqs.withdrawals)) {
      usersDirty = true;
      repaired += 1;
    }
  }
  if (usersDirty) {
    saveUsersToDisk();
  }

  if (guestAccount) {
    const guestReqs = getRequestsForUser('guest');
    if (reconcileAccount(guestAccount, guestReqs.deposits, guestReqs.withdrawals)) {
      persistGuest?.();
      repaired += 1;
    }
  }

  return repaired;
}

export function mergeCloudUserWalletRequestsIntoPlatform(
  user: StoredUser,
  deposits: readonly CryptoDepositRequest[],
  withdrawals: readonly CryptoWithdrawalRequest[]
): boolean {
  let changed = false;
  const depMap = new Map(platformCache.depositRequests.map((d) => [d.id, d]));
  const wdMap = new Map(platformCache.withdrawalRequests.map((w) => [w.id, w]));

  for (const dep of deposits) {
    const normalized: CryptoDepositRequest = {
      ...dep,
      userId: user.id,
      userName: user.fullName,
      userEmail: user.email,
    };
    const prev = depMap.get(dep.id);
    if (!prev) {
      platformCache.depositRequests.push(normalized);
      depMap.set(normalized.id, normalized);
      changed = true;
    } else if (prev.status === 'PENDING' && normalized.status !== 'PENDING') {
      prev.status = normalized.status;
      prev.reviewedAt = normalized.reviewedAt ?? prev.reviewedAt ?? Date.now();
      if (normalized.reviewNote) prev.reviewNote = normalized.reviewNote;
      changed = true;
    }
  }

  for (const wd of withdrawals) {
    const normalized: CryptoWithdrawalRequest = {
      ...wd,
      userId: user.id,
      userName: user.fullName,
      userEmail: user.email,
    };
    const prev = wdMap.get(wd.id);
    if (!prev) {
      platformCache.withdrawalRequests.push(normalized);
      wdMap.set(normalized.id, normalized);
      changed = true;
    } else if (prev.status === 'PENDING' && normalized.status !== 'PENDING') {
      prev.status = normalized.status;
      prev.reviewedAt = normalized.reviewedAt ?? prev.reviewedAt ?? Date.now();
      if (normalized.reviewNote) prev.reviewNote = normalized.reviewNote;
      changed = true;
    }
  }

  if (changed) {
    platformCache.depositRequests.sort((a, b) => b.createdAt - a.createdAt);
    platformCache.depositRequests = platformCache.depositRequests.slice(0, 500);
    platformCache.withdrawalRequests.sort((a, b) => b.createdAt - a.createdAt);
    platformCache.withdrawalRequests = platformCache.withdrawalRequests.slice(0, 500);
    savePlatformData();
  }

  const userRequests = getRequestsForUser(user.id, user.email);
  const reconciledTransactions = reconcileTransactionsWithWalletRequests(
    user.account.live.transactions,
    userRequests.deposits,
    userRequests.withdrawals,
    user.account.live.balance
  );
  const prevSig = user.account.live.transactions
    .map((tx) => `${tx.id}:${tx.status}:${tx.note}`)
    .join('|');
  const nextSig = reconciledTransactions
    .map((tx) => `${tx.id}:${tx.status}:${tx.note}`)
    .join('|');
  if (prevSig !== nextSig) {
    user.account.live.transactions = reconciledTransactions;
    saveUsersToDisk();
    changed = true;
  }

  return changed;
}

