import { mergeCandleSeries, type Candle } from './candles.ts';

const DB_NAME = 'zm_candle_history_v1';
const STORE_NAME = 'series';
const MAX_LOCAL_CACHED_BARS = 12_000;

type CompactBarTuple = [number, number, number, number, number, number];

function openCandleDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        } catch {
          // Ignore upgrade errors in restricted browsers
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function encodeCompact(candles: readonly Candle[]): CompactBarTuple[] {
  const trimmed =
    candles.length > MAX_LOCAL_CACHED_BARS
      ? candles.slice(-MAX_LOCAL_CACHED_BARS)
      : candles;
  return trimmed.map((b) => [
    Math.floor(b.time),
    b.open,
    b.high,
    b.low,
    b.close,
    Math.round(b.volume ?? 0),
  ]);
}

function decodeCompact(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  const out: Candle[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const t = Number(row[0]);
    const o = Number(row[1]);
    const h = Number(row[2]);
    const l = Number(row[3]);
    const c = Number(row[4]);
    const v = row.length >= 6 ? Number(row[5]) : 0;
    if (
      !Number.isFinite(t) ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c) ||
      t <= 0 ||
      c <= 0
    ) {
      continue;
    }
    out.push({
      time: Math.floor(t),
      open: o,
      high: Math.max(h, o, c),
      low: Math.min(l, o, c),
      close: c,
      volume: Number.isFinite(v) && v >= 0 ? Math.round(v) : 0,
    });
  }
  return out.sort((a, b) => a.time - b.time);
}

export async function readCachedCandles(
  symbol: string,
  timeframe: string
): Promise<Candle[]> {
  const db = await openCandleDb();
  if (!db) return [];
  const key = `${symbol}:${timeframe}`;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(decodeCompact(req.result));
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function writeCachedCandles(
  symbol: string,
  timeframe: string,
  candles: readonly Candle[]
): Promise<void> {
  if (candles.length === 0) return;
  const db = await openCandleDb();
  if (!db) return;
  const key = `${symbol}:${timeframe}`;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(key);
      getReq.onsuccess = () => {
        try {
          const existing = decodeCompact(getReq.result);
          const merged = mergeCandleSeries(existing, candles, MAX_LOCAL_CACHED_BARS);
          store.put(encodeCompact(merged), key);
        } catch {
          // Ignore quota or serialization errors
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
