import type { IncomingMessage, ServerResponse } from 'node:http';
import { createBrokerApp, normalizeServerlessApiPath, type BrokerAppContext } from './app.ts';

export interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
  query?: unknown;
  _body?: boolean;
}

export interface VercelLikeResponse extends ServerResponse {
  status?: (code: number) => VercelLikeResponse;
  json?: (body: unknown) => void;
}

let cachedBrokerAppPromise: Promise<BrokerAppContext> | null = null;

export function resetCachedVercelAppForTests(): void {
  cachedBrokerAppPromise = null;
}

async function getBrokerApp(): Promise<BrokerAppContext> {
  if (!cachedBrokerAppPromise) {
    cachedBrokerAppPromise = createBrokerApp({ serverless: true });
  }
  return cachedBrokerAppPromise;
}

function isJsonContentType(headers: IncomingMessage['headers']): boolean {
  const raw = headers['content-type'];
  const contentType = Array.isArray(raw) ? raw.join(';') : raw || '';
  return contentType.toLowerCase().includes('application/json');
}

function sendEarlyJsonError(res: VercelLikeResponse, statusCode: number, message: string): void {
  if (res.headersSent) return;
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: message }));
}

function prepareVercelRequest(req: VercelLikeRequest, res: VercelLikeResponse): boolean {
  // Normalize rewritten Vercel path (/api/index?__vercel_path=...) before Express runs.
  req.url = normalizeServerlessApiPath(req.url || '/');

  // Remove any pre-attached own `req.query` property from Vercel's launcher so Express
  // computes `req.query` cleanly from the normalized `req.url` without `__vercel_path`.
  if (Object.prototype.hasOwnProperty.call(req, 'query')) {
    try {
      delete req.query;
    } catch {
      // Ignore non-configurable property; Express routes primarily read normalized req.url
    }
  }

  let preParsedBody: unknown;
  try {
    preParsedBody = req.body;
  } catch {
    sendEarlyJsonError(res, 400, 'Invalid JSON request body.');
    return false;
  }

  if (preParsedBody !== undefined) {
    if (isJsonContentType(req.headers)) {
      if (typeof preParsedBody === 'string') {
        const trimmed = preParsedBody.trim();
        try {
          req.body = trimmed ? JSON.parse(trimmed) : {};
        } catch {
          sendEarlyJsonError(res, 400, 'Invalid JSON request body.');
          return false;
        }
      } else if (Buffer.isBuffer(preParsedBody)) {
        const trimmed = preParsedBody.toString('utf8').trim();
        try {
          req.body = trimmed ? JSON.parse(trimmed) : {};
        } catch {
          sendEarlyJsonError(res, 400, 'Invalid JSON request body.');
          return false;
        }
      }
    }
    req._body = true;
    return true;
  }

  // If Vercel's runtime already drained an empty mutation stream without setting req.body,
  // mark `_body = true` so express.json() does not block waiting on an ended stream.
  const method = (req.method || 'GET').toUpperCase();
  if (
    req.readableEnded &&
    (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE')
  ) {
    req.body = {};
    req._body = true;
  }

  return true;
}

export async function handleVercelRequest(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  if (!prepareVercelRequest(req, res)) {
    return;
  }

  const { app } = await getBrokerApp();

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      res.removeListener('finish', onFinish);
      res.removeListener('close', onFinish);
      res.removeListener('error', onError);
    };
    const onFinish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    if (res.writableEnded) {
      onFinish();
      return;
    }

    res.on('finish', onFinish);
    res.on('close', onFinish);
    res.on('error', onError);

    app(req as never, res as never, (err?: unknown) => {
      if (err) {
        sendEarlyJsonError(res, 500, 'Internal server error.');
        onFinish();
        return;
      }
      if (!res.headersSent) {
        sendEarlyJsonError(res, 404, 'API route not found.');
      }
      onFinish();
    });
  });
}
