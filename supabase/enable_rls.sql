-- Zentra Market — Emergency Security Fix: Enable RLS & Lock Down Public Access
-- Project: option-trading (syzsbptsqwsjvbkmqmkm)
-- Fixes Supabase alert: "Table publicly accessible" (rls_disabled_in_public)
--
-- IMPORTANT BEFORE RUNNING:
-- Make sure your server deployment (Vercel / hosting) has SUPABASE_SERVICE_ROLE_KEY set
-- in its server-side environment variables so backend API routes continue to work
-- with full service_role access while public anon access is blocked.
--
-- Paste this script into Supabase Dashboard -> SQL Editor -> click RUN.

-- 1. Enable Row-Level Security (RLS) on all 14 core tables (default-deny for anon/authenticated)
ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.trades ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.opened_trades ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.wallet_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.daily_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.leaderboard_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.wallet_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.bonus_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.affiliates ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.affiliate_payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.affiliate_attributions ENABLE ROW LEVEL SECURITY;

-- Also enable RLS on any other table present in the public schema
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;
END $$;

-- 2. Revoke direct public table, sequence, and function access (including SECURITY DEFINER RPCs)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- 3. Grant backend access strictly to service_role (never expose service_role key to the browser)
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

DO $$
BEGIN
  IF to_regprocedure('public.open_live_trade_atomic(text, numeric, text, text, text, numeric, text, jsonb)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.open_live_trade_atomic(text, numeric, text, text, text, numeric, text, jsonb) TO service_role;
  END IF;
  IF to_regprocedure('public.settle_trade_atomic(text, text, text, text, text, text, text, text, numeric, numeric, numeric, numeric, bigint, bigint, bigint, numeric, boolean)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.settle_trade_atomic(text, text, text, text, text, text, text, text, numeric, numeric, numeric, numeric, bigint, bigint, bigint, numeric, boolean) TO service_role;
  END IF;
  IF to_regprocedure('public.apply_wallet_delta_atomic(text, numeric, text, text, text, text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.apply_wallet_delta_atomic(text, numeric, text, text, text, text) TO service_role;
  END IF;
  IF to_regprocedure('public.sync_user_session_state_atomic(text, text, text, text, text, numeric, jsonb, jsonb, bigint, bigint)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.sync_user_session_state_atomic(text, text, text, text, text, numeric, jsonb, jsonb, bigint, bigint) TO service_role;
  END IF;
  IF to_regprocedure('public.reconcile_user_balance_audit(text, text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.reconcile_user_balance_audit(text, text) TO service_role;
  END IF;
  IF to_regprocedure('public.cleanup_stale_pending_trades(text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.cleanup_stale_pending_trades(text) TO service_role;
  END IF;
  IF to_regprocedure('public.prevent_immutable_row_mutation()') IS NOT NULL THEN
    ALTER FUNCTION public.prevent_immutable_row_mutation() SET search_path = public;
  END IF;
END $$;

-- 4. Lock down default privileges so future tables/functions stay private by default
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
