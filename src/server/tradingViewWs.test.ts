import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TV_FX_PROVIDER_PREFIXES,
  TV_FX_WS_SYMBOLS,
  buildTvProviderSymbol,
  encodeTvFrame,
  getMaxStaleSecondsForInterval,
  isLowPrecisionQuantizedSeries,
  isTvBarFresh,
  mergeExactRealOhlcBars,
  normalizeExactRealOhlcBars,
  parseTvFrames,
  parseTvOhlcRow,
} from './tradingViewWs.ts';
import { getTradingViewSymbol } from '../shared/trading.ts';
import { mergeCandleBar, type Candle } from '../utils/candles.ts';

test('encodeTvFrame and parseTvFrames round-trip multiple frames and heartbeats', () => {
  const f1 = encodeTvFrame('~h~12');
  const f2 = encodeTvFrame({ m: 'timescale_update', p: ['cs_1'] });
  const parsed = parseTvFrames(f1 + f2);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0], '~h~12');
  assert.deepEqual(JSON.parse(parsed[1]), { m: 'timescale_update', p: ['cs_1'] });
});

test('parseTvOhlcRow parses valid FXCM rows and rejects malformed entries', () => {
  const row = [1798438260, 1.2766, 1.2766899999999999, 1.27644, 1.27646, 136];
  assert.deepEqual(parseTvOhlcRow(row, 5), {
    time: 1798438260,
    open: 1.2766,
    high: 1.27669,
    low: 1.27644,
    close: 1.27646,
    volume: 136,
  });

  const jpyRow = [1798438260, 162.45999999999998, 162.478, 162.455, 162.463, 48];
  assert.deepEqual(parseTvOhlcRow(jpyRow, 3), {
    time: 1798438260,
    open: 162.46,
    high: 162.478,
    low: 162.455,
    close: 162.463,
    volume: 48,
  });

  assert.equal(parseTvOhlcRow([1798438260, 0, 1, 0, 0], 5), null);
  assert.equal(parseTvOhlcRow(['bad'], 5), null);
});

test('normalizeExactRealOhlcBars preserves real gap-up, gap-down, doji, and rejects future bars', () => {
  const nowBucket = 1798438380;
  const raw: Candle[] = [
    { time: 1798438260, open: 1.27660, high: 1.27661, low: 1.27644, close: 1.27646, volume: 136 },
    // Real gap-up open (1.27652 != prev close 1.27646) + exact real doji
    { time: 1798438320, open: 1.27652, high: 1.27652, low: 1.27652, close: 1.27652, volume: 14 },
    // Real gap-down open (1.27641 != prev close 1.27652)
    { time: 1798438380, open: 1.27641, high: 1.27649, low: 1.27635, close: 1.27647, volume: 82 },
    // Future bar should be dropped
    { time: nowBucket + 60, open: 1.27999, high: 1.28000, low: 1.27990, close: 1.27995, volume: 5 },
  ];

  const out = normalizeExactRealOhlcBars(raw, 5, nowBucket, 240);
  assert.equal(out.length, 3);
  assert.equal(out[1].open, 1.27652);
  assert.equal(out[1].high, 1.27652);
  assert.equal(out[1].low, 1.27652);
  assert.equal(out[2].open, 1.27641);
  assert.equal(out[2].time, nowBucket);
});

test('mergeExactRealOhlcBars and mergeCandleBar preserve exact real FXCM bar fields verbatim', () => {
  const existing: Candle[] = [
    { time: 1798438260, open: 1.27660, high: 1.27661, low: 1.27644, close: 1.27646, volume: 136 },
    { time: 1798438320, open: 1.27650, high: 1.27655, low: 1.27648, close: 1.27651, volume: 12 },
  ];
  const incoming: Candle[] = [
    { time: 1798438320, open: 1.27652, high: 1.27660, low: 1.27647, close: 1.27658, volume: 40 },
    { time: 1798438380, open: 1.27663, high: 1.27670, low: 1.27661, close: 1.27666, volume: 18 },
  ];

  const merged = mergeExactRealOhlcBars(existing, incoming, 5, 1798438380, 240);
  assert.equal(merged.candles.length, 3);
  assert.equal(merged.candles[1].open, 1.27652);
  assert.equal(merged.candles[2].open, 1.27663); // gap-up preserved

  const clientSame = mergeCandleBar(existing, incoming[0], { enforceContinuousOpen: false });
  assert.equal(clientSame[1].open, 1.27652);
  assert.equal(clientSame[1].high, 1.27660);
  assert.equal(clientSame[1].low, 1.27647);

  const clientNext = mergeCandleBar(clientSame, incoming[1], { enforceContinuousOpen: false });
  assert.equal(clientNext[2].open, 1.27663); // real gap-up preserved on client too
});

test('TV provider priority prefers live full-precision brokers ahead of quantized FX_IDC', () => {
  assert.deepEqual(TV_FX_PROVIDER_PREFIXES, [
    'OANDA',
    'PEPPERSTONE',
    'FX',
    'CAPITALCOM',
    'FX_IDC',
  ]);
  assert.equal(buildTvProviderSymbol('OANDA', 'EURUSD'), 'OANDA:EURUSD');
  assert.equal(buildTvProviderSymbol('FX_IDC', 'CADJPY'), 'FX_IDC:CADJPY');
  assert.equal(TV_FX_WS_SYMBOLS.EURUSD, 'OANDA:EURUSD');
  assert.equal(getTradingViewSymbol('EURUSD'), 'OANDA:EURUSD');
  assert.equal(getTradingViewSymbol('GBPUSD'), 'OANDA:GBPUSD');
});

test('isLowPrecisionQuantizedSeries flags 4-decimal FX_IDC barcode bars and accepts true 5-decimal OANDA bars', () => {
  const fxIdcBars: Candle[] = Array.from({ length: 12 }, (_, i) => ({
    time: 1798741000 + i * 60,
    open: 1.2667 + (i % 2) * 0.0001,
    high: 1.2668 + (i % 2) * 0.0001,
    low: 1.2667,
    close: 1.2667 + ((i + 1) % 2) * 0.0001,
    volume: 120,
  }));
  assert.equal(isLowPrecisionQuantizedSeries(fxIdcBars, 5), true);

  const oandaBars: Candle[] = Array.from({ length: 12 }, (_, i) => ({
    time: 1798741000 + i * 60,
    open: 1.26673 + i * 0.00001,
    high: 1.26684 + i * 0.00001,
    low: 1.26668 + i * 0.00001,
    close: 1.26679 + i * 0.00001,
    volume: 75,
  }));
  assert.equal(isLowPrecisionQuantizedSeries(oandaBars, 5), false);
});

test('isTvBarFresh accepts live bars and rejects frozen multi-hour stale broker feeds', () => {
  const nowSec = 1798559243; // 2026-12-29T15:47:23Z
  // 1m bar from 45s ago is fresh
  assert.equal(isTvBarFresh(nowSec - 45, nowSec, 60), true);
  // 1m bar at exact 180s boundary is still fresh
  assert.equal(isTvBarFresh(nowSec - 180, nowSec, 60), true);
  // 1m bar from 181s ago is stale and triggers broker rotation
  assert.equal(isTvBarFresh(nowSec - 181, nowSec, 60), false);
  // Frozen FXCM bar from 8.3 hours earlier (2026-12-29T07:28:00Z) MUST be rejected
  assert.equal(isTvBarFresh(1798529280, nowSec, 60), false);
  assert.equal(isTvBarFresh(1798529280, nowSec, 300), false);
  // Invalid or zero timestamps rejected
  assert.equal(isTvBarFresh(0, nowSec, 60), false);
  assert.equal(isTvBarFresh(Number.NaN, nowSec, 60), false);
  // Threshold scales for higher timeframes
  assert.equal(getMaxStaleSecondsForInterval(60), 180);
  assert.equal(getMaxStaleSecondsForInterval(300), 600);
  assert.equal(getMaxStaleSecondsForInterval(3600), 7320);
});

test('mergeExactRealOhlcBars never shrinks live wicks or reverts close on stale lower-volume snapshot', () => {
  const existing: Candle[] = [
    { time: 1798744000, open: 1.26720, high: 1.26775, low: 1.26705, close: 1.26740, volume: 90 },
  ];
  const staleSnap: Candle[] = [
    { time: 1798744000, open: 1.26720, high: 1.26745, low: 1.26718, close: 1.26728, volume: 65 },
  ];
  const merged = mergeExactRealOhlcBars(existing, staleSnap, 5, 1798744000, 240);
  assert.deepEqual(merged.candles[0], existing[0]);

  // A fresher higher-volume snapshot that only reports a narrower high still preserves the printed wick
  const fresherNarrower: Candle[] = [
    { time: 1798744000, open: 1.26720, high: 1.26760, low: 1.26695, close: 1.26736, volume: 120 },
  ];
  const merged2 = mergeExactRealOhlcBars(existing, fresherNarrower, 5, 1798744000, 240);
  assert.deepEqual(merged2.candles[0], {
    time: 1798744000,
    open: 1.26720,
    high: 1.26775,
    low: 1.26695,
    close: 1.26736,
    volume: 120,
  });
});

