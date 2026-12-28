import {
  ASSET_MAP,
  REAL_MARKET_SYMBOLS,
  getTradingViewInterval,
  type RealMarketSymbol,
  type Timeframe,
} from '../shared/trading.ts';
import { roundToDecimals } from '../shared/otcEngine.ts';
import type { Candle } from '../utils/candles.ts';

export const TV_FX_WS_URL = 'wss://data.tradingview.com/socket.io/websocket';

export const TV_FX_WS_SYMBOLS: Record<RealMarketSymbol, string> = {
  EURUSD: 'FX:EURUSD',
  GBPUSD: 'FX:GBPUSD',
  USDJPY: 'FX:USDJPY',
  EURJPY: 'FX:EURJPY',
  CADJPY: 'FX:CADJPY',
};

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
    byTime.set(time, {
      time,
      open: rOpen,
      high: rHigh,
      low: rLow,
      close: rClose,
      volume: Number.isFinite(raw.volume) && (raw.volume ?? 0) >= 0 ? Math.round(raw.volume ?? 0) : 0,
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
  isInitialHistory: boolean
) => void;

interface SessionMeta {
  symbol: RealMarketSymbol;
  interval: '1m' | '5m';
  receivedInitial: boolean;
}

/**
 * Persistent single-connection TradingView FXCM WebSocket stream covering
 * EURUSD, GBPUSD, USDJPY, EURJPY, CADJPY across both 1m and 5m exact OHLC bars.
 */
export class TradingViewFxStream {
  private ws: WebSocket | null = null;
  private sessions = new Map<string, SessionMeta>();
  private running = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lastMessageAt = 0;
  private onBars: TvStreamBarsCallback;
  private initialWaiters: Array<() => void> = [];
  private initialResolvedCount = 0;

  constructor(onBars: TvStreamBarsCallback) {
    this.onBars = onBars;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.connect();
    this.watchdogTimer = setInterval(() => {
      if (!this.running) return;
      if (this.ws && Date.now() - this.lastMessageAt > 45_000) {
        this.safeCloseSocket();
        this.scheduleReconnect();
      }
    }, 15_000);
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

  private connect(): void {
    this.safeCloseSocket();
    this.sessions.clear();
    const socket = createTvWebSocket();
    if (!socket) return;

    this.ws = socket;
    this.lastMessageAt = Date.now();
    const randSuffix = Math.random().toString(36).slice(2, 8);

    socket.onopen = () => {
      if (this.ws !== socket || !this.running) return;
      this.reconnectAttempts = 0;
      this.lastMessageAt = Date.now();
      try {
        socket.send(encodeTvFrame({ m: 'set_auth_token', p: ['unauthorized_user_token'] }));
        REAL_MARKET_SYMBOLS.forEach((sym, idx) => {
          const tvSym = TV_FX_WS_SYMBOLS[sym];
          const symPayload = JSON.stringify({ symbol: tvSym, adjustment: 'splits' });

          const cs1 = `cs1_${randSuffix}_${idx}`;
          this.sessions.set(cs1, { symbol: sym, interval: '1m', receivedInitial: false });
          socket.send(encodeTvFrame({ m: 'chart_create_session', p: [cs1, ''] }));
          socket.send(encodeTvFrame({ m: 'resolve_symbol', p: [cs1, `sym1_${idx}`, `=${symPayload}`] }));
          socket.send(encodeTvFrame({ m: 'create_series', p: [cs1, 'sds_1', 's1', `sym1_${idx}`, '1', 240] }));

          const cs5 = `cs5_${randSuffix}_${idx}`;
          this.sessions.set(cs5, { symbol: sym, interval: '5m', receivedInitial: false });
          socket.send(encodeTvFrame({ m: 'chart_create_session', p: [cs5, ''] }));
          socket.send(encodeTvFrame({ m: 'resolve_symbol', p: [cs5, `sym5_${idx}`, `=${symPayload}`] }));
          socket.send(encodeTvFrame({ m: 'create_series', p: [cs5, 'sds_1', 's1', `sym5_${idx}`, '5', 240] }));
        });
      } catch {
        this.safeCloseSocket();
        this.scheduleReconnect();
      }
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      this.lastMessageAt = Date.now();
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
          if ((msg.m !== 'timescale_update' && msg.m !== 'du') || !Array.isArray(msg.p)) {
            continue;
          }
          const sessionId = typeof msg.p[0] === 'string' ? msg.p[0] : '';
          const meta = this.sessions.get(sessionId);
          if (!meta) continue;
          const payloadObj = msg.p[1] as { sds_1?: { s?: Array<{ v?: unknown }> } } | undefined;
          const rawSeries = payloadObj?.sds_1?.s;
          if (!Array.isArray(rawSeries) || rawSeries.length === 0) continue;

          const decimals = ASSET_MAP[meta.symbol].decimals;
          const parsedBars: Candle[] = [];
          for (const item of rawSeries) {
            const bar = parseTvOhlcRow(item?.v, decimals);
            if (bar) parsedBars.push(bar);
          }
          if (parsedBars.length === 0) continue;

          const isInitial = !meta.receivedInitial;
          if (isInitial) {
            meta.receivedInitial = true;
            if (meta.interval === '1m') {
              this.initialResolvedCount += 1;
              if (this.initialResolvedCount >= REAL_MARKET_SYMBOLS.length) {
                this.resolveInitialWaiters();
              }
            }
          }

          this.onBars(meta.symbol, meta.interval, parsedBars, isInitial);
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

/**
 * One-shot TradingView FXCM historical snapshot over WebSocket for serverless
 * environments (or cold fetches when the persistent stream isn't open).
 */
export async function fetchTradingViewHistorySnapshot(
  symbol: RealMarketSymbol,
  interval: Timeframe,
  count = 240,
  timeoutMs = 4200
): Promise<Candle[] | null> {
  const socket = createTvWebSocket();
  if (!socket) return null;

  const tvSym = TV_FX_WS_SYMBOLS[symbol];
  const tvInterval = getTradingViewInterval(interval);
  const decimals = ASSET_MAP[symbol].decimals;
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

    const timer = setTimeout(() => finish(null), timeoutMs);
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
