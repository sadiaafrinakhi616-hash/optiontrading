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
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
