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

const LEGACY_STORAGE_PREFIXES = [
  'ot_user_ledger_backup_v1:',
  'ot_user_email_index_v1:',
  'ot_pending_cloud_trade_sync_v1:',
] as const;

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

// In-memory only retry queue for active session transient RPC retries (never persisted to localStorage)
const inMemoryPendingSyncMap = new Map<string, PendingCloudTradeSyncItem[]>();
let legacyPurged = false;

function purgeLegacyLocalLedgerStorage(): void {
  if (legacyPurged || typeof window === 'undefined') return;
  legacyPurged = true;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && LEGACY_STORAGE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors
  }
  try {
    if (typeof window.indexedDB !== 'undefined') {
      window.indexedDB.deleteDatabase('ot_trading_backup_db');
    }
  } catch {
    // Ignore IndexedDB delete errors
  }
}

function getSessionQueueKey(userId?: string | null, email?: string | null): string {
  const cleanEmail = email && typeof email === 'string' ? canonicalizeEmail(email) : '';
  if (cleanEmail) return `email:${cleanEmail}`;
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  return cleanId ? `uid:${cleanId}` : '';
}

/**
 * Single Source of Truth enforcement:
 * Live balances, trade history, and leaderboard state are NEVER saved to or restored from localStorage/IndexedDB.
 */
export function saveUserLedgerBackup(_backup: UserLedgerBackup): void {
  purgeLegacyLocalLedgerStorage();
}

export function loadUserLedgerBackupSync(_params: {
  userId?: string | null;
  email?: string | null;
}): UserLedgerBackup | null {
  purgeLegacyLocalLedgerStorage();
  return null;
}

export async function loadUserLedgerBackupAsync(_params: {
  userId?: string | null;
  email?: string | null;
}): Promise<UserLedgerBackup | null> {
  purgeLegacyLocalLedgerStorage();
  return null;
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
  purgeLegacyLocalLedgerStorage();
  const key = getSessionQueueKey(params.userId, params.email);
  if (!key) return [];
  const list = inMemoryPendingSyncMap.get(key) ?? [];
  return [...list].sort((a, b) => a.queuedAt - b.queuedAt);
}

export function enqueuePendingCloudTradeSync(params: {
  userId?: string | null;
  email?: string | null;
  item: PendingCloudTradeSyncItem;
}): void {
  const key = getSessionQueueKey(params.userId, params.email);
  if (!key) return;
  const current = inMemoryPendingSyncMap.get(key) ?? [];
  const byId = new Map(current.map((entry) => [entry.trade.id, entry]));
  byId.set(params.item.trade.id, params.item);
  inMemoryPendingSyncMap.set(
    key,
    Array.from(byId.values())
      .sort((a, b) => a.queuedAt - b.queuedAt)
      .slice(-100)
  );
}

export function removePendingCloudTradeSync(params: {
  userId?: string | null;
  email?: string | null;
  tradeId: string;
}): void {
  const key = getSessionQueueKey(params.userId, params.email);
  if (!key) return;
  const next = (inMemoryPendingSyncMap.get(key) ?? []).filter(
    (entry) => entry.trade.id !== params.tradeId
  );
  if (next.length === 0) {
    inMemoryPendingSyncMap.delete(key);
  } else {
    inMemoryPendingSyncMap.set(key, next);
  }
}

export function clearInMemoryPendingCloudTradeSync(): void {
  inMemoryPendingSyncMap.clear();
}
