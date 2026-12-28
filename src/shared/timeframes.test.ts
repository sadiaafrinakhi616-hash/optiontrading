import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OTC_CONTROLS,
  TIMEFRAME_OPTIONS,
  buildTradingViewWidgetUrl,
  getTimeframeSeconds,
  getTradingViewInterval,
  isSubMinuteTimeframe,
  isValidTimeframe,
} from './trading.ts';
import {
  buildDeterministicOtcCandles,
  computeDeterministicOtcLiveBar,
} from './otcEngine.ts';
import { formatCandleCountdown } from '../utils/chartOverlay.ts';

test('TIMEFRAME_OPTIONS matches exact Quotex 4x4 order and seconds', () => {
  const expected = [
    ['5s', 5],
    ['10s', 10],
    ['15s', 15],
    ['30s', 30],
    ['1m', 60],
    ['2m', 120],
    ['3m', 180],
    ['5m', 300],
    ['10m', 600],
    ['15m', 900],
    ['30m', 1800],
    ['1h', 3600],
    ['4h', 14400],
    ['1d', 86400],
  ] as const;

  assert.equal(TIMEFRAME_OPTIONS.length, 14);
  for (let i = 0; i < expected.length; i += 1) {
    const [label, seconds] = expected[i];
    assert.equal(TIMEFRAME_OPTIONS[i].label, label);
    assert.equal(TIMEFRAME_OPTIONS[i].value, label);
    assert.equal(TIMEFRAME_OPTIONS[i].seconds, seconds);
    assert.equal(getTimeframeSeconds(label), seconds);
    assert.equal(isValidTimeframe(label), true);
  }
  assert.equal(isValidTimeframe('7m'), false);
  assert.equal(isSubMinuteTimeframe('5s'), true);
  assert.equal(isSubMinuteTimeframe('30s'), true);
  assert.equal(isSubMinuteTimeframe('1m'), false);
});

test('TradingView interval mapping and countdown formatting support all 14 timeframes', () => {
  assert.equal(getTradingViewInterval('5s'), '1');
  assert.equal(getTradingViewInterval('10s'), '1');
  assert.equal(getTradingViewInterval('30s'), '1');
  assert.equal(getTradingViewInterval('1m'), '1');
  assert.equal(getTradingViewInterval('2m'), '2');
  assert.equal(getTradingViewInterval('3m'), '3');
  assert.equal(getTradingViewInterval('5m'), '5');
  assert.equal(getTradingViewInterval('10m'), '10');
  assert.equal(getTradingViewInterval('15m'), '15');
  assert.equal(getTradingViewInterval('30m'), '30');
  assert.equal(getTradingViewInterval('1h'), '60');
  assert.equal(getTradingViewInterval('4h'), '240');
  assert.equal(getTradingViewInterval('1d'), 'D');

  const url = buildTradingViewWidgetUrl('EURUSD', '4h');
  assert.ok(url.includes(encodeURIComponent('"interval":"240"')));

  assert.equal(formatCandleCountdown(59), '00:59');
  assert.equal(formatCandleCountdown(3599), '59:59');
  assert.equal(formatCandleCountdown(3600), '01:00:00');
  assert.equal(formatCandleCountdown(14399), '03:59:59');
  assert.equal(formatCandleCountdown(86399), '23:59:59');
});

test('Deterministic OTC builds valid continuous candles and matching live bar for all 14 timeframes', () => {
  const nowMs = Date.UTC(2026, 11, 28, 12, 34, 47, 500);
  const control = DEFAULT_OTC_CONTROLS.EURUSD_OTC;

  for (const tf of TIMEFRAME_OPTIONS) {
    const candles = buildDeterministicOtcCandles({
      symbol: 'EURUSD_OTC',
      timeframe: tf.value,
      count: 40,
      nowMs,
      control,
    });
    assert.ok(candles.length >= 10, `Expected candles for ${tf.value}`);
    const last = candles[candles.length - 1];
    const expectedBucket = Math.floor(nowMs / 1000 / tf.seconds) * tf.seconds;
    assert.equal(last.time, expectedBucket, `Bucket mismatch for ${tf.value}`);

    for (let i = 0; i < candles.length; i += 1) {
      const c = candles[i];
      assert.ok(c.high >= Math.max(c.open, c.close), `Invalid high on ${tf.value}`);
      assert.ok(c.low <= Math.min(c.open, c.close), `Invalid low on ${tf.value}`);
      if (i > 0) {
        assert.equal(
          c.time - candles[i - 1].time,
          tf.seconds,
          `Non-contiguous step on ${tf.value}`
        );
      }
    }

    const liveBar = computeDeterministicOtcLiveBar({
      symbol: 'EURUSD_OTC',
      timeframe: tf.value,
      nowMs,
      control,
    });
    assert.equal(liveBar.time, expectedBucket, `Live bar bucket mismatch for ${tf.value}`);
    assert.equal(liveBar.close, last.close, `Live bar close mismatch for ${tf.value}`);
  }
});
