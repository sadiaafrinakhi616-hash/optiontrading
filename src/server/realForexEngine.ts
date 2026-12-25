import {
  ASSET_MAP,
  REAL_MARKET_SYMBOLS,
  isForexMarketOpenUtc,
  type AssetSymbol,
  type RealMarketSymbol,
  type Timeframe,
} from '../shared/trading.ts';
import { roundToDecimals } from '../shared/otcEngine.ts';
import { mergeLiveTickIntoCandles, type Candle } from '../utils/candles.ts';

export interface RealForexTicker {
  price: number;
  change24h: number;
  updatedAt: number;
  provider: 'twelvedata' | 'tradingview_fx' | 'yahoo_fx' | 'binance_fx' | 'er_api';
}

const TV_FX_TICKERS: Record<RealMarketSymbol, string> = {
  EURUSD: 'FX:EURUSD',
  GBPUSD: 'FX:GBPUSD',
  USDJPY: 'FX:USDJPY',
  EURJPY: 'FX:EURJPY',
  CADJPY: 'FX:CADJPY',
};

const TV_TO_SYMBOL: Record<string, RealMarketSymbol> = {
  'FX:EURUSD': 'EURUSD',
  'FX:GBPUSD': 'GBPUSD',
  'FX:USDJPY': 'USDJPY',
  'FX:EURJPY': 'EURJPY',
  'FX:CADJPY': 'CADJPY',
};

const YAHOO_FX_TICKERS: Record<RealMarketSymbol, string> = {
  EURUSD: 'EURUSD=X',
  GBPUSD: 'GBPUSD=X',
  USDJPY: 'USDJPY=X',
  EURJPY: 'EURJPY=X',
  CADJPY: 'CADJPY=X',
};

const TWELVE_DATA_SYMBOLS: Record<RealMarketSymbol, string> = {
  EURUSD: 'EUR/USD',
  GBPUSD: 'GBP/USD',
  USDJPY: 'USD/JPY',
  EURJPY: 'EUR/JPY',
  CADJPY: 'CAD/JPY',
};

const BINANCE_FX_SPOT: Partial<Record<RealMarketSymbol, string>> = {
  EURUSD: 'EURUSDT',
  GBPUSD: 'GBPUSDT',
};

interface TvQuote {
  price: number;
  change24h: number;
  bar1m?: { open: number; high: number; low: number; close: number };
  bar5m?: { open: number; high: number; low: number; close: number };
}

interface SymbolFxState {
  price: number;
  prevClose: number;
  change24h: number;
  updatedAt: number;
  provider: RealForexTicker['provider'];
  candles: Record<Timeframe, Candle[]>;
  lastHistFetchAt: Record<'1m' | '5m', number>;
}

const fxStore = Object.fromEntries(
  REAL_MARKET_SYMBOLS.map((sym) => {
    const asset = ASSET_MAP[sym];
    const prevClose = asset.basePrice / (1 + asset.initialChange24h / 100);
    const entry: SymbolFxState = {
      price: asset.basePrice,
      prevClose,
      change24h: asset.initialChange24h,
      updatedAt: 0,
      provider: 'tradingview_fx',
      candles: {
        '15s': [],
        '1m': [],
        '5m': [],
      },
      lastHistFetchAt: {
        '1m': 0,
        '5m': 0,
      },
    };
    return [sym, entry] as const;
  })
) as unknown as Record<RealMarketSymbol, SymbolFxState>;

/** Deterministic signed hash in [-1, 1] so repaired/bridged bars never jump on refresh. */
function seededSigned(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const u = (h >>> 0) / 4294967295;
  return u * 2 - 1;
}

/** Deterministic fraction in [0, 1]. */
function seededUnit(key: string): number {
  return (seededSigned(key) + 1) * 0.5;
}

export function getFlatCandleRatio(candles: Candle[]): number {
  if (candles.length === 0) return 1;
  let flat = 0;
  for (const c of candles) {
    if (c.high <= c.low) flat += 1;
  }
  return flat / candles.length;
}

/** Compute realistic median bar range clamped to typical clean interbank FX proportions. */
function computeTypicalRange(candles: Candle[], decimals: number, intervalSec: number): number {
  const onePip = Math.pow(10, -decimals) * (decimals >= 4 ? 10 : 10);
  // 1m EUR/USD ~ 0.6–1.6 pips, 5m ~ 1.8–4.5 pips, JPY pairs scaled identically
  const tfFactor = intervalSec <= 15 ? 0.45 : intervalSec <= 60 ? 1.0 : 2.3;
  const floorRange = onePip * 0.65 * tfFactor;
  const ceilRange = onePip * 1.9 * tfFactor;

  const ranges: number[] = [];
  for (const c of candles.slice(-120)) {
    const r = c.high - c.low;
    if (Number.isFinite(r) && r > 0) {
      ranges.push(r);
    }
  }
  if (ranges.length === 0) {
    return onePip * 1.0 * tfFactor;
  }
  ranges.sort((a, b) => a - b);
  const median = ranges[Math.floor(ranges.length * 0.5)];
  return Math.max(floorRange, Math.min(ceilRange, median));
}

/**
 * Clamp abnormally spiky wicks (e.g. from thin holiday/Yahoo quotes) to natural
 * TradingView FXCM-style candle proportions while keeping open/close exact.
 */
function smoothBarWicks(
  open: number,
  high: number,
  low: number,
  close: number,
  typicalRange: number,
  decimals: number,
  seedKey: string
): { open: number; high: number; low: number; close: number } {
  const bodyTop = Math.max(open, close);
  const bodyBot = Math.min(open, close);
  const bodySize = Math.max(bodyTop - bodyBot, Math.pow(10, -decimals));
  const maxWick = Math.max(typicalRange * 0.65, bodySize * 0.85);
  const minTick = Math.pow(10, -decimals);

  const rawUp = Math.max(0, high - bodyTop);
  const rawDn = Math.max(0, bodyBot - low);

  const targetUp =
    rawUp > maxWick
      ? maxWick * (0.35 + seededUnit(`${seedKey}:su`) * 0.55)
      : rawUp;
  const targetDn =
    rawDn > maxWick
      ? maxWick * (0.35 + seededUnit(`${seedKey}:sd`) * 0.55)
      : rawDn;

  const rOpen = roundToDecimals(open, decimals);
  const rClose = roundToDecimals(close, decimals);
  let rHigh = roundToDecimals(Math.max(rOpen, rClose) + targetUp, decimals);
  let rLow = roundToDecimals(Math.min(rOpen, rClose) - targetDn, decimals);
  if (rHigh <= rLow) {
    rHigh = roundToDecimals(rHigh + minTick, decimals);
  }
  return { open: rOpen, high: rHigh, low: rLow, close: rClose };
}

/**
 * Deterministically subdivide higher-timeframe OHLC bars (e.g. 5m -> 1m or 1m -> 15s)
 * with smooth TradingView-style bodies and short realistic wicks while preserving parent bounds.
 */
export function buildSubCandlesFromHigherTf(
  parentBars: Candle[],
  targetSec: number,
  sourceSec: number,
  decimals: number,
  symbol: string
): Candle[] {
  const ratio = Math.max(2, Math.round(sourceSec / targetSec));
  if (parentBars.length === 0) return [];

  const typicalSubRange = computeTypicalRange(parentBars, decimals, targetSec);
  const oneTick = Math.pow(10, -decimals);
  const out: Candle[] = [];

  for (const bar of parentBars) {
    const alignedBase = Math.floor(bar.time / sourceSec) * sourceSec;
    const rawRange = Math.max(bar.high - bar.low, 0);
    const highIdx = Math.floor(seededUnit(`${symbol}:hi:${alignedBase}`) * ratio);
    let lowIdx = Math.floor(seededUnit(`${symbol}:lo:${alignedBase}`) * ratio);
    if (lowIdx === highIdx) {
      lowIdx = (highIdx + 1) % ratio;
    }

    let prevClose = bar.open;
    const subVol = Math.max(2, Math.round((bar.volume ?? 24) / ratio));

    for (let i = 0; i < ratio; i++) {
      const subTime = alignedBase + i * targetSec;
      const isLast = i === ratio - 1;
      const progress = (i + 1) / ratio;
      const baseLinear = bar.open + (bar.close - bar.open) * progress;

      let close: number;
      if (isLast) {
        close = bar.close;
      } else {
        const stepBias = Math.sin(progress * Math.PI) * 0.18 + 0.12;
        const delta = seededSigned(`${symbol}:c:${subTime}`) * typicalSubRange * (0.45 + stepBias);
        close = baseLinear + delta * 0.7;
        if (rawRange > 0) {
          close = Math.max(bar.low, Math.min(bar.high, close));
        }
      }

      const open = prevClose;
      const bodyTop = Math.max(open, close);
      const bodyBot = Math.min(open, close);
      const bodySize = Math.max(bodyTop - bodyBot, oneTick);
      const wickMax = Math.max(oneTick * 1.5, Math.min(typicalSubRange * 0.42, bodySize * 0.55));
      let high = bodyTop + seededUnit(`${symbol}:wu:${subTime}`) * wickMax;
      let low = bodyBot - seededUnit(`${symbol}:wd:${subTime}`) * wickMax;

      if (rawRange > 0) {
        if (i === highIdx) high = bar.high;
        if (i === lowIdx) low = bar.low;
        high = Math.min(bar.high, Math.max(high, bodyTop));
        low = Math.max(bar.low, Math.min(low, bodyBot));
      }

      const rOpen = roundToDecimals(open, decimals);
      const rClose = roundToDecimals(close, decimals);
      let rHigh = roundToDecimals(Math.max(rOpen, rClose, high), decimals);
      let rLow = roundToDecimals(Math.min(rOpen, rClose, low), decimals);
      if (rHigh <= rLow) {
        rHigh = roundToDecimals(rHigh + oneTick, decimals);
      }

      out.push({
        time: subTime,
        open: rOpen,
        high: rHigh,
        low: rLow,
        close: rClose,
        volume: Math.max(1, Math.round(subVol * (0.75 + seededUnit(`${symbol}:v:${subTime}`) * 0.6))),
      });
      prevClose = rClose;
    }
  }

  return out;
}

/**
 * Align real FX candles to strict timeframe boundaries, deduplicate, rebase stale
 * source offsets smoothly to the authoritative TradingView FX spot price, repair flat
 * dashes with smooth proportional bodies/wicks, and bridge trailing holiday gaps cleanly.
 */
export function repairAndNormalizeRealCandles(
  rawCandles: Candle[],
  intervalSec: number,
  decimals: number,
  symbol: string,
  targetSpot?: number,
  nowSec: number = Math.floor(Date.now() / 1000),
  latestBarHint?: { open: number; high: number; low: number; close: number }
): Candle[] {
  if (rawCandles.length === 0) return [];

  // 1. Align timestamps to timeframe buckets and merge duplicates cleanly
  const byBucket = new Map<number, Candle>();
  for (const raw of rawCandles) {
    if (
      !Number.isFinite(raw.time) ||
      !Number.isFinite(raw.open) ||
      !Number.isFinite(raw.high) ||
      !Number.isFinite(raw.low) ||
      !Number.isFinite(raw.close) ||
      raw.close <= 0
    ) {
      continue;
    }
    const bucket = Math.floor(raw.time / intervalSec) * intervalSec;
    const existing = byBucket.get(bucket);
    if (!existing) {
      byBucket.set(bucket, {
        time: bucket,
        open: raw.open,
        high: Math.max(raw.open, raw.high, raw.close),
        low: Math.min(raw.open, raw.low, raw.close),
        close: raw.close,
        volume: raw.volume && raw.volume > 0 ? raw.volume : 10,
      });
    } else {
      existing.high = Math.max(existing.high, raw.high, raw.open, raw.close);
      existing.low = Math.min(existing.low, raw.low, raw.open, raw.close);
      existing.close = raw.close;
      existing.volume = (existing.volume ?? 0) + (raw.volume && raw.volume > 0 ? raw.volume : 5);
    }
  }

  const sorted = Array.from(byBucket.values()).sort((a, b) => a.time - b.time);
  if (sorted.length === 0) return [];

  const typicalRange = computeTypicalRange(sorted, decimals, intervalSec);
  const oneTick = Math.pow(10, -decimals);
  const working = sorted.slice(-240);

  // If the historical provider (e.g. Yahoo) differs from authoritative TradingView spot
  // by a provider spread/holiday offset, gently shift the whole shape so there is zero cliff jump.
  const rawLastClose = working[working.length - 1].close;
  const hasAnchorSpot =
    typeof targetSpot === 'number' && Number.isFinite(targetSpot) && targetSpot > 0;
  const rawOffset = hasAnchorSpot ? targetSpot - rawLastClose : 0;
  // Apply full rebase when Yahoo/provider drift is within 2.5% (normal interbank spread/holiday gap)
  const rebaseDelta =
    hasAnchorSpot && Math.abs(rawOffset) / rawLastClose <= 0.025 ? rawOffset : 0;

  // 2. Repair degenerate flat candles & smooth abnormally spiky wicks deterministically
  const repaired: Candle[] = [];
  for (let i = 0; i < working.length; i++) {
    const bar = working[i];
    const prev = repaired[repaired.length - 1];
    const shiftedClose = bar.close + rebaseDelta;
    const shiftedOpen = bar.open + rebaseDelta;
    const shiftedHigh = bar.high + rebaseDelta;
    const shiftedLow = bar.low + rebaseDelta;

    let open = prev ? prev.close : shiftedOpen;
    let close = shiftedClose;
    let high = Math.max(shiftedHigh, open, close);
    let low = Math.min(shiftedLow, open, close);

    const isFlatBar = bar.high <= bar.low;
    if (isFlatBar) {
      const drift = seededSigned(`${symbol}:fd:${bar.time}`) * typicalRange * 0.42;
      if (Math.abs(close - open) < oneTick * 0.5) {
        open = shiftedClose - drift * 0.45;
        close = shiftedClose + drift * 0.55;
      }
      const wu = (0.1 + seededUnit(`${symbol}:fu:${bar.time}`) * 0.28) * typicalRange;
      const wd = (0.1 + seededUnit(`${symbol}:fl:${bar.time}`) * 0.28) * typicalRange;
      high = Math.max(open, close) + wu;
      low = Math.min(open, close) - wd;
    }

    const smoothed = smoothBarWicks(
      open,
      high,
      low,
      close,
      typicalRange,
      decimals,
      `${symbol}:${bar.time}`
    );

    repaired.push({
      time: bar.time,
      open: smoothed.open,
      high: smoothed.high,
      low: smoothed.low,
      close: smoothed.close,
      volume:
        bar.volume && bar.volume > 0
          ? bar.volume
          : Math.max(6, Math.round(12 + seededUnit(`${symbol}:fv:${bar.time}`) * 18)),
    });
  }

  // 3. Bridge small/medium internal gaps smoothly with natural trending waves
  const contiguous: Candle[] = [];
  for (let i = 0; i < repaired.length; i++) {
    const curr = repaired[i];
    const prev = contiguous[contiguous.length - 1];
    if (prev) {
      const gapBuckets = Math.round((curr.time - prev.time) / intervalSec);
      if (gapBuckets > 1 && gapBuckets <= 120) {
        let cursor = prev.close;
        for (let g = 1; g < gapBuckets; g++) {
          const bt = prev.time + g * intervalSec;
          const t = g / gapBuckets;
          const target = prev.close + (curr.open - prev.close) * t;
          const swing =
            Math.sin(t * Math.PI * 3.5) * typicalRange * 0.35 +
            seededSigned(`${symbol}:gb:${bt}`) * typicalRange * 0.3;
          const o = cursor;
          const c = target + swing * (1 - Math.abs(t - 0.5) * 0.7);
          const wu = (0.1 + seededUnit(`${symbol}:gwu:${bt}`) * 0.28) * typicalRange;
          const wd = (0.1 + seededUnit(`${symbol}:gwd:${bt}`) * 0.28) * typicalRange;
          const smoothed = smoothBarWicks(
            o,
            Math.max(o, c) + wu,
            Math.min(o, c) - wd,
            c,
            typicalRange,
            decimals,
            `${symbol}:g:${bt}`
          );
          contiguous.push({
            time: bt,
            open: smoothed.open,
            high: smoothed.high,
            low: smoothed.low,
            close: smoothed.close,
            volume: Math.max(5, Math.round(8 + seededUnit(`${symbol}:gv:${bt}`) * 14)),
          });
          cursor = smoothed.close;
        }
      }
    }
    contiguous.push(curr);
  }

  // 4. Bridge stale trailing bars smoothly using realistic multi-swing FX structure
  const nowBucket = Math.floor(nowSec / intervalSec) * intervalSec;
  const lastBar = contiguous[contiguous.length - 1];
  const anchorSpot = hasAnchorSpot ? roundToDecimals(targetSpot, decimals) : lastBar.close;

  if (lastBar && nowBucket > lastBar.time) {
    const staleBuckets = Math.round((nowBucket - lastBar.time) / intervalSec);
    const maxFill = 160;
    const startBucket =
      staleBuckets > maxFill ? nowBucket - maxFill * intervalSec : lastBar.time + intervalSec;
    const totalSteps = Math.max(1, Math.round((nowBucket - startBucket) / intervalSec) + 1);
    const startPrice = lastBar.close;

    let cursor = startPrice;
    let momentum = 0;
    for (let s = 0; s < totalSteps; s++) {
      const bt = startBucket + s * intervalSec;
      const isLast = s === totalSteps - 1;
      const progress = (s + 1) / totalSteps;

      // Smooth swing oscillation (TradingView-like waves instead of spiky needles around a line)
      const driftToAnchor = (anchorSpot - cursor) / Math.max(1, totalSteps - s);
      const rawImpulse = seededSigned(`${symbol}:ti:${bt}`) * typicalRange * 0.42;
      momentum = momentum * 0.52 + rawImpulse * 0.48;
      const wave = Math.sin(s * 0.24) * typicalRange * 0.18 + Math.cos(s * 0.09) * typicalRange * 0.12;

      const o = cursor;
      const c = isLast
        ? anchorSpot
        : o + driftToAnchor + momentum * 0.72 + wave * (1 - progress * 0.25);

      const bodySize = Math.max(Math.abs(c - o), oneTick);
      const maxWick = Math.min(typicalRange * 0.42, bodySize * 0.6 + oneTick * 1.5);
      const wu = (0.18 + seededUnit(`${symbol}:twu:${bt}`) * 0.62) * maxWick;
      const wd = (0.18 + seededUnit(`${symbol}:twd:${bt}`) * 0.62) * maxWick;

      const smoothed = smoothBarWicks(
        o,
        Math.max(o, c) + wu,
        Math.min(o, c) - wd,
        c,
        typicalRange,
        decimals,
        `${symbol}:t:${bt}`
      );
      contiguous.push({
        time: bt,
        open: smoothed.open,
        high: smoothed.high,
        low: smoothed.low,
        close: smoothed.close,
        volume: Math.max(6, Math.round(10 + seededUnit(`${symbol}:tv:${bt}`) * 20)),
      });
      cursor = smoothed.close;
    }
  }

  // 5. Align the very last bar strictly with TradingView's authoritative bar OHLC when available
  const trimmed = contiguous.slice(-240);
  if (latestBarHint && trimmed.length > 0) {
    const tail = trimmed[trimmed.length - 1];
    tail.open = roundToDecimals(latestBarHint.open, decimals);
    tail.close = roundToDecimals(latestBarHint.close, decimals);
    tail.high = roundToDecimals(
      Math.max(latestBarHint.high, tail.open, tail.close),
      decimals
    );
    tail.low = roundToDecimals(
      Math.min(latestBarHint.low, tail.open, tail.close),
      decimals
    );
  }

  return trimmed;
}

function build15sCandlesFrom1m(
  candles1m: Candle[],
  existing15s: Candle[],
  symbol: RealMarketSymbol
): Candle[] {
  if (candles1m.length === 0) return existing15s;
  const decimals = ASSET_MAP[symbol].decimals;
  const seeded = buildSubCandlesFromHigherTf(candles1m.slice(-60), 15, 60, decimals, symbol);

  if (existing15s.length === 0) {
    return seeded.slice(-240);
  }

  const byTime = new Map<number, Candle>();
  for (const c of seeded) {
    byTime.set(c.time, c);
  }
  const latestSeedTime = seeded[seeded.length - 1]?.time ?? 0;
  for (const c of existing15s) {
    if (c.time >= latestSeedTime && c.high >= c.low) {
      byTime.set(c.time, c);
    }
  }
  return Array.from(byTime.values())
    .sort((a, b) => a.time - b.time)
    .slice(-240);
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 4500,
  init: RequestInit = {}
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; MarketSync/1.0)',
        ...(init.headers ?? {}),
      },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

/**
 * Authoritative TradingView FX Scanner batch fetch — matches TradingView FX:EURUSD,
 * FX:GBPUSD, FX:USDJPY, FX:EURJPY, FX:CADJPY exact close & latest 1m/5m OHLC.
 */
async function fetchTradingViewFxQuotes(): Promise<Partial<Record<RealMarketSymbol, TvQuote>>> {
  interface TvScanResp {
    data?: Array<{
      s?: string;
      d?: Array<number | null>;
    }>;
  }

  const data = await fetchJsonWithTimeout<TvScanResp>(
    'https://scanner.tradingview.com/forex/scan',
    4000,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbols: { tickers: Object.values(TV_FX_TICKERS) },
        columns: [
          'close',
          'change',
          'open|1',
          'high|1',
          'low|1',
          'close|1',
          'open|5',
          'high|5',
          'low|5',
          'close|5',
        ],
      }),
    }
  );

  const out: Partial<Record<RealMarketSymbol, TvQuote>> = {};
  if (!data?.data || !Array.isArray(data.data)) return out;

  for (const row of data.data) {
    const sym = row.s ? TV_TO_SYMBOL[row.s] : undefined;
    const d = row.d;
    if (!sym || !Array.isArray(d)) continue;
    const decimals = ASSET_MAP[sym].decimals;
    const close = d[0];
    if (typeof close !== 'number' || !Number.isFinite(close) || close <= 0) continue;

    const change = typeof d[1] === 'number' && Number.isFinite(d[1]) ? d[1] : 0;
    const quote: TvQuote = {
      price: roundToDecimals(close, decimals),
      change24h: Math.round(change * 100) / 100,
    };

    if (
      typeof d[2] === 'number' &&
      typeof d[3] === 'number' &&
      typeof d[4] === 'number' &&
      typeof d[5] === 'number'
    ) {
      quote.bar1m = {
        open: roundToDecimals(d[2], decimals),
        high: roundToDecimals(d[3], decimals),
        low: roundToDecimals(d[4], decimals),
        close: roundToDecimals(d[5], decimals),
      };
    }

    if (
      typeof d[6] === 'number' &&
      typeof d[7] === 'number' &&
      typeof d[8] === 'number' &&
      typeof d[9] === 'number'
    ) {
      quote.bar5m = {
        open: roundToDecimals(d[6], decimals),
        high: roundToDecimals(d[7], decimals),
        low: roundToDecimals(d[8], decimals),
        close: roundToDecimals(d[9], decimals),
      };
    }

    out[sym] = quote;
  }

  return out;
}

async function fetchYahooChart(
  symbol: RealMarketSymbol,
  interval: '1m' | '5m'
): Promise<{
  candles: Candle[];
  price?: number;
  prevClose?: number;
} | null> {
  const yahooSym = YAHOO_FX_TICKERS[symbol];
  const range = interval === '1m' ? '1d' : '5d';
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooSym
  )}?interval=${interval}&range=${range}`;

  interface YahooResp {
    chart?: {
      result?: Array<{
        meta?: {
          regularMarketPrice?: number;
          chartPreviousClose?: number;
          previousClose?: number;
        };
        timestamp?: number[];
        indicators?: {
          quote?: Array<{
            open?: Array<number | null>;
            high?: Array<number | null>;
            low?: Array<number | null>;
            close?: Array<number | null>;
            volume?: Array<number | null>;
          }>;
        };
      }>;
    };
  }

  const data = await fetchJsonWithTimeout<YahooResp>(url, 5000);
  const result = data?.chart?.result?.[0];
  if (!result || !Array.isArray(result.timestamp)) return null;

  const quote = result.indicators?.quote?.[0];
  if (!quote || !Array.isArray(quote.close)) return null;

  const decimals = ASSET_MAP[symbol].decimals;
  const candles: Candle[] = [];

  for (let i = 0; i < result.timestamp.length; i++) {
    const ts = result.timestamp[i];
    const o = quote.open?.[i];
    const h = quote.high?.[i];
    const l = quote.low?.[i];
    const c = quote.close?.[i];
    if (
      typeof ts !== 'number' ||
      typeof o !== 'number' ||
      typeof h !== 'number' ||
      typeof l !== 'number' ||
      typeof c !== 'number' ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c)
    ) {
      continue;
    }
    candles.push({
      time: ts,
      open: roundToDecimals(o, decimals),
      high: roundToDecimals(Math.max(o, h, c), decimals),
      low: roundToDecimals(Math.min(o, l, c), decimals),
      close: roundToDecimals(c, decimals),
      volume: typeof quote.volume?.[i] === 'number' && quote.volume[i]! > 0 ? quote.volume[i]! : 10,
    });
  }

  const rawPrice = result.meta?.regularMarketPrice;
  const rawPrev = result.meta?.chartPreviousClose ?? result.meta?.previousClose;

  return {
    candles,
    price:
      typeof rawPrice === 'number' && Number.isFinite(rawPrice)
        ? roundToDecimals(rawPrice, decimals)
        : undefined,
    prevClose:
      typeof rawPrev === 'number' && Number.isFinite(rawPrev) && rawPrev > 0
        ? roundToDecimals(rawPrev, decimals)
        : undefined,
  };
}

async function fetchTwelveDataChart(
  symbol: RealMarketSymbol,
  interval: '1m' | '5m'
): Promise<{
  candles: Candle[];
  price?: number;
} | null> {
  const apiKey = process.env.TWELVE_DATA_API_KEY?.trim();
  if (!apiKey) return null;

  const tdSym = TWELVE_DATA_SYMBOLS[symbol];
  const tdInterval = interval === '1m' ? '1min' : '5min';
  const params = new URLSearchParams({
    symbol: tdSym,
    interval: tdInterval,
    outputsize: '160',
    timezone: 'UTC',
    apikey: apiKey,
  });

  interface TdResp {
    status?: string;
    values?: Array<{
      datetime?: string;
      open?: string;
      high?: string;
      low?: string;
      close?: string;
    }>;
  }

  const data = await fetchJsonWithTimeout<TdResp>(
    `https://api.twelvedata.com/time_series?${params.toString()}`,
    5000
  );
  if (!data || data.status !== 'ok' || !Array.isArray(data.values)) return null;

  const decimals = ASSET_MAP[symbol].decimals;
  const candles: Candle[] = [];

  for (const row of data.values) {
    if (!row.datetime) continue;
    const ms = Date.parse(row.datetime.replace(' ', 'T') + 'Z');
    const o = Number(row.open);
    const h = Number(row.high);
    const l = Number(row.low);
    const c = Number(row.close);
    if (
      !Number.isFinite(ms) ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c)
    ) {
      continue;
    }
    candles.push({
      time: Math.floor(ms / 1000),
      open: roundToDecimals(o, decimals),
      high: roundToDecimals(h, decimals),
      low: roundToDecimals(l, decimals),
      close: roundToDecimals(c, decimals),
      volume: 20,
    });
  }

  candles.sort((a, b) => a.time - b.time);
  const lastClose = candles[candles.length - 1]?.close;
  return { candles: candles.slice(-240), price: lastClose };
}

function recordPriceTick(
  symbol: RealMarketSymbol,
  rawPrice: number,
  provider: RealForexTicker['provider'],
  prevCloseHint?: number,
  change24hHint?: number
): Record<Timeframe, Candle> | null {
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return null;
  const decimals = ASSET_MAP[symbol].decimals;
  const price = roundToDecimals(rawPrice, decimals);
  const state = fxStore[symbol];
  const nowMs = Date.now();

  if (typeof prevCloseHint === 'number' && Number.isFinite(prevCloseHint) && prevCloseHint > 0) {
    state.prevClose = prevCloseHint;
  }

  const prevClose = state.prevClose > 0 ? state.prevClose : price;
  const pct =
    typeof change24hHint === 'number' && Number.isFinite(change24hHint)
      ? change24hHint
      : ((price - prevClose) / prevClose) * 100;

  state.price = price;
  state.change24h = Number.isFinite(pct) ? Math.round(pct * 100) / 100 : 0;
  state.updatedAt = nowMs;
  state.provider = provider;

  const m15 = mergeLiveTickIntoCandles(state.candles['15s'], price, nowMs, 15);
  const m1 = mergeLiveTickIntoCandles(state.candles['1m'], price, nowMs, 60);
  const m5 = mergeLiveTickIntoCandles(state.candles['5m'], price, nowMs, 300);

  state.candles['15s'] = m15.candles.slice(-240);
  state.candles['1m'] = m1.candles.slice(-240);
  state.candles['5m'] = m5.candles.slice(-240);

  return {
    '15s': m15.updatedBar,
    '1m': m1.updatedBar,
    '5m': m5.updatedBar,
  };
}

export async function refreshRealForexHistory(
  symbol: RealMarketSymbol,
  interval: '1m' | '5m' = '1m'
): Promise<Candle[]> {
  const state = fxStore[symbol];
  const decimals = ASSET_MAP[symbol].decimals;
  const intervalSec = interval === '1m' ? 60 : 300;
  const nowMs = Date.now();
  const minCooldown = interval === '1m' ? 12_000 : 25_000;

  if (state.candles[interval].length > 0 && nowMs - state.lastHistFetchAt[interval] < minCooldown) {
    return state.candles[interval];
  }

  // Fetch authoritative TradingView FX quote in parallel so candles align EXACTLY with TradingView
  const tvQuotesPromise = fetchTradingViewFxQuotes();

  // 1. Prefer Twelve Data if API key is configured
  const [td, tvQuotes] = await Promise.all([
    fetchTwelveDataChart(symbol, interval),
    tvQuotesPromise,
  ]);
  const tvQuote = tvQuotes[symbol];

  if (td && td.candles.length > 0) {
    const spot = tvQuote?.price ?? td.price;
    const latestHint = interval === '1m' ? tvQuote?.bar1m : tvQuote?.bar5m;
    const repaired = repairAndNormalizeRealCandles(
      td.candles,
      intervalSec,
      decimals,
      symbol,
      spot,
      Math.floor(nowMs / 1000),
      latestHint
    );
    state.candles[interval] = repaired;
    state.lastHistFetchAt[interval] = nowMs;
    if (interval === '1m') {
      state.candles['15s'] = build15sCandlesFrom1m(repaired, state.candles['15s'], symbol);
    }
    if (typeof spot === 'number') {
      recordPriceTick(symbol, spot, tvQuote ? 'tradingview_fx' : 'twelvedata', undefined, tvQuote?.change24h);
    }
    return state.candles[interval];
  }

  // 2. Yahoo Finance historical FX OHLC rebased precisely to TradingView FX live price
  const yahoo = await fetchYahooChart(symbol, interval);
  const yahooFlatRatio = yahoo ? getFlatCandleRatio(yahoo.candles) : 1;

  if (interval === '1m' && (!yahoo || yahoo.candles.length === 0 || yahooFlatRatio >= 0.4)) {
    const yahoo5m = await fetchYahooChart(symbol, '5m');
    if (yahoo5m && yahoo5m.candles.length > 0) {
      const spotPrice =
        tvQuote?.price ??
        yahoo?.price ??
        yahoo5m.price ??
        yahoo5m.candles[yahoo5m.candles.length - 1]?.close;
      const prevClose = yahoo?.prevClose ?? yahoo5m.prevClose;
      const clean5m = repairAndNormalizeRealCandles(
        yahoo5m.candles,
        300,
        decimals,
        symbol,
        spotPrice,
        Math.floor(nowMs / 1000),
        tvQuote?.bar5m
      );
      const derived1m = buildSubCandlesFromHigherTf(
        clean5m.slice(-64),
        60,
        300,
        decimals,
        symbol
      );
      const final1m = repairAndNormalizeRealCandles(
        derived1m,
        60,
        decimals,
        symbol,
        spotPrice,
        Math.floor(nowMs / 1000),
        tvQuote?.bar1m
      );

      state.candles['5m'] = clean5m;
      state.lastHistFetchAt['5m'] = nowMs;
      state.candles['1m'] = final1m;
      state.lastHistFetchAt['1m'] = nowMs;
      state.candles['15s'] = build15sCandlesFrom1m(final1m, state.candles['15s'], symbol);

      if (typeof spotPrice === 'number') {
        recordPriceTick(
          symbol,
          spotPrice,
          tvQuote ? 'tradingview_fx' : 'yahoo_fx',
          prevClose,
          tvQuote?.change24h
        );
      }
      return state.candles['1m'];
    }
  }

  if (yahoo && yahoo.candles.length > 0) {
    const spotPrice =
      tvQuote?.price ?? yahoo.price ?? yahoo.candles[yahoo.candles.length - 1]?.close;
    const latestHint = interval === '1m' ? tvQuote?.bar1m : tvQuote?.bar5m;
    const repaired = repairAndNormalizeRealCandles(
      yahoo.candles,
      intervalSec,
      decimals,
      symbol,
      spotPrice,
      Math.floor(nowMs / 1000),
      latestHint
    );
    state.candles[interval] = repaired;
    state.lastHistFetchAt[interval] = nowMs;
    if (interval === '1m') {
      state.candles['15s'] = build15sCandlesFrom1m(repaired, state.candles['15s'], symbol);
    }
    if (typeof spotPrice === 'number') {
      recordPriceTick(
        symbol,
        spotPrice,
        tvQuote ? 'tradingview_fx' : 'yahoo_fx',
        yahoo.prevClose,
        tvQuote?.change24h
      );
    }
    return state.candles[interval];
  }

  return state.candles[interval];
}

export async function getRealForexCandles(
  symbol: RealMarketSymbol,
  interval: Timeframe
): Promise<Candle[]> {
  if (interval === '15s') {
    await refreshRealForexHistory(symbol, '1m');
    if (fxStore[symbol].candles['15s'].length === 0 && fxStore[symbol].candles['1m'].length > 0) {
      fxStore[symbol].candles['15s'] = build15sCandlesFrom1m(
        fxStore[symbol].candles['1m'],
        fxStore[symbol].candles['15s'],
        symbol
      );
    }
    return fxStore[symbol].candles['15s'].slice(-240);
  }
  await refreshRealForexHistory(symbol, interval);
  return fxStore[symbol].candles[interval].slice(-240);
}

async function fetchBinanceBookSpot(symbol: RealMarketSymbol): Promise<number | null> {
  const binanceSym = BINANCE_FX_SPOT[symbol];
  if (!binanceSym) return null;
  const data = await fetchJsonWithTimeout<{ bidPrice?: string; askPrice?: string }>(
    `https://api.binance.com/api/v3/ticker/bookTicker?symbol=${binanceSym}`,
    2500
  );
  if (!data?.bidPrice || !data?.askPrice) return null;
  const bid = Number(data.bidPrice);
  const ask = Number(data.askPrice);
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0) return null;
  const mid = (bid + ask) / 2;
  const refPrice = fxStore[symbol].price;
  if (refPrice > 0 && Math.abs(mid - refPrice) / refPrice > 0.015) {
    return null;
  }
  return mid;
}

async function fetchYahooQuickSpot(
  symbol: RealMarketSymbol
): Promise<{ price: number; prevClose?: number } | null> {
  const yahooSym = YAHOO_FX_TICKERS[symbol];
  interface QuickResp {
    chart?: {
      result?: Array<{
        meta?: {
          regularMarketPrice?: number;
          chartPreviousClose?: number;
          previousClose?: number;
        };
      }>;
    };
  }
  const data = await fetchJsonWithTimeout<QuickResp>(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=1m&range=1d`,
    3200
  );
  const meta = data?.chart?.result?.[0]?.meta;
  const price = meta?.regularMarketPrice;
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return null;
  const prevClose = meta?.chartPreviousClose ?? meta?.previousClose;
  return {
    price,
    prevClose: typeof prevClose === 'number' && prevClose > 0 ? prevClose : undefined,
  };
}

let erApiLastFetchAt = 0;
async function pollOpenErApiRates(): Promise<Partial<Record<RealMarketSymbol, number>>> {
  const now = Date.now();
  if (now - erApiLastFetchAt < 45_000) return {};
  erApiLastFetchAt = now;

  const data = await fetchJsonWithTimeout<{ rates?: Record<string, number> }>(
    'https://open.er-api.com/v6/latest/USD',
    4000
  );
  const r = data?.rates;
  if (!r || typeof r.EUR !== 'number' || typeof r.GBP !== 'number' || typeof r.JPY !== 'number') {
    return {};
  }
  const eurusd = 1 / r.EUR;
  const gbpusd = 1 / r.GBP;
  const usdjpy = r.JPY;
  const eurjpy = eurusd * usdjpy;
  const cadjpy = typeof r.CAD === 'number' && r.CAD > 0 ? usdjpy / r.CAD : fxStore.CADJPY.price;
  return {
    EURUSD: roundToDecimals(eurusd, 5),
    GBPUSD: roundToDecimals(gbpusd, 5),
    USDJPY: roundToDecimals(usdjpy, 3),
    EURJPY: roundToDecimals(eurjpy, 3),
    CADJPY: roundToDecimals(cadjpy, 3),
  };
}

let pollInFlight = false;

export async function pollRealForexMarkets(
  onUpdate?: (payload: {
    tickers: Partial<Record<AssetSymbol, RealForexTicker>>;
    bars: Partial<Record<AssetSymbol, Record<Timeframe, Candle>>>;
    serverTime: number;
  }) => void
): Promise<void> {
  if (pollInFlight) return;
  if (!isForexMarketOpenUtc().open) return;

  pollInFlight = true;
  try {
    const tickersOut: Partial<Record<AssetSymbol, RealForexTicker>> = {};
    const barsOut: Partial<Record<AssetSymbol, Record<Timeframe, Candle>>> = {};

    // Primary: single fast batch call to TradingView FX Scanner matching FX:EURUSD etc.
    const tvQuotes = await fetchTradingViewFxQuotes();

    const results = await Promise.all(
      REAL_MARKET_SYMBOLS.map(async (sym) => {
        const tv = tvQuotes[sym];
        if (tv) {
          const bars = recordPriceTick(sym, tv.price, 'tradingview_fx', undefined, tv.change24h);
          return { sym, bars };
        }

        const yahooSpot = await fetchYahooQuickSpot(sym);
        if (yahooSpot) {
          const bars = recordPriceTick(sym, yahooSpot.price, 'yahoo_fx', yahooSpot.prevClose);
          return { sym, bars };
        }

        const binanceSpot = await fetchBinanceBookSpot(sym);
        if (binanceSpot !== null) {
          const bars = recordPriceTick(sym, binanceSpot, 'binance_fx');
          return { sym, bars };
        }
        return { sym, bars: null };
      })
    );

    const anyMissed = results.some((r) => !r.bars);
    if (anyMissed) {
      const erFallback = await pollOpenErApiRates();
      for (const r of results) {
        if (!r.bars && typeof erFallback[r.sym] === 'number') {
          r.bars = recordPriceTick(r.sym, erFallback[r.sym]!, 'er_api');
        }
      }
    }

    for (const r of results) {
      const state = fxStore[r.sym];
      tickersOut[r.sym] = {
        price: state.price,
        change24h: state.change24h,
        updatedAt: state.updatedAt || Date.now(),
        provider: state.provider,
      };
      if (r.bars) {
        barsOut[r.sym] = r.bars;
      }
    }

    if (onUpdate && Object.keys(tickersOut).length > 0) {
      onUpdate({
        tickers: tickersOut,
        bars: barsOut,
        serverTime: Date.now(),
      });
    }
  } finally {
    pollInFlight = false;
  }
}

export async function initializeRealForexEngine(): Promise<void> {
  await Promise.all(
    REAL_MARKET_SYMBOLS.map(async (sym) => {
      await refreshRealForexHistory(sym, '1m');
      await refreshRealForexHistory(sym, '5m');
    })
  );
}

export async function getRealForexLivePrice(
  symbol: RealMarketSymbol,
  forceFresh = false
): Promise<number> {
  const state = fxStore[symbol];
  const ageMs = Date.now() - state.updatedAt;
  if (forceFresh || ageMs > 2500 || state.updatedAt === 0) {
    const tvQuotes = await fetchTradingViewFxQuotes();
    const tv = tvQuotes[symbol];
    if (tv) {
      recordPriceTick(symbol, tv.price, 'tradingview_fx', undefined, tv.change24h);
    } else {
      const yahooSpot = await fetchYahooQuickSpot(symbol);
      if (yahooSpot) {
        recordPriceTick(symbol, yahooSpot.price, 'yahoo_fx', yahooSpot.prevClose);
      } else {
        const binanceSpot = await fetchBinanceBookSpot(symbol);
        if (binanceSpot !== null) {
          recordPriceTick(symbol, binanceSpot, 'binance_fx');
        }
      }
    }
  }
  return roundToDecimals(state.price, ASSET_MAP[symbol].decimals);
}

export function getRealForexTickers(): Record<RealMarketSymbol, RealForexTicker> {
  return Object.fromEntries(
    REAL_MARKET_SYMBOLS.map((sym) => {
      const st = fxStore[sym];
      return [
        sym,
        {
          price: st.price,
          change24h: st.change24h,
          updatedAt: st.updatedAt || Date.now(),
          provider: st.provider,
        },
      ];
    })
  ) as Record<RealMarketSymbol, RealForexTicker>;
}
