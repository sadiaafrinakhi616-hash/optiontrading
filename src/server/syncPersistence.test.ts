import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  __resetSupabaseAdminFetchCooldownForTests,
  detectSupabaseKeyKind,
  ensureUserProfileInSupabaseRest,
  extractPasswordHashFromProfileRow,
  extractValidSupabaseHeaderConfig,
  fetchAdminUsersAndWalletsFromSupabaseRest,
  fetchSingleProfileFromSupabaseRest,
  fetchUserProfileAndTradesFromSupabaseRest,
  getPublicSupabaseClientConfigServer,
  getServerSupabaseAdminSyncStatus,
  isServerSupabaseAdminConfigured,
  openLiveTradeInSupabaseRest,
  pickAuthoritativeProfileRowRest,
  runWithSupabaseRequestConfig,
  settleTradeAtomicInSupabaseRest,
  syncUserSessionStateInSupabaseRest,
} from './supabaseRest';

test('hydrateVerifiedScryptAdminPasscodeHash validates scrypt format and enables immediate verification', async () => {
  const prevDataDir = process.env.OT_DATA_DIR;
  const prevAdminEnv = process.env.ADMIN_PASSCODE;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-admin-passcode-sync-'));
  process.env.OT_DATA_DIR = tmpDir;
  delete process.env.ADMIN_PASSCODE;

  try {
    const platformStore = await import('./platformStore');
    platformStore.reloadPlatformDataFromDisk();

    assert.equal(platformStore.isValidScryptPasscodeHash('plain-text'), false);
    assert.equal(platformStore.isValidScryptPasscodeHash('scrypt$short$short'), false);
    assert.equal(platformStore.hydrateVerifiedScryptAdminPasscodeHash('bad-hash'), false);

    // Bootstrap passcode once -> get real scrypt hash
    const claim = platformStore.claimInitialAdminPasscode('OwnerSecret99!');
    assert.equal(claim, true);
    const savedHash = platformStore.getAdminPasscodeHash();
    assert.ok(savedHash && platformStore.isValidScryptPasscodeHash(savedHash));

    // Simulate cold start in another serverless container (empty disk)
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir, { recursive: true });
    platformStore.reloadPlatformDataFromDisk();
    assert.equal(platformStore.getAdminPasscodeStatus().configured, false);

    // Hydrate from Supabase scrypt hash
    assert.equal(platformStore.hydrateVerifiedScryptAdminPasscodeHash(savedHash), true);
    // Idempotent second call returns false
    assert.equal(platformStore.hydrateVerifiedScryptAdminPasscodeHash(savedHash), false);
    assert.equal(platformStore.getAdminPasscodeStatus().configured, true);
    assert.equal(platformStore.verifyAdminPasscode('OwnerSecret99!'), true);
    assert.equal(platformStore.verifyAdminPasscode('WrongPass99!'), false);
  } finally {
    if (prevDataDir === undefined) delete process.env.OT_DATA_DIR;
    else process.env.OT_DATA_DIR = prevDataDir;
    if (prevAdminEnv === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = prevAdminEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('reconcileMissingApprovedDepositBalances does not resurrect old deposits when ledgerUpdatedAt is newer', async () => {
  const prevDataDir = process.env.OT_DATA_DIR;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-no-resurrect-'));
  process.env.OT_DATA_DIR = tmpDir;

  try {
    const authStore = await import('./authStore');
    const platformStore = await import('./platformStore');
    authStore.reloadUsersFromDisk();
    platformStore.reloadPlatformDataFromDisk();

    const trader = authStore.createUser({
      fullName: 'Synced Trader',
      email: 'synced.trader@gmail.com',
      password: 'Password123!',
      country: 'Bangladesh',
    });

    const dep = platformStore.createDepositRequest({
      userId: trader.id,
      userName: trader.fullName,
      userEmail: trader.email,
      methodId: 'trc20',
      network: 'TRC20',
      amount: 12000,
      txHash: '0xOldDeposit12000',
    });
    const reviewed = platformStore.reviewDepositRequest({
      requestId: dep.id,
      decision: 'APPROVED',
      guestAccount: {
        activeMode: 'DEMO',
        demo: { balance: 10000, activeTrades: [], closedTrades: [], transactions: [] },
        live: { balance: 0, activeTrades: [], closedTrades: [], transactions: [] },
      },
      persistGuest: () => {},
    });
    assert.equal(reviewed.ok, true);

    // Simulate user having later traded balance down to 0 or updated ledger cleanly
    const found = authStore.findUserById(trader.id)!;
    found.account.live.balance = 0;
    found.account.ledgerUpdatedAt = Date.now() + 60_000;
    authStore.saveUsersToDisk();

    const recovered = platformStore.reconcileMissingApprovedDepositBalances();
    assert.equal(recovered, 0);
    assert.equal(authStore.findUserById(trader.id)!.account.live.balance, 0);
  } finally {
    if (prevDataDir === undefined) delete process.env.OT_DATA_DIR;
    else process.env.OT_DATA_DIR = prevDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pickAuthoritativeProfileRowRest selects the established traded profile over stale/duplicate rows', () => {
  const staleDuplicate = {
    id: 'usr-newer-dup',
    email: 'shifatfx86@gmail.com',
    live_balance: 12000,
    wins: 1,
    losses: 0,
    total_turnover: 100,
    ledger_updated_at: 2_000_000,
  };
  const emptyGoogleRow = {
    id: 'firebase-uid-empty',
    email: 'shifatfx86@gmail.com',
    live_balance: 0,
    wins: 0,
    losses: 0,
    total_turnover: 0,
    ledger_updated_at: 3_000_000,
  };
  const authoritativeRow = {
    id: 'usr-8f9da9c9',
    email: 'shifatfx86@gmail.com',
    live_balance: 5500,
    wins: 120,
    losses: 122,
    total_turnover: 24200,
    ledger_updated_at: 1_500_000,
  };

  const picked = pickAuthoritativeProfileRowRest([
    staleDuplicate,
    emptyGoogleRow,
    authoritativeRow,
  ]);
  assert.equal(picked?.id, 'usr-8f9da9c9');
  assert.equal(picked?.live_balance, 5500);
});

test('getPublicSupabaseClientConfigServer returns SUPABASE_URL and SUPABASE_ANON_KEY without exposing service role key', () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevViteUrl = process.env.VITE_SUPABASE_URL;
  const prevAnon = process.env.SUPABASE_ANON_KEY;
  const prevViteAnon = process.env.VITE_SUPABASE_ANON_KEY;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.VITE_SUPABASE_ANON_KEY;
    process.env.SUPABASE_URL = 'https://server-env-proj.supabase.co/';
    process.env.SUPABASE_ANON_KEY = 'public-anon-key-0123456789abcdef';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'secret-service-role-key-never-expose';

    const cfg = getPublicSupabaseClientConfigServer();
    assert.equal(cfg.url, 'https://server-env-proj.supabase.co');
    assert.equal(cfg.anonKey, 'public-anon-key-0123456789abcdef');
    assert.equal(cfg.configured, true);

    delete process.env.SUPABASE_ANON_KEY;
    const unconfigured = getPublicSupabaseClientConfigServer();
    assert.equal(unconfigured.anonKey, '');
    assert.equal(unconfigured.configured, false);
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevViteUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = prevViteUrl;
    if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = prevAnon;
    if (prevViteAnon === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = prevViteAnon;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
  }
});

test('ensureUserProfileInSupabaseRest falls back to minimal schema insert and preserves password hash and country', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevAnon = process.env.SUPABASE_ANON_KEY;
  const prevFetch = globalThis.fetch;
  const seenBodies: Array<Record<string, unknown>> = [];
  const sampleHash = `${'a'.repeat(32)}:${'b'.repeat(128)}`;

  try {
    process.env.SUPABASE_URL = 'https://mock-proj.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'public-anon-key-0123456789abcdef';

    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const parsed = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      seenBodies.push(parsed);
      // Reject attempts 1 & 2 (simulate older profiles table missing password_hash, role, and last_seen_at)
      if (seenBodies.length <= 2) {
        return new Response(JSON.stringify({ message: 'column does not exist' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
      // Accept minimal schema insert on attempt 3
      return new Response(JSON.stringify([parsed]), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const inserted = await ensureUserProfileInSupabaseRest({
      uid: 'usr-minimal-test-1',
      email: 'newtrader@example.com',
      passwordHash: sampleHash,
      fullName: 'New Trader',
      country: 'Bangladesh',
      skipInitialSelect: true,
    });

    assert.ok(inserted);
    assert.equal(seenBodies.length, 3);
    assert.equal('password_hash' in seenBodies[2], false);
    assert.equal('role' in seenBodies[2], false);
    assert.equal('last_seen_at' in seenBodies[2], false);
    assert.equal(seenBodies[2].country, 'Bangladesh');
    assert.equal(extractPasswordHashFromProfileRow(inserted), sampleHash);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = prevAnon;
  }
});

test('fetchSingleProfileFromSupabaseRest and fetchUserProfileAndTradesFromSupabaseRest request and preserve password_hash', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevAnon = process.env.SUPABASE_ANON_KEY;
  const prevFetch = globalThis.fetch;
  const seenUrls: string[] = [];
  const sampleHash = `${'c'.repeat(32)}:${'d'.repeat(128)}`;

  try {
    process.env.SUPABASE_URL = 'https://mock-proj.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'public-anon-key-0123456789abcdef';

    globalThis.fetch = (async (url: string | URL | Request) => {
      const urlStr = String(url);
      seenUrls.push(urlStr);
      if (urlStr.includes('/rest/v1/profiles?')) {
        const selectMatch = urlStr.match(/select=([^&]+)/);
        const selectCols = selectMatch ? decodeURIComponent(selectMatch[1]) : '';
        const row: Record<string, unknown> = {
          id: 'usr-login-hash-1',
          email: 'trader@example.com',
          display_name: 'Trader One',
          country: 'BD',
          active_mode: 'DEMO',
          demo_balance: 10000,
          live_balance: 0,
          wins: 0,
          losses: 0,
          total_turnover: 0,
          ledger_updated_at: 1000,
        };
        if (selectCols.split(',').includes('password_hash')) {
          row.password_hash = sampleHash;
        }
        return new Response(JSON.stringify([row]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const single = await fetchSingleProfileFromSupabaseRest(undefined, 'trader@example.com');
    assert.ok(single);
    assert.equal(extractPasswordHashFromProfileRow(single), sampleHash);
    const singleProfileUrl = seenUrls.find((u) => u.includes('/rest/v1/profiles?'));
    assert.ok(singleProfileUrl);
    assert.match(decodeURIComponent(singleProfileUrl), /select=[^&]*\bpassword_hash\b/);
    assert.match(decodeURIComponent(singleProfileUrl), /select=[^&]*\bkyc_submission\b/);

    seenUrls.length = 0;
    const snap = await fetchUserProfileAndTradesFromSupabaseRest(
      'usr-login-hash-1',
      'trader@example.com'
    );
    assert.ok(snap);
    assert.equal(snap.passwordHash, sampleHash);
    const snapProfileUrls = seenUrls.filter((u) => u.includes('/rest/v1/profiles?'));
    assert.ok(snapProfileUrls.length > 0);
    for (const u of snapProfileUrls) {
      assert.match(decodeURIComponent(u), /select=[^&]*\bpassword_hash\b/);
      assert.doesNotMatch(decodeURIComponent(u), /select=[^&]*\bkyc_submission\b/);
    }
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = prevAnon;
  }
});

function makeFakeJwt(role: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ role, ref: 'mockproj' })).toString('base64url');
  return `${header}.${payload}.signatureplaceholder`;
}

test('detectSupabaseKeyKind classifies modern and legacy Supabase keys accurately', () => {
  assert.equal(detectSupabaseKeyKind('sb_secret_abcdef0123456789'), 'sb_secret');
  assert.equal(detectSupabaseKeyKind('sb_publishable_abcdef0123456789'), 'sb_publishable');
  assert.equal(detectSupabaseKeyKind(makeFakeJwt('service_role')), 'jwt_service_role');
  assert.equal(detectSupabaseKeyKind(makeFakeJwt('anon')), 'jwt_anon');
  assert.equal(detectSupabaseKeyKind(makeFakeJwt('authenticated')), 'jwt');
  assert.equal(detectSupabaseKeyKind('opaque-key-value-1234567890'), 'unknown');
  assert.equal(detectSupabaseKeyKind(''), 'unknown');
});

test('fetchAdminUsersAndWalletsFromSupabaseRest skips publishable/anon keys, ignores client headers, and backs off on 401/42501', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevViteUrl = process.env.VITE_SUPABASE_URL;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevAnon = process.env.SUPABASE_ANON_KEY;
  const prevViteAnon = process.env.VITE_SUPABASE_ANON_KEY;
  const prevFetch = globalThis.fetch;
  let fetchCalls = 0;

  try {
    __resetSupabaseAdminFetchCooldownForTests();
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.VITE_SUPABASE_ANON_KEY;
    process.env.SUPABASE_URL = 'https://mock-proj.supabase.co';

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({ code: '42501', message: 'permission denied for table profiles' }),
        { status: 401, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    // 1. Client-supplied x-supabase-key header must never be used for admin sync
    const headerCfg = extractValidSupabaseHeaderConfig({
      'x-supabase-url': 'https://mock-proj.supabase.co',
      'x-supabase-key': 'sb_secret_header_should_be_ignored_12345',
    });
    assert.ok(headerCfg);
    const fromHeader = await runWithSupabaseRequestConfig(headerCfg, () =>
      fetchAdminUsersAndWalletsFromSupabaseRest()
    );
    assert.equal(fromHeader, null);
    assert.equal(fetchCalls, 0);

    // 2. sb_publishable key skips network calls cleanly without triggering 401/42501
    process.env.SUPABASE_ANON_KEY = 'sb_publishable_test_key_0123456789';
    assert.equal(isServerSupabaseAdminConfigured(), false);
    assert.equal(await fetchAdminUsersAndWalletsFromSupabaseRest(), null);
    assert.equal(fetchCalls, 0);

    // 3. Legacy anon JWT skips network calls cleanly
    process.env.SUPABASE_ANON_KEY = makeFakeJwt('anon');
    assert.equal(isServerSupabaseAdminConfigured(), false);
    assert.equal(await fetchAdminUsersAndWalletsFromSupabaseRest(), null);
    assert.equal(fetchCalls, 0);

    // 4. Unknown key that receives 401/42501 enters cooldown and avoids repeated failing calls
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'opaque-rejected-key-0123456789';
    assert.equal(isServerSupabaseAdminConfigured(), true);
    assert.equal(await fetchAdminUsersAndWalletsFromSupabaseRest(), null);
    assert.equal(fetchCalls, 2); // profiles + wallet_requests
    assert.equal(isServerSupabaseAdminConfigured(), false);
    assert.equal(await fetchAdminUsersAndWalletsFromSupabaseRest(), null);
    assert.equal(fetchCalls, 2); // skipped due to cooldown

    // 5. Valid sb_secret key bypasses cooldown (different fingerprint) and succeeds
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_valid_admin_key_0123456789';
    assert.equal(isServerSupabaseAdminConfigured(), true);
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const okResult = await fetchAdminUsersAndWalletsFromSupabaseRest();
    assert.deepEqual(okResult, { users: [], walletRequests: [] });
    assert.equal(fetchCalls, 4);
  } finally {
    __resetSupabaseAdminFetchCooldownForTests();
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevViteUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = prevViteUrl;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = prevAnon;
    if (prevViteAnon === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = prevViteAnon;
  }
});

test('server config supports SUPABASE_SECRET_KEY and NEXT_PUBLIC_SUPABASE_* while keeping public endpoint safe', async () => {
  const keys = [
    'SUPABASE_URL',
    'VITE_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_SECRET_KEY',
    'SUPABASE_ANON_KEY',
    'VITE_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  ] as const;
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) {
    saved[k] = process.env[k];
    delete process.env[k];
  }

  try {
    __resetSupabaseAdminFetchCooldownForTests();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://vercel-int.supabase.co/';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'sb_publishable_vercel_anon_1234567890';
    // Even if SUPABASE_SERVICE_ROLE_KEY accidentally holds a publishable key, prefer SUPABASE_SECRET_KEY
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_publishable_wrong_slot_1234567890';
    process.env.SUPABASE_SECRET_KEY = 'sb_secret_real_server_key_1234567890';

    assert.equal(isServerSupabaseAdminConfigured(), true);
    assert.deepEqual(getServerSupabaseAdminSyncStatus(), {
      configured: true,
      syncReady: true,
      keyKind: 'sb_secret',
      rlsBlocked: false,
    });
    const pub = getPublicSupabaseClientConfigServer();
    assert.equal(pub.url, 'https://vercel-int.supabase.co');
    assert.equal(pub.anonKey, 'sb_publishable_vercel_anon_1234567890');
    assert.equal(pub.configured, true);

    // Public endpoint must never expose a secret key even if placed in NEXT_PUBLIC_SUPABASE_ANON_KEY
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    process.env.SUPABASE_ANON_KEY = 'sb_secret_never_expose_this_1234567890';
    const safePub = getPublicSupabaseClientConfigServer();
    assert.equal(safePub.anonKey, '');
    assert.equal(safePub.configured, false);

    // When only publishable key is present, sync status flags rlsBlocked=true
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.SUPABASE_ANON_KEY;
    assert.deepEqual(getServerSupabaseAdminSyncStatus(), {
      configured: true,
      syncReady: false,
      keyKind: 'sb_publishable',
      rlsBlocked: true,
    });
  } finally {
    __resetSupabaseAdminFetchCooldownForTests();
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test('service_role-only trade RPCs skip anon/publishable keys and mark RLS_BLOCKED on 401/42501', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevSecret = process.env.SUPABASE_SECRET_KEY;
  const prevAnon = process.env.SUPABASE_ANON_KEY;
  const prevFetch = globalThis.fetch;
  let fetchCalls = 0;

  try {
    __resetSupabaseAdminFetchCooldownForTests();
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    process.env.SUPABASE_URL = 'https://mock-proj.supabase.co';
    process.env.SUPABASE_ANON_KEY = makeFakeJwt('anon');

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({ code: '42501', message: 'permission denied for function open_live_trade_atomic' }),
        { status: 401, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const openAnon = await openLiveTradeInSupabaseRest({
      uid: 'usr-test-1',
      amount: 10,
      email: 'trader@example.com',
    });
    assert.deepEqual(openAnon, { ok: false, reason: 'RLS_BLOCKED' });

    const settleAnon = await settleTradeAtomicInSupabaseRest({
      uid: 'usr-test-1',
      trade: {
        id: 'tr-1',
        symbol: 'EURUSD_OTC',
        pair: 'EUR/USD (OTC)',
        direction: 'UP',
        amount: 10,
        payoutPercent: 85,
        entryPrice: 1.1,
        closePrice: 1.2,
        openedAt: 1000,
        expiresAt: 61000,
        settledAt: 61000,
        durationSeconds: 60,
        outcome: 'WON',
        profitLoss: 8.5,
        totalReturn: 18.5,
      },
    });
    assert.deepEqual(settleAnon, { ok: false });

    const syncAnon = await syncUserSessionStateInSupabaseRest({
      uid: 'usr-test-1',
      email: 'trader@example.com',
    });
    assert.equal(syncAnon, false);
    assert.equal(fetchCalls, 0);

    // If a non-anon key unexpectedly gets 401/42501, openLiveTradeInSupabaseRest marks RLS_BLOCKED and cools down
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'opaque-bad-rpc-key-0123456789';
    const openDenied = await openLiveTradeInSupabaseRest({
      uid: 'usr-test-1',
      amount: 10,
      email: 'trader@example.com',
    });
    assert.deepEqual(openDenied, { ok: false, reason: 'RLS_BLOCKED' });
    assert.equal(fetchCalls, 1);
    assert.equal(isServerSupabaseAdminConfigured(), false);
  } finally {
    __resetSupabaseAdminFetchCooldownForTests();
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    if (prevSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = prevSecret;
    if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = prevAnon;
  }
});


