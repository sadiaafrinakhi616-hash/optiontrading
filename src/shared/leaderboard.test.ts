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
  resolveAuthoritativeDailyUserSummary,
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

  // Non-current losing live accounts do not appear in ranked leaderboard positions
  const loser = res.entries.find((e) => e.traderName === 'Loss Live Trader');
  assert.equal(loser, undefined);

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
  assert.equal(current.rank, 0);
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

import {
  getSampleTop20LeaderboardEntries,
  normalizeAdminLeaderboardSettings,
  validateAdminLeaderboardSettingsInput,
} from './leaderboard';

test('validateAdminLeaderboardSettingsInput enforces max 20 traders, valid names/profits, and sorts descending', () => {
  const sample20 = getSampleTop20LeaderboardEntries();
  assert.equal(sample20.length, 20);

  const tooMany = validateAdminLeaderboardSettingsInput({
    enabled: true,
    mergeWithAutomatic: true,
    customEntries: [
      ...sample20,
      { id: 'extra-21', traderName: 'Extra 21', country: 'BD', netProfit: 100 },
    ],
  });
  assert.equal(tooMany.ok, false);

  const badName = validateAdminLeaderboardSettingsInput({
    enabled: true,
    customEntries: [{ id: 'row-1', traderName: 'A', country: 'BD', netProfit: 500 }],
  });
  assert.equal(badName.ok, false);

  const valid = validateAdminLeaderboardSettingsInput({
    enabled: true,
    mergeWithAutomatic: true,
    customEntries: [
      { id: 'low', traderName: 'Lower Profit', country: 'India', netProfit: 1200.456 },
      { id: 'high', traderName: 'Top King', country: 'Bangladesh', netProfit: 25400.5 },
    ],
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.settings.enabled, true);
    assert.equal(valid.settings.mergeWithAutomatic, true);
    assert.equal(valid.settings.customEntries[0].traderName, 'Top King');
    assert.equal(valid.settings.customEntries[0].country, 'BD');
    assert.equal(valid.settings.customEntries[1].country, 'IN');
    assert.equal(valid.settings.customEntries[1].netProfit, 1200.46);
  }

  const normalized = normalizeAdminLeaderboardSettings({
    enabled: true,
    mergeWithAutomatic: false,
    customEntries: sample20,
  });
  assert.equal(normalized.customEntries.length, 20);
  assert.equal(normalized.mergeWithAutomatic, false);
});

test('buildLiveDailyLeaderboard & reconcileCurrentUserLeaderboardEntries merge Admin Top 20 with automatic live system', () => {
  const now = Date.UTC(2026, 11, 16, 12, 0, 0);
  const adminSettings = {
    enabled: true,
    mergeWithAutomatic: true,
    customEntries: [
      { id: 'c1', traderName: 'VIP Legend', country: 'AE', netProfit: 25000 },
      { id: 'c2', traderName: 'Dhaka Whale', country: 'BD', netProfit: 18000 },
    ],
    updatedAt: now,
  };

  // With mergeWithAutomatic ON: custom entries + automatic live participants both rank together
  const merged = buildLiveDailyLeaderboard(
    [
      {
        id: 'u-live-1',
        traderName: 'Real Live Earner',
        country: 'PK',
        liveClosedTrades: [makeClosedTrade({ id: 'live-1', settledAt: now - 3000, profitLoss: 20500 })],
      },
      {
        id: 'me',
        traderName: 'Current Trader',
        country: 'BD',
        liveClosedTrades: [makeClosedTrade({ id: 'me-1', settledAt: now - 2000, profitLoss: 450 })],
        isCurrentUser: true,
      },
    ],
    now,
    [],
    adminSettings
  );

  assert.equal(merged.entries.length, 4);
  assert.equal(merged.entries[0].traderName, 'VIP Legend');
  assert.equal(merged.entries[0].country, 'AE');
  assert.equal(merged.entries[1].traderName, 'Real Live Earner');
  assert.equal(merged.entries[2].traderName, 'Dhaka Whale');
  assert.equal(merged.entries[3].traderName, 'Current Trader');
  assert.equal(merged.entries[3].isCurrentUser, true);

  // With mergeWithAutomatic OFF: custom entries + current user card only
  const customOnly = buildLiveDailyLeaderboard(
    [
      {
        id: 'u-live-1',
        traderName: 'Real Live Earner',
        country: 'PK',
        liveClosedTrades: [makeClosedTrade({ id: 'live-1', settledAt: now - 3000, profitLoss: 20500 })],
      },
      {
        id: 'me',
        traderName: 'Current Trader',
        country: 'BD',
        liveClosedTrades: [makeClosedTrade({ id: 'me-1', settledAt: now - 2000, profitLoss: 450 })],
        isCurrentUser: true,
      },
    ],
    now,
    [],
    { ...adminSettings, mergeWithAutomatic: false }
  );
  assert.equal(customOnly.entries.length, 3);
  assert.equal(customOnly.entries.find((e) => e.traderName === 'Real Live Earner'), undefined);
  assert.ok(customOnly.entries.find((e) => e.isCurrentUser));

  // Client reconciliation injects admin Top 20 consistently even if poll skipped custom rows
  const reconciled = reconcileCurrentUserLeaderboardEntries({
    entries: [{ rank: 1, traderName: 'Real Live Earner', country: 'PK', winRate: 100, tradesCount: 1, netProfit: 20500 }],
    userId: 'me',
    traderName: 'Current Trader',
    country: 'BD',
    liveClosedTrades: [makeClosedTrade({ id: 'me-2', settledAt: now - 1000, profitLoss: 920 })],
    nowMs: now,
    adminLeaderboardSettings: adminSettings,
  });
  assert.equal(reconciled[0].traderName, 'VIP Legend');
  assert.equal(reconciled[1].traderName, 'Real Live Earner');
  assert.equal(reconciled[2].traderName, 'Dhaka Whale');
  assert.equal(reconciled[3].isCurrentUser, true);
});

test('reconcileCurrentUserLeaderboardEntries deduplicates duplicate trade IDs and current-user display aliases', () => {
  const now = Date.UTC(2026, 11, 21, 10, 0, 0);
  const tradeA = makeClosedTrade({ id: 'dup-1', amount: 10000, profitLoss: 9200, settledAt: now - 5000 });
  const tradeB = makeClosedTrade({ id: 'dup-2', amount: 10000, profitLoss: 29780, settledAt: now - 3000 });
  const reconciled = reconcileCurrentUserLeaderboardEntries({
    entries: [
      {
        rank: 1,
        traderName: 'Shifatfx',
        country: 'BD',
        winRate: 90,
        tradesCount: 70,
        netProfit: 50000,
        grossProfit24h: 50000,
        grossLoss24h: 0,
        isCurrentUser: false,
      },
      {
        rank: 2,
        traderName: 'michal',
        country: 'US',
        winRate: 80,
        tradesCount: 40,
        netProfit: 14220,
        grossProfit24h: 14220,
        grossLoss24h: 0,
        isCurrentUser: false,
      },
    ],
    userId: 'usr-shifat',
    traderName: 'shifatfx86',
    currentUserAliases: ['shifatfx86', 'Shifatfx'],
    country: 'BD',
    // Duplicate tradeA must NOT inflate netProfit above 38980
    liveClosedTrades: [tradeA, tradeA, tradeB],
    nowMs: now,
  });

  assert.equal(reconciled.length, 2);
  assert.equal(reconciled[0].traderName, 'shifatfx86');
  assert.equal(reconciled[0].isCurrentUser, true);
  assert.equal(reconciled[0].tradesCount, 2);
  assert.equal(reconciled[0].netProfit, 38980);
  assert.equal(reconciled[1].traderName, 'michal');
});

test('leaderboard maxDisplayCount defaults to 15 and validates admin overrides (1..50)', () => {
  const defaultNorm = normalizeAdminLeaderboardSettings({ enabled: true, customEntries: [] });
  assert.equal(defaultNorm.maxDisplayCount, 15);

  const clampedHigh = normalizeAdminLeaderboardSettings({
    enabled: true,
    customEntries: [],
    maxDisplayCount: 120,
  });
  assert.equal(clampedHigh.maxDisplayCount, 50);

  const validOverride = validateAdminLeaderboardSettingsInput({
    enabled: true,
    mergeWithAutomatic: true,
    maxDisplayCount: 25,
    customEntries: [],
  });
  assert.equal(validOverride.ok, true);
  if (validOverride.ok) {
    assert.equal(validOverride.settings.maxDisplayCount, 25);
  }

  const invalidLow = validateAdminLeaderboardSettingsInput({
    enabled: true,
    maxDisplayCount: 0,
    customEntries: [],
  });
  assert.equal(invalidLow.ok, false);

  const invalidHigh = validateAdminLeaderboardSettingsInput({
    enabled: true,
    maxDisplayCount: 51,
    customEntries: [],
  });
  assert.equal(invalidHigh.ok, false);
});

test('resolveAuthoritativeDailyUserSummary prevents 30k->70k->30k truncated 400-trade slices from showing fake +19k profit', () => {
  const now = Date.UTC(2026, 11, 28, 12, 0, 0);
  // Simulate newest 400 trades summing to +$19,000 while full day (650 trades: +40k then -40k) nets $0.00
  const truncatedRecentWins = Array.from({ length: 400 }, (_, i) =>
    makeClosedTrade({
      id: `recent-${i}`,
      amount: 100,
      outcome: 'WON',
      profitLoss: 47.5, // 400 * 47.5 = +19,000
      settledAt: now - (400 - i) * 1000,
    })
  );

  // Case 1: daily_balances has exact 650 trades & $0.00 net, while leaderboard_daily was overwritten to +19k (400 trades)
  const resolved = resolveAuthoritativeDailyUserSummary({
    todayTrades: truncatedRecentWins,
    dailyBalanceRow: { netPnl: 0, tradesCount: 650 },
    cloudLeaderboardRow: { netProfitUsd: 19000, tradesCount: 400, winCount: 400 },
  });
  assert.equal(resolved.source, 'DAILY_BALANCE');
  assert.equal(resolved.tradesCount, 650);
  assert.equal(resolved.netProfit, 0);
  assert.equal(resolved.hasCloudLeaderboardDrift, true);

  // Case 2: Equal counts (650 vs 650) where leaderboard_daily drifted to +19k -> atomic daily_balances wins
  const resolvedTie = resolveAuthoritativeDailyUserSummary({
    todayTrades: truncatedRecentWins,
    dailyBalanceRow: { netPnl: 0, tradesCount: 650 },
    cloudLeaderboardRow: { netProfitUsd: 19000, tradesCount: 650, winCount: 330 },
  });
  assert.equal(resolvedTie.source, 'DAILY_BALANCE');
  assert.equal(resolvedTie.netProfit, 0);
  assert.equal(resolvedTie.winCount, 330);
  assert.equal(resolvedTie.hasCloudLeaderboardDrift, true);

  // Case 3: Fresh local trade just settled (651 local vs 650 DB) -> local real-time sum wins
  const allLocal = [
    ...Array.from({ length: 650 }, (_, i) =>
      makeClosedTrade({
        id: `full-${i}`,
        amount: 100,
        outcome: i % 2 === 0 ? 'WON' : 'LOST',
        profitLoss: i % 2 === 0 ? 100 : -100,
        settledAt: now - (651 - i) * 1000,
      })
    ),
    makeClosedTrade({
      id: 'brand-new-loss',
      amount: 500,
      outcome: 'LOST',
      profitLoss: -500,
      settledAt: now,
    }),
  ];
  const resolvedFresh = resolveAuthoritativeDailyUserSummary({
    todayTrades: allLocal,
    dailyBalanceRow: { netPnl: 0, tradesCount: 650 },
    cloudLeaderboardRow: { netProfitUsd: 0, tradesCount: 650, winCount: 325 },
  });
  assert.equal(resolvedFresh.source, 'LOCAL_TRADES');
  assert.equal(resolvedFresh.tradesCount, 651);
  assert.equal(resolvedFresh.netProfit, -500);
  assert.equal(resolvedFresh.hasCloudLeaderboardDrift, true);
});

test('buildLiveDailyLeaderboard keeps distinct traders sharing display name and country (no 15 -> 13 drop)', () => {
  const now = Date.UTC(2026, 11, 30, 12, 0, 0);
  const dayKey = new Date(now).toISOString().slice(0, 10);

  const cloudRows = [
    ...Array.from({ length: 13 }, (_, idx) => ({
      uid: `uid-trader-${idx + 1}`,
      dayKey,
      displayName: `Trader${idx + 1}`,
      country: 'BD',
      netProfitUsd: 1000 - idx * 50,
      tradesCount: 10,
      winCount: 7,
      turnoverUsd: 500,
    })),
    {
      uid: 'uid-dup-name-a',
      dayKey,
      displayName: 'Sifat',
      country: 'BD',
      netProfitUsd: 240,
      tradesCount: 8,
      winCount: 6,
      turnoverUsd: 400,
    },
    {
      uid: 'uid-dup-name-b',
      dayKey,
      displayName: 'Sifat',
      country: 'BD',
      netProfitUsd: 180,
      tradesCount: 6,
      winCount: 4,
      turnoverUsd: 300,
    },
  ];

  const built = buildLiveDailyLeaderboard([], now, cloudRows);
  assert.equal(built.entries.length, 15);
  assert.equal(built.entries.filter((e) => e.traderName === 'Sifat').length, 2);
});

test('reconcileCurrentUserLeaderboardEntries shows shifatfx86 at #4 consistently for a second account', () => {
  const now = Date.UTC(2026, 11, 30, 12, 0, 0);
  const dayKey = new Date(now).toISOString().slice(0, 10);
  const cloudRows = [
    { uid: 'u1', dayKey, displayName: 'Alpha', country: 'BD', netProfitUsd: 9000, tradesCount: 20, winCount: 16, turnoverUsd: 5000 },
    { uid: 'u2', dayKey, displayName: 'Beta', country: 'IN', netProfitUsd: 7500, tradesCount: 18, winCount: 14, turnoverUsd: 4000 },
    { uid: 'u3', dayKey, displayName: 'Gamma', country: 'PK', netProfitUsd: 6000, tradesCount: 15, winCount: 11, turnoverUsd: 3500 },
    { uid: 'u-shifat', dayKey, displayName: 'shifatfx86', country: 'BD', netProfitUsd: 4200, tradesCount: 12, winCount: 9, turnoverUsd: 2000 },
    { uid: 'u5', dayKey, displayName: 'Delta', country: 'BD', netProfitUsd: 2100, tradesCount: 9, winCount: 6, turnoverUsd: 1200 },
  ];

  const built = buildLiveDailyLeaderboard([], now, cloudRows);
  const fromNewAccount = reconcileCurrentUserLeaderboardEntries({
    entries: built.entries,
    userId: 'u-new-account',
    traderName: 'New Trader',
    currentUserAliases: ['new trader'],
    country: 'BD',
    liveClosedTrades: [],
    nowMs: now,
  });

  const shifatEntry = fromNewAccount.find((e) => e.traderName === 'shifatfx86');
  assert.ok(shifatEntry);
  assert.equal(shifatEntry.rank, 4);
  assert.equal(shifatEntry.isCurrentUser, false);
  // All 5 ranked traders + unranked current user summary
  assert.equal(fromNewAccount.length, 6);
});

test('buildLiveDailyLeaderboard produces identical order regardless of tied row arrival order', () => {
  const now = Date.UTC(2026, 11, 30, 12, 0, 0);
  const dayKey = new Date(now).toISOString().slice(0, 10);

  const rowA = { uid: 'u-b', dayKey, displayName: 'Alpha', country: 'BD', netProfitUsd: 500, tradesCount: 10, winCount: 7, turnoverUsd: 500 };
  const rowB = { uid: 'u-a', dayKey, displayName: 'Alpha', country: 'BD', netProfitUsd: 500, tradesCount: 10, winCount: 7, turnoverUsd: 500 };
  const rowC = { uid: 'u-c', dayKey, displayName: 'Beta', country: 'BD', netProfitUsd: 500, tradesCount: 10, winCount: 7, turnoverUsd: 500 };

  const order1 = buildLiveDailyLeaderboard([], now, [rowA, rowC, rowB]).entries.map((e) => e.uid);
  const order2 = buildLiveDailyLeaderboard([], now, [rowC, rowB, rowA]).entries.map((e) => e.uid);
  const order3 = buildLiveDailyLeaderboard([], now, [rowB, rowA, rowC]).entries.map((e) => e.uid);

  assert.deepEqual(order1, ['u-a', 'u-b', 'u-c']);
  assert.deepEqual(order2, order1);
  assert.deepEqual(order3, order1);
});

test('custom admin entry matching active user never duplicates #4/#5 or pushes #15 off the board', () => {
  const now = Date.UTC(2026, 11, 30, 12, 0, 0);
  const dayKey = new Date(now).toISOString().slice(0, 10);
  const adminSettings = {
    enabled: true,
    mergeWithAutomatic: true,
    maxDisplayCount: 15,
    updatedAt: now,
    customEntries: [
      { id: 'c1', traderName: 'Leader1', country: 'US', netProfit: 10000 },
      { id: 'c2', traderName: 'Leader2', country: 'AE', netProfit: 9000 },
      { id: 'c3', traderName: 'michal', country: 'US', netProfit: 7230 },
      { id: 'c4', traderName: 'shifatfx86', country: 'BD', netProfit: 3382 },
      { id: 'c5', traderName: 'aisa', country: 'PK', netProfit: 2970 },
      { id: 'c6', traderName: 'junayed islam', country: 'BD', netProfit: 2500 },
      { id: 'c7', traderName: 'nur trader', country: 'BD', netProfit: 1220 },
      { id: 'c8', traderName: 'Joy', country: 'AE', netProfit: 1200 },
      { id: 'c9', traderName: 'mujahid', country: 'BD', netProfit: 872.9 },
      { id: 'c10', traderName: 'Md rajib', country: 'BD', netProfit: 754 },
      { id: 'c11', traderName: 'musa', country: 'BD', netProfit: 640 },
      { id: 'c12', traderName: 'Shohag', country: 'US', netProfit: 530 },
      { id: 'c13', traderName: 'shuvo', country: 'BD', netProfit: 399.59 },
      { id: 'c14', traderName: 'juga', country: 'BR', netProfit: 300 },
    ],
  };

  const cloudRows = [
    { uid: 'u-shifat', dayKey, displayName: 'shifatfx86', country: 'BD', netProfitUsd: 3382, tradesCount: 12, winCount: 9, turnoverUsd: 2000 },
    { uid: 'u-sifat', dayKey, displayName: 'Sifat', country: 'BD', netProfitUsd: 7.36, tradesCount: 3, winCount: 2, turnoverUsd: 100 },
  ];

  // View from BN Safik ($0)
  const bnSafikView = buildLiveDailyLeaderboard(
    [{ id: 'u-bn', traderName: 'BN Safik', country: 'BD', liveClosedTrades: [], isCurrentUser: true }],
    now,
    cloudRows,
    adminSettings
  ).entries.filter((e) => e.rank > 0);

  // View from shifatfx86 (both via local trades AND via currentUserStatsOverride)
  const shifatLocalView = reconcileCurrentUserLeaderboardEntries({
    entries: bnSafikView,
    userId: 'u-shifat',
    traderName: 'shifatfx86',
    country: 'BD',
    liveClosedTrades: [makeClosedTrade({ id: 't1', settledAt: now - 5000, profitLoss: 3382 })],
    nowMs: now,
    adminLeaderboardSettings: adminSettings,
  }).filter((e) => e.rank > 0);

  const shifatOverrideView = reconcileCurrentUserLeaderboardEntries({
    entries: bnSafikView,
    userId: 'u-shifat',
    traderName: 'shifatfx86',
    country: 'BD',
    liveClosedTrades: [],
    nowMs: now,
    adminLeaderboardSettings: adminSettings,
    currentUserStatsOverride: {
      tradesCount: 12,
      winRate: 75,
      netProfit: 3382,
      grossProfit24h: 3382,
      grossLoss24h: 0,
    },
  }).filter((e) => e.rank > 0);

  for (const view of [bnSafikView, shifatLocalView, shifatOverrideView]) {
    assert.equal(view.length, 15);
    assert.equal(view.filter((e) => e.traderName === 'shifatfx86').length, 1);
    assert.equal(view[3].traderName, 'shifatfx86');
    assert.equal(view[3].rank, 4);
    assert.equal(view[13].traderName, 'juga');
    assert.equal(view[13].rank, 14);
    assert.equal(view[14].traderName, 'Sifat');
    assert.equal(view[14].rank, 15);
  }
  assert.equal(shifatLocalView[3].isCurrentUser, true);
  assert.equal(shifatOverrideView[3].isCurrentUser, true);

  // When real user shifatfx86 earns MORE than custom $3382, other accounts see the higher real profit once
  const upgradedRows = [
    { uid: 'u-shifat', dayKey, displayName: 'shifatfx86', country: 'BD', netProfitUsd: 4000, tradesCount: 15, winCount: 11, turnoverUsd: 2500 },
    { uid: 'u-sifat', dayKey, displayName: 'Sifat', country: 'BD', netProfitUsd: 350, tradesCount: 10, winCount: 8, turnoverUsd: 500 },
  ];
  const upgradedView = buildLiveDailyLeaderboard(
    [{ id: 'u-bn', traderName: 'BN Safik', country: 'BD', liveClosedTrades: [], isCurrentUser: true }],
    now,
    upgradedRows,
    adminSettings
  ).entries.filter((e) => e.rank > 0);

  assert.equal(upgradedView.length, 15);
  assert.equal(upgradedView.filter((e) => e.traderName === 'shifatfx86').length, 1);
  assert.equal(upgradedView[3].netProfit, 4000);
  // Sifat (+$350) beat juga (+$300), so Sifat moves to #14 and juga to #15
  assert.equal(upgradedView[13].traderName, 'Sifat');
  assert.equal(upgradedView[14].traderName, 'juga');
});

test('synthetic srv: UIDs and mismatched local/cloud UIDs never duplicate shifatfx86 as #4 and #5', () => {
  const now = Date.UTC(2026, 11, 30, 12, 0, 0);
  const dayKey = new Date(now).toISOString().slice(0, 10);

  // Case 1: buildLiveDailyLeaderboard receives srv:shifatfx86::BD and a mismatched Firebase UID row
  const built = buildLiveDailyLeaderboard(
    [
      {
        id: 'usr-local-shifat',
        aliasUids: ['usr-local-shifat', 'fb-shifat'],
        traderName: 'shifatfx86',
        country: 'BD',
        liveClosedTrades: [makeClosedTrade({ id: 's1', settledAt: now - 5000, profitLoss: 3382 })],
        isCurrentUser: true,
      },
    ],
    now,
    [
      { uid: 'u1', dayKey, displayName: 'Boss trader official', country: 'AE', netProfitUsd: 11748, tradesCount: 20, winCount: 16, turnoverUsd: 5000 },
      { uid: 'u2', dayKey, displayName: 'tarikul 10x', country: 'BD', netProfitUsd: 8520, tradesCount: 18, winCount: 14, turnoverUsd: 4000 },
      { uid: 'u3', dayKey, displayName: 'michal', country: 'US', netProfitUsd: 7230, tradesCount: 15, winCount: 11, turnoverUsd: 3500 },
      // Synthetic srv: duplicate that previously broke #4/#5
      { uid: 'srv:shifatfx86::BD', dayKey, displayName: 'shifatfx86', country: 'BD', netProfitUsd: 3382, tradesCount: 45, winCount: 35, turnoverUsd: 0 },
      // Mismatched second UID with identical profit/country/name (e.g. cold-start unlinked UID)
      { uid: 'other-unlinked-uid', dayKey, displayName: 'shifatfx86', country: 'BD', netProfitUsd: 3382, tradesCount: 12, winCount: 9, turnoverUsd: 2000 },
      { uid: 'u5', dayKey, displayName: 'aisa', country: 'PK', netProfitUsd: 2970, tradesCount: 10, winCount: 7, turnoverUsd: 1200 },
    ]
  ).entries.filter((e) => e.rank > 0);

  assert.equal(built.filter((e) => e.traderName === 'shifatfx86').length, 1);
  assert.equal(built[3].traderName, 'shifatfx86');
  assert.equal(built[3].rank, 4);
  assert.equal(built[3].isCurrentUser, true);
  assert.equal(built[4].traderName, 'aisa');
  assert.equal(built[4].rank, 5);

  // Case 2: reconcileCurrentUserLeaderboardEntries receives stale srv: and secondary-UID rows
  const reconciled = reconcileCurrentUserLeaderboardEntries({
    entries: [
      { rank: 1, uid: 'u1', traderName: 'Boss trader official', country: 'AE', winRate: 80, tradesCount: 20, netProfit: 11748, isCurrentUser: false },
      { rank: 2, uid: 'u2', traderName: 'tarikul 10x', country: 'BD', winRate: 78, tradesCount: 18, netProfit: 8520, isCurrentUser: false },
      { rank: 3, uid: 'u3', traderName: 'michal', country: 'US', winRate: 73, tradesCount: 15, netProfit: 7230, isCurrentUser: false },
      { rank: 4, uid: 'srv:shifatfx86::BD', traderName: 'shifatfx86', country: 'BD', winRate: 78.5, tradesCount: 45, netProfit: 3382, isCurrentUser: false },
      { rank: 5, uid: 'fb-shifat', traderName: 'shifatfx86', country: 'BD', winRate: 75, tradesCount: 12, netProfit: 3382, isCurrentUser: false },
      { rank: 6, uid: 'unlinked-third-uid', traderName: 'shifatfx86', country: 'BD', winRate: 75, tradesCount: 12, netProfit: 3382, isCurrentUser: false },
      { rank: 7, uid: 'u5', traderName: 'aisa', country: 'PK', winRate: 70, tradesCount: 10, netProfit: 2970, isCurrentUser: false },
    ],
    userId: 'usr-local-shifat',
    currentUserIds: ['usr-local-shifat', 'fb-shifat'],
    traderName: 'shifatfx86',
    country: 'BD',
    liveClosedTrades: [makeClosedTrade({ id: 's1', settledAt: now - 5000, profitLoss: 3382 })],
    nowMs: now,
  }).filter((e) => e.rank > 0);

  assert.equal(reconciled.length, 5);
  assert.equal(reconciled.filter((e) => e.traderName === 'shifatfx86').length, 1);
  assert.equal(reconciled[3].traderName, 'shifatfx86');
  assert.equal(reconciled[3].rank, 4);
  assert.equal(reconciled[3].isCurrentUser, true);
  assert.equal(reconciled[4].traderName, 'aisa');
  assert.equal(reconciled[4].rank, 5);

  // Case 3: Current user with different local profit than stale secondary UID still deduplicates via currentUserIds
  const reconciledWithUpdatedProfit = reconcileCurrentUserLeaderboardEntries({
    entries: [
      { rank: 1, uid: 'fb-shifat', traderName: 'shifatfx86', country: 'BD', winRate: 75, tradesCount: 12, netProfit: 3382, isCurrentUser: false },
      { rank: 2, uid: 'u5', traderName: 'aisa', country: 'PK', winRate: 70, tradesCount: 10, netProfit: 2970, isCurrentUser: false },
    ],
    userId: 'usr-local-shifat',
    currentUserIds: ['usr-local-shifat', 'fb-shifat'],
    traderName: 'shifatfx86',
    country: 'BD',
    liveClosedTrades: [makeClosedTrade({ id: 's2', settledAt: now - 3000, profitLoss: 3900 })],
    nowMs: now,
  }).filter((e) => e.rank > 0);

  assert.equal(reconciledWithUpdatedProfit.length, 2);
  assert.equal(reconciledWithUpdatedProfit[0].netProfit, 3900);
  assert.equal(reconciledWithUpdatedProfit[0].isCurrentUser, true);
});
