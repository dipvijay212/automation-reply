-- =============================================================================
-- Remove DealKhoj DEVELOPMENT seed rows. MANUAL USE ONLY.
--
-- Deletes only rows created by supabase/seed.sql (DEV- codes, [DEV] names,
-- the dealkhoj_dev account). Review before running; it is not run by any
-- command or migration. Wrapped in a transaction: check the counts, then
-- COMMIT (or ROLLBACK).
-- =============================================================================

begin;

delete from public.automations where name like '[DEV]%';

delete from public.instagram_accounts
where username = 'dealkhoj_dev' and ig_user_id = '900000000000001';  -- cascades to its reels

delete from public.products where product_code like 'DEV-%';         -- cascades to links and clicks

-- Inspect, then run ONE of:
-- commit;
-- rollback;
