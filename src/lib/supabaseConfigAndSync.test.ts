import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SUPABASE_URL,
  SUPABASE_SETUP_SQL,
  getSupabaseConfig,
} from './supabase.ts';
import { extractAdminHashFromSettingsRow } from './supabaseStore.ts';
import { extractAdminHashFromRestRow } from '../server/supabaseRest.ts';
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
    'DROP FUNCTION IF EXISTS public.apply_wallet_delta_atomic(text, numeric, text, text, text)',
    'p_idempotency_key text DEFAULT NULL',
    'CREATE OR REPLACE FUNCTION public.sync_user_session_state_atomic(',
    'ALTER TABLE public.profiles DISABLE ROW LEVEL SECURITY;',
    'AND jsonb_array_length(coalesce(v_profile.opened_trade_ids, \'[]\'::jsonb)) = 0',
    'AND NOT EXISTS (SELECT 1 FROM public.trades t WHERE t.user_id = v_target_user_id)',
  ];
  for (const token of requiredTokens) {
    assert.ok(fileSql.includes(token), `Missing expected SQL token: ${token}`);
  }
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

