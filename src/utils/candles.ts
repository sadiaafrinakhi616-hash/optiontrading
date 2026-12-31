export type ChartStyle = 'area' | 'candles' | 'bars' | 'heiken_ashi';

export interface Candle {
  time: number; // UTC seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export function computeNextHeikenAshiBar(
  rawBar: Candle,
  prevHaBar: Candle | null
): Candle {
  const haClose = (rawBar.open + rawBar.high + rawBar.low + rawBar.close) / 4;
  const haOpen = prevHaBar
    ? (prevHaBar.open + prevHaBar.close) / 2
    : (rawBar.open + rawBar.close) / 2;
  const haHigh = Math.max(rawBar.high, haOpen, haClose);
  const haLow = Math.min(rawBar.low, haOpen, haClose);
  return {
    time: rawBar.time,
    open: haOpen,
    high: haHigh,
    low: haLow,
    close: haClose,
    volume: rawBar.volume,
  };
}

export function computeHeikenAshiCandles(candles: readonly Candle[]): Candle[] {
  if (candles.length === 0) return [];
  const result: Candle[] = [];
  let prevHa: Candle | null = null;
  for (const bar of candles) {
    const haBar = computeNextHeikenAshiBar(bar, prevHa);
    result.push(haBar);
    prevHa = haBar;
  }
  return result;
}


export function parseBinanceKlines(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  const candles: Candle[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const openTimeMs = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);
    if (
      !Number.isFinite(openTimeMs) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }
    candles.push({
      time: Math.floor(openTimeMs / 1000),
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    });
  }
  return candles.sort((a, b) => a.time - b.time);
}

export function aggregateCandlesToInterval(candles: Candle[], intervalSeconds: number): Candle[] {
  if (candles.length === 0 || intervalSeconds <= 1) {
    return [...candles].sort((a, b) => a.time - b.time);
  }
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const buckets = new Map<number, Candle>();

  for (const c of sorted) {
    const bucketTime = Math.floor(c.time / intervalSeconds) * intervalSeconds;
    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume ?? 0,
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume = (existing.volume ?? 0) + (c.volume ?? 0);
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

export interface MergeCandleOptions {
  enforceContinuousOpen?: boolean;
  authoritative?: boolean;
}

export const DEFAULT_CHART_PAGE_LIMIT = 360;
export const MAX_CLIENT_HISTORY_BARS = 20_000;

/**
 * Merge two sorted candle arrays without discarding older historical bars.
 * Incoming bars take precedence on overlapping timestamps (so live OHLC, gaps,
 * and broker corrections stay exact) while preserving all earlier history.
 */
export function mergeCandleSeries(
  existing: readonly Candle[],
  incoming: readonly Candle[],
  maxBars = MAX_CLIENT_HISTORY_BARS,
  options?: { preferIncoming?: boolean }
): Candle[] {
  if (existing.length === 0 && incoming.length === 0) return [];
  const preferIncoming = Boolean(options?.preferIncoming);
  const byTime = new Map<number, Candle>();
  for (const b of existing) {
    if (
      !b ||
      !Number.isFinite(b.time) ||
      !Number.isFinite(b.open) ||
      !Number.isFinite(b.high) ||
      !Number.isFinite(b.low) ||
      !Number.isFinite(b.close) ||
      b.close <= 0
    ) {
      continue;
    }
    byTime.set(Math.floor(b.time), {
      time: Math.floor(b.time),
      open: b.open,
      high: Math.max(b.high, b.open, b.close),
      low: Math.min(b.low, b.open, b.close),
      close: b.close,
      volume: b.volume ?? 0,
    });
  }
  for (const b of incoming) {
    if (
      !b ||
      !Number.isFinite(b.time) ||
      !Number.isFinite(b.open) ||
      !Number.isFinite(b.high) ||
      !Number.isFinite(b.low) ||
      !Number.isFinite(b.close) ||
      b.close <= 0
    ) {
      continue;
    }
    const t = Math.floor(b.time);
    const prev = byTime.get(t);
    const incomingVol = b.volume ?? 0;
    const prevVol = prev?.volume ?? 0;
    // Preserve authoritative bar with real tick volume over a quote-only volume:0 placeholder
    // unless caller explicitly marks incoming bars as authoritative (e.g. fresh real FX snapshot).
    if (!preferIncoming && prev && prevVol > 0 && incomingVol === 0) {
      continue;
    }
    byTime.set(t, {
      time: t,
      open: b.open,
      high: Math.max(b.high, b.open, b.close),
      low: Math.min(b.low, b.open, b.close),
      close: b.close,
      volume: incomingVol > 0 ? incomingVol : preferIncoming ? incomingVol : prevVol,
    });
  }
  const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return maxBars > 0 && merged.length > maxBars ? merged.slice(-maxBars) : merged;
}

/**
 * Slice a candle array for initial load or Quotex-style lazy scroll-back pagination.
 * When `before` is supplied, returns up to `limit` candles strictly older than `before`.
 */
export function sliceCandlePage(
  allCandles: readonly Candle[],
  options?: { limit?: number; before?: number }
): { candles: Candle[]; hasMore: boolean } {
  const safeLimit =
    typeof options?.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
      ? Math.min(Math.floor(options.limit), 2000)
      : DEFAULT_CHART_PAGE_LIMIT;
  const before =
    typeof options?.before === 'number' && Number.isFinite(options.before) && options.before > 0
      ? Math.floor(options.before)
      : null;

  if (allCandles.length === 0) {
    return { candles: [], hasMore: false };
  }

  let endIdx = allCandles.length;
  if (before !== null) {
    // Binary search first candle with time >= before
    let lo = 0;
    let hi = allCandles.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (allCandles[mid].time < before) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    endIdx = lo;
  }

  if (endIdx <= 0) {
    return { candles: [], hasMore: false };
  }

  const startIdx = Math.max(0, endIdx - safeLimit);
  return {
    candles: allCandles.slice(startIdx, endIdx),
    hasMore: startIdx > 0,
  };
}

function barsOhlcEqual(a: Candle, b: Candle): boolean {
  return (
    a.time === b.time &&
    a.open === b.open &&
    a.high === b.high &&
    a.low === b.low &&
    a.close === b.close
  );
}

/**
 * Reconcile authoritative Real FX live updates (the finalized previous bar and current forming bar)
 * verbatim so real gap-up/gap-down opens, wicks, and closing ticks always match TradingView
 * without requiring a page refresh.
 */
export function reconcileRealBarPair(
  candles: Candle[],
  prevBar: Candle | null | undefined,
  currentBar: Candle
): { candles: Candle[]; changed: boolean; needsFullSync: boolean; isNewCandle: boolean } {
  if (candles.length === 0) {
    const seeded =
      prevBar &&
      Number.isFinite(prevBar.time) &&
      Number.isFinite(prevBar.open) &&
      Number.isFinite(prevBar.high) &&
      Number.isFinite(prevBar.low) &&
      Number.isFinite(prevBar.close) &&
      prevBar.close > 0 &&
      prevBar.high >= prevBar.low &&
      prevBar.time < currentBar.time
        ? [prevBar, currentBar]
        : [currentBar];
    return {
      candles: seeded,
      changed: true,
      needsFullSync: seeded.length > 1,
      isNewCandle: true,
    };
  }

  let next = candles;
  let changed = false;
  let needsFullSync = false;

  // 1. Patch the finalized previous candle (or matching recent historical slot) verbatim if changed
  if (
    prevBar &&
    Number.isFinite(prevBar.time) &&
    Number.isFinite(prevBar.open) &&
    Number.isFinite(prevBar.high) &&
    Number.isFinite(prevBar.low) &&
    Number.isFinite(prevBar.close) &&
    prevBar.close > 0 &&
    prevBar.high >= prevBar.low &&
    prevBar.time < currentBar.time
  ) {
    const lastIdx = next.length - 1;
    let matchIdx = -1;
    for (let i = lastIdx; i >= Math.max(0, lastIdx - 4); i -= 1) {
      if (next[i].time === prevBar.time) {
        matchIdx = i;
        break;
      }
    }
    if (matchIdx >= 0 && !barsOhlcEqual(next[matchIdx], prevBar)) {
      const existingVol = next[matchIdx].volume ?? 0;
      const incomingVol = prevBar.volume ?? 0;
      // Never let a quote-only fallback bar (volume: 0) overwrite an authoritative bar with real tick volume.
      if (!(existingVol > 0 && incomingVol === 0)) {
        const existingBar = next[matchIdx];
        const preserveExistingWicks = existingVol > 0 && incomingVol > 0;
        const isStalePacket = preserveExistingWicks && incomingVol < existingVol;
        const mergedOpen = isStalePacket ? existingBar.open : prevBar.open;
        const mergedClose = isStalePacket ? existingBar.close : prevBar.close;
        const mergedHigh = preserveExistingWicks
          ? Math.max(existingBar.high, prevBar.high, mergedOpen, mergedClose)
          : Math.max(prevBar.high, prevBar.open, prevBar.close);
        const mergedLow = preserveExistingWicks
          ? Math.min(existingBar.low, prevBar.low, mergedOpen, mergedClose)
          : Math.min(prevBar.low, prevBar.open, prevBar.close);
        const mergedBar: Candle = {
          time: prevBar.time,
          open: mergedOpen,
          high: mergedHigh,
          low: mergedLow,
          close: mergedClose,
          volume: isStalePacket ? existingVol : (prevBar.volume ?? existingBar.volume),
        };
        if (!barsOhlcEqual(existingBar, mergedBar)) {
          if (next === candles) next = candles.slice();
          next[matchIdx] = mergedBar;
          changed = true;
          if (matchIdx < lastIdx) {
            needsFullSync = true;
          }
        }
      }
    } else if (matchIdx < 0 && prevBar.time > next[lastIdx].time) {
      if (next === candles) next = candles.slice();
      next.push({
        time: prevBar.time,
        open: prevBar.open,
        high: Math.max(prevBar.high, prevBar.open, prevBar.close),
        low: Math.min(prevBar.low, prevBar.open, prevBar.close),
        close: prevBar.close,
        volume: prevBar.volume ?? 0,
      });
      changed = true;
      needsFullSync = true;
    }
  }

  // 2. Merge the authoritative current forming candle verbatim (preserving real gap-up/gap-down open)
  const last = next[next.length - 1];
  const isNewCandle = currentBar.time > last.time;
  if (currentBar.time === last.time) {
    const existingVol = last.volume ?? 0;
    const incomingVol = currentBar.volume ?? 0;
    // Never let a stale volume:0 fallback overwrite an authoritative forming candle with real tick volume.
    if (!barsOhlcEqual(last, currentBar) && !(existingVol > 0 && incomingVol === 0)) {
      const preserveExistingWicks = existingVol > 0 && incomingVol > 0;
      const isStalePacket = preserveExistingWicks && incomingVol < existingVol;
      const mergedOpen = isStalePacket ? last.open : currentBar.open;
      const mergedClose = isStalePacket ? last.close : currentBar.close;
      const mergedHigh = preserveExistingWicks
        ? Math.max(last.high, currentBar.high, mergedOpen, mergedClose)
        : Math.max(currentBar.high, currentBar.open, currentBar.close);
      const mergedLow = preserveExistingWicks
        ? Math.min(last.low, currentBar.low, mergedOpen, mergedClose)
        : Math.min(currentBar.low, currentBar.open, currentBar.close);
      const mergedBar: Candle = {
        time: currentBar.time,
        open: mergedOpen,
        high: mergedHigh,
        low: mergedLow,
        close: mergedClose,
        volume: isStalePacket ? existingVol : (currentBar.volume ?? last.volume),
      };
      if (!barsOhlcEqual(last, mergedBar)) {
        if (next === candles) next = candles.slice();
        next[next.length - 1] = mergedBar;
        changed = true;
      }
    }
  } else if (isNewCandle) {
    if (next === candles) next = candles.slice();
    next.push({
      time: currentBar.time,
      open: currentBar.open,
      high: Math.max(currentBar.high, currentBar.open, currentBar.close),
      low: Math.min(currentBar.low, currentBar.open, currentBar.close),
      close: currentBar.close,
      volume: currentBar.volume ?? 0,
    });
    changed = true;
  }

  return { candles: next, changed, needsFullSync, isNewCandle };
}

export function mergeCandleBar(
  candles: Candle[],
  bar: Candle,
  options?: MergeCandleOptions
): Candle[] {
  if (candles.length === 0) return [bar];
  const last = candles[candles.length - 1];
  const continuous = Boolean(options?.enforceContinuousOpen);
  const authoritative = Boolean(options?.authoritative);

  if (bar.time === last.time) {
    const next = candles.slice();
    const open = continuous ? last.open : bar.open;
    const close = bar.close;
    const high =
      authoritative && !continuous
        ? Math.max(bar.high, open, close)
        : continuous
          ? Math.max(open, close, bar.high)
          : Math.max(bar.high, open, close);
    const low =
      authoritative && !continuous
        ? Math.min(bar.low, open, close)
        : continuous
          ? Math.min(open, close, bar.low)
          : Math.min(bar.low, open, close);
    next[next.length - 1] = {
      time: bar.time,
      open,
      high,
      low,
      close,
      volume: bar.volume ?? last.volume,
    };
    return next;
  }

  if (bar.time > last.time) {
    if (continuous) {
      const open = last.close;
      const close = bar.close;
      return [
        ...candles,
        {
          time: bar.time,
          open,
          high: Math.max(open, close, bar.high),
          low: Math.min(open, close, bar.low),
          close,
          volume: bar.volume ?? 0,
        },
      ];
    }
    return [...candles, bar];
  }

  return candles;
}

export function mergeLiveTickIntoCandles(
  candles: Candle[],
  price: number,
  timestampMs: number,
  intervalSeconds: number
): { candles: Candle[]; updatedBar: Candle } {
  const bucketTime = Math.floor(timestampMs / 1000 / intervalSeconds) * intervalSeconds;
  if (candles.length === 0) {
    const firstBar: Candle = {
      time: bucketTime,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: 0,
    };
    return { candles: [firstBar], updatedBar: firstBar };
  }

  const last = candles[candles.length - 1];
  if (bucketTime === last.time) {
    const updatedBar: Candle = {
      time: last.time,
      open: last.open,
      high: Math.max(last.high, price),
      low: Math.min(last.low, price),
      close: price,
      volume: last.volume ?? 0,
    };
    const next = candles.slice();
    next[next.length - 1] = updatedBar;
    return { candles: next, updatedBar };
  }

  if (bucketTime > last.time) {
    const updatedBar: Candle = {
      time: bucketTime,
      open: last.close,
      high: Math.max(last.close, price),
      low: Math.min(last.close, price),
      close: price,
      volume: 0,
    };
    return { candles: [...candles, updatedBar], updatedBar };
  }

  return { candles, updatedBar: last };
}

function roundDecimal(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function mergeLiveTickIntoOtcCandles(params: {
  candles: Candle[];
  price: number;
  timestampMs: number;
  intervalSeconds: number;
  decimals: number;
  maxWickExtension: number;
}): { candles: Candle[]; updatedBar: Candle } {
  const { candles, price, timestampMs, intervalSeconds, decimals, maxWickExtension } = params;
  const tickSize = Math.pow(10, -decimals);
  const bucketTime = Math.floor(timestampMs / 1000 / intervalSeconds) * intervalSeconds;
  const roundedPrice = roundDecimal(Math.max(tickSize * 10, price), decimals);

  const buildClampedBar = (
    time: number,
    open: number,
    close: number,
    rawHigh: number,
    rawLow: number,
    volume: number
  ): Candle => {
    const bodyTop = Math.max(open, close);
    const bodyBottom = Math.min(open, close);
    const bodySize = bodyTop - bodyBottom;
    const wickCap = Math.max(
      tickSize * 1.5,
      Math.min(maxWickExtension, Math.max(maxWickExtension * 0.55, bodySize * 0.26 + tickSize * 1.2))
    );
    const clampedHigh = roundDecimal(Math.min(Math.max(rawHigh, bodyTop), bodyTop + wickCap), decimals);
    const clampedLow = roundDecimal(
      Math.max(tickSize * 10, Math.max(Math.min(rawLow, bodyBottom), bodyBottom - wickCap)),
      decimals
    );
    return {
      time,
      open: roundDecimal(open, decimals),
      high: Math.max(clampedHigh, roundDecimal(bodyTop, decimals)),
      low: Math.min(clampedLow, roundDecimal(bodyBottom, decimals)),
      close: roundDecimal(close, decimals),
      volume,
    };
  };

  if (candles.length === 0) {
    const firstBar: Candle = {
      time: bucketTime,
      open: roundedPrice,
      high: roundedPrice,
      low: roundedPrice,
      close: roundedPrice,
      volume: 0,
    };
    return { candles: [firstBar], updatedBar: firstBar };
  }

  const last = candles[candles.length - 1];
  if (bucketTime === last.time) {
    const updatedBar = buildClampedBar(
      last.time,
      last.open,
      roundedPrice,
      Math.max(last.high, roundedPrice),
      Math.min(last.low, roundedPrice),
      last.volume ?? 0
    );
    const next = candles.slice();
    next[next.length - 1] = updatedBar;
    return { candles: next, updatedBar };
  }

  if (bucketTime > last.time) {
    // Strict candle-to-candle continuity: newCandle.open === prevCandle.close
    const open = roundDecimal(last.close, decimals);
    const updatedBar = buildClampedBar(
      bucketTime,
      open,
      roundedPrice,
      Math.max(open, roundedPrice),
      Math.min(open, roundedPrice),
      0
    );
    return { candles: [...candles, updatedBar], updatedBar };
  }

  return { candles, updatedBar: last };
}

/**
 * Maximum relative open-vs-prevClose difference (~0.4–0.6 pip on major FX pairs)
 * treated as broker spread/tick micro-gap noise on visual candle rendering.
 * Larger real gaps and candle wicks are preserved verbatim.
 */
export const MAX_REAL_MICRO_GAP_RATIO = 0.00004;

export function smoothRealMicroGapBar(
  prevClose: number | null | undefined,
  bar: Candle,
  maxGapRatio = MAX_REAL_MICRO_GAP_RATIO
): Candle {
  if (
    typeof prevClose !== 'number' ||
    !Number.isFinite(prevClose) ||
    prevClose <= 0 ||
    !Number.isFinite(bar.open) ||
    !Number.isFinite(bar.close)
  ) {
    return bar;
  }
  const diffRatio = Math.abs(bar.open - prevClose) / prevClose;
  if (diffRatio === 0 || diffRatio > maxGapRatio) {
    return bar;
  }
  return {
    ...bar,
    open: prevClose,
    high: Math.max(bar.high, prevClose, bar.close),
    low: Math.min(bar.low, prevClose, bar.close),
  };
}

export function smoothRealMicroGapCandles(
  candles: readonly Candle[],
  maxGapRatio = MAX_REAL_MICRO_GAP_RATIO
): Candle[] {
  if (candles.length <= 1) {
    return candles.slice();
  }
  const out: Candle[] = new Array(candles.length);
  out[0] = candles[0];
  for (let i = 1; i < candles.length; i += 1) {
    out[i] = smoothRealMicroGapBar(out[i - 1].close, candles[i], maxGapRatio);
  }
  return out;
}
