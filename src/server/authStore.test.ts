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

    // 8. restoreOrMergeCloudTraders merges existing user even when passwordHash is empty,
    //    and cloud strictly-higher liveTradesCount overrides skewed future local ledgerUpdatedAt
    const skewedUser = authStore.createUser({
      fullName: 'Shifat Skewed',
      email: 'shifatfx86@gmail.com',
      password: 'Password123!',
      country: 'Bangladesh',
    });
    skewedUser.account.live.balance = 11805.46;
    skewedUser.account.live.closedTrades = Array.from({ length: 232 }, (_, idx) => ({
      id: `tr-skew-${idx}`,
      symbol: 'EURUSD_OTC' as const,
      pair: 'EUR/USD (OTC)',
      direction: 'UP' as const,
      amount: 100,
      payoutPercent: 90,
      entryPrice: 1.09,
      closePrice: 1.091,
      openedAt: nowMs + idx * 1000,
      expiresAt: nowMs + idx * 1000 + 30_000,
      settledAt: nowMs + idx * 1000 + 30_000,
      durationSeconds: 30 as const,
      outcome: 'WON' as const,
      profitLoss: 90,
      totalReturn: 190,
    }));
    skewedUser.account.ledgerUpdatedAt = 1797235280501; // Future skewed timestamp

    const restoreRes = authStore.restoreOrMergeCloudTraders([
      {
        id: skewedUser.id,
        fullName: 'Shifat Skewed',
        email: 'shifat.fx86@gmail.com', // Dotted canonical Gmail alias
        passwordHash: '', // Supabase profile exports omit passwordHash
        country: 'Bangladesh',
        phone: '',
        dateOfBirth: '',
        createdAt: nowMs,
        kycStatus: 'VERIFIED',
        kycSubmission: null,
        demoBalance: 10001.84,
        liveBalance: 22564.76,
        activeMode: 'LIVE',
        ledgerUpdatedAt: 1700000100000, // Earlier wall-clock timestamp than skewed local
        liveTradesCount: 235,
        totalTurnover: 45000,
      },
    ]);
    assert.equal(restoreRes.updated, 1);
    assert.equal(skewedUser.account.live.balance, 22564.76);
    assert.equal(skewedUser.account.cloudLiveTradesCount, 235);
    assert.equal(skewedUser.account.cloudTotalTurnover, 45000);
    assert.equal(skewedUser.kycStatus, 'VERIFIED');

    // mergeCloudUserAccountIntoLocal & mergeQuotexUsersIntoLocal also honor strictly higher liveTradesCount despite skewed local timestamp
    skewedUser.account.ledgerUpdatedAt = 1797235999999;
    const accountMergeApplied = authStore.mergeCloudUserAccountIntoLocal(
      skewedUser,
      {
        demoBalance: 10001.84,
        liveBalance: 24664.76,
        activeMode: 'LIVE',
        ledgerUpdatedAt: 1700000200000,
        liveTradesCount: 239,
        totalTurnover: 45400,
      },
      { save: false }
    );
    assert.equal(accountMergeApplied, true);
    assert.equal(skewedUser.account.live.balance, 24664.76);
    assert.equal(skewedUser.account.cloudLiveTradesCount, 239);

    skewedUser.account.ledgerUpdatedAt = 1797236999999;
    uidMap.set('shifatfx86@gmail.com', 'fb-uid-shifat');
    const qSkewRes = authStore.mergeQuotexUsersIntoLocal(
      [
        {
          uid: 'fb-uid-shifat',
          email: 'shifat.fx86@gmail.com',
          balance: 25100.5,
          wins: 120,
          losses: 121, // 241 > 239
          totalTurnover: 46000,
          totalProfit: 12000,
          updatedAtMs: 1700000300000,
        },
      ],
      uidMap,
      { save: false }
    );
    assert.equal(qSkewRes.updated, 1);
    assert.equal(skewedUser.account.live.balance, 25100.5);
    assert.equal(skewedUser.account.cloudLiveTradesCount, 241);

    // platformStore computePlatformStats & getAdminRegisteredTraders reflect cloudLiveTradesCount & cloudTotalTurnover
    const platformStore = await import('./platformStore');
    const stats = platformStore.computePlatformStats({
      activeMode: 'DEMO',
      demo: { balance: 10000, activeTrades: [], closedTrades: [], transactions: [] },
      live: { balance: 0, activeTrades: [], closedTrades: [], transactions: [] },
    });
    const shifatSummary = platformStore
      .getAdminRegisteredTraders()
      .find((t) => t.email.toLowerCase().includes('shifat'));
    assert.ok(shifatSummary);
    assert.equal(shifatSummary.liveBalance, 25100.5);
    assert.equal(shifatSummary.liveTradesCount, 241);
    assert.ok(stats.liveTradingVolume >= 46000);
    assert.ok(stats.totalTradesCount >= 241);
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('revokeUserSessions invalidates existing session and remember tokens across reloads while allowing new login tokens', async () => {
  const prevDataDir = process.env.OT_DATA_DIR;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-auth-revoke-test-'));
  process.env.OT_DATA_DIR = tmpDir;

  try {
    const authStore = await import('./authStore');
    authStore.reloadUsersFromDisk();

    const user = authStore.createUser({
      fullName: 'Logout Session Tester',
      email: 'logouttester@gmail.com',
      password: 'Password123!',
      country: 'Bangladesh',
    });

    const oldSession = authStore.createSessionToken(user.id, 1_700_000_000_000);
    const oldRemember = authStore.createRememberToken(user.id, 1_700_000_000_000);
    assert.equal(authStore.verifySessionToken(oldSession), user.id);
    assert.equal(authStore.verifyRememberToken(oldRemember), user.id);

    // Logout even within the same millisecond revokes all previously issued tokens
    const revokedAt = authStore.revokeUserSessions(user.id, 1_700_000_000_000);
    assert.ok(typeof revokedAt === 'number' && revokedAt >= 1_700_000_000_000);
    assert.equal(authStore.verifySessionToken(oldSession), null);
    assert.equal(authStore.verifyRememberToken(oldRemember), null);

    // Revocation survives disk reload
    authStore.reloadUsersFromDisk();
    assert.equal(authStore.verifySessionToken(oldSession), null);
    assert.equal(authStore.verifyRememberToken(oldRemember), null);

    // Subsequent explicit login issues a fresh token that validates immediately
    const freshSession = authStore.createSessionToken(user.id, 1_700_000_000_000);
    const freshRemember = authStore.createRememberToken(user.id, 1_700_000_000_000);
    assert.equal(authStore.verifySessionToken(freshSession), user.id);
    assert.equal(authStore.verifyRememberToken(freshRemember), user.id);
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('restoreOrMergeCloudTraders preserves/backfills passwordHash across reloads and setUserPassword updates credentials', async () => {
  const prevDataDir = process.env.OT_DATA_DIR;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-auth-pw-test-'));
  process.env.OT_DATA_DIR = tmpDir;

  try {
    const authStore = await import('./authStore');
    authStore.reloadUsersFromDisk();

    const original = authStore.createUser({
      fullName: 'Shifat Test',
      email: 'shifatfx225@gmail.com',
      password: 'MySecretPassword123!',
      country: 'Bangladesh',
    });
    const savedHash = original.passwordHash;
    assert.ok(savedHash.includes(':'));
    assert.equal(authStore.verifyPassword('MySecretPassword123!', savedHash), true);

    // Cloud-hydrated stub with empty passwordHash gets backfilled when cloud provides valid hash
    const emptyStub = authStore.createUser({
      fullName: 'Cloud Stub',
      email: 'cloudstub@gmail.com',
      password: 'TemporaryPassword1!',
      country: 'Bangladesh',
    });
    emptyStub.passwordHash = '';
    authStore.saveUsersToDisk();

    authStore.restoreOrMergeCloudTraders(
      [
        {
          id: emptyStub.id,
          fullName: 'Cloud Stub',
          email: 'cloudstub@gmail.com',
          passwordHash: savedHash,
          country: 'Bangladesh',
          phone: '',
          dateOfBirth: '',
          createdAt: Date.now(),
          kycStatus: 'UNVERIFIED',
          kycSubmission: null,
          demoBalance: 10000,
          liveBalance: 0,
        },
      ],
      { allowMissingPasswordHash: true }
    );

    const restoredStub = authStore.findUserByEmail('cloudstub@gmail.com');
    assert.ok(restoredStub);
    assert.equal(restoredStub.passwordHash, savedHash);
    assert.equal(authStore.verifyPassword('MySecretPassword123!', restoredStub.passwordHash), true);

    // Simulated server wipe + cold restore directly from cloud row
    fs.writeFileSync(path.join(tmpDir, 'users.json'), '[]', 'utf8');
    authStore.reloadUsersFromDisk();
    assert.equal(authStore.findUserByEmail('shifatfx225@gmail.com'), undefined);

    authStore.restoreOrMergeCloudTraders(
      [
        {
          id: original.id,
          fullName: 'Shifat Test',
          email: 'shifatfx225@gmail.com',
          passwordHash: savedHash,
          country: 'Bangladesh',
          phone: '',
          dateOfBirth: '',
          createdAt: original.createdAt,
          kycStatus: 'UNVERIFIED',
          kycSubmission: null,
          demoBalance: 10000,
          liveBalance: 0,
        },
      ],
      { allowMissingPasswordHash: true }
    );

    const afterCloudRestore = authStore.findUserByEmail('shifatfx225@gmail.com');
    assert.ok(afterCloudRestore);
    assert.equal(
      authStore.verifyPassword('MySecretPassword123!', afterCloudRestore.passwordHash),
      true
    );

    // setUserPassword updates hash cleanly and persists across reload
    authStore.setUserPassword(afterCloudRestore, 'UpdatedPass456!');
    authStore.reloadUsersFromDisk();
    const afterReset = authStore.findUserByEmail('shifatfx225@gmail.com');
    assert.ok(afterReset);
    assert.equal(authStore.verifyPassword('MySecretPassword123!', afterReset.passwordHash), false);
    assert.equal(authStore.verifyPassword('UpdatedPass456!', afterReset.passwordHash), true);

    // Older cloud hash must NOT overwrite newer local password
    const olderHash = authStore.hashPassword('StaleOldPass789!');
    authStore.restoreOrMergeCloudTraders(
      [
        {
          id: afterReset.id,
          fullName: afterReset.fullName,
          email: afterReset.email,
          passwordHash: olderHash,
          passwordUpdatedAt: (afterReset.passwordUpdatedAt ?? Date.now()) - 60_000,
          demoBalance: 10000,
          liveBalance: 0,
        },
      ],
      { allowMissingPasswordHash: true }
    );
    assert.equal(authStore.verifyPassword('UpdatedPass456!', afterReset.passwordHash), true);
    assert.equal(authStore.verifyPassword('StaleOldPass789!', afterReset.passwordHash), false);

    // Strictly newer cloud passwordUpdatedAt updates local hash
    const newerHash = authStore.hashPassword('NewCloudResetPass999!');
    authStore.restoreOrMergeCloudTraders(
      [
        {
          id: afterReset.id,
          fullName: afterReset.fullName,
          email: afterReset.email,
          passwordHash: newerHash,
          passwordUpdatedAt: (afterReset.passwordUpdatedAt ?? Date.now()) + 60_000,
          demoBalance: 10000,
          liveBalance: 0,
        },
      ],
      { allowMissingPasswordHash: true }
    );
    assert.equal(authStore.verifyPassword('NewCloudResetPass999!', afterReset.passwordHash), true);
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


