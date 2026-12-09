alter table public.mail_merge_campaigns
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz;

-- Cover mailbox-specific campaign filtering and the recent-send capacity checks.
create index if not exists mmcr_sender_campaign_idx
  on public.mail_merge_campaign_recipients(sender_account_id, campaign_id);
create index if not exists mmcr_sender_sent_at_idx
  on public.mail_merge_campaign_recipients(sender_account_id, sent_at)
  where sent_at is not null;

-- Move Campaign Intelligence aggregation into Postgres so the API does not
-- download every historical campaign recipient and lead just to render one page.
create or replace function public.get_campaign_intelligence_metrics(
  p_created_by uuid default null,
  p_country text default null,
  p_group text default null,
  p_account_id text default null
)
returns table (
  campaign_id uuid,
  recipients bigint,
  sent bigint,
  ready bigint,
  queued bigint,
  sending bigint,
  failed bigint,
  skipped bigint,
  suppressed bigint,
  bounced bigint,
  replies bigint,
  auto_responses bigint,
  opens bigint,
  positive bigint,
  neutral bigint,
  negative bigint,
  unsubscribes bigint,
  eligible bigint,
  pending bigint,
  retryable bigint,
  accounted bigint,
  unaccounted bigint,
  stage_ready bigint,
  stage_queued bigint,
  stage_ineligible bigint,
  has_disconnected boolean,
  has_capacity boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with scoped_campaigns as (
    select c.id, c.campaign_group
    from public.mail_merge_campaigns c
    where (p_created_by is null or c.created_by = p_created_by)
      and (coalesce(p_country, '') = '' or c.country = p_country)
      and (coalesce(p_group, '') = '' or c.campaign_group = p_group)
      and (
        coalesce(p_account_id, '') = ''
        or exists (
          select 1
          from public.mail_merge_campaign_recipients filter_recipient
          where filter_recipient.campaign_id = c.id
            and filter_recipient.sender_account_id::text = p_account_id
        )
      )
  ),
  recipient_rows as (
    select
      c.id as campaign_id,
      c.campaign_group,
      r.id as recipient_id,
      r.lead_id,
      r.sender_account_id,
      r.status,
      r.sent_at,
      r.open_count,
      r.response_classification,
      l.current_status,
      l.last_contacted_at,
      l.suppression_reason,
      a.id as account_id,
      a.health_status,
      a.connection_status,
      a.daily_send_limit,
      a.hourly_send_limit,
      (
        l.id is not null
        and coalesce(l.suppression_reason, '') = ''
        and l.current_status not in ('Bounced','Unsubscribed','Suppressed','Positive','Neutral','Negative','Needs Review')
        and (
          c.campaign_group = 'Custom'
          or (c.campaign_group = 'Fresh Outreach' and l.last_contacted_at is null)
          or (c.campaign_group = 'Follow-up 1' and l.current_status = 'Fresh Outreach' and l.last_contacted_at is not null)
          or (c.campaign_group = 'Follow-up 2' and l.current_status = 'Follow-up 1' and l.last_contacted_at is not null)
          or (c.campaign_group = 'Follow-up 3' and l.current_status = 'Follow-up 2' and l.last_contacted_at is not null)
        )
      ) as stage_eligible
    from scoped_campaigns c
    left join public.mail_merge_campaign_recipients r on r.campaign_id = c.id
    left join public.master_leads l on l.id = r.lead_id
    left join public.outbound_email_accounts a on a.id = r.sender_account_id
  ),
  dispatch_accounts as (
    select distinct campaign_id, account_id
    from recipient_rows
    where status in ('Ready','Queued') and stage_eligible
  ),
  account_capacity as (
    select
      da.campaign_id,
      bool_or(
        a.id is not null
        and a.active
        and a.health_status not in ('Paused','Restricted')
        and a.connection_status = 'Connected'
        and a.refresh_token_encrypted is not null
        and (
          select count(*)
          from public.mail_merge_campaign_recipients sent_today
          where sent_today.sender_account_id = a.id
            and (sent_today.sent_at >= date_trunc('day', now()) or sent_today.status = 'Sending')
        ) < coalesce(a.daily_send_limit, 100)
        and (
          select count(*)
          from public.mail_merge_campaign_recipients sent_hour
          where sent_hour.sender_account_id = a.id
            and (sent_hour.sent_at >= now() - interval '1 hour' or sent_hour.status = 'Sending')
        ) < coalesce(a.hourly_send_limit, 20)
      ) as has_capacity,
      bool_or(
        a.id is null
        or not a.active
        or a.health_status in ('Paused','Restricted')
        or a.connection_status is distinct from 'Connected'
        or a.refresh_token_encrypted is null
      ) as has_disconnected
    from dispatch_accounts da
    left join public.outbound_email_accounts a on a.id = da.account_id
    group by da.campaign_id
  ),
  rollup as (
    select
      campaign_id,
      count(recipient_id) as recipients,
      count(recipient_id) filter (where sent_at is not null or status in ('Sent','Replied','Auto Response','Bounced')) as sent,
      count(recipient_id) filter (where status = 'Ready') as ready,
      count(recipient_id) filter (where status = 'Queued') as queued,
      count(recipient_id) filter (where status = 'Sending') as sending,
      count(recipient_id) filter (where status = 'Failed') as failed,
      count(recipient_id) filter (where status = 'Skipped') as skipped,
      count(recipient_id) filter (where status = 'Suppressed') as suppressed,
      count(recipient_id) filter (where status = 'Bounced') as bounced,
      count(recipient_id) filter (where status = 'Replied') as replies,
      count(recipient_id) filter (where status = 'Auto Response') as auto_responses,
      coalesce(sum(open_count), 0)::bigint as opens,
      count(recipient_id) filter (where status = 'Replied' and response_classification = 'Positive') as positive,
      count(recipient_id) filter (where status = 'Replied' and response_classification = 'Neutral') as neutral,
      count(recipient_id) filter (where status = 'Replied' and response_classification = 'Negative') as negative,
      count(recipient_id) filter (where current_status = 'Unsubscribed') as unsubscribes,
      count(recipient_id) filter (where status in ('Ready','Queued') and stage_eligible) as stage_dispatchable,
      count(recipient_id) filter (where status = 'Ready' and stage_eligible) as stage_ready,
      count(recipient_id) filter (where status = 'Queued' and stage_eligible) as stage_queued,
      count(recipient_id) filter (where status in ('Ready','Queued') and not stage_eligible) as stage_ineligible
    from recipient_rows
    group by campaign_id
  )
  select
    c.id as campaign_id,
    coalesce(r.recipients, 0)::bigint as recipients,
    coalesce(r.sent, 0)::bigint as sent,
    coalesce(r.ready, 0)::bigint as ready,
    coalesce(r.queued, 0)::bigint as queued,
    coalesce(r.sending, 0)::bigint as sending,
    coalesce(r.failed, 0)::bigint as failed,
    coalesce(r.skipped, 0)::bigint as skipped,
    coalesce(r.suppressed, 0)::bigint as suppressed,
    coalesce(r.bounced, 0)::bigint as bounced,
    coalesce(r.replies, 0)::bigint as replies,
    coalesce(r.auto_responses, 0)::bigint as auto_responses,
    coalesce(r.opens, 0)::bigint as opens,
    coalesce(r.positive, 0)::bigint as positive,
    coalesce(r.neutral, 0)::bigint as neutral,
    coalesce(r.negative, 0)::bigint as negative,
    coalesce(r.unsubscribes, 0)::bigint as unsubscribes,
    greatest(0, coalesce(r.recipients, 0) - coalesce(r.suppressed, 0) - coalesce(r.skipped, 0))::bigint as eligible,
    (coalesce(r.ready, 0) + coalesce(r.queued, 0) + coalesce(r.sending, 0))::bigint as pending,
    (coalesce(r.ready, 0) + coalesce(r.queued, 0))::bigint as retryable,
    least(
      coalesce(r.recipients, 0),
      coalesce(r.sent, 0) + coalesce(r.failed, 0) + coalesce(r.skipped, 0)
        + coalesce(r.suppressed, 0) + coalesce(r.ready, 0) + coalesce(r.queued, 0) + coalesce(r.sending, 0)
    )::bigint as accounted,
    greatest(
      0,
      coalesce(r.recipients, 0) - least(
        coalesce(r.recipients, 0),
        coalesce(r.sent, 0) + coalesce(r.failed, 0) + coalesce(r.skipped, 0)
          + coalesce(r.suppressed, 0) + coalesce(r.ready, 0) + coalesce(r.queued, 0) + coalesce(r.sending, 0)
      )
    )::bigint as unaccounted,
    coalesce(r.stage_ready, 0)::bigint as stage_ready,
    coalesce(r.stage_queued, 0)::bigint as stage_queued,
    coalesce(r.stage_ineligible, 0)::bigint as stage_ineligible,
    coalesce(ac.has_disconnected, false) as has_disconnected,
    coalesce(ac.has_capacity, false) as has_capacity
  from scoped_campaigns c
  left join rollup r on r.campaign_id = c.id
  left join account_capacity ac on ac.campaign_id = c.id;
$$;

revoke all on function public.get_campaign_intelligence_metrics(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.get_campaign_intelligence_metrics(uuid, text, text, text) to service_role;
