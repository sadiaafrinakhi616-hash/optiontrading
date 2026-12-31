import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateCandlesToInterval,
  mergeLiveTickIntoCandles,
  parseBinanceKlines,
  type Candle,
} from './candles';

test('parseBinanceKlines parses raw Binance rows into sorted UTC candles', () => {
  const rows = [
    [1700000060000, '100.5', '102.0', '99.5', '101.2', '12.5'],
    [1700000000000, '99.0', '101.0', '98.5', '100.5', '8.0'],
  ];
  const candles = parseBinanceKlines(rows);
  assert.equal(candles.length, 2);
  assert.equal(candles[0].time, 1700000000);
  assert.equal(candles[0].open, 99);
  assert.equal(candles[1].time, 1700000060);
  assert.equal(candles[1].close, 101.2);
});

test('aggregateCandlesToInterval rolls 1s candles into 15s OHLCV bars', () => {
  const oneSec: Candle[] = [
    { time: 15, open: 100, high: 102, low: 99, close: 101, volume: 2 },
    { time: 16, open: 101, high: 105, low: 100, close: 103, volume: 3 },
    { time: 29, open: 103, high: 104, low: 98, close: 99.5, volume: 5 },
    { time: 30, open: 99.5, high: 101, low: 99, close: 100.5, volume: 4 },
  ];
  const aggregated = aggregateCandlesToInterval(oneSec, 15);
  assert.equal(aggregated.length, 2);
  assert.equal(aggregated[0].time, 15);
  assert.equal(aggregated[0].open, 100);
  assert.equal(aggregated[0].high, 105);
  assert.equal(aggregated[0].low, 98);
  assert.equal(aggregated[0].close, 99.5);
  assert.equal(aggregated[0].volume, 10);
  assert.equal(aggregated[1].time, 30);
});

test('mergeLiveTickIntoCandles updates current bucket or creates next bucket', () => {
  const initial: Candle[] = [
    { time: 60, open: 100, high: 101, low: 99, close: 100.5, volume: 1 },
  ];

  const sameBucket = mergeLiveTickIntoCandles(initial, 103, 75_000, 60);
  assert.equal(sameBucket.candles.length, 1);
  assert.equal(sameBucket.updatedBar.high, 103);
  assert.equal(sameBucket.updatedBar.close, 103);

  const nextBucket = mergeLiveTickIntoCandles(sameBucket.candles, 102, 121_000, 60);
  assert.equal(nextBucket.candles.length, 2);
  assert.equal(nextBucket.updatedBar.time, 120);
  assert.equal(nextBucket.updatedBar.open, 103);
  assert.equal(nextBucket.updatedBar.low, 102);
  assert.equal(nextBucket.updatedBar.close, 102);
});

import { computeHeikenAshiCandles, computeNextHeikenAshiBar } from './candles';

test('computeHeikenAshiCandles transforms OHLC candles accurately and matches incremental step', () => {
  const raw: Candle[] = [
    { time: 60, open: 100, high: 110, low: 95, close: 105 },
    { time: 120, open: 105, high: 112, low: 101, close: 108 },
    { time: 180, open: 108, high: 109, low: 99, close: 100 },
  ];

  const ha = computeHeikenAshiCandles(raw);
  assert.equal(ha.length, 3);

  // First bar: haClose = (100+110+95+105)/4 = 102.5, haOpen = (100+105)/2 = 102.5
  assert.equal(ha[0].open, 102.5);
  assert.equal(ha[0].close, 102.5);
  assert.equal(ha[0].high, 110);
  assert.equal(ha[0].low, 95);

  // Second bar: haOpen = (102.5+102.5)/2 = 102.5, haClose = (105+112+101+108)/4 = 106.5
  assert.equal(ha[1].open, 102.5);
  assert.equal(ha[1].close, 106.5);
  assert.equal(ha[1].high, 112);
  assert.equal(ha[1].low, 101);

  // Incremental step parity
  const step3 = computeNextHeikenAshiBar(raw[2], ha[1]);
  assert.deepEqual(step3, ha[2]);
});

import { mergeCandleSeries, reconcileRealBarPair } from './candles';

test('mergeCandleSeries preferIncoming lets fresh real FX bars overwrite stale cached bars even at volume 0', () => {
  const staleCache: Candle[] = [
    { time: 1798500000, open: 1.0612, high: 1.0615, low: 1.0610, close: 1.0614, volume: 12 },
  ];
  const freshServer: Candle[] = [
    { time: 1798500000, open: 1.0609, high: 1.06095, low: 1.06085, close: 1.06092, volume: 0 },
  ];

  // Default behavior preserves volume > 0 placeholder protection
  const defaultMerged = mergeCandleSeries(staleCache, freshServer);
  assert.equal(defaultMerged[0].open, 1.0612);
  assert.equal(defaultMerged[0].volume, 12);

  // Authoritative real FX refresh replaces stale cached bar cleanly
  const authMerged = mergeCandleSeries(staleCache, freshServer, 100, { preferIncoming: true });
  assert.equal(authMerged[0].open, 1.0609);
  assert.equal(authMerged[0].close, 1.06092);
  assert.equal(authMerged[0].volume, 0);
});

test('reconcileRealBarPair normalizes bridging prevBar when appending past last bar', () => {
  const existing: Candle[] = [
    { time: 1798500000, open: 1.0609, high: 1.0610, low: 1.06085, close: 1.06095, volume: 20 },
  ];
  const bridgePrev: Candle = {
    time: 1798500060,
    open: 1.06095,
    high: 1.06096, // intentionally below close to verify normalization
    low: 1.06094,
    close: 1.06102,
  };
  const current: Candle = {
    time: 1798500120,
    open: 1.06102,
    high: 1.06108,
    low: 1.06100,
    close: 1.06105,
    volume: 5,
  };

  const res = reconcileRealBarPair(existing, bridgePrev, current);
  assert.equal(res.changed, true);
  assert.equal(res.needsFullSync, true);
  assert.equal(res.candles.length, 3);
  assert.equal(res.candles[1].high, 1.06102);
  assert.equal(res.candles[1].volume, 0);
});

import { smoothRealMicroGapBar, smoothRealMicroGapCandles } from './candles';

test('smoothRealMicroGapCandles snaps tiny spread micro-gaps to prevClose while preserving close and real large gaps', () => {
  const raw: Candle[] = [
    { time: 1798642800, open: 1.27181, high: 1.27216, low: 1.27181, close: 1.27212, volume: 285 },
    { time: 1798642860, open: 1.27214, high: 1.27214, low: 1.27190, close: 1.27193, volume: 337 }, // +0.2 pip micro-gap
    { time: 1798642920, open: 1.27194, high: 1.27214, low: 1.27193, close: 1.27202, volume: 176 }, // +0.1 pip micro-gap
    { time: 1798642980, open: 1.27350, high: 1.27360, low: 1.27340, close: 1.27355, volume: 90 },  // +14.8 pip real news gap
  ];

  const smoothed = smoothRealMicroGapCandles(raw);
  assert.equal(smoothed[0].open, 1.27181);
  assert.equal(smoothed[1].open, 1.27212); // snapped cleanly to prev close
  assert.equal(smoothed[1].close, 1.27193); // close untouched
  assert.equal(smoothed[2].open, 1.27193); // snapped cleanly to prev close
  assert.equal(smoothed[2].close, 1.27202);
  assert.equal(smoothed[3].open, 1.27350); // large real gap preserved verbatim

  // Single-bar helper extends low/high cleanly when anchored open falls outside raw wick
  const extended = smoothRealMicroGapBar(1.27192, {
    time: 1798643040,
    open: 1.27195,
    high: 1.27198,
    low: 1.27194,
    close: 1.27197,
  });
  assert.equal(extended.open, 1.27192);
  assert.equal(extended.low, 1.27192);
  assert.equal(extended.high, 1.27198);
  assert.equal(extended.close, 1.27197);

  // 0.8-pip real upper wick must NOT be swallowed by open snapping to prevClose
  const withRealWick = smoothRealMicroGapBar(1.26730, {
    time: 1798643100,
    open: 1.26722,
    high: 1.26730,
    low: 1.26720,
    close: 1.26724,
  });
  assert.equal(withRealWick.open, 1.26722);
  assert.equal(withRealWick.high, 1.26730);
});

test('reconcileRealBarPair never shrinks already-printed real wicks on same-bucket updates', () => {
  const tPrev = 1798743940;
  const tCur = 1798744000;
  const existing: Candle[] = [
    { time: tPrev, open: 1.26720, high: 1.26765, low: 1.26712, close: 1.26730, volume: 80 },
    { time: tCur, open: 1.26730, high: 1.26780, low: 1.26705, close: 1.26745, volume: 50 },
  ];

  // Delayed packet with narrower wicks and lower volume must be ignored cleanly
  const staleRes = reconcileRealBarPair(
    existing,
    { time: tPrev, open: 1.26720, high: 1.26740, low: 1.26718, close: 1.26726, volume: 60 },
    { time: tCur, open: 1.26730, high: 1.26755, low: 1.26722, close: 1.26738, volume: 35 }
  );
  assert.equal(staleRes.changed, false);
  assert.deepEqual(staleRes.candles, existing);

  // Fresher higher-volume update with narrower high still preserves the printed upper wick
  const fresherRes = reconcileRealBarPair(
    existing,
    { time: tPrev, open: 1.26720, high: 1.26750, low: 1.26700, close: 1.26731, volume: 95 },
    { time: tCur, open: 1.26730, high: 1.26760, low: 1.26700, close: 1.26742, volume: 70 }
  );
  assert.equal(fresherRes.changed, true);
  assert.equal(fresherRes.candles[0].high, 1.26765);
  assert.equal(fresherRes.candles[0].low, 1.26700);
  assert.equal(fresherRes.candles[1].high, 1.26780);
  assert.equal(fresherRes.candles[1].low, 1.26700);
  assert.equal(fresherRes.candles[1].close, 1.26742);
});
