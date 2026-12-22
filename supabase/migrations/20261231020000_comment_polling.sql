-- Comment polling: without Advanced Access, Meta sends no comment webhooks, so
-- the poll-instagram-comments Edge Function reads recent comments itself every
-- 2 minutes and stores them through accept_webhook_events(), with the same
-- dedupe key as a webhook delivery.

-- Which posts to read: every post with an enabled automation, plus the newest
-- (5, or 10 when an enabled automation applies to any post). At most 15 calls.
create function public.list_comment_poll_media(p_account_id uuid)
returns table (ig_media_id text)
language sql
stable
set search_path = ''
as $$
  with posts as (
    select r.id, r.ig_media_id, r.published_at
    from public.instagram_reels r
    where r.instagram_account_id = p_account_id
      and r.missing_since is null
      and r.is_comment_enabled is distinct from false
  ),
  with_automation as (
    select p.ig_media_id, 0 as grp, p.published_at
    from posts p
    where exists (
      select 1 from public.automations a
      where a.reel_id = p.id and a.is_enabled and a.archived_at is null
        and a.trigger_type = 'comment'
    )
  ),
  newest as (
    select p.ig_media_id, 1 as grp, p.published_at
    from posts p
    order by p.published_at desc nulls last
    limit case
      when exists (
        select 1 from public.automations a
        where a.reel_id is null and a.is_enabled and a.archived_at is null
          and a.trigger_type = 'comment'
      ) then 10
      else 5
    end
  )
  select c.ig_media_id
  from (
    select distinct on (u.ig_media_id) u.ig_media_id, u.grp, u.published_at
    from (select * from with_automation union all select * from newest) u
    order by u.ig_media_id, u.grp
  ) c
  order by c.grp, c.published_at desc nulls last
  limit 15;
$$;

revoke all on function public.list_comment_poll_media(uuid) from public, anon, authenticated;
grant execute on function public.list_comment_poll_media(uuid) to service_role;

-- Every 2 minutes: calls the poller while a usable account is connected.
create function private.run_comment_poll()
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.instagram_accounts a
    where a.is_active
      and (a.token_expires_at is null or a.token_expires_at > now())
      and a.health <> 'token_invalid'
  ) then
    return false;
  end if;
  perform private.call_edge_function('poll-instagram-comments');
  return true;
end;
$$;

revoke all on function private.run_comment_poll() from public, anon, authenticated, service_role;

-- The same as before, plus the poll job.
create or replace function private.schedule_jobs(p_project_url text, p_cron_secret text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_item record;
  v_id uuid;
begin
  if p_project_url is null or p_project_url !~ '^https://[a-z0-9.-]+$' then
    raise exception 'the project URL must look like https://<project-ref>.supabase.co';
  end if;
  if coalesce(char_length(p_cron_secret), 0) < 32 then
    raise exception 'the cron secret must have at least 32 characters: openssl rand -hex 32';
  end if;
  if to_regnamespace('cron') is null or to_regnamespace('net') is null then
    raise exception 'enable the Cron and pg_net integrations in the Supabase dashboard first';
  end if;

  for v_item in
    select * from (values ('project_url', p_project_url), ('cron_secret', p_cron_secret)) as v(name, secret)
  loop
    select id into v_id from vault.secrets where name = v_item.name;
    if v_id is null then
      perform vault.create_secret(v_item.secret, v_item.name);
    else
      perform vault.update_secret(v_id, v_item.secret);
    end if;
  end loop;

  -- The same name replaces the earlier job, also the ones from older instructions.
  perform cron.schedule('send-private-reply', '* * * * *', 'select private.run_message_worker()');
  perform cron.schedule('poll-instagram-comments', '*/2 * * * *', 'select private.run_comment_poll()');
  perform cron.schedule('refresh-instagram-token', '30 21 * * *', 'select private.run_token_refresh()');
  perform cron.schedule('purge-webhook-events', '15 21 * * *', 'select private.run_cleanup()');
end;
$$;
