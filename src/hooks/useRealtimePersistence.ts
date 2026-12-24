import { useCallback, useEffect, useRef } from 'react';
import type { UserLedgerBackup } from '../lib/localBackup';
import type { CloudRestoredUserAccount } from '../shared/firestorePayload';
import type {
  AccountMode,
  ActiveTrade,
  ClosedTrade,
  CryptoDepositRequest,
  CryptoWithdrawalRequest,
} from '../shared/trading';

export interface SyncSessionStateInput {
  uid: string;
  email?: string;
  displayName?: string;
  country?: string;
  activeMode?: AccountMode;
  demoBalance?: number;
  pendingLiveTrades?: readonly ActiveTrade[];
  depositedMethodIds?: readonly string[];
  ledgerUpdatedAt?: number;
  lastSeenAt?: number;
  excludeTradeIds?: readonly string[];
}

export interface RealtimePersistenceSnapshot {
  uid: string;
  email: string;
  displayName: string;
  country: string;
  cloudConfigured: boolean;
  accountMode: AccountMode;
  demoBalance: number;
  liveBalance: number;
  activeTrades: readonly ActiveTrade[];
  liveClosedTrades: readonly ClosedTrade[];
  approvedMethodIds: readonly string[];
  deposits: readonly CryptoDepositRequest[];
  withdrawals: readonly CryptoWithdrawalRequest[];
  ledgerUpdatedAt: number;
  hasPendingTradeMutations: boolean;
  excludeTradeIds: readonly string[];
  localBackup: UserLedgerBackup;
}

export interface RealtimeSyncQueueDeps {
  getSnapshot: () => RealtimePersistenceSnapshot | null;
  onBackupLocal?: (backup: UserLedgerBackup) => void;
  onSyncSessionState: (input: SyncSessionStateInput) => Promise<CloudRestoredUserAccount | null>;
  onSyncDeposits?: (uid: string, deposits: readonly CryptoDepositRequest[]) => Promise<void>;
  onSyncWithdrawals?: (uid: string, withdrawals: readonly CryptoWithdrawalRequest[]) => Promise<void>;
  onSyncLeaderboardDaily?: (params: {
    uid: string;
    displayName: string;
    country: string;
    liveClosedTrades: readonly ClosedTrade[];
    nowMs: number;
  }) => Promise<void>;
  onSessionSynced?: (saved: CloudRestoredUserAccount, sent: SyncSessionStateInput) => void;
  intervalMs?: number;
  now?: () => number;
}

function buildLocalBackupSig(backup: UserLedgerBackup): string {
  return [
    backup.userId,
    backup.activeMode,
    backup.demoBalance,
    backup.liveBalance,
    backup.activeTrades.map((t) => t.id).join(','),
    backup.closedTrades.length,
    backup.transactions.length,
    backup.dailyBalances.length,
    backup.recentDeposits.map((d) => `${d.id}:${d.status}`).join(','),
    backup.recentWithdrawals.map((w) => `${w.id}:${w.status}`).join(','),
    backup.ledgerUpdatedAt,
  ].join('|');
}

export function createRealtimeSyncQueue(deps: RealtimeSyncQueueDeps) {
  const intervalMs = Math.max(1000, deps.intervalMs ?? 30000);
  const nowFn = deps.now ?? (() => Date.now());

  let timer: ReturnType<typeof setInterval> | null = null;
  let activeOwnerUid: string | null = null;
  let isSyncing = false;
  let resyncRequested = false;
  let activePromise: Promise<void> | null = null;

  let lastLocalBackupSig = '';
  let lastSessionSig = '';
  let lastDepositsSig = '';
  let lastWithdrawalsSig = '';
  let lastLeaderboardSig = '';
  let lastHeartbeatSentAt = 0;

  const resetTrackers = (uid: string) => {
    activeOwnerUid = uid;
    lastLocalBackupSig = '';
    lastSessionSig = '';
    lastDepositsSig = '';
    lastWithdrawalsSig = '';
    lastLeaderboardSig = '';
    lastHeartbeatSentAt = 0;
  };

  const runSinglePass = async (): Promise<void> => {
    const snap = deps.getSnapshot();
    if (!snap || !snap.uid) return;

    if (activeOwnerUid !== snap.uid) {
      resetTrackers(snap.uid);
    }

    const nowMs = nowFn();

    // 1) Immediate, non-blocking local IndexedDB + localStorage backup on change
    if (deps.onBackupLocal) {
      const localSig = buildLocalBackupSig(snap.localBackup);
      if (localSig !== lastLocalBackupSig) {
        try {
          deps.onBackupLocal(snap.localBackup);
          lastLocalBackupSig = localSig;
        } catch {
          // Non-fatal
        }
      }
    }

    if (!snap.cloudConfigured) {
      return;
    }

    // 2) Non-blocking 1-second Supabase session heartbeat + monotonic non-live_balance state sync
    const livePendingSig =
      snap.accountMode === 'LIVE' && !snap.hasPendingTradeMutations
        ? snap.activeTrades.map((t) => `${t.id}:${t.expiresAt}`).join(',')
        : 'IN_FLIGHT';
    const sessionSig = [
      snap.uid,
      snap.accountMode,
      snap.demoBalance,
      livePendingSig,
      snap.approvedMethodIds.join(','),
      snap.ledgerUpdatedAt,
    ].join('|');

    const isTabHidden =
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    // Keep idle last_seen_at heartbeats sparse (5 min) and pause while hidden so Postgres WAL
    // doesn't broadcast profiles updates every 30s to every open user/admin tab.
    const heartbeatDue =
      !isTabHidden && (lastHeartbeatSentAt === 0 || nowMs - lastHeartbeatSentAt >= 300_000);
    if (sessionSig !== lastSessionSig || heartbeatDue) {
      const payload: SyncSessionStateInput = {
        uid: snap.uid,
        email: snap.email || undefined,
        displayName: snap.displayName || undefined,
        country: snap.country || undefined,
        activeMode: snap.accountMode,
        demoBalance: snap.demoBalance,
        ...(snap.accountMode === 'LIVE' && !snap.hasPendingTradeMutations
          ? {
              pendingLiveTrades: snap.activeTrades,
              excludeTradeIds: snap.excludeTradeIds,
            }
          : {}),
        depositedMethodIds: snap.approvedMethodIds,
        ledgerUpdatedAt: snap.ledgerUpdatedAt,
        lastSeenAt: nowMs,
      };
      try {
        const saved = await deps.onSyncSessionState(payload);
        lastHeartbeatSentAt = nowMs;
        if (saved) {
          if (!snap.hasPendingTradeMutations) {
            lastSessionSig = sessionSig;
          }
          deps.onSessionSynced?.(saved, payload);
        }
      } catch {
        // Non-fatal; will retry automatically on next scheduled sync
      }
    }

    // 3) Flush dirty deposit / withdrawal / daily leaderboard batches safely
    if (deps.onSyncDeposits && snap.deposits.length > 0) {
      const depositsSig = snap.deposits
        .map((d) => `${d.id}:${d.status}:${d.txHash}:${d.reviewedAt ?? 0}`)
        .join('|');
      if (depositsSig !== lastDepositsSig) {
        try {
          await deps.onSyncDeposits(snap.uid, snap.deposits);
          lastDepositsSig = depositsSig;
        } catch {
          // Retry on next tick
        }
      }
    }

    if (deps.onSyncWithdrawals && snap.withdrawals.length > 0) {
      const withdrawalsSig = snap.withdrawals
        .map((w) => `${w.id}:${w.status}:${w.reviewedAt ?? 0}`)
        .join('|');
      if (withdrawalsSig !== lastWithdrawalsSig) {
        try {
          await deps.onSyncWithdrawals(snap.uid, snap.withdrawals);
          lastWithdrawalsSig = withdrawalsSig;
        } catch {
          // Retry on next tick
        }
      }
    }

    if (deps.onSyncLeaderboardDaily && snap.liveClosedTrades.length > 0) {
      const latestTrade = snap.liveClosedTrades[0];
      const leaderboardSig = `${snap.uid}:${snap.liveClosedTrades.length}:${latestTrade?.id ?? ''}:${snap.displayName}:${snap.country}`;
      if (leaderboardSig !== lastLeaderboardSig) {
        try {
          await deps.onSyncLeaderboardDaily({
            uid: snap.uid,
            displayName: snap.displayName,
            country: snap.country,
            liveClosedTrades: snap.liveClosedTrades,
            nowMs,
          });
          lastLeaderboardSig = leaderboardSig;
        } catch {
          // Retry on next tick
        }
      }
    }
  };

  const triggerPass = (): Promise<void> => {
    if (isSyncing) {
      resyncRequested = true;
      return activePromise ?? Promise.resolve();
    }
    isSyncing = true;
    const promise = (async () => {
      try {
        do {
          resyncRequested = false;
          await runSinglePass();
        } while (resyncRequested);
      } finally {
        isSyncing = false;
        activePromise = null;
      }
    })();
    activePromise = promise;
    return promise;
  };

  const start = () => {
    if (timer !== null) return;
    void triggerPass();
    timer = setInterval(() => {
      void triggerPass();
    }, intervalMs);
  };

  const stop = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const flushNow = () => triggerPass();

  const reset = () => {
    activeOwnerUid = null;
    lastLocalBackupSig = '';
    lastSessionSig = '';
    lastDepositsSig = '';
    lastWithdrawalsSig = '';
    lastLeaderboardSig = '';
    lastHeartbeatSentAt = 0;
  };

  return {
    start,
    stop,
    flushNow,
    reset,
    isRunning: () => timer !== null,
  };
}

export interface UseRealtimePersistenceOptions extends RealtimeSyncQueueDeps {
  enabled: boolean;
}

export function useRealtimePersistence(options: UseRealtimePersistenceOptions): {
  flushNow: () => Promise<void>;
} {
  const latestOptionsRef = useRef(options);
  latestOptionsRef.current = options;

  const queueRef = useRef<ReturnType<typeof createRealtimeSyncQueue> | null>(null);
  if (!queueRef.current) {
    queueRef.current = createRealtimeSyncQueue({
      getSnapshot: () => latestOptionsRef.current.getSnapshot(),
      onBackupLocal: (backup) => latestOptionsRef.current.onBackupLocal?.(backup),
      onSyncSessionState: (input) => latestOptionsRef.current.onSyncSessionState(input),
      onSyncDeposits: (uid, deposits) =>
        latestOptionsRef.current.onSyncDeposits
          ? latestOptionsRef.current.onSyncDeposits(uid, deposits)
          : Promise.resolve(),
      onSyncWithdrawals: (uid, withdrawals) =>
        latestOptionsRef.current.onSyncWithdrawals
          ? latestOptionsRef.current.onSyncWithdrawals(uid, withdrawals)
          : Promise.resolve(),
      onSyncLeaderboardDaily: (params) =>
        latestOptionsRef.current.onSyncLeaderboardDaily
          ? latestOptionsRef.current.onSyncLeaderboardDaily(params)
          : Promise.resolve(),
      onSessionSynced: (saved, sent) => latestOptionsRef.current.onSessionSynced?.(saved, sent),
      intervalMs: options.intervalMs ?? 30000,
    });
  }

  useEffect(() => {
    const queue = queueRef.current;
    if (!queue) return;

    if (!options.enabled) {
      queue.stop();
      queue.reset();
      return;
    }

    queue.start();

    const handlePageHideOrUnload = () => {
      const snap = latestOptionsRef.current.getSnapshot();
      if (snap && latestOptionsRef.current.onBackupLocal) {
        try {
          latestOptionsRef.current.onBackupLocal(snap.localBackup);
        } catch {
          // Non-fatal
        }
      }
      void queue.flushNow();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', handlePageHideOrUnload);
      window.addEventListener('beforeunload', handlePageHideOrUnload);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', handlePageHideOrUnload);
        window.removeEventListener('beforeunload', handlePageHideOrUnload);
      }
      queue.stop();
    };
  }, [options.enabled]);

  const flushNow = useCallback(async () => {
    if (!queueRef.current) return;
    await queueRef.current.flushNow();
  }, []);

  return { flushNow };
}
