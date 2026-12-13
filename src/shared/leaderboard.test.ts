import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEADERBOARD_PERIOD_MS,
  buildDailyLeaderboard,
  buildLiveDailyLeaderboard,
  formatLeaderboardResetCountdown,
  generateDailyBaseLeaderboard,
  getLeaderboardWindowBounds,
  normalizeLeaderboardCountryCode,
  reconcileCurrentUserLeaderboardEntries,
} from './leaderboard';
import type { ClosedTrade } from './trading';

function makeClosedTrade(overrides: Partial<ClosedTrade>): ClosedTrade {
  return {
    id: 'tr-1',
    symbol: 'EURUSD_OTC',
    pair: 'EUR/USD (OTC)',
    direction: 'UP',
    amount: 100,
    payoutPercent: 92,
    entryPrice: 1.091,
    closePrice: 1.092,
    openedAt: 1_700_000_000_000,
    expiresAt: 1_700_000_030_000,
    settledAt: 1_700_000_030_000,
    durationSeconds: 30,
    outcome: 'WON',
    profitLoss: 92,
    totalReturn: 192,
    ...overrides,
  };
}

test('leaderboard 24-hour window bounds and countdown formatting', () => {
  const dayStart = Date.UTC(2026, 11, 1, 0, 0, 0);
  const midDay = dayStart + 10 * 3600 * 1000 + 15 * 60 * 1000 + 30 * 1000;
  const bounds = getLeaderboardWindowBounds(midDay);

  assert.equal(bounds.periodStartMs, dayStart);
  assert.equal(bounds.nextResetAtMs, dayStart + LEADERBOARD_PERIOD_MS);
  assert.equal(
    formatLeaderboardResetCountdown(bounds.remainingMs),
    '13:44:30'
  );
  assert.equal(formatLeaderboardResetCountdown(0), '00:00:00');
});

test('buildDailyLeaderboard scopes live profits to the current 24h period and refreshes daily standings', () => {
  const day1 = Date.UTC(2026, 11, 1, 14, 0, 0);
  const day2 = day1 + LEADERBOARD_PERIOD_MS;

  const liveTrades: ClosedTrade[] = [
    makeClosedTrade({ id: 'tr-day1', settledAt: day1 - 1000, profitLoss: 2500 }),
  ];

  const duringDay1 = buildDailyLeaderboard(liveTrades, 'Test Trader', day1);
  const userDay1 = duringDay1.entries.find((e) => e.isCurrentUser);
  assert.equal(userDay1?.tradesCount, 1);
  assert.equal(userDay1?.netProfit, 2500);
  assert.equal(duringDay1.resetAtMs, Date.UTC(2026, 11, 2, 0, 0, 0));

  // After 24h boundary passes, previous day's trades automatically reset for the new daily board
  const duringDay2 = buildDailyLeaderboard(liveTrades, 'Test Trader', day2);
  const userDay2 = duringDay2.entries.find((e) => e.isCurrentUser);
  assert.equal(userDay2?.tradesCount, 0);
  assert.equal(userDay2?.netProfit, 0);

  const day1Base = generateDailyBaseLeaderboard(Math.floor(day1 / LEADERBOARD_PERIOD_MS));
  const day2Base = generateDailyBaseLeaderboard(Math.floor(day2 / LEADERBOARD_PERIOD_MS));
  assert.notEqual(day1Base[2].netProfit, day2Base[2].netProfit);
});

import { validateAdminNotificationInput } from './trading';

test('buildLiveDailyLeaderboard tracks both 24h gross profit and 24h gross loss alongside net P/L', () => {
  const now = Date.UTC(2026, 11, 4, 15, 30, 0);
  const res = buildLiveDailyLeaderboard(
    [
      {
        id: 'u-mixed',
        traderName: 'Mixed Live',
        country: 'BD',
        liveClosedTrades: [
          makeClosedTrade({ id: 'm1', settledAt: now - 8000, outcome: 'WON', profitLoss: 300 }),
          makeClosedTrade({ id: 'm2', settledAt: now - 4000, outcome: 'LOST', profitLoss: -120 }),
        ],
        isCurrentUser: true,
      },
    ],
    now
  );

  const mixed = res.entries.find((e) => e.traderName === 'Mixed Live');
  assert.ok(mixed);
  assert.equal(mixed.grossProfit24h, 300);
  assert.equal(mixed.grossLoss24h, 120);
  assert.equal(mixed.netProfit, 180);

  const base = generateDailyBaseLeaderboard(Math.floor(now / LEADERBOARD_PERIOD_MS));
  assert.ok((base[0].grossProfit24h ?? 0) > base[0].netProfit);
  assert.ok((base[0].grossLoss24h ?? 0) > 0);
});

test('validateAdminNotificationInput sanitizes valid alerts and rejects invalid payloads', () => {
  const badTitle = validateAdminNotificationInput({ title: 'A', message: 'Hello', category: 'INFO' });
  assert.equal(badTitle.valid, false);

  const badMsg = validateAdminNotificationInput({ title: 'Update', message: 'Hi', category: 'INFO' });
  assert.equal(badMsg.valid, false);

  const ok = validateAdminNotificationInput({
    title: '  Weekend   Bonus  ',
    message: 'Deposit $50 today for instant credit.',
    category: 'PROMO',
  });
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.normalized.title, 'Weekend Bonus');
    assert.equal(ok.normalized.category, 'PROMO');
  }
});

test('buildLiveDailyLeaderboard starts from $0 each 24h day and ranks profitable live traders #1 descending', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);
  const res = buildLiveDailyLeaderboard(
    [
      {
        id: 'u-top',
        traderName: 'Rahim Live',
        country: 'BD',
        liveClosedTrades: [
          makeClosedTrade({ id: 'l1', settledAt: now - 5000, profitLoss: 184.5 }),
        ],
        isCurrentUser: true,
      },
      {
        id: 'u-second',
        traderName: 'Karim Live',
        country: 'BD',
        liveClosedTrades: [
          makeClosedTrade({ id: 'l2', settledAt: now - 4000, profitLoss: 92 }),
        ],
      },
      {
        id: 'u-zero',
        traderName: 'Idle Trader',
        country: 'US',
        liveClosedTrades: [],
      },
      {
        id: 'u-loser',
        traderName: 'Loss Live Trader',
        country: 'IN',
        liveClosedTrades: [
          makeClosedTrade({ id: 'l3', settledAt: now - 3000, outcome: 'LOST', profitLoss: -350 }),
        ],
      },
    ],
    now
  );

  // Even a $184.50 daily profit starts from $0 and takes Rank #1 when highest today
  assert.equal(res.entries[0].traderName, 'Rahim Live');
  assert.equal(res.entries[0].rank, 1);
  assert.equal(res.entries[0].netProfit, 184.5);

  // Second live earner ranks #2 directly below #1
  assert.equal(res.entries[1].traderName, 'Karim Live');
  assert.equal(res.entries[1].rank, 2);
  assert.equal(res.entries[1].netProfit, 92);

  // Idle non-current trader with $0 profit is not listed on the board
  assert.equal(
    res.entries.find((e) => e.traderName === 'Idle Trader'),
    undefined
  );

  // Real account loss is recorded with negative netProfit strictly after profitable ranks
  const loser = res.entries.find((e) => e.traderName === 'Loss Live Trader');
  assert.ok(loser);
  assert.equal(loser.netProfit, -350);
  assert.equal(loser.rank, 3);

  // Next 24h cycle resets cleanly back to empty profitable rankings ($0 baseline)
  const nextCycle = buildLiveDailyLeaderboard(
    [
      {
        id: 'u-top',
        traderName: 'Rahim Live',
        country: 'BD',
        liveClosedTrades: [
          makeClosedTrade({ id: 'l1', settledAt: now - 5000, profitLoss: 184.5 }),
        ],
        isCurrentUser: true,
      },
    ],
    now + LEADERBOARD_PERIOD_MS
  );
  assert.equal(nextCycle.entries.length, 1);
  assert.equal(nextCycle.entries[0].netProfit, 0);
  assert.equal(nextCycle.entries[0].tradesCount, 0);
});

test('buildLiveDailyLeaderboard merges current UTC dayKey cloud entries and drops prior day entries across midnight', () => {
  const beforeMidnight = Date.UTC(2026, 11, 12, 23, 59, 59);
  const atMidnight = Date.UTC(2026, 11, 13, 0, 0, 0);

  const cloudRows = [
    {
      uid: 'u-cloud-1',
      dayKey: '2026-12-12',
      displayName: 'Cloud Top Trader',
      country: 'BD',
      netProfitUsd: 450,
      tradesCount: 5,
      winCount: 4,
      turnoverUsd: 600,
    },
    {
      uid: 'u-cloud-stale',
      dayKey: '2026-12-11',
      displayName: 'Yesterday Stale Trader',
      country: 'US',
      netProfitUsd: 9999,
      tradesCount: 10,
      winCount: 10,
      turnoverUsd: 1000,
    },
  ];

  const day1Board = buildLiveDailyLeaderboard(
    [{ id: 'me', traderName: 'Current Trader', country: 'BD', liveClosedTrades: [], isCurrentUser: true }],
    beforeMidnight,
    cloudRows
  );
  assert.equal(day1Board.dayKey, '2026-12-12');
  assert.equal(day1Board.entries[0].traderName, 'Cloud Top Trader');
  assert.equal(day1Board.entries.find((e) => e.traderName === 'Yesterday Stale Trader'), undefined);

  const day2Board = buildLiveDailyLeaderboard(
    [{ id: 'me', traderName: 'Current Trader', country: 'BD', liveClosedTrades: [], isCurrentUser: true }],
    atMidnight,
    cloudRows
  );
  assert.equal(day2Board.dayKey, '2026-12-13');
  assert.equal(day2Board.entries.length, 1);
  assert.equal(day2Board.entries[0].traderName, 'Current Trader');
  assert.equal(day2Board.entries[0].netProfit, 0);
});

test('buildLiveDailyLeaderboard deduplicates country aliases and tallies 5x$1000 live losses accurately', () => {
  const now = Date.UTC(2026, 11, 13, 10, 0, 0);
  assert.equal(normalizeLeaderboardCountryCode('Bangladesh'), 'BD');
  assert.equal(normalizeLeaderboardCountryCode('United States'), 'US');
  assert.equal(normalizeLeaderboardCountryCode('Global'), 'GLOBAL');

  const fiveLosses = Array.from({ length: 5 }, (_, idx) =>
    makeClosedTrade({
      id: `loss-1k-${idx}`,
      amount: 1000,
      outcome: 'LOST',
      profitLoss: -1000,
      totalReturn: 0,
      settledAt: now - (5 - idx) * 1000,
    })
  );

  const board = buildLiveDailyLeaderboard(
    [
      {
        id: 'usr-local-1',
        cloudUid: 'fb-uid-1',
        traderName: 'Shifat Trader',
        country: 'Bangladesh',
        liveClosedTrades: fiveLosses,
        isCurrentUser: true,
      },
      {
        id: 'usr-other-1',
        traderName: 'Other Trader',
        country: 'United States',
        liveClosedTrades: [
          makeClosedTrade({
            id: 'other-win-1',
            amount: 500,
            outcome: 'WON',
            profitLoss: 460,
            totalReturn: 960,
            settledAt: now - 2000,
          }),
        ],
      },
    ],
    now,
    [
      // Stale cloud row for current user under different country alias / uid -> must be deduplicated
      {
        uid: 'fb-uid-1',
        dayKey: '2026-12-13',
        displayName: 'Shifat Trader',
        country: 'BD',
        netProfitUsd: -1000,
        tradesCount: 1,
        winCount: 0,
        turnoverUsd: 1000,
      },
      // Stale cloud row for other trader under alias 'US' vs 'United States' -> must be deduplicated
      {
        uid: 'fb-uid-other-stale',
        dayKey: '2026-12-13',
        displayName: 'Other Trader',
        country: 'US',
        netProfitUsd: -1000,
        tradesCount: 1,
        winCount: 0,
        turnoverUsd: 1000,
      },
    ]
  );

  assert.equal(board.entries.length, 2);
  const current = board.entries.find((e) => e.isCurrentUser);
  assert.ok(current);
  assert.equal(current.netProfit, -5000);
  assert.equal(current.grossLoss24h, 5000);
  assert.equal(current.grossProfit24h, 0);
  assert.equal(current.tradesCount, 5);
  assert.equal(current.rank, 2);
});

test('reconcileCurrentUserLeaderboardEntries eliminates stale -1000 poll flickers after 5 wins', () => {
  const now = Date.UTC(2026, 11, 13, 11, 0, 0);
  const fiveWins = Array.from({ length: 5 }, (_, idx) =>
    makeClosedTrade({
      id: `win-1k-${idx}`,
      amount: 1000,
      outcome: 'WON',
      profitLoss: 920,
      totalReturn: 1920,
      settledAt: now - (5 - idx) * 1000,
    })
  );

  const stalePollEntries = [
    {
      rank: 1,
      traderName: 'Shifat Trader',
      country: 'BD',
      winRate: 0,
      tradesCount: 1,
      netProfit: -1000,
      grossProfit24h: 0,
      grossLoss24h: 1000,
      isCurrentUser: false,
    },
    {
      rank: 2,
      traderName: 'Rival Trader',
      country: 'IN',
      winRate: 100,
      tradesCount: 2,
      netProfit: 1200,
      grossProfit24h: 1200,
      grossLoss24h: 0,
      isCurrentUser: false,
    },
  ];

  const reconciled = reconcileCurrentUserLeaderboardEntries({
    entries: stalePollEntries,
    userId: 'usr-local-1',
    traderName: 'Shifat Trader',
    country: 'Bangladesh',
    liveClosedTrades: fiveWins,
    nowMs: now,
  });

  assert.equal(reconciled.length, 2);
  assert.equal(reconciled[0].traderName, 'Shifat Trader');
  assert.equal(reconciled[0].isCurrentUser, true);
  assert.equal(reconciled[0].netProfit, 4600);
  assert.equal(reconciled[0].tradesCount, 5);
  assert.equal(reconciled[0].rank, 1);
  assert.equal(reconciled[1].traderName, 'Rival Trader');
  assert.equal(reconciled[1].rank, 2);
});


