-- =============================================================================
-- DealKhoj DEVELOPMENT seed data — NOT FOR PRODUCTION
--
-- When it runs:
--   * Automatically only on a LOCAL `supabase db reset` (Docker stack).
--   * NEVER on `supabase db push` unless you pass --include-seed. Don't.
--   * Hosted dev project: paste into the SQL editor manually if you want it.
--
-- How to recognise seed rows (and remove them with seeds/remove_dev_seed.sql):
--   * product_code starts with 'DEV-', names start with '[DEV]'
--   * URLs use example.com (reserved, never a real store)
--   * Instagram account username 'dealkhoj_dev' with fake numeric IDs
--
-- Contains no secrets, tokens or customer data. Idempotent (safe to re-run).
-- =============================================================================

insert into public.products
  (product_code, name, slug, description, category, display_price, original_price,
   currency, price_last_verified_at, is_active, is_published, is_featured)
values
  ('DEV-0001', '[DEV] Wireless Earbuds', 'dev-wireless-earbuds',
   'Development sample product. Not a real deal.', 'electronics', 1299, 2999, 'INR', now(), true, true, true),
  ('DEV-0002', '[DEV] Steel Water Bottle', 'dev-steel-water-bottle',
   'Development sample product. Not a real deal.', 'home', 449, 799, 'INR', now(), true, true, false),
  ('DEV-0003', '[DEV] Running Shoes', 'dev-running-shoes',
   'Development sample product. Not a real deal.', 'fashion', 1899, null, 'INR', now(), true, true, false),
  ('DEV-0004', '[DEV] Draft Product (inactive)', 'dev-draft-product',
   'Inactive sample: must never appear publicly.', 'electronics', 999, 1499, 'INR', now(), false, false, false)
on conflict (product_code) do nothing;

-- Channels need a confirmation; {"confirmed": true} is stamped by a trigger.
insert into public.affiliate_links
  (product_id, retailer, original_url, affiliate_url, affiliate_network, commission_rate,
   allowed_channels, channel_approvals, is_active)
select p.id, v.retailer, v.original_url, v.affiliate_url, v.network, v.rate, v.channels,
       (select coalesce(jsonb_object_agg(c, '{"confirmed": true}'::jsonb), '{}') from unnest(v.channels) as c),
       v.active
from (values
  ('DEV-0001', 'amazon', 'https://example.com/amazon/earbuds', 'https://example.com/go/amazon-earbuds?tag=dev',
   'amazon_associates', 4.00, array['instagram_dm', 'public_page'], true),
  ('DEV-0001', 'flipkart', 'https://example.com/flipkart/earbuds', 'https://example.com/go/flipkart-earbuds?aff=dev',
   'earnkaro', null, array['public_page'], true),
  ('DEV-0002', 'amazon', 'https://example.com/amazon/bottle', 'https://example.com/go/amazon-bottle?tag=dev',
   'amazon_associates', 3.50, array['public_page'], true),
  ('DEV-0003', 'flipkart', 'https://example.com/flipkart/shoes', 'https://example.com/go/flipkart-shoes?aff=dev',
   'flipkart_affiliate', null, array[]::text[], false)
) as v(code, retailer, original_url, affiliate_url, network, rate, channels, active)
join public.products p on p.product_code = v.code
on conflict (product_id, affiliate_url) do nothing;

insert into public.instagram_accounts (ig_user_id, username, display_name, account_type, is_active)
values ('900000000000001', 'dealkhoj_dev', '[DEV] DealKhoj', 'MEDIA_CREATOR', false)
on conflict (ig_user_id) do nothing;

insert into public.instagram_reels
  (instagram_account_id, ig_media_id, caption, permalink, published_at, media_type,
   media_product_type, last_synced_at)
select a.id, '900000000000101', '[DEV] Earbuds deal reel. Comment EARBUDS for the link!',
       'https://www.instagram.com/reel/DEV0000001/', now() - interval '2 days', 'VIDEO', 'REELS', now()
from public.instagram_accounts a
where a.ig_user_id = '900000000000001'
on conflict (ig_media_id) do nothing;

insert into public.automations
  (name, reel_id, product_id, affiliate_link_id, trigger_type, trigger_keywords, match_mode,
   public_reply_template, private_reply_template, is_enabled)
select '[DEV] Earbuds keyword reply', r.id, p.id, l.id, 'comment',
       array['Earbuds', 'link', 'LINK'], 'contains_word',
       'Check your DMs for the link!',
       'Here is the deal you asked for: {{affiliate_url}}',
       false
from public.instagram_reels r
join public.products p on p.product_code = 'DEV-0001'
join public.affiliate_links l on l.product_id = p.id and l.retailer = 'amazon'
where r.ig_media_id = '900000000000101'
  and not exists (select 1 from public.automations a where a.name = '[DEV] Earbuds keyword reply');
