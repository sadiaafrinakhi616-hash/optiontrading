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
  pillW: number;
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

const PILL_HEIGHT = 22;
const PILL_PAD_X = 2;
const PILL_PAD_TOP = 1;
const PILL_PAD_BOTTOM = 3;
const MAX_PILL_SPRITES = 64;

interface PillSpriteEntry {
  canvas: HTMLCanvasElement;
  logicalW: number;
  logicalH: number;
}

const pillSpriteCache = new Map<string, PillSpriteEntry>();

function quantizeDpr(dpr: number): number {
  if (!Number.isFinite(dpr) || dpr <= 0) return 1;
  return Math.min(3, Math.max(1, Math.round(dpr * 4) / 4));
}

function getOrCreatePillSprite(
  direction: 'UP' | 'DOWN',
  color: string,
  label: string,
  pillW: number,
  isLightTheme: boolean,
  hpr: number,
  vpr: number
): PillSpriteEntry | null {
  if (typeof document === 'undefined') return null;

  const wInt = Math.max(44, Math.round(pillW));
  const qHpr = quantizeDpr(hpr);
  const qVpr = quantizeDpr(vpr);
  const key = `${direction}|${label}|${wInt}|${isLightTheme ? 'L' : 'D'}|${qHpr}|${qVpr}`;
  const cached = pillSpriteCache.get(key);
  if (cached) return cached;

  if (pillSpriteCache.size >= MAX_PILL_SPRITES) {
    const oldestKey = pillSpriteCache.keys().next().value;
    if (oldestKey !== undefined) {
      pillSpriteCache.delete(oldestKey);
    }
  }

  const logicalW = wInt + PILL_PAD_X * 2;
  const logicalH = PILL_HEIGHT + PILL_PAD_TOP + PILL_PAD_BOTTOM;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(logicalW * qHpr));
  canvas.height = Math.max(1, Math.round(logicalH * qVpr));
  const sctx = canvas.getContext('2d');
  if (!sctx) return null;

  sctx.scale(qHpr, qVpr);

  const x = PILL_PAD_X;
  const y = PILL_PAD_TOP;
  const radius = PILL_HEIGHT / 2;
  const centerY = y + radius;

  // Lightweight crisp drop shadow (zero GPU/CPU Gaussian shadowBlur)
  sctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
  sctx.beginPath();
  sctx.roundRect(x, y + 1.5, wInt, PILL_HEIGHT, radius);
  sctx.fill();

  // Main pill body + subtle separation border
  sctx.fillStyle = color;
  sctx.beginPath();
  sctx.roundRect(x, y, wInt, PILL_HEIGHT, radius);
  sctx.fill();
  sctx.strokeStyle = isLightTheme ? 'rgba(255,255,255,0.65)' : 'rgba(9,13,18,0.55)';
  sctx.lineWidth = 1;
  sctx.stroke();

  // White circular arrow badge inside pill
  const iconCenterX = x + 11;
  sctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  sctx.beginPath();
  sctx.arc(iconCenterX, centerY, 7, 0, Math.PI * 2);
  sctx.fill();

  // Directional arrow inside circle
  sctx.strokeStyle = color;
  sctx.lineWidth = 1.6;
  sctx.lineCap = 'round';
  sctx.lineJoin = 'round';
  sctx.beginPath();
  if (direction === 'UP') {
    sctx.moveTo(iconCenterX, centerY + 3);
    sctx.lineTo(iconCenterX, centerY - 3);
    sctx.moveTo(iconCenterX - 2.6, centerY - 0.5);
    sctx.lineTo(iconCenterX, centerY - 3.1);
    sctx.lineTo(iconCenterX + 2.6, centerY - 0.5);
  } else {
    sctx.moveTo(iconCenterX, centerY - 3);
    sctx.lineTo(iconCenterX, centerY + 3);
    sctx.moveTo(iconCenterX - 2.6, centerY + 0.5);
    sctx.lineTo(iconCenterX, centerY + 3.1);
    sctx.lineTo(iconCenterX + 2.6, centerY + 0.5);
  }
  sctx.stroke();

  // Amount text
  sctx.fillStyle = '#ffffff';
  sctx.font = '700 11px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
  sctx.textBaseline = 'middle';
  sctx.textAlign = 'left';
  sctx.fillText(label, x + 21, centerY + 0.5);

  const entry: PillSpriteEntry = { canvas, logicalW, logicalH };
  pillSpriteCache.set(key, entry);
  return entry;
}

function snapBitmapLineCoord(cssCoord: number, pixelRatio: number, lineWidthPx: number): number {
  const scaled = Math.round(cssCoord * pixelRatio);
  return lineWidthPx % 2 === 1 ? scaled + 0.5 : scaled;
}

function drawBatchedEntryDots(
  ctx: CanvasRenderingContext2D,
  entries: readonly ComputedTradeRenderItem[],
  direction: 'UP' | 'DOWN',
  color: string,
  hpr: number,
  vpr: number,
  plotRightLimit: number
): void {
  const rX = 3.8 * hpr;
  const rY = 3.8 * vpr;
  const avgRatio = (hpr + vpr) * 0.5;
  let hasAny = false;

  ctx.beginPath();
  for (let i = 0; i < entries.length; i += 1) {
    const item = entries[i];
    if (item.direction !== direction) continue;
    if (item.showDotStart && item.entryX <= plotRightLimit) {
      const cx = item.entryX * hpr;
      const cy = item.entryY * vpr;
      ctx.moveTo(cx + rX, cy);
      if (Math.abs(hpr - vpr) < 0.01) {
        ctx.arc(cx, cy, rX, 0, Math.PI * 2);
      } else {
        ctx.ellipse(cx, cy, rX, rY, 0, 0, Math.PI * 2);
      }
      hasAny = true;
    }
    if (item.showDotEnd && item.endX <= plotRightLimit) {
      const cx = item.endX * hpr;
      const cy = item.entryY * vpr;
      ctx.moveTo(cx + rX, cy);
      if (Math.abs(hpr - vpr) < 0.01) {
        ctx.arc(cx, cy, rX, 0, Math.PI * 2);
      } else {
        ctx.ellipse(cx, cy, rX, rY, 0, 0, Math.PI * 2);
      }
      hasAny = true;
    }
  }

  if (!hasAny) return;
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, 1.75 * avgRatio);
  ctx.stroke();
}

function drawBatchedConnectorLines(
  ctx: CanvasRenderingContext2D,
  entries: readonly ComputedTradeRenderItem[],
  direction: 'UP' | 'DOWN',
  color: string,
  hpr: number,
  vpr: number
): void {
  const hLineWidthPx = Math.max(1, Math.round(1.25 * vpr));
  const vLineWidthPx = Math.max(1, Math.round(1.25 * hpr));
  let hasHorz = false;
  let hasVert = false;

  ctx.strokeStyle = color;
  ctx.beginPath();
  for (let i = 0; i < entries.length; i += 1) {
    const item = entries[i];
    if (item.direction !== direction) continue;

    // Horizontal connector from pill to entry
    const syBadge = snapBitmapLineCoord(item.badgeY, vpr, hLineWidthPx);
    ctx.moveTo(Math.round(item.badgeLeftX * hpr), syBadge);
    ctx.lineTo(Math.round(item.entryX * hpr), syBadge);

    // Horizontal connector from entry to expiry
    const syEntry = snapBitmapLineCoord(item.entryY, vpr, hLineWidthPx);
    ctx.moveTo(Math.round(item.entryX * hpr), syEntry);
    ctx.lineTo(Math.round(item.endX * hpr), syEntry);
    hasHorz = true;

    if (Math.abs(item.badgeY - item.entryY) > 1) {
      hasVert = true;
    }
  }

  if (hasHorz) {
    ctx.lineWidth = hLineWidthPx;
    ctx.stroke();
  }

  if (hasVert) {
    ctx.beginPath();
    for (let i = 0; i < entries.length; i += 1) {
      const item = entries[i];
      if (item.direction !== direction) continue;
      if (Math.abs(item.badgeY - item.entryY) > 1) {
        const sxEntry = snapBitmapLineCoord(item.entryX, hpr, vLineWidthPx);
        ctx.moveTo(sxEntry, Math.round(item.badgeY * vpr));
        ctx.lineTo(sxEntry, Math.round(item.entryY * vpr));
      }
    }
    ctx.lineWidth = vLineWidthPx;
    ctx.stroke();
  }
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

      const drawCrispVerticalDashedLine = (
        x: number,
        color: string,
        widthCss: number
      ) => {
        const lineWidthPx = Math.max(1, Math.round(widthCss * hpr));
        const sx = snapBitmapLineCoord(x, hpr, lineWidthPx);
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidthPx;
        ctx.setLineDash([Math.max(1, 3 * hpr), Math.max(1, 3 * hpr)]);
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, bitmapSize.height);
        ctx.stroke();
      };

      // 1. Vertical dashed guide through live candle column
      if (frame.showCandleGuide && frame.latestBarX !== null) {
        drawCrispVerticalDashedLine(
          frame.latestBarX,
          frame.isLightTheme ? 'rgba(100, 116, 139, 0.42)' : 'rgba(226, 232, 240, 0.36)',
          1.15
        );
      }

      // 2. Vertical dashed line at End of trade when active trade exists
      if (frame.maxEndX !== null) {
        drawCrispVerticalDashedLine(
          frame.maxEndX,
          frame.isLightTheme ? 'rgba(100, 116, 139, 0.32)' : 'rgba(148, 163, 184, 0.25)',
          1
        );
      }

      if (frame.entries.length > 0) {
        ctx.setLineDash([]);

        // 3. Batched entry connector lines (2 stroke passes per direction max)
        drawBatchedConnectorLines(ctx, frame.entries, 'UP', '#00c853', hpr, vpr);
        drawBatchedConnectorLines(ctx, frame.entries, 'DOWN', '#ff4757', hpr, vpr);

        // 4. Pill badges via DPR-aware offscreen sprite blit (zero shadowBlur / zero save-restore)
        const paneRight = frame.paneWidth + 8;
        const entryCount = frame.entries.length;
        for (let i = 0; i < entryCount; i += 1) {
          const item = frame.entries[i];
          const pillW = item.pillW;
          const pillX = item.badgeRightX - pillW;
          const pillY = item.badgeY - PILL_HEIGHT / 2;

          // Cull horizontally offscreen pills
          if (item.badgeRightX < -4 || pillX > paneRight) continue;

          // Skip pills completely occluded by a newer pill at the exact same spot
          if (i + 1 < entryCount) {
            const next = frame.entries[i + 1];
            if (
              Math.abs(next.badgeLeftX - item.badgeLeftX) < 1 &&
              Math.abs(next.badgeY - item.badgeY) < 1 &&
              next.pillW >= pillW
            ) {
              continue;
            }
          }

          const sprite = getOrCreatePillSprite(
            item.direction,
            item.color,
            item.label,
            pillW,
            frame.isLightTheme,
            hpr,
            vpr
          );
          if (sprite) {
            ctx.drawImage(
              sprite.canvas,
              Math.round((pillX - PILL_PAD_X) * hpr),
              Math.round((pillY - PILL_PAD_TOP) * vpr),
              Math.round(sprite.logicalW * hpr),
              Math.round(sprite.logicalH * vpr)
            );
          } else {
            // SSR / non-DOM fallback (unblurred crisp vector pill)
            const radius = (PILL_HEIGHT / 2) * vpr;
            const bx = pillX * hpr;
            const by = pillY * vpr;
            const bw = pillW * hpr;
            const bh = PILL_HEIGHT * vpr;
            ctx.fillStyle = item.color;
            ctx.beginPath();
            ctx.roundRect(bx, by, bw, bh, radius);
            ctx.fill();
            ctx.strokeStyle = frame.isLightTheme ? 'rgba(255,255,255,0.65)' : 'rgba(9,13,18,0.55)';
            ctx.lineWidth = Math.max(1, vpr);
            ctx.stroke();
          }
        }

        // 5. Batched anchor dots in bitmap space (2 draw calls total, zero shadowBlur)
        const plotRightLimit = Math.max(80, frame.paneWidth - 2);
        drawBatchedEntryDots(ctx, frame.entries, 'UP', '#00c853', hpr, vpr, plotRightLimit);
        drawBatchedEntryDots(ctx, frame.entries, 'DOWN', '#ff4757', hpr, vpr, plotRightLimit);
      }

      ctx.restore();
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
    const timeScale = chart.timeScale();
    const lastBar = candles.length > 0 ? candles[candles.length - 1] : null;
    const coordCache = new Map<number, number | null>();

    const timeToCoord = (timeSec: number): number | null => {
      const hit = coordCache.get(timeSec);
      if (hit !== undefined) return hit;
      const coord = timeScale.timeToCoordinate(timeSec as UTCTimestamp);
      const val = typeof coord === 'number' && Number.isFinite(coord) ? coord : null;
      coordCache.set(timeSec, val);
      return val;
    };

    const latestBarX = lastBar ? timeToCoord(lastBar.time) : null;
    const rawLivePriceY =
      lastBar && lastBar.close > 0 ? series.priceToCoordinate(lastBar.close) : null;
    const livePriceY =
      typeof rawLivePriceY === 'number' && Number.isFinite(rawLivePriceY) ? rawLivePriceY : null;

    const isMobile = paneWidth < 700;
    const barSpacing = clampBarSpacing(timeScale.options().barSpacing, isMobile);
    const plotRightLimit = Math.max(80, paneWidth - 2);
    const plotBottomLimit = Math.max(80, paneHeight);

    const showCandleGuide =
      !isLoading &&
      latestBarX !== null &&
      livePriceY !== null &&
      latestBarX >= 12 &&
      latestBarX <= plotRightLimit;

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
    if (lastBar && !isLoading && trades.length > 0) {
      for (let i = 0; i < trades.length; i += 1) {
        const trade = trades[i];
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

    for (let i = 0; i < intermediate.length; i += 1) {
      const item = intermediate[i];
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
        pillW: Math.max(44, item.badgeRightX - item.badgeLeftX),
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
    if (renderItems.length > 1) {
      renderItems.sort((a, b) => a.badgeLeftX - b.badgeLeftX);
    }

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
