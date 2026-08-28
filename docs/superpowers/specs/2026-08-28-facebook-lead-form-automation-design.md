# Facebook lead-form automation — design

**Date:** 2026-08-28
**Status:** design, awaiting review. No code written.
**Origin:** the call with James Barlow and David De La Cruz, 2026-08-28 ("Discuss Quibo
Facebook Ads"). Task: `8qdZEgUKpYPgk1rkh6JhJm` (Growth & acquisition).

## Why

The first campaign put over 1,000 visits on the site and produced 28 captured leads and
exactly ONE document submission. That subbie (Andrew) completed the whole CIS process
with Aaron and still did not pay, because billing did not exist at the time. The ads were
not the problem — the hand-off after the click was. Two steps leaked: the website form
itself, and the manual WhatsApp follow-up asking for documents.

Facebook's own lead forms get filled in where the website form does not. So the form moves
into Facebook, and the app picks the lead up from there and asks for the documents
immediately and automatically, rather than a human doing it days later.

## Scope

In: a Facebook Instant Form submission becomes a lead, an upload link, and a delivered
WhatsApp message, with uploaded files attached to the right lead — **and a clear, deliberate
route from that upload to paying us through the app** (see "Payment" below, added
2026-08-28).

Out, and deliberately: STOP/opt-out handling (a hard precondition, tracked separately as
`M4J2Rm7hRTcLWfjqxxkvWd` and dated the same week); Stripe payment links sent *inside*
WhatsApp (raised in the call — the payment surface here stays the dashboard, which is where
the mandate and the authorise step already live); per-creative *arrival* attribution
(`6XXJDgpZ1CFR6XXzQmQZx8`).

## Architecture

```
Facebook Instant Form         name, phone, email, consent
        |  Meta native Google Sheets integration
        v
   Google Sheet               one row per submission, incl. Meta's leadgen id
        |  n8n: Google Sheets trigger (polling) -> HTTP Request node
        v
POST /api/leads/from-lead-form            [NEW, Bearer shared secret]
        |
        +-- 1. upsert lead        idempotent on Meta's leadgen id
        +-- 2. mint upload link   existing createUploadLink, TTL now 90 days
        +-- 3. send WhatsApp      approved template carrying the link
        +-- 4. return result      n8n writes status back to the Sheet row
```

### Why one endpoint rather than three n8n nodes

n8n is capable enough to make the three calls itself, and that is the tempting shape. It
is wrong here. A retry on the mint step re-mints the upload link, and
`app/api/admin/cis-documents/link/route.ts` documents that nothing dedupes unspent
tokens — "each mint leaves another live capability until it expires or is used". A retry
on the send step re-messages a real person.

One transactional endpoint keeps the invariants — *a lead always gets a link, a link is
always sent exactly once* — inside the codebase, where they are unit-testable, instead of
inside a workflow that can be edited in a browser with no review.

### Latency ceiling, accepted knowingly

Meta's Sheets write is not instant and n8n's Sheets trigger polls, so form-submit to
WhatsApp is minutes, not seconds. Acceptable here. If "immediate" ever becomes a hard
requirement, Meta's `leadgen` webhook posting straight to this same endpoint is the only
genuinely instant path — and because the endpoint is the contract, that swap changes the
trigger only, not the app.

## What already exists and must NOT be rebuilt

Investigated 2026-08-28 against `origin/develop` @ `94d8783`:

| Need | Already built |
| --- | --- |
| Mint an upload link, machine-callable | `POST /api/cis-documents/link`, gated by the shared `CIS_OPS_TOKEN` secret with a constant-time compare |
| One link covering CIS docs AND bank statements | `/upload/[token]` carries both; no second link needed |
| Files attached to the right lead | Guaranteed by construction — the token carries the lead id. **No work required.** |
| Send a template outside the 24h window | `sendWhatsAppTemplate` in `lib/whatsapp/send.ts` |
| Consent provenance for a Meta form | `consent_method = 'meta_lead_form'` already in `CONSENT_METHODS` |
| Campaign / creative attribution | `Lead.campaign` and `Lead.ref` already exist |
| **Idempotency** | **`leads.consent_evidence_ref` + the partial unique index `leads_consent_evidence_ref_key`** |

The last row is the important one. The migration comment states it outright: the leadgen
id is "uniquely indexed where present, which is what makes re-importing a cohort
idempotent". The idempotency key this design needs is already in production. Do not add
another.

## The five changes

### 1. New endpoint: `POST /api/leads/from-lead-form`

Shared-secret gated, reusing the `timingSafeEqual` + `readEnv` pattern from
`app/api/cis-documents/link/route.ts` (an unset secret means locked, not open). A new
secret rather than reusing `CIS_OPS_TOKEN`, so revoking one door does not close the other.

Request carries: name, mobile, email, Meta leadgen id, campaign/ad/form ids, and the
`batchId` of the campaign's consent record (see 2).

Order of operations, and it matters:

1. **Insert the lead** with `consent_evidence_ref = <leadgen id>`. Insert, never upsert: a
   unique-violation on that index is the signal that this leadgen id was already
   processed, so the route catches it, returns 200 with the existing lead, and **does not
   send another message**. An upsert would swallow that signal and re-run the send. This
   is the whole anti-double-messaging mechanism.
2. **Mint the link** via the existing `createUploadLink`.
3. **Write the audit row, then disclose.** Fail-closed on audit, matching the three
   existing credential-issuing routes (`file-url`, `login-link`, `cis-documents/link`):
   if the row cannot be written, the link is not returned. This route hands out a
   capability to upload tax-identity PII, so the same rule applies.
4. **Send the template**, then insert the `whatsapp_messages` row.

### 2. Consent provenance — reuse `lead_import_batches`, do not invent a version id

`config/consent-statements.ts` is explicit that our own wording gets a version key because
it lives in git, whereas imported cohorts "snapshot the platform's verbatim wording on
their `lead_import_batches` row instead, since a third-party form cannot be re-read
historically". A Facebook Instant Form is exactly that case.

So: one `lead_import_batches` row per campaign, snapshotting the Facebook form's verbatim
consent wording, minted up front. Leads point at it via `importBatchId`. This needs a
small `--create-batch` mode on `scripts/import-lead-cohort.mjs`, which already refuses to
run without provenance arguments.

The failure mode is the right one: no batch, no wording recorded, no leads flow.

⚠️ **`whatsapp_opt_in` is true ONLY if the Facebook form's consent wording names WhatsApp
as a channel.** This is not a code decision — it is decided by what gets typed into the
Facebook form before the campaign runs, and it is the single blocking dependency outside
the repo. If the wording omits WhatsApp, step 4 must not run at all; these leads take
`null` (never asked), never `true`.

### 3. Tax year — defaulted, and recorded as defaulted

`Lead.taxYear` is required on the type deliberately, so "a new call site that has no year
to offer is a compile error, not a silent assumption". That objection is respected rather
than bypassed: the compile error fires, and this call site supplies the value knowingly.

Gabriel's decision (2026-08-28) is to default to the current year and correct later. The
risk is bounded and smaller than it first looks: **only 2025/26 has signed-off figures**,
so the default is not a guess among four plausible years — it is the only year the engine
can process. A subbie claiming further back is refused by `lib/recompute` rather than
filed wrong.

New nullable column `leads.tax_year_source` (`'stated' | 'assumed'`). Web captures write
`'stated'`; this endpoint writes `'assumed'`; it flips to `'stated'` when the subbie
confirms. Without it, an assumed year is indistinguishable from an answered one, and
"correct later" has nothing to query.

### 4. Upload link lifetime — 90 days, plus revocation

`UPLOAD_TOKEN_TTL_HOURS` 336 (14 days) -> 2160 (90 days) in `config/uploads.ts`.

Revocation ships **with** it, not after: `cis_documents.revoked_at`, honoured by
`resolveToken` (treated as expired, which already renders the friendly panel rather than a
404), plus a revoke control on the admin lead page. A 90-day token with no off-switch means
a link forwarded in a WhatsApp thread is a capability we cannot withdraw. Revocation is
what makes the long TTL defensible rather than merely convenient.

Not chosen: never-expiring. The page mostly accepts uploads rather than displaying PII, so
the exposure is smaller than it sounds — but "every link ever minted stays live forever,
with no way to switch one off" is not a property to adopt on purpose.

### 5. WhatsApp send — call the library, not the admin route

`POST /api/admin/whatsapp/send` requires an admin session, so the automation cannot use it.
The new endpoint calls `sendWhatsAppTemplate` directly and writes its own
`whatsapp_messages` and audit rows, mirroring what the admin route does. No second HTTP
hop, no session to fake.

The template must carry the link, unlike the two existing reminder templates
(`statements_reminder_day2` / `day3`), which deliberately carry no link because a reply
reopens the 24-hour window. Here the whole point is removing the human who pastes it.
Submit as UTILITY, not MARKETING — it is a service message about a task the subbie asked
for. James asked for pictures of a paper statement in the message; template media headers
support that.

## Failure handling

Never roll back a partially-successful lead. Specifically:

- **Duplicate leadgen id** -> 200, existing lead returned, no message sent.
- **Audit write fails** -> 503, no link disclosed. Withholding costs a retry; a false
  disclosure record costs the trail's credibility.
- **Send fails** -> 200 with `messageStatus: "failed"`. The lead and link persist; n8n
  writes that status to the Sheet row and ops sends by hand. A failed message must never
  destroy a captured lead.

## Testing

Mirroring `app/api/cis-documents/link/route.test.ts`:

- auth: missing / wrong / empty secret all refuse (empty must not mean open)
- idempotency: same leadgen id twice -> one lead, one link, **one** message
- consent: absent `batchId` refuses; `whatsapp_opt_in` is `true` only when the batch
  wording names WhatsApp, else `null`
- tax year: written as `'assumed'`
- audit failure -> 503 and no link in the body
- send failure -> lead and link still persisted

## n8n is CLOUD — resolved 2026-08-28, and it carries a compliance obligation

Confirmed by Gabriel: **n8n Cloud, not self-hosted.** Every lead's name, phone number and
email address therefore transits a third party we do not control.

That makes n8n a **sub-processor**, with the same treatment already applied to Anthropic
and Stripe: an entry in `config/subprocessors.ts` marked `active`, and the privacy policy
updated in the SAME commit. Precedent: `config/subprocessors.ts` flipped Stripe to
`active` *ahead* of the first chargeable lead rather than after.

⚠️ **This blocks the campaign going live, not the build.** Ship the code behind it, but no
real lead may flow through n8n until the disclosure is published. Getting that backwards
means processing personal data through an undisclosed processor.

Also note the Google Sheet itself: it holds name, phone and email in a Google Workspace
document. Restrict sharing to named accounts (James, David, Gabriel), never
"anyone with the link".

## Payment — the journey a subbie takes to paying us

Added 2026-08-28 on Gabriel's instruction: subcontractors must pay through the app, the
route to payment must be obvious, and the value must be legible before the card comes out.

### What is already built, and is live

The payment rail is **not** the gap. `BILLING_ENABLED` is `true`, the card mandate form is
mounted in the dashboard authorisation step, and the charge fires at
`POST /api/dashboard/authorise`. `CardMandateForm` already carries the three sentences that
matter: what the fee is, that nothing is taken now, that the trigger is "once we hand you
your completed return", that "if we never produce your return, you are never charged", and
the disclosure that the statement line reads MOVE37 before QUIBO.

**£10 is the only price currently reachable.** `PAID_COHORT_ASSIGNMENT_ENABLED` is `false`,
so `resolveCohortForLead` gives every new lead `LAUNCH_COHORT`, whatever the served count.
The £49/£99 bands cannot be handed out until someone flips that line in a PR. Plan against
£10 and do not write copy promising a band no lead can be assigned.

### The actual gap

A Facebook lead reaches `/upload/[token]`, uploads, and **stops**. The only route onward is
one line of small text at the foot of that page — *"Want to follow your claim without this
link? Sign in"* — framed as a convenience for tracking, not as the next step. It was added
to stop the page being a cul-de-sac, and for that it works; it is not a call to action.

So the journey has a live payment rail and a live upload flow with no deliberate join
between them. That join is what this section adds:

1. **On successful upload, replace the form with a "what happens next" panel** that names
   the three remaining steps (we check your documents → you answer a few questions → you
   approve your figure and we prepare your return) and states the £10 fee and its trigger
   up front. Value before price, and no surprises at the card step.
2. **One tap to sign in — no signup form, no typing an address.** See "Accounts" below.
3. **Follow up on WhatsApp when documents land but nobody signs in.** The template rail
   already exists; this is the same mechanism as the day-2/day-3 reminders. This is
   load-bearing rather than a nicety — see the deliverability warning below.

## Accounts and sign-in — decided 2026-08-28

Gabriel asked whether we can create the account for the subbie so they only have to sign
in, rather than "recreating" one. Two decisions came out of it.

### Pre-creating an account is NOT what removes the friction

Worth stating plainly, because the intuition is wrong and it would be easy to build the
wrong thing. `/signup` asks for no password, no name, nothing — `SignupForm` calls
`signInWithOtp({ shouldCreateUser: true })`. So "creating an account" today is: type your
email, open your inbox, tap the link. If the account already existed, `/login` would ask
them to type their email, open their inbox, and tap a link. **The same friction.**

The barrier is the **email round-trip**, not the account. Pre-creating is still worth
doing — it removes the signup *concept*, guarantees the account email exactly matches the
Facebook form's (no typo, no mismatch with `findAdoptableCases`), and lets us greet them
by name — but on its own it saves nobody a step.

### DECISION 1 — accounts are created at lead intake, for every lead

The auth user is created in the same sequence that creates the lead, via the admin API
(`email_confirm: true`, no email sent at that point).

⚠️ **This creates a new store of personal data, for every lead including the large
majority who never engage.** Two consequences that are not optional:

- **`lib/privacy/erasure-map.ts` must declare auth users.** It is the tested declaration of
  every store holding lead data, and it exists precisely because the obvious erasure
  implementation reports success while leaving data behind. A new store that it does not
  name is exactly the failure it was written to prevent.
- The `auth.users` table grows with every lead. Accepted knowingly; the alternative
  (create on first upload) was considered and not chosen.

### DECISION 2 — the sign-in link is EMAILED, on demand, one tap

The upload page's success panel carries a button, not a link to `/signup`. Pressing it
posts the upload token; the server resolves the token to the lead, and sends a fresh
magic link to the address we already hold. The subbie types nothing.

**Minted on demand, never in the first WhatsApp message.** Supabase magic links expire in
about an hour, and subbies reply in days — a link sent at intake would be dead before it
was tapped. On-demand minting makes expiry a non-issue.

**Emailed rather than WhatsApped, deliberately.** A session opens the dashboard — UTR, NI
number, date of birth, address, bank details, prepared returns — and `CUSTOMER_MFA_ENABLED`
is off by default, so there is no second factor behind it. Gabriel chose to keep a
session-granting credential out of a forwardable chat thread. The upload token stays the
only thing sent over WhatsApp, and it deliberately exposes almost no PII.

⚠️ **THE DELIVERABILITY RISK THIS DECISION TAKES ON, and it is the biggest single threat to
conversion in this design.** Quibo's auth mail goes through SendGrid from
`hello@quibo.co.uk`. It passes SPF, DKIM and DMARC, and **Outlook still junks it on content
(SCL 5)**. Rewriting the thin content did not move the score, so the suspect is SendGrid
click tracking rather than copy, and it is unresolved. Hotmail and Outlook addresses are
common among tradesmen. So the step this journey now depends on is the step most likely to
disappear silently.

Three mitigations, all in scope:

1. **Say "check your junk folder" in the confirmation state.** Cheap, honest, and it is
   the single highest-value sentence on the page given the above.
2. **Show a masked address** ("we've emailed d••••@hotmail.co.uk") so a subbie who gave a
   typo'd or stale address can tell immediately, instead of waiting for an email that was
   never going to arrive. Masked, not full — the token page otherwise exposes no PII.
3. **WhatsApp nudge if no sign-in follows.** The template rail already exists. This is the
   fallback that catches everyone the junk folder ate.

**If deliverability still bites**, the escalation is to mint the link with
`svc.auth.admin.generateLink` and send it through our own transactional mail rather than
Supabase's template — which sidesteps the auth-email rail entirely. Not built now; recorded
so the next person does not have to rediscover the option.

Also note the **measured limit of 30 auth emails per hour** for this project. A batch of
leads all tapping the button inside one hour can reach it. Handle a 429 with an honest
"try again shortly" rather than a generic failure.

### ⚠️ An operator click still sits between upload and payment

`EXPENSE_CATEGORISE_ENABLED` and `AI_PARSE_ENABLED` are set in production, but both are
**admin-triggered** — nothing fires on upload. The live-questions step is fed by the
proposals that pass produces, and `lib/recompute` turns confirmed claims plus answers into
the figure the subbie authorises, which is the moment the card is charged.

A subbie whose statements were never parsed and categorised can still reach the questions
page (the unconditional questions are asked regardless) but would authorise a figure with
turnover and essentially no expenses — a materially worse refund, which the second-check
materials rule (zero tolerance, fires on any shortfall) would flag anyway.

**So "subcontractors pay through the app" is not unattended today**, and the task that
would remove that click — "Trigger parse and categorise automatically when a customer
submits statements" (`Ms9HbPrPEdxzNvthNek7fi`) — was parked to Someday in the same
reprioritisation that raised payment to a priority. Those two decisions contradict each
other.

### ✅ DECIDED 2026-08-28 — the auto-trigger stays PARKED, and the click is made visible

Gabriel's call: leave `Ms9HbPrPEdxzNvthNek7fi` in Someday. The operator click stays in the
middle of the paid journey, deliberately.

That is defensible, but only with the second half done — a hidden human step in a journey
we describe as automated is what is not defensible. Investigating what "make it visible"
actually costs found it is **much smaller than expected**, because most of it already
exists:

- **The customer-facing copy is already honest.** `lib/case-status/progress.ts` carries
  three evidenced stages (`awaiting_documents` → `documents_received` → `checking`), and
  the `checking` copy already says "We're going through your statements". No customer is
  told anything untrue by the click existing.
- **`CASE_RESPONSE_TIME` is deliberately `null`**, with `nextStepLine` degrading to
  grammatical copy rather than "we'll be back to you in ." So we promise no turnaround we
  cannot keep. Setting it is Aaron's call and is NOT part of this work — but note that
  while the click is manual, any figure agreed there is a promise about **staff
  responsiveness**, not about software.

**The one real gap: nothing tells staff a document arrived.** Neither
`app/api/cis-documents/submit` nor `app/api/bank-statements/submit-by-token` notifies
anyone. So the click that gates a subbie's ability to pay depends on somebody happening to
open the admin dashboard. With ads running and leads arriving outside UK hours, that is
the step most likely to stall silently — and it stalls *after* the subbie has done
everything asked of them, which is the worst possible place to lose someone.

Resolution: an internal alert on successful upload (plan Task 12). Small, reuses the
proven Twilio sender, and fail-soft — an alert that fails must never break a customer's
upload.
