import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const CUSTOM_SUPABASE_URL_KEY = 'custom_supabase_url';
export const CUSTOM_SUPABASE_KEY_KEY = 'custom_supabase_key';

export const REQUIRED_CORE_TABLES = ['profiles', 'trades', 'daily_balances'] as const;
export const REQUIRED_PLATFORM_TABLES = [
  'leaderboard_daily',
  'platform_settings',
  'payment_methods',
  'wallet_requests',
  'notifications',
  'bonus_codes',
  'affiliates',
  'affiliate_payouts',
  'affiliate_attributions',
] as const;

export const ALL_SUPABASE_TABLES = [
  ...REQUIRED_CORE_TABLES,
  ...REQUIRED_PLATFORM_TABLES,
] as const;

export const DEFAULT_SUPABASE_URL = 'https://syzsbptsqwsjvbkmqmkm.supabase.co';
export const DEFAULT_SUPABASE_ANON_KEY = '';

export type SupabaseCredentialSource = 'localStorage' | 'env' | 'default' | 'none';

export interface SupabaseConfigState {
  url: string;
  anonKey: string;
  source: SupabaseCredentialSource;
  configured: boolean;
}

export interface SupabaseTableStatus {
  exists: boolean;
  error?: string;
}

export interface SupabaseConnectionCheckResult {
  configured: boolean;
  connected: boolean;
  url: string;
  source: SupabaseCredentialSource;
  tables: Record<string, SupabaseTableStatus>;
  missingTables: string[];
  missingCoreTables: string[];
  rpcSettleReady: boolean;
  error?: string;
  checkedAt: number;
}

export const SUPABASE_SETUP_SQL = `-- Zentra Market — Complete Supabase Schema, Atomic RPC & Realtime Setup
-- Paste this entire script into your Supabase Dashboard -> SQL Editor and click RUN.

-- 1. Trader Profiles & Balances
CREATE TABLE IF NOT EXISTS public.profiles (
  id text PRIMARY KEY,
  email text UNIQUE,
  display_name text NOT NULL DEFAULT 'Trader',
  role text NOT NULL DEFAULT 'user',
  country text NOT NULL DEFAULT 'BD',
  phone text NOT NULL DEFAULT '',
  date_of_birth text NOT NULL DEFAULT '',
  avatar_url text,
  password_hash text NOT NULL DEFAULT '',
  kyc_status text NOT NULL DEFAULT 'UNVERIFIED',
  kyc_submission jsonb,
  active_mode text NOT NULL DEFAULT 'DEMO',
  demo_balance numeric NOT NULL DEFAULT 10000,
  live_balance numeric NOT NULL DEFAULT 0,
  total_profit numeric NOT NULL DEFAULT 0,
  total_turnover numeric NOT NULL DEFAULT 0,
  wins integer NOT NULL DEFAULT 0,
  losses integer NOT NULL DEFAULT 0,
  pending_live_trades jsonb NOT NULL DEFAULT '[]'::jsonb,
  deposited_method_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  opened_trade_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  applied_wallet_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_public_leaderboard boolean NOT NULL DEFAULT true,
  ledger_updated_at bigint NOT NULL DEFAULT 0,
  last_seen_at bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'user';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS password_hash text NOT NULL DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS opened_trade_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS applied_wallet_keys jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_seen_at bigint NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles (email);
CREATE INDEX IF NOT EXISTS idx_profiles_updated_at ON public.profiles (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_last_seen_at ON public.profiles (last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_live_balance ON public.profiles (live_balance DESC);

-- 2. Immutable Settled Trades
CREATE TABLE IF NOT EXISTS public.trades (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  email text,
  symbol text NOT NULL,
  pair text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('BUY', 'SELL')),
  amount numeric NOT NULL,
  payout_percent numeric NOT NULL,
  entry_price numeric NOT NULL,
  exit_price numeric NOT NULL,
  result text NOT NULL CHECK (result IN ('WIN', 'LOSS', 'DRAW')),
  pnl numeric NOT NULL,
  balance_after numeric NOT NULL,
  opened_at bigint,
  expires_at bigint,
  settled_at bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trades_user_settled ON public.trades (user_id, settled_at DESC);
CREATE INDEX IF NOT EXISTS idx_trades_user_created ON public.trades (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trades_email ON public.trades (email);

-- 2b. Permanent Open-Trade Lock Table (never truncates at 100 entries)
CREATE TABLE IF NOT EXISTS public.opened_trades (
  trade_id text PRIMARY KEY,
  user_id text NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SETTLED', 'CANCELLED')),
  created_at_ms bigint NOT NULL,
  settled_at_ms bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_opened_trades_user_status ON public.opened_trades (user_id, status, created_at_ms DESC);

-- 2c. Immutable Append-Only Wallet & Trade Audit Ledger (permanent idempotency + audit trail)
CREATE TABLE IF NOT EXISTS public.wallet_ledger (
  id text PRIMARY KEY,
  idempotency_key text UNIQUE,
  user_id text NOT NULL,
  entry_type text NOT NULL CHECK (
    entry_type IN (
      'OPEN_TRADE',
      'SETTLE_WIN',
      'SETTLE_LOSS',
      'SETTLE_DRAW',
      'DEPOSIT',
      'WITHDRAWAL',
      'WITHDRAWAL_REFUND',
      'ADMIN_ADJUST'
    )
  ),
  delta numeric NOT NULL,
  balance_before numeric NOT NULL CHECK (balance_before >= 0),
  balance_after numeric NOT NULL CHECK (balance_after >= 0),
  ref_id text,
  note text,
  created_at_ms bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wallet_ledger_user_created ON public.wallet_ledger (user_id, created_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_ledger_ref_id ON public.wallet_ledger (ref_id);

-- 3. UTC Daily Balances Summary
CREATE TABLE IF NOT EXISTS public.daily_balances (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  date_key text NOT NULL,
  opening_balance numeric NOT NULL DEFAULT 0,
  closing_balance numeric NOT NULL DEFAULT 0,
  net_pnl numeric NOT NULL DEFAULT 0,
  trades_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, date_key)
);

CREATE INDEX IF NOT EXISTS idx_daily_balances_user_date ON public.daily_balances (user_id, date_key DESC);

-- 4. Public Daily UTC Leaderboard
CREATE TABLE IF NOT EXISTS public.leaderboard_daily (
  id text PRIMARY KEY,
  day_key text NOT NULL,
  user_id text NOT NULL,
  display_name text NOT NULL,
  country text NOT NULL DEFAULT 'BD',
  net_profit_usd numeric NOT NULL DEFAULT 0,
  trades_count integer NOT NULL DEFAULT 0,
  win_count integer NOT NULL DEFAULT 0,
  turnover_usd numeric NOT NULL DEFAULT 0,
  is_public_leaderboard boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (day_key, user_id)
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_daily_day ON public.leaderboard_daily (day_key, net_profit_usd DESC);

-- 5. Platform Settings (Payouts, OTC Controls, OTP Settings, Leaderboard Settings)
CREATE TABLE IF NOT EXISTS public.platform_settings (
  id text PRIMARY KEY,
  payouts jsonb NOT NULL DEFAULT '{}'::jsonb,
  otc_controls jsonb NOT NULL DEFAULT '{}'::jsonb,
  otp_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  leaderboard_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  admin_passcode_hash text,
  settings_updated_at bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS otp_settings jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS leaderboard_settings jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS admin_passcode_hash text;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS settings_updated_at bigint NOT NULL DEFAULT 0;

-- 6. Deposit & Withdrawal Payment Channels
CREATE TABLE IF NOT EXISTS public.payment_methods (
  id text PRIMARY KEY,
  label text NOT NULL,
  network_name text NOT NULL,
  address text NOT NULL,
  min_amount numeric NOT NULL DEFAULT 10,
  confirmations text NOT NULL DEFAULT '1 confirmation',
  enabled boolean NOT NULL DEFAULT true,
  allow_deposit boolean NOT NULL DEFAULT true,
  allow_withdraw boolean NOT NULL DEFAULT true,
  kind text NOT NULL DEFAULT 'CUSTOM',
  has_custom_scanner boolean NOT NULL DEFAULT false,
  scanner_updated_at bigint,
  scanner_data_url text,
  category text NOT NULL DEFAULT 'CRYPTO',
  popular boolean NOT NULL DEFAULT false,
  icon_key text,
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payment_methods ADD COLUMN IF NOT EXISTS scanner_data_url text;

-- 7. Deposit & Withdrawal Requests
CREATE TABLE IF NOT EXISTS public.wallet_requests (
  id text PRIMARY KEY,
  request_kind text NOT NULL CHECK (request_kind IN ('DEPOSIT', 'WITHDRAWAL')),
  user_id text NOT NULL,
  user_name text NOT NULL,
  user_email text NOT NULL,
  method_id text NOT NULL,
  network text NOT NULL,
  address_or_wallet text NOT NULL,
  amount numeric NOT NULL,
  tx_hash text NOT NULL DEFAULT '',
  promo_code text,
  bonus_percent numeric,
  bonus_amount numeric,
  status text NOT NULL DEFAULT 'PENDING',
  review_note text,
  created_at_ms bigint NOT NULL,
  reviewed_at_ms bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wallet_requests_user ON public.wallet_requests (user_id, created_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_requests_status_created ON public.wallet_requests (status, created_at_ms DESC);

-- 8. Broadcast Notifications & Promo Codes
CREATE TABLE IF NOT EXISTS public.notifications (
  id text PRIMARY KEY,
  title text NOT NULL,
  message text NOT NULL,
  category text NOT NULL DEFAULT 'INFO',
  created_at_ms bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bonus_codes (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  bonus_percent numeric NOT NULL,
  min_deposit numeric NOT NULL DEFAULT 10,
  enabled boolean NOT NULL DEFAULT true,
  usage_count integer NOT NULL DEFAULT 0,
  created_at_ms bigint NOT NULL,
  updated_at_ms bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 9. Affiliate Program Tables
CREATE TABLE IF NOT EXISTS public.affiliates (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.affiliate_payouts (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.affiliate_attributions (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 9b. Idempotent Financial Integrity CHECK Constraints (NOT VALID so legacy rows never block migration, strictly enforced on all new writes)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_live_balance_nonneg') THEN
    ALTER TABLE public.profiles ADD CONSTRAINT chk_profiles_live_balance_nonneg CHECK (live_balance >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_demo_balance_nonneg') THEN
    ALTER TABLE public.profiles ADD CONSTRAINT chk_profiles_demo_balance_nonneg CHECK (demo_balance >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_wins_nonneg') THEN
    ALTER TABLE public.profiles ADD CONSTRAINT chk_profiles_wins_nonneg CHECK (wins >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_losses_nonneg') THEN
    ALTER TABLE public.profiles ADD CONSTRAINT chk_profiles_losses_nonneg CHECK (losses >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_turnover_nonneg') THEN
    ALTER TABLE public.profiles ADD CONSTRAINT chk_profiles_turnover_nonneg CHECK (total_turnover >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_trades_amount_pos') THEN
    ALTER TABLE public.trades ADD CONSTRAINT chk_trades_amount_pos CHECK (amount > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_trades_balance_after_nonneg') THEN
    ALTER TABLE public.trades ADD CONSTRAINT chk_trades_balance_after_nonneg CHECK (balance_after >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_trades_payout_pos') THEN
    ALTER TABLE public.trades ADD CONSTRAINT chk_trades_payout_pos CHECK (payout_percent > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_wallet_requests_amount_pos') THEN
    ALTER TABLE public.wallet_requests ADD CONSTRAINT chk_wallet_requests_amount_pos CHECK (amount > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_daily_balances_opening_nonneg') THEN
    ALTER TABLE public.daily_balances ADD CONSTRAINT chk_daily_balances_opening_nonneg CHECK (opening_balance >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_daily_balances_closing_nonneg') THEN
    ALTER TABLE public.daily_balances ADD CONSTRAINT chk_daily_balances_closing_nonneg CHECK (closing_balance >= 0) NOT VALID;
  END IF;
END $$;

-- 9c. Immutability Triggers for Financial Records
CREATE OR REPLACE FUNCTION public.prevent_immutable_row_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'wallet_ledger' THEN
    IF OLD.user_id = '__connection_probe__' OR OLD.ref_id = '__probe__' THEN
      RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;
    RAISE EXCEPTION 'wallet_ledger rows are immutable and cannot be modified or deleted';
  END IF;

  IF TG_TABLE_NAME = 'trades' THEN
    IF TG_OP = 'DELETE' THEN
      IF OLD.id = '__probe__' OR OLD.user_id = '__connection_probe__' THEN
        RETURN OLD;
      END IF;
      RAISE EXCEPTION 'Settled trades are immutable and cannot be deleted';
    END IF;
    IF TG_OP = 'UPDATE' THEN
      IF NEW.user_id IS DISTINCT FROM OLD.user_id
         OR NEW.amount IS DISTINCT FROM OLD.amount
         OR NEW.pnl IS DISTINCT FROM OLD.pnl
         OR NEW.result IS DISTINCT FROM OLD.result
         OR NEW.balance_after IS DISTINCT FROM OLD.balance_after THEN
        RAISE EXCEPTION 'Settled trade financial columns are immutable';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_wallet_ledger_immutable ON public.wallet_ledger;
CREATE TRIGGER trg_wallet_ledger_immutable
  BEFORE UPDATE OR DELETE ON public.wallet_ledger
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_row_mutation();

DROP TRIGGER IF EXISTS trg_trades_immutable ON public.trades;
CREATE TRIGGER trg_trades_immutable
  BEFORE UPDATE OR DELETE ON public.trades
  FOR EACH ROW EXECUTE FUNCTION public.prevent_immutable_row_mutation();

-- 10. Atomic Live Trade Open, Settlement, Wallet & Session Sync RPC Functions
DROP FUNCTION IF EXISTS public.open_live_trade_atomic(text, numeric, text, text, text, numeric);
DROP FUNCTION IF EXISTS public.open_live_trade_atomic(text, numeric, text, text, text, numeric, text);

CREATE OR REPLACE FUNCTION public.open_live_trade_atomic(
  p_user_id text,
  p_amount numeric,
  p_display_name text DEFAULT 'Trader',
  p_country text DEFAULT 'BD',
  p_email text DEFAULT NULL,
  p_seed_balance numeric DEFAULT 0,
  p_trade_id text DEFAULT NULL,
  p_pending_trade jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_target_user_id text;
  v_clean_name text;
  v_clean_country text;
  v_clean_email text;
  v_clean_trade_id text;
  v_safe_amount numeric;
  v_current_balance numeric;
  v_new_balance numeric;
  v_now_ms bigint;
  v_was_inserted boolean := false;
  v_next_opened_ids jsonb;
  v_next_pending_trades jsonb;
  v_pending_trade_id text;
  v_ledger_id text;
BEGIN
  IF coalesce(trim(p_user_id), '') = '' OR trim(p_user_id) = '__connection_probe__' THEN
    RETURN jsonb_build_object('ok', true, 'probe', true);
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 1000000 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'INVALID_AMOUNT',
      'error', 'Trade amount must be between 0.01 and 1,000,000.'
    );
  END IF;

  v_target_user_id := trim(p_user_id);
  v_clean_name := coalesce(NULLIF(trim(p_display_name), ''), 'Trader');
  v_clean_country := coalesce(NULLIF(trim(p_country), ''), 'BD');
  v_clean_email := NULLIF(lower(trim(coalesce(p_email, ''))), '');
  v_clean_trade_id := NULLIF(trim(coalesce(p_trade_id, '')), '');
  v_safe_amount := round(greatest(0.01, p_amount)::numeric, 2);
  v_now_ms := floor(extract(epoch FROM now()) * 1000)::bigint;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_target_user_id
  FOR UPDATE;

  IF NOT FOUND AND v_clean_email IS NOT NULL THEN
    SELECT * INTO v_profile
    FROM public.profiles
    WHERE lower(email) = v_clean_email
    ORDER BY (ledger_updated_at > 0 OR live_balance > 0 OR wins + losses > 0) DESC,
             ledger_updated_at DESC,
             updated_at DESC
    LIMIT 1
    FOR UPDATE;
    IF FOUND THEN
      v_target_user_id := v_profile.id;
    END IF;
  END IF;

  IF NOT FOUND THEN
    v_was_inserted := true;
    INSERT INTO public.profiles (
      id, email, display_name, role, country, active_mode, demo_balance, live_balance, ledger_updated_at, last_seen_at
    )
    VALUES (
      v_target_user_id,
      v_clean_email,
      v_clean_name,
      'user',
      v_clean_country,
      'LIVE',
      10000,
      round(greatest(0, coalesce(p_seed_balance, 0))::numeric, 2),
      v_now_ms,
      v_now_ms
    )
    ON CONFLICT DO NOTHING;

    SELECT * INTO v_profile
    FROM public.profiles
    WHERE id = v_target_user_id
       OR (v_clean_email IS NOT NULL AND lower(email) = v_clean_email)
    ORDER BY (id = v_target_user_id) DESC, ledger_updated_at DESC
    LIMIT 1
    FOR UPDATE;
    IF FOUND THEN
      v_target_user_id := v_profile.id;
    END IF;
  END IF;

  -- Permanent idempotency guard: never deduct the same trade stake twice (even after 100+ trades)
  IF v_clean_trade_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.opened_trades WHERE trade_id = v_clean_trade_id)
       OR EXISTS (SELECT 1 FROM public.trades WHERE id = v_clean_trade_id)
       OR EXISTS (SELECT 1 FROM public.wallet_ledger WHERE idempotency_key = 'open:' || v_clean_trade_id)
       OR coalesce(v_profile.opened_trade_ids, '[]'::jsonb) @> jsonb_build_array(v_clean_trade_id)
       OR EXISTS (
         SELECT 1
         FROM jsonb_array_elements(coalesce(v_profile.pending_live_trades, '[]'::jsonb)) AS elem
         WHERE elem->>'id' = v_clean_trade_id
       ) THEN
      RETURN jsonb_build_object(
        'ok', true,
        'already_opened', true,
        'new_balance', round(greatest(0, coalesce(v_profile.live_balance, 0))::numeric, 2),
        'profile', to_jsonb(v_profile)
      );
    END IF;
  END IF;

  IF v_was_inserted THEN
    v_current_balance := round(greatest(0, coalesce(v_profile.live_balance, p_seed_balance, 0))::numeric, 2);
  ELSIF coalesce(v_profile.live_balance, 0) = 0
     AND coalesce(v_profile.wins, 0) = 0
     AND coalesce(v_profile.losses, 0) = 0
     AND coalesce(v_profile.total_turnover, 0) = 0
     AND jsonb_array_length(coalesce(v_profile.pending_live_trades, '[]'::jsonb)) = 0
     AND jsonb_array_length(coalesce(v_profile.opened_trade_ids, '[]'::jsonb)) = 0
     AND jsonb_array_length(coalesce(v_profile.applied_wallet_keys, '[]'::jsonb)) = 0
     AND NOT EXISTS (SELECT 1 FROM public.trades t WHERE t.user_id = v_target_user_id)
     AND NOT EXISTS (SELECT 1 FROM public.opened_trades ot WHERE ot.user_id = v_target_user_id)
     AND coalesce(p_seed_balance, 0) > 0 THEN
    v_current_balance := round(p_seed_balance::numeric, 2);
  ELSE
    v_current_balance := round(greatest(0, coalesce(v_profile.live_balance, 0))::numeric, 2);
  END IF;

  IF v_current_balance < v_safe_amount THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'INSUFFICIENT_BALANCE',
      'current_balance', v_current_balance
    );
  END IF;

  v_new_balance := round(greatest(0, v_current_balance - v_safe_amount)::numeric, 2);

  IF v_clean_trade_id IS NOT NULL THEN
    -- Keep latest 200 distinct trade IDs for legacy clients (permanent lock lives in public.opened_trades)
    SELECT coalesce(jsonb_agg(val ORDER BY max_ord), '[]'::jsonb)
    INTO v_next_opened_ids
    FROM (
      SELECT val, max(ord) AS max_ord
      FROM jsonb_array_elements(
        coalesce(v_profile.opened_trade_ids, '[]'::jsonb) || jsonb_build_array(v_clean_trade_id)
      ) WITH ORDINALITY AS t(val, ord)
      GROUP BY val
      ORDER BY max(ord) DESC
      LIMIT 200
    ) sub;
  ELSE
    v_next_opened_ids := coalesce(v_profile.opened_trade_ids, '[]'::jsonb);
  END IF;

  v_next_pending_trades := coalesce(v_profile.pending_live_trades, '[]'::jsonb);
  IF p_pending_trade IS NOT NULL AND jsonb_typeof(p_pending_trade) = 'object' THEN
    v_pending_trade_id := NULLIF(trim(coalesce(p_pending_trade->>'id', '')), '');
    IF v_pending_trade_id IS NOT NULL THEN
      SELECT coalesce(jsonb_agg(elem ORDER BY ord), '[]'::jsonb)
      INTO v_next_pending_trades
      FROM (
        SELECT elem, ord
        FROM jsonb_array_elements(
          jsonb_build_array(p_pending_trade || jsonb_build_object('stakeDeducted', true)) ||
          coalesce(
            (
              SELECT jsonb_agg(existing_elem)
              FROM jsonb_array_elements(coalesce(v_profile.pending_live_trades, '[]'::jsonb)) AS existing_elem
              WHERE existing_elem->>'id' IS DISTINCT FROM v_pending_trade_id
                AND NOT EXISTS (
                  SELECT 1 FROM public.trades t WHERE t.id = (existing_elem->>'id')
                )
                AND NOT EXISTS (
                  SELECT 1 FROM public.opened_trades ot
                  WHERE ot.trade_id = (existing_elem->>'id') AND ot.status = 'SETTLED'
                )
            ),
            '[]'::jsonb
          )
        ) WITH ORDINALITY AS t(elem, ord)
        ORDER BY ord ASC
        LIMIT 50
      ) sub;
    END IF;
  END IF;

  UPDATE public.profiles
  SET
    email = CASE
      WHEN v_clean_email IS NOT NULL
       AND coalesce(lower(trim(email)), '') <> v_clean_email
       AND NOT EXISTS (
         SELECT 1 FROM public.profiles p2
         WHERE p2.id <> v_target_user_id AND lower(p2.email) = v_clean_email
       )
      THEN v_clean_email
      ELSE email
    END,
    display_name = CASE
      WHEN v_clean_name = 'Trader' AND coalesce(NULLIF(trim(display_name), ''), '') <> '' THEN display_name
      ELSE v_clean_name
    END,
    country = CASE
      WHEN v_clean_country = 'BD' AND coalesce(NULLIF(trim(country), ''), '') <> '' THEN country
      ELSE v_clean_country
    END,
    active_mode = 'LIVE',
    live_balance = v_new_balance,
    pending_live_trades = v_next_pending_trades,
    opened_trade_ids = v_next_opened_ids,
    ledger_updated_at = greatest(coalesce(ledger_updated_at, 0), v_now_ms),
    last_seen_at = greatest(coalesce(last_seen_at, 0), v_now_ms),
    updated_at = now()
  WHERE id = v_target_user_id
  RETURNING * INTO v_profile;

  IF v_clean_trade_id IS NOT NULL THEN
    INSERT INTO public.opened_trades (trade_id, user_id, amount, status, created_at_ms)
    VALUES (v_clean_trade_id, v_target_user_id, v_safe_amount, 'OPEN', v_now_ms)
    ON CONFLICT (trade_id) DO NOTHING;

    v_ledger_id := 'led_open_' || v_clean_trade_id;
    INSERT INTO public.wallet_ledger (
      id, idempotency_key, user_id, entry_type, delta, balance_before, balance_after, ref_id, note, created_at_ms
    )
    VALUES (
      v_ledger_id,
      'open:' || v_clean_trade_id,
      v_target_user_id,
      'OPEN_TRADE',
      -v_safe_amount,
      v_current_balance,
      v_new_balance,
      v_clean_trade_id,
      'Live trade stake locked',
      v_now_ms
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'already_opened', false,
    'new_balance', v_new_balance,
    'profile', to_jsonb(v_profile)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_trade_atomic(
  p_user_id text,
  p_trade_id text,
  p_email text DEFAULT NULL,
  p_display_name text DEFAULT 'Trader',
  p_country text DEFAULT 'BD',
  p_symbol text DEFAULT 'EURUSD_OTC',
  p_pair text DEFAULT 'EUR/USD (OTC)',
  p_direction text DEFAULT 'BUY',
  p_amount numeric DEFAULT 1,
  p_payout_percent numeric DEFAULT 85,
  p_entry_price numeric DEFAULT 1,
  p_exit_price numeric DEFAULT 1,
  p_opened_at bigint DEFAULT NULL,
  p_expires_at bigint DEFAULT NULL,
  p_settled_at bigint DEFAULT NULL,
  p_seed_balance numeric DEFAULT 0,
  p_stake_already_deducted boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing_trade public.trades%ROWTYPE;
  v_opened_row public.opened_trades%ROWTYPE;
  v_has_opened_row boolean := false;
  v_profile public.profiles%ROWTYPE;
  v_daily public.daily_balances%ROWTYPE;
  v_target_user_id text;
  v_clean_trade_id text;
  v_safe_amount numeric;
  v_safe_payout numeric;
  v_safe_entry numeric;
  v_safe_exit numeric;
  v_direction text;
  v_result text;
  v_pnl numeric;
  v_balance_delta numeric;
  v_base_balance numeric;
  v_new_balance numeric;
  v_opening_balance numeric;
  v_settled_ms bigint;
  v_date_key text;
  v_daily_id text;
  v_lb_id text;
  v_clean_name text;
  v_clean_country text;
  v_effective_name text;
  v_effective_country text;
  v_clean_email text;
  v_was_inserted boolean := false;
  v_actually_deducted boolean := true;
  v_ledger_entry_type text;
BEGIN
  IF coalesce(trim(p_user_id), '') = ''
     OR trim(p_user_id) = '__connection_probe__'
     OR coalesce(trim(p_trade_id), '') = ''
     OR trim(p_trade_id) = '__probe__' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'probe', true,
      'already_settled', true
    );
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 1000000 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'INVALID_AMOUNT',
      'error', 'Trade amount must be between 0.01 and 1,000,000.'
    );
  END IF;

  v_target_user_id := trim(p_user_id);
  v_clean_trade_id := trim(p_trade_id);
  v_settled_ms := coalesce(NULLIF(p_settled_at, 0), floor(extract(epoch FROM now()) * 1000)::bigint);
  v_date_key := to_char((to_timestamp(v_settled_ms / 1000.0) AT TIME ZONE 'UTC'), 'YYYY-MM-DD');
  v_clean_name := coalesce(NULLIF(trim(p_display_name), ''), 'Trader');
  v_clean_country := coalesce(NULLIF(trim(p_country), ''), 'BD');
  v_clean_email := NULLIF(lower(trim(coalesce(p_email, ''))), '');

  -- Resolve canonical profile id by id or normalized email
  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_target_user_id
  FOR UPDATE;

  IF NOT FOUND AND v_clean_email IS NOT NULL THEN
    SELECT * INTO v_profile
    FROM public.profiles
    WHERE lower(email) = v_clean_email
    ORDER BY (ledger_updated_at > 0 OR live_balance > 0 OR wins + losses > 0) DESC,
             ledger_updated_at DESC,
             updated_at DESC
    LIMIT 1
    FOR UPDATE;
    IF FOUND THEN
      v_target_user_id := v_profile.id;
    END IF;
  END IF;

  v_daily_id := v_target_user_id || '_' || v_date_key;
  v_lb_id := v_date_key || '_' || v_target_user_id;

  -- Idempotency check (trade already settled -> never settle twice, but clean any stale pending entry)
  SELECT * INTO v_existing_trade FROM public.trades WHERE id = v_clean_trade_id;
  IF FOUND THEN
    UPDATE public.opened_trades
    SET status = 'SETTLED',
        settled_at_ms = coalesce(settled_at_ms, v_settled_ms),
        updated_at = now()
    WHERE trade_id = v_clean_trade_id AND status <> 'SETTLED';

    IF v_profile.id IS NULL THEN
      SELECT * INTO v_profile FROM public.profiles WHERE id = v_existing_trade.user_id FOR UPDATE;
    END IF;
    IF v_profile.id IS NOT NULL AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(coalesce(v_profile.pending_live_trades, '[]'::jsonb)) AS elem
      WHERE elem->>'id' = v_clean_trade_id
    ) THEN
      UPDATE public.profiles
      SET
        pending_live_trades = coalesce(
          (
            SELECT jsonb_agg(elem)
            FROM jsonb_array_elements(coalesce(pending_live_trades, '[]'::jsonb)) AS elem
            WHERE elem->>'id' IS DISTINCT FROM v_clean_trade_id
          ),
          '[]'::jsonb
        ),
        updated_at = now()
      WHERE id = v_profile.id
      RETURNING * INTO v_profile;
    END IF;
    SELECT * INTO v_daily
    FROM public.daily_balances
    WHERE user_id = coalesce(v_profile.id, v_existing_trade.user_id)
      AND date_key = v_date_key
    LIMIT 1;
    RETURN jsonb_build_object(
      'ok', true,
      'already_settled', true,
      'date_key', v_date_key,
      'result', v_existing_trade.result,
      'pnl', v_existing_trade.pnl,
      'new_balance', coalesce(v_profile.live_balance, v_existing_trade.balance_after),
      'profile', to_jsonb(v_profile),
      'trade', to_jsonb(v_existing_trade),
      'daily_balance', to_jsonb(v_daily)
    );
  END IF;

  IF v_profile.id IS NULL THEN
    v_was_inserted := true;
    INSERT INTO public.profiles (
      id, email, display_name, country, active_mode, live_balance, ledger_updated_at
    )
    VALUES (
      v_target_user_id,
      v_clean_email,
      v_clean_name,
      v_clean_country,
      'LIVE',
      round(greatest(0, coalesce(p_seed_balance, 0))::numeric, 2),
      v_settled_ms
    )
    ON CONFLICT DO NOTHING;

    SELECT * INTO v_profile
    FROM public.profiles
    WHERE id = v_target_user_id
       OR (v_clean_email IS NOT NULL AND lower(email) = v_clean_email)
    ORDER BY (id = v_target_user_id) DESC, ledger_updated_at DESC
    LIMIT 1
    FOR UPDATE;
    IF FOUND THEN
      v_target_user_id := v_profile.id;
      v_daily_id := v_target_user_id || '_' || v_date_key;
      v_lb_id := v_date_key || '_' || v_target_user_id;
    END IF;
  END IF;

  -- Authoritatively verify whether stake was already deducted using database records
  SELECT * INTO v_opened_row FROM public.opened_trades WHERE trade_id = v_clean_trade_id FOR UPDATE;
  v_has_opened_row := FOUND;

  IF v_has_opened_row AND v_opened_row.status = 'OPEN' THEN
    v_actually_deducted := true;
  ELSIF coalesce(v_profile.opened_trade_ids, '[]'::jsonb) @> jsonb_build_array(v_clean_trade_id) THEN
    v_actually_deducted := true;
  ELSIF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(coalesce(v_profile.pending_live_trades, '[]'::jsonb)) AS elem
    WHERE elem->>'id' = v_clean_trade_id
      AND coalesce(elem->>'stakeDeducted', 'true') <> 'false'
  ) THEN
    v_actually_deducted := true;
  ELSE
    v_actually_deducted := coalesce(p_stake_already_deducted, true);
  END IF;

  v_safe_amount := round(greatest(0.01, p_amount)::numeric, 2);
  v_safe_payout := CASE WHEN coalesce(p_payout_percent, 0) > 0 THEN least(p_payout_percent, 500) ELSE 85 END;
  v_safe_entry := coalesce(p_entry_price, 1);
  v_safe_exit := coalesce(p_exit_price, v_safe_entry);
  v_direction := CASE WHEN upper(coalesce(p_direction, 'BUY')) IN ('SELL', 'DOWN') THEN 'SELL' ELSE 'BUY' END;

  IF v_safe_exit = v_safe_entry THEN
    v_result := 'DRAW';
    v_pnl := 0;
  ELSIF (v_direction = 'BUY' AND v_safe_exit > v_safe_entry)
     OR (v_direction = 'SELL' AND v_safe_exit < v_safe_entry) THEN
    v_result := 'WIN';
    v_pnl := round((v_safe_amount * (v_safe_payout / 100.0))::numeric, 2);
  ELSE
    v_result := 'LOSS';
    v_pnl := -v_safe_amount;
  END IF;

  -- Never overwrite a live_balance = 0 profile with p_seed_balance when stake was already deducted!
  IF v_was_inserted THEN
    v_base_balance := round(greatest(0, coalesce(v_profile.live_balance, p_seed_balance, 0))::numeric, 2);
  ELSIF NOT v_actually_deducted
     AND coalesce(v_profile.live_balance, 0) = 0
     AND coalesce(v_profile.ledger_updated_at, 0) = 0
     AND coalesce(v_profile.wins, 0) = 0
     AND coalesce(v_profile.losses, 0) = 0
     AND coalesce(v_profile.total_turnover, 0) = 0
     AND coalesce(p_seed_balance, 0) > 0 THEN
    v_base_balance := round(p_seed_balance::numeric, 2);
  ELSE
    v_base_balance := round(greatest(0, coalesce(v_profile.live_balance, 0))::numeric, 2);
  END IF;

  IF v_actually_deducted THEN
    v_balance_delta := CASE
      WHEN v_result = 'WIN' THEN round((v_safe_amount + v_pnl)::numeric, 2)
      WHEN v_result = 'DRAW' THEN v_safe_amount
      ELSE 0
    END;
    v_opening_balance := round((v_base_balance + v_safe_amount)::numeric, 2);
  ELSE
    v_balance_delta := v_pnl;
    v_opening_balance := v_base_balance;
  END IF;

  v_new_balance := round(greatest(0, v_base_balance + v_balance_delta)::numeric, 2);
  v_effective_name := CASE
    WHEN v_clean_name = 'Trader' AND coalesce(NULLIF(trim(v_profile.display_name), ''), '') <> '' THEN v_profile.display_name
    ELSE v_clean_name
  END;
  v_effective_country := CASE
    WHEN v_clean_country = 'BD' AND coalesce(NULLIF(trim(v_profile.country), ''), '') <> '' THEN v_profile.country
    ELSE v_clean_country
  END;

  UPDATE public.profiles
  SET
    email = CASE
      WHEN v_clean_email IS NOT NULL
       AND coalesce(lower(trim(email)), '') <> v_clean_email
       AND NOT EXISTS (
         SELECT 1 FROM public.profiles p2
         WHERE p2.id <> v_target_user_id AND lower(p2.email) = v_clean_email
       )
      THEN v_clean_email
      ELSE email
    END,
    display_name = v_effective_name,
    country = v_effective_country,
    live_balance = v_new_balance,
    total_profit = round((coalesce(total_profit, 0) + v_pnl)::numeric, 2),
    total_turnover = round((coalesce(total_turnover, 0) + v_safe_amount)::numeric, 2),
    wins = coalesce(wins, 0) + CASE WHEN v_result = 'WIN' THEN 1 ELSE 0 END,
    losses = coalesce(losses, 0) + CASE WHEN v_result = 'LOSS' THEN 1 ELSE 0 END,
    pending_live_trades = coalesce(
      (
        SELECT jsonb_agg(elem)
        FROM jsonb_array_elements(coalesce(pending_live_trades, '[]'::jsonb)) AS elem
        WHERE elem->>'id' IS DISTINCT FROM v_clean_trade_id
      ),
      '[]'::jsonb
    ),
    is_public_leaderboard = true,
    ledger_updated_at = greatest(coalesce(ledger_updated_at, 0), v_settled_ms),
    updated_at = now()
  WHERE id = v_target_user_id
  RETURNING * INTO v_profile;

  INSERT INTO public.trades (
    id, user_id, email, symbol, pair, direction, amount, payout_percent,
    entry_price, exit_price, result, pnl, balance_after, opened_at, expires_at, settled_at
  )
  VALUES (
    v_clean_trade_id,
    v_target_user_id,
    v_clean_email,
    coalesce(NULLIF(trim(p_symbol), ''), 'EURUSD_OTC'),
    coalesce(NULLIF(trim(p_pair), ''), 'EUR/USD (OTC)'),
    v_direction,
    v_safe_amount,
    v_safe_payout,
    v_safe_entry,
    v_safe_exit,
    v_result,
    v_pnl,
    v_new_balance,
    p_opened_at,
    p_expires_at,
    v_settled_ms
  )
  ON CONFLICT (id) DO NOTHING
  RETURNING * INTO v_existing_trade;

  IF v_existing_trade.id IS NULL THEN
    SELECT * INTO v_existing_trade FROM public.trades WHERE id = v_clean_trade_id;
  END IF;

  INSERT INTO public.opened_trades (trade_id, user_id, amount, status, created_at_ms, settled_at_ms)
  VALUES (
    v_clean_trade_id,
    v_target_user_id,
    v_safe_amount,
    'SETTLED',
    coalesce(NULLIF(p_opened_at, 0), v_settled_ms),
    v_settled_ms
  )
  ON CONFLICT (trade_id) DO UPDATE SET
    status = 'SETTLED',
    settled_at_ms = EXCLUDED.settled_at_ms,
    updated_at = now();

  v_ledger_entry_type := CASE
    WHEN v_result = 'WIN' THEN 'SETTLE_WIN'
    WHEN v_result = 'DRAW' THEN 'SETTLE_DRAW'
    ELSE 'SETTLE_LOSS'
  END;

  INSERT INTO public.wallet_ledger (
    id, idempotency_key, user_id, entry_type, delta, balance_before, balance_after, ref_id, note, created_at_ms
  )
  VALUES (
    'led_settle_' || v_clean_trade_id,
    'settle:' || v_clean_trade_id,
    v_target_user_id,
    v_ledger_entry_type,
    v_balance_delta,
    v_base_balance,
    v_new_balance,
    v_clean_trade_id,
    v_result || ' trade settled',
    v_settled_ms
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  INSERT INTO public.daily_balances (
    id, user_id, date_key, opening_balance, closing_balance, net_pnl, trades_count
  )
  VALUES (
    v_daily_id,
    v_target_user_id,
    v_date_key,
    v_opening_balance,
    v_new_balance,
    v_pnl,
    1
  )
  ON CONFLICT (user_id, date_key) DO UPDATE SET
    closing_balance = EXCLUDED.closing_balance,
    net_pnl = round((public.daily_balances.net_pnl + EXCLUDED.net_pnl)::numeric, 2),
    trades_count = public.daily_balances.trades_count + 1,
    updated_at = now()
  RETURNING * INTO v_daily;

  INSERT INTO public.leaderboard_daily (
    id, day_key, user_id, display_name, country, net_profit_usd, trades_count, win_count, turnover_usd, is_public_leaderboard
  )
  VALUES (
    v_lb_id,
    v_date_key,
    v_target_user_id,
    v_effective_name,
    v_effective_country,
    v_pnl,
    1,
    CASE WHEN v_result = 'WIN' THEN 1 ELSE 0 END,
    v_safe_amount,
    true
  )
  ON CONFLICT (day_key, user_id) DO UPDATE SET
    display_name = EXCLUDED.display_name,
    country = EXCLUDED.country,
    net_profit_usd = round((public.leaderboard_daily.net_profit_usd + EXCLUDED.net_profit_usd)::numeric, 2),
    trades_count = public.leaderboard_daily.trades_count + 1,
    win_count = public.leaderboard_daily.win_count + EXCLUDED.win_count,
    turnover_usd = round((public.leaderboard_daily.turnover_usd + EXCLUDED.turnover_usd)::numeric, 2),
    is_public_leaderboard = true,
    updated_at = now();

  RETURN jsonb_build_object(
    'ok', true,
    'already_settled', false,
    'date_key', v_date_key,
    'result', v_result,
    'pnl', v_pnl,
    'new_balance', v_new_balance,
    'stake_deducted', v_actually_deducted,
    'profile', to_jsonb(v_profile),
    'trade', to_jsonb(v_existing_trade),
    'daily_balance', to_jsonb(v_daily)
  );
END;
$$;

DROP FUNCTION IF EXISTS public.apply_wallet_delta_atomic(text, numeric, text, text, text);

CREATE OR REPLACE FUNCTION public.apply_wallet_delta_atomic(
  p_user_id text,
  p_delta numeric,
  p_email text DEFAULT NULL,
  p_display_name text DEFAULT 'Trader',
  p_country text DEFAULT 'BD',
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_target_user_id text;
  v_clean_email text;
  v_clean_name text;
  v_clean_country text;
  v_clean_key text;
  v_safe_delta numeric;
  v_base numeric;
  v_new numeric;
  v_now_ms bigint;
  v_next_keys jsonb;
  v_entry_type text;
  v_ledger_id text;
BEGIN
  IF coalesce(trim(p_user_id), '') = '' OR trim(p_user_id) = '__connection_probe__' THEN
    RETURN jsonb_build_object('ok', true, 'probe', true);
  END IF;

  IF p_delta IS NULL OR abs(p_delta) > 10000000 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'INVALID_AMOUNT',
      'error', 'Wallet delta is out of allowed bounds.'
    );
  END IF;

  v_target_user_id := trim(p_user_id);
  v_clean_email := NULLIF(lower(trim(coalesce(p_email, ''))), '');
  v_clean_name := coalesce(NULLIF(trim(p_display_name), ''), 'Trader');
  v_clean_country := coalesce(NULLIF(trim(p_country), ''), 'BD');
  v_clean_key := NULLIF(trim(coalesce(p_idempotency_key, '')), '');
  v_safe_delta := round(p_delta::numeric, 2);
  v_now_ms := floor(extract(epoch FROM now()) * 1000)::bigint;

  v_entry_type := CASE
    WHEN v_clean_key LIKE 'withdraw_debit:%' THEN 'WITHDRAWAL'
    WHEN v_clean_key LIKE 'withdraw_reject_refund:%' OR v_clean_key LIKE 'refund:%' THEN 'WITHDRAWAL_REFUND'
    WHEN v_clean_key LIKE 'deposit_approve:%' OR v_safe_delta > 0 THEN 'DEPOSIT'
    ELSE 'ADMIN_ADJUST'
  END;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_target_user_id FOR UPDATE;
  IF NOT FOUND AND v_clean_email IS NOT NULL THEN
    SELECT * INTO v_profile
    FROM public.profiles
    WHERE lower(email) = v_clean_email
    ORDER BY (ledger_updated_at > 0 OR live_balance > 0 OR wins + losses > 0) DESC,
             ledger_updated_at DESC,
             updated_at DESC
    LIMIT 1
    FOR UPDATE;
    IF FOUND THEN
      v_target_user_id := v_profile.id;
    END IF;
  END IF;

  IF NOT FOUND THEN
    IF v_safe_delta < 0 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'reason', 'INSUFFICIENT_BALANCE',
        'current_balance', 0,
        'error', 'Insufficient Live balance for this debit.'
      );
    END IF;

    INSERT INTO public.profiles (
      id, email, display_name, role, country, active_mode, demo_balance, live_balance, applied_wallet_keys, ledger_updated_at, last_seen_at
    )
    VALUES (
      v_target_user_id,
      v_clean_email,
      v_clean_name,
      'user',
      v_clean_country,
      'LIVE',
      10000,
      round(greatest(0, v_safe_delta)::numeric, 2),
      CASE WHEN v_clean_key IS NOT NULL THEN jsonb_build_array(v_clean_key) ELSE '[]'::jsonb END,
      v_now_ms,
      v_now_ms
    )
    ON CONFLICT DO NOTHING;

    SELECT * INTO v_profile
    FROM public.profiles
    WHERE id = v_target_user_id
       OR (v_clean_email IS NOT NULL AND lower(email) = v_clean_email)
    ORDER BY (id = v_target_user_id) DESC, ledger_updated_at DESC
    LIMIT 1
    FOR UPDATE;

    IF v_profile.id IS NOT NULL THEN
      v_ledger_id := 'led_wal_' || coalesce(v_clean_key, v_target_user_id || '_' || v_now_ms::text || '_' || md5(random()::text));
      INSERT INTO public.wallet_ledger (
        id, idempotency_key, user_id, entry_type, delta, balance_before, balance_after, ref_id, note, created_at_ms
      )
      VALUES (
        v_ledger_id,
        v_clean_key,
        v_profile.id,
        v_entry_type,
        v_safe_delta,
        0,
        round(greatest(0, coalesce(v_profile.live_balance, 0))::numeric, 2),
        v_clean_key,
        'Initial wallet ledger entry',
        v_now_ms
      )
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'already_applied', false,
      'new_balance', round(greatest(0, coalesce(v_profile.live_balance, 0))::numeric, 2),
      'profile', to_jsonb(v_profile)
    );
  END IF;

  -- Permanent idempotency guard: check immutable wallet_ledger FIRST, then applied_wallet_keys
  IF v_clean_key IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.wallet_ledger WHERE idempotency_key = v_clean_key)
    OR coalesce(v_profile.applied_wallet_keys, '[]'::jsonb) @> jsonb_build_array(v_clean_key)
  ) THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_applied', true,
      'new_balance', round(greatest(0, coalesce(v_profile.live_balance, 0))::numeric, 2),
      'profile', to_jsonb(v_profile)
    );
  END IF;

  v_base := round(greatest(0, coalesce(v_profile.live_balance, 0))::numeric, 2);

  -- Never silently clamp overdrafts to 0
  IF v_safe_delta < 0 AND (v_base + v_safe_delta) < -0.001 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'INSUFFICIENT_BALANCE',
      'current_balance', v_base,
      'error', 'Insufficient Live balance for this debit.'
    );
  END IF;

  v_new := round(greatest(0, v_base + v_safe_delta)::numeric, 2);

  IF v_clean_key IS NOT NULL THEN
    -- Keep latest 200 distinct keys for legacy clients (permanent idempotency lives in public.wallet_ledger)
    SELECT coalesce(jsonb_agg(val ORDER BY max_ord), '[]'::jsonb)
    INTO v_next_keys
    FROM (
      SELECT val, max(ord) AS max_ord
      FROM jsonb_array_elements(
        coalesce(v_profile.applied_wallet_keys, '[]'::jsonb) || jsonb_build_array(v_clean_key)
      ) WITH ORDINALITY AS t(val, ord)
      GROUP BY val
      ORDER BY max(ord) DESC
      LIMIT 200
    ) sub;
  ELSE
    v_next_keys := coalesce(v_profile.applied_wallet_keys, '[]'::jsonb);
  END IF;

  UPDATE public.profiles
  SET
    live_balance = v_new,
    applied_wallet_keys = v_next_keys,
    ledger_updated_at = greatest(coalesce(ledger_updated_at, 0), v_now_ms),
    last_seen_at = greatest(coalesce(last_seen_at, 0), v_now_ms),
    updated_at = now()
  WHERE id = v_target_user_id
  RETURNING * INTO v_profile;

  v_ledger_id := 'led_wal_' || coalesce(v_clean_key, v_target_user_id || '_' || v_now_ms::text || '_' || md5(random()::text));
  INSERT INTO public.wallet_ledger (
    id, idempotency_key, user_id, entry_type, delta, balance_before, balance_after, ref_id, note, created_at_ms
  )
  VALUES (
    v_ledger_id,
    v_clean_key,
    v_target_user_id,
    v_entry_type,
    v_safe_delta,
    v_base,
    v_new,
    v_clean_key,
    v_entry_type || ' applied atomically',
    v_now_ms
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN jsonb_build_object(
    'ok', true,
    'already_applied', false,
    'new_balance', v_new,
    'profile', to_jsonb(v_profile)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_user_session_state_atomic(
  p_user_id text,
  p_email text DEFAULT NULL,
  p_display_name text DEFAULT NULL,
  p_country text DEFAULT NULL,
  p_active_mode text DEFAULT NULL,
  p_demo_balance numeric DEFAULT NULL,
  p_pending_live_trades jsonb DEFAULT NULL,
  p_deposited_method_ids jsonb DEFAULT NULL,
  p_ledger_updated_at bigint DEFAULT 0,
  p_last_seen_at bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_target_user_id text;
  v_clean_email text;
  v_clean_name text;
  v_clean_country text;
  v_clean_mode text;
  v_now_ms bigint;
  v_incoming_ts bigint;
  v_can_overwrite_state boolean;
  v_filtered_pending jsonb;
  v_safe_demo_balance numeric;
BEGIN
  IF coalesce(trim(p_user_id), '') = '' OR trim(p_user_id) = '__connection_probe__' THEN
    RETURN jsonb_build_object('ok', true, 'probe', true);
  END IF;

  v_target_user_id := trim(p_user_id);
  v_clean_email := NULLIF(lower(trim(coalesce(p_email, ''))), '');
  v_clean_name := NULLIF(trim(coalesce(p_display_name, '')), '');
  v_clean_country := NULLIF(trim(coalesce(p_country, '')), '');
  v_clean_mode := CASE
    WHEN upper(trim(coalesce(p_active_mode, ''))) IN ('LIVE', 'DEMO') THEN upper(trim(p_active_mode))
    ELSE NULL
  END;
  v_safe_demo_balance := CASE
    WHEN p_demo_balance IS NOT NULL THEN round(least(100000000, greatest(0, p_demo_balance))::numeric, 2)
    ELSE NULL
  END;
  v_now_ms := floor(extract(epoch FROM now()) * 1000)::bigint;
  v_incoming_ts := greatest(0, coalesce(p_ledger_updated_at, 0));

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_target_user_id FOR UPDATE;
  IF NOT FOUND AND v_clean_email IS NOT NULL THEN
    SELECT * INTO v_profile
    FROM public.profiles
    WHERE lower(email) = v_clean_email
    ORDER BY (ledger_updated_at > 0 OR live_balance > 0 OR wins + losses > 0) DESC,
             ledger_updated_at DESC,
             updated_at DESC
    LIMIT 1
    FOR UPDATE;
    IF FOUND THEN
      v_target_user_id := v_profile.id;
    END IF;
  END IF;

  IF NOT FOUND THEN
    INSERT INTO public.profiles (
      id,
      email,
      display_name,
      role,
      country,
      active_mode,
      demo_balance,
      live_balance,
      pending_live_trades,
      deposited_method_ids,
      ledger_updated_at,
      last_seen_at
    )
    VALUES (
      v_target_user_id,
      v_clean_email,
      coalesce(v_clean_name, 'Trader'),
      'user',
      coalesce(v_clean_country, 'BD'),
      coalesce(v_clean_mode, 'DEMO'),
      coalesce(v_safe_demo_balance, 10000),
      0,
      coalesce(p_pending_live_trades, '[]'::jsonb),
      coalesce(p_deposited_method_ids, '[]'::jsonb),
      v_incoming_ts,
      greatest(v_now_ms, coalesce(p_last_seen_at, 0))
    )
    ON CONFLICT DO NOTHING;

    SELECT * INTO v_profile
    FROM public.profiles
    WHERE id = v_target_user_id
       OR (v_clean_email IS NOT NULL AND lower(email) = v_clean_email)
    ORDER BY (id = v_target_user_id) DESC, ledger_updated_at DESC
    LIMIT 1
    FOR UPDATE;

    RETURN jsonb_build_object(
      'ok', true,
      'created', true,
      'profile', to_jsonb(v_profile)
    );
  END IF;

  -- Monotonic state guard: never allow an older client snapshot to overwrite newer DB state,
  -- and NEVER touch live_balance, total_profit, wins, or losses here.
  v_can_overwrite_state := (v_incoming_ts >= coalesce(v_profile.ledger_updated_at, 0));

  IF p_pending_live_trades IS NOT NULL AND v_can_overwrite_state THEN
    SELECT coalesce(jsonb_agg(elem ORDER BY opened_at_sort DESC, ord ASC), '[]'::jsonb)
    INTO v_filtered_pending
    FROM (
      SELECT elem, opened_at_sort, ord
      FROM (
        SELECT DISTINCT ON (elem->>'id')
          elem,
          coalesce((elem->>'openedAt')::bigint, 0) AS opened_at_sort,
          ord
        FROM jsonb_array_elements(
          coalesce(v_profile.pending_live_trades, '[]'::jsonb) || p_pending_live_trades
        ) WITH ORDINALITY AS t(elem, ord)
        WHERE jsonb_typeof(elem) = 'object'
          AND NULLIF(trim(coalesce(elem->>'id', '')), '') IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.trades tr WHERE tr.id = (elem->>'id')
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.opened_trades ot WHERE ot.trade_id = (elem->>'id') AND ot.status = 'SETTLED'
          )
        ORDER BY elem->>'id', ord ASC
      ) deduped
      ORDER BY opened_at_sort DESC, ord ASC
      LIMIT 50
    ) capped;
  ELSE
    v_filtered_pending := coalesce(v_profile.pending_live_trades, '[]'::jsonb);
  END IF;

  UPDATE public.profiles
  SET
    email = CASE
      WHEN v_clean_email IS NOT NULL
       AND coalesce(lower(trim(email)), '') <> v_clean_email
       AND NOT EXISTS (
         SELECT 1 FROM public.profiles p2
         WHERE p2.id <> v_target_user_id AND lower(p2.email) = v_clean_email
       )
      THEN v_clean_email
      ELSE email
    END,
    display_name = coalesce(v_clean_name, display_name),
    country = coalesce(v_clean_country, country),
    active_mode = CASE
      WHEN v_can_overwrite_state AND v_clean_mode IS NOT NULL THEN v_clean_mode
      ELSE active_mode
    END,
    demo_balance = CASE
      WHEN v_can_overwrite_state AND v_safe_demo_balance IS NOT NULL
      THEN v_safe_demo_balance
      ELSE demo_balance
    END,
    pending_live_trades = v_filtered_pending,
    deposited_method_ids = CASE
      WHEN v_can_overwrite_state AND p_deposited_method_ids IS NOT NULL THEN p_deposited_method_ids
      ELSE deposited_method_ids
    END,
    ledger_updated_at = greatest(coalesce(ledger_updated_at, 0), v_incoming_ts),
    last_seen_at = greatest(coalesce(last_seen_at, 0), v_now_ms, coalesce(p_last_seen_at, 0)),
    updated_at = now()
  WHERE id = v_target_user_id
  RETURNING * INTO v_profile;

  RETURN jsonb_build_object(
    'ok', true,
    'created', false,
    'applied_state', v_can_overwrite_state,
    'profile', to_jsonb(v_profile)
  );
END;
$$;

-- 10b. Read-Only Balance Integrity Audit RPC
CREATE OR REPLACE FUNCTION public.reconcile_user_balance_audit(
  p_user_id text,
  p_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_clean_user_id text := NULLIF(trim(coalesce(p_user_id, '')), '');
  v_clean_email text := NULLIF(lower(trim(coalesce(p_email, ''))), '');
  v_trades_count integer := 0;
  v_trades_sum_pnl numeric := 0;
  v_open_trades_count integer := 0;
  v_stale_pending_count integer := 0;
  v_ledger_count integer := 0;
  v_ledger_last_balance numeric := NULL;
  v_issues jsonb := '[]'::jsonb;
  v_is_consistent boolean := true;
BEGIN
  IF v_clean_user_id IS NOT NULL THEN
    SELECT * INTO v_profile FROM public.profiles WHERE id = v_clean_user_id LIMIT 1;
  END IF;
  IF v_profile.id IS NULL AND v_clean_email IS NOT NULL THEN
    SELECT * INTO v_profile
    FROM public.profiles
    WHERE lower(email) = v_clean_email
    ORDER BY (ledger_updated_at > 0 OR live_balance > 0 OR wins + losses > 0) DESC,
             ledger_updated_at DESC,
             updated_at DESC
    LIMIT 1;
  END IF;

  IF v_profile.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Profile not found');
  END IF;

  SELECT count(*)::integer, round(coalesce(sum(pnl), 0)::numeric, 2)
  INTO v_trades_count, v_trades_sum_pnl
  FROM public.trades
  WHERE user_id = v_profile.id;

  SELECT count(*)::integer
  INTO v_open_trades_count
  FROM public.opened_trades
  WHERE user_id = v_profile.id AND status = 'OPEN';

  SELECT count(*)::integer
  INTO v_stale_pending_count
  FROM jsonb_array_elements(coalesce(v_profile.pending_live_trades, '[]'::jsonb)) AS elem
  WHERE EXISTS (SELECT 1 FROM public.trades t WHERE t.id = (elem->>'id'))
     OR EXISTS (SELECT 1 FROM public.opened_trades ot WHERE ot.trade_id = (elem->>'id') AND ot.status = 'SETTLED');

  SELECT count(*)::integer
  INTO v_ledger_count
  FROM public.wallet_ledger
  WHERE user_id = v_profile.id;

  SELECT balance_after
  INTO v_ledger_last_balance
  FROM public.wallet_ledger
  WHERE user_id = v_profile.id
  ORDER BY created_at_ms DESC, created_at DESC
  LIMIT 1;

  IF coalesce(v_profile.live_balance, 0) < 0 THEN
    v_is_consistent := false;
    v_issues := v_issues || jsonb_build_array('Negative live balance detected');
  END IF;

  IF v_stale_pending_count > 0 THEN
    v_is_consistent := false;
    v_issues := v_issues || jsonb_build_array(v_stale_pending_count || ' stale pending trade(s) already settled');
  END IF;

  IF v_ledger_last_balance IS NOT NULL AND abs(round(coalesce(v_profile.live_balance, 0)::numeric, 2) - round(v_ledger_last_balance::numeric, 2)) > 0.01 THEN
    v_is_consistent := false;
    v_issues := v_issues || jsonb_build_array('Profile balance differs from latest wallet_ledger entry');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', v_profile.id,
    'email', v_profile.email,
    'live_balance', round(coalesce(v_profile.live_balance, 0)::numeric, 2),
    'demo_balance', round(coalesce(v_profile.demo_balance, 0)::numeric, 2),
    'trades_count', v_trades_count,
    'wins', coalesce(v_profile.wins, 0),
    'losses', coalesce(v_profile.losses, 0),
    'trades_sum_pnl', v_trades_sum_pnl,
    'profile_total_profit', round(coalesce(v_profile.total_profit, 0)::numeric, 2),
    'open_trades_count', v_open_trades_count,
    'stale_pending_count', v_stale_pending_count,
    'ledger_entries_count', v_ledger_count,
    'ledger_last_balance_after', v_ledger_last_balance,
    'is_consistent', v_is_consistent,
    'issues', v_issues
  );
END;
$$;

-- 10c. Safe Stale Pending Trade Cleanup RPC (never alters live_balance)
CREATE OR REPLACE FUNCTION public.cleanup_stale_pending_trades(
  p_user_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_user_id text := NULLIF(trim(coalesce(p_user_id, '')), '');
  v_profiles_cleaned integer := 0;
  v_opened_marked integer := 0;
BEGIN
  UPDATE public.opened_trades ot
  SET status = 'SETTLED',
      settled_at_ms = coalesce(ot.settled_at_ms, t.settled_at),
      updated_at = now()
  FROM public.trades t
  WHERE ot.trade_id = t.id
    AND ot.status = 'OPEN'
    AND (v_clean_user_id IS NULL OR ot.user_id = v_clean_user_id);
  GET DIAGNOSTICS v_opened_marked = ROW_COUNT;

  UPDATE public.profiles p
  SET pending_live_trades = coalesce(
    (
      SELECT jsonb_agg(elem)
      FROM jsonb_array_elements(coalesce(p.pending_live_trades, '[]'::jsonb)) AS elem
      WHERE NOT EXISTS (SELECT 1 FROM public.trades t WHERE t.id = (elem->>'id'))
        AND NOT EXISTS (
          SELECT 1 FROM public.opened_trades ot
          WHERE ot.trade_id = (elem->>'id') AND ot.status = 'SETTLED'
        )
    ),
    '[]'::jsonb
  ),
  updated_at = now()
  WHERE (v_clean_user_id IS NULL OR p.id = v_clean_user_id)
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(coalesce(p.pending_live_trades, '[]'::jsonb)) AS elem
      WHERE EXISTS (SELECT 1 FROM public.trades t WHERE t.id = (elem->>'id'))
         OR EXISTS (
           SELECT 1 FROM public.opened_trades ot
           WHERE ot.trade_id = (elem->>'id') AND ot.status = 'SETTLED'
         )
    );
  GET DIAGNOSTICS v_profiles_cleaned = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'profiles_cleaned', v_profiles_cleaned,
    'opened_trades_marked_settled', v_opened_marked
  );
END;
$$;

-- Remove any legacy test-connection probe artifacts if present
DELETE FROM public.wallet_ledger WHERE user_id = '__connection_probe__' OR ref_id = '__probe__';
DELETE FROM public.opened_trades WHERE trade_id = '__probe__' OR user_id = '__connection_probe__';
DELETE FROM public.trades WHERE id = '__probe__' OR user_id = '__connection_probe__';
DELETE FROM public.daily_balances WHERE user_id = '__connection_probe__';
DELETE FROM public.leaderboard_daily WHERE user_id = '__connection_probe__';
DELETE FROM public.profiles WHERE id = '__connection_probe__';

-- 11. Enable Row-Level Security (RLS) and restrict tables & SECURITY DEFINER RPCs to service_role only
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opened_trades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leaderboard_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bonus_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliate_payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliate_attributions ENABLE ROW LEVEL SECURITY;

-- Default-deny for anon/authenticated: all DB access goes through the backend server using service_role
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
GRANT EXECUTE ON FUNCTION public.open_live_trade_atomic(text, numeric, text, text, text, numeric, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_trade_atomic(text, text, text, text, text, text, text, text, numeric, numeric, numeric, numeric, bigint, bigint, bigint, numeric, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_wallet_delta_atomic(text, numeric, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.sync_user_session_state_atomic(text, text, text, text, text, numeric, jsonb, jsonb, bigint, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_user_balance_audit(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_stale_pending_trades(text) TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;

-- 12. Enable Supabase Realtime Publication
DO $$
DECLARE
  tbl text;
  tbls text[] := ARRAY[
    'profiles',
    'trades',
    'opened_trades',
    'wallet_ledger',
    'daily_balances',
    'leaderboard_daily',
    'platform_settings',
    'payment_methods',
    'wallet_requests',
    'notifications',
    'bonus_codes',
    'affiliates',
    'affiliate_payouts',
    'affiliate_attributions'
  ];
BEGIN
  FOREACH tbl IN ARRAY tbls LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    EXCEPTION
      WHEN duplicate_object THEN NULL;
      WHEN undefined_object THEN NULL;
    END;
  END LOOP;
END $$;
`;

let cachedClient: SupabaseClient | null = null;
let cachedConfigSig = '';
let configVersion = 0;
let runtimeEnvConfig: { url: string; anonKey: string } | null = null;
let runtimeConfigPromise: Promise<SupabaseConfigState> | null = null;
const configListeners = new Set<() => void>();

function readEnvValue(key: 'VITE_SUPABASE_URL' | 'VITE_SUPABASE_ANON_KEY'): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
    const raw = metaEnv?.[key];
    if (typeof raw === 'string' && raw.trim()) return raw.trim();
  } catch {
    // Ignore import.meta access errors
  }
  try {
    const procEnv = (globalThis as { process?: { env?: Record<string, unknown> } }).process?.env;
    if (procEnv) {
      const altKey = key === 'VITE_SUPABASE_URL' ? 'SUPABASE_URL' : 'SUPABASE_ANON_KEY';
      const val = procEnv[key] ?? procEnv[altKey];
      if (typeof val === 'string' && val.trim()) return val.trim();
    }
  } catch {
    // Ignore process.env errors
  }
  return '';
}

function readLocalStorageValue(key: string): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(key) ?? '').trim();
  } catch {
    return '';
  }
}

export function setRuntimeSupabaseEnvFallback(
  url?: string | null,
  anonKey?: string | null
): SupabaseConfigState {
  const cleanUrl = (url ?? '').trim().replace(/\/+$/, '');
  const cleanKey = (anonKey ?? '').trim();
  const validUrl = /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(cleanUrl);
  if (validUrl && cleanKey.length >= 20) {
    const changed =
      !runtimeEnvConfig ||
      runtimeEnvConfig.url !== cleanUrl ||
      runtimeEnvConfig.anonKey !== cleanKey;
    runtimeEnvConfig = { url: cleanUrl, anonKey: cleanKey };
    if (changed) {
      cachedClient = null;
      cachedConfigSig = '';
      notifySupabaseConfigChanged();
    }
  }
  return getSupabaseConfig();
}

export async function hydrateSupabaseConfigFromRuntime(
  endpointUrl = '/api/config/supabase',
  force = false
): Promise<SupabaseConfigState> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return getSupabaseConfig();
  }
  if (!force && runtimeConfigPromise) {
    return runtimeConfigPromise;
  }
  runtimeConfigPromise = (async () => {
    try {
      const res = await fetch(endpointUrl, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return getSupabaseConfig();
      const body = (await res.json().catch(() => null)) as {
        url?: unknown;
        anonKey?: unknown;
        configured?: unknown;
      } | null;
      if (
        body &&
        body.configured === true &&
        typeof body.url === 'string' &&
        typeof body.anonKey === 'string'
      ) {
        return setRuntimeSupabaseEnvFallback(body.url, body.anonKey);
      }
    } catch {
      // Ignore runtime config endpoint unavailability
    } finally {
      runtimeConfigPromise = null;
    }
    return getSupabaseConfig();
  })();
  return runtimeConfigPromise;
}

export function getSupabaseConfig(): SupabaseConfigState {
  const customUrl = readLocalStorageValue(CUSTOM_SUPABASE_URL_KEY).replace(/\/+$/, '');
  const customKey = readLocalStorageValue(CUSTOM_SUPABASE_KEY_KEY);
  if (customUrl && customKey) {
    return {
      url: customUrl,
      anonKey: customKey,
      source: 'localStorage',
      configured: /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(customUrl) && customKey.length >= 20,
    };
  }

  const envUrl = readEnvValue('VITE_SUPABASE_URL').replace(/\/+$/, '');
  const envKey = readEnvValue('VITE_SUPABASE_ANON_KEY');
  if ((envUrl || customUrl || DEFAULT_SUPABASE_URL) && envKey.length >= 20) {
    return {
      url: customUrl || envUrl || DEFAULT_SUPABASE_URL,
      anonKey: envKey,
      source: 'env',
      configured: true,
    };
  }

  if (
    runtimeEnvConfig &&
    runtimeEnvConfig.anonKey.length >= 20 &&
    (runtimeEnvConfig.url || customUrl || DEFAULT_SUPABASE_URL)
  ) {
    return {
      url: customUrl || runtimeEnvConfig.url || DEFAULT_SUPABASE_URL,
      anonKey: runtimeEnvConfig.anonKey,
      source: 'env',
      configured: true,
    };
  }

  if (DEFAULT_SUPABASE_URL && DEFAULT_SUPABASE_ANON_KEY.length >= 20) {
    return {
      url: customUrl || DEFAULT_SUPABASE_URL,
      anonKey: customKey || DEFAULT_SUPABASE_ANON_KEY,
      source: 'default',
      configured: true,
    };
  }

  return {
    url: customUrl || envUrl || runtimeEnvConfig?.url || DEFAULT_SUPABASE_URL,
    anonKey: customKey || envKey || runtimeEnvConfig?.anonKey || DEFAULT_SUPABASE_ANON_KEY,
    source: customUrl || envUrl || runtimeEnvConfig ? 'none' : 'default',
    configured: false,
  };
}

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = getSupabaseConfig();
  if (!cfg.configured) {
    cachedClient = null;
    cachedConfigSig = '';
    return null;
  }
  const sig = `${cfg.url}::${cfg.anonKey}`;
  if (cachedClient && cachedConfigSig === sig) {
    return cachedClient;
  }
  cachedClient = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  });
  cachedConfigSig = sig;
  return cachedClient;
}

export function getSupabaseConfigVersion(): number {
  return configVersion;
}

function notifySupabaseConfigChanged(): void {
  configVersion += 1;
  for (const listener of configListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeSupabaseConfigChange(listener: () => void): () => void {
  configListeners.add(listener);
  return () => {
    configListeners.delete(listener);
  };
}

export function saveSupabaseCredentials(url: string, anonKey: string): SupabaseConfigState {
  const cleanUrl = url.trim().replace(/\/+$/, '');
  const cleanKey = anonKey.trim();

  if (!cleanUrl || !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(cleanUrl)) {
    throw new Error('Enter a valid Supabase Project URL (e.g., https://your-project.supabase.co).');
  }
  if (!cleanKey || cleanKey.length < 20) {
    throw new Error('Enter a valid Supabase Anon Public Key.');
  }

  if (typeof window !== 'undefined') {
    window.localStorage.setItem(CUSTOM_SUPABASE_URL_KEY, cleanUrl);
    window.localStorage.setItem(CUSTOM_SUPABASE_KEY_KEY, cleanKey);
  }

  cachedClient = null;
  cachedConfigSig = '';
  getSupabaseClient();
  notifySupabaseConfigChanged();
  return getSupabaseConfig();
}

export function clearSupabaseCredentials(): SupabaseConfigState {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(CUSTOM_SUPABASE_URL_KEY);
    window.localStorage.removeItem(CUSTOM_SUPABASE_KEY_KEY);
  }
  cachedClient = null;
  cachedConfigSig = '';
  getSupabaseClient();
  notifySupabaseConfigChanged();
  return getSupabaseConfig();
}

export async function testSupabaseConnection(): Promise<SupabaseConnectionCheckResult> {
  const cfg = getSupabaseConfig();
  const checkedAt = Date.now();
  const emptyTables: Record<string, SupabaseTableStatus> = {};
  for (const t of ALL_SUPABASE_TABLES) {
    emptyTables[t] = { exists: false };
  }

  if (!cfg.configured) {
    return {
      configured: false,
      connected: false,
      url: cfg.url,
      source: cfg.source,
      tables: emptyTables,
      missingTables: [...ALL_SUPABASE_TABLES],
      missingCoreTables: [...REQUIRED_CORE_TABLES],
      rpcSettleReady: false,
      error: 'Supabase URL and Anon Key are not configured yet.',
      checkedAt,
    };
  }

  const client = getSupabaseClient();
  if (!client) {
    return {
      configured: false,
      connected: false,
      url: cfg.url,
      source: cfg.source,
      tables: emptyTables,
      missingTables: [...ALL_SUPABASE_TABLES],
      missingCoreTables: [...REQUIRED_CORE_TABLES],
      rpcSettleReady: false,
      error: 'Could not initialize Supabase client.',
      checkedAt,
    };
  }

  try {
    const tableResults = await Promise.all(
      ALL_SUPABASE_TABLES.map(async (tableName) => {
        try {
          const { error } = await client
            .from(tableName)
            .select('*', { head: true, count: 'exact' })
            .limit(1);
          if (!error) {
            return [tableName, { exists: true }] as const;
          }
          const msg = error.message || 'Table check failed';
          const isMissing =
            error.code === '42P01' ||
            error.code === 'PGRST205' ||
            msg.toLowerCase().includes('could not find the table') ||
            msg.toLowerCase().includes('does not exist');
          return [tableName, { exists: !isMissing, error: msg }] as const;
        } catch (err) {
          return [
            tableName,
            { exists: false, error: err instanceof Error ? err.message : 'Network error' },
          ] as const;
        }
      })
    );

    const tables: Record<string, SupabaseTableStatus> = {};
    const missingTables: string[] = [];
    for (const [name, status] of tableResults) {
      tables[name] = status;
      if (!status.exists) {
        missingTables.push(name);
      }
    }

    const missingCoreTables = REQUIRED_CORE_TABLES.filter((t) => !tables[t]?.exists);

    let rpcSettleReady = false;
    try {
      const { data: rpcData, error: rpcErr } = await client.rpc('settle_trade_atomic', {
        p_user_id: '__connection_probe__',
        p_trade_id: '__probe__',
      });
      if (!rpcErr) {
        rpcSettleReady = true;
        const isSafeProbe =
          rpcData &&
          typeof rpcData === 'object' &&
          (rpcData as { probe?: unknown }).probe === true;
        if (!isSafeProbe) {
          void Promise.allSettled([
            client.from('trades').delete().eq('id', '__probe__'),
            client.from('daily_balances').delete().eq('user_id', '__connection_probe__'),
            client.from('leaderboard_daily').delete().eq('user_id', '__connection_probe__'),
            client.from('profiles').delete().eq('id', '__connection_probe__'),
          ]);
        }
      } else {
        const msg = (rpcErr.message || '').toLowerCase();
        const missingFn =
          rpcErr.code === 'PGRST202' ||
          rpcErr.code === '42883' ||
          msg.includes('could not find the function') ||
          msg.includes('does not exist');
        rpcSettleReady = !missingFn;
      }
    } catch {
      rpcSettleReady = false;
    }

    const networkFailed = tableResults.every(
      ([, st]) =>
        !st.exists &&
        Boolean(st.error) &&
        (st.error!.toLowerCase().includes('fetch') ||
          st.error!.toLowerCase().includes('network') ||
          st.error!.toLowerCase().includes('invalid api key') ||
          st.error!.toLowerCase().includes('jwt'))
    );

    const anyTableSucceeded = tableResults.some(([, st]) => st.exists);
    const rlsBlocked =
      tableResults.length > 0 &&
      tableResults.every(([, st]) => {
        if (!('error' in st) || typeof st.error !== 'string') return false;
        const lower = st.error.toLowerCase();
        return lower.includes('permission denied') || lower.includes('42501');
      });
    const connected =
      anyTableSucceeded ||
      (!networkFailed && missingTables.length < ALL_SUPABASE_TABLES.length);
    const firstErrorEntry = tableResults.find(([, st]) => 'error' in st && Boolean(st.error));
    const firstError =
      firstErrorEntry && 'error' in firstErrorEntry[1] ? firstErrorEntry[1].error : undefined;

    return {
      configured: true,
      connected: connected || missingCoreTables.length === 0,
      url: cfg.url,
      source: cfg.source,
      tables,
      missingTables,
      missingCoreTables,
      rpcSettleReady,
      error: rlsBlocked
        ? 'RLS is active (browser anon key is blocked from direct table reads as expected). Ensure SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) is set on your server using the sb_secret_* / service_role key, then redeploy.'
        : !anyTableSucceeded && firstError
          ? firstError
          : undefined,
      checkedAt,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      url: cfg.url,
      source: cfg.source,
      tables: emptyTables,
      missingTables: [...ALL_SUPABASE_TABLES],
      missingCoreTables: [...REQUIRED_CORE_TABLES],
      rpcSettleReady: false,
      error: err instanceof Error ? err.message : 'Unable to reach Supabase.',
      checkedAt,
    };
  }
}
