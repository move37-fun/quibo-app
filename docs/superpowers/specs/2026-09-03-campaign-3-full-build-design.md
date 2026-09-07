# Campaign 3 — the full build, calculator first

**Date:** 2026-09-03
**Source:** call with Rich Allen and James Barlow, 2026-09-02 17:07 CEST (1h09m).
Transcript and Gemini notes: `Call with Rich - 2026_09_02 17_07 CEST - Notes by Gemini.md`.
**Status:** approved by Gabriel 2026-09-03.
**Supersedes:** the partial-launch plan agreed earlier in the same call, and the
scope decided on 2026-08-28 (`2026-08-28-facebook-lead-form-automation-design.md`),
which parked AI parse and categorise.

---

## 1. The decision

Build the **whole customer journey through to payment** and launch campaign 3 on
**Monday 14 September 2026**, with the build complete by **Friday 11 September**.

The call opened on a much smaller plan — ship only the upload link, let Aaron review
documents by hand, no dashboard, no questions — and Rich killed it at 01:01:50:

> "It's a new plan. New plan is we're not aiming for Friday or tomorrow anymore.
> We're aiming for next week as you originally said so we can get it done properly
> because it's not making sense to do half of it."

His reasoning was that the build happens anyway while the ad data comes back, so a
partial launch buys nothing:

> "By the time we got the Facebook test, you'll have already have it built anyway.
> [...] We're too close to finishing it."

⚠️ **Gemini's notes list both plans as "Aligned" decisions.** They contradict each
other. The full build is the one that survived.

### What this changes about 2026-08-28

That meeting parked AI parse and categorise to free effort for the campaign flow.
The parking is **reversed**, because the campaign flow now depends on it: Rich's
requirement is a journey that reaches payment with no member of staff in it.

> "Let's just get it so you're happy with it. The whole flow's there. The AI is
> working. Even if it's not great, as long as it's working, so we can go through a
> payment and then we can test it properly." — 01:02:36

The unpark conditions recorded on `Ms9HbPrPEdxzNvthNek7fi` were volume-based
("the campaign is converting", "volume makes the click the bottleneck") and were
measured as unmet on 2026-09-02. They are now moot: this is a **product decision**,
not a volume threshold. Do not re-apply the volume test.

## 2. Non-goals

- **The bank feed aggregator.** Explicitly out — "just assume we can't get them".
  Plaid stays dark; `BANK_FEED_ENABLED` stays false. Manual upload is the intake.
- **Scale.** Volume is deliberately capped at roughly £100 of spend, expecting one
  or two signups, and the ads go off once a couple convert: "you're not going to
  overload Aaron with work." Throughput, rate-limit tuning and queueing are not
  goals; journey completeness is.
- **Payment moved earlier.** Gabriel proposed a flat fee taken upfront. Rich
  rejected it — "I don't think anyone would pay for something straight off Facebook
  cuz it could be an entire scam." Payment stays at handover, on the published
  £49/£99 bands.
- **Multi-year claims.** One year only for a first claim: "just one year the first
  time [...] then you do a second repayment if they want to do the other three
  years." This aligns with the single tax year we hold signed-off figures for.
- **Credit-card statements.** Deferred — see §5.

## 3. The journey

Money before documents. Rich's core point, made six times in different words:

> "They need to see that two to three grand before they upload the CIS statements."

### Before

```
Facebook ad → trade landing page → multi-step calculator → result → capture
            → upload link → documents → sign-in link → questions → payment
```

Campaign 2 sent roughly 1,000 page views into that and produced almost no
calculator completions. Rich's diagnosis, on being shown the page they actually
landed on: "It's got nothing about money [...] average money back or anything else."

### After

```
Facebook Instant Form  (name, email, phone, + monthly earnings)
        ↓
WhatsApp template      "Hi James, you may be owed £2,375"  + link
        ↓
Estimate page          already knows their number; range on screen
        ↓
Account moment         explicit "your progress is saved"
        ↓
CIS statements → bank statements → questions → payment
```

The account already exists — `runLeadFormIntake` pre-creates it — so this is a
matter of *telling* the subbie, not of building signup. See decision 4.

## 4. Decisions

### Decision 1 — one input, everywhere, and it is monthly

The calculator asks **one question: "What do you usually get paid each month?"**

> "You only need one question here. You have the headline about the most clients
> claim what — what's your average? What do you usually get paid monthly?
> Something simple word and they'll put three grand." — 00:22:18

**This is smaller than it appears.** `InputStep.tsx:80` already asks a single
required money field; the other five money fields already sit behind the collapsed
"Know your numbers? Add them" disclosure. What changes:

- the primary field moves from **annual paid-before-CIS** to **monthly**, with a
  gross-up derivation that does not currently exist anywhere in the engine;
- the region `<Select>` (`InputStep.tsx:132`) comes out — see decision 2;
- the tax-year `<Select>` comes out of the estimate step. It is capture-only and
  never affects the estimate, and Rich's instruction was "just assume it's this
  year". ⚠️ It cannot simply be dropped: `leads.tax_year` is **NOT NULL with no
  default** and is validated against `TAX_YEAR_OPTIONS` at `/api/leads` (a 400, not
  a failed insert). Whatever removes the question must supply the year server-side —
  check what `POST /api/leads/from-lead-form` already does, since the
  `leads_tax_year_source` migration of 2026-08-28 suggests this path is handled;
- the five optional money fields move to **after** the result, as refinement.

The 55 published town pages and the trade pages render the same `Calculator`
component with `trade` passed as a **prop** (`Calculator.tsx:45`), resolved from the
route slug by `tradeIdFromSlug` — the homepage trade cards merely link into those
routes. So the trade is never asked for in any case, and these pages inherit the
change with **no per-page work** while `TRADE_EXPENSE_RATES` keeps working. The optional free-text
"What's your trade?" at capture (`CaptureStep.tsx:256`) is unaffected.

**The gross-up factor is an open question for Aaron** — see §6. Rich's arithmetic
adds 20% to the net figure (£3,000 → £3,600); the correct algebra divides by 0.8
(£3,000 → £3,750), because CIS is 20% *of gross*. Rich's version is the more
conservative of the two, which is the direction chosen deliberately with Aaron when
the estimate was lowered, but it should be a confirmed choice rather than a
rounding habit. It sets the headline refund figure in a paid advertisement.

### Decision 2 — no region question in the estimate; one on the SA100 form

The region question comes out of the estimate flow and everyone is treated as
rest-of-UK, which is also the existing default (`config/tax-rates.ts:105`).

> "You don't need England, Wales or Northern Ireland. I know Scotland's different,
> but most people are from England because all our ads are targeted there."
> — 00:23:07

This is defensible for an estimate: the output is explicitly a range carrying
"Estimate — confirm before you file", the ads target England, and Wales and NI match
rest-of-UK exactly.

**It is not defensible for a return, so the gate moves rather than disappearing.**
The region is asked once on the SA100 personal-details form, where the subbie is
already entering UTR, NI number, date of birth, address and bank details. One field
among ten costs nothing in the funnel Rich is shortening, and it is the only point
where the answer changes a real number.

Without it, `isSupportedTaxRegion` never sees a Scottish region, never refuses, and a
Scottish subbie receives an SA100 computed on the rest-of-UK band table that
reconciles perfectly and is wrong — and that is the document they sign and post.
Keeping one question also means re-adding the region properly later, as Gabriel
wants to, is a change to one form rather than an unpicking of the gate.

`SCOTTISH_RATES_SIGNED_OFF` stays `false`. Nothing here reopens Scotland.

### Decision 3 — prefill by opaque token, never by figure in the URL

The WhatsApp link carries an **opaque lead token**. The estimate page resolves the
subbie's declared monthly figure **server-side** from their `leads` row.

This exists because the obvious implementation is forbidden. `lib/calculator/resume.ts:1-17`:

> "a money figure in the query string would silently falsify published copy"

The cookie policy promises that Meta never receives income, CIS or estimate figures,
and the Pixel reads the URL on page load. So `?monthly=3000` would break a published
privacy promise for no gain. `clampStep` also actively refuses cold-load deep links,
so a figure-bearing URL would not have worked reliably regardless.

Requires: a new column on `leads` for the declared monthly earnings plus its
migration, and `POST /api/leads/from-lead-form` accepting and storing it (the route
exists and already validates and normalises the other four fields).

### Decision 4 — persistence is a copy problem, not a build problem

Rich's abandonment worry:

> "At no point during this entire process has anyone actually had to log into
> anything. So they might think, 'if I come back will this still be there?'"
> — 00:37:30

Gabriel raised a 20-minute magic-link expiry as the blocker. **That figure is
unverified and every written statement in the repo contradicts it** — three places
say roughly one hour (`app/api/upload/sign-in-link/route.ts:11`,
`components/upload/NextStepsPanel.tsx:34`, `docs/magic-link-signup-probe.md:250`),
and nothing in code sets any expiry: `supabase/config.toml` has no `[auth]` block, so
the lifetime is a Supabase dashboard setting. Confirm it there before designing
around it.

Two unaided "send me a new link" paths already exist and neither is admin-only: a
one-tap button on `/upload/[token]` (`POST /api/upload/sign-in-link`) and `/login`
with a resend cooldown.

So the work is: say so. An explicit account moment after the estimate, and WhatsApp
copy that tells the subbie their progress is saved and where to find the email.

### Decision 5 — expectation-setting copy is a deliverable, not a nicety

Rich was specific about the first message, and this is absent from Gemini's notes:

- the figure, personalised: "£2,375 is waiting for you";
- it takes about 30 minutes and is "not a five minute job";
- have the documents to hand, for the **April 2025 – April 2026** tax year;
- "check your junk email folder because we've sent you an email with login";
- do it sat down, not while scrolling.

His model for this is identity verification flows: "the first thing it says is only
do this when you've got your passport and things with you."

Follow-up templates on day 2 and day 3 already exist and are approved
(`statements_reminder_day2`, `statements_reminder_day3`). James owns the wording and
the variable list; Gabriel loads them into Twilio.

### Decision 6 — automatic parse and categorise, hooked at the store

The operator click comes out of the journey. Hook the trigger in
`lib/bank-statements/store.ts`, **where all three upload doors converge** — not on
the individual routes.

Bank statements have three doors: the calculator-session route, the token route
(`submit-by-token`, 47 links minted), and the signed-in dashboard route. Wiring
per-route has already produced exactly this bug once: `notifyOpsDocumentsReceived` is
called from only two of them, so the ops alert was silent for a signed-in customer
uploading from their own dashboard — the main self-serve path. Do not repeat the
shape.

Carry over from the parked task's research, which stands: caps, idempotency and
background execution, because this is the **first unbounded spend path in the
application** and nothing in the app rate limits anything today. Keep the admin
route as a fallback, so the human path is bypassed rather than removed.

`AI_PARSE_ENABLED` and `EXPENSE_CATEGORISE_ENABLED` are already set in production,
and `ANTHROPIC_API_KEY` is proven non-empty in both environments — but has **never
been exercised against a real parse in production**. The first real customer upload
is still the first proof the key works.

### Decision 7 — CIS parsing needs a route, not a library

`lib/statement-parse/cis-statement.ts` is complete, pure and tested —
`buildCisStatementPrompt`, `parseCisStatementResponse`, `reconcileCisStatement`, a
two-identity misread detector, and a specimen generator. It has **zero production
callers**: no parse route exists under `app/api/admin/cis-documents/` (only `link/`
and `revoke/`), and `app/admin/cis-documents/page.tsx` has no parse action.

So Gabriel's "almost set up, not connected" is exactly right. The work is the route
and its trigger, mirroring `app/api/admin/bank-statements/[batchId]/parse/route.ts`.

### Decision 8 — the KPI is per-step drop-off

Not document uploads. Gabriel proposed uploads as the KPI and Rich corrected him:

> "It's seeing how far they get on that journey [...] we want to track them at each
> page if we can so we know where they finish up." — 00:58:13

Step-level events for the new flow, plus a way to read the funnel.

## 5. Deferred, with reasons

**Credit-card statements.** New requirement from this call and absent from Gemini's
notes: "everyone uses credit cards here for everything" — fuel, materials. Aaron has
said the same thing before (`docs/bank-feed-application-pack.md:187`: "if they buy
materials on a credit card, that is where your exposure is, not the current
account").

Deferring is a judgement that the first one or two cases can be handled without it.
It is **not** a flag flip: the parser is structurally current-account shaped, it
reconciles `opening + Σin − Σout = closing` and **hard-refuses** any document without
both balances (`missing_balances`), and its only negative-figure allowance is for
overdrafts, not credit balances. Nothing in the upload pipeline has a notion of a
statement source type.

## 6. Questions for Aaron

Neither blocks the build.

1. **The gross-up factor** for turning declared monthly take-home into annual gross
   — see decision 1. This sets a figure shown in a paid advertisement.
2. **Credit-card statement treatment** under the cash basis, ahead of building
   support for them.

## 7. Sequencing, and what slips first

Release first, then build in funnel order.

The `develop → main` release is day one because it is already the oldest blocker: 16
squashed PRs and 8 migrations, and it carries the n8n sub-processor disclosure, which
the runbook treats as a hard gate before any real lead flows. It also puts £49/£99 on
production, and makes `public/whatsapp/what-to-send.png` reachable at `quibo.co.uk`,
without which the media-header WhatsApp template cannot even be submitted — Meta
fetches the image during review. Rich also asked for real links to click on Friday.

The alternative — build on staging and release once around 10 September — would put a
173-file, 8-migration unattended production deploy two days before launch and delay
Meta's approval clock. Rejected.

| # | Work | Depends on |
|---|---|---|
| 1 | Release `develop → main` + the four cutover steps | — |
| 2 | One-input calculator: monthly, gross-up, region out, optional fields after the result | 1 |
| 3 | Landing page — money in the headline, calculator above the fold | Rich/James copy |
| 4 | Prefilled estimate by opaque token; `leads` column + migration | 1, 2 |
| 5 | Facebook form gains the earnings question; new form + campaign | 4 |
| 6 | Automatic parse and categorise, hooked at the store layer | 1 |
| 7 | CIS parse route and trigger | 6 |
| 8 | Account-persistence and expectation-setting copy | 2 |
| 9 | Per-step funnel events | 2 |
| 10 | How-to videos, and a slot to put them | — |
| 11 | Follow-up email channel | — |

**Items 1–6 are a full seven working days on their own.** Items 7 and 11 are each
roughly a day of new surface — 11 especially, because there is **no transactional
email send path in the application at all**: no SendGrid, Resend, Brevo or nodemailer
import anywhere, and SendGrid serves only Supabase's SMTP for auth mail. Item 10 is
filming time rather than engineering.

**Slip order, decided in advance rather than discovered on the 11th: 11, then 10,
then 7.** Rich's licence for this is explicit — "even if it's not great, as long as
it's working."

⚠️ **Adding a video block to `/upload/[token]` needs care.** An extra onward prompt
was deliberately removed from that page on 2026-08-28 on a "two routes onward is
worse than one" argument, and there is no `<video>`, `iframe`, Loom or YouTube embed
anywhere in the repo today.

## 8. Owed to Rich and James before Friday 4 September

Customer-facing only. Rich was explicit that the admin view is out of scope for this
review: "I'm not too worried about the admin view just yet. I want to focus on the
customer side first."

- every link in the flow, in an email, one per page;
- dummy CIS and bank statements — generators exist (`scripts/gen-cis-statements.mjs`,
  and the chaining generator from #439/#451), but need regenerating;
- a calendar invitation for Friday morning.

Their feedback covers the landing copy, the WhatsApp messages and the flow. James
also owes the WhatsApp template wording and its variable list.

## 9. Corrections to beliefs held before this design

Recorded because each was acted on, or nearly was.

1. **The calculator did not require five inputs.** It has required exactly one money
   field all along. The campaign-2 failure was framing, not form length.
2. **A figure cannot go in the calculator URL.** The dynamic-URL plan agreed on the
   call would have broken a published privacy promise. Decision 3 replaces it.
3. **The magic link is not 20 minutes**, and a self-service resend already exists in
   two places. The persistence problem was never the expiry.
4. **The dashboard back-button and post-completion answer editing already shipped**
   (#463, #465). `components/dashboard/QuestionRunner.tsx` carries the history stack
   and Back button; `ChangeAnswerPanel.tsx` handles editing after every question is
   answered, derived server-side so it survives a reload or a new device. Editing
   correctly stops once the return is authorised, because `return_authorisations`
   snapshots the figures.
5. **£49/£99 is already the price for a new lead on `develop`** (#453 flipped
   `LAUNCH_COHORT_ALLOWANCE` to 0 and `PAID_COHORT_ASSIGNMENT_ENABLED` to true; both
   were needed, either alone is a no-op). It is not on production until the release
   lands, so until then the site and the charge disagree. Nothing in this design
   changes billing.
6. **The local checkout was 15 commits behind `origin/develop`** when this was
   written. Read state from `origin/develop`, not the working tree.
