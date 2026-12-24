import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ensureUserProfileInSupabaseRest,
  extractPasswordHashFromProfileRow,
  fetchSingleProfileFromSupabaseRest,
  fetchUserProfileAndTradesFromSupabaseRest,
  getPublicSupabaseClientConfigServer,
  pickAuthoritativeProfileRowRest,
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

