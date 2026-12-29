import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  canonicalizeEmail,
  isValidIdDocumentType,
  maskDocumentNumber,
  normalizeEmail,
  type IdDocumentType,
  type KycStatus,
  type KycSubmissionSummary,
  type UserProfile,
} from '../shared/auth.ts';
import {
  isValidAccountMode,
  mergeClosedTradesById,
  mergeWalletTransactionsById,
  type AccountMode,
  type ActiveTrade,
  type ClosedTrade,
  type WalletTransaction,
} from '../shared/trading.ts';
import {
  atomicWriteJsonFile,
  preserveCorruptFileIfPresent,
  readJsonWithBackup,
} from './diskStorage.ts';
import { resolveServerDataDir } from './dataDir.ts';
import type { CloudKycLookupResult } from './firestoreRestHydrate.ts';
import { decodePendingTradesJson } from '../shared/firestorePayload.ts';
import { computeAvailableLiveBalance } from '../shared/quotexPersistence.ts';

export interface WalletLedger {
  balance: number;
  activeTrades: ActiveTrade[];
  closedTrades: ClosedTrade[];
  transactions: WalletTransaction[];
}

export interface UserAccountData {
  activeMode: AccountMode;
  ledgerUpdatedAt?: number;
  demo: WalletLedger;
  live: WalletLedger;
  cloudLiveTradesCount?: number;
  cloudTotalTurnover?: number;
}

export interface StoredKycFiles {
  frontFile: string;
  backFile: string;
  documentFile?: string;
}

export interface StoredUser {
  id: string;
  fullName: string;
  email: string;
  passwordHash: string;
  passwordUpdatedAt?: number;
  country: string;
  phone: string;
  dateOfBirth: string;
  deviceName?: string;
  ipAddress?: string;
  createdAt: number;
  kycStatus: KycStatus;
  kycSubmission: KycSubmissionSummary | null;
  kycFiles: StoredKycFiles | null;
  sessionValidAfter?: number;
  avatarUrl?: string | null;
  account: UserAccountData;
}

function getDataDir(): string {
  return resolveServerDataDir();
}

function getUsersFile(): string {
  return path.resolve(getDataDir(), 'users.json');
}

function getKycDir(): string {
  return path.resolve(getDataDir(), 'kyc');
}

function getSecretFile(): string {
  return path.resolve(getDataDir(), '.session-secret');
}

export function deriveSessionSecretFromEnv(
  env: Record<string, string | undefined> = process.env
): string | null {
  const explicit = env.SESSION_SECRET?.trim();
  if (explicit && explicit.length >= 16) {
    return explicit;
  }
  const serverSecrets = [
    env.GMAIL_APP_PASSWORD?.replace(/\s+/g, ''),
    env.RESEND_API_KEY?.trim(),
    env.SMTP_PASS?.trim(),
    env.ADMIN_PASSCODE?.trim(),
  ].filter((part): part is string => Boolean(part && part.length > 0));

  if (serverSecrets.length > 0) {
    return crypto
      .createHmac('sha256', serverSecrets.join('|'))
      .update('option-trading-session-secret-v1')
      .digest('hex');
  }
  return null;
}

function loadOrCreateSessionSecret(): string {
  const derived = deriveSessionSecretFromEnv(process.env);
  if (derived) {
    return derived;
  }
  try {
    const dataDir = getDataDir();
    const secretFile = getSecretFile();
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = loadOrCreateSessionSecret();
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const REMEMBER_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function hashPasswordAsync(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(`${salt}:${derived.toString('hex')}`);
    });
  });
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash || hexHash.length % 2 !== 0 || !/^[a-f0-9]+$/i.test(hexHash)) {
    return false;
  }
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyPasswordAsync(password: string, storedHash: string): Promise<boolean> {
  if (typeof password !== 'string' || typeof storedHash !== 'string') {
    return Promise.resolve(false);
  }
  const parts = storedHash.split(':');
  if (parts.length !== 2) return Promise.resolve(false);
  const [salt, hexHash] = parts;
  if (!salt || !hexHash || hexHash.length % 2 !== 0 || !/^[a-f0-9]+$/i.test(hexHash)) {
    return Promise.resolve(false);
  }
  let expected: Buffer;
  try {
    expected = Buffer.from(hexHash, 'hex');
  } catch {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err || derived.length !== expected.length) {
        resolve(false);
        return;
      }
      try {
        resolve(crypto.timingSafeEqual(derived, expected));
      } catch {
        resolve(false);
      }
    });
  });
}

export function signTokenPayload(data: Record<string, unknown>): string {
  const payload = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function computeScopedHmac(value: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(value, 'utf8').digest('hex');
}

export function verifySignedTokenPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function isUserSessionTokenActive(
  user: Pick<StoredUser, 'sessionValidAfter'> | undefined,
  parsedPayload: Record<string, unknown>
): boolean {
  const validAfter =
    user && typeof user.sessionValidAfter === 'number' && Number.isFinite(user.sessionValidAfter)
      ? user.sessionValidAfter
      : 0;
  if (validAfter <= 0) return true;
  const iat = parsedPayload.iat;
  return typeof iat === 'number' && Number.isFinite(iat) && iat >= validAfter;
}

export function revokeUserSessions(
  userId: string,
  nowMs = Date.now(),
  options: { save?: boolean } = { save: true }
): number | null {
  const user = findUserById(userId);
  if (!user) return null;
  const prev =
    typeof user.sessionValidAfter === 'number' && Number.isFinite(user.sessionValidAfter)
      ? user.sessionValidAfter
      : 0;
  const nextValidAfter = Math.max(prev + 1, nowMs + 1);
  user.sessionValidAfter = nextValidAfter;
  if (options.save !== false) {
    saveUsersToDisk();
  }
  return nextValidAfter;
}

export function createSessionToken(userId: string, issuedAtMs = Date.now()): string {
  const user = findUserById(userId);
  const minValid =
    user && typeof user.sessionValidAfter === 'number' && Number.isFinite(user.sessionValidAfter)
      ? user.sessionValidAfter
      : 0;
  const iat = Math.max(issuedAtMs, minValid);
  return signTokenPayload({
    uid: userId,
    kind: 'session',
    iat,
    exp: Date.now() + SESSION_TTL_MS,
  });
}

export function verifySessionToken(token: string): string | null {
  const parsed = verifySignedTokenPayload(token);
  if (
    parsed &&
    typeof parsed.uid === 'string' &&
    typeof parsed.exp === 'number' &&
    parsed.exp > Date.now() &&
    (parsed.kind === undefined || parsed.kind === 'session')
  ) {
    const user = findUserById(parsed.uid);
    if (user && !isUserSessionTokenActive(user, parsed)) {
      return null;
    }
    return parsed.uid;
  }
  return null;
}

export function createRememberToken(userId: string, issuedAtMs = Date.now()): string {
  const user = findUserById(userId);
  const minValid =
    user && typeof user.sessionValidAfter === 'number' && Number.isFinite(user.sessionValidAfter)
      ? user.sessionValidAfter
      : 0;
  const iat = Math.max(issuedAtMs, minValid);
  return signTokenPayload({
    uid: userId,
    kind: 'remember',
    iat,
    exp: Date.now() + REMEMBER_TTL_MS,
  });
}

export function verifyRememberToken(token: string): string | null {
  const parsed = verifySignedTokenPayload(token);
  if (
    parsed &&
    parsed.kind === 'remember' &&
    typeof parsed.uid === 'string' &&
    typeof parsed.exp === 'number' &&
    parsed.exp > Date.now()
  ) {
    const user = findUserById(parsed.uid);
    if (user && !isUserSessionTokenActive(user, parsed)) {
      return null;
    }
    return parsed.uid;
  }
  return null;
}

export function touchUserLedger(account: UserAccountData, ts = Date.now()): void {
  const prev =
    typeof account.ledgerUpdatedAt === 'number' && Number.isFinite(account.ledgerUpdatedAt)
      ? account.ledgerUpdatedAt
      : 0;
  account.ledgerUpdatedAt = Math.max(prev + 1, ts);
}

export function hasRealLiveDebitOrTradeActivity(account: UserAccountData): boolean {
  if (account.live.activeTrades.length > 0 || account.live.closedTrades.length > 0) {
    return true;
  }
  return account.live.transactions.some(
    (tx) =>
      tx.type === 'TRADE_LOSS' ||
      tx.type === 'TRADE_WIN' ||
      tx.type === 'TRADE_TIE' ||
      tx.type === 'WITHDRAWAL'
  );
}

function createDefaultAccountData(): UserAccountData {
  const now = Date.now();
  return {
    activeMode: 'DEMO',
    ledgerUpdatedAt: 0,
    demo: {
      balance: 10000,
      activeTrades: [],
      closedTrades: [],
      transactions: [
        {
          id: `tx-${crypto.randomUUID()}`,
          type: 'DEPOSIT',
          amount: 10000,
          balanceAfter: 10000,
          methodOrAsset: 'Demo Practice Account',
          status: 'COMPLETED',
          timestamp: now,
          note: 'Initial virtual demo credit',
        },
      ],
    },
    live: {
      balance: 0,
      activeTrades: [],
      closedTrades: [],
      transactions: [],
    },
  };
}

function normalizeUserAccount(raw: unknown): UserAccountData {
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const ledgerUpdatedAt =
      typeof obj.ledgerUpdatedAt === 'number' &&
      Number.isFinite(obj.ledgerUpdatedAt) &&
      obj.ledgerUpdatedAt >= 0
        ? obj.ledgerUpdatedAt
        : undefined;
    if (obj.demo && typeof obj.demo === 'object' && obj.live && typeof obj.live === 'object') {
      const demo = obj.demo as Partial<WalletLedger>;
      const live = obj.live as Partial<WalletLedger>;
      return {
        activeMode: isValidAccountMode(obj.activeMode) ? obj.activeMode : 'DEMO',
        ledgerUpdatedAt,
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
      };
    }
    if (typeof obj.balance === 'number') {
      return {
        activeMode: 'DEMO',
        ledgerUpdatedAt,
        demo: {
          balance: obj.balance,
          activeTrades: Array.isArray(obj.activeTrades) ? (obj.activeTrades as ActiveTrade[]) : [],
          closedTrades: Array.isArray(obj.closedTrades) ? (obj.closedTrades as ClosedTrade[]) : [],
          transactions: Array.isArray(obj.transactions) ? (obj.transactions as WalletTransaction[]) : [],
        },
        live: {
          balance: 0,
          activeTrades: [],
          closedTrades: [],
          transactions: [],
        },
      };
    }
  }
  return createDefaultAccountData();
}

function ensureDataDirs(): void {
  const dataDir = getDataDir();
  const kycDir = getKycDir();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  if (!fs.existsSync(kycDir)) {
    fs.mkdirSync(kycDir, { recursive: true });
  }
}

function loadUsersFromDisk(): StoredUser[] {
  ensureDataDirs();
  try {
    const parsed = readJsonWithBackup<unknown>(getUsersFile());
    if (Array.isArray(parsed)) {
      return (parsed as StoredUser[]).map((u) => ({
        ...u,
        account: normalizeUserAccount(u.account),
      }));
    }
  } catch (err) {
    console.error('Failed to read users file:', err);
  }

  preserveCorruptFileIfPresent(getUsersFile());

  const seededDemo: StoredUser = {
    id: 'usr-demo-trader',
    fullName: 'Demo Trader',
    email: 'demo@optiontrading.app',
    passwordHash: hashPassword('DemoPass123!'),
    country: 'United States',
    phone: '+1 555 014 8820',
    dateOfBirth: '1996-05-14',
    createdAt: Date.now() - 86_400_000 * 14,
    kycStatus: 'UNVERIFIED',
    kycSubmission: null,
    kycFiles: null,
    account: createDefaultAccountData(),
  };
  const initial = [seededDemo];
  saveUsersToDisk(initial);
  return initial;
}

let usersCache: StoredUser[] = loadUsersFromDisk();

export function reloadUsersFromDisk(): StoredUser[] {
  usersCache = loadUsersFromDisk();
  return usersCache;
}

export function saveUsersToDisk(users: StoredUser[] = usersCache): void {
  ensureDataDirs();
  atomicWriteJsonFile(getUsersFile(), users);
}

export function getAllUsers(): StoredUser[] {
  return usersCache;
}

export function findUserById(userId: string): StoredUser | undefined {
  return usersCache.find((u) => u.id === userId);
}

export function findUserByEmail(email: string): StoredUser | undefined {
  const targetCanonical = canonicalizeEmail(email);
  return usersCache.find((u) => canonicalizeEmail(u.email) === targetCanonical);
}

export function createUser(params: {
  fullName: string;
  email: string;
  password: string;
  country?: string;
  deviceName?: string;
  ipAddress?: string;
}): StoredUser {
  const user: StoredUser = {
    id: `usr-${crypto.randomUUID()}`,
    fullName: params.fullName.trim().slice(0, 80),
    email: normalizeEmail(params.email),
    passwordHash: hashPassword(params.password),
    passwordUpdatedAt: Date.now(),
    country: params.country?.trim().slice(0, 60) || 'United States',
    phone: '',
    dateOfBirth: '',
    deviceName: params.deviceName?.trim().slice(0, 80) || '',
    ipAddress: params.ipAddress?.trim().slice(0, 45) || '',
    createdAt: Date.now(),
    kycStatus: 'UNVERIFIED',
    kycSubmission: null,
    kycFiles: null,
    account: createDefaultAccountData(),
  };
  usersCache.push(user);
  saveUsersToDisk();
  return user;
}

export async function createUserAsync(params: {
  fullName: string;
  email: string;
  password: string;
  country?: string;
  deviceName?: string;
  ipAddress?: string;
}): Promise<StoredUser> {
  const passwordHash = await hashPasswordAsync(params.password);
  const existing = findUserByEmail(params.email);
  if (existing) {
    throw Object.assign(new Error('An account with this email already exists.'), {
      code: 'EMAIL_EXISTS',
    });
  }
  const user: StoredUser = {
    id: `usr-${crypto.randomUUID()}`,
    fullName: params.fullName.trim().slice(0, 80),
    email: normalizeEmail(params.email),
    passwordHash,
    passwordUpdatedAt: Date.now(),
    country: params.country?.trim().slice(0, 60) || 'United States',
    phone: '',
    dateOfBirth: '',
    deviceName: params.deviceName?.trim().slice(0, 80) || '',
    ipAddress: params.ipAddress?.trim().slice(0, 45) || '',
    createdAt: Date.now(),
    kycStatus: 'UNVERIFIED',
    kycSubmission: null,
    kycFiles: null,
    account: createDefaultAccountData(),
  };
  usersCache.push(user);
  saveUsersToDisk();
  return user;
}

export function removeUserById(userId: string): boolean {
  const idx = usersCache.findIndex((u) => u.id === userId);
  if (idx < 0) return false;
  usersCache.splice(idx, 1);
  saveUsersToDisk();
  return true;
}

export function setUserPassword(user: StoredUser, newPassword: string): StoredUser {
  user.passwordHash = hashPassword(newPassword);
  user.passwordUpdatedAt = Date.now();
  saveUsersToDisk();
  return user;
}

export async function setUserPasswordAsync(user: StoredUser, newPassword: string): Promise<StoredUser> {
  user.passwordHash = await hashPasswordAsync(newPassword);
  user.passwordUpdatedAt = Date.now();
  saveUsersToDisk();
  return user;
}

export function findOrCreateGoogleUser(params: {
  fullName?: string;
  email: string;
  deviceName?: string;
  ipAddress?: string;
}): StoredUser {
  const existing = findUserByEmail(params.email);
  if (existing) {
    let changed = false;
    if (
      params.deviceName &&
      params.deviceName.trim() &&
      existing.deviceName !== params.deviceName.trim().slice(0, 80)
    ) {
      existing.deviceName = params.deviceName.trim().slice(0, 80);
      changed = true;
    }
    if (
      params.ipAddress &&
      params.ipAddress.trim() &&
      existing.ipAddress !== params.ipAddress.trim().slice(0, 45)
    ) {
      existing.ipAddress = params.ipAddress.trim().slice(0, 45);
      changed = true;
    }
    if (changed) saveUsersToDisk();
    return existing;
  }
  const fallbackName = params.email.split('@')[0] || 'Trader';
  const resolvedName = (params.fullName ?? '').trim() || fallbackName;
  return createUser({
    fullName: resolvedName.slice(0, 80),
    email: params.email,
    password: crypto.randomBytes(24).toString('hex'),
    deviceName: params.deviceName,
    ipAddress: params.ipAddress,
  });
}

export function toPublicUserProfile(user: StoredUser): UserProfile {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    country: user.country,
    phone: user.phone,
    dateOfBirth: user.dateOfBirth,
    createdAt: user.createdAt,
    kycStatus: user.kycStatus,
    kycSubmission: user.kycSubmission,
    avatarUrl: user.avatarUrl ?? null,
  };
}

function getExtensionFromMime(mime: string): string {
  switch (mime) {
    case 'image/jpeg':
      return '.jpg';
    case 'image/png':
      return '.png';
    case 'image/webp':
      return '.webp';
    case 'application/pdf':
      return '.pdf';
    default:
      return '.bin';
  }
}

export function saveKycDocumentsForUser(
  user: StoredUser,
  params: {
    documentType: IdDocumentType;
    documentNumber: string;
    issuingCountry: string;
    front: { mime: string; buffer: Buffer };
    back: { mime: string; buffer: Buffer };
  }
): UserProfile {
  ensureDataDirs();
  const kycDir = getKycDir();
  const safeUserFolder = user.id.replace(/[^a-zA-Z0-9_-]/g, '');
  const userKycDir = path.resolve(kycDir, safeUserFolder);
  if (!userKycDir.startsWith(kycDir + path.sep)) {
    throw new Error('Invalid user directory');
  }
  if (!fs.existsSync(userKycDir)) {
    fs.mkdirSync(userKycDir, { recursive: true });
  }

  const frontName = `front-${crypto.randomUUID()}${getExtensionFromMime(params.front.mime)}`;
  const backName = `back-${crypto.randomUUID()}${getExtensionFromMime(params.back.mime)}`;

  const frontPath = path.resolve(userKycDir, frontName);
  const backPath = path.resolve(userKycDir, backName);

  if (
    !frontPath.startsWith(userKycDir + path.sep) ||
    !backPath.startsWith(userKycDir + path.sep)
  ) {
    throw new Error('Invalid file path');
  }

  fs.writeFileSync(frontPath, params.front.buffer);
  fs.writeFileSync(backPath, params.back.buffer);

  user.kycStatus = 'PENDING_REVIEW';
  user.kycFiles = {
    frontFile: frontName,
    backFile: backName,
  };
  user.kycSubmission = {
    documentType: params.documentType,
    maskedDocumentNumber: maskDocumentNumber(params.documentNumber),
    issuingCountry: params.issuingCountry,
    submittedAt: Date.now(),
    hasFrontPhoto: true,
    hasBackPhoto: true,
    hasDocumentFile: false,
    frontMime: params.front.mime,
    backMime: params.back.mime,
  };

  saveUsersToDisk();
  return toPublicUserProfile(user);
}

export function readKycFileForUser(
  user: StoredUser,
  slot: 'front' | 'back' | 'document'
): { buffer: Buffer; mime: string } | null {
  const kycDir = getKycDir();
  const safeUserFolder = user.id.replace(/[^a-zA-Z0-9_-]/g, '');
  const userKycDir = path.resolve(kycDir, safeUserFolder);
  if (!userKycDir.startsWith(kycDir + path.sep)) return null;

  const fileName = user.kycFiles
    ? slot === 'front'
      ? user.kycFiles.frontFile
      : slot === 'back'
        ? user.kycFiles.backFile
        : user.kycFiles.documentFile
    : undefined;

  const mime = user.kycSubmission
    ? slot === 'front'
      ? user.kycSubmission.frontMime
      : slot === 'back'
        ? user.kycSubmission.backMime
        : user.kycSubmission.documentMime
    : undefined;

  if (fileName && mime) {
    const resolved = path.resolve(userKycDir, path.basename(fileName));
    if (resolved.startsWith(userKycDir + path.sep) && fs.existsSync(resolved)) {
      return { buffer: fs.readFileSync(resolved), mime };
    }
  }

  // Fallback: scan user folder if file exists on disk without kycFiles pointer
  if (fs.existsSync(userKycDir)) {
    const prefix = slot === 'front' ? 'front-' : slot === 'back' ? 'back-' : 'doc-';
    const matches = fs
      .readdirSync(userKycDir)
      .filter((name) => name.startsWith(prefix))
      .map((name) => {
        const full = path.resolve(userKycDir, name);
        try {
          return { name, full, mtime: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { name: string; full: string; mtime: number } => Boolean(x))
      .sort((a, b) => b.mtime - a.mtime);
    const hit = matches[0];
    if (hit && hit.full.startsWith(userKycDir + path.sep)) {
      const ext = path.extname(hit.name).toLowerCase();
      const inferredMime =
        mime ||
        (ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.pdf'
              ? 'application/pdf'
              : 'image/jpeg');
      return { buffer: fs.readFileSync(hit.full), mime: inferredMime };
    }
  }
  return null;
}

export function applyKycRegistryToUser(
  user: StoredUser,
  registry: CloudKycLookupResult | null
): boolean {
  if (!registry || registry.kycStatus !== 'VERIFIED') return false;
  let changed = false;

  if (user.kycStatus !== 'VERIFIED') {
    user.kycStatus = 'VERIFIED';
    changed = true;
  }
  if (!user.kycSubmission && registry.documentType && registry.maskedDocumentNumber) {
    user.kycSubmission = {
      documentType: registry.documentType,
      maskedDocumentNumber: registry.maskedDocumentNumber,
      issuingCountry: registry.issuingCountry || user.country || 'United States',
      submittedAt:
        typeof registry.verifiedAt === 'number' && Number.isFinite(registry.verifiedAt)
          ? registry.verifiedAt
          : Date.now(),
      hasFrontPhoto: false,
      hasBackPhoto: false,
      hasDocumentFile: false,
      frontMime: 'image/jpeg',
      backMime: 'image/jpeg',
    };
    changed = true;
  }

  if (changed) {
    saveUsersToDisk();
  }
  return changed;
}

export interface CloudTraderImportItem {
  id: string;
  fullName: string;
  email: string;
  passwordHash: string;
  passwordUpdatedAt?: number;
  country?: string;
  phone?: string;
  dateOfBirth?: string;
  deviceName?: string;
  ipAddress?: string;
  createdAt?: number;
  kycStatus?: KycStatus;
  kycSubmission?: {
    documentType?: unknown;
    maskedDocumentNumber?: string;
    issuingCountry?: string;
    submittedAt?: number;
    hasFrontPhoto?: boolean;
    hasBackPhoto?: boolean;
    hasDocumentFile?: boolean;
    frontMime?: string;
    backMime?: string;
  } | null;
  demoBalance?: number;
  liveBalance?: number;
  activeMode?: AccountMode;
  ledgerUpdatedAt?: number;
  depositedMethodIds?: string[];
  liveTradesCount?: number;
  totalTurnover?: number;
}

export function restoreOrMergeCloudTraders(
  cloudUsers: CloudTraderImportItem[],
  options: { allowMissingPasswordHash?: boolean; preferCloudAuthoritativeBalances?: boolean } = {}
): { added: number; updated: number } {
  let added = 0;
  let updated = 0;
  const round2 = (n: number) => Math.round(n * 100) / 100;

  for (const cu of cloudUsers) {
    if (
      !cu ||
      typeof cu.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{2,64}$/.test(cu.id) ||
      typeof cu.email !== 'string' ||
      !cu.email.includes('@') ||
      typeof cu.fullName !== 'string' ||
      cu.fullName.trim().length < 2
    ) {
      continue;
    }

    const existing = findUserById(cu.id) ?? findUserByEmail(cu.email);
    const hasValidPasswordHash =
      typeof cu.passwordHash === 'string' && cu.passwordHash.length >= 10;
    if (!existing && !options.allowMissingPasswordHash && !hasValidPasswordHash) {
      continue;
    }
    const cloudKycStatus: KycStatus =
      cu.kycStatus === 'VERIFIED' || cu.kycStatus === 'PENDING_REVIEW'
        ? cu.kycStatus
        : 'UNVERIFIED';

    const buildSummary = (): KycSubmissionSummary | null => {
      if (
        cu.kycSubmission &&
        isValidIdDocumentType(cu.kycSubmission.documentType) &&
        typeof cu.kycSubmission.maskedDocumentNumber === 'string' &&
        cu.kycSubmission.maskedDocumentNumber.trim().length > 0
      ) {
        return {
          documentType: cu.kycSubmission.documentType,
          maskedDocumentNumber: cu.kycSubmission.maskedDocumentNumber.trim().slice(0, 30),
          issuingCountry: (cu.kycSubmission.issuingCountry || cu.country || 'United States')
            .trim()
            .slice(0, 60),
          submittedAt:
            typeof cu.kycSubmission.submittedAt === 'number' &&
            Number.isFinite(cu.kycSubmission.submittedAt)
              ? cu.kycSubmission.submittedAt
              : Date.now(),
          hasFrontPhoto: Boolean(cu.kycSubmission.hasFrontPhoto),
          hasBackPhoto: Boolean(cu.kycSubmission.hasBackPhoto),
          hasDocumentFile: Boolean(cu.kycSubmission.hasDocumentFile),
          frontMime:
            typeof cu.kycSubmission.frontMime === 'string' && cu.kycSubmission.frontMime
              ? cu.kycSubmission.frontMime
              : 'image/jpeg',
          backMime:
            typeof cu.kycSubmission.backMime === 'string' && cu.kycSubmission.backMime
              ? cu.kycSubmission.backMime
              : 'image/jpeg',
        };
      }
      return null;
    };

    const cloudLedgerAt =
      typeof cu.ledgerUpdatedAt === 'number' &&
      Number.isFinite(cu.ledgerUpdatedAt) &&
      cu.ledgerUpdatedAt >= 0
        ? cu.ledgerUpdatedAt
        : 0;
    const cloudLiveTradesCount =
      typeof cu.liveTradesCount === 'number' &&
      Number.isFinite(cu.liveTradesCount) &&
      cu.liveTradesCount >= 0
        ? Math.floor(cu.liveTradesCount)
        : 0;
    const cloudTotalTurnover =
      typeof cu.totalTurnover === 'number' &&
      Number.isFinite(cu.totalTurnover) &&
      cu.totalTurnover >= 0
        ? round2(cu.totalTurnover)
        : 0;

    if (!existing) {
      const account = createDefaultAccountData();
      if (typeof cu.demoBalance === 'number' && Number.isFinite(cu.demoBalance) && cu.demoBalance >= 0) {
        account.demo.balance = round2(cu.demoBalance);
      }
      if (typeof cu.liveBalance === 'number' && Number.isFinite(cu.liveBalance) && cu.liveBalance >= 0) {
        account.live.balance = round2(cu.liveBalance);
      }
      if (isValidAccountMode(cu.activeMode)) {
        account.activeMode = cu.activeMode;
      }
      account.ledgerUpdatedAt = cloudLedgerAt > 0 ? cloudLedgerAt : 0;
      if (cloudLiveTradesCount > 0) account.cloudLiveTradesCount = cloudLiveTradesCount;
      if (cloudTotalTurnover > 0) account.cloudTotalTurnover = cloudTotalTurnover;

      usersCache.push({
        id: cu.id,
        fullName: cu.fullName.trim().slice(0, 80),
        email: normalizeEmail(cu.email),
        passwordHash: hasValidPasswordHash ? cu.passwordHash : '',
        country: (cu.country || 'United States').trim().slice(0, 60),
        phone: (cu.phone || '').trim().slice(0, 40),
        dateOfBirth: (cu.dateOfBirth || '').trim().slice(0, 20),
        deviceName: (cu.deviceName || '').trim().slice(0, 80),
        ipAddress: (cu.ipAddress || '').trim().slice(0, 45),
        createdAt:
          typeof cu.createdAt === 'number' && Number.isFinite(cu.createdAt)
            ? cu.createdAt
            : Date.now(),
        kycStatus: cloudKycStatus,
        kycSubmission: buildSummary(),
        kycFiles: null,
        account,
      });
      added += 1;
      continue;
    }

    let userModified = false;
    const cloudPasswordAt =
      typeof cu.passwordUpdatedAt === 'number' && Number.isFinite(cu.passwordUpdatedAt)
        ? cu.passwordUpdatedAt
        : 0;
    const localPasswordAt =
      typeof existing.passwordUpdatedAt === 'number' && Number.isFinite(existing.passwordUpdatedAt)
        ? existing.passwordUpdatedAt
        : 0;
    if (
      hasValidPasswordHash &&
      (!existing.passwordHash ||
        existing.passwordHash.length < 10 ||
        (cloudPasswordAt > localPasswordAt && cu.passwordHash !== existing.passwordHash))
    ) {
      existing.passwordHash = cu.passwordHash;
      if (cloudPasswordAt > 0) {
        existing.passwordUpdatedAt = cloudPasswordAt;
      }
      userModified = true;
    }
    if (cloudKycStatus === 'VERIFIED' && existing.kycStatus !== 'VERIFIED') {
      existing.kycStatus = 'VERIFIED';
      userModified = true;
    } else if (cloudKycStatus === 'PENDING_REVIEW' && existing.kycStatus === 'UNVERIFIED') {
      existing.kycStatus = 'PENDING_REVIEW';
      userModified = true;
    }
    if (!existing.kycSubmission) {
      const summary = buildSummary();
      if (summary) {
        existing.kycSubmission = summary;
        userModified = true;
      }
    }
    if (!existing.phone && typeof cu.phone === 'string' && cu.phone.trim()) {
      existing.phone = cu.phone.trim().slice(0, 40);
      userModified = true;
    }
    if (!existing.dateOfBirth && typeof cu.dateOfBirth === 'string' && cu.dateOfBirth.trim()) {
      existing.dateOfBirth = cu.dateOfBirth.trim().slice(0, 20);
      userModified = true;
    }
    if (!existing.deviceName && typeof cu.deviceName === 'string' && cu.deviceName.trim()) {
      existing.deviceName = cu.deviceName.trim().slice(0, 80);
      userModified = true;
    }
    if (!existing.ipAddress && typeof cu.ipAddress === 'string' && cu.ipAddress.trim()) {
      existing.ipAddress = cu.ipAddress.trim().slice(0, 45);
      userModified = true;
    }

    const localLedgerAt = existing.account.ledgerUpdatedAt ?? 0;
    const localHasLiveDebit = hasRealLiveDebitOrTradeActivity(existing.account);
    const localZeroUntouchedLive = existing.account.live.balance === 0 && !localHasLiveDebit;
    const localLiveTradesCount = Math.max(
      existing.account.live.activeTrades.length + existing.account.live.closedTrades.length,
      existing.account.cloudLiveTradesCount ?? 0
    );
    const cloudLiveValid =
      typeof cu.liveBalance === 'number' && Number.isFinite(cu.liveBalance) && cu.liveBalance >= 0
        ? round2(cu.liveBalance)
        : null;
    const cloudDemoValid =
      typeof cu.demoBalance === 'number' && Number.isFinite(cu.demoBalance) && cu.demoBalance >= 0
        ? round2(cu.demoBalance)
        : null;

    if (cloudLiveTradesCount > (existing.account.cloudLiveTradesCount ?? 0)) {
      existing.account.cloudLiveTradesCount = cloudLiveTradesCount;
      userModified = true;
    }
    if (cloudTotalTurnover > (existing.account.cloudTotalTurnover ?? 0)) {
      existing.account.cloudTotalTurnover = cloudTotalTurnover;
      userModified = true;
    }

    const cloudHasStrictlyMoreTrades = cloudLiveTradesCount > localLiveTradesCount;
    const cloudIsAuthoritativelyNewer =
      Boolean(options.preferCloudAuthoritativeBalances) ||
      cloudHasStrictlyMoreTrades ||
      (cloudLedgerAt > localLedgerAt &&
        (typeof cu.liveTradesCount !== 'number' || cloudLiveTradesCount >= localLiveTradesCount));

    if (cloudIsAuthoritativelyNewer) {
      const wouldDropNonZeroToZero =
        existing.account.live.balance > 0 &&
        cloudLiveValid === 0 &&
        !localHasLiveDebit &&
        !cloudHasStrictlyMoreTrades;
      if (
        cloudLiveValid !== null &&
        existing.account.live.balance !== cloudLiveValid &&
        !wouldDropNonZeroToZero
      ) {
        existing.account.live.balance = cloudLiveValid;
        userModified = true;
      }
      if (cloudDemoValid !== null && existing.account.demo.balance !== cloudDemoValid) {
        existing.account.demo.balance = cloudDemoValid;
        userModified = true;
      }
      if (isValidAccountMode(cu.activeMode) && existing.account.activeMode !== cu.activeMode) {
        existing.account.activeMode = cu.activeMode;
        userModified = true;
      }
      const nextTs = Math.max(localLedgerAt, cloudLedgerAt);
      if ((existing.account.ledgerUpdatedAt ?? 0) !== nextTs && !wouldDropNonZeroToZero) {
        existing.account.ledgerUpdatedAt = nextTs;
        userModified = true;
      }
    } else if (localZeroUntouchedLive && cloudLiveValid !== null && cloudLiveValid > 0) {
      existing.account.live.balance = cloudLiveValid;
      if (
        cloudDemoValid !== null &&
        existing.account.demo.closedTrades.length === 0 &&
        existing.account.demo.activeTrades.length === 0
      ) {
        existing.account.demo.balance = cloudDemoValid;
      }
      if (isValidAccountMode(cu.activeMode) && existing.account.activeMode !== cu.activeMode) {
        existing.account.activeMode = cu.activeMode;
      }
      existing.account.ledgerUpdatedAt = Math.max(localLedgerAt, cloudLedgerAt);
      userModified = true;
    }

    if (userModified) {
      updated += 1;
    }
  }

  if (added > 0 || updated > 0) {
    saveUsersToDisk();
  }
  return { added, updated };
}

export function mergeCloudUserAccountIntoLocal(
  user: StoredUser,
  cloudAccount: {
    demoBalance: number;
    liveBalance: number;
    activeMode: AccountMode;
    ledgerUpdatedAt: number;
    pendingLiveTradesJson?: string;
    pendingDemoTradesJson?: string;
    liveTradesCount?: number;
    totalTurnover?: number;
  },
  options: { save?: boolean } = { save: true }
): boolean {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const localUpdatedAt = user.account.ledgerUpdatedAt ?? 0;
  const cloudUpdatedAt =
    typeof cloudAccount.ledgerUpdatedAt === 'number' &&
    Number.isFinite(cloudAccount.ledgerUpdatedAt) &&
    cloudAccount.ledgerUpdatedAt >= 0
      ? cloudAccount.ledgerUpdatedAt
      : 0;
  const cloudLive =
    typeof cloudAccount.liveBalance === 'number' &&
    Number.isFinite(cloudAccount.liveBalance) &&
    cloudAccount.liveBalance >= 0
      ? round2(cloudAccount.liveBalance)
      : 0;
  const cloudDemo =
    typeof cloudAccount.demoBalance === 'number' &&
    Number.isFinite(cloudAccount.demoBalance) &&
    cloudAccount.demoBalance >= 0
      ? round2(cloudAccount.demoBalance)
      : 10000;

  const localLiveTradesCount = Math.max(
    user.account.live.activeTrades.length + user.account.live.closedTrades.length,
    user.account.cloudLiveTradesCount ?? 0
  );
  const cloudLiveTradesCount =
    typeof cloudAccount.liveTradesCount === 'number' &&
    Number.isFinite(cloudAccount.liveTradesCount) &&
    cloudAccount.liveTradesCount >= 0
      ? Math.floor(cloudAccount.liveTradesCount)
      : 0;
  const cloudTurnover =
    typeof cloudAccount.totalTurnover === 'number' &&
    Number.isFinite(cloudAccount.totalTurnover) &&
    cloudAccount.totalTurnover >= 0
      ? round2(cloudAccount.totalTurnover)
      : 0;

  const localHasLiveDebit = hasRealLiveDebitOrTradeActivity(user.account);
  const localZeroUntouched = user.account.live.balance === 0 && !localHasLiveDebit;
  let changed = false;

  if (cloudLiveTradesCount > (user.account.cloudLiveTradesCount ?? 0)) {
    user.account.cloudLiveTradesCount = cloudLiveTradesCount;
    changed = true;
  }
  if (cloudTurnover > (user.account.cloudTotalTurnover ?? 0)) {
    user.account.cloudTotalTurnover = cloudTurnover;
    changed = true;
  }

  const cloudHasStrictlyMoreTrades = cloudLiveTradesCount > localLiveTradesCount;
  const cloudIsAuthoritativelyNewer =
    cloudHasStrictlyMoreTrades ||
    (cloudUpdatedAt > localUpdatedAt &&
      (typeof cloudAccount.liveTradesCount !== 'number' || cloudLiveTradesCount >= localLiveTradesCount));

  // Never allow a $0 cloud userAccount record to overwrite an existing non-zero live balance
  // unless local already had real live debit/trade activity and the cloud timestamp/trade-count is newer.
  if (localZeroUntouched && cloudLive > 0) {
    user.account.live.balance = cloudLive;
    changed = true;
  } else if (
    cloudIsAuthoritativelyNewer &&
    user.account.live.balance !== cloudLive &&
    (cloudLive > 0 || localHasLiveDebit || cloudHasStrictlyMoreTrades)
  ) {
    user.account.live.balance = cloudLive;
    changed = true;
  }

  const mergePendingTrades = (
    ledger: WalletLedger,
    rawPendingJson: unknown,
    allowAdoptWhenLocalEmpty: boolean
  ) => {
    if (typeof rawPendingJson !== 'string') return;
    if (!cloudIsAuthoritativelyNewer && !allowAdoptWhenLocalEmpty) return;
    const closedIds = new Set(ledger.closedTrades.map((t) => t.id));
    const decoded = decodePendingTradesJson(rawPendingJson)
      .filter((t) => !closedIds.has(t.id))
      .map((t) => ({ ...t, stakeDeducted: true as const }));
    const curIds = ledger.activeTrades.map((t) => t.id).join('|');
    const nextIds = decoded.map((t) => t.id).join('|');
    if (curIds !== nextIds) {
      ledger.activeTrades = decoded;
      changed = true;
    }
  };

  mergePendingTrades(
    user.account.live,
    cloudAccount.pendingLiveTradesJson,
    localUpdatedAt === 0 && user.account.live.activeTrades.length === 0
  );
  mergePendingTrades(
    user.account.demo,
    cloudAccount.pendingDemoTradesJson,
    localUpdatedAt === 0 && user.account.demo.activeTrades.length === 0
  );

  if (cloudIsAuthoritativelyNewer) {
    if (user.account.demo.balance !== cloudDemo) {
      user.account.demo.balance = cloudDemo;
      changed = true;
    }
    if (isValidAccountMode(cloudAccount.activeMode) && user.account.activeMode !== cloudAccount.activeMode) {
      user.account.activeMode = cloudAccount.activeMode;
      changed = true;
    }
    const nextTs = Math.max(localUpdatedAt, cloudUpdatedAt);
    if ((user.account.ledgerUpdatedAt ?? 0) !== nextTs) {
      user.account.ledgerUpdatedAt = nextTs;
      changed = true;
    }
  }

  if (changed && options.save !== false) {
    saveUsersToDisk();
  }
  return changed;
}

export function mergeCloudUserSubcollectionsIntoLocal(
  user: StoredUser,
  subcollections: {
    transactions: readonly WalletTransaction[];
    demoClosedTrades: readonly ClosedTrade[];
    liveClosedTrades: readonly ClosedTrade[];
  },
  options: { save?: boolean } = { save: true }
): boolean {
  let changed = false;

  const mergedDemoClosed = mergeClosedTradesById(
    user.account.demo.closedTrades,
    subcollections.demoClosedTrades,
    400
  );
  if (
    mergedDemoClosed.length !== user.account.demo.closedTrades.length ||
    mergedDemoClosed.some((t, idx) => t.id !== user.account.demo.closedTrades[idx]?.id)
  ) {
    user.account.demo.closedTrades = mergedDemoClosed;
    changed = true;
  }

  const mergedLiveClosed = mergeClosedTradesById(
    user.account.live.closedTrades,
    subcollections.liveClosedTrades,
    400
  );
  if (
    mergedLiveClosed.length !== user.account.live.closedTrades.length ||
    mergedLiveClosed.some((t, idx) => t.id !== user.account.live.closedTrades[idx]?.id)
  ) {
    user.account.live.closedTrades = mergedLiveClosed;
    changed = true;
  }

  if (subcollections.transactions && subcollections.transactions.length > 0) {
    const mergedTransactions = mergeWalletTransactionsById(
      user.account.live.transactions,
      subcollections.transactions,
      250,
      120
    );
    const prevSig = user.account.live.transactions
      .map((tx) => `${tx.id}:${tx.status}:${tx.note}`)
      .join('|');
    const nextSig = mergedTransactions
      .map((tx) => `${tx.id}:${tx.status}:${tx.note}`)
      .join('|');
    if (prevSig !== nextSig) {
      user.account.live.transactions = mergedTransactions;
      changed = true;
    }
  }

  if (changed && options.save !== false) {
    saveUsersToDisk();
  }
  return changed;
}

export interface QuotexUserImportItem {
  uid: string;
  email?: string;
  displayName?: string;
  country?: string;
  balance: number;
  wins: number;
  losses: number;
  totalTurnover: number;
  totalProfit: number;
  updatedAtMs?: number;
}

export function mergeQuotexUsersIntoLocal(
  quotexUsers: readonly QuotexUserImportItem[],
  firebaseUidByEmail?: ReadonlyMap<string, string>,
  options: { save?: boolean } = { save: true }
): { updated: number } {
  if (!Array.isArray(quotexUsers) || quotexUsers.length === 0) {
    return { updated: 0 };
  }
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const emailByUid = new Map<string, string>();
  if (firebaseUidByEmail) {
    for (const [em, uid] of firebaseUidByEmail.entries()) {
      emailByUid.set(uid, em);
    }
  }

  let updated = 0;
  for (const q of quotexUsers) {
    if (!q || typeof q.uid !== 'string' || !q.uid.trim()) continue;
    const rawEmail =
      typeof q.email === 'string' && q.email.includes('@')
        ? q.email
        : emailByUid.get(q.uid);
    if (!rawEmail) continue;

    const matched = findUserByEmail(rawEmail);
    if (!matched) continue;

    const qBalance =
      typeof q.balance === 'number' && Number.isFinite(q.balance) && q.balance >= 0
        ? round2(q.balance)
        : null;
    if (qBalance === null) continue;

    const qWins = typeof q.wins === 'number' && Number.isFinite(q.wins) ? Math.max(0, Math.floor(q.wins)) : 0;
    const qLosses = typeof q.losses === 'number' && Number.isFinite(q.losses) ? Math.max(0, Math.floor(q.losses)) : 0;
    const qTradesCount = qWins + qLosses;
    const qTurnover =
      typeof q.totalTurnover === 'number' && Number.isFinite(q.totalTurnover)
        ? round2(Math.max(0, q.totalTurnover))
        : 0;
    const qUpdatedAt =
      typeof q.updatedAtMs === 'number' && Number.isFinite(q.updatedAtMs) && q.updatedAtMs >= 0
        ? q.updatedAtMs
        : 0;

    const qHasTrades = qTradesCount > 0 || qTurnover > 0;
    const qHasActivity = qHasTrades || qBalance > 0;
    if (!qHasActivity) continue;

    const localLedgerAt = matched.account.ledgerUpdatedAt ?? 0;
    const localHasDebit = hasRealLiveDebitOrTradeActivity(matched.account);
    const localZeroUntouched = matched.account.live.balance === 0 && !localHasDebit;
    const localLiveCount = Math.max(
      matched.account.live.activeTrades.length + matched.account.live.closedTrades.length,
      matched.account.cloudLiveTradesCount ?? 0
    );
    const availableBalance = computeAvailableLiveBalance(
      qBalance,
      matched.account.live.activeTrades
    );

    let rowChanged = false;
    if (qTradesCount > (matched.account.cloudLiveTradesCount ?? 0)) {
      matched.account.cloudLiveTradesCount = qTradesCount;
      rowChanged = true;
    }
    if (qTurnover > (matched.account.cloudTotalTurnover ?? 0)) {
      matched.account.cloudTotalTurnover = qTurnover;
      rowChanged = true;
    }

    const qHasStrictlyMoreTrades = qTradesCount > localLiveCount;
    const qIsAuthoritativelyNewer =
      qHasStrictlyMoreTrades ||
      (qUpdatedAt > localLedgerAt && qTradesCount >= localLiveCount);

    if (localZeroUntouched && availableBalance > 0) {
      matched.account.live.balance = availableBalance;
      matched.account.ledgerUpdatedAt = Math.max(localLedgerAt, qUpdatedAt);
      rowChanged = true;
    } else if (
      qIsAuthoritativelyNewer &&
      (availableBalance > 0 || qHasTrades || localHasDebit) &&
      matched.account.live.balance !== availableBalance
    ) {
      matched.account.live.balance = availableBalance;
      matched.account.ledgerUpdatedAt = Math.max(localLedgerAt, qUpdatedAt);
      rowChanged = true;
    }
    if (rowChanged) {
      updated += 1;
    }
  }

  if (updated > 0 && options.save !== false) {
    saveUsersToDisk();
  }
  return { updated };
}

