# Acting on Aaron's 18 August sign-offs — design

**Date:** 2026-08-19
**Status:** design, awaiting review
**Source:** two replies from accountant@example.com on 2026-08-18, four minutes apart —
22:26 UTC (Gmail message id `1a016fb787a9ac6b`, thread `1a000c4e77524c49`, the five
questions) and 22:30 UTC (message id `1a016ff8e80bbd76`, thread `1a00fdc4b01e4df3`,
box 25).

## Purpose

Aaron answered nine outstanding questions in one evening. Six of his answers require
code. This document is the design for acting on them, and for the two reply emails
that close the loop and carry the questions his answers opened.

The work is split into **five PRs**, one per decision. The repo squash-merges one
commit per PR, so bundling six regulated decisions into a single commit would make
"revert the one thing Aaron objects to" impossible. Dependency order is given below.

## What he actually decided

| # | Decision | His words | Ships |
| --- | --- | --- | --- |
| 1 | Box 25 is right for a 6% WDA | "Confirmed: box 25 is right… I'm happy for that to go into the release." | Already live; no work |
| 2 | Zero-emission 100% goes to box 24.1 | "box 24.1 for the 100% zero-emission car allowance; box 25 for the normal writing-down allowances" | PR 2 |
| 3 | A second-hand EV drops to the main pool | "A second-hand electric car goes into the main pool at 18% for this 2025/26 return." | PR 2 |
| 4 | Car finance type must be distinguished | Rejected "do you own it outright?" as "too restrictive… Hire purchase can qualify" | PR 3 |
| 5 | Second-check thresholds | 30% of turnover; category rule "Don't need this one"; £5,000; "yes, ask them to double-check and confirm it" | PR 4 |
| 6 | Disposal proceeds are other business income | "Put the proceeds into other business income rather than turnover." | PR 5 |
| 7 | Seven of nine TR2 hints reworded | "the approach is good… A few changes before they go live" | PR 1 |
| 8 | Turn-away wording | Supplied verbatim copy; said nothing about price | PR 1 (copy only) |
| 9 | Turnaround time | "this is your call… you set the time frame" | Deferred, not code |

## Two decisions taken by Gabriel, recorded because they set the risk posture

Both were put with the conservative alternative offered, and the faster path was
chosen deliberately in both cases.

1. **Box 24.1 and box 10 ship printing**, on mechanical drift tests plus a rasterised
   eye-check, rather than waiting for Aaron to approve the rendered position first.
   This follows the precedent box 25 actually set — it shipped in release #315 before
   his confirmation and came back confirmed. The emails say these are live and ask him
   to flag anything wrong, rather than asking permission.
2. **Box 10 is committed to as the reading of "other business income"**, although
   SA103S carries two boxes with that label (see the ambiguity section). The email
   states plainly that the box choice is ours, not his.

Neither is presented to Aaron as his ruling. That distinction is the whole point of
saying it in the email.

## PR 1 — TR2 hint rewrites and the turn-away copy

**Branch:** `fix/tr2-hints-and-turnaway-copy`. Pure customer-facing copy, no logic —
the hints and the refusal-screen wording travel together because both are regulated
copy Aaron reviewed in the same reply, and neither carries a code change to review.

Seven of the nine hints in `config/tr2-hints.ts` are replaced with Aaron's verbatim
wording. Hints 2 (self-employment) and 3 (partnership) are "happy with this as
written" and are not touched.

Every edit runs the same direction: the draft asserted a definitive **No** where an
exception can exist. His rule, which becomes a new drafting constraint in the file
header:

> the hint should help the subcontractor recognise whether something might apply,
> rather than make a definitive tax decision for them where there can be exceptions.
> Where there's any doubt, "likely No" or "ask us" is safer than stating categorically
> that the answer is No.

This cuts against something the repo currently treats as settled: hint 7 deliberately
said vans and tools do not count, following the cash-basis decision, and he removed
that as too absolute. The header must not keep claiming the cash basis licenses that
phrasing.

`TR2_HINTS_SIGNED_OFF` stays **false** in this PR. Flipping it is a separate task
(`XmrLU5WpvFNnERbo17ZsGR`) with its own start date, and the existing test asserting
every hint returns null while the gate is shut stays green.

The turn-away refusal copy also lands here, verbatim:

> Your tax return needs some additional information that our standard CIS service
> doesn't currently cover. We may still be able to help you complete your return
> manually. Send us your details and we'll review what's needed and confirm whether
> we can help

**The word "free" does not appear, and must not be added.** His 10 August aside
("we offer to prepare for free") was a suggestion in passing; the reviewed copy
deliberately sidesteps price and commits only to reviewing. Pricing a free
preparation is a cost and a promise, so it is Rich's call, not Aaron's, and it is
tracked separately rather than guessed at here.

He also answered the build-priority question unprompted: permanent no on questions
3, 5, 6, 7 and 8; build on demand for 1 and 4; undecided, leaning no, on 9. That
narrows what `/admin/tr2-refusals` is for — a large trust-income count now means
"say no confidently", not "build it" — and the dashboard copy should say so.

## PR 2 — one allowance-treatment predicate

**Branch:** `feat/capital-allowance-treatment`. The centrepiece, and the reason this
work is architectural rather than a batch of config edits.

### The problem with patching his three answers separately

Today `co2Band(0)` returns `zero_emission`, which maps to a rate of `1`, and
`computeCapitalAllowances` sums **every** allowed vehicle into a single `totalPence`
that lands in box 25. Aaron's changes 2 and 3 both hit that one path. Patching them
independently would leave the band, the rate and the destination box decided in three
different places, and a future edit to one would not be forced to consider the others.

### The design

A single derived function, the same shape as `isSupportedTaxRegion` — one predicate
two surfaces read, so they cannot disagree:

```
allowanceTreatment(gramsPerKm, newAndUnused) ->
  "first_year_zero_emission"   0 g/km AND new/unused   100%  -> box 24.1
  "main_pool"                  1-50 g/km,
                               OR 0 g/km not new/unused  18%  -> box 25
  "special_rate"               over 50 g/km               6%  -> box 25
```

Rate lookup and box routing both key off the treatment. A used EV dropping to 18% and
a new EV moving to box 24.1 therefore become the *same* change rather than two, and
re-opening or altering one can never leave the other behind.

Note the 18% is **already signed off** — `CAPITAL_ALLOWANCE_RATES_BY_TAX_YEAR` holds
`lowEmission: 0.18` for 2025/26. This introduces no new regulated figure. The main
pool genuinely is the same rate for a 1–50 g/km car and a used EV, so this is one rate
with two routes in, not a coincidence to be preserved by duplication.

`CapitalAllowanceRates.lowEmission` is renamed to `mainRate` in the same pass, because
"low emission" stops describing what the field means the moment a used EV reads it.

### The interface change

`CapitalAllowanceComponents.totalPence` splits into `zeroEmissionPence` and
`otherPence`. `computeSa103sBoxes` consumes both — box 24.1 from the first, box 25
from the second — and box 28 subtracts the sum, exactly as it subtracts the single
total today. Consumers in `lib/recompute/` follow.

### The new question, and what happens without an answer

`vehicle_new_and_unused` joins the vehicle questions, asked only where the treatment
could be `first_year_zero_emission` — that is, a zero-emission car on actual costs.
Asking it of a 200 g/km diesel would be noise.

**A missing answer withholds**, through the existing
`capital_allowance_inputs_outstanding`. It does not default in either direction:
defaulting true over-claims a 100% first-year allowance, and defaulting false
under-claims a legitimate one. Both reconcile perfectly on the page.

### The behaviour change to state plainly

Today a subbie with a new electric car receives a 100% allowance printed in box 25.
That is the misdeclaration Aaron identified. After this PR the same subbie receives
the same 100% in box 24.1. Nobody is currently affected — `vehicles` was 0 rows on
quibo-live when re-counted on 2026-08-19 — but the change is to a figure that prints
on a signed return, so it is not cosmetic.

### Box 24.1 on the form

Confirmed present on SES 2 by reading the template: label `24.1 Zero-emission car
allowance`, in the **left** column, directly above `25 Other capital allowances`. Its
comb has no coordinates yet — `SA103S_LAYOUT_SIGNED_OFF_BOXES` holds exactly seven
money boxes and this is not among them.

It is measured the way box 25's were: the template's own vector cell rectangle read
out of the page content stream, `baselineY` as that rectangle's bottom edge plus
`HMRC_CELL_BASELINE_DY`, the pre-printed `£` cell excluded. A drift test asserts the
placement against the template's cell grid, and the page is rasterised and inspected
by eye before the PR opens.

**No test can tell box 24.1's row from box 24's or box 25's.** The drift test proves
the figure lands in a real comb cell, not that it lands in the right one. That is why
the rasterised check is mandatory and why the email carries a generated pack.

## PR 3 — car finance type, and holding PCP for review

**Branch:** `feat/vehicle-finance-type`. Depends on PR 2.

Aaron rejected the fix that was proposed to him. `vehicle_finance_type` captures his
five options rather than a yes/no on outright ownership:

| Answer | Treatment |
| --- | --- |
| Bought outright | Normal capital-allowance calculation |
| Hire purchase / finance where they will or may become owner | Allowance on the **cash price only** — "we shouldn't include the finance/interest element as the cost of the car" |
| PCP | **Withheld for review** |
| Lease / contract hire | **No allowance.** The allowable business element of the payments is an expense instead |
| Not sure | **Withheld for review** |

Two of these are redirects rather than refusals, and the distinction matters to the
customer's figure:

- A lease does not simply lose the allowance; its payments belong in motor expenses.
  Dropping the allowance without routing the payments would silently under-claim.
- HP qualifies, but on the cash price. The questions must therefore be able to
  separate cash price from total payable, which today they cannot — the only cost
  question is "how much did you pay for it?".

PCP and "not sure" get a new withheld reason,
`capital_allowance_finance_type_for_review`, rather than reusing
`capital_allowance_inputs_outstanding`. They are not outstanding — they are answered
and deliberately held, and a reason that says so is what lets staff see them. Aaron's
condition for lifting the hold is that we are "satisfied the questions establish the
actual nature of the agreement", which is a judgement a human makes.

**Open, and going back to him once drafted:** whether the review hold means a person
reads the agreement, or a further set of questions he would accept as establishing HP
versus PCP. He has not said, and the difference decides whether this scales.

## PR 4 — Aaron's second-check thresholds, and re-confirm instead of block

**Branch:** `fix/second-check-aarons-thresholds`.

### Thresholds

| Field | Before | After | Source |
| --- | --- | --- | --- |
| `maxExpenseRatio` | 0.6 | **0.30** | Aaron |
| `maxSingleClaimPence` | 500_000 | 500_000 (unchanged) | Aaron |
| `maxSingleCategoryRatio` | 0.4 | **removed from the interface** | Aaron: "Don't need this one" |
| `minMaterialsClaimedRatio` | 0.5 | **made inert** | never asked |

30% is **half** the placeholder that was offered and never corrected until now, so
this is materially stricter and will flag far more cases than the placeholder implied.
Expected flag volume is checked against real categorised data before the gate opens,
or the questions step floods.

`maxSingleCategoryRatio` is **deleted from `SecondCheckThresholds`**, not set to a
sentinel, so reinstating a rule the accountant declined becomes a visible type change
rather than a one-character edit. The `category_share_high` code and its rule go with
it, and the tests say why it is gone.

### The fourth threshold nobody asked him about

`minMaterialsClaimedRatio: 0.5` is ours. Opening the gate with it live would ship an
invented regulated figure to customers, which is what every gate in this repo exists
to prevent. It is therefore made inert: the rule cannot fire until he supplies a
tolerance.

**This has a cost that must be stated.** The `materials_claimed_low` **rule** is
Aaron's — he asked for it on 2026-08-13 ("we could have a warning as in part 1 if the
materials cost is less than what was stated"). Only the number is ours. Suppressing it
therefore withholds a check he requested, and it is the one flag that points at money
the customer is **owed** rather than at an over-claim: a subbie who believes the
materials on their CIS statement claimed themselves will quietly under-claim real
costs they hold invoices for. So the suppression errs against the customer, not
against HMRC. That is why the tolerance is the first numbered question in the reply
rather than a footnote.

Inert is implemented as `minMaterialsClaimedRatio: null` with the rule skipping on
null, so the field's absence is explicit in the type rather than expressed as an
unreachable number.

### Flags stop blocking

`POST /api/dashboard/authorise` currently returns 409 `second_check_flags` and refuses
the authorisation outright. Aaron ruled: "yes, ask them to double-check and confirm
it" — option (a), re-confirm, not option (b), halt for a human. So the hard block
becomes a re-confirmation step.

The body gains an acknowledgement. The first POST without it still returns 409 with
the flags, so the client can show them; a second POST carrying the acknowledgement
proceeds.

**The acknowledgement is validated server-side against the flags recomputed on that
request, never trusted from the body.** A bare `reconfirmed: true` would make the
whole check bypassable by a direct POST — the exact bypass the current route comment
worries about. The acknowledgement must name the flag codes currently firing; if the
recomputed flags differ from those acknowledged, it is a 409 again, because the
customer confirmed a different set of figures from the one being committed.

The acknowledged codes are snapshotted into the append-only `return_authorisations`
row alongside the figures. A re-confirmation is evidence that a specific warning was
shown and accepted, and it is worthless if it is not recorded.

**Note what softening this unblocks:** billing fires at authorisation. A flagged case
that previously could not authorise also could not be charged. After this change a
flagged, re-confirmed case can reach a charge. That is the correct reading of his
ruling, and it is not a side effect anyone should discover later.

### The constraint he restated

"The wording on the screen should also make clear that they are still approving the
whole return, not just the items we have highlighted." This is the second time he has
made this point, so it is the thing he cares most about here. It goes in the header,
in the `AuthorisationSummary` copy, and into a test — it is exactly the framing that
erodes as screens get tightened.

His "internal prompts… review prompts only, not HMRC limits or an indication that
anything below them is automatically correct" is quoted in the config header so nobody
later mistakes 30% for a rule from HMRC.

`SECOND_CHECK_SIGNED_OFF` flips to **true** in this PR.

### What the check still does not examine

A car's capital allowance is outside all of these rules by construction: they run over
`ExpenseComponents` and confirmed claims — box 20 — while an allowance reaches box 25
or 24.1 and reduces box 28. After PR 2 a 100% first-year allowance on an electric car
can be the single largest deduction the product produces, potentially larger than the
whole of box 20, and no second-check rule sees it. The existing header says this; PR 2
makes it more true, and the note is updated rather than left to age.

## PR 5 — disposal proceeds to box 10

**Branch:** `feat/disposal-other-business-income`.

`disposalProceedsToInclude()` stops being an all-or-nothing gate on turnover and
routes the proceeds to box 10. `DISPOSAL_BOX_SIGNED_OFF` flips to true, his words go
in the header, and the assertion in `config/disposal.test.ts` inverts.

Recompute's addition **moves off turnover**. Box 9 keeps CIS sales only, which is
enforceable rather than conventional: box 9 is customer-declared and never derived, so
nothing can quietly fold the proceeds back into it.

Box 10 needs coordinates measured and drift-tested, on the same terms as box 24.1.

### The ambiguity, recorded because the choice is ours

SA103S carries **two** boxes labelled as other business income:

- **Box 10** — "Any other business income not included in box 9", in the *Business
  income* section, feeding net profit at box 21.
- **Box 30** — "Any other business income not included in box 9 or box 10", in the
  *Calculating your taxable profits* section, added after box 28.

Aaron's sentence fits box 10 on the natural reading — it sits beside turnover, and
"not included in box 9" is precisely "keep it separate from the normal CIS turnover
figure". It does not exclude box 30. The two reach taxable profit by different routes,
so the tax due is identical while the composition is wrong, and a return in the wrong
one reconciles perfectly against every other figure. This is the same class of error
the box-25 exercise was built to rule out.

There is a further wrinkle: **box 10.1**, the trading income allowance, changes the
box 28 formula when completed ("Or if you've completed box 10.1: box 21 + box 26 +
box 27 minus box 10.1"). Box 10 is not a free-standing cell, and nothing in the app
writes 10.1 today. The box-28 formula must be checked against the 10.1 branch before
this ships, even though we never populate it, because a customer could.

Box 10 is committed to and printed. **The email states that the box choice is ours,
quotes both labels, and asks him to correct it** — it is not represented as his
ruling.

## The two reply emails

Drafted in Gmail, not sent. Both are replies on the existing threads so his inline
answers stay attached to the questions.

Structure follows what has worked with him: numbered questions, framed as tax rather
than law, with a recommended answer against each. Split by thread rather than merged,
because he answers per thread.

**Draft A — reply on `1a00fdc4b01e4df3` (box 25).** Thanks him for the confirmation
and reports the three changes built from it. States that box 24.1's position on the
form is ours and not something he has seen, with a generated pack for him to check.
Asks the PCP question: does holding for review mean a person reads the agreement, or
would a further set of questions satisfy him.

**Draft B — reply on `1a000c4e77524c49` (the five).** Confirms what is now live from
each answer. Carries three numbered questions:

1. **The materials tolerance.** His rule, our number, and it is currently suppressed —
   so a check he asked for is not firing, in the direction that costs the customer.
   This leads because it is the only one where waiting has a price.
2. **Box 10 or box 30** for disposal proceeds, quoting both labels, stating we have
   built box 10 and asking him to correct it.
3. **Box 24.1's rendered position**, if Draft A has not already covered it — kept in
   one place, not both.

The turn-away price question is deliberately **not** in either draft. A free
preparation is a cost and a promise, which makes it Rich's decision, and his reviewed
copy commits us to nothing on price. It is tracked as its own item.

## Testing

TDD throughout; `npm test`, `npm run typecheck`, `npm run lint` and `npm run build`
before each PR, and `npm run preview` for any PR touching the Cloudflare bundle.

The tests that carry real weight:

- **`allowanceTreatment` boundary table** — 0, 1, 50, 51 g/km crossed with
  new/used. The 50/51 edge already costs 3× the allowance; new/used now costs 5.5× on
  a zero-emission car.
- **Box 24.1 and box 10 drift tests** against the template's own cell grid, plus a
  rasterised eye-check that is not automatable and must not be skipped.
- **Box 28 arithmetic** with an allowance split across two boxes, and against the
  box 10.1 branch of the formula.
- **Withhold coverage** for a missing new/unused answer and for each finance type that
  holds, asserting no figure is produced rather than asserting a figure is zero.
- **Authorise route**: no acknowledgement → 409 with flags; acknowledgement naming
  stale codes → 409; acknowledgement matching current flags → saved, with the codes
  present on the stored row. A direct POST claiming re-confirmation without matching
  flags must not authorise.
- **Whole-return-approval copy** present wherever flags render.

## Out of scope

- Flipping `TR2_HINTS_SIGNED_OFF` — separate task, separate date.
- The turnaround time in `config/case-status.ts`. He handed this back to Gabriel, and
  his framing ("it should all be done by the system with no human bottle neck") means
  the honest figure is the system's, which is not known until the unattended path is
  proven on 2026-08-28. Setting it now would promise attended-flow speed while an
  operator is still clicking Categorise.
- The turn-away price.
- Whether the vehicle questions should fire without categorised motor spend
  (`XA3waKQiecHfZjMsBG4puN`). Pre-existing, and it bounds who reaches any of PR 2 or
  PR 3: a subbie with no `motor_and_fuel` bank line is asked nothing about a car and
  produces no withheld reason either.
- 2026/27 capital-allowance rates. The main rate drops to 14% from 6 April 2026 and is
  deliberately absent from the table.
