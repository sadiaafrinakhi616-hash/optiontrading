import {
  ASSET_MAP,
  REAL_MARKET_SYMBOLS,
  getTimeframeSeconds,
  getTradingViewInterval,
  isForexMarketOpenUtc,
  type RealMarketSymbol,
  type Timeframe,
} from '../shared/trading.ts';
import { roundToDecimals } from '../shared/otcEngine.ts';
import type { Candle } from '../utils/candles.ts';

export const TV_FX_WS_URL = 'wss://data.tradingview.com/socket.io/websocket';

export const TV_FX_PROVIDER_PREFIXES = [
  'OANDA',
  'PEPPERSTONE',
  'FX',
  'CAPITALCOM',
  'FX_IDC',
] as const;

export type TvFxProviderPrefix = (typeof TV_FX_PROVIDER_PREFIXES)[number];

export function buildTvProviderSymbol(
  prefix: TvFxProviderPrefix,
  symbol: RealMarketSymbol
): string {
  return `${prefix}:${symbol}`;
}

export const TV_FX_WS_SYMBOLS: Record<RealMarketSymbol, string> = {
  EURUSD: buildTvProviderSymbol('OANDA', 'EURUSD'),
  GBPUSD: buildTvProviderSymbol('OANDA', 'GBPUSD'),
  USDJPY: buildTvProviderSymbol('OANDA', 'USDJPY'),
  EURJPY: buildTvProviderSymbol('OANDA', 'EURJPY'),
  CADJPY: buildTvProviderSymbol('OANDA', 'CADJPY'),
  AUDCAD: buildTvProviderSymbol('OANDA', 'AUDCAD'),
  GBPAUD: buildTvProviderSymbol('OANDA', 'GBPAUD'),
  EURAUD: buildTvProviderSymbol('OANDA', 'EURAUD'),
  GBPCAD: buildTvProviderSymbol('OANDA', 'GBPCAD'),
  USDCAD: buildTvProviderSymbol('OANDA', 'USDCAD'),
  CHFJPY: buildTvProviderSymbol('OANDA', 'CHFJPY'),
  EURCHF: buildTvProviderSymbol('OANDA', 'EURCHF'),
  USDCHF: buildTvProviderSymbol('OANDA', 'USDCHF'),
  GBPJPY: buildTvProviderSymbol('OANDA', 'GBPJPY'),
};

/**
 * Maximum acceptable candle age (in seconds) before a live Forex feed is considered
 * stale/frozen and automatic broker failover kicks in.
 */
export function getMaxStaleSecondsForInterval(intervalSec: number): number {
  if (intervalSec <= 60) return 180;
  if (intervalSec <= 300) return 600;
  return Math.max(intervalSec * 2 + 120, 600);
}

/**
 * Checks whether a candle timestamp is genuinely fresh relative to wall-clock UTC time.
 */
export function isTvBarFresh(
  barTimeSec: number,
  nowSec: number,
  intervalSec: number
): boolean {
  if (!Number.isFinite(barTimeSec) || barTimeSec <= 0) return false;
  if (!Number.isFinite(nowSec) || nowSec <= 0) return false;
  const ageSec = nowSec - barTimeSec;
  if (ageSec < -120) return false;
  return ageSec <= getMaxStaleSecondsForInterval(intervalSec);
}

/**
 * Detects feeds like FX_IDC:GBPUSD that silently drop the final pippet digit
 * (e.g. 4-decimal 1.2667/1.2668 quantization on a 5-decimal pair), which renders
 * rigid 1-pip staircase / flat barcode candles.
 */
export function isLowPrecisionQuantizedSeries(
  bars: readonly Candle[],
  decimals: number
): boolean {
  if (decimals < 3 || bars.length < 8) return false;
  const sample = bars.slice(-24);
  const scale = Math.pow(10, decimals);
  let totalPrices = 0;
  let quantizedTo10 = 0;
  for (const b of sample) {
    for (const p of [b.open, b.high, b.low, b.close]) {
      if (!Number.isFinite(p) || p <= 0) continue;
      totalPrices += 1;
      const units = Math.round(p * scale);
      if (Math.abs(units % 10) === 0) {
        quantizedTo10 += 1;
      }
    }
  }
  return totalPrices >= 16 && quantizedTo10 / totalPrices >= 0.85;
}

export function encodeTvFrame(payload: string | Record<string, unknown>): string {
  const s = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return `~m~${s.length}~m~${s}`;
}

export function parseTvFrames(raw: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < raw.length) {
    if (!raw.startsWith('~m~', i)) break;
    const lenEnd = raw.indexOf('~m~', i + 3);
    if (lenEnd === -1) break;
    const len = Number(raw.slice(i + 3, lenEnd));
    if (!Number.isFinite(len) || len < 0) break;
    const start = lenEnd + 3;
    const end = start + len;
    if (end > raw.length) break;
    out.push(raw.slice(start, end));
    i = end;
  }
  return out;
}

/**
 * Parse a single TradingView `timescale_update` / `du` OHLC row:
 * `[timestampSec, open, high, low, close, volume?]`
 */
export function parseTvOhlcRow(raw: unknown, decimals: number): Candle | null {
  if (!Array.isArray(raw) || raw.length < 5) return null;
  const ts = Number(raw[0]);
  const open = Number(raw[1]);
  const high = Number(raw[2]);
  const low = Number(raw[3]);
  const close = Number(raw[4]);
  const volume = raw.length >= 6 ? Number(raw[5]) : 0;

  if (
    !Number.isFinite(ts) ||
    !Number.isFinite(open) ||
    !Number.isFinite(high) ||
    !Number.isFinite(low) ||
    !Number.isFinite(close) ||
    ts <= 0 ||
    open <= 0 ||
    close <= 0
  ) {
    return null;
  }

  const rOpen = roundToDecimals(open, decimals);
  const rClose = roundToDecimals(close, decimals);
  const rHigh = roundToDecimals(Math.max(rOpen, rClose, high), decimals);
  const rLow = roundToDecimals(Math.min(rOpen, rClose, low), decimals);

  return {
    time: Math.floor(ts),
    open: rOpen,
    high: rHigh,
    low: rLow,
    close: rClose,
    volume: Number.isFinite(volume) && volume >= 0 ? Math.round(volume) : 0,
  };
}

/**
 * Normalize authoritative TradingView FXCM OHLC bars strictly verbatim:
 * - Preserves TRUE open/high/low/close, real dojis, and real gap-up / gap-down jumps.
 * - Sorts ascending, deduplicates by timestamp, and drops any future bucket beyond maxTimeSec.
 */
export function normalizeExactRealOhlcBars(
  bars: Candle[],
  decimals: number,
  maxTimeSec?: number,
  limit = 240
): Candle[] {
  if (bars.length === 0) return [];
  const byTime = new Map<number, Candle>();
  for (const b of bars) {
    if (
      !Number.isFinite(b.time) ||
      !Number.isFinite(b.open) ||
      !Number.isFinite(b.high) ||
      !Number.isFinite(b.low) ||
      !Number.isFinite(b.close) ||
      b.open <= 0 ||
      b.close <= 0
    ) {
      continue;
    }
    const time = Math.floor(b.time);
    if (typeof maxTimeSec === 'number' && time > maxTimeSec) {
      continue;
    }
    const rOpen = roundToDecimals(b.open, decimals);
    const rClose = roundToDecimals(b.close, decimals);
    const rHigh = roundToDecimals(Math.max(rOpen, rClose, b.high), decimals);
    const rLow = roundToDecimals(Math.min(rOpen, rClose, b.low), decimals);
    byTime.set(time, {
      time,
      open: rOpen,
      high: rHigh,
      low: rLow,
      close: rClose,
      volume: Number.isFinite(b.volume) && (b.volume ?? 0) >= 0 ? Math.round(b.volume ?? 0) : 0,
    });
  }
  return Array.from(byTime.values())
    .sort((a, b) => a.time - b.time)
    .slice(-limit);
}

/**
 * Merge incoming exact TradingView `timescale_update` / `du` bars into existing history
 * while preserving every real gap-up / gap-down, body, wick, and volume verbatim.
 */
export function mergeExactRealOhlcBars(
  existing: Candle[],
  incoming: Candle[],
  decimals: number,
  maxTimeSec?: number,
  limit = 240
): { candles: Candle[]; latestBar: Candle | null } {
  if (incoming.length === 0) {
    return { candles: existing, latestBar: existing[existing.length - 1] ?? null };
  }
  const byTime = new Map<number, Candle>();
  for (const b of existing) {
    if (typeof maxTimeSec === 'number' && b.time > maxTimeSec) continue;
    byTime.set(b.time, b);
  }
  for (const raw of incoming) {
    const time = Math.floor(raw.time);
    if (typeof maxTimeSec === 'number' && time > maxTimeSec) continue;
    const rOpen = roundToDecimals(raw.open, decimals);
    const rClose = roundToDecimals(raw.close, decimals);
    const rHigh = roundToDecimals(Math.max(rOpen, rClose, raw.high), decimals);
    const rLow = roundToDecimals(Math.min(rOpen, rClose, raw.low), decimals);
    const prev = byTime.get(time);
    const prevVol = prev?.volume ?? 0;
    const incomingVol = Number.isFinite(raw.volume) && (raw.volume ?? 0) >= 0 ? Math.round(raw.volume ?? 0) : 0;
    if (prev && prevVol > 0 && incomingVol > 0) {
      if (incomingVol < prevVol) {
        // Stale snapshot for the same candle: never revert close/volume or shrink real wicks.
        byTime.set(time, {
          time,
          open: prev.open,
          high: roundToDecimals(Math.max(prev.high, rHigh), decimals),
          low: roundToDecimals(Math.min(prev.low, rLow), decimals),
          close: prev.close,
          volume: prevVol,
        });
        continue;
      }
      byTime.set(time, {
        time,
        open: rOpen,
        high: roundToDecimals(Math.max(prev.high, rHigh), decimals),
        low: roundToDecimals(Math.min(prev.low, rLow), decimals),
        close: rClose,
        volume: incomingVol,
      });
      continue;
    }
    byTime.set(time, {
      time,
      open: rOpen,
      high: rHigh,
      low: rLow,
      close: rClose,
      volume: incomingVol,
    });
  }
  const candles = Array.from(byTime.values())
    .sort((a, b) => a.time - b.time)
    .slice(-limit);
  return {
    candles,
    latestBar: candles.length > 0 ? candles[candles.length - 1] : null,
  };
}

function createTvWebSocket(): WebSocket | null {
  if (typeof globalThis.WebSocket !== 'function') return null;
  try {
    // Node 22 Undici WebSocket accepts `{ headers }` as second arg.
    return new (globalThis.WebSocket as unknown as new (
      url: string,
      opts?: { headers?: Record<string, string> }
    ) => WebSocket)(TV_FX_WS_URL, {
      headers: {
        Origin: 'https://www.tradingview.com',
        'User-Agent': 'Mozilla/5.0 (compatible; MarketSync/1.0)',
      },
    });
  } catch {
    return null;
  }
}

export type TvStreamBarsCallback = (
  symbol: RealMarketSymbol,
  interval: '1m' | '5m',
  bars: Candle[],
  isInitialHistory: boolean,
  sourceTvSymbol?: string
) => void;

interface SessionMeta {
  symbol: RealMarketSymbol;
  interval: '1m' | '5m';
  tvSymbol: string;
  providerIdx: number;
  receivedInitial: boolean;
}

interface SymbolStreamState {
  providerIdx: number;
  lastBarTimeSec: Record<'1m' | '5m', number>;
  lastMessageAt: number;
  lastRotateAt: number;
  initialResolved: boolean;
  sessionIds: Partial<Record<'1m' | '5m', string>>;
  sessionSeq: number;
}

function createSymbolStreamState(): SymbolStreamState {
  return {
    providerIdx: 0,
    lastBarTimeSec: { '1m': 0, '5m': 0 },
    lastMessageAt: 0,
    lastRotateAt: 0,
    initialResolved: false,
    sessionIds: {},
    sessionSeq: 0,
  };
}

/**
 * Persistent single-connection TradingView FX WebSocket stream covering
 * EURUSD, GBPUSD, USDJPY, EURJPY, CADJPY across both 1m and 5m exact OHLC bars.
 * Automatically detects stale/frozen broker feeds (like an FXCM outage) and hot-rotates
 * affected symbols across OANDA -> FX_IDC -> PEPPERSTONE -> CAPITALCOM -> FX.
 */
export class TradingViewFxStream {
  private ws: WebSocket | null = null;
  private sessions = new Map<string, SessionMeta>();
  private symbolStates = Object.fromEntries(
    REAL_MARKET_SYMBOLS.map((sym) => [sym, createSymbolStreamState()] as const)
  ) as Record<RealMarketSymbol, SymbolStreamState>;
  private running = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lastMessageAt = 0;
  private socketConnNonce = '';
  private onBars: TvStreamBarsCallback;
  private initialWaiters: Array<() => void> = [];
  private initialResolvedCount = 0;

  constructor(onBars: TvStreamBarsCallback) {
    this.onBars = onBars;
  }

  public getActiveTvSymbol(symbol: RealMarketSymbol): string {
    const st = this.symbolStates[symbol];
    const prefix = TV_FX_PROVIDER_PREFIXES[st?.providerIdx ?? 0] ?? 'OANDA';
    return buildTvProviderSymbol(prefix, symbol);
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.connect();
    this.watchdogTimer = setInterval(() => {
      if (!this.running) return;
      const nowMs = Date.now();
      if (this.ws && nowMs - this.lastMessageAt > 45_000) {
        this.safeCloseSocket();
        this.scheduleReconnect();
        return;
      }
      if (!this.isConnected() || !isForexMarketOpenUtc(nowMs).open) {
        return;
      }
      const nowSec = Math.floor(nowMs / 1000);
      for (const sym of REAL_MARKET_SYMBOLS) {
        const st = this.symbolStates[sym];
        const barTime1m = st.lastBarTimeSec['1m'];
        const barStale = barTime1m > 0 && !isTvBarFresh(barTime1m, nowSec, 60);
        // Keep calm Forex pairs pinned to OANDA/full-precision brokers; only rotate on real silence/staleness.
        const silentTooLong = st.lastMessageAt > 0 && nowMs - st.lastMessageAt > 110_000;
        const neverReceived =
          st.lastMessageAt === 0 && nowMs - this.lastMessageAt < 30_000 && st.lastRotateAt > 0
            ? nowMs - st.lastRotateAt > 22_000
            : false;
        // If forced onto last-resort FX_IDC, periodically probe back to OANDA (index 0).
        const onLastResort = TV_FX_PROVIDER_PREFIXES[st.providerIdx] === 'FX_IDC';
        const retryPrimaryFromLastResort =
          onLastResort && st.lastRotateAt > 0 && nowMs - st.lastRotateAt > 45_000;
        if (barStale || silentTooLong || neverReceived) {
          this.rotateSymbolProvider(sym, nowMs);
        } else if (retryPrimaryFromLastResort) {
          st.providerIdx = TV_FX_PROVIDER_PREFIXES.length - 1; // rotateSymbolProvider increments mod len -> 0 (OANDA)
          this.rotateSymbolProvider(sym, nowMs, true);
        }
      }
    }, 10_000);
    if (typeof this.watchdogTimer.unref === 'function') {
      this.watchdogTimer.unref();
    }
  }

  public stop(): void {
    this.running = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    this.safeCloseSocket();
    this.resolveInitialWaiters();
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === 1;
  }

  public waitForInitialHistory(timeoutMs = 2800): Promise<void> {
    if (this.initialResolvedCount >= REAL_MARKET_SYMBOLS.length) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      this.initialWaiters.push(done);
    });
  }

  private markSymbolInitialResolved(sym: RealMarketSymbol): void {
    const st = this.symbolStates[sym];
    if (st.initialResolved) return;
    st.initialResolved = true;
    this.initialResolvedCount += 1;
    if (this.initialResolvedCount >= REAL_MARKET_SYMBOLS.length) {
      this.resolveInitialWaiters();
    }
  }

  private resolveInitialWaiters(): void {
    const waiters = this.initialWaiters.splice(0);
    for (const w of waiters) w();
  }

  private safeCloseSocket(): void {
    const socket = this.ws;
    this.ws = null;
    if (!socket) return;
    try {
      socket.close();
    } catch {
      // Ignore close error
    }
  }

  private scheduleReconnect(): void {
    if (!this.running || this.reconnectTimer) return;
    const delayMs = Math.min(15_000, 1500 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 5);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.running) this.connect();
    }, delayMs);
    if (typeof this.reconnectTimer.unref === 'function') {
      this.reconnectTimer.unref();
    }
  }

  private subscribeSymbol(socket: WebSocket, sym: RealMarketSymbol): void {
    const st = this.symbolStates[sym];
    const prefix = TV_FX_PROVIDER_PREFIXES[st.providerIdx] ?? 'OANDA';
    const tvSym = buildTvProviderSymbol(prefix, sym);
    const symPayload = JSON.stringify({ symbol: tvSym, adjustment: 'splits' });
    const seq = ++st.sessionSeq;
    const symKey = `${sym}_${seq}`;

    // Delete any prior sessions for this symbol so stale broker frames stop cleanly.
    const old1 = st.sessionIds['1m'];
    const old5 = st.sessionIds['5m'];
    if (old1) {
      this.sessions.delete(old1);
      try {
        socket.send(encodeTvFrame({ m: 'chart_delete_session', p: [old1] }));
      } catch {
        // Ignore send error
      }
    }
    if (old5) {
      this.sessions.delete(old5);
      try {
        socket.send(encodeTvFrame({ m: 'chart_delete_session', p: [old5] }));
      } catch {
        // Ignore send error
      }
    }

    const cs1 = `cs1_${this.socketConnNonce}_${symKey}`;
    const cs5 = `cs5_${this.socketConnNonce}_${symKey}`;
    st.sessionIds = { '1m': cs1, '5m': cs5 };
    st.lastBarTimeSec = { '1m': 0, '5m': 0 };
    st.lastMessageAt = 0;

    this.sessions.set(cs1, {
      symbol: sym,
      interval: '1m',
      tvSymbol: tvSym,
      providerIdx: st.providerIdx,
      receivedInitial: false,
    });
    socket.send(encodeTvFrame({ m: 'chart_create_session', p: [cs1, ''] }));
    socket.send(encodeTvFrame({ m: 'resolve_symbol', p: [cs1, `sym1_${symKey}`, `=${symPayload}`] }));
    socket.send(encodeTvFrame({ m: 'create_series', p: [cs1, 'sds_1', 's1', `sym1_${symKey}`, '1', 240] }));

    this.sessions.set(cs5, {
      symbol: sym,
      interval: '5m',
      tvSymbol: tvSym,
      providerIdx: st.providerIdx,
      receivedInitial: false,
    });
    socket.send(encodeTvFrame({ m: 'chart_create_session', p: [cs5, ''] }));
    socket.send(encodeTvFrame({ m: 'resolve_symbol', p: [cs5, `sym5_${symKey}`, `=${symPayload}`] }));
    socket.send(encodeTvFrame({ m: 'create_series', p: [cs5, 'sds_1', 's1', `sym5_${symKey}`, '5', 240] }));
  }

  private rotateSymbolProvider(sym: RealMarketSymbol, nowMs: number, force = false): void {
    const socket = this.ws;
    if (!socket || socket.readyState !== 1) return;
    const st = this.symbolStates[sym];
    if (!force && st.lastRotateAt > 0 && nowMs - st.lastRotateAt < 8_000) {
      return;
    }
    st.lastRotateAt = nowMs;
    st.providerIdx = (st.providerIdx + 1) % TV_FX_PROVIDER_PREFIXES.length;
    try {
      this.subscribeSymbol(socket, sym);
    } catch {
      this.safeCloseSocket();
      this.scheduleReconnect();
    }
  }

  private connect(): void {
    this.safeCloseSocket();
    this.sessions.clear();
    const socket = createTvWebSocket();
    if (!socket) return;

    this.ws = socket;
    this.lastMessageAt = Date.now();
    this.socketConnNonce = Math.random().toString(36).slice(2, 8);

    socket.onopen = () => {
      if (this.ws !== socket || !this.running) return;
      this.reconnectAttempts = 0;
      this.lastMessageAt = Date.now();
      try {
        socket.send(encodeTvFrame({ m: 'set_auth_token', p: ['unauthorized_user_token'] }));
        for (const sym of REAL_MARKET_SYMBOLS) {
          this.symbolStates[sym].lastRotateAt = Date.now();
          this.subscribeSymbol(socket, sym);
        }
      } catch {
        this.safeCloseSocket();
        this.scheduleReconnect();
      }
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      const nowMs = Date.now();
      const nowSec = Math.floor(nowMs / 1000);
      const marketOpen = isForexMarketOpenUtc(nowMs).open;
      this.lastMessageAt = nowMs;
      const raw = typeof event.data === 'string' ? event.data : String(event.data ?? '');
      for (const frame of parseTvFrames(raw)) {
        if (frame.startsWith('~h~')) {
          try {
            socket.send(encodeTvFrame(frame));
          } catch {
            // Will reconnect on close
          }
          continue;
        }
        try {
          const msg = JSON.parse(frame) as {
            m?: string;
            p?: Array<unknown>;
          };
          if (!Array.isArray(msg.p)) continue;
          const sessionId = typeof msg.p[0] === 'string' ? msg.p[0] : '';
          const meta = this.sessions.get(sessionId);
          if (!meta) continue;

          if (msg.m === 'series_error' || msg.m === 'symbol_error') {
            this.rotateSymbolProvider(meta.symbol, nowMs, true);
            continue;
          }

          if (msg.m !== 'timescale_update' && msg.m !== 'du') {
            continue;
          }

          const payloadObj = msg.p[1] as { sds_1?: { s?: Array<{ v?: unknown }> } } | undefined;
          const rawSeries = payloadObj?.sds_1?.s;
          if (!Array.isArray(rawSeries) || rawSeries.length === 0) continue;

          const decimals = ASSET_MAP[meta.symbol].decimals;
          const parsedBars: Candle[] = [];
          let maxBarTime = 0;
          for (const item of rawSeries) {
            const bar = parseTvOhlcRow(item?.v, decimals);
            if (bar) {
              parsedBars.push(bar);
              if (bar.time > maxBarTime) maxBarTime = bar.time;
            }
          }
          if (parsedBars.length === 0) continue;

          const st = this.symbolStates[meta.symbol];
          const intervalSec = meta.interval === '1m' ? 60 : 300;
          const isFresh = !marketOpen || isTvBarFresh(maxBarTime, nowSec, intervalSec);
          const isInitial = !meta.receivedInitial;

          if (isInitial) {
            meta.receivedInitial = true;
          }

          if (!isFresh && marketOpen) {
            // Broker feed returned stale/frozen bars while Forex is open — failover immediately.
            this.rotateSymbolProvider(meta.symbol, nowMs, isInitial);
            continue;
          }

          if (maxBarTime > st.lastBarTimeSec[meta.interval]) {
            st.lastBarTimeSec[meta.interval] = maxBarTime;
          }
          st.lastMessageAt = nowMs;

          if (meta.interval === '1m') {
            this.markSymbolInitialResolved(meta.symbol);
          }

          this.onBars(meta.symbol, meta.interval, parsedBars, isInitial, meta.tvSymbol);
        } catch {
          // Ignore malformed non-series frame
        }
      }
    };

    socket.onerror = () => {
      if (this.ws !== socket) return;
      this.safeCloseSocket();
      this.scheduleReconnect();
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.scheduleReconnect();
    };
  }
}

export interface TvHistorySnapshotResult {
  bars: Candle[];
  tvSymbol: string;
}

function fetchSingleTvProviderSnapshot(
  tvSym: string,
  tvInterval: string,
  decimals: number,
  count: number,
  timeoutMs: number
): Promise<Candle[] | null> {
  const socket = createTvWebSocket();
  if (!socket) return Promise.resolve(null);

  const sessionId = `snap_${Math.random().toString(36).slice(2, 8)}`;

  return new Promise<Candle[] | null>((resolve) => {
    let settled = false;
    const finish = (result: Candle[] | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // Ignore
      }
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), Math.max(400, timeoutMs));
    if (typeof timer.unref === 'function') timer.unref();

    socket.onopen = () => {
      try {
        const symPayload = JSON.stringify({ symbol: tvSym, adjustment: 'splits' });
        socket.send(encodeTvFrame({ m: 'set_auth_token', p: ['unauthorized_user_token'] }));
        socket.send(encodeTvFrame({ m: 'chart_create_session', p: [sessionId, ''] }));
        socket.send(encodeTvFrame({ m: 'resolve_symbol', p: [sessionId, 'sds_sym', `=${symPayload}`] }));
        socket.send(encodeTvFrame({ m: 'create_series', p: [sessionId, 'sds_1', 's1', 'sds_sym', tvInterval, count] }));
      } catch {
        finish(null);
      }
    };

    socket.onmessage = (event) => {
      const raw = typeof event.data === 'string' ? event.data : String(event.data ?? '');
      for (const frame of parseTvFrames(raw)) {
        if (frame.startsWith('~h~')) {
          try {
            socket.send(encodeTvFrame(frame));
          } catch {
            // Ignore
          }
          continue;
        }
        try {
          const msg = JSON.parse(frame) as { m?: string; p?: Array<unknown> };
          if (msg.m === 'timescale_update' && Array.isArray(msg.p) && msg.p[0] === sessionId) {
            const payloadObj = msg.p[1] as { sds_1?: { s?: Array<{ v?: unknown }> } } | undefined;
            const rawSeries = payloadObj?.sds_1?.s;
            if (Array.isArray(rawSeries) && rawSeries.length > 0) {
              const bars: Candle[] = [];
              for (const item of rawSeries) {
                const bar = parseTvOhlcRow(item?.v, decimals);
                if (bar) bars.push(bar);
              }
              if (bars.length > 0) {
                finish(bars);
                return;
              }
            }
          } else if (msg.m === 'series_error' || msg.m === 'symbol_error') {
            finish(null);
            return;
          }
        } catch {
          // Ignore non-JSON frame
        }
      }
    };

    socket.onerror = () => finish(null);
    socket.onclose = () => finish(null);
  });
}

/**
 * One-shot TradingView FX historical snapshot over WebSocket with automatic
 * multi-provider failover (OANDA -> FX_IDC -> PEPPERSTONE -> CAPITALCOM -> FX).
 * During open Forex market hours, skips frozen/stale providers immediately.
 */
export async function fetchTradingViewHistorySnapshotWithMeta(
  symbol: RealMarketSymbol,
  interval: Timeframe,
  count = 240,
  timeoutMs = 5500,
  preferredTvSymbol?: string
): Promise<TvHistorySnapshotResult | null> {
  const tvInterval = getTradingViewInterval(interval);
  const decimals = ASSET_MAP[symbol].decimals;
  const intervalSec = getTimeframeSeconds(interval);
  const startedAt = Date.now();
  const marketOpen = isForexMarketOpenUtc(startedAt).open;

  let bestFallback: TvHistorySnapshotResult | null = null;
  let bestFallbackLastTime = 0;

  const preferredPrefix = preferredTvSymbol?.includes(':')
    ? (preferredTvSymbol.split(':')[0] as TvFxProviderPrefix)
    : null;
  // Never stay pinned to FX_IDC (4-decimal quantized barcode on major pairs); always prefer OANDA first.
  const orderedPrefixes =
    preferredPrefix &&
    preferredPrefix !== 'FX_IDC' &&
    (TV_FX_PROVIDER_PREFIXES as readonly string[]).includes(preferredPrefix)
      ? [
          preferredPrefix,
          ...TV_FX_PROVIDER_PREFIXES.filter((p) => p !== preferredPrefix),
        ]
      : TV_FX_PROVIDER_PREFIXES;

  let bestFreshLowPrec: TvHistorySnapshotResult | null = null;

  for (let i = 0; i < orderedPrefixes.length; i += 1) {
    const prefix = orderedPrefixes[i];
    const elapsed = Date.now() - startedAt;
    const remaining = timeoutMs - elapsed;
    if (remaining <= 400) break;

    const tvSym = buildTvProviderSymbol(prefix, symbol);
    // Give the primary/pinned broker (OANDA) extra headroom so cold starts stay 100% consistent across refreshes.
    const attemptBudget = i === 0 ? Math.min(3600, remaining) : Math.min(2200, remaining);
    const bars = await fetchSingleTvProviderSnapshot(
      tvSym,
      tvInterval,
      decimals,
      count,
      attemptBudget
    );
    if (!bars || bars.length === 0) continue;

    let maxTime = 0;
    for (const b of bars) {
      if (b.time > maxTime) maxTime = b.time;
    }

    const lowPrec = isLowPrecisionQuantizedSeries(bars, decimals);
    const nowSec = Math.floor(Date.now() / 1000);
    const fresh = !marketOpen || isTvBarFresh(maxTime, nowSec, intervalSec);

    if (fresh && !lowPrec) {
      return { bars, tvSymbol: tvSym };
    }
    if (fresh && lowPrec && !bestFreshLowPrec) {
      bestFreshLowPrec = { bars, tvSymbol: tvSym };
      continue;
    }

    if (maxTime > bestFallbackLastTime && (!lowPrec || !bestFallback)) {
      bestFallbackLastTime = maxTime;
      bestFallback = { bars, tvSymbol: tvSym };
    }
  }

  return bestFreshLowPrec ?? bestFallback;
}

export async function fetchTradingViewHistorySnapshot(
  symbol: RealMarketSymbol,
  interval: Timeframe,
  count = 240,
  timeoutMs = 5500
): Promise<Candle[] | null> {
  const res = await fetchTradingViewHistorySnapshotWithMeta(symbol, interval, count, timeoutMs);
  return res ? res.bars : null;
}
