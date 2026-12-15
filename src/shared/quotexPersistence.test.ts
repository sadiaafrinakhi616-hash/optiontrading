import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateTradeSettlement,
  computeAtomicQuotexSettlement,
  computeAvailableLiveBalance,
  getUtcDateKey,
  quotexTradeDocToClosedTrade,
  quotexUsersToLeaderboardEntries,
} from './quotexPersistence.ts';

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
});

