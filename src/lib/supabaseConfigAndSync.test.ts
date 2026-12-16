import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SUPABASE_URL,
  SUPABASE_SETUP_SQL,
  getSupabaseConfig,
} from './supabase.ts';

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
    'DROP FUNCTION IF EXISTS public.open_live_trade_atomic(text, numeric, text, text, text, numeric)',
    'p_trade_id text DEFAULT NULL',
    'DROP FUNCTION IF EXISTS public.apply_wallet_delta_atomic(text, numeric, text, text, text)',
    'p_idempotency_key text DEFAULT NULL',
    'CREATE OR REPLACE FUNCTION public.sync_user_session_state_atomic(',
    'ALTER TABLE public.profiles DISABLE ROW LEVEL SECURITY;',
  ];
  for (const token of requiredTokens) {
    assert.ok(fileSql.includes(token), `Missing expected SQL token: ${token}`);
  }
});
