-- Admin action audit log: who did what, to whom, and when.
--
-- The dashboard grew a write surface (lead status/owner, notes, WhatsApp/SMS sends,
-- invites, role changes) plus signed-URL access to customers' CIS and bank-statement
-- files — and none of it was attributed. The only trail anywhere was
-- profiles.invited_by and the lead_notes.kind='status_change' entry.
--
-- The load-bearing case is compliance-shaped rather than operational: minting a
-- signed URL is a staff member opening a subbie's bank statement or CIS document, and
-- for a product holding UTR/NI "who opened this, when" is a GDPR obligation. Two more
-- are operational: an outbound message landed in whatsapp_messages with no author, and
-- owner reassignment left no trace at all (only status changes wrote a timeline entry).
--
-- Written server-side via the service-role key from lib/admin/audit.ts (logAdminAction).
-- RLS is enabled with NO policies and the PostgREST grants are revoked, so anon and
-- authenticated clients cannot reach it at all — same stance as leads, lead_notes and
-- payments. Idempotent throughout so `db push` succeeds on a fresh or already-migrated
-- database.
--
-- ---------------------------------------------------------------------------
-- TWO DELIBERATE DEVIATIONS from the lead_notes template. Both are load-bearing.
-- ---------------------------------------------------------------------------
--
-- 1. NO FOREIGN KEYS on actor_id / lead_id, where lead_notes.author_id has one.
--
--    An FK would both DESTROY and REJECT audit rows:
--
--    - Destroy: profiles.id cascades from auth.users, so `on delete set null` would
--      silently null actor_id across the ENTIRE history the moment an admin's auth
--      user is deleted. That is a one-command data-destruction path on the one table
--      whose whole purpose is durability. actor_email is denormalised here precisely
--      so identity survives the profile; an FK would undo that.
--    - Reject: getCurrentProfile() (lib/admin/session.ts) falls back to a synthetic
--      { id, role: 'user' } profile when the profiles row is missing or racing the
--      handle_new_user trigger. That id references no row, so the insert would fail
--      23503 on exactly the sign-in event most worth recording.
--
--    Precedent: events.session_id — plain, indexed, documented, no FK. subject_id
--    already has to be TEXT (it holds "bucket/path" strings and Twilio SIDs), so this
--    table has an unavoidable non-referential subject either way.
--
-- 2. NO CHECK CONSTRAINT on action / subject_type, where leads.status has one.
--
--    logAdminAction() returns false on ANY insert error, and POST /api/admin/file-url
--    is fail-closed — it converts false into a 503 and withholds the signed URL. So a
--    CHECK here means a vocabulary drift (the TS union updated, the migration not yet
--    propagated to that environment) takes ADMIN FILE ACCESS DOWN. The leads.status
--    justification does not transfer: a typo'd pipeline status corrupts the funnel,
--    whereas a typo'd action only makes a filter miss a row.
--
--    So: bare text, documented by the column comments below, mirrored by the
--    AuditAction / AuditSubjectType unions in lib/admin/audit.ts. Same shape as
--    events.type. `outcome` DOES keep its CHECK — a genuinely closed three-value set,
--    matching whatsapp_messages.direction.

create table if not exists public.admin_audit_log (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  -- No FK — see deviation 1 in the header.
  actor_id     uuid,
  actor_email  text,
  action       text not null,
  subject_type text,
  subject_id   text,
  -- No FK — see deviation 1. Denormalised so the lead-detail page can read the trail
  -- for one lead with a single indexed query instead of parsing subject_id.
  lead_id      uuid,
  outcome      text not null default 'success'
    check (outcome in ('success', 'denied', 'failed')),
  metadata     jsonb
);

alter table public.admin_audit_log enable row level security;

-- Harden like 20260703080845_revoke_cis_pii_public_grants.sql: there is no anon
-- Supabase client in the codebase, so those grants are pure surplus attack surface.
revoke all on public.admin_audit_log from anon, authenticated;

-- Read paths: the /admin/audit table (newest first), one lead's trail on the lead
-- detail (newest first), and "everything this admin did". No index on `action` — ~9
-- distinct values over a growing table, so a plain btree would not be chosen.
create index if not exists admin_audit_log_created_at_idx
  on public.admin_audit_log (created_at desc);
create index if not exists admin_audit_log_lead_id_created_at_idx
  on public.admin_audit_log (lead_id, created_at desc);
create index if not exists admin_audit_log_actor_id_idx
  on public.admin_audit_log (actor_id);

-- ---------------------------------------------------------------------------
-- Append-only, enforced
-- ---------------------------------------------------------------------------
-- For lead_notes, "append-only" is a convention: there is simply no edit or delete
-- endpoint. That is not good enough here. The service role bypasses RLS, so the same
-- client that writes the trail can rewrite it — and a trail that its own subject can
-- quietly edit is not evidence of anything. This trigger makes the claim real: rows
-- can only ever be inserted, and getting around it requires DDL privileges.
create or replace function public.tg_admin_audit_log_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception
    'admin_audit_log is append-only: % is not permitted', tg_op
    using hint = 'Insert a compensating row instead of altering history.';
end;
$$;

drop trigger if exists admin_audit_log_append_only on public.admin_audit_log;
create trigger admin_audit_log_append_only
  before update or delete on public.admin_audit_log
  for each statement execute function public.tg_admin_audit_log_append_only();

-- Runs only as a trigger — nobody should call it over the REST API.
revoke all on function public.tg_admin_audit_log_append_only()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Documentation. With the action/subject_type CHECKs deliberately absent (see the
-- header), these comments are the ONLY in-database record of each vocabulary — they
-- are load-bearing, not decoration.
-- ---------------------------------------------------------------------------

comment on table public.admin_audit_log is
  'Append-only trail of staff actions in the admin dashboard: file opens, message '
  'sends, invites, role changes, lead status/owner changes, notes, and sign in/out. '
  'Server-only: written via the service role from lib/admin/audit.ts; RLS on with no '
  'policies blocks client access; an append-only trigger rejects UPDATE and DELETE. '
  'Holds no customer PII beyond a lead id reference and, for an unpersisted message '
  'send, the recipient number — bodies and note text are never copied here.';

comment on column public.admin_audit_log.created_at is
  'When the action happened (server clock). Primary sort for every read.';
comment on column public.admin_audit_log.actor_id is
  'profiles.id of the staff member who acted. Deliberately NOT a foreign key so the '
  'row can never be nulled by an account deletion or rejected by a missing profile — '
  'see the migration header. Null only when the actor could not be resolved.';
comment on column public.admin_audit_log.actor_email is
  'The actor''s email, denormalised at write time so the trail stays attributable '
  'after the profile (and its auth.users row) is deleted. The audit view reads this '
  'rather than joining profiles.';
comment on column public.admin_audit_log.action is
  'What was done. Vocabulary (mirrored by the AuditAction union in lib/admin/audit.ts, '
  'intentionally NOT CHECK-constrained — see the migration header): file_opened, '
  'message_sent, admin_invited, admin_role_changed, lead_status_changed, '
  'lead_owner_changed, lead_note_added, signed_in, signed_out.';
comment on column public.admin_audit_log.subject_type is
  'What kind of thing was acted on: lead | file | message | profile | session. '
  'Mirrored by AuditSubjectType in lib/admin/audit.ts; not CHECK-constrained.';
comment on column public.admin_audit_log.subject_id is
  'Identifies the subject within its type. TEXT because it is not always a uuid: a '
  'lead/message id, a "bucket/path" for a file open, a Twilio SID when the message '
  'row could not be persisted, or an email address for an invite. When subject_type '
  'is ''lead'' this equals lead_id::text.';
comment on column public.admin_audit_log.lead_id is
  'The lead this action concerned, when there is one — denormalised from the subject '
  'so the lead-detail page reads the trail with one indexed query. For a file open it '
  'is derived from the storage path, whose first segment is the lead id in both admin '
  'buckets. Not a foreign key — see the migration header.';
comment on column public.admin_audit_log.outcome is
  'success = the action happened; denied = refused by a guard (24h WhatsApp window, '
  'self-demotion, last-admin lockout); failed = attempted but errored (e.g. Twilio '
  'rejected the send, or the storage object was missing). CHECK-constrained: unlike '
  'action, this set is genuinely closed.';
comment on column public.admin_audit_log.metadata is
  'Small action-specific detail: {channel, length} for a send, {reason} for a refusal, '
  '{status} for an invite, {role} for a sign-in, before/after values for a change. '
  'PII rule: NEVER the message body or note text — those already live in '
  'whatsapp_messages / lead_notes and copying them here would double the PII surface.';

-- NB for anyone building a session report on this table: sign-ins and sign-outs will
-- never balance. A session that simply expires produces no signed_out row — only an
-- explicit POST /auth/signout does.
