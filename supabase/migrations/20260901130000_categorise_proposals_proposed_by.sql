-- Who proposed this category: the model, or a named human correcting it.
--
-- Admins can now override a categorise proposal. The mechanism needs no new table
-- and no new read path, because this one was already built for it: the table is
-- APPEND-ONLY, and summariseProposals already resolves LATEST ROW PER MERCHANT KEY
-- WINS. So an override is one more row with the same batch_id and merchant_key, and
-- every existing reader picks it up unchanged.
--
-- What was missing is provenance. `model` is NOT NULL and would have to hold
-- something, so a human edit would either lie about which model produced it or
-- smuggle an email into a column named `model`. Neither survives an HMRC enquiry
-- asking who decided a category.
--
-- ⚠️ AN OVERRIDE AMENDS THE PROPOSAL, NEVER THE CLAIM. The customer still confirms
-- it: `Confirmed` is unconstructible outside the live-questions step, which is what
-- stops any suggested category -- a model's or a staff member's -- reaching a tax
-- return unconfirmed. An admin correcting TRAVIS PERKINS from motor_and_fuel to
-- materials changes the QUESTION the subbie is asked, not the answer. Do not
-- "simplify" this by writing a claim directly; that is the software-not-agent line.
--
-- NULLABLE, and NULL is load-bearing: it means "the model proposed this", which is
-- every row written before today and every row the categorise route writes. A
-- non-null value means a human did, and names them. Do not backfill it to a
-- sentinel -- "written by the model" and "written by someone we can no longer
-- identify" must stay distinguishable.
--
-- Stores the actor's EMAIL rather than a profile id, matching admin_audit_log's
-- denormalised actor_email and for the same reason: profiles cascade from
-- auth.users, and history must not be nullable out from under us by a leaver.
--
-- Idempotent (`if not exists`) like the rest of the schema.
alter table public.categorise_proposals
  add column if not exists proposed_by text;

comment on column public.categorise_proposals.proposed_by is
  'Email of the admin who overrode this proposal. NULL means the MODEL proposed it '
  '-- the resting state, and not the same as an unknown human. Latest row per '
  '(batch_id, merchant_key) wins, so an override is an append, never an update: the '
  'table is append-only by trigger. The customer still confirms whatever is proposed.';

-- No index. Every read of this table is already "all rows for this batch_id" (served
-- by categorise_proposals_batch_id_idx) and then resolves latest-per-merchant in
-- code. Nothing filters on who proposed a row; a future "show me everything staff
-- overrode" report would scan a small table and can add its own index then.
