import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  ensureFirebaseAnonymousAuth,
  googleProvider,
  handleFirestoreError,
  isFirestoreQuotaPaused,
  OperationType,
} from '../firebase';
import { syncAuthoritativeBalanceToQuotexUser } from './quotexFirestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  FirebasePopupAuthError,
  parseFirebaseGoogleAuthError,
} from '../shared/firebaseAuthHelpers';
import {
  AUTHORIZED_ADMIN_EMAILS,
  BOOTSTRAPPED_ADMIN_EMAIL,
  cloudAdminAffiliateAttributionDocToItem,
  cloudAdminAffiliateDocToItem,
  cloudAdminAffiliatePayoutDocToItem,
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
  getUtcDayKey,
  isSamePaymentMethodCatalogData,
  sanitizeAdminAffiliateAttributionForCloud,
  sanitizeAdminAffiliateForCloud,
  sanitizeAdminAffiliatePayoutForCloud,
  sanitizeAdminUserBackupForCloud,
  sanitizeAffiliateProgramConfigForCloud,
  sanitizeBonusCodeForCloud,
  sanitizeKycRegistryForCloud,
  sanitizeLeaderboardDailyForCloud,
  sanitizeNotificationForCloud,
  sanitizePaymentMethodForCloud,
  sanitizePlatformSettingsForCloud,
  sanitizeUserAccountForCloud,
  sanitizeUserClosedTradeForCloud,
  sanitizeUserDepositForCloud,
  sanitizeUserTransactionForCloud,
  sanitizeUserWithdrawalForCloud,
  sanitizeWalletRequestBackupForCloud,
  type AdminUserBackupInput,
  type AdminWalletRequestBackupInput,
  type CloudAdminAffiliateAttributionBackupPayload,
  type CloudAdminAffiliateBackupPayload,
  type CloudAdminAffiliatePayoutBackupPayload,
  type CloudAdminUserBackupPayload,
  type CloudBonusCodePayload,
  type CloudRestoredLeaderboardDailyEntry,
  type CloudRestoredUserAccount,
  type CloudRestoredWalletRequest,
  type CloudWalletRequestBackupPayload,
  type UserAccountCloudInput,
} from '../shared/firestorePayload';
import {
  canonicalizeEmail,
  isOwnerAdminEmail,
  type IdDocumentType,
  type KycStatus,
} from '../shared/auth';
import { getLeaderboardWindowBounds } from '../shared/leaderboard';
import type {
  AccountMode,
  AdminBroadcastNotification,
  AssetPayoutMap,
  BonusPromoCode,
  ClosedTrade,
  CryptoDepositRequest,
  CryptoWithdrawalRequest,
  OtcControlMap,
  PaymentMethodConfig,
  WalletTransaction,
} from '../shared/trading';
import type {
  AffiliatePartner,
  AffiliatePayoutRequest,
  AffiliateProgramSettings,
  AffiliateReferralAttribution,
} from '../shared/affiliate';

export interface CloudRestoredUser {
  id: string;
  fullName: string;
  email: string;
  passwordHash: string;
  country: string;
  phone: string;
  dateOfBirth: string;
  createdAt: number;
  kycStatus: KycStatus;
  kycSubmission: {
    documentType: IdDocumentType;
    maskedDocumentNumber: string;
    issuingCountry: string;
    submittedAt: number;
    hasFrontPhoto: boolean;
    hasBackPhoto: boolean;
    frontMime: string;
    backMime: string;
  } | null;
  demoBalance: number;
  liveBalance: number;
  activeMode: 'DEMO' | 'LIVE';
  ledgerUpdatedAt?: number;
  depositedMethodIds?: string[];
}

export async function sha256CanonicalEmailBrowser(email: string): Promise<string> {
  const canonical = canonicalizeEmail(email);
  const bytes = new TextEncoder().encode(canonical);
  const digest = await window.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function verifyAdminCloudRole(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  const email = user.email?.toLowerCase();
  if (
    isOwnerAdminEmail(user.email) ||
    (email && AUTHORIZED_ADMIN_EMAILS.some((allowed) => canonicalizeEmail(allowed) === canonicalizeEmail(email)))
  ) {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export function subscribeFirebaseAdminAuth(
  cb: (state: { user: User | null; isAdmin: boolean }) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (!user || user.isAnonymous || !user.emailVerified) {
      cb({ user: null, isAdmin: false });
      return;
    }
    void verifyAdminCloudRole(user).then((isAdmin) => {
      cb({ user, isAdmin });
    });
  });
}

export async function signInAdminWithGoogle(): Promise<User> {
  let cred;
  try {
    cred = await signInWithPopup(auth, googleProvider);
  } catch (err) {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    const parsed = parseFirebaseGoogleAuthError(err, host, firebaseConfig.projectId);
    throw new FirebasePopupAuthError(parsed);
  }
  const allowed = await verifyAdminCloudRole(cred.user);
  if (!allowed) {
    const signedEmail = cred.user.email ?? 'this Google account';
    await signOut(auth).catch(() => undefined);
    void ensureFirebaseAnonymousAuth();
    throw new Error(
      `${signedEmail} is not authorized as the owner admin (${BOOTSTRAPPED_ADMIN_EMAIL}). Please sign in with the owner Gmail account.`
    );
  }
  return cred.user;
}

export async function signOutAdminFirebase(): Promise<void> {
  await signOut(auth);
  void ensureFirebaseAnonymousAuth();
}

export async function loadPaymentMethodsFromCloud(): Promise<
  Array<PaymentMethodConfig & { sortOrder?: number }>
> {
  const path = 'paymentMethods';
  try {
    const q = query(
      collection(db, path),
      where('isPublicCatalog', '==', true),
      limit(100)
    );
    const snap = await getDocs(q);
    const results: Array<PaymentMethodConfig & { sortOrder?: number }> = [];
    for (const d of snap.docs) {
      const converted = cloudMethodDocToConfig(d.data() as Record<string, unknown>);
      if (converted) results.push(converted);
    }
    results.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
    return results;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribePaymentMethodsFromCloud(
  onMethods: (methods: Array<PaymentMethodConfig & { sortOrder?: number }>) => void
): Unsubscribe {
  const q = query(
    collection(db, 'paymentMethods'),
    where('isPublicCatalog', '==', true),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const results: Array<PaymentMethodConfig & { sortOrder?: number }> = [];
      for (const d of snap.docs) {
        const converted = cloudMethodDocToConfig(d.data() as Record<string, unknown>);
        if (converted) results.push(converted);
      }
      results.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
      if (results.length > 0) {
        onMethods(results);
      }
    },
    () => {
      // Non-fatal: transient listener disconnect falls back cleanly
    }
  );
}

export async function loadPlatformSettingsFromCloud(): Promise<{
  payouts?: AssetPayoutMap;
  otcControls?: OtcControlMap;
  settingsUpdatedAt?: number;
} | null> {
  const path = 'platformConfig/settings';
  try {
    const snap = await getDoc(doc(db, 'platformConfig', 'settings'));
    if (!snap.exists()) return null;
    const data = snap.data() as {
      payouts?: AssetPayoutMap;
      otcControls?: OtcControlMap;
      settingsUpdatedAt?: number;
    };
    return {
      payouts: data.payouts,
      otcControls: data.otcControls,
      settingsUpdatedAt:
        typeof data.settingsUpdatedAt === 'number' && Number.isFinite(data.settingsUpdatedAt)
          ? data.settingsUpdatedAt
          : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribePlatformSettingsFromCloud(
  onData: (data: {
    payouts?: AssetPayoutMap;
    otcControls?: OtcControlMap;
    settingsUpdatedAt?: number;
  }) => void
): () => void {
  const ref = doc(db, 'platformConfig', 'settings');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() as {
        payouts?: AssetPayoutMap;
        otcControls?: OtcControlMap;
        settingsUpdatedAt?: number;
      };
      onData({
        payouts: data.payouts,
        otcControls: data.otcControls,
        settingsUpdatedAt:
          typeof data.settingsUpdatedAt === 'number' && Number.isFinite(data.settingsUpdatedAt)
            ? data.settingsUpdatedAt
            : undefined,
      });
    },
    () => {
      // Ignore transient listener errors; REST polling remains active as fallback
    }
  );
}

export async function savePaymentMethodToCloud(
  method: PaymentMethodConfig,
  sortOrder = 0
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const payload = sanitizePaymentMethodForCloud(method, uid, sortOrder);
  if (!payload) return;

  const docPath = `paymentMethods/${payload.id}`;
  const docRef = doc(db, 'paymentMethods', payload.id);
  try {
    const existing = await getDoc(docRef);
    if (!existing.exists()) {
      await setDoc(docRef, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { id: _id, ...updatable } = payload;
      await updateDoc(docRef, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function syncAllPaymentMethodsToCloud(
  methods: PaymentMethodConfig[]
): Promise<{ uploadedCount: number }> {
  const uid = auth.currentUser?.uid;
  if (!uid || methods.length === 0) return { uploadedCount: 0 };

  const collectionPath = 'paymentMethods';
  let existingMap = new Map<string, PaymentMethodConfig>();
  try {
    const existingSnap = await getDocs(
      query(collection(db, collectionPath), where('isPublicCatalog', '==', true), limit(100))
    );
    for (const d of existingSnap.docs) {
      const converted = cloudMethodDocToConfig(d.data() as Record<string, unknown>);
      if (converted) existingMap.set(converted.id, converted);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
  }

  const batch = writeBatch(db);
  let writeCount = 0;

  methods.forEach((method, idx) => {
    const payload = sanitizePaymentMethodForCloud(method, uid, idx);
    if (!payload) return;
    const prev = existingMap.get(method.id);
    if (prev && isSamePaymentMethodCatalogData(prev, method)) {
      return;
    }
    const ref = doc(db, collectionPath, payload.id);
    if (!prev) {
      batch.set(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { id: _id, ...updatable } = payload;
      batch.update(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
    writeCount += 1;
  });

  if (writeCount === 0) return { uploadedCount: 0 };

  try {
    await batch.commit();
    return { uploadedCount: writeCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, collectionPath);
  }
}

export async function deletePaymentMethodFromCloud(methodId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const docPath = `paymentMethods/${methodId}`;
  try {
    await deleteDoc(doc(db, 'paymentMethods', methodId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function savePlatformSettingsToCloud(
  payouts: AssetPayoutMap,
  otcControls: OtcControlMap,
  settingsUpdatedAt?: number
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const payload = sanitizePlatformSettingsForCloud({
    payouts,
    otcControls,
    settingsUpdatedAt,
    uid,
  });
  if (!payload) return;

  const docPath = 'platformConfig/settings';
  const ref = doc(db, 'platformConfig', 'settings');
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = existing.data() as { settingsUpdatedAt?: unknown } | undefined;
      const existingUpdatedAt =
        typeof existingData?.settingsUpdatedAt === 'number' &&
        Number.isFinite(existingData.settingsUpdatedAt)
          ? existingData.settingsUpdatedAt
          : 0;
      const incomingUpdatedAt = payload.settingsUpdatedAt ?? 0;
      if (existingUpdatedAt > 0 && incomingUpdatedAt > 0 && existingUpdatedAt > incomingUpdatedAt) {
        return;
      }
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function saveKycRegistryToCloud(params: {
  email: string;
  kycStatus: 'VERIFIED' | 'UNVERIFIED';
  documentType?: IdDocumentType;
  maskedDocumentNumber?: string;
  issuingCountry?: string;
  verifiedAt?: number;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const emailHash = await sha256CanonicalEmailBrowser(params.email);
  const payload = sanitizeKycRegistryForCloud({
    emailHash,
    kycStatus: params.kycStatus,
    documentType: params.documentType,
    maskedDocumentNumber: params.maskedDocumentNumber,
    issuingCountry: params.issuingCountry,
    verifiedAt: params.verifiedAt,
    uid,
  });
  if (!payload) return;

  const docPath = `kycRegistry/${emailHash}`;
  const ref = doc(db, 'kycRegistry', emailHash);
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { emailHash: _hash, ...updatable } = payload;
      await updateDoc(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function syncAdminUsersToCloud(
  traders: AdminUserBackupInput[]
): Promise<{ syncedCount: number }> {
  const uid = auth.currentUser?.uid;
  if (!uid || traders.length === 0) return { syncedCount: 0 };

  const existingById = new Map<string, Partial<CloudAdminUserBackupPayload>>();
  const existingByEmail = new Map<string, Partial<CloudAdminUserBackupPayload>>();
  const adminUsersPath = 'adminUsers';
  try {
    const snap = await getDocs(
      query(collection(db, adminUsersPath), where('isAdminBackup', '==', true), limit(250))
    );
    for (const d of snap.docs) {
      const data = d.data() as Partial<CloudAdminUserBackupPayload>;
      existingById.set(d.id, data);
      if (typeof data.email === 'string' && data.email.includes('@')) {
        const key = canonicalizeEmail(data.email);
        const prev = existingByEmail.get(key);
        if (!prev || (data.liveBalance ?? 0) > (prev.liveBalance ?? 0)) {
          existingByEmail.set(key, data);
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, adminUsersPath);
  }

  let syncedCount = 0;
  const batch = writeBatch(db);
  for (const trader of traders.slice(0, 250)) {
    const basePayload = sanitizeAdminUserBackupForCloud(trader, uid);
    if (!basePayload) continue;
    const prevById = existingById.get(basePayload.id);
    const prevByEmail = existingByEmail.get(canonicalizeEmail(basePayload.email));
    const prev = prevById ?? prevByEmail;
    const targetDocId = prevById ? basePayload.id : prevByEmail?.id ?? basePayload.id;

    let payload = basePayload;
    // Never overwrite a non-zero live balance in Cloud Firestore with $0 unless the trader actually had live debits/trades
    if (
      prev &&
      typeof prev.liveBalance === 'number' &&
      prev.liveBalance > 0 &&
      payload.liveBalance === 0 &&
      trader.hasLiveDebitActivity !== true
    ) {
      payload = {
        ...payload,
        liveBalance: prev.liveBalance,
        ledgerUpdatedAt: Math.max(payload.ledgerUpdatedAt ?? 0, prev.ledgerUpdatedAt ?? 0),
      };
    }

    if (
      prev &&
      prev.kycStatus === payload.kycStatus &&
      prev.fullName === payload.fullName &&
      prev.demoBalance === payload.demoBalance &&
      prev.liveBalance === payload.liveBalance &&
      prev.activeMode === payload.activeMode &&
      prev.country === payload.country &&
      (prev.ledgerUpdatedAt ?? 0) === (payload.ledgerUpdatedAt ?? 0) &&
      JSON.stringify(prev.depositedMethodIds ?? []) ===
        JSON.stringify(payload.depositedMethodIds ?? [])
    ) {
      continue;
    }

    const ref = doc(db, adminUsersPath, targetDocId);
    if (!prev) {
      batch.set(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { id: _id, email: _email, ...updatable } = payload;
      batch.update(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
    syncedCount += 1;

    if (payload.kycStatus === 'VERIFIED') {
      await saveKycRegistryToCloud({
        email: payload.email,
        kycStatus: 'VERIFIED',
        documentType: payload.documentType,
        maskedDocumentNumber: payload.maskedDocumentNumber,
        issuingCountry: payload.issuingCountry,
      });
    }
  }

  if (syncedCount > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, adminUsersPath);
    }
  }

  return { syncedCount };
}

export async function loadAdminUsersFromCloud(): Promise<CloudRestoredUser[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const path = 'adminUsers';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('isAdminBackup', '==', true), limit(250))
    );
    const out: CloudRestoredUser[] = [];
    for (const d of snap.docs) {
      const data = d.data() as Partial<CloudAdminUserBackupPayload>;
      if (!data.id || !data.email || !data.passwordHash || !data.fullName) continue;
      const kycStatus: KycStatus =
        data.kycStatus === 'VERIFIED' || data.kycStatus === 'PENDING_REVIEW'
          ? data.kycStatus
          : 'UNVERIFIED';
      const hasKycSub = Boolean(data.documentType && data.maskedDocumentNumber);
      out.push({
        id: data.id,
        fullName: data.fullName,
        email: data.email,
        passwordHash: data.passwordHash,
        country: data.country || 'United States',
        phone: data.phone ?? '',
        dateOfBirth: data.dateOfBirth ?? '',
        createdAt: typeof data.accountCreatedAt === 'number' ? data.accountCreatedAt : Date.now(),
        kycStatus,
        kycSubmission: hasKycSub
          ? {
              documentType: data.documentType!,
              maskedDocumentNumber: data.maskedDocumentNumber!,
              issuingCountry: data.issuingCountry || data.country || 'United States',
              submittedAt: typeof data.submittedAt === 'number' ? data.submittedAt : Date.now(),
              hasFrontPhoto: false,
              hasBackPhoto: false,
              frontMime: 'image/jpeg',
              backMime: 'image/jpeg',
            }
          : null,
        demoBalance: typeof data.demoBalance === 'number' ? data.demoBalance : 10000,
        liveBalance: typeof data.liveBalance === 'number' ? data.liveBalance : 0,
        activeMode: data.activeMode === 'LIVE' ? 'LIVE' : 'DEMO',
        ledgerUpdatedAt:
          typeof data.ledgerUpdatedAt === 'number' && Number.isFinite(data.ledgerUpdatedAt)
            ? data.ledgerUpdatedAt
            : undefined,
        depositedMethodIds: Array.isArray(data.depositedMethodIds)
          ? data.depositedMethodIds.filter((m): m is string => typeof m === 'string')
          : undefined,
      });
    }
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function parseCloudAdminUserBackupDoc(
  data: Partial<CloudAdminUserBackupPayload>
): CloudRestoredUser | null {
  if (!data.id || !data.email || !data.passwordHash || !data.fullName) return null;
  const kycStatus: KycStatus =
    data.kycStatus === 'VERIFIED' || data.kycStatus === 'PENDING_REVIEW'
      ? data.kycStatus
      : 'UNVERIFIED';
  const hasKycSub = Boolean(data.documentType && data.maskedDocumentNumber);
  return {
    id: data.id,
    fullName: data.fullName,
    email: data.email,
    passwordHash: data.passwordHash,
    country: data.country || 'United States',
    phone: data.phone ?? '',
    dateOfBirth: data.dateOfBirth ?? '',
    createdAt: typeof data.accountCreatedAt === 'number' ? data.accountCreatedAt : Date.now(),
    kycStatus,
    kycSubmission: hasKycSub
      ? {
          documentType: data.documentType!,
          maskedDocumentNumber: data.maskedDocumentNumber!,
          issuingCountry: data.issuingCountry || data.country || 'United States',
          submittedAt: typeof data.submittedAt === 'number' ? data.submittedAt : Date.now(),
          hasFrontPhoto: false,
          hasBackPhoto: false,
          frontMime: 'image/jpeg',
          backMime: 'image/jpeg',
        }
      : null,
    demoBalance: typeof data.demoBalance === 'number' ? data.demoBalance : 10000,
    liveBalance: typeof data.liveBalance === 'number' ? data.liveBalance : 0,
    activeMode: data.activeMode === 'LIVE' ? 'LIVE' : 'DEMO',
    ledgerUpdatedAt:
      typeof data.ledgerUpdatedAt === 'number' && Number.isFinite(data.ledgerUpdatedAt)
        ? data.ledgerUpdatedAt
        : undefined,
    depositedMethodIds: Array.isArray(data.depositedMethodIds)
      ? data.depositedMethodIds.filter((m): m is string => typeof m === 'string')
      : undefined,
  };
}

export function subscribeAdminUsersFromCloud(
  onUsers: (users: CloudRestoredUser[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'adminUsers'),
    where('isAdminBackup', '==', true),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const out: CloudRestoredUser[] = [];
      for (const d of snap.docs) {
        const item = parseCloudAdminUserBackupDoc(
          d.data() as Partial<CloudAdminUserBackupPayload>
        );
        if (item) out.push(item);
      }
      onUsers(out);
    },
    () => {
      // Non-fatal: only active when Cloud Admin session is authenticated
    }
  );
}

export async function syncWalletRequestsToCloud(
  requests: AdminWalletRequestBackupInput[]
): Promise<{ syncedCount: number }> {
  const uid = auth.currentUser?.uid;
  if (!uid || requests.length === 0) return { syncedCount: 0 };

  const collectionPath = 'adminWalletRequests';
  const existingById = new Map<string, Partial<CloudWalletRequestBackupPayload>>();
  try {
    const snap = await getDocs(
      query(collection(db, collectionPath), where('isAdminBackup', '==', true), limit(250))
    );
    for (const d of snap.docs) {
      existingById.set(d.id, d.data() as Partial<CloudWalletRequestBackupPayload>);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
  }

  let syncedCount = 0;
  const batch = writeBatch(db);
  for (const item of requests.slice(0, 200)) {
    const payload = sanitizeWalletRequestBackupForCloud(item, uid);
    if (!payload) continue;
    const prev = existingById.get(payload.id);
    if (
      prev &&
      prev.status === payload.status &&
      prev.amount === payload.amount &&
      prev.reviewedAt === payload.reviewedAt &&
      prev.reviewNote === payload.reviewNote &&
      prev.methodId === payload.methodId &&
      prev.promoCode === payload.promoCode &&
      prev.bonusPercent === payload.bonusPercent &&
      prev.bonusAmount === payload.bonusAmount
    ) {
      continue;
    }

    const ref = doc(db, collectionPath, payload.id);
    if (!prev) {
      batch.set(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const {
        id: _id,
        requestKind: _kind,
        userId: _uid,
        userEmail: _email,
        requestCreatedAt: _rca,
        ...updatable
      } = payload;
      batch.update(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
    syncedCount += 1;
  }

  if (syncedCount > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, collectionPath);
    }
  }

  return { syncedCount };
}

export async function loadWalletRequestsFromCloud(): Promise<CloudRestoredWalletRequest[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const path = 'adminWalletRequests';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('isAdminBackup', '==', true), limit(250))
    );
    const out: CloudRestoredWalletRequest[] = [];
    for (const d of snap.docs) {
      const item = cloudWalletRequestDocToItem(d.data() as Record<string, unknown>);
      if (item) out.push(item);
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeWalletRequestsFromCloud(
  onRequests: (items: CloudRestoredWalletRequest[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'adminWalletRequests'),
    where('isAdminBackup', '==', true),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const out: CloudRestoredWalletRequest[] = [];
      for (const d of snap.docs) {
        const item = cloudWalletRequestDocToItem(d.data() as Record<string, unknown>);
        if (item) out.push(item);
      }
      out.sort((a, b) => b.createdAt - a.createdAt);
      onRequests(out);
    },
    () => {
      // Non-fatal
    }
  );
}

export async function loadNotificationsFromCloud(): Promise<AdminBroadcastNotification[]> {
  const path = 'adminNotifications';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('isPublicNotification', '==', true), limit(50))
    );
    const out: AdminBroadcastNotification[] = [];
    for (const d of snap.docs) {
      const item = cloudNotificationDocToItem(d.data() as Record<string, unknown>);
      if (item) out.push(item);
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out.slice(0, 50);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeNotificationsFromCloud(
  onNotifications: (items: AdminBroadcastNotification[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'adminNotifications'),
    where('isPublicNotification', '==', true),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const out: AdminBroadcastNotification[] = [];
      for (const d of snap.docs) {
        const item = cloudNotificationDocToItem(d.data() as Record<string, unknown>);
        if (item) out.push(item);
      }
      out.sort((a, b) => b.createdAt - a.createdAt);
      onNotifications(out.slice(0, 50));
    },
    () => {
      // Non-fatal
    }
  );
}

export async function saveNotificationToCloud(notif: AdminBroadcastNotification): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const payload = sanitizeNotificationForCloud(notif, uid);
  if (!payload) return;

  const docPath = `adminNotifications/${payload.id}`;
  const ref = doc(db, 'adminNotifications', payload.id);
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function deleteNotificationFromCloud(notifId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const docPath = `adminNotifications/${notifId}`;
  try {
    await deleteDoc(doc(db, 'adminNotifications', notifId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function syncAllNotificationsToCloud(
  notifications: AdminBroadcastNotification[]
): Promise<{ syncedCount: number }> {
  const uid = auth.currentUser?.uid;
  if (!uid || notifications.length === 0) return { syncedCount: 0 };

  const collectionPath = 'adminNotifications';
  const existingIds = new Set<string>();
  try {
    const snap = await getDocs(
      query(collection(db, collectionPath), where('isPublicNotification', '==', true), limit(50))
    );
    for (const d of snap.docs) {
      existingIds.add(d.id);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
  }

  let syncedCount = 0;
  const batch = writeBatch(db);
  for (const notif of notifications.slice(0, 50)) {
    const payload = sanitizeNotificationForCloud(notif, uid);
    if (!payload || existingIds.has(payload.id)) continue;
    batch.set(doc(db, collectionPath, payload.id), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedCount += 1;
  }

  if (syncedCount > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, collectionPath);
    }
  }
  return { syncedCount };
}

export async function loadBonusCodesFromCloud(): Promise<BonusPromoCode[]> {
  const path = 'bonusCodes';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('isPublicPromo', '==', true), limit(100))
    );
    const out: BonusPromoCode[] = [];
    for (const d of snap.docs) {
      const item = cloudBonusCodeDocToItem(d.data() as Record<string, unknown>);
      if (item) out.push(item);
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out.slice(0, 100);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeBonusCodesFromCloud(
  onCodes: (codes: BonusPromoCode[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'bonusCodes'),
    where('isPublicPromo', '==', true),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const out: BonusPromoCode[] = [];
      for (const d of snap.docs) {
        const item = cloudBonusCodeDocToItem(d.data() as Record<string, unknown>);
        if (item) out.push(item);
      }
      out.sort((a, b) => b.createdAt - a.createdAt);
      onCodes(out.slice(0, 100));
    },
    () => {
      // Non-fatal
    }
  );
}

export async function saveBonusCodeToCloud(promo: BonusPromoCode): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const payload = sanitizeBonusCodeForCloud(promo, uid);
  if (!payload) return;

  const docPath = `bonusCodes/${payload.id}`;
  const ref = doc(db, 'bonusCodes', payload.id);
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { id: _id, codeCreatedAt: _cca, ...updatable } = payload;
      await updateDoc(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function deleteBonusCodeFromCloud(codeId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const docPath = `bonusCodes/${codeId}`;
  try {
    await deleteDoc(doc(db, 'bonusCodes', codeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function syncAllBonusCodesToCloud(
  codes: BonusPromoCode[]
): Promise<{ syncedCount: number }> {
  const uid = auth.currentUser?.uid;
  if (!uid || codes.length === 0) return { syncedCount: 0 };

  const collectionPath = 'bonusCodes';
  const existingById = new Map<string, Partial<CloudBonusCodePayload>>();
  try {
    const snap = await getDocs(
      query(collection(db, collectionPath), where('isPublicPromo', '==', true), limit(100))
    );
    for (const d of snap.docs) {
      existingById.set(d.id, d.data() as Partial<CloudBonusCodePayload>);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
  }

  let syncedCount = 0;
  const batch = writeBatch(db);
  for (const promo of codes.slice(0, 100)) {
    const payload = sanitizeBonusCodeForCloud(promo, uid);
    if (!payload) continue;
    const prev = existingById.get(payload.id);
    if (
      prev &&
      prev.code === payload.code &&
      prev.bonusPercent === payload.bonusPercent &&
      prev.minDeposit === payload.minDeposit &&
      prev.enabled === payload.enabled &&
      (prev.codeUpdatedAt ?? 0) === payload.codeUpdatedAt
    ) {
      continue;
    }

    const ref = doc(db, collectionPath, payload.id);
    if (!prev) {
      batch.set(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { id: _id, codeCreatedAt: _cca, ...updatable } = payload;
      batch.update(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
    syncedCount += 1;
  }

  if (syncedCount > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, collectionPath);
    }
  }
  return { syncedCount };
}

export async function loadAffiliateProgramConfigFromCloud(): Promise<AffiliateProgramSettings | null> {
  const path = 'affiliateProgramConfig/settings';
  try {
    const snap = await getDoc(doc(db, 'affiliateProgramConfig', 'settings'));
    if (!snap.exists()) return null;
    return cloudAffiliateProgramConfigDocToItem(snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeAffiliateProgramConfigFromCloud(
  onConfig: (settings: AffiliateProgramSettings) => void
): Unsubscribe {
  const ref = doc(db, 'affiliateProgramConfig', 'settings');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) return;
      const item = cloudAffiliateProgramConfigDocToItem(snap.data() as Record<string, unknown>);
      if (item) onConfig(item);
    },
    () => {
      // Non-fatal
    }
  );
}

export async function saveAffiliateProgramConfigToCloud(
  settings: AffiliateProgramSettings
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const payload = sanitizeAffiliateProgramConfigForCloud(settings, uid);
  if (!payload) return;

  const docPath = 'affiliateProgramConfig/settings';
  const ref = doc(db, 'affiliateProgramConfig', 'settings');
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function loadAffiliatesFromCloud(): Promise<AffiliatePartner[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const path = 'adminAffiliates';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('isAdminBackup', '==', true), limit(200))
    );
    const out: AffiliatePartner[] = [];
    for (const d of snap.docs) {
      const item = cloudAdminAffiliateDocToItem(d.data() as Record<string, unknown>);
      if (item) out.push(item);
    }
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeAdminAffiliatesFromCloud(
  onPartners: (partners: AffiliatePartner[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'adminAffiliates'),
    where('isAdminBackup', '==', true),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const out: AffiliatePartner[] = [];
      for (const d of snap.docs) {
        const item = cloudAdminAffiliateDocToItem(d.data() as Record<string, unknown>);
        if (item) out.push(item);
      }
      onPartners(out);
    },
    () => {
      // Non-fatal
    }
  );
}

export async function syncAllAffiliatesToCloud(
  partners: AffiliatePartner[]
): Promise<{ syncedCount: number }> {
  const uid = auth.currentUser?.uid;
  if (!uid || partners.length === 0) return { syncedCount: 0 };

  const collectionPath = 'adminAffiliates';
  const existingById = new Map<string, Partial<CloudAdminAffiliateBackupPayload>>();
  try {
    const snap = await getDocs(
      query(collection(db, collectionPath), where('isAdminBackup', '==', true), limit(200))
    );
    for (const d of snap.docs) {
      existingById.set(d.id, d.data() as Partial<CloudAdminAffiliateBackupPayload>);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
  }

  let syncedCount = 0;
  const batch = writeBatch(db);
  for (const partner of partners.slice(0, 150)) {
    const payload = sanitizeAdminAffiliateForCloud(partner, uid);
    if (!payload) continue;
    const prev = existingById.get(payload.id);
    if (
      prev &&
      prev.partnerCode === payload.partnerCode &&
      prev.status === payload.status &&
      prev.commissionModel === payload.commissionModel &&
      prev.level === payload.level &&
      (prev.customRevSharePercent ?? null) === (payload.customRevSharePercent ?? null) &&
      (prev.customTurnoverPercent ?? null) === (payload.customTurnoverPercent ?? null) &&
      prev.clicksCount === payload.clicksCount &&
      prev.registrationsCount === payload.registrationsCount &&
      prev.ftdCount === payload.ftdCount &&
      prev.totalDepositsAmount === payload.totalDepositsAmount &&
      prev.totalTurnoverAmount === payload.totalTurnoverAmount &&
      prev.revShareEarned === payload.revShareEarned &&
      prev.turnoverEarned === payload.turnoverEarned &&
      prev.subAffiliateEarned === payload.subAffiliateEarned &&
      prev.manualAdjustment === payload.manualAdjustment &&
      prev.totalWithdrawn === payload.totalWithdrawn &&
      prev.pendingWithdrawal === payload.pendingWithdrawal
    ) {
      continue;
    }

    const ref = doc(db, collectionPath, payload.id);
    if (!prev) {
      batch.set(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const {
        id: _id,
        userId: _uid,
        email: _email,
        partnerCreatedAt: _pca,
        ...updatable
      } = payload;
      batch.update(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
    syncedCount += 1;
  }

  if (syncedCount > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, collectionPath);
    }
  }
  return { syncedCount };
}

export async function loadAffiliatePayoutsFromCloud(): Promise<AffiliatePayoutRequest[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const path = 'adminAffiliatePayouts';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('isAdminBackup', '==', true), limit(200))
    );
    const out: AffiliatePayoutRequest[] = [];
    for (const d of snap.docs) {
      const item = cloudAdminAffiliatePayoutDocToItem(d.data() as Record<string, unknown>);
      if (item) out.push(item);
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeAdminAffiliatePayoutsFromCloud(
  onPayouts: (payouts: AffiliatePayoutRequest[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'adminAffiliatePayouts'),
    where('isAdminBackup', '==', true),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const out: AffiliatePayoutRequest[] = [];
      for (const d of snap.docs) {
        const item = cloudAdminAffiliatePayoutDocToItem(d.data() as Record<string, unknown>);
        if (item) out.push(item);
      }
      out.sort((a, b) => b.createdAt - a.createdAt);
      onPayouts(out);
    },
    () => {
      // Non-fatal
    }
  );
}

export async function syncAllAffiliatePayoutsToCloud(
  payouts: AffiliatePayoutRequest[]
): Promise<{ syncedCount: number }> {
  const uid = auth.currentUser?.uid;
  if (!uid || payouts.length === 0) return { syncedCount: 0 };

  const collectionPath = 'adminAffiliatePayouts';
  const existingById = new Map<string, Partial<CloudAdminAffiliatePayoutBackupPayload>>();
  try {
    const snap = await getDocs(
      query(collection(db, collectionPath), where('isAdminBackup', '==', true), limit(200))
    );
    for (const d of snap.docs) {
      existingById.set(d.id, d.data() as Partial<CloudAdminAffiliatePayoutBackupPayload>);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
  }

  let syncedCount = 0;
  const batch = writeBatch(db);
  for (const payout of payouts.slice(0, 150)) {
    const payload = sanitizeAdminAffiliatePayoutForCloud(payout, uid);
    if (!payload) continue;
    const prev = existingById.get(payload.id);
    if (
      prev &&
      prev.status === payload.status &&
      prev.amount === payload.amount &&
      prev.reviewedAt === payload.reviewedAt &&
      prev.reviewNote === payload.reviewNote
    ) {
      continue;
    }

    const ref = doc(db, collectionPath, payload.id);
    if (!prev) {
      batch.set(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const {
        id: _id,
        partnerId: _pid,
        userId: _uid,
        requestCreatedAt: _rca,
        ...updatable
      } = payload;
      batch.update(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
    syncedCount += 1;
  }

  if (syncedCount > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, collectionPath);
    }
  }
  return { syncedCount };
}

export async function loadAffiliateAttributionsFromCloud(): Promise<AffiliateReferralAttribution[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const path = 'adminAffiliateAttributions';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('isAdminBackup', '==', true), limit(250))
    );
    const out: AffiliateReferralAttribution[] = [];
    for (const d of snap.docs) {
      const item = cloudAdminAffiliateAttributionDocToItem(d.data() as Record<string, unknown>);
      if (item) out.push(item);
    }
    out.sort((a, b) => b.registeredAt - a.registeredAt);
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeAdminAffiliateAttributionsFromCloud(
  onAttributions: (attributions: AffiliateReferralAttribution[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'adminAffiliateAttributions'),
    where('isAdminBackup', '==', true),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const out: AffiliateReferralAttribution[] = [];
      for (const d of snap.docs) {
        const item = cloudAdminAffiliateAttributionDocToItem(d.data() as Record<string, unknown>);
        if (item) out.push(item);
      }
      out.sort((a, b) => b.registeredAt - a.registeredAt);
      onAttributions(out);
    },
    () => {
      // Non-fatal
    }
  );
}

export async function syncAllAffiliateAttributionsToCloud(
  attributions: AffiliateReferralAttribution[]
): Promise<{ syncedCount: number }> {
  const uid = auth.currentUser?.uid;
  if (!uid || attributions.length === 0) return { syncedCount: 0 };

  const collectionPath = 'adminAffiliateAttributions';
  const existingById = new Map<string, Partial<CloudAdminAffiliateAttributionBackupPayload>>();
  try {
    const snap = await getDocs(
      query(collection(db, collectionPath), where('isAdminBackup', '==', true), limit(250))
    );
    for (const d of snap.docs) {
      existingById.set(d.id, d.data() as Partial<CloudAdminAffiliateAttributionBackupPayload>);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
  }

  let syncedCount = 0;
  const batch = writeBatch(db);
  for (const attr of attributions.slice(0, 200)) {
    const payload = sanitizeAdminAffiliateAttributionForCloud(attr, uid);
    if (!payload) continue;
    const prev = existingById.get(payload.traderUserId);
    if (
      prev &&
      prev.ftdTriggered === payload.ftdTriggered &&
      prev.totalDeposited === payload.totalDeposited &&
      prev.liveTradesCount === payload.liveTradesCount &&
      prev.liveTurnover === payload.liveTurnover &&
      prev.commissionGenerated === payload.commissionGenerated
    ) {
      continue;
    }

    const ref = doc(db, collectionPath, payload.traderUserId);
    if (!prev) {
      batch.set(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const {
        traderUserId: _tuid,
        partnerId: _pid,
        registeredAt: _ra,
        ...updatable
      } = payload;
      batch.update(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }
    syncedCount += 1;
  }

  if (syncedCount > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, collectionPath);
    }
  }
  return { syncedCount };
}

export async function loadUserAccountsFromCloud(): Promise<CloudRestoredUserAccount[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const path = 'userAccounts';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('isUserAccount', '==', true), limit(250))
    );
    const out: CloudRestoredUserAccount[] = [];
    for (const d of snap.docs) {
      const item = cloudUserAccountDocToItem(d.data() as Record<string, unknown>);
      if (item) out.push(item);
    }
    return out;
  } catch {
    return [];
  }
}

export function subscribeAdminUserAccountsFromCloud(
  onAccounts: (accounts: CloudRestoredUserAccount[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'userAccounts'),
    where('isUserAccount', '==', true),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const out: CloudRestoredUserAccount[] = [];
      for (const d of snap.docs) {
        const item = cloudUserAccountDocToItem(d.data() as Record<string, unknown>);
        if (item) out.push(item);
      }
      onAccounts(out);
    },
    () => {
      // Non-fatal
    }
  );
}

export async function loadUserAccountFromCloud(
  uid?: string
): Promise<CloudRestoredUserAccount | null> {
  const currentUser = auth.currentUser;
  const targetUid = uid?.trim() || currentUser?.uid;
  if (!targetUid || !currentUser || currentUser.uid !== targetUid || !currentUser.emailVerified) {
    return null;
  }
  const path = `userAccounts/${targetUid}`;
  try {
    const snap = await getDoc(doc(db, 'userAccounts', targetUid));
    if (!snap.exists()) return null;
    return cloudUserAccountDocToItem(snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserAccountToCloud(
  input: UserAccountCloudInput
): Promise<CloudRestoredUserAccount | null> {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== input.uid || !currentUser.emailVerified || isFirestoreQuotaPaused()) {
    return null;
  }
  const initialPayload = sanitizeUserAccountForCloud(input, currentUser.uid);
  if (!initialPayload) return null;

  const docPath = `userAccounts/${initialPayload.uid}`;
  const ref = doc(db, 'userAccounts', initialPayload.uid);
  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ...initialPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        uid: initialPayload.uid,
        email: initialPayload.email,
        fullName: initialPayload.fullName,
        demoBalance: initialPayload.demoBalance,
        liveBalance: initialPayload.liveBalance,
        activeMode: initialPayload.activeMode,
        ledgerUpdatedAt: initialPayload.ledgerUpdatedAt,
        depositedMethodIds: initialPayload.depositedMethodIds ?? [],
        pendingLiveTradesJson: initialPayload.pendingLiveTradesJson,
        pendingDemoTradesJson: initialPayload.pendingDemoTradesJson,
      };
    }

    const existingItem = cloudUserAccountDocToItem(
      existingSnap.data() as Record<string, unknown>
    );
    let payload = initialPayload;
    if (existingItem && existingItem.ledgerUpdatedAt > payload.ledgerUpdatedAt) {
      // Never overwrite a newer cloud ledger snapshot with stale client/server state
      return existingItem;
    }
    if (
      existingItem &&
      existingItem.liveBalance > 0 &&
      payload.liveBalance === 0 &&
      !input.allowZeroLiveOverwrite
    ) {
      // Preserve existing non-zero cloud liveBalance when client has an unhydrated/demo/zero liveBalance
      payload = {
        ...payload,
        liveBalance: existingItem.liveBalance,
        ledgerUpdatedAt: Math.max(existingItem.ledgerUpdatedAt, payload.ledgerUpdatedAt),
      };
    }
    if (
      existingItem &&
      existingItem.liveBalance === payload.liveBalance &&
      existingItem.demoBalance === payload.demoBalance &&
      existingItem.activeMode === payload.activeMode &&
      existingItem.fullName === payload.fullName &&
      existingItem.ledgerUpdatedAt === payload.ledgerUpdatedAt &&
      (existingItem.pendingLiveTradesJson ?? '') === (payload.pendingLiveTradesJson ?? '') &&
      (existingItem.pendingDemoTradesJson ?? '') === (payload.pendingDemoTradesJson ?? '') &&
      JSON.stringify(existingItem.depositedMethodIds) ===
        JSON.stringify(payload.depositedMethodIds ?? [])
    ) {
      return existingItem;
    }

    const { uid: _uid, email: _email, ...updatable } = payload;
    await updateDoc(ref, {
      ...updatable,
      updatedAt: serverTimestamp(),
    });
    return {
      uid: payload.uid,
      email: payload.email,
      fullName: payload.fullName,
      demoBalance: payload.demoBalance,
      liveBalance: payload.liveBalance,
      activeMode: payload.activeMode,
      ledgerUpdatedAt: payload.ledgerUpdatedAt,
      depositedMethodIds: payload.depositedMethodIds ?? [],
      pendingLiveTradesJson: payload.pendingLiveTradesJson,
      pendingDemoTradesJson: payload.pendingDemoTradesJson,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

const syncedClosedTradeCache = new Map<string, Set<string>>();
const syncedDepositsCache = new Map<string, Map<string, Record<string, unknown>>>();
const syncedWithdrawalsCache = new Map<string, Map<string, Record<string, unknown>>>();
const syncedTransactionsCache = new Map<string, Map<string, Record<string, unknown>>>();
const parentAccountVerifiedCache = new Set<string>();

async function hasParentUserAccountDoc(uid: string): Promise<boolean> {
  if (parentAccountVerifiedCache.has(uid)) return true;
  try {
    const snap = await getDoc(doc(db, 'userAccounts', uid));
    const data = snap.data();
    const valid = snap.exists() && data?.isUserAccount === true && data?.uid === uid;
    if (valid) parentAccountVerifiedCache.add(uid);
    return valid;
  } catch {
    return false;
  }
}

export interface LoadedUserSubcollections {
  deposits: CryptoDepositRequest[];
  withdrawals: CryptoWithdrawalRequest[];
  transactions: WalletTransaction[];
  demoClosedTrades: ClosedTrade[];
  liveClosedTrades: ClosedTrade[];
}

export async function loadUserSubcollectionsFromCloud(
  uid?: string,
  fallbackUser: { userId?: string; userName?: string; userEmail?: string } = {}
): Promise<LoadedUserSubcollections> {
  const empty: LoadedUserSubcollections = {
    deposits: [],
    withdrawals: [],
    transactions: [],
    demoClosedTrades: [],
    liveClosedTrades: [],
  };
  const currentUser = auth.currentUser;
  const targetUid = uid?.trim() || currentUser?.uid;
  if (!targetUid || !currentUser || currentUser.uid !== targetUid || !currentUser.emailVerified) {
    return empty;
  }
  const hasParent = await hasParentUserAccountDoc(targetUid);
  if (!hasParent) return empty;

  const basePath = `userAccounts/${targetUid}`;
  try {
    const [depSnap, wdSnap, txSnap, tradeSnap] = await Promise.all([
      getDocs(query(collection(db, basePath, 'deposits'), orderBy('requestCreatedAt', 'desc'), limit(50))),
      getDocs(query(collection(db, basePath, 'withdrawals'), orderBy('requestCreatedAt', 'desc'), limit(50))),
      getDocs(query(collection(db, basePath, 'transactions'), orderBy('txCreatedAt', 'desc'), limit(60))),
      getDocs(query(collection(db, basePath, 'closedTrades'), orderBy('settledAt', 'desc'), limit(80))),
    ]);

    const deposits: CryptoDepositRequest[] = [];
    const depMap = syncedDepositsCache.get(targetUid) ?? new Map<string, Record<string, unknown>>();
    for (const d of depSnap.docs) {
      const raw = d.data() as Record<string, unknown>;
      depMap.set(d.id, raw);
      const item = cloudUserDepositDocToItem(raw, fallbackUser);
      if (item) deposits.push(item);
    }
    syncedDepositsCache.set(targetUid, depMap);
    deposits.sort((a, b) => b.createdAt - a.createdAt);

    const withdrawals: CryptoWithdrawalRequest[] = [];
    const wdMap = syncedWithdrawalsCache.get(targetUid) ?? new Map<string, Record<string, unknown>>();
    for (const d of wdSnap.docs) {
      const raw = d.data() as Record<string, unknown>;
      wdMap.set(d.id, raw);
      const item = cloudUserWithdrawalDocToItem(raw, fallbackUser);
      if (item) withdrawals.push(item);
    }
    syncedWithdrawalsCache.set(targetUid, wdMap);
    withdrawals.sort((a, b) => b.createdAt - a.createdAt);

    const transactions: WalletTransaction[] = [];
    const txMap = syncedTransactionsCache.get(targetUid) ?? new Map<string, Record<string, unknown>>();
    for (const d of txSnap.docs) {
      const raw = d.data() as Record<string, unknown>;
      txMap.set(d.id, raw);
      const item = cloudUserTransactionDocToItem(raw);
      if (item) transactions.push(item);
    }
    syncedTransactionsCache.set(targetUid, txMap);
    transactions.sort((a, b) => b.timestamp - a.timestamp);

    const demoClosedTrades: ClosedTrade[] = [];
    const liveClosedTrades: ClosedTrade[] = [];
    const cachedSet = syncedClosedTradeCache.get(targetUid) ?? new Set<string>();
    for (const d of tradeSnap.docs) {
      cachedSet.add(d.id);
      const parsed = cloudUserClosedTradeDocToItem(d.data() as Record<string, unknown>);
      if (!parsed) continue;
      if (parsed.accountType === 'LIVE') {
        liveClosedTrades.push(parsed.trade);
      } else {
        demoClosedTrades.push(parsed.trade);
      }
    }
    syncedClosedTradeCache.set(targetUid, cachedSet);
    demoClosedTrades.sort((a, b) => b.settledAt - a.settledAt);
    liveClosedTrades.sort((a, b) => b.settledAt - a.settledAt);

    return {
      deposits,
      withdrawals,
      transactions,
      demoClosedTrades,
      liveClosedTrades,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, basePath);
  }
}

export async function syncUserDepositsBatchToCloud(
  uid: string,
  deposits: readonly CryptoDepositRequest[]
): Promise<{ syncedCount: number }> {
  const currentUser = auth.currentUser;
  if (
    !currentUser ||
    !currentUser.emailVerified ||
    currentUser.uid !== uid ||
    deposits.length === 0 ||
    isFirestoreQuotaPaused()
  ) {
    return { syncedCount: 0 };
  }
  if (!(await hasParentUserAccountDoc(uid))) return { syncedCount: 0 };

  const colPath = `userAccounts/${uid}/deposits`;
  let existing = syncedDepositsCache.get(uid);
  if (!existing) {
    existing = new Map<string, Record<string, unknown>>();
    try {
      const snap = await getDocs(
        query(collection(db, colPath), orderBy('requestCreatedAt', 'desc'), limit(50))
      );
      for (const d of snap.docs) {
        existing.set(d.id, d.data() as Record<string, unknown>);
      }
      syncedDepositsCache.set(uid, existing);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
  }

  const isAdminActor = isOwnerAdminEmail(currentUser.email);
  const batch = writeBatch(db);
  let updateCount = 0;
  let createCount = 0;
  const seenCreateIds = new Set<string>();
  const pendingCreates: NonNullable<ReturnType<typeof sanitizeUserDepositForCloud>>[] = [];
  const pendingUpdateState = new Map<string, Record<string, unknown>>();

  for (const dep of deposits.slice(0, 60)) {
    const payload = sanitizeUserDepositForCloud(dep, uid, currentUser.uid);
    if (!payload) continue;
    const prev = existing.get(payload.id);
    const ref = doc(db, colPath, payload.id);
    if (!prev) {
      if (payload.status !== 'PENDING' && !isAdminActor) continue;
      if (seenCreateIds.has(payload.id)) continue;
      seenCreateIds.add(payload.id);
      pendingCreates.push(payload);
    } else if (
      prev.status === 'PENDING' &&
      payload.status === 'PENDING' &&
      payload.txHash &&
      payload.txHash !== prev.txHash
    ) {
      batch.update(ref, {
        txHash: payload.txHash,
        updatedByUid: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      pendingUpdateState.set(payload.id, { ...prev, txHash: payload.txHash });
      updateCount += 1;
    } else if (isAdminActor && prev.status !== payload.status) {
      batch.update(ref, {
        status: payload.status,
        ...(payload.reviewedAt !== undefined ? { reviewedAt: payload.reviewedAt } : {}),
        ...(payload.reviewNote !== undefined ? { reviewNote: payload.reviewNote } : {}),
        updatedByUid: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      pendingUpdateState.set(payload.id, { ...prev, status: payload.status });
      updateCount += 1;
    }
  }

  for (const payload of pendingCreates.slice(0, 20)) {
    if (isFirestoreQuotaPaused()) break;
    const docPath = `${colPath}/${payload.id}`;
    const ref = doc(db, colPath, payload.id);
    try {
      const created = await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists()) return false;
        tx.set(ref, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return true;
      });
      existing.set(payload.id, payload as unknown as Record<string, unknown>);
      if (created) createCount += 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  if (updateCount > 0 && !isFirestoreQuotaPaused()) {
    try {
      await batch.commit();
      for (const [id, nextState] of pendingUpdateState) {
        existing.set(id, nextState);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, colPath);
    }
  }
  return { syncedCount: createCount + updateCount };
}

export async function syncUserWithdrawalsBatchToCloud(
  uid: string,
  withdrawals: readonly CryptoWithdrawalRequest[]
): Promise<{ syncedCount: number }> {
  const currentUser = auth.currentUser;
  if (
    !currentUser ||
    !currentUser.emailVerified ||
    currentUser.uid !== uid ||
    withdrawals.length === 0 ||
    isFirestoreQuotaPaused()
  ) {
    return { syncedCount: 0 };
  }
  if (!(await hasParentUserAccountDoc(uid))) return { syncedCount: 0 };

  const colPath = `userAccounts/${uid}/withdrawals`;
  let existing = syncedWithdrawalsCache.get(uid);
  if (!existing) {
    existing = new Map<string, Record<string, unknown>>();
    try {
      const snap = await getDocs(
        query(collection(db, colPath), orderBy('requestCreatedAt', 'desc'), limit(50))
      );
      for (const d of snap.docs) {
        existing.set(d.id, d.data() as Record<string, unknown>);
      }
      syncedWithdrawalsCache.set(uid, existing);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
  }

  const isAdminActor = isOwnerAdminEmail(currentUser.email);
  const batch = writeBatch(db);
  let updateCount = 0;
  let createCount = 0;
  const seenCreateIds = new Set<string>();
  const pendingCreates: NonNullable<ReturnType<typeof sanitizeUserWithdrawalForCloud>>[] = [];
  const pendingUpdateState = new Map<string, Record<string, unknown>>();

  for (const wd of withdrawals.slice(0, 60)) {
    const payload = sanitizeUserWithdrawalForCloud(wd, uid, currentUser.uid);
    if (!payload) continue;
    const prev = existing.get(payload.id);
    const ref = doc(db, colPath, payload.id);
    if (!prev) {
      if (payload.status !== 'PENDING' && !isAdminActor) continue;
      if (seenCreateIds.has(payload.id)) continue;
      seenCreateIds.add(payload.id);
      pendingCreates.push(payload);
    } else if (isAdminActor && prev.status !== payload.status) {
      batch.update(ref, {
        status: payload.status,
        ...(payload.reviewedAt !== undefined ? { reviewedAt: payload.reviewedAt } : {}),
        ...(payload.reviewNote !== undefined ? { reviewNote: payload.reviewNote } : {}),
        updatedByUid: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      pendingUpdateState.set(payload.id, { ...prev, status: payload.status });
      updateCount += 1;
    }
  }

  for (const payload of pendingCreates.slice(0, 20)) {
    if (isFirestoreQuotaPaused()) break;
    const docPath = `${colPath}/${payload.id}`;
    const ref = doc(db, colPath, payload.id);
    try {
      const created = await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists()) return false;
        tx.set(ref, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return true;
      });
      existing.set(payload.id, payload as unknown as Record<string, unknown>);
      if (created) createCount += 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  if (updateCount > 0 && !isFirestoreQuotaPaused()) {
    try {
      await batch.commit();
      for (const [id, nextState] of pendingUpdateState) {
        existing.set(id, nextState);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, colPath);
    }
  }
  return { syncedCount: createCount + updateCount };
}

export async function syncUserTransactionsBatchToCloud(
  uid: string,
  transactions: readonly WalletTransaction[]
): Promise<{ syncedCount: number }> {
  const currentUser = auth.currentUser;
  if (
    !currentUser ||
    !currentUser.emailVerified ||
    currentUser.uid !== uid ||
    transactions.length === 0 ||
    isFirestoreQuotaPaused()
  ) {
    return { syncedCount: 0 };
  }
  const financialPayloads = transactions
    .map((tx) => sanitizeUserTransactionForCloud(tx, uid, currentUser.uid))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .slice(0, 60);
  if (financialPayloads.length === 0) return { syncedCount: 0 };
  if (!(await hasParentUserAccountDoc(uid))) return { syncedCount: 0 };

  const colPath = `userAccounts/${uid}/transactions`;
  let existing = syncedTransactionsCache.get(uid);
  if (!existing) {
    existing = new Map<string, Record<string, unknown>>();
    try {
      const snap = await getDocs(
        query(collection(db, colPath), orderBy('txCreatedAt', 'desc'), limit(60))
      );
      for (const d of snap.docs) {
        existing.set(d.id, d.data() as Record<string, unknown>);
      }
      syncedTransactionsCache.set(uid, existing);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
  }

  const isAdminActor = isOwnerAdminEmail(currentUser.email);
  const batch = writeBatch(db);
  let updateCount = 0;
  let createCount = 0;
  const seenCreateIds = new Set<string>();
  const pendingCreates: NonNullable<ReturnType<typeof sanitizeUserTransactionForCloud>>[] = [];
  const pendingUpdateState = new Map<string, Record<string, unknown>>();

  for (const payload of financialPayloads) {
    const prev = existing.get(payload.id);
    const ref = doc(db, colPath, payload.id);
    if (!prev) {
      if (seenCreateIds.has(payload.id)) continue;
      seenCreateIds.add(payload.id);
      pendingCreates.push(payload);
    } else if (
      (prev.status === 'PENDING' || isAdminActor) &&
      (prev.status !== payload.status || prev.note !== payload.note)
    ) {
      batch.update(ref, {
        status: payload.status,
        note: payload.note,
        ...(payload.relatedRequestId !== undefined
          ? { relatedRequestId: payload.relatedRequestId }
          : {}),
        updatedByUid: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      pendingUpdateState.set(payload.id, { ...prev, status: payload.status, note: payload.note });
      updateCount += 1;
    }
  }

  for (const payload of pendingCreates.slice(0, 20)) {
    if (isFirestoreQuotaPaused()) break;
    const docPath = `${colPath}/${payload.id}`;
    const ref = doc(db, colPath, payload.id);
    try {
      const created = await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists()) return false;
        tx.set(ref, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return true;
      });
      existing.set(payload.id, payload as unknown as Record<string, unknown>);
      if (created) createCount += 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  if (updateCount > 0 && !isFirestoreQuotaPaused()) {
    try {
      await batch.commit();
      for (const [id, nextState] of pendingUpdateState) {
        existing.set(id, nextState);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, colPath);
    }
  }
  return { syncedCount: createCount + updateCount };
}

export async function syncUserClosedTradesBatchToCloud(
  uid: string,
  closedTrades: readonly ClosedTrade[],
  accountType: AccountMode
): Promise<{ syncedCount: number }> {
  const currentUser = auth.currentUser;
  if (
    accountType !== 'LIVE' ||
    !currentUser ||
    !currentUser.emailVerified ||
    currentUser.uid !== uid ||
    closedTrades.length === 0 ||
    isFirestoreQuotaPaused()
  ) {
    return { syncedCount: 0 };
  }
  let known = syncedClosedTradeCache.get(uid);
  const newestFirst = [...closedTrades].sort((a, b) => b.settledAt - a.settledAt).slice(0, 80);
  const preFiltered = known ? newestFirst.filter((t) => t.id && !known!.has(t.id)) : newestFirst;
  if (preFiltered.length === 0) return { syncedCount: 0 };
  if (!(await hasParentUserAccountDoc(uid))) return { syncedCount: 0 };

  const colPath = `userAccounts/${uid}/closedTrades`;
  if (!known) {
    known = new Set<string>();
    try {
      const snap = await getDocs(
        query(collection(db, colPath), orderBy('settledAt', 'desc'), limit(80))
      );
      for (const d of snap.docs) {
        known.add(d.id);
      }
      syncedClosedTradeCache.set(uid, known);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
  }

  const seenTradeIds = new Set<string>();
  const payloadsToCreate: NonNullable<ReturnType<typeof sanitizeUserClosedTradeForCloud>>[] = [];
  for (const tr of preFiltered) {
    if (known.has(tr.id)) continue;
    const payload = sanitizeUserClosedTradeForCloud(tr, accountType, uid, currentUser.uid);
    if (!payload || seenTradeIds.has(payload.id)) continue;
    seenTradeIds.add(payload.id);
    payloadsToCreate.push(payload);
  }
  if (payloadsToCreate.length === 0) return { syncedCount: 0 };

  let syncedCount = 0;
  for (const payload of payloadsToCreate.slice(0, 15)) {
    if (isFirestoreQuotaPaused()) break;
    const docPath = `${colPath}/${payload.id}`;
    const ref = doc(db, colPath, payload.id);
    try {
      const created = await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists()) {
          return false;
        }
        tx.set(ref, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return true;
      });
      known.add(payload.id);
      syncedClosedTradeCache.set(uid, known);
      if (created) {
        syncedCount += 1;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }
  return { syncedCount };
}

export async function syncUserLiveLeaderboardDailyToCloud(params: {
  uid: string;
  displayName: string;
  country?: string;
  liveClosedTrades: readonly ClosedTrade[];
  nowMs?: number;
}): Promise<CloudRestoredLeaderboardDailyEntry | null> {
  const currentUser = auth.currentUser;
  if (
    !currentUser ||
    !currentUser.emailVerified ||
    currentUser.uid !== params.uid ||
    isFirestoreQuotaPaused()
  ) {
    return null;
  }

  const nowMs = params.nowMs ?? Date.now();
  const bounds = getLeaderboardWindowBounds(nowMs);
  const dayKey = getUtcDayKey(bounds.periodStartMs);
  const todaysTrades = params.liveClosedTrades.filter(
    (t) => t.settledAt >= bounds.periodStartMs && t.settledAt < bounds.nextResetAtMs
  );
  if (todaysTrades.length === 0) {
    return null;
  }

  let netProfitUsd = 0;
  let winCount = 0;
  let turnoverUsd = 0;
  for (const t of todaysTrades) {
    netProfitUsd += t.profitLoss;
    turnoverUsd += t.amount;
    if (t.outcome === 'WON') winCount += 1;
  }

  const sanitized = sanitizeLeaderboardDailyForCloud(
    {
      uid: params.uid,
      dayKey,
      displayName: params.displayName,
      country: params.country,
      netProfitUsd,
      tradesCount: todaysTrades.length,
      winCount,
      turnoverUsd,
    },
    currentUser.uid
  );
  if (!sanitized) return null;

  const docPath = `leaderboardDaily/${sanitized.entryId}`;
  const ref = doc(db, 'leaderboardDaily', sanitized.entryId);
  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ...sanitized.payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prev = cloudLeaderboardDailyDocToItem(existingSnap.data() as Record<string, unknown>);
      if (
        prev &&
        prev.displayName === sanitized.payload.displayName &&
        prev.netProfitUsd === sanitized.payload.netProfitUsd &&
        prev.tradesCount === sanitized.payload.tradesCount &&
        prev.winCount === sanitized.payload.winCount &&
        prev.turnoverUsd === sanitized.payload.turnoverUsd
      ) {
        return prev;
      }
      const { uid: _u, dayKey: _d, ...updatable } = sanitized.payload;
      await updateDoc(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    }

    return {
      uid: sanitized.payload.uid,
      dayKey: sanitized.payload.dayKey,
      displayName: sanitized.payload.displayName,
      country: sanitized.payload.country ?? 'BD',
      netProfitUsd: sanitized.payload.netProfitUsd,
      tradesCount: sanitized.payload.tradesCount,
      winCount: sanitized.payload.winCount,
      turnoverUsd: sanitized.payload.turnoverUsd,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function loadDailyLeaderboardFromCloud(
  dayKey: string = getUtcDayKey()
): Promise<CloudRestoredLeaderboardDailyEntry[]> {
  const path = 'leaderboardDaily';
  try {
    const snap = await getDocs(
      query(
        collection(db, path),
        where('dayKey', '==', dayKey),
        where('isPublicLeaderboard', '==', true),
        limit(100)
      )
    );
    const out: CloudRestoredLeaderboardDailyEntry[] = [];
    for (const d of snap.docs) {
      const item = cloudLeaderboardDailyDocToItem(d.data() as Record<string, unknown>);
      if (item) out.push(item);
    }
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function syncAdminWalletReviewToUserAccountCloud(params: {
  userEmail: string;
  liveBalance: number;
  ledgerUpdatedAt: number;
  depositedMethodIds?: string[];
  depositRequest?: CryptoDepositRequest;
  withdrawalRequest?: CryptoWithdrawalRequest;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified || !isOwnerAdminEmail(currentUser.email)) {
    return;
  }
  const targetEmail = canonicalizeEmail(params.userEmail);
  if (!targetEmail) return;

  const accounts = await loadUserAccountsFromCloud();
  const target = accounts.find((a) => canonicalizeEmail(a.email) === targetEmail);
  if (!target) return;

  const parentRef = doc(db, 'userAccounts', target.uid);
  const nextDepositedMethods = Array.isArray(params.depositedMethodIds)
    ? Array.from(new Set(params.depositedMethodIds)).slice(0, 20)
    : target.depositedMethodIds;

  const nextLiveBalance = Math.max(0, Math.round(params.liveBalance * 100) / 100);
  try {
    await updateDoc(parentRef, {
      liveBalance: nextLiveBalance,
      ledgerUpdatedAt: Math.max(target.ledgerUpdatedAt, Math.floor(params.ledgerUpdatedAt || Date.now())),
      ...(nextDepositedMethods.length > 0 ? { depositedMethodIds: nextDepositedMethods } : {}),
      updatedByUid: currentUser.uid,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal: admin backup collections already received the authoritative review
  }

  await syncAuthoritativeBalanceToQuotexUser({
    targetUid: target.uid,
    balance: nextLiveBalance,
  }).catch(() => false);

  if (params.depositRequest) {
    const depPayload = sanitizeUserDepositForCloud(
      params.depositRequest,
      target.uid,
      currentUser.uid
    );
    if (depPayload) {
      const depRef = doc(db, `userAccounts/${target.uid}/deposits`, depPayload.id);
      try {
        const snap = await getDoc(depRef);
        if (!snap.exists()) {
          await setDoc(depRef, {
            ...depPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(depRef, {
            status: depPayload.status,
            ...(depPayload.reviewedAt !== undefined ? { reviewedAt: depPayload.reviewedAt } : {}),
            ...(depPayload.reviewNote !== undefined ? { reviewNote: depPayload.reviewNote } : {}),
            updatedByUid: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        // Non-fatal
      }
    }
    try {
      const txCol = collection(db, `userAccounts/${target.uid}/transactions`);
      const txSnap = await getDocs(
        query(txCol, where('relatedRequestId', '==', params.depositRequest.id), limit(10))
      );
      const nextTxStatus =
        params.depositRequest.status === 'APPROVED'
          ? 'COMPLETED'
          : params.depositRequest.status === 'REJECTED'
          ? 'REJECTED'
          : 'PENDING';
      const nextTxNote =
        params.depositRequest.status === 'APPROVED'
          ? `Approved ${params.depositRequest.network} deposit · TxID ${params.depositRequest.txHash}`
          : params.depositRequest.status === 'REJECTED'
          ? params.depositRequest.reviewNote ||
            `Deposit rejected · TxID ${params.depositRequest.txHash}`
          : `Pending verification · TxID ${params.depositRequest.txHash}`;
      for (const txDoc of txSnap.docs) {
        const txData = txDoc.data() as Record<string, unknown>;
        if (txData.txType !== 'DEPOSIT') continue;
        await updateDoc(txDoc.ref, {
          status: nextTxStatus,
          note: nextTxNote.slice(0, 240),
          updatedByUid: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal
    }
  }

  if (params.withdrawalRequest) {
    const wdPayload = sanitizeUserWithdrawalForCloud(
      params.withdrawalRequest,
      target.uid,
      currentUser.uid
    );
    if (wdPayload) {
      const wdRef = doc(db, `userAccounts/${target.uid}/withdrawals`, wdPayload.id);
      try {
        const snap = await getDoc(wdRef);
        if (!snap.exists()) {
          await setDoc(wdRef, {
            ...wdPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(wdRef, {
            status: wdPayload.status,
            ...(wdPayload.reviewedAt !== undefined ? { reviewedAt: wdPayload.reviewedAt } : {}),
            ...(wdPayload.reviewNote !== undefined ? { reviewNote: wdPayload.reviewNote } : {}),
            updatedByUid: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        // Non-fatal
      }
    }
    try {
      const txCol = collection(db, `userAccounts/${target.uid}/transactions`);
      const txSnap = await getDocs(
        query(txCol, where('relatedRequestId', '==', params.withdrawalRequest.id), limit(10))
      );
      const nextTxStatus =
        params.withdrawalRequest.status === 'APPROVED'
          ? 'COMPLETED'
          : params.withdrawalRequest.status === 'REJECTED'
          ? 'REJECTED'
          : 'PENDING';
      const nextTxNote =
        params.withdrawalRequest.status === 'APPROVED'
          ? `Approved ${params.withdrawalRequest.network} withdrawal · ${params.withdrawalRequest.destinationAddress}`
          : params.withdrawalRequest.status === 'REJECTED'
          ? params.withdrawalRequest.reviewNote || 'Withdrawal rejected & refunded'
          : `Pending payout to ${params.withdrawalRequest.destinationAddress}`;
      for (const txDoc of txSnap.docs) {
        const txData = txDoc.data() as Record<string, unknown>;
        if (txData.txType !== 'WITHDRAWAL') continue;
        await updateDoc(txDoc.ref, {
          status: nextTxStatus,
          note: nextTxNote.slice(0, 240),
          updatedByUid: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal
    }
  }
}

export async function loadAdminSecurityFromCloud(): Promise<{
  passcodeHash: string;
} | null> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified || !isOwnerAdminEmail(currentUser.email)) {
    return null;
  }
  const ref = doc(db, 'adminSecurity', 'config');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    if (data.isAdminSecurity !== true || typeof data.passcodeHash !== 'string') {
      return null;
    }
    const hash = data.passcodeHash.trim();
    return hash.length >= 10 ? { passcodeHash: hash } : null;
  } catch {
    return null;
  }
}

export async function saveAdminSecurityToCloud(
  passcodeHash: string
): Promise<'saved' | 'already_exists' | 'failed'> {
  const currentUser = auth.currentUser;
  const cleanHash = passcodeHash.trim();
  if (
    !currentUser ||
    !currentUser.emailVerified ||
    !isOwnerAdminEmail(currentUser.email) ||
    cleanHash.length < 10
  ) {
    return 'failed';
  }
  const ref = doc(db, 'adminSecurity', 'config');
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return 'already_exists';
    }
    await setDoc(ref, {
      passcodeHash: cleanHash,
      isAdminSecurity: true,
      updatedByUid: currentUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return 'saved';
  } catch {
    return 'failed';
  }
}

