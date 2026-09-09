# Rehearsing the signup-to-authorise journey on production

**Purpose:** walk the whole customer journey once, on the real Worker against
quibo-live, **before any ad spend** — so the first person to find a break in it is us
and not a subbie who has just paid.

**Verified 20 Aug 2026** against commit `ca00ee8` (`develop`), by HTTP probe of
`quibo.co.uk` and read-only SQL against quibo-live (`symmsokstcriudmhjdna`). Row counts
drift the moment you start; **re-count rather than trusting this file** — the same rule
[docs/stripe-go-live.md](stripe-go-live.md) §8 carries for the hand-run cohort statements.

---

## 1. What makes production different from staging

On staging this journey costs nothing and cleans up by itself. On production it does two
things that do **not** undo themselves:

- **It charges a real card £10.** `BILLING_ENABLED` is `true`, the live Stripe keys are
  wired, and a brand-new lead is assigned `LAUNCH_COHORT` (`first-20`) — priced at **£10**
  since 19 Aug 2026, not free. Saving the card is a £0 SetupIntent; clicking *authorise*
  is the charge.
- **It writes an append-only row.** `return_authorisations` has no update path by design
  ([app/api/dashboard/authorise/route.ts](../app/api/dashboard/authorise/route.ts)), and
  the cohort it feeds is write-once.

Both are acceptable — a £10 charge refunded to yourself is the only way to prove the
money path before strangers hit it. They belong in §3 and §4 as decisions, not as
surprises at step 12.

---

## 2. Pre-flight: production is live and behaving

Checked 20 Aug 2026. You need not re-run these; they are here so that if a step
misbehaves you can tell whether the ground moved.

| Probe | Result | What it proves |
| --- | --- | --- |
| `GET /signup` | 200 | `CUSTOMER_DASHBOARD_ENABLED` is on |
| `GET /dashboard` | 307 → `/login` | mounted and gated — **not** a 404 |
| `GET /dashboard/questions` | 307 → `/login` | the questions runner exists |
| `POST /api/prepared-return` | **400** | `PAPER_POST_FLOW_ENABLED` on (404 would mean dark) |
| `POST /api/dashboard/authorise` | 401 | route live, auth enforced |
| `POST /api/billing/setup-intent` | 400 | the card rail is reachable |

A 404 on any of the last three means the flag is off, **not** that the code is missing —
that distinction is the whole point of probing rather than reading `wrangler.jsonc`.

The live data you are about to add to:

| Table | Rows | Note |
| --- | --- | --- |
| `leads` | 31 | 28 `first-20-free`, 3 `internal` — nothing NULL, nothing chargeable |
| `payments` | 0 | nobody has ever been charged |
| `return_authorisations` | 0 | nobody has ever authorised |
| `bank_statement_uploads` | 0 | the expense side has never had real intake |
| `categorise_proposals` | 0 | zero parses have ever run on live |
| `cis_documents` | 47 | from the July cohort |
| `return_declarations` | 2 | the paper-post gate has been crossed twice |
| `profiles` | 7 | 5 `admin`, 2 `user` |

---

## 3. Decision 1 — the email decides what you get to test

Case adoption ([lib/live-questions/adopt.ts](../lib/live-questions/adopt.ts)) is a
case-folded match of your magic-link-verified address against `leads.email`, with **no
cohort or status filter**. So the address picks the cohort, and the cohort decides whether
the card step ever appears. Three addresses are already spoken for on quibo-live:

| Address | State on quibo-live | Effect |
| --- | --- | --- |
| `gabriel@move37.fun` | profile, role `admin` | ⛔ sign-in lands on `/admin` via `signedInHomePath` — not the customer path |
| `gabriel.gueringg@gmail.com` | lead, cohort `internal` | ⛔ unchargeable, so the card step never renders |
| `…@icloud.com` / `…@outlook.com` | profiles, role `user`, no lead | usable, but already carrying the auth-email tests |

**Use a fresh address** — e.g. `gabriel.gueringg+rehearsal@gmail.com`. The `+` is safe:
`escapeForIlike` escapes `%`, `_` and `\` for the `ilike`, and `+` is not a LIKE
metacharacter.

⚠️ **Type the identical string in the calculator and at signup.** A typo in either gives
you a signed-in account with no case and no visible error — the most confusing way this
run can fail, because the "we haven't found a case for you yet" card is a legitimate
state and says nothing about a mismatch.

---

## 4. Decision 2 — route through the money

| | Route A (recommended) | Route B (free dry run) |
| --- | --- | --- |
| Email | fresh `+tag` address | `gabriel.gueringg@gmail.com` |
| Cohort | `first-20` | `internal` |
| Cost | **£10**, refundable | £0 |
| Card step | shown | never shown — `isBillingEligible` refuses the cohort |
| Proves | the whole journey, mandate and charge included | steps 9–11 and 14 only |
| Leaves unproven | — | **the entire billing rail** |

Do **Route A**. Route B is worth ten minutes first if you want to see the questions and
recompute screens before anything financial is in play; you then walk Route A already
knowing where the screens are.

---

## 5. Half A — landing to captured lead (no account, no money)

### Step 1 — open the trade page cold
Fresh browser profile, no session: `https://quibo.co.uk/plumber-tax-calculator`, or
whichever trade the first ad set points at — that page is what the click actually buys.
Expect the cookie banner, and the Meta Pixel dark until accepted.

### Step 2 — the input step (the tax year matters more than the money)

| Field | Value | Why |
| --- | --- | --- |
| Total paid before deductions | `42000` | under the £90k VAT gate |
| Tax year | **2025/26** | the picker offers four years; only this one has signed-off figures |
| Where's your main home? | England | Scotland dead-ends on `RegionGateStep` by design |
| CIS deducted | `8400` | yields a positive refund of roughly £800 |
| Materials | `5000` | optional |

⚠️ **Any tax year other than 2025/26 makes recompute and the prepared return refuse
later**, and you will read that refusal as a bug. This is the single most likely way to
waste an hour.

### Step 3 — read the result like a customer
Three things, all compliance surface: it is a **range** (low / central / high) and never
one number; the disclaimer *"Estimate — confirm before you file"* is visible; a
`calc_done` event lands.

### Step 4 — capture the lead
Four required fields ([CaptureStep.tsx](../components/calculator/steps/CaptureStep.tsx)):
**name**, **mobile** (at least 7 real digits), **email** (the rehearsal address, exactly),
and the **consent tick**, which is not pre-ticked and gates the submit button. Expect a
`lead_captured` event and your first real row. `consent_method` is stamped server-side;
`tax_year` is NOT NULL and comes from step 2.

### Step 5 — meet the statement upload, and skip it
Capture hands straight to the session-owned bank-statement step. **Skip it** for the main
run: uploading commits you to the whole document pipeline (parse → chain → categorise, all
admin-triggered) before any question can be generated from it, and none of that is needed
to reach authorise. It is broken out as §8.

### Step 6 — check the done screen names the account and offers a sign-in link
⚠️ **REWRITTEN 7 SEP 2026 — the old version of this step aborted a healthy system.** It
said to look for a "create-an-account" link to `/signup` and to **stop** if it was
missing. That link no longer exists in any state: web capture now provisions the account
itself, so the done screen tells the subbie about an account they already have instead of
asking them to make one.

Two things to look for ([DoneStep.tsx](../components/calculator/steps/DoneStep.tsx)):

1. The reassurance line reads **"Your account is ready and your details are safe with
   us…"**. The shorter variant without the account clause means `provisionCapturedLead`
   did **not** report an account — the route still returned 201, so the lead saved.
2. A button labelled **"Email me a sign-in link →"**. Pressing it POSTs
   `/api/upload/sign-in-link` and swaps itself for a "Sent to …" line naming your masked
   address; it does **not** navigate anywhere. That mail is the same magic link `/login`
   would send, so you can use it for step 7 instead of typing your address again.

**A missing button is no longer proof that half B is dark**, which is why the old "stop"
is gone. It needs all three of `CUSTOMER_DASHBOARD_ENABLED` (server-side), an account
provisioning actually reported, and the in-memory upload token — so it is also absent
after a **page reload** on this screen (the token is a credential and is never
persisted) and after a **GoTrue outage or rate-limit**. Diagnose before stopping: if the
"your account is ready" clause is present but the button is not, the token is what you
lost, and a fresh capture gets it back. If neither is present, suspect provisioning or
the flag, in that order — and note you can still reach the dashboard through `/login`
(step 7), because the account exists regardless of what this screen drew.

### Optional detour: the paper-post branch (still free)
From the done screen take *help me file* → box guide → the **declaration gate**, the only
door into `prepare_return` (and why `return_declarations` already has two rows). Past it,
ONE page carrying both routes (it was a choice screen until 9 Sep 2026), both reshaped
from the same generator call — check both deadlines are on it, each with its year:

- **Print and post** — an 11-page PDF (cover sheet + SA100 TR1–TR8 + SA103S SES1–2). The
  SA110 pages stay off, so **11 is correct and 13 would be wrong**.
- **Online handover** — box-by-box to type into HMRC. Spot-check that box 21 reads as
  `box 9 + box 10 − box 20`, and that **no identity or bank detail** appears in it.

The flow is stateless: real tax-identity PII passes through and none is persisted, so use
plausible fake values. The only row created is the declaration.

---

## 6. Half B — sign-in to authorised return

### Step 7 — sign in; the account already exists
⚠️ **REWRITTEN 7 SEP 2026 — this step used to say the opposite.** It read "sign up, not
log in", because `/login` pins `shouldCreateUser: false` and the account did not exist
until you made it. Since web capture provisions the account at step 4, **`/login` with
the same address now works**, and it is the path a real customer takes.

Three routes to a session, all landing on the same `/auth/callback`; any one is fine:

- The **"Email me a sign-in link →"** button from step 6 — the closest thing to the real
  journey, and it proves that route end to end.
- **`/login`** with the same address. `shouldCreateUser: false` no longer bites, and a 422
  `otp_disabled` here would mean the account was **not** provisioned — go back to step 6.
- **`/signup`** still exists and still pins `shouldCreateUser: true`, so it succeeds too;
  it is simply no longer how a web capture gets an account.

⛔ **Open the magic link in the same browser profile that requested it.** The PKCE
verifier lives there; a different browser, an incognito window or a link previewer gives
`?error=exchange_failed`, which looks exactly like an expired link and is not one.

### Step 8 — land on the dashboard as a real customer
The callback resolves your role through `signedInHomePath`. A fresh signup gets role
`user` and therefore `/dashboard` — this step is what proves the email was chosen right.
Landing on `/admin` means you used an admin address; go back to §3. Expect the adoption
interstitial offering the case captured at step 4.

### Step 9 — adopt the case
The overview should name you and offer the questions. The `?case=` param is re-checked
server-side against this session's own lookup, so a hand-edited one is correctly ignored
rather than honoured — worth testing.

### Step 10 — answer the questions (expect exactly four)
With no documents behind the case there are no per-merchant questions, so only the
unconditional set fires, in this order:

1. **Use of home hours.** 25 or more yields a *months* follow-up; under 25 there is no
   claim and no follow-up. Both branches are worth seeing.
2. **Turnover declared** (plus CIS deducted). Nothing in the pipeline can derive turnover
   — without it recompute refuses outright.
3. **CIS materials declared.** Deliberately collected and then visibly set aside: a
   voucher's materials figure is not proof a cost was incurred (Aaron, 13 Aug 2026).
4. **Disposal proceeds.** £0 unless you want to exercise box 10.
5. **Which vehicles did you use for work?** Unconditional since 2026-08-25 — it used to
   hang on motor spend, which only proposals can reveal, so a subbie who runs a vehicle in
   cash was never asked and silently lost both the mileage claim and any capital
   allowance. Answer **"I didn't use a vehicle"** to keep the rehearsal short; that empty
   roster is a real answer and settles the question.

**Expect vehicle questions only if you list a vehicle.** Naming one opens the method
choice (mileage or actual costs) and, for a car on actuals, the private-use, acquisition
and CO2 questions behind it — worth walking once, but it lengthens the run.

### Step 11 — see the recomputed figure
With nothing outstanding the page recomputes server-side. This is where recompute would
*refuse* instead — unsupported year, unsupported region, missing turnover — each falling
back to a plain card rather than a figure. Getting a figure means all three held.

> ### ⛔ Everything past here moves money

### Step 12 — save a real card (£0)
The card comes **before** the authorise button by design, so there is no path where
authorising charges a card we do not hold. Enter a real card you control. This is a
SetupIntent: the card is saved with a mandate and **nothing is taken yet**. Expect a
`payments` row moving `mandate_pending` → `mandate_saved`, and a Stripe Customer on the
**live** account.

### Step 13 — authorise (this is the charge)
Four things in order: recompute server-side, run the second check, write the append-only
authorisation, **then** charge the saved card. The authorisation is saved *first* and never
made conditional on the card — a declined card must not lose an authorisation the customer
gave.

Expect `201` with `charge: "succeeded"` and `feePence: 1000`, and on screen a receipt
naming the descriptor **MOVE37 QUIBO**. Read that line properly: an unrecognisable
descriptor is what invites chargebacks, and this is the only moment a customer is ever
told the money moved.

⚠️ **The second check will not fire on this run.** Its live thresholds are 30% of turnover
and £5,000 on a single claim ([config/second-check.ts](../config/second-check.ts)). A
document-free case can claim at most the use-of-home flat rate — a few hundred pounds — so
the "please double-check these" screen is unreachable here. It needs real categorised
claims, i.e. §8.

### Step 14 — follow the return to the end
Take **"prepare my return to print and post"**. This is the payoff: `/dashboard/return`
builds from the **authorised snapshot**, not a self-reported estimate — which is the whole
reason half B exists. Check the figures match what you authorised, and that the page
refuses cleanly if you strip the case param.

---

## 7. Verification — prove it from the data, not the screen

Run after step 6, and again after step 13. Read-only, so `supabase-live` or the SQL editor
both do.

```sql
select l.id, l.email, l.cohort, l.tax_year, l.tax_region, l.created_at,
       (select count(*) from return_authorisations a where a.lead_id = l.id) as authorisations,
       (select count(*) from payments p            where p.lead_id = l.id)   as payments,
       (select count(*) from return_declarations d where d.lead_id = l.id)   as declarations
from leads l
where l.email ilike 'YOUR+REHEARSAL@ADDRESS'
order by l.created_at desc;
```

After step 13: cohort `first-20`, one authorisation, one payment. Then the money itself:

```sql
select id, lead_id, status, amount_pence,
       stripe_setup_intent_id, stripe_payment_intent_id, created_at
from payments order by created_at desc limit 5;
```

And in Stripe: a succeeded PaymentIntent for £10.00 on the **live** account. If the row
says `succeeded` and Stripe disagrees, believe Stripe.

---

## 8. Optional pass — the document pipeline

Everything above reaches authorise with box 20 at roughly zero. That is a valid return, but
it does not touch the machinery that makes the fee worth paying. To exercise it, upload at
step 5 instead of skipping, then drive the admin routes by hand — **nothing fires on its
own**:

1. `POST /api/admin/bank-statements/[batchId]/parse` — one file per request.
2. `POST /api/admin/bank-statements/[batchId]/chain` — reconcile the batch.
3. `POST /api/admin/bank-statements/[batchId]/categorise` — mints the proposals.

Only then do per-merchant questions appear. The batch must **chain**, not merely have each
file reconcile: every statement's closing balance has to meet the next one's opening
balance with no calendar gap. A hole or a duplicated month yields **no questions at all
and no visible error** — the customer is simply told there is nothing to ask
([lib/live-questions/case-proposals.ts](../lib/live-questions/case-proposals.ts), rule 3).

⚠️ You will also be the first person ever to exercise the production `ANTHROPIC_API_KEY`
against Anthropic. It is proven **non-empty**; it has never been proven **valid**, and
quibo-live has run zero parses. A wrong-but-non-empty key fails here, at the model call, on
a real customer's file — better it fails on yours.

Do this **after** the main run, not instead of it: it is the only way to see the
second-check screen and a real box 20, but it needs 12 months of chaining statements, and
if it stalls you still want the core journey already proved.

---

## 9. Cleanup, in this order

1. **Refund the £10 in Stripe** first, while the PaymentIntent id is still in front of you.
2. **Deal with the rehearsal rows by hand.** `supabase-live` is `--read-only` on purpose,
   so this is the Supabase SQL editor.
   - **Preferred: move the lead to `internal`** rather than deleting. It becomes
     unchargeable, stops polluting the customer census, and leaves the audit trail of your
     own rehearsal intact — much cheaper and less risky than a multi-table delete. The
     served-client count it feeds is inert today anyway, since
     `PAID_COHORT_ASSIGNMENT_ENABLED` is `false`.
   - **If you do delete:** read [lib/privacy/erasure-map.ts](../lib/privacy/erasure-map.ts)
     first. Deleting the `leads` row alone **reports success and leaves data behind** —
     three tables are `ON DELETE SET NULL`, five carry `lead_id` with no FK at all, and
     Storage objects are referenced by path. Children first, the lead last.
3. **Keep `admin_audit_log` and `payments`.** They must survive under Art. 17(3)(b)/(e) —
   pinned by test, not preference.
4. **Record what you ran in [docs/stripe-go-live.md](stripe-go-live.md) §8**, the only
   history a hand-run statement gets. The two cohort backfills of 19 Aug live there for the
   same reason.
5. **Re-count** and confirm the census is back where §2 found it.

---

## 10. What a green run still does not tell you

None of these block ad spend. They are the list of things not to discover for the first
time from a customer.

- **The £49 / £99 bands.** Unreachable: `PAID_COHORT_ASSIGNMENT_ENABLED` is `false`, so
  every new lead resolves to `first-20` at £10 however the served count moves. The bands
  published on `/` and `/terms` cannot currently be charged.
- **The second check.** Not reachable without categorised claims (§8).
- **Scotland, and the four-year back-claim.** Both refuse by design. Confirm they *refuse*;
  do not expect them to work.
- **A car's capital allowance.** Outside every second-check rule by construction — the
  rules run over box 20, an allowance reaches box 24.1 or 25 — so the largest deduction the
  product can produce stays unexamined.
- **Consent withdrawal and erasure.** Promised on `/privacy`, not built; nothing deletes
  anything ([docs/consent-withdrawal.md](consent-withdrawal.md)).
- **The money-back wording**, and **export to Aaron**. Not built.
- **The video review** the £10 is exchanged for. Not enforced — it happens after the
  charge, with no gate and no clawback.
