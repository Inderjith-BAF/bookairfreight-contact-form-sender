-- Track the last successful Gmail recovery scan separately from the incremental history cursor.
-- This keeps the 90-day recovery path available without rescanning the full mailbox every sync.
alter table public.outbound_email_accounts
  add column if not exists gmail_backfill_at timestamptz;
