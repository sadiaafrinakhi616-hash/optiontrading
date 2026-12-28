import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OTC_SYMBOLS, type BaseTimeframe } from '../shared/trading';
import {
  getCombinedMarketTickers,
  getEngineCandles,
  initializeMarketBooks,
  loadOtcMarketsFromDisk,
  restoreOtcMarketsSnapshot,
  saveOtcMarketsToDisk,
  serializeOtcMarketsSnapshot,
} from './marketEngine';

import { buildDeterministicOtcCandles, computeDeterministicOtcPrice } from '../shared/otcEngine';
import { DEFAULT_OTC_CONTROLS } from '../shared/trading';

test('OTC market persistence saves all 9 OTC pairs and restores identical candles on reload', () => {
  const prevApiKey = process.env.QUOTEX_OTC_API_KEY;
  process.env.QUOTEX_OTC_API_KEY = 'test-stateful-persist-key';
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'otc-persist-test-'));
  const snapshotPath = path.join(tempDir, 'otc-markets.json');

  try {
    initializeMarketBooks();

    const before: Record<string, Record<BaseTimeframe, string>> = {};
    const beforePrices: Record<string, number> = {};
    const tickersBefore = getCombinedMarketTickers();

    for (const sym of OTC_SYMBOLS) {
      beforePrices[sym] = tickersBefore[sym].price;
      before[sym] = {
        '15s': JSON.stringify(getEngineCandles(sym, '15s')),
        '1m': JSON.stringify(getEngineCandles(sym, '1m')),
        '5m': JSON.stringify(getEngineCandles(sym, '5m')),
      };
    }

    saveOtcMarketsToDisk(snapshotPath);
    assert.equal(fs.existsSync(snapshotPath), true);

    const restoredCount = loadOtcMarketsFromDisk(snapshotPath);
    assert.equal(restoredCount, OTC_SYMBOLS.length);

    const tickersAfter = getCombinedMarketTickers();
    for (const sym of OTC_SYMBOLS) {
      assert.equal(
        tickersAfter[sym].price,
        beforePrices[sym],
        `Expected restored price for ${sym} to match saved price`
      );
      for (const tf of ['15s', '1m', '5m'] as const) {
        const afterJson = JSON.stringify(getEngineCandles(sym, tf));
        assert.equal(
          afterJson,
          before[sym][tf],
          `Expected ${sym} ${tf} candles to remain byte-identical after reload`
        );
      }
    }
  } finally {
    if (prevApiKey === undefined) {
      delete process.env.QUOTEX_OTC_API_KEY;
    } else {
      process.env.QUOTEX_OTC_API_KEY = prevApiKey;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('restoreOtcMarketsSnapshot preserves saved historical bars when bridging elapsed buckets', () => {
  const prevApiKey = process.env.QUOTEX_OTC_API_KEY;
  process.env.QUOTEX_OTC_API_KEY = 'test-stateful-persist-key';
  try {
    initializeMarketBooks();
    const snapshot = serializeOtcMarketsSnapshot();
    const savedEur = snapshot.symbols.EURUSD_OTC;
    assert.ok(savedEur);

    const savedTail1m = savedEur.candles['1m'][savedEur.candles['1m'].length - 1];
    const savedCountBeforeBridge = savedEur.candles['1m'].length;
    const futureNowMs = (savedTail1m.time + 180) * 1000; // 3 minutes later

    const restored = restoreOtcMarketsSnapshot(snapshot, futureNowMs);
    assert.equal(restored, OTC_SYMBOLS.length);

    const after1m = getEngineCandles('EURUSD_OTC', '1m');
    const idxOfOldTail = after1m.findIndex((c) => c.time === savedTail1m.time);
    assert.ok(idxOfOldTail >= 0, 'Expected previously saved tail candle to still exist');
    assert.deepEqual(
      after1m[idxOfOldTail],
      savedTail1m,
      'Expected previously saved candle OHLC to remain untouched'
    );
    assert.ok(
      after1m.length >= Math.min(240, savedCountBeforeBridge) &&
        after1m[after1m.length - 1].time === Math.floor(futureNowMs / 1000 / 60) * 60,
      'Expected missing buckets to bridge continuously to current time'
    );
    for (let i = idxOfOldTail + 1; i < after1m.length; i += 1) {
      assert.equal(
        after1m[i].open,
        after1m[i - 1].close,
        `Expected continuous open=prev.close across bridged bar ${i}`
      );
    }
  } finally {
    if (prevApiKey === undefined) {
      delete process.env.QUOTEX_OTC_API_KEY;
    } else {
      process.env.QUOTEX_OTC_API_KEY = prevApiKey;
    }
  }
});

test('deterministic OTC mode produces identical candles and spot price for any given timestamp', () => {
  const fixedNowMs = Date.UTC(2026, 11, 12, 18, 30, 14);
  const control = DEFAULT_OTC_CONTROLS.EURUSD_OTC;
  const run1 = buildDeterministicOtcCandles({
    symbol: 'EURUSD_OTC',
    timeframe: '1m',
    count: 240,
    nowMs: fixedNowMs,
    control,
  });
  const run2 = buildDeterministicOtcCandles({
    symbol: 'EURUSD_OTC',
    timeframe: '1m',
    count: 240,
    nowMs: fixedNowMs,
    control,
  });
  assert.deepEqual(run1, run2);
  const price1 = computeDeterministicOtcPrice({ symbol: 'EURUSD_OTC', nowMs: fixedNowMs, control });
  assert.equal(run1[run1.length - 1].close, price1);
});

