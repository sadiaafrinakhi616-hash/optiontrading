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
  type Timeframe,
  getTimeframeSeconds,
  isUpDownModeEnabled,
} from './trading.ts';

const LAST_SECOND_STEER_WINDOW_MS = 2_500;
const LAST_SECOND_STEER_FULL_AT_MS = 1_200;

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
      return { speedScale: 0.72, emaKeep: 0.72, emaBlend: 0.28 };
    case 'SMOOTH':
      return { speedScale: 0.48, emaKeep: 0.84, emaBlend: 0.16 };
    case 'ULTRA_SLOW':
    default:
      return { speedScale: 0.28, emaKeep: 0.92, emaBlend: 0.08 };
  }
}

export function getCandleSizeConfig(mode: OtcCandleSizeMode | undefined): {
  bodyScale: number;
  maxBarMultiplier: number;
  rareChance: number;
} {
  switch (mode) {
    case 'SMALL':
      return { bodyScale: 0.52, maxBarMultiplier: 0.74, rareChance: 0.01 };
    case 'REALISTIC':
      return { bodyScale: 0.96, maxBarMultiplier: 1.24, rareChance: 0.03 };
    case 'MEDIUM':
    default:
      return { bodyScale: 0.74, maxBarMultiplier: 0.98, rareChance: 0.02 };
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

  const upDownActive = isUpDownModeEnabled(control);
  const manualForceBias: 'UP' | 'DOWN' | null =
    control.controlMode === 'FORCE_UP'
      ? 'UP'
      : control.controlMode === 'FORCE_DOWN'
        ? 'DOWN'
        : null;

  let effectiveBias: 'UP' | 'DOWN' | 'NEUTRAL' = 'NEUTRAL';
  let reason = 'Natural OTC price feed';

  if (upDownActive && upVolume !== downVolume && (upVolume > 0 || downVolume > 0)) {
    if (upVolume < downVolume) {
      effectiveBias = 'UP';
      reason = `Last-Second Up/Down: Minor UP ($${upVolume.toFixed(0)} vs $${downVolume.toFixed(0)})`;
    } else {
      effectiveBias = 'DOWN';
      reason = `Last-Second Up/Down: Minor DOWN ($${downVolume.toFixed(0)} vs $${upVolume.toFixed(0)})`;
    }
  } else if (manualForceBias === 'UP') {
    effectiveBias = 'UP';
    reason = upDownActive
      ? 'Manual Force UP ↑ + Last-Second Up/Down ON'
      : 'Manual Force: Steering UP ↑';
  } else if (manualForceBias === 'DOWN') {
    effectiveBias = 'DOWN';
    reason = upDownActive
      ? 'Manual Force DOWN ↓ + Last-Second Up/Down ON'
      : 'Manual Force: Steering DOWN ↓';
  } else if (upDownActive) {
    effectiveBias = 'NEUTRAL';
    reason =
      upVolume === 0 && downVolume === 0
        ? 'Last-Second Up/Down ON · Normal chart until Live trades'
        : `Last-Second Up/Down: Balanced ($${upVolume.toFixed(0)} vs $${downVolume.toFixed(0)})`;
  } else {
    effectiveBias = 'NEUTRAL';
    reason = 'Simple Mode · Smooth natural market flow';
  }

  const isMinorSideSteering =
    upDownActive && upVolume !== downVolume && (upVolume > 0 || downVolume > 0);
  const effectiveClearance = isMinorSideSteering ? tickSize * 2 : clearance;

  let targetBoundaryPrice: number | null = null;
  if (trades.length > 0 && effectiveBias !== 'NEUTRAL') {
    if (effectiveBias === 'UP') {
      targetBoundaryPrice = roundToDecimals(maxEntry + effectiveClearance, decimals);
    } else {
      targetBoundaryPrice = roundToDecimals(
        Math.max(tickSize * 10, minEntry - effectiveClearance),
        decimals
      );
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
      // Structured Higher High / Higher Low rhythm with frequent red/green mixing (2-3 bar impulse -> 1-2 bar HL pullback)
      const overextendedPull = offset > trendChannel ? -baseVol * 0.48 : 0;
      const cyclePos = ((stepIndex % 4) + 4) % 4;
      const isPullback = cyclePos === 2 || (cyclePos === 3 && counterSwing < 0.25);
      const baseImpulse = isPullback ? -baseVol * 0.56 : baseVol * 0.84;
      return baseImpulse + microChop * baseVol * 0.2 + clampedNoise * baseVol * 0.42 + overextendedPull;
    }
    case 'DOWNTREND': {
      // Structured Lower Low / Lower High rhythm with frequent red/green mixing (2-3 bar impulse -> 1-2 bar LH bounce)
      const oversoldBounce = offset < -trendChannel ? baseVol * 0.48 : 0;
      const cyclePos = ((stepIndex % 4) + 4) % 4;
      const isBounce = cyclePos === 2 || (cyclePos === 3 && counterSwing > -0.25);
      const baseImpulse = isBounce ? baseVol * 0.56 : -baseVol * 0.84;
      return baseImpulse + microChop * baseVol * 0.2 + clampedNoise * baseVol * 0.42 + oversoldBounce;
    }
    case 'RANGING': {
      // Horizontal range-bound HH/HL and LL/LH swings between resistance & support
      const maxBand = Math.max(tickSize * 20, baseVol * 12);
      const upperZone = maxBand * 0.82;
      const lowerZone = -maxBand * 0.82;
      const macroDir = Math.sin(stepIndex * 0.14) >= 0 ? 1 : -1;
      const subCycle = ((stepIndex % 5) + 5) % 5;
      const isPullback = subCycle >= 3;
      const structuredStep = macroDir * (isPullback ? -baseVol * 0.42 : baseVol * 0.62);
      const centerRestore = (-offset / Math.max(maxBand, tickSize)) * baseVol * 0.2;

      let zoneReject = 0;
      if (offset > upperZone) {
        const excess = Math.min(1.5, (offset - upperZone) / Math.max(maxBand * 0.22, tickSize));
        zoneReject = -baseVol * (0.34 + 0.36 * excess);
      } else if (offset < lowerZone) {
        const excess = Math.min(1.5, (lowerZone - offset) / Math.max(maxBand * 0.22, tickSize));
        zoneReject = baseVol * (0.34 + 0.36 * excess);
      }

      return structuredStep + microChop * baseVol * 0.18 + clampedNoise * baseVol * 0.35 + centerRestore + zoneReject;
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

    const isMinorSideLiveMode =
      isUpDownModeEnabled(control) &&
      exposure.upVolume !== exposure.downVolume &&
      (exposure.upVolume > 0 || exposure.downVolume > 0);
    const msLeftForTick =
      exposure.soonestExpiryMs !== null
        ? exposure.soonestExpiryMs - nowMs
        : Number.POSITIVE_INFINITY;
    const shouldApplyLastSecondMinorSteer =
      isMinorSideLiveMode && msLeftForTick <= LAST_SECOND_STEER_WINDOW_MS;

    if (exposure.effectiveBias === 'NEUTRAL' || (isMinorSideLiveMode && !shouldApplyLastSecondMinorSteer)) {
      targetStep = computeNaturalStep();
      maxTickDelta = Math.max(
        minStep * 0.85,
        maxNeutralDelta * Math.max(0.28, Math.min(0.85, smoothCfg.speedScale * 1.4))
      );
    } else if (shouldApplyLastSecondMinorSteer) {
      const dirSign = exposure.effectiveBias === 'UP' ? 1 : -1;
      const target = exposure.targetBoundaryPrice;
      const distanceNeeded = target !== null ? (target - state.virtualPrice) * dirSign : 0;
      const natural = computeNaturalStep();
      if (target !== null && distanceNeeded > 0) {
        const clampedNeed = Math.min(distanceNeeded, activeCandleTargetBody * 0.45);
        targetStep = dirSign * Math.max(minStep * 0.5, clampedNeed * 0.45);
        maxTickDelta = Math.max(minStep, maxNeutralDelta * 0.9);
      } else {
        targetStep = natural * 0.5;
        maxTickDelta = Math.max(
          minStep * 0.85,
          maxNeutralDelta * Math.max(0.28, Math.min(0.85, smoothCfg.speedScale * 1.4))
        );
      }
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
        const steerScale = Math.max(0.75, smoothCfg.speedScale * 1.35);
        targetStep = (steeredPrice - state.virtualPrice) * 0.48 * steerScale;
        maxTickDelta = maxNeutralDelta * (1.25 + strength * 0.14);
        if (Math.abs(targetStep) < minStep * 0.45) {
          targetStep = dirSign * minStep * 0.45;
        }
      }
    }

    // Velvety momentum EMA smooths directional turns cleanly
    const effectiveEmaKeep =
      exposure.effectiveBias === 'NEUTRAL' || isMinorSideLiveMode
        ? smoothCfg.emaKeep
        : Math.min(smoothCfg.emaKeep, 0.88);
    const effectiveEmaBlend = 1 - effectiveEmaKeep;
    let smoothedVelocity = clampTickDelta(
      state.velocity * effectiveEmaKeep + targetStep * effectiveEmaBlend,
      maxTickDelta
    );

    if (
      (exposure.effectiveBias === 'NEUTRAL' || isMinorSideLiveMode) &&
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
  if (!control.enabled || (control.controlMode === 'NEUTRAL' && !isUpDownModeEnabled(control))) {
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
  return asset.basePrice * (1 + smoothed * 0.0062);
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
  const cacheKey = `${symbol}:6h:v4:${block6hIdx}`;
  const cached = cache15mBlock.get(cacheKey);
  if (cached) return cached;

  const asset = ASSET_MAP[symbol];
  const symSeed = getDeterministicSymbolSeed(symbol);
  const startPrice = getBase6hNodePrice(symbol, block6hIdx);
  const endPrice = getBase6hNodePrice(symbol, block6hIdx + 1);
  const stepAmp = asset.basePrice * 0.00095;

  const cum = new Float64Array(STEPS_15M_PER_6H + 1);
  cum[0] = 0;
  let mom = 0;
  const harmFreq = 0.34 + hashUnit(symSeed, 407, 1) * 0.28;
  const harmPhase = hashUnit(symSeed, 409, 2) * Math.PI * 2;
  for (let i = 1; i <= STEPS_15M_PER_6H; i += 1) {
    const g = block6hIdx * STEPS_15M_PER_6H + i;
    const n1 = hashUnit(symSeed, 303, g * 31 + i) * 2 - 1;
    const n2 = hashUnit(symSeed, 404, g * 19 + 7) * 2 - 1;
    const harmonic = Math.sin(g * harmFreq + harmPhase) * 0.36;
    const drive = n1 * 0.50 + n2 * 0.22 + harmonic * 0.28;
    mom = mom * 0.48 + drive * 0.52;
    const clampedStep = Math.max(-1.12, Math.min(1.12, mom)) * stepAmp;
    cum[i] = cum[i - 1] + clampedStep;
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

function getRegimeClusterIntensity(symSeed: number, global15sIdx: number): {
  vol: number;
  legBias: number;
} {
  // Smooth multi-minute market regimes: calm consolidation shelves alternating with 3-6m swing legs
  const clusterLen = 20; // 5-minute structural phase
  const c0 = Math.floor(global15sIdx / clusterLen);
  const t = (global15sIdx - c0 * clusterLen) / clusterLen;
  const sampleAt = (cIdx: number): { vol: number; bias: number } => {
    const r = hashUnit(symSeed, 511, cIdx);
    const sub = hashUnit(symSeed, 523, cIdx * 7 + 3);
    const dirHash = hashUnit(symSeed, 541, cIdx * 11 + 5) * 2 - 1;
    if (r < 0.34) {
      // Quiet consolidation shelf (compact bodies & spinning tops)
      return { vol: 0.56 + sub * 0.16, bias: dirHash * 0.10 };
    }
    if (r < 0.78) {
      // Balanced multi-candle directional leg with pullbacks
      return { vol: 0.80 + sub * 0.18, bias: (dirHash >= 0 ? 1 : -1) * (0.32 + sub * 0.16) };
    }
    // Clean directional swing (capped so no big outlier bars form)
    return { vol: 0.94 + sub * 0.12, bias: (dirHash >= 0 ? 1 : -1) * (0.44 + sub * 0.14) };
  };
  const s0 = sampleAt(c0);
  const s1 = sampleAt(c0 + 1);
  const mu = (1 - Math.cos(t * Math.PI)) * 0.5;
  return {
    vol: s0.vol + (s1.vol - s0.vol) * mu,
    legBias: s0.bias + (s1.bias - s0.bias) * mu,
  };
}

function get15sBlockBridgeOffsets(symbol: AssetSymbol, block15mIdx: number): Float64Array {
  const cacheKey = `${symbol}:15m:v6:${block15mIdx}`;
  const cached = cache15sBlock.get(cacheKey);
  if (cached) return cached;

  const asset = ASSET_MAP[symbol];
  const symSeed = getDeterministicSymbolSeed(symbol);
  const startPrice = getBase15mNodePrice(symbol, block15mIdx);
  const endPrice = getBase15mNodePrice(symbol, block15mIdx + 1);
  const tickSize = Math.pow(10, -asset.decimals);
  const barAmp = Math.max(tickSize * 7.5, asset.basePrice * 0.00020);

  // Build organic multi-minute swing legs + quiet consolidation shelves (zero barcode chop, zero spikes)
  const cum = new Float64Array(STEPS_15S_PER_15M + 1);
  cum[0] = 0;
  let sameSignRun = 0;
  let prevSign = 1;
  let momentum = (hashUnit(symSeed, 501, block15mIdx) * 2 - 1) * 0.34;

  for (let j = 1; j <= STEPS_15S_PER_15M; j += 1) {
    const globalIdx = block15mIdx * STEPS_15S_PER_15M + j;
    const h1 = hashUnit(symSeed, 505, globalIdx) * 2 - 1;
    const h2 = hashUnit(symSeed, 606, globalIdx * 3 + 17) * 2 - 1;
    const hMag = hashUnit(symSeed, 707, globalIdx * 5 + 31);
    const { vol: clusterVol, legBias } = getRegimeClusterIntensity(symSeed, globalIdx);

    const drive = legBias * 0.56 + h1 * 0.30 + h2 * 0.14;
    momentum = momentum * 0.54 + drive * 0.46;

    let delta = momentum * barAmp * clusterVol * (0.78 + hMag * 0.38);

    const sign = delta >= 0 ? 1 : -1;
    if (sign === prevSign) {
      sameSignRun += 1;
    } else {
      sameSignRun = 1;
    }

    // Natural brief 1-bar pause pullback inside extended runs (keeps 1m legs realistic, prevents 5x mega-bars)
    if (sameSignRun >= 8 || (sameSignRun >= 5 && Math.abs(h2) > 0.56)) {
      delta = -prevSign * barAmp * clusterVol * (0.34 + hMag * 0.24);
      momentum *= 0.38;
      sameSignRun = 1;
      prevSign = -prevSign;
    } else {
      prevSign = sign;
    }

    const maxStep = barAmp * 0.78;
    delta = Math.max(-maxStep, Math.min(maxStep, delta));
    cum[j] = cum[j - 1] + delta;
  }

  const totalErr = cum[STEPS_15S_PER_15M];
  const prices = new Float64Array(STEPS_15S_PER_15M + 1);
  for (let j = 0; j <= STEPS_15S_PER_15M; j += 1) {
    const frac = j / STEPS_15S_PER_15M;
    const linear = startPrice + (endPrice - startPrice) * frac;
    prices[j] = linear + (cum[j] - frac * totalErr);
  }

  setBoundedCache(cache15sBlock, cacheKey, prices, 1024);
  return prices;
}

function getRawUnscaled15sPrice(symbol: AssetSymbol, bar15sIdx: number): number {
  const block15mIdx = Math.floor(bar15sIdx / STEPS_15S_PER_15M);
  const localIdx = bar15sIdx - block15mIdx * STEPS_15S_PER_15M;
  return get15sBlockBridgeOffsets(symbol, block15mIdx)[localIdx];
}

function getEffectiveSizeScale(
  mode: OtcCandleSizeMode | undefined,
  barStartMs: number,
  controlUpdatedAt: number
): number {
  const baseScale = 0.84;
  const targetScale =
    mode === 'SMALL' ? 0.56 : mode === 'REALISTIC' ? 1.04 : baseScale;
  if (controlUpdatedAt > 0) {
    if (barStartMs < controlUpdatedAt) return baseScale;
    const ramp = Math.min(1, (barStartMs - controlUpdatedAt) / 16_000);
    return baseScale + (targetScale - baseScale) * ramp;
  }
  return targetScale;
}

function getSmoothnessEndpointWeights(mode: OtcSmoothnessMode | undefined): {
  ampScale: number;
  w0: number;
  w1: number;
  w2: number;
} {
  switch (mode) {
    case 'NORMAL':
      return { ampScale: 1.0, w0: 0.84, w1: 0.08, w2: 0 };
    case 'SMOOTH':
      return { ampScale: 0.86, w0: 0.66, w1: 0.16, w2: 0.01 };
    case 'ULTRA_SLOW':
    default:
      return { ampScale: 0.72, w0: 0.54, w1: 0.18, w2: 0.05 };
  }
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
    // Keep historical carry offset flat before t0 so switching any OTC control button
    // never draws multi-candle vertical cliff spikes bridging from 0 to carryOffset.
    return carry;
  }

  const dtSec = t0 > 0 ? Math.max(0, (evalMs - t0) / 1000) : Math.max(0, (evalMs % SEC_6H) / 1000);
  let offset = carry;
  if (dtSec <= 0) return offset;

  const asset = ASSET_MAP[symbol];
  const tickSize = Math.pow(10, -asset.decimals);
  const unitVol = Math.max(tickSize * 2, asset.basePrice * 0.000045);
  const strength = Math.max(1, Math.min(5, Math.round(control.biasStrength || 4)));
  const smoothScale =
    control.smoothnessMode === 'NORMAL' ? 1.0 : control.smoothnessMode === 'SMOOTH' ? 0.82 : 0.64;

  const rampIn = Math.min(1, dtSec / 24);
  const barsElapsed = dtSec / 15;
  const symSeed = getDeterministicSymbolSeed(symbol);

  // Market-structure staircase: alternates impulse legs (HH/LL) with 48%-64% retracements (HL/LH)
  // plus brief mid-impulse micro-pullbacks so trends move in crisp waves, never straight walls.
  const sampleStructureStaircase = (
    bars: number,
    stepGain: number,
    salt: number
  ): number => {
    const legBars = 10; // ~2.5 min per impulse or retracement leg (per-symbol pivots & micro-pauses desynchronize pairs)
    const subIdx = Math.floor(bars / legBars);
    const rawU = Math.max(0, Math.min(1, (bars - subIdx * legBars) / legBars));
    // Blend linear + cosine ease to avoid flat tabletop pivots and vertical middles
    const smoothU = rawU * 0.54 + ((1 - Math.cos(rawU * Math.PI)) * 0.5) * 0.46;

    const getPivotVal = (idx: number): number => {
      if (idx <= 0) return 0;
      const cycle = Math.floor(idx / 2);
      const isPeak = idx % 2 === 1;
      const hImp = hashUnit(symSeed, salt, cycle);
      const hRet = hashUnit(symSeed, salt + 17, cycle);
      const netStep = stepGain * (1.8 + (hImp - 0.5) * 0.4);
      const baseLow = cycle * netStep;
      if (!isPeak) {
        // Higher Low (in UPTREND) / Lower High (in DOWNTREND) — strictly ahead of prior cycle low
        return Math.max((cycle - 1) * netStep + netStep * 0.28, baseLow - stepGain * (0.48 + hRet * 0.26));
      }
      // Higher High (in UPTREND) / Lower Low (in DOWNTREND) — breaks cleanly above prior high
      const impulseHeight = netStep * (2.05 + hImp * 0.35);
      return baseLow + impulseHeight;
    };

    const p0 = getPivotVal(subIdx);
    const p1 = getPivotVal(subIdx + 1);
    // Subtle opposite-direction pause inside each impulse leg breaks up monotonic bar runs
    const legSpan = Math.abs(p1 - p0);
    const isImpulse = subIdx % 2 === 0;
    const microPause =
      isImpulse
        ? -Math.sin(rawU * Math.PI * 2.5 + hashUnit(symSeed, salt + 31, subIdx) * Math.PI) *
          legSpan *
          0.14 *
          Math.sin(Math.PI * rawU)
        : 0;
    return p0 + (p1 - p0) * smoothU + microPause;
  };

  if (control.marketPattern === 'UPTREND') {
    offset += sampleStructureStaircase(barsElapsed, unitVol * smoothScale * 0.88, 1601) * rampIn;
  } else if (control.marketPattern === 'DOWNTREND') {
    offset -= sampleStructureStaircase(barsElapsed, unitVol * smoothScale * 0.88, 1651) * rampIn;
  } else if (control.marketPattern === 'RANGING') {
    // Horizontal HH/HL & LL/LH range-bound channel is generated directly in getRawAdjusted15sEndpoint
    // so there is zero trend drift added on top of the horizontal channel.
  } else if (control.marketPattern === 'SIDEWAYS') {
    const swFreq = 0.014 + hashUnit(symSeed, 1681, 1) * 0.018;
    const swPhase = hashUnit(symSeed, 1687, 2) * Math.PI * 2;
    offset +=
      unitVol *
      smoothScale *
      0.85 *
      (Math.sin(dtSec * swFreq + swPhase) - Math.sin(swPhase)) *
      rampIn;
  }

  if (control.controlMode === 'FORCE_UP') {
    const forceStep = unitVol * smoothScale * (0.52 + strength * 0.22);
    offset += sampleStructureStaircase(barsElapsed, forceStep, 1701) * rampIn;
  } else if (control.controlMode === 'FORCE_DOWN') {
    const forceStep = unitVol * smoothScale * (0.52 + strength * 0.22);
    offset -= sampleStructureStaircase(barsElapsed, forceStep, 1751) * rampIn;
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

  const SRTR_PHASE_OFFSET_SEC: Partial<Record<AssetSymbol, number>> = {
    EURUSD_OTC: 0,
    GBPUSD_OTC: 149,
    USDJPY_OTC: 293,
    EURJPY_OTC: 443,
    CADJPY_OTC: 587,
    USDCAD_OTC: 719,
    EURCAD_OTC: 853,
    USDBRL_OTC: 971,
    USDMXN_OTC: 347,
    USDEGP_OTC: 79,
    USDBDT_OTC: 223,
    NZDUSD_OTC: 389,
    CADCHF_OTC: 509,
    NZDJPY_OTC: 653,
    USDNGN_OTC: 787,
    USDPKR_OTC: 919,
    GBPNZD_OTC: 1031,
    EURNZD_OTC: 163,
  };
  const symPhaseSec =
    SRTR_PHASE_OFFSET_SEC[symbol] ?? Math.floor(hashUnit(symSeed, 1117, 1) * SRTR_CYCLE_SEC);
  const evalSec = evalMs / 1000 + symPhaseSec;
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

export type AutoMixedChartPatternKind =
  | 'DOUBLE_TOP'
  | 'HEAD_AND_SHOULDERS'
  | 'RISING_WEDGE'
  | 'DOUBLE_BOTTOM'
  | 'INVERSE_HEAD_AND_SHOULDERS'
  | 'FALLING_WEDGE_REV'
  | 'FALLING_WEDGE_CONT'
  | 'BULLISH_RECTANGLE'
  | 'BEARISH_RECTANGLE'
  | 'BULLISH_PENNANT'
  | 'BEARISH_PENNANT';

export interface AutoMixedPatternSnapshot {
  episodeIndex: number;
  pattern: AutoMixedChartPatternKind;
  category: 'REVERSAL' | 'CONTINUATION';
  bias: 'BULLISH' | 'BEARISH';
  episodeProgress: number;
  normalizedY: number;
  phase: 'LEAD_IN' | 'STRUCTURE' | 'BREAKOUT';
}

interface AutoMixedPatternSpec {
  category: 'REVERSAL' | 'CONTINUATION';
  bias: 'BULLISH' | 'BEARISH';
  startSide: 'L' | 'H';
  endSide: 'L' | 'H';
  waypoints: readonly (readonly [number, number])[];
}

const AUTO_MIXED_PATTERN_SPECS: Record<AutoMixedChartPatternKind, AutoMixedPatternSpec> = {
  // Reversal Patterns (Bearish)
  DOUBLE_TOP: {
    category: 'REVERSAL',
    bias: 'BEARISH',
    startSide: 'L',
    endSide: 'L',
    waypoints: [
      [0.0, -0.86],
      [0.10, 0.12],
      [0.18, -0.10],
      [0.30, 0.98],
      [0.44, -0.06],
      [0.58, 0.96],
      [0.72, -0.10],
      [0.85, -0.50],
      [1.0, -0.86],
    ],
  },
  HEAD_AND_SHOULDERS: {
    category: 'REVERSAL',
    bias: 'BEARISH',
    startSide: 'L',
    endSide: 'L',
    waypoints: [
      [0.0, -0.86],
      [0.10, -0.08],
      [0.22, 0.56],
      [0.34, -0.10],
      [0.48, 1.04],
      [0.62, -0.10],
      [0.74, 0.56],
      [0.86, -0.16],
      [1.0, -0.86],
    ],
  },
  RISING_WEDGE: {
    category: 'REVERSAL',
    bias: 'BEARISH',
    startSide: 'L',
    endSide: 'L',
    waypoints: [
      [0.0, -0.86],
      [0.12, 0.02],
      [0.24, 0.62],
      [0.35, -0.06],
      [0.46, 0.78],
      [0.57, 0.28],
      [0.68, 0.94],
      [0.77, 0.56],
      [0.88, -0.18],
      [1.0, -0.86],
    ],
  },
  // Reversal Patterns (Bullish)
  DOUBLE_BOTTOM: {
    category: 'REVERSAL',
    bias: 'BULLISH',
    startSide: 'H',
    endSide: 'H',
    waypoints: [
      [0.0, 0.86],
      [0.10, -0.12],
      [0.18, 0.10],
      [0.30, -0.98],
      [0.44, 0.06],
      [0.58, -0.96],
      [0.72, 0.10],
      [0.85, 0.50],
      [1.0, 0.86],
    ],
  },
  INVERSE_HEAD_AND_SHOULDERS: {
    category: 'REVERSAL',
    bias: 'BULLISH',
    startSide: 'H',
    endSide: 'H',
    waypoints: [
      [0.0, 0.86],
      [0.10, 0.08],
      [0.22, -0.56],
      [0.34, 0.10],
      [0.48, -1.04],
      [0.62, 0.10],
      [0.74, -0.56],
      [0.86, 0.16],
      [1.0, 0.86],
    ],
  },
  FALLING_WEDGE_REV: {
    category: 'REVERSAL',
    bias: 'BULLISH',
    startSide: 'H',
    endSide: 'H',
    waypoints: [
      [0.0, 0.86],
      [0.12, -0.02],
      [0.24, -0.62],
      [0.35, 0.06],
      [0.46, -0.78],
      [0.57, -0.28],
      [0.68, -0.94],
      [0.77, -0.56],
      [0.88, 0.18],
      [1.0, 0.86],
    ],
  },
  // Continuation Patterns
  FALLING_WEDGE_CONT: {
    category: 'CONTINUATION',
    bias: 'BULLISH',
    startSide: 'L',
    endSide: 'H',
    waypoints: [
      [0.0, -0.86],
      [0.12, -0.10],
      [0.24, 0.62],
      [0.35, -0.02],
      [0.46, 0.44],
      [0.57, -0.20],
      [0.68, 0.26],
      [0.77, -0.34],
      [0.89, 0.34],
      [1.0, 0.86],
    ],
  },
  BULLISH_RECTANGLE: {
    category: 'CONTINUATION',
    bias: 'BULLISH',
    startSide: 'L',
    endSide: 'H',
    waypoints: [
      [0.0, -0.86],
      [0.12, -0.12],
      [0.24, 0.58],
      [0.36, -0.08],
      [0.48, 0.56],
      [0.60, -0.08],
      [0.72, 0.58],
      [0.82, -0.04],
      [0.91, 0.48],
      [1.0, 0.86],
    ],
  },
  BEARISH_RECTANGLE: {
    category: 'CONTINUATION',
    bias: 'BEARISH',
    startSide: 'H',
    endSide: 'L',
    waypoints: [
      [0.0, 0.86],
      [0.12, 0.12],
      [0.24, -0.58],
      [0.36, 0.08],
      [0.48, -0.56],
      [0.60, 0.08],
      [0.72, -0.58],
      [0.82, 0.04],
      [0.91, -0.48],
      [1.0, -0.86],
    ],
  },
  BULLISH_PENNANT: {
    category: 'CONTINUATION',
    bias: 'BULLISH',
    startSide: 'L',
    endSide: 'H',
    waypoints: [
      [0.0, -0.86],
      [0.12, -0.08],
      [0.24, 0.66],
      [0.36, -0.14],
      [0.48, 0.48],
      [0.60, 0.02],
      [0.71, 0.34],
      [0.80, 0.12],
      [0.90, 0.52],
      [1.0, 0.86],
    ],
  },
  BEARISH_PENNANT: {
    category: 'CONTINUATION',
    bias: 'BEARISH',
    startSide: 'H',
    endSide: 'L',
    waypoints: [
      [0.0, 0.86],
      [0.12, 0.08],
      [0.24, -0.66],
      [0.36, 0.14],
      [0.48, -0.48],
      [0.60, -0.02],
      [0.71, -0.34],
      [0.80, -0.12],
      [0.90, -0.52],
      [1.0, -0.86],
    ],
  },
};

// Every sequence contains all 11 Reversal & Continuation patterns with seamless L/H boundary handoffs
const AUTO_MIXED_SEQUENCES: readonly (readonly AutoMixedChartPatternKind[])[] = [
  [
    'DOUBLE_TOP',
    'BULLISH_RECTANGLE',
    'DOUBLE_BOTTOM',
    'BEARISH_PENNANT',
    'HEAD_AND_SHOULDERS',
    'FALLING_WEDGE_CONT',
    'INVERSE_HEAD_AND_SHOULDERS',
    'BEARISH_RECTANGLE',
    'RISING_WEDGE',
    'BULLISH_PENNANT',
    'FALLING_WEDGE_REV',
    'BEARISH_PENNANT',
  ],
  [
    'HEAD_AND_SHOULDERS',
    'FALLING_WEDGE_CONT',
    'DOUBLE_BOTTOM',
    'BEARISH_RECTANGLE',
    'RISING_WEDGE',
    'BULLISH_PENNANT',
    'INVERSE_HEAD_AND_SHOULDERS',
    'BEARISH_PENNANT',
    'DOUBLE_TOP',
    'BULLISH_RECTANGLE',
    'FALLING_WEDGE_REV',
    'BEARISH_RECTANGLE',
  ],
  [
    'RISING_WEDGE',
    'BULLISH_PENNANT',
    'INVERSE_HEAD_AND_SHOULDERS',
    'BEARISH_PENNANT',
    'DOUBLE_TOP',
    'FALLING_WEDGE_CONT',
    'FALLING_WEDGE_REV',
    'BEARISH_RECTANGLE',
    'HEAD_AND_SHOULDERS',
    'BULLISH_RECTANGLE',
    'DOUBLE_BOTTOM',
    'BEARISH_RECTANGLE',
  ],
];

// Macro regime envelopes across the 12-episode cycle (~5.5h) so zooming out on AUTO_MIXED
// reveals genuine multi-hour Uptrends, Downtrends, Reversals, and Ranges rather than a flat box.
// Each value in [-1, 1] biases bullish episodes up & bearish episodes down while keeping every
// individual pattern's breakout/breakdown direction intact.
const AUTO_MIXED_MACRO_ENVELOPES: readonly (readonly number[])[] = [
  // 0: Strong Uptrend -> peak consolidation -> Downtrend
  [0.95, 1.0, 0.9, 0.8, 0.4, 0.0, -0.5, -0.95, -1.0, -0.9, -0.7, -0.4],
  // 1: Strong Downtrend -> base accumulation -> Uptrend
  [-0.95, -1.0, -0.9, -0.7, -0.3, 0.1, 0.6, 0.95, 1.0, 0.9, 0.6, 0.25],
  // 2: Range -> Breakout Uptrend -> Sharp Reversal
  [0.0, 0.1, -0.1, 0.85, 1.0, 0.95, 0.6, -0.65, -1.0, -0.95, -0.6, -0.1],
  // 3: Range -> Breakdown Downtrend -> V-Recovery
  [0.0, -0.1, 0.1, -0.85, -1.0, -0.95, -0.6, 0.65, 1.0, 0.95, 0.6, 0.1],
  // 4: Stepped Uptrend -> High Reversal -> Range -> Drop
  [0.85, 0.6, 0.95, 1.0, 0.4, -0.6, -0.9, -0.3, 0.1, -0.8, -1.0, -0.7],
  // 5: Stepped Downtrend -> Low Reversal -> Range -> Rally
  [-0.85, -0.6, -0.95, -1.0, -0.4, 0.6, 0.9, 0.3, -0.1, 0.8, 1.0, 0.7],
  // 6: Multi-swing rally -> sharp drop -> rally -> drop
  [1.0, 0.8, -0.8, -1.0, -0.4, 0.9, 1.0, 0.4, -0.9, -1.0, -0.3, 0.6],
  // 7: Multi-swing drop -> sharp rally -> drop -> rally
  [-1.0, -0.8, 0.8, 1.0, 0.4, -0.9, -1.0, -0.4, 0.9, 1.0, 0.3, -0.6],
];

const AUTO_MIXED_SYMBOL_PROFILES: Partial<
  Record<
    AssetSymbol,
    {
      seqIdx: number;
      episodeOffset: number;
      episodeBars: number;
      phaseFrac: number;
      bandMult: number;
      macroWaveIdx: number;
      macroShift: number;
      macroAmp: number;
    }
  >
> = {
  EURUSD_OTC: { seqIdx: 0, episodeOffset: 0, episodeBars: 108, phaseFrac: 0.08, bandMult: 0.96, macroWaveIdx: 0, macroShift: 0, macroAmp: 1.05 },
  GBPUSD_OTC: { seqIdx: 1, episodeOffset: 2, episodeBars: 116, phaseFrac: 0.43, bandMult: 1.06, macroWaveIdx: 0, macroShift: 0, macroAmp: 1.15 },
  USDJPY_OTC: { seqIdx: 2, episodeOffset: 4, episodeBars: 104, phaseFrac: 0.71, bandMult: 1.10, macroWaveIdx: 7, macroShift: 3, macroAmp: 1.10 },
  EURJPY_OTC: { seqIdx: 0, episodeOffset: 6, episodeBars: 120, phaseFrac: 0.27, bandMult: 0.92, macroWaveIdx: 6, macroShift: 10, macroAmp: 1.20 },
  CADJPY_OTC: { seqIdx: 1, episodeOffset: 8, episodeBars: 112, phaseFrac: 0.59, bandMult: 1.02, macroWaveIdx: 2, macroShift: 0, macroAmp: 1.00 },
  USDCAD_OTC: { seqIdx: 2, episodeOffset: 10, episodeBars: 124, phaseFrac: 0.84, bandMult: 1.08, macroWaveIdx: 0, macroShift: 8, macroAmp: 1.12 },
  EURCAD_OTC: { seqIdx: 0, episodeOffset: 3, episodeBars: 100, phaseFrac: 0.19, bandMult: 0.90, macroWaveIdx: 4, macroShift: 3, macroAmp: 1.18 },
  USDBRL_OTC: { seqIdx: 1, episodeOffset: 7, episodeBars: 114, phaseFrac: 0.52, bandMult: 1.04, macroWaveIdx: 1, macroShift: 10, macroAmp: 1.24 },
  USDMXN_OTC: { seqIdx: 2, episodeOffset: 1, episodeBars: 118, phaseFrac: 0.66, bandMult: 0.98, macroWaveIdx: 6, macroShift: 1, macroAmp: 1.22 },
  USDEGP_OTC: { seqIdx: 0, episodeOffset: 5, episodeBars: 106, phaseFrac: 0.14, bandMult: 0.95, macroWaveIdx: 4, macroShift: 11, macroAmp: 1.15 },
  USDBDT_OTC: { seqIdx: 1, episodeOffset: 9, episodeBars: 122, phaseFrac: 0.38, bandMult: 1.07, macroWaveIdx: 6, macroShift: 2, macroAmp: 1.22 },
  NZDUSD_OTC: { seqIdx: 2, episodeOffset: 3, episodeBars: 110, phaseFrac: 0.61, bandMult: 1.01, macroWaveIdx: 7, macroShift: 5, macroAmp: 1.18 },
  CADCHF_OTC: { seqIdx: 0, episodeOffset: 8, episodeBars: 115, phaseFrac: 0.87, bandMult: 0.93, macroWaveIdx: 2, macroShift: 7, macroAmp: 1.20 },
  NZDJPY_OTC: { seqIdx: 1, episodeOffset: 0, episodeBars: 126, phaseFrac: 0.22, bandMult: 1.09, macroWaveIdx: 2, macroShift: 7, macroAmp: 1.18 },
  USDNGN_OTC: { seqIdx: 2, episodeOffset: 6, episodeBars: 102, phaseFrac: 0.49, bandMult: 0.97, macroWaveIdx: 3, macroShift: 6, macroAmp: 1.18 },
  USDPKR_OTC: { seqIdx: 0, episodeOffset: 2, episodeBars: 119, phaseFrac: 0.76, bandMult: 1.05, macroWaveIdx: 7, macroShift: 1, macroAmp: 1.18 },
  GBPNZD_OTC: { seqIdx: 1, episodeOffset: 4, episodeBars: 109, phaseFrac: 0.05, bandMult: 0.91, macroWaveIdx: 6, macroShift: 7, macroAmp: 1.24 },
  EURNZD_OTC: { seqIdx: 2, episodeOffset: 4, episodeBars: 97, phaseFrac: 0.72, bandMult: 1.03, macroWaveIdx: 6, macroShift: 1, macroAmp: 1.16 },
};

function getAutoMixedProfile(symbol: AssetSymbol): {
  seq: readonly AutoMixedChartPatternKind[];
  episodeOffset: number;
  episodeBars: number;
  phaseOffset: number;
  bandMult: number;
  macroWaveIdx: number;
  macroShift: number;
  macroAmp: number;
} {
  const symSeed = getDeterministicSymbolSeed(symbol);
  const p = AUTO_MIXED_SYMBOL_PROFILES[symbol];
  const seqIdx = p ? p.seqIdx : Math.floor(hashUnit(symSeed, 1801, 1) * AUTO_MIXED_SEQUENCES.length);
  const seq = AUTO_MIXED_SEQUENCES[seqIdx % AUTO_MIXED_SEQUENCES.length];
  const episodeOffset = p ? p.episodeOffset : Math.floor(hashUnit(symSeed, 1807, 2) * seq.length);
  const episodeBars = p ? p.episodeBars : 104 + Math.floor(hashUnit(symSeed, 1811, 3) * 20);
  const phaseFrac = p ? p.phaseFrac : hashUnit(symSeed, 1817, 4);
  const phaseOffset = Math.floor(phaseFrac * episodeBars);
  const bandMult = p ? p.bandMult : 0.92 + hashUnit(symSeed, 1819, 5) * 0.18;
  const macroWaveIdx = p
    ? p.macroWaveIdx
    : Math.floor(hashUnit(symSeed, 1831, 6) * AUTO_MIXED_MACRO_ENVELOPES.length);
  const macroShift = p ? p.macroShift : Math.floor(hashUnit(symSeed, 1839, 8) * seq.length);
  const macroAmp = p ? p.macroAmp : 0.95 + hashUnit(symSeed, 1837, 7) * 0.25;
  return {
    seq,
    episodeOffset,
    episodeBars,
    phaseOffset,
    bandMult,
    macroWaveIdx,
    macroShift,
    macroAmp,
  };
}

function getAutoMixedMacroBases(
  seq: readonly AutoMixedChartPatternKind[],
  episodeOffset: number,
  macroWaveIdx: number,
  macroShift: number,
  macroAmp: number
): number[] {
  const len = seq.length;
  const env = AUTO_MIXED_MACRO_ENVELOPES[macroWaveIdx % AUTO_MIXED_MACRO_ENVELOPES.length];
  const rawDeltas: number[] = [];
  let posSum = 0;
  let negSum = 0;
  for (let i = 0; i < len; i += 1) {
    const slot = (((i + episodeOffset) % len) + len) % len;
    const bias = AUTO_MIXED_PATTERN_SPECS[seq[slot]].bias;
    const e = env[(((i + macroShift) % env.length) + env.length) % env.length];
    // Always preserve sign of each pattern's breakout/breakdown while letting macro regime
    // dictate whether the market climbs in an Uptrend, drops in a Downtrend, or ranges.
    const d = bias === 'BULLISH' ? 0.85 + 0.62 * e : -(0.85 - 0.62 * e);
    rawDeltas.push(d);
    if (d >= 0) posSum += d;
    else negSum += Math.abs(d);
  }
  const target = ((posSum + negSum) * 0.5) * macroAmp;
  const posScale = posSum > 1e-6 ? target / posSum : 1;
  const negScale = negSum > 1e-6 ? target / negSum : 1;

  const bases: number[] = new Array(len).fill(0);
  let acc = 0;
  for (let i = 0; i < len; i += 1) {
    bases[i] = acc;
    const d = rawDeltas[i] >= 0 ? rawDeltas[i] * posScale : rawDeltas[i] * negScale;
    acc += d;
  }
  // Center cycle around 0 so long-term average stays anchored cleanly
  const mean = bases.reduce((a, b) => a + b, 0) / len;
  for (let i = 0; i < len; i += 1) {
    bases[i] -= mean;
  }
  return bases;
}

function sampleAutoMixedRawAtRelBar(
  symbol: AssetSymbol,
  relBar: number
): {
  episodeIndex: number;
  pattern: AutoMixedChartPatternKind;
  u: number;
  val: number;
} {
  const symSeed = getDeterministicSymbolSeed(symbol);
  const { seq, episodeOffset, episodeBars, phaseOffset } = getAutoMixedProfile(symbol);
  const shiftedPos = relBar + phaseOffset;
  const episodeIndex = Math.floor(shiftedPos / episodeBars);
  const u = Math.max(0, Math.min(0.999999, (shiftedPos - episodeIndex * episodeBars) / episodeBars));

  const seqLen = seq.length;
  const slot = (((episodeIndex + episodeOffset) % seqLen) + seqLen) % seqLen;
  const pattern = seq[slot];
  const wps = AUTO_MIXED_PATTERN_SPECS[pattern].waypoints;

  let segIdx = 0;
  while (segIdx < wps.length - 2 && u > wps[segIdx + 1][0]) {
    segIdx += 1;
  }
  const [u0, y0] = wps[segIdx];
  const [u1, y1] = wps[segIdx + 1];
  const segSpan = Math.max(1e-6, u1 - u0);
  const segU = Math.max(0, Math.min(1, (u - u0) / segSpan));
  const smoothSegU = segU * 0.60 + ((1 - Math.cos(segU * Math.PI)) * 0.5) * 0.40;

  const epAmp = 0.95 + hashUnit(symSeed, 1823, episodeIndex) * 0.10;
  const microWave =
    Math.sin(segU * Math.PI * 2 + hashUnit(symSeed, 1829, episodeIndex * 13 + segIdx) * Math.PI) *
    0.03 *
    Math.sin(Math.PI * segU);
  const rawY = y0 + (y1 - y0) * smoothSegU;
  // Scale interior pattern heights cleanly while preserving exact +-0.86 endpoint handoffs
  const endpointBlend = Math.max(Math.abs(rawY) < 0.01 ? 1 : 0, Math.sin(Math.PI * u));
  const val = rawY * (1 + (epAmp - 1) * endpointBlend) + microWave;
  return { episodeIndex, pattern, u, val };
}

function sampleAutoMixedTrendBaselineAtRelBar(symbol: AssetSymbol, relBar: number): number {
  const { seq, episodeOffset, episodeBars, phaseOffset, macroWaveIdx, macroShift, macroAmp } =
    getAutoMixedProfile(symbol);
  const shiftedPos = relBar + phaseOffset;
  const episodeIndex = Math.floor(shiftedPos / episodeBars);
  const u = Math.max(0, Math.min(0.999999, (shiftedPos - episodeIndex * episodeBars) / episodeBars));
  const len = seq.length;
  const bases = getAutoMixedMacroBases(seq, episodeOffset, macroWaveIdx, macroShift, macroAmp);
  const bIdx = ((episodeIndex % len) + len) % len;
  const nIdx = (bIdx + 1) % len;
  const b0 = bases[bIdx];
  const b1 = bases[nIdx];
  const smoothU = u * 0.62 + ((1 - Math.cos(u * Math.PI)) * 0.5) * 0.38;
  return b0 + (b1 - b0) * smoothU;
}

function sampleAutoMixedMacroAtRelBar(symbol: AssetSymbol, relBar: number): number {
  const pat = (r: number) =>
    sampleAutoMixedRawAtRelBar(symbol, r).val + sampleAutoMixedTrendBaselineAtRelBar(symbol, r);
  const c0 = pat(relBar);
  const cm1 = pat(relBar - 1);
  const cp1 = pat(relBar + 1);
  return c0 * 0.56 + (cm1 + cp1) * 0.22;
}

export function inspectAutoMixedPatternAtMs(
  symbol: AssetSymbol,
  evalMs: number,
  controlUpdatedAt = 0
): AutoMixedPatternSnapshot {
  const t0 =
    typeof controlUpdatedAt === 'number' && Number.isFinite(controlUpdatedAt) && controlUpdatedAt > 0
      ? controlUpdatedAt
      : 0;
  const relBar = t0 > 0 ? (evalMs - t0) / (SEC_15S * 1000) : evalMs / (SEC_15S * 1000);
  const raw = sampleAutoMixedRawAtRelBar(symbol, relBar);
  const spec = AUTO_MIXED_PATTERN_SPECS[raw.pattern];
  const phase: AutoMixedPatternSnapshot['phase'] =
    raw.u < 0.22 ? 'LEAD_IN' : raw.u < 0.80 ? 'STRUCTURE' : 'BREAKOUT';
  return {
    episodeIndex: raw.episodeIndex,
    pattern: raw.pattern,
    category: spec.category,
    bias: spec.bias,
    episodeProgress: raw.u,
    normalizedY: sampleAutoMixedMacroAtRelBar(symbol, relBar),
    phase,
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
  const start15m = blockPrices[0];
  const end15m = blockPrices[STEPS_15S_PER_15M];
  const frac = localIdx / STEPS_15S_PER_15M;
  const linear15m = start15m + (end15m - start15m) * frac;

  const t0 =
    typeof control.controlUpdatedAt === 'number' && Number.isFinite(control.controlUpdatedAt) && control.controlUpdatedAt > 0
      ? control.controlUpdatedAt
      : 0;
  const barMs = bar15sIdx * SEC_15S * 1000;

  // Apply endpoint temporal smoothing & smoothness speed scaling around linear 15m slope
  const smoothWeights = getSmoothnessEndpointWeights(control.smoothnessMode);
  const c0 = getRawUnscaled15sPrice(symbol, bar15sIdx);
  let smoothedRaw = c0;
  if (smoothWeights.w1 > 0 || smoothWeights.w2 > 0) {
    const cm1 = getRawUnscaled15sPrice(symbol, bar15sIdx - 1);
    const cp1 = getRawUnscaled15sPrice(symbol, bar15sIdx + 1);
    smoothedRaw = c0 * smoothWeights.w0 + (cm1 + cp1) * smoothWeights.w1;
    if (smoothWeights.w2 > 0) {
      const cm2 = getRawUnscaled15sPrice(symbol, bar15sIdx - 2);
      const cp2 = getRawUnscaled15sPrice(symbol, bar15sIdx + 2);
      smoothedRaw += (cm2 + cp2) * smoothWeights.w2;
    }
  }

  const sizeScale = getEffectiveSizeScale(control.candleSizeMode, barMs, t0);
  const patternAmp =
    control.marketPattern === 'SIDEWAYS' && (t0 === 0 || barMs >= t0)
      ? 0.56
      : control.marketPattern === 'RANGING' && (t0 === 0 || barMs >= t0)
        ? 0.86
        : 1.0;

  // Combine smoothness speed scale, candle size scale, and pattern tightness cleanly around 15m bridge
  const effectiveWaveScale = sizeScale * smoothWeights.ampScale * patternAmp;
  let adjusted = linear15m + (smoothedRaw - linear15m) * effectiveWaveScale;

  // Clean horizontal ranging market built from authentic HH/HL & LL/LH market structure:
  // - Applies across the ENTIRE visible chart (before AND after t0) so switching to Ranging
  //   immediately replaces any prior crash/trend across all 9 OTC markets while keeping t0 seamless.
  // - Repeatedly hits horizontal Resistance (upper boundary) and Support (lower boundary)
  //   without breaking higher/lower or building directional momentum.
  // - Channel & leg spacing keep 15s, 1m, AND 5m clean (never a barcode!)
  if (control.marketPattern === 'RANGING') {
    const asset = ASSET_MAP[symbol];
    const symSeed = getDeterministicSymbolSeed(symbol);
    const tickSize = Math.pow(10, -asset.decimals);
    const unitVol = Math.max(tickSize * 2, asset.basePrice * 0.000045);

    // 9 distinct balanced horizontal S/R wave templates (every cycle touches both Resistance and Support
    // with stepped HH/HL & LL/LH pullbacks and zero single-leg full-channel walls)
    const RANGING_TEMPLATES: readonly (readonly number[])[] = [
      // 0: Double-bottom Support -> stepped climb -> double-top Resistance -> stepped drop (8 pivots, 2H+2L)
      [-0.96, -0.26, -0.94, 0.18, 0.96, 0.36, 0.93, -0.10],
      // 1: Stepped Resistance rejection -> mid pullback -> Support retest -> bounce (10 pivots, 2H+2L)
      [-0.96, -0.12, 0.95, 0.24, -0.30, -0.94, -0.26, 0.93, 0.32, -0.18],
      // 2: Asymmetric M-top Resistance retest -> stepped drop -> clean Support bounce (8 pivots, 2H+2L)
      [-0.96, -0.12, 0.94, 0.16, -0.28, 0.96, -0.16, -0.94],
      // 3: Balanced box with alternating mid shelves (8 pivots, 2H+2L)
      [-0.96, -0.16, 0.95, 0.28, -0.94, -0.22, 0.96, 0.18],
      // 4: Early Resistance double-top -> stepped descent -> double-bottom Support (8 pivots, 2H+2L)
      [0.96, 0.34, 0.94, -0.18, -0.95, -0.36, -0.93, 0.22],
      // 5: Asymmetric staircase range with uneven Support/Resistance dwell (10 pivots, 2H+2L)
      [-0.95, -0.32, 0.96, 0.30, 0.93, -0.18, -0.96, -0.28, 0.94, 0.12],
      // 6: Shallow Support retest -> Resistance rejection -> deep drop -> bounce (8 pivots, 2H+2L)
      [-0.94, 0.08, 0.96, 0.26, 0.93, -0.24, -0.96, -0.14],
      // 7: Quick mid-range chop between two clean S/R rejections (8 pivots, 2H+2L)
      [0.95, 0.14, -0.28, -0.95, -0.08, 0.96, 0.24, -0.94],
      // 8: Gradual staircase climb -> double-top -> sharp mid break -> double-bottom (10 pivots, 2H+2L)
      [-0.95, -0.20, 0.22, 0.95, 0.34, 0.94, -0.16, -0.96, -0.32, -0.12],
    ];
    // Explicit per-symbol profiles guarantee all 9 OTC pairs run on distinct wave shapes,
    // distinct cycle lengths (96..160 15s bars -> clean 1m AND 5m candles, never barcode),
    // opposite polarities, staggered phases, and distinct channel widths.
    const RANGING_SYMBOL_PROFILES: Partial<
      Record<
        AssetSymbol,
        {
          templateIdx: number;
          polarity: 1 | -1;
          pivotBars: number;
          phaseFrac: number;
          bandMult: number;
          smoothLinWeight: number;
          microFreq: number;
        }
      >
    > = {
      EURUSD_OTC: { templateIdx: 0, polarity: 1, pivotBars: 13, phaseFrac: 0.07, bandMult: 0.94, smoothLinWeight: 0.48, microFreq: 1.8 },
      GBPUSD_OTC: { templateIdx: 1, polarity: -1, pivotBars: 11, phaseFrac: 0.41, bandMult: 1.06, smoothLinWeight: 0.62, microFreq: 2.5 },
      USDJPY_OTC: { templateIdx: 2, polarity: 1, pivotBars: 15, phaseFrac: 0.68, bandMult: 1.12, smoothLinWeight: 0.52, microFreq: 2.1 },
      EURJPY_OTC: { templateIdx: 3, polarity: -1, pivotBars: 16, phaseFrac: 0.23, bandMult: 0.88, smoothLinWeight: 0.66, microFreq: 2.8 },
      CADJPY_OTC: { templateIdx: 4, polarity: -1, pivotBars: 14, phaseFrac: 0.29, bandMult: 1.01, smoothLinWeight: 0.50, microFreq: 1.7 },
      USDCAD_OTC: { templateIdx: 5, polarity: -1, pivotBars: 13, phaseFrac: 0.82, bandMult: 1.10, smoothLinWeight: 0.60, microFreq: 2.6 },
      EURCAD_OTC: { templateIdx: 6, polarity: 1, pivotBars: 18, phaseFrac: 0.16, bandMult: 0.91, smoothLinWeight: 0.55, microFreq: 2.2 },
      USDBRL_OTC: { templateIdx: 7, polarity: -1, pivotBars: 15, phaseFrac: 0.58, bandMult: 1.04, smoothLinWeight: 0.46, microFreq: 2.9 },
      USDMXN_OTC: { templateIdx: 8, polarity: 1, pivotBars: 16, phaseFrac: 0.74, bandMult: 0.97, smoothLinWeight: 0.64, microFreq: 1.9 },
      USDEGP_OTC: { templateIdx: 0, polarity: -1, pivotBars: 14, phaseFrac: 0.72, bandMult: 1.03, smoothLinWeight: 0.54, microFreq: 2.3 },
      USDBDT_OTC: { templateIdx: 1, polarity: 1, pivotBars: 17, phaseFrac: 0.12, bandMult: 0.92, smoothLinWeight: 0.49, microFreq: 1.6 },
      NZDUSD_OTC: { templateIdx: 2, polarity: -1, pivotBars: 15, phaseFrac: 0.42, bandMult: 1.08, smoothLinWeight: 0.61, microFreq: 2.7 },
      CADCHF_OTC: { templateIdx: 3, polarity: 1, pivotBars: 15, phaseFrac: 0.51, bandMult: 0.95, smoothLinWeight: 0.47, microFreq: 2.0 },
      NZDJPY_OTC: { templateIdx: 4, polarity: 1, pivotBars: 14, phaseFrac: 0.64, bandMult: 1.05, smoothLinWeight: 0.47, microFreq: 2.8 },
      USDNGN_OTC: { templateIdx: 5, polarity: 1, pivotBars: 16, phaseFrac: 0.27, bandMult: 0.90, smoothLinWeight: 0.63, microFreq: 1.8 },
      USDPKR_OTC: { templateIdx: 6, polarity: -1, pivotBars: 14, phaseFrac: 0.78, bandMult: 1.09, smoothLinWeight: 0.51, microFreq: 2.8 },
      GBPNZD_OTC: { templateIdx: 7, polarity: 1, pivotBars: 18, phaseFrac: 0.19, bandMult: 0.96, smoothLinWeight: 0.57, microFreq: 2.1 },
      EURNZD_OTC: { templateIdx: 8, polarity: -1, pivotBars: 13, phaseFrac: 0.45, bandMult: 1.02, smoothLinWeight: 0.48, microFreq: 2.5 },
    };
    const profile = RANGING_SYMBOL_PROFILES[symbol];
    const template = profile
      ? RANGING_TEMPLATES[profile.templateIdx]
      : RANGING_TEMPLATES[
          Math.floor(hashUnit(symSeed, 1511, 1) * RANGING_TEMPLATES.length) % RANGING_TEMPLATES.length
        ];
    const polarity = profile ? profile.polarity : hashUnit(symSeed, 1517, 2) < 0.5 ? 1 : -1;
    // Distinct leg tempo (13..18 15s bars) per symbol so peaks & bounces happen independently with clean 1m & 5m bars
    const pivotBars = profile ? profile.pivotBars : 13 + Math.floor(hashUnit(symSeed, 1523, 3) * 6);
    const cycleBars = template.length * pivotBars;
    // Distinct phase offset so switching all pairs to RANGING simultaneously never syncs their waves
    const phaseOffset = Math.floor((profile ? profile.phaseFrac : hashUnit(symSeed, 1531, 4)) * cycleBars);
    // Distinct horizontal channel width multiplier (0.88..1.12) per symbol
    const bandMult = profile ? profile.bandMult : 0.88 + hashUnit(symSeed, 1537, 5) * 0.24;
    const smoothLinWeight = profile
      ? profile.smoothLinWeight
      : 0.46 + hashUnit(symSeed, 1543, 6) * 0.22;
    const microFreq = profile ? profile.microFreq : 1.7 + hashUnit(symSeed, 1549, 7) * 1.3;

    const getRangingPivot = (pIdx: number): number => {
      const len = template.length;
      const rawSlot = ((pIdx % len) + len) % len;
      const base = template[rawSlot] * polarity;
      const isBoundary = Math.abs(base) >= 0.85;
      const jitterSpan = isBoundary ? 0.02 : 0.11;
      const jitter = (hashUnit(symSeed, 1501, pIdx) * 2 - 1) * jitterSpan;
      const fakeout =
        isBoundary && hashUnit(symSeed, 1503, pIdx) > 0.72
          ? Math.sign(base) * 0.03
          : 0;
      return Math.max(-1.02, Math.min(1.02, base + jitter + fakeout));
    };

    const sampleStructurePoint = (posBar: number): number => {
      const shiftedPos = posBar + phaseOffset;
      const pIdx = Math.floor(shiftedPos / pivotBars);
      const rawU = Math.max(0, Math.min(1, (shiftedPos - pIdx * pivotBars) / pivotBars));
      const smoothU =
        rawU * smoothLinWeight + ((1 - Math.cos(rawU * Math.PI)) * 0.5) * (1 - smoothLinWeight);
      const fromLvl = getRangingPivot(pIdx);
      const toLvl = getRangingPivot(pIdx + 1);
      const microRetrace =
        Math.sin(rawU * Math.PI * microFreq + hashUnit(symSeed, 1504, pIdx) * Math.PI) *
        0.06 *
        Math.sin(Math.PI * rawU);
      return fromLvl + (toLvl - fromLvl) * smoothU + microRetrace;
    };

    const sampleMacroAt = (relPos: number): number =>
      sampleStructurePoint(relPos) * 0.54 +
      (sampleStructurePoint(relPos - 1) + sampleStructurePoint(relPos + 1)) * 0.23;

    let baseCenter = asset.basePrice;
    let idx0 = 0;
    if (t0 > 0) {
      const t015s = t0 / (SEC_15S * 1000);
      idx0 = Math.floor(t015s);
      const f0 = t015s - idx0;
      baseCenter =
        getRawUnscaled15sPrice(symbol, idx0) * (1 - f0) +
        getRawUnscaled15sPrice(symbol, idx0 + 1) * f0;
    }

    const halfBand = unitVol * 7.2 * bandMult * sizeScale * smoothWeights.ampScale;
    const relBar = t0 > 0 ? bar15sIdx - idx0 : bar15sIdx;
    // Shift channel center by -sampleMacroAt(0) at t0 so every pair stays seamlessly anchored at t0
    // WITHOUT forcing all pairs into the same phase!
    const anchorHalfBand =
      unitVol *
      7.2 *
      bandMult *
      getEffectiveSizeScale(control.candleSizeMode, t0 > 0 ? t0 : barMs, t0) *
      smoothWeights.ampScale;
    const rangeCenter = t0 > 0 ? baseCenter - sampleMacroAt(0) * anchorHalfBand : baseCenter;
    const macroVal = sampleMacroAt(relBar);

    // Subtle organic green/red micro-texture clamped tightly so S/R lines remain crisp & horizontal
    const baseDeviation = (smoothedRaw - linear15m) * effectiveWaveScale * 0.9;
    const clampedTexture =
      Math.tanh(baseDeviation / Math.max(halfBand * 0.36, tickSize)) * (halfBand * 0.14);

    // Soft envelope keeps price tightly inside Support & Resistance with natural wick rejections
    const rawOffset = macroVal * halfBand + clampedTexture;
    const maxEnvelope = halfBand * 1.06;
    const softBoundedOffset =
      Math.abs(rawOffset) > halfBand * 0.9
        ? Math.sign(rawOffset) *
          (halfBand * 0.9 +
            (maxEnvelope - halfBand * 0.9) *
              Math.tanh((Math.abs(rawOffset) - halfBand * 0.9) / Math.max(halfBand * 0.24, tickSize)))
        : rawOffset;

    adjusted = rangeCenter + softBoundedOffset;
  } else if (control.marketPattern === 'AUTO_MIXED') {
    const asset = ASSET_MAP[symbol];
    const tickSize = Math.pow(10, -asset.decimals);
    const unitVol = Math.max(tickSize * 2, asset.basePrice * 0.000045);
    const { bandMult } = getAutoMixedProfile(symbol);

    let baseCenter = asset.basePrice;
    let idx0 = 0;
    if (t0 > 0) {
      const t015s = t0 / (SEC_15S * 1000);
      idx0 = Math.floor(t015s);
      const f0 = t015s - idx0;
      baseCenter =
        getRawUnscaled15sPrice(symbol, idx0) * (1 - f0) +
        getRawUnscaled15sPrice(symbol, idx0 + 1) * f0;
    }

    const halfBand = unitVol * 6.2 * bandMult * sizeScale * smoothWeights.ampScale;
    const anchorHalfBand =
      unitVol *
      6.2 *
      bandMult *
      getEffectiveSizeScale(control.candleSizeMode, t0 > 0 ? t0 : barMs, t0) *
      smoothWeights.ampScale;
    const relBar = t0 > 0 ? bar15sIdx - idx0 : bar15sIdx;
    const rangeCenter =
      t0 > 0 ? baseCenter - sampleAutoMixedMacroAtRelBar(symbol, 0) * anchorHalfBand : baseCenter;
    const macroVal = sampleAutoMixedMacroAtRelBar(symbol, relBar);

    const baseDeviation = (smoothedRaw - linear15m) * effectiveWaveScale * 0.72;
    const clampedTexture =
      Math.tanh(baseDeviation / Math.max(halfBand * 0.42, tickSize)) * (halfBand * 0.08);
    adjusted = rangeCenter + macroVal * halfBand + clampedTexture;
  } else if (t0 > 0 && barMs > t0 && control.marketPattern === 'SIDEWAYS') {
    const t015s = t0 / (SEC_15S * 1000);
    const idx0 = Math.floor(t015s);
    const f0 = t015s - idx0;
    const pStart =
      getRawUnscaled15sPrice(symbol, idx0) * (1 - f0) +
      getRawUnscaled15sPrice(symbol, idx0 + 1) * f0;
    const ramp = Math.min(1, (barMs - t0) / 30_000);
    adjusted = adjusted + (pStart - adjusted) * (0.58 * ramp * 0.45);
  }

  adjusted += computeForwardControlDelta(symbol, barMs, control);
  return adjusted;
}

function getBase15sEndpointUnmixed(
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
  // RANGING already implements a strict horizontal Support/Resistance channel across the full chart;
  // bypass the drifting SR/TR breakout overlay so it never trends out of range.
  if (control.marketPattern === 'RANGING') {
    return rawAdjusted;
  }
  if (t0 > 0 && barMs <= t0) {
    return rawAdjusted;
  }

  // When SR/TR is ON, keep the market moving in its active natural pattern/speed/size,
  // layering smooth Support/Resistance & Trendline bounces around the active trend trajectory.
  const srtr = inspectSrtrStructureAtMs(symbol, barMs);
  const smoothWeights = getSmoothnessEndpointWeights(control.smoothnessMode);
  const sizeScale = getEffectiveSizeScale(control.candleSizeMode, barMs, t0);
  const ramp = t0 > 0 ? Math.min(1, (barMs - t0) / 24_000) : 1;

  // Interpolate local 15m anchor + active forward trend delta smoothly so S/R rides along UPTREND/DOWNTREND
  const block15mIdx = Math.floor(bar15sIdx / STEPS_15S_PER_15M);
  const localIdx = bar15sIdx - block15mIdx * STEPS_15S_PER_15M;
  const start15m = getBase15mNodePrice(symbol, block15mIdx);
  const end15m = getBase15mNodePrice(symbol, block15mIdx + 1);
  const linear15m = start15m + (end15m - start15m) * (localIdx / STEPS_15S_PER_15M);
  const trendAnchor = linear15m + computeForwardControlDelta(symbol, barMs, control);
  const waveDev = rawAdjusted - trendAnchor;

  // Smooth C^1 fade-in/out of channel containment inside the pre-breakout touch phase
  const preBreakFrac = !srtr.inBreakoutPhase ? srtr.cycleProgress / SRTR_BREAK_U : 0;
  const rawContain =
    !srtr.inBreakoutPhase
      ? Math.max(0, Math.min(1, Math.min(preBreakFrac / 0.16, (1 - preBreakFrac) / 0.16)))
      : 0;
  const containWeight = (1 - Math.cos(rawContain * Math.PI)) * 0.5;

  let shaped = rawAdjusted;
  if (containWeight > 0 && control.marketPattern !== 'AUTO_MIXED') {
    const channelScale = 1.05 * sizeScale;
    const supBound = srtr.supportLevel * channelScale;
    const resBound = srtr.resistanceLevel * channelScale;
    const clampedDev = Math.max(supBound, Math.min(resBound, waveDev));
    const softContainedDev = clampedDev + (waveDev - clampedDev) * 0.28;
    shaped = rawAdjusted + (softContainedDev - waveDev) * (containWeight * 0.65 * ramp);
  }

  // Average SR/TR structural wave across a wide window so breakout legs transition smoothly without spikes
  const sampleSmoothedSrtr = (ms: number) => {
    const s0 = inspectSrtrStructureAtMs(symbol, ms).offset;
    const sm1 = inspectSrtrStructureAtMs(symbol, ms - 45_000).offset;
    const sp1 = inspectSrtrStructureAtMs(symbol, ms + 45_000).offset;
    const sm2 = inspectSrtrStructureAtMs(symbol, ms - 90_000).offset;
    const sp2 = inspectSrtrStructureAtMs(symbol, ms + 90_000).offset;
    return s0 * 0.36 + (sm1 + sp1) * 0.22 + (sm2 + sp2) * 0.10;
  };
  const srtrMix = 0.12 * sizeScale * (0.72 + 0.28 * smoothWeights.ampScale);
  const srtrBaseOffset = t0 > 0 ? sampleSmoothedSrtr(t0) : 0;
  const srtrDelta = (sampleSmoothedSrtr(barMs) - srtrBaseOffset) * srtrMix * ramp;
  return shaped + srtrDelta;
}

// Cached forward color-mixed 1m endpoint sequence anchored at controlUpdatedAt (or aligned 24h epoch).
// Eliminates arbitrary 20-minute block seams while mathematically guaranteeing:
//   - max consecutive same-color 1m candles <= 3 across UPTREND, DOWNTREND, RANGING, and AUTO_MIXED
//   - |close - open| <= 2.3 * unitVol * scale on every 1m candle (zero spikes or cliffs)
//   - faithful tracking of HH/HL, LL/LH, RANGING S/R, and SR/TR structure via damped residual
const cacheForwardMix1m = new Map<string, Float64Array>();
const MIX_EPOCH_MIN = 1440; // 24-hour aligned fallback anchor when controlUpdatedAt is unset/old
const MIX_CAP_BARS = 2880; // cap single cached buffer to 48 hours

function evalForwardMixed1mBuffer(
  symbol: AssetSymbol,
  mIdx: number,
  mStart: number,
  control: OtcMarketControl,
  t0: number,
  carry: number
): number {
  const targetOffset = Math.max(0, mIdx - mStart);
  const needLen = Math.min(MIX_CAP_BARS + 1, Math.max(128, targetOffset + 128));
  const key = `${symbol}:${control.marketPattern}:${control.smoothnessMode}:${control.candleSizeMode}:${control.srtrMode ? 1 : 0}:${control.controlMode}:${control.biasStrength}:${t0}:${carry.toFixed(6)}:${mStart}`;

  let cachedValues = cacheForwardMix1m.get(key);
  if (!cachedValues || cachedValues.length <= targetOffset) {
    const asset = ASSET_MAP[symbol];
    const symSeed = getDeterministicSymbolSeed(symbol);
    const tickSize = Math.pow(10, -asset.decimals);
    const unitVol = Math.max(tickSize * 2, asset.basePrice * 0.000045);
    const smoothWeights = getSmoothnessEndpointWeights(control.smoothnessMode);

    const prevLen = cachedValues ? cachedValues.length : 0;
    const allocLen = Math.max(needLen, Math.min(MIX_CAP_BARS + 1, prevLen * 2));
    const values = new Float64Array(allocLen);
    if (cachedValues) {
      values.set(cachedValues);
    }

    let startK = prevLen;
    let prevDir = 0;
    let runLen = 0;
    let residual = 0;

    if (startK === 0) {
      values[0] = getBase15sEndpointUnmixed(symbol, mStart * 4, control);
      startK = 1;
    } else {
      // Resume streak and residual state cleanly from the end of the cached prefix
      const lastK = startK - 1;
      residual = values[lastK] - getBase15sEndpointUnmixed(symbol, (mStart + lastK) * 4, control);
      let scan = lastK;
      if (scan >= 1) {
        prevDir = values[scan] >= values[scan - 1] ? 1 : -1;
        runLen = 1;
        while (scan >= 2 && runLen < 4) {
          const d = values[scan - 1] >= values[scan - 2] ? 1 : -1;
          if (d !== prevDir) break;
          runLen += 1;
          scan -= 1;
        }
      }
    }

    for (let k = startK; k < allocLen; k += 1) {
      const curM = mStart + k;
      const barMs = curM * 4 * SEC_15S * 1000;
      const sizeScale = getEffectiveSizeScale(control.candleSizeMode, barMs, t0);
      const scale = sizeScale * smoothWeights.ampScale;
      const rawCur = getBase15sEndpointUnmixed(symbol, curM * 4, control);
      const prevClose = values[k - 1];
      const hRun = hashUnit(symSeed, 1901, curM);
      const hPull = hashUnit(symSeed, 1907, curM);
      // Mix an opposite-color candle after 2 (occasionally 3) same-color candles
      const maxRun = hRun < 0.62 ? 2 : 3;

      const maxBarStep = Math.max(tickSize * 4, unitVol * scale * 2.3);
      const oppBody = Math.max(tickSize * 2, unitVol * scale * (0.44 + hPull * 0.42));

      // Damp residual smoothly so price stays anchored to HH/HL, LL/LH, and Ranging structure
      let candidate = rawCur + residual * 0.72;
      const candDir = candidate >= prevClose ? 1 : -1;

      if (prevDir !== 0 && runLen >= maxRun && candDir === prevDir) {
        candidate = prevClose - prevDir * oppBody;
      }

      // Hard single-bar step cap prevents spikes in every market regime
      const step = candidate - prevClose;
      if (Math.abs(step) > maxBarStep) {
        candidate = prevClose + Math.sign(step) * maxBarStep;
      }

      values[k] = candidate;
      // Track true residual softly bounded so a long steep raw leg never causes snapback spikes
      const rawDiff = candidate - rawCur;
      const softLimit = Math.max(tickSize * 8, unitVol * scale * 8.0);
      residual = Math.max(-softLimit, Math.min(softLimit, rawDiff));

      const actualDir = candidate >= prevClose ? 1 : -1;
      if (actualDir === prevDir) {
        runLen += 1;
      } else {
        prevDir = actualDir;
        runLen = 1;
      }
    }

    cachedValues = values;
    setBoundedCache(cacheForwardMix1m, key, cachedValues, 64);
  }

  return cachedValues[Math.min(targetOffset, cachedValues.length - 1)];
}

const MIX_EPOCH_BLEND_BARS = 60;

function getForwardMixed1mEndpoint(
  symbol: AssetSymbol,
  mIdx: number,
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

  // Anchor deterministically at the first minute at or after t0 (or an aligned 24h epoch for
  // RANGING / AUTO_MIXED / older anchors so bars before and after t0 stay completely seamless).
  const rawAnchorM = t0 > 0 ? Math.floor(t0 / 60_000) : Math.floor(mIdx / MIX_EPOCH_MIN) * MIX_EPOCH_MIN;
  const useRollingEpoch =
    control.marketPattern === 'RANGING' ||
    control.marketPattern === 'AUTO_MIXED' ||
    mIdx - rawAnchorM > MIX_CAP_BARS - 120 ||
    mIdx < rawAnchorM;

  if (!useRollingEpoch) {
    return evalForwardMixed1mBuffer(symbol, mIdx, rawAnchorM, control, t0, carry);
  }

  const mStart = Math.floor(mIdx / MIX_EPOCH_MIN) * MIX_EPOCH_MIN;
  const currVal = evalForwardMixed1mBuffer(symbol, mIdx, mStart, control, t0, carry);
  const offsetInEpoch = mIdx - mStart;
  if (offsetInEpoch >= 0 && offsetInEpoch < MIX_EPOCH_BLEND_BARS) {
    // Smooth cosine cross-fade from previous epoch across 60 minutes eliminates any UTC midnight cliff
    const prevVal = evalForwardMixed1mBuffer(
      symbol,
      mIdx,
      mStart - MIX_EPOCH_MIN,
      control,
      t0,
      carry
    );
    const w = (1 - Math.cos((offsetInEpoch / MIX_EPOCH_BLEND_BARS) * Math.PI)) * 0.5;
    return prevVal * (1 - w) + currVal * w;
  }
  return currVal;
}

export function buildOtcControlSignature(control: OtcMarketControl | undefined): string {
  if (!control) return '';
  const t0 =
    typeof control.controlUpdatedAt === 'number' && Number.isFinite(control.controlUpdatedAt)
      ? Math.floor(control.controlUpdatedAt)
      : 0;
  const carry =
    typeof control.carryOffset === 'number' && Number.isFinite(control.carryOffset)
      ? control.carryOffset.toFixed(6)
      : '0.000000';
  return [
    control.enabled !== false ? 1 : 0,
    control.controlMode,
    isUpDownModeEnabled(control) ? 1 : 0,
    Math.round(control.biasStrength || 0),
    control.marketPattern,
    control.smoothnessMode,
    control.candleSizeMode,
    control.srtrMode ? 1 : 0,
    t0,
    carry,
  ].join('|');
}

export function getMaxSafeOtcBarJump(
  symbol: AssetSymbol,
  timeframe: Timeframe,
  referencePrice: number
): number {
  const decimals = ASSET_MAP[symbol].decimals;
  const tickSize = Math.pow(10, -decimals);
  const safeRef =
    Number.isFinite(referencePrice) && referencePrice > 0
      ? referencePrice
      : ASSET_MAP[symbol].basePrice;
  const { normalCandleBody } = getQuotexTickBounds(decimals, safeRef);
  const intervalSeconds = getTimeframeSeconds(timeframe);
  let tfMult: number;
  if (intervalSeconds === 15) tfMult = 1.75;
  else if (intervalSeconds === 60) tfMult = 2.6;
  else if (intervalSeconds === 300) tfMult = 4.2;
  else if (intervalSeconds < 15) tfMult = intervalSeconds <= 5 ? 1.35 : 1.55;
  else if (intervalSeconds < 60) tfMult = 2.15;
  else if (intervalSeconds < 300) tfMult = 2.6 + ((intervalSeconds - 60) / 240) * 1.6;
  else tfMult = Math.min(28, 4.2 * Math.sqrt(intervalSeconds / 300));
  return Math.max(tickSize * 8, normalCandleBody * tfMult);
}

function getColorMix1mEndpoint(
  symbol: AssetSymbol,
  mIdx: number,
  control: OtcMarketControl
): number {
  return getForwardMixed1mEndpoint(symbol, mIdx, control);
}

function getBase15sEndpointWithControl(
  symbol: AssetSymbol,
  bar15sIdx: number,
  control: OtcMarketControl
): number {
  const unmixed = getBase15sEndpointUnmixed(symbol, bar15sIdx, control);
  const t0 =
    typeof control.controlUpdatedAt === 'number' && Number.isFinite(control.controlUpdatedAt) && control.controlUpdatedAt > 0
      ? control.controlUpdatedAt
      : 0;
  const barMs = bar15sIdx * SEC_15S * 1000;
  if (control.marketPattern !== 'RANGING' && control.marketPattern !== 'AUTO_MIXED' && t0 > 0 && barMs <= t0) {
    return unmixed;
  }

  const mIdx = Math.floor(bar15sIdx / 4);
  const sub = bar15sIdx - mIdx * 4;
  const mOpen = getColorMix1mEndpoint(symbol, mIdx, control);
  const mClose = getColorMix1mEndpoint(symbol, mIdx + 1, control);

  const rawMOpen = getBase15sEndpointUnmixed(symbol, mIdx * 4, control);
  const rawMClose = getBase15sEndpointUnmixed(symbol, (mIdx + 1) * 4, control);
  const interpMixed = mOpen + (mClose - mOpen) * (sub / 4);
  const interpRaw = rawMOpen + (rawMClose - rawMOpen) * (sub / 4);

  // Add a clean intra-minute counter-pullback on sub===2 (and a gentle sub===1 lift when minute
  // moves steeply) so 15s charts also stay red/green mixed without changing 1m open/close.
  let subMicroPull = 0;
  if (sub === 1 || sub === 2) {
    const asset = ASSET_MAP[symbol];
    const symSeed = getDeterministicSymbolSeed(symbol);
    const tickSize = Math.pow(10, -asset.decimals);
    const unitVol = Math.max(tickSize * 2, asset.basePrice * 0.000045);
    const smoothWeights = getSmoothnessEndpointWeights(control.smoothnessMode);
    const sizeScale = getEffectiveSizeScale(control.candleSizeMode, barMs, t0);
    const scale = sizeScale * smoothWeights.ampScale;
    const barDir = mClose >= mOpen ? 1 : -1;
    const hMicro = hashUnit(symSeed, 1913, bar15sIdx);
    const minuteStep = Math.abs(mClose - mOpen);
    if (sub === 2) {
      subMicroPull = -barDir * Math.max(tickSize * 2, minuteStep * 0.42 + unitVol * scale * (0.34 + hMicro * 0.28));
    } else if (sub === 1 && hashUnit(symSeed, 1917, mIdx) > 0.45) {
      subMicroPull = -barDir * Math.max(tickSize * 1.5, minuteStep * 0.14 + unitVol * scale * (0.1 + hMicro * 0.12));
    }
  }

  const mixDelta = (interpMixed - interpRaw) + subMicroPull;
  const ramp =
    control.marketPattern === 'RANGING' || control.marketPattern === 'AUTO_MIXED'
      ? 1
      : t0 > 0
        ? Math.min(1, (barMs - t0) / 30_000)
        : 1;
  return unmixed + mixDelta * ramp;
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
    Math.max(tickSize * 1.4, Math.abs(close - open) * 0.28, asset.basePrice * 0.000018) * sizeScale;

  const smoothScale =
    control.smoothnessMode === 'NORMAL' ? 0.96 : control.smoothnessMode === 'SMOOTH' ? 0.74 : 0.60;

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

  const upDownEnabled = isUpDownModeEnabled(control);
  const symActiveTrades =
    control.enabled !== false &&
    (control.controlMode !== 'NEUTRAL' || upDownEnabled) &&
    activeTrades.length > 0
      ? activeTrades.filter(
          (t) =>
            t.symbol === symbol &&
            (!(typeof t.expiresAt === 'number' && Number.isFinite(t.expiresAt)) || t.expiresAt > evalMs)
        )
      : [];

  if (symActiveTrades.length > 0) {
    const exposure = summarizeOtcExposure(symbol, symActiveTrades, control, evalMs);
    if (exposure.effectiveBias !== 'NEUTRAL' && exposure.targetBoundaryPrice !== null) {
      const dirSign = exposure.effectiveBias === 'UP' ? 1 : -1;
      const dist = (exposure.targetBoundaryPrice - price) * dirSign;
      const clearanceGuard = tickSize * (6 + Math.max(1, control.biasStrength || 4) * 2);
      const { normalCandleBody } = getQuotexTickBounds(decimals, price);
      const strength = Math.max(1, Math.min(5, Math.round(control.biasStrength || 4)));
      const msLeft =
        exposure.soonestExpiryMs !== null ? Math.max(0, exposure.soonestExpiryMs - evalMs) : 10_000;
      const isMinorSideSteering =
        upDownEnabled &&
        exposure.upVolume !== exposure.downVolume &&
        (exposure.upVolume > 0 || exposure.downVolume > 0);

      if (isMinorSideSteering) {
        // Keep candle sizes & chart 100% identical to the active mood until the final 2.5 seconds.
        // Only inside the last ~2.5s do we gently ease just across the entry line so majority loses.
        if (msLeft <= LAST_SECOND_STEER_WINDOW_MS) {
          if (dist > 0) {
            const p = Math.max(
              0,
              Math.min(
                1,
                (LAST_SECOND_STEER_WINDOW_MS - msLeft) /
                  Math.max(1, LAST_SECOND_STEER_WINDOW_MS - LAST_SECOND_STEER_FULL_AT_MS)
              )
            );
            const eased = p * p * (3 - 2 * p);
            const maxGentleOffset = Math.max(tickSize * 6, normalCandleBody * 0.95);
            const steerDelta = Math.min(dist * eased, maxGentleOffset);
            price = price + dirSign * steerDelta;
          } else if (-dist < tickSize * 1.5) {
            price = price + dirSign * tickSize;
          }
        }
      } else if (dist > 0) {
        const earliestOpenedAt = symActiveTrades.reduce(
          (min, t) => (t.openedAt > 0 && t.openedAt < min ? t.openedAt : min),
          Number.POSITIVE_INFINITY
        );
        const latestOpenedAt = symActiveTrades.reduce((max, t) => Math.max(max, t.openedAt), 0);
        const resolvedEarliest = Number.isFinite(earliestOpenedAt) ? earliestOpenedAt : evalMs - 15_000;
        const tradeDurationMs = Math.max(
          5_000,
          (exposure.soonestExpiryMs ?? evalMs + 15_000) - resolvedEarliest
        );
        const elapsedSinceLatest = latestOpenedAt > 0 ? Math.max(0, evalMs - latestOpenedAt) : 6_000;
        const entryRamp = Math.min(1, Math.max(0.03, elapsedSinceLatest / 5_000));
        const lifeProgress = Math.max(
          0,
          Math.min(1, 1 - Math.max(200, msLeft) / Math.min(60_000, Math.max(8_000, tradeDurationMs)))
        );
        const finalApproach = msLeft <= 15_000 ? 1 - Math.max(0, msLeft - 1_200) / 13_800 : 0;
        const combinedProgress = Math.max(lifeProgress, finalApproach);
        const urgency = entryRamp * (0.30 + 0.86 * Math.pow(combinedProgress, 0.82));
        const maxSteerOffset =
          normalCandleBody *
          (0.85 + strength * 0.28) *
          (0.14 + 5.2 * entryRamp * Math.pow(combinedProgress, 0.72));
        const steerDelta = Math.min(dist * Math.min(1.08, urgency), maxSteerOffset);
        price = price + dirSign * steerDelta;
      } else {
        const extraMargin = -dist;
        if (extraMargin < clearanceGuard * 0.2) {
          price = price + dirSign * tickSize * 1.5;
        }
      }
    }
  }

  return roundToDecimals(Math.max(tickSize * 10, price), decimals);
}

const CLOSED_15S_CANDLE_CACHE_LIMIT = 24_000;
const cacheClosed15sCandle = new Map<string, DeterministicCandle>();

function buildSingle15sCandle(
  symbol: AssetSymbol,
  bar15sIdx: number,
  evalMs: number,
  control: OtcMarketControl,
  activeTrades: readonly ActiveTrade[]
): DeterministicCandle {
  const barStartMs = bar15sIdx * SEC_15S * 1000;
  const barEndMs = barStartMs + SEC_15S * 1000;
  const isForming = evalMs >= barStartMs && evalMs < barEndMs;

  const hasOverlappingSteeredTrade =
    control.enabled !== false &&
    (control.controlMode !== 'NEUTRAL' || isUpDownModeEnabled(control)) &&
    activeTrades.some(
      (t) =>
        t.symbol === symbol &&
        t.openedAt < barEndMs &&
        (!(typeof t.expiresAt === 'number' && Number.isFinite(t.expiresAt)) || t.expiresAt > barStartMs)
    );

  const closedCacheKey =
    !isForming && !hasOverlappingSteeredTrade
      ? `${symbol}|${buildOtcControlSignature(control)}|${bar15sIdx}`
      : null;

  if (closedCacheKey !== null) {
    const cached = cacheClosed15sCandle.get(closedCacheKey);
    if (cached) {
      return { ...cached };
    }
  }

  const asset = ASSET_MAP[symbol];
  const decimals = asset.decimals;
  const tickSize = Math.pow(10, -decimals);
  const pts = getIntrabarSubPoints15s(symbol, bar15sIdx, control);

  const open = hasOverlappingSteeredTrade
    ? computeDeterministicOtcPrice({ symbol, nowMs: barStartMs, control, activeTrades })
    : roundToDecimals(Math.max(tickSize * 10, pts[0]), decimals);
  const { normalCandleBody } = getQuotexTickBounds(decimals, open);
  const wickVol = Math.max(tickSize * 2, normalCandleBody * 0.78);

  if (!isForming) {
    const close = hasOverlappingSteeredTrade
      ? computeDeterministicOtcPrice({ symbol, nowMs: barEndMs - 10, control, activeTrades })
      : roundToDecimals(Math.max(tickSize * 10, pts[SUBTICKS_PER_15S]), decimals);
    let rawHigh = Math.max(open, close);
    let rawLow = Math.min(open, close);
    for (let s = 1; s < SUBTICKS_PER_15S; s += 1) {
      if (pts[s] > rawHigh) rawHigh = pts[s];
      if (pts[s] < rawLow) rawLow = pts[s];
    }
    const clamped = clampCandleWicks({
      open,
      close,
      rawHigh,
      rawLow,
      vol: wickVol,
      tickSize,
    });
    const completed: DeterministicCandle = {
      time: bar15sIdx * SEC_15S,
      open,
      high: Math.max(open, close, roundToDecimals(clamped.high, decimals)),
      low: Math.min(open, close, roundToDecimals(clamped.low, decimals)),
      close,
      volume: Math.round(45 + hashUnit(getDeterministicSymbolSeed(symbol), 909, bar15sIdx) * 130),
    };
    if (closedCacheKey !== null) {
      if (cacheClosed15sCandle.size >= CLOSED_15S_CANDLE_CACHE_LIMIT) {
        const oldestKey = cacheClosed15sCandle.keys().next().value;
        if (oldestKey !== undefined) cacheClosed15sCandle.delete(oldestKey);
      }
      cacheClosed15sCandle.set(closedCacheKey, completed);
      return { ...completed };
    }
    return completed;
  }

  // Currently forming bar: evaluate up to evalMs identically to live 250ms ticks with bounded wicks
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
  const clamped = clampCandleWicks({
    open,
    close: currentLive,
    rawHigh,
    rawLow,
    vol: wickVol,
    tickSize,
  });

  return {
    time: bar15sIdx * SEC_15S,
    open,
    high: Math.max(open, currentLive, roundToDecimals(clamped.high, decimals)),
    low: Math.min(open, currentLive, roundToDecimals(Math.max(tickSize * 10, clamped.low), decimals)),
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

function getDeterministic1sRawPoint(
  symbol: AssetSymbol,
  sec: number,
  control: OtcMarketControl
): number {
  const bar15sIdx = Math.floor(sec / SEC_15S);
  const sub = sec - bar15sIdx * SEC_15S;
  const pts = getIntrabarSubPoints15s(symbol, bar15sIdx, control);
  return pts[Math.max(0, Math.min(SUBTICKS_PER_15S, sub))];
}

function buildSingleSub15sCandle(
  symbol: AssetSymbol,
  bucketStartSec: number,
  intervalSeconds: number,
  evalMs: number,
  control: OtcMarketControl,
  activeTrades: readonly ActiveTrade[]
): DeterministicCandle {
  const decimals = ASSET_MAP[symbol].decimals;
  const tickSize = Math.pow(10, -decimals);
  const barStartMs = bucketStartSec * 1000;
  const barEndMs = (bucketStartSec + intervalSeconds) * 1000;
  const isForming = evalMs >= barStartMs && evalMs < barEndMs;

  const hasOverlappingSteeredTrade =
    control.enabled !== false &&
    (control.controlMode !== 'NEUTRAL' || isUpDownModeEnabled(control)) &&
    activeTrades.some(
      (t) =>
        t.symbol === symbol &&
        t.openedAt < barEndMs &&
        (!(typeof t.expiresAt === 'number' && Number.isFinite(t.expiresAt)) || t.expiresAt > barStartMs)
    );

  const open = hasOverlappingSteeredTrade
    ? computeDeterministicOtcPrice({ symbol, nowMs: barStartMs, control, activeTrades })
    : roundToDecimals(Math.max(tickSize * 10, getDeterministic1sRawPoint(symbol, bucketStartSec, control)), decimals);

  const evalSec = Math.floor(evalMs / 1000);
  const lastSampleSec = isForming
    ? Math.max(bucketStartSec, Math.min(bucketStartSec + intervalSeconds - 1, evalSec))
    : bucketStartSec + intervalSeconds;

  const close = isForming
    ? computeDeterministicOtcPrice({ symbol, nowMs: evalMs, control, activeTrades })
    : hasOverlappingSteeredTrade
      ? computeDeterministicOtcPrice({ symbol, nowMs: barEndMs - 10, control, activeTrades })
      : roundToDecimals(
          Math.max(tickSize * 10, getDeterministic1sRawPoint(symbol, bucketStartSec + intervalSeconds, control)),
          decimals
        );

  let rawHigh = Math.max(open, close);
  let rawLow = Math.min(open, close);
  for (let s = bucketStartSec + 1; s < lastSampleSec; s += 1) {
    const p = hasOverlappingSteeredTrade
      ? computeDeterministicOtcPrice({ symbol, nowMs: s * 1000, control, activeTrades })
      : getDeterministic1sRawPoint(symbol, s, control);
    if (p > rawHigh) rawHigh = p;
    if (p < rawLow) rawLow = p;
  }

  const symSeed = getDeterministicSymbolSeed(symbol);
  const bucketIdx = Math.floor(bucketStartSec / intervalSeconds);
  return {
    time: bucketStartSec,
    open,
    high: Math.max(open, close, roundToDecimals(rawHigh, decimals)),
    low: Math.min(open, close, roundToDecimals(Math.max(tickSize * 10, rawLow), decimals)),
    close,
    volume: Math.round(18 + hashUnit(symSeed, 911, bucketIdx) * 55),
  };
}

function buildDeterministicHigherTfFormingBar(
  symbol: AssetSymbol,
  currentBucketSec: number,
  intervalSeconds: number,
  evalMs: number,
  control: OtcMarketControl,
  activeTrades: readonly ActiveTrade[]
): DeterministicCandle {
  const decimals = ASSET_MAP[symbol].decimals;
  const tickSize = Math.pow(10, -decimals);
  const symSeed = getDeterministicSymbolSeed(symbol);
  const barStartMs = currentBucketSec * 1000;
  const hasOverlappingSteeredTrade =
    control.enabled !== false &&
    (control.controlMode !== 'NEUTRAL' || isUpDownModeEnabled(control)) &&
    activeTrades.some(
      (t) =>
        t.symbol === symbol &&
        t.openedAt < evalMs &&
        (!(typeof t.expiresAt === 'number' && Number.isFinite(t.expiresAt)) || t.expiresAt > barStartMs)
    );

  const open = hasOverlappingSteeredTrade
    ? computeDeterministicOtcPrice({ symbol, nowMs: barStartMs, control, activeTrades })
    : roundToDecimals(
        Math.max(tickSize * 10, getBase15sEndpointWithControl(symbol, Math.floor(currentBucketSec / SEC_15S), control)),
        decimals
      );
  const close = computeDeterministicOtcPrice({ symbol, nowMs: evalMs, control, activeTrades });
  let high = Math.max(open, close);
  let low = Math.min(open, close);

  const elapsedSec = Math.max(0, Math.floor(evalMs / 1000) - currentBucketSec);
  const stride15s = Math.max(1, Math.ceil(elapsedSec / SEC_15S / 64));
  const start15s = Math.floor(currentBucketSec / SEC_15S);
  const end15s = Math.floor(evalMs / (SEC_15S * 1000));
  for (let idx = start15s; idx <= end15s; idx += stride15s) {
    const p = roundToDecimals(Math.max(tickSize * 10, getBase15sEndpointWithControl(symbol, idx, control)), decimals);
    if (p > high) high = p;
    if (p < low) low = p;
  }

  return {
    time: currentBucketSec,
    open,
    high,
    low,
    close,
    volume: Math.round(
      Math.max(40, (intervalSeconds / 60) * (12 + hashUnit(symSeed, 919, Math.floor(currentBucketSec / intervalSeconds)) * 18))
    ),
  };
}

function buildDeterministicHigherTfCandles(
  symbol: AssetSymbol,
  intervalSeconds: number,
  count: number,
  evalMs: number,
  control: OtcMarketControl,
  activeTrades: readonly ActiveTrade[]
): DeterministicCandle[] {
  const safeCount = Math.max(10, count);
  const currentBucketSec = Math.floor(evalMs / 1000 / intervalSeconds) * intervalSeconds;
  const forming = buildDeterministicHigherTfFormingBar(
    symbol,
    currentBucketSec,
    intervalSeconds,
    evalMs,
    control,
    activeTrades
  );

  const asset = ASSET_MAP[symbol];
  const decimals = asset.decimals;
  const tickSize = Math.pow(10, -decimals);
  const symSeed = getDeterministicSymbolSeed(symbol);
  const { normalCandleBody } = getQuotexTickBounds(decimals, forming.open);
  const sizeScale = getCandleSizeConfig(control.candleSizeMode).bodyScale;
  const stepScale = Math.min(24, Math.sqrt(intervalSeconds / 60)) * sizeScale;
  const baseBody = Math.max(tickSize * 4, normalCandleBody * stepScale * 0.62);

  // Walk backwards from forming.open so history is strictly deterministic & seamlessly anchored
  // with zero minute-by-minute loop overhead on 10m..1d timeframes.
  const closedCount = safeCount - 1;
  const bars: DeterministicCandle[] = new Array(safeCount);
  bars[safeCount - 1] = forming;
  let nextOpen = forming.open;

  for (let i = closedCount - 1; i >= 0; i -= 1) {
    const barTime = currentBucketSec - (closedCount - i) * intervalSeconds;
    const bIdx = Math.floor(barTime / intervalSeconds);
    const hDir = hashUnit(symSeed, 2111, bIdx) * 2 - 1;
    const hWave = Math.sin(bIdx * 0.27 + symSeed * 0.7) * 0.45 + Math.cos(bIdx * 0.09 + symSeed) * 0.3;
    const hMag = 0.28 + hashUnit(symSeed, 2113, bIdx) * 1.12;
    const delta = (hDir * 0.68 + hWave * 0.32) * baseBody * hMag;
    const close = roundToDecimals(Math.max(tickSize * 10, nextOpen), decimals);
    const open = roundToDecimals(Math.max(tickSize * 10, close - delta), decimals);
    const bodyTop = Math.max(open, close);
    const bodyBot = Math.min(open, close);
    const wickBudget = Math.max(tickSize * 2, Math.abs(close - open) * 0.45 + baseBody * 0.22);
    const rawHigh = bodyTop + hashUnit(symSeed, 2117, bIdx) * wickBudget;
    const rawLow = Math.max(tickSize * 10, bodyBot - hashUnit(symSeed, 2119, bIdx) * wickBudget);
    bars[i] = {
      time: barTime,
      open,
      high: Math.max(bodyTop, roundToDecimals(rawHigh, decimals)),
      low: Math.min(bodyBot, roundToDecimals(rawLow, decimals)),
      close,
      volume: Math.round(Math.max(40, (intervalSeconds / 60) * (12 + hashUnit(symSeed, 919, bIdx) * 18))),
    };
    nextOpen = open;
  }

  return bars;
}

export function buildDeterministicOtcCandles(params: {
  symbol: AssetSymbol;
  timeframe: Timeframe;
  count?: number;
  nowMs?: number;
  control: OtcMarketControl;
  activeTrades?: readonly ActiveTrade[];
}): DeterministicCandle[] {
  const { symbol, timeframe, count = 160, nowMs = Date.now(), control, activeTrades = [] } = params;
  const intervalSeconds = getTimeframeSeconds(timeframe);
  const evalMs = resolveDeterministicOtcEffectiveMs(nowMs, control);
  const safeCount = Math.max(10, count);

  if (intervalSeconds < SEC_15S) {
    const currentBucketSec = Math.floor(evalMs / 1000 / intervalSeconds) * intervalSeconds;
    const startBucketSec = currentBucketSec - (safeCount - 1) * intervalSeconds;
    const out: DeterministicCandle[] = [];
    for (let t = startBucketSec; t <= currentBucketSec; t += intervalSeconds) {
      out.push(buildSingleSub15sCandle(symbol, t, intervalSeconds, evalMs, control, activeTrades));
    }
    return out;
  }

  if (intervalSeconds > 300) {
    return buildDeterministicHigherTfCandles(symbol, intervalSeconds, safeCount, evalMs, control, activeTrades);
  }

  const currentBucketSec = Math.floor(evalMs / 1000 / intervalSeconds) * intervalSeconds;
  const startBucketSec = currentBucketSec - (safeCount - 1) * intervalSeconds;

  const first15sIdx = Math.floor(startBucketSec / SEC_15S);
  const last15sIdx = Math.floor(evalMs / (SEC_15S * 1000));

  const bars15s: DeterministicCandle[] = [];
  for (let idx = first15sIdx; idx <= last15sIdx; idx += 1) {
    bars15s.push(buildSingle15sCandle(symbol, idx, evalMs, control, activeTrades));
  }

  return aggregateDeterministic15sBars(bars15s, intervalSeconds).slice(-safeCount);
}

export function computeDeterministicOtcLiveBar(params: {
  symbol: AssetSymbol;
  timeframe: Timeframe;
  nowMs?: number;
  control: OtcMarketControl;
  activeTrades?: readonly ActiveTrade[];
}): DeterministicCandle {
  const { symbol, timeframe, nowMs = Date.now(), control, activeTrades = [] } = params;
  const intervalSeconds = getTimeframeSeconds(timeframe);
  const evalMs = resolveDeterministicOtcEffectiveMs(nowMs, control);
  const currentBucketSec = Math.floor(evalMs / 1000 / intervalSeconds) * intervalSeconds;

  if (intervalSeconds < SEC_15S) {
    return buildSingleSub15sCandle(symbol, currentBucketSec, intervalSeconds, evalMs, control, activeTrades);
  }

  if (intervalSeconds > 300) {
    return buildDeterministicHigherTfFormingBar(
      symbol,
      currentBucketSec,
      intervalSeconds,
      evalMs,
      control,
      activeTrades
    );
  }

  const first15sIdx = Math.floor(currentBucketSec / SEC_15S);
  const last15sIdx = Math.floor(evalMs / (SEC_15S * 1000));

  const bars15s: DeterministicCandle[] = [];
  for (let idx = first15sIdx; idx <= last15sIdx; idx += 1) {
    bars15s.push(buildSingle15sCandle(symbol, idx, evalMs, control, activeTrades));
  }

  const aggregated = aggregateDeterministic15sBars(bars15s, intervalSeconds);
  return aggregated[aggregated.length - 1] ?? buildSingle15sCandle(symbol, last15sIdx, evalMs, control, activeTrades);
}

