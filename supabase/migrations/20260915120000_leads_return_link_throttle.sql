-- Per-lead throttle for the return-link send introduced by Stage 2 ("one lead per
-- email"): a returning subbie who reaches the calculator again from the same email
-- is handed a link back into their existing journey rather than a second lead.
--
-- WHY. Nothing stops the same subbie landing on the capture step more than once (a
-- shared device, a re-clicked ad, an abandoned-then-resumed session), and each landing
-- can trigger a send of that return link. Left unthrottled, a subbie who repeatedly
-- revisits the calculator gets repeatedly texted, and a burst of resends is also how a
-- shared messaging budget gets exhausted for everyone else. So: one send per lead per
-- window, recorded here, mirroring the sign-in-link throttle this table already carries.
--
-- ⚠️ WRITTEN AFTER A SUCCESSFUL SEND, NEVER BEFORE. Claiming the window up front would
-- be the stronger anti-abuse posture, but it fails worse: a send that then errors would
-- burn the window anyway, so the next attempt would hit the throttle and report success
-- for a message that never went out. Stamping only on confirmed success means the
-- throttle can only ever fire when a link genuinely was sent, so "we've already sent you
-- one" is always true when the caller relies on it.
--
-- ⚠️ NULL MEANS NEVER SENT, and is the common state - every lead predating this column,
-- and every lead who has never triggered a return-link send. It must read as "may send",
-- not as "unknown, refuse" - refusing on a NULL (or on a read error) would strand a
-- returning subbie who has a genuine claim to the link.
--
-- Why a NEW column rather than reusing `last_sign_in_link_sent_at`: that column means
-- "when we last emailed a magic sign-in link" (POST /api/upload/sign-in-link) - a
-- different message, sent for a different reason, on a different channel. Sharing one
-- timestamp between the two would make both names lie, and would let either message
-- silently suppress the other: a subbie just sent a sign-in link would be refused their
-- return link, and a subbie just sent a return link would be refused a sign-in link they
-- separately asked for. The two windows are independent facts and need independent columns.
--
-- Nullable and additive, so no backfill and no lock beyond the catalogue update.

alter table public.leads
  add column if not exists last_return_link_sent_at timestamptz;

comment on column public.leads.last_return_link_sent_at is
  'When a return-to-journey link was last sent for this lead. Written only after a send actually succeeded. NULL = never sent. Read as a per-lead throttle so a returning subbie is not resent their link on every visit, independent of last_sign_in_link_sent_at, which tracks a different message.';
