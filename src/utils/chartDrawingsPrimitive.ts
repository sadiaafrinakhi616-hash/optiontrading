import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import { formatAssetPrice, type AssetSymbol } from '../shared/trading';
import type { Candle } from './candles';
import {
  computeParallelChannelLines,
  computePitchfanGeometry,
  computePitchforkGeometry,
  computeTrendAngleDeg,
  extendRayToBounds,
  getDrawingMiddleHandle,
  hitTestDrawings,
  timeSecToLogical,
  type ChartDrawing,
  type DrawingAnchor,
  type DrawingHitResult,
  type DrawingToolType,
  type ProjectedDrawingItem,
  type ScreenPoint,
} from './chartDrawings';

export interface ActiveDrawingPreview {
  type: DrawingToolType;
  anchors: DrawingAnchor[];
  liveScreenPoint: ScreenPoint | null;
  liveAnchor: DrawingAnchor | null;
  color: string;
}

export interface ChartDrawingsPrimitiveProps {
  drawings: readonly ChartDrawing[];
  selectedDrawingId: string | null;
  hoveredTarget: DrawingHitResult | null;
  activePreview: ActiveDrawingPreview | null;
  candles: readonly Candle[];
  intervalSeconds: number;
  symbol: AssetSymbol;
  isLoading: boolean;
  isLightTheme: boolean;
}

interface RenderDrawingEntry {
  id: string;
  type: DrawingToolType;
  pts: ScreenPoint[];
  anchors: DrawingAnchor[];
  color: string;
  isSelected: boolean;
  isPreview: boolean;
  hoveredKind: 'move' | 'anchor' | 'body' | null;
  hoveredAnchorIndex?: number;
}

interface DrawingsDrawFrame {
  paneWidth: number;
  paneHeight: number;
  symbol: AssetSymbol;
  isLightTheme: boolean;
  items: RenderDrawingEntry[];
}

function snapBitmapLineCoord(cssCoord: number, pixelRatio: number, lineWidthPx: number): number {
  const scaled = Math.round(cssCoord * pixelRatio);
  return lineWidthPx % 2 === 1 ? scaled + 0.5 : scaled;
}

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '');
  if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return hex;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

class ChartDrawingsPaneRenderer implements IPrimitivePaneRenderer {
  private _frame: DrawingsDrawFrame;

  constructor(frame: DrawingsDrawFrame) {
    this._frame = frame;
  }

  update(frame: DrawingsDrawFrame): void {
    this._frame = frame;
  }

  draw(target: CanvasRenderingTarget2D): void {
    const frame = this._frame;
    if (frame.paneWidth <= 0 || frame.paneHeight <= 0 || frame.items.length === 0) {
      return;
    }

    target.useBitmapCoordinateSpace(
      ({ context: ctx, bitmapSize, horizontalPixelRatio: hpr, verticalPixelRatio: vpr }) => {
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
            ctx.moveTo(sx, y1 * vpr);
            ctx.lineTo(sx, y2 * vpr);
          } else if (isHorizontal) {
            const sy = snapBitmapLineCoord(y1, vpr, lineWidthPx);
            ctx.moveTo(x1 * hpr, sy);
            ctx.lineTo(x2 * hpr, sy);
          } else {
            ctx.moveTo(x1 * hpr, y1 * vpr);
            ctx.lineTo(x2 * hpr, y2 * vpr);
          }
          ctx.stroke();
        };

        // Pass 1: Draw all crisp geometric lines/shapes in bitmap space
        for (const item of frame.items) {
          const { type, pts, color, isSelected, isPreview, hoveredKind } = item;
          if (pts.length === 0) continue;
          const p0 = pts[0];
          const p1 = pts[1];
          const p2 = pts[2];
          const strokeW = isSelected ? 2.1 : hoveredKind ? 1.95 : 1.65;
          const dash = isPreview ? [5, 4] : undefined;

          if (type === 'horizontal_line') {
            drawCrispLine(0, p0.y, frame.paneWidth, p0.y, color, strokeW, dash);
            continue;
          }

          if (type === 'vertical_line') {
            drawCrispLine(p0.x, 0, p0.x, frame.paneHeight, color, strokeW, dash);
            continue;
          }

          if (type === 'trend_line' && p1) {
            drawCrispLine(p0.x, p0.y, p1.x, p1.y, color, strokeW, dash);
            continue;
          }

          if (type === 'ray' && p1) {
            const end = extendRayToBounds(p0, p1, frame.paneWidth, frame.paneHeight);
            drawCrispLine(p0.x, p0.y, end.x, end.y, color, strokeW, dash);
            continue;
          }

          if (type === 'trend_angle' && p1) {
            const refEndX = Math.min(
              frame.paneWidth,
              p0.x + Math.max(54, Math.abs(p1.x - p0.x) * 0.75)
            );
            drawCrispLine(p0.x, p0.y, refEndX, p0.y, hexToRgba(color, 0.48), 1.1, [3, 3]);
            drawCrispLine(p0.x, p0.y, p1.x, p1.y, color, strokeW, dash);
            continue;
          }

          if (type === 'rectangle' && p1) {
            const rx = Math.min(p0.x, p1.x) * hpr;
            const ry = Math.min(p0.y, p1.y) * vpr;
            const rw = Math.max(2, Math.abs(p1.x - p0.x)) * hpr;
            const rh = Math.max(2, Math.abs(p1.y - p0.y)) * vpr;
            ctx.fillStyle = hexToRgba(color, isSelected ? 0.19 : 0.14);
            ctx.fillRect(rx, ry, rw, rh);
            ctx.strokeStyle = color;
            ctx.lineWidth = Math.max(1, Math.round(strokeW * vpr));
            ctx.setLineDash(dash ? dash.map((d) => d * vpr) : []);
            ctx.strokeRect(rx, ry, rw, rh);
            ctx.setLineDash([]);
            continue;
          }

          if (type === 'price_range' && p1) {
            const diff = item.anchors[1] && item.anchors[0]
              ? item.anchors[1].price - item.anchors[0].price
              : 0;
            const rangeColor = diff >= 0 ? '#10b981' : '#f43f5e';
            const rxCss = Math.min(p0.x, p1.x);
            const ryCss = Math.min(p0.y, p1.y);
            const rwCss = Math.max(16, Math.abs(p1.x - p0.x));
            const rhCss = Math.max(2, Math.abs(p1.y - p0.y));
            ctx.fillStyle = hexToRgba(rangeColor, 0.14);
            ctx.fillRect(rxCss * hpr, ryCss * vpr, rwCss * hpr, rhCss * vpr);
            ctx.strokeStyle = rangeColor;
            ctx.lineWidth = Math.max(1, Math.round(1.3 * vpr));
            ctx.setLineDash(dash ? dash.map((d) => d * vpr) : []);
            ctx.strokeRect(rxCss * hpr, ryCss * vpr, rwCss * hpr, rhCss * vpr);
            ctx.setLineDash([]);
            drawCrispLine(rxCss + rwCss / 2, p0.y, rxCss + rwCss / 2, p1.y, rangeColor, 1.6);
            continue;
          }

          if (type === 'parallel_channel' && p1) {
            if (!p2) {
              drawCrispLine(p0.x, p0.y, p1.x, p1.y, color, strokeW, [4, 3]);
              continue;
            }
            const ch = computeParallelChannelLines(p0, p1, p2);
            ctx.fillStyle = hexToRgba(color, isSelected ? 0.17 : 0.12);
            ctx.beginPath();
            ch.polygonPoints.forEach((pt, idx) => {
              if (idx === 0) ctx.moveTo(pt.x * hpr, pt.y * vpr);
              else ctx.lineTo(pt.x * hpr, pt.y * vpr);
            });
            ctx.closePath();
            ctx.fill();
            drawCrispLine(ch.baseLine.x1, ch.baseLine.y1, ch.baseLine.x2, ch.baseLine.y2, color, strokeW);
            drawCrispLine(
              ch.parallelLine.x1,
              ch.parallelLine.y1,
              ch.parallelLine.x2,
              ch.parallelLine.y2,
              color,
              strokeW
            );
            drawCrispLine(
              ch.midLine.x1,
              ch.midLine.y1,
              ch.midLine.x2,
              ch.midLine.y2,
              hexToRgba(color, 0.65),
              1.1,
              [4, 4]
            );
            continue;
          }

          if (type === 'pitchfork' && p1) {
            if (!p2) {
              drawCrispLine(p0.x, p0.y, p1.x, p1.y, color, strokeW, [4, 3]);
              continue;
            }
            const pf = computePitchforkGeometry(p0, p1, p2, frame.paneWidth, frame.paneHeight);
            drawCrispLine(pf.handleBar.x1, pf.handleBar.y1, pf.handleBar.x2, pf.handleBar.y2, hexToRgba(color, 0.72), 1.2);
            drawCrispLine(pf.median.x1, pf.median.y1, pf.median.x2, pf.median.y2, color, strokeW);
            drawCrispLine(pf.upperProng.x1, pf.upperProng.y1, pf.upperProng.x2, pf.upperProng.y2, color, 1.35);
            drawCrispLine(pf.lowerProng.x1, pf.lowerProng.y1, pf.lowerProng.x2, pf.lowerProng.y2, color, 1.35);
            continue;
          }

          if (type === 'pitchfan' && p1) {
            if (!p2) {
              drawCrispLine(p0.x, p0.y, p1.x, p1.y, color, strokeW, [4, 3]);
              continue;
            }
            const fan = computePitchfanGeometry(p0, p1, p2, frame.paneWidth, frame.paneHeight);
            drawCrispLine(
              fan.handleBar.x1,
              fan.handleBar.y1,
              fan.handleBar.x2,
              fan.handleBar.y2,
              hexToRgba(color, 0.65),
              1.2,
              [3, 3]
            );
            fan.rays.forEach((ray, rIdx) => {
              drawCrispLine(
                ray.x1,
                ray.y1,
                ray.x2,
                ray.y2,
                hexToRgba(color, rIdx === 2 ? 0.96 : 0.72),
                rIdx === 2 ? strokeW : 1.2
              );
            });
            continue;
          }

          if (type === 'triangle' && p1) {
            if (!p2) {
              drawCrispLine(p0.x, p0.y, p1.x, p1.y, color, strokeW, [4, 3]);
              continue;
            }
            ctx.fillStyle = hexToRgba(color, isSelected ? 0.2 : 0.15);
            ctx.strokeStyle = color;
            ctx.lineWidth = Math.max(1, Math.round(strokeW * vpr));
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(p0.x * hpr, p0.y * vpr);
            ctx.lineTo(p1.x * hpr, p1.y * vpr);
            ctx.lineTo(p2.x * hpr, p2.y * vpr);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }
        }

        ctx.setLineDash([]);
        ctx.restore();

        // Pass 2: Draw badges, text labels, endpoint handles, and middle move dots in CSS media space
        ctx.save();
        ctx.scale(hpr, vpr);
        ctx.beginPath();
        ctx.rect(0, 0, frame.paneWidth, frame.paneHeight);
        ctx.clip();

        const handleFill = frame.isLightTheme ? '#ffffff' : '#0b1220';

        for (const item of frame.items) {
          const { type, pts, anchors, color, isSelected, isPreview, hoveredKind, hoveredAnchorIndex } = item;
          if (pts.length === 0) continue;
          const p0 = pts[0];
          const p1 = pts[1];

          // Badges
          if (type === 'horizontal_line' && anchors[0]) {
            const priceText = formatAssetPrice(anchors[0].price, frame.symbol);
            const pillW = Math.max(58, Math.round(priceText.length * 6.4 + 12));
            const pillH = 18;
            const pillX = Math.max(6, frame.paneWidth - pillW - 4);
            const pillY = Math.max(6, Math.min(frame.paneHeight - pillH - 6, p0.y - pillH / 2));
            ctx.fillStyle = hexToRgba(color, 0.94);
            drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 4);
            ctx.fill();
            ctx.fillStyle = '#090d12';
            ctx.font = '700 10px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(priceText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
          }

          if (type === 'trend_angle' && p1) {
            const deg = computeTrendAngleDeg(p0, p1);
            const label = deg > 0 ? `+${deg}°` : `${deg}°`;
            const bw = 46;
            const bh = 17;
            const bx = p0.x + 14;
            const by = p0.y - 16;
            ctx.fillStyle = '#111827';
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            drawRoundedRect(ctx, bx, by, bw, bh, 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#e2e8f0';
            ctx.font = '700 10px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
          }

          if (type === 'price_range' && p1 && anchors[0] && anchors[1]) {
            const diff = anchors[1].price - anchors[0].price;
            const pct =
              Math.abs(anchors[0].price) > 0 ? (diff / anchors[0].price) * 100 : 0;
            const label = `${diff >= 0 ? '+' : ''}${formatAssetPrice(diff, frame.symbol)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;
            const rangeColor = diff >= 0 ? '#10b981' : '#f43f5e';
            const rx = Math.min(p0.x, p1.x);
            const ry = Math.min(p0.y, p1.y);
            const rw = Math.max(16, Math.abs(p1.x - p0.x));
            const rh = Math.max(2, Math.abs(p1.y - p0.y));
            const bw = Math.max(116, Math.round(label.length * 6 + 14));
            const bh = 20;
            const bx = rx + rw / 2 - bw / 2;
            const by = ry + rh / 2 - bh / 2;
            ctx.fillStyle = '#0f172a';
            ctx.strokeStyle = rangeColor;
            ctx.lineWidth = 1;
            drawRoundedRect(ctx, bx, by, bw, bh, 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#f8fafc';
            ctx.font = '700 9.5px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
          }

          if (isPreview) {
            // Subtle preview dots only
            for (const pt of pts) {
              ctx.fillStyle = handleFill;
              ctx.strokeStyle = color;
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, 3.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
            continue;
          }

          // Committed drawings: draw endpoint handles (for multi-point) AND always-visible middle move dot!
          const isSinglePoint = type === 'horizontal_line' || type === 'vertical_line';
          if (!isSinglePoint) {
            for (let i = 0; i < pts.length; i += 1) {
              const pt = pts[i];
              const activeAnchor = hoveredKind === 'anchor' && hoveredAnchorIndex === i;
              const radius = activeAnchor ? 5.6 : isSelected ? 4.8 : 3.9;
              if (activeAnchor || isSelected) {
                ctx.fillStyle = hexToRgba(color, activeAnchor ? 0.28 : 0.16);
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, radius + 4, 0, Math.PI * 2);
                ctx.fill();
              }
              ctx.fillStyle = handleFill;
              ctx.strokeStyle = color;
              ctx.lineWidth = activeAnchor ? 2.2 : 1.8;
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }

          // Middle move dot (always visible & grabbable so drawings never feel locked!)
          const middle = getDrawingMiddleHandle(type, pts, frame.paneWidth, frame.paneHeight);
          if (middle) {
            const activeMove = hoveredKind === 'move' || hoveredKind === 'body';
            const radius = activeMove ? 6.0 : isSelected ? 5.2 : 4.4;
            if (activeMove || isSelected) {
              ctx.fillStyle = hexToRgba(color, activeMove ? 0.3 : 0.18);
              ctx.beginPath();
              ctx.arc(middle.x, middle.y, radius + 4.5, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.fillStyle = handleFill;
            ctx.strokeStyle = color;
            ctx.lineWidth = activeMove ? 2.3 : 1.9;
            ctx.beginPath();
            ctx.arc(middle.x, middle.y, radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            // Inner dot on multi-point move handle so it clearly stands out from resize endpoints
            if (!isSinglePoint) {
              ctx.fillStyle = color;
              ctx.beginPath();
              ctx.arc(middle.x, middle.y, activeMove ? 2.2 : 1.7, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }

        ctx.restore();
      }
    );
  }
}

class ChartDrawingsPaneView implements IPrimitivePaneView {
  private _frame: DrawingsDrawFrame = {
    paneWidth: 0,
    paneHeight: 0,
    symbol: 'EUR/USD (OTC)' as AssetSymbol,
    isLightTheme: false,
    items: [],
  };
  private readonly _renderer = new ChartDrawingsPaneRenderer(this._frame);

  zOrder(): PrimitivePaneViewZOrder {
    return 'top';
  }

  setFrame(frame: DrawingsDrawFrame): void {
    this._frame = frame;
    this._renderer.update(frame);
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this._renderer;
  }
}

export class ChartDrawingsPrimitive implements ISeriesPrimitive<Time> {
  private _chart: IChartApi | null = null;
  private _series: ISeriesApi<SeriesType, Time> | null = null;
  private _requestUpdate: (() => void) | null = null;
  private readonly _paneView = new ChartDrawingsPaneView();
  private readonly _paneViews: readonly IPrimitivePaneView[] = [this._paneView];
  private _props: ChartDrawingsPrimitiveProps;
  private _lastProjected: ProjectedDrawingItem[] = [];
  private _lastPaneWidth = 0;
  private _lastPaneHeight = 0;

  constructor(initialProps: ChartDrawingsPrimitiveProps) {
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
    this._lastProjected = [];
  }

  updateProps(next: Partial<ChartDrawingsPrimitiveProps>, triggerUpdate = true): void {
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

  hitTestDrawing(point: ScreenPoint, isTouch = false): DrawingHitResult | null {
    if (this._props.isLoading || this._lastProjected.length === 0) return null;
    return hitTestDrawings(point, this._lastProjected, this._lastPaneWidth, this._lastPaneHeight, {
      selectedDrawingId: this._props.selectedDrawingId,
      isTouch,
    });
  }

  getProjectedPoints(drawingId: string): ScreenPoint[] | null {
    const match = this._lastProjected.find((item) => item.id === drawingId);
    if (!match) return null;
    return match.points.map((pt) => ({ x: pt.x, y: pt.y }));
  }

  private _projectAnchor(anchor: DrawingAnchor): ScreenPoint | null {
    const chart = this._chart;
    const series = this._series;
    if (!chart || !series) return null;

    const y = series.priceToCoordinate(anchor.price);
    if (typeof y !== 'number' || !Number.isFinite(y)) return null;

    const candles = this._props.candles;
    if (candles.length === 0) return null;

    const logical = timeSecToLogical(anchor.timeSec, candles, this._props.intervalSeconds);
    if (logical === null || !Number.isFinite(logical)) return null;

    const x = chart.timeScale().logicalToCoordinate(logical as Logical);
    if (typeof x !== 'number' || !Number.isFinite(x)) return null;

    return { x, y };
  }

  updateAllViews(): void {
    const chart = this._chart;
    const series = this._series;
    if (!chart || !series) return;

    const paneSize = chart.paneSize();
    const paneWidth = paneSize.width;
    const paneHeight = paneSize.height;
    this._lastPaneWidth = paneWidth;
    this._lastPaneHeight = paneHeight;

    if (paneWidth <= 0 || paneHeight <= 0 || this._props.isLoading) {
      this._lastProjected = [];
      this._paneView.setFrame({
        paneWidth,
        paneHeight,
        symbol: this._props.symbol,
        isLightTheme: this._props.isLightTheme,
        items: [],
      });
      return;
    }

    const { drawings, selectedDrawingId, hoveredTarget, activePreview, symbol, isLightTheme } =
      this._props;

    const items: RenderDrawingEntry[] = [];
    const projected: ProjectedDrawingItem[] = [];

    for (const drawing of drawings) {
      const pts: ScreenPoint[] = [];
      let valid = true;
      for (const anchor of drawing.points) {
        const pt = this._projectAnchor(anchor);
        if (!pt) {
          valid = false;
          break;
        }
        pts.push(pt);
      }
      if (!valid || pts.length === 0) continue;

      projected.push({
        id: drawing.id,
        type: drawing.type,
        points: pts,
      });

      const isHovered = hoveredTarget?.drawingId === drawing.id;
      items.push({
        id: drawing.id,
        type: drawing.type,
        pts,
        anchors: drawing.points,
        color: drawing.color,
        isSelected: selectedDrawingId === drawing.id,
        isPreview: false,
        hoveredKind: isHovered ? hoveredTarget.kind : null,
        hoveredAnchorIndex: isHovered ? hoveredTarget.anchorIndex : undefined,
      });
    }

    if (activePreview && activePreview.liveScreenPoint) {
      const previewPts: ScreenPoint[] = [];
      let ok = true;
      for (const anchor of activePreview.anchors) {
        const pt = this._projectAnchor(anchor);
        if (!pt) {
          ok = false;
          break;
        }
        previewPts.push(pt);
      }
      if (ok) {
        previewPts.push(activePreview.liveScreenPoint);
        const previewAnchors = activePreview.liveAnchor
          ? [...activePreview.anchors, activePreview.liveAnchor]
          : activePreview.anchors;
        items.push({
          id: 'drawing-preview',
          type: activePreview.type,
          pts: previewPts,
          anchors: previewAnchors,
          color: activePreview.color,
          isSelected: false,
          isPreview: true,
          hoveredKind: null,
        });
      }
    }

    this._lastProjected = projected;
    this._paneView.setFrame({
      paneWidth,
      paneHeight,
      symbol,
      isLightTheme,
      items,
    });
  }
}
