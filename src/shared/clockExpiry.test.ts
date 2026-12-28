import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatClockExpiryHHMM,
  getClockExpirySlots,
  getFirstAvailableClockExpiryMs,
  getRunningCandleCloseMs,
  isValidClockExpiryTimestamp,
  isValidTradeDurationSeconds,
  resolveClockExpiryFromSelection,
  validateTradeOrder,
} from './trading.ts';

function utcMs(hour: number, minute: number, second = 0, ms = 0): number {
  return Date.UTC(2026, 11, 28, hour, minute, second, ms);
}

test('getFirstAvailableClockExpiryMs enforces Quotex 30-second candle cutoff rule', () => {
  // Candle opening (12:36:00) -> closes at end of running candle (12:37:00)
  assert.equal(getFirstAvailableClockExpiryMs(utcMs(12, 36, 0)), utcMs(12, 37, 0));
  // Before 30s (12:36:29.999) -> closes at end of running candle (12:37:00)
  assert.equal(getFirstAvailableClockExpiryMs(utcMs(12, 36, 29, 999)), utcMs(12, 37, 0));
  // Exactly 30s (12:36:30.000) -> rolls to next candle close (12:38:00)
  assert.equal(getFirstAvailableClockExpiryMs(utcMs(12, 36, 30, 0)), utcMs(12, 38, 0));
  // After 30s (12:36:55) -> rolls to next candle close (12:38:00)
  assert.equal(getFirstAvailableClockExpiryMs(utcMs(12, 36, 55)), utcMs(12, 38, 0));
  // Running candle close helper
  assert.equal(getRunningCandleCloseMs(utcMs(12, 36, 55)), utcMs(12, 37, 0));
});

test('getClockExpirySlots matches exact 13-slot Quotex grid before and after 30s cutoff', () => {
  // At 12:36:55 (matches user screenshot exactly)
  const afterSlots = getClockExpirySlots(utcMs(12, 36, 55)).map((s) =>
    formatClockExpiryHHMM(s.expiresAtMs, 0)
  );
  assert.deepEqual(afterSlots, [
    '12:38',
    '12:39',
    '12:40',
    '12:41',
    '12:42',
    '12:47',
    '12:52',
    '13:07',
    '13:22',
    '13:37',
    '14:37',
    '15:37',
    '16:37',
  ]);

  // Before 30s cutoff (12:36:10) -> starts at running candle close (12:37)
  const beforeSlots = getClockExpirySlots(utcMs(12, 36, 10)).map((s) =>
    formatClockExpiryHHMM(s.expiresAtMs, 0)
  );
  assert.deepEqual(beforeSlots, [
    '12:37',
    '12:38',
    '12:39',
    '12:40',
    '12:41',
    '12:42',
    '12:47',
    '12:52',
    '13:07',
    '13:22',
    '13:37',
    '14:37',
    '16:37',
  ]);
});

test('resolveClockExpiryFromSelection clamps rolled-over slots and computes exact duration', () => {
  // Opening entry at 12:36:00 -> 12:37:00 (60s)
  const opening = resolveClockExpiryFromSelection({
    nowMs: utcMs(12, 36, 0),
    selectedExpiresAtMs: utcMs(12, 37, 0),
  });
  assert.equal(opening.expiresAtMs, utcMs(12, 37, 0));
  assert.equal(opening.durationSeconds, 60);

  // Mid-candle entry at 12:36:20 -> 12:37:00 (40s)
  const mid = resolveClockExpiryFromSelection({
    nowMs: utcMs(12, 36, 20),
    selectedExpiresAtMs: utcMs(12, 37, 0),
  });
  assert.equal(mid.expiresAtMs, utcMs(12, 37, 0));
  assert.equal(mid.durationSeconds, 40);

  // Last second before cutoff at 12:36:29 -> 12:37:00 (31s)
  const lastBeforeCutoff = resolveClockExpiryFromSelection({
    nowMs: utcMs(12, 36, 29),
    selectedExpiresAtMs: utcMs(12, 37, 0),
  });
  assert.equal(lastBeforeCutoff.expiresAtMs, utcMs(12, 37, 0));
  assert.equal(lastBeforeCutoff.durationSeconds, 31);

  // Stale slot 12:37 selected at 12:36:30 auto-rolls to 12:38:00 (90s)
  const rolledAtCutoff = resolveClockExpiryFromSelection({
    nowMs: utcMs(12, 36, 30),
    selectedExpiresAtMs: utcMs(12, 37, 0),
  });
  assert.equal(rolledAtCutoff.expiresAtMs, utcMs(12, 38, 0));
  assert.equal(rolledAtCutoff.durationSeconds, 90);

  // At 12:36:55 -> 12:38:00 (65s)
  const afterCutoff = resolveClockExpiryFromSelection({
    nowMs: utcMs(12, 36, 55),
    selectedExpiresAtMs: utcMs(12, 38, 0),
  });
  assert.equal(afterCutoff.expiresAtMs, utcMs(12, 38, 0));
  assert.equal(afterCutoff.durationSeconds, 65);
});

test('formatClockExpiryHHMM applies timezone offset accurately', () => {
  // 12:38 UTC == 18:38 UTC+6
  assert.equal(formatClockExpiryHHMM(utcMs(12, 38, 0), 0), '12:38');
  assert.equal(formatClockExpiryHHMM(utcMs(12, 38, 0), 360), '18:38');
  // Wraps across midnight cleanly
  assert.equal(formatClockExpiryHHMM(utcMs(22, 15, 0), 360), '04:15');
});

test('isValidClockExpiryTimestamp and validateTradeOrder accept valid clock-time trades and reject invalid ones', () => {
  const nowBeforeCutoff = utcMs(12, 36, 20);
  const validExpiry = utcMs(12, 37, 0);

  assert.equal(isValidClockExpiryTimestamp(validExpiry, nowBeforeCutoff), true);
  assert.equal(isValidTradeDurationSeconds(40), true);
  // Reject non-minute-aligned timestamp
  assert.equal(isValidClockExpiryTimestamp(validExpiry + 15_000, nowBeforeCutoff), false);
  // Reject too-soon timestamp (< 20s)
  assert.equal(isValidClockExpiryTimestamp(validExpiry, utcMs(12, 36, 45)), false);
  // Reject too-far timestamp (> +245m from running candle close)
  assert.equal(isValidClockExpiryTimestamp(utcMs(17, 0, 0), nowBeforeCutoff), false);

  // Clock-time order with 40s duration is accepted when expiresAt is valid
  const validClockOrder = validateTradeOrder({
    symbol: 'EURUSD_OTC',
    direction: 'UP',
    amount: 100,
    durationSeconds: 40,
    expiresAt: validExpiry,
    nowMs: nowBeforeCutoff,
    entryPrice: 1.0915,
    balance: 1000,
  });
  assert.deepEqual(validClockOrder, { valid: true });

  // Timer-only order with non-preset 40s duration (no expiresAt) is still rejected
  const invalidTimerOrder = validateTradeOrder({
    symbol: 'EURUSD_OTC',
    direction: 'UP',
    amount: 100,
    durationSeconds: 40,
    nowMs: nowBeforeCutoff,
    entryPrice: 1.0915,
    balance: 1000,
  });
  assert.equal(invalidTimerOrder.valid, false);
});
