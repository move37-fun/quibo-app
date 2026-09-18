-- A statement-ready text is independent of every other transactional message.
-- Sharing a throttle with return links, sign-in links or authorise codes would let
-- one message silently suppress another, so this event has its own stamp.

alter table public.leads
  add column if not exists last_parse_ready_sent_at timestamptz;

comment on column public.leads.last_parse_ready_sent_at is
  'When the statement-ready SMS was last delivered for this lead. Written only after a successful send. NULL = never sent. Its throttle is independent of all other message kinds.';
