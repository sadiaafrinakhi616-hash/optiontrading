import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CUSTOM_SUPABASE_KEY_KEY,
  CUSTOM_SUPABASE_URL_KEY,
  DEFAULT_SUPABASE_URL,
  SUPABASE_SETUP_SQL,
  getSupabaseConfig,
  setRuntimeSupabaseEnvFallback,
} from './supabase.ts';
import {
  extractAdminHashFromSettingsRow,
  filterMonotonicWalletRowsForUpsert,
  isAnonRlsBlockedError,
  isSupabaseAnonBlocked,
  markSupabaseAnonBlocked,
  profileRowToCloudRestoredUser,
  profileRowToUserAccount,
  resetSupabaseAnonBlocked,
} from './supabaseStore.ts';
import {
  extractAdminHashFromRestRow,
  extractCleanKycSubmissionFromProfileRow,
  extractPasswordHashFromProfileRow,
  extractValidSupabaseHeaderConfig,
  getServerSupabaseConfig,
  pickAuthoritativeProfileRowRest,
  runWithSupabaseRequestConfig,
} from '../server/supabaseRest.ts';
import { shouldBackfillUntradedCloudBalance } from '../shared/firestorePayload.ts';

test('DEFAULT_SUPABASE_URL points to the configured project and getSupabaseConfig handles default fallback cleanly', () => {
  assert.equal(DEFAULT_SUPABASE_URL, 'https://syzsbptsqwsjvbkmqmkm.supabase.co');
  const cfg = getSupabaseConfig();
  assert.equal(typeof cfg.url, 'string');
  assert.ok(cfg.url.startsWith('https://'));
});

test('supabase/setup.sql matches SUPABASE_SETUP_SQL in lockstep and includes idempotent RPCs and session sync', () => {
  const fileSql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/setup.sql'), 'utf8');
  assert.equal(fileSql.trim(), SUPABASE_SETUP_SQL.trim());

  const requiredTokens = [
    'role text NOT NULL DEFAULT \'user\'',
    'opened_trade_ids jsonb NOT NULL DEFAULT \'[]\'::jsonb',
    'applied_wallet_keys jsonb NOT NULL DEFAULT \'[]\'::jsonb',
    'last_seen_at bigint NOT NULL DEFAULT 0',
    'ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS otp_settings jsonb NOT NULL DEFAULT \'{}\'::jsonb;',
    'ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS admin_passcode_hash text;',
    'ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS settings_updated_at bigint NOT NULL DEFAULT 0;',
    'DROP FUNCTION IF EXISTS public.open_live_trade_atomic(text, numeric, text, text, text, numeric)',
    'p_trade_id text DEFAULT NULL',
    'p_pending_trade jsonb DEFAULT NULL',
    'DROP FUNCTION IF EXISTS public.apply_wallet_delta_atomic(text, numeric, text, text, text)',
    'p_idempotency_key text DEFAULT NULL',
    'CREATE OR REPLACE FUNCTION public.sync_user_session_state_atomic(',
    'ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;',
    'password_hash text NOT NULL DEFAULT \'\'',
    'AND jsonb_array_length(coalesce(v_profile.opened_trade_ids, \'[]\'::jsonb)) = 0',
    'AND NOT EXISTS (SELECT 1 FROM public.trades t WHERE t.user_id = v_target_user_id)',
    'ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url text;',
    'CREATE TABLE IF NOT EXISTS public.opened_trades (',
    'CREATE TABLE IF NOT EXISTS public.wallet_ledger (',
    'chk_profiles_live_balance_nonneg',
    'chk_trades_amount_pos',
    'chk_wallet_requests_amount_pos',
    'chk_daily_balances_closing_nonneg',
    'CREATE OR REPLACE FUNCTION public.prevent_immutable_row_mutation()',
    'CREATE TRIGGER trg_wallet_ledger_immutable',
    'CREATE TRIGGER trg_trades_immutable',
    'v_actually_deducted boolean := true;',
    'IF v_safe_delta < 0 AND (v_base + v_safe_delta) < -0.001 THEN',
    'CREATE OR REPLACE FUNCTION public.reconcile_user_balance_audit(',
    'CREATE OR REPLACE FUNCTION public.cleanup_stale_pending_trades(',
    'ALTER TABLE public.opened_trades ENABLE ROW LEVEL SECURITY;',
    'ALTER TABLE public.wallet_ledger ENABLE ROW LEVEL SECURITY;',
    'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;',
    'REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;',
    'GRANT EXECUTE ON FUNCTION public.reconcile_user_balance_audit(text, text) TO service_role;',
    'GRANT EXECUTE ON FUNCTION public.cleanup_stale_pending_trades(text) TO service_role;',
    'SET search_path = public',
  ];
  for (const token of requiredTokens) {
    assert.ok(fileSql.includes(token), `Missing expected SQL token: ${token}`);
  }
  assert.ok(!fileSql.includes('DISABLE ROW LEVEL SECURITY'), 'setup.sql must never disable RLS');
  assert.ok(!fileSql.includes('TO anon, authenticated'), 'setup.sql must never grant public anon/authenticated access');
});

test('extractAdminHashFromSettingsRow and extractAdminHashFromRestRow read primary column and fallback JSON fields cleanly', () => {
  const sampleHash = '0123456789abcdef0123456789abcdef:'.padEnd(161, 'a');

  assert.equal(
    extractAdminHashFromSettingsRow({ admin_passcode_hash: sampleHash }),
    sampleHash
  );
  assert.equal(
    extractAdminHashFromSettingsRow({
      admin_passcode_hash: null,
      otp_settings: { loginOtpEnabled: false, _adminPasscodeHash: sampleHash },
    }),
    sampleHash
  );
  assert.equal(
    extractAdminHashFromSettingsRow({
      otc_controls: { _adminPasscodeHash: sampleHash },
    }),
    sampleHash
  );
  assert.equal(extractAdminHashFromRestRow({ otp_settings: { _adminPasscodeHash: sampleHash } }), sampleHash);
  assert.equal(extractAdminHashFromSettingsRow({ admin_passcode_hash: '' }), null);
});

test('shouldBackfillUntradedCloudBalance returns true when migrating a positive Express live balance to an untraded $0 Supabase profile', () => {
  assert.equal(
    shouldBackfillUntradedCloudBalance({
      cloudLiveBalance: 0,
      cloudWins: 0,
      cloudLosses: 0,
      cloudTotalTurnover: 0,
      cloudClosedTradesCount: 0,
      cloudPendingLiveTradesCount: 0,
      hasActiveCloudWithdrawals: false,
      authoritativeLocalLiveBalance: 11805.46,
    }),
    true
  );
});

test('shouldBackfillUntradedCloudBalance refuses to overwrite or revive balance when cloud has real trade or withdrawal history or pending mutations', () => {
  assert.equal(
    shouldBackfillUntradedCloudBalance({
      cloudLiveBalance: 0,
      cloudWins: 0,
      cloudLosses: 1,
      cloudTotalTurnover: 100,
      cloudClosedTradesCount: 1,
      cloudPendingLiveTradesCount: 0,
      hasActiveCloudWithdrawals: false,
      authoritativeLocalLiveBalance: 11805.46,
    }),
    false
  );

  assert.equal(
    shouldBackfillUntradedCloudBalance({
      cloudLiveBalance: 0,
      cloudWins: 0,
      cloudLosses: 0,
      cloudTotalTurnover: 0,
      cloudClosedTradesCount: 0,
      cloudPendingLiveTradesCount: 0,
      hasActiveCloudWithdrawals: true,
      authoritativeLocalLiveBalance: 11805.46,
    }),
    false
  );

  assert.equal(
    shouldBackfillUntradedCloudBalance({
      cloudLiveBalance: 500,
      cloudWins: 0,
      cloudLosses: 0,
      cloudTotalTurnover: 0,
      cloudClosedTradesCount: 0,
      cloudPendingLiveTradesCount: 0,
      hasActiveCloudWithdrawals: false,
      authoritativeLocalLiveBalance: 11805.46,
    }),
    false
  );

  assert.equal(
    shouldBackfillUntradedCloudBalance({
      cloudLiveBalance: 0,
      cloudWins: 0,
      cloudLosses: 0,
      cloudTotalTurnover: 0,
      cloudClosedTradesCount: 0,
      cloudPendingLiveTradesCount: 0,
      hasActiveCloudWithdrawals: false,
      authoritativeLocalLiveBalance: 11805.46,
      hasPendingLocalMutations: true,
    }),
    false
  );

  // Regression: after starting at $11,805.46 (with 230 Express closed trades) and losing trades in Supabase,
  // refreshing must NEVER re-credit losses back to $11,805.46 even if Express still reports 230 closed trades.
  assert.equal(
    shouldBackfillUntradedCloudBalance({
      cloudLiveBalance: 1805.46,
      cloudWins: 1,
      cloudLosses: 12,
      cloudTotalTurnover: 10000,
      cloudClosedTradesCount: 13,
      cloudPendingLiveTradesCount: 0,
      hasActiveCloudWithdrawals: false,
      authoritativeLocalLiveBalance: 11805.46,
      localClosedTradesCount: 230,
    }),
    false
  );

  // Even when a trader loses their entire $11,805.46 balance down to $0 across trades in Supabase,
  // refreshing must stay $0 and never re-credit from stale Express state.
  assert.equal(
    shouldBackfillUntradedCloudBalance({
      cloudLiveBalance: 0,
      cloudWins: 1,
      cloudLosses: 2,
      cloudTotalTurnover: 300,
      cloudClosedTradesCount: 3,
      cloudPendingLiveTradesCount: 0,
      hasActiveCloudWithdrawals: false,
      authoritativeLocalLiveBalance: 11805.46,
      localClosedTradesCount: 230,
    }),
    false
  );

  // Opened live trades (or legacy seed already applied) must also block any backfill.
  assert.equal(
    shouldBackfillUntradedCloudBalance({
      cloudLiveBalance: 0,
      cloudWins: 0,
      cloudLosses: 0,
      cloudTotalTurnover: 0,
      cloudClosedTradesCount: 0,
      cloudPendingLiveTradesCount: 0,
      cloudOpenedTradeIdsCount: 1,
      hasActiveCloudWithdrawals: false,
      authoritativeLocalLiveBalance: 11805.46,
      localClosedTradesCount: 230,
    }),
    false
  );

  assert.equal(
    shouldBackfillUntradedCloudBalance({
      cloudLiveBalance: 0,
      cloudWins: 0,
      cloudLosses: 0,
      cloudTotalTurnover: 0,
      cloudClosedTradesCount: 0,
      cloudPendingLiveTradesCount: 0,
      hasLegacySeedAlreadyApplied: true,
      hasActiveCloudWithdrawals: false,
      authoritativeLocalLiveBalance: 11805.46,
      localClosedTradesCount: 230,
    }),
    false
  );

  // Equal trade counts (all trades already in Supabase) never re-credit losses
  assert.equal(
    shouldBackfillUntradedCloudBalance({
      cloudLiveBalance: 0,
      cloudWins: 1,
      cloudLosses: 2,
      cloudTotalTurnover: 300,
      cloudClosedTradesCount: 230,
      cloudPendingLiveTradesCount: 0,
      hasActiveCloudWithdrawals: false,
      authoritativeLocalLiveBalance: 11805.46,
      localClosedTradesCount: 230,
    }),
    false
  );
});

test('getSupabaseConfig prioritizes localStorage > env > runtime env fallback reliably', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevEnvUrl = process.env.VITE_SUPABASE_URL;
  const prevEnvKey = process.env.VITE_SUPABASE_ANON_KEY;
  const store = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
  delete process.env.VITE_SUPABASE_URL;
  delete process.env.VITE_SUPABASE_ANON_KEY;

  try {
    const runtimeCfg = setRuntimeSupabaseEnvFallback(
      'https://runtime-proj.supabase.co',
      'runtime-anon-key-0123456789abcdef'
    );
    assert.equal(runtimeCfg.configured, true);
    assert.equal(runtimeCfg.source, 'env');
    assert.equal(runtimeCfg.url, 'https://runtime-proj.supabase.co');
    assert.equal(runtimeCfg.anonKey, 'runtime-anon-key-0123456789abcdef');

    process.env.VITE_SUPABASE_URL = 'https://env-proj.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'env-anon-key-0123456789abcdef';
    const envCfg = getSupabaseConfig();
    assert.equal(envCfg.configured, true);
    assert.equal(envCfg.source, 'env');
    assert.equal(envCfg.url, 'https://env-proj.supabase.co');
    assert.equal(envCfg.anonKey, 'env-anon-key-0123456789abcdef');

    store.set(CUSTOM_SUPABASE_URL_KEY, 'https://browser-proj.supabase.co');
    store.set(CUSTOM_SUPABASE_KEY_KEY, 'browser-anon-key-0123456789abcdef');
    const localCfg = getSupabaseConfig();
    assert.equal(localCfg.configured, true);
    assert.equal(localCfg.source, 'localStorage');
    assert.equal(localCfg.url, 'https://browser-proj.supabase.co');
    assert.equal(localCfg.anonKey, 'browser-anon-key-0123456789abcdef');
  } finally {
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWindow;
    if (prevEnvUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = prevEnvUrl;
    if (prevEnvKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = prevEnvKey;
  }
});

test('profileRowToUserAccount and profileRowToCloudRestoredUser populate liveTradesCount, wins, losses, and totalTurnover', () => {
  const sampleRow = {
    id: 'usr-8f9d-shifat',
    email: 'shifatfx86@gmail.com',
    display_name: 'shifatfx86',
    country: 'Bangladesh',
    demo_balance: 10001.84,
    live_balance: 22564.76,
    active_mode: 'LIVE',
    ledger_updated_at: 1700000123000,
    wins: 112,
    losses: 121,
    total_turnover: 39450.5,
    pending_live_trades: [
      {
        id: 'tr-pend-1',
        symbol: 'GBPUSD_OTC',
        pair: 'GBP/USD (OTC)',
        direction: 'UP',
        amount: 100,
        payoutPercent: 90,
        entryPrice: 1.307,
        openedAt: 1700000120000,
        expiresAt: 1700000180000,
        durationSeconds: 60,
      },
      {
        id: 'tr-pend-2',
        symbol: 'EURUSD_OTC',
        pair: 'EUR/USD (OTC)',
        direction: 'DOWN',
        amount: 200,
        payoutPercent: 92,
        entryPrice: 1.09,
        openedAt: 1700000121000,
        expiresAt: 1700000181000,
        durationSeconds: 60,
      },
    ],
  };

  const userAcc = profileRowToUserAccount(sampleRow);
  assert.ok(userAcc);
  assert.equal(userAcc.liveBalance, 22564.76);
  assert.equal(userAcc.wins, 112);
  assert.equal(userAcc.losses, 121);
  assert.equal(userAcc.liveTradesCount, 235);
  assert.equal(userAcc.totalTurnover, 39450.5);

  const cloudUser = profileRowToCloudRestoredUser(sampleRow);
  assert.ok(cloudUser);
  assert.equal(cloudUser.liveBalance, 22564.76);
  assert.equal(cloudUser.liveTradesCount, 235);
  assert.equal(cloudUser.totalTurnover, 39450.5);
});

test('extractPasswordHashFromProfileRow, extractCleanKycSubmissionFromProfileRow, and request-scoped Supabase headers work cleanly', () => {
  const validHash = `${'a'.repeat(32)}:${'b'.repeat(128)}`;
  assert.equal(
    extractPasswordHashFromProfileRow({
      password_hash: validHash,
      kyc_submission: { _authPasswordHash: `${'c'.repeat(32)}:${'d'.repeat(128)}` },
    }),
    validHash
  );

  assert.equal(
    extractPasswordHashFromProfileRow({
      password_hash: '',
      kyc_submission: { _authPasswordHash: validHash },
    }),
    validHash
  );

  assert.equal(
    extractCleanKycSubmissionFromProfileRow({
      kyc_submission: { _authPasswordHash: validHash },
    }),
    null
  );

  const cleanKyc = extractCleanKycSubmissionFromProfileRow({
    kyc_submission: {
      documentType: 'national_id',
      maskedDocumentNumber: '••••1234',
      issuingCountry: 'Bangladesh',
      submittedAt: 1700000000000,
      hasFrontPhoto: true,
      hasBackPhoto: true,
      _authPasswordHash: validHash,
    },
  });
  assert.ok(cleanKyc);
  assert.equal(cleanKyc.maskedDocumentNumber, '••••1234');
  assert.equal('_authPasswordHash' in (cleanKyc as unknown as Record<string, unknown>), false);

  // Header validation rejects non-supabase.co URLs and accepts valid project headers
  assert.equal(
    extractValidSupabaseHeaderConfig({
      'x-supabase-url': 'https://evil.example.com',
      'x-supabase-key': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9_validlen',
    }),
    null
  );

  const validCfg = extractValidSupabaseHeaderConfig({
    'x-supabase-url': 'https://syzsbptsqwsjvbkmqmkm.supabase.co/',
    'x-supabase-key': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9_validlen',
  });
  assert.ok(validCfg);
  const inside = runWithSupabaseRequestConfig(validCfg, () => getServerSupabaseConfig());
  assert.equal(inside.configured, true);
  assert.equal(inside.url, 'https://syzsbptsqwsjvbkmqmkm.supabase.co');

  // Duplicate rows: primary with live balance & empty password_hash recovers hash from sibling row
  const siblingHash = `${'e'.repeat(32)}:${'f'.repeat(128)}`;
  const picked = pickAuthoritativeProfileRowRest([
    {
      id: 'active-no-hash',
      email: 'dup@gmail.com',
      live_balance: 500,
      wins: 10,
      losses: 5,
      password_hash: '',
      updated_at: '2026-12-18T10:00:00.000Z',
    },
    {
      id: 'older-with-hash',
      email: 'dup@gmail.com',
      live_balance: 0,
      wins: 0,
      losses: 0,
      kyc_submission: { _authPasswordHash: siblingHash },
      updated_at: '2026-12-18T09:00:00.000Z',
    },
  ]);
  assert.ok(picked);
  assert.equal(picked.id, 'active-no-hash');
  assert.equal(extractPasswordHashFromProfileRow(picked), siblingHash);
});

test('filterMonotonicWalletRowsForUpsert blocks stale PENDING downgrades and allows PENDING transitions', () => {
  const existing = new Map<string, string>([
    ['dep-approved', 'APPROVED'],
    ['dep-rejected', 'REJECTED'],
    ['dep-pending', 'PENDING'],
  ]);
  const incoming = [
    { id: 'dep-approved', status: 'PENDING' },
    { id: 'dep-approved', status: 'REJECTED' },
    { id: 'dep-rejected', status: 'PENDING' },
    { id: 'dep-pending', status: 'APPROVED' },
    { id: 'dep-new', status: 'PENDING' },
  ];
  const filtered = filterMonotonicWalletRowsForUpsert(incoming, existing);
  assert.deepEqual(filtered, [
    { id: 'dep-pending', status: 'APPROVED' },
    { id: 'dep-new', status: 'PENDING' },
  ]);
});

test('anon RLS circuit breaker detects 42501/401/403/permission denied and resets cleanly', () => {
  resetSupabaseAnonBlocked();
  assert.equal(isSupabaseAnonBlocked(), false);
  assert.equal(isAnonRlsBlockedError({ code: '42501', message: 'permission denied for table profiles' }), true);
  assert.equal(isAnonRlsBlockedError({ message: 'new row violates row-level security policy' }), true);
  assert.equal(isAnonRlsBlockedError({}, 401), true);
  assert.equal(isAnonRlsBlockedError({ status: 403 }), true);
  assert.equal(isAnonRlsBlockedError({ code: 'PGRST116', message: '0 rows' }, 200), false);
  markSupabaseAnonBlocked();
  assert.equal(isSupabaseAnonBlocked(), true);
  resetSupabaseAnonBlocked();
  assert.equal(isSupabaseAnonBlocked(), false);
});

