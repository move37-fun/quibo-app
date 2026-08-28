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
WhatsApp message, with uploaded files attached to the right lead.

Out, and deliberately: STOP/opt-out handling (a hard precondition, tracked separately as
`M4J2Rm7hRTcLWfjqxxkvWd` and dated the same week); Stripe payment links inside WhatsApp
(raised in the call, not part of this ask); per-creative *arrival* attribution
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

## Open item

**Is n8n self-hosted or n8n Cloud?** Self-hosted adds no sub-processor. n8n Cloud does —
name, phone and email transit it — which means `config/subprocessors.ts` and the privacy
policy change in the same commit, per the discipline already applied to Anthropic and
Stripe. This does not block the build; it blocks the campaign going live.
