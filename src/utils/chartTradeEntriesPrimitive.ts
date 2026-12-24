import type {
  CanvasRenderingTarget2D,
} from 'fancy-canvas';
import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import type { ActiveTrade } from '../shared/trading';
import type { Candle } from './candles';
import {
  clampBarSpacing,
  computeCandleAnchorBarTime,
  estimateEntryPillWidth,
  formatEntryPillAmount,
  layoutHorizontalEntryPills,
  resolveTimeCoordinateStable,
  type OverlayBox,
} from './chartOverlay';

export interface ChartHudFrameSnapshot {
  paneWidth: number;
  paneHeight: number;
  latestBarX: number | null;
  livePriceY: number | null;
  barSpacing: number;
  maxEndX: number | null;
  hasEntries: boolean;
  collisionBoxes: OverlayBox[];
}

export interface TradeEntriesPrimitiveProps {
  trades: readonly ActiveTrade[];
  candles: readonly Candle[];
  intervalSeconds: number;
  isLoading: boolean;
  isLightTheme: boolean;
  onFrameSync?: (snapshot: ChartHudFrameSnapshot) => void;
}

interface ComputedTradeRenderItem {
  direction: 'UP' | 'DOWN';
  color: string;
  label: string;
  entryX: number;
  entryY: number;
  endX: number;
  badgeRightX: number;
  badgeLeftX: number;
  badgeY: number;
  showDotStart: boolean;
  showDotEnd: boolean;
}

interface PrimitiveDrawFrame {
  paneWidth: number;
  paneHeight: number;
  isLightTheme: boolean;
  showCandleGuide: boolean;
  latestBarX: number | null;
  maxEndX: number | null;
  entries: ComputedTradeRenderItem[];
}

function snapBitmapLineCoord(cssCoord: number, pixelRatio: number, lineWidthPx: number): number {
  const scaled = Math.round(cssCoord * pixelRatio);
  return lineWidthPx % 2 === 1 ? scaled + 0.5 : scaled;
}

class TradeEntriesPaneRenderer implements IPrimitivePaneRenderer {
  private _frame: PrimitiveDrawFrame;

  constructor(frame: PrimitiveDrawFrame) {
    this._frame = frame;
  }

  update(frame: PrimitiveDrawFrame): void {
    this._frame = frame;
  }

  draw(target: CanvasRenderingTarget2D): void {
    const frame = this._frame;
    if (frame.paneWidth <= 0 || frame.paneHeight <= 0) return;
    if (!frame.showCandleGuide && frame.maxEndX === null && frame.entries.length === 0) {
      return;
    }

    target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr }) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, bitmapSize.width, bitmapSize.height);
      ctx.clip();

      const drawCrispLine = (
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        color: string,
        widthCss: number,
        dashCss?: number[]
      ) => {
        const isVertical = Math.abs(x1 - x2) < 0.01;
        const isHorizontal = Math.abs(y1 - y2) < 0.01;
        const ratio = isVertical ? hpr : vpr;
        const lineWidthPx = Math.max(1, Math.round(widthCss * ratio));

        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidthPx;
        if (dashCss && dashCss.length > 0) {
          ctx.setLineDash(dashCss.map((d) => Math.max(1, d * ratio)));
        } else {
          ctx.setLineDash([]);
        }

        ctx.beginPath();
        if (isVertical) {
          const sx = snapBitmapLineCoord(x1, hpr, lineWidthPx);
          ctx.moveTo(sx, Math.round(y1 * vpr));
          ctx.lineTo(sx, Math.round(y2 * vpr));
        } else if (isHorizontal) {
          const sy = snapBitmapLineCoord(y1, vpr, lineWidthPx);
          ctx.moveTo(Math.round(x1 * hpr), sy);
          ctx.lineTo(Math.round(x2 * hpr), sy);
        } else {
          ctx.moveTo(x1 * hpr, y1 * vpr);
          ctx.lineTo(x2 * hpr, y2 * vpr);
        }
        ctx.stroke();
      };

      // 1. Vertical dashed guide through live candle column
      if (frame.showCandleGuide && frame.latestBarX !== null) {
        drawCrispLine(
          frame.latestBarX,
          0,
          frame.latestBarX,
          frame.paneHeight,
          frame.isLightTheme ? 'rgba(100, 116, 139, 0.42)' : 'rgba(226, 232, 240, 0.36)',
          1.15,
          [3, 3]
        );
      }

      // 2. Vertical dashed line at End of trade when active trade exists
      if (frame.maxEndX !== null) {
        drawCrispLine(
          frame.maxEndX,
          0,
          frame.maxEndX,
          frame.paneHeight,
          frame.isLightTheme ? 'rgba(100, 116, 139, 0.32)' : 'rgba(148, 163, 184, 0.25)',
          1,
          [3, 3]
        );
      }

      // 3. Entry connector lines in bitmap pixel space
      for (const item of frame.entries) {
        drawCrispLine(item.badgeLeftX, item.badgeY, item.entryX, item.badgeY, item.color, 1.25);
        if (Math.abs(item.badgeY - item.entryY) > 1) {
          drawCrispLine(item.entryX, item.badgeY, item.entryX, item.entryY, item.color, 1.25);
        }
        drawCrispLine(item.entryX, item.entryY, item.endX, item.entryY, item.color, 1.35);
      }

      ctx.setLineDash([]);
      ctx.restore();

      // 4. Entry pills & anchor dots in media CSS coordinate space scaled by DPR
      if (frame.entries.length > 0) {
        ctx.save();
        ctx.scale(hpr, vpr);
        ctx.beginPath();
        ctx.rect(0, 0, frame.paneWidth, frame.paneHeight);
        ctx.clip();

        for (const item of frame.entries) {
          // Pill badge
          const pillW = Math.max(44, item.badgeRightX - item.badgeLeftX);
          const pillH = 22;
          const pillX = item.badgeRightX - pillW;
          const pillY = item.badgeY - pillH / 2;
          const pillRadius = pillH / 2;

          ctx.save();
          ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
          ctx.shadowBlur = 6;
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 2;
          ctx.fillStyle = item.color;
          ctx.beginPath();
          ctx.roundRect(pillX, pillY, pillW, pillH, pillRadius);
          ctx.fill();
          ctx.strokeStyle = frame.isLightTheme ? 'rgba(255,255,255,0.65)' : 'rgba(9,13,18,0.55)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.restore();

          // White circular arrow badge inside pill
          const iconCenterX = pillX + 11;
          const iconCenterY = item.badgeY;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
          ctx.beginPath();
          ctx.arc(iconCenterX, iconCenterY, 7, 0, Math.PI * 2);
          ctx.fill();

          // Directional arrow inside circle
          ctx.strokeStyle = item.color;
          ctx.lineWidth = 1.6;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          if (item.direction === 'UP') {
            ctx.moveTo(iconCenterX, iconCenterY + 3);
            ctx.lineTo(iconCenterX, iconCenterY - 3);
            ctx.moveTo(iconCenterX - 2.6, iconCenterY - 0.5);
            ctx.lineTo(iconCenterX, iconCenterY - 3.1);
            ctx.lineTo(iconCenterX + 2.6, iconCenterY - 0.5);
          } else {
            ctx.moveTo(iconCenterX, iconCenterY - 3);
            ctx.lineTo(iconCenterX, iconCenterY + 3);
            ctx.moveTo(iconCenterX - 2.6, iconCenterY + 0.5);
            ctx.lineTo(iconCenterX, iconCenterY + 3.1);
            ctx.lineTo(iconCenterX + 2.6, iconCenterY + 0.5);
          }
          ctx.stroke();

          // Amount text
          ctx.fillStyle = '#ffffff';
          ctx.font = '700 11px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillText(item.label, pillX + 21, item.badgeY + 0.5);

          // Entry & Expiration anchor dots
          if (item.showDotStart) {
            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
            ctx.shadowBlur = 3;
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = item.color;
            ctx.lineWidth = 1.75;
            ctx.beginPath();
            ctx.arc(item.entryX, item.entryY, 3.8, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          if (item.showDotEnd) {
            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
            ctx.shadowBlur = 3;
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = item.color;
            ctx.lineWidth = 1.75;
            ctx.beginPath();
            ctx.arc(item.endX, item.entryY, 3.8, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }
        }

        ctx.restore();
      }
    });
  }
}

class TradeEntriesPaneView implements IPrimitivePaneView {
  private _frame: PrimitiveDrawFrame = {
    paneWidth: 0,
    paneHeight: 0,
    isLightTheme: false,
    showCandleGuide: false,
    latestBarX: null,
    maxEndX: null,
    entries: [],
  };
  private readonly _renderer = new TradeEntriesPaneRenderer(this._frame);

  zOrder(): PrimitivePaneViewZOrder {
    return 'top';
  }

  setFrame(frame: PrimitiveDrawFrame): void {
    this._frame = frame;
    this._renderer.update(frame);
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this._renderer;
  }
}

export class TradeEntriesPrimitive implements ISeriesPrimitive<Time> {
  private _chart: IChartApi | null = null;
  private _series: ISeriesApi<SeriesType, Time> | null = null;
  private _requestUpdate: (() => void) | null = null;
  private readonly _paneView = new TradeEntriesPaneView();
  private readonly _paneViews: readonly IPrimitivePaneView[] = [this._paneView];
  private _props: TradeEntriesPrimitiveProps;

  constructor(initialProps: TradeEntriesPrimitiveProps) {
    this._props = initialProps;
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._chart = param.chart;
    this._series = param.series;
    this._requestUpdate = param.requestUpdate;
    this.requestUpdate();
  }

  detached(): void {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
  }

  updateProps(next: Partial<TradeEntriesPrimitiveProps>, triggerUpdate = true): void {
    this._props = {
      ...this._props,
      ...next,
    };
    if (triggerUpdate) {
      this.requestUpdate();
    }
  }

  requestUpdate(): void {
    this._requestUpdate?.();
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this._paneViews;
  }

  updateAllViews(): void {
    const chart = this._chart;
    const series = this._series;
    if (!chart || !series) return;

    const paneSize = chart.paneSize();
    const paneWidth = paneSize.width;
    const paneHeight = paneSize.height;
    if (paneWidth <= 0 || paneHeight <= 0) return;

    const { trades, candles, intervalSeconds, isLoading, isLightTheme, onFrameSync } = this._props;
    const lastBar = candles.length > 0 ? candles[candles.length - 1] : null;
    const rawLatestX = lastBar
      ? chart.timeScale().timeToCoordinate(lastBar.time as UTCTimestamp)
      : null;
    const latestBarX =
      typeof rawLatestX === 'number' && Number.isFinite(rawLatestX) ? rawLatestX : null;
    const rawLivePriceY =
      lastBar && lastBar.close > 0 ? series.priceToCoordinate(lastBar.close) : null;
    const livePriceY =
      typeof rawLivePriceY === 'number' && Number.isFinite(rawLivePriceY) ? rawLivePriceY : null;

    const isMobile = paneWidth < 700;
    const barSpacing = clampBarSpacing(chart.timeScale().options().barSpacing, isMobile);
    const plotRightLimit = Math.max(80, paneWidth - 2);
    const plotBottomLimit = Math.max(80, paneHeight);

    const showCandleGuide =
      !isLoading &&
      latestBarX !== null &&
      livePriceY !== null &&
      latestBarX >= 12 &&
      latestBarX <= plotRightLimit;

    const timeToCoord = (timeSec: number): number | null => {
      const coord = chart.timeScale().timeToCoordinate(timeSec as UTCTimestamp);
      return typeof coord === 'number' && Number.isFinite(coord) ? coord : null;
    };

    interface IntermediateEntry {
      trade: ActiveTrade;
      label: string;
      entryX: number;
      entryY: number;
      endX: number;
      pillWidth: number;
      badgeRightX: number;
      badgeLeftX: number;
      badgeY: number;
    }

    const intermediate: IntermediateEntry[] = [];
    if (lastBar && !isLoading) {
      for (const trade of trades) {
        const rawEntryY = series.priceToCoordinate(trade.entryPrice);
        if (typeof rawEntryY !== 'number' || !Number.isFinite(rawEntryY)) continue;

        const entryBarSec = computeCandleAnchorBarTime(trade.openedAt, intervalSeconds);
        const resolvedEntryX = resolveTimeCoordinateStable({
          targetSec: entryBarSec,
          exactBarX: timeToCoord(entryBarSec),
          candles,
          latestBarSec: lastBar.time,
          latestBarX,
          barSpacing,
          intervalSeconds,
          timeToCoord,
        });
        const entryX =
          resolvedEntryX !== null ? resolvedEntryX : Math.max(90, plotRightLimit * 0.52);

        const resolvedEndX = resolveTimeCoordinateStable({
          targetSec: trade.expiresAt / 1000,
          exactBarX: null,
          candles,
          latestBarSec: lastBar.time,
          latestBarX,
          barSpacing,
          intervalSeconds,
          timeToCoord,
        });
        const endX =
          resolvedEndX !== null ? resolvedEndX : entryX + Math.max(44, barSpacing * 4);

        const label = formatEntryPillAmount(trade.amount);
        const pillWidth = estimateEntryPillWidth(label);
        const badgeRightInitial = entryX - 10;
        const badgeLeftInitial = badgeRightInitial - pillWidth;
        const clampedEndX = Math.min(plotRightLimit - 6, Math.max(entryX + 18, endX));
        const inVerticalBounds = rawEntryY >= -12 && rawEntryY <= plotBottomLimit + 12;
        const inHorizontalBounds =
          clampedEndX >= 6 && Math.min(entryX, badgeLeftInitial) <= plotRightLimit + 18;

        if (!inVerticalBounds || !inHorizontalBounds) continue;

        intermediate.push({
          trade,
          label,
          entryX,
          entryY: rawEntryY,
          endX: clampedEndX,
          pillWidth,
          badgeRightX: badgeRightInitial,
          badgeLeftX: badgeLeftInitial,
          badgeY: rawEntryY,
        });
      }

      if (intermediate.length > 0) {
        const laidOut = layoutHorizontalEntryPills(
          intermediate.map((p) => ({
            id: p.trade.id,
            entryX: p.entryX,
            entryY: p.entryY,
            openedAt: p.trade.openedAt,
            widthPx: p.pillWidth,
          })),
          {
            minLeftPx: paneWidth < 460 ? 10 : 54,
            minY: 18,
            maxY: Math.max(48, plotBottomLimit - 16),
            clusterThresholdPx: 24,
            horizontalGapPx: 4,
            rowStepPx: 26,
            anchorOffsetPx: 10,
          }
        );

        for (let i = 0; i < intermediate.length; i += 1) {
          intermediate[i].badgeRightX = laidOut[i].badgeRightX;
          intermediate[i].badgeLeftX = laidOut[i].badgeLeftX;
          intermediate[i].badgeY = laidOut[i].badgeY;
        }
      }
    }

    let maxEndX: number | null = null;
    const collisionBoxes: OverlayBox[] = [];
    const renderItems: ComputedTradeRenderItem[] = [];

    for (const item of intermediate) {
      if (maxEndX === null || item.endX > maxEndX) {
        maxEndX = item.endX;
      }
      renderItems.push({
        direction: item.trade.direction,
        color: item.trade.direction === 'UP' ? '#00c853' : '#ff4757',
        label: item.label,
        entryX: item.entryX,
        entryY: item.entryY,
        endX: item.endX,
        badgeRightX: item.badgeRightX,
        badgeLeftX: item.badgeLeftX,
        badgeY: item.badgeY,
        showDotStart: item.entryX >= 4 && item.entryX <= plotRightLimit,
        showDotEnd: item.endX >= 4 && item.endX <= plotRightLimit,
      });
      collisionBoxes.push({
        left: item.badgeLeftX - 6,
        right: item.endX + 10,
        top: Math.min(item.badgeY, item.entryY) - 16,
        bottom: Math.max(item.badgeY, item.entryY) + 16,
      });
    }

    // Render left-to-right so rightmost (newest) pills sit cleanly on top on crowded single rows
    renderItems.sort((a, b) => a.badgeLeftX - b.badgeLeftX);

    this._paneView.setFrame({
      paneWidth,
      paneHeight,
      isLightTheme,
      showCandleGuide,
      latestBarX,
      maxEndX,
      entries: renderItems,
    });

    if (onFrameSync) {
      onFrameSync({
        paneWidth,
        paneHeight,
        latestBarX,
        livePriceY,
        barSpacing,
        maxEndX,
        hasEntries: renderItems.length > 0,
        collisionBoxes,
      });
    }
  }
}
