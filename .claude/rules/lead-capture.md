---
paths:
  - "lib/leads/**"
  - "app/api/leads/**"
  - "app/api/leads/from-lead-form/**"
  - "lib/lead-form/**"
  - "config/consent*.ts"
  - "scripts/import-lead-cohort.ts"
  - "lib/csv/**"
  - "supabase/migrations/*lead*"
---

# Lead Capture

- **Treating a new Campaign 3 WhatsApp template as a Twilio Content SID** — the
  current campaign sends through Meta WhatsApp Cloud API, and its approved
  templates use `meta:<name>:en` references with a dynamic URL button. **Do
  instead:** inspect the Meta template components and configure
  `LEAD_FORM_AD_TEMPLATES` with Meta references; keep the default message for
  missing or unknown ad IDs and no-figure estimates.

Trade questions use `components/forms/TradeQuestion.tsx` and the alphabetical
`CAPTURE_TRADE_OPTIONS` list. Other reveals a required, trimmed description capped
at 80 characters. Calculator capture uses `captureTradeSchema`; contact forms use
`optionalTradeSchema`, so unanswered support enquiries remain valid. Admin views
and CSV exports resolve stored ids through `tradeLabel`, preserving custom trade
descriptions and historical data.

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

Persistence is behind [lib/leads/store.ts](lib/leads/store.ts) `LeadStore`. `getLeadStore()` (server-side) returns the right implementation: a `SupabaseLeadStore` (inserts into the `leads` table via the service-role client) when Supabase is configured, otherwise the `memoryLeadStore` in-memory stub for local dev/tests — call sites never branch on the implementation. Both require `consent`, and `Lead.taxYear` is **required at the type level** (see below). The capture form POSTs to [app/api/leads/route.ts](app/api/leads/route.ts), which looks the address up first and then, **only for an address never seen**, calls `getLeadStore().save()` and provisions the account and upload token (see both sections below). The capture step lives in [components/Calculator.tsx](components/Calculator.tsx) (the three "screens" — landing widget, inputs+result, capture — are steps within that one client component). Schema lives in [supabase/migrations/](supabase/migrations/); see [docs/deployment.md](docs/deployment.md) for the live/test project setup.

### Capture also creates the account and mints the upload token (since 7 Sep 2026)

`POST /api/leads` no longer ends at the insert. On `result.ok && result.id` it calls
[provisionCapturedLead](../../lib/leads/provision.ts), which does two things and returns
what it managed: `createCustomerAccount` ([lib/auth/customer-account.ts](../../lib/auth/customer-account.ts))
for the Supabase auth account, and `getCisDocumentStore().createUploadLink(leadId)` for a
90-day upload token (`UPLOAD_TOKEN_TTL_HOURS` = 2160, [config/uploads.ts](../../config/uploads.ts)).
The 201 body carries `account: boolean` plus `token` when one was minted; the done screen
promises "your account is ready" off that flag and draws its "Email me a sign-in link →"
button only with both. Rich, 4 Sep 2026: *"doing this creates their account"*.

Four properties, each of which a change here can quietly break:

- **STRICTLY AFTER THE INSERT** — the reverse of [lib/lead-form/intake.ts](../../lib/lead-form/intake.ts),
  which creates the account *first*. That order is the documented cause of the orphan
  `auth.users` residue in [lib/privacy/erasure-map.ts](../../lib/privacy/erasure-map.ts):
  a save failure there leaves an auth row no erasure request starting from a lead can find.
  Running after a successful insert means a failed capture leaves nothing behind.
- **BEST-EFFORT, NEVER FATAL** — `provisionCapturedLead` never throws and reports failure
  in its result, so a GoTrue outage or rate-limit still returns **201** for the saved lead.
  A lead is what the campaign paid for; losing one to provision it by hand would be worse.
  The route's `?? false` on `account` is load-bearing for the same reason — there is no
  third state for "unknown", and the screen may not claim an account it cannot name.
- **NO SESSION IS MINTED** — a session granted on a merely typed address would open an
  existing subbie's claim to anyone who knows their email. `email_confirm: true` on the
  created user suppresses confirmation mail only; the address is still **never verified**
  until someone clicks a sign-in link ([docs/signup-gate-position.md](../../docs/signup-gate-position.md)).
- **NO MAIL IS SENT HERE** — auth email is capped at a measured 30/hour project-wide and
  shared with staff `/login`, so a busy hour of captures would lock staff out; a link
  minted at capture would also be dead within the hour. The link is minted on demand by
  [app/api/upload/sign-in-link](../../app/api/upload/sign-in-link/route.ts) instead.
- **A WHATSAPP MESSAGE *IS* SENT HERE, since 22 Sep 2026** — and it is not mail, so the
  cap above is untouched. The route calls `sendIntakeLink`
  ([lib/whatsapp/intake-send.ts](../../lib/whatsapp/intake-send.ts)) after a successful
  provision that produced a token. Before this, a web-captured subbie was shown their
  link on the done screen and never sent one: closing the tab lost it, and the only way
  back was a staff-minted link or a sign-in link they had to ask for.
  - ⛔ **IT IS THE SAME SENDER AS THE FACEBOOK PATH, NOT A SECOND COPY.** The template
    routing, the three consent gates and `recordOutboundTemplate` were extracted out of
    [lib/lead-form/intake.ts](../../lib/lead-form/intake.ts) unchanged so the two doors
    cannot drift on a compliance rule. That file's own comments had already said the
    gates belong "attached to the sender, so the next caller inherits it rather than
    having to remember it"; web capture became that next caller. Re-inlining either
    caller's copy is how one door quietly stops honouring a STOP.
  - **It is a TEMPLATE send, necessarily.** New calculator captures select dedicated
    `calculator_intake_refund_v1` / `calculator_intake_link_v1` wording, never the Facebook
    templates. Both retain the shared consent and STOP gates. The range uses
    `declaredEstimateFrom`, matching the linked estimate page. Calculator templates carry
    WhatsApp emphasis, a return-later reminder and the configured 90-day expiry. Missing
    calculator template configuration withholds the message instead of borrowing Facebook
    wording. See [the activation runbook](../../docs/calculator-whatsapp.md).
  - **`whatsappNamedInConsent: true` is passed explicitly**, resting on the same fact as
    `whatsapp_opt_in: true`: `WEB_CONSENT_STATEMENT` names WhatsApp. It is a required
    parameter rather than a default so that dropping the channel from that statement is
    a visible edit at the call site.
  - **Never fatal, exactly like provisioning.** An unconfigured template, a decline or a
    Twilio outage all degrade to an unsent message; the lead is still a 201.
  - ⚠️ **NOT on the returning branch**, which returns long before this line. That branch uses its own returning-case WhatsApp template.

⚠️ **The token is the CREDENTIAL.** It is returned to the browser that captured and must
never be logged or put in audit metadata from the route. (The in-memory dev stub in
[lib/cis-documents/store.ts](../../lib/cis-documents/store.ts) does `console.info` it —
local dev and tests only; the Supabase implementation does not.)

⚠️ **The route is public, unauthenticated and rate-limited by nothing**, and now performs
two privileged service-role writes per request. Accepted and unmitigated for now — see §6.5
of [docs/superpowers/specs/2026-09-07-capture-creates-account-design.md](../../docs/superpowers/specs/2026-09-07-capture-creates-account-design.md).

### One lead per email, and the return link (since 15 Sep 2026)

**This replaces the old claim, repeated in several dated specs under `docs/superpowers/`, that
"web capture has no dedupe, so every submission inserts".** It was true until this stage; it is
not now, and the specs that still say it are records of the problem rather than current claims.

`POST /api/leads` calls `LeadStore.findLeadByEmail` **after validation and before the insert** —
after, so a request that was never going to be captured cannot buy a database read on this
public, unauthenticated route; before, so a known address never reaches `save` at all. The two
branches:

| Address | What happens | Status | Body |
| --- | --- | --- | --- |
| never seen | insert, then `provisionCapturedLead` | **201** | `{ ok, id, account, token? }` |
| already on file | **no insert, no provision**, WhatsApp to the mobile already on the lead | **200** | `{ ok: true, returning: true, maskedMobile, returnLinkStatus }` |

- **The lookup matches `ilike` + `escapeForIlike`**, the latter now exported from
  [lib/live-questions/adopt.ts](../../lib/live-questions/adopt.ts) rather than copied a third
  time, because `findAdoptableCases` needs the identical pair for the identical reason: `%` and
  `_` are both valid in an RFC 5321 local part, and this route is reachable by anyone who can
  POST an address, so an unescaped value would widen the match onto someone else's leads.
  `escapeForIlike` also **drops** `*` rather than escaping it — PostgREST rewrites `*` to `%`
  before Postgres ever sees the pattern, so a backslash cannot protect it — and missing that once
  is exactly what let this unauthenticated route match on `*@*.*` and disclose a stranger's
  masked mobile (closed in `99d5ee0`; see the trap below). Case-insensitive because only the
  cohort importer lower-cases on write, so stored casing is inconsistent by construction.
  `order("created_at", desc).limit(1)` makes the result deterministic against the duplicates
  already in live data.
- **A read failure returns null, which routes the caller to the INSERT branch** — the opposite
  posture from `emailFor` and its siblings. A duplicate lead is repairable by hand; a refused
  capture is a lead the campaign paid for and lost.
- **The send is [lib/leads/return-link.ts](../../lib/leads/return-link.ts)**, in this order:
  throttle, reuse the live token (`findActiveTokenForLead`) or mint on **this** lead, build the
  link, send, then audit and stamp. Stamping last means a failed send never consumes the window.
  The shared WhatsApp sender enforces STOP, records the outbound message and audits the send.
  A mint is audited as `upload_link_generated` with `systemActor: true` and a
  `via: "return_link_automation"`; a reuse is not, because nothing was generated.
- **The throttle is ten minutes on its own column**, `leads.last_return_link_sent_at`
  ([20260915120000](../../supabase/migrations/20260915120000_leads_return_link_throttle.sql)),
  and `RETURN_LINK_THROTTLE_MS` is a separate constant rather than an import of
  `SIGN_IN_LINK_THROTTLE_MS`. Two independent facts about two different messages: sharing either
  the column or the constant would let one message type silently suppress the other.
- **Which link:** `estimateLinkFor(token)` when the lead's latest capture submission has
  `capture.monthly_pay_net_cis`, `${BASE_URL}/upload/${token}` when it does not. Money before documents, the same rule
  [lib/lead-form/intake.ts](../../lib/lead-form/intake.ts) applies at capture.
- ⛔ **The mobile comes from the found lead, NEVER from `body.mobile`.** This is the single most
  dangerous line in the route: a POSTed number reaching the send would let anyone type a
  stranger's address alongside their own phone and have that stranger's journey link texted to
  them, and that link opens a claim holding a UTR, an NI number, parsed bank statements and bank
  details. The request supplies the address to look up and nothing else.
- **The returning branch is not a conversion.** `CaptureStep` returns before its analytics block,
  so neither `lead_captured` nor the Meta Pixel `Lead` fires; both assert a new signup, and
  counting one subbie as two corrupts Meta's bid optimisation, the reported CPA and
  `lead_captured.consentAnalytics`. `Calculator` paints a live-only `ReturningAcknowledgement`
  and sets **neither** `captured` nor anything in `sessionStorage`, so a reload returns to the
  form — a genuine returner already has their WhatsApp message and can leave, and someone who mistyped a
  stranger's address can correct it.

**Returning-link contract (20 October 2026):** `returnLinkStatus` is `sent` only after
provider acceptance, `recent` during the ten-minute resend window, and `failed` when
nothing was sent. The UI always offers `/login` and points to its email sign-in button.
The mask exposes only the last **four** digits. The existing known/new-address
200/201 distinction remains; no token or full number is returned. Use the dedicated
`META_WHATSAPP_RETURN_TEMPLATE` through the shared sender, with STOP enforcement.
Never infer success from the presence of a phone mask. Template creation, approval
and actual handset delivery must be verified separately from code tests.

### The tax year is mandatory (since 12 Aug 2026)

`leads.tax_year` shipped nullable as display-only metadata; [20260812120000_leads_tax_year_not_null.sql](../../supabase/migrations/20260812120000_leads_tax_year_not_null.sql) made it **NOT NULL with no default**, enforced in three places that can't disagree:

- **Type** — `Lead.taxYear` is `string`, not `string | undefined`, so a call site with no year is a compile error rather than a silent null.
- **API** — `/api/leads` 400s a body whose `taxYear` isn't in `TAX_YEAR_OPTIONS`, via the shared `isTaxYearOption` predicate ([config/tax-rates.ts](../../config/tax-rates.ts)) that [lib/calculator/resume.ts](../../lib/calculator/resume.ts) also validates restored sessions against. **Validated, not trimmed-and-trusted** — the same treatment `taxRegion` gets, because the year decides which year's *rules* a claim runs under: the admin categorise route stamps it onto every `categorize_proposals` row and `lib/recompute` refuses a year it holds no signed-off figures for. Padded and non-string values are rejected too, and this is covered by [app/api/leads/route.test.ts](../../app/api/leads/route.test.ts).
- **Column** — NOT NULL, and deliberately **no default**: a default would let a future writer that forgets the column satisfy the constraint silently, which is the exact failure (accepted at capture, unworkable later) the change closes.

Why the 400 matters more than it looks: without it a missing year would reach the insert, fail NOT NULL, and surface as "Could not save your details. Please try again." on a form the subbie filled in correctly — the lead lost with nothing naming the problem.

**What the backfill asserts.** The migration stamps `'2025/26'` on the rows that had no year — **28 on quibo-live, 12 on quibo-test, every one of them an imported Meta lead-ads row** that never saw the calculator's year selector, so never told us a year. That is an assumption made on an explicit product call ("it doesn't matter" for this cohort — captured mid-2026, and 2025/26 is what they'd be claiming for), *not* a recovered answer. It is hardcoded in SQL and must **not** be rolled forward when `TAX_YEAR` changes: it is a historical stamp. [scripts/import-lead-cohort.ts](../../scripts/import-lead-cohort.ts) now writes `TAX_YEAR` for the same reason and stays in step with it — there is deliberately **no `--tax-year` flag**, since nobody importing a cohort knows the per-lead answer either, and an ops-supplied year would read as the subbie's answer without being one.

### Consent provenance (how consent was obtained, not just that it was)

`consent = true` on its own can't be defended — UK GDPR Art. 7(1) requires showing **who, when, what they were shown, and how**. Note that **every real-customer** production lead is still an *import* (all 28 quibo-live rows are the `Quibo_UK_First20_Leads` Meta cohort; the calculator's own capture step now holds 5 live `web_form` rows, but every one is `internal` — staff/rehearsal, not customers), so this remains the normal path for an actual customer, not an edge case.

- **`leads.consent_method`** — `web_form` | `meta_lead_form`, CHECK-constrained and mirrored by [lib/leads/consent-method.ts](lib/leads/consent-method.ts) (**change both**). **Server-determined and never read from a request body**: `/api/leads` hardcodes `web_form`, so a caller can't claim its consent came from a lead-ads form it never saw. Plus `consent_evidence_ref` (the platform's own per-lead id — **uniquely indexed where non-null, which is what makes re-importing idempotent**), `consent_statement_version`, and `import_batch_id`.
- **`leads.source` vs `leads.campaign`** — `source` is the originating **journey** (the calculator slug for a web capture, or `IMPORTED_SOURCE` = `'meta_lead_ads'` for an import, which never saw a calculator); `campaign` is the **cohort name** (`Quibo_UK_First20_Leads`), null for web captures. They were **one overloaded column** until [supabase/migrations/20260730130000_split_lead_campaign_from_source.sql](../../supabase/migrations/20260730130000_split_lead_campaign_from_source.sql) — the calculator wrote the slug, the importer wrote the campaign name, so the column's own `COMMENT` was false for every production row. `campaign` is **denormalised onto the row on purpose** even though `lead_import_batches` holds the authoritative cohort record: the importer's **adopt** path scopes email matching to one cohort, and its targets are by definition rows with no `import_batch_id` yet, so there is nothing to join to (same class of reason as `admin_audit_log.actor_email`). Collapsing them back would let one Meta cohort's export adopt another's rows. Like `consent_method`, `campaign` is **never read from a request body** — `/api/leads` doesn't accept it.
- **`lead_import_batches`** — cohort-level provenance recorded **once per import**: form/campaign ids, the **verbatim** consent wording, export filename + SHA-256, `imported_by`, `row_count`. **Append-only (trigger-enforced)** and RLS-on/no-policies like every other table; a correction is a new row via `supersedes_batch_id`, never an edit. `consent_statement` is nullable *only* alongside `consent_statement_source = 'not_captured'` (CHECK-paired) — so an absence can never be dressed up as verbatim evidence.
- **Imports go through [scripts/import-lead-cohort.ts](scripts/import-lead-cohort.ts)** (`npm run import:lead-cohort`, `tsx`), which **refuses to run without the provenance arguments** — that refusal is the fix-at-cause, since the First-20 cohort was imported by ad-hoc SQL and that's exactly how 28 rows ended up unattributable. It also requires `--yes` for a real write and prints the target host first. Idempotent: skip / **adopt** (stamp an existing pre-provenance row) / insert. **`--batch-id` backfills into an existing batch** instead of minting one — that's the mode for the historical First-20 rows, which already have a batch and need only their evidence ids; it takes no wording args (the batch is append-only, so restating wording means a *superseding* row) and aborts on an insert, since the batch's `row_count` couldn't be corrected. Mapping is pure + tested in [lib/leads/cohort-import.ts](lib/leads/cohort-import.ts) (with [lib/csv/parse.ts](lib/csv/parse.ts) — the export has quoted fields with **embedded newlines**, so a naive split shears rows).
- **Web wording is versioned** in [config/consent-statements.ts](config/consent-statements.ts) (distinct from [config/consent.ts](config/consent.ts), which is cookie/PECR). Our copy lives in git so a version key suffices; a third-party form can't be re-read historically, so imports snapshot bytes instead. **Bump the version, don't edit the text in place.** The long-standing `TODO(consent-copy)` was closed on 10 Sep 2026 at `web-2026-09-reviewed` — ⚠️ **by our own reasoned decision, NOT by a solicitor and NOT by Aaron**; never quote it as "legal sign-off". The reasoning is in [docs/consent-wording-decision.md](../../docs/consent-wording-decision.md) and it leans on the **UTILITY-only** template filter in [lib/whatsapp/templates.ts](../../lib/whatsapp/templates.ts), so **widening that filter to MARKETING reopens the decision**. The statement says "reply STOP to any **WhatsApp** message" and not "any message" on purpose, because a STOP over SMS is still not honoured (see the STOP bullet below) — widen the sentence only when that gap closes, and then only with a new version id.
- **WhatsApp is named in the main consent statement, not a separate opt-in — `leads.whatsapp_opt_in` is the LIVE permission state, three-state.** An earlier design ran a second, optional checkbox with its own wording (`WHATSAPP_OPT_IN_STATEMENT`) and its own version column; it was replaced 26 Aug 2026 because a forced tick on that box would not have been freely given consent (UK GDPR Art. 7(4)), and a pre-ticked one is not consent at all (Recital 32) — see the addendum in [docs/superpowers/specs/2026-08-25-whatsapp-opt-in-design.md](../../docs/superpowers/specs/2026-08-25-whatsapp-opt-in-design.md). `WEB_CONSENT_STATEMENT` now names WhatsApp alongside phone, text and email, so `/api/leads` sets `whatsapp_opt_in: true` **server-side, unconditionally**, on every successful capture — a client-supplied value is ignored, exactly like `consent_method` and `campaign`. `whatsapp_opt_in` is nullable with no default: `NULL` = *never asked under this statement* (every pre-existing row and every import, whose consent predates the wording change), `true` = permitted (every new web capture), `false` = withdrawn, which since 1 Sep 2026 is REACHABLE rather than hypothetical: a customer replying STOP to the inbound webhook, or staff via `PATCH /api/admin/leads/[id]/whatsapp-opt-in` — see the STOP-handling bullet below. The distinction is load-bearing — a `NOT NULL DEFAULT false` would recast people who were never asked as people who refused. There is no separate wording-version column any more: `consentStatementVersion` already records which version of `WEB_CONSENT_STATEMENT` (and therefore which WhatsApp wording) a lead agreed to. Enforced at `POST /api/admin/whatsapp/send`, which refuses **only** an explicit `false` — 403 `whatsapp_opt_in_declined`, audited as `denied` — and only on the WhatsApp channel, since the main statement covers every channel it names. **This guard is unchanged by the redesign** — it never needed to know *why* a lead is `true` or `null`, only whether either is `false`. The route resolves the lead by matching every row against **either** the supplied lead id **or** the normalised phone number, and **a recorded decline on any matched row wins** over an ambiguous match: wrongly refusing costs a visible, escalatable blocked message, while wrongly sending to someone who declined is an unrecoverable breach.

- **A WhatsApp STOP is honoured, and START restores — built 1 Sep 2026.** `POST /api/twilio/incoming` classifies the inbound body with [lib/whatsapp/opt-out.ts](../../lib/whatsapp/opt-out.ts) (pure) and applies it with [lib/whatsapp/apply-opt-out.ts](../../lib/whatsapp/apply-opt-out.ts) (impure) — the same pure/impure split as `opt-in.ts` + `opt-in-lookup.ts` on the sending side, so withdrawal reads as the mirror of permission. Until this existed the asymmetry was the problem, not the absence: we honoured a refusal given at capture and could not honour the same refusal given a day later by the obvious means, which is a WhatsApp Business Policy and PECR expectation. Nothing else covers it — no Messaging Service is configured (sends go against a bare `From`), so Twilio intercepts no opt-out on our behalf. Five rules, each load-bearing:
  - **Whole-message match, never a substring.** "stop by tomorrow with the forms" and "don't stop chasing HMRC" are ordinary things a subbie types, and unsubscribing on either would be invisible — they would simply stop hearing from us. STOP words are generous (`STOP`, `STOPALL`, `UNSUBSCRIBE`, `CANCEL`, `END`, `QUIT`, `OPT OUT`) because over-honouring costs one message they can undo with START; START words are only `START` and `UNSTOP`, and **`YES` is deliberately excluded** despite being on Twilio's canonical list, because a "yes" answering an unrelated question would manufacture a consent record on a row nobody ever asked.
  - **Every matching lead row is written, not just the first.** `leads.mobile` is free text and duplicate rows are normal — writing one leaves a sibling saying `true`, which the decline-wins rule exists precisely to catch.
  - **START never promotes a `null` row.** `true` means "agreed to `WEB_CONSENT_STATEMENT`"; nobody typing START has seen that wording, and `null` already permits sending, so promotion buys nothing and costs the column its meaning.
  - **`whatsapp_consent_events` is both the append-only history and the SUPPRESSION record.** `whatsAppOptInFor` reads it by number, so a STOP from a number with **no lead row** still refuses a send — without it that case resolves to `undefined`, which allows. Keyed on the newest event's `new_state` (so an admin decline binds too), and newest-wins rather than decline-wins, because a later START is the same person changing their mind in a known order rather than two sources disagreeing. It is `retain` in [lib/privacy/erasure-map.ts](../../lib/privacy/erasure-map.ts): deleting it would forget the refusal, so the next import would message them again and the erasure itself would cause the breach.
  - **Ordering and retries.** The inbound message is upserted first, so a STOP is in the thread even if a later step fails; a failed permission write returns 500 so Twilio retries (the writes are idempotent, and the `message_sid` unique index stops a retry duplicating history); a failed acknowledgement does **not** 500, because retrying would message someone twice after they asked us to stop.

  ⚠️ **Scope is WhatsApp only, and a STOP arriving over SMS is STILL not honoured** — the SMS send path has no opt-out check at all. Deliberate, not overlooked: `leads.whatsapp_opt_in` governs one channel, and treating an SMS STOP as a WhatsApp withdrawal would withdraw a permission the subbie never withdrew. Tracked separately.
- Read it at `/admin/lead-imports` and on the lead detail's **Consent & provenance** card.
- **Known limit, deliberately recorded rather than papered over:** the First-20 batch is `not_captured`. The export has no consent column at all, and the form is already named `-updated` with no version history, so the wording those leads saw isn't recoverable.
- **Not built:** consent **withdrawal**. The privacy page promises "withdraw your consent at any time" and there is no mechanism — see [docs/consent-withdrawal.md](docs/consent-withdrawal.md).

### Question submissions and declared monthly pay

All question responses live in append-only `question_submissions.payload`, including
capture, tax and expense answers, transaction decisions, vehicle labels and kinds, and
vehicle method choices. Each submission has a server timestamp and ordered sequence;
each entry carries its stable question id and available prompt, version, units and scope.
`vehicles` holds only stable ids and ownership. Person identity, contact, UTR and consent
remain dedicated fields. The admin lead detail's Answers tab shows current answers and
the timestamped submission history. The initial capture and later questions use the
same store; there are no answer columns on `leads`.

The latest `capture.monthly_pay_net_cis` value drives the estimate. Both `/api/leads` and
`/api/leads/from-lead-form` accept it as `monthlyPay`; the capture path writes it with
the lead atomically. `runLeadFormIntake` sends ordinary Facebook leads directly to
`/upload/<token>/documents`, including leads without a declared figure. VAT,
unsupported-region and no-refund outcomes still open `/estimate/<token>` so the gate
can be explained. The estimate page reads only this scalar through
`current_capture_monthly_pay`. If the stepped journey flag is off, the Documents URL
redirects to `/upload/<token>`, which renders the same station.

Historical test leads were intentionally left without reconstructed answers when the
clean-slate schema replaced the old answer tables; their Answers tab is empty. The Meta
form's exact prompt is unknown, so its capture entries have no prompt/version rather
than claiming the calculator's wording.

**AS RECEIVED — NET OF CIS, FOR ONE MONTH.** `annualGrossFromMonthlyNet` multiplies it by
12 and divides by `1 - DEFAULT_CIS_RATE`. A gross monthly figure stored here is grossed
up twice (~25% too big); an annual one is multiplied by 12 again (~15x too big) —
which is why the calculator's own storage key was renamed **and**
version-bumped (`qb_calc_v1` → `v2`) on the same day rather than reused.

**The estimate page reads it server-side and no figure ever enters a URL.** The Meta Pixel
reads the full document URL on page load, and [/cookie-policy](../../app/cookie-policy/page.tsx)
promises Meta "never receives your income, your CIS deductions, or any refund estimate" — so
`?monthly=3000` would falsify published copy. The URL carries an **opaque token** instead,
and it is the **same** token as the upload link (resolved through
`findLeadForUnexpiredToken`, which ignores `submitted_at`, so the link keeps working after
they upload). A separately minted estimate token would be a door revocation does not close.

## Traps

Moved out of CLAUDE.md's running corrections list so they load with the code they
concern rather than in every session. Same rules apply: append a new one here when it
belongs to this area.

- **Validating ad routing against hand-typed Sheet rows** — Meta's own Lead Ads to Sheets integration writes **prefixed** ids (`ad_id` = `ag:52552654771940`, `form_id` = `f:…`, `adset_id` = `as:…`, `campaign_id` = `c:…`, phone `p:+447…`), but a QA row you type yourself carries bare numerics, so the prefix is invisible until real traffic arrives. `loadAdTemplates` keys on `/^\d+$/` and matches exactly, and an unknown ad id is a **legitimate fallback rather than an error**, so a miss produces no log, no failed row and a perfectly ordinary lead — just on the wrong offer. On 9 Nov 2026 that routed three live leads to the generic template, one of them from the £49 ad, which also lost the upfront charge by handing them the pay-at-end journey. Closed by stripping `ag:` in `loadAdTemplates` plus the n8n mapping; an unplaceable id is now logged. **Do instead:** for any Sheet-driven field, read a **real** row's raw value before trusting a QA row, and treat a silent fallback branch as the thing most likely to be hiding a mapping bug.

- **Putting a money figure in a calculator or estimate URL** — it reads as the obvious way to prefill and it breaks a *published* promise. `fbq` sends the full document URL in its PageView payload and [app/cookie-policy/page.tsx](../../app/cookie-policy/page.tsx) states Meta "never receives your income, your CIS deductions, or any refund estimate", so `?monthly=3000` silently makes that copy false on the one page most likely to be loaded with the Pixel active. [lib/calculator/resume.ts](../../lib/calculator/resume.ts) says so in its header, which is why figures live in `sessionStorage` behind a no-PII allow-list and the URL carries only a coarse step token. `clampStep` also actively refuses cold-load deep links, so a figure-bearing URL would not have worked reliably even setting the privacy problem aside. Resolve the figure **server-side from an opaque token** instead — that is what `/estimate/[token]` exists to do.

- **Storing a gross or annual figure as `capture.monthly_pay_net_cis`** — see the section above. `annualGrossFromMonthlyNet` will multiply whatever it is given by 12 and divide it by 0.8 (Aaron's ruling of 4 Sep 2026; it was × 1.2 before), so a wrong reading of this answer produces a refund ~25% or ~15× too big with nothing reporting an error. The capture answer's question id and unit spell out "as received, net of CIS, one month".

- **Writing a `leads` row from anywhere that doesn't set `tax_year`** — it is NOT NULL with **no default** since [20260812120000](../../supabase/migrations/20260812120000_leads_tax_year_not_null.sql), so an insert that omits it doesn't get a fallback, it *fails*. `Lead` makes that a compile error for anything going through `LeadStore`, but the importer bypasses the store and writes columns by hand (that's how it omitted the column for years), and so would any future ops script or ad-hoc SQL — the same seam that produced the 28 unattributable-consent rows. At capture the failure is silent-ish and expensive: a 500 rendered to the subbie as "Could not save your details" on a correctly filled form. **Do not "fix" it by adding a column default** — that reinstates the accepted-then-unworkable lead the constraint exists to prevent; set the year explicitly, and if you genuinely have no answer, use `TAX_YEAR` and say in a comment that it's an assumption.

- **Reading "one lead per email" (15 Sep 2026) as a property of the DATA, or of every writer** — it is a property of **one code path**, and the other two are unchanged. `leads.email` has no unique constraint in any migration and `SupabaseLeadStore.save` is still a plain `.insert`, so nothing in the database enforces this and nothing stops a second row appearing. Which writer you are in decides the answer:

  | Writer | Looks the address up first? |
  | --- | --- |
  | `POST /api/leads` (web capture, the calculator's capture step) | **yes**, `findLeadByEmail` before the insert |
  | `POST /api/leads/from-lead-form` → `runLeadFormIntake` ([lib/lead-form/intake.ts](../../lib/lead-form/intake.ts)) | **no** — it calls `getLeadStore().save()` directly; its only idempotency is the partial unique index on `consent_evidence_ref`, which dedupes a **retry of the same Meta leadgen id**, not an address |
  | `scripts/import-lead-cohort.ts` | **no** — its skip/adopt/insert matching is scoped on `campaign`, not on email alone |

  So the same person filling in the Facebook lead form and then the calculator still gets **two `leads` rows**, and two rows already exist in live data from the imported cohorts. On any such pair the **older live 90-day token stays open and unreachable**: `findActiveTokenForLead` takes only the most recently created row, and `revokeUploadLink` is keyed on a single lead id, so revoking the lead a returning subbie now resolves to leaves the twin's token working. A reader who assumes the address is unique will under-scope a revocation or a data request and believe a door is shut that is not. **Do instead:** before claiming a token is revoked or a subject's data is accounted for, query for sibling `leads` rows on the address rather than trusting the one in hand; and treat deduplicating the existing rows, closing the tokens they carry, and extending the lookup to the other two writers as three separate pieces of work, none of which this stage did.

- **Treating `escapeForIlike`'s backslash-escape of `%`/`_`/`\` as a complete answer to PostgREST wildcards** — `*` is a fourth metacharacter PostgREST itself understands as a friendlier spelling of `%`, and it rewrites `*` to `%` **before** Postgres ever sees the pattern, so `\*` is rewritten right along with it: escaping cannot touch it, only dropping it first can. This was missed for months on the stated grounds that `escapeForIlike`'s only caller passed a verified session's own email — reasoning that went void the moment `findLeadByEmail` (Stage 2, this section) reused the same helper on an **unauthenticated** POST body: `*@*.*` became `ilike '%@%.%'`, and with `order("created_at", desc).limit(1)` resolved to the newest lead in the table, disclosing a stranger's masked mobile and texting them that stranger's journey link. **Do instead:** fixed at the source in `escapeForIlike` (commit `99d5ee0`), which now strips `*` before backslash-escaping the other three — never add a second ilike-escaping helper without checking whether its caller sits behind PostgREST, and never assume an escaping helper's original threat model still holds once it gets a second, less-trusted caller.

- **Assuming a returning subbie's freshly typed monthly figure is stored, or that it chooses the link** — it is discarded, and deliberately. The link is chosen from the latest stored `capture.monthly_pay_net_cis` answer, because [lib/estimate/store.ts](../../lib/estimate/store.ts) resolves the estimate from that submission: choosing on an unstored figure would send them to an estimate page that renders nothing. A returning lead without a stored figure gets the UPLOAD link. **Do instead:** if the newly typed figure should win, append a new capture submission for that lead and decide explicitly whether a returning unauthenticated caller may replace the earlier answer.



- **Reading `leads.source` as the campaign (or as the calculator slug) without checking which writer made the row** — it used to be *both*: the web capture wrote the slug, the importer wrote the campaign name, so the column's own `COMMENT` was a false statement for every production row and a `group by source` mixed two vocabularies. Since [20260730130000](supabase/migrations/20260730130000_split_lead_campaign_from_source.sql) they're split — `source` = journey (slug \| `'meta_lead_ads'`), `campaign` = cohort name. Query `campaign` for cohort reporting, and never re-fold one into the other: the importer's adopt path scopes email matching on `campaign`, so collapsing them would let one Meta cohort's export adopt another's rows (and, on a live run against unstamped rows, insert duplicates instead).

## Lead capture, WhatsApp consent and erasure — full narrative

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026 (it was 2× the memory-file size warning).
> The invariants and current states stay in CLAUDE.md's **Lead Capture** section; the mechanism,
> the endpoint detail and the decision history live here.

Persistence is behind [lib/leads/store.ts](lib/leads/store.ts) `LeadStore` — Supabase-backed when configured,
otherwise an in-memory stub; call sites never branch on the implementation. **Both require `consent`, and both require a `taxYear`** — `leads.tax_year` is NOT NULL with **no default** (12 Aug 2026), required on the `Lead` type, and validated against `TAX_YEAR_OPTIONS` at `/api/leads` (400, not a failed insert). It stays out of the estimate, which is always computed on the signed-off 2025/26 rates, but it decides which year's rules a claim runs under downstream, so a lead without one couldn't be worked.
Consent *provenance* is recorded too, because `consent = true` alone can't be defended under UK GDPR Art. 7(1):
`leads.consent_method` is **server-determined and never read from a request body**, and cohort imports go
through a script that **refuses to run without the provenance arguments**.

**One lead-form answer drives a customer-facing estimate: `capture.monthly_pay_net_cis` in
`question_submissions`.** The old Facebook-form answer columns were removed; a bad value
here becomes **a number we advertised at somebody**. It is **pay as received, net of CIS, for one
month** — `annualGrossFromMonthlyNet` multiplies it by 12 and divides by 0.8 (Aaron's
ruling of 4 Sep 2026; it was × 1.2 before), so a gross figure stored there is grossed up
twice (~25% too big) and an annual one is multiplied by 12 again (~15× too big), both
plausible on screen and neither reporting an error. `POST /api/leads/from-lead-form`
takes it as `monthlyPay` (and, unlike `mobile`, **accepts a JSON number** — a numeric money
cell has lost nothing, whereas a numeric phone cell has already lost its leading `+` to
Sheets' formula parsing). `runLeadFormIntake` sends ordinary outcomes to
`/upload/<token>/documents` and out-of-scope or no-refund outcomes to the
explanatory `/estimate/<token>` gate.

⚠️ **A MONEY FIGURE CANNOT GO IN A URL, and `/estimate/[token]` exists because of it.** The
Meta Pixel reads the full document URL on page load and [/cookie-policy](app/cookie-policy/page.tsx)
promises Meta "never receives your income, your CIS deductions, or any refund estimate", so
`?monthly=3000` would silently falsify published copy — see the header of
[lib/calculator/resume.ts](lib/calculator/resume.ts), and `clampStep`, which refuses cold-load
deep links anyway. The URL carries an **opaque token** and the figure is resolved server-side.
It is the **same** token as the upload link (via `findLeadForUnexpiredToken`, which ignores
`submitted_at`, so it keeps working after they upload): a second minted token would be a door
revocation does not close. The Pixel is deliberately **not** suppressed on that page — the
campaign's conversion measurement runs through it, and a token is none of the three things we
promised Meta would never get.

**WhatsApp is one of the channels named in the main consent statement, not a separate
opt-in.** An earlier design asked a second, optional checkbox; it was replaced on 26 Aug
2026 after Gabriel asked whether leads could be forced to tick it — they can't (UK GDPR
Art. 7(4): consent gating the service is not freely given; Recital 32 rules out
pre-ticking). `WEB_CONSENT_STATEMENT` ([config/consent-statements.ts](config/consent-statements.ts))
now names WhatsApp alongside phone, text and email as a channel for the service already
being asked for, so `leads.whatsapp_opt_in` is set `true` server-side on every successful
web capture — the client cannot suppress it. It is still **nullable, three-state, and the
LIVE permission state rather than a capture-time answer**: `NULL` means *never asked under
this statement* — the rows that predate the bump, and every import — and must stay
distinguishable from a `false` that means *withdrawn* via some future STOP or staff
action. `POST /api/admin/whatsapp/send` refuses **only** an explicit `false` (403
`whatsapp_opt_in_declined`, audited as `denied`) — that guard is **unchanged** by this
redesign, since it never needed to know *why* a lead is `true` or `null`, only whether
either is `false` — and it is scoped to **WhatsApp only**, since the main consent
statement covers every channel it names, so a WhatsApp refusal must never block an SMS.
The lookup resolves every row matching **either** the supplied `leadId` **or** the
normalised phone number, and **a recorded decline on any matched row wins** over an
ambiguous match — the two failure modes aren't symmetric, since wrongly refusing costs a
visible, escalatable blocked message, while wrongly sending to someone who declined is an
unrecoverable breach.

✅ **STOP/opt-out handling IS NOW BUILT** (1 Sep 2026) — this used to read "nothing in the
inbound webhook honours a later no", and that is no longer true. `POST /api/twilio/incoming`
classifies the body through [lib/whatsapp/opt-out.ts](lib/whatsapp/opt-out.ts) and applies it
via [lib/whatsapp/apply-opt-out.ts](lib/whatsapp/apply-opt-out.ts): STOP writes `false` to
**every** lead row matching the number (duplicates are normal, and the send guard's
decline-wins rule is why one row is not enough), START lifts an explicit `false`, and the
sender gets one confirmation — free-form, needing no template, because they just messaged us
so the 24h window is open by definition. `whatsapp_consent_events` is the append-only
history. Four things worth knowing before changing any of it:
- **The match is the WHOLE message, never a substring.** "stop by tomorrow with the forms"
  must not unsubscribe anyone. `YES` is deliberately absent from the START words, though
  Twilio's canonical list includes it: a "yes" to an unrelated question would manufacture a
  consent record on a row nobody ever asked.
- **START never promotes a `null` row to `true`.** `true` means "agreed to
  `WEB_CONSENT_STATEMENT`", and someone typing START has never seen that wording. `null`
  already permits sending, so the promotion buys nothing and costs the column its honesty.
- **`whatsapp_consent_events` is the SUPPRESSION record too**, read by number in
  `whatsAppOptInFor`, so a STOP from a number with **no lead row** still refuses a send —
  without it that case resolves to `undefined`, which allows. It is `retain` in the erasure
  map for the same reason: deleting it would forget the refusal and the next import would
  message them again, so the erasure itself would cause the breach.
- **Scope is WhatsApp only, and a STOP over SMS is STILL not honoured.** The SMS send path
  has no opt-out check at all. That is a real remaining gap, deliberately left rather than
  overlooked — `leads.whatsapp_opt_in` governs one channel, and treating an SMS STOP as a
  WhatsApp withdrawal would withdraw a permission the subbie never withdrew.

Staff can change a recorded value too, via `PATCH /api/admin/leads/[id]/whatsapp-opt-in` and
the control on the lead detail page (audited as `whatsapp_opt_in_changed`). It takes a strict
boolean: there is **no route back to `null`**, because "never asked" is a fact about the past
and cannot be restored by picking it from a menu.

**Still not built:** consent **withdrawal** and data **erasure** — the privacy page promises both and there is no mechanism that
deletes anything (see [docs/consent-withdrawal.md](docs/consent-withdrawal.md)). What *does* exist, since
13 Aug 2026, is [lib/privacy/erasure-map.ts](lib/privacy/erasure-map.ts): a pure, tested declaration of
every store holding lead data and what must happen to each. **It deletes nothing** — it is the reviewable
policy the eventual mechanism has to implement, and it exists because the obvious implementation (delete
the `leads` row, let the cascades run) **reports success while leaving data behind**: three tables are
`ON DELETE SET NULL` so their rows survive orphaned (including `whatsapp_messages`' free-text bodies),
six carry `lead_id` with **no FK at all** (including `parsed_statements`, the full parsed transaction
set, and `parsed_cis_statements`, the same position for a CIS submission's figures), and Storage objects are referenced **by path**, so no row delete has ever removed an uploaded
statement. The opposite error is equally real and equally pinned by test: `admin_audit_log` and
`payments` **must survive** under Art. 17(3)(b)/(e).
