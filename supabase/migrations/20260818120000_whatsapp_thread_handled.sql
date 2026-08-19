-- Staff dismissal state for a WhatsApp thread: "this message needs no reply".
--
-- WHY THIS EXISTS. The sidebar badge counts threads whose NEWEST message is inbound
-- (lib/admin/action-queue.ts, buildUnansweredInbound). Replying clears a thread — but
-- Twilio refuses a free-form WhatsApp reply outside the 24h customer-service window and
-- no approved-template flow is built (PHASE2.md), so a thread that went unanswered for a
-- day can never be cleared by replying. On quibo-live (18 Aug 2026) all 3 counted threads
-- were in exactly that state, the oldest 41 days old. This is the way out: staff mark the
-- inbound message as needing no reply.
--
-- WHY ON THE MESSAGE, not a whatsapp_thread_dismissals table. The one correctness risk is
-- a dismissal swallowing the customer's NEXT message. Stamping the inbound row makes that
-- impossible by construction: a new inbound message arrives with handled_at null, so the
-- thread re-raises itself with no key to maintain. It also keeps newestMessages() a single
-- query — it runs in the admin LAYOUT, on every admin navigation.
--
-- THE BACKFILL MUST NOT CLOBBER THIS. scripts/backfill-whatsapp.mjs upserts chunks with
-- { onConflict: "twilio_sid" }, and Supabase updates only the columns present in the
-- payload — it never sends these two, so re-running it cannot un-handle a thread. A future
-- change that builds its chunks from a full-row read WOULD silently wipe staff state.
--
-- Idempotent (`if not exists`) like the rest of the schema: this may meet a database where
-- a prior run already added the columns, and `db push` must succeed either way.

alter table public.whatsapp_messages
  add column if not exists handled_at timestamptz;

-- ON DELETE SET NULL, matching leads.assigned_to and lead_notes.author_id: removing an
-- admin must never delete a customer's message, and must not rewrite the fact that
-- someone dismissed it — it just stops naming who.
alter table public.whatsapp_messages
  add column if not exists handled_by uuid references public.profiles (id) on delete set null;

comment on column public.whatsapp_messages.handled_at is
  'When staff marked this INBOUND message as needing no reply, clearing it from the '
  'awaiting-reply badge and the overview action queue. Null = still awaiting. Meaningless '
  'on an outbound row (nothing reads it there). Set/cleared only by '
  'POST /api/admin/whatsapp/handled; never written by the Twilio backfill or webhook.';

comment on column public.whatsapp_messages.handled_by is
  'The admin who marked this message as needing no reply. Nulled if that profile is '
  'deleted — the dismissal survives, the attribution does not.';

-- FK-covering index, per the convention in 20260703080909_add_fk_covering_indexes.sql.
create index if not exists whatsapp_messages_handled_by_idx
  on public.whatsapp_messages (handled_by);

-- ---------------------------------------------------------------------------
-- Audit vocabulary: 'thread_handled' joins the AuditAction union in lib/admin/audit.ts.
-- ---------------------------------------------------------------------------
-- COMMENT ONLY — admin_audit_log deliberately has NO CHECK on `action` (a vocabulary
-- drift would take fail-closed file access down), so the TS union plus this comment are
-- the source of truth.
--
-- `comment on` is last-writer-wins and CANNOT append. This file sorts last, so it is the
-- one that decides the deployed comment — the list below must therefore be the full
-- SUPERSET of every action, not just this one's addition. The 15 inherited here were last
-- restated by 20260811090100_audit_categorise_proposed_vocabulary.sql. Adding an action
-- later means a NEW migration restating the whole list again.

comment on column public.admin_audit_log.action is
  'What happened: file_opened | message_sent | admin_invited | admin_role_changed | profile_updated | lead_status_changed | lead_owner_changed | lead_note_added | table_exported | signed_in | signed_out | login_link_generated | upload_link_generated | statements_parsed | categorise_proposed | thread_handled. No CHECK constraint on purpose — see lib/admin/audit.ts.';
