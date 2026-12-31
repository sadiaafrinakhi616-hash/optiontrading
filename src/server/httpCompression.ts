import zlib from 'node:zlib';
import type { Request, Response, NextFunction } from 'express';

const COMPRESSIBLE_CONTENT_TYPE =
  /^(?:application\/(?:json|javascript|xml|x-javascript|manifest\+json|ld\+json)|text\/(?:plain|html|css|javascript|xml|csv)|image\/svg\+xml)(?:;|$)/i;

const MIN_COMPRESS_BYTES = 1024;

function chooseEncoding(acceptEncodingHeader: string | string[] | undefined): 'br' | 'gzip' | null {
  const raw = Array.isArray(acceptEncodingHeader)
    ? acceptEncodingHeader.join(',')
    : acceptEncodingHeader ?? '';
  if (!raw) return null;
  const lower = raw.toLowerCase();
  // Prefer Brotli when supported and zlib supports it, else Gzip
  if (/\bbr\b/.test(lower) && typeof zlib.createBrotliCompress === 'function') {
    return 'br';
  }
  if (/\bgzip\b/.test(lower)) {
    return 'gzip';
  }
  return null;
}

/**
 * Zero-dependency HTTP response compression middleware using Node built-in zlib.
 * Dramatically shrinks JSON candle/ticker API payloads and production static bundles
 * on slow mobile networks while strictly skipping SSE streams and already-encoded bodies.
 */
export function createCompressionMiddleware(minBytes = MIN_COMPRESS_BYTES) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }

    const encoding = chooseEncoding(req.headers['accept-encoding']);
    if (!encoding) {
      next();
      return;
    }

    const origEnd = res.end.bind(res) as (...args: unknown[]) => Response;
    const origWrite = res.write.bind(res) as (...args: unknown[]) => boolean;
    let decided = false;
    let bypassed = false;
    let compressor: zlib.Gzip | zlib.BrotliCompress | null = null;

    const shouldCompress = (): boolean => {
      if (res.headersSent) return false;
      if (res.statusCode < 200 || res.statusCode === 204 || res.statusCode === 304) return false;
      if (res.getHeader('Content-Encoding')) return false;
      const contentType = String(res.getHeader('Content-Type') ?? '');
      if (!contentType || contentType.toLowerCase().includes('text/event-stream')) {
        return false;
      }
      return COMPRESSIBLE_CONTENT_TYPE.test(contentType);
    };

    const ensureBypass = () => {
      if (!decided) {
        decided = true;
        bypassed = true;
      }
    };

    const startCompressor = () => {
      res.removeHeader('Content-Length');
      res.setHeader('Content-Encoding', encoding);
      const existingVary = String(res.getHeader('Vary') ?? '').trim();
      if (!existingVary) {
        res.setHeader('Vary', 'Accept-Encoding');
      } else if (!/\baccept-encoding\b/i.test(existingVary)) {
        res.setHeader('Vary', `${existingVary}, Accept-Encoding`);
      }

      const stream =
        encoding === 'br'
          ? zlib.createBrotliCompress({
              params: {
                [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
              },
            })
          : zlib.createGzip({ level: 6 });

      stream.on('data', (chunk: Buffer) => {
        origWrite(chunk);
      });
      stream.on('end', () => {
        origEnd();
      });
      stream.on('error', () => {
        origEnd();
      });
      compressor = stream;
      decided = true;
    };

    const toBuffer = (chunk: unknown, enc?: BufferEncoding): Buffer | null => {
      if (chunk == null) return null;
      if (Buffer.isBuffer(chunk)) return chunk;
      if (chunk instanceof Uint8Array) return Buffer.from(chunk);
      if (typeof chunk === 'string') return Buffer.from(chunk, enc ?? 'utf8');
      return null;
    };

    res.write = ((chunk: unknown, encodingOrCb?: BufferEncoding | ((err?: Error | null) => void), cb?: (err?: Error | null) => void) => {
      const enc = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
      const done = typeof encodingOrCb === 'function' ? encodingOrCb : cb;

      if (bypassed) {
        return origWrite(chunk, encodingOrCb, cb);
      }

      if (!decided) {
        const contentType = String(res.getHeader('Content-Type') ?? '').toLowerCase();
        if (contentType.includes('text/event-stream') || !shouldCompress()) {
          ensureBypass();
          return origWrite(chunk, encodingOrCb, cb);
        }
        startCompressor();
      }

      const buf = toBuffer(chunk, enc);
      if (!buf || !compressor) {
        return origWrite(chunk, encodingOrCb, cb);
      }
      return compressor.write(buf, done);
    }) as Response['write'];

    res.end = ((chunk?: unknown, encodingOrCb?: BufferEncoding | (() => void), cb?: () => void) => {
      const enc = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
      const done = typeof encodingOrCb === 'function' ? encodingOrCb : cb;

      if (bypassed) {
        return origEnd(chunk, encodingOrCb, cb);
      }

      if (compressor) {
        const buf = toBuffer(chunk, enc);
        if (done) res.once('finish', done);
        if (buf && buf.length > 0) {
          compressor.end(buf);
        } else {
          compressor.end();
        }
        return res;
      }

      // Single-shot res.end (e.g. res.json / res.send): skip compression if payload is tiny
      const buf = toBuffer(chunk, enc);
      if (!buf || buf.length < minBytes || !shouldCompress()) {
        ensureBypass();
        return origEnd(chunk, encodingOrCb, cb);
      }

      startCompressor();
      if (done) res.once('finish', done);
      if (compressor) {
        (compressor as zlib.Gzip | zlib.BrotliCompress).end(buf);
        return res;
      }
      return origEnd(chunk, encodingOrCb, cb);
    }) as Response['end'];

    next();
  };
}
