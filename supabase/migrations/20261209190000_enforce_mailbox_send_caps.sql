-- Enforce per-mailbox daily/hourly limits inside the serialized dispatcher claim.
-- Queue-time checks alone can overbook a mailbox when multiple campaigns are
-- queued concurrently. The dispatcher lock makes this check atomic per account.
create or replace function public.claim_mail_merge_account_recipient(p_account_id uuid)
returns table(id uuid, campaign_id uuid, lead_id uuid, sender_account_id uuid, batch_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next_send_at timestamptz;
  v_daily_limit integer;
  v_hourly_limit integer;
  v_sent_today bigint;
  v_sent_hour bigint;
  v_candidate uuid;
  v_batch uuid;
  v_interval_seconds integer;
begin
  if p_account_id is null then return; end if;

  -- Recover stale claims before counting in-flight reservations. Mark Failed,
  -- never auto-requeue: the provider may have accepted delivery already.
  update public.mail_merge_campaign_recipients
     set status = 'Failed',
         failed_at = coalesce(failed_at, now()),
         error_message = coalesce(
           nullif(error_message, ''),
           'Stale Sending claim expired after 10 minutes. Verify provider delivery before retrying.'
         ),
         updated_at = now()
   where status = 'Sending'
     and updated_at < now() - interval '10 minutes';

  select a.daily_send_limit, a.hourly_send_limit
    into v_daily_limit, v_hourly_limit
    from public.outbound_email_accounts a
   where a.id = p_account_id;
  if not found then return; end if;

  insert into public.mail_merge_account_dispatchers(account_id, next_send_at, updated_at)
  values (p_account_id, now(), now())
  on conflict (account_id) do nothing;

  -- This row lock serializes claims for this mailbox. Other mailboxes remain
  -- independent and can dispatch concurrently.
  select d.next_send_at
    into v_next_send_at
    from public.mail_merge_account_dispatchers d
   where d.account_id = p_account_id
   for update;
  if v_next_send_at > now() then return; end if;

  -- Count both completed sends and in-flight reservations so concurrent
  -- campaigns cannot collectively exceed the same account's limits.
  select count(*)
    into v_sent_today
    from public.mail_merge_campaign_recipients r
   where r.sender_account_id = p_account_id
     and (r.sent_at >= date_trunc('day', now()) or r.status = 'Sending');

  select count(*)
    into v_sent_hour
    from public.mail_merge_campaign_recipients r
   where r.sender_account_id = p_account_id
     and (r.sent_at >= now() - interval '1 hour' or r.status = 'Sending');

  if v_sent_today >= coalesce(v_daily_limit, 100)
     or v_sent_hour >= coalesce(v_hourly_limit, 20) then
    return;
  end if;

  -- Each mailbox dispatches independently; the per-account lock and pacing
  -- timer do not serialize other mailboxes owned by the same employee.

  select r.id, coalesce(r.batch_id, r.id)
    into v_candidate, v_batch
    from public.mail_merge_campaign_recipients r
   where r.sender_account_id = p_account_id
     and r.status = 'Queued'
     and coalesce(r.send_not_before, now()) <= now()
   order by r.created_at, r.id
   limit 1
   for update skip locked;

  if v_candidate is null then return; end if;

  -- Preserve the configured independent 1–5 minute pacing interval.
  v_interval_seconds := (array[60, 120, 180, 240, 300])[1 + floor(random() * 5)::integer];

  update public.mail_merge_campaign_recipients
     set status = 'Sending', updated_at = now()
   where public.mail_merge_campaign_recipients.id = v_candidate;

  update public.mail_merge_account_dispatchers
     set next_send_at = now() + make_interval(secs => v_interval_seconds),
         last_interval_seconds = v_interval_seconds,
         updated_at = now()
   where account_id = p_account_id;

  return query
    select r.id, r.campaign_id, r.lead_id, r.sender_account_id, r.batch_id
      from public.mail_merge_campaign_recipients r
     where r.id = v_candidate;
end;
$$;

revoke execute on function public.claim_mail_merge_account_recipient(uuid) from public, anon, authenticated;
grant execute on function public.claim_mail_merge_account_recipient(uuid) to service_role;
