import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SmoothOTCEngine,
  buildDeterministicOtcCandles,
  buildOtcControlSignature,
  clampCandleWicks,
  clampTickDelta,
  computeDeterministicOtcPrice,
  computeNextOtcPrice,
  getMaxSafeOtcBarJump,
  getQuotexTickBounds,
  inspectAutoMixedPatternAtMs,
  inspectSrtrStructureAtMs,
  resolveActiveRegimePhase,
  resolveLedgerSettlementPrice,
  resolveOtcSettlementPrice,
  summarizeOtcExposure,
} from './otcEngine';
import { buildSmoothHistory } from '../server/marketEngine';
import { mergeCandleBar, mergeLiveTickIntoOtcCandles } from '../utils/candles';
import {
  ASSET_MAP,
  DEFAULT_ASSET_PAYOUTS,
  DEFAULT_OTC_CONTROLS,
  OTC_SYMBOLS,
  isValidOtcMarketPattern,
  type ActiveTrade,
} from './trading';

function makeOtcTrade(overrides: Partial<ActiveTrade>): ActiveTrade {
  const now = 1_700_000_000_000;
  return {
    id: 'tr-1',
    symbol: 'EURUSD_OTC',
    pair: 'EUR/USD (OTC)',
    direction: 'UP',
    amount: 100,
    payoutPercent: 92,
    entryPrice: 1.09135,
    openedAt: now,
    expiresAt: now + 30_000,
    durationSeconds: 30,
    ...overrides,
  };
}

test('all 18 user currency pairs default to Simple Mode (NEUTRAL) so Live trades never counter-steer by default', () => {
  const expected = [
    'EURUSD_OTC',
    'GBPUSD_OTC',
    'USDJPY_OTC',
    'EURJPY_OTC',
    'CADJPY_OTC',
    'USDCAD_OTC',
    'EURCAD_OTC',
    'USDBRL_OTC',
    'USDMXN_OTC',
    'USDEGP_OTC',
    'USDBDT_OTC',
    'NZDUSD_OTC',
    'CADCHF_OTC',
    'NZDJPY_OTC',
    'USDNGN_OTC',
    'USDPKR_OTC',
    'GBPNZD_OTC',
    'EURNZD_OTC',
  ] as const;
  assert.equal(OTC_SYMBOLS.length, expected.length);
  for (const sym of expected) {
    assert.ok(ASSET_MAP[sym], `Missing asset config for ${sym}`);
    assert.ok(ASSET_MAP[sym].pair.includes('(OTC)'), `Expected (OTC) label on ${sym}`);
    assert.ok(DEFAULT_OTC_CONTROLS[sym], `Missing OTC control default for ${sym}`);
    assert.equal(
      DEFAULT_OTC_CONTROLS[sym].controlMode,
      'NEUTRAL',
      `Expected ${sym} to default to Simple Mode (NEUTRAL)`
    );
    assert.ok(DEFAULT_ASSET_PAYOUTS[sym] >= 80);
  }
});

test('Simple Mode (NEUTRAL) stays completely fair regardless of Live UP or DOWN trade sizes', () => {
  const now = 1_700_000_000_000;
  const heavyUpTrades: ActiveTrade[] = [
    makeOtcTrade({ id: 't-up-500', direction: 'UP', amount: 500, entryPrice: 1.09135, expiresAt: now + 30_000 }),
    makeOtcTrade({ id: 't-down-200', direction: 'DOWN', amount: 200, entryPrice: 1.09135, expiresAt: now + 30_000 }),
  ];

  const summary = summarizeOtcExposure('EURUSD_OTC', heavyUpTrades, DEFAULT_OTC_CONTROLS.EURUSD_OTC, now);
  assert.equal(summary.effectiveBias, 'NEUTRAL');
  assert.equal(summary.targetBoundaryPrice, null);

  // Live settlement price must remain identical to natural market price in Simple Mode
  const winningLivePrice = 1.09155;
  const liveClose = resolveLedgerSettlementPrice({
    accountMode: 'LIVE',
    symbol: 'EURUSD_OTC',
    livePrice: winningLivePrice,
    expiringTrades: heavyUpTrades,
    allLiveActiveTrades: heavyUpTrades,
    control: DEFAULT_OTC_CONTROLS.EURUSD_OTC,
  });
  assert.equal(liveClose, winningLivePrice);
});

test('Up/Down Move (AUTO_MINOR_SIDE) moves market toward smaller entry side ($500 UP vs $200 DOWN -> DOWN)', () => {
  const upDownMoveControl = {
    ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
    controlMode: 'AUTO_MINOR_SIDE' as const,
  };

  const upHeavyTrades: ActiveTrade[] = [
    makeOtcTrade({ id: 't-up', direction: 'UP', amount: 500, entryPrice: 1.09135 }),
    makeOtcTrade({ id: 't-down', direction: 'DOWN', amount: 200, entryPrice: 1.09135 }),
  ];
  const downSummary = summarizeOtcExposure('EURUSD_OTC', upHeavyTrades, upDownMoveControl);
  assert.equal(downSummary.upVolume, 500);
  assert.equal(downSummary.downVolume, 200);
  assert.equal(downSummary.effectiveBias, 'DOWN');
  assert.ok(downSummary.targetBoundaryPrice !== null && downSummary.targetBoundaryPrice < 1.09135);

  const downHeavyTrades: ActiveTrade[] = [
    makeOtcTrade({ id: 't-up', direction: 'UP', amount: 100, entryPrice: 1.09135 }),
    makeOtcTrade({ id: 't-down', direction: 'DOWN', amount: 200, entryPrice: 1.09135 }),
  ];
  const upSummary = summarizeOtcExposure('EURUSD_OTC', downHeavyTrades, upDownMoveControl);
  assert.equal(upSummary.effectiveBias, 'UP');
  assert.ok(upSummary.targetBoundaryPrice !== null && upSummary.targetBoundaryPrice > 1.09135);
});

test('summarizeOtcExposure respects admin FORCE_UP, FORCE_DOWN, and NEUTRAL overrides', () => {
  const trades: ActiveTrade[] = [
    makeOtcTrade({ id: 't-up', direction: 'UP', amount: 100 }),
    makeOtcTrade({ id: 't-down', direction: 'DOWN', amount: 200 }),
  ];

  const forceDown = summarizeOtcExposure('EURUSD_OTC', trades, {
    ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
    controlMode: 'FORCE_DOWN',
  });
  assert.equal(forceDown.effectiveBias, 'DOWN');

  const forceUp = summarizeOtcExposure('EURUSD_OTC', trades, {
    ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
    controlMode: 'FORCE_UP',
  });
  assert.equal(forceUp.effectiveBias, 'UP');

  const neutral = summarizeOtcExposure('EURUSD_OTC', trades, {
    ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
    controlMode: 'NEUTRAL',
  });
  assert.equal(neutral.effectiveBias, 'NEUTRAL');
  assert.equal(neutral.targetBoundaryPrice, null);
});

test('market patterns produce uptrend, downtrend, ranging, sideways, and mixed regimes', () => {
  assert.equal(isValidOtcMarketPattern('AUTO_MIXED'), true);
  assert.equal(isValidOtcMarketPattern('UPTREND'), true);
  assert.equal(isValidOtcMarketPattern('DOWNTREND'), true);
  assert.equal(isValidOtcMarketPattern('RANGING'), true);
  assert.equal(isValidOtcMarketPattern('SIDEWAYS'), true);

  const mixedPhases = new Set(
    Array.from({ length: 8 }, (_, idx) => resolveActiveRegimePhase('AUTO_MIXED', idx * 36, 0))
  );
  assert.deepEqual([...mixedPhases].sort(), ['DOWNTREND', 'RANGING', 'SIDEWAYS', 'UPTREND']);

  const now = 1_700_000_000_000;
  const runPattern = (marketPattern: 'UPTREND' | 'DOWNTREND' | 'RANGING' | 'SIDEWAYS') => {
    const control = { ...DEFAULT_OTC_CONTROLS.USDJPY_OTC, marketPattern };
    const exposure = summarizeOtcExposure('USDJPY_OTC', [], control, now);
    let price = 159.732;
    for (let i = 0; i < 24; i += 1) {
      price = computeNextOtcPrice({
        symbol: 'USDJPY_OTC',
        currentPrice: price,
        anchorPrice: 159.732,
        control,
        exposure,
        nowMs: now + i * 500,
        stepIndex: i,
        noiseSample: (i % 3 === 0 ? 0.25 : -0.15),
      });
    }
    return price;
  };

  const upEnd = runPattern('UPTREND');
  const downEnd = runPattern('DOWNTREND');
  const sideEnd = runPattern('SIDEWAYS');
  assert.ok(upEnd > 159.732, `Expected UPTREND end ${upEnd} > 159.732`);
  assert.ok(downEnd < 159.732, `Expected DOWNTREND end ${downEnd} < 159.732`);
  assert.ok(Math.abs(sideEnd - 159.732) < 0.15, `Expected SIDEWAYS end ${sideEnd} tight near 159.732`);
});

test('RANGING market mood stays sideways inside horizontal Support/Resistance with repeated bounces and zero trend drift', () => {
  const t0 = 1_776_000_000_000;
  const nowMs = t0 + 180 * 60_000; // 180 minutes of organic 1m ranging swings (~18 min legs)
  const bars = buildDeterministicOtcCandles({
    symbol: 'EURUSD_OTC',
    timeframe: '1m',
    count: 180,
    nowMs,
    control: {
      ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
      marketPattern: 'RANGING',
      smoothnessMode: 'SMOOTH',
      candleSizeMode: 'REALISTIC',
      srtrMode: true,
      controlUpdatedAt: t0,
    },
  });

  // Skip the first 2 ramp-in bars so we test the established horizontal range
  const activeBars = bars.slice(2);
  const maxHigh = Math.max(...activeBars.map((b) => b.high));
  const minLow = Math.min(...activeBars.map((b) => b.low));
  const rangeSpan = maxHigh - minLow;
  const resistanceZone = maxHigh - rangeSpan * 0.25;
  const supportZone = minLow + rangeSpan * 0.25;

  // Defined horizontal channel should remain compact (no trend runaway)
  assert.ok(rangeSpan > 0.00035 && rangeSpan < 0.00095, `Expected defined horizontal range span, got ${rangeSpan}`);

  // Net drift from start to end must be small relative to the range
  const netDrift = Math.abs(activeBars[activeBars.length - 1].close - activeBars[0].open);
  assert.ok(netDrift <= rangeSpan * 0.78, `Expected minimal net drift in RANGING: drift=${netDrift}, span=${rangeSpan}`);

  // Price must repeatedly hit Resistance and Support across distinct swings
  let upperTouches = 0;
  let lowerTouches = 0;
  let inUpper = false;
  let inLower = false;
  for (const bar of activeBars) {
    if (bar.high >= resistanceZone) {
      if (!inUpper) {
        upperTouches += 1;
        inUpper = true;
      }
    } else if (bar.high < resistanceZone - rangeSpan * 0.14) {
      inUpper = false;
    }

    if (bar.low <= supportZone) {
      if (!inLower) {
        lowerTouches += 1;
        inLower = true;
      }
    } else if (bar.low > supportZone + rangeSpan * 0.14) {
      inLower = false;
    }
  }
  assert.ok(upperTouches >= 4, `Expected repeated resistance rejections (>=4), got ${upperTouches}`);
  assert.ok(lowerTouches >= 4, `Expected repeated support bounces (>=4), got ${lowerTouches}`);

  // Exact open-to-previous-close continuity
  for (let i = 1; i < bars.length; i += 1) {
    assert.equal(bars[i].open, bars[i - 1].close);
  }

  // Anti-barcode check on USDJPY_OTC for BOTH 1m and 5m timeframes
  for (const tf of ['1m', '5m'] as const) {
    const jpyBars = buildDeterministicOtcCandles({
      symbol: 'USDJPY_OTC',
      timeframe: tf,
      count: 60,
      nowMs: t0 + 6 * 60 * 60_000,
      control: {
        ...DEFAULT_OTC_CONTROLS.USDJPY_OTC,
        marketPattern: 'RANGING',
        smoothnessMode: 'SMOOTH',
        candleSizeMode: 'REALISTIC',
        srtrMode: true,
        controlUpdatedAt: t0,
      },
    });
    const jpySpan = Math.max(...jpyBars.map((b) => b.high)) - Math.min(...jpyBars.map((b) => b.low));
    const sortedRanges = jpyBars.map((b) => b.high - b.low).sort((a, b) => a - b);
    const medRange = sortedRanges[Math.floor(sortedRanges.length / 2)];
    const maxRange = sortedRanges[sortedRanges.length - 1];
    const maxAllowedMedRatio = tf === '1m' ? 0.2 : 0.45;
    assert.ok(
      medRange / jpySpan <= maxAllowedMedRatio,
      `Expected clean multi-bar ${tf} ranging candles (not barcode): med=${medRange}, span=${jpySpan}`
    );
    assert.ok(
      maxRange / jpySpan <= 0.82,
      `Expected no full-channel barcode candle on ${tf}: max=${maxRange}, span=${jpySpan}`
    );
  }

  // Step-by-step live tick engine must also reject resistance and bounce off support cleanly
  const anchor = 1.09135;
  const control = { ...DEFAULT_OTC_CONTROLS.EURUSD_OTC, marketPattern: 'RANGING' as const };
  const exposure = summarizeOtcExposure('EURUSD_OTC', [], control, t0);
  let price = anchor;
  let maxSeen = anchor;
  let minSeen = anchor;
  for (let i = 0; i < 120; i += 1) {
    price = computeNextOtcPrice({
      symbol: 'EURUSD_OTC',
      currentPrice: price,
      anchorPrice: anchor,
      control,
      exposure,
      nowMs: t0 + i * 500,
      stepIndex: i,
      noiseSample: i % 5 === 0 ? 0.85 : i % 3 === 0 ? -0.85 : 0.15,
    });
    if (price > maxSeen) maxSeen = price;
    if (price < minSeen) minSeen = price;
  }
  assert.ok(Math.abs(maxSeen - anchor) < 0.0006, `Expected upper resistance hold near ${anchor}, got max=${maxSeen}`);
  assert.ok(Math.abs(anchor - minSeen) < 0.0006, `Expected lower support hold near ${anchor}, got min=${minSeen}`);
  assert.ok(Math.abs(price - anchor) < 0.0006, `Expected end price near anchor ${anchor}, got ${price}`);
});

test('switching to RANGING immediately puts ALL 9 OTC markets into horizontal Support/Resistance range across full visible chart', () => {
  const nowMs = Date.UTC(2026, 11, 19, 8, 57, 26);
  const t0 = nowMs - 5 * 60_000; // switched just 5 minutes ago

  for (const symbol of OTC_SYMBOLS) {
    const control = {
      ...DEFAULT_OTC_CONTROLS[symbol],
      marketPattern: 'RANGING' as const,
      smoothnessMode: 'SMOOTH' as const,
      candleSizeMode: 'REALISTIC' as const,
      srtrMode: true,
      controlMode: 'NEUTRAL' as const,
      controlUpdatedAt: t0,
      carryOffset: 0,
    };
    const bars = buildDeterministicOtcCandles({
      symbol,
      timeframe: '1m',
      count: 120,
      nowMs,
      control,
    });
    const maxHigh = Math.max(...bars.map((b) => b.high));
    const minLow = Math.min(...bars.map((b) => b.low));
    const span = maxHigh - minLow;
    const unitVol = Math.max(Math.pow(10, -ASSET_MAP[symbol].decimals) * 2, ASSET_MAP[symbol].basePrice * 0.000045);

    // Compact horizontal range channel (no leftover 40-60 pip crash from before t0)
    assert.ok(
      span > unitVol * 4 && span < unitVol * 16,
      `Expected clean horizontal S/R span for ${symbol}, got span=${span}, unitVol=${unitVol}`
    );

    const upperBand = maxHigh - span * 0.22;
    const lowerBand = minLow + span * 0.22;
    let upperTouches = 0;
    let lowerTouches = 0;
    let inUpper = false;
    let inLower = false;
    let maxRun = 0;
    let curRun = 0;
    let lastDir = 0;

    for (const b of bars) {
      if (b.high >= upperBand) {
        if (!inUpper) {
          upperTouches += 1;
          inUpper = true;
        }
      } else if (b.high < upperBand - span * 0.12) {
        inUpper = false;
      }

      if (b.low <= lowerBand) {
        if (!inLower) {
          lowerTouches += 1;
          inLower = true;
        }
      } else if (b.low > lowerBand + span * 0.12) {
        inLower = false;
      }

      const d = b.close > b.open ? 1 : b.close < b.open ? -1 : 0;
      if (d !== 0 && d === lastDir) {
        curRun += 1;
      } else {
        curRun = d !== 0 ? 1 : 0;
        lastDir = d;
      }
      if (curRun > maxRun) maxRun = curRun;
    }

    assert.ok(
      upperTouches >= 4 && lowerTouches >= 4,
      `Expected repeated S/R bounces across all 9 pairs for ${symbol}: U=${upperTouches}, L=${lowerTouches}`
    );
    assert.ok(maxRun <= 3, `Expected mixed candles (maxRun <= 3) in RANGING for ${symbol}, got ${maxRun}`);
    for (let i = 1; i < bars.length; i += 1) {
      assert.equal(bars[i].open, bars[i - 1].close);
    }
  }
});

test('switching any OTC control button with large carryOffset never creates vertical cliff or giant spike candles', () => {
  const t0 = 1_797_622_000_000;
  // Exact scenario from EURUSD_OTC live state: large accumulated carryOffset (-82.1 pips)
  let ctrl: typeof DEFAULT_OTC_CONTROLS.EURUSD_OTC = {
    ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
    marketPattern: 'AUTO_MIXED',
    smoothnessMode: 'SMOOTH',
    candleSizeMode: 'REALISTIC',
    srtrMode: true,
    controlUpdatedAt: t0 - 3_600_000,
    carryOffset: -0.00821,
  };

  const switches: Array<{ label: string; patch: Partial<typeof ctrl> }> = [
    { label: 'UPTREND', patch: { marketPattern: 'UPTREND' } },
    { label: 'DOWNTREND', patch: { marketPattern: 'DOWNTREND' } },
    { label: 'RANGING', patch: { marketPattern: 'RANGING' } },
    { label: 'SIDEWAYS', patch: { marketPattern: 'SIDEWAYS' } },
    { label: 'AUTO_MIXED', patch: { marketPattern: 'AUTO_MIXED' } },
    { label: 'ULTRA_SLOW', patch: { smoothnessMode: 'ULTRA_SLOW' } },
    { label: 'NORMAL', patch: { smoothnessMode: 'NORMAL' } },
    { label: 'SMOOTH', patch: { smoothnessMode: 'SMOOTH' } },
    { label: 'SMALL', patch: { candleSizeMode: 'SMALL' } },
    { label: 'REALISTIC', patch: { candleSizeMode: 'REALISTIC' } },
    { label: 'SRTR_OFF', patch: { srtrMode: false } },
    { label: 'SRTR_ON', patch: { srtrMode: true } },
    { label: 'FORCE_UP', patch: { controlMode: 'FORCE_UP' } },
    { label: 'FORCE_DOWN', patch: { controlMode: 'FORCE_DOWN' } },
    { label: 'AUTO_MINOR_SIDE', patch: { controlMode: 'AUTO_MINOR_SIDE' } },
    { label: 'NEUTRAL', patch: { controlMode: 'NEUTRAL' } },
  ];

  let now = t0;
  for (const { label, patch } of switches) {
    const prevPrice = computeDeterministicOtcPrice({ symbol: 'EURUSD_OTC', nowMs: now, control: ctrl });
    const nextNoCarry = { ...ctrl, ...patch, controlUpdatedAt: now };
    delete (nextNoCarry as { carryOffset?: number }).carryOffset;
    const nextBase = computeDeterministicOtcPrice({ symbol: 'EURUSD_OTC', nowMs: now, control: nextNoCarry });
    const nextCtrl = { ...nextNoCarry, carryOffset: prevPrice - nextBase };

    const afterPrice = computeDeterministicOtcPrice({ symbol: 'EURUSD_OTC', nowMs: now, control: nextCtrl });
    assert.ok(
      Math.abs(afterPrice - prevPrice) <= 0.00003,
      `Expected seamless continuity switching to ${label}: prev=${prevPrice}, after=${afterPrice}`
    );

    // Check 10 candles spanning right BEFORE and right AFTER the button switch (no vertical cliff!)
    const bars = buildDeterministicOtcCandles({
      symbol: 'EURUSD_OTC',
      timeframe: '1m',
      count: 10,
      nowMs: now + 120_000,
      control: nextCtrl,
    });
    const maxBarRange = Math.max(...bars.map((b) => b.high - b.low));
    assert.ok(
      maxBarRange <= 0.0005,
      `Expected no vertical cliff candle when switching to ${label}: maxBarRange=${maxBarRange}`
    );
    for (let i = 1; i < bars.length; i += 1) {
      assert.equal(bars[i].open, bars[i - 1].close);
    }

    ctrl = nextCtrl;
    now += 180_000;
  }
});

test('UPTREND forms HH/HL, DOWNTREND forms LL/LH, and RANGING moves in pullbacks without flat shelves or straight walls', () => {
  const t0 = 1_776_000_000_000;
  const nowMs = t0 + 90 * 60_000;

  const findSwingPivots = (bars: ReturnType<typeof buildDeterministicOtcCandles>) => {
    const highs: Array<{ i: number; v: number }> = [];
    const lows: Array<{ i: number; v: number }> = [];
    const w = 2;
    for (let i = w; i < bars.length - w; i += 1) {
      const h = bars[i].high;
      const l = bars[i].low;
      let isHigh = true;
      let isLow = true;
      for (let k = i - w; k <= i + w; k += 1) {
        if (k === i) continue;
        if (bars[k].high > h) isHigh = false;
        if (bars[k].low < l) isLow = false;
      }
      if (isHigh && (!highs.length || i - highs[highs.length - 1].i >= 3)) highs.push({ i, v: h });
      if (isLow && (!lows.length || i - lows[lows.length - 1].i >= 3)) lows.push({ i, v: l });
    }
    return { highs, lows };
  };

  // UPTREND must rise with real HH & HL pivots and pullback red candles
  const upBars = buildDeterministicOtcCandles({
    symbol: 'EURUSD_OTC',
    timeframe: '1m',
    count: 90,
    nowMs,
    control: {
      ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
      marketPattern: 'UPTREND',
      smoothnessMode: 'SMOOTH',
      candleSizeMode: 'REALISTIC',
      controlUpdatedAt: t0,
    },
  });
  const upPivots = findSwingPivots(upBars);
  const hhCount = upPivots.highs.slice(1).filter((p, idx) => p.v > upPivots.highs[idx].v).length;
  const hlCount = upPivots.lows.slice(1).filter((p, idx) => p.v > upPivots.lows[idx].v).length;
  const upRedCount = upBars.filter((b) => b.close < b.open).length;
  assert.ok(upBars[upBars.length - 1].close > upBars[0].open, 'Expected UPTREND net gain');
  assert.ok(hhCount >= 3 && hlCount >= 3, `Expected HH/HL swings in UPTREND: hh=${hhCount}, hl=${hlCount}`);
  assert.ok(upRedCount >= 18, `Expected healthy red pullback candles in UPTREND, got ${upRedCount}`);

  // DOWNTREND must fall with real LL & LH pivots and bounce green candles
  const downBars = buildDeterministicOtcCandles({
    symbol: 'EURUSD_OTC',
    timeframe: '1m',
    count: 90,
    nowMs,
    control: {
      ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
      marketPattern: 'DOWNTREND',
      smoothnessMode: 'SMOOTH',
      candleSizeMode: 'REALISTIC',
      controlUpdatedAt: t0,
    },
  });
  const downPivots = findSwingPivots(downBars);
  const llCount = downPivots.lows.slice(1).filter((p, idx) => p.v < downPivots.lows[idx].v).length;
  const lhCount = downPivots.highs.slice(1).filter((p, idx) => p.v < downPivots.highs[idx].v).length;
  const downGreenCount = downBars.filter((b) => b.close > b.open).length;
  assert.ok(downBars[downBars.length - 1].close < downBars[0].open, 'Expected DOWNTREND net decline');
  assert.ok(llCount >= 3 && lhCount >= 3, `Expected LL/LH swings in DOWNTREND: ll=${llCount}, lh=${lhCount}`);
  assert.ok(downGreenCount >= 18, `Expected healthy green bounce candles in DOWNTREND, got ${downGreenCount}`);

  // RANGING on GBPUSD_OTC must include balanced green/red bars & multiple internal pivots (no flat tabletops)
  const rngBars = buildDeterministicOtcCandles({
    symbol: 'GBPUSD_OTC',
    timeframe: '1m',
    count: 90,
    nowMs,
    control: {
      ...DEFAULT_OTC_CONTROLS.GBPUSD_OTC,
      marketPattern: 'RANGING',
      smoothnessMode: 'SMOOTH',
      candleSizeMode: 'REALISTIC',
      srtrMode: true,
      controlUpdatedAt: t0,
    },
  });
  const rngPivots = findSwingPivots(rngBars);
  const rngGreen = rngBars.filter((b) => b.close >= b.open).length;
  const rngRed = rngBars.length - rngGreen;
  let maxSameRun = 1;
  let run = 1;
  for (let i = 1; i < rngBars.length; i += 1) {
    if ((rngBars[i].close >= rngBars[i].open) === (rngBars[i - 1].close >= rngBars[i - 1].open)) {
      run += 1;
      if (run > maxSameRun) maxSameRun = run;
    } else {
      run = 1;
    }
  }
  assert.ok(
    rngPivots.highs.length >= 6 && rngPivots.lows.length >= 6,
    `Expected rich internal HH/HL/LH/LL pivots in RANGING: highs=${rngPivots.highs.length}, lows=${rngPivots.lows.length}`
  );
  assert.ok(rngGreen >= 28 && rngRed >= 28, `Expected balanced alternating bars in RANGING: G=${rngGreen}, R=${rngRed}`);
  assert.ok(maxSameRun <= 8, `Expected no long straight elevator wall in RANGING, got maxSameRun=${maxSameRun}`);
});

test('UPTREND, DOWNTREND, RANGING, and AUTO_MIXED mix red and green candles without long back-to-back streaks or seam spikes', () => {
  const t0 = 1_776_000_000_000;
  const nowMs = t0 + 360 * 60_000;
  const symbols = ['EURUSD_OTC', 'GBPUSD_OTC', 'USDJPY_OTC'] as const;
  const patterns = ['UPTREND', 'DOWNTREND', 'RANGING', 'AUTO_MIXED'] as const;

  const measure = (bars: ReturnType<typeof buildDeterministicOtcCandles>) => {
    let maxRun = 0;
    let curRun = 0;
    let lastDir = 0;
    let greens = 0;
    let reds = 0;
    for (const b of bars) {
      const dir = b.close > b.open ? 1 : b.close < b.open ? -1 : 0;
      if (dir > 0) greens += 1;
      else if (dir < 0) reds += 1;
      if (dir !== 0 && dir === lastDir) {
        curRun += 1;
      } else {
        curRun = dir !== 0 ? 1 : 0;
        lastDir = dir;
      }
      if (curRun > maxRun) maxRun = curRun;
    }
    const ranges = bars.map((b) => b.high - b.low).sort((a, b) => a - b);
    const medRange = ranges[Math.floor(ranges.length / 2)] || 0;
    const maxRange = ranges[ranges.length - 1] || 0;
    return { maxRun, greens, reds, medRange, maxRange };
  };

  for (const symbol of symbols) {
    for (const pattern of patterns) {
      const control = {
        ...DEFAULT_OTC_CONTROLS[symbol],
        marketPattern: pattern,
        controlMode: 'NEUTRAL' as const,
        smoothnessMode: 'NORMAL' as const,
        candleSizeMode: 'REALISTIC' as const,
        controlUpdatedAt: t0,
        carryOffset: 0,
      };

      const bars1m = buildDeterministicOtcCandles({ symbol, timeframe: '1m', count: 60, nowMs, control });
      const m1 = measure(bars1m);
      assert.ok(
        m1.maxRun <= 3,
        `Expected 1m ${symbol} ${pattern} maxRun <= 3, got ${m1.maxRun}`
      );
      assert.ok(
        m1.greens >= 16 && m1.reds >= 16,
        `Expected balanced green/red mix on 1m ${symbol} ${pattern}: G=${m1.greens}, R=${m1.reds}`
      );
      assert.ok(
        m1.maxRange <= m1.medRange * 3.8,
        `Expected no seam spike on 1m ${symbol} ${pattern}: max=${m1.maxRange}, med=${m1.medRange}`
      );
      for (let i = 1; i < bars1m.length; i += 1) {
        assert.equal(bars1m[i].open, bars1m[i - 1].close);
      }

      const bars15s = buildDeterministicOtcCandles({ symbol, timeframe: '15s', count: 60, nowMs, control });
      const m15 = measure(bars15s);
      assert.ok(
        m15.maxRun <= 5,
        `Expected 15s ${symbol} ${pattern} maxRun <= 5, got ${m15.maxRun}`
      );
      assert.ok(
        m15.greens >= 16 && m15.reds >= 16,
        `Expected balanced green/red mix on 15s ${symbol} ${pattern}: G=${m15.greens}, R=${m15.reds}`
      );
    }
  }
});

test('computeNextOtcPrice and resolveOtcSettlementPrice ensure smaller side profits in Up/Down Move mode', () => {
  const now = 1_700_000_000_000;
  const trades: ActiveTrade[] = [
    makeOtcTrade({ id: 't-up', direction: 'UP', amount: 500, entryPrice: 1.09135, expiresAt: now + 4000 }),
    makeOtcTrade({ id: 't-down', direction: 'DOWN', amount: 200, entryPrice: 1.09135, expiresAt: now + 4000 }),
  ];
  const control = { ...DEFAULT_OTC_CONTROLS.EURUSD_OTC, controlMode: 'AUTO_MINOR_SIDE' as const };
  const exposure = summarizeOtcExposure('EURUSD_OTC', trades, control, now);

  let price = 1.09135;
  for (let i = 0; i < 12; i += 1) {
    price = computeNextOtcPrice({
      symbol: 'EURUSD_OTC',
      currentPrice: price,
      anchorPrice: 1.09135,
      control,
      exposure,
      nowMs: now + i * 300,
      noiseSample: (i % 2 === 0 ? 0.3 : -0.2),
    });
  }
  assert.ok(price < 1.09135, `Expected steered OTC price (${price}) below entry 1.09135`);

  const finalClose = resolveOtcSettlementPrice({
    symbol: 'EURUSD_OTC',
    livePrice: 1.09145,
    expiringTrades: trades,
    allActiveTrades: trades,
    control,
  });
  assert.ok(finalClose < 1.09135, `Expected settlement close (${finalClose}) below entry 1.09135 so $500 UP loses`);
});

test('resolveLedgerSettlementPrice ignores Demo trades and applies Up/Down Move strictly to Live trades when enabled', () => {
  const now = 1_700_000_000_000;
  const imbalancedTrades: ActiveTrade[] = [
    makeOtcTrade({ id: 't-up', direction: 'UP', amount: 500, entryPrice: 1.09135, expiresAt: now + 4000 }),
    makeOtcTrade({ id: 't-down', direction: 'DOWN', amount: 200, entryPrice: 1.09135, expiresAt: now + 4000 }),
  ];
  const control = { ...DEFAULT_OTC_CONTROLS.EURUSD_OTC, controlMode: 'AUTO_MINOR_SIDE' as const };
  const naturalLivePrice = 1.09148;

  // Demo ledger must settle strictly at the natural live price regardless of trade sizes
  const demoClose = resolveLedgerSettlementPrice({
    accountMode: 'DEMO',
    symbol: 'EURUSD_OTC',
    livePrice: naturalLivePrice,
    expiringTrades: imbalancedTrades,
    allLiveActiveTrades: [],
    control,
  });
  assert.equal(demoClose, naturalLivePrice);

  // Live ledger applies Up/Down Move pressure so $200 DOWN wins over $500 UP
  const liveClose = resolveLedgerSettlementPrice({
    accountMode: 'LIVE',
    symbol: 'EURUSD_OTC',
    livePrice: naturalLivePrice,
    expiringTrades: imbalancedTrades,
    allLiveActiveTrades: imbalancedTrades,
    control,
  });
  assert.ok(liveClose < 1.09135, `Expected LIVE close (${liveClose}) < entry 1.09135`);
});

test('clampCandleWicks enforces short, clean wicks relative to body and volatility', () => {
  const capped = clampCandleWicks({
    open: 1.0915,
    close: 1.0917,
    rawHigh: 1.0999,
    rawLow: 1.084,
    vol: 0.0003,
    tickSize: 0.00001,
  });
  const upperWick = capped.high - 1.0917;
  const lowerWick = 1.0915 - capped.low;
  assert.ok(upperWick <= 0.00016, `Expected short upperWick (${upperWick}) <= 0.00016`);
  assert.ok(lowerWick <= 0.00016, `Expected short lowerWick (${lowerWick}) <= 0.00016`);
  assert.equal(clampTickDelta(0.005, 0.0002), 0.0002);
  assert.equal(clampTickDelta(-0.005, 0.0002), -0.0002);
});

test('SmoothOTCEngine produces continuous bounded ticks with mean reversion and steering compatibility', () => {
  const engine = new SmoothOTCEngine();
  const anchor = 1.09135;
  const control = DEFAULT_OTC_CONTROLS.EURUSD_OTC;
  const neutralExposure = summarizeOtcExposure('EURUSD_OTC', [], control);

  let price = anchor;
  let seq = 0.25;
  const deterministicRng = () => {
    seq = (seq * 1.6180339 + 0.37) % 1;
    return Math.max(0.05, Math.min(0.95, seq));
  };

  for (let i = 0; i < 40; i += 1) {
    const next = engine.nextTick({
      symbol: 'EURUSD_OTC',
      currentPrice: price,
      anchorPrice: anchor,
      control,
      exposure: neutralExposure,
      nowMs: 1_700_000_000_000 + i * 400,
      seed: 1.37,
      rng: deterministicRng,
    });
    assert.ok(
      Math.abs(next - price) <= 0.0001,
      `Expected smooth bounded step on tick ${i}: prev=${price}, next=${next}`
    );
    price = next;
  }

  // Mean reversion keeps unbiased price within gentle channel around anchor
  assert.ok(Math.abs(price - anchor) < 0.0025, `Expected smooth mean-reverting price near ${anchor}, got ${price}`);
});

test('buildSmoothHistory produces alternating multi-wave 1m candles with no monotonic walls or giant wicks', () => {
  for (const sym of ['EURUSD_OTC', 'CADJPY_OTC', 'USDMXN_OTC'] as const) {
    const base = ASSET_MAP[sym].basePrice;
    const candles = buildSmoothHistory(sym, 60, 140, base);
    assert.equal(candles.length, 140);

    let greenCount = 0;
    let redCount = 0;
    let maxSameRun = 1;
    let run = 1;
    let prevUp: boolean | null = null;
    const ranges: number[] = [];

    for (const c of candles) {
      const isUp = c.close >= c.open;
      if (isUp) greenCount += 1;
      else redCount += 1;

      if (prevUp !== null && prevUp === isUp) {
        run += 1;
        if (run > maxSameRun) maxSameRun = run;
      } else {
        run = 1;
      }
      prevUp = isUp;
      ranges.push(c.high - c.low);
    }

    assert.ok(greenCount >= 40, `Expected healthy bullish wave count for ${sym}, got ${greenCount}`);
    assert.ok(redCount >= 40, `Expected healthy bearish pullback count for ${sym}, got ${redCount}`);
    assert.ok(maxSameRun <= 5, `Expected no long unidirectional run on ${sym}, got ${maxSameRun}`);

    const sortedRanges = [...ranges].sort((a, b) => a - b);
    const medianRange = sortedRanges[Math.floor(sortedRanges.length / 2)] || 1e-6;
    const maxRange = sortedRanges[sortedRanges.length - 1];
    assert.ok(
      maxRange <= medianRange * 4.5,
      `Expected no giant outlier wick/bar on ${sym}: max=${maxRange}, median=${medianRange}`
    );

    for (let i = 1; i < candles.length; i += 1) {
      assert.equal(
        candles[i].open,
        candles[i - 1].close,
        `Expected strict candle continuity on ${sym} bar ${i}: open=${candles[i].open}, prevClose=${candles[i - 1].close}`
      );
    }
  }
});

test('Quotex OTC engine bounds EUR/JPY & EUR/USD ticks and enforces gapless candle continuity on live ticks', () => {
  const engine = new SmoothOTCEngine();
  const eurJpyControl = DEFAULT_OTC_CONTROLS.EURJPY_OTC;
  const eurJpyExposure = summarizeOtcExposure('EURJPY_OTC', [], eurJpyControl);
  const eurUsdControl = DEFAULT_OTC_CONTROLS.EURUSD_OTC;
  const eurUsdExposure = summarizeOtcExposure('EURUSD_OTC', [], eurUsdControl);

  let jpyPrice = 174.444;
  let usdPrice = 1.09221;
  let seq = 0.31;
  const deterministicRng = () => {
    seq = (seq * 1.6180339 + 0.29) % 1;
    return Math.max(0.05, Math.min(0.95, seq));
  };

  for (let i = 0; i < 60; i += 1) {
    const nextJpy = engine.nextTick({
      symbol: 'EURJPY_OTC',
      currentPrice: jpyPrice,
      anchorPrice: 174.444,
      control: eurJpyControl,
      exposure: eurJpyExposure,
      nowMs: 1_700_000_000_000 + i * 200,
      seed: 2.1,
      rng: deterministicRng,
    });
    assert.ok(
      Math.abs(nextJpy - jpyPrice) <= 0.004001,
      `Expected EURJPY_OTC smooth delta <= 0.004, got ${Math.abs(nextJpy - jpyPrice)}`
    );
    jpyPrice = nextJpy;

    const nextUsd = engine.nextTick({
      symbol: 'EURUSD_OTC',
      currentPrice: usdPrice,
      anchorPrice: 1.09221,
      control: eurUsdControl,
      exposure: eurUsdExposure,
      nowMs: 1_700_000_000_000 + i * 200,
      seed: 1.4,
      rng: deterministicRng,
    });
    assert.ok(
      Math.abs(nextUsd - usdPrice) <= 0.0000201,
      `Expected EURUSD_OTC smooth delta <= 0.00002, got ${Math.abs(nextUsd - usdPrice)}`
    );
    usdPrice = nextUsd;
  }

  // Live tick candle merging: strict open = prev.close, old bars immutable, tight wicks
  let history = buildSmoothHistory('EURJPY_OTC', 60, 40, 174.444);
  const historicalSnapshot = JSON.stringify(history.slice(0, -1));
  const { normalCandleBody } = getQuotexTickBounds(3, 174.444);
  const maxWickExtension = normalCandleBody * 0.25;

  const baseBucketMs = (history[history.length - 1].time + 60) * 1000;
  let tickPrice = history[history.length - 1].close;
  for (let i = 0; i < 25; i += 1) {
    tickPrice = engine.nextTick({
      symbol: 'EURJPY_OTC',
      currentPrice: tickPrice,
      anchorPrice: 174.444,
      candleOpen: history[history.length - 1].close,
      control: eurJpyControl,
      exposure: eurJpyExposure,
      nowMs: baseBucketMs + i * 3_000,
      seed: 2.1,
      rng: deterministicRng,
    });
    const merged = mergeLiveTickIntoOtcCandles({
      candles: history,
      price: tickPrice,
      timestampMs: baseBucketMs + i * 3_000,
      intervalSeconds: 60,
      decimals: 3,
      maxWickExtension,
    });
    history = merged.candles;
  }

  assert.equal(JSON.stringify(history.slice(0, 39)), historicalSnapshot);
  for (let i = 1; i < history.length; i += 1) {
    assert.equal(history[i].open, history[i - 1].close);
    const bodyTop = Math.max(history[i].open, history[i].close);
    const bodyBottom = Math.min(history[i].open, history[i].close);
    assert.ok(history[i].high - bodyTop <= maxWickExtension + 0.002);
    assert.ok(bodyBottom - history[i].low <= maxWickExtension + 0.002);
  }

  // Client-side continuous open enforcement prevents floating candles on discontinuous SSE bars
  const prevTail = history[history.length - 1];
  const mergedClient = mergeCandleBar(
    history,
    {
      time: prevTail.time + 60,
      open: prevTail.close + 0.5, // intentionally disconnected open
      high: prevTail.close + 0.51,
      low: prevTail.close + 0.01,
      close: prevTail.close + 0.02,
    },
    { enforceContinuousOpen: true }
  );
  const newest = mergedClient[mergedClient.length - 1];
  assert.equal(newest.open, prevTail.close);
});

test('300-tick live 1m OTC candle stays compact without mega-bars in Simple Mode and Up/Down Move mode', () => {
  const simpleControl = DEFAULT_OTC_CONTROLS.USDJPY_OTC;
  const open = 159.700;
  const { normalCandleBody } = getQuotexTickBounds(3, open);
  const trades: ActiveTrade[] = [
    makeOtcTrade({
      id: 't-live-mega-check',
      symbol: 'USDJPY_OTC',
      pair: 'USD/JPY (OTC)',
      direction: 'UP',
      amount: 500,
      entryPrice: open,
      openedAt: 1_700_000_000_000,
      expiresAt: 1_700_000_060_000,
    }),
    makeOtcTrade({
      id: 't-live-mega-check-down',
      symbol: 'USDJPY_OTC',
      pair: 'USD/JPY (OTC)',
      direction: 'DOWN',
      amount: 200,
      entryPrice: open,
      openedAt: 1_700_000_000_000,
      expiresAt: 1_700_000_060_000,
    }),
  ];

  // In Simple Mode, open Live trades must NEVER alter tick path
  const simpleNoTradesEngine = new SmoothOTCEngine();
  const simpleWithTradesEngine = new SmoothOTCEngine();
  const noTradesExposure = summarizeOtcExposure('USDJPY_OTC', [], simpleControl, 1_700_000_000_000);
  const withTradesSimpleExposure = summarizeOtcExposure('USDJPY_OTC', trades, simpleControl, 1_700_000_000_000);

  let pNoTrades = open;
  let pWithTrades = open;
  const makeRng = () => {
    let s = 0.42;
    return () => {
      s = (s * 1.6180339 + 0.21) % 1;
      return Math.max(0.05, Math.min(0.95, s));
    };
  };
  const r1 = makeRng();
  const r2 = makeRng();
  for (let i = 0; i < 60; i += 1) {
    pNoTrades = simpleNoTradesEngine.nextTick({
      symbol: 'USDJPY_OTC',
      currentPrice: pNoTrades,
      anchorPrice: open,
      candleOpen: open,
      control: simpleControl,
      exposure: noTradesExposure,
      nowMs: 1_700_000_000_000 + i * 200,
      seed: 3.1,
      rng: r1,
    });
    pWithTrades = simpleWithTradesEngine.nextTick({
      symbol: 'USDJPY_OTC',
      currentPrice: pWithTrades,
      anchorPrice: open,
      candleOpen: open,
      control: simpleControl,
      exposure: withTradesSimpleExposure,
      nowMs: 1_700_000_000_000 + i * 200,
      seed: 3.1,
      rng: r2,
    });
    assert.equal(pWithTrades, pNoTrades, `Expected identical Simple Mode price on tick ${i}`);
  }

  // In Up/Down Move mode ($500 UP vs $200 DOWN), price steers smoothly DOWN without mega-bars
  const engine = new SmoothOTCEngine();
  const upDownMoveControl = { ...simpleControl, controlMode: 'AUTO_MINOR_SIDE' as const };
  const steeredExposure = summarizeOtcExposure('USDJPY_OTC', trades, upDownMoveControl, 1_700_000_000_000);

  let price = open;
  let minPrice = open;
  let maxPrice = open;
  const r3 = makeRng();

  for (let i = 0; i < 300; i += 1) {
    price = engine.nextTick({
      symbol: 'USDJPY_OTC',
      currentPrice: price,
      anchorPrice: open,
      candleOpen: open,
      control: upDownMoveControl,
      exposure: steeredExposure,
      nowMs: 1_700_000_000_000 + i * 200,
      seed: 3.1,
      rng: r3,
    });
    if (price < minPrice) minPrice = price;
    if (price > maxPrice) maxPrice = price;
  }

  const totalRange = maxPrice - minPrice;
  assert.ok(
    totalRange <= normalCandleBody * 2.5,
    `Expected compact steered 1m candle range <= ${(normalCandleBody * 2.5).toFixed(4)}, got ${totalRange.toFixed(4)}`
  );
  assert.ok(price < open, `Expected minor side DOWN settlement steering (${price}) < entry ${open}`);
});

test('SR/TR mode respects Support/Resistance and Trendlines with 3-4 touches before breakout and zero jump at control toggle', () => {
  const seenKinds = new Set<string>();
  const seenTouchCounts = new Set<number>();
  const cycleMs = 1080 * 1000;
  const baseEpoch = 1_776_000_000_000; // aligned cleanly

  for (let c = 0; c < 12; c += 1) {
    const cycleStartMs = Math.floor(baseEpoch / cycleMs) * cycleMs + c * cycleMs;
    const sampleStart = inspectSrtrStructureAtMs('EURUSD_OTC', cycleStartMs);
    seenKinds.add(sampleStart.kind);
    seenTouchCounts.add(sampleStart.touchCount);
    assert.ok(sampleStart.touchCount === 3 || sampleStart.touchCount === 4);

    // Count exact resistance & support boundary touches during the pre-breakout phase
    let resTouches = 0;
    let supTouches = 0;
    let prevNearRes = false;
    let prevNearSup = false;
    let maxBreakExcursion = 0;

    for (let sec = 0; sec < 1080; sec += 3) {
      const snap = inspectSrtrStructureAtMs('EURUSD_OTC', cycleStartMs + sec * 1000);
      const bandSpan = Math.max(1e-9, snap.resistanceLevel - snap.supportLevel);
      if (!snap.inBreakoutPhase) {
        const norm = (snap.offset - snap.supportLevel) / bandSpan;
        const nearRes = norm >= 0.96;
        const nearSup = norm <= 0.04;
        if (nearRes && !prevNearRes) resTouches += 1;
        if (nearSup && !prevNearSup) supTouches += 1;
        prevNearRes = nearRes;
        prevNearSup = nearSup;
      } else {
        const exc =
          snap.breakoutDir > 0
            ? snap.offset - snap.resistanceLevel
            : snap.supportLevel - snap.offset;
        if (exc > maxBreakExcursion) maxBreakExcursion = exc;
      }
    }

    assert.equal(resTouches, sampleStart.touchCount, `Cycle ${c}: expected ${sampleStart.touchCount} resistance touches`);
    assert.equal(supTouches, sampleStart.touchCount, `Cycle ${c}: expected ${sampleStart.touchCount} support touches`);
    assert.ok(maxBreakExcursion > 0.00015, `Cycle ${c}: expected decisive breakout beyond S/R boundary`);

    // Cycle boundary continuity (end of cycle c matches start of cycle c+1)
    const endSnap = inspectSrtrStructureAtMs('EURUSD_OTC', cycleStartMs + cycleMs - 500);
    const nextStartSnap = inspectSrtrStructureAtMs('EURUSD_OTC', cycleStartMs + cycleMs);
    assert.ok(
      Math.abs(endSnap.offset - nextStartSnap.offset) < 0.00004,
      `Expected smooth cycle continuity between ${c} and ${c + 1}`
    );
  }

  assert.ok(seenKinds.has('HORIZ_SR'));
  assert.ok(seenKinds.has('ASC_TR'));
  assert.ok(seenKinds.has('DESC_TR'));
  assert.ok(seenTouchCounts.has(3) && seenTouchCounts.has(4));

  // Enabling srtrMode at t0 must produce deterministic candles with zero sudden jump at t0
  const t0 = baseEpoch + 45_000;
  const ctrlOff = { ...DEFAULT_OTC_CONTROLS.GBPUSD_OTC, srtrMode: false, controlUpdatedAt: t0 };
  const ctrlOn = { ...DEFAULT_OTC_CONTROLS.GBPUSD_OTC, srtrMode: true, controlUpdatedAt: t0 };
  const pAtT0Off = computeDeterministicOtcPrice({ symbol: 'GBPUSD_OTC', nowMs: t0, control: ctrlOff });
  const pAtT0On = computeDeterministicOtcPrice({ symbol: 'GBPUSD_OTC', nowMs: t0, control: ctrlOn });
  assert.ok(
    Math.abs(pAtT0On - pAtT0Off) <= 0.00004,
    `Expected seamless price continuity when toggling srtrMode at t0: off=${pAtT0Off}, on=${pAtT0On}`
  );

  const candlesA = buildDeterministicOtcCandles({
    symbol: 'GBPUSD_OTC',
    timeframe: '1m',
    count: 40,
    nowMs: t0 + 900_000,
    control: ctrlOn,
  });
  const candlesB = buildDeterministicOtcCandles({
    symbol: 'GBPUSD_OTC',
    timeframe: '1m',
    count: 40,
    nowMs: t0 + 900_000,
    control: ctrlOn,
  });
  assert.deepEqual(candlesA, candlesB);

  // Turning SR/TR ON must preserve the active market cadence rather than turning into oversized vertical sawtooth swings
  const offBars = buildDeterministicOtcCandles({
    symbol: 'EURUSD_OTC',
    timeframe: '1m',
    count: 80,
    nowMs: t0 + 3_600_000,
    control: {
      ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
      smoothnessMode: 'NORMAL',
      candleSizeMode: 'REALISTIC',
      srtrMode: false,
      controlUpdatedAt: t0,
    },
  });
  const onBars = buildDeterministicOtcCandles({
    symbol: 'EURUSD_OTC',
    timeframe: '1m',
    count: 80,
    nowMs: t0 + 3_600_000,
    control: {
      ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
      smoothnessMode: 'NORMAL',
      candleSizeMode: 'REALISTIC',
      srtrMode: true,
      controlUpdatedAt: t0,
    },
  });
  const avgRange = (bars: typeof offBars) =>
    bars.reduce((s, b) => s + (b.high - b.low), 0) / Math.max(1, bars.length);
  const ratio = avgRange(onBars) / Math.max(1e-9, avgRange(offBars));
  assert.ok(ratio >= 0.72 && ratio <= 1.38, `Expected SR/TR ON average candle range ratio ~1.0, got ${ratio.toFixed(2)}`);
});

test('all Admin OTC modes (patterns, speed, candle size, trade steering) stay free of sudden big spike candles', () => {
  const t0 = 1_775_990_000_000;
  const nowMs = t0 + 3_600_000;

  const patterns = ['AUTO_MIXED', 'UPTREND', 'DOWNTREND', 'RANGING', 'SIDEWAYS'] as const;
  for (const marketPattern of patterns) {
    const bars = buildDeterministicOtcCandles({
      symbol: 'EURUSD_OTC',
      timeframe: '1m',
      count: 90,
      nowMs,
      control: {
        ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
        marketPattern,
        smoothnessMode: 'SMOOTH',
        candleSizeMode: 'REALISTIC',
        srtrMode: true,
        controlUpdatedAt: t0,
      },
    });
    const ranges = bars.map((b) => b.high - b.low).sort((a, b) => a - b);
    const med = ranges[Math.floor(ranges.length / 2)] || 1e-5;
    const max = ranges[ranges.length - 1];
    assert.ok(
      max <= med * 4.8 && max <= 0.00045,
      `Expected no sudden outlier spike candle in ${marketPattern}: max=${max}, med=${med}`
    );
    for (let i = 1; i < bars.length; i += 1) {
      assert.equal(bars[i].open, bars[i - 1].close);
    }
  }

  // Smoothness and Candle Size controls measurably govern pace and body size forward from t0
  const postSlice = (smoothnessMode: 'ULTRA_SLOW' | 'SMOOTH' | 'NORMAL', candleSizeMode: 'SMALL' | 'MEDIUM' | 'REALISTIC') =>
    buildDeterministicOtcCandles({
      symbol: 'EURUSD_OTC',
      timeframe: '1m',
      count: 60,
      nowMs: t0 + 3_600_000,
      control: {
        ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
        smoothnessMode,
        candleSizeMode,
        controlUpdatedAt: t0,
      },
    });
  const avgBody = (bars: ReturnType<typeof postSlice>) =>
    bars.reduce((s, b) => s + Math.abs(b.close - b.open), 0) / bars.length;

  const bUltra = avgBody(postSlice('ULTRA_SLOW', 'MEDIUM'));
  const bSmooth = avgBody(postSlice('SMOOTH', 'MEDIUM'));
  const bNormal = avgBody(postSlice('NORMAL', 'MEDIUM'));
  assert.ok(bUltra < bSmooth && bSmooth < bNormal, `Expected ULTRA_SLOW(${bUltra}) < SMOOTH(${bSmooth}) < NORMAL(${bNormal})`);

  const sSmall = avgBody(postSlice('NORMAL', 'SMALL'));
  const sMed = avgBody(postSlice('NORMAL', 'MEDIUM'));
  const sReal = avgBody(postSlice('NORMAL', 'REALISTIC'));
  assert.ok(sSmall < sMed && sMed < sReal, `Expected SMALL(${sSmall}) < MEDIUM(${sMed}) < REALISTIC(${sReal})`);

  // Sudden large imbalanced live trade must NOT create an instant huge jump spike on the forming candle
  const liveCtrl = {
    ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
    controlMode: 'AUTO_MINOR_SIDE' as const,
    biasStrength: 4,
    controlUpdatedAt: t0,
  };
  const basePrice = computeDeterministicOtcPrice({ symbol: 'EURUSD_OTC', nowMs, control: liveCtrl });
  const farEntryTrade = makeOtcTrade({
    id: 'far-spike-test',
    direction: 'UP',
    amount: 1000,
    entryPrice: basePrice + 0.0025, // 25 pips away
    openedAt: nowMs - 200,
    expiresAt: nowMs + 30_000,
  });
  const steeredImmediate = computeDeterministicOtcPrice({
    symbol: 'EURUSD_OTC',
    nowMs,
    control: liveCtrl,
    activeTrades: [farEntryTrade],
  });
  assert.ok(
    Math.abs(steeredImmediate - basePrice) <= 0.00018,
    `Expected bounded smooth trade steering without giant sudden spike: delta=${Math.abs(steeredImmediate - basePrice)}`
  );

  // Smooth + Realistic defaults active on all 9 OTC symbols
  for (const sym of OTC_SYMBOLS) {
    assert.equal(DEFAULT_OTC_CONTROLS[sym].smoothnessMode, 'SMOOTH');
    assert.equal(DEFAULT_OTC_CONTROLS[sym].candleSizeMode, 'REALISTIC');
  }
});

test('Up/Down Move (AUTO_MINOR_SIDE) smoothly steers live chart across 60s trade so larger side loses before expiry', () => {
  const startMs = 1_776_010_000_000;
  const expiryMs = startMs + 60_000;
  const ctrl = {
    ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
    controlMode: 'AUTO_MINOR_SIDE' as const,
    smoothnessMode: 'SMOOTH' as const,
    candleSizeMode: 'REALISTIC' as const,
    biasStrength: 4,
    controlUpdatedAt: startMs - 60_000,
  };
  const entry = computeDeterministicOtcPrice({ symbol: 'EURUSD_OTC', nowMs: startMs, control: ctrl });

  // Case 1: $500 UP vs $200 DOWN -> market must smoothly steer DOWN below entry before expiry
  const upHeavyTrades: ActiveTrade[] = [
    makeOtcTrade({
      id: 'ud-up-500',
      direction: 'UP',
      amount: 500,
      entryPrice: entry,
      openedAt: startMs,
      expiresAt: expiryMs,
      durationSeconds: 60,
    }),
    makeOtcTrade({
      id: 'ud-down-200',
      direction: 'DOWN',
      amount: 200,
      entryPrice: entry,
      openedAt: startMs + 500,
      expiresAt: expiryMs + 500,
      durationSeconds: 60,
    }),
  ];

  const lateDownPrice = computeDeterministicOtcPrice({
    symbol: 'EURUSD_OTC',
    nowMs: expiryMs - 1_500,
    control: ctrl,
    activeTrades: upHeavyTrades,
  });
  assert.ok(
    lateDownPrice < entry,
    `Expected live price (${lateDownPrice}) below entry (${entry}) before expiry so $500 UP loses`
  );

  // Case 2: $200 UP vs $500 DOWN -> market must smoothly steer UP above entry before expiry
  const downHeavyTrades: ActiveTrade[] = [
    makeOtcTrade({
      id: 'ud-up-200',
      direction: 'UP',
      amount: 200,
      entryPrice: entry,
      openedAt: startMs,
      expiresAt: expiryMs,
      durationSeconds: 60,
    }),
    makeOtcTrade({
      id: 'ud-down-500',
      direction: 'DOWN',
      amount: 500,
      entryPrice: entry,
      openedAt: startMs + 500,
      expiresAt: expiryMs + 500,
      durationSeconds: 60,
    }),
  ];

  const lateUpPrice = computeDeterministicOtcPrice({
    symbol: 'EURUSD_OTC',
    nowMs: expiryMs - 1_500,
    control: ctrl,
    activeTrades: downHeavyTrades,
  });
  assert.ok(
    lateUpPrice > entry,
    `Expected live price (${lateUpPrice}) above entry (${entry}) before expiry so $500 DOWN loses`
  );
});

test('non-force modes never exceed safe single-candle jump bounds across rolling epoch wraps or cross-mode mismatches', () => {
  const sigAuto = buildOtcControlSignature({
    ...DEFAULT_OTC_CONTROLS.EURJPY_OTC,
    marketPattern: 'AUTO_MIXED',
  });
  const sigRanging = buildOtcControlSignature({
    ...DEFAULT_OTC_CONTROLS.EURJPY_OTC,
    marketPattern: 'RANGING',
  });
  assert.notEqual(sigAuto, sigRanging, 'Expected distinct controlSig for RANGING vs AUTO_MIXED');

  // Exact giant jumps from reported USD/JPY & EUR/JPY screenshots must be blocked by the safety bound
  assert.ok(
    Math.abs(159.62 - 159.26) > getMaxSafeOtcBarJump('USDJPY_OTC', '1m', 159.26),
    'Expected USD/JPY 36-pip single-candle cliff to exceed safe jump guard'
  );
  assert.ok(
    Math.abs(174.184 - 174.452) > getMaxSafeOtcBarJump('EURJPY_OTC', '1m', 174.452),
    'Expected EUR/JPY 27-pip single-candle cliff to exceed safe jump guard'
  );

  // Rolling 24h epoch wrap (1440m) must stay completely smooth on all 9 OTC markets
  const midnightMs = Math.floor(1_797_638_400_000 / 86_400_000) * 86_400_000;
  for (const sym of OTC_SYMBOLS) {
    for (const pattern of ['AUTO_MIXED', 'RANGING', 'UPTREND', 'DOWNTREND', 'SIDEWAYS'] as const) {
      const ctrl = {
        ...DEFAULT_OTC_CONTROLS[sym],
        marketPattern: pattern,
        controlMode: 'NEUTRAL' as const,
        controlUpdatedAt: midnightMs - 60 * 60 * 1000 * 50, // >48h old so rolling epoch is active
        carryOffset: 0,
      };
      const bars = buildDeterministicOtcCandles({
        symbol: sym,
        timeframe: '1m',
        count: 90,
        nowMs: midnightMs + 45 * 60 * 1000,
        control: ctrl,
      });
      for (const b of bars) {
        const limit = getMaxSafeOtcBarJump(sym, '1m', b.open);
        assert.ok(
          Math.abs(b.close - b.open) <= limit,
          `Unexpected spike on ${sym} (${pattern}) across epoch wrap: body=${Math.abs(b.close - b.open)} > limit=${limit}`
        );
      }
    }
  }

  // Non-force AUTO_MINOR_SIDE steering must remain bounded even near expiry with entry far away
  const nowMs = midnightMs + 15 * 60 * 1000;
  const ctrl = {
    ...DEFAULT_OTC_CONTROLS.USDJPY_OTC,
    controlMode: 'AUTO_MINOR_SIDE' as const,
    biasStrength: 5,
    controlUpdatedAt: nowMs - 120_000,
  };
  const basePrice = computeDeterministicOtcPrice({ symbol: 'USDJPY_OTC', nowMs, control: ctrl });
  const farTrade = makeOtcTrade({
    id: 'non-force-far-jpy',
    symbol: 'USDJPY_OTC',
    direction: 'DOWN',
    amount: 1000,
    entryPrice: basePrice + 0.45, // 45 pips above
    openedAt: nowMs - 55_000,
    expiresAt: nowMs + 1_500,
  });
  const steeredNearExpiry = computeDeterministicOtcPrice({
    symbol: 'USDJPY_OTC',
    nowMs,
    control: ctrl,
    activeTrades: [farTrade],
  });
  assert.ok(
    Math.abs(steeredNearExpiry - basePrice) <= 0.09,
    `Expected non-force AUTO_MINOR_SIDE steering bounded without mega-candle: delta=${Math.abs(steeredNearExpiry - basePrice)}`
  );
});

test('all 9 OTC markets produce independent, distinct RANGING structures (not synchronized copies)', () => {
  const t0 = 1_797_685_320_000;
  const nowMs = t0 + 40 * 60_000;

  const seriesBySym: Record<string, number[]> = {};
  for (const sym of OTC_SYMBOLS) {
    const ctrl = {
      ...DEFAULT_OTC_CONTROLS[sym],
      marketPattern: 'RANGING' as const,
      controlMode: 'NEUTRAL' as const,
      smoothnessMode: 'SMOOTH' as const,
      candleSizeMode: 'REALISTIC' as const,
      controlUpdatedAt: t0,
      carryOffset: 0,
    };
    const bars = buildDeterministicOtcCandles({
      symbol: sym,
      timeframe: '1m',
      count: 140,
      nowMs,
      control: ctrl,
    });
    const closes = bars.map((b) => b.close);
    const mean = closes.reduce((a, b) => a + b, 0) / closes.length;
    const std = Math.sqrt(closes.reduce((a, b) => a + (b - mean) ** 2, 0) / closes.length) || 1;
    seriesBySym[sym] = closes.map((c) => (c - mean) / std);
  }

  const corr = (a: number[], b: number[]): number => {
    const n = Math.min(a.length, b.length);
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += a[i] * b[i];
    return sum / n;
  };

  for (let i = 0; i < OTC_SYMBOLS.length; i += 1) {
    for (let j = i + 1; j < OTC_SYMBOLS.length; j += 1) {
      const sA = OTC_SYMBOLS[i];
      const sB = OTC_SYMBOLS[j];
      const r = Math.abs(corr(seriesBySym[sA], seriesBySym[sB]));
      assert.ok(
        r < 0.72,
        `Expected ${sA} and ${sB} to range independently, got |corr|=${r.toFixed(3)}`
      );
    }
  }
});

test('AUTO_MIXED cycles through all 11 Reversal and Continuation chart patterns smoothly and independently across all 9 OTC pairs', () => {
  const t0 = 1_797_700_000_000;
  const ctrlBase = {
    ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
    marketPattern: 'AUTO_MIXED' as const,
    controlMode: 'NEUTRAL' as const,
    smoothnessMode: 'SMOOTH' as const,
    candleSizeMode: 'REALISTIC' as const,
    srtrMode: true,
    controlUpdatedAt: t0,
    carryOffset: 0,
  };

  // 1. All 11 textbook patterns appear over a full 12-episode cycle (~5.5h) with seamless transitions
  const seenPatterns = new Set<string>();
  const epFirstWindow = new Map<string, { startMs: number; endMs: number }>();
  let prevPat = '';
  let curStartMs = t0;
  for (let m = 0; m < 360; m += 1) {
    const ms = t0 + m * 60_000;
    const snap = inspectAutoMixedPatternAtMs('EURUSD_OTC', ms, t0);
    seenPatterns.add(snap.pattern);
    if (snap.pattern !== prevPat) {
      if (prevPat && !epFirstWindow.has(prevPat)) {
        epFirstWindow.set(prevPat, { startMs: curStartMs, endMs: ms });
      }
      prevPat = snap.pattern;
      curStartMs = ms;
    }
  }
  const expectedAll11 = [
    'DOUBLE_TOP',
    'HEAD_AND_SHOULDERS',
    'RISING_WEDGE',
    'DOUBLE_BOTTOM',
    'INVERSE_HEAD_AND_SHOULDERS',
    'FALLING_WEDGE_REV',
    'FALLING_WEDGE_CONT',
    'BULLISH_RECTANGLE',
    'BEARISH_RECTANGLE',
    'BULLISH_PENNANT',
    'BEARISH_PENNANT',
  ];
  for (const p of expectedAll11) {
    assert.ok(seenPatterns.has(p), `Expected AUTO_MIXED to generate chart pattern ${p}`);
  }

  // 2. Verify geometric structure in generated 1m candles for key reversal & continuation patterns
  const getWindowCandles = (pat: string) => {
    const win = epFirstWindow.get(pat);
    assert.ok(win, `Missing window for ${pat}`);
    const mins = Math.max(20, Math.round((win.endMs - win.startMs) / 60_000));
    return buildDeterministicOtcCandles({
      symbol: 'EURUSD_OTC',
      timeframe: '1m',
      count: mins,
      nowMs: win.endMs - 10_000,
      control: ctrlBase,
    });
  };

  // Head & Shoulders: center third high exceeds both outer thirds, breaking down below center/start
  const hsBars = getWindowCandles('HEAD_AND_SHOULDERS');
  const hsN = hsBars.length;
  const maxSliceHigh = (bars: typeof hsBars) => Math.max(...bars.map((b) => b.high));
  const minSliceLow = (bars: typeof hsBars) => Math.min(...bars.map((b) => b.low));
  const leftShoulderH = maxSliceHigh(hsBars.slice(Math.floor(hsN * 0.14), Math.floor(hsN * 0.34)));
  const headH = maxSliceHigh(hsBars.slice(Math.floor(hsN * 0.36), Math.floor(hsN * 0.62)));
  const rightShoulderH = maxSliceHigh(hsBars.slice(Math.floor(hsN * 0.64), Math.floor(hsN * 0.84)));
  assert.ok(
    headH > leftShoulderH && headH > rightShoulderH,
    `Expected H&S head (${headH}) higher than shoulders (L=${leftShoulderH}, R=${rightShoulderH})`
  );
  assert.ok(
    hsBars[hsBars.length - 1].close < headH - 0.00025,
    `Expected H&S breakdown below head: close=${hsBars[hsBars.length - 1].close}, head=${headH}`
  );

  // Inverse Head & Shoulders: center head clearly lower than both shoulders, breaking up
  const ihsBars = getWindowCandles('INVERSE_HEAD_AND_SHOULDERS');
  const ihsN = ihsBars.length;
  const leftInvL = minSliceLow(ihsBars.slice(Math.floor(ihsN * 0.14), Math.floor(ihsN * 0.34)));
  const headInvL = minSliceLow(ihsBars.slice(Math.floor(ihsN * 0.36), Math.floor(ihsN * 0.62)));
  const rightInvL = minSliceLow(ihsBars.slice(Math.floor(ihsN * 0.64), Math.floor(ihsN * 0.84)));
  assert.ok(
    headInvL < leftInvL && headInvL < rightInvL,
    `Expected Inverse H&S head (${headInvL}) lower than shoulders (L=${leftInvL}, R=${rightInvL})`
  );
  assert.ok(
    ihsBars[ihsBars.length - 1].close > headInvL + 0.00025,
    `Expected Inverse H&S breakout above head: close=${ihsBars[ihsBars.length - 1].close}, head=${headInvL}`
  );

  // Double Top: two upper peaks followed by breakdown
  const dtBars = getWindowCandles('DOUBLE_TOP');
  const dtN = dtBars.length;
  const dtPeak1 = maxSliceHigh(dtBars.slice(Math.floor(dtN * 0.20), Math.floor(dtN * 0.42)));
  const dtNeck = minSliceLow(dtBars.slice(Math.floor(dtN * 0.36), Math.floor(dtN * 0.56)));
  const dtPeak2 = maxSliceHigh(dtBars.slice(Math.floor(dtN * 0.48), Math.floor(dtN * 0.68)));
  assert.ok(
    dtPeak1 > dtNeck && dtPeak2 > dtNeck && dtBars[dtBars.length - 1].close < dtNeck,
    `Expected Double Top peaks above neckline (${dtNeck}) and breakdown: p1=${dtPeak1}, p2=${dtPeak2}, end=${dtBars[dtBars.length - 1].close}`
  );

  // Bullish Rectangle: start low, mid consolidation box, breaks higher
  const brBars = getWindowCandles('BULLISH_RECTANGLE');
  assert.ok(
    brBars[brBars.length - 1].close > brBars[0].open + 0.0002,
    `Expected BULLISH_RECTANGLE continuation upward: open=${brBars[0].open}, close=${brBars[brBars.length - 1].close}`
  );

  // 3. All 9 OTC pairs under AUTO_MIXED show diverse patterns simultaneously and remain decorrelated
  const activePatternsNow = new Set(
    OTC_SYMBOLS.map((sym) => inspectAutoMixedPatternAtMs(sym, t0 + 42 * 60_000, t0).pattern)
  );
  assert.ok(
    activePatternsNow.size >= 5,
    `Expected >= 5 distinct chart patterns simultaneously across 9 OTC pairs, got ${activePatternsNow.size}`
  );

  const seriesBySym: Record<string, number[]> = {};
  for (const sym of OTC_SYMBOLS) {
    const bars = buildDeterministicOtcCandles({
      symbol: sym,
      timeframe: '1m',
      count: 140,
      nowMs: t0 + 90 * 60_000,
      control: {
        ...DEFAULT_OTC_CONTROLS[sym],
        marketPattern: 'AUTO_MIXED',
        controlMode: 'NEUTRAL',
        smoothnessMode: 'SMOOTH',
        candleSizeMode: 'REALISTIC',
        srtrMode: true,
        controlUpdatedAt: t0,
        carryOffset: 0,
      },
    });
    const closes = bars.map((b) => b.close);
    const mean = closes.reduce((a, b) => a + b, 0) / closes.length;
    const std = Math.sqrt(closes.reduce((a, b) => a + (b - mean) ** 2, 0) / closes.length) || 1;
    seriesBySym[sym] = closes.map((c) => (c - mean) / std);
  }
  const corr = (a: number[], b: number[]): number => {
    const n = Math.min(a.length, b.length);
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += a[i] * b[i];
    return sum / n;
  };
  for (let i = 0; i < OTC_SYMBOLS.length; i += 1) {
    for (let j = i + 1; j < OTC_SYMBOLS.length; j += 1) {
      const r = Math.abs(corr(seriesBySym[OTC_SYMBOLS[i]], seriesBySym[OTC_SYMBOLS[j]]));
      assert.ok(
        r < 0.72,
        `Expected ${OTC_SYMBOLS[i]} and ${OTC_SYMBOLS[j]} independent chart patterns in AUTO_MIXED, got |corr|=${r.toFixed(3)}`
      );
    }
  }
});

test('independent upDownMode works with ANY mood, keeps candles 100% identical until final 2.5s, and loses cleanly at last second', () => {
  const startMs = 1_776_050_000_000;
  const expiryMs = startMs + 60_000;
  const combos: Array<{ controlMode: 'NEUTRAL' | 'FORCE_UP' | 'FORCE_DOWN'; marketPattern: 'AUTO_MIXED' | 'UPTREND' | 'DOWNTREND' | 'RANGING' }> = [
    { controlMode: 'NEUTRAL', marketPattern: 'AUTO_MIXED' },
    { controlMode: 'NEUTRAL', marketPattern: 'UPTREND' },
    { controlMode: 'NEUTRAL', marketPattern: 'DOWNTREND' },
    { controlMode: 'NEUTRAL', marketPattern: 'RANGING' },
    { controlMode: 'FORCE_UP', marketPattern: 'UPTREND' },
    { controlMode: 'FORCE_DOWN', marketPattern: 'DOWNTREND' },
  ];

  for (const combo of combos) {
    const baseCtrl = {
      ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
      controlMode: combo.controlMode,
      marketPattern: combo.marketPattern,
      upDownMode: false,
      controlUpdatedAt: startMs - 60_000,
    };
    const upDownCtrl = {
      ...baseCtrl,
      upDownMode: true,
    };
    const entry = computeDeterministicOtcPrice({
      symbol: 'EURUSD_OTC',
      nowMs: startMs,
      control: baseCtrl,
    });
    const trades: ActiveTrade[] = [
      makeOtcTrade({
        id: `big-up-${combo.controlMode}-${combo.marketPattern}`,
        direction: 'UP',
        amount: 500,
        entryPrice: entry,
        openedAt: startMs,
        expiresAt: expiryMs,
        durationSeconds: 60,
      }),
      makeOtcTrade({
        id: `small-down-${combo.controlMode}-${combo.marketPattern}`,
        direction: 'DOWN',
        amount: 100,
        entryPrice: entry,
        openedAt: startMs,
        expiresAt: expiryMs,
        durationSeconds: 60,
      }),
    ];

    for (const msLeft of [50_000, 30_000, 10_000, 3_000]) {
      const t = expiryMs - msLeft;
      const pNormal = computeDeterministicOtcPrice({
        symbol: 'EURUSD_OTC',
        nowMs: t,
        control: baseCtrl,
      });
      const pWithUpDown = computeDeterministicOtcPrice({
        symbol: 'EURUSD_OTC',
        nowMs: t,
        control: upDownCtrl,
        activeTrades: trades,
      });
      assert.equal(
        pWithUpDown,
        pNormal,
        `Expected zero candle distortion at ${msLeft}ms left for ${combo.controlMode}/${combo.marketPattern}`
      );
    }

    const expSummary = summarizeOtcExposure('EURUSD_OTC', trades, upDownCtrl, expiryMs);
    assert.equal(expSummary.effectiveBias, 'DOWN');
    assert.ok(
      expSummary.targetBoundaryPrice !== null &&
        Math.abs(expSummary.targetBoundaryPrice - (entry - 0.00002)) < 1e-8,
      `Expected tight 2-tick clearance for ${combo.controlMode}/${combo.marketPattern}, got ${expSummary.targetBoundaryPrice} vs entry ${entry}`
    );
    const settled = resolveLedgerSettlementPrice({
      accountMode: 'LIVE',
      symbol: 'EURUSD_OTC',
      livePrice: entry + 0.00005,
      expiringTrades: trades,
      allLiveActiveTrades: trades,
      control: upDownCtrl,
    });
    assert.ok(settled < entry, `Expected LIVE majority UP side to lose for ${combo.controlMode}/${combo.marketPattern}`);
  }
});






