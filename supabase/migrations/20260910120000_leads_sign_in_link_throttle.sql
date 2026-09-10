-- Per-lead throttle for POST /api/upload/sign-in-link.
--
-- WHY. That route now accepts a `leadId` as an alternative credential to the upload
-- token (finding 14: a refresh loses the in-memory token, so the done screen's
-- "Email me a sign-in link" button disappeared while the progress panel stayed).
-- The leadId is less exposed than the token it replaces - the token is designed to
-- travel in a WhatsApp URL and is forwardable, the leadId never leaves
-- sessionStorage - but widening who can drive the route widens who can burn the
-- GoTrue auth-email budget, which is a measured 30/hour PROJECT-WIDE and shared with
-- staff /login. Exhausting it locks staff out of the admin dashboard.
--
-- So: one send per lead per window, recorded here.
--
-- ⚠️ WRITTEN AFTER A SUCCESSFUL SEND, NEVER BEFORE IT. Claiming the window up front
-- would be the stronger anti-abuse posture, but it breaks a worse way: a send that
-- then fails (502) would consume the window, and the next press would hit the
-- throttle and return the SUCCESS-shaped response for mail that never left. The
-- route would be telling a subbie their link is on its way when nothing was sent.
-- Recording after success means the throttle can only ever fire when a link genuinely
-- did go out, so "we've sent you one" is always true. The cost is that two truly
-- concurrent presses can both send; the client disables its button while sending, and
-- GoTrue's project-wide cap remains the backstop for a determined burst.
--
-- ⚠️ NULL MEANS NEVER SENT, and is the overwhelmingly common state - every lead
-- predating this column, and every lead that never pressed the button. It must read
-- as "may send", not as "unknown, refuse".
--
-- Nullable and additive, so no backfill and no lock beyond the catalogue update.

alter table public.leads
  add column if not exists last_sign_in_link_sent_at timestamptz;

comment on column public.leads.last_sign_in_link_sent_at is
  'When a magic sign-in link was last emailed for this lead by /api/upload/sign-in-link. Written only after a send actually succeeded. NULL = never sent. Read as a per-lead throttle so the project-wide GoTrue auth-email cap (30/hour, shared with staff /login) cannot be burned through this route.';
