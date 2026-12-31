import {
  ASSET_MAP,
  REAL_MARKET_SYMBOLS,
  getTimeframeSeconds,
  isForexMarketOpenUtc,
  isSubMinuteTimeframe,
  type AssetSymbol,
  type BaseTimeframe,
  type RealMarketSymbol,
  type Timeframe,
} from '../shared/trading.ts';
import { roundToDecimals } from '../shared/otcEngine.ts';
import {
  DEFAULT_CHART_PAGE_LIMIT,
  aggregateCandlesToInterval,
  mergeCandleSeries,
  mergeLiveTickIntoCandles,
  sliceCandlePage,
  type Candle,
} from '../utils/candles.ts';
import {
  getArchiveLimitForTimeframe,
  loadSymbolCandleArchive,
  saveSymbolCandleArchive,
} from './candleArchive.ts';
import {
  TV_FX_PROVIDER_PREFIXES,
  TradingViewFxStream,
  buildTvProviderSymbol,
  fetchTradingViewHistorySnapshotWithMeta,
  isTvBarFresh,
  mergeExactRealOhlcBars,
  normalizeExactRealOhlcBars,
  type TvFxProviderPrefix,
} from './tradingViewWs.ts';

export interface RealForexTicker {
  price: number;
  change24h: number;
  updatedAt: number;
  provider: 'twelvedata' | 'tradingview_fx' | 'kraken_fx' | 'yahoo_fx' | 'binance_fx' | 'er_api';
}

const TV_PROVIDER_PRIORITY: Record<TvFxProviderPrefix, number> = {
  OANDA: 5,
  PEPPERSTONE: 4,
  FX: 3,
  CAPITALCOM: 2,
  FX_IDC: 1,
};

export function getRealForexProviderSymbol(symbol: RealMarketSymbol): string {
  return fxStore[symbol].activeTvSymbol;
}

const TV_TO_SYMBOL: Record<string, { symbol: RealMarketSymbol; priority: number }> = {};
const TV_SCANNER_TICKERS: string[] = [];
for (const prefix of TV_FX_PROVIDER_PREFIXES) {
  for (const sym of REAL_MARKET_SYMBOLS) {
    const ticker = buildTvProviderSymbol(prefix, sym);
    TV_TO_SYMBOL[ticker] = { symbol: sym, priority: TV_PROVIDER_PRIORITY[prefix] };
    TV_SCANNER_TICKERS.push(ticker);
  }
}

const KRAKEN_FX_PAIRS: Partial<Record<RealMarketSymbol, string>> = {
  EURUSD: 'EURUSD',
  GBPUSD: 'GBPUSD',
};

const YAHOO_FX_TICKERS: Record<RealMarketSymbol, string> = {
  EURUSD: 'EURUSD=X',
  GBPUSD: 'GBPUSD=X',
  USDJPY: 'USDJPY=X',
  EURJPY: 'EURJPY=X',
  CADJPY: 'CADJPY=X',
  AUDCAD: 'AUDCAD=X',
  GBPAUD: 'GBPAUD=X',
  EURAUD: 'EURAUD=X',
  GBPCAD: 'GBPCAD=X',
  USDCAD: 'USDCAD=X',
  CHFJPY: 'CHFJPY=X',
  EURCHF: 'EURCHF=X',
  USDCHF: 'USDCHF=X',
  GBPJPY: 'GBPJPY=X',
};

const TWELVE_DATA_SYMBOLS: Record<RealMarketSymbol, string> = {
  EURUSD: 'EUR/USD',
  GBPUSD: 'GBP/USD',
  USDJPY: 'USD/JPY',
  EURJPY: 'EUR/JPY',
  CADJPY: 'CAD/JPY',
  AUDCAD: 'AUD/CAD',
  GBPAUD: 'GBP/AUD',
  EURAUD: 'EUR/AUD',
  GBPCAD: 'GBP/CAD',
  USDCAD: 'USD/CAD',
  CHFJPY: 'CHF/JPY',
  EURCHF: 'EUR/CHF',
  USDCHF: 'USD/CHF',
  GBPJPY: 'GBP/JPY',
};

// Binance GBPUSDT is delisted/zeroed; keep only active EURUSDT as last-resort spot fallback.
const BINANCE_FX_SPOT: Partial<Record<RealMarketSymbol, string>> = {
  EURUSD: 'EURUSDT',
};

interface TvQuote {
  price: number;
  change24h: number;
  bar1m?: { open: number; high: number; low: number; close: number };
  bar5m?: { open: number; high: number; low: number; close: number };
  priority: number;
}

interface SymbolFxState {
  price: number;
  prevClose: number;
  change24h: number;
  updatedAt: number;
  provider: RealForexTicker['provider'];
  candles: Record<BaseTimeframe, Candle[]>;
  extraCandles: Partial<Record<Timeframe, Candle[]>>;
  extraFetchedAt: Partial<Record<Timeframe, number>>;
  lastHistFetchAt: Record<'1m' | '5m', number>;
  tvExactLoaded: Record<'1m' | '5m', boolean>;
  lastTvWsAt: Record<'1m' | '5m', number>;
  lastBarTimeSec: Record<'1m' | '5m', number>;
  activeTvSymbol: string;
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
      extraCandles: {},
      extraFetchedAt: {},
      lastHistFetchAt: {
        '1m': 0,
        '5m': 0,
      },
      tvExactLoaded: {
        '1m': false,
        '5m': false,
      },
      lastTvWsAt: {
        '1m': 0,
        '5m': 0,
      },
      lastBarTimeSec: {
        '1m': 0,
        '5m': 0,
      },
      activeTvSymbol: buildTvProviderSymbol('OANDA', sym),
    };
    return [sym, entry] as const;
  })
) as unknown as Record<RealMarketSymbol, SymbolFxState>;

function updateExtraCandlesLive(
  state: SymbolFxState,
  price: number,
  nowMs: number
): void {
  const keys = Object.keys(state.extraCandles) as Timeframe[];
  for (const tf of keys) {
    const series = state.extraCandles[tf];
    if (!series || series.length === 0) continue;
    const tfSec = getTimeframeSeconds(tf);
    const merged = mergeLiveTickIntoCandles(series, price, nowMs, tfSec);
    const maxExtra = getArchiveLimitForTimeframe(tf);
    state.extraCandles[tf] = merged.candles.length > maxExtra ? merged.candles.slice(-maxExtra) : merged.candles;
  }
}

type RealForexBroadcastFn = (payload: {
  tickers: Partial<Record<AssetSymbol, RealForexTicker>>;
  bars: Partial<Record<AssetSymbol, Record<BaseTimeframe, Candle>>>;
  prevBars?: Partial<Record<AssetSymbol, Partial<Record<BaseTimeframe, Candle>>>>;
  serverTime: number;
}) => void;

let tvStream: TradingViewFxStream | null = null;
let tvStreamBroadcastFn: RealForexBroadcastFn | null = null;
const lastWsBroadcastAt: Partial<Record<RealMarketSymbol, number>> = {};
const lastStaleRefreshAt: Partial<Record<RealMarketSymbol, number>> = {};
const lastRolloverPatchAt: Partial<Record<RealMarketSymbol, number>> = {};
const dirtyRealArchive = new Set<RealMarketSymbol>();
let lastRealArchiveFlushMs = 0;

/**
 * Detects a suspicious seam gap (> 0.01%, ~1 pip on EUR/USD or ~1.6 pips on USD/JPY)
 * between the previous bar's close and the current bar's open — typically meaning
 * prevBar was truncated mid-minute during rollover without a live WebSocket.
 */
export function hasSuspiciousRolloverGap(candles: readonly Candle[], maxRatio = 0.0001): boolean {
  if (candles.length < 2) return false;
  const prev = candles[candles.length - 2];
  const cur = candles[candles.length - 1];
  if (!prev || !cur || prev.close <= 0 || cur.open <= 0) return false;
  return Math.abs(cur.open - prev.close) / prev.close > maxRatio;
}

async function patchRecentExactBars(
  symbol: RealMarketSymbol,
  interval: '1m' | '5m',
  nowMs: number
): Promise<boolean> {
  const state = fxStore[symbol];
  const decimals = ASSET_MAP[symbol].decimals;
  const intervalSec = interval === '1m' ? 60 : 300;
  const nowSec = Math.floor(nowMs / 1000);
  const nowBucket = Math.floor(nowSec / intervalSec) * intervalSec;
  const tvSnap = await fetchTradingViewHistorySnapshotWithMeta(
    symbol,
    interval,
    12,
    2400,
    state.activeTvSymbol
  ).catch(() => null);
  if (!tvSnap || tvSnap.bars.length === 0) return false;

  const exact = normalizeExactRealOhlcBars(tvSnap.bars, decimals, nowBucket, 20);
  if (exact.length === 0) return false;
  const exactLatestTime = getSeriesLatestBarTimeSec(exact);
  if (isForexMarketOpenUtc(nowMs).open && !isTvBarFresh(exactLatestTime, nowSec, intervalSec)) {
    return false;
  }

  const maxBars = getArchiveLimitForTimeframe(interval);
  const sourceChanged = Boolean(
    tvSnap.tvSymbol && state.activeTvSymbol && tvSnap.tvSymbol !== state.activeTvSymbol
  );
  if (!sourceChanged && state.tvExactLoaded[interval]) {
    const merged = mergeExactRealOhlcBars(state.candles[interval], exact, decimals, nowBucket, maxBars);
    state.candles[interval] = merged.candles;
  } else {
    // Never splice two different brokers' candles in a tiny 12-bar patch; keep same-broker bars intact
    // and let full refresh handle a clean single-broker switch.
    return false;
  }
  state.tvExactLoaded[interval] = true;
  state.lastBarTimeSec[interval] = exactLatestTime;
  state.activeTvSymbol = tvSnap.tvSymbol;
  markRealArchiveDirty(symbol);

  const last = exact[exact.length - 1];
  if (last && last.close > 0 && interval === '1m') {
    state.price = last.close;
    state.updatedAt = nowMs;
    state.provider = 'tradingview_fx';
    const max15 = getArchiveLimitForTimeframe('15s');
    const m15 = mergeLiveTickIntoCandles(state.candles['15s'], last.close, nowMs, 15);
    state.candles['15s'] = m15.candles.length > max15 ? m15.candles.slice(-max15) : m15.candles;
    updateExtraCandlesLive(state, last.close, nowMs);
  }
  return true;
}

function markRealArchiveDirty(symbol: RealMarketSymbol): void {
  dirtyRealArchive.add(symbol);
}

function flushRealArchivesIfDue(force = false): void {
  if (dirtyRealArchive.size === 0) return;
  const now = Date.now();
  if (!force && now - lastRealArchiveFlushMs < 20_000) return;
  lastRealArchiveFlushMs = now;
  const toSave = Array.from(dirtyRealArchive);
  dirtyRealArchive.clear();
  for (const sym of toSave) {
    const st = fxStore[sym];
    const ok = saveSymbolCandleArchive(sym, {
      '15s': st.candles['15s'],
      '1m': st.candles['1m'],
      '5m': st.candles['5m'],
      ...st.extraCandles,
    });
    if (!ok) {
      dirtyRealArchive.add(sym);
    }
  }
}

function hydrateRealForexArchivesFromDisk(): void {
  for (const sym of REAL_MARKET_SYMBOLS) {
    const archived = loadSymbolCandleArchive(sym);
    const st = fxStore[sym];
    for (const [tfKey, bars] of Object.entries(archived) as Array<[Timeframe, Candle[] | undefined]>) {
      if (!bars || bars.length === 0) continue;
      if (tfKey === '15s' || tfKey === '1m' || tfKey === '5m') {
        const merged = mergeCandleSeries(st.candles[tfKey], bars, getArchiveLimitForTimeframe(tfKey));
        st.candles[tfKey] = merged;
        if (tfKey === '1m' || tfKey === '5m') {
          const latestTime = getSeriesLatestBarTimeSec(merged);
          if (latestTime > st.lastBarTimeSec[tfKey]) {
            st.lastBarTimeSec[tfKey] = latestTime;
          }
          if (tfKey === '1m' && merged.length > 0 && st.updatedAt === 0) {
            st.price = merged[merged.length - 1].close;
          }
        }
      } else {
        st.extraCandles[tfKey] = mergeCandleSeries(
          st.extraCandles[tfKey] ?? [],
          bars,
          getArchiveLimitForTimeframe(tfKey)
        );
      }
    }
  }
}

function getSeriesLatestBarTimeSec(bars: Candle[]): number {
  return bars.length > 0 ? bars[bars.length - 1].time : 0;
}

function isTvStreamAuthoritative(state: SymbolFxState, nowMs: number): boolean {
  if (!state.tvExactLoaded['1m']) return false;
  const ageMs = nowMs - state.lastTvWsAt['1m'];
  const arrivalFresh = tvStream?.isConnected() ? ageMs < 90_000 : ageMs < 30_000;
  if (!arrivalFresh) return false;
  if (isForexMarketOpenUtc(nowMs).open) {
    return isTvBarFresh(state.lastBarTimeSec['1m'], Math.floor(nowMs / 1000), 60);
  }
  return true;
}

function barsOhlcEqual(a: Candle | undefined, b: Candle | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.time === b.time &&
    a.open === b.open &&
    a.high === b.high &&
    a.low === b.low &&
    a.close === b.close
  );
}

function applyExactTvBars(
  symbol: RealMarketSymbol,
  interval: '1m' | '5m',
  incomingBars: Candle[],
  isInitialHistory: boolean,
  sourceTvSymbol?: string
): void {
  if (incomingBars.length === 0) return;
  const state = fxStore[symbol];
  const decimals = ASSET_MAP[symbol].decimals;
  const intervalSec = interval === '1m' ? 60 : 300;
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const marketOpen = isForexMarketOpenUtc(nowMs).open;
  // Allow 1s clock-skew tolerance so a bar arriving 100-500ms early at :00 is never dropped
  const maxBucket = Math.floor((nowSec + 1) / intervalSec) * intervalSec;

  let incomingMaxTime = 0;
  for (const b of incomingBars) {
    if (b.time <= maxBucket && b.time > incomingMaxTime) {
      incomingMaxTime = b.time;
    }
  }
  if (marketOpen && !isTvBarFresh(incomingMaxTime, nowSec, intervalSec)) {
    // Reject stale/frozen broker bars (e.g. during an FXCM outage) so failover feeds win.
    return;
  }

  const beforeArr = state.candles[interval];
  const beforeLast = beforeArr.length > 0 ? beforeArr[beforeArr.length - 1] : undefined;
  const beforePrev = beforeArr.length >= 2 ? beforeArr[beforeArr.length - 2] : undefined;
  const sourceChanged = Boolean(
    sourceTvSymbol && state.activeTvSymbol && sourceTvSymbol !== state.activeTvSymbol
  );

  // Filter out corrupt outlier bars (> 2.5% jump vs last valid close) on live FX updates
  const safeIncoming =
    !isInitialHistory && marketOpen && beforeLast && beforeLast.close > 0
      ? incomingBars.filter(
          (b) =>
            Math.abs(b.close - beforeLast.close) / beforeLast.close <= 0.025 &&
            Math.abs(b.open - beforeLast.close) / beforeLast.close <= 0.025 &&
            b.high >= b.low
        )
      : incomingBars;
  if (safeIncoming.length === 0) return;

  const maxBars = getArchiveLimitForTimeframe(interval);

  if (isInitialHistory) {
    const exact = normalizeExactRealOhlcBars(safeIncoming, decimals, maxBucket, 500);
    if (exact.length === 0) return;
    const exactLatestTime = getSeriesLatestBarTimeSec(exact);
    if (marketOpen && !isTvBarFresh(exactLatestTime, nowSec, intervalSec)) {
      return;
    }
    // Preserve older archived candles when staying on the same broker; when switching brokers
    // (or replacing a non-exact fallback series), replace cleanly so no spread seam cliff remains.
    const shouldKeepExisting = !sourceChanged && state.tvExactLoaded[interval];
    if (shouldKeepExisting) {
      const merged = mergeExactRealOhlcBars(state.candles[interval], exact, decimals, maxBucket, maxBars);
      state.candles[interval] = merged.candles;
    } else {
      // Clean single-broker replacement: never stitch candles from two different brokers (prevents spread cliffs & refresh morphing).
      state.candles[interval] = exact.length > maxBars ? exact.slice(-maxBars) : exact;
    }
    state.tvExactLoaded[interval] = true;
    state.lastHistFetchAt[interval] = nowMs;
    if (interval === '1m') {
      state.candles['15s'] = build15sCandlesFrom1m(
        exact,
        state.candles['15s'],
        symbol,
        nowSec,
        shouldKeepExisting
      );
    }
  } else {
    const merged = mergeExactRealOhlcBars(
      state.candles[interval],
      safeIncoming,
      decimals,
      maxBucket,
      maxBars
    );
    state.candles[interval] = merged.candles;
    state.tvExactLoaded[interval] = true;
  }

  markRealArchiveDirty(symbol);
  state.lastTvWsAt[interval] = nowMs;
  if (sourceTvSymbol) {
    state.activeTvSymbol = sourceTvSymbol;
  }

  const afterArr = state.candles[interval];
  const latest = afterArr.length > 0 ? afterArr[afterArr.length - 1] : undefined;
  if (latest && latest.time > 0) {
    state.lastBarTimeSec[interval] = latest.time;
  }
  const afterPrev = afterArr.length >= 2 ? afterArr[afterArr.length - 2] : undefined;
  const rolledOver = Boolean(!isInitialHistory && beforeLast && latest && latest.time > beforeLast.time);
  const openChanged = Boolean(
    !isInitialHistory &&
      beforeLast &&
      latest &&
      beforeLast.time === latest.time &&
      beforeLast.open !== latest.open
  );
  const prevBarChanged = Boolean(
    !isInitialHistory &&
      afterPrev &&
      (rolledOver ||
        (beforePrev && afterPrev.time === beforePrev.time && !barsOhlcEqual(beforePrev, afterPrev)))
  );

  if (latest && latest.close > 0) {
    if (interval === '1m' || !state.tvExactLoaded['1m']) {
      const price = roundToDecimals(latest.close, decimals);
      state.price = price;
      state.updatedAt = nowMs;
      state.provider = 'tradingview_fx';
      if (state.prevClose > 0) {
        const pct = ((price - state.prevClose) / state.prevClose) * 100;
        if (Number.isFinite(pct)) {
          state.change24h = Math.round(pct * 100) / 100;
        }
      }
      if (interval === '1m') {
        // Snap early-arriving rollover ticks (<=1.5s clock skew) to the new minute bucket so
        // the new minute's open price never spikes into the previous 15s/sub-minute candle.
        const effectiveMs =
          rolledOver && latest.time * 1000 > nowMs && latest.time * 1000 - nowMs <= 1500
            ? latest.time * 1000
            : nowMs;
        const max15 = getArchiveLimitForTimeframe('15s');
        const m15 = mergeLiveTickIntoCandles(state.candles['15s'], price, effectiveMs, 15);
        state.candles['15s'] = m15.candles.length > max15 ? m15.candles.slice(-max15) : m15.candles;
        flushRealArchivesIfDue();
        updateExtraCandlesLive(state, price, effectiveMs);
      }
    }

    // Broadcast BOTH 1m and 5m updates; bypass the 220ms throttle immediately whenever a bar
    // rolls over, opens with a true gap-up/gap-down open, or finalizes the previous candle.
    const prevSent = lastWsBroadcastAt[symbol] ?? 0;
    const isUrgent = rolledOver || openChanged || prevBarChanged;
    if (tvStreamBroadcastFn && !isInitialHistory && (isUrgent || nowMs - prevSent >= 220)) {
      const arr15s = state.candles['15s'];
      const arr1m = state.candles['1m'];
      const arr5m = state.candles['5m'];
      const bar15s = arr15s[arr15s.length - 1];
      const bar1m = arr1m[arr1m.length - 1];
      const bar5m = arr5m[arr5m.length - 1];
      if (bar15s && bar1m && bar5m) {
        lastWsBroadcastAt[symbol] = nowMs;
        const prev15s = arr15s.length >= 2 ? arr15s[arr15s.length - 2] : undefined;
        const prev1m = arr1m.length >= 2 ? arr1m[arr1m.length - 2] : undefined;
        const prev5m = arr5m.length >= 2 ? arr5m[arr5m.length - 2] : undefined;
        tvStreamBroadcastFn({
          tickers: {
            [symbol]: {
              price: state.price,
              change24h: state.change24h,
              updatedAt: state.updatedAt,
              provider: 'tradingview_fx',
            },
          },
          bars: {
            [symbol]: {
              '15s': bar15s,
              '1m': bar1m,
              '5m': bar5m,
            },
          },
          prevBars: {
            [symbol]: {
              ...(prev15s ? { '15s': prev15s } : {}),
              ...(prev1m ? { '1m': prev1m } : {}),
              ...(prev5m ? { '5m': prev5m } : {}),
            },
          },
          serverTime: nowMs,
        });
      }
    }
  }
}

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
  symbol: string,
  maxTimeSec?: number
): Candle[] {
  const ratio = Math.max(2, Math.round(sourceSec / targetSec));
  if (parentBars.length === 0) return [];

  const typicalSubRange = computeTypicalRange(parentBars, decimals, targetSec);
  const oneTick = Math.pow(10, -decimals);
  const out: Candle[] = [];

  for (const bar of parentBars) {
    const alignedBase = Math.floor(bar.time / sourceSec) * sourceSec;
    if (typeof maxTimeSec === 'number' && alignedBase > maxTimeSec) {
      continue;
    }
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
      if (typeof maxTimeSec === 'number' && subTime > maxTimeSec) {
        break;
      }
      const isLast =
        i === ratio - 1 ||
        (typeof maxTimeSec === 'number' && subTime + targetSec > maxTimeSec);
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

  // 1. Align timestamps to timeframe buckets, reject future buckets, and merge duplicates cleanly
  const nowBucket = Math.floor(nowSec / intervalSec) * intervalSec;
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
    if (bucket > nowBucket) {
      continue;
    }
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

    let rOpen: number;
    let rClose: number;
    let rHigh: number;
    let rLow: number;
    if (isFlatBar) {
      const smoothed = smoothBarWicks(
        open,
        high,
        low,
        close,
        typicalRange,
        decimals,
        `${symbol}:${bar.time}`
      );
      rOpen = smoothed.open;
      rHigh = smoothed.high;
      rLow = smoothed.low;
      rClose = smoothed.close;
    } else {
      // Preserve real upper and lower wicks verbatim — never chop genuine rejection wicks.
      rOpen = roundToDecimals(open, decimals);
      rClose = roundToDecimals(close, decimals);
      rHigh = roundToDecimals(Math.max(high, rOpen, rClose), decimals);
      rLow = roundToDecimals(Math.min(low, rOpen, rClose), decimals);
      if (rHigh <= rLow) {
        rHigh = roundToDecimals(rHigh + oneTick, decimals);
      }
    }

    repaired.push({
      time: bar.time,
      open: rOpen,
      high: rHigh,
      low: rLow,
      close: rClose,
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

  // 5. Align the very last bar with TradingView's authoritative bar OHLC when non-flat or tail matches
  const trimmed = contiguous.slice(-240);
  if (latestBarHint && trimmed.length > 0) {
    const tail = trimmed[trimmed.length - 1];
    const hintIsNonFlat = latestBarHint.high > latestBarHint.low;
    const hintClose = roundToDecimals(latestBarHint.close, decimals);
    if (hintIsNonFlat && Math.abs(hintClose - tail.close) / Math.max(tail.close, 1e-6) <= 0.01) {
      tail.open = roundToDecimals(latestBarHint.open, decimals);
      tail.close = hintClose;
      tail.high = roundToDecimals(
        Math.max(tail.high, latestBarHint.high, tail.open, tail.close),
        decimals
      );
      tail.low = roundToDecimals(
        Math.min(tail.low, latestBarHint.low, tail.open, tail.close),
        decimals
      );
    } else if (hintClose > 0 && Math.abs(hintClose - tail.close) / Math.max(tail.close, 1e-6) <= 0.01) {
      tail.close = hintClose;
      tail.high = roundToDecimals(Math.max(tail.high, tail.open, tail.close), decimals);
      tail.low = roundToDecimals(Math.min(tail.low, tail.open, tail.close), decimals);
    }
  }

  return trimmed;
}

/**
 * Preserve the accumulated live current-bucket candle across periodic history refreshes
 * so live ticks and intra-minute wicks never reset or jump backwards.
 */
export function mergePreservingCurrentLiveBar(
  nextCandles: Candle[],
  prevCandles: Candle[],
  nowBucket: number,
  decimals: number
): Candle[] {
  if (nextCandles.length === 0) return prevCandles;
  const prevLive = prevCandles.find((c) => c.time === nowBucket);
  if (!prevLive) return nextCandles;

  const out = nextCandles.slice();
  const nextIdx = out.findIndex((c) => c.time === nowBucket);
  if (nextIdx === -1) return out;

  const fresh = out[nextIdx];
  const mergedClose = prevLive.close > 0 ? prevLive.close : fresh.close;
  const mergedOpen = prevLive.open > 0 ? prevLive.open : fresh.open;
  if (Math.abs(mergedClose - fresh.close) / Math.max(fresh.close, 1e-6) > 0.01) {
    return out;
  }
  out[nextIdx] = {
    time: nowBucket,
    open: roundToDecimals(mergedOpen, decimals),
    high: roundToDecimals(Math.max(fresh.high, prevLive.high, mergedOpen, mergedClose), decimals),
    low: roundToDecimals(Math.min(fresh.low, prevLive.low, mergedOpen, mergedClose), decimals),
    close: roundToDecimals(mergedClose, decimals),
    volume: Math.max(fresh.volume ?? 0, prevLive.volume ?? 0),
  };
  return out;
}

function build15sCandlesFrom1m(
  candles1m: Candle[],
  existing15s: Candle[],
  symbol: RealMarketSymbol,
  nowSec: number = Math.floor(Date.now() / 1000),
  preserveExisting = true
): Candle[] {
  if (candles1m.length === 0) return existing15s;
  const decimals = ASSET_MAP[symbol].decimals;
  const max15sBucket = Math.floor(nowSec / 15) * 15;
  const max15 = getArchiveLimitForTimeframe('15s');
  const seeded = buildSubCandlesFromHigherTf(
    candles1m.slice(-60),
    15,
    60,
    decimals,
    symbol,
    max15sBucket
  );

  if (!preserveExisting || existing15s.length === 0) {
    return seeded.length > max15 ? seeded.slice(-max15) : seeded;
  }

  // Preserve previously accumulated 15s candles from the same broker; fill gaps from seeded 1m bars.
  const byTime = new Map<number, Candle>();
  for (const c of seeded) {
    if (c.time <= max15sBucket) {
      byTime.set(c.time, c);
    }
  }
  for (const c of existing15s) {
    if (c.time <= max15sBucket && c.high >= c.low) {
      byTime.set(c.time, c);
    }
  }
  const out = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return out.length > max15 ? out.slice(-max15) : out;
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
 * Compute authoritative real-time FX spot price from bid/ask midpoint when valid,
 * falling back to last close. Avoids TradingView's stale lagging `close` field.
 */
export function resolveLiveFxSpotPrice(
  close: number | null | undefined,
  bid: number | null | undefined,
  ask: number | null | undefined,
  decimals: number
): number | null {
  const hasClose = typeof close === 'number' && Number.isFinite(close) && close > 0;
  const hasBidAsk =
    typeof bid === 'number' &&
    typeof ask === 'number' &&
    Number.isFinite(bid) &&
    Number.isFinite(ask) &&
    bid > 0 &&
    ask > 0 &&
    ask >= bid * 0.999;

  if (hasBidAsk) {
    const mid = (bid + ask) / 2;
    const spreadRatio = Math.abs(ask - bid) / mid;
    const closeOk = !hasClose || Math.abs(mid - close) / close <= 0.005;
    if (spreadRatio <= 0.005 && closeOk) {
      return roundToDecimals(mid, decimals);
    }
  }
  return hasClose ? roundToDecimals(close, decimals) : null;
}

let cachedTvQuotes: Partial<Record<RealMarketSymbol, TvQuote>> = {};
let cachedTvQuotesAt = 0;
let tvQuotesInFlight: Promise<Partial<Record<RealMarketSymbol, TvQuote>>> | null = null;

/**
 * Authoritative TradingView FX Scanner batch fetch — queries OANDA:* (tightest live
 * bid/ask & real 5-decimal OHLC) with FX:* fallback in a single fast request.
 */
async function fetchTradingViewFxQuotes(
  maxCacheAgeMs = 800
): Promise<Partial<Record<RealMarketSymbol, TvQuote>>> {
  const now = Date.now();
  if (now - cachedTvQuotesAt < maxCacheAgeMs && Object.keys(cachedTvQuotes).length > 0) {
    return cachedTvQuotes;
  }
  if (tvQuotesInFlight) {
    return tvQuotesInFlight;
  }

  tvQuotesInFlight = (async () => {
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
          symbols: { tickers: TV_SCANNER_TICKERS },
          columns: [
            'close',
            'bid',
            'ask',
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
      const mapping = row.s ? TV_TO_SYMBOL[row.s] : undefined;
      const d = row.d;
      if (!mapping || !Array.isArray(d)) continue;
      const { symbol: sym, priority } = mapping;
      const decimals = ASSET_MAP[sym].decimals;
      const price = resolveLiveFxSpotPrice(d[0], d[1], d[2], decimals);
      if (price === null) continue;

      const existing = out[sym];
      if (existing && existing.priority > priority) {
        continue;
      }

      const change = typeof d[3] === 'number' && Number.isFinite(d[3]) ? d[3] : 0;
      const quote: TvQuote = {
        price,
        change24h: Math.round(change * 100) / 100,
        priority,
      };

      if (
        typeof d[4] === 'number' &&
        typeof d[5] === 'number' &&
        typeof d[6] === 'number' &&
        typeof d[7] === 'number'
      ) {
        quote.bar1m = {
          open: roundToDecimals(d[4], decimals),
          high: roundToDecimals(d[5], decimals),
          low: roundToDecimals(d[6], decimals),
          close: roundToDecimals(d[7], decimals),
        };
      }

      if (
        typeof d[8] === 'number' &&
        typeof d[9] === 'number' &&
        typeof d[10] === 'number' &&
        typeof d[11] === 'number'
      ) {
        quote.bar5m = {
          open: roundToDecimals(d[8], decimals),
          high: roundToDecimals(d[9], decimals),
          low: roundToDecimals(d[10], decimals),
          close: roundToDecimals(d[11], decimals),
        };
      }

      out[sym] = quote;
    }

    if (Object.keys(out).length > 0) {
      cachedTvQuotes = out;
      cachedTvQuotesAt = Date.now();
    }
    return out;
  })();

  try {
    return await tvQuotesInFlight;
  } finally {
    tvQuotesInFlight = null;
  }
}

/**
 * Real 5-decimal 1m/5m OHLC candles from Kraken public API for EURUSD & GBPUSD
 * (zero API key required, non-flat active bars).
 */
async function fetchKrakenOhlc(
  symbol: RealMarketSymbol,
  interval: '1m' | '5m'
): Promise<{ candles: Candle[]; price?: number } | null> {
  const pair = KRAKEN_FX_PAIRS[symbol];
  if (!pair) return null;
  const krakenInterval = interval === '1m' ? 1 : 5;
  interface KrakenOhlcResp {
    error?: string[];
    result?: Record<string, Array<Array<number | string>> | number>;
  }
  const data = await fetchJsonWithTimeout<KrakenOhlcResp>(
    `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(pair)}&interval=${krakenInterval}`,
    4500
  );
  if (!data || (Array.isArray(data.error) && data.error.length > 0) || !data.result) {
    return null;
  }
  const seriesKey = Object.keys(data.result).find((k) => k !== 'last');
  const rows = seriesKey ? data.result[seriesKey] : null;
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const decimals = ASSET_MAP[symbol].decimals;
  const candles: Candle[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const ts = Number(row[0]);
    const o = Number(row[1]);
    const h = Number(row[2]);
    const l = Number(row[3]);
    const c = Number(row[4]);
    const v = Number(row[6]);
    if (
      !Number.isFinite(ts) ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c) ||
      c <= 0
    ) {
      continue;
    }
    candles.push({
      time: ts,
      open: roundToDecimals(o, decimals),
      high: roundToDecimals(Math.max(o, h, c), decimals),
      low: roundToDecimals(Math.min(o, l, c), decimals),
      close: roundToDecimals(c, decimals),
      volume: Number.isFinite(v) && v > 0 ? Math.max(1, Math.round(v)) : 10,
    });
  }
  if (candles.length === 0) return null;
  return {
    candles,
    price: candles[candles.length - 1].close,
  };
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
): Record<BaseTimeframe, Candle> | null {
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return null;
  const decimals = ASSET_MAP[symbol].decimals;
  const price = roundToDecimals(rawPrice, decimals);
  const state = fxStore[symbol];
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  // Never let lower-priority fallback feeds (Yahoo/Binance/er_api) corrupt live exact TradingView candles.
  if (
    provider !== 'tradingview_fx' &&
    state.tvExactLoaded['1m'] &&
    ((tvStream?.isConnected() && nowMs - state.lastTvWsAt['1m'] < 120_000) ||
      (state.provider === 'tradingview_fx' && nowMs - state.updatedAt < 20_000)) &&
    isTvBarFresh(state.lastBarTimeSec['1m'], nowSec, 60)
  ) {
    return null;
  }

  // Reject clearly corrupt single-tick outlier spikes (>2% instant jump on Forex).
  const last1m = state.candles['1m'][state.candles['1m'].length - 1];
  if (last1m && last1m.close > 0 && Math.abs(price - last1m.close) / last1m.close > 0.02) {
    return null;
  }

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

  const max15 = getArchiveLimitForTimeframe('15s');
  const max1m = getArchiveLimitForTimeframe('1m');
  const max5m = getArchiveLimitForTimeframe('5m');
  state.candles['15s'] = m15.candles.length > max15 ? m15.candles.slice(-max15) : m15.candles;
  state.candles['1m'] = m1.candles.length > max1m ? m1.candles.slice(-max1m) : m1.candles;
  state.candles['5m'] = m5.candles.length > max5m ? m5.candles.slice(-max5m) : m5.candles;
  markRealArchiveDirty(symbol);
  updateExtraCandlesLive(state, price, nowMs);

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
  const nowSec = Math.floor(nowMs / 1000);
  const nowBucket = Math.floor(nowSec / intervalSec) * intervalSec;
  const marketOpen = isForexMarketOpenUtc(nowMs).open;
  const hasFreshCached =
    state.candles[interval].length > 0 &&
    (!marketOpen || isTvBarFresh(state.lastBarTimeSec[interval], nowSec, intervalSec));

  const wsConnected = Boolean(tvStream?.isConnected());
  const minCooldown = hasFreshCached
    ? state.tvExactLoaded[interval]
      ? wsConnected
        ? interval === '1m'
          ? 60_000
          : 120_000
        : interval === '1m'
          ? 15_000
          : 30_000
      : interval === '1m'
        ? 20_000
        : 45_000
    : 5_000;

  // If TradingView WebSocket is actively streaming FRESH bars for this series, return them directly!
  if (
    wsConnected &&
    hasFreshCached &&
    state.tvExactLoaded[interval] &&
    nowMs - state.lastTvWsAt[interval] < 30_000
  ) {
    return state.candles[interval];
  }

  if (state.candles[interval].length > 0 && nowMs - state.lastHistFetchAt[interval] < minCooldown) {
    return state.candles[interval];
  }

  // 1. Primary exact source: TradingView FX snapshot preferring the currently active full-precision broker
  // (auto-upgrading away from quantized FX_IDC back to OANDA -> PEPPERSTONE -> FX -> CAPITALCOM).
  const preferredTv =
    state.activeTvSymbol && !state.activeTvSymbol.startsWith('FX_IDC:')
      ? state.activeTvSymbol
      : undefined;
  const tvSnap = await fetchTradingViewHistorySnapshotWithMeta(
    symbol,
    interval,
    360,
    6000,
    preferredTv
  );
  if (tvSnap && tvSnap.bars.length > 0) {
    const exact = normalizeExactRealOhlcBars(tvSnap.bars, decimals, nowBucket, 500);
    if (exact.length > 0) {
      const exactLatestTime = getSeriesLatestBarTimeSec(exact);
      const isFreshExact = !marketOpen || isTvBarFresh(exactLatestTime, nowSec, intervalSec);
      if (isFreshExact || !hasFreshCached) {
        if (isFreshExact) {
          const maxBars = getArchiveLimitForTimeframe(interval);
          const sourceChanged = Boolean(
            tvSnap.tvSymbol && state.activeTvSymbol && tvSnap.tvSymbol !== state.activeTvSymbol
          );
          const preserveExisting = !sourceChanged && state.tvExactLoaded[interval];
          if (preserveExisting) {
            const merged = mergeExactRealOhlcBars(state.candles[interval], exact, decimals, nowBucket, maxBars);
            state.candles[interval] = merged.candles;
          } else {
            // Single authoritative broker only: never stitch candles from two different brokers together.
            state.candles[interval] = exact.length > maxBars ? exact.slice(-maxBars) : exact;
          }
          state.tvExactLoaded[interval] = true;
          state.lastHistFetchAt[interval] = nowMs;
          // Do NOT stamp lastTvWsAt from a REST snapshot fetch — only live WebSocket frames
          // may mark the persistent stream as actively ticking, otherwise polling freezes!
          state.lastBarTimeSec[interval] = exactLatestTime;
          state.activeTvSymbol = tvSnap.tvSymbol;
          markRealArchiveDirty(symbol);
          if (interval === '1m') {
            state.candles['15s'] = build15sCandlesFrom1m(
              exact,
              state.candles['15s'],
              symbol,
              nowSec,
              preserveExisting
            );
          }
          const last = exact[exact.length - 1];
          if (last && last.close > 0) {
            state.price = last.close;
            state.updatedAt = nowMs;
            state.provider = 'tradingview_fx';
          }
          flushRealArchivesIfDue();
          return state.candles[interval];
        }
        // Market is open and even all TradingView providers looked stale — fall through to
        // TwelveData / Kraken / Yahoo live recovery instead of locking in frozen bars!
      }
    }
  }

  // Never let lower-fidelity fallback feeds (Kraken 2.5-pip spread / Yahoo flat quote-only bars)
  // overwrite an existing exact TradingView FX history on a transient snapshot timeout.
  if (
    state.tvExactLoaded[interval] &&
    state.candles[interval].length >= 20 &&
    nowSec - state.lastBarTimeSec[interval] <= 600
  ) {
    return state.candles[interval];
  }

  // Fetch authoritative TradingView FX/OANDA live quote in parallel for fallback sources
  const tvQuotesPromise = fetchTradingViewFxQuotes();

  // 2. Prefer Twelve Data if API key is configured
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
      nowSec,
      latestHint
    );
    state.candles[interval] = mergePreservingCurrentLiveBar(
      repaired,
      state.candles[interval],
      nowBucket,
      decimals
    );
    state.lastHistFetchAt[interval] = nowMs;
    state.tvExactLoaded[interval] = false;
    state.lastBarTimeSec[interval] = getSeriesLatestBarTimeSec(td.candles);
    if (interval === '1m') {
      state.candles['15s'] = build15sCandlesFrom1m(
        state.candles['1m'],
        state.candles['15s'],
        symbol,
        nowSec
      );
    }
    if (typeof spot === 'number') {
      recordPriceTick(symbol, spot, tvQuote ? 'tradingview_fx' : 'twelvedata', undefined, tvQuote?.change24h);
    }
    return state.candles[interval];
  }

  // 2. Real non-flat Kraken 5-decimal OHLC for EURUSD & GBPUSD (rebased smoothly to OANDA/FX live spot)
  const kraken = await fetchKrakenOhlc(symbol, interval);
  if (kraken && kraken.candles.length > 0 && getFlatCandleRatio(kraken.candles.slice(-60)) < 0.4) {
    const spotPrice = tvQuote?.price ?? kraken.price;
    const latestHint = interval === '1m' ? tvQuote?.bar1m : tvQuote?.bar5m;
    const repaired = repairAndNormalizeRealCandles(
      kraken.candles,
      intervalSec,
      decimals,
      symbol,
      spotPrice,
      nowSec,
      latestHint
    );
    state.candles[interval] = mergePreservingCurrentLiveBar(
      repaired,
      state.candles[interval],
      nowBucket,
      decimals
    );
    state.lastHistFetchAt[interval] = nowMs;
    state.tvExactLoaded[interval] = false;
    state.lastBarTimeSec[interval] = getSeriesLatestBarTimeSec(kraken.candles);
    if (interval === '1m') {
      state.candles['15s'] = build15sCandlesFrom1m(
        state.candles['1m'],
        state.candles['15s'],
        symbol,
        nowSec
      );
    }
    if (typeof spotPrice === 'number') {
      recordPriceTick(
        symbol,
        spotPrice,
        tvQuote ? 'tradingview_fx' : 'kraken_fx',
        undefined,
        tvQuote?.change24h
      );
    }
    return state.candles[interval];
  }

  // 3. Yahoo Finance historical FX OHLC rebased precisely to TradingView OANDA/FX live price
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
      const now5mBucket = Math.floor(nowSec / 300) * 300;
      const now1mBucket = Math.floor(nowSec / 60) * 60;
      const clean5m = repairAndNormalizeRealCandles(
        yahoo5m.candles,
        300,
        decimals,
        symbol,
        spotPrice,
        nowSec,
        tvQuote?.bar5m
      );
      const derived1m = buildSubCandlesFromHigherTf(
        clean5m.slice(-64),
        60,
        300,
        decimals,
        symbol,
        now1mBucket
      );
      const final1m = repairAndNormalizeRealCandles(
        derived1m,
        60,
        decimals,
        symbol,
        spotPrice,
        nowSec,
        tvQuote?.bar1m
      );

      state.candles['5m'] = mergePreservingCurrentLiveBar(
        clean5m,
        state.candles['5m'],
        now5mBucket,
        decimals
      );
      state.lastHistFetchAt['5m'] = nowMs;
      state.tvExactLoaded['5m'] = false;
      state.lastBarTimeSec['5m'] = getSeriesLatestBarTimeSec(yahoo5m.candles);
      state.candles['1m'] = mergePreservingCurrentLiveBar(
        final1m,
        state.candles['1m'],
        now1mBucket,
        decimals
      );
      state.lastHistFetchAt['1m'] = nowMs;
      state.tvExactLoaded['1m'] = false;
      state.lastBarTimeSec['1m'] = getSeriesLatestBarTimeSec(state.candles['1m']);
      state.candles['15s'] = build15sCandlesFrom1m(
        state.candles['1m'],
        state.candles['15s'],
        symbol,
        nowSec
      );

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
      nowSec,
      latestHint
    );
    state.candles[interval] = mergePreservingCurrentLiveBar(
      repaired,
      state.candles[interval],
      nowBucket,
      decimals
    );
    state.lastHistFetchAt[interval] = nowMs;
    state.tvExactLoaded[interval] = false;
    state.lastBarTimeSec[interval] = getSeriesLatestBarTimeSec(yahoo.candles);
    if (interval === '1m') {
      state.candles['15s'] = build15sCandlesFrom1m(
        state.candles['1m'],
        state.candles['15s'],
        symbol,
        nowSec
      );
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

export function getRealForexPrevBar(
  symbol: RealMarketSymbol,
  interval: Timeframe
): Candle | null {
  const state = fxStore[symbol];
  if (interval === '15s' || interval === '1m' || interval === '5m') {
    const arr = state.candles[interval];
    return arr.length >= 2 ? arr[arr.length - 2] : null;
  }
  const extra = state.extraCandles[interval];
  return extra && extra.length >= 2 ? extra[extra.length - 2] : null;
}

export function getRealForexLiveBar(
  symbol: RealMarketSymbol,
  interval: Timeframe
): Candle | null {
  const state = fxStore[symbol];
  if (interval === '15s' || interval === '1m' || interval === '5m') {
    const arr = state.candles[interval];
    return arr.length > 0 ? arr[arr.length - 1] : null;
  }
  const extra = state.extraCandles[interval];
  if (extra && extra.length > 0) {
    return extra[extra.length - 1];
  }
  // Never synthesize a flat changing-open bar before history for this timeframe is seeded.
  return null;
}

function buildSubMinuteCandlesFrom1m(
  symbol: RealMarketSymbol,
  interval: Timeframe,
  candles1m: Candle[],
  existing: Candle[],
  nowSec: number
): Candle[] {
  if (candles1m.length === 0) return existing;
  const decimals = ASSET_MAP[symbol].decimals;
  const targetSec = getTimeframeSeconds(interval);
  const maxBucket = Math.floor(nowSec / targetSec) * targetSec;
  const maxBars = getArchiveLimitForTimeframe(interval);
  const barsPerMinute = Math.max(1, Math.round(60 / targetSec));
  const parentCount = Math.min(candles1m.length, Math.ceil(360 / barsPerMinute) + 2);
  const seeded = buildSubCandlesFromHigherTf(
    candles1m.slice(-parentCount),
    targetSec,
    60,
    decimals,
    symbol,
    maxBucket
  );
  if (existing.length === 0) {
    return seeded.length > maxBars ? seeded.slice(-maxBars) : seeded;
  }
  const byTime = new Map<number, Candle>();
  for (const c of seeded) {
    if (c.time <= maxBucket) byTime.set(c.time, c);
  }
  for (const c of existing) {
    if (c.time <= maxBucket && c.high >= c.low) {
      byTime.set(c.time, c);
    }
  }
  const out = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return out.length > maxBars ? out.slice(-maxBars) : out;
}

async function getFullRealForexSeries(
  symbol: RealMarketSymbol,
  interval: Timeframe
): Promise<Candle[]> {
  const state = fxStore[symbol];
  if (interval === '15s') {
    await refreshRealForexHistory(symbol, '1m');
    if (state.candles['15s'].length === 0 && state.candles['1m'].length > 0) {
      state.candles['15s'] = build15sCandlesFrom1m(
        state.candles['1m'],
        state.candles['15s'],
        symbol
      );
    }
    return state.candles['15s'];
  }
  if (interval === '1m' || interval === '5m') {
    await refreshRealForexHistory(symbol, interval);
    return state.candles[interval];
  }

  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const intervalSec = getTimeframeSeconds(interval);
  const maxBars = getArchiveLimitForTimeframe(interval);

  if (isSubMinuteTimeframe(interval)) {
    await refreshRealForexHistory(symbol, '1m');
    const rebuilt = buildSubMinuteCandlesFrom1m(
      symbol,
      interval,
      state.candles['1m'],
      state.extraCandles[interval] ?? [],
      nowSec
    );
    state.extraCandles[interval] = rebuilt;
    state.extraFetchedAt[interval] = nowMs;
    markRealArchiveDirty(symbol);
    return rebuilt;
  }

  // Higher timeframes (2m, 3m, 10m, 15m, 30m, 1h, 4h, 1d):
  // Fetch exact verbatim TradingView FX bars with multi-broker failover and MERGE into archive.
  const cached = state.extraCandles[interval];
  const lastFetched = state.extraFetchedAt[interval] ?? 0;
  const marketOpen = isForexMarketOpenUtc(nowMs).open;
  const cachedLatestTime = cached ? getSeriesLatestBarTimeSec(cached) : 0;
  const cachedIsFresh =
    Boolean(cached && cached.length > 0) &&
    (!marketOpen || isTvBarFresh(cachedLatestTime, nowSec, intervalSec));
  const ttlMs = cachedIsFresh
    ? intervalSec >= 3600
      ? 300_000
      : intervalSec >= 900
        ? 120_000
        : 60_000
    : 5_000;
  if (cached && cached.length > 0 && nowMs - lastFetched < ttlMs) {
    return cached;
  }

  const decimals = ASSET_MAP[symbol].decimals;
  const maxBucket = Math.floor(nowSec / intervalSec) * intervalSec;
  const tvSnap = await fetchTradingViewHistorySnapshotWithMeta(
    symbol,
    interval,
    360,
    5500,
    state.activeTvSymbol
  );
  if (tvSnap && tvSnap.bars.length > 0) {
    const exact = normalizeExactRealOhlcBars(tvSnap.bars, decimals, maxBucket, 500);
    if (exact.length > 0) {
      const exactLatestTime = getSeriesLatestBarTimeSec(exact);
      if (!marketOpen || isTvBarFresh(exactLatestTime, nowSec, intervalSec) || !cached || cached.length === 0) {
        const merged = mergeExactRealOhlcBars(cached ?? [], exact, decimals, maxBucket, maxBars);
        state.extraCandles[interval] = merged.candles;
        state.extraFetchedAt[interval] = nowMs;
        markRealArchiveDirty(symbol);
        flushRealArchivesIfDue();
        return merged.candles;
      }
    }
  }

  if (cached && cached.length > 0) {
    return cached;
  }

  const baseTf: '1m' | '5m' = intervalSec < 300 ? '1m' : '5m';
  await refreshRealForexHistory(symbol, baseTf);
  const aggregated = aggregateCandlesToInterval(state.candles[baseTf], intervalSec);
  if (aggregated.length > 0) {
    const merged = mergeCandleSeries(cached ?? [], aggregated, maxBars);
    state.extraCandles[interval] = merged;
    state.extraFetchedAt[interval] = nowMs;
    markRealArchiveDirty(symbol);
    return merged;
  }
  return aggregated;
}

export async function getRealForexCandlesPage(
  symbol: RealMarketSymbol,
  interval: Timeframe,
  options?: { limit?: number; before?: number }
): Promise<{ candles: Candle[]; hasMore: boolean }> {
  const full = await getFullRealForexSeries(symbol, interval);
  return sliceCandlePage(full, {
    limit: options?.limit ?? DEFAULT_CHART_PAGE_LIMIT,
    before: options?.before,
  });
}

export async function getRealForexCandles(
  symbol: RealMarketSymbol,
  interval: Timeframe
): Promise<Candle[]> {
  const page = await getRealForexCandlesPage(symbol, interval, { limit: DEFAULT_CHART_PAGE_LIMIT });
  return page.candles;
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
  const usdcad = typeof r.CAD === 'number' && r.CAD > 0 ? r.CAD : fxStore.USDCAD.price;
  const cadjpy = typeof r.CAD === 'number' && r.CAD > 0 ? usdjpy / r.CAD : fxStore.CADJPY.price;
  const audusd = typeof r.AUD === 'number' && r.AUD > 0 ? 1 / r.AUD : fxStore.GBPAUD.price > 0 ? gbpusd / fxStore.GBPAUD.price : 0.65;
  const usdchf = typeof r.CHF === 'number' && r.CHF > 0 ? r.CHF : fxStore.USDCHF.price;
  const out: Partial<Record<RealMarketSymbol, number>> = {
    EURUSD: roundToDecimals(eurusd, 5),
    GBPUSD: roundToDecimals(gbpusd, 5),
    USDJPY: roundToDecimals(usdjpy, 3),
    EURJPY: roundToDecimals(eurjpy, 3),
    CADJPY: roundToDecimals(cadjpy, 3),
    USDCAD: roundToDecimals(usdcad, 5),
    GBPCAD: roundToDecimals(gbpusd * usdcad, 5),
    GBPJPY: roundToDecimals(gbpusd * usdjpy, 3),
  };
  if (typeof r.AUD === 'number' && r.AUD > 0) {
    out.AUDCAD = roundToDecimals(audusd * usdcad, 5);
    out.GBPAUD = roundToDecimals(gbpusd / audusd, 5);
    out.EURAUD = roundToDecimals(eurusd / audusd, 5);
  }
  if (typeof r.CHF === 'number' && r.CHF > 0) {
    out.USDCHF = roundToDecimals(usdchf, 5);
    out.EURCHF = roundToDecimals(eurusd * usdchf, 5);
    out.CHFJPY = roundToDecimals(usdjpy / usdchf, 3);
  }
  return out;
}

let pollInFlight = false;
let lastFreshPollAt = 0;

/**
 * Throttled on-demand real forex quote refresh for serverless deployments
 * (where background setInterval loops do not run) and ticker requests.
 */
export async function ensureFreshRealForexQuotes(minIntervalMs = 500): Promise<void> {
  if (!isForexMarketOpenUtc().open) return;
  if (Date.now() - lastFreshPollAt < minIntervalMs) return;
  await pollRealForexMarkets();
}

export async function pollRealForexMarkets(
  onUpdate?: RealForexBroadcastFn
): Promise<void> {
  if (pollInFlight) return;
  if (!isForexMarketOpenUtc().open) return;

  pollInFlight = true;
  try {
    const tickersOut: Partial<Record<AssetSymbol, RealForexTicker>> = {};
    const barsOut: Partial<Record<AssetSymbol, Record<BaseTimeframe, Candle>>> = {};
    const prevBarsOut: Partial<Record<AssetSymbol, Partial<Record<BaseTimeframe, Candle>>>> = {};
    const nowMs = Date.now();

    // Primary: single fast batch call to TradingView FX/OANDA Scanner with live bid/ask midpoint
    const tvQuotes = await fetchTradingViewFxQuotes(400);

    const results = await Promise.all(
      REAL_MARKET_SYMBOLS.map(async (sym) => {
        const state = fxStore[sym];
        const wsFresh = isTvStreamAuthoritative(state, nowMs);
        const tv = tvQuotes[sym];

        // When exact TradingView FXCM WebSocket is connected/live, never overwrite its exact
        // OHLC bars/gaps with REST scanner ticks (which forge volume:0 flat bars at rollovers).
        if (wsFresh) {
          if (tv && Number.isFinite(tv.change24h)) {
            state.change24h = tv.change24h;
          }
          const arr15s = state.candles['15s'];
          const arr1m = state.candles['1m'];
          const arr5m = state.candles['5m'];
          const bar15s = arr15s[arr15s.length - 1];
          const bar1m = arr1m[arr1m.length - 1];
          const bar5m = arr5m[arr5m.length - 1];
          const prev15s = arr15s.length >= 2 ? arr15s[arr15s.length - 2] : undefined;
          const prev1m = arr1m.length >= 2 ? arr1m[arr1m.length - 2] : undefined;
          const prev5m = arr5m.length >= 2 ? arr5m[arr5m.length - 2] : undefined;
          return {
            sym,
            bars: bar15s && bar1m && bar5m ? { '15s': bar15s, '1m': bar1m, '5m': bar5m } : null,
            prevBars: {
              ...(prev15s ? { '15s': prev15s } : {}),
              ...(prev1m ? { '1m': prev1m } : {}),
              ...(prev5m ? { '5m': prev5m } : {}),
            },
          };
        }

        const barIsFresh = isTvBarFresh(state.lastBarTimeSec['1m'], Math.floor(nowMs / 1000), 60);
        if (!barIsFresh && nowMs - (lastStaleRefreshAt[sym] ?? 0) > 10_000) {
          lastStaleRefreshAt[sym] = nowMs;
          void refreshRealForexHistory(sym, '1m').catch(() => undefined);
          void refreshRealForexHistory(sym, '5m').catch(() => undefined);
        }

        if (tv) {
          // Avoid mixing REST scanner midpoint ticks over recently-updated exact live WS bars
          // (only when the persistent WebSocket is actually connected!).
          if (
            tvStream?.isConnected() &&
            barIsFresh &&
            state.tvExactLoaded['1m'] &&
            state.lastTvWsAt['1m'] > 0 &&
            nowMs - state.lastTvWsAt['1m'] < 90_000
          ) {
            if (Number.isFinite(tv.change24h)) {
              state.change24h = tv.change24h;
            }
            const arr15s = state.candles['15s'];
            const arr1m = state.candles['1m'];
            const arr5m = state.candles['5m'];
            const bar15s = arr15s[arr15s.length - 1];
            const bar1m = arr1m[arr1m.length - 1];
            const bar5m = arr5m[arr5m.length - 1];
            const prev15s = arr15s.length >= 2 ? arr15s[arr15s.length - 2] : undefined;
            const prev1m = arr1m.length >= 2 ? arr1m[arr1m.length - 2] : undefined;
            const prev5m = arr5m.length >= 2 ? arr5m[arr5m.length - 2] : undefined;
            return {
              sym,
              bars: bar15s && bar1m && bar5m ? { '15s': bar15s, '1m': bar1m, '5m': bar5m } : null,
              prevBars: {
                ...(prev15s ? { '15s': prev15s } : {}),
                ...(prev1m ? { '1m': prev1m } : {}),
                ...(prev5m ? { '5m': prev5m } : {}),
              },
            };
          }

          const before1mTime =
            state.candles['1m'].length > 0 ? state.candles['1m'][state.candles['1m'].length - 1].time : 0;
          const before5mTime =
            state.candles['5m'].length > 0 ? state.candles['5m'][state.candles['5m'].length - 1].time : 0;

          const bars = recordPriceTick(sym, tv.price, 'tradingview_fx', undefined, tv.change24h);
          if (bars) {
            // Reconcile the current 1m/5m bar OHLC with TradingView scanner's exact bar hint when valid
            // so serverless/REST-polled bars don't drift from the real candle open/high/low.
            const nowSec = Math.floor(nowMs / 1000);
            const decimals = ASSET_MAP[sym].decimals;
            const applyHint = (
              tf: '1m' | '5m',
              hint: { open: number; high: number; low: number; close: number } | undefined,
              tfSec: number
            ) => {
              if (!hint || hint.high <= hint.low) return;
              const arr = state.candles[tf];
              const tail = arr[arr.length - 1];
              const bucket = Math.floor(nowSec / tfSec) * tfSec;
              if (!tail || tail.time !== bucket) return;
              if (Math.abs(hint.close - tail.close) / Math.max(tail.close, 1e-6) > 0.01) return;
              const hasLiveVol = (tail.volume ?? 0) > 0;
              const mergedOpen = hasLiveVol ? tail.open : roundToDecimals(hint.open, decimals);
              const mergedClose = tail.close > 0 ? tail.close : roundToDecimals(hint.close, decimals);
              // Scanner hints can lag behind live ticks — only expand high/low wicks, never shrink them.
              const updated: Candle = {
                time: bucket,
                open: mergedOpen,
                high: roundToDecimals(
                  Math.max(tail.high, hint.high, mergedOpen, mergedClose),
                  decimals
                ),
                low: roundToDecimals(
                  Math.min(tail.low, hint.low, mergedOpen, mergedClose),
                  decimals
                ),
                close: mergedClose,
                volume: tail.volume ?? 0,
              };
              const next = arr.slice();
              next[next.length - 1] = updated;
              state.candles[tf] = next;
              bars[tf] = updated;
            };
            applyHint('1m', tv.bar1m, 60);
            applyHint('5m', tv.bar5m, 300);

            const after1mTime = bars['1m']?.time ?? 0;
            const after5mTime = bars['5m']?.time ?? 0;
            const rolled1m = before1mTime > 0 && after1mTime > before1mTime;
            const rolled5m = before5mTime > 0 && after5mTime > before5mTime;
            const gap1m = hasSuspiciousRolloverGap(state.candles['1m']);
            const gap5m = hasSuspiciousRolloverGap(state.candles['5m']);

            // Right after a minute/5m rollover or whenever a seam gap appears between prevBar and curBar
            // in non-WS/serverless mode, patch the recent exact TradingView bars immediately so prevBar
            // is never frozen truncated high/low above/below the new candle.
            if (
              (rolled1m || rolled5m || gap1m || gap5m) &&
              nowMs - (lastRolloverPatchAt[sym] ?? 0) >= 4_000
            ) {
              lastRolloverPatchAt[sym] = nowMs;
              const tasks: Array<Promise<boolean>> = [];
              if (rolled1m || gap1m) tasks.push(patchRecentExactBars(sym, '1m', nowMs));
              if (rolled5m || gap5m) tasks.push(patchRecentExactBars(sym, '5m', nowMs));
              await Promise.all(tasks);
              const patched15s = state.candles['15s'][state.candles['15s'].length - 1];
              const patched1m = state.candles['1m'][state.candles['1m'].length - 1];
              const patched5m = state.candles['5m'][state.candles['5m'].length - 1];
              if (patched15s) bars['15s'] = patched15s;
              if (patched1m) bars['1m'] = patched1m;
              if (patched5m) bars['5m'] = patched5m;
            }
          }

          const arr15s = state.candles['15s'];
          const arr1m = state.candles['1m'];
          const arr5m = state.candles['5m'];
          const prev15s = arr15s.length >= 2 ? arr15s[arr15s.length - 2] : undefined;
          const prev1m = arr1m.length >= 2 ? arr1m[arr1m.length - 2] : undefined;
          const prev5m = arr5m.length >= 2 ? arr5m[arr5m.length - 2] : undefined;
          return {
            sym,
            bars,
            prevBars: {
              ...(prev15s ? { '15s': prev15s } : {}),
              ...(prev1m ? { '1m': prev1m } : {}),
              ...(prev5m ? { '5m': prev5m } : {}),
            },
          };
        }

        // Prevent transient TV scanner timeouts from injecting Yahoo/Binance price spikes
        // that flip candles red/green over a recent FRESH TradingView FX quote.
        if (
          (barIsFresh || (state.tvExactLoaded['1m'] && Math.floor(nowMs / 1000) - state.lastBarTimeSec['1m'] <= 300)) &&
          state.provider === 'tradingview_fx' &&
          state.updatedAt > 0 &&
          nowMs - state.updatedAt < 45_000
        ) {
          const arr15s = state.candles['15s'];
          const arr1m = state.candles['1m'];
          const arr5m = state.candles['5m'];
          const bar15s = arr15s[arr15s.length - 1];
          const bar1m = arr1m[arr1m.length - 1];
          const bar5m = arr5m[arr5m.length - 1];
          const prev15s = arr15s.length >= 2 ? arr15s[arr15s.length - 2] : undefined;
          const prev1m = arr1m.length >= 2 ? arr1m[arr1m.length - 2] : undefined;
          const prev5m = arr5m.length >= 2 ? arr5m[arr5m.length - 2] : undefined;
          return {
            sym,
            bars: bar15s && bar1m && bar5m ? { '15s': bar15s, '1m': bar1m, '5m': bar5m } : null,
            prevBars: {
              ...(prev15s ? { '15s': prev15s } : {}),
              ...(prev1m ? { '1m': prev1m } : {}),
              ...(prev5m ? { '5m': prev5m } : {}),
            },
          };
        }

        const yahooSpot = await fetchYahooQuickSpot(sym);
        if (yahooSpot) {
          const bars = recordPriceTick(sym, yahooSpot.price, 'yahoo_fx', yahooSpot.prevClose);
          return { sym, bars, prevBars: undefined };
        }

        const binanceSpot = await fetchBinanceBookSpot(sym);
        if (binanceSpot !== null) {
          const bars = recordPriceTick(sym, binanceSpot, 'binance_fx');
          return { sym, bars, prevBars: undefined };
        }
        return { sym, bars: null, prevBars: undefined };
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
      if (r.prevBars) {
        prevBarsOut[r.sym] = r.prevBars;
      }
    }

    lastFreshPollAt = Date.now();

    if (onUpdate && Object.keys(tickersOut).length > 0) {
      onUpdate({
        tickers: tickersOut,
        bars: barsOut,
        prevBars: prevBarsOut,
        serverTime: Date.now(),
      });
    }
  } finally {
    pollInFlight = false;
  }
}

export async function initializeRealForexEngine(options?: {
  serverless?: boolean;
  onUpdate?: RealForexBroadcastFn;
}): Promise<void> {
  if (options?.onUpdate) {
    tvStreamBroadcastFn = options.onUpdate;
  }

  // Restore multi-week candle history archive before connecting so previous candles never vanish on restart.
  if (!options?.serverless) {
    hydrateRealForexArchivesFromDisk();
  }

  // Start persistent TradingView FX WebSocket stream on long-running Node servers
  // for exact sub-second live candles & gaps across all Real Forex pairs.
  if (!options?.serverless) {
    if (!tvStream) {
      tvStream = new TradingViewFxStream(applyExactTvBars);
    }
    tvStream.start();
    await tvStream.waitForInitialHistory(3000);
  }

  // Warm change24h metadata from scanner and fill any series not yet received from WS
  const tvQuotes = await fetchTradingViewFxQuotes(500).catch(() => ({} as Partial<Record<RealMarketSymbol, TvQuote>>));
  await Promise.all(
    REAL_MARKET_SYMBOLS.map(async (sym) => {
      const tv = tvQuotes[sym];
      if (tv && Number.isFinite(tv.change24h)) {
        fxStore[sym].change24h = tv.change24h;
        if (tv.change24h !== 0 && fxStore[sym].price > 0) {
          fxStore[sym].prevClose = fxStore[sym].price / (1 + tv.change24h / 100);
        }
      }
      if (!fxStore[sym].tvExactLoaded['1m']) {
        await refreshRealForexHistory(sym, '1m');
      }
      if (!fxStore[sym].tvExactLoaded['5m']) {
        await refreshRealForexHistory(sym, '5m');
      }
    })
  );
  if (!options?.serverless) {
    flushRealArchivesIfDue(true);
  }
}

export function stopRealForexStream(): void {
  flushRealArchivesIfDue(true);
  if (tvStream) {
    tvStream.stop();
    tvStream = null;
  }
}

export async function getRealForexLivePrice(
  symbol: RealMarketSymbol,
  forceFresh = false
): Promise<number> {
  const state = fxStore[symbol];
  const nowMs = Date.now();
  const ageMs = nowMs - state.updatedAt;
  const wsFresh = isTvStreamAuthoritative(state, nowMs);
  const barFresh =
    !isForexMarketOpenUtc(nowMs).open ||
    isTvBarFresh(state.lastBarTimeSec['1m'], Math.floor(nowMs / 1000), 60);
  const recentTvQuote =
    barFresh && state.provider === 'tradingview_fx' && state.updatedAt > 0 && ageMs < 15_000;
  if (!wsFresh && !recentTvQuote && (forceFresh || ageMs > 2500 || state.updatedAt === 0 || !barFresh)) {
    const tvQuotes = await fetchTradingViewFxQuotes();
    const tv = tvQuotes[symbol];
    if (tv) {
      recordPriceTick(symbol, tv.price, 'tradingview_fx', undefined, tv.change24h);
    } else if (!barFresh || state.provider !== 'tradingview_fx' || state.updatedAt === 0 || ageMs > 30_000) {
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
