import {
  collection,
  doc,
  getDocFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, isFirestoreQuotaPaused, OperationType } from '../firebase';
import {
  computeAtomicQuotexSettlement,
  roundUsd,
  type AtomicTradeComputationInput,
  type AtomicTradeComputationOutput,
  type DailyBalanceDoc,
  type QuotexTradeDirection,
  type QuotexTradeDoc,
  type QuotexTradeResult,
  type QuotexUserDoc,
} from '../shared/quotexPersistence';

function parseFirestoreTimestampMs(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val;
  }
  if (val && typeof val === 'object') {
    const maybeTs = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof maybeTs.toMillis === 'function') {
      const ms = maybeTs.toMillis();
      return Number.isFinite(ms) ? ms : undefined;
    }
    if (typeof maybeTs.seconds === 'number' && Number.isFinite(maybeTs.seconds)) {
      const ns = typeof maybeTs.nanoseconds === 'number' ? maybeTs.nanoseconds : 0;
      return Math.floor(maybeTs.seconds * 1000 + ns / 1_000_000);
    }
  }
  return undefined;
}

function parseQuotexUserDoc(uid: string, raw: Record<string, unknown> | undefined): QuotexUserDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const displayName =
    typeof raw.displayName === 'string' && raw.displayName.trim().length > 0
      ? raw.displayName.trim().slice(0, 80)
      : 'Trader';
  const country = typeof raw.country === 'string' && raw.country.trim().length > 0 ? raw.country.trim().slice(0, 60) : 'BD';
  const balance = typeof raw.balance === 'number' && Number.isFinite(raw.balance) ? roundUsd(Math.max(0, raw.balance)) : 0;
  const totalProfit = typeof raw.totalProfit === 'number' && Number.isFinite(raw.totalProfit) ? roundUsd(raw.totalProfit) : 0;
  const totalTurnover = typeof raw.totalTurnover === 'number' && Number.isFinite(raw.totalTurnover) ? roundUsd(Math.max(0, raw.totalTurnover)) : 0;
  const wins = typeof raw.wins === 'number' && Number.isFinite(raw.wins) ? Math.max(0, Math.floor(raw.wins)) : 0;
  const losses = typeof raw.losses === 'number' && Number.isFinite(raw.losses) ? Math.max(0, Math.floor(raw.losses)) : 0;

  return {
    uid: typeof raw.uid === 'string' && raw.uid.trim() ? raw.uid.trim() : uid,
    displayName,
    country,
    balance,
    totalProfit,
    totalTurnover,
    wins,
    losses,
    isPublicLeaderboard: true,
    createdAtMs: parseFirestoreTimestampMs(raw.createdAt),
    updatedAtMs: parseFirestoreTimestampMs(raw.updatedAt),
  };
}

function parseQuotexTradeDoc(
  id: string,
  uid: string,
  raw: Record<string, unknown> | undefined
): QuotexTradeDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const amount = typeof raw.amount === 'number' && Number.isFinite(raw.amount) ? roundUsd(raw.amount) : 0;
  const entryPrice = typeof raw.entryPrice === 'number' && Number.isFinite(raw.entryPrice) ? raw.entryPrice : 0;
  const exitPrice = typeof raw.exitPrice === 'number' && Number.isFinite(raw.exitPrice) ? raw.exitPrice : 0;
  if (amount <= 0 || entryPrice <= 0 || exitPrice <= 0) return null;

  const direction: QuotexTradeDirection = raw.direction === 'SELL' ? 'SELL' : 'BUY';
  const result: QuotexTradeResult =
    raw.result === 'WIN' ? 'WIN' : raw.result === 'LOSS' ? 'LOSS' : 'DRAW';
  const settledAt =
    typeof raw.settledAt === 'number' && Number.isFinite(raw.settledAt)
      ? Math.floor(raw.settledAt)
      : undefined;
  const createdAtMs = parseFirestoreTimestampMs(raw.createdAt) ?? settledAt ?? Date.now();

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : id,
    uid: typeof raw.uid === 'string' && raw.uid.trim() ? raw.uid.trim() : uid,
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
}

function parseDailyBalanceDoc(
  docKey: string,
  raw: Record<string, unknown> | undefined
): DailyBalanceDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const dateKey = typeof raw.dateKey === 'string' && raw.dateKey.trim() ? raw.dateKey.trim() : docKey;
  if (!/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(dateKey)) return null;

  return {
    dateKey,
    openingBalance:
      typeof raw.openingBalance === 'number' && Number.isFinite(raw.openingBalance)
        ? roundUsd(Math.max(0, raw.openingBalance))
        : 0,
    closingBalance:
      typeof raw.closingBalance === 'number' && Number.isFinite(raw.closingBalance)
        ? roundUsd(Math.max(0, raw.closingBalance))
        : 0,
    netPnl: typeof raw.netPnl === 'number' && Number.isFinite(raw.netPnl) ? roundUsd(raw.netPnl) : 0,
    tradesCount:
      typeof raw.tradesCount === 'number' && Number.isFinite(raw.tradesCount)
        ? Math.max(0, Math.floor(raw.tradesCount))
        : 0,
    createdAtMs: parseFirestoreTimestampMs(raw.createdAt),
    updatedAtMs: parseFirestoreTimestampMs(raw.updatedAt),
  };
}

function isSignedInMatchingUid(uid: string): boolean {
  const fbUser = auth.currentUser;
  return Boolean(fbUser && fbUser.uid === uid);
}

/**
 * Ensures `users/{uid}` exists ONLY if confirmed missing on Firestore server.
 * Never overwrites an existing document with initial/default state.
 */
export async function ensureQuotexUserInitialized(params: {
  uid: string;
  displayName: string;
  country?: string;
  seedInitialBalance?: number;
}): Promise<QuotexUserDoc | null> {
  if (!isSignedInMatchingUid(params.uid) || isFirestoreQuotaPaused()) {
    return null;
  }
  const docPath = `users/${params.uid}`;
  const userRef = doc(db, 'users', params.uid);

  try {
    const serverSnap = await getDocFromServer(userRef);
    if (serverSnap.exists()) {
      return parseQuotexUserDoc(params.uid, serverSnap.data() as Record<string, unknown>);
    }

    const cleanName = (params.displayName || 'Trader').trim().slice(0, 80) || 'Trader';
    const cleanCountry = (params.country || 'BD').trim().slice(0, 60) || 'BD';
    const initialBalance = roundUsd(Math.max(0, Number(params.seedInitialBalance ?? 0) || 0));

    return await runTransaction(db, async (tx) => {
      const txSnap = await tx.get(userRef);
      if (txSnap.exists()) {
        return parseQuotexUserDoc(params.uid, txSnap.data() as Record<string, unknown>);
      }
      const newDoc = {
        uid: params.uid,
        displayName: cleanName,
        country: cleanCountry,
        balance: initialBalance,
        totalProfit: 0,
        totalTurnover: 0,
        wins: 0,
        losses: 0,
        isPublicLeaderboard: true as const,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      tx.set(userRef, newDoc);
      return {
        uid: params.uid,
        displayName: cleanName,
        country: cleanCountry,
        balance: initialBalance,
        totalProfit: 0,
        totalTurnover: 0,
        wins: 0,
        losses: 0,
        isPublicLeaderboard: true,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

/**
 * Atomic Quotex-style LIVE trade settlement in a single Firestore `runTransaction`:
 * 1. Idempotency guard via `users/{uid}/trades/{tradeId}`
 * 2. Reads authoritative `users/{uid}` balance + UTC `dailyBalances/{YYYY-MM-DD}`
 * 3. Updates `users/{uid}` stats & balance, inserts immutable trade, updates ONLY today's UTC daily row
 */
export async function settleTradeAtomicallyInFirestore(
  params: Omit<AtomicTradeComputationInput, 'existingUser' | 'existingDailyBalance'>
): Promise<AtomicTradeComputationOutput | null> {
  if (!isSignedInMatchingUid(params.uid) || isFirestoreQuotaPaused()) {
    return null;
  }
  const tradeId = params.tradeId.trim();
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(tradeId)) {
    return null;
  }

  const settledAtMs =
    typeof params.settledAtMs === 'number' && Number.isFinite(params.settledAtMs) && params.settledAtMs > 0
      ? Math.floor(params.settledAtMs)
      : Date.now();
  const tmpComputation = computeAtomicQuotexSettlement({
    ...params,
    tradeId,
    settledAtMs,
    existingUser: null,
    existingDailyBalance: null,
  });

  const userRef = doc(db, 'users', params.uid);
  const tradeRef = doc(db, 'users', params.uid, 'trades', tradeId);
  const dailyRef = doc(db, 'users', params.uid, 'dailyBalances', tmpComputation.dateKey);

  try {
    return await runTransaction(db, async (tx) => {
      // Perform all reads strictly before writes
      const [userSnap, tradeSnap, dailySnap] = await Promise.all([
        tx.get(userRef),
        tx.get(tradeRef),
        tx.get(dailyRef),
      ]);

      const existingUser = userSnap.exists()
        ? parseQuotexUserDoc(params.uid, userSnap.data() as Record<string, unknown>)
        : null;
      const existingDailyBalance = dailySnap.exists()
        ? parseDailyBalanceDoc(tmpComputation.dateKey, dailySnap.data() as Record<string, unknown>)
        : null;

      if (tradeSnap.exists()) {
        const existingTrade = parseQuotexTradeDoc(
          tradeId,
          params.uid,
          tradeSnap.data() as Record<string, unknown>
        );
        if (existingTrade && existingUser) {
          return {
            dateKey: tmpComputation.dateKey,
            result: existingTrade.result,
            pnl: existingTrade.pnl,
            newBalance: existingUser.balance,
            nextUser: {
              uid: existingUser.uid,
              displayName: existingUser.displayName,
              country: existingUser.country,
              balance: existingUser.balance,
              totalProfit: existingUser.totalProfit,
              totalTurnover: existingUser.totalTurnover,
              wins: existingUser.wins,
              losses: existingUser.losses,
              isPublicLeaderboard: true,
            },
            nextTrade: existingTrade,
            nextDailyBalance: existingDailyBalance
              ? {
                  dateKey: existingDailyBalance.dateKey,
                  openingBalance: existingDailyBalance.openingBalance,
                  closingBalance: existingDailyBalance.closingBalance,
                  netPnl: existingDailyBalance.netPnl,
                  tradesCount: existingDailyBalance.tradesCount,
                }
              : tmpComputation.nextDailyBalance,
          };
        }
        return null;
      }

      const effectiveExistingUser =
        existingUser &&
        existingUser.balance === 0 &&
        existingUser.wins === 0 &&
        existingUser.losses === 0 &&
        existingUser.totalTurnover === 0 &&
        typeof params.seedInitialBalance === 'number' &&
        Number.isFinite(params.seedInitialBalance) &&
        params.seedInitialBalance > 0
          ? {
              ...existingUser,
              balance: roundUsd(params.seedInitialBalance),
            }
          : existingUser;

      const settled = computeAtomicQuotexSettlement({
        ...params,
        tradeId,
        settledAtMs,
        existingUser: effectiveExistingUser,
        existingDailyBalance,
      });

      if (!userSnap.exists()) {
        tx.set(userRef, {
          uid: settled.nextUser.uid,
          displayName: settled.nextUser.displayName,
          country: settled.nextUser.country,
          balance: settled.nextUser.balance,
          totalProfit: settled.nextUser.totalProfit,
          totalTurnover: settled.nextUser.totalTurnover,
          wins: settled.nextUser.wins,
          losses: settled.nextUser.losses,
          isPublicLeaderboard: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(userRef, {
          displayName: settled.nextUser.displayName,
          country: settled.nextUser.country,
          balance: settled.nextUser.balance,
          totalProfit: settled.nextUser.totalProfit,
          totalTurnover: settled.nextUser.totalTurnover,
          wins: settled.nextUser.wins,
          losses: settled.nextUser.losses,
          isPublicLeaderboard: true,
          updatedAt: serverTimestamp(),
        });
      }

      // Omit client-only `createdAtMs`; Firestore rules require exact allowed schema + serverTimestamp()
      const { createdAtMs: _omitCreatedAtMs, ...firestoreTradeFields } = settled.nextTrade;
      tx.set(tradeRef, {
        ...firestoreTradeFields,
        createdAt: serverTimestamp(),
      });

      if (!dailySnap.exists()) {
        tx.set(dailyRef, {
          dateKey: settled.nextDailyBalance.dateKey,
          openingBalance: settled.nextDailyBalance.openingBalance,
          closingBalance: settled.nextDailyBalance.closingBalance,
          netPnl: settled.nextDailyBalance.netPnl,
          tradesCount: settled.nextDailyBalance.tradesCount,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(dailyRef, {
          closingBalance: settled.nextDailyBalance.closingBalance,
          netPnl: settled.nextDailyBalance.netPnl,
          tradesCount: settled.nextDailyBalance.tradesCount,
          updatedAt: serverTimestamp(),
        });
      }

      return settled;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}/trades/${tradeId}`);
  }
}

/**
 * Atomically adjusts `users/{uid}.balance` for wallet mutations (withdrawals, admin deposit approvals, refunds)
 * without altering leaderboard profit/wins/losses/turnover.
 */
export async function applyWalletDeltaToQuotexUser(params: {
  uid: string;
  deltaUsd: number;
  displayName?: string;
  country?: string;
}): Promise<number | null> {
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== params.uid || isFirestoreQuotaPaused()) {
    return null;
  }
  const delta = roundUsd(Number(params.deltaUsd) || 0);
  const userRef = doc(db, 'users', params.uid);
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) {
        if (delta <= 0) return null;
        const nextBalance = roundUsd(Math.max(0, delta));
        tx.set(userRef, {
          uid: params.uid,
          displayName: (params.displayName || 'Trader').trim().slice(0, 80) || 'Trader',
          country: (params.country || 'BD').trim().slice(0, 60) || 'BD',
          balance: nextBalance,
          totalProfit: 0,
          totalTurnover: 0,
          wins: 0,
          losses: 0,
          isPublicLeaderboard: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return nextBalance;
      }
      const existing = parseQuotexUserDoc(params.uid, snap.data() as Record<string, unknown>);
      const baseBalance = existing?.balance ?? 0;
      const nextBalance = roundUsd(Math.max(0, baseBalance + delta));
      tx.update(userRef, {
        balance: nextBalance,
        updatedAt: serverTimestamp(),
      });
      return nextBalance;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }
}

/**
 * Sets `users/{targetUid}.balance` atomically from admin or authoritative wallet sync.
 */
export async function syncAuthoritativeBalanceToQuotexUser(params: {
  targetUid: string;
  balance: number;
}): Promise<boolean> {
  const fbUser = auth.currentUser;
  if (!fbUser || (fbUser.uid !== params.targetUid && !fbUser.emailVerified)) return false;
  const userRef = doc(db, 'users', params.targetUid);
  const nextBalance = roundUsd(Math.max(0, Number(params.balance) || 0));
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) return false;
      tx.update(userRef, {
        balance: nextBalance,
        updatedAt: serverTimestamp(),
      });
      return true;
    });
  } catch {
    return false;
  }
}

export function subscribeQuotexUserRealtime(
  uid: string,
  onDoc: (userDoc: QuotexUserDoc) => void,
  onServerConfirmedMissing?: () => void
): Unsubscribe {
  if (!isSignedInMatchingUid(uid)) {
    return () => {};
  }
  const userRef = doc(db, 'users', uid);
  let missingReported = false;
  return onSnapshot(
    userRef,
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.exists()) {
        const parsed = parseQuotexUserDoc(uid, snap.data() as Record<string, unknown>);
        if (parsed) {
          missingReported = false;
          onDoc(parsed);
        }
        return;
      }
      if (!snap.metadata.fromCache && !missingReported) {
        missingReported = true;
        onServerConfirmedMissing?.();
      }
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, `users/${uid}`);
    }
  );
}

export function subscribeQuotexTradesRealtime(
  uid: string,
  onTrades: (trades: QuotexTradeDoc[]) => void
): Unsubscribe {
  if (!isSignedInMatchingUid(uid)) {
    return () => {};
  }
  const path = `users/${uid}/trades`;
  const q = query(collection(db, 'users', uid, 'trades'), orderBy('createdAt', 'desc'), limit(80));
  return onSnapshot(
    q,
    (snap) => {
      const out: QuotexTradeDoc[] = [];
      for (const d of snap.docs) {
        const item = parseQuotexTradeDoc(d.id, uid, d.data() as Record<string, unknown>);
        if (item) out.push(item);
      }
      out.sort((a, b) => (b.settledAt ?? b.createdAtMs) - (a.settledAt ?? a.createdAtMs));
      onTrades(out);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeDailyBalancesRealtime(
  uid: string,
  onDailyBalances: (rows: DailyBalanceDoc[]) => void
): Unsubscribe {
  if (!isSignedInMatchingUid(uid)) {
    return () => {};
  }
  const path = `users/${uid}/dailyBalances`;
  const q = query(
    collection(db, 'users', uid, 'dailyBalances'),
    orderBy('dateKey', 'desc'),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const out: DailyBalanceDoc[] = [];
      for (const d of snap.docs) {
        const item = parseDailyBalanceDoc(d.id, d.data() as Record<string, unknown>);
        if (item) out.push(item);
      }
      out.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
      onDailyBalances(out);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeQuotexLeaderboardRealtime(
  onUsers: (users: QuotexUserDoc[]) => void
): Unsubscribe {
  const q = query(collection(db, 'users'), where('isPublicLeaderboard', '==', true), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const out: QuotexUserDoc[] = [];
      for (const d of snap.docs) {
        const parsed = parseQuotexUserDoc(d.id, d.data() as Record<string, unknown>);
        if (parsed) out.push(parsed);
      }
      onUsers(out);
    },
    () => {
      // Non-fatal: fallback to REST leaderboard on transient public listener issues
    }
  );
}
