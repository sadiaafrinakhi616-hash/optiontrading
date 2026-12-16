import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRealtimeSyncQueue,
  type RealtimePersistenceSnapshot,
  type SyncSessionStateInput,
} from './useRealtimePersistence.ts';
import type { CloudRestoredUserAccount } from '../shared/firestorePayload.ts';

function createSnapshot(
  overrides: Partial<RealtimePersistenceSnapshot> = {}
): RealtimePersistenceSnapshot {
  return {
    uid: 'usr-1',
    email: 'trader@example.com',
    displayName: 'Trader One',
    country: 'BD',
    cloudConfigured: true,
    accountMode: 'LIVE',
    demoBalance: 10000,
    liveBalance: 250,
    activeTrades: [],
    liveClosedTrades: [],
    approvedMethodIds: ['usdt_trc20'],
    deposits: [],
    withdrawals: [],
    ledgerUpdatedAt: 1700000000000,
    hasPendingTradeMutations: false,
    excludeTradeIds: [],
    localBackup: {
      userId: 'usr-1',
      email: 'trader@example.com',
      displayName: 'Trader One',
      country: 'BD',
      activeMode: 'LIVE',
      demoBalance: 10000,
      liveBalance: 250,
      activeTrades: [],
      closedTrades: [],
      transactions: [],
      dailyBalances: [],
      recentDeposits: [],
      recentWithdrawals: [],
      ledgerUpdatedAt: 1700000000000,
      savedAt: 1700000000000,
    },
    ...overrides,
  };
}

test('createRealtimeSyncQueue serializes overlapping ticks with mutex and coalesces resync', async () => {
  let now = 10_000;
  let releaseFirst!: () => void;
  const sessionCalls: SyncSessionStateInput[] = [];
  let callIndex = 0;

  const queue = createRealtimeSyncQueue({
    now: () => now,
    intervalMs: 1000,
    getSnapshot: () => createSnapshot({ demoBalance: callIndex === 0 ? 10000 : 9500 }),
    onSyncSessionState: async (input) => {
      sessionCalls.push(input);
      callIndex += 1;
      if (callIndex === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
      return {
        uid: input.uid,
        email: input.email ?? 'trader@example.com',
        fullName: input.displayName ?? 'Trader One',
        demoBalance: input.demoBalance ?? 10000,
        liveBalance: 250,
        activeMode: input.activeMode ?? 'LIVE',
        depositedMethodIds: [],
        ledgerUpdatedAt: input.ledgerUpdatedAt ?? 0,
      } satisfies CloudRestoredUserAccount;
    },
  });

  const firstFlush = queue.flushNow();
  // Second overlapping flush while first is still in flight
  now = 11_000;
  const secondFlush = queue.flushNow();

  assert.equal(sessionCalls.length, 1);
  releaseFirst();
  await Promise.all([firstFlush, secondFlush]);

  // Mutex allowed queued pass to execute once cleanly after first finished
  assert.equal(sessionCalls.length, 2);
  assert.equal(sessionCalls[0].demoBalance, 10000);
  assert.equal(sessionCalls[1].demoBalance, 9500);
});

test('createRealtimeSyncQueue protects in-flight live trades while maintaining 1-second heartbeat', async () => {
  let now = 50_000;
  const sessionCalls: SyncSessionStateInput[] = [];
  let pendingTradeMutation = true;

  const activeTrade = {
    id: 'trd-open-1',
    symbol: 'EURUSD_OTC' as const,
    pair: 'EUR/USD (OTC)',
    direction: 'UP' as const,
    amount: 25,
    payoutPercent: 85,
    entryPrice: 1.1,
    openedAt: 49_000,
    expiresAt: 79_000,
    durationSeconds: 30 as const,
    stakeDeducted: true,
  };

  const queue = createRealtimeSyncQueue({
    now: () => now,
    intervalMs: 1000,
    getSnapshot: () =>
      createSnapshot({
        activeTrades: [activeTrade],
        hasPendingTradeMutations: pendingTradeMutation,
        excludeTradeIds: ['trd-settled-old'],
      }),
    onSyncSessionState: async (input) => {
      sessionCalls.push(input);
      return {
        uid: input.uid,
        email: input.email ?? 'trader@example.com',
        fullName: input.displayName ?? 'Trader One',
        demoBalance: 10000,
        liveBalance: 225,
        activeMode: 'LIVE',
        depositedMethodIds: [],
        ledgerUpdatedAt: 1700000000000,
      };
    },
  });

  await queue.flushNow();
  assert.equal(sessionCalls.length, 1);
  // In-flight trade mutation: pendingLiveTrades must be omitted so it cannot overwrite atomic open/settle
  assert.equal(sessionCalls[0].pendingLiveTrades, undefined);
  assert.equal(sessionCalls[0].lastSeenAt, 50_000);

  // Once trade mutation completes 1s later, pendingLiveTrades & excludeTradeIds are included cleanly
  now = 51_000;
  pendingTradeMutation = false;
  await queue.flushNow();
  assert.equal(sessionCalls.length, 2);
  assert.equal(sessionCalls[1].pendingLiveTrades?.length, 1);
  assert.equal(sessionCalls[1].pendingLiveTrades?.[0]?.id, 'trd-open-1');
  assert.deepEqual(sessionCalls[1].excludeTradeIds, ['trd-settled-old']);
});

test('createRealtimeSyncQueue flushes dirty deposits, withdrawals, leaderboard, and resets on user switch', async () => {
  let now = 20_000;
  let currentUid = 'usr-a';
  let localSaves = 0;
  let depositSyncs = 0;
  let withdrawalSyncs = 0;
  let leaderboardSyncs = 0;

  const queue = createRealtimeSyncQueue({
    now: () => now,
    intervalMs: 1000,
    getSnapshot: () =>
      createSnapshot({
        uid: currentUid,
        deposits: [
          {
            id: 'dep-1',
            userId: currentUid,
            userName: 'Trader',
            userEmail: 'trader@example.com',
            methodId: 'usdt_trc20',
            network: 'USDT (TRC20)',
            walletAddress: 'T123',
            amount: 100,
            txHash: 'hash-1',
            status: 'APPROVED',
            createdAt: 1000,
          },
        ],
        withdrawals: [
          {
            id: 'wd-1',
            userId: currentUid,
            userName: 'Trader',
            userEmail: 'trader@example.com',
            methodId: 'usdt_trc20',
            network: 'USDT (TRC20)',
            destinationAddress: 'T999',
            amount: 20,
            status: 'PENDING',
            createdAt: 1500,
          },
        ],
        liveClosedTrades: [
          {
            id: 'cl-1',
            symbol: 'EURUSD_OTC',
            pair: 'EUR/USD (OTC)',
            direction: 'UP',
            amount: 10,
            payoutPercent: 85,
            entryPrice: 1.1,
            closePrice: 1.105,
            openedAt: 1000,
            expiresAt: 6000,
            settledAt: 6000,
            durationSeconds: 30,
            outcome: 'WON',
            totalReturn: 18.5,
            profitLoss: 8.5,
          },
        ],
      }),
    onBackupLocal: () => {
      localSaves += 1;
    },
    onSyncSessionState: async (input) => ({
      uid: input.uid,
      email: 'trader@example.com',
      fullName: 'Trader',
      demoBalance: 10000,
      liveBalance: 108.5,
      activeMode: 'LIVE',
      depositedMethodIds: [],
      ledgerUpdatedAt: 1700000000000,
    }),
    onSyncDeposits: async () => {
      depositSyncs += 1;
    },
    onSyncWithdrawals: async () => {
      withdrawalSyncs += 1;
    },
    onSyncLeaderboardDaily: async () => {
      leaderboardSyncs += 1;
    },
  });

  await queue.flushNow();
  assert.equal(localSaves, 1);
  assert.equal(depositSyncs, 1);
  assert.equal(withdrawalSyncs, 1);
  assert.equal(leaderboardSyncs, 1);

  // Next 1s tick with same state: no redundant batch or local saves
  now = 21_000;
  await queue.flushNow();
  assert.equal(localSaves, 1);
  assert.equal(depositSyncs, 1);
  assert.equal(withdrawalSyncs, 1);
  assert.equal(leaderboardSyncs, 1);

  // User switch resets signature trackers cleanly
  currentUid = 'usr-b';
  now = 22_000;
  await queue.flushNow();
  assert.equal(localSaves, 2);
  assert.equal(depositSyncs, 2);
  assert.equal(withdrawalSyncs, 2);
  assert.equal(leaderboardSyncs, 2);
});
