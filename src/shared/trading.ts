export type RealMarketSymbol =
  | 'EURUSD'
  | 'GBPUSD'
  | 'USDJPY'
  | 'EURJPY'
  | 'CADJPY'
  | 'AUDCAD'
  | 'GBPAUD'
  | 'EURAUD'
  | 'GBPCAD'
  | 'USDCAD'
  | 'CHFJPY'
  | 'EURCHF'
  | 'USDCHF'
  | 'GBPJPY';

export type OtcSymbol =
  | 'EURUSD_OTC'
  | 'GBPUSD_OTC'
  | 'USDJPY_OTC'
  | 'EURJPY_OTC'
  | 'CADJPY_OTC'
  | 'USDCAD_OTC'
  | 'EURCAD_OTC'
  | 'USDBRL_OTC'
  | 'USDMXN_OTC'
  | 'USDEGP_OTC'
  | 'USDBDT_OTC'
  | 'NZDUSD_OTC'
  | 'CADCHF_OTC'
  | 'NZDJPY_OTC'
  | 'USDNGN_OTC'
  | 'USDPKR_OTC'
  | 'GBPNZD_OTC'
  | 'EURNZD_OTC';

export type AssetSymbol = RealMarketSymbol | OtcSymbol;

export type MarketSourceKind = 'LIVE_FX' | 'OTC';
export type AssetCategory = 'REAL' | 'OTC';
export type Timeframe =
  | '5s'
  | '10s'
  | '15s'
  | '30s'
  | '1m'
  | '2m'
  | '3m'
  | '5m'
  | '10m'
  | '15m'
  | '30m'
  | '1h'
  | '4h'
  | '1d';
export type BaseTimeframe = '15s' | '1m' | '5m';
export type ExpirationSeconds =
  | 5
  | 15
  | 30
  | 60
  | 120
  | 180
  | 240
  | 300
  | 600
  | 900
  | 1800
  | 2700
  | 3600
  | 7200
  | 10800
  | 14400;
export type TradeDirection = 'UP' | 'DOWN';
export type TradeOutcome = 'WON' | 'LOST' | 'TIE';
export type AccountMode = 'DEMO' | 'LIVE';

export const DEMO_REFILL_TARGET = 10000;

export interface AssetConfig {
  symbol: AssetSymbol;
  pair: string;
  base: string;
  quote: string;
  name: string;
  payoutPercent: number;
  decimals: number;
  category: AssetCategory;
  sourceKind: MarketSourceKind;
  basePrice: number;
  initialChange24h: number;
  tradingViewSymbol?: string;
}

export const ASSETS: readonly AssetConfig[] = [
  // OTC Markets (24/7 Continuous Feed — Listed First)
  {
    symbol: 'EURUSD_OTC',
    pair: 'EUR/USD (OTC)',
    base: 'EUR',
    quote: 'USD',
    name: 'Euro / US Dollar OTC',
    payoutPercent: 92,
    decimals: 5,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 1.09135,
    initialChange24h: 0.24,
  },
  {
    symbol: 'GBPUSD_OTC',
    pair: 'GBP/USD (OTC)',
    base: 'GBP',
    quote: 'USD',
    name: 'British Pound / US Dollar OTC',
    payoutPercent: 90,
    decimals: 5,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 1.30729,
    initialChange24h: -0.12,
  },
  {
    symbol: 'USDJPY_OTC',
    pair: 'USD/JPY (OTC)',
    base: 'USD',
    quote: 'JPY',
    name: 'US Dollar / Japanese Yen OTC',
    payoutPercent: 91,
    decimals: 3,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 159.732,
    initialChange24h: 0.16,
  },
  {
    symbol: 'EURJPY_OTC',
    pair: 'EUR/JPY (OTC)',
    base: 'EUR',
    quote: 'JPY',
    name: 'Euro / Japanese Yen OTC',
    payoutPercent: 91,
    decimals: 3,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 174.327,
    initialChange24h: 0.18,
  },
  {
    symbol: 'CADJPY_OTC',
    pair: 'CAD/JPY (OTC)',
    base: 'CAD',
    quote: 'JPY',
    name: 'Canadian Dollar / Japanese Yen OTC',
    payoutPercent: 89,
    decimals: 3,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 111.98,
    initialChange24h: 0.14,
  },
  {
    symbol: 'USDCAD_OTC',
    pair: 'USD/CAD (OTC)',
    base: 'USD',
    quote: 'CAD',
    name: 'US Dollar / Canadian Dollar OTC',
    payoutPercent: 90,
    decimals: 5,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 1.42639,
    initialChange24h: 0.11,
  },
  {
    symbol: 'EURCAD_OTC',
    pair: 'EUR/CAD (OTC)',
    base: 'EUR',
    quote: 'CAD',
    name: 'Euro / Canadian Dollar OTC',
    payoutPercent: 90,
    decimals: 5,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 1.55664,
    initialChange24h: -0.07,
  },
  {
    symbol: 'USDBRL_OTC',
    pair: 'USD/BRL (OTC)',
    base: 'USD',
    quote: 'BRL',
    name: 'US Dollar / Brazilian Real OTC',
    payoutPercent: 92,
    decimals: 4,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 5.842,
    initialChange24h: 0.31,
  },
  {
    symbol: 'USDMXN_OTC',
    pair: 'USD/MXN (OTC)',
    base: 'USD',
    quote: 'MXN',
    name: 'US Dollar / Mexican Peso OTC',
    payoutPercent: 90,
    decimals: 4,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 20.385,
    initialChange24h: -0.22,
  },
  {
    symbol: 'USDEGP_OTC',
    pair: 'USD/EGP (OTC)',
    base: 'USD',
    quote: 'EGP',
    name: 'US Dollar / Egyptian Pound OTC',
    payoutPercent: 93,
    decimals: 3,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 53.27,
    initialChange24h: -0.11,
  },
  {
    symbol: 'USDBDT_OTC',
    pair: 'USD/BDT (OTC)',
    base: 'USD',
    quote: 'BDT',
    name: 'US Dollar / Bangladeshi Taka OTC',
    payoutPercent: 93,
    decimals: 3,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 125.39,
    initialChange24h: 0.08,
  },
  {
    symbol: 'NZDUSD_OTC',
    pair: 'NZD/USD (OTC)',
    base: 'NZD',
    quote: 'USD',
    name: 'New Zealand Dollar / US Dollar OTC',
    payoutPercent: 90,
    decimals: 5,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 0.53328,
    initialChange24h: -0.26,
  },
  {
    symbol: 'CADCHF_OTC',
    pair: 'CAD/CHF (OTC)',
    base: 'CAD',
    quote: 'CHF',
    name: 'Canadian Dollar / Swiss Franc OTC',
    payoutPercent: 89,
    decimals: 5,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 0.605,
    initialChange24h: 0.42,
  },
  {
    symbol: 'NZDJPY_OTC',
    pair: 'NZD/JPY (OTC)',
    base: 'NZD',
    quote: 'JPY',
    name: 'New Zealand Dollar / Japanese Yen OTC',
    payoutPercent: 90,
    decimals: 3,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 86.844,
    initialChange24h: 0.01,
  },
  {
    symbol: 'USDNGN_OTC',
    pair: 'USD/NGN (OTC)',
    base: 'USD',
    quote: 'NGN',
    name: 'US Dollar / Nigerian Naira OTC',
    payoutPercent: 92,
    decimals: 2,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 1385.0,
    initialChange24h: 0.08,
  },
  {
    symbol: 'USDPKR_OTC',
    pair: 'USD/PKR (OTC)',
    base: 'USD',
    quote: 'PKR',
    name: 'US Dollar / Pakistani Rupee OTC',
    payoutPercent: 92,
    decimals: 3,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 275.74,
    initialChange24h: 0.05,
  },
  {
    symbol: 'GBPNZD_OTC',
    pair: 'GBP/NZD (OTC)',
    base: 'GBP',
    quote: 'NZD',
    name: 'British Pound / New Zealand Dollar OTC',
    payoutPercent: 91,
    decimals: 5,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 2.37954,
    initialChange24h: 0.17,
  },
  {
    symbol: 'EURNZD_OTC',
    pair: 'EUR/NZD (OTC)',
    base: 'EUR',
    quote: 'NZD',
    name: 'Euro / New Zealand Dollar OTC',
    payoutPercent: 91,
    decimals: 5,
    category: 'OTC',
    sourceKind: 'OTC',
    basePrice: 1.98058,
    initialChange24h: -0.08,
  },
  // Real Market (Live Forex — Listed After OTC)
  {
    symbol: 'EURUSD',
    pair: 'EUR/USD',
    base: 'EUR',
    quote: 'USD',
    name: 'Euro / US Dollar',
    payoutPercent: 90,
    decimals: 5,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 1.09221,
    initialChange24h: -0.18,
    tradingViewSymbol: 'OANDA:EURUSD',
  },
  {
    symbol: 'GBPUSD',
    pair: 'GBP/USD',
    base: 'GBP',
    quote: 'USD',
    name: 'British Pound / US Dollar',
    payoutPercent: 89,
    decimals: 5,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 1.30861,
    initialChange24h: -0.15,
    tradingViewSymbol: 'OANDA:GBPUSD',
  },
  {
    symbol: 'USDJPY',
    pair: 'USD/JPY',
    base: 'USD',
    quote: 'JPY',
    name: 'US Dollar / Japanese Yen',
    payoutPercent: 89,
    decimals: 3,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 159.713,
    initialChange24h: 0.12,
    tradingViewSymbol: 'OANDA:USDJPY',
  },
  {
    symbol: 'EURJPY',
    pair: 'EUR/JPY',
    base: 'EUR',
    quote: 'JPY',
    name: 'Euro / Japanese Yen',
    payoutPercent: 88,
    decimals: 3,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 174.444,
    initialChange24h: -0.09,
    tradingViewSymbol: 'OANDA:EURJPY',
  },
  {
    symbol: 'CADJPY',
    pair: 'CAD/JPY',
    base: 'CAD',
    quote: 'JPY',
    name: 'Canadian Dollar / Japanese Yen',
    payoutPercent: 87,
    decimals: 3,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 111.965,
    initialChange24h: 0.11,
    tradingViewSymbol: 'OANDA:CADJPY',
  },
  {
    symbol: 'AUDCAD',
    pair: 'AUD/CAD',
    base: 'AUD',
    quote: 'CAD',
    name: 'Australian Dollar / Canadian Dollar',
    payoutPercent: 86,
    decimals: 5,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 0.93657,
    initialChange24h: 0.35,
    tradingViewSymbol: 'OANDA:AUDCAD',
  },
  {
    symbol: 'GBPAUD',
    pair: 'GBP/AUD',
    base: 'GBP',
    quote: 'AUD',
    name: 'British Pound / Australian Dollar',
    payoutPercent: 87,
    decimals: 5,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 1.956,
    initialChange24h: -0.35,
    tradingViewSymbol: 'OANDA:GBPAUD',
  },
  {
    symbol: 'EURAUD',
    pair: 'EUR/AUD',
    base: 'EUR',
    quote: 'AUD',
    name: 'Euro / Australian Dollar',
    payoutPercent: 87,
    decimals: 5,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 1.62804,
    initialChange24h: -0.6,
    tradingViewSymbol: 'OANDA:EURAUD',
  },
  {
    symbol: 'GBPCAD',
    pair: 'GBP/CAD',
    base: 'GBP',
    quote: 'CAD',
    name: 'British Pound / Canadian Dollar',
    payoutPercent: 86,
    decimals: 5,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 1.83196,
    initialChange24h: -0.01,
    tradingViewSymbol: 'OANDA:GBPCAD',
  },
  {
    symbol: 'USDCAD',
    pair: 'USD/CAD',
    base: 'USD',
    quote: 'CAD',
    name: 'US Dollar / Canadian Dollar',
    payoutPercent: 88,
    decimals: 5,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 1.44376,
    initialChange24h: 0.07,
    tradingViewSymbol: 'OANDA:USDCAD',
  },
  {
    symbol: 'CHFJPY',
    pair: 'CHF/JPY',
    base: 'CHF',
    quote: 'JPY',
    name: 'Swiss Franc / Japanese Yen',
    payoutPercent: 87,
    decimals: 3,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 186.444,
    initialChange24h: -0.26,
    tradingViewSymbol: 'OANDA:CHFJPY',
  },
  {
    symbol: 'EURCHF',
    pair: 'EUR/CHF',
    base: 'EUR',
    quote: 'CHF',
    name: 'Euro / Swiss Franc',
    payoutPercent: 87,
    decimals: 5,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 0.92255,
    initialChange24h: 0.2,
    tradingViewSymbol: 'OANDA:EURCHF',
  },
  {
    symbol: 'USDCHF',
    pair: 'USD/CHF',
    base: 'USD',
    quote: 'CHF',
    name: 'US Dollar / Swiss Franc',
    payoutPercent: 88,
    decimals: 5,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 0.8735,
    initialChange24h: 0.53,
    tradingViewSymbol: 'OANDA:USDCHF',
  },
  {
    symbol: 'GBPJPY',
    pair: 'GBP/JPY',
    base: 'GBP',
    quote: 'JPY',
    name: 'British Pound / Japanese Yen',
    payoutPercent: 88,
    decimals: 3,
    category: 'REAL',
    sourceKind: 'LIVE_FX',
    basePrice: 206.655,
    initialChange24h: 0.19,
    tradingViewSymbol: 'OANDA:GBPJPY',
  },
] as const;

export const REAL_MARKET_SYMBOLS: readonly RealMarketSymbol[] = [
  'EURUSD',
  'GBPUSD',
  'USDJPY',
  'EURJPY',
  'CADJPY',
  'AUDCAD',
  'GBPAUD',
  'EURAUD',
  'GBPCAD',
  'USDCAD',
  'CHFJPY',
  'EURCHF',
  'USDCHF',
  'GBPJPY',
] as const;

export const OTC_SYMBOLS: readonly OtcSymbol[] = [
  'EURUSD_OTC',
  'GBPUSD_OTC',
  'USDJPY_OTC',
  'EURJPY_OTC',
  'CADJPY_OTC',
  'USDCAD_OTC',
  'EURCAD_OTC',
  'USDBRL_OTC',
  'USDMXN_OTC',
  'USDEGP_OTC',
  'USDBDT_OTC',
  'NZDUSD_OTC',
  'CADCHF_OTC',
  'NZDJPY_OTC',
  'USDNGN_OTC',
  'USDPKR_OTC',
  'GBPNZD_OTC',
  'EURNZD_OTC',
] as const;

export const ASSET_MAP: Record<AssetSymbol, AssetConfig> = Object.fromEntries(
  ASSETS.map((a) => [a.symbol, a])
) as Record<AssetSymbol, AssetConfig>;

export function isRealMarketSymbol(value: unknown): value is RealMarketSymbol {
  return (
    typeof value === 'string' &&
    (REAL_MARKET_SYMBOLS as readonly string[]).includes(value)
  );
}

export function isOtcSymbol(value: unknown): value is OtcSymbol {
  return (
    typeof value === 'string' &&
    (OTC_SYMBOLS as readonly string[]).includes(value)
  );
}

export function isForexMarketOpenUtc(nowMs: number = Date.now()): {
  open: boolean;
  reason: string;
} {
  const d = new Date(nowMs);
  const utcDay = d.getUTCDay(); // 0 = Sun, 5 = Fri, 6 = Sat
  const utcHour = d.getUTCHours();

  const closedFridayNight = utcDay === 5 && utcHour >= 22;
  const closedSaturday = utcDay === 6;
  const closedSundayBeforeOpen = utcDay === 0 && utcHour < 22;

  if (closedFridayNight || closedSaturday || closedSundayBeforeOpen) {
    return {
      open: false,
      reason: 'Market Closed (Weekend) — Switch to OTC',
    };
  }
  return {
    open: true,
    reason: 'Real Forex Session Live',
  };
}

const TRADINGVIEW_SYMBOL_ALLOWLIST: Record<RealMarketSymbol, string> = {
  EURUSD: 'OANDA:EURUSD',
  GBPUSD: 'OANDA:GBPUSD',
  USDJPY: 'OANDA:USDJPY',
  EURJPY: 'OANDA:EURJPY',
  CADJPY: 'OANDA:CADJPY',
  AUDCAD: 'OANDA:AUDCAD',
  GBPAUD: 'OANDA:GBPAUD',
  EURAUD: 'OANDA:EURAUD',
  GBPCAD: 'OANDA:GBPCAD',
  USDCAD: 'OANDA:USDCAD',
  CHFJPY: 'OANDA:CHFJPY',
  EURCHF: 'OANDA:EURCHF',
  USDCHF: 'OANDA:USDCHF',
  GBPJPY: 'OANDA:GBPJPY',
};

export function getTradingViewSymbol(symbol: AssetSymbol): string | null {
  if (!isRealMarketSymbol(symbol)) return null;
  return TRADINGVIEW_SYMBOL_ALLOWLIST[symbol];
}

export function getTradingViewInterval(timeframe: Timeframe): string {
  switch (timeframe) {
    case '5s':
    case '10s':
    case '15s':
    case '30s':
    case '1m':
      return '1';
    case '2m':
      return '2';
    case '3m':
      return '3';
    case '5m':
      return '5';
    case '10m':
      return '10';
    case '15m':
      return '15';
    case '30m':
      return '30';
    case '1h':
      return '60';
    case '4h':
      return '240';
    case '1d':
      return 'D';
  }
}

export function buildTradingViewWidgetUrl(
  symbol: RealMarketSymbol,
  timeframe: Timeframe
): string {
  const tvSymbol = TRADINGVIEW_SYMBOL_ALLOWLIST[symbol];
  const tvInterval = getTradingViewInterval(timeframe);
  const settings = {
    autosize: true,
    symbol: tvSymbol,
    interval: tvInterval,
    timezone: 'Etc/UTC',
    theme: 'dark',
    style: '1',
    locale: 'en',
    allow_symbol_change: false,
    save_image: false,
    hide_side_toolbar: false,
    hide_top_toolbar: false,
    hide_volume: true,
    withdateranges: true,
    backgroundColor: '#05080d',
    gridColor: 'rgba(255, 255, 255, 0.045)',
    toolbar_bg: '#06090e',
    support_host: 'https://www.tradingview.com',
  };
  return `https://www.tradingview-widget.com/embed-widget/advanced-chart/?locale=en#${encodeURIComponent(JSON.stringify(settings))}`;
}

export const OTC_FAST_EXPIRATION_PRESETS: readonly { label: string; seconds: ExpirationSeconds }[] = [
  { label: '00:05', seconds: 5 },
  { label: '00:15', seconds: 15 },
  { label: '00:30', seconds: 30 },
] as const;

export const EXPIRATION_PRESET_GRID: readonly { label: string; seconds: ExpirationSeconds; spanCols?: number }[] = [
  { label: '01:00', seconds: 60 },
  { label: '02:00', seconds: 120 },
  { label: '03:00', seconds: 180 },
  { label: '04:00', seconds: 240 },
  { label: '05:00', seconds: 300 },
  { label: '10:00', seconds: 600 },
  { label: '15:00', seconds: 900 },
  { label: '30:00', seconds: 1800 },
  { label: '45:00', seconds: 2700 },
  { label: '01:00:00', seconds: 3600 },
  { label: '02:00:00', seconds: 7200 },
  { label: '03:00:00', seconds: 10800 },
  { label: '04:00:00', seconds: 14400 },
] as const;

export const EXPIRATION_OPTIONS: readonly { label: string; seconds: ExpirationSeconds }[] = [
  { label: '5s', seconds: 5 },
  { label: '15s', seconds: 15 },
  { label: '30s', seconds: 30 },
  { label: '01:00', seconds: 60 },
  { label: '02:00', seconds: 120 },
  { label: '03:00', seconds: 180 },
  { label: '04:00', seconds: 240 },
  { label: '05:00', seconds: 300 },
  { label: '10:00', seconds: 600 },
  { label: '15:00', seconds: 900 },
  { label: '30:00', seconds: 1800 },
  { label: '45:00', seconds: 2700 },
  { label: '01:00:00', seconds: 3600 },
  { label: '02:00:00', seconds: 7200 },
  { label: '03:00:00', seconds: 10800 },
  { label: '04:00:00', seconds: 14400 },
] as const;

export const TIMEFRAME_OPTIONS: readonly { label: string; value: Timeframe; seconds: number }[] = [
  { label: '5s', value: '5s', seconds: 5 },
  { label: '10s', value: '10s', seconds: 10 },
  { label: '15s', value: '15s', seconds: 15 },
  { label: '30s', value: '30s', seconds: 30 },
  { label: '1m', value: '1m', seconds: 60 },
  { label: '2m', value: '2m', seconds: 120 },
  { label: '3m', value: '3m', seconds: 180 },
  { label: '5m', value: '5m', seconds: 300 },
  { label: '10m', value: '10m', seconds: 600 },
  { label: '15m', value: '15m', seconds: 900 },
  { label: '30m', value: '30m', seconds: 1800 },
  { label: '1h', value: '1h', seconds: 3600 },
  { label: '4h', value: '4h', seconds: 14400 },
  { label: '1d', value: '1d', seconds: 86400 },
] as const;

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = Object.fromEntries(
  TIMEFRAME_OPTIONS.map((opt) => [opt.value, opt.seconds])
) as Record<Timeframe, number>;

export function isValidTimeframe(value: unknown): value is Timeframe {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS, value);
}

export function getTimeframeSeconds(timeframe: Timeframe): number {
  return TIMEFRAME_SECONDS[timeframe] ?? 60;
}

export function isSubMinuteTimeframe(timeframe: Timeframe): boolean {
  return getTimeframeSeconds(timeframe) < 60;
}

export const INVESTMENT_PRESETS: readonly number[] = [10, 50, 100, 500];

export interface ActiveTrade {
  id: string;
  symbol: AssetSymbol;
  pair: string;
  direction: TradeDirection;
  amount: number;
  payoutPercent: number;
  entryPrice: number;
  openedAt: number;
  expiresAt: number;
  durationSeconds: ExpirationSeconds;
  stakeDeducted?: boolean;
}

export interface ClosedTrade extends ActiveTrade {
  closePrice: number;
  settledAt: number;
  outcome: TradeOutcome;
  profitLoss: number;
  totalReturn: number;
}

export type TransactionType = 'DEPOSIT' | 'WITHDRAWAL' | 'TRADE_WIN' | 'TRADE_LOSS' | 'TRADE_TIE';
export type TransactionStatus = 'COMPLETED' | 'PENDING' | 'REJECTED';
export type UsdtNetwork = 'TRC20' | 'BEP20';
export type PaymentMethodKind = 'TRC20' | 'BEP20' | 'CUSTOM';
export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type AssetPayoutMap = Record<AssetSymbol, number>;

export const DEFAULT_ASSET_PAYOUTS: AssetPayoutMap = Object.fromEntries(
  ASSETS.map((a) => [a.symbol, a.payoutPercent])
) as AssetPayoutMap;

export type OtcControlMode = 'AUTO_MINOR_SIDE' | 'FORCE_UP' | 'FORCE_DOWN' | 'NEUTRAL';
export type OtcMarketPattern = 'AUTO_MIXED' | 'UPTREND' | 'DOWNTREND' | 'RANGING' | 'SIDEWAYS';
export type MarketRegimePhase = 'UPTREND' | 'DOWNTREND' | 'RANGING' | 'SIDEWAYS';
export type OtcSmoothnessMode = 'ULTRA_SLOW' | 'SMOOTH' | 'NORMAL';
export type OtcCandleSizeMode = 'SMALL' | 'MEDIUM' | 'REALISTIC';

export interface OtcMarketControl {
  symbol: OtcSymbol;
  enabled: boolean;
  controlMode: OtcControlMode;
  upDownMode?: boolean; // Independent last-second minor-side loss overlay compatible with ANY mood/mode
  biasStrength: number; // 1 to 5
  marketPattern: OtcMarketPattern;
  smoothnessMode: OtcSmoothnessMode;
  candleSizeMode: OtcCandleSizeMode;
  srtrMode?: boolean;
  controlUpdatedAt?: number;
  carryOffset?: number;
}

export function isUpDownModeEnabled(
  control: Pick<OtcMarketControl, 'controlMode' | 'upDownMode'> | null | undefined
): boolean {
  if (!control) return false;
  return control.upDownMode === true || control.controlMode === 'AUTO_MINOR_SIDE';
}

export type OtcControlMap = Record<OtcSymbol, OtcMarketControl>;

export const DEFAULT_OTC_CONTROLS: OtcControlMap = Object.fromEntries(
  OTC_SYMBOLS.map((sym) => [
    sym,
    {
      symbol: sym,
      enabled: true,
      controlMode: 'NEUTRAL',
      upDownMode: false,
      biasStrength: 4,
      marketPattern: 'AUTO_MIXED',
      smoothnessMode: 'SMOOTH',
      candleSizeMode: 'REALISTIC',
      srtrMode: false,
    },
  ])
) as OtcControlMap;

export interface OtcLiveExposure {
  symbol: OtcSymbol;
  pair: string;
  price: number;
  upVolume: number;
  downVolume: number;
  upCount: number;
  downCount: number;
  effectiveBias: 'UP' | 'DOWN' | 'NEUTRAL';
  activePattern: MarketRegimePhase;
  reason: string;
}

export type OtcFeedProvider = 'custom_rest' | 'twelvedata' | 'rapidapi' | 'push_ingest';

export interface OtcExternalFeedStatus {
  configured: boolean;
  hasPollingUrl: boolean;
  provider: OtcFeedProvider;
  mode: 'EXTERNAL_API_LIVE' | 'SMOOTH_INTERNAL_ENGINE';
  connectedSymbols: OtcSymbol[];
  lastSyncAt: number | null;
  lastTickSource: string | null;
  lastError: string | null;
  ingestEndpoint: string;
}

export interface UsdtNetworkConfig {
  id: UsdtNetwork;
  label: string;
  networkName: string;
  address: string;
  minAmount: number;
  confirmations: string;
}

export const USDT_NETWORK_CONFIG: Record<UsdtNetwork, UsdtNetworkConfig> = {
  TRC20: {
    id: 'TRC20',
    label: 'USDT (TRC20)',
    networkName: 'TRON (TRC-20)',
    address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
    minAmount: 10,
    confirmations: '1 network confirmation (~1 min)',
  },
  BEP20: {
    id: 'BEP20',
    label: 'USDT (BEP20)',
    networkName: 'BNB Smart Chain (BEP-20)',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    minAmount: 10,
    confirmations: '12 network confirmations (~45 sec)',
  },
};

export type PaymentMethodCategory = 'E_PAY' | 'BANKS' | 'CRYPTO';

export interface PaymentMethodConfig {
  id: string;
  label: string;
  networkName: string;
  address: string;
  minAmount: number;
  confirmations: string;
  enabled: boolean;
  allowDeposit: boolean;
  allowWithdraw: boolean;
  kind: PaymentMethodKind;
  hasCustomScanner: boolean;
  scannerUpdatedAt?: number;
  scannerDataUrl?: string;
  updatedAt?: number;
  category?: PaymentMethodCategory;
  popular?: boolean;
  iconKey?: string;
}

export const DEFAULT_PAYMENT_METHODS: PaymentMethodConfig[] = [
  // CRYPTO (28 methods, matching Quotex Crypto catalog)
  {
    id: 'bybit-pay',
    label: 'Bybit Pay',
    networkName: 'Bybit Pay Instant ID',
    address: 'BYBIT-PAY-88492014',
    minAmount: 10,
    confirmations: 'Instant verification (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: true,
    iconKey: 'bybit',
  },
  {
    id: 'trc20',
    label: 'USDT (TRC-20)',
    networkName: 'TRON (TRC-20)',
    address: USDT_NETWORK_CONFIG.TRC20.address,
    minAmount: 15,
    confirmations: USDT_NETWORK_CONFIG.TRC20.confirmations,
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'TRC20',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: true,
    iconKey: 'usdt_trc20',
  },
  {
    id: 'binance-pay',
    label: 'Binance Pay',
    networkName: 'Binance Pay ID',
    address: '1192955300',
    minAmount: 10,
    confirmations: 'Instant verification (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: true,
    iconKey: 'binance',
  },
  {
    id: 'usdt-erc20',
    label: 'USDT (ERC-20)',
    networkName: 'Ethereum (ERC-20)',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    minAmount: 10,
    confirmations: '12 network confirmations (~2 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: true,
    iconKey: 'usdt_erc20',
  },
  {
    id: 'usdt-polygon',
    label: 'USDT (Polygon)',
    networkName: 'Polygon POS',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    minAmount: 10,
    confirmations: '20 network confirmations (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: true,
    iconKey: 'usdt_polygon',
  },
  {
    id: 'usdc-erc20',
    label: 'USDC (ERC-20)',
    networkName: 'Ethereum (ERC-20)',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    minAmount: 10,
    confirmations: '12 network confirmations (~2 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'usdc_erc20',
  },
  {
    id: 'usdc-polygon',
    label: 'USDC (Polygon)',
    networkName: 'Polygon POS',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    minAmount: 10,
    confirmations: '20 network confirmations (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'usdc_polygon',
  },
  {
    id: 'usdc-bep20',
    label: 'USDC (BEP-20)',
    networkName: 'BNB Smart Chain (BEP-20)',
    address: USDT_NETWORK_CONFIG.BEP20.address,
    minAmount: 10,
    confirmations: '12 network confirmations (~45 sec)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'usdc_bep20',
  },
  {
    id: 'bep20',
    label: 'USDT (BEP-20)',
    networkName: 'BNB Smart Chain (BEP-20)',
    address: USDT_NETWORK_CONFIG.BEP20.address,
    minAmount: 10,
    confirmations: USDT_NETWORK_CONFIG.BEP20.confirmations,
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'BEP20',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: true,
    iconKey: 'usdt_bep20',
  },
  {
    id: 'kucoin-pay',
    label: 'Kucoin Pay',
    networkName: 'KuCoin Pay ID',
    address: 'KUCOIN-UID-50192841',
    minAmount: 10,
    confirmations: 'Instant verification (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'kucoin',
  },
  {
    id: 'btc',
    label: 'Bitcoin (BTC)',
    networkName: 'Bitcoin Network',
    address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
    minAmount: 50,
    confirmations: '2 network confirmations (~15 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: true,
    iconKey: 'btc',
  },
  {
    id: 'eth',
    label: 'Ethereum (ETH)',
    networkName: 'Ethereum Mainnet',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    minAmount: 50,
    confirmations: '12 network confirmations (~3 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'eth',
  },
  {
    id: 'ltc',
    label: 'Litecoin (LTC)',
    networkName: 'Litecoin Network',
    address: 'ltc1q4f2x7p6k9n3v8c5r2m7z1y0x8w4a3s6d9e2f1g',
    minAmount: 15,
    confirmations: '3 network confirmations (~5 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'ltc',
  },
  {
    id: 'bch',
    label: 'Bitcoin Cash',
    networkName: 'Bitcoin Cash (BCH)',
    address: 'bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a',
    minAmount: 15,
    confirmations: '3 network confirmations (~10 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'bch',
  },
  {
    id: 'trx',
    label: 'Tron (TRX)',
    networkName: 'TRON Mainnet',
    address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
    minAmount: 10,
    confirmations: '1 network confirmation (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'trx',
  },
  {
    id: 'dash',
    label: 'Dash',
    networkName: 'Dash Network',
    address: 'Xm6vJ8kT3pL9rW2yQ5nF7cB4dH1zK8sV2u',
    minAmount: 15,
    confirmations: '4 network confirmations (~5 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'dash',
  },
  {
    id: 'sol',
    label: 'Solana (SOL)',
    networkName: 'Solana Mainnet',
    address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
    minAmount: 15,
    confirmations: '1 finality confirmation (~30 sec)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'sol',
  },
  {
    id: 'doge',
    label: 'Dogecoin (DOGE)',
    networkName: 'Dogecoin Network',
    address: 'D8vXg6T3wL9pY5kQ2mZ4nR7cF1bH6sJ9eU',
    minAmount: 10,
    confirmations: '6 network confirmations (~5 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'doge',
  },
  {
    id: 'xrp',
    label: 'Ripple (XRP)',
    networkName: 'XRP Ledger',
    address: 'rEb8TK3gBgk5auZkwc6sHnwrGVJH8DuaLh',
    minAmount: 15,
    confirmations: '1 ledger confirmation (~20 sec)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'xrp',
  },
  {
    id: 'ton',
    label: 'Toncoin (TON)',
    networkName: 'TON Network',
    address: 'UQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqEBI',
    minAmount: 10,
    confirmations: '1 network confirmation (~30 sec)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'ton',
  },
  {
    id: 'bnb-bep20',
    label: 'BNB (BEP-20)',
    networkName: 'BNB Smart Chain (BEP-20)',
    address: USDT_NETWORK_CONFIG.BEP20.address,
    minAmount: 15,
    confirmations: '12 network confirmations (~45 sec)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'bnb',
  },
  {
    id: 'ada',
    label: 'Cardano (ADA)',
    networkName: 'Cardano Network',
    address: 'addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x',
    minAmount: 15,
    confirmations: '15 confirmations (~5 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'ada',
  },
  {
    id: 'dot',
    label: 'Polkadot (DOT)',
    networkName: 'Polkadot Relay Chain',
    address: '15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5',
    minAmount: 15,
    confirmations: '2 finalized blocks (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'dot',
  },
  {
    id: 'avax',
    label: 'Avalanche (C-Chain)',
    networkName: 'Avalanche C-Chain',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    minAmount: 15,
    confirmations: '12 confirmations (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'avax',
  },
  {
    id: 'usdt-arbitrum',
    label: 'USDT (Arbitrum)',
    networkName: 'Arbitrum One',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    minAmount: 10,
    confirmations: '20 confirmations (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'usdt_arbitrum',
  },
  {
    id: 'usdt-optimism',
    label: 'USDT (Optimism)',
    networkName: 'OP Mainnet',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    minAmount: 10,
    confirmations: '20 confirmations (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'usdt_optimism',
  },
  {
    id: 'pol',
    label: 'Polygon (POL)',
    networkName: 'Polygon POS',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    minAmount: 10,
    confirmations: '20 confirmations (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'polygon',
  },
  {
    id: 'shib',
    label: 'Shiba Inu (ERC-20)',
    networkName: 'Ethereum (ERC-20)',
    address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    minAmount: 15,
    confirmations: '12 confirmations (~3 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'CRYPTO',
    popular: false,
    iconKey: 'shib',
  },
  // E-PAY (2 methods)
  {
    id: 'bkash',
    label: 'bKash',
    networkName: 'bKash Personal / Merchant',
    address: '01700-000000',
    minAmount: 10,
    confirmations: 'Instant verification (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'E_PAY',
    popular: true,
    iconKey: 'bkash',
  },
  {
    id: 'nagad',
    label: 'Nagad',
    networkName: 'Nagad Wallet',
    address: '01800-000000',
    minAmount: 10,
    confirmations: 'Instant verification (~1 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'E_PAY',
    popular: true,
    iconKey: 'nagad',
  },
  // BANKS (1 method)
  {
    id: 'bank-card',
    label: 'Visa / Mastercard',
    networkName: 'Bank Card & Wire Transfer',
    address: 'BANK-REF-4582-9910',
    minAmount: 10,
    confirmations: 'Standard verification (~5 min)',
    enabled: true,
    allowDeposit: true,
    allowWithdraw: true,
    kind: 'CUSTOM',
    hasCustomScanner: false,
    category: 'BANKS',
    popular: false,
    iconKey: 'card',
  },
];

export interface CryptoDepositRequest {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  methodId?: string;
  network: string;
  walletAddress: string;
  amount: number;
  txHash: string;
  promoCode?: string;
  bonusPercent?: number;
  bonusAmount?: number;
  status: RequestStatus;
  createdAt: number;
  reviewedAt?: number;
  reviewNote?: string;
}

export interface CryptoWithdrawalRequest {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  methodId?: string;
  network: string;
  destinationAddress: string;
  amount: number;
  status: RequestStatus;
  createdAt: number;
  reviewedAt?: number;
  reviewNote?: string;
}

export interface WalletTransaction {
  id: string;
  type: TransactionType;
  amount: number;
  balanceAfter: number;
  methodOrAsset: string;
  status: TransactionStatus;
  timestamp: number;
  note: string;
  txHash?: string;
  network?: string;
  requestId?: string;
}

export interface LeaderboardEntry {
  rank: number;
  uid?: string;
  traderName: string;
  country: string;
  winRate: number;
  tradesCount: number;
  netProfit: number;
  grossProfit24h?: number;
  grossLoss24h?: number;
  isCurrentUser?: boolean;
  avatarUrl?: string;
}

export const MAX_ADMIN_LEADERBOARD_ENTRIES = 20;
export const DEFAULT_LEADERBOARD_DISPLAY_LIMIT = 15;
export const MAX_LEADERBOARD_DISPLAY_LIMIT = 50;

export interface AdminLeaderboardCustomEntry {
  id: string;
  traderName: string;
  country: string;
  netProfit: number;
  tradesCount?: number;
  winRate?: number;
}

export interface AdminLeaderboardSettings {
  enabled: boolean;
  mergeWithAutomatic: boolean;
  customEntries: AdminLeaderboardCustomEntry[];
  maxDisplayCount?: number;
  updatedAt?: number;
}

export const DEFAULT_ADMIN_LEADERBOARD_SETTINGS: AdminLeaderboardSettings = {
  enabled: false,
  mergeWithAutomatic: true,
  customEntries: [],
  maxDisplayCount: DEFAULT_LEADERBOARD_DISPLAY_LIMIT,
  updatedAt: 0,
};

export type NotificationCategory = 'INFO' | 'IMPORTANT' | 'PROMO';

export interface AdminBroadcastNotification {
  id: string;
  title: string;
  message: string;
  category: NotificationCategory;
  createdAt: number;
}

export function isValidNotificationCategory(value: unknown): value is NotificationCategory {
  return value === 'INFO' || value === 'IMPORTANT' || value === 'PROMO';
}

export function validateAdminNotificationInput(input: {
  title?: unknown;
  message?: unknown;
  category?: unknown;
}):
  | {
      valid: true;
      normalized: { title: string; message: string; category: NotificationCategory };
    }
  | { valid: false; error: string } {
  const title = typeof input.title === 'string' ? input.title.trim().replace(/\s+/g, ' ') : '';
  const message = typeof input.message === 'string' ? input.message.trim() : '';
  if (title.length < 2 || title.length > 90) {
    return { valid: false, error: 'Notification title must be 2 to 90 characters.' };
  }
  if (message.length < 3 || message.length > 600) {
    return { valid: false, error: 'Notification message must be 3 to 600 characters.' };
  }
  const category: NotificationCategory = isValidNotificationCategory(input.category)
    ? input.category
    : 'INFO';
  return { valid: true, normalized: { title, message, category } };
}

export interface AccountState {
  accountMode: AccountMode;
  balance: number;
  demoBalance: number;
  liveBalance: number;
  activeTrades: ActiveTrade[];
  closedTrades: ClosedTrade[];
  transactions: WalletTransaction[];
  leaderboard: LeaderboardEntry[];
  leaderboardResetAt?: number;
  leaderboardSettings?: AdminLeaderboardSettings;
  payouts?: AssetPayoutMap;
  otcControls?: OtcControlMap;
  paymentMethods?: PaymentMethodConfig[];
  ledgerUpdatedAt?: number;
  settingsUpdatedAt?: number;
  serverTime: number;
}

export interface PayoutSummary {
  investment: number;
  payoutPercent: number;
  profit: number;
  totalReturn: number;
}

export function isValidAssetSymbol(value: unknown): value is AssetSymbol {
  return typeof value === 'string' && value in ASSET_MAP;
}

export type ExpiryMode = 'timer' | 'clock';

export const CLOCK_EXPIRY_CUTOFF_SECONDS = 30;
// 13 slots matching Quotex 4x3 + 1 full-width clock grid:
// Before 30s of running candle (e.g. 12:36:00..12:36:29) -> starts at running candle close (12:37)
export const CLOCK_EXPIRY_OFFSETS_BEFORE_CUTOFF = [
  0, 1, 2, 3, 4, 5, 10, 15, 30, 45, 60, 120, 240,
] as const;
// At/after 30s of running candle (e.g. 12:36:30..12:36:59) -> starts at next candle close (12:38)
export const CLOCK_EXPIRY_OFFSETS_AFTER_CUTOFF = [
  1, 2, 3, 4, 5, 10, 15, 30, 45, 60, 120, 180, 240,
] as const;

export const MIN_CLOCK_EXPIRY_DURATION_SECONDS = 25;
export const MAX_CLOCK_EXPIRY_DURATION_SECONDS = 245 * 60;

export function getRunningCandleCloseMs(nowMs: number): number {
  return (Math.floor(nowMs / 60_000) + 1) * 60_000;
}

/**
 * Quotex 30-second rule:
 * - Before 30s elapsed in the current 1m candle (including opening at :00): closes at END of running candle.
 * - At or after 30s elapsed in the current 1m candle: closes at END of next candle.
 */
export function getFirstAvailableClockExpiryMs(
  nowMs: number,
  cutoffSeconds: number = CLOCK_EXPIRY_CUTOFF_SECONDS
): number {
  const candleStartMs = Math.floor(nowMs / 60_000) * 60_000;
  const elapsedSeconds = (nowMs - candleStartMs) / 1000;
  return elapsedSeconds < cutoffSeconds
    ? candleStartMs + 60_000
    : candleStartMs + 120_000;
}

export interface ClockExpirySlot {
  expiresAtMs: number;
  offsetMinutesFromCandleClose: number;
}

export function getClockExpirySlots(
  nowMs: number,
  cutoffSeconds: number = CLOCK_EXPIRY_CUTOFF_SECONDS
): ClockExpirySlot[] {
  const candleCloseMs = getRunningCandleCloseMs(nowMs);
  const candleStartMs = candleCloseMs - 60_000;
  const elapsedSeconds = (nowMs - candleStartMs) / 1000;
  const offsets =
    elapsedSeconds < cutoffSeconds
      ? CLOCK_EXPIRY_OFFSETS_BEFORE_CUTOFF
      : CLOCK_EXPIRY_OFFSETS_AFTER_CUTOFF;
  return offsets.map((offset) => ({
    expiresAtMs: candleCloseMs + offset * 60_000,
    offsetMinutesFromCandleClose: offset,
  }));
}

export function resolveClockExpiryFromSelection(params: {
  nowMs: number;
  selectedExpiresAtMs?: number | null;
  cutoffSeconds?: number;
}): { expiresAtMs: number; durationSeconds: ExpirationSeconds } {
  const minExpiryMs = getFirstAvailableClockExpiryMs(params.nowMs, params.cutoffSeconds);
  const maxExpiryMs = getRunningCandleCloseMs(params.nowMs) + 240 * 60_000;
  const candidate =
    typeof params.selectedExpiresAtMs === 'number' && Number.isFinite(params.selectedExpiresAtMs)
      ? Math.round(params.selectedExpiresAtMs / 60_000) * 60_000
      : minExpiryMs;
  const expiresAtMs = Math.max(minExpiryMs, Math.min(maxExpiryMs, candidate));
  const durationSeconds = Math.max(
    MIN_CLOCK_EXPIRY_DURATION_SECONDS,
    Math.round((expiresAtMs - params.nowMs) / 1000)
  ) as ExpirationSeconds;
  return { expiresAtMs, durationSeconds };
}

export function formatClockExpiryHHMM(
  expiresAtMs: number,
  timezoneOffsetMinutes = 0
): string {
  const shiftedMs = expiresAtMs + timezoneOffsetMinutes * 60_000;
  const d = new Date(shiftedMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function isValidTradeDurationSeconds(value: unknown): value is ExpirationSeconds {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= MIN_CLOCK_EXPIRY_DURATION_SECONDS &&
    value <= MAX_CLOCK_EXPIRY_DURATION_SECONDS
  );
}

export function isValidClockExpiryTimestamp(
  expiresAt: unknown,
  nowMs: number = Date.now(),
  graceMs = 3_000
): expiresAt is number {
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return false;
  if (Math.abs(expiresAt % 60_000) !== 0) return false;
  const minAllowed = getFirstAvailableClockExpiryMs(Math.max(0, nowMs - graceMs));
  const maxAllowed = getRunningCandleCloseMs(nowMs) + 245 * 60_000;
  return expiresAt >= minAllowed && expiresAt <= maxAllowed && expiresAt >= nowMs + 20_000;
}

const VALID_EXPIRATION_SET = new Set<number>(EXPIRATION_OPTIONS.map((o) => o.seconds));

export function isOtcFastExpiration(value: unknown): boolean {
  return value === 5 || value === 15 || value === 30;
}

export function isValidExpiration(value: unknown): value is ExpirationSeconds {
  return typeof value === 'number' && VALID_EXPIRATION_SET.has(value);
}

export function getExpirationOptionsForSymbol(
  symbol: AssetSymbol
): readonly { label: string; seconds: ExpirationSeconds }[] {
  if (isOtcSymbol(symbol)) {
    return EXPIRATION_OPTIONS;
  }
  return EXPIRATION_PRESET_GRID;
}

export function isValidExpirationForSymbol(
  value: unknown,
  symbol: AssetSymbol
): value is ExpirationSeconds {
  if (!isValidExpiration(value)) return false;
  if (isOtcFastExpiration(value) && !isOtcSymbol(symbol)) return false;
  return true;
}

export function isValidAccountMode(value: unknown): value is AccountMode {
  return value === 'DEMO' || value === 'LIVE';
}

export function isValidUsdtNetwork(value: unknown): value is UsdtNetwork {
  return value === 'TRC20' || value === 'BEP20';
}

export function isValidPayoutPercent(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 10 && value <= 99;
}

export function isValidOtcControlMode(value: unknown): value is OtcControlMode {
  return (
    value === 'AUTO_MINOR_SIDE' ||
    value === 'FORCE_UP' ||
    value === 'FORCE_DOWN' ||
    value === 'NEUTRAL'
  );
}

export function isValidOtcMarketPattern(value: unknown): value is OtcMarketPattern {
  return (
    value === 'AUTO_MIXED' ||
    value === 'UPTREND' ||
    value === 'DOWNTREND' ||
    value === 'RANGING' ||
    value === 'SIDEWAYS'
  );
}

export function isValidOtcSmoothnessMode(value: unknown): value is OtcSmoothnessMode {
  return value === 'ULTRA_SLOW' || value === 'SMOOTH' || value === 'NORMAL';
}

export function isValidOtcCandleSizeMode(value: unknown): value is OtcCandleSizeMode {
  return value === 'SMALL' || value === 'MEDIUM' || value === 'REALISTIC';
}

export function validateUsdtAddress(
  network: UsdtNetwork,
  address: unknown
): { valid: true; normalizedAddress: string } | { valid: false; error: string } {
  if (typeof address !== 'string') {
    return { valid: false, error: 'Enter a valid USDT wallet address.' };
  }
  const clean = address.trim();
  if (network === 'TRC20') {
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(clean)) {
      return {
        valid: false,
        error: 'Enter a valid USDT (TRC20) address starting with "T" (34 characters).',
      };
    }
    return { valid: true, normalizedAddress: clean };
  }
  if (!/^0x[a-fA-F0-9]{40}$/.test(clean)) {
    return {
      valid: false,
      error: 'Enter a valid USDT (BEP20) address starting with "0x" (42 characters).',
    };
  }
  return { valid: true, normalizedAddress: clean };
}

export function validateMethodDestinationAddress(
  kind: PaymentMethodKind,
  address: unknown
): { valid: true; normalizedAddress: string } | { valid: false; error: string } {
  if (kind === 'TRC20' || kind === 'BEP20') {
    return validateUsdtAddress(kind, address);
  }
  if (typeof address !== 'string' || address.trim().length < 4 || address.trim().length > 120) {
    return {
      valid: false,
      error: 'Enter a valid destination wallet address or account number (4–120 characters).',
    };
  }
  return { valid: true, normalizedAddress: address.trim() };
}

export function validateTxHash(
  txHash: unknown,
  kind: PaymentMethodKind = 'TRC20'
): { valid: true; normalizedTxHash: string } | { valid: false; error: string } {
  if (typeof txHash !== 'string') {
    return { valid: false, error: 'Transaction Hash / Reference ID is required.' };
  }
  const clean = txHash.trim();
  if (kind === 'CUSTOM') {
    if (clean.length < 4 || clean.length > 120) {
      return {
        valid: false,
        error: 'Enter a valid Transaction ID / Reference (4–120 characters).',
      };
    }
    return { valid: true, normalizedTxHash: clean };
  }
  if (!/^(0x)?[a-fA-F0-9]{16,100}$/.test(clean)) {
    return {
      valid: false,
      error: 'Enter a valid Transaction Hash (TxID) — 16 to 100 hexadecimal characters.',
    };
  }
  return { valid: true, normalizedTxHash: clean };
}

export function validateUsdtDepositInput(params: {
  network: unknown;
  amount: unknown;
  txHash: unknown;
}):
  | { valid: true; network: UsdtNetwork; normalizedAmount: number; normalizedTxHash: string }
  | { valid: false; error: string } {
  if (!isValidUsdtNetwork(params.network)) {
    return { valid: false, error: 'Select USDT (TRC20) or USDT (BEP20).' };
  }
  const amountCheck = validateWalletAction({
    type: 'DEPOSIT',
    amount: params.amount,
    balance: 0,
  });
  if (!amountCheck.valid) return amountCheck;

  const txCheck = validateTxHash(params.txHash, params.network);
  if (!txCheck.valid) return txCheck;

  return {
    valid: true,
    network: params.network,
    normalizedAmount: amountCheck.normalizedAmount,
    normalizedTxHash: txCheck.normalizedTxHash,
  };
}

export function validateDepositForMethod(params: {
  method: PaymentMethodConfig;
  amount: unknown;
  txHash: unknown;
}):
  | { valid: true; normalizedAmount: number; normalizedTxHash: string }
  | { valid: false; error: string } {
  if (!params.method.enabled || !params.method.allowDeposit) {
    return { valid: false, error: `${params.method.label} deposits are currently disabled.` };
  }
  const minAmt = Math.max(1, params.method.minAmount || 10);
  if (typeof params.amount !== 'number' || !Number.isFinite(params.amount) || params.amount < minAmt) {
    return { valid: false, error: `Minimum deposit for ${params.method.label} is $${minAmt.toFixed(2)}.` };
  }
  if (params.amount > 100000) {
    return { valid: false, error: 'Maximum single deposit is $100,000.00.' };
  }
  const txCheck = validateTxHash(params.txHash, params.method.kind);
  if (!txCheck.valid) return txCheck;

  return {
    valid: true,
    normalizedAmount: Math.round(params.amount * 100) / 100,
    normalizedTxHash: txCheck.normalizedTxHash,
  };
}

export function validateUsdtWithdrawalInput(params: {
  network: unknown;
  amount: unknown;
  destinationAddress: unknown;
  liveBalance: number;
}):
  | {
      valid: true;
      network: UsdtNetwork;
      normalizedAmount: number;
      normalizedAddress: string;
    }
  | { valid: false; error: string } {
  if (!isValidUsdtNetwork(params.network)) {
    return { valid: false, error: 'Select USDT (TRC20) or USDT (BEP20).' };
  }
  const addrCheck = validateUsdtAddress(params.network, params.destinationAddress);
  if (!addrCheck.valid) return addrCheck;

  const amountCheck = validateWalletAction({
    type: 'WITHDRAWAL',
    amount: params.amount,
    balance: params.liveBalance,
  });
  if (!amountCheck.valid) {
    if (amountCheck.error.includes('exceeds available balance')) {
      return { valid: false, error: 'Withdrawal amount exceeds your available Live Balance.' };
    }
    return amountCheck;
  }

  return {
    valid: true,
    network: params.network,
    normalizedAmount: amountCheck.normalizedAmount,
    normalizedAddress: addrCheck.normalizedAddress,
  };
}

export function validateWithdrawalForMethod(params: {
  method: PaymentMethodConfig;
  amount: unknown;
  destinationAddress: unknown;
  liveBalance: number;
}):
  | { valid: true; normalizedAmount: number; normalizedAddress: string }
  | { valid: false; error: string } {
  if (!params.method.enabled || !params.method.allowWithdraw) {
    return { valid: false, error: `${params.method.label} withdrawals are currently disabled.` };
  }
  const addrCheck = validateMethodDestinationAddress(params.method.kind, params.destinationAddress);
  if (!addrCheck.valid) return addrCheck;

  const minAmt = Math.max(1, params.method.minAmount || 10);
  if (typeof params.amount !== 'number' || !Number.isFinite(params.amount) || params.amount < minAmt) {
    return { valid: false, error: `Minimum withdrawal for ${params.method.label} is $${minAmt.toFixed(2)}.` };
  }
  const normalizedAmount = Math.round(params.amount * 100) / 100;
  if (normalizedAmount > params.liveBalance) {
    return { valid: false, error: 'Withdrawal amount exceeds your available Live Balance.' };
  }

  return {
    valid: true,
    normalizedAmount,
    normalizedAddress: addrCheck.normalizedAddress,
  };
}

export function calculateDemoRefillAmount(currentBalance: number): number {
  if (!Number.isFinite(currentBalance) || currentBalance >= DEMO_REFILL_TARGET) {
    return 0;
  }
  return Math.round((DEMO_REFILL_TARGET - Math.max(0, currentBalance)) * 100) / 100;
}

export function calculatePayout(amount: number, payoutPercent: number): PayoutSummary {
  const safeAmount = Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0;
  const safePayoutPercent = Number.isFinite(payoutPercent) && payoutPercent > 0 ? payoutPercent : 0;
  const profit = Math.round(safeAmount * (safePayoutPercent / 100) * 100) / 100;
  const totalReturn = Math.round((safeAmount + profit) * 100) / 100;
  return {
    investment: safeAmount,
    payoutPercent: safePayoutPercent,
    profit,
    totalReturn,
  };
}

export function evaluateFloatingOutcome(
  direction: TradeDirection,
  entryPrice: number,
  currentPrice: number,
  amount: number,
  payoutPercent: number
): { outcome: TradeOutcome; profitLoss: number; totalReturn: number } {
  const safeAmount = Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0;
  if (!Number.isFinite(entryPrice) || !Number.isFinite(currentPrice) || currentPrice === entryPrice) {
    return {
      outcome: 'TIE',
      profitLoss: 0,
      totalReturn: safeAmount,
    };
  }
  const isWin =
    direction === 'UP' ? currentPrice > entryPrice : currentPrice < entryPrice;
  if (isWin) {
    const { profit, totalReturn } = calculatePayout(safeAmount, payoutPercent);
    return {
      outcome: 'WON',
      profitLoss: profit,
      totalReturn,
    };
  }
  return {
    outcome: 'LOST',
    profitLoss: -safeAmount,
    totalReturn: 0,
  };
}

export function validateTradeOrder(params: {
  symbol: unknown;
  direction: unknown;
  amount: unknown;
  durationSeconds: unknown;
  expiresAt?: unknown;
  nowMs?: number;
  entryPrice: unknown;
  balance: number;
  marketEnabled?: boolean;
  forexMarketOpen?: boolean;
}): { valid: true } | { valid: false; error: string } {
  if (!isValidAssetSymbol(params.symbol)) {
    return { valid: false, error: 'Unsupported trading pair selected.' };
  }
  if (params.marketEnabled === false) {
    return { valid: false, error: `${ASSET_MAP[params.symbol].pair} is currently paused by admin.` };
  }
  if (isRealMarketSymbol(params.symbol)) {
    const fxOpen = params.forexMarketOpen ?? isForexMarketOpenUtc().open;
    if (!fxOpen) {
      return { valid: false, error: 'Market Closed (Weekend) — Switch to OTC' };
    }
  }
  if (params.direction !== 'UP' && params.direction !== 'DOWN') {
    return { valid: false, error: 'Direction must be UP or DOWN.' };
  }
  const hasValidClockExpiry =
    params.expiresAt !== undefined &&
    params.expiresAt !== null &&
    isValidClockExpiryTimestamp(params.expiresAt, params.nowMs);
  if (!hasValidClockExpiry && !isValidExpiration(params.durationSeconds)) {
    return { valid: false, error: 'Invalid expiration duration.' };
  }
  if (!hasValidClockExpiry && !isValidExpirationForSymbol(params.durationSeconds, params.symbol)) {
    return { valid: false, error: '5s, 15s, and 30s expirations are available on OTC markets only.' };
  }
  if (hasValidClockExpiry && !isValidTradeDurationSeconds(params.durationSeconds)) {
    return { valid: false, error: 'Invalid expiration duration.' };
  }
  if (typeof params.amount !== 'number' || !Number.isFinite(params.amount) || params.amount < 1) {
    return { valid: false, error: 'Minimum investment is $1.00.' };
  }
  if (params.amount > 50000) {
    return { valid: false, error: 'Maximum single trade investment is $50,000.00.' };
  }
  if (params.amount > params.balance) {
    return { valid: false, error: 'Insufficient balance for this investment.' };
  }
  if (typeof params.entryPrice !== 'number' || !Number.isFinite(params.entryPrice) || params.entryPrice <= 0) {
    return { valid: false, error: 'Live market price is unavailable. Please wait for feed sync.' };
  }
  return { valid: true };
}

export function validateWalletAction(params: {
  type: 'DEPOSIT' | 'WITHDRAWAL';
  amount: unknown;
  balance: number;
}): { valid: true; normalizedAmount: number } | { valid: false; error: string } {
  if (typeof params.amount !== 'number' || !Number.isFinite(params.amount) || params.amount <= 0) {
    return { valid: false, error: 'Enter a valid amount greater than $0.00.' };
  }
  const normalizedAmount = Math.round(params.amount * 100) / 100;
  if (normalizedAmount < 10) {
    return { valid: false, error: `Minimum ${params.type === 'DEPOSIT' ? 'deposit' : 'withdrawal'} is $10.00.` };
  }
  if (params.type === 'DEPOSIT' && normalizedAmount > 100000) {
    return { valid: false, error: 'Maximum single deposit is $100,000.00.' };
  }
  if (params.type === 'WITHDRAWAL' && normalizedAmount > params.balance) {
    return { valid: false, error: 'Withdrawal amount exceeds available balance.' };
  }
  return { valid: true, normalizedAmount };
}

export function formatAssetPrice(price: number, symbol: AssetSymbol | string): string {
  if (!Number.isFinite(price)) return '—';
  const decimals = ASSET_MAP[symbol as AssetSymbol]?.decimals ?? 4;
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatCurrency(amount: number, showSign = false): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const absFormatted = Math.abs(safe).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (safe < 0) return `-$${absFormatted}`;
  if (showSign && safe > 0) return `+$${absFormatted}`;
  return `$${absFormatted}`;
}

export function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function isTradeNotificationVisible(
  openedAt: number,
  nowMs: number,
  windowMs = 5000
): boolean {
  const elapsed = nowMs - openedAt;
  return elapsed < windowMs;
}

export function inferPaymentMethodCategory(method: PaymentMethodConfig): PaymentMethodCategory {
  if (method.category === 'E_PAY' || method.category === 'BANKS' || method.category === 'CRYPTO') {
    return method.category;
  }
  const haystack = `${method.id} ${method.label} ${method.networkName}`.toLowerCase();
  if (/(bank|visa|mastercard|card|wire|iban|swift)/.test(haystack)) {
    return 'BANKS';
  }
  if (/(bkash|nagad|rocket|upay|e-pay|epay|paytm|phonepe|upi|skrill|neteller|gcash|perfect\s*money|advcash)/.test(haystack)) {
    return 'E_PAY';
  }
  return 'CRYPTO';
}

function matchMethodIdFromDeposit(
  paymentMethods: PaymentMethodConfig[],
  methodId?: string,
  labelOrNetwork?: string
): string | null {
  if (typeof methodId === 'string' && methodId.trim()) {
    const exact = paymentMethods.find((m) => m.id === methodId.trim());
    if (exact) return exact.id;
  }
  if (typeof labelOrNetwork === 'string' && labelOrNetwork.trim()) {
    const clean = labelOrNetwork.trim().toLowerCase();
    const byId = paymentMethods.find((m) => m.id.toLowerCase() === clean);
    if (byId) return byId.id;
    const byLabel = paymentMethods.find((m) => m.label.toLowerCase() === clean);
    if (byLabel) return byLabel.id;
    const byKind = paymentMethods.find((m) => m.kind !== 'CUSTOM' && m.kind.toLowerCase() === clean);
    if (byKind) return byKind.id;
  }
  return null;
}

export function getDepositedMethodIds(
  paymentMethods: PaymentMethodConfig[],
  deposits: Pick<CryptoDepositRequest, 'methodId' | 'network' | 'status'>[],
  liveTransactions: Pick<WalletTransaction, 'type' | 'methodOrAsset' | 'network' | 'status'>[] = []
): string[] {
  const seen = new Set<string>();
  const orderedIds: string[] = [];

  for (const dep of deposits) {
    if (dep.status === 'REJECTED') continue;
    const matchedId = matchMethodIdFromDeposit(paymentMethods, dep.methodId, dep.network);
    if (matchedId && !seen.has(matchedId)) {
      seen.add(matchedId);
      orderedIds.push(matchedId);
    }
  }

  for (const tx of liveTransactions) {
    if (tx.type !== 'DEPOSIT' || tx.status === 'REJECTED') continue;
    if (tx.methodOrAsset.toLowerCase().includes('refund')) continue;
    const matchedId =
      matchMethodIdFromDeposit(paymentMethods, undefined, tx.methodOrAsset) ??
      matchMethodIdFromDeposit(paymentMethods, undefined, tx.network);
    if (matchedId && !seen.has(matchedId)) {
      seen.add(matchedId);
      orderedIds.push(matchedId);
    }
  }

  return orderedIds;
}

export function getEligibleWithdrawalMethods(
  paymentMethods: PaymentMethodConfig[],
  deposits: Pick<CryptoDepositRequest, 'methodId' | 'network' | 'status'>[],
  liveTransactions: Pick<WalletTransaction, 'type' | 'methodOrAsset' | 'network' | 'status'>[] = []
): PaymentMethodConfig[] {
  const depositedIds = getDepositedMethodIds(paymentMethods, deposits, liveTransactions);
  if (depositedIds.length === 0) return [];
  const byId = new Map(paymentMethods.map((m) => [m.id, m]));
  const eligible: PaymentMethodConfig[] = [];
  for (const id of depositedIds) {
    const method = byId.get(id);
    if (method && method.enabled && method.allowWithdraw) {
      eligible.push(method);
    }
  }
  return eligible;
}

export interface BonusPromoCode {
  id: string;
  code: string;
  bonusPercent: number;
  minDeposit: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export function normalizePromoCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/\s+/g, '').slice(0, 24);
}

export function isValidPromoCodeFormat(code: string): boolean {
  const normalized = normalizePromoCode(code);
  return /^[A-Z0-9_-]{3,24}$/.test(normalized);
}

export function validateBonusCodeInput(input: {
  code?: unknown;
  bonusPercent?: unknown;
  minDeposit?: unknown;
}):
  | { ok: true; code: string; bonusPercent: number; minDeposit: number }
  | { ok: false; error: string } {
  const code = normalizePromoCode(input.code);
  if (!isValidPromoCodeFormat(code)) {
    return {
      ok: false,
      error: 'Promo code must be 3-24 characters using letters, numbers, - or _.',
    };
  }
  const pctRaw = Number(input.bonusPercent);
  if (!Number.isFinite(pctRaw) || pctRaw < 1 || pctRaw > 500) {
    return {
      ok: false,
      error: 'Bonus percentage must be between 1% and 500%.',
    };
  }
  const bonusPercent = Math.round(pctRaw * 100) / 100;
  const minRaw =
    input.minDeposit === undefined || input.minDeposit === '' || input.minDeposit === null
      ? 1
      : Number(input.minDeposit);
  if (!Number.isFinite(minRaw) || minRaw < 1 || minRaw > 100000) {
    return {
      ok: false,
      error: 'Minimum deposit must be between $1.00 and $100,000.00.',
    };
  }
  const minDeposit = Math.round(minRaw * 100) / 100;
  return { ok: true, code, bonusPercent, minDeposit };
}

export function calculateDepositBonus(
  amount: number,
  promo: BonusPromoCode | null | undefined
):
  | {
      ok: true;
      code: string;
      bonusPercent: number;
      minDeposit: number;
      bonusAmount: number;
      totalAmount: number;
    }
  | { ok: false; error: string } {
  if (!promo || !promo.enabled) {
    return { ok: false, error: 'This promo code is currently paused.' };
  }
  const cleanAmount = Number(amount);
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    return { ok: false, error: 'Enter a valid deposit amount to apply bonus.' };
  }
  if (cleanAmount < promo.minDeposit) {
    return {
      ok: false,
      error: `Minimum deposit for ${promo.code} is $${promo.minDeposit.toFixed(2)}.`,
    };
  }
  const bonusAmount = Math.round(cleanAmount * (promo.bonusPercent / 100) * 100) / 100;
  const totalAmount = Math.round((cleanAmount + bonusAmount) * 100) / 100;
  return {
    ok: true,
    code: promo.code,
    bonusPercent: promo.bonusPercent,
    minDeposit: promo.minDeposit,
    bonusAmount,
    totalAmount,
  };
}

export function isFinancialWalletTransaction(
  tx: Pick<WalletTransaction, 'type'> | null | undefined
): boolean {
  return Boolean(tx && (tx.type === 'DEPOSIT' || tx.type === 'WITHDRAWAL'));
}

export function capTransactionsPreservingWalletHistory(
  transactions: readonly WalletTransaction[],
  maxTradeEntries = 250,
  maxFinancialEntries = 120
): WalletTransaction[] {
  if (!Array.isArray(transactions) || transactions.length === 0) return [];
  const sorted = [...transactions].sort((a, b) => b.timestamp - a.timestamp);
  const financial: WalletTransaction[] = [];
  const trades: WalletTransaction[] = [];

  for (const tx of sorted) {
    if (isFinancialWalletTransaction(tx)) {
      if (financial.length < maxFinancialEntries) {
        financial.push(tx);
      }
    } else if (trades.length < maxTradeEntries) {
      trades.push(tx);
    }
  }

  return [...financial, ...trades].sort((a, b) => b.timestamp - a.timestamp);
}

export function mergeClosedTradesById(
  primary: readonly ClosedTrade[],
  secondary: readonly ClosedTrade[],
  limit = 400
): ClosedTrade[] {
  const byId = new Map<string, ClosedTrade>();
  for (const trade of secondary) {
    if (trade && trade.id) {
      byId.set(trade.id, trade);
    }
  }
  for (const trade of primary) {
    if (trade && trade.id) {
      byId.set(trade.id, trade);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => b.settledAt - a.settledAt)
    .slice(0, limit);
}

function getTxStatusRank(status: TransactionStatus): number {
  return status === 'COMPLETED' || status === 'REJECTED' ? 2 : 1;
}

function getWalletTxDedupeKey(tx: WalletTransaction): string {
  if (tx.requestId && (tx.type === 'DEPOSIT' || tx.type === 'WITHDRAWAL')) {
    const noteLower = (tx.note || '').toLowerCase();
    const assetLower = (tx.methodOrAsset || '').toLowerCase();
    const isRefundTx =
      tx.type === 'DEPOSIT' &&
      (noteLower.includes('refund') || assetLower.includes('refund'));
    if (!isRefundTx) {
      return `req:${tx.type}:${tx.requestId}`;
    }
  }
  return `id:${tx.id}`;
}

export function mergeWalletTransactionsById(
  primary: readonly WalletTransaction[],
  secondary: readonly WalletTransaction[],
  maxTradeEntries = 250,
  maxFinancialEntries = 120
): WalletTransaction[] {
  const byKey = new Map<string, WalletTransaction>();
  const ingest = (tx: WalletTransaction, preferIncoming: boolean) => {
    if (!tx || !tx.id) return;
    const dedupeKey = getWalletTxDedupeKey(tx);
    const existing = byKey.get(dedupeKey);
    if (!existing) {
      byKey.set(dedupeKey, tx);
      return;
    }
    if (isFinancialWalletTransaction(tx) || isFinancialWalletTransaction(existing)) {
      const existingRank = getTxStatusRank(existing.status);
      const incomingRank = getTxStatusRank(tx.status);
      if (incomingRank > existingRank) {
        byKey.set(dedupeKey, {
          ...existing,
          ...tx,
          balanceAfter:
            tx.balanceAfter > 0 || existing.balanceAfter <= 0
              ? tx.balanceAfter
              : existing.balanceAfter,
          methodOrAsset: tx.methodOrAsset || existing.methodOrAsset,
          txHash: tx.txHash || existing.txHash,
          network: tx.network || existing.network,
          requestId: tx.requestId || existing.requestId,
        });
        return;
      }
      if (incomingRank < existingRank) {
        byKey.set(dedupeKey, {
          ...tx,
          ...existing,
          balanceAfter:
            existing.balanceAfter > 0 || tx.balanceAfter <= 0
              ? existing.balanceAfter
              : tx.balanceAfter,
          methodOrAsset: existing.methodOrAsset || tx.methodOrAsset,
          txHash: existing.txHash || tx.txHash,
          network: existing.network || tx.network,
          requestId: existing.requestId || tx.requestId,
        });
        return;
      }
      const winner = preferIncoming ? tx : existing;
      const loser = preferIncoming ? existing : tx;
      byKey.set(dedupeKey, {
        ...loser,
        ...winner,
        balanceAfter:
          winner.balanceAfter > 0 || loser.balanceAfter <= 0
            ? winner.balanceAfter
            : loser.balanceAfter,
        methodOrAsset: winner.methodOrAsset || loser.methodOrAsset,
        txHash: winner.txHash || loser.txHash,
        network: winner.network || loser.network,
        requestId: winner.requestId || loser.requestId,
      });
      return;
    }

    if (preferIncoming) {
      byKey.set(dedupeKey, tx);
    }
  };

  for (const tx of secondary) ingest(tx, false);
  for (const tx of primary) ingest(tx, true);

  return capTransactionsPreservingWalletHistory(
    Array.from(byKey.values()),
    maxTradeEntries,
    maxFinancialEntries
  );
}

function getRequestStatusRank(status: RequestStatus): number {
  return status === 'APPROVED' || status === 'REJECTED' ? 2 : 1;
}

export function mergeWalletRequestsById<
  T extends {
    id: string;
    status: RequestStatus;
    createdAt: number;
    reviewedAt?: number;
    reviewNote?: string;
  },
>(primary: readonly T[], secondary: readonly T[], limit = 300): T[] {
  const byId = new Map<string, T>();
  const ingest = (req: T, preferIncoming: boolean) => {
    if (!req || !req.id) return;
    const existing = byId.get(req.id);
    if (!existing) {
      byId.set(req.id, req);
      return;
    }
    const existingRank = getRequestStatusRank(existing.status);
    const incomingRank = getRequestStatusRank(req.status);
    if (incomingRank > existingRank) {
      byId.set(req.id, req);
      return;
    }
    if (incomingRank < existingRank) {
      return;
    }
    if ((req.reviewedAt ?? 0) > (existing.reviewedAt ?? 0)) {
      byId.set(req.id, req);
      return;
    }
    if (preferIncoming && (req.reviewedAt ?? 0) === (existing.reviewedAt ?? 0)) {
      byId.set(req.id, req);
    }
  };

  for (const req of secondary) ingest(req, false);
  for (const req of primary) ingest(req, true);

  return Array.from(byId.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit);
}

export function reconcileTransactionsWithWalletRequests(
  transactions: readonly WalletTransaction[],
  deposits: readonly CryptoDepositRequest[],
  withdrawals: readonly CryptoWithdrawalRequest[],
  fallbackBalance = 0
): WalletTransaction[] {
  const depositById = new Map(deposits.map((d) => [d.id, d]));
  const withdrawalById = new Map(withdrawals.map((w) => [w.id, w]));
  const seenDepositIds = new Set<string>();
  const seenWithdrawalIds = new Set<string>();

  const reconciled = transactions.map((tx) => {
    const normalizedTx =
      tx.type === 'WITHDRAWAL' && tx.amount > 0
        ? { ...tx, amount: -Math.abs(tx.amount) }
        : tx.type === 'DEPOSIT' && tx.amount < 0
          ? { ...tx, amount: Math.abs(tx.amount) }
          : tx;

    if (!normalizedTx.requestId) return normalizedTx;

    const noteLower = (normalizedTx.note || '').toLowerCase();
    const assetLower = (normalizedTx.methodOrAsset || '').toLowerCase();
    const isRefundTx =
      normalizedTx.type === 'DEPOSIT' &&
      (noteLower.includes('refund') || assetLower.includes('refund'));

    if (normalizedTx.type === 'DEPOSIT' && !isRefundTx) {
      const dep = depositById.get(normalizedTx.requestId);
      if (dep) {
        seenDepositIds.add(dep.id);
        const mappedStatus: TransactionStatus =
          dep.status === 'APPROVED'
            ? 'COMPLETED'
            : dep.status === 'REJECTED'
              ? 'REJECTED'
              : 'PENDING';
        const txRank = getTxStatusRank(normalizedTx.status);
        const reqRank = getTxStatusRank(mappedStatus);
        if (reqRank >= txRank && mappedStatus !== normalizedTx.status) {
          const updatedNote =
            dep.status === 'APPROVED'
              ? `Approved ${dep.network} deposit${dep.txHash ? ` · TxID ${dep.txHash}` : ''}`
              : dep.status === 'REJECTED'
                ? `Rejected ${dep.network} deposit${dep.reviewNote ? ` (${dep.reviewNote})` : ''}`
                : normalizedTx.note;
          return {
            ...normalizedTx,
            status: mappedStatus,
            note: updatedNote,
            network: normalizedTx.network || dep.network,
            txHash: normalizedTx.txHash || dep.txHash,
          };
        }
        return {
          ...normalizedTx,
          network: normalizedTx.network || dep.network,
          txHash: normalizedTx.txHash || dep.txHash,
        };
      }
    }

    if (normalizedTx.type === 'WITHDRAWAL') {
      const wd = withdrawalById.get(normalizedTx.requestId);
      if (wd) {
        seenWithdrawalIds.add(wd.id);
        const mappedStatus: TransactionStatus =
          wd.status === 'APPROVED'
            ? 'COMPLETED'
            : wd.status === 'REJECTED'
              ? 'REJECTED'
              : 'PENDING';
        const txRank = getTxStatusRank(normalizedTx.status);
        const reqRank = getTxStatusRank(mappedStatus);
        if (reqRank >= txRank && mappedStatus !== normalizedTx.status) {
          const updatedNote =
            wd.status === 'APPROVED'
              ? `Approved ${wd.network} withdrawal to ${wd.destinationAddress}`
              : wd.status === 'REJECTED'
                ? `Rejected ${wd.network} withdrawal${wd.reviewNote ? ` (${wd.reviewNote})` : ''} — funds refunded`
                : normalizedTx.note;
          return {
            ...normalizedTx,
            status: mappedStatus,
            note: updatedNote,
            network: normalizedTx.network || wd.network,
          };
        }
        return {
          ...normalizedTx,
          network: normalizedTx.network || wd.network,
        };
      }
    }

    return normalizedTx;
  });

  const additions: WalletTransaction[] = [];
  for (const dep of deposits) {
    if (seenDepositIds.has(dep.id)) continue;
    const creditAmount =
      dep.bonusAmount && dep.bonusAmount > 0
        ? Math.round((dep.amount + dep.bonusAmount) * 100) / 100
        : dep.amount;
    const mappedStatus: TransactionStatus =
      dep.status === 'APPROVED'
        ? 'COMPLETED'
        : dep.status === 'REJECTED'
          ? 'REJECTED'
          : 'PENDING';
    additions.push({
      id: `tx_${dep.id}`,
      type: 'DEPOSIT',
      amount: creditAmount,
      balanceAfter: fallbackBalance,
      methodOrAsset: `Live Deposit (${dep.network})`,
      status: mappedStatus,
      timestamp: dep.reviewedAt ?? dep.createdAt,
      note:
        dep.status === 'APPROVED'
          ? `Approved ${dep.network} deposit${dep.txHash ? ` · TxID ${dep.txHash}` : ''}`
          : dep.status === 'REJECTED'
            ? `Rejected ${dep.network} deposit${dep.reviewNote ? ` (${dep.reviewNote})` : ''}`
            : `Pending verification${dep.txHash ? ` · TxID ${dep.txHash}` : ''}`,
      txHash: dep.txHash,
      network: dep.network,
      requestId: dep.id,
    });
  }

  for (const wd of withdrawals) {
    if (seenWithdrawalIds.has(wd.id)) continue;
    const mappedStatus: TransactionStatus =
      wd.status === 'APPROVED'
        ? 'COMPLETED'
        : wd.status === 'REJECTED'
          ? 'REJECTED'
          : 'PENDING';
    additions.push({
      id: `tx_${wd.id}`,
      type: 'WITHDRAWAL',
      amount: -Math.abs(wd.amount),
      balanceAfter: fallbackBalance,
      methodOrAsset: `Live Withdrawal (${wd.network})`,
      status: mappedStatus,
      timestamp: wd.reviewedAt ?? wd.createdAt,
      note:
        wd.status === 'APPROVED'
          ? `Approved ${wd.network} withdrawal to ${wd.destinationAddress}`
          : wd.status === 'REJECTED'
            ? `Rejected ${wd.network} withdrawal${wd.reviewNote ? ` (${wd.reviewNote})` : ''} — funds refunded`
            : `Pending approval · ${wd.destinationAddress}`,
      network: wd.network,
      requestId: wd.id,
    });
  }

  return capTransactionsPreservingWalletHistory([...reconciled, ...additions], 250, 120);
}

export interface PendingOptimisticTrade {
  trade: ActiveTrade;
  accountMode: AccountMode;
}

export const CLIENT_TRADE_ID_PATTERN = /^tr-[a-zA-Z0-9_-]{8,56}$/;

export function generateClientTradeId(nowMs: number = Date.now()): string {
  const ts = Math.max(0, Math.floor(nowMs)).toString(36);
  const rand = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  return `tr-${ts}-${rand}`;
}

export function applyOptimisticTradeToState(
  state: AccountState,
  trade: ActiveTrade,
  ledgerUpdatedAt?: number
): AccountState {
  if (state.activeTrades.some((t) => t.id === trade.id)) {
    return state;
  }
  const amount = Math.round(trade.amount * 100) / 100;
  const nextDemo =
    state.accountMode === 'DEMO'
      ? Math.max(0, Math.round((state.demoBalance - amount) * 100) / 100)
      : state.demoBalance;
  const nextLive =
    state.accountMode === 'LIVE'
      ? Math.max(0, Math.round((state.liveBalance - amount) * 100) / 100)
      : state.liveBalance;
  const storedTrade: ActiveTrade =
    trade.stakeDeducted === true ? trade : { ...trade, stakeDeducted: true };
  return {
    ...state,
    demoBalance: nextDemo,
    liveBalance: nextLive,
    balance: state.accountMode === 'DEMO' ? nextDemo : nextLive,
    activeTrades: [storedTrade, ...state.activeTrades],
    ledgerUpdatedAt:
      typeof ledgerUpdatedAt === 'number' && Number.isFinite(ledgerUpdatedAt)
        ? Math.max(state.ledgerUpdatedAt ?? 0, ledgerUpdatedAt)
        : state.ledgerUpdatedAt,
  };
}

export function rollbackOptimisticTradeFromState(
  state: AccountState,
  tradeId: string,
  tradeAccountMode: AccountMode,
  fallbackAmount: number,
  ledgerUpdatedAt?: number
): AccountState {
  const target = state.activeTrades.find((t) => t.id === tradeId);
  if (!target) {
    return state;
  }
  const refund = Math.round((target.amount || fallbackAmount) * 100) / 100;
  const nextDemo =
    tradeAccountMode === 'DEMO'
      ? Math.round((state.demoBalance + refund) * 100) / 100
      : state.demoBalance;
  const nextLive =
    tradeAccountMode === 'LIVE'
      ? Math.round((state.liveBalance + refund) * 100) / 100
      : state.liveBalance;
  return {
    ...state,
    demoBalance: nextDemo,
    liveBalance: nextLive,
    balance: state.accountMode === 'DEMO' ? nextDemo : nextLive,
    activeTrades: state.activeTrades.filter((t) => t.id !== tradeId),
    ledgerUpdatedAt:
      typeof ledgerUpdatedAt === 'number' && Number.isFinite(ledgerUpdatedAt)
        ? Math.max(state.ledgerUpdatedAt ?? 0, ledgerUpdatedAt)
        : state.ledgerUpdatedAt,
  };
}

export function reconcileAccountStateWithPendingTrades(
  serverState: AccountState,
  pendingEntries: readonly PendingOptimisticTrade[],
  alreadyDeductedTradeIds?: ReadonlySet<string>
): AccountState {
  if (pendingEntries.length === 0) {
    return serverState;
  }
  const knownIds = new Set<string>();
  for (const t of serverState.activeTrades) knownIds.add(t.id);
  for (const t of serverState.closedTrades) knownIds.add(t.id);

  let nextDemo = Number.isFinite(serverState.demoBalance) ? serverState.demoBalance : 0;
  let nextLive = Number.isFinite(serverState.liveBalance) ? serverState.liveBalance : 0;
  const missingForCurrentMode: ActiveTrade[] = [];

  for (const entry of pendingEntries) {
    if (knownIds.has(entry.trade.id)) continue;
    knownIds.add(entry.trade.id);
    const amount = Number.isFinite(entry.trade.amount) && entry.trade.amount > 0
      ? Math.round(entry.trade.amount * 100) / 100
      : 0;
    const isAlreadyDeducted = Boolean(alreadyDeductedTradeIds?.has(entry.trade.id));
    if (!isAlreadyDeducted && amount > 0) {
      if (entry.accountMode === 'DEMO') {
        nextDemo = Math.max(0, Math.round((nextDemo - amount) * 100) / 100);
      } else {
        nextLive = Math.max(0, Math.round((nextLive - amount) * 100) / 100);
      }
    }
    if (entry.accountMode === serverState.accountMode) {
      missingForCurrentMode.push(
        entry.trade.stakeDeducted === true ? entry.trade : { ...entry.trade, stakeDeducted: true }
      );
    }
  }

  if (
    missingForCurrentMode.length === 0 &&
    nextDemo === serverState.demoBalance &&
    nextLive === serverState.liveBalance
  ) {
    return serverState;
  }

  missingForCurrentMode.sort((a, b) => b.openedAt - a.openedAt);

  return {
    ...serverState,
    demoBalance: nextDemo,
    liveBalance: nextLive,
    balance: serverState.accountMode === 'DEMO' ? nextDemo : nextLive,
    activeTrades: [...missingForCurrentMode, ...serverState.activeTrades],
  };
}

/**
 * Monotonically merges an incoming active-trades snapshot with existing local/server trades.
 * Never drops a non-expired, non-closed, non-failed active trade simply because a stale or
 * out-of-order snapshot omitted it (fixes rapid multi-entry 3 -> 1 -> 3 flicker).
 */
export function mergeActiveTradesMonotonic(params: {
  incoming: readonly ActiveTrade[];
  existing: readonly ActiveTrade[];
  closedIds?: ReadonlySet<string>;
  failedIds?: ReadonlySet<string>;
  protectedIds?: ReadonlySet<string>;
  nowMs?: number;
  expiryGraceMs?: number;
}): {
  activeTrades: ActiveTrade[];
  retainedMissingCount: number;
} {
  const {
    incoming,
    existing,
    closedIds,
    failedIds,
    protectedIds,
    nowMs = Date.now(),
    expiryGraceMs = 5_000,
  } = params;
  const byId = new Map<string, ActiveTrade>();
  for (const t of incoming) {
    if (!t || !t.id) continue;
    if (closedIds?.has(t.id) || failedIds?.has(t.id)) continue;
    if (!byId.has(t.id)) {
      byId.set(t.id, t);
    }
  }
  let retainedMissingCount = 0;
  for (const t of existing) {
    if (!t || !t.id || byId.has(t.id)) continue;
    if (closedIds?.has(t.id) || failedIds?.has(t.id)) continue;
    const isProtected = Boolean(protectedIds?.has(t.id));
    const isStillLive =
      typeof t.expiresAt === 'number' &&
      Number.isFinite(t.expiresAt) &&
      t.expiresAt > nowMs - expiryGraceMs;
    if (isProtected || isStillLive) {
      byId.set(t.id, t);
      retainedMissingCount += 1;
    }
  }
  const activeTrades = Array.from(byId.values()).sort((a, b) =>
    b.openedAt !== a.openedAt ? b.openedAt - a.openedAt : a.id.localeCompare(b.id)
  );
  return { activeTrades, retainedMissingCount };
}
