import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeEmail } from './auth';
import { DEFAULT_ASSET_PAYOUTS, DEFAULT_OTC_CONTROLS, DEFAULT_PAYMENT_METHODS } from './trading';
import {
  mergePaymentMethodsWithCloud,
  sanitizeAdminUserBackupForCloud,
  sanitizeKycRegistryForCloud,
  sanitizePaymentMethodForCloud,
  sanitizePlatformSettingsForCloud,
} from './firestorePayload';

test('sanitizePaymentMethodForCloud validates IDs, addresses, and clamps fields', () => {
  const valid = sanitizePaymentMethodForCloud(
    {
      ...DEFAULT_PAYMENT_METHODS[0],
      address: '  TValidWalletAddress1234567890  ',
      minAmount: 25.555,
    },
    'uid-admin-1',
    3
  );
  assert.ok(valid);
  assert.equal(valid.address, 'TValidWalletAddress1234567890');
  assert.equal(valid.minAmount, 25.56);
  assert.equal(valid.isPublicCatalog, true);
  assert.equal(valid.sortOrder, 3);

  const invalidShortAddress = sanitizePaymentMethodForCloud(
    { ...DEFAULT_PAYMENT_METHODS[0], address: 'ab' },
    'uid-admin-1'
  );
  assert.equal(invalidShortAddress, null);

  const invalidId = sanitizePaymentMethodForCloud(
    { ...DEFAULT_PAYMENT_METHODS[0], id: '../bad-id' },
    'uid-admin-1'
  );
  assert.equal(invalidId, null);
});

test('sanitizeKycRegistryForCloud requires 64-char sha256 email hash', () => {
  const validHash = 'a'.repeat(64);
  const res = sanitizeKycRegistryForCloud({
    emailHash: validHash.toUpperCase(),
    kycStatus: 'VERIFIED',
    documentType: 'passport',
    maskedDocumentNumber: 'P****1234',
    issuingCountry: 'Bangladesh',
    verifiedAt: 1700000000000,
    uid: 'uid-admin-1',
  });
  assert.ok(res);
  assert.equal(res.emailHash, validHash);
  assert.equal(res.kycStatus, 'VERIFIED');
  assert.equal(res.isVerifiedRegistry, true);

  assert.equal(
    sanitizeKycRegistryForCloud({
      emailHash: 'not-a-sha256-hash',
      kycStatus: 'VERIFIED',
      uid: 'uid-admin-1',
    }),
    null
  );
});

test('sanitizePlatformSettingsForCloud and sanitizeAdminUserBackupForCloud enforce bounds', () => {
  const settings = sanitizePlatformSettingsForCloud({
    payouts: { ...DEFAULT_ASSET_PAYOUTS, EURUSD_OTC: 95 },
    otcControls: DEFAULT_OTC_CONTROLS,
    uid: 'uid-admin-1',
  });
  assert.ok(settings);
  assert.equal(settings.payouts.EURUSD_OTC, 95);
  assert.equal(settings.isPublicCatalog, true);

  const userBackup = sanitizeAdminUserBackupForCloud(
    {
      id: 'usr-1234',
      fullName: 'Ali Hasan',
      email: 'ali@example.com',
      passwordHash: 'salt1234:hash567890abcdef',
      country: 'Bangladesh',
      phone: '+8801700000000',
      dateOfBirth: '1998-01-01',
      createdAt: 1700000000000,
      kycStatus: 'VERIFIED',
      kycSubmission: null,
      demoBalance: 10000,
      liveBalance: 500,
      activeMode: 'LIVE',
    },
    'uid-admin-1'
  );
  assert.ok(userBackup);
  assert.equal(userBackup.kycStatus, 'VERIFIED');
  assert.equal(userBackup.isAdminBackup, true);
});

test('mergePaymentMethodsWithCloud respects hasLocalPaymentEdits flag', () => {
  const targetId = DEFAULT_PAYMENT_METHODS[0].id;
  const localEdited = DEFAULT_PAYMENT_METHODS.map((m) =>
    m.id === targetId ? { ...m, address: 'TLocalEdited999' } : m
  );
  const cloudMethods = [
    { ...DEFAULT_PAYMENT_METHODS[0], address: 'TCloudOfficial777', sortOrder: 0 },
    {
      id: 'nagad-custom',
      label: 'Nagad Personal',
      networkName: 'Nagad Send Money',
      address: '01811112222',
      minAmount: 10,
      confirmations: 'Instant',
      enabled: true,
      allowDeposit: true,
      allowWithdraw: true,
      kind: 'CUSTOM' as const,
      hasCustomScanner: false,
      category: 'E_PAY' as const,
      sortOrder: 1,
    },
  ];

  // When fresh container (hasLocalPaymentEdits = false), Cloud address wins
  const freshMerged = mergePaymentMethodsWithCloud({
    localMethods: localEdited,
    cloudMethods,
    hasLocalPaymentEdits: false,
  });
  assert.equal(freshMerged.find((m) => m.id === targetId)?.address, 'TCloudOfficial777');
  assert.equal(freshMerged.find((m) => m.id === 'nagad-custom')?.address, '01811112222');

  // When uncommitted local edits exist (hasLocalPaymentEdits = true), local edit wins while still appending missing Cloud channel
  const dirtyMerged = mergePaymentMethodsWithCloud({
    localMethods: localEdited,
    cloudMethods,
    hasLocalPaymentEdits: true,
  });
  assert.equal(dirtyMerged.find((m) => m.id === targetId)?.address, 'TLocalEdited999');
  assert.equal(dirtyMerged.find((m) => m.id === 'nagad-custom')?.address, '01811112222');
});

test('canonicalizeEmail normalizes Gmail dots and plus tags identically', () => {
  assert.equal(
    canonicalizeEmail('Sadia.Afrin.Akhi+test@googlemail.com'),
    canonicalizeEmail('sadiaafrinakhi@gmail.com')
  );
});

test('sanitizeWalletRequestBackupForCloud and cloudWalletRequestDocToItem round-trip cleanly', async () => {
  const {
    cloudWalletRequestDocToItem,
    sanitizeAdminUserBackupForCloud,
    sanitizeWalletRequestBackupForCloud,
  } = await import('./firestorePayload');

  const userBackup = sanitizeAdminUserBackupForCloud(
    {
      id: 'usr-perm-1',
      fullName: 'Permanent Trader',
      email: 'perm@example.com',
      passwordHash: 'salt1234:hash567890abcdef',
      country: 'Bangladesh',
      phone: '',
      dateOfBirth: '',
      createdAt: 1700000000000,
      kycStatus: 'VERIFIED',
      kycSubmission: null,
      demoBalance: 9800,
      liveBalance: 500,
      activeMode: 'LIVE',
      ledgerUpdatedAt: 1700000500000,
      depositedMethodIds: ['trc20', 'bkash-agent', 'trc20', '../bad'],
    },
    'uid-admin-1'
  );
  assert.ok(userBackup);
  assert.equal(userBackup.ledgerUpdatedAt, 1700000500000);
  assert.deepEqual(userBackup.depositedMethodIds, ['trc20', 'bkash-agent']);

  const reqPayload = sanitizeWalletRequestBackupForCloud(
    {
      id: 'dep-500-roundtrip',
      requestKind: 'DEPOSIT',
      userId: 'usr-perm-1',
      userName: 'Permanent Trader',
      userEmail: 'perm@example.com',
      methodId: 'trc20',
      network: 'TRON (TRC-20)',
      addressOrWallet: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
      txHash: '0xabc123456789',
      amount: 500,
      status: 'APPROVED',
      createdAt: 1700000100000,
      reviewedAt: 1700000200000,
    },
    'uid-admin-1'
  );
  assert.ok(reqPayload);
  assert.equal(reqPayload.amount, 500);
  assert.equal(reqPayload.status, 'APPROVED');

  const decoded = cloudWalletRequestDocToItem({ ...reqPayload });
  assert.ok(decoded);
  assert.equal(decoded.id, 'dep-500-roundtrip');
  assert.equal(decoded.requestKind, 'DEPOSIT');
  assert.equal(decoded.amount, 500);
  assert.equal(decoded.methodId, 'trc20');
  assert.equal(decoded.status, 'APPROVED');
});

test('sanitizeUserAccountForCloud and cloudUserAccountDocToItem round-trip live balances safely', async () => {
  const {
    AUTHORIZED_ADMIN_EMAILS,
    BOOTSTRAPPED_ADMIN_EMAIL,
    cloudUserAccountDocToItem,
    sanitizeUserAccountForCloud,
  } = await import('./firestorePayload');

  assert.equal(BOOTSTRAPPED_ADMIN_EMAIL, 'shifatfx86@gmail.com');
  assert.ok(AUTHORIZED_ADMIN_EMAILS.includes('shifatfx86@gmail.com'));

  const sanitized = sanitizeUserAccountForCloud(
    {
      uid: 'firebase-uid-123',
      email: 'Trader@Gmail.com',
      fullName: 'Live Balance Trader',
      demoBalance: 9750.555,
      liveBalance: 420.75,
      activeMode: 'LIVE',
      ledgerUpdatedAt: 1700001000000,
      depositedMethodIds: ['trc20', 'bkash-agent', 'trc20', '../invalid'],
    },
    'firebase-uid-123'
  );
  assert.ok(sanitized);
  assert.equal(sanitized.isUserAccount, true);
  assert.equal(sanitized.demoBalance, 9750.56);
  assert.equal(sanitized.liveBalance, 420.75);
  assert.equal(sanitized.activeMode, 'LIVE');
  assert.deepEqual(sanitized.depositedMethodIds, ['trc20', 'bkash-agent']);

  // Must reject mismatched authUid
  assert.equal(
    sanitizeUserAccountForCloud(
      {
        uid: 'firebase-uid-123',
        email: 'trader@gmail.com',
        fullName: 'Live Balance Trader',
        demoBalance: 10000,
        liveBalance: 420,
        activeMode: 'LIVE',
        ledgerUpdatedAt: 1700001000000,
      },
      'different-uid'
    ),
    null
  );

  const restored = cloudUserAccountDocToItem({ ...sanitized });
  assert.ok(restored);
  assert.equal(restored.uid, 'firebase-uid-123');
  assert.equal(restored.liveBalance, 420.75);
  assert.equal(restored.demoBalance, 9750.56);
  assert.equal(restored.activeMode, 'LIVE');
  assert.equal(restored.ledgerUpdatedAt, 1700001000000);
});

test('getUtcDayKey and user subcollection sanitizers round-trip safely', async () => {
  const {
    cloudLeaderboardDailyDocToItem,
    cloudUserClosedTradeDocToItem,
    cloudUserDepositDocToItem,
    cloudUserTransactionDocToItem,
    cloudUserWithdrawalDocToItem,
    getUtcDayKey,
    sanitizeLeaderboardDailyForCloud,
    sanitizeUserClosedTradeForCloud,
    sanitizeUserDepositForCloud,
    sanitizeUserTransactionForCloud,
    sanitizeUserWithdrawalForCloud,
  } = await import('./firestorePayload');

  const dayKey = getUtcDayKey(Date.UTC(2026, 11, 12, 23, 59, 59));
  assert.equal(dayKey, '2026-12-12');

  const depPayload = sanitizeUserDepositForCloud(
    {
      id: 'dep-sub-1',
      userId: 'uid-owner-1',
      userName: 'Trader',
      userEmail: 'trader@example.com',
      methodId: 'trc20',
      network: 'TRON (TRC-20)',
      walletAddress: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
      txHash: '0xdeadbeef1234',
      amount: 250,
      promoCode: 'WELCOME50',
      bonusPercent: 50,
      bonusAmount: 125,
      status: 'APPROVED',
      createdAt: 1700000000000,
      reviewedAt: 1700000010000,
    },
    'uid-owner-1',
    'uid-admin-1'
  );
  assert.ok(depPayload);
  assert.equal(depPayload.updatedByUid, 'uid-admin-1');
  const depItem = cloudUserDepositDocToItem({ ...depPayload });
  assert.equal(depItem?.amount, 250);
  assert.equal(depItem?.status, 'APPROVED');

  const wdPayload = sanitizeUserWithdrawalForCloud(
    {
      id: 'wd-sub-1',
      userId: 'uid-owner-1',
      userName: 'Trader',
      userEmail: 'trader@example.com',
      methodId: 'trc20',
      network: 'TRON (TRC-20)',
      destinationAddress: 'TDestinationWallet123456',
      amount: 120,
      status: 'PENDING',
      createdAt: 1700000020000,
    },
    'uid-owner-1'
  );
  assert.ok(wdPayload);
  const wdItem = cloudUserWithdrawalDocToItem({ ...wdPayload });
  assert.equal(wdItem?.destinationAddress, 'TDestinationWallet123456');
  assert.equal(wdItem?.amount, 120);

  // TRADE_* transactions must be filtered out of /transactions financial subcollection
  assert.equal(
    sanitizeUserTransactionForCloud(
      {
        id: 'tx-trade-win',
        type: 'TRADE_WIN',
        amount: 92,
        balanceAfter: 1092,
        methodOrAsset: 'EUR/USD (OTC)',
        status: 'COMPLETED',
        timestamp: 1700000030000,
        note: 'Won trade payout',
      },
      'uid-owner-1'
    ),
    null
  );

  const refundTx = sanitizeUserTransactionForCloud(
    {
      id: 'tx-refund-1',
      type: 'DEPOSIT',
      amount: 120,
      balanceAfter: 500,
      methodOrAsset: 'Withdrawal Refund',
      status: 'COMPLETED',
      timestamp: 1700000040000,
      note: 'Withdrawal rejected refund',
      requestId: 'wd-sub-1',
    },
    'uid-owner-1'
  );
  assert.ok(refundTx);
  assert.equal(refundTx.txType, 'WITHDRAWAL_REFUND');
  const restoredTx = cloudUserTransactionDocToItem({ ...refundTx });
  assert.equal(restoredTx?.type, 'DEPOSIT');
  assert.equal(restoredTx?.requestId, 'wd-sub-1');

  const closedPayload = sanitizeUserClosedTradeForCloud(
    {
      id: 'tr-closed-1',
      symbol: 'EURUSD_OTC',
      pair: 'EUR/USD (OTC)',
      direction: 'DOWN',
      amount: 50,
      payoutPercent: 92,
      entryPrice: 1.095,
      closePrice: 1.095,
      openedAt: 1700000050000,
      expiresAt: 1700000110000,
      settledAt: 1700000110000,
      durationSeconds: 60,
      outcome: 'TIE',
      profitLoss: 0,
      totalReturn: 50,
    },
    'LIVE',
    'uid-owner-1'
  );
  assert.ok(closedPayload);
  assert.equal(closedPayload.side, 'SELL');
  assert.equal(closedPayload.status, 'TIED');
  assert.equal(closedPayload.exitPrice, 1.095);
  const restoredTrade = cloudUserClosedTradeDocToItem({ ...closedPayload });
  assert.equal(restoredTrade?.accountType, 'LIVE');
  assert.equal(restoredTrade?.trade.direction, 'DOWN');
  assert.equal(restoredTrade?.trade.outcome, 'TIE');

  const lbWrapped = sanitizeLeaderboardDailyForCloud({
    uid: 'uid-owner-1',
    dayKey,
    displayName: 'Rahim',
    country: 'BD',
    netProfitUsd: 320.5,
    tradesCount: 4,
    winCount: 3,
    turnoverUsd: 400,
  });
  assert.ok(lbWrapped);
  assert.equal(lbWrapped.entryId, '2026-12-12_uid-owner-1');
  const restoredLb = cloudLeaderboardDailyDocToItem({ ...lbWrapped.payload });
  assert.equal(restoredLb?.netProfitUsd, 320.5);
  assert.equal(restoredLb?.winCount, 3);
});

test('encodePendingTradesJson, decodePendingTradesJson, and userAccount preserve pending trades within Firestore limits', async () => {
  const {
    cloudUserAccountDocToItem,
    decodePendingTradesJson,
    encodePendingTradesJson,
    sanitizeUserAccountForCloud,
  } = await import('./firestorePayload');

  const now = 1_700_000_000_000;
  const manyTrades = Array.from({ length: 35 }, (_, idx) => ({
    id: `tr-pending-${idx}`,
    symbol: 'EURUSD_OTC' as const,
    pair: 'EUR/USD (OTC)',
    direction: idx % 2 === 0 ? ('UP' as const) : ('DOWN' as const),
    amount: 100 + idx,
    payoutPercent: 92,
    entryPrice: 1.0915 + idx * 0.0001,
    openedAt: now + idx * 1000,
    expiresAt: now + idx * 1000 + 30_000,
    durationSeconds: 30 as const,
  }));

  const encoded = encodePendingTradesJson(manyTrades);
  assert.ok(encoded.length <= 15500);
  const decoded = decodePendingTradesJson(encoded);
  assert.equal(decoded.length, 30);
  assert.equal(decoded[0].id, 'tr-pending-0');
  assert.equal(decoded[29].id, 'tr-pending-29');

  // Filters invalid IDs, negative amounts, and duplicate IDs cleanly
  const dirtyDecoded = decodePendingTradesJson(
    JSON.stringify([
      { ...manyTrades[0] },
      { ...manyTrades[0] }, // duplicate id
      { ...manyTrades[1], id: '../bad-id' },
      { ...manyTrades[2], amount: -50 },
      { ...manyTrades[3], entryPrice: 0 },
    ])
  );
  assert.equal(dirtyDecoded.length, 1);
  assert.equal(dirtyDecoded[0].id, 'tr-pending-0');

  // Round-trip through sanitizeUserAccountForCloud -> cloudUserAccountDocToItem
  const liveJson = encodePendingTradesJson(manyTrades.slice(0, 2));
  const demoJson = encodePendingTradesJson(manyTrades.slice(2, 4));
  const sanitized = sanitizeUserAccountForCloud(
    {
      uid: 'uid-pending-1',
      email: 'pending@example.com',
      fullName: 'Pending Trader',
      demoBalance: 9700,
      liveBalance: 4500,
      activeMode: 'LIVE',
      ledgerUpdatedAt: now + 5000,
      pendingLiveTradesJson: liveJson,
      pendingDemoTradesJson: demoJson,
    },
    'uid-pending-1'
  );
  assert.ok(sanitized);
  assert.equal(decodePendingTradesJson(sanitized.pendingLiveTradesJson).length, 2);
  assert.equal(decodePendingTradesJson(sanitized.pendingDemoTradesJson).length, 2);

  const restored = cloudUserAccountDocToItem({ ...sanitized });
  assert.ok(restored);
  assert.equal(decodePendingTradesJson(restored.pendingLiveTradesJson).length, 2);
  assert.equal(decodePendingTradesJson(restored.pendingDemoTradesJson)[0].id, 'tr-pending-2');
});



