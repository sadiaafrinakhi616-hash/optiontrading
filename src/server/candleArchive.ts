import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AssetSymbol, Timeframe } from '../shared/trading.ts';
import type { Candle } from '../utils/candles.ts';
import { resolveServerDataDir } from './dataDir.ts';

type CompactBarTuple = [number, number, number, number, number, number];

interface PersistedSymbolCandleArchive {
  v: 1;
  savedAt: number;
  tf: Partial<Record<Timeframe, CompactBarTuple[]>>;
}

export const ARCHIVE_LIMIT_SUB_MINUTE = 12_000; // ~2+ days of 15s, ~16h+ of 5s
export const ARCHIVE_LIMIT_1M = 20_000; // ~14 days continuous / ~3 trading weeks FX
export const ARCHIVE_LIMIT_HIGHER = 20_000; // ~70 days of 5m, years of 1h/4h/1d

export function getArchiveLimitForTimeframe(interval: Timeframe): number {
  if (interval === '5s' || interval === '10s' || interval === '15s' || interval === '30s') {
    return ARCHIVE_LIMIT_SUB_MINUTE;
  }
  if (interval === '1m') {
    return ARCHIVE_LIMIT_1M;
  }
  return ARCHIVE_LIMIT_HIGHER;
}

function getArchiveDir(): string {
  return path.resolve(resolveServerDataDir(), 'candle-archive');
}

function getArchiveFilePath(symbol: AssetSymbol): string {
  const safe = symbol.replace(/[^A-Z0-9_]/gi, '');
  return path.join(getArchiveDir(), `${safe}.json`);
}

function encodeBars(bars: readonly Candle[], maxBars: number): CompactBarTuple[] {
  const trimmed = maxBars > 0 && bars.length > maxBars ? bars.slice(-maxBars) : bars;
  const out: CompactBarTuple[] = [];
  for (const b of trimmed) {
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
    out.push([
      Math.floor(b.time),
      b.open,
      b.high,
      b.low,
      b.close,
      Number.isFinite(b.volume) ? Math.round(b.volume ?? 0) : 0,
    ]);
  }
  return out;
}

function decodeBars(raw: unknown, maxBars: number): Candle[] {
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
  out.sort((a, b) => a.time - b.time);
  return maxBars > 0 && out.length > maxBars ? out.slice(-maxBars) : out;
}

let writeSeq = 0;

/**
 * Compact atomic JSON write (no pretty-printing) so multi-week candle archives
 * stay small on disk and write in milliseconds without corrupting on crash.
 */
export function saveSymbolCandleArchive(
  symbol: AssetSymbol,
  seriesByTimeframe: Partial<Record<Timeframe, readonly Candle[]>>
): boolean {
  try {
    const dir = getArchiveDir();
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tf: Partial<Record<Timeframe, CompactBarTuple[]>> = {};
    let totalBars = 0;
    for (const [key, bars] of Object.entries(seriesByTimeframe) as Array<
      [Timeframe, readonly Candle[] | undefined]
    >) {
      if (!bars || bars.length === 0) continue;
      const encoded = encodeBars(bars, getArchiveLimitForTimeframe(key));
      if (encoded.length > 0) {
        tf[key] = encoded;
        totalBars += encoded.length;
      }
    }
    if (totalBars === 0) return false;

    const payload: PersistedSymbolCandleArchive = {
      v: 1,
      savedAt: Date.now(),
      tf,
    };
    const targetPath = getArchiveFilePath(symbol);
    writeSeq = (writeSeq + 1) % Number.MAX_SAFE_INTEGER;
    const nonce = crypto.randomBytes(3).toString('hex');
    const tmpPath = `${targetPath}.tmp.${process.pid}.${writeSeq}.${nonce}`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, targetPath);
    return true;
  } catch {
    return false;
  }
}

export function loadSymbolCandleArchive(
  symbol: AssetSymbol
): Partial<Record<Timeframe, Candle[]>> {
  try {
    const targetPath = getArchiveFilePath(symbol);
    if (!fs.existsSync(targetPath)) return {};
    const raw = fs.readFileSync(targetPath, 'utf8');
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedSymbolCandleArchive>;
    if (!parsed || typeof parsed !== 'object' || !parsed.tf || typeof parsed.tf !== 'object') {
      return {};
    }
    const out: Partial<Record<Timeframe, Candle[]>> = {};
    for (const [key, tuples] of Object.entries(parsed.tf) as Array<[Timeframe, unknown]>) {
      const bars = decodeBars(tuples, getArchiveLimitForTimeframe(key));
      if (bars.length > 0) {
        out[key] = bars;
      }
    }
    return out;
  } catch {
    return {};
  }
}
