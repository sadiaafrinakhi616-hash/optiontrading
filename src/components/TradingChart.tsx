import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  TickMarkType,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  Briefcase,
  CandlestickChart,
  ChevronRight,
  Crosshair,
  Info,
  Minus,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  ASSET_MAP,
  DEFAULT_ASSET_PAYOUTS,
  DEFAULT_OTC_CONTROLS,
  TIMEFRAME_OPTIONS,
  buildTradingViewWidgetUrl,
  formatAssetPrice,
  getTimeframeSeconds,
  getTradingViewSymbol,
  isForexMarketOpenUtc,
  isOtcSymbol,
  isRealMarketSymbol,
  isSubMinuteTimeframe,
  type AccountMode,
  type ActiveTrade,
  type AssetPayoutMap,
  type AssetSymbol,
  type ClosedTrade,
  type OtcControlMap,
  type OtcMarketControl,
  type Timeframe,
} from '../shared/trading';
import {
  SmoothOTCEngine,
  buildOtcControlSignature,
  computeDeterministicOtcLiveBar,
  getMaxSafeOtcBarJump,
  resolveDeterministicOtcEffectiveMs,
} from '../shared/otcEngine';
import {
  buildClientFallbackCandles,
  fetchWithTimeout,
  parseApiResponse,
  resolveApiUrl,
  stepClientFallbackCandle,
} from '../utils/apiClient';
import {
  CHART_HANDLE_SCALE_LOCKED_VERTICAL,
  CHART_HANDLE_SCROLL_LOCKED_VERTICAL,
  CHART_ZOOM_STORAGE_KEY,
  clampBarSpacing,
  clampRightOffset,
  computeCandleTimerCoordinates,
  computeCompressedPriceScaleMargins,
  computeZoomStepSpacing,
  detectSupportResistanceLevels,
  doesPointOverlapBoxes,
  findVisibleSwingExtremes,
  formatCandleCountdown,
  getCandleRemainingSeconds,
  getChartZoomBounds,
  getDefaultChartZoom,
  getDefaultRightOffsetPixels,
  getResponsivePriceScaleMargins,
  parseSavedChartZoom,
  resolveTimeCoordinateStable,
  shouldAutoScrollToLiveCandle,
  updatePriceScaleCompressionFromDrag,
  type OverlayBox,
} from '../utils/chartOverlay';
import {
  TradeEntriesPrimitive,
  type ChartHudFrameSnapshot,
} from '../utils/chartTradeEntriesPrimitive';
import {
  ChartDrawingsPrimitive,
  type ActiveDrawingPreview,
} from '../utils/chartDrawingsPrimitive';
import {
  MAX_CLIENT_HISTORY_BARS,
  computeHeikenAshiCandles,
  computeNextHeikenAshiBar,
  mergeCandleBar,
  mergeCandleSeries,
  reconcileRealBarPair,
  smoothRealMicroGapBar,
  smoothRealMicroGapCandles,
  type Candle,
  type ChartStyle,
} from '../utils/candles';
import { readCachedCandles, writeCachedCandles } from '../utils/candleCache';
import {
  formatTimeWithOffset,
  formatUtcOffsetTag,
  getChartThemePalette,
  isValidChartBgImage,
  type ThemeTemplate,
} from '../utils/platformSettings';
import {
  DRAWING_TOOLS,
  DRAWING_TOOL_MAP,
  loadDrawingsForSymbol,
  logicalToTimeSec,
  saveDrawingsForSymbol,
  type ChartDrawing,
  type DrawingAnchor,
  type DrawingHitResult,
  type DrawingToolType,
  type ScreenPoint,
} from '../utils/chartDrawings';
import { AssetSelector, type TickerQuote } from './AssetSelector';
import {
  PROFIT_POPUP_DURATION_MS,
  PROFIT_POPUP_EXIT_MS,
  PROFIT_POPUP_MAX_VISIBLE,
  TradeProfitPopupLayer,
  computeProfitPopupLayout,
  selectFreshWinningTrades,
  type ProfitPopupDomRefs,
  type ProfitPopupEntry,
} from './TradeProfitPopup';

interface TradingChartProps {
  selectedSymbol: AssetSymbol;
  onSelectSymbol: (symbol: AssetSymbol) => void;
  timeframe: Timeframe;
  onChangeTimeframe: (tf: Timeframe) => void;
  quotes: Record<AssetSymbol, TickerQuote>;
  payouts?: AssetPayoutMap;
  otcControls?: OtcControlMap;
  onLivePrice: (symbol: AssetSymbol, price: number) => void;
  activeTrades: ActiveTrade[];
  closedTrades?: ClosedTrade[];
  clockOffsetMs?: number;
  accountMode?: AccountMode;
  forexMarketOpen?: boolean;
  otcFeedMode?: 'EXTERNAL_API_LIVE' | 'SMOOTH_INTERNAL_ENGINE';
  onOpenMobileTrades?: () => void;
  mobileTradesCount?: number;
  chartStyle?: ChartStyle;
  onChangeChartStyle?: (style: ChartStyle) => void;
  themeTemplate?: ThemeTemplate;
  gridOpacity?: number;
  autoScrolling?: boolean;
  timezoneOffsetMinutes?: number;
  upCandleColor?: string;
  downCandleColor?: string;
  chartBgImage?: string | null;
  chartBgOpacity?: number;
}

interface ChartGeometryState {
  width: number;
  height: number;
  latestBarX: number | null;
  barSpacing: number;
}

const DEFAULT_CHART_HANDLE_SCROLL = { ...CHART_HANDLE_SCROLL_LOCKED_VERTICAL };

const DEFAULT_CHART_HANDLE_SCALE = { ...CHART_HANDLE_SCALE_LOCKED_VERTICAL };

type ActiveChartSeries =
  | ISeriesApi<'Candlestick'>
  | ISeriesApi<'Bar'>
  | ISeriesApi<'Area'>;

function formatChartAxisTimestamp(
  timeValue: Time,
  offsetMinutes: number,
  includeSeconds: boolean
): string {
  const sec = typeof timeValue === 'number' ? timeValue : Number(timeValue);
  if (!Number.isFinite(sec)) return '';
  return formatTimeWithOffset(sec * 1000, offsetMinutes, includeSeconds);
}

function getControlUpdatedAt(control: OtcMarketControl | null | undefined): number {
  return typeof control?.controlUpdatedAt === 'number' && Number.isFinite(control.controlUpdatedAt)
    ? control.controlUpdatedAt
    : 0;
}

function isValidOtcControl(value: unknown): value is OtcMarketControl {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<OtcMarketControl>;
  return typeof candidate.controlMode === 'string' && typeof candidate.marketPattern === 'string';
}

export const TradingChart: React.FC<TradingChartProps> = ({
  selectedSymbol,
  onSelectSymbol,
  timeframe,
  onChangeTimeframe,
  quotes,
  payouts,
  otcControls,
  onLivePrice,
  activeTrades,
  closedTrades = [],
  clockOffsetMs = 0,
  accountMode = 'DEMO',
  forexMarketOpen = isForexMarketOpenUtc().open,
  otcFeedMode = 'SMOOTH_INTERNAL_ENGINE',
  onOpenMobileTrades,
  mobileTradesCount,
  chartStyle: controlledChartStyle,
  onChangeChartStyle,
  themeTemplate = 'full_night',
  gridOpacity = 8,
  autoScrolling = true,
  timezoneOffsetMinutes = 0,
  upCandleColor = '#00a84c',
  downCandleColor = '#ff6247',
  chartBgImage = null,
  chartBgOpacity = 0.38,
}) => {
  const upCandleColorRef = useRef(upCandleColor);
  upCandleColorRef.current = upCandleColor;
  const downCandleColorRef = useRef(downCandleColor);
  downCandleColorRef.current = downCandleColor;
  const safeChartBgImage = chartBgImage && isValidChartBgImage(chartBgImage) ? chartBgImage : null;
  const [uncontrolledChartStyle, setUncontrolledChartStyle] = useState<ChartStyle>('candles');
  const chartStyle = controlledChartStyle ?? uncontrolledChartStyle;
  const handleSelectChartStyle = useCallback(
    (next: ChartStyle) => {
      if (onChangeChartStyle) {
        onChangeChartStyle(next);
      } else {
        setUncontrolledChartStyle(next);
      }
    },
    [onChangeChartStyle]
  );

  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartApiRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ActiveChartSeries | null>(null);
  const seriesKindRef = useRef<ChartStyle>(chartStyle);
  const srLinesRef = useRef<IPriceLine[]>([]);
  const candlesRef = useRef<Candle[]>([]);
  const haCandlesRef = useRef<Candle[]>([]);
  const rawCandleMapRef = useRef<Map<number, Candle>>(new Map());
  const provisionalRolloverRef = useRef<(() => void) | null>(null);
  const autoScrollRef = useRef(autoScrolling);
  const autoScrollEnabledRef = useRef(autoScrolling);
  autoScrollEnabledRef.current = autoScrolling;
  const timezoneOffsetRef = useRef(timezoneOffsetMinutes);
  timezoneOffsetRef.current = timezoneOffsetMinutes;
  const chartStyleRef = useRef<ChartStyle>(chartStyle);
  chartStyleRef.current = chartStyle;
  const onLivePriceRef = useRef(onLivePrice);
  onLivePriceRef.current = onLivePrice;
  const clockOffsetRef = useRef(clockOffsetMs);
  clockOffsetRef.current = clockOffsetMs;
  const otcControlsRef = useRef(otcControls);
  otcControlsRef.current = otcControls;
  const activeTradesRef = useRef(activeTrades);
  activeTradesRef.current = activeTrades;
  const accountModeRef = useRef(accountMode);
  accountModeRef.current = accountMode;
  const otcFeedModeRef = useRef(otcFeedMode);
  otcFeedModeRef.current = otcFeedMode;
  const loadedControlSigRef = useRef<string | null>(null);
  const loadedOtcControlRef = useRef<OtcMarketControl | null>(null);
  const loadedRealProviderKeyRef = useRef<string>('');
  const lastAttemptedControlResyncSigRef = useRef<string | null>(null);
  const lastLocalControlSigRef = useRef<string | null>(null);
  const resyncInFlightRef = useRef(false);
  const lastResyncAtRef = useRef(0);
  const reloadCandlesRef = useRef<(() => void) | null>(null);
  const hasMoreHistoryRef = useRef(false);
  const loadingOlderHistoryRef = useRef(false);
  const loadOlderCandlesRef = useRef<(() => void) | null>(null);
  const lastCacheWriteAtRef = useRef(0);

  // Imperative HUD refs (updated in lockstep with Lightweight Charts canvas frame)
  const candleTimerBoxRef = useRef<HTMLDivElement | null>(null);
  const candleTimerTextRef = useRef<HTMLSpanElement | null>(null);
  const clockTextRef = useRef<HTMLSpanElement | null>(null);
  const beginLabelRef = useRef<HTMLDivElement | null>(null);
  const endLabelRef = useRef<HTMLDivElement | null>(null);
  const swingHighBoxRef = useRef<HTMLDivElement | null>(null);
  const swingHighTextRef = useRef<HTMLSpanElement | null>(null);
  const swingLowBoxRef = useRef<HTMLDivElement | null>(null);
  const swingLowTextRef = useRef<HTMLSpanElement | null>(null);

  const entriesPrimitiveRef = useRef<TradeEntriesPrimitive | null>(null);
  const drawingsPrimitiveRef = useRef<ChartDrawingsPrimitive | null>(null);
  const syncHtmlHudFnRef = useRef<(snapshot: ChartHudFrameSnapshot) => void>(() => {});

  const geometryRef = useRef<ChartGeometryState>({
    width: 0,
    height: 0,
    latestBarX: null,
    barSpacing: 11,
  });
  const savedZoomRef = useRef<{ barSpacing: number; rightOffset: number; hasSaved: boolean }>({
    barSpacing: 11,
    rightOffset: 11,
    hasSaved: false,
  });
  const priceScaleCompressRef = useRef(0);
  const zoomPersistTimerRef = useRef<number | null>(null);
  const suppressRangeEventsRef = useRef(false);
  const rangeSuppressTokenRef = useRef(0);
  const prevAutoScrollingRef = useRef(autoScrolling);
  const lastHoveredKeyRef = useRef<string | null>(null);
  const swingExtremesCacheRef = useRef<{
    key: string;
    extremes: ReturnType<typeof findVisibleSwingExtremes>;
  } | null>(null);

  const [seriesVersion, setSeriesVersion] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const symbolTfKey = `${selectedSymbol}:${timeframe}`;
  const [loadedSymbolTfKey, setLoadedSymbolTfKey] = useState<string>('');
  const activeSymbolTfKeyRef = useRef(symbolTfKey);
  activeSymbolTfKeyRef.current = symbolTfKey;
  const loadedSymbolTfKeyRef = useRef<string>('');
  const effectiveLoading = isLoading || loadedSymbolTfKey !== symbolTfKey;
  const effectiveLoadingRef = useRef(effectiveLoading);
  effectiveLoadingRef.current = effectiveLoading;
  const [chartViewMode, setChartViewMode] = useState<'interactive' | 'tradingview'>('interactive');
  const [showSupportResistance, setShowSupportResistance] = useState(true);
  const [candleCount, setCandleCount] = useState(0);
  const [latestBar, setLatestBar] = useState<Candle | null>(null);
  const [hoveredBar, setHoveredBar] = useState<Candle | null>(null);
  const [isScrolledBack, setIsScrolledBack] = useState(false);
  const [showPairInfo, setShowPairInfo] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [showQuickTfMenu, setShowQuickTfMenu] = useState(false);
  const [chartTypeMenuOpen, setChartTypeMenuOpen] = useState(false);
  const [crosshairMagnet, setCrosshairMagnet] = useState(true);
  const [drawingMenuOpen, setDrawingMenuOpen] = useState(false);
  const [activeDrawingTool, setActiveDrawingTool] = useState<DrawingToolType | null>(null);
  const [draftAnchors, setDraftAnchors] = useState<DrawingAnchor[]>([]);
  const [drawingsState, setDrawingsState] = useState<{
    symbol: AssetSymbol;
    items: ChartDrawing[];
  }>(() => ({
    symbol: selectedSymbol,
    items: loadDrawingsForSymbol(selectedSymbol),
  }));
  const drawings = useMemo(
    () => (drawingsState.symbol === selectedSymbol ? drawingsState.items : []),
    [drawingsState, selectedSymbol]
  );
  const setDrawings = useCallback(
    (updater: ChartDrawing[] | ((prev: ChartDrawing[]) => ChartDrawing[])) => {
      setDrawingsState((prevState) => {
        const baseItems = prevState.symbol === selectedSymbol ? prevState.items : [];
        const nextItems = typeof updater === 'function' ? updater(baseItems) : updater;
        return { symbol: selectedSymbol, items: nextItems };
      });
    },
    [selectedSymbol]
  );
  const activeDrawingToolRef = useRef(activeDrawingTool);
  activeDrawingToolRef.current = activeDrawingTool;
  const draftAnchorsRef = useRef<DrawingAnchor[]>(draftAnchors);
  draftAnchorsRef.current = draftAnchors;
  const drawingsRef = useRef<ChartDrawing[]>(drawings);
  drawingsRef.current = drawings;
  const selectedSymbolRef = useRef<AssetSymbol>(selectedSymbol);
  selectedSymbolRef.current = selectedSymbol;
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const selectedDrawingIdRef = useRef<string | null>(selectedDrawingId);
  selectedDrawingIdRef.current = selectedDrawingId;
  const hoverDrawingTargetRef = useRef<DrawingHitResult | null>(null);
  const activePreviewPointRef = useRef<ScreenPoint | null>(null);
  const isDraggingDrawingRef = useRef(false);
  const chartGesturesLockedRef = useRef(false);
  const capturePointersRef = useRef<Set<number>>(new Set());
  const captureStrokeRef = useRef<{
    pointerId: number;
    tool: DrawingToolType;
    startPt: ScreenPoint;
    startAnchor: DrawingAnchor;
    committedStart: boolean;
    cancelled: boolean;
  } | null>(null);

  useEffect(() => {
    setDrawingsState({
      symbol: selectedSymbol,
      items: loadDrawingsForSymbol(selectedSymbol),
    });
    setDraftAnchors([]);
    setSelectedDrawingId(null);
  }, [selectedSymbol]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDraftAnchors([]);
        setActiveDrawingTool(null);
        setDrawingMenuOpen(false);
        setShowQuickTfMenu(false);
        setChartTypeMenuOpen(false);
        setMobileToolsOpen(false);
        setShowPairInfo(false);
        setSelectedDrawingId(null);
      } else if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        selectedDrawingId
      ) {
        const tag = (event.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          setDrawings((prev) => {
            const next = prev.filter((item) => item.id !== selectedDrawingId);
            saveDrawingsForSymbol(selectedSymbol, next);
            return next;
          });
          setSelectedDrawingId(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedDrawingId, selectedSymbol, setDrawings]);

  const currentAsset = ASSET_MAP[selectedSymbol];
  const currentPayout = payouts?.[selectedSymbol] ?? DEFAULT_ASSET_PAYOUTS[selectedSymbol] ?? 88;
  const isRealPair = isRealMarketSymbol(selectedSymbol);
  const isOtcPaused =
    isOtcSymbol(selectedSymbol) && otcControls?.[selectedSymbol]?.enabled === false;
  const isRealWeekendClosed = isRealPair && !forexMarketOpen;
  const isLightTheme = themeTemplate === 'light';
  const tvSymbol = getTradingViewSymbol(selectedSymbol);
  const showOfficialTvWidget = isRealPair && chartViewMode === 'tradingview';
  const intervalSeconds = getTimeframeSeconds(timeframe);

  const activeTradesForSymbol = useMemo(
    () => activeTrades.filter((t) => t.symbol === selectedSymbol),
    [activeTrades, selectedSymbol]
  );
  const activeTradesForSymbolRef = useRef(activeTradesForSymbol);
  activeTradesForSymbolRef.current = activeTradesForSymbol;
  const intervalSecondsRef = useRef(intervalSeconds);
  intervalSecondsRef.current = intervalSeconds;
  const isLoadingRef = useRef(effectiveLoading);
  isLoadingRef.current = effectiveLoading;
  const isLightThemeRef = useRef(isLightTheme);
  isLightThemeRef.current = isLightTheme;

  // Freshly settled winning trade popups (Obsidian Glass on-chart tickets)
  const [profitPopups, setProfitPopups] = useState<ProfitPopupEntry[]>([]);
  const profitPopupsRef = useRef<ProfitPopupEntry[]>([]);
  profitPopupsRef.current = profitPopups;
  const seenClosedTradeIdsRef = useRef<Set<string> | null>(null);
  const profitDomRefsMapRef = useRef<Map<string, ProfitPopupDomRefs>>(new Map());
  const profitTimersRef = useRef<
    Map<
      string,
      {
        dismissTimer: number | null;
        removeTimer: number | null;
        remainingMs: number;
        startedAt: number;
        hovered: boolean;
      }
    >
  >(new Map());

  const clearProfitTimers = useCallback((id: string) => {
    const entry = profitTimersRef.current.get(id);
    if (!entry) return;
    if (entry.dismissTimer !== null) window.clearTimeout(entry.dismissTimer);
    if (entry.removeTimer !== null) window.clearTimeout(entry.removeTimer);
    profitTimersRef.current.delete(id);
  }, []);

  const dismissProfitPopup = useCallback(
    (id: string) => {
      const existingTimer = profitTimersRef.current.get(id);
      if (existingTimer) {
        if (existingTimer.dismissTimer !== null) {
          window.clearTimeout(existingTimer.dismissTimer);
          existingTimer.dismissTimer = null;
        }
        if (existingTimer.removeTimer !== null) return;
      }
      setProfitPopups((prev) => {
        if (!prev.some((p) => p.trade.id === id)) return prev;
        return prev.map((p) => (p.trade.id === id ? { ...p, exiting: true } : p));
      });
      const removeTimer = window.setTimeout(() => {
        clearProfitTimers(id);
        setProfitPopups((prev) => prev.filter((p) => p.trade.id !== id));
      }, PROFIT_POPUP_EXIT_MS);
      const nextEntry = existingTimer ?? {
        dismissTimer: null,
        removeTimer: null,
        remainingMs: 0,
        startedAt: Date.now(),
        hovered: false,
      };
      nextEntry.removeTimer = removeTimer;
      profitTimersRef.current.set(id, nextEntry);
    },
    [clearProfitTimers]
  );

  const scheduleProfitDismiss = useCallback(
    (id: string, delayMs: number) => {
      const current = profitTimersRef.current.get(id) ?? {
        dismissTimer: null,
        removeTimer: null,
        remainingMs: delayMs,
        startedAt: Date.now(),
        hovered: false,
      };
      if (current.dismissTimer !== null) {
        window.clearTimeout(current.dismissTimer);
      }
      current.remainingMs = Math.max(0, delayMs);
      current.startedAt = Date.now();
      current.dismissTimer = window.setTimeout(() => {
        current.dismissTimer = null;
        dismissProfitPopup(id);
      }, current.remainingMs);
      profitTimersRef.current.set(id, current);
    },
    [dismissProfitPopup]
  );

  const handleProfitHoverChange = useCallback(
    (id: string, hovered: boolean) => {
      const current = profitTimersRef.current.get(id);
      if (!current || current.removeTimer !== null || current.hovered === hovered) return;
      current.hovered = hovered;
      if (hovered) {
        if (current.dismissTimer !== null) {
          window.clearTimeout(current.dismissTimer);
          current.dismissTimer = null;
        }
        const elapsed = Date.now() - current.startedAt;
        current.remainingMs = Math.max(1200, current.remainingMs - elapsed);
      } else {
        scheduleProfitDismiss(id, current.remainingMs);
      }
    },
    [scheduleProfitDismiss]
  );

  const positionProfitPopups = useCallback(
    (override?: {
      paneWidth?: number;
      paneHeight?: number;
      latestBarX?: number | null;
      barSpacing?: number;
    }) => {
      const popups = profitPopupsRef.current;
      if (popups.length === 0) return;

      const chart = chartApiRef.current;
      const series = seriesRef.current;
      const geom = geometryRef.current;
      const paneWidth = override?.paneWidth ?? geom.width;
      const paneHeight = override?.paneHeight ?? geom.height;
      const latestBarX =
        override?.latestBarX !== undefined ? override.latestBarX : geom.latestBarX;
      const barSpacing = override?.barSpacing ?? geom.barSpacing;
      if (!chart || !series || paneWidth <= 0 || paneHeight <= 0) return;

      const candles = candlesRef.current;
      const latestBarSec = candles.length > 0 ? candles[candles.length - 1].time : null;
      const safeInterval = intervalSecondsRef.current;
      const timeScale = chart.timeScale();
      const timeToCoord = (t: number) => timeScale.timeToCoordinate(t as UTCTimestamp);

      const usedRects: { left: number; right: number; top: number; bottom: number }[] = [];

      const applyTransform = (
        el: HTMLDivElement | null,
        visible: boolean,
        transform?: string,
        widthPx?: number
      ) => {
        if (!el) return;
        const nextDisplay = visible ? '' : 'none';
        if (el.dataset.lastDisplay !== nextDisplay) {
          el.dataset.lastDisplay = nextDisplay;
          el.style.display = nextDisplay;
        }
        if (!visible) return;
        if (transform && el.dataset.lastTransform !== transform) {
          el.dataset.lastTransform = transform;
          el.style.transform = transform;
        }
        if (typeof widthPx === 'number') {
          const w = `${Math.round(widthPx)}px`;
          if (el.dataset.lastWidth !== w) {
            el.dataset.lastWidth = w;
            el.style.width = w;
          }
        }
      };

      for (let i = 0; i < popups.length; i += 1) {
        const popup = popups[i];
        const refs = profitDomRefsMapRef.current.get(popup.trade.id);
        if (!refs) continue;

        const targetSec = (popup.trade.expiresAt || popup.trade.settledAt) / 1000;
        const anchorX = resolveTimeCoordinateStable({
          targetSec,
          exactBarX: null,
          candles,
          latestBarSec,
          latestBarX,
          barSpacing,
          intervalSeconds: safeInterval,
          timeToCoord,
        });
        const anchorY = series.priceToCoordinate(popup.trade.closePrice);

        const layout = computeProfitPopupLayout({
          anchorX: typeof anchorX === 'number' && Number.isFinite(anchorX) ? anchorX : null,
          anchorY: typeof anchorY === 'number' && Number.isFinite(anchorY) ? anchorY : null,
          paneWidth,
          paneHeight,
          stackIndex: i,
          usedCardRects: usedRects,
        });

        usedRects.push({
          left: layout.cardLeft,
          right: layout.cardLeft + layout.cardWidth,
          top: layout.cardTop,
          bottom: layout.cardTop + layout.cardHeight,
        });

        applyTransform(
          refs.guideLineEl,
          layout.showAnchor,
          `translate3d(${Math.round(layout.anchorX)}px, 0, 0)`
        );
        applyTransform(
          refs.beaconEl,
          layout.showAnchor,
          `translate3d(${Math.round(layout.anchorX)}px, ${Math.round(layout.anchorY)}px, 0)`
        );
        applyTransform(
          refs.connectorEl,
          layout.showConnector,
          `translate3d(${Math.round(layout.connectorLeft)}px, ${Math.round(layout.connectorY)}px, 0)`,
          layout.connectorWidth
        );
        applyTransform(
          refs.cardWrapEl,
          true,
          `translate3d(${Math.round(layout.cardLeft)}px, ${Math.round(layout.cardTop)}px, 0)`,
          layout.cardWidth
        );
      }
    },
    []
  );
  const positionProfitPopupsRef = useRef(positionProfitPopups);
  positionProfitPopupsRef.current = positionProfitPopups;

  const registerProfitDom = useCallback(
    (id: string, refs: ProfitPopupDomRefs | null) => {
      if (refs) {
        profitDomRefsMapRef.current.set(id, refs);
        positionProfitPopupsRef.current();
      } else {
        profitDomRefsMapRef.current.delete(id);
      }
    },
    []
  );

  // Detect freshly settled winning trades for the active symbol
  useEffect(() => {
    if (seenClosedTradeIdsRef.current === null) {
      seenClosedTradeIdsRef.current = new Set(closedTrades.map((t) => t.id));
      return;
    }

    const seen = seenClosedTradeIdsRef.current;
    const nowMs = Date.now() + clockOffsetRef.current;
    const freshWins = selectFreshWinningTrades({
      closedTrades,
      selectedSymbol,
      seenIds: seen,
      nowMs,
    });

    // Mark every observed closed trade as seen so switching symbols never replays old trades
    for (const trade of closedTrades) {
      seen.add(trade.id);
    }

    if (freshWins.length === 0) return;

    const newestWins = freshWins.slice(0, PROFIT_POPUP_MAX_VISIBLE);
    setProfitPopups((prev) => {
      const existingIds = new Set(prev.map((p) => p.trade.id));
      const additions: ProfitPopupEntry[] = newestWins
        .filter((t) => !existingIds.has(t.id))
        .map((trade) => ({ trade, createdAt: Date.now(), exiting: false }));
      if (additions.length === 0) return prev;
      const merged = [...additions, ...prev].slice(0, PROFIT_POPUP_MAX_VISIBLE);
      const keptIds = new Set(merged.map((m) => m.trade.id));
      for (const old of prev) {
        if (!keptIds.has(old.trade.id)) {
          clearProfitTimers(old.trade.id);
        }
      }
      return merged;
    });

    for (const win of newestWins) {
      scheduleProfitDismiss(win.id, PROFIT_POPUP_DURATION_MS);
    }
  }, [closedTrades, selectedSymbol, scheduleProfitDismiss, clearProfitTimers]);

  // Clear visible symbol-anchored popups when switching assets
  useEffect(() => {
    setProfitPopups((prev) => {
      const kept = prev.filter((p) => p.trade.symbol === selectedSymbol);
      if (kept.length === prev.length) return prev;
      const keptIds = new Set(kept.map((p) => p.trade.id));
      for (const old of prev) {
        if (!keptIds.has(old.trade.id)) {
          clearProfitTimers(old.trade.id);
        }
      }
      return kept;
    });
  }, [selectedSymbol, clearProfitTimers]);

  // Immediately reposition whenever active popups or loading state changes
  useEffect(() => {
    if (profitPopups.length > 0 && !effectiveLoading) {
      positionProfitPopupsRef.current();
    }
  }, [profitPopups, effectiveLoading, timeframe]);

  // Clean up any pending auto-dismiss timers on unmount
  useEffect(() => {
    const timersMap = profitTimersRef.current;
    return () => {
      timersMap.forEach((entry) => {
        if (entry.dismissTimer !== null) window.clearTimeout(entry.dismissTimer);
        if (entry.removeTimer !== null) window.clearTimeout(entry.removeTimer);
      });
      timersMap.clear();
    };
  }, []);

  useEffect(() => {
    if (!isRealPair && chartViewMode === 'tradingview') {
      setChartViewMode('interactive');
    }
  }, [isRealPair, chartViewMode]);

  // Imperative 250ms clock & candle countdown text updater (zero React re-renders)
  useEffect(() => {
    const updateClockTexts = () => {
      const rawAdjusted = Date.now() + clockOffsetRef.current;
      const otcCtrl = isOtcSymbol(selectedSymbol)
        ? loadedOtcControlRef.current ?? otcControlsRef.current?.[selectedSymbol]
        : undefined;
      const adjusted =
        otcCtrl && isOtcSymbol(selectedSymbol)
          ? resolveDeterministicOtcEffectiveMs(rawAdjusted, otcCtrl)
          : rawAdjusted;
      if (clockTextRef.current) {
        clockTextRef.current.textContent = formatTimeWithOffset(
          rawAdjusted,
          timezoneOffsetRef.current,
          true
        );
      }
      if (isRealMarketSymbol(selectedSymbol) && provisionalRolloverRef.current) {
        provisionalRolloverRef.current();
      }
      if (candleTimerTextRef.current) {
        const lastBarTime =
          candlesRef.current.length > 0
            ? candlesRef.current[candlesRef.current.length - 1].time
            : null;
        const rem = getCandleRemainingSeconds(lastBarTime, intervalSeconds, adjusted);
        candleTimerTextRef.current.textContent = formatCandleCountdown(rem);
      }
    };
    updateClockTexts();
    const id = window.setInterval(updateClockTexts, 250);
    return () => clearInterval(id);
  }, [intervalSeconds, selectedSymbol, timezoneOffsetMinutes]);

  const syncSeriesFullData = useCallback(
    (series: ActiveChartSeries, style: ChartStyle, rawCandles: Candle[]) => {
      const map = new Map<number, Candle>();
      for (const c of rawCandles) {
        map.set(c.time, c);
      }
      rawCandleMapRef.current = map;

      if (style === 'area') {
        haCandlesRef.current = [];
        (series as ISeriesApi<'Area'>).setData(
          rawCandles.map((c) => ({
            time: c.time as UTCTimestamp,
            value: c.close,
          }))
        );
      } else if (style === 'heiken_ashi') {
        const ha = computeHeikenAshiCandles(rawCandles);
        haCandlesRef.current = ha;
        (series as ISeriesApi<'Candlestick'>).setData(
          ha.map((c) => ({
            time: c.time as UTCTimestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          }))
        );
      } else {
        haCandlesRef.current = [];
        const displayBars = isRealMarketSymbol(selectedSymbolRef.current)
          ? smoothRealMicroGapCandles(rawCandles)
          : rawCandles;
        (series as ISeriesApi<'Candlestick' | 'Bar'>).setData(
          displayBars.map((c) => ({
            time: c.time as UTCTimestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          }))
        );
      }
    },
    []
  );

  // Initialize TradingView Lightweight Chart once
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

    const initialWidth = container.clientWidth || 1024;
    const initialHeight = Math.max(container.clientHeight, 260);
    let lastIsMobile = initialWidth < 768;
    let lastBaseScaleMargins = getResponsivePriceScaleMargins(initialWidth, initialHeight);
    let lastScaleMargins = computeCompressedPriceScaleMargins(
      lastBaseScaleMargins,
      priceScaleCompressRef.current
    );
    const initialZoom = parseSavedChartZoom(
      typeof window !== 'undefined' ? window.localStorage.getItem(CHART_ZOOM_STORAGE_KEY) : null,
      lastIsMobile
    );
    savedZoomRef.current = initialZoom;
    const initialPalette = getChartThemePalette(themeTemplate, gridOpacity);

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: initialPalette.textColor,
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: lastIsMobile ? 10.5 : 11,
        attributionLogo: false,
      },
      localization: {
        timeFormatter: (time: Time) =>
          formatChartAxisTimestamp(time, timezoneOffsetRef.current, true),
      },
      grid: {
        vertLines: { color: initialPalette.gridColor },
        horzLines: { color: initialPalette.gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: initialPalette.crosshairColor,
          labelBackgroundColor: initialPalette.crosshairLabelBg,
        },
        horzLine: {
          color: initialPalette.crosshairColor,
          labelBackgroundColor: initialPalette.crosshairLabelBg,
        },
      },
      handleScroll: DEFAULT_CHART_HANDLE_SCROLL,
      handleScale: DEFAULT_CHART_HANDLE_SCALE,
      rightPriceScale: {
        borderColor: initialPalette.borderColor,
        scaleMargins: lastScaleMargins,
        autoScale: true,
        minimumWidth: lastIsMobile ? 64 : 68,
      },
      timeScale: {
        borderColor: initialPalette.borderColor,
        timeVisible: true,
        secondsVisible: true,
        rightOffset: initialZoom.rightOffset,
        rightOffsetPixels: getDefaultRightOffsetPixels(lastIsMobile),
        barSpacing: initialZoom.barSpacing,
        minBarSpacing: getChartZoomBounds(lastIsMobile).minBarSpacing,
        maxBarSpacing: getChartZoomBounds(lastIsMobile).maxBarSpacing,
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) => {
          const sec = typeof time === 'number' ? time : Number(time);
          if (!Number.isFinite(sec)) return '';
          if (tickMarkType === TickMarkType.TimeWithSeconds) {
            return formatTimeWithOffset(sec * 1000, timezoneOffsetRef.current, true);
          }
          if (tickMarkType === TickMarkType.Time) {
            return formatTimeWithOffset(sec * 1000, timezoneOffsetRef.current, false);
          }
          const shifted = new Date(sec * 1000 + timezoneOffsetRef.current * 60_000);
          return `${shifted.getUTCDate()}`;
        },
      },
      width: container.clientWidth,
      height: Math.max(container.clientHeight, 260),
    });

    chartApiRef.current = chart;

    const persistZoomState = (barSpacing: number, rightOffset: number) => {
      const mobileNow = lastIsMobile;
      const clampedSpacing = clampBarSpacing(barSpacing, mobileNow);
      const clampedOffset = clampRightOffset(rightOffset, mobileNow);
      savedZoomRef.current = {
        barSpacing: clampedSpacing,
        rightOffset: clampedOffset,
        hasSaved: true,
      };
      if (zoomPersistTimerRef.current !== null) {
        window.clearTimeout(zoomPersistTimerRef.current);
      }
      zoomPersistTimerRef.current = window.setTimeout(() => {
        zoomPersistTimerRef.current = null;
        try {
          window.localStorage.setItem(
            CHART_ZOOM_STORAGE_KEY,
            JSON.stringify({ barSpacing: clampedSpacing, rightOffset: clampedOffset })
          );
        } catch {
          // Ignore storage quota errors
        }
      }, 250);
    };

    const triggerPrimitiveSync = () => {
      entriesPrimitiveRef.current?.requestUpdate();
      drawingsPrimitiveRef.current?.requestUpdate();
    };

    const handleRangeChange = (logicalRange: { from: number; to: number } | null) => {
      if (suppressRangeEventsRef.current) {
        return;
      }
      const candleLen = candlesRef.current.length;
      if (candleLen === 0 || effectiveLoadingRef.current) {
        return;
      }
      const atLiveEdge = shouldAutoScrollToLiveCandle(logicalRange?.to, candleLen);
      autoScrollRef.current = autoScrollEnabledRef.current && atLiveEdge;
      setIsScrolledBack((prev) => (prev === !atLiveEdge ? prev : !atLiveEdge));

      // Keep vertical auto-scale permanently locked so candles stay centered like Quotex
      const rightScale = chart.priceScale('right');
      if (!rightScale.options().autoScale) {
        rightScale.applyOptions({ autoScale: true });
        rightScale.setAutoScale(true);
      }

      // Capture wheel/pinch zoom changes so reload preserves the user's exact zoom
      const tsOpts = chart.timeScale().options();
      const nextSpacing = clampBarSpacing(tsOpts.barSpacing, lastIsMobile);
      const nextOffset = clampRightOffset(
        atLiveEdge && logicalRange && candleLen > 0
          ? logicalRange.to - (candleLen - 1)
          : tsOpts.rightOffset,
        lastIsMobile
      );
      if (
        Math.abs(nextSpacing - savedZoomRef.current.barSpacing) >= 0.05 ||
        Math.abs(nextOffset - savedZoomRef.current.rightOffset) >= 0.2
      ) {
        persistZoomState(nextSpacing, nextOffset);
      }
      // Quotex-style infinite scroll-back: silently load older candles when panning left near the edge.
      if (
        logicalRange &&
        Number.isFinite(logicalRange.from) &&
        logicalRange.from < 25 &&
        hasMoreHistoryRef.current &&
        !loadingOlderHistoryRef.current
      ) {
        loadOlderCandlesRef.current?.();
      }
      // Note: lightweight-charts already invalidates & redraws attached series primitives
      // natively on pan/zoom; avoid calling triggerPrimitiveSync() here to prevent double redraws.
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRangeChange);

    const handleCrosshairMove = (param: MouseEventParams<Time>) => {
      if (!param || !param.time) {
        if (lastHoveredKeyRef.current !== null) {
          lastHoveredKeyRef.current = null;
          setHoveredBar(null);
        }
        return;
      }
      const timeSec = Number(param.time);
      const rawMatch = rawCandleMapRef.current.get(timeSec);
      if (rawMatch) {
        const key = `${rawMatch.time}:${rawMatch.close}`;
        if (lastHoveredKeyRef.current !== key) {
          lastHoveredKeyRef.current = key;
          setHoveredBar(rawMatch);
        }
        return;
      }
      const activeSeries = seriesRef.current;
      if (!activeSeries) {
        if (lastHoveredKeyRef.current !== null) {
          lastHoveredKeyRef.current = null;
          setHoveredBar(null);
        }
        return;
      }
      const data = param.seriesData.get(activeSeries) as
        | { time: UTCTimestamp; open?: number; high?: number; low?: number; close?: number; value?: number }
        | undefined;
      if (data && typeof data.open === 'number') {
        const nextBar: Candle = {
          time: Number(data.time),
          open: data.open,
          high: data.high ?? data.open,
          low: data.low ?? data.open,
          close: data.close ?? data.open,
        };
        const key = `${nextBar.time}:${nextBar.close}`;
        if (lastHoveredKeyRef.current !== key) {
          lastHoveredKeyRef.current = key;
          setHoveredBar(nextBar);
        }
      } else if (lastHoveredKeyRef.current !== null) {
        lastHoveredKeyRef.current = null;
        setHoveredBar(null);
      }
    };
    chart.subscribeCrosshairMove(handleCrosshairMove);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          const isMobile = width < 768;
          lastBaseScaleMargins = getResponsivePriceScaleMargins(width, height);
          const nextMargins = computeCompressedPriceScaleMargins(
            lastBaseScaleMargins,
            priceScaleCompressRef.current
          );
          priceScaleCompressRef.current = Math.max(0, nextMargins.top - lastBaseScaleMargins.top);
          const marginsChanged =
            Math.abs(nextMargins.top - lastScaleMargins.top) > 0.001 ||
            Math.abs(nextMargins.bottom - lastScaleMargins.bottom) > 0.001;
          if (isMobile !== lastIsMobile) {
            lastIsMobile = isMobile;
            lastScaleMargins = nextMargins;
            const nextDefaults = getDefaultChartZoom(isMobile);
            chart.applyOptions({
              width,
              height,
              layout: { fontSize: isMobile ? 10.5 : 11 },
              handleScroll: DEFAULT_CHART_HANDLE_SCROLL,
              handleScale: DEFAULT_CHART_HANDLE_SCALE,
              rightPriceScale: {
                minimumWidth: isMobile ? 64 : 68,
                scaleMargins: nextMargins,
                autoScale: true,
              },
              ...(savedZoomRef.current.hasSaved
                ? {
                    timeScale: {
                      minBarSpacing: getChartZoomBounds(isMobile).minBarSpacing,
                      maxBarSpacing: getChartZoomBounds(isMobile).maxBarSpacing,
                    },
                  }
                : {
                    timeScale: {
                      rightOffset: nextDefaults.rightOffset,
                      rightOffsetPixels: getDefaultRightOffsetPixels(isMobile),
                      barSpacing: nextDefaults.barSpacing,
                      minBarSpacing: getChartZoomBounds(isMobile).minBarSpacing,
                      maxBarSpacing: getChartZoomBounds(isMobile).maxBarSpacing,
                    },
                  }),
            });
            chart.priceScale('right').setAutoScale(true);
          } else if (marginsChanged) {
            lastScaleMargins = nextMargins;
            chart.applyOptions({
              width,
              height,
              rightPriceScale: {
                scaleMargins: nextMargins,
                autoScale: true,
              },
            });
            chart.priceScale('right').setAutoScale(true);
          } else {
            chart.applyOptions({ width, height });
            if (!chart.priceScale('right').options().autoScale) {
              chart.priceScale('right').setAutoScale(true);
            }
          }
          triggerPrimitiveSync();
        }
      }
    });
    resizeObserver.observe(container);

    // One-way vertical price-axis drag: dragging round numbers DOWN shrinks candles
    // symmetrically around center to reveal more price levels, while dragging UP
    // expands back ONLY up to the default responsive size (never larger).
    let axisDragState: { pointerId: number; startY: number; startPad: number } | null = null;
    let axisCursorApplied = false;

    const isPointOnRightPriceAxis = (clientX: number, clientY: number): boolean => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const reportedWidth = chart.priceScale('right').width();
      const axisWidth = Math.max(56, Number.isFinite(reportedWidth) && reportedWidth > 0 ? reportedWidth : lastIsMobile ? 64 : 68);
      return (
        clientX >= rect.right - axisWidth &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom - 26
      );
    };

    const setAxisCursor = (active: boolean) => {
      if (active) {
        container.style.cursor = 'ns-resize';
        axisCursorApplied = true;
      } else if (axisCursorApplied) {
        container.style.cursor = '';
        axisCursorApplied = false;
      }
    };

    const applyCompressedMargins = (pad: number) => {
      const nextMargins = computeCompressedPriceScaleMargins(lastBaseScaleMargins, pad);
      priceScaleCompressRef.current = Math.max(0, nextMargins.top - lastBaseScaleMargins.top);
      lastScaleMargins = nextMargins;
      const rightScale = chart.priceScale('right');
      rightScale.applyOptions({
        scaleMargins: nextMargins,
        autoScale: true,
      });
      rightScale.setAutoScale(true);
      triggerPrimitiveSync();
    };

    const handleAxisPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!isPointOnRightPriceAxis(e.clientX, e.clientY)) return;
      axisDragState = {
        pointerId: e.pointerId,
        startY: e.clientY,
        startPad: priceScaleCompressRef.current,
      };
      setAxisCursor(true);
      try {
        container.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported capture
      }
      e.preventDefault();
      e.stopPropagation();
    };

    const handleAxisPointerMove = (e: PointerEvent) => {
      if (axisDragState && e.pointerId === axisDragState.pointerId) {
        const nextPad = updatePriceScaleCompressionFromDrag({
          startPad: axisDragState.startPad,
          deltaY: e.clientY - axisDragState.startY,
          containerHeight: container.clientHeight || initialHeight,
          baseMargins: lastBaseScaleMargins,
        });
        applyCompressedMargins(nextPad);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.pointerType === 'mouse') {
        const overAxis = isPointOnRightPriceAxis(e.clientX, e.clientY);
        if (overAxis) {
          setAxisCursor(true);
        } else if (axisCursorApplied) {
          setAxisCursor(false);
        }
      }
    };

    const finishAxisDrag = (e: PointerEvent) => {
      if (!axisDragState || e.pointerId !== axisDragState.pointerId) return;
      try {
        if (container.hasPointerCapture(e.pointerId)) {
          container.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
      axisDragState = null;
      if (e.pointerType !== 'mouse' || !isPointOnRightPriceAxis(e.clientX, e.clientY)) {
        setAxisCursor(false);
      }
    };

    const handleAxisDoubleClick = (e: MouseEvent) => {
      if (!isPointOnRightPriceAxis(e.clientX, e.clientY)) return;
      applyCompressedMargins(0);
      e.preventDefault();
      e.stopPropagation();
    };

    const handleAxisPointerLeave = () => {
      if (!axisDragState) {
        setAxisCursor(false);
      }
    };

    container.addEventListener('pointerdown', handleAxisPointerDown, true);
    container.addEventListener('pointermove', handleAxisPointerMove, true);
    container.addEventListener('pointerup', finishAxisDrag, true);
    container.addEventListener('pointercancel', finishAxisDrag, true);
    container.addEventListener('pointerleave', handleAxisPointerLeave);
    container.addEventListener('dblclick', handleAxisDoubleClick, true);

    return () => {
      if (zoomPersistTimerRef.current !== null) {
        window.clearTimeout(zoomPersistTimerRef.current);
        zoomPersistTimerRef.current = null;
      }
      container.removeEventListener('pointerdown', handleAxisPointerDown, true);
      container.removeEventListener('pointermove', handleAxisPointerMove, true);
      container.removeEventListener('pointerup', finishAxisDrag, true);
      container.removeEventListener('pointercancel', finishAxisDrag, true);
      container.removeEventListener('pointerleave', handleAxisPointerLeave);
      container.removeEventListener('dblclick', handleAxisDoubleClick, true);
      setAxisCursor(false);
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRangeChange);
      resizeObserver.disconnect();
      srLinesRef.current = [];
      entriesPrimitiveRef.current = null;
      drawingsPrimitiveRef.current = null;
      chart.remove();
      chartApiRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  // Create or swap primary chart series whenever chartStyle changes
  useEffect(() => {
    const chart = chartApiRef.current;
    if (!chart) return;

    const prevSeries = seriesRef.current;
    if (prevSeries) {
      if (entriesPrimitiveRef.current) {
        try {
          prevSeries.detachPrimitive(entriesPrimitiveRef.current);
        } catch {
          // Ignore detached primitive
        }
      }
      if (drawingsPrimitiveRef.current) {
        try {
          prevSeries.detachPrimitive(drawingsPrimitiveRef.current);
        } catch {
          // Ignore detached primitive
        }
      }
      for (const line of srLinesRef.current) {
        try {
          prevSeries.removePriceLine(line);
        } catch {
          // Ignore detached line
        }
      }
      srLinesRef.current = [];
      chart.removeSeries(prevSeries);
      seriesRef.current = null;
    }

    const asset = ASSET_MAP[selectedSymbol];
    const decimals = asset.decimals;
    const priceFormat = {
      type: 'price' as const,
      precision: decimals,
      minMove: Number(Math.pow(10, -decimals).toFixed(decimals)),
    };
    const palette = getChartThemePalette(themeTemplate, gridOpacity);
    const upColor = upCandleColorRef.current || '#00a84c';
    const downColor = downCandleColorRef.current || '#ff6247';

    let nextSeries: ActiveChartSeries;
    if (chartStyle === 'area') {
      nextSeries = chart.addSeries(AreaSeries, {
        lineColor: palette.areaLineColor,
        topColor: palette.areaTopColor,
        bottomColor: palette.areaBottomColor,
        lineWidth: 2,
        priceLineVisible: true,
        lastValueVisible: true,
        priceLineColor: 'rgba(226, 232, 240, 0.5)',
        priceLineStyle: LineStyle.Dashed,
        priceFormat,
      });
    } else if (chartStyle === 'bars') {
      nextSeries = chart.addSeries(BarSeries, {
        upColor,
        downColor,
        openVisible: true,
        thinBars: false,
        priceLineVisible: true,
        lastValueVisible: true,
        priceLineColor: 'rgba(226, 232, 240, 0.5)',
        priceLineStyle: LineStyle.Dashed,
        priceFormat,
      });
    } else {
      nextSeries = chart.addSeries(CandlestickSeries, {
        upColor,
        downColor,
        borderUpColor: upColor,
        borderDownColor: downColor,
        borderVisible: true,
        wickUpColor: upColor,
        wickDownColor: downColor,
        priceLineVisible: true,
        lastValueVisible: true,
        priceLineColor: 'rgba(226, 232, 240, 0.5)',
        priceLineStyle: LineStyle.Dashed,
        priceFormat,
      });
    }

    seriesRef.current = nextSeries;
    seriesKindRef.current = chartStyle;

    if (!entriesPrimitiveRef.current) {
      entriesPrimitiveRef.current = new TradeEntriesPrimitive({
        trades: activeTradesForSymbolRef.current,
        candles: candlesRef.current,
        intervalSeconds: intervalSecondsRef.current,
        isLoading: isLoadingRef.current,
        isLightTheme: isLightThemeRef.current,
        onFrameSync: (snapshot) => syncHtmlHudFnRef.current(snapshot),
      });
    }
    nextSeries.attachPrimitive(entriesPrimitiveRef.current);

    if (!drawingsPrimitiveRef.current) {
      drawingsPrimitiveRef.current = new ChartDrawingsPrimitive({
        drawings: drawingsRef.current,
        selectedDrawingId: selectedDrawingIdRef.current,
        hoveredTarget: hoverDrawingTargetRef.current,
        activePreview: null,
        candles: candlesRef.current,
        intervalSeconds: intervalSecondsRef.current,
        symbol: selectedSymbolRef.current,
        isLoading: isLoadingRef.current,
        isLightTheme: isLightThemeRef.current,
      });
    }
    nextSeries.attachPrimitive(drawingsPrimitiveRef.current);

    if (candlesRef.current.length > 0) {
      entriesPrimitiveRef.current.updateProps({ candles: candlesRef.current }, false);
      drawingsPrimitiveRef.current.updateProps(
        {
          candles: candlesRef.current,
          symbol: selectedSymbolRef.current,
          intervalSeconds: intervalSecondsRef.current,
        },
        false
      );
      syncSeriesFullData(nextSeries, chartStyle, candlesRef.current);
    }

    setSeriesVersion((v) => v + 1);
    entriesPrimitiveRef.current.requestUpdate();
    drawingsPrimitiveRef.current.requestUpdate();
  }, [chartStyle]);

  useEffect(() => {
    chartApiRef.current?.applyOptions({
      crosshair: {
        mode: crosshairMagnet ? CrosshairMode.Normal : CrosshairMode.Hidden,
      },
    });
  }, [crosshairMagnet]);

  useEffect(() => {
    const wasEnabled = prevAutoScrollingRef.current;
    prevAutoScrollingRef.current = autoScrolling;
    autoScrollEnabledRef.current = autoScrolling;
    if (autoScrolling && !wasEnabled && !isScrolledBack && candlesRef.current.length > 0) {
      autoScrollRef.current = true;
      chartApiRef.current
        ?.timeScale()
        .scrollToPosition(savedZoomRef.current.rightOffset, false);
    } else if (!autoScrolling) {
      autoScrollRef.current = false;
    } else if (autoScrolling && !isScrolledBack) {
      autoScrollRef.current = true;
    }
  }, [autoScrolling, isScrolledBack]);

  useEffect(() => {
    const chart = chartApiRef.current;
    if (!chart) return;
    chart.applyOptions({
      localization: {
        timeFormatter: (time: Time) =>
          formatChartAxisTimestamp(time, timezoneOffsetMinutes, true),
      },
      timeScale: {
        secondsVisible: isSubMinuteTimeframe(timeframe),
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) => {
          const sec = typeof time === 'number' ? time : Number(time);
          if (!Number.isFinite(sec)) return '';
          if (tickMarkType === TickMarkType.TimeWithSeconds) {
            return formatTimeWithOffset(sec * 1000, timezoneOffsetMinutes, true);
          }
          if (tickMarkType === TickMarkType.Time) {
            return formatTimeWithOffset(sec * 1000, timezoneOffsetMinutes, false);
          }
          const shifted = new Date(sec * 1000 + timezoneOffsetMinutes * 60_000);
          if (tickMarkType === TickMarkType.Year) {
            return `${shifted.getUTCFullYear()}`;
          }
          if (tickMarkType === TickMarkType.Month) {
            const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            return months[shifted.getUTCMonth()] ?? `${shifted.getUTCDate()}`;
          }
          if (intervalSeconds >= 86400) {
            const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            return `${months[shifted.getUTCMonth()]} ${shifted.getUTCDate()}`;
          }
          return `${shifted.getUTCDate()}`;
        },
      },
    });
  }, [timezoneOffsetMinutes, timeframe, intervalSeconds]);

  const handleResetView = useCallback(() => {
    const chart = chartApiRef.current;
    const loaded = candlesRef.current;
    if (!chart || loaded.length === 0) return;
    autoScrollRef.current = autoScrollEnabledRef.current;
    setIsScrolledBack(false);
    const isMobile = (chartContainerRef.current?.clientWidth ?? 1024) < 768;
    const defaults = getDefaultChartZoom(isMobile);
    savedZoomRef.current = { ...defaults, hasSaved: false };
    try {
      window.localStorage.removeItem(CHART_ZOOM_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    suppressRangeEventsRef.current = true;
    try {
      priceScaleCompressRef.current = 0;
      const resetWidth = chartContainerRef.current?.clientWidth ?? 1024;
      const resetHeight = chartContainerRef.current?.clientHeight ?? 560;
      const resetMargins = getResponsivePriceScaleMargins(resetWidth, resetHeight);
      chart.priceScale('right').applyOptions({
        autoScale: true,
        scaleMargins: resetMargins,
      });
      chart.priceScale('right').setAutoScale(true);
      chart.applyOptions({
        handleScroll: DEFAULT_CHART_HANDLE_SCROLL,
        handleScale: DEFAULT_CHART_HANDLE_SCALE,
        timeScale: {
          barSpacing: defaults.barSpacing,
          rightOffset: defaults.rightOffset,
          rightOffsetPixels: getDefaultRightOffsetPixels(isMobile),
          minBarSpacing: getChartZoomBounds(isMobile).minBarSpacing,
          maxBarSpacing: getChartZoomBounds(isMobile).maxBarSpacing,
        },
      });
      chartGesturesLockedRef.current = false;
      chart.timeScale().scrollToPosition(defaults.rightOffset, false);
    } catch {
      // Ignore transient detached chart state
    } finally {
      const token = ++rangeSuppressTokenRef.current;
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          if (rangeSuppressTokenRef.current === token) {
            suppressRangeEventsRef.current = false;
          }
        });
      } else {
        suppressRangeEventsRef.current = false;
      }
    }
    entriesPrimitiveRef.current?.requestUpdate();
    drawingsPrimitiveRef.current?.requestUpdate();
  }, []);

  const handleZoomStep = useCallback((direction: 'in' | 'out') => {
    const chart = chartApiRef.current;
    if (!chart) return;
    const isMobile = (chartContainerRef.current?.clientWidth ?? 1024) < 768;
    const currentSpacing =
      chart.timeScale().options().barSpacing ?? savedZoomRef.current.barSpacing;
    const nextSpacing = computeZoomStepSpacing(currentSpacing, direction, isMobile);
    suppressRangeEventsRef.current = true;
    try {
      chart.priceScale('right').applyOptions({ autoScale: true });
      chart.priceScale('right').setAutoScale(true);
      chart.applyOptions({
        timeScale: {
          barSpacing: nextSpacing,
        },
      });
    } finally {
      suppressRangeEventsRef.current = false;
    }
    const rawScrollPos = chart.timeScale().scrollPosition();
    const nextOffset =
      Number.isFinite(rawScrollPos) && rawScrollPos >= 0
        ? clampRightOffset(rawScrollPos, isMobile)
        : clampRightOffset(
            chart.timeScale().options().rightOffset ?? savedZoomRef.current.rightOffset,
            isMobile
          );
    savedZoomRef.current = {
      barSpacing: nextSpacing,
      rightOffset: nextOffset,
      hasSaved: true,
    };
    try {
      window.localStorage.setItem(
        CHART_ZOOM_STORAGE_KEY,
        JSON.stringify({ barSpacing: nextSpacing, rightOffset: nextOffset })
      );
    } catch {
      // Ignore storage errors
    }
    entriesPrimitiveRef.current?.requestUpdate();
    drawingsPrimitiveRef.current?.requestUpdate();
  }, []);

  // Sync theme palette, grid opacity, and candle colors across all 4 chart styles
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartApiRef.current;
    if (!series || !chart) return;

    const palette = getChartThemePalette(themeTemplate, gridOpacity);
    const upColor = upCandleColor || '#00a84c';
    const downColor = downCandleColor || '#ff6247';

    chart.applyOptions({
      layout: {
        textColor: palette.textColor,
      },
      grid: {
        vertLines: { color: palette.gridColor },
        horzLines: { color: palette.gridColor },
      },
      crosshair: {
        vertLine: {
          color: palette.crosshairColor,
          labelBackgroundColor: palette.crosshairLabelBg,
        },
        horzLine: {
          color: palette.crosshairColor,
          labelBackgroundColor: palette.crosshairLabelBg,
        },
      },
      rightPriceScale: {
        borderColor: palette.borderColor,
      },
      timeScale: {
        borderColor: palette.borderColor,
      },
    });

    if (seriesKindRef.current === 'area') {
      (series as ISeriesApi<'Area'>).applyOptions({
        lineColor: palette.areaLineColor,
        topColor: palette.areaTopColor,
        bottomColor: palette.areaBottomColor,
        priceLineColor: palette.guideLineColor,
      });
    } else if (seriesKindRef.current === 'bars') {
      (series as ISeriesApi<'Bar'>).applyOptions({
        upColor,
        downColor,
        priceLineColor: palette.guideLineColor,
      });
    } else {
      (series as ISeriesApi<'Candlestick'>).applyOptions({
        upColor,
        downColor,
        borderUpColor: upColor,
        borderDownColor: downColor,
        wickUpColor: upColor,
        wickDownColor: downColor,
        priceLineColor: palette.guideLineColor,
      });
    }
  }, [isRealPair, themeTemplate, gridOpacity, seriesVersion, upCandleColor, downCandleColor]);

  // Load historical candles (Real FX or OTC) and connect real-time SSE stream
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartApiRef.current;
    if (!series || !chart) return;

    let cancelled = false;
    let eventSource: EventSource | null = null;
    let fallbackTimerId: number | null = null;
    let externalPollTimerId: number | null = null;
    let loadAbort: AbortController | null = null;
    let resyncAbort: AbortController | null = null;
    let revealFrameId: number | null = null;
    let usedClientFallback = false;
    let streamSupportedFromServer = true;
    const expectedKey = `${selectedSymbol}:${timeframe}`;

    // Reset per-symbol state & clear previous pair's visual geometry BEFORE applying new decimals
    // so switching pairs (e.g. EUR/USD 1.08 -> USD/JPY 159.42) never flashes distorted candles or stale lines.
    loadedSymbolTfKeyRef.current = '';
    setLoadedSymbolTfKey('');
    loadedControlSigRef.current = null;
    loadedRealProviderKeyRef.current = '';
    loadedOtcControlRef.current = null;
    lastAttemptedControlResyncSigRef.current = null;
    resyncInFlightRef.current = false;
    lastResyncAtRef.current = 0;
    candlesRef.current = [];
    haCandlesRef.current = [];
    rawCandleMapRef.current.clear();
    for (const boxEl of [
      swingHighBoxRef.current,
      swingLowBoxRef.current,
      candleTimerBoxRef.current,
      beginLabelRef.current,
      endLabelRef.current,
    ]) {
      if (boxEl) {
        boxEl.dataset.lastDisplay = 'none';
        boxEl.style.display = 'none';
      }
    }
    for (const existing of srLinesRef.current) {
      try {
        series.removePriceLine(existing);
      } catch {
        // Ignore detached line
      }
    }
    srLinesRef.current = [];
    entriesPrimitiveRef.current?.updateProps({ trades: [], candles: [], isLoading: true }, true);
    drawingsPrimitiveRef.current?.updateProps({ candles: [], isLoading: true, activePreview: null }, true);

    const asset = ASSET_MAP[selectedSymbol];
    const decimals = asset.decimals;
    suppressRangeEventsRef.current = true;
    try {
      syncSeriesFullData(series, seriesKindRef.current, []);
      series.applyOptions({
        priceFormat: {
          type: 'price',
          precision: decimals,
          minMove: Number(Math.pow(10, -decimals).toFixed(decimals)),
        },
      });
      chart.priceScale('right').applyOptions({ autoScale: true });
      chart.priceScale('right').setAutoScale(true);
      chart.timeScale().scrollToPosition(savedZoomRef.current.rightOffset, false);
      chart.applyOptions({
        timeScale: {
          secondsVisible: isSubMinuteTimeframe(timeframe),
        },
      });
    } catch {
      // Ignore transient detached chart state
    } finally {
      suppressRangeEventsRef.current = false;
    }
    setCandleCount(0);
    setLatestBar(null);
    setHoveredBar(null);

    const scheduleAtomicResync = () => {
      const now = Date.now();
      if (
        cancelled ||
        resyncInFlightRef.current ||
        loadedSymbolTfKeyRef.current !== expectedKey ||
        now - lastResyncAtRef.current < 2500
      ) {
        return;
      }
      lastResyncAtRef.current = now;
      resyncInFlightRef.current = true;
      const controller = new AbortController();
      resyncAbort?.abort();
      resyncAbort = controller;
      void fetchWithTimeout(
        resolveApiUrl(`/api/market/klines?symbol=${selectedSymbol}&interval=${timeframe}`),
        { signal: controller.signal },
        8000
      )
        .then((res) =>
          parseApiResponse<{
            candles?: Candle[];
            control?: OtcMarketControl;
            controlSig?: string;
            serverTime?: number;
          }>(res, 'Failed to resync candles')
        )
        .then((parsed) => {
          if (cancelled || !seriesRef.current || activeSymbolTfKeyRef.current !== expectedKey) return;
          if (typeof parsed.data?.serverTime === 'number' && Number.isFinite(parsed.data.serverTime)) {
            clockOffsetRef.current = parsed.data.serverTime - Date.now();
          }
          if (
            parsed.ok &&
            parsed.data &&
            Array.isArray(parsed.data.candles) &&
            parsed.data.candles.length > 0
          ) {
            usedClientFallback = false;
            if (isOtcSymbol(selectedSymbol)) {
              const serverCtrl = isValidOtcControl(parsed.data.control)
                ? parsed.data.control
                : null;
              if (serverCtrl) {
                loadedOtcControlRef.current = serverCtrl;
              }
              if (typeof parsed.data.controlSig === 'string') {
                loadedControlSigRef.current = parsed.data.controlSig;
              } else if (serverCtrl) {
                loadedControlSigRef.current = buildOtcControlSignature(serverCtrl);
              }
              if (
                lastAttemptedControlResyncSigRef.current &&
                lastAttemptedControlResyncSigRef.current === loadedControlSigRef.current
              ) {
                lastAttemptedControlResyncSigRef.current = null;
              }
            } else {
              loadedOtcControlRef.current = null;
              loadedControlSigRef.current = null;
            }
            applyLoadedCandles(parsed.data.candles, { preserveView: true });
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (resyncAbort === controller) {
            resyncAbort = null;
          }
          resyncInFlightRef.current = false;
        });
    };
    reloadCandlesRef.current = scheduleAtomicResync;

    let olderAbort: AbortController | null = null;
    const loadOlderCandles = () => {
      if (
        cancelled ||
        loadingOlderHistoryRef.current ||
        !hasMoreHistoryRef.current ||
        activeSymbolTfKeyRef.current !== expectedKey ||
        loadedSymbolTfKeyRef.current !== expectedKey
      ) {
        return;
      }
      const current = candlesRef.current;
      if (current.length === 0) return;
      const oldestTime = current[0].time;
      if (!Number.isFinite(oldestTime) || oldestTime <= 0) return;

      loadingOlderHistoryRef.current = true;
      const controller = new AbortController();
      olderAbort = controller;
      void fetchWithTimeout(
        resolveApiUrl(
          `/api/market/klines?symbol=${selectedSymbol}&interval=${timeframe}&before=${Math.floor(oldestTime)}&limit=360`
        ),
        { signal: controller.signal },
        8000
      )
        .then((res) =>
          parseApiResponse<{
            candles?: Candle[];
            hasMore?: boolean;
          }>(res, 'Failed to load older candles')
        )
        .then((parsed) => {
          if (cancelled || !seriesRef.current || activeSymbolTfKeyRef.current !== expectedKey) return;
          if (!parsed.ok || !parsed.data || !Array.isArray(parsed.data.candles)) {
            return;
          }
          const incomingOlder = parsed.data.candles.filter((b) => b && b.time < oldestTime);
          hasMoreHistoryRef.current = Boolean(parsed.data.hasMore) && incomingOlder.length > 0;
          if (incomingOlder.length === 0) return;

          const existing = candlesRef.current;
          const merged = mergeCandleSeries(incomingOlder, existing, MAX_CLIENT_HISTORY_BARS);
          const prependedCount = merged.length - existing.length;
          if (prependedCount <= 0) return;

          const chartNow = chartApiRef.current;
          const prevRange = chartNow ? chartNow.timeScale().getVisibleLogicalRange() : null;
          candlesRef.current = merged;
          entriesPrimitiveRef.current?.updateProps(
            { trades: activeTradesForSymbolRef.current, candles: merged, isLoading: false },
            false
          );
          drawingsPrimitiveRef.current?.updateProps(
            {
              drawings: drawingsRef.current,
              candles: merged,
              symbol: selectedSymbol,
              intervalSeconds: intervalSecondsRef.current,
              isLoading: false,
            },
            false
          );
          suppressRangeEventsRef.current = true;
          try {
            syncSeriesFullData(seriesRef.current, seriesKindRef.current, merged);
            if (
              prevRange &&
              Number.isFinite(prevRange.from) &&
              Number.isFinite(prevRange.to) &&
              chartNow
            ) {
              chartNow.timeScale().setVisibleLogicalRange({
                from: prevRange.from + prependedCount,
                to: prevRange.to + prependedCount,
              });
            }
          } catch {
            // Ignore transient detached chart state
          } finally {
            const token = ++rangeSuppressTokenRef.current;
            if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
              window.requestAnimationFrame(() => {
                if (rangeSuppressTokenRef.current === token) {
                  suppressRangeEventsRef.current = false;
                }
              });
            } else {
              suppressRangeEventsRef.current = false;
            }
          }
          setCandleCount(merged.length);
          const cacheKey = isOtcSymbol(selectedSymbol) && loadedControlSigRef.current
            ? `${timeframe}:${loadedControlSigRef.current.slice(0, 16)}`
            : isRealMarketSymbol(selectedSymbol) && loadedRealProviderKeyRef.current
              ? `${timeframe}:${loadedRealProviderKeyRef.current}`
              : timeframe;
          void writeCachedCandles(selectedSymbol, cacheKey, merged);
          entriesPrimitiveRef.current?.requestUpdate();
          drawingsPrimitiveRef.current?.requestUpdate();
        })
        .catch(() => undefined)
        .finally(() => {
          if (olderAbort === controller) {
            olderAbort = null;
          }
          loadingOlderHistoryRef.current = false;
        });
    };
    loadOlderCandlesRef.current = loadOlderCandles;

    const pushLiveBarToSeries = (
      bar: Candle,
      incomingControlSig?: string,
      incomingPrevBar?: Candle
    ) => {
      if (
        cancelled ||
        !seriesRef.current ||
        activeSymbolTfKeyRef.current !== expectedKey ||
        loadedSymbolTfKeyRef.current !== expectedKey
      ) {
        return;
      }
      if (
        !Number.isFinite(bar.time) ||
        !Number.isFinite(bar.open) ||
        !Number.isFinite(bar.high) ||
        !Number.isFinite(bar.low) ||
        !Number.isFinite(bar.close) ||
        bar.close <= 0 ||
        bar.high < bar.low
      ) {
        return;
      }
      const prevCandles = candlesRef.current;
      const prevLast = prevCandles.length > 0 ? prevCandles[prevCandles.length - 1] : null;
      const prevLastTime = prevLast ? prevLast.time : 0;
      if (bar.time < prevLastTime) {
        return;
      }
      const stepSeconds = intervalSecondsRef.current;
      const isOtc = isOtcSymbol(selectedSymbol);
      if (prevLast && bar.time > prevLast.time + stepSeconds) {
        const bridgesViaPrev = Boolean(
          incomingPrevBar &&
            Number.isFinite(incomingPrevBar.time) &&
            incomingPrevBar.time > prevLast.time &&
            incomingPrevBar.time <= prevLast.time + stepSeconds * 2
        );
        const allowRealGap = !isOtc && (bridgesViaPrev || bar.time <= prevLast.time + stepSeconds * 3);
        if (!allowRealGap) {
          // Tab was backgrounded or frames were dropped; atomically resync history instead of drawing a gap bar.
          scheduleAtomicResync();
          return;
        }
      }
      if (isOtc) {
        // Never stitch candles across two different OTC control states (e.g. RANGING vs AUTO_MIXED).
        if (
          incomingControlSig &&
          loadedControlSigRef.current &&
          incomingControlSig !== loadedControlSigRef.current
        ) {
          scheduleAtomicResync();
          return;
        }
        const activeCtrl =
          loadedOtcControlRef.current ??
          otcControlsRef.current?.[selectedSymbol] ??
          DEFAULT_OTC_CONTROLS[selectedSymbol];
        const isManualForce =
          activeCtrl?.controlMode === 'FORCE_UP' || activeCtrl?.controlMode === 'FORCE_DOWN';
        if (prevLast && !isManualForce) {
          const maxSafeJump = getMaxSafeOtcBarJump(selectedSymbol, timeframe, prevLast.close);
          if (Math.abs(bar.close - prevLast.close) > maxSafeJump) {
            // Hard safety net: never render a giant vertical spike candle unless FORCE_UP/FORCE_DOWN is active.
            scheduleAtomicResync();
            return;
          }
          const wickBase = Math.max(prevLast.close, bar.close);
          const wickLowBase = Math.min(prevLast.close, bar.close);
          const clampedBar: Candle = {
            ...bar,
            high: Math.min(bar.high, wickBase + maxSafeJump * 0.45),
            low: Math.max(0, Math.max(bar.low, wickLowBase - maxSafeJump * 0.45)),
          };
          bar = clampedBar;
        }
      } else if (prevLast && prevLast.close > 0) {
        // Reject clearly corrupt outlier spikes (>2.5% instant jump on major Forex) instead of stretching the chart.
        if (
          Math.abs(bar.close - prevLast.close) / prevLast.close > 0.025 ||
          Math.abs(bar.open - prevLast.close) / prevLast.close > 0.025
        ) {
          scheduleAtomicResync();
          return;
        }
      }

      let nextCandles: Candle[];
      let isNewCandle: boolean;
      let needsFullSync = false;

      if (!isOtc) {
        const reconciled = reconcileRealBarPair(prevCandles, incomingPrevBar, bar);
        if (!reconciled.changed) {
          return;
        }
        nextCandles = reconciled.candles;
        isNewCandle = reconciled.isNewCandle;
        // Always repaint immediately when prevBar changes; dropping needsFullSync leaves
        // the previous candle frozen as a stale floating dash with a large visual gap.
        needsFullSync = reconciled.needsFullSync;
      } else {
        nextCandles = mergeCandleBar(prevCandles, bar, {
          enforceContinuousOpen: true,
        });
        isNewCandle = nextCandles.length > prevCandles.length;
        const candLast = nextCandles[nextCandles.length - 1];
        if (
          !isNewCandle &&
          prevLast &&
          candLast &&
          prevLast.time === candLast.time &&
          prevLast.open === candLast.open &&
          prevLast.high === candLast.high &&
          prevLast.low === candLast.low &&
          prevLast.close === candLast.close
        ) {
          return;
        }
      }

      const mergedBar = nextCandles[nextCandles.length - 1];
      if (!mergedBar) return;

      candlesRef.current = nextCandles;
      if (needsFullSync && nextCandles.length >= 2) {
        const patchedPrev = nextCandles[nextCandles.length - 2];
        if (patchedPrev) {
          rawCandleMapRef.current.set(patchedPrev.time, patchedPrev);
        }
      }
      rawCandleMapRef.current.set(mergedBar.time, mergedBar);
      entriesPrimitiveRef.current?.updateProps({ candles: nextCandles }, false);
      drawingsPrimitiveRef.current?.updateProps({ candles: nextCandles }, false);

      const activeSeries = seriesRef.current;
      const activeKind = seriesKindRef.current;
      let appliedRangeOnFullSync = false;
      try {
        if (needsFullSync) {
          const chart = chartApiRef.current;
          const savedRange = chart?.timeScale().getVisibleLogicalRange() ?? null;
          suppressRangeEventsRef.current = true;
          try {
            if (activeKind === 'heiken_ashi') {
              const haAll = computeHeikenAshiCandles(nextCandles);
              haCandlesRef.current = haAll;
              (activeSeries as ISeriesApi<'Candlestick'>).setData(
                haAll.map((c) => ({
                  time: c.time as UTCTimestamp,
                  open: c.open,
                  high: c.high,
                  low: c.low,
                  close: c.close,
                }))
              );
            } else {
              syncSeriesFullData(activeSeries, activeKind, nextCandles);
            }
            if (
              savedRange &&
              Number.isFinite(savedRange.from) &&
              Number.isFinite(savedRange.to) &&
              chart
            ) {
              const delta = isNewCandle && autoScrollRef.current ? 1 : 0;
              chart.timeScale().setVisibleLogicalRange({
                from: savedRange.from + delta,
                to: savedRange.to + delta,
              });
              appliedRangeOnFullSync = true;
            }
          } finally {
            const token = ++rangeSuppressTokenRef.current;
            if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
              window.requestAnimationFrame(() => {
                if (rangeSuppressTokenRef.current === token) {
                  suppressRangeEventsRef.current = false;
                }
              });
            } else {
              suppressRangeEventsRef.current = false;
            }
          }
        } else if (activeKind === 'area') {
          (activeSeries as ISeriesApi<'Area'>).update({
            time: mergedBar.time as UTCTimestamp,
            value: mergedBar.close,
          });
        } else if (activeKind === 'heiken_ashi') {
          const prevHa = isNewCandle
            ? haCandlesRef.current[haCandlesRef.current.length - 1] ?? null
            : haCandlesRef.current.length > 1
              ? haCandlesRef.current[haCandlesRef.current.length - 2]
              : null;
          const haBar = computeNextHeikenAshiBar(mergedBar, prevHa);
          if (isNewCandle || haCandlesRef.current.length === 0) {
            haCandlesRef.current = [...haCandlesRef.current, haBar];
          } else {
            const updatedHa = haCandlesRef.current.slice();
            updatedHa[updatedHa.length - 1] = haBar;
            haCandlesRef.current = updatedHa;
          }
          (activeSeries as ISeriesApi<'Candlestick'>).update({
            time: haBar.time as UTCTimestamp,
            open: haBar.open,
            high: haBar.high,
            low: haBar.low,
            close: haBar.close,
          });
        } else {
          const displayBar = !isOtc
            ? smoothRealMicroGapBar(
                nextCandles.length >= 2 ? nextCandles[nextCandles.length - 2].close : null,
                mergedBar
              )
            : mergedBar;
          (activeSeries as ISeriesApi<'Candlestick' | 'Bar'>).update({
            time: displayBar.time as UTCTimestamp,
            open: displayBar.open,
            high: displayBar.high,
            low: displayBar.low,
            close: displayBar.close,
          });
        }
      } catch {
        scheduleAtomicResync();
        return;
      }

      if (isNewCandle) {
        setCandleCount(nextCandles.length);
        if (!appliedRangeOnFullSync && autoScrollEnabledRef.current && autoScrollRef.current) {
          chartApiRef.current
            ?.timeScale()
            .scrollToPosition(savedZoomRef.current.rightOffset, false);
        }
        const nowSave = Date.now();
        if (nowSave - lastCacheWriteAtRef.current >= 10_000) {
          lastCacheWriteAtRef.current = nowSave;
          const cacheKey = isOtcSymbol(selectedSymbol) && loadedControlSigRef.current
            ? `${timeframe}:${loadedControlSigRef.current.slice(0, 16)}`
            : isRealMarketSymbol(selectedSymbol) && loadedRealProviderKeyRef.current
              ? `${timeframe}:${loadedRealProviderKeyRef.current}`
              : timeframe;
          void writeCachedCandles(selectedSymbol, cacheKey, nextCandles);
        }
      }

      setLatestBar(mergedBar);
      if (!prevLast || prevLast.close !== mergedBar.close) {
        onLivePriceRef.current(selectedSymbol, mergedBar.close);
      }
      entriesPrimitiveRef.current?.requestUpdate();
      drawingsPrimitiveRef.current?.requestUpdate();
    };

    const applyLoadedCandles = (loaded: Candle[], options?: { preserveView?: boolean }) => {
      if (cancelled || !seriesRef.current || activeSymbolTfKeyRef.current !== expectedKey) return;
      const chartNow = chartApiRef.current;
      const existingBars = candlesRef.current;
      const prevLen = existingBars.length;
      const prevRange =
        options?.preserveView && chartNow && prevLen > 0
          ? chartNow.timeScale().getVisibleLogicalRange()
          : null;
      const wasAtLiveEdge =
        !options?.preserveView || shouldAutoScrollToLiveCandle(prevRange?.to, prevLen);

      // On resyncs/reconnects, MERGE fresh candles onto existing history so older candles NEVER disappear.
      // For Real FX pairs, authoritative fresh server candles take precedence on overlap.
      const effectiveBars =
        options?.preserveView && prevLen > 0
          ? mergeCandleSeries(existingBars, loaded, MAX_CLIENT_HISTORY_BARS, {
              preferIncoming: isRealMarketSymbol(selectedSymbol),
            })
          : loaded;

      candlesRef.current = effectiveBars;
      entriesPrimitiveRef.current?.updateProps(
        { trades: activeTradesForSymbolRef.current, candles: effectiveBars, isLoading: false },
        false
      );
      drawingsPrimitiveRef.current?.updateProps(
        {
          drawings: drawingsRef.current,
          candles: effectiveBars,
          symbol: selectedSymbol,
          intervalSeconds: intervalSecondsRef.current,
          isLoading: false,
        },
        false
      );
      suppressRangeEventsRef.current = true;
      try {
        syncSeriesFullData(seriesRef.current, seriesKindRef.current, effectiveBars);
        chartNow?.priceScale('right').applyOptions({ autoScale: true });
        chartNow?.priceScale('right').setAutoScale(true);

        const isMobile = (chartContainerRef.current?.clientWidth ?? 1024) < 768;
        if (
          options?.preserveView &&
          !wasAtLiveEdge &&
          prevRange &&
          Number.isFinite(prevRange.from) &&
          Number.isFinite(prevRange.to) &&
          chartNow &&
          effectiveBars.length >= 10
        ) {
          const shift = effectiveBars.length - prevLen;
          chartNow.timeScale().setVisibleLogicalRange({
            from: prevRange.from + shift,
            to: prevRange.to + shift,
          });
        } else {
          const zoomState = parseSavedChartZoom(
            typeof window !== 'undefined' ? window.localStorage.getItem(CHART_ZOOM_STORAGE_KEY) : null,
            isMobile
          );
          savedZoomRef.current = zoomState;
          if (effectiveBars.length >= 10) {
            chartNow?.timeScale().applyOptions({
              barSpacing: zoomState.barSpacing,
              rightOffset: zoomState.rightOffset,
            });
            chartNow?.timeScale().scrollToPosition(zoomState.rightOffset, false);
          } else {
            chartNow?.timeScale().fitContent();
          }
          autoScrollRef.current = autoScrollEnabledRef.current;
          setIsScrolledBack(false);
        }
      } catch {
        // Ignore transient detached chart state
      } finally {
        const token = ++rangeSuppressTokenRef.current;
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(() => {
            if (rangeSuppressTokenRef.current === token) {
              suppressRangeEventsRef.current = false;
            }
          });
        } else {
          suppressRangeEventsRef.current = false;
        }
      }

      setCandleCount(effectiveBars.length);
      if (effectiveBars.length > 0) {
        const last = effectiveBars[effectiveBars.length - 1];
        setLatestBar(last);
        onLivePriceRef.current(selectedSymbol, last.close);
        const nowSave = Date.now();
        if (nowSave - lastCacheWriteAtRef.current >= 5_000) {
          lastCacheWriteAtRef.current = nowSave;
          const cacheKey = isOtcSymbol(selectedSymbol) && loadedControlSigRef.current
            ? `${timeframe}:${loadedControlSigRef.current.slice(0, 16)}`
            : isRealMarketSymbol(selectedSymbol) && loadedRealProviderKeyRef.current
              ? `${timeframe}:${loadedRealProviderKeyRef.current}`
              : timeframe;
          void writeCachedCandles(selectedSymbol, cacheKey, effectiveBars);
        }
      }
      entriesPrimitiveRef.current?.requestUpdate();
      drawingsPrimitiveRef.current?.requestUpdate();
    };

    const waitOnePaintFrame = () =>
      new Promise<void>((resolve) => {
        if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
          resolve();
          return;
        }
        revealFrameId = window.requestAnimationFrame(() => {
          revealFrameId = null;
          resolve();
        });
      });

    async function loadInitialCandles() {
      setIsLoading(true);
      setHoveredBar(null);
      hasMoreHistoryRef.current = false;
      loadingOlderHistoryRef.current = false;
      const controller = new AbortController();
      loadAbort = controller;
      try {
        const cachedPromise = readCachedCandles(selectedSymbol, timeframe).catch(() => [] as Candle[]);
        const klinesUrl = resolveApiUrl(`/api/market/klines?symbol=${selectedSymbol}&interval=${timeframe}`);
        let res: Response;
        try {
          res = await fetchWithTimeout(klinesUrl, { signal: controller.signal }, 9000);
        } catch (firstErr) {
          if (cancelled || controller.signal.aborted) throw firstErr;
          // One fast retry handles transient packet drops on mobile networks without VPN.
          res = await fetchWithTimeout(klinesUrl, { signal: controller.signal }, 9000);
        }
        const parsed = await parseApiResponse<{
          candles?: Candle[];
          hasMore?: boolean;
          source?: 'otc' | 'live_fx';
          providerSymbol?: string;
          control?: OtcMarketControl;
          controlSig?: string;
          streamSupported?: boolean;
          serverTime?: number;
        }>(res, 'Failed to load candles');
        if (loadAbort === controller) {
          loadAbort = null;
        }
        if (cancelled || !seriesRef.current) return;

        if (typeof parsed.data?.serverTime === 'number' && Number.isFinite(parsed.data.serverTime)) {
          clockOffsetRef.current = parsed.data.serverTime - Date.now();
        }
        if (parsed.data?.streamSupported === false) {
          streamSupportedFromServer = false;
        }

        if (parsed.ok && parsed.data && Array.isArray(parsed.data.candles) && parsed.data.candles.length > 0) {
          usedClientFallback = false;
          hasMoreHistoryRef.current = Boolean(parsed.data.hasMore);
          if (isOtcSymbol(selectedSymbol)) {
            const serverCtrl = isValidOtcControl(parsed.data.control)
              ? parsed.data.control
              : null;
            loadedOtcControlRef.current = serverCtrl;
            loadedControlSigRef.current =
              typeof parsed.data.controlSig === 'string'
                ? parsed.data.controlSig
                : serverCtrl
                  ? buildOtcControlSignature(serverCtrl)
                  : buildOtcControlSignature(
                      otcControlsRef.current?.[selectedSymbol] ?? DEFAULT_OTC_CONTROLS[selectedSymbol]
                    );
          } else {
            loadedOtcControlRef.current = null;
            loadedControlSigRef.current = null;
          }
          const isReal = isRealMarketSymbol(selectedSymbol);
          const providerKey =
            isReal && typeof parsed.data.providerSymbol === 'string' && parsed.data.providerSymbol.trim()
              ? parsed.data.providerSymbol.trim().replace(/[^A-Z0-9_:]/gi, '')
              : '';
          loadedRealProviderKeyRef.current = providerKey;
          const cacheKey = isOtcSymbol(selectedSymbol) && loadedControlSigRef.current
            ? `${timeframe}:${loadedControlSigRef.current.slice(0, 16)}`
            : isReal && providerKey
              ? `${timeframe}:${providerKey}`
              : timeframe;
          const cachedBars =
            isOtcSymbol(selectedSymbol) || (isReal && providerKey)
              ? await readCachedCandles(selectedSymbol, cacheKey).catch(() => [] as Candle[])
              : await cachedPromise;
          // Merge older locally-persisted candles behind fresh server history from the SAME broker only.
          // For Real FX pairs, strictly reject cached history across any mismatch (>0.05%) so old FX_IDC/Yahoo
          // bars never pollute OANDA refreshes.
          const serverBars = parsed.data.candles;
          let usableCache = cachedBars;
          if (isReal && cachedBars.length > 0 && serverBars.length > 0) {
            const firstServer = serverBars[0];
            const olderCached = cachedBars.filter((c) => c.time < firstServer.time);
            const lastOlder = olderCached[olderCached.length - 1];
            const overlapCached = cachedBars.find((c) => c.time === firstServer.time);
            const seamBad =
              (overlapCached &&
                (Math.abs(overlapCached.open - firstServer.open) / Math.max(firstServer.open, 1e-6) >
                  0.0005 ||
                  Math.abs(overlapCached.close - firstServer.close) / Math.max(firstServer.close, 1e-6) >
                    0.0005)) ||
              (lastOlder &&
                Math.abs(lastOlder.close - firstServer.open) / Math.max(firstServer.open, 1e-6) >
                  0.0005);
            if (seamBad || !providerKey) {
              usableCache = [];
            }
          }
          const mergedInitial =
            usableCache.length > 0
              ? mergeCandleSeries(usableCache, serverBars, MAX_CLIENT_HISTORY_BARS, {
                  preferIncoming: isReal,
                })
              : serverBars;
          applyLoadedCandles(mergedInitial);
          void writeCachedCandles(selectedSymbol, cacheKey, mergedInitial);
          await waitOnePaintFrame();
          await waitOnePaintFrame();
          return;
        }
        usedClientFallback = true;
        const fallbackCtrl = isOtcSymbol(selectedSymbol)
          ? otcControlsRef.current?.[selectedSymbol] ?? DEFAULT_OTC_CONTROLS[selectedSymbol]
          : undefined;
        loadedOtcControlRef.current = fallbackCtrl ?? null;
        loadedControlSigRef.current = fallbackCtrl ? buildOtcControlSignature(fallbackCtrl) : null;
        applyLoadedCandles(
          buildClientFallbackCandles(
            selectedSymbol,
            timeframe,
            160,
            Date.now() + clockOffsetRef.current,
            fallbackCtrl,
            accountModeRef.current === 'LIVE' ? activeTradesRef.current : []
          )
        );
        await waitOnePaintFrame();
        await waitOnePaintFrame();
      } catch {
        if (!cancelled && seriesRef.current) {
          usedClientFallback = true;
          const fallbackCtrl = isOtcSymbol(selectedSymbol)
            ? otcControlsRef.current?.[selectedSymbol] ?? DEFAULT_OTC_CONTROLS[selectedSymbol]
            : undefined;
          loadedOtcControlRef.current = fallbackCtrl ?? null;
          loadedControlSigRef.current = fallbackCtrl ? buildOtcControlSignature(fallbackCtrl) : null;
          applyLoadedCandles(
            buildClientFallbackCandles(
              selectedSymbol,
              timeframe,
              160,
              Date.now() + clockOffsetRef.current,
              fallbackCtrl,
              accountModeRef.current === 'LIVE' ? activeTradesRef.current : []
            )
          );
          await waitOnePaintFrame();
          await waitOnePaintFrame();
        }
      } finally {
        if (!cancelled && activeSymbolTfKeyRef.current === expectedKey) {
          loadedSymbolTfKeyRef.current = expectedKey;
          setLoadedSymbolTfKey(expectedKey);
          setIsLoading(false);
        }
      }
    }

    function startServerlessLiveStream() {
      if (fallbackTimerId !== null || cancelled) return;
      const fallbackEngine = new SmoothOTCEngine();
      const loadedLast = candlesRef.current[candlesRef.current.length - 1];
      let otcAnchorPrice =
        loadedLast && Number.isFinite(loadedLast.close) && loadedLast.close > 0
          ? loadedLast.close
          : ASSET_MAP[selectedSymbol].basePrice;
      let externalTargetPrice: number | null =
        loadedLast && Number.isFinite(loadedLast.close) && loadedLast.close > 0
          ? loadedLast.close
          : null;
      let pollInFlight = false;

      const pollServerLiveQuote = async () => {
        if (cancelled || pollInFlight || usedClientFallback) return;
        const shouldPollServer =
          isRealMarketSymbol(selectedSymbol) || otcFeedModeRef.current === 'EXTERNAL_API_LIVE';
        if (!shouldPollServer) return;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

        pollInFlight = true;
        try {
          const res = await fetchWithTimeout(
            resolveApiUrl(`/api/market/tickers?symbol=${selectedSymbol}&interval=${timeframe}`),
            {},
            6000
          );
          const parsed = await parseApiResponse<{
            tickers?: Partial<Record<AssetSymbol, { price: number; change24h: number }>>;
            bar?: Candle | null;
            prevBar?: Candle | null;
            serverTime?: number;
          }>(res, 'Failed to poll live ticker');
          if (cancelled || !seriesRef.current || !parsed.ok || !parsed.data) return;

          if (typeof parsed.data.serverTime === 'number' && Number.isFinite(parsed.data.serverTime)) {
            clockOffsetRef.current = parsed.data.serverTime - Date.now();
          }
          const serverTicker = parsed.data.tickers?.[selectedSymbol];
          if (serverTicker && Number.isFinite(serverTicker.price) && serverTicker.price > 0) {
            externalTargetPrice = serverTicker.price;
          }
          if (parsed.data.bar && Number.isFinite(parsed.data.bar.close) && parsed.data.bar.close > 0) {
            externalTargetPrice = parsed.data.bar.close;
            lastRealBarWallAt = Date.now();
            pushLiveBarToSeries(parsed.data.bar, undefined, parsed.data.prevBar ?? undefined);
          }
        } catch {
          // Keep smooth stepping on transient network error
        } finally {
          pollInFlight = false;
        }
      };

      if (isRealMarketSymbol(selectedSymbol) || otcFeedModeRef.current === 'EXTERNAL_API_LIVE') {
        void pollServerLiveQuote();
        externalPollTimerId = window.setInterval(() => {
          void pollServerLiveQuote();
        }, 650);
      }

      fallbackTimerId = window.setInterval(() => {
        if (cancelled || !seriesRef.current) return;
        const currentList = candlesRef.current;
        const prevBar = currentList[currentList.length - 1];
        if (!prevBar) return;

        const nowMs = Date.now() + clockOffsetRef.current;
        const useExternalTarget =
          isRealMarketSymbol(selectedSymbol) || otcFeedModeRef.current === 'EXTERNAL_API_LIVE';

        if (!useExternalTarget && isOtcSymbol(selectedSymbol)) {
          const incomingControl =
            otcControlsRef.current?.[selectedSymbol] ?? DEFAULT_OTC_CONTROLS[selectedSymbol];
          const incomingSig = buildOtcControlSignature(incomingControl);
          const loadedControl = loadedOtcControlRef.current;
          const loadedSig = loadedControlSigRef.current;

          if (!usedClientFallback) {
            if (loadedControl) {
              if (loadedControl.enabled === false) {
                return;
              }
              if (loadedSig && incomingSig !== loadedSig) {
                const incomingUpdatedAt = getControlUpdatedAt(incomingControl);
                const loadedUpdatedAt = getControlUpdatedAt(loadedControl);
                const enabledFlipped =
                  incomingUpdatedAt > 0 &&
                  Boolean(incomingControl.enabled) !== Boolean(loadedControl.enabled);
                if (
                  (incomingUpdatedAt > loadedUpdatedAt || enabledFlipped) &&
                  lastAttemptedControlResyncSigRef.current !== incomingSig
                ) {
                  lastAttemptedControlResyncSigRef.current = incomingSig;
                  scheduleAtomicResync();
                }
              }
              const nextBar = computeDeterministicOtcLiveBar({
                symbol: selectedSymbol,
                timeframe,
                nowMs,
                control: loadedControl,
                activeTrades:
                  accountModeRef.current === 'LIVE'
                    ? activeTradesRef.current.filter((t) => t.symbol === selectedSymbol)
                    : [],
              });
              pushLiveBarToSeries(nextBar, loadedSig ?? buildOtcControlSignature(loadedControl));
              return;
            }
            // Server candles arrived without a control payload: never wipe them with client
            // fallback candles when local/default otcControls disagree with controlSig.
            if (loadedSig && incomingSig !== loadedSig) {
              if (
                getControlUpdatedAt(incomingControl) > 0 &&
                lastAttemptedControlResyncSigRef.current !== incomingSig
              ) {
                lastAttemptedControlResyncSigRef.current = incomingSig;
                scheduleAtomicResync();
              }
              return;
            }
            loadedOtcControlRef.current = incomingControl;
          } else if (loadedSig && incomingSig !== loadedSig) {
            const incomingUpdatedAt = getControlUpdatedAt(incomingControl);
            const loadedUpdatedAt = getControlUpdatedAt(loadedControl);
            if (incomingUpdatedAt > loadedUpdatedAt) {
              loadedOtcControlRef.current = incomingControl;
              loadedControlSigRef.current = incomingSig;
              applyLoadedCandles(
                buildClientFallbackCandles(
                  selectedSymbol,
                  timeframe,
                  160,
                  nowMs,
                  incomingControl,
                  accountModeRef.current === 'LIVE' ? activeTradesRef.current : []
                )
              );
              return;
            }
          }

          const control = loadedOtcControlRef.current ?? incomingControl;
          if (control && control.enabled === false) {
            return;
          }
          const nextSig = loadedControlSigRef.current ?? buildOtcControlSignature(control);
          const nextBar = computeDeterministicOtcLiveBar({
            symbol: selectedSymbol,
            timeframe,
            nowMs,
            control,
            activeTrades:
              accountModeRef.current === 'LIVE'
                ? activeTradesRef.current.filter((t) => t.symbol === selectedSymbol)
                : [],
          });
          pushLiveBarToSeries(nextBar, nextSig);
          return;
        }

        if (isRealMarketSymbol(selectedSymbol) && !usedClientFallback) {
          return;
        }

        const nextBar = stepClientFallbackCandle({
          engine: fallbackEngine,
          symbol: selectedSymbol,
          timeframe,
          prevBar,
          nowMs,
          anchorPrice: otcAnchorPrice,
          targetPrice: externalTargetPrice ?? prevBar.close,
        });
        pushLiveBarToSeries(nextBar);
      }, 250);
    }

    function connectSseStream() {
      if (usedClientFallback || !streamSupportedFromServer) {
        startServerlessLiveStream();
        return;
      }
      const streamUrl = resolveApiUrl(`/api/market/stream?symbol=${selectedSymbol}&interval=${timeframe}`);
      let receivedStreamMessage = false;
      let consecutiveErrors = 0;
      try {
        eventSource = new EventSource(streamUrl);
        eventSource.onmessage = (event) => {
          if (cancelled || !seriesRef.current || activeSymbolTfKeyRef.current !== expectedKey) return;
          try {
            const payload = JSON.parse(event.data as string) as {
              symbol?: AssetSymbol;
              bar?: Candle;
              prevBar?: Candle;
              controlSig?: string;
              serverTime?: number;
            };
            if (typeof payload.serverTime === 'number' && Number.isFinite(payload.serverTime)) {
              clockOffsetRef.current = payload.serverTime - Date.now();
            }
            if (payload.symbol === selectedSymbol && payload.bar) {
              receivedStreamMessage = true;
              consecutiveErrors = 0;
              lastRealBarWallAt = Date.now();
              pushLiveBarToSeries(payload.bar, payload.controlSig, payload.prevBar);
            }
          } catch {
            // Ignore malformed SSE frame
          }
        };
        eventSource.onerror = () => {
          if (cancelled) return;
          consecutiveErrors += 1;
          const isClosed = eventSource?.readyState === EventSource.CLOSED;
          if (!receivedStreamMessage || isClosed || consecutiveErrors >= 3) {
            eventSource?.close();
            eventSource = null;
            startServerlessLiveStream();
          }
        };
      } catch {
        startServerlessLiveStream();
      }
    }

    let lastRealBarWallAt = 0;
    let lastWatchdogResyncAt = 0;
    let staleWatchdogTimerId: number | null = null;

    if (isRealMarketSymbol(selectedSymbol)) {
      const tfSec = getTimeframeSeconds(timeframe);
      const maxBarLagSec = tfSec <= 60 ? 180 : tfSec <= 300 ? 600 : Math.max(tfSec * 2 + 120, 600);
      staleWatchdogTimerId = window.setInterval(() => {
        if (cancelled) return;
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
        const nowWall = Date.now();
        const serverNowMs = nowWall + clockOffsetRef.current;
        if (!isForexMarketOpenUtc(serverNowMs).open) return;

        const list = candlesRef.current;
        const latestBar = list.length > 0 ? list[list.length - 1] : null;
        const serverNowSec = Math.floor(serverNowMs / 1000);
        const barTimeStale = Boolean(
          latestBar && latestBar.time > 0 && serverNowSec - latestBar.time > maxBarLagSec
        );
        const silentMs = lastRealBarWallAt > 0 ? nowWall - lastRealBarWallAt : 0;
        // Resync promptly if a proxy/network silently stalls ticks; failover SSE only after 45s.
        const streamSilent = lastRealBarWallAt > 0 && silentMs > 20_000;

        if ((barTimeStale || streamSilent) && nowWall - lastWatchdogResyncAt > 12_000) {
          lastWatchdogResyncAt = nowWall;
          scheduleAtomicResync();
          if (silentMs > 45_000 && eventSource) {
            eventSource.close();
            eventSource = null;
            startServerlessLiveStream();
          }
        }
      }, 5000);
    }

    const handleVisibilityChange = () => {
      if (
        !cancelled &&
        isRealMarketSymbol(selectedSymbol) &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        scheduleAtomicResync();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    // Immediately open a continuous volume:0 forming candle once the server-synced clock passes
    // a real FX candle close boundary (+250ms grace for an on-time broker packet) so the timer
    // never sits frozen at 00:00 waiting 2–4s for the next quiet broker tick. Because volume is 0,
    // the authoritative TradingView bar replaces it verbatim the instant it arrives.
    const checkProvisionalRollover = () => {
      if (
        cancelled ||
        usedClientFallback ||
        !seriesRef.current ||
        activeSymbolTfKeyRef.current !== expectedKey ||
        loadedSymbolTfKeyRef.current !== expectedKey ||
        !isRealMarketSymbol(selectedSymbol)
      ) {
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const nowWallAdjusted = Date.now() + clockOffsetRef.current;
      if (!isForexMarketOpenUtc(nowWallAdjusted).open) return;
      const stepSec = intervalSecondsRef.current;
      const targetBucket = Math.floor(nowWallAdjusted / 1000 / stepSec) * stepSec;
      if (nowWallAdjusted - targetBucket * 1000 < 250) return;
      const list = candlesRef.current;
      const last = list.length > 0 ? list[list.length - 1] : null;
      if (!last || last.close <= 0 || targetBucket !== last.time + stepSec) return;
      pushLiveBarToSeries({
        time: targetBucket,
        open: last.close,
        high: last.close,
        low: last.close,
        close: last.close,
        volume: 0,
      });
    };
    provisionalRolloverRef.current = checkProvisionalRollover;

    void loadInitialCandles().then(() => {
      if (cancelled) return;
      connectSseStream();
    });

    return () => {
      cancelled = true;
      if (provisionalRolloverRef.current === checkProvisionalRollover) {
        provisionalRolloverRef.current = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (revealFrameId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(revealFrameId);
        revealFrameId = null;
      }
      if (loadAbort) {
        loadAbort.abort();
        loadAbort = null;
      }
      if (resyncAbort) {
        resyncAbort.abort();
        resyncAbort = null;
      }
      if (olderAbort) {
        olderAbort.abort();
        olderAbort = null;
      }
      if (reloadCandlesRef.current === scheduleAtomicResync) {
        reloadCandlesRef.current = null;
      }
      if (loadOlderCandlesRef.current === loadOlderCandles) {
        loadOlderCandlesRef.current = null;
      }
      loadingOlderHistoryRef.current = false;
      if (eventSource) {
        eventSource.close();
      }
      if (fallbackTimerId !== null) {
        window.clearInterval(fallbackTimerId);
      }
      if (externalPollTimerId !== null) {
        window.clearInterval(externalPollTimerId);
      }
      if (staleWatchdogTimerId !== null) {
        window.clearInterval(staleWatchdogTimerId);
      }
    };
  }, [selectedSymbol, timeframe, syncSeriesFullData]);

  // Reload OTC candles atomically when admin/cloud OTC control settings change for the ACTIVE symbol
  // (scoped by symbol so switching pairs or initial settings hydration never fires a duplicate reload/glitch).
  const activeOtcControlSig = isOtcSymbol(selectedSymbol)
    ? buildOtcControlSignature(otcControls?.[selectedSymbol] ?? DEFAULT_OTC_CONTROLS[selectedSymbol])
    : null;
  useEffect(() => {
    if (!isOtcSymbol(selectedSymbol) || !activeOtcControlSig) {
      lastLocalControlSigRef.current = null;
      return;
    }
    const scopedSig = `${selectedSymbol}::${activeOtcControlSig}`;
    const prev = lastLocalControlSigRef.current;
    lastLocalControlSigRef.current = scopedSig;
    if (
      prev &&
      prev.startsWith(`${selectedSymbol}::`) &&
      prev !== scopedSig &&
      loadedSymbolTfKeyRef.current === symbolTfKey &&
      loadedControlSigRef.current !== activeOtcControlSig
    ) {
      const incomingControl = otcControlsRef.current?.[selectedSymbol];
      const loadedControl = loadedOtcControlRef.current;
      const incomingUpdatedAt = getControlUpdatedAt(incomingControl);
      const loadedUpdatedAt = getControlUpdatedAt(loadedControl);
      const enabledFlipped =
        loadedControl !== null &&
        incomingUpdatedAt > 0 &&
        Boolean(incomingControl?.enabled) !== Boolean(loadedControl.enabled);
      if (
        (incomingUpdatedAt > loadedUpdatedAt || enabledFlipped) &&
        lastAttemptedControlResyncSigRef.current !== activeOtcControlSig
      ) {
        lastAttemptedControlResyncSigRef.current = activeOtcControlSig;
        reloadCandlesRef.current?.();
      }
    }
  }, [selectedSymbol, activeOtcControlSig, symbolTfKey]);

  // Subtle Support & Resistance price lines detected from recent swing highs/lows
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;

    for (const existing of srLinesRef.current) {
      try {
        series.removePriceLine(existing);
      } catch {
        // Ignore detached line
      }
    }
    srLinesRef.current = [];

    if (!showSupportResistance || candlesRef.current.length < 10) {
      return;
    }

    const { support, resistance } = detectSupportResistanceLevels(candlesRef.current, 50, 2);
    const created: IPriceLine[] = [];

    for (const level of resistance) {
      if (!Number.isFinite(level)) continue;
      try {
        created.push(
          series.createPriceLine({
            price: level,
            color: 'rgba(255, 23, 68, 0.22)',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: false,
            title: '',
          })
        );
      } catch {
        // Ignore detached series
      }
    }

    for (const level of support) {
      if (!Number.isFinite(level)) continue;
      try {
        created.push(
          series.createPriceLine({
            price: level,
            color: 'rgba(0, 200, 83, 0.22)',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: false,
            title: '',
          })
        );
      } catch {
        // Ignore detached series
      }
    }

    srLinesRef.current = created;
  }, [showSupportResistance, effectiveLoading, selectedSymbol, timeframe, candleCount, seriesVersion]);

  // Imperatively sync HTML timer, labels, and swing badges in lockstep with the canvas paint frame
  const syncHtmlHudFromFrame = useCallback(
    (snapshot: ChartHudFrameSnapshot) => {
      const container = chartContainerRef.current;
      const chart = chartApiRef.current;
      const series = seriesRef.current;
      if (!container || !chart || !series) return;

      const width = snapshot.paneWidth;
      const height = snapshot.paneHeight;
      if (width <= 0 || height <= 0) return;

      geometryRef.current = {
        width,
        height,
        latestBarX: snapshot.latestBarX,
        barSpacing: snapshot.barSpacing,
      };

      const applyDomBox = (
        el: HTMLDivElement | null,
        visible: boolean,
        transform?: string,
        text?: string
      ) => {
        if (!el) return;
        const nextDisplay = visible ? '' : 'none';
        if (el.dataset.lastDisplay !== nextDisplay) {
          el.dataset.lastDisplay = nextDisplay;
          el.style.display = nextDisplay;
        }
        if (!visible) return;
        if (transform && el.dataset.lastTransform !== transform) {
          el.dataset.lastTransform = transform;
          el.style.transform = transform;
        }
        if (text !== undefined && el.textContent !== text) {
          el.textContent = text;
        }
      };

      const plotRightLimitLocal = Math.max(80, snapshot.paneWidth - 2);
      const showTimer =
        !effectiveLoadingRef.current &&
        snapshot.latestBarX !== null &&
        snapshot.livePriceY !== null &&
        snapshot.latestBarX >= 12 &&
        snapshot.latestBarX <= plotRightLimitLocal;

      const collisionBoxes: OverlayBox[] = snapshot.collisionBoxes.slice();

      if (showTimer && snapshot.latestBarX !== null && snapshot.livePriceY !== null) {
        const pos = computeCandleTimerCoordinates({
          latestBarX: snapshot.latestBarX,
          livePriceY: snapshot.livePriceY,
          plotRightLimit: plotRightLimitLocal,
          height: snapshot.paneHeight,
          barSpacing: snapshot.barSpacing,
        });
        const tx = Math.round(pos.x);
        const ty = Math.round(pos.y);
        applyDomBox(
          candleTimerBoxRef.current,
          true,
          `translate3d(${tx}px, ${ty}px, 0) translateY(-50%)`
        );
        collisionBoxes.push({
          left: tx - 4,
          right: tx + 52,
          top: ty - 14,
          bottom: ty + 14,
        });
      } else {
        applyDomBox(candleTimerBoxRef.current, false);
      }

      const isCompact = snapshot.paneWidth < 520;
      const endLeft =
        snapshot.maxEndX !== null
          ? Math.min(
              plotRightLimitLocal - (isCompact ? 42 : 76),
              Math.max(isCompact ? 115 : 140, snapshot.maxEndX + 4)
            )
          : null;
      const beginRightAnchor =
        snapshot.latestBarX !== null
          ? Math.min(
              snapshot.latestBarX - 4,
              endLeft !== null ? endLeft - 8 : plotRightLimitLocal - 48
            )
          : null;

      const showBegin =
        snapshot.hasEntries &&
        beginRightAnchor !== null &&
        beginRightAnchor > (isCompact ? 155 : 140);
      applyDomBox(
        beginLabelRef.current,
        showBegin,
        showBegin && beginRightAnchor !== null
          ? `translate3d(${Math.round(beginRightAnchor)}px, 0, 0) translateX(-100%)`
          : undefined,
        isCompact ? 'Entry ▸' : 'Beginning of trade ▸'
      );

      applyDomBox(
        endLabelRef.current,
        endLeft !== null,
        endLeft !== null ? `translate3d(${Math.round(endLeft)}px, 0, 0)` : undefined,
        isCompact ? '◂ End' : '◂ End of trade'
      );

      // Swing High & Swing Low Extreme Pills
      const candles = candlesRef.current;
      const logicalRange = chart.timeScale().getVisibleLogicalRange();
      let showSwingHigh = false;
      let showSwingLow = false;

      if (!effectiveLoadingRef.current && logicalRange && candles.length >= 6) {
        const lastBarNow = candles[candles.length - 1];
        const fromIdx = Math.max(0, Math.floor(logicalRange.from));
        const toIdx = Math.min(candles.length - 1, Math.ceil(logicalRange.to));
        const swingKey = `${candles.length}:${lastBarNow.time}:${lastBarNow.high}:${lastBarNow.low}:${fromIdx}:${toIdx}`;
        let extremes: ReturnType<typeof findVisibleSwingExtremes>;
        if (swingExtremesCacheRef.current?.key === swingKey) {
          extremes = swingExtremesCacheRef.current.extremes;
        } else {
          extremes = findVisibleSwingExtremes(candles, logicalRange.from, logicalRange.to);
          swingExtremesCacheRef.current = { key: swingKey, extremes };
        }
        if (extremes.high) {
          const hx = chart.timeScale().timeToCoordinate(extremes.high.time as UTCTimestamp);
          const hy = series.priceToCoordinate(extremes.high.price);
          if (
            typeof hx === 'number' &&
            typeof hy === 'number' &&
            hx >= 56 &&
            hx <= plotRightLimitLocal - 34
          ) {
            const minYForTopLeftHud = hx < 220 ? 84 : 22;
            const clampedY = Math.max(
              minYForTopLeftHud,
              Math.min(snapshot.paneHeight - 44, hy - 14)
            );
            if (!doesPointOverlapBoxes(hx, clampedY, 32, 12, collisionBoxes, 4)) {
              showSwingHigh = true;
              applyDomBox(
                swingHighBoxRef.current,
                true,
                `translate3d(${Math.round(hx)}px, ${Math.round(clampedY)}px, 0) translate(-50%, -50%)`
              );
              const text = formatAssetPrice(extremes.high.price, selectedSymbol);
              if (swingHighTextRef.current && swingHighTextRef.current.textContent !== text) {
                swingHighTextRef.current.textContent = text;
              }
            }
          }
        }

        if (extremes.low) {
          const lx = chart.timeScale().timeToCoordinate(extremes.low.time as UTCTimestamp);
          const ly = series.priceToCoordinate(extremes.low.price);
          if (
            typeof lx === 'number' &&
            typeof ly === 'number' &&
            lx >= (isCompact ? 56 : 135) &&
            lx <= plotRightLimitLocal - 34
          ) {
            const maxYForBottom = isCompact
              ? snapshot.paneHeight - 24
              : lx < 250
                ? snapshot.paneHeight - 104
                : snapshot.paneHeight - 24;
            const clampedY = Math.max(40, Math.min(maxYForBottom, ly + 14));
            if (!doesPointOverlapBoxes(lx, clampedY, 32, 12, collisionBoxes, 4)) {
              showSwingLow = true;
              applyDomBox(
                swingLowBoxRef.current,
                true,
                `translate3d(${Math.round(lx)}px, ${Math.round(clampedY)}px, 0) translate(-50%, -50%)`
              );
              const text = formatAssetPrice(extremes.low.price, selectedSymbol);
              if (swingLowTextRef.current && swingLowTextRef.current.textContent !== text) {
                swingLowTextRef.current.textContent = text;
              }
            }
          }
        }
      }

      if (!showSwingHigh) {
        applyDomBox(swingHighBoxRef.current, false);
      }
      if (!showSwingLow) {
        applyDomBox(swingLowBoxRef.current, false);
      }

      if (profitPopupsRef.current.length > 0 && !effectiveLoadingRef.current) {
        positionProfitPopupsRef.current({
          paneWidth: snapshot.paneWidth,
          paneHeight: snapshot.paneHeight,
          latestBarX: snapshot.latestBarX,
          barSpacing: snapshot.barSpacing,
        });
      }
    },
    [selectedSymbol]
  );

  syncHtmlHudFnRef.current = syncHtmlHudFromFrame;

  useEffect(() => {
    entriesPrimitiveRef.current?.updateProps(
      {
        trades: effectiveLoading ? [] : activeTradesForSymbol,
        candles: effectiveLoading ? [] : candlesRef.current,
        intervalSeconds,
        isLoading: effectiveLoading,
        isLightTheme,
        onFrameSync: (snapshot) => syncHtmlHudFnRef.current(snapshot),
      },
      true
    );
  }, [activeTradesForSymbol, intervalSeconds, isLightTheme, effectiveLoading, seriesVersion]);

  const clockZoneLabel = formatUtcOffsetTag(timezoneOffsetMinutes);
  const displayBar = effectiveLoading ? null : hoveredBar ?? latestBar;
  const livePrice =
    (!effectiveLoading ? latestBar?.close : null) ?? quotes[selectedSymbol]?.price ?? 0;

  const screenToAnchor = useCallback(
    (point: ScreenPoint): DrawingAnchor | null => {
      const chart = chartApiRef.current;
      const series = seriesRef.current;
      if (!chart || !series) return null;

      const price = series.coordinateToPrice(point.y);
      if (price === null || !Number.isFinite(price)) return null;

      let timeSec: number | null = null;
      const candles = candlesRef.current;
      const logical = chart.timeScale().coordinateToLogical(point.x);
      if (logical !== null && Number.isFinite(logical) && candles.length > 0) {
        timeSec = logicalToTimeSec(logical, candles, intervalSecondsRef.current);
      }

      if (timeSec === null) {
        const rawTime = chart.timeScale().coordinateToTime(point.x);
        if (rawTime !== null && rawTime !== undefined && Number.isFinite(Number(rawTime))) {
          timeSec = Number(rawTime);
        }
      }

      if (timeSec === null) {
        const lastBar = candles.length > 0 ? candles[candles.length - 1] : null;
        const geom = geometryRef.current;
        if (lastBar && geom.latestBarX !== null && geom.barSpacing > 0) {
          const deltaBars = (point.x - geom.latestBarX) / geom.barSpacing;
          timeSec = lastBar.time + deltaBars * intervalSecondsRef.current;
        } else {
          timeSec = (Date.now() + clockOffsetRef.current) / 1000;
        }
      }

      return {
        timeSec,
        price: Number(price),
      };
    },
    []
  );

  const pushActivePreview = useCallback(
    (screenPt: ScreenPoint | null) => {
      activePreviewPointRef.current = screenPt;
      const tool = activeDrawingToolRef.current;
      if (!tool || !screenPt) {
        drawingsPrimitiveRef.current?.updateProps({ activePreview: null }, true);
        return;
      }
      const toolDef = DRAWING_TOOL_MAP[tool];
      const anchors = draftAnchorsRef.current;
      if (anchors.length === 0 && toolDef.requiredPoints !== 1) {
        drawingsPrimitiveRef.current?.updateProps({ activePreview: null }, true);
        return;
      }
      const liveAnchor = screenToAnchor(screenPt);
      const preview: ActiveDrawingPreview = {
        type: tool,
        anchors,
        liveScreenPoint: screenPt,
        liveAnchor,
        color: toolDef.defaultColor,
      };
      drawingsPrimitiveRef.current?.updateProps({ activePreview: preview }, true);
    },
    [screenToAnchor]
  );

  // Sync drawing state into the native canvas primitive (zero SVG lag / zero jitter)
  useEffect(() => {
    const tool = activeDrawingTool;
    const previewPt = activePreviewPointRef.current;
    let activePreview: ActiveDrawingPreview | null = null;
    if (tool && previewPt) {
      const toolDef = DRAWING_TOOL_MAP[tool];
      if (draftAnchors.length > 0 || toolDef.requiredPoints === 1) {
        activePreview = {
          type: tool,
          anchors: draftAnchors,
          liveScreenPoint: previewPt,
          liveAnchor: screenToAnchor(previewPt),
          color: toolDef.defaultColor,
        };
      }
    }
    drawingsPrimitiveRef.current?.updateProps(
      {
        drawings: effectiveLoading ? [] : drawings,
        selectedDrawingId,
        hoveredTarget: hoverDrawingTargetRef.current,
        activePreview,
        candles: effectiveLoading ? [] : candlesRef.current,
        intervalSeconds,
        symbol: selectedSymbol,
        isLoading: effectiveLoading,
        isLightTheme,
      },
      true
    );
  }, [
    activeDrawingTool,
    draftAnchors,
    drawings,
    effectiveLoading,
    intervalSeconds,
    isLightTheme,
    screenToAnchor,
    selectedDrawingId,
    selectedSymbol,
    seriesVersion,
  ]);

  // Native capture-phase pointer & touch drag controller for ALL drawings
  // Allows dragging middle dot, line body, or endpoint handles smoothly without locking or scrolling chart
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

    type DragSession = {
      pointerId: number | null;
      isTouch: boolean;
      drawingId: string;
      mode: 'move' | 'anchor' | 'body';
      anchorIndex?: number;
      startScreen: ScreenPoint;
      startAnchors: DrawingAnchor[];
      startProjectedPts: ScreenPoint[];
      moved: boolean;
      workingDrawings: ChartDrawing[];
    };

    let drag: DragSession | null = null;

    const getLocalPoint = (clientX: number, clientY: number): ScreenPoint => {
      const rect = container.getBoundingClientRect();
      return {
        x: clientX - rect.left,
        y: clientY - rect.top,
      };
    };

    const setCursorForHit = (hit: DrawingHitResult | null, dragging: boolean) => {
      if (activeDrawingToolRef.current !== null) {
        container.style.cursor = 'crosshair';
        return;
      }
      if (dragging) {
        container.style.cursor = 'grabbing';
        return;
      }
      if (!hit) {
        container.style.cursor = '';
        return;
      }
      if (hit.kind === 'anchor') {
        container.style.cursor = 'pointer';
        return;
      }
      container.style.cursor = 'grab';
    };

    const sameHit = (a: DrawingHitResult | null, b: DrawingHitResult | null) =>
      a?.drawingId === b?.drawingId &&
      a?.kind === b?.kind &&
      a?.anchorIndex === b?.anchorIndex;

    const lockChartGestures = (chart: IChartApi) => {
      chartGesturesLockedRef.current = true;
      chart.applyOptions({
        handleScroll: false,
        handleScale: false,
      });
    };

    const unlockChartGestures = (force = false) => {
      const chart = chartApiRef.current;
      if (!chart) return;
      if (!force && !chartGesturesLockedRef.current) return;
      chartGesturesLockedRef.current = false;
      try {
        chart.priceScale('right').applyOptions({ autoScale: true });
        chart.priceScale('right').setAutoScale(true);
        chart.applyOptions({
          handleScroll: DEFAULT_CHART_HANDLE_SCROLL,
          handleScale: DEFAULT_CHART_HANDLE_SCALE,
        });
      } catch {
        // Ignore detached chart
      }
    };

    const updateDragAt = (pt: ScreenPoint) => {
      if (!drag) return;
      const chart = chartApiRef.current;
      const series = seriesRef.current;
      if (!chart || !series) return;

      const dx = pt.x - drag.startScreen.x;
      const dy = pt.y - drag.startScreen.y;
      if (!drag.moved && Math.hypot(dx, dy) >= 2.5) {
        drag.moved = true;
      }

      const nextPoints: DrawingAnchor[] = drag.startAnchors.map((a) => ({ ...a }));
      const idx = drag.workingDrawings.findIndex((d) => d.id === drag!.drawingId);
      if (idx < 0) return;
      const targetDrawing = drag.workingDrawings[idx];

      if (drag.mode === 'anchor' && drag.anchorIndex !== undefined) {
        const updated = screenToAnchor(pt);
        if (updated) {
          nextPoints[drag.anchorIndex] = updated;
        }
      } else if (targetDrawing.type === 'horizontal_line') {
        const startPt = drag.startProjectedPts[0];
        if (startPt) {
          const newPrice = series.coordinateToPrice(startPt.y + dy);
          if (newPrice !== null && Number.isFinite(newPrice)) {
            nextPoints[0].price = Number(newPrice);
          }
          const updatedAnchor = screenToAnchor({ x: startPt.x + dx, y: startPt.y + dy });
          if (updatedAnchor) {
            nextPoints[0].timeSec = updatedAnchor.timeSec;
          }
        }
      } else if (targetDrawing.type === 'vertical_line') {
        const startPt = drag.startProjectedPts[0];
        if (startPt) {
          const updatedAnchor = screenToAnchor({ x: startPt.x + dx, y: startPt.y + dy });
          if (updatedAnchor) {
            nextPoints[0] = updatedAnchor;
          }
        }
      } else {
        // Move entire multi-point drawing smoothly in 1:1 screen pixel lock
        let allValid = true;
        for (let i = 0; i < drag.startProjectedPts.length; i += 1) {
          const sp = drag.startProjectedPts[i];
          const shifted = screenToAnchor({ x: sp.x + dx, y: sp.y + dy });
          if (!shifted) {
            allValid = false;
            break;
          }
          nextPoints[i] = shifted;
        }
        if (!allValid) return;
      }

      const updatedList = drag.workingDrawings.slice();
      updatedList[idx] = {
        ...targetDrawing,
        points: nextPoints,
      };
      drag.workingDrawings = updatedList;
      drawingsRef.current = updatedList;

      const hoverHit: DrawingHitResult = {
        drawingId: drag.drawingId,
        kind: drag.mode,
        anchorIndex: drag.anchorIndex,
      };
      hoverDrawingTargetRef.current = hoverHit;

      // Direct canvas update — zero React re-renders while dragging!
      drawingsPrimitiveRef.current?.updateProps(
        {
          drawings: updatedList,
          selectedDrawingId: drag.drawingId,
          hoveredTarget: hoverHit,
        },
        true
      );
    };

    const finishDrag = (cancelled = false) => {
      if (!drag) return;
      const session = drag;
      drag = null;
      isDraggingDrawingRef.current = false;
      unlockChartGestures(true);
      setCursorForHit(hoverDrawingTargetRef.current, false);

      if (!cancelled && session.moved) {
        saveDrawingsForSymbol(selectedSymbolRef.current, session.workingDrawings);
        setDrawings(session.workingDrawings);
        setSelectedDrawingId(session.drawingId);
      } else if (!cancelled && !session.moved) {
        setSelectedDrawingId(session.drawingId);
      }
      drawingsPrimitiveRef.current?.requestUpdate();
    };

    const startDragIfHit = (
      clientX: number,
      clientY: number,
      isTouch: boolean,
      pointerId: number | null,
      event: Event
    ): boolean => {
      if (activeDrawingToolRef.current !== null || isLoadingRef.current) return false;
      const chart = chartApiRef.current;
      const primitive = drawingsPrimitiveRef.current;
      if (!chart || !primitive) return false;

      const pt = getLocalPoint(clientX, clientY);
      const hit = primitive.hitTestDrawing(pt, isTouch);
      if (!hit) {
        if (selectedDrawingIdRef.current !== null) {
          setSelectedDrawingId(null);
        }
        return false;
      }

      const drawing = drawingsRef.current.find((d) => d.id === hit.drawingId);
      const projectedPts = primitive.getProjectedPoints(hit.drawingId);
      if (!drawing || !projectedPts || projectedPts.length !== drawing.points.length) {
        return false;
      }

      event.stopPropagation();
      if (event.cancelable) {
        event.preventDefault();
      }

      lockChartGestures(chart);
      drag = {
        pointerId,
        isTouch,
        drawingId: hit.drawingId,
        mode: hit.kind,
        anchorIndex: hit.anchorIndex,
        startScreen: pt,
        startAnchors: drawing.points.map((a) => ({ ...a })),
        startProjectedPts: projectedPts,
        moved: false,
        workingDrawings: drawingsRef.current.slice(),
      };
      isDraggingDrawingRef.current = true;
      hoverDrawingTargetRef.current = hit;
      setSelectedDrawingId(hit.drawingId);
      setCursorForHit(hit, true);

      primitive.updateProps(
        {
          selectedDrawingId: hit.drawingId,
          hoveredTarget: hit,
        },
        true
      );
      return true;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      // Avoid double-locking when touchstart already grabbed the drawing
      if (event.pointerType === 'touch' && drag?.isTouch) return;
      // Ignore clicks originating from UI buttons/overlays above chart canvas
      const target = event.target as HTMLElement | null;
      if (target && target.closest('button, input, select, a, [data-testid="chart-drawing-status-bar"]')) {
        return;
      }
      const started = startDragIfHit(
        event.clientX,
        event.clientY,
        event.pointerType === 'touch',
        event.pointerId,
        event
      );
      if (!started && !drag) {
        unlockChartGestures();
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (drag) {
        if (drag.isTouch && event.pointerType === 'touch') return;
        if (drag.pointerId !== null && event.pointerId !== drag.pointerId) return;
        event.stopPropagation();
        if (event.cancelable) event.preventDefault();
        updateDragAt(getLocalPoint(event.clientX, event.clientY));
        return;
      }
      if (event.pointerType === 'touch' || activeDrawingToolRef.current !== null) return;
      const primitive = drawingsPrimitiveRef.current;
      if (!primitive) return;
      const pt = getLocalPoint(event.clientX, event.clientY);
      const hit = primitive.hitTestDrawing(pt, false);
      if (!sameHit(hit, hoverDrawingTargetRef.current)) {
        hoverDrawingTargetRef.current = hit;
        setCursorForHit(hit, false);
        primitive.updateProps({ hoveredTarget: hit }, true);
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!drag) return;
      if (drag.isTouch && event.pointerType === 'touch') return;
      if (drag.pointerId !== null && event.pointerId !== drag.pointerId) return;
      finishDrag(false);
    };

    const onPointerCancel = (event: PointerEvent) => {
      if (!drag) return;
      if (drag.pointerId !== null && event.pointerId !== drag.pointerId) return;
      finishDrag(true);
    };

    const onPointerLeave = () => {
      if (drag || !hoverDrawingTargetRef.current) return;
      hoverDrawingTargetRef.current = null;
      setCursorForHit(null, false);
      drawingsPrimitiveRef.current?.updateProps({ hoveredTarget: null }, true);
    };

    // Guard touchstart/touchmove so dragging a drawing dot works smoothly on mobile,
    // while ANY 2-finger pinch-zoom immediately cancels drag and unlocks the chart!
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length >= 2) {
        if (drag) {
          finishDrag(true);
        } else {
          unlockChartGestures(true);
        }
        return;
      }
      if (event.touches.length !== 1 || drag) return;
      const target = event.target as HTMLElement | null;
      if (target && target.closest('button, input, select, a, [data-testid="chart-drawing-status-bar"]')) {
        return;
      }
      const touch = event.touches[0];
      const started = startDragIfHit(touch.clientX, touch.clientY, true, null, event);
      if (!started && !drag) {
        unlockChartGestures();
      }
    };

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length >= 2) {
        if (drag) {
          finishDrag(true);
        }
        return;
      }
      if (!drag || !drag.isTouch || event.touches.length !== 1) return;
      event.stopPropagation();
      if (event.cancelable) event.preventDefault();
      const touch = event.touches[0];
      updateDragAt(getLocalPoint(touch.clientX, touch.clientY));
    };

    const onTouchEnd = () => {
      if (!drag || !drag.isTouch) return;
      finishDrag(false);
    };

    const onSafetyRelease = () => {
      if (drag) {
        finishDrag(true);
      } else {
        unlockChartGestures();
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        onSafetyRelease();
      }
    };

    container.addEventListener('pointerdown', onPointerDown, { capture: true });
    container.addEventListener('pointermove', onPointerMove, { capture: true });
    container.addEventListener('pointerleave', onPointerLeave);
    container.addEventListener('touchstart', onTouchStart, { capture: true, passive: false });
    container.addEventListener('contextmenu', onSafetyRelease, { capture: true });
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
    window.addEventListener('pointerup', onPointerUp, { capture: true });
    window.addEventListener('pointercancel', onPointerCancel, { capture: true });
    window.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
    window.addEventListener('touchend', onTouchEnd, { capture: true });
    window.addEventListener('touchcancel', onTouchEnd, { capture: true });
    window.addEventListener('blur', onSafetyRelease);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      if (drag) {
        finishDrag(true);
      } else {
        unlockChartGestures();
      }
      container.style.cursor = '';
      container.removeEventListener('pointerdown', onPointerDown, { capture: true });
      container.removeEventListener('pointermove', onPointerMove, { capture: true });
      container.removeEventListener('pointerleave', onPointerLeave);
      container.removeEventListener('touchstart', onTouchStart, { capture: true });
      container.removeEventListener('contextmenu', onSafetyRelease, { capture: true });
      window.removeEventListener('pointermove', onPointerMove, { capture: true });
      window.removeEventListener('pointerup', onPointerUp, { capture: true });
      window.removeEventListener('pointercancel', onPointerCancel, { capture: true });
      window.removeEventListener('touchmove', onTouchMove, { capture: true });
      window.removeEventListener('touchend', onTouchEnd, { capture: true });
      window.removeEventListener('touchcancel', onTouchEnd, { capture: true });
      window.removeEventListener('blur', onSafetyRelease);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [screenToAnchor, setDrawings]);

  const handleSelectDrawingTool = useCallback((tool: DrawingToolType) => {
    capturePointersRef.current.clear();
    captureStrokeRef.current = null;
    draftAnchorsRef.current = [];
    setActiveDrawingTool(tool);
    setDraftAnchors([]);
    activePreviewPointRef.current = null;
    hoverDrawingTargetRef.current = null;
    drawingsPrimitiveRef.current?.updateProps(
      { activePreview: null, hoveredTarget: null },
      true
    );
    setDrawingMenuOpen(false);
    setMobileToolsOpen(false);
    setSelectedDrawingId(null);
    setShowQuickTfMenu(false);
  }, []);

  const handleDeleteDrawing = useCallback(
    (id: string) => {
      setDrawings((prev) => {
        const next = prev.filter((item) => item.id !== id);
        saveDrawingsForSymbol(selectedSymbol, next);
        return next;
      });
      setSelectedDrawingId((prev) => (prev === id ? null : prev));
    },
    [selectedSymbol, setDrawings]
  );

  const handleClearDrawings = useCallback(() => {
    setDrawings([]);
    saveDrawingsForSymbol(selectedSymbol, []);
    setDraftAnchors([]);
    activePreviewPointRef.current = null;
    drawingsPrimitiveRef.current?.updateProps({ activePreview: null, hoveredTarget: null }, true);
    setSelectedDrawingId(null);
  }, [selectedSymbol, setDrawings]);

  const commitDrawingPoint = useCallback(
    (tool: DrawingToolType, anchor: DrawingAnchor, previewPt?: ScreenPoint) => {
      const toolDef = DRAWING_TOOL_MAP[tool];
      const nextAnchors = [...draftAnchorsRef.current, anchor];

      if (nextAnchors.length >= toolDef.requiredPoints) {
        const newDrawing: ChartDrawing = {
          id: `drw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: tool,
          points: nextAnchors.slice(0, toolDef.requiredPoints),
          color: toolDef.defaultColor,
          createdAt: Date.now(),
        };
        setDrawings((prev) => {
          const next = [...prev, newDrawing];
          saveDrawingsForSymbol(selectedSymbolRef.current, next);
          return next;
        });
        draftAnchorsRef.current = [];
        setDraftAnchors([]);
        activePreviewPointRef.current = null;
        drawingsPrimitiveRef.current?.updateProps({ activePreview: null }, true);
        setActiveDrawingTool(null);
        setSelectedDrawingId(newDrawing.id);
      } else {
        draftAnchorsRef.current = nextAnchors;
        setDraftAnchors(nextAnchors);
        if (previewPt) {
          pushActivePreview(previewPt);
        }
      }
    },
    [pushActivePreview, setDrawings]
  );

  const handleCapturePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const tool = activeDrawingToolRef.current;
      if (!tool) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;

      capturePointersRef.current.add(event.pointerId);
      if (capturePointersRef.current.size >= 2) {
        if (captureStrokeRef.current) {
          captureStrokeRef.current.cancelled = true;
        }
        pushActivePreview(null);
        return;
      }

      if (event.cancelable) event.preventDefault();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic events without capture support
      }

      const rect = event.currentTarget.getBoundingClientRect();
      const pt: ScreenPoint = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
      const anchor = screenToAnchor(pt);
      if (!anchor) return;

      captureStrokeRef.current = {
        pointerId: event.pointerId,
        tool,
        startPt: pt,
        startAnchor: anchor,
        committedStart: false,
        cancelled: false,
      };
      pushActivePreview(pt);
    },
    [pushActivePreview, screenToAnchor]
  );

  const handleCapturePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (capturePointersRef.current.size >= 2) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const pt: ScreenPoint = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };

      const stroke = captureStrokeRef.current;
      if (stroke && !stroke.cancelled && stroke.pointerId === event.pointerId) {
        const toolDef = DRAWING_TOOL_MAP[stroke.tool];
        if (
          toolDef.requiredPoints >= 2 &&
          !stroke.committedStart &&
          draftAnchorsRef.current.length === 0 &&
          Math.hypot(pt.x - stroke.startPt.x, pt.y - stroke.startPt.y) >= 12
        ) {
          stroke.committedStart = true;
          draftAnchorsRef.current = [stroke.startAnchor];
          setDraftAnchors([stroke.startAnchor]);
        }
      }
      pushActivePreview(pt);
    },
    [pushActivePreview]
  );

  const handleCapturePointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      capturePointersRef.current.delete(event.pointerId);
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore
      }
      const stroke = captureStrokeRef.current;
      if (!stroke || stroke.pointerId !== event.pointerId) return;
      captureStrokeRef.current = null;
      if (stroke.cancelled) return;

      const rect = event.currentTarget.getBoundingClientRect();
      const pt: ScreenPoint = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
      const anchor = screenToAnchor(pt) ?? stroke.startAnchor;
      commitDrawingPoint(stroke.tool, anchor, pt);
    },
    [commitDrawingPoint, screenToAnchor]
  );

  const handleCapturePointerCancel = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      capturePointersRef.current.delete(event.pointerId);
      const stroke = captureStrokeRef.current;
      if (stroke && stroke.pointerId === event.pointerId) {
        if (stroke.committedStart) {
          draftAnchorsRef.current = [];
          setDraftAnchors([]);
        }
        captureStrokeRef.current = null;
      }
      pushActivePreview(null);
    },
    [pushActivePreview]
  );

  const renderChartStyleIcon = (style: ChartStyle, className = 'w-4 h-4') => {
    if (style === 'area') {
      return (
        <svg viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
          <path
            d="M2 13L6.2 8.8L9.6 11.2L15.5 4.8V15H2V13Z"
            fill="currentColor"
            fillOpacity="0.32"
          />
          <path
            d="M2 13L6.2 8.8L9.6 11.2L15.5 4.8"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    }
    if (style === 'bars') {
      return (
        <svg viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
          <path
            d="M5.5 3.5V14.5M3.2 8H5.5M5.5 11H7.8M12.5 4.5V13.5M10.2 10.5H12.5M12.5 6.5H14.8"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      );
    }
    if (style === 'heiken_ashi') {
      return (
        <svg viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
          <path d="M5.5 3V5.5M5.5 12.5V15M12.5 2.5V4.5M12.5 10.5V13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <rect x="3.5" y="5.5" width="4" height="7" rx="0.8" fill="currentColor" />
          <rect x="10.5" y="4.5" width="4" height="6" rx="0.8" fill="currentColor" fillOpacity="0.85" />
        </svg>
      );
    }
    return (
      <svg viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
        <path d="M5.5 3V5.5M5.5 11.5V14.5M12.5 4.5V7M12.5 13V15.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <rect x="3.6" y="5.5" width="3.8" height="6" rx="0.8" fill="currentColor" />
        <rect x="10.6" y="7" width="3.8" height="6" rx="0.8" stroke="currentColor" strokeWidth="1.4" fill="currentColor" fillOpacity="0.25" />
      </svg>
    );
  };

  const chartStyleOptions: { id: ChartStyle; label: string }[] = [
    { id: 'area', label: 'Area' },
    { id: 'candles', label: 'Candles' },
    { id: 'bars', label: 'Bars' },
    { id: 'heiken_ashi', label: 'Heiken Ashi' },
  ];

  const chartSectionBg =
    themeTemplate === 'light'
      ? 'bg-[#f8fafc]'
      : themeTemplate === 'twilight'
        ? 'bg-[#161e2e]'
        : 'bg-[#030508]';
  const chartCanvasBg =
    themeTemplate === 'light'
      ? 'bg-[#f8fafc]'
      : themeTemplate === 'twilight'
        ? 'bg-gradient-to-b from-[#172033] to-[#131a29]'
        : 'bg-[#030508] shadow-[inset_0_2px_22px_rgba(0,0,0,0.95),inset_0_0_60px_rgba(0,0,0,0.7)]';

  return (
    <section
      aria-label="Interactive Market Chart"
      className={`flex-1 min-h-[250px] md:min-h-[280px] lg:min-h-0 flex flex-col relative ${chartSectionBg}`}
    >
      {/* Full-Height Chart Canvas Area */}
      <div
        className={`relative flex-1 min-h-[240px] md:min-h-[280px] overflow-hidden ${chartCanvasBg}`}
      >
        {/* User-uploaded Chart Background Image */}
        {safeChartBgImage && (
          <img
            src={safeChartBgImage}
            alt=""
            aria-hidden="true"
            data-testid="trading-chart-bg-image"
            className="pointer-events-none select-none absolute inset-0 w-full h-full object-cover object-center z-0 transition-opacity duration-300"
            style={{ opacity: Math.max(0.1, Math.min(1, chartBgOpacity)) }}
          />
        )}

        {/* Sleek Black 3D HD Studio Backdrop (default dark theme only when no custom photo is active) */}
        {!safeChartBgImage && !isLightTheme && themeTemplate !== 'twilight' && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none select-none absolute inset-0 z-0"
              style={{
                background:
                  'radial-gradient(ellipse 74% 60% at 50% 42%, rgba(16, 27, 46, 0.72) 0%, rgba(7, 10, 17, 0.94) 58%, #020305 100%)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none select-none absolute -top-24 right-[8%] w-[440px] h-[300px] rounded-full blur-[110px] z-0"
              style={{
                background: 'radial-gradient(circle, rgba(0, 200, 83, 0.075) 0%, transparent 72%)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none select-none absolute -bottom-24 left-[10%] w-[460px] h-[300px] rounded-full blur-[120px] z-0"
              style={{
                background: 'radial-gradient(circle, rgba(56, 189, 248, 0.065) 0%, transparent 72%)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none select-none absolute inset-x-0 bottom-0 h-[42%] overflow-hidden z-0"
              style={{
                maskImage:
                  'linear-gradient(to top, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0.22) 52%, transparent 100%)',
                WebkitMaskImage:
                  'linear-gradient(to top, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0.22) 52%, transparent 100%)',
              }}
            >
              <div
                className="w-[140%] -ml-[20%] h-[200%] origin-bottom"
                style={{
                  transform: 'perspective(560px) rotateX(68deg)',
                  backgroundImage:
                    'linear-gradient(to right, rgba(56, 189, 248, 0.075) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.085) 1px, transparent 1px)',
                  backgroundSize: '48px 36px',
                }}
              />
            </div>
          </>
        )}

        {/* Subtle, non-distracting background watermark (opacity 0.045) */}
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute inset-0 flex items-center justify-center z-0 opacity-[0.045]"
        >
          <div className="text-center">
            <div className={`text-6xl sm:text-8xl font-black tracking-[0.2em] drop-shadow-[0_6px_18px_rgba(0,0,0,0.85)] ${isLightTheme ? 'text-slate-900' : 'text-slate-200'}`}>
              {accountMode}
            </div>
            <div className={`text-xs sm:text-sm font-mono uppercase tracking-[0.28em] mt-1 ${isLightTheme ? 'text-slate-700' : 'text-slate-300'}`}>
              {currentAsset.pair} · {timeframe}
            </div>
          </div>
        </div>

        <div
          ref={chartContainerRef}
          data-testid="trading-chart-canvas"
          onPointerDown={() => {
            setMobileToolsOpen(false);
            setDrawingMenuOpen(false);
            setShowQuickTfMenu(false);
            setChartTypeMenuOpen(false);
            setShowPairInfo(false);
          }}
          className={`w-full h-full relative z-[1] touch-none select-none ${showOfficialTvWidget ? 'hidden' : 'block'}`}
        />

        {showOfficialTvWidget && isRealMarketSymbol(selectedSymbol) && (
          <div
            data-testid="tradingview-widget-container"
            className="absolute inset-0 z-[6] bg-[#05080d] flex flex-col"
          >
            <div className="px-3 py-1.5 bg-[#06090e] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-slate-200">
                TradingView Live Sync ·{' '}
                <span className="font-mono text-[#00e676]">{tvSymbol}</span>{' '}
                <span className="text-slate-400">
                  ({isSubMinuteTimeframe(timeframe) ? '1m sync' : timeframe})
                </span>
              </span>
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline text-slate-400">
                  Slow without VPN?
                </span>
                <button
                  type="button"
                  onClick={() => setChartViewMode('interactive')}
                  className="px-2.5 py-0.5 rounded-md bg-[#00c853]/15 hover:bg-[#00c853]/25 border border-[#00c853]/35 text-[#00e676] font-semibold cursor-pointer transition-colors"
                >
                  Use Fast Built-In Chart
                </button>
              </div>
            </div>
            <iframe
              key={`${selectedSymbol}-${timeframe}`}
              title={`TradingView Live Chart ${tvSymbol ?? selectedSymbol}`}
              data-testid="tradingview-widget-iframe"
              src={buildTradingViewWidgetUrl(selectedSymbol, timeframe)}
              className="w-full flex-1 border-0 bg-[#05080d]"
              referrerPolicy="no-referrer-when-downgrade"
            />
          </div>
        )}

        {/* Top-Left HUD: Desktop Floating Asset Card + Mobile Briefcase (0) + Live UTC Clock & PAIR INFORMATION */}
        {!showOfficialTvWidget && (
        <div className="absolute top-2.5 left-2.5 lg:top-3 lg:left-3 z-[20] flex flex-col items-start gap-2">
          {/* Desktop Floating Quotex Asset Card & Tools (hidden on mobile phones) */}
          <div
            data-testid="desktop-chart-toolbar"
            className="hidden lg:flex items-center gap-2"
          >
            <AssetSelector
              selectedSymbol={selectedSymbol}
              onSelectSymbol={onSelectSymbol}
              quotes={quotes}
              payouts={payouts}
              otcControls={otcControls}
              forexMarketOpen={forexMarketOpen}
              variant="compactCard"
            />

            <button
              type="button"
              data-testid="sr-toggle"
              aria-pressed={showSupportResistance}
              title="Toggle Support & Resistance lines"
              onClick={() => setShowSupportResistance((prev) => !prev)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold border transition-all cursor-pointer whitespace-nowrap ${
                isLightTheme
                  ? showSupportResistance
                    ? 'bg-white/95 border-slate-300 text-slate-900 shadow-md'
                    : 'bg-slate-100/95 hover:bg-slate-200 border-slate-300 text-slate-500 shadow-md'
                  : showSupportResistance
                    ? 'btn-3d-black text-white border-white/20'
                    : 'bg-[#080b10]/90 hover:bg-[#121721] border-white/[0.08] text-slate-400 shadow-lg'
              }`}
            >
              S/R
            </button>

            {isRealPair && tvSymbol && (
              <button
                type="button"
                data-testid="tv-live-sync-toggle"
                aria-pressed={showOfficialTvWidget}
                onClick={() =>
                  setChartViewMode((prev) =>
                    prev === 'interactive' ? 'tradingview' : 'interactive'
                  )
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shadow-md ${
                  showOfficialTvWidget
                    ? 'bg-[#2962ff]/20 border-[#2962ff]/60 text-[#60a5fa]'
                    : isLightTheme
                      ? 'bg-white/95 hover:bg-slate-100 border-slate-300 text-slate-800'
                      : 'bg-[#0e131b]/90 hover:bg-[#171e2b] border-white/[0.09] text-slate-200'
                }`}
              >
                <CandlestickChart className="w-3.5 h-3.5 text-[#2962ff]" aria-hidden="true" />
                <span>TradingView Live Sync</span>
              </button>
            )}

            <span
              data-testid="chart-feed-source"
              className={`px-2 py-1 rounded-md border text-[10px] font-mono font-semibold ${
                isRealPair
                  ? forexMarketOpen
                    ? isLightTheme
                      ? 'border-emerald-500/45 bg-emerald-50 text-emerald-700'
                      : 'border-[#089981]/40 bg-[#089981]/15 text-[#2dd4bf]'
                    : isLightTheme
                      ? 'border-rose-400/50 bg-rose-50 text-rose-700'
                      : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                  : otcFeedMode === 'EXTERNAL_API_LIVE'
                    ? isLightTheme
                      ? 'border-emerald-500/45 bg-emerald-50 text-emerald-700'
                      : 'border-[#00c853]/40 bg-[#00c853]/15 text-[#00e676]'
                    : isLightTheme
                      ? 'border-amber-500/45 bg-amber-100 text-amber-800'
                      : 'border-amber-400/30 bg-amber-400/10 text-amber-300'
              }`}
            >
              {isRealPair
                ? forexMarketOpen
                  ? `REAL · ${tvSymbol ?? 'FX'}`
                  : 'Weekend Closed'
                : otcFeedMode === 'EXTERNAL_API_LIVE'
                  ? 'OTC · API'
                  : 'OTC · 24/7'}
            </span>
          </div>

          <div className="flex items-start gap-2.5">
            {/* Mobile Top-Left 3-Dot Tools Stack & Briefcase (matches Quotex mobile layout) */}
            <div className="lg:hidden flex flex-col items-start gap-1.5 relative">
              <button
                type="button"
                data-testid="mobile-chart-tools-btn"
                aria-label={mobileToolsOpen ? 'Close chart tools menu' : 'Open chart tools menu'}
                aria-expanded={mobileToolsOpen}
                onClick={() => {
                  setMobileToolsOpen((prev) => {
                    const next = !prev;
                    if (!next) {
                      setDrawingMenuOpen(false);
                      setShowQuickTfMenu(false);
                      setChartTypeMenuOpen(false);
                    }
                    return next;
                  });
                  setShowPairInfo(false);
                }}
                className={`relative w-9 h-9 rounded-[9px] border flex items-center justify-center shadow-lg cursor-pointer transition-colors shrink-0 ${
                  mobileToolsOpen
                    ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                    : isLightTheme
                      ? 'bg-white/95 hover:bg-slate-100 border-slate-300 text-slate-800'
                      : 'bg-[#262e3d]/95 hover:bg-[#313b4f] border-white/[0.12] text-white'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                {mobileToolsOpen && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#1a202c] border border-white/25 text-white flex items-center justify-center shadow"
                  >
                    <X className="w-2.5 h-2.5" />
                  </span>
                )}
              </button>

              {!mobileToolsOpen && onOpenMobileTrades && (
                <button
                  type="button"
                  onClick={onOpenMobileTrades}
                  data-testid="mobile-trades-bag-btn"
                  aria-label={`Open trade history, ${mobileTradesCount ?? activeTrades.length} active trades`}
                  className="relative w-9 h-9 rounded-[9px] bg-[#262e3d]/95 hover:bg-[#313b4f] border border-white/[0.12] text-white flex items-center justify-center shadow-lg cursor-pointer transition-colors shrink-0"
                >
                  <Briefcase className="w-4 h-4 text-slate-100" aria-hidden="true" />
                  <span
                    data-testid="mobile-trades-bag-count"
                    className="absolute -top-1.5 -right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#0284c7] border border-[#0b0e11] text-[10px] font-mono tabular-nums font-bold text-white flex items-center justify-center shadow"
                  >
                    {mobileTradesCount ?? activeTrades.length}
                  </span>
                </button>
              )}

              {mobileToolsOpen && (
                <div
                  data-testid="mobile-chart-tools-menu"
                  className="flex flex-col items-start gap-1.5 z-[25]"
                >
                  {/* 1. Pen / Drawing Tools */}
                  <div className="relative">
                    <button
                      type="button"
                      data-testid="mobile-chart-pen-btn"
                      aria-label="Chart drawing tools"
                      aria-expanded={drawingMenuOpen}
                      onClick={() => {
                        setDrawingMenuOpen((prev) => !prev);
                        setShowQuickTfMenu(false);
                        setChartTypeMenuOpen(false);
                      }}
                      className={`w-9 h-9 rounded-[9px] border flex items-center justify-center shadow-lg cursor-pointer transition-colors ${
                        drawingMenuOpen || activeDrawingTool !== null
                          ? 'bg-white border-white text-[#1e2433]'
                          : 'bg-[#262e3d]/95 hover:bg-[#313b4f] border-white/[0.12] text-white'
                      }`}
                    >
                      <Pencil className="w-4 h-4" aria-hidden="true" />
                    </button>

                    {drawingMenuOpen && (
                      <div
                        data-testid="mobile-drawings-menu"
                        className="absolute left-11 top-0 w-48 max-h-[min(320px,calc(100vh-240px))] overflow-y-auto rounded-xl bg-[#252b38] border border-white/[0.14] p-1.5 shadow-2xl z-30"
                      >
                        <div className="space-y-0.5">
                          {DRAWING_TOOLS.map((tool) => {
                            const isSelectedTool = activeDrawingTool === tool.id;
                            return (
                              <button
                                key={`mob-${tool.id}`}
                                type="button"
                                data-testid={`mobile-drawing-tool-${tool.id}`}
                                onClick={() => handleSelectDrawingTool(tool.id)}
                                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-semibold text-left transition-colors cursor-pointer ${
                                  isSelectedTool
                                    ? 'bg-[#363f52] text-white'
                                    : 'text-slate-100 hover:bg-white/[0.08]'
                                }`}
                              >
                                <span>{tool.label}</span>
                                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                              </button>
                            );
                          })}
                        </div>
                        {drawings.length > 0 && (
                          <div className="mt-1.5 pt-1.5 border-t border-white/[0.08]">
                            <button
                              type="button"
                              data-testid="mobile-clear-drawings-btn"
                              onClick={() => {
                                handleClearDrawings();
                                setDrawingMenuOpen(false);
                                setMobileToolsOpen(false);
                              }}
                              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                            >
                              <span>Clear Drawings ({drawings.length})</span>
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 2. Timeframe Selector */}
                  <div className="relative">
                    <button
                      type="button"
                      data-testid="mobile-chart-tf-btn"
                      aria-label="Chart candle timeframe"
                      aria-expanded={showQuickTfMenu}
                      onClick={() => {
                        setShowQuickTfMenu((prev) => !prev);
                        setDrawingMenuOpen(false);
                        setChartTypeMenuOpen(false);
                      }}
                      className={`w-9 h-9 rounded-[9px] border ${
                        timeframe.length >= 3 ? 'text-[10.5px]' : 'text-[12px]'
                      } font-mono font-bold flex items-center justify-center shadow-lg cursor-pointer transition-colors ${
                        showQuickTfMenu
                          ? 'bg-white border-white text-[#1e2433]'
                          : 'bg-[#262e3d]/95 hover:bg-[#313b4f] border-white/[0.12] text-white'
                      }`}
                    >
                      {timeframe}
                    </button>

                    {showQuickTfMenu && (
                      <div
                        data-testid="mobile-timeframe-menu"
                        className="absolute left-11 -top-12 w-[236px] rounded-[10px] bg-[#1c202a] border border-white/[0.08] p-2.5 shadow-[0_14px_32px_rgba(0,0,0,0.58)] z-30"
                      >
                        <div className="grid grid-cols-4 gap-1">
                          {TIMEFRAME_OPTIONS.map((tf) => {
                            const active = timeframe === tf.value;
                            return (
                              <button
                                key={`mob-tf-${tf.value}`}
                                type="button"
                                data-testid={`mobile-timeframe-option-${tf.value}`}
                                onClick={() => {
                                  onChangeTimeframe(tf.value);
                                  setShowQuickTfMenu(false);
                                  setMobileToolsOpen(false);
                                }}
                                className={`h-9 rounded-[6px] text-[13px] font-semibold tracking-tight flex items-center justify-center transition-colors cursor-pointer ${
                                  active
                                    ? 'text-[#5b6476] hover:bg-white/[0.04]'
                                    : 'text-white hover:bg-white/[0.08]'
                                }`}
                              >
                                {tf.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 3. Chart Candle Type Selector */}
                  <div className="relative">
                    <button
                      type="button"
                      data-testid="mobile-chart-style-btn"
                      aria-label="Chart candle type"
                      aria-expanded={chartTypeMenuOpen}
                      onClick={() => {
                        setChartTypeMenuOpen((prev) => !prev);
                        setDrawingMenuOpen(false);
                        setShowQuickTfMenu(false);
                      }}
                      className={`w-9 h-9 rounded-[9px] border flex items-center justify-center shadow-lg cursor-pointer transition-colors ${
                        chartTypeMenuOpen
                          ? 'bg-white border-white text-[#1e2433]'
                          : 'bg-[#262e3d]/95 hover:bg-[#313b4f] border-white/[0.12] text-white'
                      }`}
                    >
                      {renderChartStyleIcon(chartStyle, 'w-4 h-4')}
                    </button>

                    {chartTypeMenuOpen && (
                      <div
                        data-testid="mobile-chart-type-menu"
                        role="menu"
                        aria-label="Mobile chart candle styles"
                        className="absolute left-11 top-0 w-44 rounded-xl bg-[#252b38] border border-white/[0.14] p-1.5 shadow-2xl z-30 flex flex-col gap-0.5"
                      >
                        {chartStyleOptions.map((option) => {
                          const isActiveStyle = chartStyle === option.id;
                          return (
                            <button
                              key={`mob-style-${option.id}`}
                              type="button"
                              role="menuitemradio"
                              aria-checked={isActiveStyle}
                              data-testid={`mobile-chart-style-${option.id}`}
                              onClick={() => {
                                handleSelectChartStyle(option.id);
                                setChartTypeMenuOpen(false);
                                setMobileToolsOpen(false);
                              }}
                              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-semibold text-left transition-colors cursor-pointer ${
                                isActiveStyle
                                  ? 'text-slate-300 bg-white/[0.08]'
                                  : 'text-white hover:bg-white/[0.08]'
                              }`}
                            >
                              {renderChartStyleIcon(
                                option.id,
                                `w-4 h-4 shrink-0 ${isActiveStyle ? 'text-slate-300' : 'text-white'}`
                              )}
                              <span>{option.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* 4. Crosshair / Magnet Toggle */}
                  <button
                    type="button"
                    data-testid="mobile-chart-crosshair-btn"
                    aria-label="Toggle crosshair"
                    aria-pressed={crosshairMagnet}
                    onClick={() => {
                      setCrosshairMagnet((prev) => !prev);
                      setMobileToolsOpen(false);
                    }}
                    className={`w-9 h-9 rounded-[9px] border flex items-center justify-center shadow-lg cursor-pointer transition-colors ${
                      crosshairMagnet
                        ? 'bg-[#262e3d]/95 hover:bg-[#313b4f] border-white/[0.12] text-white'
                        : 'bg-[#181e29]/95 border-white/[0.06] text-slate-500'
                    }`}
                  >
                    {crosshairMagnet ? (
                      <Crosshair className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <RotateCcw className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>

                  {/* 5. Support & Resistance Toggle */}
                  <button
                    type="button"
                    data-testid="mobile-chart-sr-btn"
                    aria-label="Toggle Support and Resistance lines"
                    aria-pressed={showSupportResistance}
                    onClick={() => {
                      setShowSupportResistance((prev) => !prev);
                      setMobileToolsOpen(false);
                    }}
                    className={`w-9 h-8 rounded-[8px] border text-[10px] font-mono font-bold flex items-center justify-center shadow-lg cursor-pointer transition-colors ${
                      showSupportResistance
                        ? 'bg-[#262e3d]/95 hover:bg-[#313b4f] border-sky-400/35 text-sky-300'
                        : 'bg-[#181e29]/95 border-white/[0.06] text-slate-500'
                    }`}
                  >
                    S/R
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-col items-start gap-1 md:gap-1.5">
              <div className="flex items-center gap-1.5 text-[10px] md:text-[11px] font-mono tabular-nums select-none">
                <span
                  className={`w-1.5 h-1.5 rounded-full pointer-events-none ${
                    isRealWeekendClosed ? 'bg-rose-400' : 'bg-[#089981]'
                  }`}
                  aria-hidden="true"
                />
                <span
                  ref={clockTextRef}
                  className={`font-semibold pointer-events-none ${
                    isLightTheme ? 'text-slate-800' : 'text-slate-100'
                  }`}
                >
                  {formatTimeWithOffset(Date.now() + clockOffsetMs, timezoneOffsetMinutes, true)}
                </span>
                <span className={`pointer-events-none ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>
                  {clockZoneLabel}
                </span>

                {/* Compact circular (i) button on mobile matching Quotex screenshot */}
                <button
                  type="button"
                  data-testid="mobile-pair-info-btn"
                  aria-label="Pair information"
                  onClick={() => setShowPairInfo((prev) => !prev)}
                  className={`lg:hidden w-5 h-5 rounded-full border flex items-center justify-center cursor-pointer transition-colors ml-0.5 ${
                    isLightTheme
                      ? 'bg-sky-50 hover:bg-sky-100 border-sky-300 text-sky-700'
                      : 'bg-[#2563eb]/20 hover:bg-[#2563eb]/35 border-[#3b82f6]/45 text-[#60a5fa]'
                  }`}
                >
                  <Info className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowPairInfo((prev) => !prev)}
                  className={`hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-bold tracking-wider uppercase cursor-pointer transition-colors ${
                    isLightTheme
                      ? 'bg-sky-50 hover:bg-sky-100 border-sky-300 text-sky-700'
                      : 'bg-[#1a2942]/85 hover:bg-[#1e3150] border-blue-500/25 text-[#3b82f6]'
                  }`}
                >
                  <Info className={`w-3.5 h-3.5 ${isLightTheme ? 'text-sky-600' : 'text-[#3b82f6]'}`} aria-hidden="true" />
                  PAIR INFORMATION
                </button>

            {showPairInfo && (
              <div className={`mt-1.5 w-56 md:w-60 rounded-lg border p-2.5 shadow-xl text-xs space-y-1.5 ${
                isLightTheme
                  ? 'bg-white/95 border-slate-200 text-slate-800'
                  : 'bg-[#141b24]/95 border-white/[0.1] text-slate-200'
              }`}>
                <div className={`flex items-center justify-between font-bold ${isLightTheme ? 'text-slate-900' : 'text-white'}`}>
                  <span>{currentAsset.pair}</span>
                  <span className="text-[#00c853] font-mono">{currentPayout}%</span>
                </div>
                <div className={`flex items-center justify-between text-[11px] ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>
                  <span>Feed Type</span>
                  <span className={`font-mono ${isLightTheme ? 'text-slate-800' : 'text-slate-200'}`}>
                    {isRealPair
                      ? `Real Market (${tvSymbol ?? 'FX'})`
                      : otcFeedMode === 'EXTERNAL_API_LIVE'
                        ? 'Quotex OTC API'
                        : 'OTC 24/7'}
                  </span>
                </div>
                <div className={`flex items-center justify-between text-[11px] ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>
                  <span>Precision</span>
                  <span className={`font-mono ${isLightTheme ? 'text-slate-800' : 'text-slate-200'}`}>
                    {currentAsset.decimals} decimals
                  </span>
                </div>
                <div className={`flex items-center justify-between text-[11px] ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>
                  <span>Live Quote</span>
                  <span className={`font-mono tabular-nums ${isLightTheme ? 'text-slate-800' : 'text-slate-200'}`}>
                    {livePrice > 0 ? formatAssetPrice(livePrice, selectedSymbol) : '—'}
                  </span>
                </div>
              </div>
            )}
              </div>
            </div>
          </div>
        </div>
        )}

        {/* Bottom-Center Desktop Zoom Controls (- | +) matching Quotex reference */}
        {!showOfficialTvWidget && (
          <div
            data-testid="chart-zoom-controls"
            className={`hidden lg:inline-flex items-center absolute bottom-7 2xl:bottom-9 left-1/2 -translate-x-1/2 z-[16] border rounded-lg overflow-hidden ${
              isLightTheme
                ? 'bg-white/95 border-slate-300 shadow-md'
                : 'btn-3d-black'
            }`}
          >
            <button
              type="button"
              onClick={() => handleZoomStep('out')}
              aria-label="Zoom out chart"
              title="Zoom out"
              className={`w-6 h-6 2xl:w-7 2xl:h-7 flex items-center justify-center transition-colors cursor-pointer border-r ${
                isLightTheme
                  ? 'text-slate-600 hover:text-slate-950 hover:bg-slate-100 border-slate-200'
                  : 'text-slate-300 hover:text-white hover:bg-white/[0.08] border-white/[0.08]'
              }`}
            >
              <Minus className="w-3 2xl:w-3.5 h-3 2xl:h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => handleZoomStep('in')}
              aria-label="Zoom in chart"
              title="Zoom in"
              className={`w-6 h-6 2xl:w-7 2xl:h-7 flex items-center justify-center transition-colors cursor-pointer ${
                isLightTheme
                  ? 'text-slate-600 hover:text-slate-950 hover:bg-slate-100'
                  : 'text-slate-300 hover:text-white hover:bg-white/[0.08]'
              }`}
            >
              <Plus className="w-3 2xl:w-3.5 h-3 2xl:h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Bottom-Left Floating Controls (Desktop Only — on mobile moved inside top-left 3-dot menu for clean chart bottom) */}
        {!showOfficialTvWidget && (
        <div className="hidden lg:flex absolute left-3 bottom-7 2xl:left-3.5 2xl:bottom-8 z-[15] flex-col gap-1 2xl:gap-1.5">
          <div className="relative">
            <button
              type="button"
              data-testid="chart-pen-tool-btn"
              onClick={() => {
                setDrawingMenuOpen((prev) => !prev);
                setShowQuickTfMenu(false);
                setChartTypeMenuOpen(false);
              }}
              title="Drawing tools"
              aria-label="Chart drawing tools"
              aria-expanded={drawingMenuOpen}
              className={`w-9 h-9 2xl:w-10 2xl:h-10 rounded-[8px] border flex items-center justify-center transition-all cursor-pointer ${
                drawingMenuOpen || activeDrawingTool !== null
                  ? 'bg-white border-white text-[#1e2433] shadow-lg'
                  : isLightTheme
                    ? 'bg-white/95 hover:bg-slate-100 border-slate-300 text-slate-700 shadow-sm'
                    : 'btn-3d-black text-slate-200'
              }`}
            >
              <Pencil className="w-3.5 h-3.5 2xl:w-4 2xl:h-4" aria-hidden="true" />
            </button>

            {drawingMenuOpen && (
              <div
                data-testid="chart-drawings-menu"
                className="absolute left-11 2xl:left-12 bottom-0 w-48 max-h-[min(370px,calc(100vh-220px))] overflow-y-auto rounded-lg bg-[#1c212d] border border-white/[0.12] p-1.5 shadow-2xl z-30"
              >
                <div className="space-y-0.5">
                  {DRAWING_TOOLS.map((tool) => {
                    const isSelectedTool = activeDrawingTool === tool.id;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        data-testid={`drawing-tool-${tool.id}`}
                        onClick={() => handleSelectDrawingTool(tool.id)}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[12px] font-semibold text-left transition-colors cursor-pointer ${
                          isSelectedTool
                            ? 'bg-[#2b3344] text-white'
                            : 'text-slate-100 hover:bg-[#2a3142]'
                        }`}
                      >
                        <span>{tool.label}</span>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
                {drawings.length > 0 && (
                  <div className="mt-1.5 pt-1.5 border-t border-white/[0.08]">
                    <button
                      type="button"
                      data-testid="clear-all-drawings-btn"
                      onClick={() => {
                        handleClearDrawings();
                        setDrawingMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[11px] font-semibold text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                    >
                      <span>Clear Drawings ({drawings.length})</span>
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              data-testid="bottom-timeframe-toggle"
              onClick={() => {
                setShowQuickTfMenu((prev) => !prev);
                setDrawingMenuOpen(false);
                setChartTypeMenuOpen(false);
              }}
              title="Candle timeframe"
              aria-label="Quick candle timeframe"
              aria-expanded={showQuickTfMenu}
              className={`w-9 h-9 2xl:w-10 2xl:h-10 rounded-[8px] border ${
                timeframe.length >= 3 ? 'text-[10.5px] 2xl:text-[11.5px]' : 'text-[12px] 2xl:text-[13px]'
              } font-mono font-bold flex items-center justify-center transition-all cursor-pointer ${
                showQuickTfMenu
                  ? 'bg-white border-white text-[#1e2433] shadow-lg'
                  : isLightTheme
                    ? 'bg-white/95 hover:bg-slate-100 border-slate-300 text-slate-800 shadow-sm'
                    : 'btn-3d-black text-white'
              }`}
            >
              {timeframe}
            </button>
            {showQuickTfMenu && (
              <div
                data-testid="bottom-timeframe-menu"
                className="absolute left-11 2xl:left-12 bottom-0 w-[236px] rounded-[10px] bg-[#1c202a] border border-white/[0.08] p-2.5 shadow-[0_14px_32px_rgba(0,0,0,0.58)] z-20"
              >
                <div className="grid grid-cols-4 gap-1">
                  {TIMEFRAME_OPTIONS.map((tf) => {
                    const active = timeframe === tf.value;
                    return (
                      <button
                        key={`quick-${tf.value}`}
                        type="button"
                        data-testid={`bottom-timeframe-option-${tf.value}`}
                        onClick={() => {
                          onChangeTimeframe(tf.value);
                          setShowQuickTfMenu(false);
                        }}
                        className={`h-9 rounded-[6px] text-[13px] font-semibold tracking-tight flex items-center justify-center transition-colors cursor-pointer ${
                          active
                            ? 'text-[#5b6476] hover:bg-white/[0.04]'
                            : 'text-white hover:bg-white/[0.08]'
                        }`}
                      >
                        {tf.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Chart / Candle Type Selector (Area, Candles, Bars, Heiken Ashi) */}
          <div className="relative">
            <button
              type="button"
              data-testid="chart-type-toggle"
              onClick={() => {
                setChartTypeMenuOpen((prev) => !prev);
                setDrawingMenuOpen(false);
                setShowQuickTfMenu(false);
              }}
              title="Chart candle type"
              aria-label="Chart candle type"
              aria-expanded={chartTypeMenuOpen}
              className={`relative w-9 h-9 2xl:w-10 2xl:h-10 rounded-[8px] border flex items-center justify-center transition-all cursor-pointer ${
                chartTypeMenuOpen
                  ? 'bg-white border-white text-[#1e2433] shadow-lg'
                  : isLightTheme
                    ? 'bg-white/95 hover:bg-slate-100 border-slate-300 text-slate-700 shadow-sm'
                    : 'btn-3d-black text-slate-200'
              }`}
            >
              {renderChartStyleIcon(chartStyle, 'w-[17px] h-[17px] 2xl:w-[19px] 2xl:h-[19px]')}
              {chartTypeMenuOpen && (
                <span
                  aria-hidden="true"
                  className="absolute -right-[5px] top-1/2 -translate-y-1/2 w-2.5 h-2.5 bg-white rotate-45 rounded-[1px]"
                />
              )}
            </button>

            {chartTypeMenuOpen && (
              <div
                data-testid="chart-type-menu"
                role="menu"
                aria-label="Chart candle styles"
                className="absolute left-11 2xl:left-12 -bottom-9 w-44 rounded-xl bg-[#1c212d] border border-white/[0.12] p-1.5 shadow-2xl z-30 flex flex-col gap-0.5"
              >
                {chartStyleOptions.map((option) => {
                  const isActiveStyle = chartStyle === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isActiveStyle}
                      data-testid={`chart-style-${option.id}`}
                      onClick={() => {
                        handleSelectChartStyle(option.id);
                        setChartTypeMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-semibold text-left transition-colors cursor-pointer ${
                        isActiveStyle
                          ? 'text-slate-400 bg-white/[0.04]'
                          : 'text-white hover:bg-white/[0.08]'
                      }`}
                    >
                      {renderChartStyleIcon(
                        option.id,
                        `w-4 h-4 shrink-0 ${isActiveStyle ? 'text-slate-400' : 'text-white'}`
                      )}
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="chart-crosshair-toggle"
            onClick={() => setCrosshairMagnet((prev) => !prev)}
            title="Toggle crosshair"
            aria-label="Toggle crosshair"
            className={`w-9 h-9 2xl:w-10 2xl:h-10 rounded-[7px] border flex items-center justify-center transition-colors cursor-pointer shadow-sm ${
              crosshairMagnet
                ? isLightTheme
                  ? 'bg-white/95 hover:bg-slate-100 border-slate-300 text-slate-700'
                  : 'bg-[#222938]/90 hover:bg-[#2b3447] border-white/[0.09] text-slate-200'
                : 'bg-[#181e29]/90 border-white/[0.05] text-slate-500'
            }`}
          >
            {crosshairMagnet ? (
              <Crosshair className="w-3.5 h-3.5 2xl:w-4 2xl:h-4" aria-hidden="true" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5 2xl:w-4 2xl:h-4" aria-hidden="true" />
            )}
          </button>
        </div>
        )}

        {/* Bottom-Left Stacked OHLC Readout (Desktop Only — clean chart bottom on mobile) */}
        {!showOfficialTvWidget && displayBar && (
          <div
            data-testid="chart-ohlc-stack"
            className={`hidden lg:block pointer-events-none select-none absolute left-14 bottom-7 2xl:left-16 2xl:bottom-8 z-[4] text-[10px] 2xl:text-[10.5px] font-mono tabular-nums leading-[1.3] space-y-0.5 transition-opacity duration-100 ${
              chartTypeMenuOpen || drawingMenuOpen || showQuickTfMenu ? 'opacity-0' : 'opacity-100'
            } ${
              isLightTheme ? 'text-slate-800' : 'text-slate-200'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <span className={`w-10 ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>Open:</span>
              <span className="font-semibold">{formatAssetPrice(displayBar.open, selectedSymbol)}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className={`w-10 ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>Close:</span>
              <span className="font-semibold">{formatAssetPrice(displayBar.close, selectedSymbol)}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className={`w-10 ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>High:</span>
              <span className="font-semibold">{formatAssetPrice(displayBar.high, selectedSymbol)}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className={`w-10 ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>Low:</span>
              <span className="font-semibold">{formatAssetPrice(displayBar.low, selectedSymbol)}</span>
            </div>
          </div>
        )}

        {/* Active Drawing Tool Status Banner & Selected Drawing Controls */}
        {!showOfficialTvWidget && (activeDrawingTool || selectedDrawingId) && (
          <div
            data-testid="chart-drawing-status-bar"
            className="absolute top-12 lg:top-3 left-1/2 -translate-x-1/2 z-[22] flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#1c2230]/95 border border-sky-400/35 text-xs text-slate-100 shadow-xl whitespace-nowrap"
          >
            {activeDrawingTool ? (
              <>
                <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                <span className="font-semibold">
                  {DRAWING_TOOL_MAP[activeDrawingTool].requiredPoints === 1
                    ? `${DRAWING_TOOL_MAP[activeDrawingTool].label}: Tap or drag to place`
                    : `${DRAWING_TOOL_MAP[activeDrawingTool].label}: Tap/drag point ${Math.min(
                        draftAnchors.length + 1,
                        DRAWING_TOOL_MAP[activeDrawingTool].requiredPoints
                      )} of ${DRAWING_TOOL_MAP[activeDrawingTool].requiredPoints}`}
                </span>
                <button
                  type="button"
                  data-testid="cancel-drawing-tool-btn"
                  onClick={() => {
                    setActiveDrawingTool(null);
                    setDraftAnchors([]);
                    activePreviewPointRef.current = null;
                    drawingsPrimitiveRef.current?.updateProps({ activePreview: null }, true);
                  }}
                  aria-label="Cancel drawing tool"
                  className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] font-semibold cursor-pointer"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              </>
            ) : selectedDrawingId ? (
              <>
                <span className="font-semibold text-slate-200">Drag dot to move</span>
                <button
                  type="button"
                  data-testid="delete-selected-drawing-btn"
                  onClick={() => handleDeleteDrawing(selectedDrawingId)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 text-[11px] font-semibold cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                  <span>Delete</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDrawingId(null)}
                  aria-label="Deselect drawing"
                  className="p-0.5 rounded hover:bg-white/10 text-slate-400 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </>
            ) : null}
          </div>
        )}

        {/* Drawing Capture Overlay (active only when placing a new drawing tool) */}
        {!showOfficialTvWidget && activeDrawingTool && (
          <div
            data-testid="chart-drawing-capture"
            onPointerDown={handleCapturePointerDown}
            onPointerMove={handleCapturePointerMove}
            onPointerUp={handleCapturePointerUp}
            onPointerCancel={handleCapturePointerCancel}
            onPointerLeave={() => {
              if (!captureStrokeRef.current) pushActivePreview(null);
            }}
            className="absolute inset-0 z-[12] cursor-crosshair touch-none select-none"
          />
        )}

        {/* On-Chart Visual Overlay: Swing Extremes + Candle Countdown (Drawings & Active Entries drawn natively on Canvas Primitives) */}
        <div
          aria-hidden="true"
          data-active-entry-count={activeTradesForSymbol.length}
          data-drawing-count={drawings.length}
          className="pointer-events-none absolute inset-0 z-[3] overflow-hidden"
        >

          {/* Subtle Visible Swing Peak High & Trough Low Price Pills */}
          <div
            ref={swingHighBoxRef}
            style={{ display: 'none', left: 0, top: 0 }}
            className={`absolute border font-mono tabular-nums text-[10px] font-semibold px-1.5 py-0.5 rounded shadow-sm whitespace-nowrap will-change-transform ${
              isLightTheme
                ? 'bg-white/95 border-slate-300 text-slate-700'
                : 'bg-[#222938]/90 border-white/[0.06] text-slate-400'
            }`}
          >
            <span ref={swingHighTextRef} />
          </div>

          <div
            ref={swingLowBoxRef}
            style={{ display: 'none', left: 0, top: 0 }}
            className={`absolute border font-mono tabular-nums text-[10px] font-semibold px-1.5 py-0.5 rounded shadow-sm whitespace-nowrap will-change-transform ${
              isLightTheme
                ? 'bg-white/95 border-slate-300 text-slate-700'
                : 'bg-[#222938]/90 border-white/[0.06] text-slate-400'
            }`}
          >
            <span ref={swingLowTextRef} />
          </div>

          {/* Top Beginning / End of trade markers */}
          <div
            ref={beginLabelRef}
            style={{ display: 'none', left: 0 }}
            className={`absolute top-3 text-[10px] font-medium whitespace-nowrap will-change-transform ${
              isLightTheme ? 'text-slate-600' : 'text-slate-400/80'
            }`}
          />
          <div
            ref={endLabelRef}
            style={{ display: 'none', left: 0 }}
            className={`absolute top-3 text-[10px] font-medium whitespace-nowrap will-change-transform ${
              isLightTheme ? 'text-slate-600' : 'text-slate-400/80'
            }`}
          />

          {/* Quotex-style Active Candle Countdown Pill (00:37) */}
          <div
            ref={candleTimerBoxRef}
            data-testid="chart-candle-timer"
            style={{ display: 'none', left: 0, top: 0 }}
            className={`absolute z-[2] border font-mono tabular-nums text-[11px] font-bold px-1.5 py-0.5 rounded-[5px] shadow-md whitespace-nowrap will-change-transform ${
              isLightTheme
                ? 'bg-white/95 border-slate-300 text-slate-900'
                : 'bg-[#272f40]/95 border-white/[0.14] text-white'
            }`}
          >
            <span ref={candleTimerTextRef}>
              {formatCandleCountdown(
                getCandleRemainingSeconds(
                  latestBar?.time ?? null,
                  intervalSeconds,
                  Date.now() + clockOffsetMs
                )
              )}
            </span>
          </div>

          {/* Semantic test hooks for canvas-rendered active entries */}
          {activeTradesForSymbol.map((trade) => (
            <span
              key={trade.id}
              data-testid={`chart-entry-marker-${trade.id}`}
              data-entry-price={trade.entryPrice}
              data-direction={trade.direction}
              className="sr-only"
            />
          ))}
        </div>

        {/* Premium On-Chart Trade Profit Settlement Tickets (anchored to candle close) */}
        {!showOfficialTvWidget && !effectiveLoading && profitPopups.length > 0 && (
          <TradeProfitPopupLayer
            entries={profitPopups}
            isLightTheme={isLightTheme}
            onDismiss={dismissProfitPopup}
            onHoverChange={handleProfitHoverChange}
            registerDom={registerProfitDom}
          />
        )}

        {isScrolledBack && !effectiveLoading && (
          <button
            type="button"
            onClick={handleResetView}
            data-testid="chart-jump-live"
            className={`absolute right-20 bottom-9 z-[16] px-2.5 py-1 rounded-md border text-[11px] font-mono font-semibold shadow-lg cursor-pointer transition-colors ${
              isLightTheme
                ? 'bg-white/95 hover:bg-slate-100 border-slate-300 text-slate-800'
                : 'bg-[#18212d]/95 hover:bg-[#212d3d] border-white/[0.12] text-slate-100'
            }`}
          >
            Live ▸
          </button>
        )}

        {isOtcPaused && (
          <div className="absolute top-3 right-20 z-10 bg-[#ff1744]/18 border border-[#ff1744]/40 text-[#ff8fa3] text-xs font-semibold px-3 py-1.5 rounded-lg">
            {currentAsset.pair} is currently paused by admin.
          </div>
        )}

        {isRealWeekendClosed && !showOfficialTvWidget && (
          <div
            data-testid="real-market-weekend-banner"
            className="absolute top-3 right-20 z-10 flex items-center gap-2.5 bg-rose-500/18 border border-rose-400/40 text-rose-200 text-xs font-semibold px-3 py-1.5 rounded-lg shadow-lg"
          >
            <span>Market Closed (Weekend) — Switch to OTC</span>
            <button
              type="button"
              onClick={() => onSelectSymbol('EURUSD_OTC')}
              className="px-2 py-0.5 rounded bg-amber-400/20 hover:bg-amber-400/35 text-amber-200 font-bold cursor-pointer"
            >
              Switch to OTC
            </button>
          </div>
        )}

        {effectiveLoading && !showOfficialTvWidget && (
          <div
            className={`absolute inset-0 flex items-center justify-center z-10 ${
              isLightTheme ? 'bg-[#f8fafc]' : 'bg-[#090d12]'
            }`}
          >
            <div className={`text-xs font-medium ${isLightTheme ? 'text-slate-600' : 'text-slate-300'}`}>
              Loading {currentAsset.pair} market data...
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
