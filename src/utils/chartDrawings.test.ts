import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAWING_TOOLS,
  computeParallelChannelLines,
  computePitchfanGeometry,
  computePitchforkGeometry,
  computeTrendAngleDeg,
  extendRayToBounds,
  getDrawingMiddleHandle,
  hitTestDrawings,
  logicalToTimeSec,
  timeSecToLogical,
} from './chartDrawings';

test('DRAWING_TOOLS includes all 11 requested Quotex drawing tools in order', () => {
  const labels = DRAWING_TOOLS.map((t) => t.label);
  assert.deepEqual(labels, [
    'Horizontal line',
    'Parallel Channel',
    'Pitchfan',
    'Pitchfork',
    'Price Range',
    'Ray',
    'Rectangle',
    'Trend Angle',
    'Trend Line',
    'Triangle',
    'Vertical line',
  ]);
});

test('extendRayToBounds projects forward ray cleanly to canvas boundary', () => {
  const topClip = extendRayToBounds({ x: 100, y: 200 }, { x: 200, y: 150 }, 1000, 600);
  assert.equal(topClip.x, 500);
  assert.equal(topClip.y, 0);

  const rightClip = extendRayToBounds({ x: 100, y: 200 }, { x: 200, y: 190 }, 1000, 600);
  assert.equal(rightClip.x, 1000);
  assert.equal(rightClip.y, 110);
});

test('computeParallelChannelLines offsets parallel line to match third anchor', () => {
  const geom = computeParallelChannelLines(
    { x: 100, y: 300 },
    { x: 300, y: 300 },
    { x: 200, y: 220 }
  );
  assert.equal(geom.parallelLine.y1, 220);
  assert.equal(geom.parallelLine.y2, 220);
  assert.equal(geom.midLine.y1, 260);
  assert.equal(geom.polygonPoints.length, 4);
});

test('computePitchforkGeometry and computePitchfanGeometry generate median and outer lines', () => {
  const fork = computePitchforkGeometry(
    { x: 100, y: 300 },
    { x: 200, y: 200 },
    { x: 220, y: 340 },
    900,
    500
  );
  assert.equal(fork.median.x1, 100);
  assert.ok(fork.median.x2 > 220);
  assert.ok(fork.upperProng.x2 > 200);
  assert.ok(fork.lowerProng.x2 > 220);

  const fan = computePitchfanGeometry(
    { x: 100, y: 300 },
    { x: 200, y: 200 },
    { x: 220, y: 340 },
    900,
    500
  );
  assert.equal(fan.rays.length, 5);
});

test('computeTrendAngleDeg returns positive upward angles and negative downward angles', () => {
  assert.equal(computeTrendAngleDeg({ x: 100, y: 200 }, { x: 200, y: 100 }), 45);
  assert.equal(computeTrendAngleDeg({ x: 100, y: 200 }, { x: 200, y: 200 }), 0);
  assert.equal(computeTrendAngleDeg({ x: 100, y: 100 }, { x: 200, y: 200 }), -45);
});

test('getDrawingMiddleHandle returns grabbable center dot for horizontal, vertical, and multi-point shapes', () => {
  // Horizontal line clamps off-screen anchor X into visible pane while keeping Y exact
  assert.deepEqual(getDrawingMiddleHandle('horizontal_line', [{ x: -50, y: 180 }], 800, 400), {
    x: 44,
    y: 180,
  });
  assert.deepEqual(getDrawingMiddleHandle('horizontal_line', [{ x: 950, y: 180 }], 800, 400), {
    x: 712,
    y: 180,
  });
  assert.deepEqual(getDrawingMiddleHandle('vertical_line', [{ x: 250, y: 900 }], 800, 400), {
    x: 250,
    y: 356,
  });
  assert.deepEqual(
    getDrawingMiddleHandle('trend_line', [{ x: 100, y: 300 }, { x: 300, y: 100 }], 800, 400),
    { x: 200, y: 200 }
  );
  assert.deepEqual(
    getDrawingMiddleHandle('triangle', [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 0, y: 300 }], 800, 400),
    { x: 100, y: 100 }
  );
});

test('hitTestDrawings prioritizes middle move dot over anchor endpoints and body', () => {
  const projected = [
    {
      id: 'trend-1',
      type: 'trend_line' as const,
      points: [
        { x: 100, y: 300 },
        { x: 300, y: 100 },
      ],
    },
    {
      id: 'hline-1',
      type: 'horizontal_line' as const,
      points: [{ x: 240, y: 200 }],
    },
  ];

  // Middle dot of trend line at (200, 200)
  assert.deepEqual(hitTestDrawings({ x: 200, y: 200 }, projected, 800, 400), {
    drawingId: 'trend-1',
    kind: 'move',
  });

  // Endpoint anchor of trend line at (300, 100)
  assert.deepEqual(hitTestDrawings({ x: 302, y: 101 }, projected, 800, 400), {
    drawingId: 'trend-1',
    kind: 'anchor',
    anchorIndex: 1,
  });

  // Middle dot of horizontal line at (240, 200)
  assert.deepEqual(hitTestDrawings({ x: 240, y: 204 }, projected, 800, 400), {
    drawingId: 'hline-1',
    kind: 'move',
  });

  // Line body of horizontal line far from dot
  assert.deepEqual(hitTestDrawings({ x: 500, y: 202 }, projected, 800, 400), {
    drawingId: 'hline-1',
    kind: 'body',
  });

  // Touch allows larger grab radius around middle dot
  assert.deepEqual(
    hitTestDrawings({ x: 240, y: 219 }, projected, 800, 400, { isTouch: true }),
    { drawingId: 'hline-1', kind: 'move' }
  );
  assert.equal(hitTestDrawings({ x: 240, y: 219 }, projected, 800, 400, { isTouch: false }), null);

  // Touch ignores unselected line bodies so mobile scroll/pinch never gets locked
  assert.equal(
    hitTestDrawings({ x: 500, y: 202 }, projected, 800, 400, { isTouch: true }),
    null
  );
  // Once selected, body drag works cleanly on touch as well
  assert.deepEqual(
    hitTestDrawings({ x: 500, y: 202 }, projected, 800, 400, {
      isTouch: true,
      selectedDrawingId: 'hline-1',
    }),
    { drawingId: 'hline-1', kind: 'body' }
  );
});

test('timeSecToLogical and logicalToTimeSec round-trip smoothly across past, interior, and future', () => {
  const candles = [
    { time: 1000 },
    { time: 1060 },
    { time: 1120 },
    { time: 1180 },
  ];

  // Between candle 1 and 2
  const midLogical = timeSecToLogical(1090, candles, 60);
  assert.equal(midLogical, 1.5);
  assert.equal(logicalToTimeSec(midLogical!, candles, 60), 1090);

  // Future extrapolation
  const futureLogical = timeSecToLogical(1300, candles, 60);
  assert.equal(futureLogical, 5);
  assert.equal(logicalToTimeSec(futureLogical!, candles, 60), 1300);

  // Past extrapolation
  const pastLogical = timeSecToLogical(940, candles, 60);
  assert.equal(pastLogical, -1);
  assert.equal(logicalToTimeSec(pastLogical!, candles, 60), 940);
});
