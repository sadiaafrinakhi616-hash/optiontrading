import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKEND_UNAVAILABLE_AUTH_MESSAGE,
  buildClientFallbackCandles,
  fetchWithTimeout,
  parseApiResponse,
  resolveApiUrl,
  stepClientFallbackCandle,
} from './apiClient.ts';
import { SmoothOTCEngine } from '../shared/otcEngine.ts';
import { DEFAULT_OTC_CONTROLS } from '../shared/trading.ts';

test('resolveApiUrl keeps relative paths on same-origin and prepends configured external base cleanly', () => {
  assert.equal(resolveApiUrl('/api/auth/login', ''), '/api/auth/login');
  assert.equal(
    resolveApiUrl('/api/auth/login', 'https://api.example.com/'),
    'https://api.example.com/api/auth/login'
  );
  assert.equal(
    resolveApiUrl('https://other.example.com/x', 'https://api.example.com'),
    'https://other.example.com/x'
  );
});

test('parseApiResponse never throws SyntaxError on empty 404 or HTML responses from static hosts', async () => {
  const empty404 = new Response('', { status: 404, headers: { 'content-type': 'text/plain' } });
  const r1 = await parseApiResponse<{ otpRequired?: boolean }>(empty404, 'Login failed.');
  assert.equal(r1.ok, false);
  assert.equal(r1.isBackendUnavailable, true);
  assert.equal(r1.error, BACKEND_UNAVAILABLE_AUTH_MESSAGE);

  const html404 = new Response('<!doctype html><html><body>Not Found</body></html>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
  const r2 = await parseApiResponse<{ otpRequired?: boolean }>(html404, 'Login failed.');
  assert.equal(r2.ok, false);
  assert.equal(r2.isBackendUnavailable, true);
  assert.equal(r2.error, BACKEND_UNAVAILABLE_AUTH_MESSAGE);

  const validErr = new Response(JSON.stringify({ error: 'Invalid email or password.' }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });
  const r3 = await parseApiResponse<{ error?: string }>(validErr, 'Login failed.');
  assert.equal(r3.ok, false);
  assert.equal(r3.isBackendUnavailable, false);
  assert.equal(r3.error, 'Invalid email or password.');

  const validOk = new Response(JSON.stringify({ otpRequired: true, challengeToken: 'abc' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const r4 = await parseApiResponse<{ otpRequired?: boolean; challengeToken?: string }>(
    validOk,
    'Login failed.'
  );
  assert.equal(r4.ok, true);
  assert.equal(r4.isBackendUnavailable, false);
  assert.equal(r4.data?.otpRequired, true);
});

test('parseApiResponse returns a clear file-too-large message for HTTP 413 responses', async () => {
  const expectedMsg = 'Uploaded files are too large. Please upload smaller photos and try again.';

  const plain413 = new Response('Request Entity Too Large', {
    status: 413,
    headers: { 'content-type': 'text/plain' },
  });
  const r1 = await parseApiResponse(plain413, 'Failed to submit ID verification.');
  assert.equal(r1.ok, false);
  assert.equal(r1.status, 413);
  assert.equal(r1.isBackendUnavailable, false);
  assert.equal(r1.error, expectedMsg);

  const empty413 = new Response('', { status: 413 });
  const r2 = await parseApiResponse(empty413, 'Failed to submit ID verification.');
  assert.equal(r2.ok, false);
  assert.equal(r2.error, expectedMsg);

  const html413 = new Response('<html><body>413 Payload Too Large</body></html>', {
    status: 413,
    headers: { 'content-type': 'text/html' },
  });
  const r3 = await parseApiResponse(html413, 'Failed to submit ID verification.');
  assert.equal(r3.ok, false);
  assert.equal(r3.isBackendUnavailable, false);
  assert.equal(r3.error, expectedMsg);

  const json413 = new Response(JSON.stringify({ error: 'Custom 413 message' }), {
    status: 413,
    headers: { 'content-type': 'application/json' },
  });
  const r4 = await parseApiResponse(json413, 'Failed to submit ID verification.');
  assert.equal(r4.ok, false);
  assert.equal(r4.error, 'Custom 413 message');
});

test('buildClientFallbackCandles produces continuous bounded OHLC bars for static fallback', () => {
  const bars = buildClientFallbackCandles('EURUSD_OTC', '1m', 50, 1700000000000);
  assert.equal(bars.length, 50);
  for (let i = 1; i < bars.length; i += 1) {
    assert.equal(bars[i].open, bars[i - 1].close);
    assert.ok(bars[i].high >= Math.max(bars[i].open, bars[i].close));
    assert.ok(bars[i].low <= Math.min(bars[i].open, bars[i].close));
  }
});

test('stepClientFallbackCandle interpolates targetPrice smoothly and rolls over at exact timeframe bucket', () => {
  const engine = new SmoothOTCEngine();
  const baseMs = 1700000040000; // 1700000040s, 1m bucket = 1700000040 (since 1700000040 % 60 === 40 -> floor is 1700000040 - 40 = 1700000000? wait: 1700000040 / 60 = 28333334.0)
  const stepSec = 60;
  const bucket0 = Math.floor(Math.floor(baseMs / 1000) / stepSec) * stepSec;
  const prevBar = {
    time: bucket0,
    open: 1.095,
    high: 1.0952,
    low: 1.0948,
    close: 1.0951,
  };

  // Same bucket target interpolation
  const step1 = stepClientFallbackCandle({
    engine,
    symbol: 'EURUSD_OTC',
    timeframe: '1m',
    prevBar,
    nowMs: bucket0 * 1000 + 5000,
    targetPrice: 1.0961,
  });
  assert.equal(step1.time, bucket0);
  assert.equal(step1.open, prevBar.open);
  assert.ok(step1.close > prevBar.close && step1.close <= 1.0961);
  assert.ok(step1.high >= Math.max(step1.open, step1.close));
  assert.ok(step1.low <= Math.min(step1.open, step1.close));

  // Cross timeframe boundary -> new candle opens at previous close
  const nextBucketMs = (bucket0 + stepSec) * 1000 + 260;
  const step2 = stepClientFallbackCandle({
    engine,
    symbol: 'EURUSD_OTC',
    timeframe: '1m',
    prevBar: step1,
    nowMs: nextBucketMs,
    control: {
      ...DEFAULT_OTC_CONTROLS.EURUSD_OTC,
      controlMode: 'FORCE_UP',
    },
    anchorPrice: step1.close,
  });
  assert.equal(step2.time, bucket0 + stepSec);
  assert.equal(step2.open, step1.close);
  assert.ok(step2.high >= Math.max(step2.open, step2.close));
  assert.ok(step2.low <= Math.min(step2.open, step2.close));
});

test('fetchWithTimeout returns fast responses, aborts stalled requests, and respects caller signals', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;
    const okRes = await fetchWithTimeout('https://example.test/fast', {}, 1000);
    assert.equal(okRes.status, 200);

    globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      })) as typeof fetch;

    await assert.rejects(
      () => fetchWithTimeout('https://example.test/slow', {}, 250),
      /Request timed out after 250ms/
    );

    const caller = new AbortController();
    const pending = fetchWithTimeout('https://example.test/abort', { signal: caller.signal }, 2000);
    caller.abort();
    await assert.rejects(() => pending);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

