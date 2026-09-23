# Where the signup gate sits in the funnel — decision

Closes the `(b)` half of the Things task "Decide where in the funnel the signup gate sits"
(`JrFbHX5sSkQrhkqyif5JPb`, project *Self-filing engine*, deadline 28 Aug 2026). The `(a)`
half — whether Google exists — left that task on 13 Aug and was built separately.

Parked for further discussion in the 3 Aug 2026 sync as a decision to reach **with Rich**.
What follows is the interim position taken in-house because it changes nothing and because
today (24 Aug) is the day the campaign switches on, plus the pre-committed rule that lets the
batch of ten settle the rest without a fresh argument, plus the one part that is genuinely
Rich's and is put to him rather than decided here.

## The three flows Rich wanted tested

1. Gate the calculator at the very start.
2. Gate it halfway through, once the user is invested.
3. Leave it optional, but warn clearly after about three questions that progress will be lost
   without registering.

**None of them describes where the gate sits today**, which is why this had to start with the
shipped funnel rather than with the options.

## Where the gate actually sits today

```
/[slug]  anonymous calculator
   input  ──►  result                      sessionStorage only; tab-scoped
   │
   ├─► vat gate (£90k) / region gate (Scotland)   refuse, no lead
   │
   ▼
CaptureStep     name, mobile, email, consent, tax year  ──►  `leads` row
   ▼                                                        (email NEVER verified)
                account + 90-day upload token provisioned server-side, AFTER the insert
                (provisionCapturedLead, app/api/leads → lib/leads/provision.ts, 7 Sep 2026;
                TTL is UPLOAD_TOKEN_TTL_HOURS = 2160 in config/uploads.ts)
DoneStep        "Email me a sign-in link →"  POSTs /api/upload/sign-in-link, no navigation
   ▼                                                        ── OPTIONAL, no wall
/signup         still exists as a door (magic link, shouldCreateUser: true │ Continue with
                Google), but is NO LONGER how a web capture gets an account — capture does
   ▼
/dashboard      getCurrentProfile() or redirect /login
   ▼            findAdoptableCases(VERIFIED session email) matched against `leads.email`
questions  ──►  authorise  ──►  charge
```

The gate is a **soft, optional prompt after capture**, at the point where the account buys
something concrete (sending statements). Everything past capture is already account-scoped and
always was. So the status quo is closest to Rich's option 3, minus its warning clause.

## Decision

1. **The gate stays exactly where it is for the batch of ten** — optional, immediately after
   capture, framed as the way to send statements. No change to gate position ships before the
   campaign runs.
2. **The edit surface is ACCOUNT-scoped**, not anonymous-session-scoped. This is the answer the
   two downstream tasks were waiting on and it does not depend on the batch — see below.
3. **The batch settles the rest against the pre-committed rule below**, not against a re-run of
   the same debate once numbers exist.
4. **One question goes to Rich** — the verified-email argument, which is stronger than the case
   he made and is the only real reason to gate early. It is not a reason to move this week.

## Why the position is not moved before traffic

### The gate has never been exercised by a real customer — not once

Read off quibo-live today (24 Aug 2026):

| | count | what it actually is |
| --- | --- | --- |
| `leads` | 33 | 28 `first-20-free`, 3 `internal`, 2 from the 21 Aug rehearsal |
| `auth.users` | 9 | **all nine are staff, the two ABLM accountants, or a Gabriel test address** |
| accounts via Google | **0** | every account is `provider: email` |
| `events` | 21 | 11 `calc_done`, 5 `lead_captured`, 3 `file_help_opened`, 1 each box-guide / prepared-return |
| `return_authorisations` | 1 | the 21 Aug rehearsal |
| `payments` | 1 | the 21 Aug rehearsal |

Two things follow, and the second is the one that matters.

**The 28 real leads never reached the gate.** They are the July Meta cohort, **CSV-imported**,
so they never saw the calculator and were never offered an account. `0/28` is therefore *not*
evidence that the optional gate fails — it is evidence those leads were never asked. Reading it
as a conversion rate would condemn a step nobody has taken.

**So no position has a baseline.** Every account on the system was created by someone who
already knew what Quibo was. Choosing between three gate positions today means choosing on zero
observations of a stranger at that step.

> ⚠️ `payments` and `return_authorisations` are **no longer 0 rows** — CLAUDE.md,
> [docs/stripe-go-live.md](stripe-go-live.md) and [docs/facebook-batch-readiness.md](facebook-batch-readiness.md)
> all still say `payments` is 0. Both rows are the 21 Aug rehearsal against
> `gabriel.gueringg+rehearsal@gmail.com`. The first *real* paid customer is still ahead of us, so
> the conclusion those docs draw survives — but anyone counting the batch off a raw
> `count(*) from payments` now starts at 1 and will over-report by one customer.

### Option 1 was the only option we could not measure — and this is why the counter exists

When this decision was taken, `page_view` was declared in the `TrackEvent` union with **no call
site anywhere in the app**, so we held no first-party count of landing-page visits. A gate at the
very start is judged by exactly one number — how many arrivals it turns away — and that number was
not computable. Shipping option 1 then would have cost leads *and* produced no evidence about
whether the cost was worth paying.

⚠️ **That premise no longer holds — do not quote the paragraph above as the state of the code.**
The call site landed the same day, precisely because of this argument: `page_view` fires from
[components/analytics/PageView.tsx](../components/analytics/PageView.tsx), mounted in
`TradeCalculatorPage` — see
[Minimum instrumentation](#minimum-instrumentation-for-the-batch-to-answer-any-of-this) below,
which records it as built. Two things it does **not** change. The decision stands: option 1 stays
unshipped on the two arguments below, neither of which ever depended on measurability. And the
counter only runs **forward** — `page_view` is not backfillable, so it can judge a gate we
introduce from here on, and says nothing about the arrivals that preceded the deploy.

### The permissive position is the only one that yields data about the others

Position 3 lets the whole funnel run and exposes every step. Position 1 truncates it: everyone
who would have completed an estimate and *then* declined to register becomes indistinguishable
from everyone who bounced on the ad itself. Run the permissive variant first and the restrictive
ones can be judged against it; run a restrictive one first and nothing can.

### The lead-volume argument stands unopposed

Lead volume is the scarce input, the batch stops at £100 of spend, and the last campaign got 30
leads at under £10 each and followed through on **one** — the leak was **downstream** of
capture. Moving the gate *up* the funnel spends the scarce input to address the half that was
not leaking.

## The warning clause is dropped, because it has nothing to attach to

Option 3 asks for a warning "after about three questions that progress will be lost without
registering". In the shipped funnel:

- the calculator asks essentially **one** figure before showing the estimate (plus optional
  advanced fields) — there are no three anonymous questions to warn during;
- anonymous progress **already survives within the tab** — `Calculator.tsx` mirrors the submitted
  figures into `sessionStorage` and "Edit my numbers" round-trips them;
- the genuinely multi-question stage, `/dashboard/questions`, is **already behind the account**
  and always has been.

What *is* true is that closing the tab loses the pre-capture figures. That is one figure,
re-enterable in seconds — not the data loss the clause was written to prevent. Implementing the
warning as specified would mean interrupting a one-question form to warn about losing one
number. Dropped deliberately, not overlooked.

## Why the edit surface is account-scoped — and why that did not need the batch

The Things note has this decision *ordering* `4FkzmDmfDqrtDHsqmqC3Cc` (unsaved-changes guard)
and `DtwAaW9zEYsqP9ocmNYLRf` (go back and edit), because both depend on whether the edit surface
is anonymous-session-scoped or account-scoped. **That coupling turns out to be false, and it was
holding both tasks on a decision only live traffic can make.**

The scope is account-scoped under **all three** of Rich's options, because all three put the
account before the stage where editing matters:

- `sessionStorage` is **tab-scoped**. It cannot deliver "reach any earlier answer" across
  sessions under any gate position — that is a property of the store, not of the funnel.
- The durable stores are the `leads` row and the server-side live-question answers, both already
  reached only through a verified session.
- Rich's own stated reason for wanting the gate — *"progress persists across pages and
  sessions"* — is satisfied only by account scope. He and the architecture agree here.

So both downstream tasks are unblocked now. The only anonymous edit surface is the calculator
input step, which already round-trips its figures and needs nothing from this decision.

## Pre-committed decision rule for the batch of ten

> ⚠️ **VOID AS OF 7 SEP 2026 — READ BEFORE RUNNING `read:signup-batch` AGAINST THIS RULE.**
> The metric below is **capture → account**, and it stopped measuring subbie intent the day
> web capture started provisioning the account itself: `POST /api/leads` calls
> `provisionCapturedLead` unconditionally on `result.ok && result.id`
> ([app/api/leads/route.ts](../app/api/leads/route.ts)), with no subbie action in between —
> so an account now exists for essentially every successful capture, whether or not anyone
> wanted one. Reading this rule's percentage now will show something near 100% regardless of
> intent, and comparing it to a pre-7-Sep batch measures the code change, not behaviour. The
> surviving intent signal is **`account_prompt_shown` → `account_prompt_clicked`** — ⚠️ **but
> Stage 1 (14 Sep 2026) deleted that pair's only producer** (`DoneStep`, gated on
> `signInCtaDrawn` in the now-deleted `components/Calculator.tsx` machinery — accounts enabled,
> account actually provisioned, a live upload token — so `shown` only fired when the sign-in-link
> CTA was genuinely drawn). Both events will read `0` until a later stage re-instruments the
> equivalent screen; see item 2 below. **This rule needs re-deciding by a human
> before the next batch is read** — it is not mine to redefine, only to flag as undermined.

Denominator: **leads captured during the batch** (`lead_captured` events, not the imported
cohort). Metric: **an account created against that lead's email inside its reminder window**.
Committed before the data exists, so the batch settles the question instead of reopening it.

| Capture → account | Reading | What ships next |
| --- | --- | --- |
| **≥ 60%** | The optional gate is not the constraint | Keep position 3. Spend the next effort on the downstream leak, which is where the last campaign died |
| **30–60%** | Leaking but usable | Trial **option 2** on the *next* batch as a genuine A/B — require the account to see the number. Not before; one batch cannot A/B three variants |
| **< 30%** | The account step *is* the leak | Two fixes point opposite ways — gate earlier so the account is the price of the estimate, or take the account off the critical path entirely and accept statements through the tokenised upload link, which already exists and already carries a bank-statement door. Choose by **why** they dropped, from the reminder replies, not by the number |
| **0 of 10** | Do **not** read this as a gate-position result | Suspect the front door. Deliverability was measured 17 Aug as "volume passes, Outlook junking does not" — no gate position survives an undelivered magic link. Fix delivery, re-run the batch |

**Ten signups cannot A/B three flows.** The batch is a single-arm measurement of the position
we ship. Anyone proposing to split ten leads across three variants should be shown this line.

## Minimum instrumentation for the batch to answer any of this

✅ **BOTH EVENTS ARE NOW BUILT** (24 Aug 2026, same day as this record). The rule above was
unreadable without them, so they landed immediately rather than being left as a follow-up.

1. ✅ **A `page_view` call site** — [components/analytics/PageView.tsx](../components/analytics/PageView.tsx),
   mounted in `TradeCalculatorPage` so it covers the canonical trade page and the town variant,
   and **nowhere else**: this is the denominator for cost-per-visit, and counting `/about`,
   `/privacy`, `/login` and the admin shell would inflate it and silently deflate every rate
   computed against it. It passes **no session id at all** — `track()` resolves one, and only
   mints a cookie for it where analytics consent has been given (the two-cookie split of
   24 Aug 2026; see [.claude/rules/analytics-events.md](../.claude/rules/analytics-events.md)).
   This fires on a cold landing page at the exact moment a visitor may be about to reject
   analytics, so it must never be the thing that stores an identifier. Consequence for whoever
   reads these rows: **count them, and join them only where `sessionKnown` is true.** On a
   landing page most visitors have not accepted, so most rows here are unjoinable by design —
   deriving "distinct visitors" from these ids without filtering on that flag would badly
   over-count.
2. ⚠️ **`account_prompt_shown` / `account_prompt_clicked`** — **NO PRODUCER since Stage 1 (14 Sep
   2026).** `DoneStep` and the rest of the calculator's ending were deleted, and `DoneStep` was
   what drew the CTA and fired both events (via `Calculator.tsx`'s `goToDone()` door, described
   below as it worked before the deletion). `read:signup-batch` will print `0` for both from now
   until a later stage re-instruments the equivalent screen — that is this gap working as
   intended (see [lib/analytics/track.ts](../lib/analytics/track.ts)'s comment on
   `account_prompt_shown`), not a broken read. The rest of this item is kept as the historical
   design for whoever rebuilds it. It fired on the **transition** into the done screen through the single
   `goToDone()` door, **not** on rendering it: a restore fires nothing, because the restore
   effect's contract is that events record what a subbie did rather than what we re-rendered,
   and a shown-event keyed on render would inflate this by one per refresh. It is de-duplicated
   per calculator session (the `filing_route_chosen` precedent), and it stays silent when
   accounts are dark, since recording a "shown" with no CTA rendered would count visitors as
   having declined an offer never made. **Implementation, updated 7 Sep 2026:** `accountsEnabled`
   was the whole condition when the CTA had one; DoneStep's CTA now needs THREE (accounts
   enabled, an account actually provisioned, a live upload token), and `shown` is gated on all
   three via `signInCtaDrawn` in `components/Calculator.tsx` — the principle above is unchanged,
   only the condition it is checked against. Two ways `accountReady` reads false with accounts
   lit: a reload (the token and the flag are deliberately not persisted — the token is a
   credential) and a provisioning failure. The second is the one that would distort the metric
   hardest, since a GoTrue outage inflates the `shown` denominator at exactly the hours it is
   also suppressing the real clicks that denominator is compared against. `clicked` fires on the
   click — intent to register, not a completed signup. It no longer precedes a `/signup` page
   load: since 7 Sep 2026 the button POSTs to `/api/upload/sign-in-link` in place rather than
   navigating away, so the reason `keepalive` used to matter here (surviving the navigation) no
   longer applies — `track()` still sets it unconditionally, as on every call.
3. **Nothing needed for the account count itself** — join `lead_captured`'s email to
   `auth.users` by email, exactly as `findAdoptableCases` already does. Record
   `raw_app_meta_data->>'provider'` while doing it: that makes Rich's "Google is less effort"
   claim testable for free, against magic link, on real strangers.

⚠️ **These count from the moment they deployed, not from when the ads switched on.** Neither
number can be backfilled, so a batch that started before the deploy has a partial denominator —
report the window, not a flat rate.

## For Rich — the argument for gating early that is stronger than the one he made

Rich's case was effort, deliverability and persistence. The strongest argument is one he did not
use: **option 1 is the only position that yields a *verified* email before a `leads` row
exists.**

`leads.email` is typed at capture and never verified. `lib/live-questions/adopt.ts` documents the
consequence in caps: adoption binds a signed-in customer to cases by email match, so one
mistyped address that happens to belong to a real person shows that person a stranger's name,
phone, figures and bank statements. It is documented as **accepted, with `maskName` as a
mitigation rather than a fix** — its job is to turn a silent disclosure into a deliberate false
claim by whoever clicks through the interstitial.

Gating at the top would close that hole rather than mitigate it. That is a real product
argument, and it is why option 1 should not be dismissed on lead volume alone.

It is still not a reason to move the gate **this week**. The disclosure needs a collision between
a mistyped address and a real person who later signs up; across ten leads that is negligible.
It scales with volume — so it is precisely a question for *after* the batch, when volume is what
is being decided. Put it to Rich in those terms: not "should we gate early", but "the early gate
buys a verified address, and here is the hole that closes once we are past ten leads a week".

## Flagged while establishing the above — neither is this task's to fix

- **Google is live in both environments and has never been used by a single account.**
  `GOOGLE_AUTH_ENABLED` is `"true"` at [wrangler.jsonc](../wrangler.jsonc):128 (production) and
  :338 (preview), the button is mounted on `/login` and `/signup` — and all nine live accounts
  are `provider: email`. The 21 Aug rehearsal went through the magic link, so the OAuth path is
  unproven end-to-end by anyone. Ads switch on today and Rich's case rests on Google being the
  low-friction door; if the redirect allow-list or the consent screen is wrong it fails silently
  on the first stranger. Worth one manual sign-in from a clean browser profile before spend
  starts — a throwaway profile is also the only way to test it honestly, since a magic link needs
  the same browser profile that requested it.
- **A NULL-cohort lead appeared on 21 Aug**, three days after the backfill that CLAUDE.md
  records as leaving "nothing NULL", and it is the rehearsal's *first* attempt
  (`gabriel.gueringg@gmail.com`, 20:03) — a second attempt followed 13 minutes later under
  `+rehearsal` and did get `first-20`. CLAUDE.md argues NULL "is not a resting state" because
  `resolveCohortForLead` assigns one to any lead lacking it. A NULL row three days later means
  some path reaches a `leads` insert without that call. Harmless today — NULL is unchargeable
  because `isBillingEligible` enumerates priced cohorts — but the reasoning behind that safety
  claim needs re-checking, and a new lead stuck at NULL is a lead nobody bills.
