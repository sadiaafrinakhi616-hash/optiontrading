import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSubCandlesFromHigherTf,
  getFlatCandleRatio,
  repairAndNormalizeRealCandles,
} from './realForexEngine.ts';
import type { Candle } from '../utils/candles.ts';

test('getFlatCandleRatio detects flat quote-only FX bars accurately', () => {
  const flat: Candle[] = [
    { time: 1798184700, open: 1.07158, high: 1.07158, low: 1.07158, close: 1.07158, volume: 0 },
    { time: 1798184760, open: 1.07158, high: 1.07158, low: 1.07158, close: 1.07158, volume: 0 },
  ];
  assert.equal(getFlatCandleRatio(flat), 1);

  const mixed: Candle[] = [
    ...flat,
    { time: 1798184820, open: 1.07158, high: 1.07172, low: 1.07152, close: 1.07168, volume: 12 },
    { time: 1798184880, open: 1.07168, high: 1.07180, low: 1.07160, close: 1.07175, volume: 18 },
  ];
  assert.equal(getFlatCandleRatio(mixed), 0.5);
  assert.equal(getFlatCandleRatio([]), 1);
});

test('buildSubCandlesFromHigherTf creates contiguous non-flat 1m bars preserving parent 5m bounds', () => {
  const parents: Candle[] = [
    { time: 1798184700, open: 1.07110, high: 1.07185, low: 1.07090, close: 1.07160, volume: 50 },
    { time: 1798185000, open: 1.07160, high: 1.07210, low: 1.07140, close: 1.07195, volume: 65 },
  ];

  const sub = buildSubCandlesFromHigherTf(parents, 60, 300, 5, 'EURUSD');
  assert.equal(sub.length, 10);

  for (let i = 1; i < sub.length; i++) {
    assert.equal(sub[i].time - sub[i - 1].time, 60);
    assert.ok(sub[i].high > sub[i].low, `Expected non-flat bar at index ${i}`);
  }

  const firstFive = sub.slice(0, 5);
  assert.equal(firstFive[0].open, parents[0].open);
  assert.equal(firstFive[4].close, parents[0].close);
  assert.equal(Math.max(...firstFive.map((b) => b.high)), parents[0].high);
  assert.equal(Math.min(...firstFive.map((b) => b.low)), parents[0].low);

  // Determinism check
  const subAgain = buildSubCandlesFromHigherTf(parents, 60, 300, 5, 'EURUSD');
  assert.deepEqual(sub, subAgain);
});

test('repairAndNormalizeRealCandles aligns timestamps, repairs flat dashes, and bridges stale tail deterministically', () => {
  const raw: Candle[] = [
    { time: 1798184700, open: 1.07112, high: 1.07112, low: 1.07112, close: 1.07112, volume: 0 },
    { time: 1798184760, open: 1.07112, high: 1.07112, low: 1.07112, close: 1.07112, volume: 0 },
    { time: 1798184950, open: 1.07158, high: 1.07158, low: 1.07158, close: 1.07158, volume: 0 },
  ];
  const nowSec = 1798185600; // 10+ mins later
  const repaired = repairAndNormalizeRealCandles(raw, 60, 5, 'EURUSD', 1.07172, nowSec);

  assert.ok(repaired.length >= 10);
  // All aligned to 60s buckets & strictly contiguous
  for (let i = 0; i < repaired.length; i++) {
    assert.equal(repaired[i].time % 60, 0);
    assert.ok(repaired[i].high > repaired[i].low, `Expected non-flat candle at ${repaired[i].time}`);
    if (i > 0) {
      assert.equal(repaired[i].time - repaired[i - 1].time, 60);
    }
  }
  assert.equal(repaired[repaired.length - 1].close, 1.07172);

  // Determinism check across repeated refreshes
  const repairedAgain = repairAndNormalizeRealCandles(raw, 60, 5, 'EURUSD', 1.07172, nowSec);
  assert.deepEqual(repaired, repairedAgain);
});
