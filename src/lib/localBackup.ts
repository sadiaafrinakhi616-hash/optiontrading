import type {
  AccountMode,
  ActiveTrade,
  ClosedTrade,
  CryptoDepositRequest,
  CryptoWithdrawalRequest,
  WalletTransaction,
} from '../shared/trading';
import type { DailyBalanceDoc, QuotexUserDoc } from '../shared/quotexPersistence';
import { canonicalizeEmail } from '../shared/auth';

const LOCAL_STORAGE_PREFIX = 'ot_user_ledger_backup_v1:';
const EMAIL_INDEX_PREFIX = 'ot_user_email_index_v1:';
const PENDING_CLOUD_SYNC_PREFIX = 'ot_pending_cloud_trade_sync_v1:';
const IDB_NAME = 'ot_trading_backup_db';
const IDB_STORE = 'user_ledgers';
const IDB_VERSION = 1;

export interface PendingCloudTradeSyncItem {
  trade: ClosedTrade;
  stakeAlreadyDeducted: boolean;
  seedInitialBalance: number;
  queuedAt: number;
}

export interface UserLedgerBackup {
  userId: string;
  email?: string;
  displayName: string;
  country: string;
  activeMode: AccountMode;
  demoBalance: number;
  liveBalance: number;
  activeTrades: ActiveTrade[];
  closedTrades: ClosedTrade[];
  transactions: WalletTransaction[];
  dailyBalances: DailyBalanceDoc[];
  recentDeposits: CryptoDepositRequest[];
  recentWithdrawals: CryptoWithdrawalRequest[];
  stats?: {
    totalProfit: number;
    totalTurnover: number;
    wins: number;
    losses: number;
  };
  ledgerUpdatedAt: number;
  savedAt: number;
}

function normalizeEmailKey(email?: string | null): string {
  if (!email || typeof email !== 'string') return '';
  return canonicalizeEmail(email);
}

function openBackupDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'storageKey' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeToIndexedDb(storageKey: string, payload: UserLedgerBackup): Promise<void> {
  const db = await openBackupDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ storageKey, ...payload });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Non-fatal
  } finally {
    try {
      db.close();
    } catch {
      // Ignore
    }
  }
}

async function readFromIndexedDb(storageKey: string): Promise<UserLedgerBackup | null> {
  const db = await openBackupDb();
  if (!db) return null;
  try {
    return await new Promise<UserLedgerBackup | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(storageKey);
      req.onsuccess = () => {
        const val = req.result as (UserLedgerBackup & { storageKey?: string }) | undefined;
        if (!val || typeof val !== 'object') {
          resolve(null);
          return;
        }
        resolve(val);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    try {
      db.close();
    } catch {
      // Ignore
    }
  }
}

function getBackupKeys(userId?: string | null, email?: string | null): string[] {
  const keys: string[] = [];
  const cleanEmail = normalizeEmailKey(email);
  if (cleanEmail) keys.push(`email:${cleanEmail}`);
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  if (cleanId) keys.push(`uid:${cleanId}`);
  return keys;
}

export function saveUserLedgerBackup(backup: UserLedgerBackup): void {
  if (typeof window === 'undefined') return;
  const keys = getBackupKeys(backup.userId, backup.email);
  if (keys.length === 0) return;

  const trimmed: UserLedgerBackup = {
    ...backup,
    activeTrades: backup.activeTrades.slice(0, 100),
    closedTrades: backup.closedTrades.slice(0, 400),
    transactions: backup.transactions.slice(0, 250),
    dailyBalances: backup.dailyBalances.slice(0, 90),
    recentDeposits: backup.recentDeposits.slice(0, 250),
    recentWithdrawals: backup.recentWithdrawals.slice(0, 250),
    savedAt: Date.now(),
  };

  const serialized = JSON.stringify(trimmed);
  for (const key of keys) {
    try {
      window.localStorage.setItem(`${LOCAL_STORAGE_PREFIX}${key}`, serialized);
    } catch {
      // Ignore quota errors
    }
    void writeToIndexedDb(key, trimmed);
  }

  const cleanEmail = normalizeEmailKey(backup.email);
  if (cleanEmail && backup.userId) {
    try {
      window.localStorage.setItem(`${EMAIL_INDEX_PREFIX}${cleanEmail}`, backup.userId);
    } catch {
      // Ignore
    }
  }
}

export function loadUserLedgerBackupSync(params: {
  userId?: string | null;
  email?: string | null;
}): UserLedgerBackup | null {
  if (typeof window === 'undefined') return null;
  const keys = getBackupKeys(params.userId, params.email);
  let best: UserLedgerBackup | null = null;

  for (const key of keys) {
    try {
      const raw = window.localStorage.getItem(`${LOCAL_STORAGE_PREFIX}${key}`);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as UserLedgerBackup;
      if (!parsed || typeof parsed !== 'object') continue;
      if (
        !best ||
        (parsed.ledgerUpdatedAt ?? 0) > (best.ledgerUpdatedAt ?? 0) ||
        ((parsed.ledgerUpdatedAt ?? 0) === (best.ledgerUpdatedAt ?? 0) &&
          (parsed.closedTrades?.length ?? 0) > (best.closedTrades?.length ?? 0))
      ) {
        best = parsed;
      }
    } catch {
      // Ignore corrupt backup entries
    }
  }

  return best;
}

export async function loadUserLedgerBackupAsync(params: {
  userId?: string | null;
  email?: string | null;
}): Promise<UserLedgerBackup | null> {
  let best = loadUserLedgerBackupSync(params);
  const keys = getBackupKeys(params.userId, params.email);
  for (const key of keys) {
    const idbEntry = await readFromIndexedDb(key);
    if (!idbEntry) continue;
    if (
      !best ||
      (idbEntry.ledgerUpdatedAt ?? 0) > (best.ledgerUpdatedAt ?? 0) ||
      ((idbEntry.ledgerUpdatedAt ?? 0) === (best.ledgerUpdatedAt ?? 0) &&
        (idbEntry.closedTrades?.length ?? 0) > (best.closedTrades?.length ?? 0))
    ) {
      best = idbEntry;
    }
  }
  return best;
}

export function buildQuotexUserFromBackup(backup: UserLedgerBackup): QuotexUserDoc {
  return {
    uid: backup.userId,
    ...(backup.email ? { email: backup.email } : {}),
    emailVerified: Boolean(backup.email),
    displayName: backup.displayName || 'Trader',
    country: backup.country || 'BD',
    balance: backup.liveBalance,
    totalProfit: backup.stats?.totalProfit ?? 0,
    totalTurnover: backup.stats?.totalTurnover ?? 0,
    wins: backup.stats?.wins ?? 0,
    losses: backup.stats?.losses ?? 0,
    isPublicLeaderboard: true,
    createdAtMs: backup.savedAt,
    updatedAtMs: backup.ledgerUpdatedAt || backup.savedAt,
  };
}

export function loadPendingCloudTradeSync(params: {
  userId?: string | null;
  email?: string | null;
}): PendingCloudTradeSyncItem[] {
  if (typeof window === 'undefined') return [];
  const keys = getBackupKeys(params.userId, params.email);
  const byId = new Map<string, PendingCloudTradeSyncItem>();
  for (const key of keys) {
    try {
      const raw = window.localStorage.getItem(`${PENDING_CLOUD_SYNC_PREFIX}${key}`);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) continue;
      for (const entry of parsed) {
        if (!entry || typeof entry !== 'object') continue;
        const item = entry as Partial<PendingCloudTradeSyncItem>;
        if (!item.trade || typeof item.trade.id !== 'string' || !item.trade.id) continue;
        const prev = byId.get(item.trade.id);
        if (!prev || (item.queuedAt ?? 0) >= prev.queuedAt) {
          byId.set(item.trade.id, {
            trade: item.trade,
            stakeAlreadyDeducted: Boolean(item.stakeAlreadyDeducted),
            seedInitialBalance:
              typeof item.seedInitialBalance === 'number' && Number.isFinite(item.seedInitialBalance)
                ? item.seedInitialBalance
                : 0,
            queuedAt: typeof item.queuedAt === 'number' ? item.queuedAt : Date.now(),
          });
        }
      }
    } catch {
      // Ignore corrupt queue entries
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.queuedAt - b.queuedAt);
}

export function enqueuePendingCloudTradeSync(params: {
  userId?: string | null;
  email?: string | null;
  item: PendingCloudTradeSyncItem;
}): void {
  if (typeof window === 'undefined') return;
  const keys = getBackupKeys(params.userId, params.email);
  if (keys.length === 0) return;
  const current = loadPendingCloudTradeSync({ userId: params.userId, email: params.email });
  const byId = new Map(current.map((entry) => [entry.trade.id, entry]));
  byId.set(params.item.trade.id, params.item);
  const nextList = Array.from(byId.values())
    .sort((a, b) => a.queuedAt - b.queuedAt)
    .slice(-100);
  const serialized = JSON.stringify(nextList);
  for (const key of keys) {
    try {
      window.localStorage.setItem(`${PENDING_CLOUD_SYNC_PREFIX}${key}`, serialized);
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function removePendingCloudTradeSync(params: {
  userId?: string | null;
  email?: string | null;
  tradeId: string;
}): void {
  if (typeof window === 'undefined') return;
  const keys = getBackupKeys(params.userId, params.email);
  if (keys.length === 0) return;
  const current = loadPendingCloudTradeSync({ userId: params.userId, email: params.email }).filter(
    (entry) => entry.trade.id !== params.tradeId
  );
  for (const key of keys) {
    try {
      if (current.length === 0) {
        window.localStorage.removeItem(`${PENDING_CLOUD_SYNC_PREFIX}${key}`);
      } else {
        window.localStorage.setItem(`${PENDING_CLOUD_SYNC_PREFIX}${key}`, JSON.stringify(current));
      }
    } catch {
      // Ignore storage errors
    }
  }
}
