import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { PGlite } from "@electric-sql/pglite";

/**
 * Minimal emulation of the Supabase pieces the migrations depend on, so the
 * real SQL migrations and RLS policies can be tested in-process (PGlite =
 * Postgres compiled to WASM; no Docker, no network, no hosted project).
 */
const SUPABASE_STUB = `
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
grant anon, authenticated, service_role to current_user;

create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb not null default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

create schema storage;
create table storage.buckets (id text primary key, name text, public boolean,
  file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id), name text,
  created_at timestamptz not null default now());
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant all on storage.objects to anon, authenticated, service_role;

-- Supabase Vault's interface. Without encryption: that part is Supabase's.
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(),
  name text unique, description text, secret text not null);
create view vault.decrypted_secrets as select *, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null,
  new_description text default '', new_key_id uuid default null) returns uuid language sql as
  $$ insert into vault.secrets (secret, name, description)
     values (new_secret, new_name, new_description) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null,
  new_name text default null, new_description text default null, new_key_id uuid default null)
  returns void language sql as
  $$ update vault.secrets set secret = coalesce(new_secret, secret),
       name = coalesce(new_name, name) where id = secret_id $$;

-- Supabase's default privileges, so the migrations' explicit REVOKEs are tested.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

const SUPABASE_DIR = join(process.cwd(), "supabase");

export async function createTestDatabase(options: { seed?: boolean; before?: string } = {}) {
  const db = new PGlite();
  await db.exec(SUPABASE_STUB);

  const migrations = join(SUPABASE_DIR, "migrations");
  const files = readdirSync(migrations)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const { before } = options;
  for (const file of files.filter((f) => !before || f < before)) {
    await db.exec(readFileSync(join(migrations, file), "utf8"));
  }
  /** Applies the migrations that `before` left out, each in one transaction. */
  async function migrateRest() {
    for (const file of files.filter((f) => before && f >= before)) {
      await db.exec(`begin; ${readFileSync(join(migrations, file), "utf8")}; commit;`);
    }
  }
  if (options.seed) await db.exec(readFileSync(join(SUPABASE_DIR, "seed.sql"), "utf8"));

  /** Run `fn` as a database role with the given JWT subject (like a PostgREST request). */
  async function as<T>(
    role: "anon" | "authenticated" | "service_role",
    sub: string | null,
    fn: () => Promise<T>,
  ) {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${sub ?? ""}', false);`);
    await db.exec(`set role ${role};`);
    try {
      return await fn();
    } finally {
      await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
    }
  }

  async function rows<T = Record<string, unknown>>(sql: string) {
    return (await db.query<T>(sql)).rows;
  }

  /** Needs a public product with an approved link (the seed has some). */
  async function switchPublicPageOn() {
    await db.exec(`
      update public.settings set value = '"hello@dealkhoj.test"' where key = 'public_page.contact_email';
      update public.settings set value = 'true' where key = 'public_page.enabled';
    `);
  }

  return { db, as, rows, migrateRest, switchPublicPageOn };
}
