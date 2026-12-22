export type DrawingToolType =
  | 'horizontal_line'
  | 'parallel_channel'
  | 'pitchfan'
  | 'pitchfork'
  | 'price_range'
  | 'ray'
  | 'rectangle'
  | 'trend_angle'
  | 'trend_line'
  | 'triangle'
  | 'vertical_line';

export interface DrawingToolDef {
  id: DrawingToolType;
  label: string;
  requiredPoints: 1 | 2 | 3;
  defaultColor: string;
}

export const DRAWING_TOOLS: readonly DrawingToolDef[] = [
  { id: 'horizontal_line', label: 'Horizontal line', requiredPoints: 1, defaultColor: '#38bdf8' },
  { id: 'parallel_channel', label: 'Parallel Channel', requiredPoints: 3, defaultColor: '#38bdf8' },
  { id: 'pitchfan', label: 'Pitchfan', requiredPoints: 3, defaultColor: '#a78bfa' },
  { id: 'pitchfork', label: 'Pitchfork', requiredPoints: 3, defaultColor: '#f59e0b' },
  { id: 'price_range', label: 'Price Range', requiredPoints: 2, defaultColor: '#10b981' },
  { id: 'ray', label: 'Ray', requiredPoints: 2, defaultColor: '#38bdf8' },
  { id: 'rectangle', label: 'Rectangle', requiredPoints: 2, defaultColor: '#38bdf8' },
  { id: 'trend_angle', label: 'Trend Angle', requiredPoints: 2, defaultColor: '#60a5fa' },
  { id: 'trend_line', label: 'Trend Line', requiredPoints: 2, defaultColor: '#38bdf8' },
  { id: 'triangle', label: 'Triangle', requiredPoints: 3, defaultColor: '#f472b6' },
  { id: 'vertical_line', label: 'Vertical line', requiredPoints: 1, defaultColor: '#38bdf8' },
] as const;

export const DRAWING_TOOL_MAP: Record<DrawingToolType, DrawingToolDef> = Object.fromEntries(
  DRAWING_TOOLS.map((t) => [t.id, t])
) as Record<DrawingToolType, DrawingToolDef>;

export interface DrawingAnchor {
  timeSec: number;
  price: number;
}

export interface ChartDrawing {
  id: string;
  type: DrawingToolType;
  points: DrawingAnchor[];
  color: string;
  createdAt: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface ProjectedLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function extendRayToBounds(
  origin: ScreenPoint,
  through: ScreenPoint,
  width: number,
  height: number
): ScreenPoint {
  const dx = through.x - origin.x;
  const dy = through.y - origin.y;
  if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) {
    return { x: width, y: origin.y };
  }

  let tMax = Number.POSITIVE_INFINITY;
  if (dx > 1e-4) tMax = Math.min(tMax, (width - origin.x) / dx);
  else if (dx < -1e-4) tMax = Math.min(tMax, (0 - origin.x) / dx);

  if (dy > 1e-4) tMax = Math.min(tMax, (height - origin.y) / dy);
  else if (dy < -1e-4) tMax = Math.min(tMax, (0 - origin.y) / dy);

  if (!Number.isFinite(tMax) || tMax <= 0) {
    return through;
  }

  return {
    x: origin.x + dx * tMax,
    y: origin.y + dy * tMax,
  };
}

export function computeParallelChannelLines(
  p1: ScreenPoint,
  p2: ScreenPoint,
  p3: ScreenPoint
): {
  baseLine: ProjectedLine;
  parallelLine: ProjectedLine;
  midLine: ProjectedLine;
  polygonPoints: ScreenPoint[];
} {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const lenSq = dx * dx + dy * dy;

  // Offset perpendicular to line p1->p2 or direct vertical/screen offset to p3
  let ox = 0;
  let oy = p3.y - p1.y;
  if (lenSq > 1e-3) {
    const t = ((p3.x - p1.x) * dx + (p3.y - p1.y) * dy) / lenSq;
    const projX = p1.x + t * dx;
    const projY = p1.y + t * dy;
    ox = p3.x - projX;
    oy = p3.y - projY;
  }

  const p1b = { x: p1.x + ox, y: p1.y + oy };
  const p2b = { x: p2.x + ox, y: p2.y + oy };

  return {
    baseLine: { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y },
    parallelLine: { x1: p1b.x, y1: p1b.y, x2: p2b.x, y2: p2b.y },
    midLine: {
      x1: (p1.x + p1b.x) / 2,
      y1: (p1.y + p1b.y) / 2,
      x2: (p2.x + p2b.x) / 2,
      y2: (p2.y + p2b.y) / 2,
    },
    polygonPoints: [p1, p2, p2b, p1b],
  };
}

export function computePitchforkGeometry(
  p1: ScreenPoint,
  p2: ScreenPoint,
  p3: ScreenPoint,
  width: number,
  height: number
): {
  median: ProjectedLine;
  upperProng: ProjectedLine;
  lowerProng: ProjectedLine;
  handleBar: ProjectedLine;
} {
  const mid = { x: (p2.x + p3.x) / 2, y: (p2.y + p3.y) / 2 };
  const medianEnd = extendRayToBounds(p1, mid, width, height);
  const dx = medianEnd.x - p1.x;
  const dy = medianEnd.y - p1.y;

  const upperEnd = extendRayToBounds(p2, { x: p2.x + dx, y: p2.y + dy }, width, height);
  const lowerEnd = extendRayToBounds(p3, { x: p3.x + dx, y: p3.y + dy }, width, height);

  return {
    median: { x1: p1.x, y1: p1.y, x2: medianEnd.x, y2: medianEnd.y },
    upperProng: { x1: p2.x, y1: p2.y, x2: upperEnd.x, y2: upperEnd.y },
    lowerProng: { x1: p3.x, y1: p3.y, x2: lowerEnd.x, y2: lowerEnd.y },
    handleBar: { x1: p2.x, y1: p2.y, x2: p3.x, y2: p3.y },
  };
}

export function computePitchfanGeometry(
  p1: ScreenPoint,
  p2: ScreenPoint,
  p3: ScreenPoint,
  width: number,
  height: number
): {
  rays: ProjectedLine[];
  handleBar: ProjectedLine;
} {
  const mid = { x: (p2.x + p3.x) / 2, y: (p2.y + p3.y) / 2 };
  const q1 = { x: (p2.x + mid.x) / 2, y: (p2.y + mid.y) / 2 };
  const q3 = { x: (mid.x + p3.x) / 2, y: (mid.y + p3.y) / 2 };

  const targets = [p2, q1, mid, q3, p3];
  const rays = targets.map((pt) => {
    const end = extendRayToBounds(p1, pt, width, height);
    return { x1: p1.x, y1: p1.y, x2: end.x, y2: end.y };
  });

  return {
    rays,
    handleBar: { x1: p2.x, y1: p2.y, x2: p3.x, y2: p3.y },
  };
}

export function computeTrendAngleDeg(p1: ScreenPoint, p2: ScreenPoint): number {
  const dx = p2.x - p1.x;
  const dy = p1.y - p2.y; // Invert screen Y so upward slope is positive angle
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  return Math.round(angle * 10) / 10;
}

const STORAGE_KEY_PREFIX = 'option_trading_drawings_v1_';

export function loadDrawingsForSymbol(symbol: string): ChartDrawing[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${symbol}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ChartDrawing =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as ChartDrawing).id === 'string' &&
        typeof (item as ChartDrawing).type === 'string' &&
        Array.isArray((item as ChartDrawing).points)
    );
  } catch {
    return [];
  }
}

export function saveDrawingsForSymbol(symbol: string, drawings: readonly ChartDrawing[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(`${STORAGE_KEY_PREFIX}${symbol}`, JSON.stringify(drawings));
  } catch {
    // Ignore storage quota errors
  }
}

export type DrawingHandleKind = 'move' | 'anchor';

export interface DrawingHandle {
  kind: DrawingHandleKind;
  index: number;
  point: ScreenPoint;
}

export interface DrawingHitResult {
  drawingId: string;
  kind: 'move' | 'anchor' | 'body';
  anchorIndex?: number;
}

export interface ProjectedDrawingItem {
  id: string;
  type: DrawingToolType;
  points: ScreenPoint[];
}

function clampCoord(val: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

export function getDrawingMiddleHandle(
  type: DrawingToolType,
  pts: readonly ScreenPoint[],
  paneWidth: number,
  paneHeight: number
): ScreenPoint | null {
  if (pts.length === 0) return null;
  const p0 = pts[0];
  const p1 = pts[1];
  const p2 = pts[2];

  if (type === 'horizontal_line') {
    const safeMinX = Math.min(44, paneWidth * 0.15);
    const safeMaxX = Math.max(safeMinX, paneWidth - 88);
    const x =
      paneWidth > 0
        ? p0.x >= safeMinX && p0.x <= safeMaxX
          ? p0.x
          : clampCoord(p0.x, safeMinX, safeMaxX)
        : p0.x;
    return { x, y: p0.y };
  }

  if (type === 'vertical_line') {
    const safeMinY = Math.min(44, paneHeight * 0.15);
    const safeMaxY = Math.max(safeMinY, paneHeight - 44);
    const y =
      paneHeight > 0
        ? p0.y >= safeMinY && p0.y <= safeMaxY
          ? p0.y
          : clampCoord(p0.y, safeMinY, safeMaxY)
        : p0.y;
    return { x: p0.x, y };
  }

  if (
    (type === 'trend_line' ||
      type === 'ray' ||
      type === 'trend_angle' ||
      type === 'rectangle' ||
      type === 'price_range') &&
    p1
  ) {
    return {
      x: (p0.x + p1.x) / 2,
      y: (p0.y + p1.y) / 2,
    };
  }

  if (type === 'parallel_channel' && p1 && p2) {
    const ch = computeParallelChannelLines(p0, p1, p2);
    const poly = ch.polygonPoints;
    const sumX = poly.reduce((acc, pt) => acc + pt.x, 0);
    const sumY = poly.reduce((acc, pt) => acc + pt.y, 0);
    return { x: sumX / poly.length, y: sumY / poly.length };
  }

  if ((type === 'pitchfork' || type === 'pitchfan') && p1 && p2) {
    const barMidX = (p1.x + p2.x) / 2;
    const barMidY = (p1.y + p2.y) / 2;
    return {
      x: (p0.x + barMidX) / 2,
      y: (p0.y + barMidY) / 2,
    };
  }

  if (type === 'triangle' && p1 && p2) {
    return {
      x: (p0.x + p1.x + p2.x) / 3,
      y: (p0.y + p1.y + p2.y) / 3,
    };
  }

  if (p1) {
    return { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
  }
  return { x: p0.x, y: p0.y };
}

export function getDrawingHandles(
  type: DrawingToolType,
  pts: readonly ScreenPoint[],
  paneWidth: number,
  paneHeight: number
): DrawingHandle[] {
  const handles: DrawingHandle[] = [];
  const middle = getDrawingMiddleHandle(type, pts, paneWidth, paneHeight);

  if (type === 'horizontal_line' || type === 'vertical_line') {
    if (middle) {
      handles.push({ kind: 'move', index: 0, point: middle });
    }
    return handles;
  }

  for (let i = 0; i < pts.length; i += 1) {
    handles.push({ kind: 'anchor', index: i, point: pts[i] });
  }
  if (middle && pts.length >= 2) {
    handles.push({ kind: 'move', index: -1, point: middle });
  }
  return handles;
}

export function distanceToSegment(p: ScreenPoint, a: ScreenPoint, b: ScreenPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

export function isPointInPolygon(p: ScreenPoint, polygon: readonly ScreenPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isPointOnDrawingBody(
  point: ScreenPoint,
  type: DrawingToolType,
  pts: readonly ScreenPoint[],
  paneWidth: number,
  paneHeight: number,
  lineTolerance: number
): boolean {
  if (pts.length === 0) return false;
  const p0 = pts[0];
  const p1 = pts[1];
  const p2 = pts[2];

  if (type === 'horizontal_line') {
    return Math.abs(point.y - p0.y) <= lineTolerance && point.x >= 0 && point.x <= paneWidth;
  }

  if (type === 'vertical_line') {
    return Math.abs(point.x - p0.x) <= lineTolerance && point.y >= 0 && point.y <= paneHeight;
  }

  if ((type === 'trend_line' || type === 'trend_angle') && p1) {
    return distanceToSegment(point, p0, p1) <= lineTolerance;
  }

  if (type === 'ray' && p1) {
    const end = extendRayToBounds(p0, p1, paneWidth, paneHeight);
    return distanceToSegment(point, p0, end) <= lineTolerance;
  }

  if ((type === 'rectangle' || type === 'price_range') && p1) {
    const left = Math.min(p0.x, p1.x);
    const right = Math.max(p0.x, p1.x);
    const top = Math.min(p0.y, p1.y);
    const bottom = Math.max(p0.y, p1.y);
    const expandedRight = type === 'price_range' ? Math.max(right, left + 16) : right;
    return (
      point.x >= left - lineTolerance &&
      point.x <= expandedRight + lineTolerance &&
      point.y >= top - lineTolerance &&
      point.y <= bottom + lineTolerance
    );
  }

  if (type === 'parallel_channel' && p1 && p2) {
    const ch = computeParallelChannelLines(p0, p1, p2);
    if (isPointInPolygon(point, ch.polygonPoints)) return true;
    return (
      distanceToSegment(
        point,
        { x: ch.baseLine.x1, y: ch.baseLine.y1 },
        { x: ch.baseLine.x2, y: ch.baseLine.y2 }
      ) <= lineTolerance ||
      distanceToSegment(
        point,
        { x: ch.parallelLine.x1, y: ch.parallelLine.y1 },
        { x: ch.parallelLine.x2, y: ch.parallelLine.y2 }
      ) <= lineTolerance ||
      distanceToSegment(
        point,
        { x: ch.midLine.x1, y: ch.midLine.y1 },
        { x: ch.midLine.x2, y: ch.midLine.y2 }
      ) <= lineTolerance
    );
  }

  if (type === 'pitchfork' && p1 && p2) {
    const pf = computePitchforkGeometry(p0, p1, p2, paneWidth, paneHeight);
    return (
      distanceToSegment(point, { x: pf.handleBar.x1, y: pf.handleBar.y1 }, { x: pf.handleBar.x2, y: pf.handleBar.y2 }) <= lineTolerance ||
      distanceToSegment(point, { x: pf.median.x1, y: pf.median.y1 }, { x: pf.median.x2, y: pf.median.y2 }) <= lineTolerance ||
      distanceToSegment(point, { x: pf.upperProng.x1, y: pf.upperProng.y1 }, { x: pf.upperProng.x2, y: pf.upperProng.y2 }) <= lineTolerance ||
      distanceToSegment(point, { x: pf.lowerProng.x1, y: pf.lowerProng.y1 }, { x: pf.lowerProng.x2, y: pf.lowerProng.y2 }) <= lineTolerance
    );
  }

  if (type === 'pitchfan' && p1 && p2) {
    const fan = computePitchfanGeometry(p0, p1, p2, paneWidth, paneHeight);
    if (
      distanceToSegment(point, { x: fan.handleBar.x1, y: fan.handleBar.y1 }, { x: fan.handleBar.x2, y: fan.handleBar.y2 }) <= lineTolerance
    ) {
      return true;
    }
    return fan.rays.some(
      (ray) =>
        distanceToSegment(point, { x: ray.x1, y: ray.y1 }, { x: ray.x2, y: ray.y2 }) <= lineTolerance
    );
  }

  if (type === 'triangle' && p1 && p2) {
    if (isPointInPolygon(point, [p0, p1, p2])) return true;
    return (
      distanceToSegment(point, p0, p1) <= lineTolerance ||
      distanceToSegment(point, p1, p2) <= lineTolerance ||
      distanceToSegment(point, p2, p0) <= lineTolerance
    );
  }

  return false;
}

export function hitTestDrawings(
  point: ScreenPoint,
  projected: readonly ProjectedDrawingItem[],
  paneWidth: number,
  paneHeight: number,
  options?: { selectedDrawingId?: string | null; isTouch?: boolean }
): DrawingHitResult | null {
  if (projected.length === 0) return null;
  const isTouch = Boolean(options?.isTouch);
  const handleRadius = isTouch ? 24 : 14;
  const bodyTolerance = isTouch ? 12 : 9;
  const selectedId = options?.selectedDrawingId ?? null;

  // Test selected drawing first, then topmost (last drawn) downward
  const ordered = [...projected].reverse();
  if (selectedId) {
    const selectedIdx = ordered.findIndex((d) => d.id === selectedId);
    if (selectedIdx > 0) {
      const [sel] = ordered.splice(selectedIdx, 1);
      ordered.unshift(sel);
    }
  }

  // Pass 1: Middle move dot (highest priority so grabbing center dot always moves the drawing)
  for (const item of ordered) {
    const middle = getDrawingMiddleHandle(item.type, item.points, paneWidth, paneHeight);
    if (middle && Math.hypot(point.x - middle.x, point.y - middle.y) <= handleRadius) {
      return { drawingId: item.id, kind: 'move' };
    }
  }

  // Pass 2: Endpoint / vertex anchor dots (resize / rotate)
  for (const item of ordered) {
    if (item.type === 'horizontal_line' || item.type === 'vertical_line') continue;
    let bestIdx = -1;
    let bestDist = handleRadius;
    for (let i = 0; i < item.points.length; i += 1) {
      const d = Math.hypot(point.x - item.points[i].x, point.y - item.points[i].y);
      if (d <= bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      return { drawingId: item.id, kind: 'anchor', anchorIndex: bestIdx };
    }
  }

  // Pass 3: Line / shape body
  // On touchscreens, only allow body drag on the currently selected drawing so
  // swiping or pinching across unselected horizontal lines/rectangles/channels
  // never accidentally locks chart pan/zoom.
  for (const item of ordered) {
    if (isTouch && item.id !== selectedId) continue;
    if (
      isPointOnDrawingBody(point, item.type, item.points, paneWidth, paneHeight, bodyTolerance)
    ) {
      return { drawingId: item.id, kind: 'body' };
    }
  }

  return null;
}

export function timeSecToLogical(
  timeSec: number,
  candles: readonly { time: number }[],
  intervalSeconds: number
): number | null {
  if (!Number.isFinite(timeSec) || candles.length === 0) return null;
  const safeInterval = Math.max(1, intervalSeconds);
  const lastIdx = candles.length - 1;
  const firstTime = candles[0].time;
  const lastTime = candles[lastIdx].time;

  if (timeSec <= firstTime) {
    return (timeSec - firstTime) / safeInterval;
  }
  if (timeSec >= lastTime) {
    return lastIdx + (timeSec - lastTime) / safeInterval;
  }

  // Binary search for bracketing candle indices
  let lo = 0;
  let hi = lastIdx;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= timeSec) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const t0 = candles[lo].time;
  const t1 = candles[hi].time;
  const span = t1 - t0;
  if (span <= 0) return lo;
  return lo + (timeSec - t0) / span;
}

export function logicalToTimeSec(
  logical: number,
  candles: readonly { time: number }[],
  intervalSeconds: number
): number | null {
  if (!Number.isFinite(logical) || candles.length === 0) return null;
  const safeInterval = Math.max(1, intervalSeconds);
  const lastIdx = candles.length - 1;

  if (logical <= 0) {
    return candles[0].time + logical * safeInterval;
  }
  if (logical >= lastIdx) {
    return candles[lastIdx].time + (logical - lastIdx) * safeInterval;
  }

  const lo = Math.floor(logical);
  const hi = Math.min(lastIdx, lo + 1);
  const frac = logical - lo;
  return candles[lo].time + (candles[hi].time - candles[lo].time) * frac;
}

