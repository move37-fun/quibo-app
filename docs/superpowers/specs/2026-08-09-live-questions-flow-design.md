# The live questions flow — design

**Date:** 2026-08-09
**Status:** approved

## Problem

The categorise step ([lib/expense-categorise/](../../../lib/expense-categorise/), PRs #204/#211) proposes
an HMRC expense category per merchant and stops there, on purpose. It emits `Proposal` values and **never**
a claim: [lib/expense-categorise/types.ts](../../../lib/expense-categorise/types.ts) declares `Confirmed`
and deliberately leaves it unconstructible, with a comment naming this work as its owner — "The
live-questions step owns the constructor, and the recompute step should accept only this type."

So the pipeline currently ends at a proposal nobody has agreed to. Nothing downstream can run: recompute
accepts only `Confirmed`, and no `Confirmed` can exist. This step closes that gap, and in doing so becomes
the **authority on what is claimed** — the categoriser is demoted to a proposal engine.

It also carries three decisions the categoriser structurally cannot make, because they are the customer's
and not ours.

## What Aaron gave us, and what he withheld

From his 31 Jul 2026 taxonomy reply and the 5 Aug follow-up:

1. **Mileage vs actual motor costs is the customer's choice.** "We are software not agents so we don't
   advise on this." Choosing mileage means we need their **business miles** and must exclude *every* motor
   expense including capital allowances for the vehicle — claiming both is a double-claim.
2. **The method lock.** HMRC says do not switch between mileage and actuals from year to year, so the
   choice is recorded and carried forward, not asked fresh each year.
3. **Private-use percentages are supplied by the customer**, for motor and for phone & internet (~10%
   typical for phone). Use of home is the same shape: he will not apportion household bills — "We don't
   want to get involved in calculating this" — so the customer supplies hours and we apply HMRC's
   published banded flat rate.
4. **Prompt for vehicle tax, MOT and insurance** when a full-year vehicle shows none in the transactions.
   Clients routinely forget them, so **the absence is a question, not a conclusion.**
5. **Confirmation is not optional.** On clothing, generalising to the whole flow: "if ai pulls it from
   bank statements we should be getting them to confirm anyway."

**What he has not given us: a mileage rate.** There is no pence-per-mile figure anywhere in this
codebase — not in [config/tax-rates.ts](../../../config/tax-rates.ts), not in
[config/trade-rates.ts](../../../config/trade-rates.ts), not in the engine. Offering mileage therefore
introduces a **new regulated figure**, handled in §2 below.

## Scope

Full: **pure library + customer-facing UI + persistence**, decided 2026-08-09. This deliberately departs
from the parse and categorise precedent, both of which shipped as pure libraries with no route, table, flag
or transport. The departure is the point — this step is the customer's, and a headless library cannot ask
a customer anything.

The surface is the **customer dashboard behind Supabase auth**, not a tokenised link. That is cheaper than
it first appears: `profiles` already carries an `app_role` enum, `handle_new_user` already creates a
**`user`-role** profile on signup, [lib/admin/session.ts](../../../lib/admin/session.ts) already routes
`admin → /admin, else → /dashboard`, and [app/dashboard/page.tsx](../../../app/dashboard/page.tsx) already
requires a signed-in profile. Its own header says so: "The real user-facing dashboard is the NEXT feature;
the routing + auth split exists now so it drops in without touching auth."

**A tokenised `/questions/[token]` link was considered and rejected**, despite matching the existing
`/upload/[token]` pattern. Recorded because it remains the obvious fallback if customer sign-in proves too
much friction for First-20 subbies.

## Design

### 1. `lib/live-questions/` — pure, no model, no transport

Modules: `types.ts` (the `Question` union, `Answer`, and `asConfirmed`), `questions.ts` (derivation),
`cash.ts` (withdrawal detection), `apply.ts` (answers → outcomes), `method-lock.ts`.

**No model call.** The task title says "the AI asks … in plain language", and that stays true — the
categorise model already wrote the customer-facing sentence (`reason`, "one short sentence, safe to show a
customer"). This step renders it. A second call would be a new prompt contract needing its own leak
markers, could hallucinate a transaction not in the group, would add latency at the exact moment a customer
is waiting, and would create one more surface where a model might phrase a claim decision as a
**recommendation** — which is the line "we are software not agents" draws, and the keystone the whole
filing path rests on (see the Things task "Confirm the software-not-agent filing path holds for automated
self-filing").

Two type decisions carry the safety:

**`asConfirmed(proposal, answer)` takes the answer, not just the proposal.** A confirmation cannot be
minted without the customer input that justifies it. Same instinct as `Reconciled<T>` and `Proposal`: make
the unsafe path unrepresentable rather than merely discouraged.

**`applyAnswers` returns three buckets, not two** — `confirmed`, `excluded`, `outstanding`. Recompute must
distinguish "the customer said no" from "nobody has asked yet". Collapsing them makes an unasked question
read as a declined claim: a silent **under**-claim, which is as invisible on the page as the over-claim
direction and only differs in which way it is wrong.

### 2. `config/live-questions.ts` — mileage as a gated regulated figure

`MILEAGE_RATE_BANDS` ships **gov.uk-sourced, behind `MILEAGE_RATES_SIGNED_OFF = false`** — the same posture
`USE_OF_HOME_FLAT_RATE_BANDS` sits in today (method confirmed by Aaron, figures sourced by us and awaiting
his confirmation), and the same sign-off-gate pattern as `RATES_SIGNED_OFF`,
`EXPENSE_TAXONOMY_SIGNED_OFF` and `BANK_FEED_ENABLED`.

**While the flag is false the question is still asked and the answer still recorded.** The method choice
and the business miles are a customer *decision*, not a regulated figure — recording them is what makes the
method lock work at all. What is withheld is the computed mileage **amount**, and box 20 withholds with it,
reusing exactly what `computeSa103sBoxes` already does when expenses were defaulted. This is what lets the
flow ship complete without inventing a number.

Question wording that states or implies a tax rule lives in this config alongside the rates, for the same
reason the taxonomy does: it is regulated content, reviewable as a document, not prose buried in a
component.

### 3. The flow is a pure function, not a wizard

```
buildQuestions(proposals, answers, lock) → readonly Question[]   // the OUTSTANDING set
```

Re-derived on every render. There is no step array and no state machine.

This is forced by the dependencies rather than chosen for elegance: apportionment questions only exist for
categories that survived confirmation, and the vehicle-absence prompt only exists if the customer chose
actuals. The set genuinely changes as answers land.

Three properties fall out free:

- **Resumability** — reload, re-derive from persisted answers, land exactly where they left off.
- **Going back and editing** — append a new answer row, re-derive. Nothing to unwind.
- **Full unit-testability** — a pure function of three values, tested with no rendering.

That matters here specifically. Two open tasks record the calculator's version of this failure ("Warn
users that leaving the calculator will lose their answers", "Let users go back and edit earlier calculator
answers", both from the 3 Aug 2026 sync with Rich). This flow must not reproduce it: **every answer POSTs
the moment it is given.**

### 4. Nine question kinds

| Kind | Trigger | Notes |
| --- | --- | --- |
| `motor_method` | motor spend present, no lock | **Asked first** — decides whether other motor questions exist |
| `confirm_batch` | `proposed`, high confidence | One bulk sweep — **one screen, but one answer row per merchant group** |
| `confirm_group` | `proposed`, medium/low | Individual; merchant, example narrative, count, total, category, `reason` |
| `place_unknown` | `unplaceable`, not cash | "We couldn't tell what this was" |
| `cash_withdrawal` | `unplaceable` + cash narrative | See §5 |
| `apportionment` | `needsCustomerApportionment` on a surviving category | Motor, phone |
| `use_of_home_hours` | `needsCustomerHours` | Hours/month, 25h floor |
| `missing_vehicle_costs` | actuals chosen, fuel present, no tax/MOT/insurance found | Aaron's absence-is-a-question rule |
| `capital_item` | `capital_item` outcome | Surfaced, **never claimed** |

**Confirmation granularity — one answer per merchant group, not per transaction — is settled, not
open.** `confirm_batch` and `confirm_group` above dispose of every payment in a group with a single
answer (elsewhere framed as Option A against a rejected per-transaction Option B). That was put to
Aaron and approved 7 Aug 2026: "A is defensible provided the subbie can expand a group to see the
individual payments before answering, and a single private-use percentage across a merchant group
(e.g. the year's phone bills) is exactly how you'd do it manually anyway." The expansion half of that
condition is [`components/dashboard/GroupLines.tsx`](../../../components/dashboard/GroupLines.tsx),
rendered wherever a question's answer settles a claim for the whole group; removing it un-signs-off this
design. The second half means `apportionment` above takes one private-use percentage per group,
never one per line — that is the endorsed behaviour, not a gap to close.

`capital_item` is shown and set aside. Its constructor belongs to the unbuilt AIA/WDA asset-treatment work,
and this step must not claim it — but it must not silently drop it either, which would discard a legitimate
relief.

**`never_allowable` is deliberately not a question.** Aaron's deny list is regulated content and the
customer does not overrule it. It *is* displayed, with a "this looks wrong" report that flags to staff and
never auto-claims. That is a small improvement on today's behaviour: the `NEVER_ALLOWABLE` comment notes
that a false positive under-claims and "nothing on screen looks off". Showing it makes something look off.

### 5. Cash withdrawals, and the evidence flag

The categoriser is **amount-blind and has no concept of cash**, so an ATM narrative returns `unknown` →
`unplaceable` and arrives looking like an unsure merchant. "What does this merchant sell?" is a meaningless
question about a cash machine, which is why this needs its own kind.

Detection is deterministic narrative matching and inherits the `NEVER_ALLOWABLE` lesson directly:
`includes("cash")` hits *Cash Converters* and *Cashflow Solutions Ltd*, so entries are anchored and
specific. Error directions here are mild both ways — a false positive is friction, a false negative is an
unhelpful question the customer skips, which under-claims.

**The substantive point is evidence.** Cash spend has no document behind it: the statement says `CASH`. If
a subbie asserts £400 of a withdrawal was materials, the backup pack can show a withdrawal and an
assertion, nothing more. That is the weakest claim on the return and the likeliest to be challenged in an
enquiry.

So **every `Confirmed` carries `evidence: "document" | "customer_assertion"`** — not only cash. The
distinction between what came off a statement and what someone typed is precisely what the recompute
step's second pass ("flags anything aggressive back into the questions") needs to see, and what the backup
pack owes an HMRC enquiry. A skipped cash question stays `outstanding` and is therefore unclaimed.

### 6. Two judgement calls

**Aaron's ~10% phone figure is shown as guidance and never prefilled.** Prefilling a regulated typical
value means the customer accepts a default and the apportionment becomes *ours* — which is the thing
"software not agents" forbids.

**Under 25 hours is a valid answer, not a validation error.** `USE_OF_HOME_MIN_HOURS_PER_MONTH` exists
because the bands are not a continuous function, and the config warns that treating them as one would
over-claim for exactly the mostly-on-site subbie this method was checked against. The screen accepts
"fewer than 25" and states plainly that no flat-rate claim applies.

### 7. Persistence — `live_question_answers`, append-only

Same posture as `parsed_statements`, `lead_notes` and `admin_audit_log`: RLS on with **no policies**,
`revoke all … from anon, authenticated`, service-role only, append-only enforced by trigger.

One row per **answer event**. Re-answering writes a new row; the current answer is the latest per
`(lead_id, question_id)`.

Append-only is not ceremony. The answers **are** the evidence: the backup pack task promises to store
"every transaction, category, answer, and receipt … exportable as a document the customer keeps for any
HMRC enquiry". An `UPDATE` destroys the record that task exists to preserve.

Columns: `id`, `lead_id`, `profile_id`, `question_id`, `kind`, `answer jsonb`, `tax_year`, `answered_at`.

`profile_id` is **not null and not an FK** — it records *who asserted this*, which is the attributable half
of the evidence. No FK for the reason `admin_audit_log` gives: history must not be nullable from under us
by a delete elsewhere. `lead_id` is likewise FK-free and denormalised for querying without a join, matching
`parsed_statements`.

The batch sweep in §4 writes **one row per merchant group**, never one row for the screen. A single
"all fine" row would make `question_id` non-derivable per merchant, break the stability property below, and
leave the backup pack unable to say which merchant the customer actually confirmed.

**`question_id` must be stable across re-runs of the categoriser** — derived from the merchant key and the
kind, never from array position. A re-parse otherwise orphans every answer already given, and the flow
either re-asks everything or, worse, matches an old answer to a different merchant. This is the trap most
likely to be introduced by a later "tidy-up" that renumbers questions.

### 8. The method lock — keyed on the person, not the case

> **SUPERSEDED 2026-08-12 — the lock is now keyed on the VEHICLE.** This section records the
> decision as taken on 2026-08-09 and is kept for that history; it no longer describes the code.
> Aaron ruled on 2026-08-10 that HMRC's published rule governs rather than the broader one
> recorded from him: *"hmrc one is correct, mine was more broad. If it's easy to build the split
> per hmrc then I think we do that."* The "vehicle-change exception is not implemented" paragraph
> below was correct when written and is now the thing that changed. Current behaviour:
> [.claude/rules/document-intake.md](../../../.claude/rules/document-intake.md) and
> [lib/live-questions/method-lock.ts](../../../lib/live-questions/method-lock.ts).

`expense_method_locks`, keyed on `profiles.id`, **not `lead_id`**. A new tax year means a new lead row, so
keying on the case is exactly how a subbie silently switches methods across two returns we filed.

Where a lock exists the question is not re-asked; the choice is stated back. `applyAnswers` enforces the
exclusion in **one place**: mileage chosen ⇒ every `motor_and_fuel` proposal is forced to `excluded`,
vehicle capital allowances included.

**The vehicle-change exception is not implemented, on purpose.** HMRC's actual rule turns on changing
*vehicle*, not on changing *year*; what is recorded from Aaron is only "do not switch between mileage and
actuals from year to year". Implementing the narrower recorded rule and raising the exception with him is
correct here — inventing an authoritative rule is the failure this repo's sign-off gates exist to prevent.

### 9. Account → lead binding, and the risk accepted

Binding is by **magic-link-verified email match**: on sign-in, adopt every `leads` row whose email matches
the verified address. Chosen 2026-08-09 over an explicit claim link and over manual staff linking. It makes
the method lock fall out for free, since it naturally spans a person's leads across years.

**The accepted risk, recorded rather than hidden.** `leads.email` is typed at capture and never verified.
One mistyped address at the calculator — a real address belonging to someone else — and that person, on
later signing up, is shown a stranger's name, phone, figures and bank statements. Nothing renders wrong.

**Mitigation (does not eliminate it):** a first-adoption interstitial — "we found a case for J\*\*\* S\*\*\*\*,
plumber, captured June 2026 — is this you?" This converts a *silent* disclosure into a deliberate false
claim by the person clicking through. Silence is the property that makes the other traps in this repo
dangerous; removing it is worth one screen.

Where the email matches more than one lead (multiple tax years — `leads.tax_year` exists), the customer
picks a case.

### 10. Screens

- `/dashboard` — case overview and entry point; case picker when several match.
- First-adoption interstitial (§9).
- `/dashboard/questions` — one question per screen on mobile, the bulk sweep as a checklist, progress
  indicator, autosave per answer.

### 11. The consent gap this trips

[lib/consent/context.tsx](../../../lib/consent/context.tsx) currently **suppresses** the cookie banner and
the Meta Pixel on `/dashboard`. CLAUDE.md records this as a deliberate, tracked time-bomb: the suppression
is correct "only because it is *currently* a staff-only placeholder … once it ships, suppressing consent
there stops being correct and the list needs revisiting".

**This task is that event.** `/dashboard` leaves the suppression list, and gets its own feature flag
separate from `ADMIN_DASHBOARD_ENABLED` — a customer surface must not ride an admin flag.

### 12. Error handling

- **Zero outstanding because everything is answered, versus zero because nothing has been categorised yet,
  must never render the same.** One says "you're done"; the other says "we're still reading your
  statements". Same `null`-vs-`0` instinct as `computeSa103sBoxes` returning `null` for boxes 28/31 and the
  admin funnel keeping `null` distinct from `0`. Getting this wrong tells a subbie their return is complete
  before we have started.
- No lead matched → an explanatory page with a contact route, **not** a 404.
- An answer whose proposal vanished on a re-parse → shown as stale, never applied to nothing.
- `EXPENSE_TAXONOMY_SIGNED_OFF` false → the flow refuses outright.

### 13. Tests

Hand-computed fixtures per the engine convention, plus five that are load-bearing rather than routine:

1. **Mileage ⇒ no `motor_and_fuel` proposal reaches `confirmed`**, vehicle capital allowances included.
   The double-claim guard.
2. **24 hours ⇒ no claim, not £10.** The over-claim `USE_OF_HOME_MIN_HOURS_PER_MONTH` exists to prevent.
3. **`question_id` stability** across a re-run of the categoriser over identical statements.
4. **`asConfirmed` cannot be called without an answer** — a `@ts-expect-error` type test.
5. **`/dashboard` is absent from the consent suppression list** — a compliance property, so it gets a test
   rather than a comment.

Plus cash-detection fixtures including the false-positive traps (*Cash Converters*, *Cashflow Solutions
Ltd*), and the fixpoint property: applying every answer yields zero outstanding.

## Risks recorded, not hidden

**The email-match disclosure risk** (§9) is accepted with a mitigation that reduces silence, not
likelihood.

**The mileage rate is unsigned** (§2). Until Aaron confirms the figures, a subbie who chooses mileage gets
a recorded choice and a withheld amount. That is the conservative direction, but it means the mileage path
produces an **incomplete return** — the customer must be told that plainly on screen rather than left to
discover a missing box.

**`/dashboard` becomes a customer surface** (§11), which changes the meaning of the middleware matcher, the
consent suppression list, and `ADMIN_DASHBOARD_ENABLED`'s promise. Each is addressed here, but the general
point stands: a route that was internal is now public-facing, and anything else assuming it is staff-only
needs re-checking.

**Timeline.** The Self-filing engine project carries a 13 Aug 2026 deadline and the Martinique trip runs
13–26 Aug. This is the full-scope option, chosen with that cost stated. If it has to be cut, the natural
seam is §10 (screens) — the library, config and migrations stand alone and still unblock recompute.

## Blast radius

Larger than parse or categorise, and unavoidably so.

- **New:** `lib/live-questions/`, `config/live-questions.ts`, two migrations, the `/dashboard` screens, a
  customer-facing feature flag.
- **Changed:** `lib/consent/context.tsx` (suppression list), `app/dashboard/page.tsx` (placeholder → real),
  the `/dashboard` gating flag.
- **Unchanged:** every customer marketing route, the calculator, the admin dashboard, parse, categorise.

No figure reaches a return from this work alone — recompute consumes `Confirmed` and is not built.

## Out of scope

- **Recompute, tax and Class 4 NIC.** This step produces `Confirmed`; the recompute task consumes it.
- **The backup pack.** It consumes the answers; this step only records them.
- **AIA/WDA asset treatment.** `capital_item` is surfaced and set aside; its constructor is that task's.
- **The mileage rate figures.** Gated, gov.uk-sourced, awaiting Aaron.
- **The vehicle-change exception to the method lock.** Raised with Aaron, not invented here.
- **Wiring parse and categorise into an automatic pipeline.** Proposals still arrive via the admin parse
  route; "Add an admin UI trigger for the statement-parse routes" and "Wire up the full self-serve journey
  end-to-end" own that.
- **Customer sign-up flow design.** Magic-link auth already exists; this uses it as-is.
