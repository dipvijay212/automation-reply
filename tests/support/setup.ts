// Fake configuration for tests. No real Supabase project is contacted:
// every Supabase call in unit/integration tests is mocked.
process.env.NEXT_PUBLIC_SITE_URL = "https://dealkhoj.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://project-ref.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test_value_for_hmac";
process.env.ADMIN_EMAIL = "admin@dealkhoj.test";
