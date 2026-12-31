import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { createCompressionMiddleware } from './httpCompression.ts';

async function withTestServer(fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(createCompressionMiddleware());
  app.get('/large-json', (_req, res) => {
    res.json({
      candles: Array.from({ length: 80 }, (_, i) => ({
        time: 1700000000 + i * 60,
        open: 1.1,
        high: 1.102,
        low: 1.099,
        close: 1.101,
        volume: 100 + i,
      })),
    });
  });
  app.get('/tiny-json', (_req, res) => {
    res.json({ ok: true });
  });
  app.get('/sse', (_req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.flushHeaders();
    res.write('data: {"ok":true}\n\n');
    res.end();
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('createCompressionMiddleware gzips large JSON, skips tiny JSON, and never compresses SSE', async () => {
  await withTestServer(async (baseUrl) => {
    // Use raw http so fetch doesn't auto-decompress and hide Content-Encoding
    const http = await import('node:http');
    const getRaw = (path: string, acceptEncoding: string) =>
      new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>(
        (resolve, reject) => {
          const req = http.get(
            `${baseUrl}${path}`,
            { headers: { 'Accept-Encoding': acceptEncoding } },
            (res) => {
              const chunks: Buffer[] = [];
              res.on('data', (c: Buffer) => chunks.push(c));
              res.on('end', () =>
                resolve({
                  status: res.statusCode ?? 0,
                  headers: res.headers,
                  body: Buffer.concat(chunks),
                })
              );
            }
          );
          req.on('error', reject);
        }
      );

    const large = await getRaw('/large-json', 'gzip');
    assert.equal(large.status, 200);
    assert.equal(large.headers['content-encoding'], 'gzip');
    const unzipped = JSON.parse(zlib.gunzipSync(large.body).toString('utf8')) as { candles: unknown[] };
    assert.equal(unzipped.candles.length, 80);
    assert.ok(large.body.length < zlib.gunzipSync(large.body).length);

    const tiny = await getRaw('/tiny-json', 'gzip');
    assert.equal(tiny.status, 200);
    assert.equal(tiny.headers['content-encoding'], undefined);
    assert.deepEqual(JSON.parse(tiny.body.toString('utf8')), { ok: true });

    const sse = await getRaw('/sse', 'gzip, br');
    assert.equal(sse.status, 200);
    assert.equal(sse.headers['content-encoding'], undefined);
    assert.equal(sse.body.toString('utf8'), 'data: {"ok":true}\n\n');
  });
});
