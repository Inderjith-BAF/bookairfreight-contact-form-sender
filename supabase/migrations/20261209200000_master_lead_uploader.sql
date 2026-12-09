-- Preserve the actual uploader separately from the Fresh Outreach owner.
alter table public.master_leads
  add column if not exists uploaded_by uuid references public.outbound_profiles(id) on delete set null;

create index if not exists master_leads_uploaded_by_idx
  on public.master_leads(uploaded_by);

-- Backfill existing leads from their original lead_imported activity event.
with original_import as (
  select distinct on (e.lead_id)
    e.lead_id,
    e.actor_id
  from public.lead_activity_events e
  where e.event_type = 'lead_imported'
    and e.lead_id is not null
    and e.actor_id is not null
  order by e.lead_id, e.created_at asc, e.id asc
)
update public.master_leads l
   set uploaded_by = i.actor_id
  from original_import i
 where l.id = i.lead_id
   and l.uploaded_by is null;
