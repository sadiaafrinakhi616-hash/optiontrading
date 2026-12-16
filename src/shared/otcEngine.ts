import {
  ASSET_MAP,
  type AccountMode,
  type ActiveTrade,
  type AssetSymbol,
  type MarketRegimePhase,
  type OtcCandleSizeMode,
  type OtcMarketControl,
  type OtcMarketPattern,
  type OtcSmoothnessMode,
} from './trading.ts';

const MIXED_REGIME_SEQUENCE: readonly MarketRegimePhase[] = [
  'RANGING',
  'UPTREND',
  'SIDEWAYS',
  'DOWNTREND',
  'UPTREND',
  'RANGING',
  'DOWNTREND',
  'SIDEWAYS',
] as const;

export function resolveActiveRegimePhase(
  pattern: OtcMarketPattern | undefined,
  stepIndex: number,
  seed = 0
): MarketRegimePhase {
  if (pattern === 'UPTREND' || pattern === 'DOWNTREND' || pattern === 'RANGING' || pattern === 'SIDEWAYS') {
    return pattern;
  }
  const bucket = Math.floor((Math.max(0, stepIndex) + Math.abs(Math.round(seed * 7))) / 18);
  return MIXED_REGIME_SEQUENCE[bucket % MIXED_REGIME_SEQUENCE.length];
}

export function getSmoothnessParams(mode: OtcSmoothnessMode | undefined): {
  speedScale: number;
  emaKeep: number;
  emaBlend: number;
} {
  switch (mode) {
    case 'NORMAL':
      return { speedScale: 0.65, emaKeep: 0.75, emaBlend: 0.25 };
    case 'SMOOTH':
      return { speedScale: 0.34, emaKeep: 0.86, emaBlend: 0.14 };
    case 'ULTRA_SLOW':
    default:
      return { speedScale: 0.16, emaKeep: 0.935, emaBlend: 0.065 };
  }
}

export function getCandleSizeConfig(mode: OtcCandleSizeMode | undefined): {
  bodyScale: number;
  maxBarMultiplier: number;
  rareChance: number;
} {
  switch (mode) {
    case 'SMALL':
      return { bodyScale: 0.50, maxBarMultiplier: 0.68, rareChance: 0.01 };
    case 'REALISTIC':
      return { bodyScale: 0.80, maxBarMultiplier: 1.05, rareChance: 0.03 };
    case 'MEDIUM':
    default:
      return { bodyScale: 0.62, maxBarMultiplier: 0.84, rareChance: 0.015 };
  }
}

export function computeCandleBudgetMultiplier(
  candleIndex: number,
  seed: number,
  mode: OtcCandleSizeMode | undefined
): number {
  const cfg = getCandleSizeConfig(mode);
  const hash = Math.abs(Math.sin((candleIndex + 1) * 19.31 + seed * 47.17) * 43758.5453) % 1;
  const sub = Math.abs(Math.cos((candleIndex + 3) * 7.13 + seed * 13.71) * 9137.41) % 1;

  if (hash < cfg.rareChance) {
    // Rare slightly fuller candle (strictly capped to avoid mega-candles)
    return cfg.maxBarMultiplier * (0.90 + sub * 0.10);
  }
  if (hash < cfg.rareChance + 0.44) {
    // Medium balanced candle
    return cfg.bodyScale * (0.62 + sub * 0.28);
  }
  // Compact / relaxed candle
  return cfg.bodyScale * (0.30 + sub * 0.28);
}

export function clampCandleWicks(params: {
  open: number;
  close: number;
  rawHigh: number;
  rawLow: number;
  vol: number;
  tickSize: number;
}): { high: number; low: number } {
  const { open, close, rawHigh, rawLow, vol, tickSize } = params;
  const bodyTop = Math.max(open, close);
  const bodyBottom = Math.min(open, close);
  const bodySize = bodyTop - bodyBottom;

  // Crisp, clean wicks proportional to body & volatility (prevents needle spikes and boxy blocks)
  const refBody = Math.max(bodySize, vol * 0.38);
  const maxWick = Math.max(
    tickSize * 1.5,
    Math.min(vol * 0.25, refBody * 0.28 + tickSize * 1.2)
  );
  const upperWick = Math.max(0, Math.min(rawHigh - bodyTop, maxWick));
  const lowerWick = Math.max(0, Math.min(bodyBottom - rawLow, maxWick));

  return {
    high: bodyTop + upperWick,
    low: Math.max(tickSize * 10, bodyBottom - lowerWick),
  };
}

export function clampTickDelta(delta: number, maxTickDelta: number): number {
  if (!Number.isFinite(delta) || !Number.isFinite(maxTickDelta) || maxTickDelta <= 0) {
    return 0;
  }
  return Math.max(-maxTickDelta, Math.min(maxTickDelta, delta));
}

export interface OtcExposureSummary {
  symbol: AssetSymbol;
  upVolume: number;
  downVolume: number;
  upCount: number;
  downCount: number;
  effectiveBias: 'UP' | 'DOWN' | 'NEUTRAL';
  reason: string;
  targetBoundaryPrice: number | null;
  soonestExpiryMs: number | null;
}

export function roundToDecimals(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function summarizeOtcExposure(
  symbol: AssetSymbol,
  allActiveTrades: readonly ActiveTrade[],
  control: OtcMarketControl,
  nowMs: number = Date.now()
): OtcExposureSummary {
  const trades = allActiveTrades.filter((t) => t.symbol === symbol);
  const decimals = ASSET_MAP[symbol].decimals;
  const tickSize = Math.pow(10, -decimals);
  const clearance = tickSize * (6 + Math.max(1, control.biasStrength) * 2);

  let upVolume = 0;
  let downVolume = 0;
  let upCount = 0;
  let downCount = 0;
  let maxEntry = Number.NEGATIVE_INFINITY;
  let minEntry = Number.POSITIVE_INFINITY;
  let soonestExpiryMs: number | null = null;

  for (const t of trades) {
    if (t.direction === 'UP') {
      upVolume += t.amount;
      upCount += 1;
    } else {
      downVolume += t.amount;
      downCount += 1;
    }
    if (t.entryPrice > maxEntry) maxEntry = t.entryPrice;
    if (t.entryPrice < minEntry) minEntry = t.entryPrice;
    if (soonestExpiryMs === null || t.expiresAt < soonestExpiryMs) {
      soonestExpiryMs = t.expiresAt;
    }
  }

  upVolume = Math.round(upVolume * 100) / 100;
  downVolume = Math.round(downVolume * 100) / 100;

  let effectiveBias: 'UP' | 'DOWN' | 'NEUTRAL' = 'NEUTRAL';
  let reason = 'Natural OTC price feed';

  if (control.controlMode === 'FORCE_UP') {
    effectiveBias = 'UP';
    reason = 'Manual Force: Steering UP ↑';
  } else if (control.controlMode === 'FORCE_DOWN') {
    effectiveBias = 'DOWN';
    reason = 'Manual Force: Steering DOWN ↓';
  } else if (control.controlMode === 'NEUTRAL') {
    effectiveBias = 'NEUTRAL';
    reason = 'Simple Mode · Smooth natural market flow';
  } else {
    // AUTO_MINOR_SIDE (Up/Down Move)
    if (upVolume === 0 && downVolume === 0) {
      effectiveBias = 'NEUTRAL';
      reason = 'Up/Down Move · Waiting for Live trades';
    } else if (upVolume < downVolume) {
      effectiveBias = 'UP';
      reason = `Up/Down Move: Minor UP ($${upVolume.toFixed(0)} vs $${downVolume.toFixed(0)})`;
    } else if (downVolume < upVolume) {
      effectiveBias = 'DOWN';
      reason = `Up/Down Move: Minor DOWN ($${downVolume.toFixed(0)} vs $${upVolume.toFixed(0)})`;
    } else {
      effectiveBias = 'NEUTRAL';
      reason = `Up/Down Move: Balanced ($${upVolume.toFixed(0)} vs $${downVolume.toFixed(0)})`;
    }
  }

  let targetBoundaryPrice: number | null = null;
  if (trades.length > 0 && effectiveBias !== 'NEUTRAL') {
    if (effectiveBias === 'UP') {
      targetBoundaryPrice = roundToDecimals(maxEntry + clearance, decimals);
    } else {
      targetBoundaryPrice = roundToDecimals(Math.max(tickSize * 10, minEntry - clearance), decimals);
    }
  }

  void nowMs;

  return {
    symbol,
    upVolume,
    downVolume,
    upCount,
    downCount,
    effectiveBias,
    reason,
    targetBoundaryPrice,
    soonestExpiryMs,
  };
}

export function computeRegimeStep(params: {
  phase: MarketRegimePhase;
  currentPrice: number;
  anchorPrice: number;
  baseVol: number;
  tickSize: number;
  stepIndex: number;
  noiseSample: number;
}): number {
  const { phase, currentPrice, anchorPrice, baseVol, tickSize, stepIndex, noiseSample } = params;
  const clampedNoise = Math.max(-1, Math.min(1, noiseSample));
  const softAnchorPull = ((anchorPrice - currentPrice) / Math.max(anchorPrice, tickSize)) * baseVol * 0.16;

  // Multi-harmonic waves create regular 2-4 bar impulse legs punctuated by 1-2 bar counter-swings
  const counterSwing = Math.cos(stepIndex * 0.88);
  const microChop = Math.sin(stepIndex * 1.72);
  const offset = currentPrice - anchorPrice;
  const trendChannel = Math.max(tickSize * 28, baseVol * 16);

  switch (phase) {
    case 'UPTREND': {
      // Zig-zag ascending swing: impulses up + crisp red pullback candles every few bars
      const overextendedPull = offset > trendChannel ? -baseVol * 0.45 : 0;
      const isPullback = counterSwing < -0.38 || (stepIndex % 5 === 3 && counterSwing < 0.35);
      const baseImpulse = isPullback ? -baseVol * 0.46 : baseVol * 0.72;
      return baseImpulse + microChop * baseVol * 0.22 + clampedNoise * baseVol * 0.48 + overextendedPull;
    }
    case 'DOWNTREND': {
      // Zig-zag descending swing: impulses down + crisp green relief bounces every few bars
      const oversoldBounce = offset < -trendChannel ? baseVol * 0.45 : 0;
      const isBounce = counterSwing > 0.38 || (stepIndex % 5 === 3 && counterSwing > -0.35);
      const baseImpulse = isBounce ? baseVol * 0.46 : -baseVol * 0.72;
      return baseImpulse + microChop * baseVol * 0.22 + clampedNoise * baseVol * 0.48 + oversoldBounce;
    }
    case 'RANGING': {
      // Dynamic W / M channel swings between resistance & support with counter-bars inside each leg
      const maxBand = Math.max(tickSize * 18, baseVol * 10);
      const bouncePush =
        offset > maxBand
          ? -baseVol * 0.95
          : offset < -maxBand
            ? baseVol * 0.95
            : Math.sin(stepIndex * 0.28) * baseVol * 0.72 + counterSwing * baseVol * 0.34;
      return bouncePush + microChop * baseVol * 0.22 + clampedNoise * baseVol * 0.65 + softAnchorPull;
    }
    case 'SIDEWAYS':
    default: {
      // Balanced horizontal chop with alternating green/red candles around equilibrium
      const tightPull = ((anchorPrice - currentPrice) / Math.max(anchorPrice, tickSize)) * baseVol * 1.25;
      return tightPull + counterSwing * baseVol * 0.42 + microChop * baseVol * 0.26 + clampedNoise * baseVol * 0.45;
    }
  }
}

export function computeNextOtcPrice(params: {
  symbol: AssetSymbol;
  currentPrice: number;
  anchorPrice: number;
  control: OtcMarketControl;
  exposure: OtcExposureSummary;
  nowMs: number;
  noiseSample: number; // in [-1, 1]
  stepIndex?: number;
  activePhase?: MarketRegimePhase;
}): number {
  const {
    symbol,
    currentPrice,
    anchorPrice,
    control,
    exposure,
    nowMs,
    noiseSample,
    stepIndex = Math.floor(nowMs / 500),
    activePhase,
  } = params;
  const decimals = ASSET_MAP[symbol].decimals;
  const tickSize = Math.pow(10, -decimals);
  const strength = Math.max(1, Math.min(5, Math.round(control.biasStrength || 4)));

  // Smooth realistic volatility proportional to symbol price (prevents erratic intrabar spikes & giant wicks)
  const baseVol = Math.max(tickSize * 2, currentPrice * 0.000034);
  const clampedNoise = Math.max(-1, Math.min(1, noiseSample));
  const phase = activePhase ?? resolveActiveRegimePhase(control.marketPattern, stepIndex);

  let step = 0;

  if (exposure.effectiveBias === 'NEUTRAL') {
    step = computeRegimeStep({
      phase,
      currentPrice,
      anchorPrice,
      baseVol,
      tickSize,
      stepIndex,
      noiseSample: clampedNoise,
    });
  } else {
    const dirSign = exposure.effectiveBias === 'UP' ? 1 : -1;
    const target = exposure.targetBoundaryPrice;
    let drift = 0;

    if (target !== null) {
      const distanceNeeded = (target - currentPrice) * dirSign;
      const msLeft =
        exposure.soonestExpiryMs !== null ? Math.max(500, exposure.soonestExpiryMs - nowMs) : 15000;
      const urgency = msLeft <= 6000 ? 1.85 : msLeft <= 12000 ? 1.35 : 1.0;

      if (distanceNeeded > 0) {
        const stepTowardTarget = Math.min(
          baseVol * (1.35 + strength * 0.4) * urgency,
          Math.max(tickSize * 2, distanceNeeded * (msLeft <= 5000 ? 0.42 : 0.22))
        );
        drift = dirSign * stepTowardTarget;
      } else {
        drift = dirSign * baseVol * (0.25 + strength * 0.06);
      }
    } else {
      drift = dirSign * baseVol * (0.5 + strength * 0.24);
    }

    const organicOscillation = clampedNoise * baseVol * 0.42;
    step = drift + organicOscillation;
  }

  const rawNext = Math.max(tickSize * 10, currentPrice + step);
  return roundToDecimals(rawNext, decimals);
}

export interface SmoothSymbolState {
  virtualPrice: number;
  velocity: number;
  movingBaseline: number;
  tickCount: number;
}

export function getQuotexTickBounds(decimals: number, currentPrice: number): {
  minStep: number;
  maxNeutralDelta: number;
  normalCandleBody: number;
} {
  const tickSize = Math.pow(10, -decimals);
  if (decimals === 3) {
    // JPY pairs (e.g. 174.xxx, 159.xxx, 111.xxx): smooth slow motion with compact/medium bars
    return {
      minStep: 0.001,
      maxNeutralDelta: 0.003,
      normalCandleBody: Math.max(0.018, currentPrice * 0.00013),
    };
  }
  if (decimals === 5) {
    // 5-decimal pairs (e.g. EUR/USD 1.09xxx, GBP/USD 1.30xxx): ultra-smooth 1-2 pip micro motion
    return {
      minStep: 0.00001,
      maxNeutralDelta: 0.00002,
      normalCandleBody: Math.max(0.00010, currentPrice * 0.00009),
    };
  }
  // 4-decimal pairs (e.g. USD/BRL, USD/MXN)
  return {
    minStep: tickSize * 1,
    maxNeutralDelta: tickSize * 2,
    normalCandleBody: Math.max(tickSize * 10, currentPrice * 0.00011),
  };
}

/**
 * SmoothOTCEngine generates slow, continuous OTC ticks using sub-pip floating-point
 * accumulation (virtualPrice), gentle wave harmonics, moving-baseline mean reversion,
 * small/medium candle body governance, and strict delta clamping.
 */
export class SmoothOTCEngine {
  private readonly states = new Map<AssetSymbol, SmoothSymbolState>();

  public exportStates(): Partial<Record<AssetSymbol, SmoothSymbolState>> {
    const out: Partial<Record<AssetSymbol, SmoothSymbolState>> = {};
    for (const [sym, st] of this.states.entries()) {
      out[sym] = { ...st };
    }
    return out;
  }

  public importStates(saved: Partial<Record<AssetSymbol, SmoothSymbolState>> | undefined): void {
    if (!saved || typeof saved !== 'object') return;
    for (const [symKey, st] of Object.entries(saved)) {
      if (
        st &&
        typeof st.virtualPrice === 'number' &&
        Number.isFinite(st.virtualPrice) &&
        typeof st.velocity === 'number' &&
        Number.isFinite(st.velocity) &&
        typeof st.movingBaseline === 'number' &&
        Number.isFinite(st.movingBaseline) &&
        typeof st.tickCount === 'number' &&
        Number.isFinite(st.tickCount)
      ) {
        this.states.set(symKey as AssetSymbol, {
          virtualPrice: st.virtualPrice,
          velocity: st.velocity,
          movingBaseline: st.movingBaseline,
          tickCount: Math.max(0, Math.floor(st.tickCount)),
        });
      }
    }
  }

  private gaussianSample(rng: () => number): number {
    const u1 = Math.max(1e-7, Math.min(0.999999, rng()));
    const u2 = rng();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return Math.max(-1.6, Math.min(1.6, z));
  }

  public nextTick(params: {
    symbol: AssetSymbol;
    currentPrice: number;
    anchorPrice: number;
    candleOpen?: number;
    control: OtcMarketControl;
    exposure: OtcExposureSummary;
    nowMs: number;
    seed?: number;
    rng?: () => number;
  }): number {
    const {
      symbol,
      currentPrice,
      anchorPrice,
      candleOpen,
      control,
      exposure,
      nowMs,
      seed = 1,
      rng = Math.random,
    } = params;

    const decimals = ASSET_MAP[symbol].decimals;
    const tickSize = Math.pow(10, -decimals);
    const { minStep, maxNeutralDelta, normalCandleBody } = getQuotexTickBounds(
      decimals,
      currentPrice
    );
    const smoothCfg = getSmoothnessParams(control.smoothnessMode);
    const candleIndex = Math.floor(nowMs / 60_000) + Math.floor(seed);
    const candleBudgetMult = computeCandleBudgetMultiplier(
      candleIndex,
      seed,
      control.candleSizeMode
    );
    const activeCandleTargetBody = Math.max(tickSize * 4, normalCandleBody * candleBudgetMult);

    const existing = this.states.get(symbol);
    const needsResync =
      !existing || Math.abs(existing.virtualPrice - currentPrice) > tickSize * 4;
    const state: SmoothSymbolState = existing
      ? {
          ...existing,
          virtualPrice: needsResync ? currentPrice : existing.virtualPrice,
        }
      : {
          virtualPrice: currentPrice,
          velocity: 0,
          movingBaseline: currentPrice,
          tickCount: 0,
        };
    state.tickCount += 1;

    // Slowly drifting moving baseline for calm Quotex-style mean reversion
    state.movingBaseline =
      state.movingBaseline * 0.996 + state.virtualPrice * 0.0025 + anchorPrice * 0.0015;

    const gauss = this.gaussianSample(rng);
    // Ultra-calm low-frequency waves so price glides steadily with relaxing breathing motion
    const wave =
      Math.sin((state.tickCount + seed * 3) * 0.048) * 0.58 +
      Math.cos((state.tickCount + seed * 5) * 0.11) * 0.24;
    const blendedNoise = Math.max(-1, Math.min(1, gauss * 0.05 + wave * 0.72));

    const macroBucket = Math.floor(nowMs / 45_000);
    const activePhase = resolveActiveRegimePhase(control.marketPattern, macroBucket, seed);

    let targetStep: number;
    let maxTickDelta: number;

    const computeNaturalStep = () => {
      const regimeStep = computeRegimeStep({
        phase: activePhase,
        currentPrice: state.virtualPrice,
        anchorPrice: state.movingBaseline,
        baseVol: maxNeutralDelta * 0.28 * smoothCfg.speedScale,
        tickSize,
        stepIndex: candleIndex * 4 + (Math.floor(state.tickCount / 4) % 4),
        noiseSample: blendedNoise,
      });
      const baselinePull =
        ((state.movingBaseline - state.virtualPrice) / Math.max(state.movingBaseline, tickSize)) *
        maxNeutralDelta *
        4.2 *
        smoothCfg.speedScale;
      const anchorPull =
        ((anchorPrice - state.virtualPrice) / Math.max(anchorPrice, tickSize)) *
        maxNeutralDelta *
        2.0 *
        smoothCfg.speedScale;
      const microOsc =
        Math.sin(state.tickCount * 0.12 + seed) * maxNeutralDelta * 0.18 * smoothCfg.speedScale;
      let step = regimeStep * 0.62 + microOsc + baselinePull * 0.16 + anchorPull * 0.06;

      // Active 1m candle range governor shapes compact/medium bodies without oversized expansion
      if (typeof candleOpen === 'number' && Number.isFinite(candleOpen)) {
        const bodyExcursion = state.virtualPrice - candleOpen;
        if (Math.abs(bodyExcursion) > activeCandleTargetBody * 0.68) {
          step -= Math.sign(bodyExcursion) * maxNeutralDelta * 0.42 * smoothCfg.speedScale;
        }
      }

      // Gentle sub-pip forward flow without jerky hops
      if (Math.abs(step) < tickSize * 0.08) {
        const dir = wave >= 0 ? 1 : -1;
        step = dir * tickSize * 0.12 * (0.5 + smoothCfg.speedScale * 0.8);
      }

      if (control.srtrMode) {
        const srtrNow = inspectSrtrStructureAtMs(symbol, nowMs);
        const srtrPrev = inspectSrtrStructureAtMs(symbol, nowMs - 500);
        const srtrImpulse = srtrNow.offset - srtrPrev.offset;
        step = srtrImpulse * (0.85 + smoothCfg.speedScale * 0.35) + step * 0.32;
      }
      return step;
    };

    if (exposure.effectiveBias === 'NEUTRAL') {
      targetStep = computeNaturalStep();
      maxTickDelta = Math.max(
        minStep * 0.85,
        maxNeutralDelta * Math.max(0.28, Math.min(0.85, smoothCfg.speedScale * 1.4))
      );
    } else {
      const dirSign = exposure.effectiveBias === 'UP' ? 1 : -1;
      const strength = Math.max(1, Math.min(5, Math.round(control.biasStrength || 4)));
      const target = exposure.targetBoundaryPrice;
      const distanceNeeded = target !== null ? (target - state.virtualPrice) * dirSign : 0;

      if (target !== null && distanceNeeded <= 0) {
        const organic = computeNaturalStep() * 0.68;
        const marginBuffer = Math.abs(distanceNeeded);
        targetStep =
          marginBuffer < tickSize * 3
            ? organic + dirSign * minStep * 0.24 * smoothCfg.speedScale
            : organic;
        maxTickDelta = Math.max(
          minStep * 0.9,
          maxNeutralDelta * Math.max(0.35, smoothCfg.speedScale * 1.5)
        );
      } else {
        const steeredPrice = computeNextOtcPrice({
          symbol,
          currentPrice: state.virtualPrice,
          anchorPrice,
          control,
          exposure,
          nowMs,
          stepIndex: candleIndex * 4 + (Math.floor(state.tickCount / 4) % 4),
          activePhase,
          noiseSample: blendedNoise * 0.2,
        });
        const steerScale = Math.max(0.55, smoothCfg.speedScale);
        targetStep = (steeredPrice - state.virtualPrice) * 0.36 * steerScale;
        maxTickDelta = maxNeutralDelta * (1.05 + strength * 0.1);
        if (Math.abs(targetStep) < minStep * 0.45) {
          targetStep = dirSign * minStep * 0.45;
        }
      }
    }

    // Velvety momentum EMA smooths directional turns cleanly
    const effectiveEmaKeep =
      exposure.effectiveBias === 'NEUTRAL' ? smoothCfg.emaKeep : Math.min(smoothCfg.emaKeep, 0.88);
    const effectiveEmaBlend = 1 - effectiveEmaKeep;
    let smoothedVelocity = clampTickDelta(
      state.velocity * effectiveEmaKeep + targetStep * effectiveEmaBlend,
      maxTickDelta
    );

    if (
      exposure.effectiveBias === 'NEUTRAL' &&
      typeof candleOpen === 'number' &&
      Number.isFinite(candleOpen)
    ) {
      const hardCap = Math.max(activeCandleTargetBody * 0.96, tickSize * 4);
      const projectedExcursion = state.virtualPrice + smoothedVelocity - candleOpen;
      if (Math.abs(projectedExcursion) > hardCap) {
        smoothedVelocity = -Math.sign(projectedExcursion) * tickSize * 0.28 * smoothCfg.speedScale;
      }
    }

    const nextVirtual = Math.max(tickSize * 10, state.virtualPrice + smoothedVelocity);
    state.velocity = smoothedVelocity;
    state.virtualPrice = nextVirtual;
    this.states.set(symbol, state);

    return roundToDecimals(nextVirtual, decimals);
  }
}

export function resolveOtcSettlementPrice(params: {
  symbol: AssetSymbol;
  livePrice: number;
  expiringTrades: readonly ActiveTrade[];
  allActiveTrades: readonly ActiveTrade[];
  control: OtcMarketControl;
}): number {
  const { symbol, livePrice, expiringTrades, allActiveTrades, control } = params;
  if (!control.enabled || control.controlMode === 'NEUTRAL') {
    return livePrice;
  }

  const combined = allActiveTrades.some((t) => t.symbol === symbol)
    ? allActiveTrades
    : expiringTrades;
  const exposure = summarizeOtcExposure(symbol, combined, control);
  if (exposure.effectiveBias === 'NEUTRAL' || exposure.targetBoundaryPrice === null) {
    return livePrice;
  }

  if (exposure.effectiveBias === 'UP') {
    return livePrice > exposure.targetBoundaryPrice ? livePrice : exposure.targetBoundaryPrice;
  }
  return livePrice < exposure.targetBoundaryPrice ? livePrice : exposure.targetBoundaryPrice;
}

export function resolveLedgerSettlementPrice(params: {
  accountMode: AccountMode;
  symbol: AssetSymbol;
  livePrice: number;
  expiringTrades: readonly ActiveTrade[];
  allLiveActiveTrades: readonly ActiveTrade[];
  control: OtcMarketControl;
}): number {
  if (params.accountMode !== 'LIVE') {
    return params.livePrice;
  }
  return resolveOtcSettlementPrice({
    symbol: params.symbol,
    livePrice: params.livePrice,
    expiringTrades: params.expiringTrades,
    allActiveTrades: params.allLiveActiveTrades,
    control: params.control,
  });
}

// ============================================================================
// UTC-Epoch Hierarchical Dyadic Hash Bridge Deterministic OTC Engine
// Guarantees identical historical & live OTC candles across reloads and
// serverless cold starts unless an Admin updates OTC controls.
// ============================================================================

export interface DeterministicCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

const SEC_15S = 15;
const SEC_15M = 900;
const SEC_6H = 21_600;
const STEPS_15M_PER_6H = 24;
const STEPS_15S_PER_15M = 60;
const SUBTICKS_PER_15S = 15;

function splitMix32(x: number): number {
  let z = (x + 0x9e3779b9) | 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
  z = z ^ (z >>> 16);
  return (z >>> 0) / 4294967296;
}

function hashUnit(seedA: number, seedB: number, seedC: number): number {
  let h = (seedA * 374761393 + seedB * 668265263 + seedC * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return splitMix32(h ^ (h >>> 16));
}

function getDeterministicSymbolSeed(symbol: AssetSymbol): number {
  let acc = 2166136261;
  for (let i = 0; i < symbol.length; i += 1) {
    acc ^= symbol.charCodeAt(i);
    acc = Math.imul(acc, 16777619);
  }
  return acc | 0;
}

function getBase6hNodePrice(symbol: AssetSymbol, node6hIdx: number): number {
  const asset = ASSET_MAP[symbol];
  const symSeed = getDeterministicSymbolSeed(symbol);
  const hPrev = hashUnit(symSeed, 101, node6hIdx - 1) * 2 - 1;
  const hCurr = hashUnit(symSeed, 101, node6hIdx) * 2 - 1;
  const hNext = hashUnit(symSeed, 101, node6hIdx + 1) * 2 - 1;
  const slowWave = hashUnit(symSeed, 202, Math.floor(node6hIdx / 4)) * 2 - 1;
  const smoothed = 0.22 * hPrev + 0.44 * hCurr + 0.22 * hNext + 0.12 * slowWave;
  return asset.basePrice * (1 + smoothed * 0.0042);
}

const cache15mBlock = new Map<string, Float64Array>();
const cache15sBlock = new Map<string, Float64Array>();

function setBoundedCache(map: Map<string, Float64Array>, key: string, value: Float64Array, limit: number): void {
  if (map.size >= limit) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) {
      map.delete(firstKey);
    }
  }
  map.set(key, value);
}

function get15mNodesFor6hBlock(symbol: AssetSymbol, block6hIdx: number): Float64Array {
  const cacheKey = `${symbol}:6h:${block6hIdx}`;
  const cached = cache15mBlock.get(cacheKey);
  if (cached) return cached;

  const asset = ASSET_MAP[symbol];
  const symSeed = getDeterministicSymbolSeed(symbol);
  const startPrice = getBase6hNodePrice(symbol, block6hIdx);
  const endPrice = getBase6hNodePrice(symbol, block6hIdx + 1);
  const stepAmp = asset.basePrice * 0.00055;

  const cum = new Float64Array(STEPS_15M_PER_6H + 1);
  cum[0] = 0;
  for (let i = 1; i <= STEPS_15M_PER_6H; i += 1) {
    const n1 = hashUnit(symSeed, 303, block6hIdx * 31 + i) * 2 - 1;
    const n2 = hashUnit(symSeed, 404, block6hIdx * 31 + i * 7) * 2 - 1;
    const harmonic = Math.sin((block6hIdx * STEPS_15M_PER_6H + i) * 0.65) * 0.35;
    cum[i] = cum[i - 1] + (n1 * 0.55 + n2 * 0.25 + harmonic * 0.2) * stepAmp;
  }

  const totalBridgeErr = cum[STEPS_15M_PER_6H];
  const nodes = new Float64Array(STEPS_15M_PER_6H + 1);
  for (let i = 0; i <= STEPS_15M_PER_6H; i += 1) {
    const frac = i / STEPS_15M_PER_6H;
    const linear = startPrice + (endPrice - startPrice) * frac;
    nodes[i] = linear + (cum[i] - frac * totalBridgeErr);
  }

  setBoundedCache(cache15mBlock, cacheKey, nodes, 256);
  return nodes;
}

function getBase15mNodePrice(symbol: AssetSymbol, node15mIdx: number): number {
  const block6hIdx = Math.floor(node15mIdx / STEPS_15M_PER_6H);
  const localIdx = node15mIdx - block6hIdx * STEPS_15M_PER_6H;
  const nodes = get15mNodesFor6hBlock(symbol, block6hIdx);
  return nodes[localIdx];
}

function get15sBlockBridgeOffsets(symbol: AssetSymbol, block15mIdx: number): Float64Array {
  const cacheKey = `${symbol}:15m:${block15mIdx}`;
  const cached = cache15sBlock.get(cacheKey);
  if (cached) return cached;

  const asset = ASSET_MAP[symbol];
  const symSeed = getDeterministicSymbolSeed(symbol);
  const startPrice = getBase15mNodePrice(symbol, block15mIdx);
  const endPrice = getBase15mNodePrice(symbol, block15mIdx + 1);
  const tickSize = Math.pow(10, -asset.decimals);
  const barAmp = Math.max(tickSize * 3.5, asset.basePrice * 0.000072);

  // Build realistic alternating impulse/pullback 15s deltas within each 15m bridge
  const cum = new Float64Array(STEPS_15S_PER_15M + 1);
  cum[0] = 0;
  let sameSignRun = 0;
  let prevSign = 1;

  for (let j = 1; j <= STEPS_15S_PER_15M; j += 1) {
    const globalIdx = block15mIdx * STEPS_15S_PER_15M + j;
    const h1 = hashUnit(symSeed, 505, globalIdx) * 2 - 1;
    const h2 = hashUnit(symSeed, 606, globalIdx * 3 + 17) * 2 - 1;
    const hMag = hashUnit(symSeed, 707, globalIdx * 5 + 31);
    const regimeWave = Math.sin(globalIdx * 0.42) * 0.45 + Math.cos(globalIdx * 1.15) * 0.28;
    let delta = (h1 * 0.48 + h2 * 0.24 + regimeWave * 0.28) * barAmp * (0.55 + hMag * 0.85);

    const sign = delta >= 0 ? 1 : -1;
    if (sign === prevSign) {
      sameSignRun += 1;
    } else {
      sameSignRun = 1;
    }
    // Natural counter-bar pullbacks every 3-4 bars
    if (sameSignRun >= 4 || (sameSignRun === 3 && Math.abs(h2) > 0.32)) {
      delta = -prevSign * barAmp * (0.42 + hMag * 0.55);
      sameSignRun = 1;
      prevSign = -prevSign;
    } else {
      prevSign = sign;
    }
    cum[j] = cum[j - 1] + delta;
  }

  const totalErr = cum[STEPS_15S_PER_15M];
  // Store [0..60] as pairs or values? Store full price array of 61 elements!
  const prices = new Float64Array(STEPS_15S_PER_15M + 1);
  for (let j = 0; j <= STEPS_15S_PER_15M; j += 1) {
    const frac = j / STEPS_15S_PER_15M;
    const linear = startPrice + (endPrice - startPrice) * frac;
    prices[j] = linear + (cum[j] - frac * totalErr);
  }

  setBoundedCache(cache15sBlock, cacheKey, prices, 1024);
  return prices;
}

function getEffectiveSizeScale(
  mode: OtcCandleSizeMode | undefined,
  barStartMs: number,
  controlUpdatedAt: number
): number {
  if (!mode || mode === 'MEDIUM' || (controlUpdatedAt > 0 && barStartMs < controlUpdatedAt)) {
    return 1.0;
  }
  return mode === 'SMALL' ? 0.58 : 1.42;
}

function computeForwardControlDelta(
  symbol: AssetSymbol,
  evalMs: number,
  control: OtcMarketControl
): number {
  const t0 =
    typeof control.controlUpdatedAt === 'number' && Number.isFinite(control.controlUpdatedAt) && control.controlUpdatedAt > 0
      ? control.controlUpdatedAt
      : 0;
  const carry =
    typeof control.carryOffset === 'number' && Number.isFinite(control.carryOffset)
      ? control.carryOffset
      : 0;

  if (
    t0 === 0 &&
    carry === 0 &&
    control.controlMode === 'NEUTRAL' &&
    control.marketPattern === 'AUTO_MIXED'
  ) {
    return 0;
  }

  if (t0 > 0 && evalMs < t0) {
    if (carry === 0) return 0;
    const bridgeWindowMs = 180_000;
    const weight = Math.max(0, Math.min(1, 1 - (t0 - evalMs) / bridgeWindowMs));
    return carry * weight;
  }

  const dtSec = t0 > 0 ? Math.max(0, (evalMs - t0) / 1000) : Math.max(0, (evalMs % SEC_6H) / 1000);
  let offset = carry;
  if (dtSec <= 0) return offset;

  const asset = ASSET_MAP[symbol];
  const tickSize = Math.pow(10, -asset.decimals);
  const unitVol = Math.max(tickSize * 2, asset.basePrice * 0.000045);
  const strength = Math.max(1, Math.min(5, Math.round(control.biasStrength || 4)));

  const rampIn = Math.min(1, dtSec / 18);

  if (control.marketPattern === 'UPTREND') {
    const channelBars = Math.min(dtSec / 15, 72);
    offset += unitVol * (0.48 * channelBars + 1.8 * Math.sin(dtSec * 0.08) * rampIn);
  } else if (control.marketPattern === 'DOWNTREND') {
    const channelBars = Math.min(dtSec / 15, 72);
    offset -= unitVol * (0.48 * channelBars + 1.8 * Math.sin(dtSec * 0.08) * rampIn);
  } else if (control.marketPattern === 'RANGING') {
    offset += unitVol * 4.5 * Math.sin(dtSec * 0.055) * rampIn;
  } else if (control.marketPattern === 'SIDEWAYS') {
    offset -= unitVol * 1.4 * Math.sin(dtSec * 0.09) * rampIn;
  }

  if (control.controlMode === 'FORCE_UP') {
    const biasBars = Math.min(dtSec / 12, 160);
    offset += unitVol * (0.55 + strength * 0.25) * biasBars * rampIn + unitVol * 0.45 * Math.sin(dtSec * 0.14) * rampIn;
  } else if (control.controlMode === 'FORCE_DOWN') {
    const biasBars = Math.min(dtSec / 12, 160);
    offset -= unitVol * (0.55 + strength * 0.25) * biasBars * rampIn + unitVol * 0.45 * Math.sin(dtSec * 0.14) * rampIn;
  }

  return offset;
}

const SRTR_CYCLE_SEC = 1080; // 18-minute S/R & Trendline structure cycle
const SRTR_BREAK_U = 0.72;

export type SrtrStructureKind = 'HORIZ_SR' | 'ASC_TR' | 'DESC_TR';

export interface SrtrCycleSnapshot {
  cycleIndex: number;
  kind: SrtrStructureKind;
  touchCount: 3 | 4;
  breakoutDir: 1 | -1;
  cycleProgress: number;
  inBreakoutPhase: boolean;
  offset: number;
  supportLevel: number;
  resistanceLevel: number;
}

function getSrtrCycleBoundaryOffset(symbol: AssetSymbol, cycleIdx: number): number {
  const asset = ASSET_MAP[symbol];
  const symSeed = getDeterministicSymbolSeed(symbol);
  const tickSize = Math.pow(10, -asset.decimals);
  const unitVol = Math.max(tickSize * 2, asset.basePrice * 0.000045);
  return (hashUnit(symSeed, 1109, cycleIdx) * 2 - 1) * unitVol * 5.5;
}

function cosineEase(a: number, b: number, t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const mu = (1 - Math.cos(clamped * Math.PI)) * 0.5;
  return a + (b - a) * mu;
}

export function inspectSrtrStructureAtMs(
  symbol: AssetSymbol,
  evalMs: number
): SrtrCycleSnapshot {
  const asset = ASSET_MAP[symbol];
  const symSeed = getDeterministicSymbolSeed(symbol);
  const tickSize = Math.pow(10, -asset.decimals);
  const unitVol = Math.max(tickSize * 2, asset.basePrice * 0.000045);

  const evalSec = evalMs / 1000;
  const cycleIndex = Math.floor(evalSec / SRTR_CYCLE_SEC);
  const u = Math.max(0, Math.min(0.999999, (evalSec - cycleIndex * SRTR_CYCLE_SEC) / SRTR_CYCLE_SEC));

  const amp = unitVol * (5.2 + hashUnit(symSeed, 1104, cycleIndex) * 2.4);
  const kindHash = hashUnit(symSeed, 1101, cycleIndex);
  const kind: SrtrStructureKind =
    kindHash < 0.36 ? 'HORIZ_SR' : kindHash < 0.68 ? 'ASC_TR' : 'DESC_TR';
  const touchCount: 3 | 4 = hashUnit(symSeed, 1102, cycleIndex) < 0.5 ? 3 : 4;

  const startOff = getSrtrCycleBoundaryOffset(symbol, cycleIndex);
  const endOff = getSrtrCycleBoundaryOffset(symbol, cycleIndex + 1);
  const boundaryDelta = endOff - startOff;
  const breakoutDir: 1 | -1 =
    Math.abs(boundaryDelta) > unitVol * 0.75
      ? boundaryDelta >= 0
        ? 1
        : -1
      : hashUnit(symSeed, 1103, cycleIndex) < 0.5
        ? 1
        : -1;

  const evalBounds = (uNorm: number): { sup: number; res: number } => {
    if (kind === 'ASC_TR') {
      return {
        sup: startOff - amp * (0.95 - 0.85 * uNorm),
        res: startOff + amp * (0.95 + 0.15 * uNorm),
      };
    }
    if (kind === 'DESC_TR') {
      return {
        sup: startOff - amp * (0.95 + 0.15 * uNorm),
        res: startOff + amp * (0.95 - 0.85 * uNorm),
      };
    }
    return {
      sup: startOff - amp,
      res: startOff + amp,
    };
  };

  if (u < SRTR_BREAK_U) {
    const uNorm = u / SRTR_BREAK_U;
    const { sup, res } = evalBounds(uNorm);
    const phase = uNorm * touchCount * 2 * Math.PI;
    const wave = breakoutDir * (0.88 * Math.sin(phase) - 0.12 * Math.sin(3 * phase));
    const normY = 0.5 + 0.5 * wave;
    const offset = sup + (res - sup) * normY;
    return {
      cycleIndex,
      kind,
      touchCount,
      breakoutDir,
      cycleProgress: u,
      inBreakoutPhase: false,
      offset,
      supportLevel: sup,
      resistanceLevel: res,
    };
  }

  const endBounds = evalBounds(1);
  const midEnd = 0.5 * (endBounds.sup + endBounds.res);
  const breakLevel = breakoutDir > 0 ? endBounds.res : endBounds.sup;
  const extLevel = breakLevel + breakoutDir * amp * 1.1;
  const retestLevel = breakLevel + breakoutDir * amp * 0.16;

  const v = (u - SRTR_BREAK_U) / (1 - SRTR_BREAK_U);
  let offset: number;
  if (v < 0.38) {
    offset = cosineEase(midEnd, extLevel, v / 0.38);
  } else if (v < 0.72) {
    offset = cosineEase(extLevel, retestLevel, (v - 0.38) / 0.34);
  } else {
    offset = cosineEase(retestLevel, endOff, (v - 0.72) / 0.28);
  }

  return {
    cycleIndex,
    kind,
    touchCount,
    breakoutDir,
    cycleProgress: u,
    inBreakoutPhase: true,
    offset,
    supportLevel: endBounds.sup,
    resistanceLevel: endBounds.res,
  };
}

function getRawAdjusted15sEndpoint(
  symbol: AssetSymbol,
  bar15sIdx: number,
  control: OtcMarketControl
): number {
  const block15mIdx = Math.floor(bar15sIdx / STEPS_15S_PER_15M);
  const localIdx = bar15sIdx - block15mIdx * STEPS_15S_PER_15M;
  const blockPrices = get15sBlockBridgeOffsets(symbol, block15mIdx);
  const rawPrice = blockPrices[localIdx];

  const t0 =
    typeof control.controlUpdatedAt === 'number' && Number.isFinite(control.controlUpdatedAt) && control.controlUpdatedAt > 0
      ? control.controlUpdatedAt
      : 0;
  const barMs = bar15sIdx * SEC_15S * 1000;
  const sizeScale = getEffectiveSizeScale(control.candleSizeMode, barMs, t0);

  let adjusted = rawPrice;
  if (sizeScale !== 1.0) {
    const start15m = blockPrices[0];
    const end15m = blockPrices[STEPS_15S_PER_15M];
    const frac = localIdx / STEPS_15S_PER_15M;
    const linear15m = start15m + (end15m - start15m) * frac;
    // Scale zero-endpoint 15s bridge fluctuations forward from T0 without disrupting 15m anchor continuity
    adjusted = linear15m + (rawPrice - linear15m) * sizeScale;
  }

  adjusted += computeForwardControlDelta(symbol, barMs, control);
  return adjusted;
}

function getInterpolatedRawAtMs(
  symbol: AssetSymbol,
  ms: number,
  control: OtcMarketControl
): number {
  const barIdx = Math.floor(ms / (SEC_15S * 1000));
  const startMs = barIdx * SEC_15S * 1000;
  const frac = Math.max(0, Math.min(1, (ms - startMs) / (SEC_15S * 1000)));
  const p0 = getRawAdjusted15sEndpoint(symbol, barIdx, control);
  const p1 = getRawAdjusted15sEndpoint(symbol, barIdx + 1, control);
  return p0 + (p1 - p0) * frac;
}

function getBase15sEndpointWithControl(
  symbol: AssetSymbol,
  bar15sIdx: number,
  control: OtcMarketControl
): number {
  const rawAdjusted = getRawAdjusted15sEndpoint(symbol, bar15sIdx, control);
  if (control.srtrMode !== true) {
    return rawAdjusted;
  }

  const t0 =
    typeof control.controlUpdatedAt === 'number' && Number.isFinite(control.controlUpdatedAt) && control.controlUpdatedAt > 0
      ? control.controlUpdatedAt
      : 0;
  const barMs = bar15sIdx * SEC_15S * 1000;

  if (t0 > 0) {
    if (barMs < t0) {
      return rawAdjusted;
    }
    const anchorAtT0 = getInterpolatedRawAtMs(symbol, t0, control);
    const dtMs = Math.max(0, barMs - t0);
    const ramp = Math.min(1, dtMs / 8000);
    const macroWeight = 1 - 0.72 * ramp;
    const dampedRaw = anchorAtT0 + (rawAdjusted - anchorAtT0) * macroWeight;
    const srtrDelta =
      (inspectSrtrStructureAtMs(symbol, barMs).offset -
        inspectSrtrStructureAtMs(symbol, t0).offset) *
      ramp;
    return dampedRaw + srtrDelta;
  }

  const basePrice = ASSET_MAP[symbol].basePrice;
  const dampedRaw = basePrice + (rawAdjusted - basePrice) * 0.35;
  return dampedRaw + inspectSrtrStructureAtMs(symbol, barMs).offset;
}

function getIntrabarSubPoints15s(
  symbol: AssetSymbol,
  bar15sIdx: number,
  control: OtcMarketControl
): Float64Array {
  const open = getBase15sEndpointWithControl(symbol, bar15sIdx, control);
  const close = getBase15sEndpointWithControl(symbol, bar15sIdx + 1, control);
  const asset = ASSET_MAP[symbol];
  const symSeed = getDeterministicSymbolSeed(symbol);
  const tickSize = Math.pow(10, -asset.decimals);
  const barMs = bar15sIdx * SEC_15S * 1000;
  const t0 =
    typeof control.controlUpdatedAt === 'number' && Number.isFinite(control.controlUpdatedAt) && control.controlUpdatedAt > 0
      ? control.controlUpdatedAt
      : 0;
  const sizeScale = getEffectiveSizeScale(control.candleSizeMode, barMs, t0);
  const wickAmp =
    Math.max(tickSize * 1.5, Math.abs(close - open) * 0.34, asset.basePrice * 0.000024) * sizeScale;

  const smoothScale =
    control.smoothnessMode === 'NORMAL' ? 1.15 : control.smoothnessMode === 'SMOOTH' ? 0.92 : 0.72;

  const pts = new Float64Array(SUBTICKS_PER_15S + 1);
  pts[0] = open;
  pts[SUBTICKS_PER_15S] = close;

  for (let s = 1; s < SUBTICKS_PER_15S; s += 1) {
    const u = s / SUBTICKS_PER_15S;
    const bridgeEnv = Math.sin(Math.PI * u); // strictly 0 at u=0 and u=1
    const hA = hashUnit(symSeed, 808, bar15sIdx * 19 + s) * 2 - 1;
    const hB = Math.sin((s + (bar15sIdx % 7)) * 0.92) * 0.55;
    const osc = (hA * 0.62 + hB * 0.38) * wickAmp * smoothScale * bridgeEnv;
    pts[s] = open + (close - open) * u + osc;
  }

  return pts;
}

export function resolveDeterministicOtcEffectiveMs(
  nowMs: number,
  control: OtcMarketControl
): number {
  if (
    control.enabled === false &&
    typeof control.controlUpdatedAt === 'number' &&
    Number.isFinite(control.controlUpdatedAt) &&
    control.controlUpdatedAt > 0
  ) {
    return Math.min(nowMs, control.controlUpdatedAt);
  }
  return nowMs;
}

export function computeDeterministicOtcPrice(params: {
  symbol: AssetSymbol;
  nowMs?: number;
  control: OtcMarketControl;
  activeTrades?: readonly ActiveTrade[];
}): number {
  const { symbol, nowMs = Date.now(), control, activeTrades = [] } = params;
  const decimals = ASSET_MAP[symbol].decimals;
  const tickSize = Math.pow(10, -decimals);
  const evalMs = resolveDeterministicOtcEffectiveMs(nowMs, control);

  const bar15sIdx = Math.floor(evalMs / (SEC_15S * 1000));
  const barStartMs = bar15sIdx * SEC_15S * 1000;
  const frac = Math.max(0, Math.min(0.9999, (evalMs - barStartMs) / (SEC_15S * 1000)));
  const pts = getIntrabarSubPoints15s(symbol, bar15sIdx, control);

  const pos = frac * SUBTICKS_PER_15S;
  const idx0 = Math.min(SUBTICKS_PER_15S - 1, Math.floor(pos));
  const localFrac = pos - idx0;
  let price = pts[idx0] + (pts[idx0 + 1] - pts[idx0]) * localFrac;

  if (control.enabled !== false && control.controlMode !== 'NEUTRAL' && activeTrades.length > 0) {
    const exposure = summarizeOtcExposure(symbol, activeTrades, control, evalMs);
    if (exposure.effectiveBias !== 'NEUTRAL' && exposure.targetBoundaryPrice !== null) {
      const dirSign = exposure.effectiveBias === 'UP' ? 1 : -1;
      const dist = (exposure.targetBoundaryPrice - price) * dirSign;
      if (dist > 0) {
        const msLeft =
          exposure.soonestExpiryMs !== null ? Math.max(400, exposure.soonestExpiryMs - evalMs) : 15000;
        const progress = 1 - Math.max(0, Math.min(1, msLeft / 20_000));
        const urgency = 0.22 + 0.63 * Math.pow(progress, 1.35);
        price = price + dirSign * dist * urgency;
      }
    }
  }

  return roundToDecimals(Math.max(tickSize * 10, price), decimals);
}

function buildSingle15sCandle(
  symbol: AssetSymbol,
  bar15sIdx: number,
  evalMs: number,
  control: OtcMarketControl,
  activeTrades: readonly ActiveTrade[]
): DeterministicCandle {
  const asset = ASSET_MAP[symbol];
  const decimals = asset.decimals;
  const tickSize = Math.pow(10, -decimals);
  const barStartMs = bar15sIdx * SEC_15S * 1000;
  const barEndMs = barStartMs + SEC_15S * 1000;
  const pts = getIntrabarSubPoints15s(symbol, bar15sIdx, control);

  const open = roundToDecimals(Math.max(tickSize * 10, pts[0]), decimals);
  const isForming = evalMs >= barStartMs && evalMs < barEndMs;

  if (!isForming) {
    const close = roundToDecimals(Math.max(tickSize * 10, pts[SUBTICKS_PER_15S]), decimals);
    let rawHigh = Math.max(open, close);
    let rawLow = Math.min(open, close);
    for (let s = 1; s < SUBTICKS_PER_15S; s += 1) {
      if (pts[s] > rawHigh) rawHigh = pts[s];
      if (pts[s] < rawLow) rawLow = pts[s];
    }
    const { normalCandleBody } = getQuotexTickBounds(decimals, open);
    const clamped = clampCandleWicks({
      open,
      close,
      rawHigh,
      rawLow,
      vol: Math.max(tickSize * 2, normalCandleBody * 0.85),
      tickSize,
    });
    return {
      time: bar15sIdx * SEC_15S,
      open,
      high: Math.max(open, close, roundToDecimals(clamped.high, decimals)),
      low: Math.min(open, close, roundToDecimals(clamped.low, decimals)),
      close,
      volume: Math.round(45 + hashUnit(getDeterministicSymbolSeed(symbol), 909, bar15sIdx) * 130),
    };
  }

  // Currently forming bar: evaluate up to evalMs identically to live 250ms ticks
  const frac = Math.max(0, Math.min(0.9999, (evalMs - barStartMs) / (SEC_15S * 1000)));
  const maxSub = Math.min(SUBTICKS_PER_15S - 1, Math.floor(frac * SUBTICKS_PER_15S));
  const currentLive = computeDeterministicOtcPrice({
    symbol,
    nowMs: evalMs,
    control,
    activeTrades,
  });

  let rawHigh = Math.max(open, currentLive);
  let rawLow = Math.min(open, currentLive);
  for (let s = 1; s <= maxSub; s += 1) {
    if (pts[s] > rawHigh) rawHigh = pts[s];
    if (pts[s] < rawLow) rawLow = pts[s];
  }

  return {
    time: bar15sIdx * SEC_15S,
    open,
    high: Math.max(open, currentLive, roundToDecimals(rawHigh, decimals)),
    low: Math.min(open, currentLive, roundToDecimals(Math.max(tickSize * 10, rawLow), decimals)),
    close: currentLive,
    volume: Math.round(45 + hashUnit(getDeterministicSymbolSeed(symbol), 909, bar15sIdx) * 130),
  };
}

function aggregateDeterministic15sBars(
  bars15s: readonly DeterministicCandle[],
  intervalSeconds: number
): DeterministicCandle[] {
  if (intervalSeconds <= SEC_15S) {
    return bars15s.slice();
  }
  const buckets = new Map<number, DeterministicCandle>();
  for (const b of bars15s) {
    const bucketTime = Math.floor(b.time / intervalSeconds) * intervalSeconds;
    const prev = buckets.get(bucketTime);
    if (!prev) {
      buckets.set(bucketTime, { ...b, time: bucketTime });
    } else {
      prev.high = Math.max(prev.high, b.high);
      prev.low = Math.min(prev.low, b.low);
      prev.close = b.close;
      prev.volume = (prev.volume ?? 0) + (b.volume ?? 0);
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

export function buildDeterministicOtcCandles(params: {
  symbol: AssetSymbol;
  timeframe: '15s' | '1m' | '5m';
  count?: number;
  nowMs?: number;
  control: OtcMarketControl;
  activeTrades?: readonly ActiveTrade[];
}): DeterministicCandle[] {
  const { symbol, timeframe, count = 160, nowMs = Date.now(), control, activeTrades = [] } = params;
  const intervalSeconds = timeframe === '15s' ? 15 : timeframe === '5m' ? 300 : 60;
  const evalMs = resolveDeterministicOtcEffectiveMs(nowMs, control);
  const currentBucketSec = Math.floor(evalMs / 1000 / intervalSeconds) * intervalSeconds;
  const startBucketSec = currentBucketSec - (Math.max(10, count) - 1) * intervalSeconds;

  const first15sIdx = Math.floor(startBucketSec / SEC_15S);
  const last15sIdx = Math.floor(evalMs / (SEC_15S * 1000));

  const bars15s: DeterministicCandle[] = [];
  for (let idx = first15sIdx; idx <= last15sIdx; idx += 1) {
    bars15s.push(buildSingle15sCandle(symbol, idx, evalMs, control, activeTrades));
  }

  return aggregateDeterministic15sBars(bars15s, intervalSeconds).slice(-Math.max(10, count));
}

export function computeDeterministicOtcLiveBar(params: {
  symbol: AssetSymbol;
  timeframe: '15s' | '1m' | '5m';
  nowMs?: number;
  control: OtcMarketControl;
  activeTrades?: readonly ActiveTrade[];
}): DeterministicCandle {
  const { symbol, timeframe, nowMs = Date.now(), control, activeTrades = [] } = params;
  const intervalSeconds = timeframe === '15s' ? 15 : timeframe === '5m' ? 300 : 60;
  const evalMs = resolveDeterministicOtcEffectiveMs(nowMs, control);
  const currentBucketSec = Math.floor(evalMs / 1000 / intervalSeconds) * intervalSeconds;
  const first15sIdx = Math.floor(currentBucketSec / SEC_15S);
  const last15sIdx = Math.floor(evalMs / (SEC_15S * 1000));

  const bars15s: DeterministicCandle[] = [];
  for (let idx = first15sIdx; idx <= last15sIdx; idx += 1) {
    bars15s.push(buildSingle15sCandle(symbol, idx, evalMs, control, activeTrades));
  }

  const aggregated = aggregateDeterministic15sBars(bars15s, intervalSeconds);
  return aggregated[aggregated.length - 1] ?? buildSingle15sCandle(symbol, last15sIdx, evalMs, control, activeTrades);
}

