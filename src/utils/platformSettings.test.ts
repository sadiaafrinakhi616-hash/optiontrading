import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PLATFORM_SETTINGS,
  clampGridOpacity,
  formatTimeWithOffset,
  formatUtcOffsetTag,
  getChartThemePalette,
  sanitizePlatformSettings,
} from './platformSettings';

test('clampGridOpacity bounds values cleanly between 0 and 20', () => {
  assert.equal(clampGridOpacity(-5), 0);
  assert.equal(clampGridOpacity(0), 0);
  assert.equal(clampGridOpacity(8.4), 8);
  assert.equal(clampGridOpacity(20), 20);
  assert.equal(clampGridOpacity(99), 20);
  assert.equal(clampGridOpacity(Number.NaN), DEFAULT_PLATFORM_SETTINGS.gridOpacity);
});

test('sanitizePlatformSettings preserves valid fields and falls back on invalid inputs', () => {
  const sanitized = sanitizePlatformSettings({
    chartStyle: 'heiken_ashi',
    themeTemplate: 'light',
    gridOpacity: 14,
    autoScrolling: false,
    oneClickTrade: false,
    timezoneOffsetMinutes: 360,
    language: 'bn',
    soundEnabled: false,
  });

  assert.equal(sanitized.chartStyle, 'heiken_ashi');
  assert.equal(sanitized.themeTemplate, 'light');
  assert.equal(sanitized.gridOpacity, 14);
  assert.equal(sanitized.autoScrolling, false);
  assert.equal(sanitized.oneClickTrade, false);
  assert.equal(sanitized.timezoneOffsetMinutes, 360);
  assert.equal(sanitized.language, 'bn');
  assert.equal(sanitized.soundEnabled, false);

  const fallback = sanitizePlatformSettings({
    chartStyle: 'unknown' as never,
    timezoneOffsetMinutes: 999,
    gridOpacity: -2,
  });
  assert.equal(fallback.chartStyle, 'candles');
  assert.equal(fallback.timezoneOffsetMinutes, 0);
  assert.equal(fallback.gridOpacity, 0);
});

test('formatTimeWithOffset and formatUtcOffsetTag render shifted clocks accurately', () => {
  const baseUtcMs = Date.UTC(2026, 11, 4, 16, 35, 38);
  assert.equal(formatTimeWithOffset(baseUtcMs, 0), '16:35:38');
  assert.equal(formatTimeWithOffset(baseUtcMs, 360), '22:35:38');
  assert.equal(formatTimeWithOffset(baseUtcMs, 330, false), '22:05');
  assert.equal(formatTimeWithOffset(baseUtcMs, -300), '11:35:38');

  assert.equal(formatUtcOffsetTag(0), 'UTC');
  assert.equal(formatUtcOffsetTag(360), 'UTC+6');
  assert.equal(formatUtcOffsetTag(330), 'UTC+5:30');
  assert.equal(formatUtcOffsetTag(-300), 'UTC-5');
});

test('getChartThemePalette maps gridOpacity to alpha and switches light/twilight/full_night', () => {
  const zeroGrid = getChartThemePalette('full_night', 0);
  assert.ok(zeroGrid.gridColor.endsWith(', 0)'));

  const lightPalette = getChartThemePalette('light', 10);
  assert.equal(lightPalette.chartBg, '#f8fafc');
  assert.ok(lightPalette.gridColor.includes('15, 23, 42'));

  const twilightPalette = getChartThemePalette('twilight', 8);
  assert.equal(twilightPalette.chartBg, '#161e2e');
});

test('sanitizePlatformSettings validates candle colors, chartBgImage, and chartBgOpacity', async () => {
  const { hexToRgba, isValidChartBgImage, clampChartBgOpacity } = await import('./platformSettings');
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  assert.equal(isValidChartBgImage(tinyPng), true);
  assert.equal(isValidChartBgImage('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
  assert.equal(isValidChartBgImage('javascript:alert(1)'), false);
  assert.equal(hexToRgba('#00a84c', 0.85), 'rgba(0, 168, 76, 0.85)');
  assert.equal(clampChartBgOpacity(0), 0.1);
  assert.equal(clampChartBgOpacity(1.5), 1);

  const sanitized = sanitizePlatformSettings({
    upCandleColor: '#00B4FF',
    downCandleColor: '#ffc247',
    chartBgImage: tinyPng,
    chartBgOpacity: 0.65,
  });
  assert.equal(sanitized.upCandleColor, '#00b4ff');
  assert.equal(sanitized.downCandleColor, '#ffc247');
  assert.equal(sanitized.chartBgImage, tinyPng);
  assert.equal(sanitized.chartBgOpacity, 0.65);

  const invalid = sanitizePlatformSettings({
    upCandleColor: 'not-a-color',
    downCandleColor: 'red',
    chartBgImage: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    chartBgOpacity: Number.NaN,
  });
  assert.equal(invalid.upCandleColor, DEFAULT_PLATFORM_SETTINGS.upCandleColor);
  assert.equal(invalid.downCandleColor, DEFAULT_PLATFORM_SETTINGS.downCandleColor);
  assert.equal(invalid.chartBgImage, null);
  assert.equal(invalid.chartBgOpacity, DEFAULT_PLATFORM_SETTINGS.chartBgOpacity);
});

