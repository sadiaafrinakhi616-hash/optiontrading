import test from 'node:test';
import assert from 'node:assert/strict';
import {
  capTransactionsPreservingWalletHistory,
  mergeClosedTradesById,
  mergeWalletRequestsById,
  mergeWalletTransactionsById,
  reconcileTransactionsWithWalletRequests,
  type ClosedTrade,
  type CryptoDepositRequest,
  type CryptoWithdrawalRequest,
  type WalletTransaction,
} from './trading.ts';

function makeTradeTx(index: number, timestamp: number): WalletTransaction {
  return {
    id: `tx-trade-${index}`,
    type: index % 2 === 0 ? 'TRADE_WIN' : 'TRADE_LOSS',
    amount: index % 2 === 0 ? 192 : -100,
    balanceAfter: 10000 + index,
    methodOrAsset: 'EUR/USD (OTC)',
    status: 'COMPLETED',
    timestamp,
    note: `Trade #${index}`,
  };
}

function makeClosedTrade(id: string, settledAt: number, outcome: 'WON' | 'LOST'): ClosedTrade {
  return {
    id,
    symbol: 'EURUSD_OTC',
    pair: 'EUR/USD (OTC)',
    direction: 'UP',
    amount: 1000,
    payoutPercent: 92,
    entryPrice: 1.0915,
    openedAt: settledAt - 30_000,
    expiresAt: settledAt,
    durationSeconds: 30,
    closePrice: outcome === 'WON' ? 1.0916 : 1.0914,
    settledAt,
    outcome,
    profitLoss: outcome === 'WON' ? 920 : -1000,
    totalReturn: outcome === 'WON' ? 1920 : 0,
  };
}

test('capTransactionsPreservingWalletHistory never drops deposits/withdrawals under heavy trade volume', () => {
  const baseTs = 1_700_000_000_000;
  const oldDeposit: WalletTransaction = {
    id: 'tx_dep_oldest',
    type: 'DEPOSIT',
    amount: 500,
    balanceAfter: 500,
    methodOrAsset: 'USDT (TRC-20)',
    status: 'COMPLETED',
    timestamp: baseTs - 10_000_000,
    note: 'Approved USDT deposit',
    requestId: 'dep-oldest',
  };
  const oldWithdrawal: WalletTransaction = {
    id: 'tx_wd_oldest',
    type: 'WITHDRAWAL',
    amount: -120,
    balanceAfter: 380,
    methodOrAsset: 'USDT (TRC-20)',
    status: 'COMPLETED',
    timestamp: baseTs - 9_000_000,
    note: 'Approved USDT withdrawal',
    requestId: 'wd-oldest',
  };

  const manyTrades = Array.from({ length: 300 }, (_, i) => makeTradeTx(i, baseTs + i * 1000));
  const capped = capTransactionsPreservingWalletHistory(
    [...manyTrades, oldDeposit, oldWithdrawal],
    250,
    120
  );

  const deposits = capped.filter((tx) => tx.type === 'DEPOSIT');
  const withdrawals = capped.filter((tx) => tx.type === 'WITHDRAWAL');
  const trades = capped.filter((tx) => tx.type !== 'DEPOSIT' && tx.type !== 'WITHDRAWAL');

  assert.equal(deposits.length, 1);
  assert.equal(deposits[0]?.id, 'tx_dep_oldest');
  assert.equal(withdrawals.length, 1);
  assert.equal(withdrawals[0]?.id, 'tx_wd_oldest');
  assert.equal(trades.length, 250);
  // Most recent trades kept
  assert.equal(trades[0]?.id, 'tx-trade-299');
});

test('mergeClosedTradesById retains newly settled trades even if stale snapshot omits them', () => {
  const oldLoss = makeClosedTrade('tr-old-1', 1_700_000_010_000, 'LOST');
  const newWin = makeClosedTrade('tr-new-2', 1_700_000_050_000, 'WON');
  const newWin2 = makeClosedTrade('tr-new-3', 1_700_000_060_000, 'WON');

  // Stale backend lambda returns only oldLoss while local state already has newWin & newWin2
  const merged = mergeClosedTradesById([oldLoss], [newWin, newWin2, oldLoss], 400);
  assert.deepEqual(
    merged.map((t) => t.id),
    ['tr-new-3', 'tr-new-2', 'tr-old-1']
  );
  assert.equal(merged[0]?.outcome, 'WON');
});

test('mergeWalletTransactionsById upgrades PENDING -> COMPLETED monotonically and ignores stale PENDING', () => {
  const pendingDeposit: WalletTransaction = {
    id: 'tx_dep_1',
    type: 'DEPOSIT',
    amount: 29999.73,
    balanceAfter: 11805.46,
    methodOrAsset: 'USDT (TRC-20)',
    status: 'PENDING',
    timestamp: 1_700_000_100_000,
    note: 'Pending verification',
    requestId: 'dep-1',
  };
  const approvedDeposit: WalletTransaction = {
    ...pendingDeposit,
    status: 'COMPLETED',
    balanceAfter: 41805.19,
    note: 'Approved USDT (TRC-20) deposit',
  };

  // Even when stale primary payload says PENDING, COMPLETED secondary state is never downgraded
  const merged = mergeWalletTransactionsById([pendingDeposit], [approvedDeposit], 250, 120);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.status, 'COMPLETED');
  assert.equal(merged[0]?.balanceAfter, 41805.19);
});

test('mergeWalletRequestsById keeps APPROVED/REJECTED over stale PENDING snapshots', () => {
  const pendingReq: CryptoDepositRequest = {
    id: 'dep-100',
    userId: 'u-1',
    userName: 'Trader',
    userEmail: 'trader@gmail.com',
    methodId: 'trc20',
    network: 'TRC-20',
    walletAddress: 'T123',
    amount: 1000,
    txHash: 'tx-abc',
    status: 'PENDING',
    createdAt: 1_700_000_000_000,
  };
  const approvedReq: CryptoDepositRequest = {
    ...pendingReq,
    status: 'APPROVED',
    reviewedAt: 1_700_000_050_000,
    reviewNote: 'Verified on-chain',
  };

  const merged = mergeWalletRequestsById([pendingReq], [approvedReq], 250);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.status, 'APPROVED');
  assert.equal(merged[0]?.reviewedAt, 1_700_000_050_000);
});

test('reconcileTransactionsWithWalletRequests syncs review statuses without corrupting WITHDRAWAL_REFUND', () => {
  const depReq: CryptoDepositRequest = {
    id: 'dep-200',
    userId: 'u-1',
    userName: 'Trader',
    userEmail: 'trader@gmail.com',
    methodId: 'trc20',
    network: 'TRC-20',
    walletAddress: 'T123',
    amount: 1000,
    txHash: '46946551713347',
    status: 'APPROVED',
    createdAt: 1_700_000_010_000,
    reviewedAt: 1_700_000_020_000,
  };
  const wdReq: CryptoWithdrawalRequest = {
    id: 'wd-300',
    userId: 'u-1',
    userName: 'Trader',
    userEmail: 'trader@gmail.com',
    methodId: 'trc20',
    network: 'TRC-20',
    destinationAddress: 'T999',
    amount: 250,
    status: 'REJECTED',
    createdAt: 1_700_000_030_000,
    reviewedAt: 1_700_000_040_000,
    reviewNote: 'Invalid address',
  };

  const txs: WalletTransaction[] = [
    {
      id: 'tx_dep_200',
      type: 'DEPOSIT',
      amount: 1000,
      balanceAfter: 11805.46,
      methodOrAsset: 'USDT (TRC-20)',
      status: 'PENDING',
      timestamp: 1_700_000_010_000,
      note: 'Pending verification',
      requestId: 'dep-200',
    },
    {
      id: 'tx_wd_300_refund',
      type: 'DEPOSIT',
      amount: 250,
      balanceAfter: 11805.46,
      methodOrAsset: 'Withdrawal Refund (TRC-20)',
      status: 'COMPLETED',
      timestamp: 1_700_000_040_000,
      note: 'Refunded rejected withdrawal',
      requestId: 'wd-300',
    },
  ];

  const reconciled = reconcileTransactionsWithWalletRequests(txs, [depReq], [wdReq], 11805.46);
  const depTx = reconciled.find((t) => t.id === 'tx_dep_200');
  const refundTx = reconciled.find((t) => t.id === 'tx_wd_300_refund');
  const synthesizedWdTx = reconciled.find((t) => t.requestId === 'wd-300' && t.type === 'WITHDRAWAL');

  assert.equal(depTx?.status, 'COMPLETED');
  assert.equal(refundTx?.status, 'COMPLETED');
  assert.equal(synthesizedWdTx?.status, 'REJECTED');
});
