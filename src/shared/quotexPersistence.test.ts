import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOptimisticSettlementsToLiveBalance,
  calculateTradeSettlement,
  computeAtomicQuotexSettlement,
  computeAvailableLiveBalance,
  getUtcDateKey,
  pickMostAdvancedQuotexUser,
  quotexTradeDocToClosedTrade,
  quotexUsersToLeaderboardEntries,
  reconcileDailyBalancesFromClosedTrades,
  runWithBoundedConcurrency,
  shouldAcceptRealtimeProfileSnapshot,
} from './quotexPersistence.ts';
import {
  applyOptimisticTradeToState,
  reconcileAccountStateWithPendingTrades,
  type AccountState,
} from './trading.ts';

describe('Quotex Atomic Persistence & Daily Balance Logic', () => {
  it('computes exact WIN, LOSS, and DRAW PnL', () => {
    const win = calculateTradeSettlement({
      direction: 'BUY',
      amount: 1000,
      payoutPercent: 92,
      entryPrice: 1.091,
      exitPrice: 1.092,
    });
    assert.deepEqual(win, { result: 'WIN', pnl: 920 });

    const loss = calculateTradeSettlement({
      direction: 'BUY',
      amount: 1000,
      payoutPercent: 92,
      entryPrice: 1.092,
      exitPrice: 1.091,
    });
    assert.deepEqual(loss, { result: 'LOSS', pnl: -1000 });

    const draw = calculateTradeSettlement({
      direction: 'SELL',
      amount: 1000,
      payoutPercent: 92,
      entryPrice: 1.092,
      exitPrice: 1.092,
    });
    assert.deepEqual(draw, { result: 'DRAW', pnl: 0 });
  });

  it('keeps daily openingBalance locked on first trade of UTC day and never modifies past dates', () => {
    const day1Ts = Date.UTC(2026, 11, 14, 10, 0, 0); // 2026-12-14
    const day2Ts = Date.UTC(2026, 11, 15, 9, 30, 0); // 2026-12-15

    // First trade on day 1 starts from $10,000 and loses $1,000 -> balance $9,000
    const s1 = computeAtomicQuotexSettlement({
      uid: 'u1',
      tradeId: 'trd_1',
      displayName: 'Trader One',
      country: 'BD',
      symbol: 'EURUSD_OTC',
      pair: 'EUR/USD (OTC)',
      direction: 'BUY',
      amount: 1000,
      payoutPercent: 92,
      entryPrice: 1.1,
      exitPrice: 1.09,
      settledAtMs: day1Ts,
      existingUser: {
        balance: 10000,
        totalProfit: 0,
        totalTurnover: 0,
        wins: 0,
        losses: 0,
        displayName: 'Trader One',
        country: 'BD',
      },
      existingDailyBalance: null,
    });

    assert.equal(s1.dateKey, '2026-12-14');
    assert.equal(s1.newBalance, 9000);
    assert.equal(s1.nextDailyBalance.openingBalance, 10000);
    assert.equal(s1.nextDailyBalance.closingBalance, 9000);
    assert.equal(s1.nextDailyBalance.netPnl, -1000);
    assert.equal(s1.nextDailyBalance.tradesCount, 1);

    // Second trade on day 1 wins $920 -> balance $9,920; openingBalance stays 10,000!
    const s2 = computeAtomicQuotexSettlement({
      uid: 'u1',
      tradeId: 'trd_2',
      displayName: 'Trader One',
      country: 'BD',
      symbol: 'EURUSD_OTC',
      pair: 'EUR/USD (OTC)',
      direction: 'SELL',
      amount: 1000,
      payoutPercent: 92,
      entryPrice: 1.1,
      exitPrice: 1.09,
      settledAtMs: day1Ts + 60_000,
      existingUser: s1.nextUser,
      existingDailyBalance: s1.nextDailyBalance,
    });

    assert.equal(s2.dateKey, '2026-12-14');
    assert.equal(s2.newBalance, 9920);
    assert.equal(s2.nextDailyBalance.openingBalance, 10000);
    assert.equal(s2.nextDailyBalance.closingBalance, 9920);
    assert.equal(s2.nextDailyBalance.netPnl, -80);
    assert.equal(s2.nextDailyBalance.tradesCount, 2);

    // Trade on day 2 receives null (since day 2 doc doesn't exist yet); openingBalance locks at $9,920
    const s3 = computeAtomicQuotexSettlement({
      uid: 'u1',
      tradeId: 'trd_3',
      displayName: 'Trader One',
      country: 'BD',
      symbol: 'EURUSD_OTC',
      pair: 'EUR/USD (OTC)',
      direction: 'BUY',
      amount: 500,
      payoutPercent: 90,
      entryPrice: 1.1,
      exitPrice: 1.11,
      settledAtMs: day2Ts,
      existingUser: s2.nextUser,
      existingDailyBalance: null,
    });

    assert.equal(s3.dateKey, getUtcDateKey(day2Ts));
    assert.equal(s3.dateKey, '2026-12-15');
    assert.equal(s3.nextDailyBalance.openingBalance, 9920);
    assert.equal(s3.nextDailyBalance.closingBalance, 10370);
    assert.equal(s3.nextDailyBalance.netPnl, 450);
    assert.equal(s3.nextDailyBalance.tradesCount, 1);
    assert.equal(s3.nextUser.wins, 2);
    assert.equal(s3.nextUser.losses, 1);
    assert.equal(s3.nextUser.totalProfit, 370);
  });

  it('tracks 5 consecutive $1000 losses from $10000 down to $5000 accurately with available balance', () => {
    let userState: Parameters<typeof computeAtomicQuotexSettlement>[0]['existingUser'] = {
      balance: 10000,
      totalProfit: 0,
      totalTurnover: 0,
      wins: 0,
      losses: 0,
      displayName: 'Five Trades',
      country: 'BD',
    };
    let dailyState: Parameters<typeof computeAtomicQuotexSettlement>[0]['existingDailyBalance'] = null;
    const baseTs = Date.UTC(2026, 11, 15, 5, 0, 0);

    // While 5 trades are open, available balance is 10000 - 5000 = 5000
    assert.equal(
      computeAvailableLiveBalance(userState.balance, [
        { amount: 1000 },
        { amount: 1000 },
        { amount: 1000 },
        { amount: 1000 },
        { amount: 1000 },
      ]),
      5000
    );

    for (let i = 1; i <= 5; i += 1) {
      const settled = computeAtomicQuotexSettlement({
        uid: 'u5',
        tradeId: `trd_loss_${i}`,
        displayName: 'Five Trades',
        country: 'BD',
        pair: 'EUR/USD (OTC)',
        direction: 'BUY',
        amount: 1000,
        payoutPercent: 92,
        entryPrice: 1.092,
        exitPrice: 1.091,
        settledAtMs: baseTs + i * 1000,
        existingUser: userState,
        existingDailyBalance: dailyState,
      });
      userState = settled.nextUser;
      dailyState = settled.nextDailyBalance;
      assert.equal(settled.nextTrade.balanceAfter, 10000 - i * 1000);
      // Remaining open trades decrement -> available balance stays consistently 5000!
      const remainingOpen = Array.from({ length: 5 - i }, () => ({ amount: 1000 }));
      assert.equal(computeAvailableLiveBalance(userState.balance, remainingOpen), 5000);
    }

    assert.equal(userState.balance, 5000);
    assert.equal(userState.totalProfit, -5000);
    assert.equal(userState.losses, 5);
    assert.equal(dailyState?.openingBalance, 10000);
    assert.equal(dailyState?.closingBalance, 5000);
  });

  it('maps trade docs and users into closedTrades and sorted leaderboard cleanly', () => {
    const closed = quotexTradeDocToClosedTrade({
      id: 'trd_abc1',
      uid: 'u1',
      symbol: 'EURUSD_OTC',
      pair: 'EUR/USD (OTC)',
      direction: 'BUY',
      amount: 1000,
      payoutPercent: 92,
      entryPrice: 1.09,
      exitPrice: 1.095,
      result: 'WIN',
      pnl: 920,
      balanceAfter: 10920,
      createdAtMs: 1765770000000,
    });
    assert.equal(closed.outcome, 'WON');
    assert.equal(closed.profitLoss, 920);
    assert.equal(closed.totalReturn, 1920);

    const lb = quotexUsersToLeaderboardEntries(
      [
        {
          uid: 'u_loss',
          displayName: 'Loss Trader',
          country: 'BD',
          balance: 9000,
          totalProfit: -1000,
          totalTurnover: 1000,
          wins: 0,
          losses: 1,
          isPublicLeaderboard: true,
        },
        {
          uid: 'u_win',
          displayName: 'Win Trader',
          country: 'US',
          balance: 12000,
          totalProfit: 2000,
          totalTurnover: 5000,
          wins: 4,
          losses: 1,
          isPublicLeaderboard: true,
        },
      ],
      'u_loss'
    );
    assert.equal(lb[0].traderName, 'Win Trader');
    assert.equal(lb[0].rank, 1);
    assert.equal(lb[1].traderName, 'Loss Trader');
    assert.equal(lb[1].rank, 0);
    assert.equal(lb[1].netProfit, -1000);
    assert.equal(lb[1].isCurrentUser, true);
  });

  it('handles mixed WIN/LOSS/DRAW sequence and clamps negative balance safely to 0', () => {
    let userState: Parameters<typeof computeAtomicQuotexSettlement>[0]['existingUser'] = {
      balance: 200,
      totalProfit: 0,
      totalTurnover: 0,
      wins: 0,
      losses: 0,
      displayName: 'Mixed Trader',
      country: 'BD',
    };
    let dailyState: Parameters<typeof computeAtomicQuotexSettlement>[0]['existingDailyBalance'] = null;
    const t0 = Date.UTC(2026, 11, 15, 1, 0, 0);

    // 1) DRAW keeps balance at 200 and netPnl at 0
    const sDraw = computeAtomicQuotexSettlement({
      uid: 'u_mix',
      tradeId: 'trd_draw',
      displayName: 'Mixed Trader',
      country: 'BD',
      pair: 'EUR/USD (OTC)',
      direction: 'BUY',
      amount: 100,
      payoutPercent: 92,
      entryPrice: 1.0915,
      exitPrice: 1.0915,
      settledAtMs: t0,
      existingUser: userState,
      existingDailyBalance: dailyState,
    });
    userState = sDraw.nextUser;
    dailyState = sDraw.nextDailyBalance;
    assert.equal(sDraw.newBalance, 200);
    assert.equal(userState.wins, 0);
    assert.equal(userState.losses, 0);
    assert.equal(dailyState.netPnl, 0);
    assert.equal(dailyState.tradesCount, 1);

    // 2) WIN +$92 -> $292
    const sWin = computeAtomicQuotexSettlement({
      uid: 'u_mix',
      tradeId: 'trd_win',
      displayName: 'Mixed Trader',
      country: 'BD',
      pair: 'EUR/USD (OTC)',
      direction: 'SELL',
      amount: 100,
      payoutPercent: 92,
      entryPrice: 1.092,
      exitPrice: 1.091,
      settledAtMs: t0 + 10_000,
      existingUser: userState,
      existingDailyBalance: dailyState,
    });
    userState = sWin.nextUser;
    dailyState = sWin.nextDailyBalance;
    assert.equal(sWin.newBalance, 292);
    assert.equal(dailyState.netPnl, 92);

    // 3) LOSS exceeding balance clamps newBalance at 0 safely
    const sBigLoss = computeAtomicQuotexSettlement({
      uid: 'u_mix',
      tradeId: 'trd_big_loss',
      displayName: 'Mixed Trader',
      country: 'BD',
      pair: 'EUR/USD (OTC)',
      direction: 'BUY',
      amount: 500,
      payoutPercent: 92,
      entryPrice: 1.092,
      exitPrice: 1.091,
      settledAtMs: t0 + 20_000,
      existingUser: userState,
      existingDailyBalance: dailyState,
    });
    assert.equal(sBigLoss.newBalance, 0);
    assert.equal(computeAvailableLiveBalance(sBigLoss.newBalance, [{ amount: 50 }]), 0);
  });

  it('keeps LOSS deducted, credits WIN 90%, refunds DRAW, and locks daily openingBalance when stakeAlreadyDeducted=true', () => {
    const t0 = Date.UTC(2026, 11, 15, 6, 0, 0);

    // Initial balance $18,005.46 -> user opens $5,000 LIVE trade (deducted immediately -> $13,005.46)
    const afterOpen1 = 18005.46 - 5000;
    assert.equal(afterOpen1, 13005.46);
    assert.equal(
      computeAvailableLiveBalance(afterOpen1, [{ amount: 5000, stakeDeducted: true }]),
      13005.46
    );

    // 1) $5,000 LOSS settles -> balance stays $13,005.46 (NOT reverted to $18,005.46!), totalProfit = -5000
    const lossSettle = computeAtomicQuotexSettlement({
      uid: 'u_gmail_1',
      tradeId: 'trd_loss_5k',
      email: 'shifatfx86@gmail.com',
      emailVerified: true,
      displayName: 'shifatfx86',
      country: 'BD',
      pair: 'EUR/USD (OTC)',
      direction: 'BUY',
      amount: 5000,
      payoutPercent: 90,
      entryPrice: 1.095,
      exitPrice: 1.091,
      settledAtMs: t0,
      stakeAlreadyDeducted: true,
      otherOpenDeductedStakes: 0,
      existingUser: {
        balance: afterOpen1,
        totalProfit: 0,
        totalTurnover: 0,
        wins: 0,
        losses: 0,
        displayName: 'shifatfx86',
        country: 'BD',
      },
      existingDailyBalance: null,
    });

    assert.equal(lossSettle.result, 'LOSS');
    assert.equal(lossSettle.pnl, -5000);
    assert.equal(lossSettle.newBalance, 13005.46);
    assert.equal(lossSettle.nextUser.balance, 13005.46);
    assert.equal(lossSettle.nextUser.totalProfit, -5000);
    assert.equal(lossSettle.nextUser.losses, 1);
    assert.equal(lossSettle.nextUser.email, 'shifatfx86@gmail.com');
    assert.equal(lossSettle.nextUser.emailVerified, true);
    assert.equal(lossSettle.nextDailyBalance.openingBalance, 18005.46);
    assert.equal(lossSettle.nextDailyBalance.closingBalance, 13005.46);
    assert.equal(lossSettle.nextDailyBalance.netPnl, -5000);

    // 2) User opens $1,000 LIVE trade at 90% payout (deducted -> $12,005.46), then settles WIN (+$1,900 credited -> $13,905.46)
    const afterOpen2 = lossSettle.newBalance - 1000;
    const winSettle = computeAtomicQuotexSettlement({
      uid: 'u_gmail_1',
      tradeId: 'trd_win_1k',
      email: 'shifatfx86@gmail.com',
      emailVerified: true,
      displayName: 'shifatfx86',
      country: 'BD',
      pair: 'EUR/USD (OTC)',
      direction: 'BUY',
      amount: 1000,
      payoutPercent: 90,
      entryPrice: 1.091,
      exitPrice: 1.094,
      settledAtMs: t0 + 60_000,
      stakeAlreadyDeducted: true,
      otherOpenDeductedStakes: 0,
      existingUser: {
        ...lossSettle.nextUser,
        balance: afterOpen2,
      },
      existingDailyBalance: lossSettle.nextDailyBalance,
    });

    assert.equal(winSettle.result, 'WIN');
    assert.equal(winSettle.pnl, 900);
    assert.equal(winSettle.newBalance, 13905.46);
    assert.equal(winSettle.nextUser.totalProfit, -4100);
    assert.equal(winSettle.nextUser.wins, 1);
    assert.equal(winSettle.nextDailyBalance.openingBalance, 18005.46);
    assert.equal(winSettle.nextDailyBalance.closingBalance, 13905.46);
    assert.equal(winSettle.nextDailyBalance.netPnl, -4100);

    // 3) Standalone $1,000 @ 90% WIN leaderboard entry ranks #1 with +900 netProfit
    const standaloneWin = computeAtomicQuotexSettlement({
      uid: 'u_fresh',
      tradeId: 'trd_fresh_win',
      displayName: 'shifatfx86',
      country: 'BD',
      pair: 'EUR/USD (OTC)',
      direction: 'BUY',
      amount: 1000,
      payoutPercent: 90,
      entryPrice: 1.091,
      exitPrice: 1.094,
      settledAtMs: t0 + 120_000,
      stakeAlreadyDeducted: true,
      existingUser: {
        balance: 9000,
        totalProfit: 0,
        totalTurnover: 0,
        wins: 0,
        losses: 0,
        displayName: 'shifatfx86',
        country: 'BD',
      },
      existingDailyBalance: null,
    });
    assert.equal(standaloneWin.newBalance, 10900);
    const lb = quotexUsersToLeaderboardEntries([standaloneWin.nextUser], 'u_fresh');
    assert.equal(lb[0].rank, 1);
    assert.equal(lb[0].netProfit, 900);
    assert.equal(lb[0].isCurrentUser, true);

    // 4) DRAW refunds exact $500 stake when stakeAlreadyDeducted=true
    const drawSettle = computeAtomicQuotexSettlement({
      uid: 'u_fresh',
      tradeId: 'trd_draw_500',
      displayName: 'shifatfx86',
      country: 'BD',
      pair: 'EUR/USD (OTC)',
      direction: 'BUY',
      amount: 500,
      payoutPercent: 90,
      entryPrice: 1.091,
      exitPrice: 1.091,
      settledAtMs: t0 + 180_000,
      stakeAlreadyDeducted: true,
      existingUser: {
        ...standaloneWin.nextUser,
        balance: standaloneWin.newBalance - 500,
      },
      existingDailyBalance: standaloneWin.nextDailyBalance,
    });
    assert.equal(drawSettle.result, 'DRAW');
    assert.equal(drawSettle.newBalance, 10900);
  });

  it('avoids double-deducting active trades already marked stakeDeducted=true', () => {
    assert.equal(
      computeAvailableLiveBalance(13005.46, [
        { amount: 5000, stakeDeducted: true },
        { amount: 1000, stakeDeducted: false },
        { amount: 250 },
      ]),
      11755.46
    );
  });

  it('adds otherOpenDeductedStakes to initialOpeningBalance even when stakeAlreadyDeducted is false', () => {
    const t0 = Date.UTC(2026, 3, 18, 12, 0, 0);
    const settled = computeAtomicQuotexSettlement({
      uid: 'u_open_stakes',
      tradeId: 'tr_unded_1',
      displayName: 'Trader',
      country: 'BD',
      pair: 'EUR/USD (OTC)',
      direction: 'BUY',
      amount: 100,
      payoutPercent: 90,
      entryPrice: 1.091,
      exitPrice: 1.095,
      settledAtMs: t0,
      seedInitialBalance: 1000,
      stakeAlreadyDeducted: false,
      otherOpenDeductedStakes: 200,
      existingUser: null,
      existingDailyBalance: null,
    });
    assert.equal(settled.newBalance, 1090);
    assert.equal(settled.nextDailyBalance.openingBalance, 1200);
    assert.equal(settled.nextDailyBalance.closingBalance, 1090);
  });

  it('reconciles multi-day daily balance history accurately from closed WIN/LOSS/DRAW trades', () => {
    const day1 = Date.UTC(2026, 3, 16, 15, 0, 0);
    const day2 = Date.UTC(2026, 3, 17, 15, 0, 0);
    const rows = reconcileDailyBalancesFromClosedTrades(
      [
        {
          id: 't1',
          symbol: 'EURUSD_OTC',
          pair: 'EUR/USD (OTC)',
          direction: 'UP',
          amount: 100,
          payoutPercent: 90,
          entryPrice: 1.09,
          closePrice: 1.092,
          openedAt: day1 - 30_000,
          expiresAt: day1,
          settledAt: day1,
          durationSeconds: 30,
          outcome: 'WON',
          profitLoss: 90,
          totalReturn: 190,
        },
        {
          id: 't2',
          symbol: 'EURUSD_OTC',
          pair: 'EUR/USD (OTC)',
          direction: 'DOWN',
          amount: 50,
          payoutPercent: 90,
          entryPrice: 1.09,
          closePrice: 1.09,
          openedAt: day2 - 60_000,
          expiresAt: day2 - 30_000,
          settledAt: day2 - 30_000,
          durationSeconds: 30,
          outcome: 'TIE',
          profitLoss: 0,
          totalReturn: 50,
        },
        {
          id: 't3',
          symbol: 'EURUSD_OTC',
          pair: 'EUR/USD (OTC)',
          direction: 'UP',
          amount: 40,
          payoutPercent: 90,
          entryPrice: 1.092,
          closePrice: 1.091,
          openedAt: day2 - 30_000,
          expiresAt: day2,
          settledAt: day2,
          durationSeconds: 30,
          outcome: 'LOST',
          profitLoss: -40,
          totalReturn: 0,
        },
      ],
      1050
    );

    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], {
      dateKey: '2026-04-17',
      openingBalance: 1090,
      closingBalance: 1050,
      netPnl: -40,
      tradesCount: 2,
    });
    assert.deepEqual(rows[1], {
      dateKey: '2026-04-16',
      openingBalance: 1000,
      closingBalance: 1090,
      netPnl: 90,
      tradesCount: 1,
    });
  });

  it('marks optimistic live trades as stakeDeducted=true so computeAvailableLiveBalance never double-deducts', () => {
    const initial: AccountState = {
      accountMode: 'LIVE',
      balance: 9205.46,
      demoBalance: 10000,
      liveBalance: 9205.46,
      activeTrades: [],
      closedTrades: [],
      transactions: [],
      leaderboard: [],
      serverTime: 1_776_000_000_000,
    };
    const next = applyOptimisticTradeToState(initial, {
      id: 'tr_single_deduct',
      symbol: 'GBPUSD_OTC',
      pair: 'GBP/USD (OTC)',
      direction: 'DOWN',
      amount: 100,
      payoutPercent: 90,
      entryPrice: 1.30832,
      openedAt: 1_776_000_000_000,
      expiresAt: 1_776_000_060_000,
      durationSeconds: 60,
    });
    assert.equal(next.liveBalance, 9105.46);
    assert.equal(next.activeTrades[0]?.stakeDeducted, true);
    assert.equal(computeAvailableLiveBalance(next.liveBalance, next.activeTrades), 9105.46);
  });

  it('prevents Live balance rebound across burst trades using pendingUncommittedOpenIds', () => {
    const activeTrades = [
      { id: 't1', amount: 100, stakeDeducted: true },
      { id: 't2', amount: 100, stakeDeducted: true },
      { id: 't3', amount: 100, stakeDeducted: true },
      { id: 't4', amount: 100, stakeDeducted: true },
      { id: 't5', amount: 100, stakeDeducted: true },
    ];
    const pendingOpens = new Set(['t1', 't2', 't3', 't4', 't5']);

    // Before any cloud RPC returns, authoritative balance is $1000 -> available stays $500
    assert.equal(computeAvailableLiveBalance(1000, activeTrades, pendingOpens), 500);

    // After each trade commits sequentially in cloud, available balance stays rock-steady at $500
    const cloudBalances = [900, 800, 700, 600, 500];
    for (let i = 0; i < activeTrades.length; i += 1) {
      pendingOpens.delete(activeTrades[i].id);
      assert.equal(
        computeAvailableLiveBalance(cloudBalances[i], activeTrades, pendingOpens),
        500
      );
    }
  });

  it('rejects stale or concurrent realtime profile snapshots via shouldAcceptRealtimeProfileSnapshot', () => {
    const prevDoc = {
      uid: 'u1',
      balance: 900,
      wins: 3,
      losses: 1,
      totalProfit: 170,
      updatedAtMs: 50_000,
    };

    // Reject while pending cloud open, settlement, or synchronous settling is active
    assert.equal(
      shouldAcceptRealtimeProfileSnapshot({
        incoming: { ...prevDoc, balance: 1000, updatedAtMs: 51_000 },
        prevDoc,
        hasPendingCloudOpen: true,
        hasPendingCloudSettlement: false,
        isSettling: false,
        lastLocalMutationAtMs: 50_500,
        lastConfirmedCloudUpdatedAtMs: 50_000,
        isLoggedOut: false,
        hasCurrentUser: true,
      }),
      false
    );
    assert.equal(
      shouldAcceptRealtimeProfileSnapshot({
        incoming: { ...prevDoc, balance: 1000, updatedAtMs: 51_000 },
        prevDoc,
        hasPendingCloudOpen: false,
        hasPendingCloudSettlement: true,
        isSettling: false,
        lastLocalMutationAtMs: 50_500,
        lastConfirmedCloudUpdatedAtMs: 50_000,
        isLoggedOut: false,
        hasCurrentUser: true,
      }),
      false
    );

    // Reject out-of-order snapshot older than lastConfirmedCloudUpdatedAtMs
    assert.equal(
      shouldAcceptRealtimeProfileSnapshot({
        incoming: { ...prevDoc, balance: 1000, updatedAtMs: 49_000 },
        prevDoc,
        hasPendingCloudOpen: false,
        hasPendingCloudSettlement: false,
        isSettling: false,
        lastLocalMutationAtMs: 0,
        lastConfirmedCloudUpdatedAtMs: 50_000,
        isLoggedOut: false,
        hasCurrentUser: true,
      }),
      false
    );

    // Reject empty switch doc
    assert.equal(
      shouldAcceptRealtimeProfileSnapshot({
        incoming: { uid: 'u1', balance: 0, wins: 0, losses: 0, totalProfit: 0, updatedAtMs: 55_000 },
        prevDoc,
        hasPendingCloudOpen: false,
        hasPendingCloudSettlement: false,
        isSettling: false,
        lastLocalMutationAtMs: 0,
        lastConfirmedCloudUpdatedAtMs: 50_000,
        isLoggedOut: false,
        hasCurrentUser: true,
      }),
      false
    );

    // Accept strictly newer confirmed snapshot when queue is clear
    assert.equal(
      shouldAcceptRealtimeProfileSnapshot({
        incoming: { ...prevDoc, balance: 1090, wins: 4, totalProfit: 260, updatedAtMs: 52_000 },
        prevDoc,
        hasPendingCloudOpen: false,
        hasPendingCloudSettlement: false,
        isSettling: false,
        lastLocalMutationAtMs: 0,
        lastConfirmedCloudUpdatedAtMs: 50_000,
        isLoggedOut: false,
        hasCurrentUser: true,
      }),
      true
    );

    // Reject stale duplicate row with fewer trades even if heartbeat bumped updatedAtMs
    assert.equal(
      shouldAcceptRealtimeProfileSnapshot({
        incoming: {
          uid: 'dup-uid',
          balance: 97,
          wins: 1,
          losses: 1,
          totalProfit: -3,
          updatedAtMs: 99_000,
        },
        prevDoc: {
          uid: 'u1',
          balance: 218,
          wins: 2,
          losses: 1,
          totalProfit: 18,
          updatedAtMs: 60_000,
        },
        hasPendingCloudOpen: false,
        hasPendingCloudSettlement: false,
        isSettling: false,
        lastLocalMutationAtMs: 0,
        lastConfirmedCloudUpdatedAtMs: 60_000,
        isLoggedOut: false,
        hasCurrentUser: true,
      }),
      false
    );

    // Reject stale $180 snapshot with fewer settled trades after two $10 wins took $200 -> $218
    assert.equal(
      shouldAcceptRealtimeProfileSnapshot({
        incoming: {
          uid: 'u1',
          balance: 180,
          wins: 0,
          losses: 0,
          totalProfit: 0,
          updatedAtMs: 65_000,
        },
        prevDoc: {
          uid: 'u1',
          balance: 218,
          wins: 2,
          losses: 0,
          totalProfit: 18,
          updatedAtMs: 60_000,
        },
        hasPendingCloudOpen: false,
        hasPendingCloudSettlement: false,
        isSettling: false,
        lastLocalMutationAtMs: 0,
        lastConfirmedCloudUpdatedAtMs: 60_000,
        isLoggedOut: false,
        hasCurrentUser: true,
      }),
      false
    );

    // Reject un-timestamped snapshot once a confirmed cloud timestamp exists
    assert.equal(
      shouldAcceptRealtimeProfileSnapshot({
        incoming: {
          uid: 'u1',
          balance: 97,
          wins: 2,
          losses: 0,
          totalProfit: 18,
          updatedAtMs: 0,
        },
        prevDoc: {
          uid: 'u1',
          balance: 218,
          wins: 2,
          losses: 0,
          totalProfit: 18,
          updatedAtMs: 60_000,
        },
        hasPendingCloudOpen: false,
        hasPendingCloudSettlement: false,
        isSettling: false,
        lastLocalMutationAtMs: 0,
        lastConfirmedCloudUpdatedAtMs: 60_000,
        isLoggedOut: false,
        hasCurrentUser: true,
      }),
      false
    );

    // Accept legitimate admin balance adjustment (same trade count, strictly newer timestamp)
    assert.equal(
      shouldAcceptRealtimeProfileSnapshot({
        incoming: {
          uid: 'u1',
          balance: 518,
          wins: 2,
          losses: 0,
          totalProfit: 18,
          updatedAtMs: 62_000,
        },
        prevDoc: {
          uid: 'u1',
          balance: 218,
          wins: 2,
          losses: 0,
          totalProfit: 18,
          updatedAtMs: 60_000,
        },
        hasPendingCloudOpen: false,
        hasPendingCloudSettlement: false,
        isSettling: false,
        lastLocalMutationAtMs: 0,
        lastConfirmedCloudUpdatedAtMs: 60_000,
        isLoggedOut: false,
        hasCurrentUser: true,
      }),
      true
    );
  });

  it('never double-deducts rapid 4x$500 burst trades when committedOpenTradeIds includes already-opened trades', () => {
    const startBalance = 62104.76;
    const tradeIds = ['tr-burst-1', 'tr-burst-2', 'tr-burst-3', 'tr-burst-4'];
    let state: AccountState = {
      accountMode: 'LIVE',
      balance: startBalance,
      demoBalance: 10000,
      liveBalance: startBalance,
      activeTrades: [],
      closedTrades: [],
      transactions: [],
      leaderboard: [],
      serverTime: 1_798_304_000_000,
    };

    for (let i = 0; i < tradeIds.length; i += 1) {
      state = applyOptimisticTradeToState(state, {
        id: tradeIds[i],
        symbol: 'EURUSD_OTC',
        pair: 'EUR/USD (OTC)',
        direction: 'UP',
        amount: 500,
        payoutPercent: 92,
        entryPrice: 1.09,
        openedAt: 1_798_304_000_000 + i,
        expiresAt: 1_798_304_060_000 + i,
        durationSeconds: 60,
      });
    }
    assert.equal(state.liveBalance, 60104.76);

    // Simulate RPC retry / already_opened returning the latest DB balance (all 4 already deducted)
    // while client's pendingCloudOpenIds still contains trades 2..4.
    const stalePendingOpens = new Set(['tr-burst-2', 'tr-burst-3', 'tr-burst-4']);
    const committedFromSameDbRow = new Set(tradeIds);

    assert.equal(
      computeAvailableLiveBalance(60104.76, state.activeTrades, stalePendingOpens, committedFromSameDbRow),
      60104.76
    );

    // When only trades 1 & 2 are committed in the DB snapshot (balance = 61104.76),
    // only uncommitted trades 3 & 4 are subtracted -> still exactly 60104.76!
    assert.equal(
      computeAvailableLiveBalance(
        61104.76,
        state.activeTrades,
        new Set(['tr-burst-1', 'tr-burst-2', 'tr-burst-3', 'tr-burst-4']),
        ['tr-burst-1', 'tr-burst-2']
      ),
      60104.76
    );

    // Guard non-finite inputs cleanly
    assert.equal(computeAvailableLiveBalance(Number.NaN, state.activeTrades), 0);
  });

  it('computes exact 0ms optimistic settlement balance directly from local liveBalance', () => {
    // Starting from 62104.76 with 4x$500 already deducted -> 60104.76
    const after3Wins1Draw = applyOptimisticSettlementsToLiveBalance(60104.76, [
      { amount: 500, result: 'WIN', pnl: 460, stakeAlreadyDeductedLocally: true },
      { amount: 500, result: 'WIN', pnl: 460, stakeAlreadyDeductedLocally: true },
      { amount: 500, result: 'WIN', pnl: 460, stakeAlreadyDeductedLocally: true },
      { amount: 500, result: 'DRAW', pnl: 0, stakeAlreadyDeductedLocally: true },
    ]);
    assert.equal(after3Wins1Draw, 63484.76);

    const after3Wins1Loss = applyOptimisticSettlementsToLiveBalance(60104.76, [
      { amount: 500, result: 'WIN', pnl: 460, stakeAlreadyDeductedLocally: true },
      { amount: 500, result: 'WIN', pnl: 460, stakeAlreadyDeductedLocally: true },
      { amount: 500, result: 'WIN', pnl: 460, stakeAlreadyDeductedLocally: true },
      { amount: 500, result: 'LOSS', pnl: -500, stakeAlreadyDeductedLocally: true },
    ]);
    assert.equal(after3Wins1Loss, 62984.76);

    // Un-deducted local trade uses pnl delta directly
    const afterUndeductedLoss = applyOptimisticSettlementsToLiveBalance(62104.76, [
      { amount: 500, result: 'LOSS', pnl: -500, stakeAlreadyDeductedLocally: false },
    ]);
    assert.equal(afterUndeductedLoss, 61604.76);
  });

  it('does not double-deduct already committed trades in reconcileAccountStateWithPendingTrades', () => {
    const serverState: AccountState = {
      accountMode: 'LIVE',
      balance: 60104.76,
      demoBalance: 10000,
      liveBalance: 60104.76,
      activeTrades: [],
      closedTrades: [],
      transactions: [],
      leaderboard: [],
      serverTime: 1_798_304_000_000,
    };
    const pendingTrade = {
      id: 'tr-committed-1',
      symbol: 'EURUSD_OTC' as const,
      pair: 'EUR/USD (OTC)',
      direction: 'UP' as const,
      amount: 500,
      payoutPercent: 92,
      entryPrice: 1.09,
      openedAt: 1_798_304_000_000,
      expiresAt: 1_798_304_060_000,
      durationSeconds: 60 as const,
      stakeDeducted: true,
    };

    const reconciled = reconcileAccountStateWithPendingTrades(
      serverState,
      [{ trade: pendingTrade, accountMode: 'LIVE' }],
      new Set(['tr-committed-1'])
    );
    assert.equal(reconciled.liveBalance, 60104.76);
    assert.equal(reconciled.activeTrades.length, 1);
    assert.equal(reconciled.activeTrades[0].id, 'tr-committed-1');
  });

  it('settles 13 concurrent $50 wins with bounded concurrency <= 6 and isolates transient rejections', async () => {
    const trades = Array.from({ length: 13 }, (_, idx) => ({
      id: `tr_win_50_${idx + 1}`,
      amount: 50,
      index: idx,
    }));

    let activeCount = 0;
    let maxActive = 0;

    const results = await runWithBoundedConcurrency(trades, 6, async (trade) => {
      activeCount += 1;
      if (activeCount > maxActive) maxActive = activeCount;
      // Vary completion time so items finish out of order
      const delayMs = trade.index % 3 === 0 ? 15 : trade.index % 3 === 1 ? 5 : 10;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      activeCount -= 1;

      if (trade.index === 4) {
        throw new Error('transient network timeout');
      }
      return { id: trade.id, pnl: 46 };
    });

    assert.equal(results.length, 13);
    assert.ok(maxActive <= 6, `expected maxActive <= 6, got ${maxActive}`);
    assert.ok(maxActive >= 2, `expected parallel execution, got maxActive=${maxActive}`);

    const succeeded = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    assert.equal(succeeded.length, 12);
    assert.equal(failed.length, 1);
    assert.equal(results[4].ok, false);

    // Order matches input indices
    for (let i = 0; i < trades.length; i += 1) {
      if (i === 4) continue;
      const item = results[i];
      assert.equal(item.ok, true);
      if (item.ok) {
        assert.equal(item.value.id, trades[i].id);
      }
    }
  });

  it('picks the most advanced snapshot (13 wins) even when HTTP responses arrive out of order', () => {
    const makeSnapshot = (wins: number, turnover: number, balance: number, updatedAtMs: number) => ({
      nextUser: {
        uid: 'u13',
        displayName: 'Burst Trader',
        country: 'BD',
        balance,
        totalProfit: wins * 46,
        totalTurnover: turnover,
        wins,
        losses: 0,
        isPublicLeaderboard: true as const,
        updatedAtMs,
      },
    });

    const outOfOrder = [
      makeSnapshot(6, 300, 1276, 100_006),
      makeSnapshot(13, 650, 1598, 100_013),
      makeSnapshot(9, 450, 1414, 100_009),
      makeSnapshot(11, 550, 1506, 100_011),
    ];

    const best = pickMostAdvancedQuotexUser(outOfOrder);
    assert.ok(best !== null);
    assert.equal(best.nextUser.wins, 13);
    assert.equal(best.nextUser.totalTurnover, 650);
    assert.equal(best.nextUser.balance, 1598);

    // Same wins/losses -> tie-break by higher totalTurnover, then higher updatedAtMs
    const tieBreak = [
      makeSnapshot(13, 650, 1598, 200_000),
      makeSnapshot(13, 700, 1644, 199_000),
      makeSnapshot(13, 700, 1644, 205_000),
    ];
    const bestTie = pickMostAdvancedQuotexUser(tieBreak);
    assert.ok(bestTie !== null);
    assert.equal(bestTie.nextUser.totalTurnover, 700);
    assert.equal(bestTie.nextUser.updatedAtMs, 205_000);

    assert.equal(pickMostAdvancedQuotexUser([]), null);
  });
});



