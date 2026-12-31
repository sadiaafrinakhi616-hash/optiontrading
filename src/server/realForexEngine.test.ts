import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSubCandlesFromHigherTf,
  getFlatCandleRatio,
  getRealForexLiveBar,
  hasSuspiciousRolloverGap,
  mergePreservingCurrentLiveBar,
  repairAndNormalizeRealCandles,
  resolveLiveFxSpotPrice,
} from './realForexEngine.ts';
import { mergeLiveTickIntoCandles, reconcileRealBarPair, type Candle } from '../utils/candles.ts';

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

test('buildSubCandlesFromHigherTf clamps child bars to maxTimeSec so live ticks are never frozen', () => {
  const parents: Candle[] = [
    { time: 1798184700, open: 1.07110, high: 1.07185, low: 1.07090, close: 1.07160, volume: 50 },
    { time: 1798185000, open: 1.07160, high: 1.07210, low: 1.07140, close: 1.07195, volume: 65 },
  ];
  const now1mBucket = 1798185060; // 1 minute into the second 5m candle
  const sub = buildSubCandlesFromHigherTf(parents, 60, 300, 5, 'EURUSD', now1mBucket);

  assert.equal(sub.length, 7);
  assert.equal(sub[sub.length - 1].time, now1mBucket);
  assert.ok(sub.every((b) => b.time <= now1mBucket));

  // Verify live tick at now1mBucket + 12s updates the live candle immediately
  const liveTick = mergeLiveTickIntoCandles(sub, 1.07222, (now1mBucket + 12) * 1000, 60);
  assert.equal(liveTick.updatedBar.time, now1mBucket);
  assert.equal(liveTick.updatedBar.close, 1.07222);
});

test('repairAndNormalizeRealCandles aligns timestamps, rejects future bars, and bridges stale tail deterministically', () => {
  const nowSec = 1798185600; // 10+ mins later
  const raw: Candle[] = [
    { time: 1798184700, open: 1.07112, high: 1.07112, low: 1.07112, close: 1.07112, volume: 0 },
    { time: 1798184760, open: 1.07112, high: 1.07112, low: 1.07112, close: 1.07112, volume: 0 },
    { time: 1798184950, open: 1.07158, high: 1.07158, low: 1.07158, close: 1.07158, volume: 0 },
    { time: nowSec + 180, open: 1.07999, high: 1.08050, low: 1.07950, close: 1.08000, volume: 10 },
  ];
  const repaired = repairAndNormalizeRealCandles(raw, 60, 5, 'EURUSD', 1.07172, nowSec);

  assert.ok(repaired.length >= 10);
  assert.equal(repaired[repaired.length - 1].time, nowSec);
  // All aligned to 60s buckets, no future bars, strictly contiguous
  for (let i = 0; i < repaired.length; i++) {
    assert.equal(repaired[i].time % 60, 0);
    assert.ok(repaired[i].time <= nowSec);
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

test('resolveLiveFxSpotPrice prefers fresh bid/ask midpoint and falls back safely to close', () => {
  assert.equal(resolveLiveFxSpotPrice(1.06804, 1.06808, 1.06810, 5), 1.06809);
  assert.equal(resolveLiveFxSpotPrice(1.06804, null, null, 5), 1.06804);
  // Reject wildly wide/broken spread and fall back to close
  assert.equal(resolveLiveFxSpotPrice(1.06804, 1.05000, 1.09000, 5), 1.06804);
  assert.equal(resolveLiveFxSpotPrice(null, null, null, 5), null);
});

test('mergePreservingCurrentLiveBar keeps accumulated live OHLC across history refresh', () => {
  const nowBucket = 1798185600;
  const fresh: Candle[] = [
    { time: nowBucket - 60, open: 1.06800, high: 1.06810, low: 1.06795, close: 1.06805, volume: 12 },
    { time: nowBucket, open: 1.06805, high: 1.06807, low: 1.06804, close: 1.06806, volume: 4 },
  ];
  const prev: Candle[] = [
    { time: nowBucket - 60, open: 1.06800, high: 1.06810, low: 1.06795, close: 1.06805, volume: 12 },
    { time: nowBucket, open: 1.06803, high: 1.06822, low: 1.06798, close: 1.06819, volume: 9 },
  ];

  const merged = mergePreservingCurrentLiveBar(fresh, prev, nowBucket, 5);
  assert.deepEqual(merged[1], {
    time: nowBucket,
    open: 1.06803,
    high: 1.06822,
    low: 1.06798,
    close: 1.06819,
    volume: 9,
  });
});

test('reconcileRealBarPair patches finalized prevBar and replaces stale flat open with exact gap-up/gap-down bar', () => {
  const tPrev = 1798453860;
  const tCur = 1798453920;
  const initial: Candle[] = [
    { time: tPrev - 60, open: 174.069, high: 174.069, low: 174.039, close: 174.048, volume: 205 },
    { time: tPrev, open: 174.089, high: 174.093, low: 174.078, close: 174.081, volume: 120 },
    { time: tCur, open: 174.081, high: 174.081, low: 174.081, close: 174.081, volume: 0 },
  ];

  // TradingView sends finalized prevBar (updated close & low) + true gap-up current bar
  const tvPrev: Candle = {
    time: tPrev,
    open: 174.089,
    high: 174.093,
    low: 174.076,
    close: 174.083,
    volume: 132,
  };
  const tvCur: Candle = {
    time: tCur,
    open: 174.085,
    high: 174.091,
    low: 174.085,
    close: 174.091,
    volume: 8,
  };

  const res = reconcileRealBarPair(initial, tvPrev, tvCur);
  assert.equal(res.changed, true);
  assert.equal(res.needsFullSync, true);
  assert.equal(res.isNewCandle, false);
  assert.deepEqual(res.candles[1], tvPrev);
  assert.deepEqual(res.candles[2], tvCur);

  // Repeating the identical update is a no-op (no unnecessary re-render)
  const repeat = reconcileRealBarPair(res.candles, tvPrev, tvCur);
  assert.equal(repeat.changed, false);
  assert.equal(repeat.needsFullSync, false);

  // Rollover with a real gap-down appends verbatim without overwriting open to prev.close
  const tNext = tCur + 60;
  const tvGapDown: Candle = {
    time: tNext,
    open: 174.082,
    high: 174.084,
    low: 174.079,
    close: 174.080,
    volume: 5,
  };
  const rollover = reconcileRealBarPair(res.candles, tvCur, tvGapDown);
  assert.equal(rollover.changed, true);
  assert.equal(rollover.isNewCandle, true);
  assert.equal(rollover.needsFullSync, false);
  assert.equal(rollover.candles[rollover.candles.length - 1].open, 174.082);
});

test('reconcileRealBarPair ignores stale volume:0 fallback overwrites and malformed prevBar timestamps', () => {
  const tPrev = 1798462680;
  const tCur = 1798462740;
  const liveBars: Candle[] = [
    { time: tPrev, open: 1.06788, high: 1.06795, low: 1.06776, close: 1.06788, volume: 205 },
    { time: tCur, open: 1.06788, high: 1.06790, low: 1.06784, close: 1.06787, volume: 85 },
  ];

  // Stale quote-only fallback (volume: 0) with different price must not flip live candles red/green
  const stalePrev: Candle = {
    time: tPrev,
    open: 1.06788,
    high: 1.06795,
    low: 1.06776,
    close: 1.06770,
    volume: 0,
  };
  const staleCur: Candle = {
    time: tCur,
    open: 1.06770,
    high: 1.06795,
    low: 1.06770,
    close: 1.06795,
    volume: 0,
  };
  const blocked = reconcileRealBarPair(liveBars, stalePrev, staleCur);
  assert.equal(blocked.changed, false);
  assert.equal(blocked.needsFullSync, false);
  assert.deepEqual(blocked.candles, liveBars);

  // Malformed prevBar with timestamp >= currentBar.time must be ignored
  const badPrevRes = reconcileRealBarPair(liveBars, liveBars[1], liveBars[1]);
  assert.equal(badPrevRes.changed, false);
  assert.equal(badPrevRes.needsFullSync, false);

  // A genuine new rollover bar (time > last.time) starting at volume: 0 IS accepted immediately
  const rolloverBar: Candle = {
    time: tCur + 60,
    open: 1.06785,
    high: 1.06785,
    low: 1.06785,
    close: 1.06785,
    volume: 0,
  };
  const rolloverRes = reconcileRealBarPair(liveBars, liveBars[1], rolloverBar);
  assert.equal(rolloverRes.changed, true);
  assert.equal(rolloverRes.isNewCandle, true);
  assert.equal(rolloverRes.needsFullSync, false);
  assert.equal(rolloverRes.candles[2].open, 1.06785);
});

test('getRealForexLiveBar returns null instead of synthesizing a changing-open flat bar before seeding', () => {
  assert.equal(getRealForexLiveBar('EURUSD', '5s'), null);
});

test('hasSuspiciousRolloverGap detects truncated prevBar seam gaps like USD/JPY 162.285 -> 162.250', () => {
  const truncated: Candle[] = [
    { time: 1798644420, open: 162.294, high: 162.294, low: 162.285, close: 162.285, volume: 40 },
    { time: 1798644480, open: 162.250, high: 162.276, low: 162.250, close: 162.254, volume: 283 },
  ];
  assert.equal(hasSuspiciousRolloverGap(truncated), true);

  const continuous: Candle[] = [
    { time: 1798644420, open: 162.294, high: 162.294, low: 162.240, close: 162.247, volume: 180 },
    { time: 1798644480, open: 162.250, high: 162.276, low: 162.250, close: 162.254, volume: 283 },
  ];
  assert.equal(hasSuspiciousRolloverGap(continuous), false);
});

test('reconcileRealBarPair seamlessly replaces provisional volume:0 rollover candle with real broker bar and finalized prevBar', () => {
  const tPrev = 1798644420;
  const tCur = 1798644480;
  const withProvisional: Candle[] = [
    { time: tPrev, open: 162.294, high: 162.294, low: 162.285, close: 162.285, volume: 40 },
    { time: tCur, open: 162.285, high: 162.285, low: 162.285, close: 162.285, volume: 0 },
  ];

  const finalizedPrev: Candle = {
    time: tPrev,
    open: 162.294,
    high: 162.294,
    low: 162.240,
    close: 162.247,
    volume: 180,
  };
  const realCur: Candle = {
    time: tCur,
    open: 162.250,
    high: 162.276,
    low: 162.250,
    close: 162.254,
    volume: 283,
  };

  const res = reconcileRealBarPair(withProvisional, finalizedPrev, realCur);
  assert.equal(res.changed, true);
  assert.equal(res.needsFullSync, true);
  assert.equal(res.isNewCandle, false);
  assert.deepEqual(res.candles[0], finalizedPrev);
  assert.deepEqual(res.candles[1], realCur);
  assert.equal(hasSuspiciousRolloverGap(res.candles), false);
});

test('repairAndNormalizeRealCandles preserves real long upper/lower rejection wicks and latestBarHint never shrinks them', () => {
  const nowSec = 1798744000;
  const raw: Candle[] = [
    {
      time: nowSec - 120,
      open: 1.26720,
      high: 1.26810, // +9 pip real upper rejection wick
      low: 1.26715,
      close: 1.26724,
      volume: 95,
    },
    {
      time: nowSec - 60,
      open: 1.26724,
      high: 1.26728,
      low: 1.26630, // -9.4 pip real lower rejection wick
      close: 1.26726,
      volume: 110,
    },
    {
      time: nowSec,
      open: 1.26726,
      high: 1.26765,
      low: 1.26705,
      close: 1.26735,
      volume: 55,
    },
  ];

  // Pass a narrower delayed scanner hint for the forming candle
  const delayedHint = {
    open: 1.26726,
    high: 1.26740, // narrower than live 1.26765
    low: 1.26720,  // narrower than live 1.26705
    close: 1.26732,
  };

  const out = repairAndNormalizeRealCandles(raw, 60, 5, 'GBPUSD', 1.26735, nowSec, delayedHint);
  assert.equal(out.length, 3);
  assert.equal(out[0].high, 1.26810);
  assert.equal(out[0].low, 1.26715);
  assert.equal(out[1].high, 1.26728);
  assert.equal(out[1].low, 1.26630);
  assert.equal(out[2].high, 1.26765);
  assert.equal(out[2].low, 1.26705);
});

