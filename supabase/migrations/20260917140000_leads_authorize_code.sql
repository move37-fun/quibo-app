-- A one-time code presented at the authorise tap on the tokenised journey.
--
-- WHY. `POST /api/dashboard/authorize` is simultaneously the consent-to-file
-- moment and the billing moment: it calls `chargeFilingFee`. On the token
-- branch nobody has signed in, so possession of an SMS link is today
-- sufficient to charge a card and commit a tax return, by a party whose
-- identity was never proved. `return_authorizations.profile_id` being NULL on
-- that row records exactly this: "authorised by the holder of the link". A
-- link can be forwarded, logged, or read off a lock screen. A code texted to
-- the mobile already on the lead proves possession of the PHONE, which is the
-- thing a forwarded link does not carry.
--
-- ⚠️ THE HASH IS SALTED WITH THE LEAD ID, never a bare digest of the code. A
-- 6-digit code has only a million values, so an unsalted SHA-256 column would
-- be a rainbow table lookup the moment the table leaked, and identical codes
-- issued to two leads would be visibly identical rows. `hashAuthorizeCode`
-- (lib/upload/authorize-code.ts) is the ONE writer and hashes
-- `${leadId}:${code}`.
--
-- ⚠️ `authorize_code_attempts` IS THE BRUTE-FORCE DEFENCE, not the hash. Five
-- wrong guesses burn the code by nulling the hash. The counter is incremented
-- with an optimistic-concurrency update (see the store) so parallel requests
-- cannot both read 4 and both proceed.
--
-- ⚠️ `last_authorize_code_sent_at` IS ITS OWN COLUMN, deliberately not
-- `last_return_link_sent_at` or `last_sign_in_link_sent_at`. Sharing one would
-- let either message silently suppress the other, which is the documented
-- reason those two are already separate. Unlike those two its window is SIXTY
-- SECONDS, not ten minutes: a link is idempotent and resending it changes
-- nothing, but a code that does not arrive is useless, and a ten-minute
-- lockout would strand a paying customer at the single irreversible moment in
-- the product.
--
-- NULL on every column means "no code outstanding" and must read as "may mint
-- one", never as "unknown, refuse".
--
-- Nullable and additive, so no backfill and no lock beyond the catalogue update.

alter table public.leads
  add column if not exists authorize_code_hash text,
  add column if not exists authorize_code_expires_at timestamptz,
  add column if not exists authorize_code_attempts integer,
  add column if not exists last_authorize_code_sent_at timestamptz;

comment on column public.leads.authorize_code_hash is
  'Salted SHA-256 of the outstanding authorise code, as hex of `${leadId}:${code}`. NULL means no code is outstanding, either because none was minted or because one was burned by five wrong attempts. The plaintext code is never stored.';
comment on column public.leads.authorize_code_expires_at is
  'When the outstanding authorise code stops being accepted. Compared in JS against Date.now(), matching cis_documents.token_expires_at. NULL means no code is outstanding.';
comment on column public.leads.authorize_code_attempts is
  'Wrong guesses against the outstanding code. Incremented with an optimistic-concurrency update so parallel requests cannot race past the limit. Reset to 0 when a new code is minted; at the limit the hash is nulled and the code is burned.';
comment on column public.leads.last_authorize_code_sent_at is
  'When an authorise code was last texted for this lead. Written only after a send actually succeeded. NULL = never sent. Its own throttle, independent of last_return_link_sent_at and last_sign_in_link_sent_at, which track different messages.';
