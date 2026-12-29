import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeCandleSeries, sliceCandlePage, type Candle } from '../utils/candles.ts';
import {
  getArchiveLimitForTimeframe,
  loadSymbolCandleArchive,
  saveSymbolCandleArchive,
} from './candleArchive.ts';

function makeBars(startSec: number, stepSec: number, count: number, base = 1.065): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = startSec + i * stepSec;
    const open = Number((base + i * 0.0001).toFixed(5));
    const close = Number((open + 0.00005).toFixed(5));
    out.push({
      time: t,
      open,
      high: Number((close + 0.00003).toFixed(5)),
      low: Number((open - 0.00002).toFixed(5)),
      close,
      volume: 20 + i,
    });
  }
  return out;
}

test('mergeCandleSeries retains all older candles and preserves volume on overlap', () => {
  const older = makeBars(1798500000, 60, 500, 1.06);
  const recent = makeBars(1798500000 + 480 * 60, 60, 100, 1.07);
  const merged = mergeCandleSeries(older, recent, 20_000);
  assert.equal(merged.length, 580);
  assert.equal(merged[0].time, older[0].time);
  assert.equal(merged[merged.length - 1].time, recent[recent.length - 1].time);
  // Overlapping bar takes fresh authoritative bar
  assert.equal(merged[480].open, recent[0].open);

  // Stale volume:0 placeholder must never clobber real tick volume
  const withPlaceholder = mergeCandleSeries(merged, [
    { ...merged[579], close: 9.99999, volume: 0 },
  ]);
  assert.equal(withPlaceholder[579].close, merged[579].close);
});

test('sliceCandlePage paginates backward cleanly with accurate hasMore flag', () => {
  const bars = makeBars(1798500000, 60, 1000, 1.06);
  const page1 = sliceCandlePage(bars, { limit: 360 });
  assert.equal(page1.candles.length, 360);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.candles[page1.candles.length - 1].time, bars[999].time);

  const page2 = sliceCandlePage(bars, { limit: 360, before: page1.candles[0].time });
  assert.equal(page2.candles.length, 360);
  assert.equal(page2.hasMore, true);
  assert.equal(page2.candles[page2.candles.length - 1].time, bars[639].time);

  const page3 = sliceCandlePage(bars, { limit: 360, before: page2.candles[0].time });
  assert.equal(page3.candles.length, 280);
  assert.equal(page3.hasMore, false);
  assert.equal(page3.candles[0].time, bars[0].time);
});

test('candleArchive persists and restores thousands of bars compactly in OT_DATA_DIR', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-candle-archive-'));
  const prevDir = process.env.OT_DATA_DIR;
  process.env.OT_DATA_DIR = tmpDir;
  try {
    const bars1m = makeBars(1798400000, 60, 2500, 1.065);
    const bars15s = makeBars(1798540000, 15, 1200, 1.067);
    const saved = saveSymbolCandleArchive('EURUSD', { '1m': bars1m, '15s': bars15s });
    assert.equal(saved, true);

    const restored = loadSymbolCandleArchive('EURUSD');
    assert.equal(restored['1m']?.length, 2500);
    assert.equal(restored['15s']?.length, 1200);
    assert.deepEqual(restored['1m']?.[0], bars1m[0]);
    assert.deepEqual(restored['1m']?.[2499], bars1m[2499]);
    assert.ok(getArchiveLimitForTimeframe('1m') >= 20_000);
    assert.ok(getArchiveLimitForTimeframe('15s') >= 12_000);
  } finally {
    if (prevDir === undefined) delete process.env.OT_DATA_DIR;
    else process.env.OT_DATA_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
