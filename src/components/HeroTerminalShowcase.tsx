import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart2,
  Clock,
  Headphones,
  LayoutGrid,
  TrendingUp,
  Trophy,
  User,
  Wallet,
} from 'lucide-react';

interface HeroTerminalShowcaseProps {
  topPayoutPercent?: number;
}

interface CandlePoint {
  open: number;
  high: number;
  low: number;
  close: number;
  vol: number;
}

interface ShowcasePair {
  symbol: string;
  short: string;
  payoutOffset: number;
  basePrice: number;
  decimals: number;
  step: number;
  flagA: string;
  flagB: string;
}

const SHOWCASE_PAIRS: ShowcasePair[] = [
  {
    symbol: 'EUR/USD (OTC)',
    short: 'EUR/USD',
    payoutOffset: 0,
    basePrice: 1.08624,
    decimals: 5,
    step: 0.00018,
    flagA: 'EU',
    flagB: 'US',
  },
  {
    symbol: 'BTC/USD (OTC)',
    short: 'BTC/USD',
    payoutOffset: -2,
    basePrice: 94285.4,
    decimals: 2,
    step: 48,
    flagA: '₿',
    flagB: 'US',
  },
  {
    symbol: 'GBP/USD (OTC)',
    short: 'GBP/USD',
    payoutOffset: -3,
    basePrice: 1.27412,
    decimals: 5,
    step: 0.00021,
    flagA: 'GB',
    flagB: 'US',
  },
];

// Deterministic realistic bullish uptrend sequence so the hero always looks balanced on first paint
const SEED_DELTAS = [
  -0.4, 0.7, 0.5, -0.8, 0.6, 0.9, -0.3, -0.5, 0.8, 1.0,
  -0.6, 0.4, 0.9, -0.2, 0.7, -0.9, 0.5, 1.1, 0.4, -0.6,
  0.8, 0.6, -0.4, 0.9, 0.3, -0.3, 0.8, 0.5, -0.2, 0.7,
];

function buildSeedCandles(pair: ShowcasePair): CandlePoint[] {
  const result: CandlePoint[] = [];
  let cursor = pair.basePrice - pair.step * 5.2;
  for (let i = 0; i < SEED_DELTAS.length; i++) {
    const delta = SEED_DELTAS[i] * pair.step;
    const open = cursor;
    const close = open + delta;
    const wickUp = Math.abs(Math.sin(i * 1.7 + 0.5)) * pair.step * 0.55 + pair.step * 0.14;
    const wickDn = Math.abs(Math.cos(i * 2.1 + 0.3)) * pair.step * 0.52 + pair.step * 0.12;
    const high = Math.max(open, close) + wickUp;
    const low = Math.min(open, close) - wickDn;
    const vol = 22 + Math.round(Math.abs(Math.sin(i * 1.3)) * 55 + (Math.abs(delta) / pair.step) * 24);
    result.push({ open, high, low, close, vol });
    cursor = close;
  }
  return result;
}

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `00:${mm}:${ss}`;
}

function formatShortTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function PairBadge({ flagA, flagB, compact = false }: { flagA: string; flagB: string; compact?: boolean }) {
  const size = compact ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const renderIcon = (code: string) => {
    if (code === 'EU') {
      return (
        <span className={`${size} rounded-full shrink-0 inline-flex items-center justify-center bg-[#1e40af] ring-1 ring-[#05080b]`}>
          <span className="w-1.5 h-1.5 rounded-full border border-[#fbbf24]/90 border-dotted" />
        </span>
      );
    }
    if (code === 'GB') {
      return (
        <span className={`${size} rounded-full shrink-0 relative overflow-hidden bg-[#1e3a8a] ring-1 ring-[#05080b]`}>
          <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[3px] bg-white" />
          <span className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[3px] bg-white" />
          <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1.5px] bg-[#ef4444]" />
          <span className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[1.5px] bg-[#ef4444]" />
        </span>
      );
    }
    if (code === 'US') {
      return (
        <span className={`${size} -ml-1.5 rounded-full shrink-0 relative overflow-hidden bg-[#b91c1c] ring-1 ring-[#080c10]`}>
          <span className="absolute inset-x-0 top-[28%] h-[1.5px] bg-white" />
          <span className="absolute inset-x-0 top-[56%] h-[1.5px] bg-white" />
          <span className="absolute top-0 left-0 w-[52%] h-[52%] bg-[#1d4ed8]" />
        </span>
      );
    }
    return (
      <span className={`${size} rounded-full shrink-0 inline-flex items-center justify-center bg-[#f59e0b] text-[#05080b] text-[8.5px] font-black leading-none ring-1 ring-[#05080b]`}>
        ₿
      </span>
    );
  };

  return (
    <span className="inline-flex items-center shrink-0" aria-hidden="true">
      {renderIcon(flagA)}
      {renderIcon(flagB)}
    </span>
  );
}

interface MiniChartProps {
  candles: CandlePoint[];
  entryPrice: number;
  tradeDirection: 'BUY' | 'SELL';
  width: number;
  height: number;
  decimals: number;
  showPriceAxis?: boolean;
  countdownLabel?: string;
  compact?: boolean;
}

const MiniCandlestickChart: React.FC<MiniChartProps> = ({
  candles,
  entryPrice,
  tradeDirection,
  width,
  height,
  decimals,
  showPriceAxis = true,
  countdownLabel,
  compact = false,
}) => {
  const padRight = showPriceAxis ? 50 : 6;
  const padTop = compact ? 10 : 14;
  const padBottom = compact ? 22 : 28;
  const chartW = width - padRight - 8;
  const chartH = height - padTop - padBottom;

  const { minP, maxP, maxVol, lastCandle, emaPath, entryY, lastY } = useMemo(() => {
    let min = Math.min(entryPrice, ...candles.map((c) => c.low));
    let max = Math.max(entryPrice, ...candles.map((c) => c.high));
    const span = Math.max(max - min, 0.00001);
    min -= span * 0.14;
    max += span * 0.14;
    const mv = Math.max(1, ...candles.map((c) => c.vol));
    const toY = (p: number) => padTop + ((max - p) / (max - min)) * chartH;

    // Simple smooth EMA line
    let ema = candles[0]?.close ?? entryPrice;
    const alpha = 0.25;
    const slotW = chartW / Math.max(1, candles.length);
    const pts = candles.map((c, idx) => {
      ema = ema * (1 - alpha) + c.close * alpha;
      const x = 6 + idx * slotW + slotW * 0.5;
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${toY(ema).toFixed(1)}`;
    });

    const lc = candles[candles.length - 1] ?? {
      open: entryPrice,
      high: entryPrice,
      low: entryPrice,
      close: entryPrice,
      vol: 40,
    };

    return {
      minP: min,
      maxP: max,
      maxVol: mv,
      lastCandle: lc,
      emaPath: pts.join(' '),
      entryY: toY(entryPrice),
      lastY: toY(lc.close),
    };
  }, [candles, entryPrice, chartW, chartH, padTop]);

  const toY = (p: number) => padTop + ((maxP - p) / (maxP - minP)) * chartH;
  const slotW = chartW / Math.max(1, candles.length);
  const bodyW = Math.max(compact ? 3 : 4.2, slotW * 0.56);
  const isWinning =
    tradeDirection === 'BUY' ? lastCandle.close >= entryPrice : lastCandle.close <= entryPrice;
  const accentColor = tradeDirection === 'BUY' ? '#00e676' : '#ff4d6d';
  const entryX = 6 + Math.max(0, candles.length - 7) * slotW + slotW * 0.5;

  const gridRows = compact ? 3 : 4;
  const priceLabels = Array.from({ length: gridRows + 1 }, (_, i) => {
    const ratio = i / gridRows;
    return {
      y: padTop + ratio * chartH,
      price: maxP - ratio * (maxP - minP),
    };
  });

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-full block select-none"
      role="img"
      aria-label="Live candlestick chart preview"
    >
      <defs>
        <linearGradient id={`volUp-${compact ? 'm' : 'd'}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#00e676" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#00e676" stopOpacity="0.06" />
        </linearGradient>
        <linearGradient id={`volDn-${compact ? 'm' : 'd'}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ff2e54" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#ff2e54" stopOpacity="0.06" />
        </linearGradient>
      </defs>

      {/* Subtle Horizontal Grid */}
      {priceLabels.map((row, idx) => (
        <g key={`g-${idx}`}>
          <line
            x1={4}
            y1={row.y}
            x2={width - padRight}
            y2={row.y}
            stroke="rgba(255,255,255,0.055)"
            strokeWidth="1"
          />
          {showPriceAxis && (
            <text
              x={width - padRight + 5}
              y={row.y + 3}
              fill="rgba(148,163,184,0.68)"
              fontSize="8.5"
              fontFamily="ui-monospace, SFMono-Regular, monospace"
            >
              {row.price.toFixed(decimals)}
            </text>
          )}
        </g>
      ))}

      {/* Volume Bars at bottom */}
      {candles.map((c, idx) => {
        const up = c.close >= c.open;
        const barH = Math.max(2, (c.vol / maxVol) * (compact ? 18 : 26));
        const x = 6 + idx * slotW + (slotW - bodyW) * 0.5;
        return (
          <rect
            key={`v-${idx}`}
            x={x}
            y={height - 4 - barH}
            width={bodyW}
            height={barH}
            rx={1}
            fill={up ? `url(#volUp-${compact ? 'm' : 'd'})` : `url(#volDn-${compact ? 'm' : 'd'})`}
          />
        );
      })}

      {/* Smooth EMA Line */}
      <path
        d={emaPath}
        fill="none"
        stroke="#00e676"
        strokeOpacity="0.45"
        strokeWidth={compact ? 1.1 : 1.35}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Candlesticks */}
      {candles.map((c, idx) => {
        const up = c.close >= c.open;
        const color = up ? '#00e676' : '#ff3d5c';
        const xCenter = 6 + idx * slotW + slotW * 0.5;
        const yOpen = toY(c.open);
        const yClose = toY(c.close);
        const yHigh = toY(c.high);
        const yLow = toY(c.low);
        const top = Math.min(yOpen, yClose);
        const bodyH = Math.max(2, Math.abs(yClose - yOpen));
        const isLast = idx === candles.length - 1;
        return (
          <g key={`c-${idx}`}>
            <line
              x1={xCenter}
              y1={yHigh}
              x2={xCenter}
              y2={yLow}
              stroke={color}
              strokeWidth={compact ? 1 : 1.2}
              strokeOpacity={isLast ? 1 : 0.88}
            />
            <rect
              x={xCenter - bodyW / 2}
              y={top}
              width={bodyW}
              height={bodyH}
              rx={1}
              fill={color}
              fillOpacity={isLast ? 1 : 0.92}
            />
          </g>
        );
      })}

      {/* Active Trade Entry Dashed Line */}
      <line
        x1={entryX}
        y1={entryY}
        x2={width - padRight}
        y2={entryY}
        stroke={accentColor}
        strokeWidth="1.2"
        strokeDasharray="3 3"
        strokeOpacity="0.88"
      />

      {/* Entry Marker Node on Chart */}
      <g>
        <circle cx={entryX} cy={entryY} r={compact ? 3.5 : 4} fill={accentColor} stroke="#05080b" strokeWidth="1.2" />
        <rect
          x={entryX - (compact ? 22 : 27)}
          y={entryY + (tradeDirection === 'BUY' ? (compact ? 6 : 8) : (compact ? -20 : -23))}
          width={compact ? 44 : 54}
          height={compact ? 13 : 15}
          rx={4}
          fill={tradeDirection === 'BUY' ? 'rgba(0,200,83,0.92)' : 'rgba(255,46,84,0.92)'}
        />
        <text
          x={entryX}
          y={entryY + (tradeDirection === 'BUY' ? (compact ? 15.5 : 18.5) : (compact ? -10.5 : -12.5))}
          fill={tradeDirection === 'BUY' ? '#03150b' : '#ffffff'}
          fontSize={compact ? 7.2 : 8.2}
          fontWeight="800"
          textAnchor="middle"
          fontFamily="ui-monospace, SFMono-Regular, monospace"
        >
          {tradeDirection === 'BUY' ? '▲' : '▼'} $250
        </text>
      </g>

      {/* Current Live Price Horizontal Line */}
      <line
        x1={4}
        y1={lastY}
        x2={width - padRight}
        y2={lastY}
        stroke={isWinning ? 'rgba(0,230,118,0.45)' : 'rgba(255,77,109,0.45)'}
        strokeWidth="0.9"
        strokeDasharray="2 2"
      />

      {/* Live Price Pill on Right Axis */}
      {showPriceAxis && (
        <g>
          <rect
            x={width - padRight + 1}
            y={lastY - 8}
            width={48}
            height={16}
            rx={3}
            fill={isWinning ? '#00e676' : '#ff3d5c'}
          />
          <text
            x={width - padRight + 25}
            y={lastY + 3}
            fill={isWinning ? '#03150b' : '#ffffff'}
            fontSize="8.2"
            fontWeight="800"
            textAnchor="middle"
            fontFamily="ui-monospace, SFMono-Regular, monospace"
          >
            {lastCandle.close.toFixed(decimals)}
          </text>
        </g>
      )}

      {/* Optional Countdown Badge on Phone Chart */}
      {countdownLabel && (
        <g>
          <rect
            x={width - (showPriceAxis ? padRight : 4) - 42}
            y={padTop + 2}
            width={38}
            height={15}
            rx={4}
            fill="rgba(11,14,17,0.88)"
            stroke="rgba(0,230,118,0.45)"
            strokeWidth="0.9"
          />
          <text
            x={width - (showPriceAxis ? padRight : 4) - 23}
            y={padTop + 12.2}
            fill="#00e676"
            fontSize="8"
            fontWeight="700"
            textAnchor="middle"
            fontFamily="ui-monospace, SFMono-Regular, monospace"
          >
            {countdownLabel}
          </text>
        </g>
      )}
    </svg>
  );
};

export const HeroTerminalShowcase: React.FC<HeroTerminalShowcaseProps> = ({
  topPayoutPercent = 92,
}) => {
  const [pairIdx, setPairIdx] = useState(0);
  const [tradeDirection, setTradeDirection] = useState<'BUY' | 'SELL'>('BUY');
  const [countdown, setCountdown] = useState(28);
  const [liveBalance, setLiveBalance] = useState(14820.5);
  const [wonFlash, setWonFlash] = useState(false);

  const pair = SHOWCASE_PAIRS[pairIdx] ?? SHOWCASE_PAIRS[0];
  const payoutPct = Math.max(85, Math.min(99, Math.round(topPayoutPercent) + pair.payoutOffset));
  const stake = 250;
  const expectedProfit = +(stake * (payoutPct / 100)).toFixed(2);
  const expectedReturn = +(stake + expectedProfit).toFixed(2);

  const [candles, setCandles] = useState<CandlePoint[]>(() => buildSeedCandles(pair));
  const [entryPrice, setEntryPrice] = useState<number>(() => {
    const seed = buildSeedCandles(pair);
    return seed[Math.max(0, seed.length - 7)]?.close ?? pair.basePrice;
  });

  // Reset candles when user switches pair tab
  useEffect(() => {
    const seeded = buildSeedCandles(pair);
    setCandles(seeded);
    const anchor = seeded[Math.max(0, seeded.length - 7)]?.close ?? pair.basePrice;
    setEntryPrice(anchor);
    setTradeDirection('BUY');
    setCountdown(28);
  }, [pair]);

  // Subtle realistic live candle tick + running trade countdown
  useEffect(() => {
    let stepTick = 0;
    const id = window.setInterval(() => {
      stepTick += 1;

      setCandles((prev) => {
        if (prev.length === 0) return prev;
        const copy = [...prev];
        const last = { ...copy[copy.length - 1] };
        const bias = tradeDirection === 'BUY' ? 0.14 : -0.14;
        const wave = Math.sin(stepTick * 1.15) * 0.24 + (Math.random() - 0.5 + bias) * 0.34;
        const nextClose = last.close + wave * pair.step;
        last.close = nextClose;
        last.high = Math.max(last.high, nextClose + pair.step * 0.04);
        last.low = Math.min(last.low, nextClose - pair.step * 0.04);
        last.vol = Math.min(96, Math.max(20, last.vol + Math.round((Math.random() - 0.35) * 8)));
        copy[copy.length - 1] = last;
        return copy;
      });

      setCountdown((prev) => {
        if (prev <= 1) {
          setWonFlash(true);
          setLiveBalance((b) => +(b + expectedProfit).toFixed(2));
          window.setTimeout(() => setWonFlash(false), 1800);
          return 30;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(id);
  }, [pair, tradeDirection, expectedProfit]);

  const currentPrice = candles[candles.length - 1]?.close ?? pair.basePrice;
  const isWinning =
    tradeDirection === 'BUY' ? currentPrice >= entryPrice : currentPrice <= entryPrice;
  const progressPct = Math.max(6, Math.min(100, ((30 - countdown) / 30) * 100));

  const triggerPreviewTrade = (dir: 'BUY' | 'SELL') => {
    setTradeDirection(dir);
    setEntryPrice(
      dir === 'BUY' ? currentPrice - pair.step * 0.85 : currentPrice + pair.step * 0.85
    );
    setCountdown(30);
  };

  return (
    <div
      className="relative w-full pt-2 pb-10 sm:pb-12 lg:pb-14 lg:pl-10 select-none"
      aria-label="Zentra Market live desktop and mobile trading preview"
    >
      {/* Subtle Ambient Emerald Rim Glow Behind Devices */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-4 rounded-full opacity-45 blur-3xl"
        style={{
          background:
            'radial-gradient(circle at 60% 45%, rgba(0,230,118,0.22) 0%, rgba(0,200,83,0.06) 45%, rgba(4,7,9,0) 72%)',
        }}
      />

      {/* DESKTOP LIVE BROKER TERMINAL */}
      <div className="relative rounded-2xl border border-white/[0.12] bg-[#090d11]/95 shadow-[0_36px_96px_rgba(0,0,0,0.92),0_0_0_1px_rgba(0,230,118,0.06)] overflow-hidden">
        {/* Browser Chrome Bar */}
        <div className="h-8 px-3 bg-[#06090d] border-b border-white/[0.07] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="w-2.5 h-2.5 rounded-full bg-[#ff5f57]/90" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#febc2e]/90" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#28c840]/90" />
          </div>
          <div className="px-3 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.06] text-[10px] font-medium text-slate-400 truncate max-w-[200px]">
            zentramarket.vercel.app
          </div>
          <div className="text-[10px] font-semibold text-[#00e676] shrink-0">24/7 OTC</div>
        </div>

        {/* App TopBar (Authentic Zentra Market Live Balance Header) */}
        <div className="h-11 px-3 bg-[#0b0f14] border-b border-white/[0.07] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 rounded-md bg-[#00e676]/15 border border-[#00e676]/40 flex items-center justify-center shrink-0">
              <TrendingUp className="w-3.5 h-3.5 text-[#00e676]" />
            </div>
            <span className="text-[11.5px] font-extrabold text-white tracking-tight truncate">
              Zentra Market
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className={`px-2.5 py-1 rounded-lg border transition-colors flex items-center gap-2 ${
                wonFlash
                  ? 'border-[#00e676]/60 bg-[#00e676]/15'
                  : 'border-white/[0.1] bg-[#06090d]'
              }`}
            >
              <span className="text-[8.5px] font-bold tracking-[0.08em] text-[#00e676] uppercase hidden sm:inline">
                LIVE
              </span>
              <span className="text-[11.5px] font-extrabold text-white tabular-nums">
                ${liveBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
            <span className="h-7 px-2.5 rounded-lg bg-[#00c853] text-[#03150b] text-[10.5px] font-extrabold inline-flex items-center shrink-0">
              + Deposit
            </span>
          </div>
        </div>

        {/* Terminal Body */}
        <div className="grid grid-cols-12 min-h-[290px] sm:min-h-[330px]">
          {/* Mini Left Icon Rail (Desktop only) */}
          <div className="hidden sm:flex sm:col-span-1 flex-col items-center py-3 gap-3.5 bg-[#070a0e] border-r border-white/[0.06] text-slate-500">
            <span className="w-7 h-7 rounded-lg bg-[#00e676]/12 border border-[#00e676]/35 flex items-center justify-center text-[#00e676]">
              <BarChart2 className="w-3.5 h-3.5" />
            </span>
            <Wallet className="w-3.5 h-3.5" />
            <Trophy className="w-3.5 h-3.5" />
            <LayoutGrid className="w-3.5 h-3.5" />
            <User className="w-3.5 h-3.5" />
            <Headphones className="w-3.5 h-3.5 mt-auto" />
          </div>

          {/* Interactive Candlestick Area */}
          <div className="col-span-12 sm:col-span-8 flex flex-col bg-[#080c10]">
            {/* Pair Selector Tabs */}
            <div className="px-2.5 pt-2 pb-1.5 border-b border-white/[0.05] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {SHOWCASE_PAIRS.map((p, idx) => {
                const active = idx === pairIdx;
                const pRate = Math.max(85, Math.min(99, Math.round(topPayoutPercent) + p.payoutOffset));
                return (
                  <button
                    key={p.symbol}
                    type="button"
                    onClick={() => setPairIdx(idx)}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                      active
                        ? 'bg-[#111920] border-[#00e676]/40 text-white'
                        : 'bg-transparent border-white/[0.06] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <PairBadge flagA={p.flagA} flagB={p.flagB} compact />
                    <span>{p.short}</span>
                    <span className={active ? 'text-[#00e676] tabular-nums' : 'text-slate-500 tabular-nums'}>
                      {pRate}%
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Live Chart Canvas */}
            <div className="relative flex-1 px-1.5 pt-1 pb-1 min-h-[210px] sm:min-h-[250px]">
              {/* Subtle pair watermark */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-2.5 left-3 z-10 flex items-center gap-2 text-[10px]"
              >
                <span className="font-bold text-slate-200">{pair.symbol}</span>
                <span className="text-[#00e676] font-semibold tabular-nums">{payoutPct}%</span>
              </div>

              {wonFlash && (
                <div className="absolute top-2 right-14 z-20 px-2 py-0.5 rounded bg-[#00e676] text-[#03150b] text-[10px] font-extrabold tabular-nums shadow-[0_6px_18px_rgba(0,230,118,0.45)]">
                  +${expectedProfit.toFixed(2)} Profit
                </div>
              )}

              <MiniCandlestickChart
                candles={candles}
                entryPrice={entryPrice}
                tradeDirection={tradeDirection}
                width={420}
                height={252}
                decimals={pair.decimals}
                showPriceAxis
              />
            </div>
          </div>

          {/* Right Trade Execution Panel (Matches Real Broker Panel) */}
          <div className="hidden sm:flex sm:col-span-3 flex-col justify-between p-2.5 bg-[#0b1016] border-l border-white/[0.07] gap-2">
            <div className="space-y-2">
              {/* Time */}
              <div>
                <div className="text-[9px] uppercase tracking-[0.08em] text-slate-400 font-semibold mb-1">
                  Time
                </div>
                <div className="h-7 px-2 rounded-lg border border-white/[0.09] bg-[#06090d] flex items-center justify-between text-[10.5px] font-mono font-bold text-white tabular-nums">
                  <span className="text-slate-500">−</span>
                  <span>00:01:00</span>
                  <span className="text-slate-500">+</span>
                </div>
              </div>

              {/* Investment */}
              <div>
                <div className="text-[9px] uppercase tracking-[0.08em] text-slate-400 font-semibold mb-1">
                  Investment
                </div>
                <div className="h-7 px-2 rounded-lg border border-white/[0.09] bg-[#06090d] flex items-center justify-between text-[10.5px] font-mono font-bold text-white tabular-nums">
                  <span className="text-slate-500">−</span>
                  <span>${stake}</span>
                  <span className="text-slate-500">+</span>
                </div>
              </div>

              {/* Return */}
              <div className="rounded-lg border border-[#00e676]/20 bg-[#071610] px-2 py-1.5">
                <div className="flex items-center justify-between text-[9px] text-slate-400">
                  <span>Return</span>
                  <span className="text-[#00e676] font-extrabold tabular-nums">+{payoutPct}%</span>
                </div>
                <div className="text-[12px] font-extrabold text-[#00e676] tabular-nums mt-0.5">
                  ${expectedReturn.toFixed(2)}
                </div>
              </div>

              {/* Buy / Sell Controls */}
              <div className="space-y-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => triggerPreviewTrade('BUY')}
                  className="w-full h-8 rounded-lg bg-gradient-to-b from-[#1bf587] to-[#00b84a] hover:brightness-105 text-[#03150b] text-[11px] font-extrabold flex items-center justify-center gap-1 cursor-pointer transition-all"
                >
                  <ArrowUp className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Buy</span>
                </button>
                <button
                  type="button"
                  onClick={() => triggerPreviewTrade('SELL')}
                  className="w-full h-8 rounded-lg bg-gradient-to-b from-[#ff4d6d] to-[#dc1f45] hover:brightness-105 text-white text-[11px] font-extrabold flex items-center justify-center gap-1 cursor-pointer transition-all"
                >
                  <ArrowDown className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Sell</span>
                </button>
              </div>
            </div>

            {/* Active Trade Compact List */}
            <div className="border-t border-white/[0.07] pt-2">
              <div className="flex items-center justify-between text-[9px] text-slate-400 mb-1.5">
                <span className="font-semibold text-white">Opened</span>
                <span className="text-[#00e676] font-bold tabular-nums">1 live</span>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-[#06090d] p-1.5">
                <div className="flex items-center justify-between text-[9.5px]">
                  <span className="font-bold text-white truncate">{pair.short}</span>
                  <span
                    className={`font-extrabold tabular-nums ${
                      isWinning ? 'text-[#00e676]' : 'text-[#ff4d6d]'
                    }`}
                  >
                    {isWinning ? `+$${expectedProfit.toFixed(0)}` : `-$${stake}`}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[8.5px] text-slate-400 tabular-nums">
                  <span>{tradeDirection === 'BUY' ? '↑ BUY' : '↓ SELL'} · ${stake}</span>
                  <span className="font-mono text-slate-200">{formatShortTimer(countdown)}</span>
                </div>
                <div className="mt-1 h-1 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-700 ${
                      isWinning ? 'bg-[#00e676]' : 'bg-[#ff4d6d]'
                    }`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* OVERLAPPING SMARTPHONE — ACTIVE TRADE RUNNING LIVE */}
      <div className="relative sm:absolute sm:left-0 sm:bottom-0 mt-5 sm:mt-0 mx-auto sm:mx-0 w-[212px] sm:w-[196px] lg:w-[208px] rounded-[28px] p-[5px] bg-gradient-to-b from-[#2f3740] via-[#12161b] to-[#0a0d11] shadow-[0_28px_72px_rgba(0,0,0,0.95),0_0_0_1px_rgba(255,255,255,0.08)] z-20">
        <div className="rounded-[23px] bg-[#070a0e] overflow-hidden border border-white/[0.06] flex flex-col">
          {/* Dynamic Island */}
          <div className="pt-2 pb-1 px-3 flex items-center justify-between bg-[#05080b]">
            <span className="text-[8px] font-bold text-slate-300 tabular-nums">9:41</span>
            <span className="w-12 h-3 rounded-full bg-black border border-white/[0.07]" />
            <span className="text-[8px] font-bold text-[#00e676]">LIVE</span>
          </div>

          {/* Mobile Broker Top Bar */}
          <div className="px-2.5 py-1.5 border-b border-white/[0.07] bg-[#0a0e13] flex items-center justify-between gap-1.5">
            <div className="min-w-0">
              <div className="text-[7.5px] uppercase tracking-[0.06em] text-[#00e676] font-bold leading-none">
                Live balance
              </div>
              <div className="text-[11px] font-extrabold text-white tabular-nums mt-0.5 leading-tight truncate">
                ${liveBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>
            <span className="h-5 px-2 rounded-md bg-[#00c853] text-[#03150b] text-[8.5px] font-extrabold inline-flex items-center shrink-0">
              Deposit
            </span>
          </div>

          {/* Mobile Pair Strip */}
          <div className="px-2.5 py-1.5 flex items-center justify-between bg-[#070a0e]">
            <div className="flex items-center gap-1.5 min-w-0">
              <PairBadge flagA={pair.flagA} flagB={pair.flagB} compact />
              <span className="text-[9.5px] font-bold text-white truncate">{pair.short}</span>
            </div>
            <span className="text-[9.5px] font-extrabold text-[#00e676] tabular-nums">
              {payoutPct}%
            </span>
          </div>

          {/* Mobile Live Chart */}
          <div className="h-[118px] bg-[#06090d] border-y border-white/[0.05] px-0.5">
            <MiniCandlestickChart
              candles={candles.slice(-18)}
              entryPrice={entryPrice}
              tradeDirection={tradeDirection}
              width={200}
              height={118}
              decimals={pair.decimals}
              showPriceAxis={false}
              countdownLabel={formatShortTimer(countdown)}
              compact
            />
          </div>

          {/* Active Running Trade Card on Phone Screen */}
          <div className="p-2 bg-[#090d12] space-y-2">
            <div
              className={`rounded-xl border px-2 py-1.5 ${
                isWinning
                  ? 'border-[#00e676]/35 bg-[#071810]'
                  : 'border-[#ff4d6d]/35 bg-[#1a090d]'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1 text-[8.5px] font-extrabold text-white">
                  {tradeDirection === 'BUY' ? (
                    <ArrowUp className="w-2.5 h-2.5 text-[#00e676]" />
                  ) : (
                    <ArrowDown className="w-2.5 h-2.5 text-[#ff4d6d]" />
                  )}
                  {tradeDirection === 'BUY' ? 'CALL' : 'PUT'} · ${stake}
                </span>
                <span
                  className={`text-[9.5px] font-extrabold tabular-nums ${
                    isWinning ? 'text-[#00e676]' : 'text-[#ff4d6d]'
                  }`}
                >
                  {isWinning ? `+$${expectedProfit.toFixed(2)}` : `-$${stake}.00`}
                </span>
              </div>

              <div className="mt-1 flex items-center justify-between text-[7.5px] text-slate-300 tabular-nums">
                <span className="inline-flex items-center gap-0.5">
                  <Clock className="w-2.5 h-2.5 text-slate-400" />
                  Running trade
                </span>
                <span className="font-mono font-bold text-white">{formatTimer(countdown)}</span>
              </div>

              <div className="mt-1 h-1 rounded-full bg-white/[0.1] overflow-hidden">
                <div
                  className={`h-full transition-all duration-700 ${
                    isWinning ? 'bg-[#00e676]' : 'bg-[#ff4d6d]'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* Mobile Buy / Sell Buttons */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => triggerPreviewTrade('BUY')}
                className="h-7 rounded-lg bg-[#00c853] hover:brightness-105 text-[#03150b] text-[10px] font-extrabold inline-flex items-center justify-center gap-0.5 cursor-pointer"
              >
                <ArrowUp className="w-3 h-3 stroke-[2.5]" />
                <span>Buy</span>
              </button>
              <button
                type="button"
                onClick={() => triggerPreviewTrade('SELL')}
                className="h-7 rounded-lg bg-[#ff2e54] hover:brightness-105 text-white text-[10px] font-extrabold inline-flex items-center justify-center gap-0.5 cursor-pointer"
              >
                <ArrowDown className="w-3 h-3 stroke-[2.5]" />
                <span>Sell</span>
              </button>
            </div>
          </div>

          {/* Home Indicator */}
          <div className="py-1.5 bg-[#090d12] flex justify-center">
            <span className="w-16 h-1 rounded-full bg-white/25" />
          </div>
        </div>
      </div>
    </div>
  );
};
