import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { isServerlessRuntime, resolveServerDataDir } from './dataDir.ts';

test('isServerlessRuntime and resolveServerDataDir switch to writable tmpdir on Netlify/Lambda', () => {
  assert.equal(isServerlessRuntime({}), false);
  assert.equal(isServerlessRuntime({ NETLIFY: 'true' }), true);
  assert.equal(isServerlessRuntime({ AWS_LAMBDA_FUNCTION_NAME: 'api' }), true);

  const localDir = resolveServerDataDir({}, '/srv/app');
  assert.equal(localDir, path.resolve('/srv/app/.data'));

  const explicitDir = resolveServerDataDir(
    { NETLIFY: 'true', OT_DATA_DIR: '/custom/ot-data' },
    '/srv/app'
  );
  assert.equal(explicitDir, path.resolve('/custom/ot-data'));

  const serverlessTmp = resolveServerDataDir({ NETLIFY: 'true' }, '/nonexistent-cwd-check');
  assert.equal(serverlessTmp, path.resolve(os.tmpdir(), 'ot-data'));
  assert.equal(fs.existsSync(serverlessTmp), true);
});

test('serverless Express app handles Netlify path normalization, signup, login, tickers, and 204 SSE', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-serverless-test-'));
  const prevDataDir = process.env.OT_DATA_DIR;
  process.env.OT_DATA_DIR = tempDir;

  try {
    const { createBrokerApp, normalizeServerlessApiPath } = await import('./app.ts');

    assert.equal(normalizeServerlessApiPath('/api/auth/login'), '/api/auth/login');
    assert.equal(
      normalizeServerlessApiPath('/.netlify/functions/api/auth/login'),
      '/api/auth/login'
    );
    assert.equal(
      normalizeServerlessApiPath('/.netlify/functions/api/api/auth/me?foo=1'),
      '/api/auth/me?foo=1'
    );
    assert.equal(normalizeServerlessApiPath('/auth/signup'), '/api/auth/signup');
    assert.equal(normalizeServerlessApiPath('/.netlify/functions/api'), '/api');

    const { app } = await createBrokerApp({ serverless: true });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const base = `http://127.0.0.1:${addr.port}`;

      const meRes = await fetch(`${base}/.netlify/functions/api/auth/me`);
      assert.equal(meRes.status, 200);
      const meJson = (await meRes.json()) as { authenticated: boolean; state: { demoBalance: number } };
      assert.equal(meJson.authenticated, false);
      assert.ok(meJson.state.demoBalance > 0);

      const uniqueEmail = `netlify.test.${Date.now()}@gmail.com`;
      const signupRes = await fetch(`${base}/.netlify/functions/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Netlify Tester',
          email: uniqueEmail,
          password: 'StrongPassword123!',
          confirmPassword: 'StrongPassword123!',
          country: 'Bangladesh',
        }),
      });
      assert.equal(signupRes.status, 201);
      const signupJson = (await signupRes.json()) as {
        token: string;
        user: { email: string };
      };
      assert.ok(signupJson.token.length > 10);
      assert.equal(signupJson.user.email, uniqueEmail);

      const authedMeRes = await fetch(`${base}/api/auth/me`, {
        headers: { Authorization: `Bearer ${signupJson.token}` },
      });
      assert.equal(authedMeRes.status, 200);
      const authedMeJson = (await authedMeRes.json()) as {
        authenticated: boolean;
        user: { email: string } | null;
      };
      assert.equal(authedMeJson.authenticated, true);
      assert.equal(authedMeJson.user?.email, uniqueEmail);

      const loginRes = await fetch(`${base}/.netlify/functions/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: uniqueEmail,
          password: 'StrongPassword123!',
          rememberMe: true,
        }),
      });
      assert.equal(loginRes.status, 200);
      const loginJson = (await loginRes.json()) as {
        otpRequired: boolean;
        token: string;
        user: { email: string };
      };
      assert.equal(loginJson.otpRequired, false);
      assert.ok(loginJson.token.length > 10);
      assert.equal(loginJson.user.email, uniqueEmail);

      const tickersRes = await fetch(`${base}/api/market/tickers`);
      assert.equal(tickersRes.status, 200);
      const tickersJson = (await tickersRes.json()) as { tickers: Record<string, { price: number }> };
      assert.ok(tickersJson.tickers.EURUSD_OTC?.price > 0);

      const streamRes = await fetch(`${base}/api/market/stream?symbol=EURUSD_OTC&interval=1m`);
      assert.equal(streamRes.status, 204);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('deriveSessionSecretFromEnv produces deterministic secret across serverless containers', async () => {
  const { deriveSessionSecretFromEnv } = await import('./authStore.ts');

  assert.equal(deriveSessionSecretFromEnv({}), null);

  const explicit = deriveSessionSecretFromEnv({
    SESSION_SECRET: 'custom-explicit-secret-123456',
    GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
  });
  assert.equal(explicit, 'custom-explicit-secret-123456');

  const containerA = deriveSessionSecretFromEnv({
    GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
  });
  const containerB = deriveSessionSecretFromEnv({
    GMAIL_APP_PASSWORD: 'abcdefghijklmnop',
  });
  assert.ok(containerA && containerA.length === 64);
  assert.equal(containerA, containerB);
});

test('verifyAdminToken stays valid across serverless cold starts when NETLIFY is set and respects revocation', async () => {
  const prevNetlify = process.env.NETLIFY;
  try {
    delete process.env.NETLIFY;
    const { revokeAllAdminSessions } = await import('./adminSecurity.ts');
    const { createAdminToken, verifyAdminToken, revokeAdminToken } = await import('./platformStore.ts');

    const token = createAdminToken();
    assert.equal(verifyAdminToken(token), true);

    // Simulate a second serverless Lambda instance where in-memory activeAdminSessions was cleared
    revokeAllAdminSessions();
    assert.equal(verifyAdminToken(token), false);

    process.env.NETLIFY = 'true';
    assert.equal(verifyAdminToken(token), true);

    assert.equal(revokeAdminToken(token), true);
    assert.equal(verifyAdminToken(token), false);
  } finally {
    if (prevNetlify === undefined) {
      delete process.env.NETLIFY;
    } else {
      process.env.NETLIFY = prevNetlify;
    }
  }
});

test('Gmail OTP defaults to OFF and Admin Panel can toggle login & withdrawal OTP ON/OFF with persistence', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-otp-toggle-test-'));
  const prevDataDir = process.env.OT_DATA_DIR;
  process.env.OT_DATA_DIR = tempDir;

  try {
    const authStore = await import('./authStore.ts');
    const platformStore = await import('./platformStore.ts');
    authStore.reloadUsersFromDisk();
    platformStore.reloadPlatformDataFromDisk();

    assert.deepEqual(platformStore.getOtpSecuritySettings(), {
      loginOtpEnabled: false,
      withdrawOtpEnabled: false,
    });

    const { createBrokerApp } = await import('./app.ts');
    const { app } = await createBrokerApp({ serverless: false });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const base = `http://127.0.0.1:${addr.port}`;

      // 1. Register owner account (also tests direct login when OTP is OFF)
      const ownerEmail = 'shifatfx86@gmail.com';
      const signupRes = await fetch(`${base}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Owner Admin',
          email: ownerEmail,
          password: 'OwnerStrongPassword123!',
          confirmPassword: 'OwnerStrongPassword123!',
          country: 'Bangladesh',
        }),
      });
      assert.equal(signupRes.status, 201);
      const signupJson = (await signupRes.json()) as { token: string };

      // 2. Claim admin passcode
      const bootRes = await fetch(`${base}/api/admin/bootstrap`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'X-User-Authorization': `Bearer ${signupJson.token}`,
        },
        body: JSON.stringify({
          passcode: 'AdminPass123!',
          confirmPasscode: 'AdminPass123!',
        }),
      });
      assert.equal(bootRes.status, 201);
      const bootJson = (await bootRes.json()) as { adminToken: string };
      assert.ok(bootJson.adminToken.length > 10);

      // 3. Submit & approve a deposit so withdrawal is unlocked for trc20
      const depRes = await fetch(`${base}/api/wallet/deposit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupJson.token}`,
        },
        body: JSON.stringify({
          methodId: 'trc20',
          amount: 200,
          txHash: '0xabc123def4567890abc123def4567890',
        }),
      });
      assert.equal(depRes.status, 201);
      const depJson = (await depRes.json()) as { request: { id: string } };

      const appDepRes = await fetch(`${base}/api/admin/deposits/${depJson.request.id}/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bootJson.adminToken}`,
          'X-User-Authorization': `Bearer ${signupJson.token}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({}),
      });
      assert.equal(appDepRes.status, 200);

      // 4. With OTP OFF by default, withdrawal request-otp returns otpRequired=false and direct withdraw succeeds
      const reqOtpOffRes = await fetch(`${base}/api/wallet/withdraw/request-otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupJson.token}`,
        },
        body: JSON.stringify({
          methodId: 'trc20',
          amount: 50,
          destinationAddress: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb',
        }),
      });
      assert.equal(reqOtpOffRes.status, 200);
      const reqOtpOffJson = (await reqOtpOffRes.json()) as { otpRequired: boolean };
      assert.equal(reqOtpOffJson.otpRequired, false);

      const directWdRes = await fetch(`${base}/api/wallet/withdraw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupJson.token}`,
        },
        body: JSON.stringify({
          methodId: 'trc20',
          amount: 50,
          destinationAddress: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb',
          otpChallengeToken: '',
          otpCode: '',
        }),
      });
      assert.equal(directWdRes.status, 201);

      // 5. Admin toggles BOTH loginOtpEnabled and withdrawOtpEnabled ON
      const enableRes = await fetch(`${base}/api/admin/otp-settings`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bootJson.adminToken}`,
          'X-User-Authorization': `Bearer ${signupJson.token}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          loginOtpEnabled: true,
          withdrawOtpEnabled: true,
        }),
      });
      assert.equal(enableRes.status, 200);
      const enableJson = (await enableRes.json()) as {
        otpSettings: { loginOtpEnabled: boolean; withdrawOtpEnabled: boolean };
      };
      assert.deepEqual(enableJson.otpSettings, {
        loginOtpEnabled: true,
        withdrawOtpEnabled: true,
      });

      // Reload from disk to verify persistence
      platformStore.reloadPlatformDataFromDisk();
      assert.deepEqual(platformStore.getOtpSecuritySettings(), {
        loginOtpEnabled: true,
        withdrawOtpEnabled: true,
      });

      // 6. Now Login requires OTP and Withdrawal requires OTP
      const loginOnRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: ownerEmail,
          password: 'OwnerStrongPassword123!',
        }),
      });
      assert.equal(loginOnRes.status, 200);
      const loginOnJson = (await loginOnRes.json()) as {
        otpRequired: boolean;
        challengeToken?: string;
      };
      assert.equal(loginOnJson.otpRequired, true);
      assert.ok(loginOnJson.challengeToken && loginOnJson.challengeToken.length > 10);

      const reqOtpOnRes = await fetch(`${base}/api/wallet/withdraw/request-otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupJson.token}`,
        },
        body: JSON.stringify({
          methodId: 'trc20',
          amount: 40,
          destinationAddress: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb',
        }),
      });
      assert.equal(reqOtpOnRes.status, 200);
      const reqOtpOnJson = (await reqOtpOnRes.json()) as {
        otpRequired: boolean;
        challengeToken?: string;
      };
      assert.equal(reqOtpOnJson.otpRequired, true);
      assert.ok(reqOtpOnJson.challengeToken && reqOtpOnJson.challengeToken.length > 10);

      const blockedWdRes = await fetch(`${base}/api/wallet/withdraw`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupJson.token}`,
        },
        body: JSON.stringify({
          methodId: 'trc20',
          amount: 40,
          destinationAddress: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb',
          otpChallengeToken: '',
          otpCode: '',
        }),
      });
      assert.ok(blockedWdRes.status >= 400);

      // 7. Admin turns OTP back OFF -> direct login works immediately again
      const disableRes = await fetch(`${base}/api/admin/otp-settings`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bootJson.adminToken}`,
          'X-User-Authorization': `Bearer ${signupJson.token}`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          loginOtpEnabled: false,
          withdrawOtpEnabled: false,
        }),
      });
      assert.equal(disableRes.status, 200);

      const loginOffAgainRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: ownerEmail,
          password: 'OwnerStrongPassword123!',
        }),
      });
      assert.equal(loginOffAgainRes.status, 200);
      const loginOffAgainJson = (await loginOffAgainRes.json()) as {
        otpRequired: boolean;
        token?: string;
      };
      assert.equal(loginOffAgainJson.otpRequired, false);
      assert.ok(loginOffAgainJson.token && loginOffAgainJson.token.length > 10);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Vercel adapter handles __vercel_path rewrites, pre-parsed req.body, query unshadowing, and vercel.json config', async () => {
  assert.equal(isServerlessRuntime({ VERCEL: '1' }), true);
  const vercelTmp = resolveServerDataDir({ VERCEL: '1' }, '/nonexistent-vercel-cwd');
  assert.equal(vercelTmp, path.resolve(os.tmpdir(), 'ot-data'));

  const { normalizeServerlessApiPath } = await import('./app.ts');
  assert.equal(normalizeServerlessApiPath('/api/index?__vercel_path=auth%2Flogin'), '/api/auth/login');
  assert.equal(
    normalizeServerlessApiPath('/api/index?__vercel_path=market%2Fklines&symbol=EURUSD_OTC&interval=1m'),
    '/api/market/klines?symbol=EURUSD_OTC&interval=1m'
  );
  assert.equal(normalizeServerlessApiPath('/api/index?__vercel_path='), '/api');
  assert.equal(normalizeServerlessApiPath('/api/index'), '/api');
  assert.equal(normalizeServerlessApiPath('/api/index/auth/me?foo=1'), '/api/auth/me?foo=1');

  const vercelConfigPath = path.resolve(process.cwd(), 'vercel.json');
  assert.equal(fs.existsSync(vercelConfigPath), true);
  const vercelConfig = JSON.parse(fs.readFileSync(vercelConfigPath, 'utf8')) as {
    framework?: string;
    outputDirectory?: string;
    functions?: Record<string, { includeFiles?: string }>;
    rewrites?: Array<{ source: string; destination: string }>;
  };
  assert.equal(vercelConfig.framework, 'vite');
  assert.equal(vercelConfig.outputDirectory, 'dist');
  assert.ok(vercelConfig.functions?.['api/index.ts']?.includeFiles?.includes('firebase-applet-config.json'));
  assert.ok(vercelConfig.functions?.['api/index.ts']?.includeFiles?.includes('.data/*.json'));
  assert.ok(
    vercelConfig.rewrites?.some((r) => r.source === '/api/(.*)' && r.destination.includes('/api/index'))
  );
  assert.ok(vercelConfig.rewrites?.some((r) => r.destination === '/index.html'));

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-vercel-handler-test-'));
  const prevDataDir = process.env.OT_DATA_DIR;
  const prevVercel = process.env.VERCEL;
  process.env.OT_DATA_DIR = tempDir;
  process.env.VERCEL = '1';

  const { resetCachedVercelAppForTests } = await import('./vercelHandler.ts');
  const vercelModule = await import('../../api/index.ts');
  const handler = vercelModule.default;
  resetCachedVercelAppForTests();

  try {
    // 1. Test real HTTP traffic through /api/index.ts default export via rewritten Vercel URLs
    const server = http.createServer(async (req, res) => {
      try {
        // Simulate Vercel attaching an own req.query property before invoking handler
        const parsed = new URL(req.url || '/', 'http://127.0.0.1');
        Object.defineProperty(req, 'query', {
          value: Object.fromEntries(parsed.searchParams.entries()),
          configurable: true,
          enumerable: true,
          writable: true,
        });
        await handler(req as never, res as never);
      } catch (err) {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.end(String(err));
        }
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const base = `http://127.0.0.1:${addr.port}`;

      const klinesRes = await fetch(
        `${base}/api/index?__vercel_path=market%2Fklines&symbol=EURUSD_OTC&interval=1m`
      );
      assert.equal(klinesRes.status, 200);
      const klinesJson = (await klinesRes.json()) as {
        symbol: string;
        candles: Array<{ close: number }>;
        streamSupported?: boolean;
        serverTime?: number;
      };
      assert.equal(klinesJson.symbol, 'EURUSD_OTC');
      assert.equal(klinesJson.streamSupported, false);
      assert.equal(typeof klinesJson.serverTime, 'number');
      assert.ok(Array.isArray(klinesJson.candles) && klinesJson.candles.length > 0);

      const tickersRes = await fetch(
        `${base}/api/index?__vercel_path=market%2Ftickers&symbol=EURUSD_OTC&interval=1m`
      );
      assert.equal(tickersRes.status, 200);
      const tickersJson = (await tickersRes.json()) as {
        symbol?: string;
        interval?: string;
        streamSupported?: boolean;
        serverTime?: number;
        bar?: { time: number; open: number; high: number; low: number; close: number } | null;
        tickers: Record<string, { price: number }>;
      };
      assert.equal(tickersJson.symbol, 'EURUSD_OTC');
      assert.equal(tickersJson.interval, '1m');
      assert.equal(tickersJson.streamSupported, false);
      assert.equal(typeof tickersJson.serverTime, 'number');
      assert.ok(tickersJson.bar && tickersJson.bar.close > 0);
      const currentServerPrice = tickersJson.tickers.EURUSD_OTC?.price ?? tickersJson.bar.close;

      const uniqueEmail = `vercel.test.${Date.now()}@gmail.com`;
      const signupRes = await fetch(`${base}/api/index?__vercel_path=auth%2Fsignup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Vercel Tester',
          email: uniqueEmail,
          password: 'StrongPassword123!',
          confirmPassword: 'StrongPassword123!',
          country: 'Bangladesh',
        }),
      });
      assert.equal(signupRes.status, 201);
      const signupJson = (await signupRes.json()) as { token: string; user: { email: string } };
      assert.equal(signupJson.user.email, uniqueEmail);

      // Tightly bounded chart hint (<= 0.4%) should lock entryPrice 1:1 with the visible chart candle
      const validHint = Number((currentServerPrice + 0.00018).toFixed(5));
      const syncedTradeRes = await fetch(`${base}/api/index?__vercel_path=trades`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupJson.token}`,
        },
        body: JSON.stringify({
          symbol: 'EURUSD_OTC',
          direction: 'UP',
          amount: 25,
          durationSeconds: 30,
          entryPrice: validHint,
        }),
      });
      assert.equal(syncedTradeRes.status, 201);
      const syncedTradeJson = (await syncedTradeRes.json()) as {
        trade: { entryPrice: number };
      };
      assert.equal(syncedTradeJson.trade.entryPrice, validHint);

      // Out-of-range tampered entry hint (> 0.4%) must fall back to authoritative server price
      const tamperedHint = Number((currentServerPrice * 1.15).toFixed(5));
      const guardedTradeRes = await fetch(`${base}/api/index?__vercel_path=trades`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupJson.token}`,
        },
        body: JSON.stringify({
          symbol: 'EURUSD_OTC',
          direction: 'DOWN',
          amount: 25,
          durationSeconds: 30,
          entryPrice: tamperedHint,
        }),
      });
      assert.equal(guardedTradeRes.status, 201);
      const guardedTradeJson = (await guardedTradeRes.json()) as {
        trade: { entryPrice: number };
      };
      assert.notEqual(guardedTradeJson.trade.entryPrice, tamperedHint);
      assert.ok(Math.abs(guardedTradeJson.trade.entryPrice - validHint) < 0.002);

      const streamRes = await fetch(
        `${base}/api/index?__vercel_path=market%2Fstream&symbol=EURUSD_OTC&interval=1m`
      );
      assert.equal(streamRes.status, 204);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // 2. Test Vercel's pre-parsed req.body launcher behavior (stream already consumed before handler)
    const { EventEmitter } = await import('node:events');
    const runPreParsedCall = async (opts: {
      method: string;
      url: string;
      body?: unknown;
      headers?: Record<string, string>;
    }) => {
      const req = Object.assign(new EventEmitter(), {
        method: opts.method,
        url: opts.url,
        headers: {
          host: 'my-broker.vercel.app',
          'x-forwarded-host': 'my-broker.vercel.app',
          'x-forwarded-proto': 'https',
          origin: 'https://my-broker.vercel.app',
          'content-type': 'application/json',
          ...(opts.headers || {}),
        },
        readableEnded: true,
        body: opts.body,
        socket: { remoteAddress: '127.0.0.1' },
      });

      const responseHeaders: Record<string, string | string[]> = {};
      const chunks: Buffer[] = [];
      const resEmitter = new EventEmitter();
      const res = Object.assign(resEmitter, {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader(name: string, value: string | string[]) {
          responseHeaders[name.toLowerCase()] = value;
          return this;
        },
        getHeader(name: string) {
          return responseHeaders[name.toLowerCase()];
        },
        removeHeader(name: string) {
          delete responseHeaders[name.toLowerCase()];
        },
        writeHead(code: number, hdrs?: Record<string, string | string[]>) {
          this.statusCode = code;
          if (hdrs) {
            for (const [k, v] of Object.entries(hdrs)) {
              responseHeaders[k.toLowerCase()] = v;
            }
          }
          this.headersSent = true;
          return this;
        },
        write(chunk: Buffer | string) {
          this.headersSent = true;
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
          return true;
        },
        end(chunk?: Buffer | string) {
          if (chunk !== undefined) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
          }
          this.headersSent = true;
          this.writableEnded = true;
          resEmitter.emit('finish');
          return this;
        },
      });

      await handler(req as never, res as never);
      const text = Buffer.concat(chunks).toString('utf8');
      return {
        status: res.statusCode,
        headers: responseHeaders,
        json: text ? (JSON.parse(text) as Record<string, unknown>) : null,
      };
    };

    const preParsedEmail = `vercel.preparsed.${Date.now()}@gmail.com`;
    const preSignup = await runPreParsedCall({
      method: 'POST',
      url: '/api/index?__vercel_path=auth%2Fsignup',
      body: {
        fullName: 'Vercel PreParsed',
        email: preParsedEmail,
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
        country: 'Bangladesh',
      },
    });
    assert.equal(preSignup.status, 201);
    assert.ok(typeof preSignup.json?.token === 'string' && preSignup.json.token.length > 10);

    const invalidJsonRes = await runPreParsedCall({
      method: 'POST',
      url: '/api/index?__vercel_path=auth%2Flogin',
      body: '{invalid-json',
    });
    assert.equal(invalidJsonRes.status, 400);
  } finally {
    resetCachedVercelAppForTests();
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    if (prevVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = prevVercel;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('POST /api/trades accepts clientTradeId idempotently and clamps clientOpenedAt cleanly', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-rapid-trades-test-'));
  const prevDataDir = process.env.OT_DATA_DIR;
  process.env.OT_DATA_DIR = tempDir;

  try {
    const authStore = await import('./authStore.ts');
    const platformStore = await import('./platformStore.ts');
    authStore.reloadUsersFromDisk();
    platformStore.reloadPlatformDataFromDisk();

    const { createBrokerApp } = await import('./app.ts');
    const { app } = await createBrokerApp({ serverless: false });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const base = `http://127.0.0.1:${addr.port}`;

      const signupRes = await fetch(`${base}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Rapid Trader',
          email: `rapid.${Date.now()}@gmail.com`,
          password: 'StrongPassword123!',
          confirmPassword: 'StrongPassword123!',
          country: 'Bangladesh',
        }),
      });
      assert.equal(signupRes.status, 201);
      const { token } = (await signupRes.json()) as { token: string };

      const id1 = `tr-${Date.now().toString(36)}-rapid001`;
      const id2 = `tr-${Date.now().toString(36)}-rapid002`;
      const now = Date.now();

      const res1 = await fetch(`${base}/api/trades`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          symbol: 'EURUSD_OTC',
          direction: 'UP',
          amount: 100,
          durationSeconds: 60,
          entryPrice: 1.09135,
          clientTradeId: id1,
          clientOpenedAt: now - 150,
        }),
      });
      assert.equal(res1.status, 201);
      const json1 = (await res1.json()) as { trade: { id: string; openedAt: number }; state: { demoBalance: number } };
      assert.equal(json1.trade.id, id1);
      assert.equal(json1.state.demoBalance, 9900);

      // Idempotent retry of same clientTradeId returns 200 without double-debiting
      const retry1 = await fetch(`${base}/api/trades`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          symbol: 'EURUSD_OTC',
          direction: 'UP',
          amount: 100,
          durationSeconds: 60,
          entryPrice: 1.09135,
          clientTradeId: id1,
          clientOpenedAt: now - 150,
        }),
      });
      assert.equal(retry1.status, 200);
      const retryJson = (await retry1.json()) as { state: { demoBalance: number; activeTrades: { id: string }[] } };
      assert.equal(retryJson.state.demoBalance, 9900);
      assert.equal(retryJson.state.activeTrades.length, 1);

      // Second consecutive trade
      const res2 = await fetch(`${base}/api/trades`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          symbol: 'EURUSD_OTC',
          direction: 'DOWN',
          amount: 250,
          durationSeconds: 60,
          entryPrice: 1.09135,
          clientTradeId: id2,
          clientOpenedAt: now - 50,
        }),
      });
      assert.equal(res2.status, 201);
      const json2 = (await res2.json()) as { trade: { id: string }; state: { demoBalance: number; activeTrades: { id: string }[] } };
      assert.equal(json2.trade.id, id2);
      assert.equal(json2.state.demoBalance, 9650);
      assert.equal(json2.state.activeTrades.length, 2);
    } finally {
      server.close();
    }
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('GET /api/admin/status exposes cloudDatabase metadata and POST /api/admin/cloud-sync/security requires owner session', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-admin-cloud-status-'));
  const prevDataDir = process.env.OT_DATA_DIR;
  process.env.OT_DATA_DIR = tempDir;

  try {
    const authStore = await import('./authStore.ts');
    const platformStore = await import('./platformStore.ts');
    authStore.reloadUsersFromDisk();
    platformStore.reloadPlatformDataFromDisk();

    const { createBrokerApp } = await import('./app.ts');
    const { app } = await createBrokerApp({ serverless: false });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const base = `http://127.0.0.1:${addr.port}`;

      // Non-owner trader must be rejected from admin status and cloud-sync security
      const nonOwnerSignup = await fetch(`${base}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Regular User',
          email: `trader.${Date.now()}@gmail.com`,
          password: 'StrongPassword123!',
          confirmPassword: 'StrongPassword123!',
          country: 'Bangladesh',
        }),
      });
      assert.equal(nonOwnerSignup.status, 201);
      const nonOwnerToken = ((await nonOwnerSignup.json()) as { token: string }).token;

      const deniedStatus = await fetch(`${base}/api/admin/status`, {
        headers: { Authorization: `Bearer ${nonOwnerToken}` },
      });
      assert.equal(deniedStatus.status, 403);

      // Owner account gets cloudDatabase details + security cloud-sync response
      const ownerSignup = await fetch(`${base}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Owner Admin',
          email: 'shifatfx86@gmail.com',
          password: 'OwnerPassword123!',
          confirmPassword: 'OwnerPassword123!',
          country: 'Bangladesh',
        }),
      });
      assert.equal(ownerSignup.status, 201);
      const ownerToken = ((await ownerSignup.json()) as { token: string }).token;

      const statusRes = await fetch(`${base}/api/admin/status`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as {
        configured: boolean;
        authenticated: boolean;
        cloudDatabase?: {
          configured: boolean;
          connected: boolean;
          projectId: string;
          databaseId: string;
        };
      };
      assert.equal(typeof statusJson.configured, 'boolean');
      assert.equal(typeof statusJson.cloudDatabase?.configured, 'boolean');
      assert.equal(typeof statusJson.cloudDatabase?.connected, 'boolean');
      assert.equal(typeof statusJson.cloudDatabase?.projectId, 'string');
      assert.equal(typeof statusJson.cloudDatabase?.databaseId, 'string');

      const syncRes = await fetch(`${base}/api/admin/cloud-sync/security`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({}),
      });
      assert.equal(syncRes.status, 200);
      const syncJson = (await syncRes.json()) as {
        configured: boolean;
        source: string;
        restoredFromCloud: boolean;
        backedUpToCloud: boolean;
      };
      assert.equal(typeof syncJson.configured, 'boolean');
      assert.equal(typeof syncJson.source, 'string');
      assert.equal(typeof syncJson.restoredFromCloud, 'boolean');
      assert.equal(typeof syncJson.backedUpToCloud, 'boolean');
    } finally {
      server.close();
    }
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('POST /api/trades honors cloudStakeDeducted and cloudBalanceAfter without double-deducting LIVE balance', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-cloud-deduct-test-'));
  const prevDataDir = process.env.OT_DATA_DIR;
  process.env.OT_DATA_DIR = tempDir;

  try {
    const authStore = await import('./authStore.ts');
    const platformStore = await import('./platformStore.ts');
    authStore.reloadUsersFromDisk();
    platformStore.reloadPlatformDataFromDisk();

    const { createBrokerApp } = await import('./app.ts');
    const { app } = await createBrokerApp({ serverless: false });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const base = `http://127.0.0.1:${addr.port}`;
      const traderEmail = `clouddeduct.${Date.now()}@gmail.com`;

      const signupRes = await fetch(`${base}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Live Cloud Trader',
          email: traderEmail,
          password: 'StrongPassword123!',
          confirmPassword: 'StrongPassword123!',
          country: 'Bangladesh',
        }),
      });
      assert.equal(signupRes.status, 201);
      const { token } = (await signupRes.json()) as { token: string };

      const stored = authStore.findUserByEmail(traderEmail);
      assert.ok(stored);
      stored.account.live.balance = 100;
      stored.account.activeMode = 'LIVE';
      stored.account.ledgerUpdatedAt = Date.now();
      authStore.saveUsersToDisk();

      // Simulate Supabase RPC already deducting $25 (leaving $75) before /api/trades runs
      const tradeId = `tr-${Date.now().toString(36)}-cldded01`;
      const cloudPostOpenBalance = 75;
      const cloudTs = Date.now() + 50;
      const openRes = await fetch(`${base}/api/trades`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          symbol: 'EURUSD_OTC',
          direction: 'UP',
          amount: 25,
          durationSeconds: 60,
          entryPrice: 1.09135,
          clientTradeId: tradeId,
          clientOpenedAt: Date.now(),
          cloudStakeDeducted: true,
          cloudBalanceAfter: cloudPostOpenBalance,
          cloudLedgerUpdatedAt: cloudTs,
        }),
      });
      assert.equal(openRes.status, 201);
      const openJson = (await openRes.json()) as {
        trade: { id: string };
        state: { liveBalance: number; balance: number; ledgerUpdatedAt?: number };
      };
      assert.equal(openJson.trade.id, tradeId);
      assert.equal(openJson.state.liveBalance, 75);
      assert.equal(openJson.state.balance, 75);
      assert.ok((openJson.state.ledgerUpdatedAt ?? 0) >= cloudTs);
    } finally {
      server.close();
    }
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('admin OTC control mode PATCH endpoints update all modes, return cloudSynced, and enforce owner/admin auth', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-otc-modes-test-'));
  const prevDataDir = process.env.OT_DATA_DIR;
  process.env.OT_DATA_DIR = tempDir;

  try {
    const { createBrokerApp } = await import('./app.ts');
    const authStore = await import('./authStore.ts');
    const platformStore = await import('./platformStore.ts');
    const { app } = await createBrokerApp({ serverless: true });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const base = `http://127.0.0.1:${addr.port}`;

      const owner = authStore.findOrCreateGoogleUser({
        email: 'shifatfx86@gmail.com',
        fullName: 'Owner Admin',
      });
      const nonOwner = authStore.findOrCreateGoogleUser({
        email: `trader.${Date.now()}@gmail.com`,
        fullName: 'Regular Trader',
      });
      const ownerToken = authStore.createSessionToken(owner.id);
      const nonOwnerToken = authStore.createSessionToken(nonOwner.id);
      const adminToken = platformStore.createAdminToken();

      const patchHeaders = (userTok?: string, admTok?: string) => {
        const h: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Origin: 'https://zentramarket.vercel.app',
          'X-Forwarded-Host': 'zentramarket.vercel.app',
        };
        if (userTok) h['X-User-Authorization'] = `Bearer ${userTok}`;
        if (admTok) h.Authorization = `Bearer ${admTok}`;
        return h;
      };

      // Non-owner must receive 403
      const forbiddenRes = await fetch(`${base}/api/admin/otc-controls-all`, {
        method: 'PATCH',
        headers: patchHeaders(nonOwnerToken, adminToken),
        body: JSON.stringify({ controlMode: 'FORCE_UP' }),
      });
      assert.equal(forbiddenRes.status, 403);

      // Owner without admin token must receive 401
      const unauthRes = await fetch(`${base}/api/admin/otc-controls-all`, {
        method: 'PATCH',
        headers: patchHeaders(ownerToken, undefined),
        body: JSON.stringify({ controlMode: 'FORCE_UP' }),
      });
      assert.equal(unauthRes.status, 401);

      const updates: Array<{
        url: string;
        body: Record<string, unknown>;
        check: (c: Record<string, unknown>) => boolean;
      }> = [
        {
          url: '/api/admin/otc-controls-all',
          body: { controlMode: 'AUTO_MINOR_SIDE' },
          check: (c) => c.controlMode === 'AUTO_MINOR_SIDE',
        },
        {
          url: '/api/admin/otc-controls-all',
          body: { controlMode: 'FORCE_UP' },
          check: (c) => c.controlMode === 'FORCE_UP',
        },
        {
          url: '/api/admin/otc-controls-all',
          body: { controlMode: 'FORCE_DOWN' },
          check: (c) => c.controlMode === 'FORCE_DOWN',
        },
        {
          url: '/api/admin/otc-controls-all',
          body: { controlMode: 'NEUTRAL' },
          check: (c) => c.controlMode === 'NEUTRAL',
        },
        {
          url: '/api/admin/otc-controls-all',
          body: { smoothnessMode: 'NORMAL' },
          check: (c) => c.smoothnessMode === 'NORMAL',
        },
        {
          url: '/api/admin/otc-controls-all',
          body: { candleSizeMode: 'MEDIUM' },
          check: (c) => c.candleSizeMode === 'MEDIUM',
        },
        {
          url: '/api/admin/otc-controls-all',
          body: { marketPattern: 'UPTREND' },
          check: (c) => c.marketPattern === 'UPTREND',
        },
        {
          url: '/api/admin/otc-controls-all',
          body: { marketPattern: 'DOWNTREND' },
          check: (c) => c.marketPattern === 'DOWNTREND',
        },
        {
          url: '/api/admin/otc-controls-all',
          body: { marketPattern: 'RANGING' },
          check: (c) => c.marketPattern === 'RANGING',
        },
        {
          url: '/api/index?__vercel_path=admin%2Fotc-controls-all',
          body: { srtrMode: true },
          check: (c) => c.srtrMode === true,
        },
        {
          url: '/api/admin/otc-controls/EURUSD_OTC',
          body: { srtrMode: false, marketPattern: 'AUTO_MIXED' },
          check: (c) => c.srtrMode === false && c.marketPattern === 'AUTO_MIXED',
        },
        {
          url: '/api/admin/otc-controls/EURUSD_OTC',
          body: { controlMode: 'FORCE_UP', marketPattern: 'UPTREND', upDownMode: true },
          check: (c) => c.controlMode === 'FORCE_UP' && c.marketPattern === 'UPTREND' && c.upDownMode === true,
        },
        {
          url: '/api/admin/otc-controls/EURUSD_OTC',
          body: { upDownMode: false },
          check: (c) => c.controlMode === 'FORCE_UP' && c.marketPattern === 'UPTREND' && c.upDownMode === false,
        },
      ];

      for (const item of updates) {
        const res = await fetch(`${base}${item.url}`, {
          method: 'PATCH',
          headers: patchHeaders(ownerToken, adminToken),
          body: JSON.stringify(item.body),
        });
        assert.equal(res.status, 200, `${item.url} ${JSON.stringify(item.body)}`);
        const json = (await res.json()) as {
          otcControls: Record<string, Record<string, unknown>>;
          cloudSynced?: boolean;
          settingsUpdatedAt?: number;
        };
        assert.equal(typeof json.cloudSynced, 'boolean');
        assert.equal(typeof json.settingsUpdatedAt, 'number');
        assert.equal(item.check(json.otcControls.EURUSD_OTC), true);
      }
    } finally {
      server.close();
    }
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.OT_DATA_DIR;
    } else {
      process.env.OT_DATA_DIR = prevDataDir;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

