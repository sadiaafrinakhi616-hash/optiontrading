import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('mergeCloudUserAccountIntoLocal and mergeCloudUserSubcollectionsIntoLocal protect active live balances and preserve history', async () => {
  const prevDataDir = process.env.OT_DATA_DIR;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-auth-merge-test-'));
  process.env.OT_DATA_DIR = tmpDir;

  try {
    const authStore = await import('./authStore');
    authStore.reloadUsersFromDisk();

    const user = authStore.createUser({
      fullName: 'Cloud Sync Trader',
      email: 'cloudsync@example.com',
      password: 'Password123!',
      country: 'Bangladesh',
    });

    // 1. Fresh account ($0 untouched live) adopts non-zero cloud balance even with older/zero timestamp
    const adopted = authStore.mergeCloudUserAccountIntoLocal(
      user,
      {
        demoBalance: 9500,
        liveBalance: 750,
        activeMode: 'LIVE',
        ledgerUpdatedAt: 1000,
      },
      { save: false }
    );
    assert.equal(adopted, true);
    assert.equal(user.account.live.balance, 750);
    assert.equal(user.account.demo.balance, 9500);
    assert.equal(user.account.activeMode, 'LIVE');
    assert.equal(user.account.ledgerUpdatedAt, 1000);

    // 2. Stale $0 cloud snapshot with no local live debit/trade activity must NOT zero out active $750 live balance
    const clobbered = authStore.mergeCloudUserAccountIntoLocal(
      user,
      {
        demoBalance: 10000,
        liveBalance: 0,
        activeMode: 'DEMO',
        ledgerUpdatedAt: 5000,
      },
      { save: false }
    );
    assert.equal(clobbered, true);
    assert.equal(user.account.live.balance, 750);
    assert.equal(user.account.demo.balance, 10000);
    assert.equal(user.account.ledgerUpdatedAt, 5000);

    // 3. Subcollection merge restores financial transactions and upgrades PENDING -> COMPLETED without duplicates
    user.account.live.transactions.push({
      id: 'tx-pending-1',
      type: 'DEPOSIT',
      amount: 250,
      balanceAfter: 0,
      methodOrAsset: 'Live Deposit',
      status: 'PENDING',
      timestamp: 2000,
      note: 'Pending review',
      requestId: 'dep-1',
    });

    const subChanged = authStore.mergeCloudUserSubcollectionsIntoLocal(
      user,
      {
        transactions: [
          {
            id: 'tx-pending-1',
            type: 'DEPOSIT',
            amount: 250,
            balanceAfter: 250,
            methodOrAsset: 'Live Deposit',
            status: 'COMPLETED',
            timestamp: 2000,
            note: 'Approved by Admin',
            requestId: 'dep-1',
          },
          {
            id: 'tx-new-2',
            type: 'WITHDRAWAL',
            amount: -100,
            balanceAfter: 150,
            methodOrAsset: 'Live Withdrawal',
            status: 'COMPLETED',
            timestamp: 3000,
            note: 'TRC20 payout',
            requestId: 'wd-1',
          },
        ],
        demoClosedTrades: [],
        liveClosedTrades: [
          {
            id: 'tr-live-1',
            symbol: 'EURUSD_OTC',
            pair: 'EUR/USD (OTC)',
            direction: 'UP',
            amount: 50,
            payoutPercent: 92,
            entryPrice: 1.09,
            closePrice: 1.092,
            openedAt: 4000,
            expiresAt: 34000,
            settledAt: 34000,
            durationSeconds: 30,
            outcome: 'WON',
            profitLoss: 46,
            totalReturn: 96,
          },
        ],
      },
      { save: true }
    );
    assert.equal(subChanged, true);
    assert.equal(user.account.live.transactions.length, 2);
    assert.equal(
      user.account.live.transactions.find((t) => t.id === 'tx-pending-1')?.status,
      'COMPLETED'
    );
    assert.equal(user.account.live.closedTrades.length, 1);

    // Confirm reload from temp disk retains merged subcollection history
    authStore.reloadUsersFromDisk();
    const reloaded = authStore.findUserById(user.id);
    assert.ok(reloaded);
    assert.equal(reloaded.account.live.transactions.length, 2);
    assert.equal(reloaded.account.live.closedTrades.length, 1);

    // 4. touchUserLedger advances strictly monotonically even within the same millisecond
    const beforeTouch = reloaded.account.ledgerUpdatedAt ?? 0;
    authStore.touchUserLedger(reloaded.account, beforeTouch);
    assert.equal(reloaded.account.ledgerUpdatedAt, beforeTouch + 1);
    authStore.touchUserLedger(reloaded.account, beforeTouch);
    assert.equal(reloaded.account.ledgerUpdatedAt, beforeTouch + 2);

    // 5. Subcollections-first hydration allows $0 live balance after real settled live losses,
    //    and pendingLiveTradesJson restores active trades while excluding already-settled IDs.
    const lossUser = authStore.createUser({
      fullName: 'Loss Reset Trader',
      email: 'lossreset@example.com',
      password: 'Password123!',
      country: 'Bangladesh',
    });
    lossUser.account.live.balance = 5000;
    lossUser.account.ledgerUpdatedAt = 10_000;

    const nowMs = 1_700_000_000_000;
    const fiveLosses = Array.from({ length: 5 }, (_, idx) => ({
      id: `tr-loss-${idx}`,
      symbol: 'EURUSD_OTC' as const,
      pair: 'EUR/USD (OTC)',
      direction: 'UP' as const,
      amount: 1000,
      payoutPercent: 92,
      entryPrice: 1.09,
      closePrice: 1.089,
      openedAt: nowMs + idx * 1000,
      expiresAt: nowMs + idx * 1000 + 30_000,
      settledAt: nowMs + idx * 1000 + 30_000,
      durationSeconds: 30 as const,
      outcome: 'LOST' as const,
      profitLoss: -1000,
      totalReturn: 0,
    }));

    authStore.mergeCloudUserSubcollectionsIntoLocal(
      lossUser,
      {
        transactions: [],
        demoClosedTrades: [],
        liveClosedTrades: fiveLosses,
      },
      { save: false }
    );

    const pendingPayload = JSON.stringify([
      // Already settled -> must be filtered out
      {
        id: 'tr-loss-0',
        symbol: 'EURUSD_OTC',
        pair: 'EUR/USD (OTC)',
        direction: 'UP',
        amount: 1000,
        payoutPercent: 92,
        entryPrice: 1.09,
        openedAt: nowMs,
        expiresAt: nowMs + 30_000,
        durationSeconds: 30,
      },
      // Still open -> must restore
      {
        id: 'tr-open-next',
        symbol: 'GBPUSD_OTC',
        pair: 'GBP/USD (OTC)',
        direction: 'DOWN',
        amount: 250,
        payoutPercent: 92,
        entryPrice: 1.27,
        openedAt: nowMs + 90_000,
        expiresAt: nowMs + 150_000,
        durationSeconds: 60,
      },
    ]);

    const acceptedZeroAfterLoss = authStore.mergeCloudUserAccountIntoLocal(
      lossUser,
      {
        demoBalance: 10000,
        liveBalance: 0,
        activeMode: 'LIVE',
        ledgerUpdatedAt: 20_000,
        pendingLiveTradesJson: pendingPayload,
      },
      { save: false }
    );
    assert.equal(acceptedZeroAfterLoss, true);
    assert.equal(lossUser.account.live.balance, 0);
    assert.equal(lossUser.account.live.activeTrades.length, 1);
    assert.equal(lossUser.account.live.activeTrades[0].id, 'tr-open-next');

    // 6. >400 closedTrades sort newest-first and retain newest 400 items
    const sortedUser = authStore.createUser({
      fullName: 'Cap Sort Trader',
      email: 'capsort@example.com',
      password: 'Password123!',
      country: 'Bangladesh',
    });
    const trades420 = Array.from({ length: 420 }, (_, idx) => ({
      id: `tr-seq-${idx}`,
      symbol: 'EURUSD_OTC' as const,
      pair: 'EUR/USD (OTC)',
      direction: 'UP' as const,
      amount: 10,
      payoutPercent: 92,
      entryPrice: 1.09,
      closePrice: 1.091,
      openedAt: nowMs + idx * 1000,
      expiresAt: nowMs + idx * 1000 + 30_000,
      settledAt: nowMs + idx * 1000 + 30_000,
      durationSeconds: 30 as const,
      outcome: 'WON' as const,
      profitLoss: 9.2,
      totalReturn: 19.2,
    }));
    // Pass oldest-first to verify descending sort before slicing top 400
    authStore.mergeCloudUserSubcollectionsIntoLocal(
      sortedUser,
      {
        transactions: [],
        demoClosedTrades: [],
        liveClosedTrades: trades420,
      },
      { save: false }
    );
    assert.equal(sortedUser.account.live.closedTrades.length, 400);
    assert.equal(sortedUser.account.live.closedTrades[0].id, 'tr-seq-419');
    assert.equal(sortedUser.account.live.closedTrades[399].id, 'tr-seq-20');

    // 7. mergeQuotexUsersIntoLocal adopts non-zero balance on fresh user, ignores $0 untouched doc, and updates newer active balance minus open trades
    const qUser = authStore.createUser({
      fullName: 'Quotex Sync Trader',
      email: 'qsync@example.com',
      password: 'Password123!',
      country: 'Bangladesh',
    });
    const uidMap = new Map<string, string>([['qsync@example.com', 'fb-uid-qsync']]);

    const adoptedRes = authStore.mergeQuotexUsersIntoLocal(
      [
        {
          uid: 'fb-uid-qsync',
          balance: 2500,
          wins: 2,
          losses: 0,
          totalTurnover: 500,
          totalProfit: 180,
          updatedAtMs: 50_000,
        },
      ],
      uidMap,
      { save: false }
    );
    assert.equal(adoptedRes.updated, 1);
    assert.equal(qUser.account.live.balance, 2500);

    // Empty $0 untouched Quotex doc must NEVER wipe non-zero balance
    const zeroIgnoredRes = authStore.mergeQuotexUsersIntoLocal(
      [
        {
          uid: 'fb-uid-qsync',
          email: 'qsync@example.com',
          balance: 0,
          wins: 0,
          losses: 0,
          totalTurnover: 0,
          totalProfit: 0,
          updatedAtMs: 90_000,
        },
      ],
      uidMap,
      { save: false }
    );
    assert.equal(zeroIgnoredRes.updated, 0);
    assert.equal(qUser.account.live.balance, 2500);

    // Newer active Quotex doc updates balance subtracting un-deducted open trades
    qUser.account.live.activeTrades.push({
      id: 'tr-open-un-deducted',
      symbol: 'EURUSD_OTC',
      pair: 'EUR/USD (OTC)',
      direction: 'UP',
      amount: 300,
      payoutPercent: 92,
      entryPrice: 1.09,
      openedAt: nowMs,
      expiresAt: nowMs + 60_000,
      durationSeconds: 60,
    });
    const newerActiveRes = authStore.mergeQuotexUsersIntoLocal(
      [
        {
          uid: 'fb-uid-qsync',
          balance: 3100,
          wins: 3,
          losses: 0,
          totalTurnover: 800,
          totalProfit: 780,
          updatedAtMs: 95_000,
        },
      ],
      uidMap,
      { save: false }
    );
    assert.equal(newerActiveRes.updated, 1);
    assert.equal(qUser.account.live.balance, 2800);
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
