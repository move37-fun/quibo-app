# Billing — pricing decision record

What Quibo charges, who decided it, and in whose words. The reasoning behind each price
matters more than the number, because every one of these was a judgement Rich made verbally
or by email and the code only carries the outcome.

Companion docs: [stripe-go-live.md](stripe-go-live.md) for the account and go-live runbook,
[terms-fee-wording-draft.md](terms-fee-wording-draft.md) for the customer-facing wording.

## Current price — 4 Nov 2026

Every new Quibo mandate is £99, regardless of refund size or chargeable cohort.
`createMandate` uses `QUIBO_FEE_AMOUNT` directly. The old £49/£99 band calculator
and £10 launch price are retired from executable pricing code. Existing payment
rows keep their authorised amounts; an unpaid mandate at an old price needs a new
£99 confirmation before charge. The `first-20-free` and `internal` cohorts remain
unchargeable. The dated decisions below describe the earlier pricing history.

## Why this file exists

This history lived in the note of the Things task "Build the Stripe flat-fee charge for the
paid cohort" (`59Pt8Dsbc11uFj22E7APqt`). That note **exceeded the Things write cap and was
silently truncated**, ending mid-word at `if after £100 spend we dont hav`. Writes are cut at
roughly 10,000 **characters** while still reporting success, so nothing warned anyone. (This
line used to say "10,000 URL-encoded bytes"; the 24 Aug 2026 sweep measured every note in the
database and falsified that — see
[magic-link-signup-probe.md](magic-link-signup-probe.md#the-measurement-rule-corrected).)

**In this case the lost text is recoverable, and it is restored below** — unlike the
[Facebook batch record](facebook-batch-readiness.md), where it was not. The cut fell inside a
quotation from Rich that appears in full earlier in the same note and again as item 9 of the
batch go/no-go, so the sentence can be restored from those rather than guessed at. Only the
entry's own framing was lost, and it was headed "ALSO NEW, NOT A BILLING ITEM", i.e. a pointer
routing the stop-loss elsewhere — which is where it duly ended up. So no decision was lost
here, only a signpost.

## Historical state — 29 Aug 2026

**Four cohorts. The £10 launch offer is CLOSED; new leads pay the published bands.** Price
follows the cohort and nothing else ([config/billing.ts](../config/billing.ts)).

| Cohort (`leads.cohort`) | Price | Status |
| --- | --- | --- |
| `test-2` (`PAID_COHORT`) | £49 under a £999 claim, £99 at or above (`FEE_BAND_BOUNDARY_PENCE`) | **The price every new lead now gets.** Opened 29 Aug 2026 — see the entry below. |
| `first-20` (`LAUNCH_COHORT`) | £10 flat (`INTRODUCTORY_FEE_AMOUNT`) | **Closed to new leads**, still chargeable for anyone already holding it (assignment is write-once). Nobody real does. |
| `first-20-free` (`LEGACY_FREE_COHORT`) | unchargeable by construction | **Done** — PR #343 merged, and the 28 July Meta leads moved. For those leads only. |
| `internal` (`INTERNAL_COHORT`) | unchargeable | Our own walk-through rows. |

⚠️ **`INTRODUCTORY_PRICING_ACTIVE` stays `true`, and it is not the way to end the £10.**
It governs whether `LAUNCH_COHORT` is chargeable *at all*, so flipping it makes that cohort
**free**, not banded. The offer was closed by `LAUNCH_COHORT_ALLOWANCE = 0` plus
`PAID_COHORT_ASSIGNMENT_ENABLED = true` instead — see below.

`BILLING_ENABLED` is `true`. The charge fires **when the return file is handed over**, not at
filing and not on HMRC confirming a refund — see the 12 Aug decision below.

⚠️ **"First-20 stays free" is no longer true, and this note used to say it was.** The entry
below dated 12 Aug concluded that the existing First-20 cohort stayed free and that hard
safety rule #1 in `config/billing.ts` was unchanged. **#336 overturned that on 19 Aug** by
pricing `LAUNCH_COHORT` at £10, and CLAUDE.md now carries an explicit retraction. The
free-in-exchange-for-a-testimonial promise is instead being honoured by moving the 28 July
leads to a *separate* cohort (`first-20-free`, PR #343), not by keeping `first-20` free.

That same 12 Aug entry said **"do not mount the mandate form until this is answered"**. The
form is mounted and the tag was reused, so that instruction was **overtaken rather than
satisfied**. Anyone reading the trail below should read it as history, not as current
instruction.

## The decision trail

### 9 Jul 2026 — flat fee, with a guarantee (Rich)

Flat fee plus a refund guarantee, pricing to be tested. Explicitly ruled out no-win-no-fee
and subscription. Reported rather than emailed, so there is no thread to cite.

Build implication: a one-off `PaymentIntent` at handover, **not** the stored-mandate
`SetupIntent` the task originally assumed.

Two things gated the guarantee half, and both still stand if it is ever revived:

1. **Refund detection.** "Money back if the refund isn't N× the fee" reintroduces Aaron's
   blocker — we are not agents, so HMRC will not tell us what anyone was refunded. Honouring
   it needs the subbie to prove their refund (upload the HMRC letter, or stay on the bank
   feed). That proof path is the real cost.
2. **Aaron sign-off.** A refund guarantee is regulated customer-facing copy and a
   conservative-estimate risk (the Tommy's Tax failure mode), and it sits against the §16 "no
   guaranteed refund" line. Rich owns the conversion call; Aaron owns whether the guarantee
   is safe to make.

### 10–11 Aug 2026 — not a flat fee any more: bands (Rich)

Rich, Friday-update thread, 14:54 on 10 Aug: bands keyed to **claim size** rather than a
percentage, because "I think has be fixed in UK". **A straight percentage of the refund was
explicitly rejected** — banding reaches nearly the same economics without reading as
contingent-fee work, which keeps distance from acting as an agent. Anyone reopening pricing
should read that before proposing a percentage again.

**The economics put to him:** at the measured £8.87 cost per lead, break-even conversion from
lead to filed return is about **9% at £99** but about **18% at £49**, against **4.3% measured
today**. So a £49 band cannot pay for its own acquisition on current numbers.

**He moved the boundary in response**, 14:32 on 11 Aug: *"I think we do £49 for under £999
over that £99? As u said if not the cost is to expensive, once we get affiliate we can test
different, it dont matter at moment as we charging £10 - just put usually £99, the £10 for
first 20 customers"*.

So **£49 under £999, £99 at £999 and above** — not the £2,000 boundary previously recorded. He
moved it because of the break-even figures, and it is the right answer: a typical CIS refund
runs into the low thousands, so almost every real customer sits in the £99 band while "from
£49" stays an honest advertised entry price. Price testing waits for the affiliate programme.

**One advertising risk raised with him, not a pricing one:** "just put usually £99" while
charging £10. A "usually" or "was" price must be one actually charged for a reasonable
period, and we have never sold at £99. Suggested instead: "£99 from September, first 20 pay
£10", or simply "first 20 pay £10". **Still awaiting his preference** — it changes copy, not
code.

**Still ambiguous, and not yet blocking:** whether the "extra £ for the other 3 years" uplift
he described on 10 Aug sits *on top* of the band, or whether the band covers the whole claim
however many years it spans. Four-years-back is not built, so the charge step does not need it
— but it must be settled before that work lands. Asked 11 Aug, unanswered.

### 12 Aug 2026 — the charge trigger (Rich)

Thread "Two things to settle before we charge a card", his reply at 10:15, answered inline.

**He agreed to charge earlier and rewrite the published terms, then defined the trigger
himself:** *"Yes I agree once we give them the file to load into HMRC website we charge, if
for any reason they choose not generate file we dont"*.

So the trigger is **the moment we hand over the generated return file** — not "at filing", and
not on HMRC confirming a refund. This is better than what was proposed: the subbie files on
HMRC's own website, so we never observe filing, whereas file generation is an event we control
and can record. No file generated ⇒ no charge. In this codebase that is the prepare-return /
PDF generation step, so that is where the charge mounts.

**What that obliged us to rewrite — since done.** The no-win-no-fee promise was published in
at least five places, every one of which became untrue under his trigger. **All five were
rewritten on 13–14 Aug and the new wording is live on production** (verified on `origin/main`:
every surface now says we charge when the finished return is handed over, and the old
£99/£299 "last two years / full four" pricing is gone). The list is kept as the record of what
had to change, not as outstanding work:

- [app/terms/page.tsx](../app/terms/page.tsx) §3 — "only charged once HMRC has confirmed a refund"
- the same file §6 — "We never charge a card before those conditions are met"
- [app/page.tsx](../app/page.tsx) — "It's no-win, no-fee… £99 for the last two years or £299 for the full four"
- [components/pseo/HowItWorks.tsx](../components/pseo/HowItWorks.tsx) — twice: "you only ever pay a flat fee if a refund lands" and "We charge a flat fee only once it's confirmed"
- [components/site/Footer.tsx](../components/site/Footer.tsx) — "a flat fee on success"

**Aaron did review the replacement wording, and this is worth stating precisely because it is
easy to get backwards.** He answered all four questions on 13 Aug 2026 and **two of his
answers changed the copy** — the fee paragraph was self-contradictory and the estimate
sentence came out ([terms-fee-wording-draft.md](terms-fee-wording-draft.md)). What remains
outstanding is a **formal sign-off line**, not the review itself. So "fee wording no
accountant has reviewed" is not an accurate description of the current state; "reviewed, his
edits applied, never formally signed off" is.

One question from that exchange moved to **Rich**, not Aaron: whether to keep a floor so we
never charge on a small estimate.

### 12 Aug 2026 — the £10, reframed (Rich)

*"We give them the discount as long as they do us video review, if not they ask why only £10
we use it as we need reviews, if after £100 spend we dont have sign ups we need stop and speak
ok"*.

So £10 was framed as a **discount conditional on a video review**, not as a "first 20" cohort.
He did not say the existing free First-20 now pay £10, and they had already been promised free
in exchange for a video — which is why this entry originally concluded that First-20 stayed
free. **See the retraction at the top: #336 went the other way, and the promise is now kept by
splitting the July leads into `first-20-free` instead.**

**One mechanical gap, assumed rather than re-asked:** a discount conditional on a review
cannot be enforced at charge time, because the review happens afterwards. Read as: charge £10,
and use the low price as leverage to ask for the review, with no enforcement and no clawback.
That is the simplest build and matches his words. Say so before building if anyone disagrees.

**The restored tail.** The truncated entry read "ALSO NEW, NOT A BILLING ITEM: a spend
stop-loss — 'if after £100 spend we dont hav". The full quotation is the one above, and the
stop-loss was routed to the campaign checklist, where it is item 9 of the
[batch go/no-go](facebook-batch-readiness.md). Rich confirmed and tightened it on 19 Aug: the
£100 stop is unconditional, and a signup counts as a **paid** customer.

### 28–29 Aug 2026 — the £10 ends; the published bands stand (Rich, decided by Gabriel)

Gmail thread **"Update"**, started by Rich on 28 Aug.

Rich, 28 Aug, having seen the campaign results: *"I want u decide if £10 or £50, ask me if u
not sure, or pros and cons, I just trying think how testing with £10 helps now its built we
need get them on paying somehow or it dont work, we can just do £99 half price for next 20
customers £49 or whatever ? Its still cheap"*.

So he put the decision to Gabriel rather than making it, and floated a **third** option — a
half-price-for-the-next-20 discount off £99.

Gabriel's answer, 29 Aug, taking both parts:

- **End the £10.** *"It was there to prove people would pay something; now the thing is built,
  the question is whether they'll pay a real price, and £10 doesn't test that."*
- **Skip the half-price idea**, because the £49/£99 structure is already published on the
  homepage and in Terms, scales with the refund, and needs no explaining: *"I'd rather keep it
  than add a discount we'd have to withdraw later."*
- **Close the gap between published and charged**: *"£49/£99 is what the site says, but
  there's still a £10 launch price live in the app from the test. I'm switching that off
  before campaign 3."*

Rich replied the same morning with inline comments on the rest of the email and **made none on
the pricing section**. Treat this as decided, not as awaiting him.

**What "before campaign 3" bought.** Campaign 3 is the first traffic to meet the real price,
so the point was to have the site and the charge agree *before* anyone arrives, rather than
explaining a discrepancy afterwards.

**How it was closed, and why it took two lines rather than one.** Neither obvious one-liner
works alone:

- `INTRODUCTORY_PRICING_ACTIVE = false` makes `LAUNCH_COHORT` **free** — it is the only route
  by which that cohort is chargeable. That direction is deliberate (ending the introductory
  phase must never silently charge a testimonial customer full price), so it is the wrong
  lever here and stays `true`.
- `PAID_COHORT_ASSIGNMENT_ENABLED = true` alone changes nothing either, because
  `cohortForServedCount` also requires `served >= LAUNCH_COHORT_ALLOWANCE`, and **one** client
  had ever been served against an allowance of 20.

So both: `LAUNCH_COHORT_ALLOWANCE` 20 → **0** (no launch places remain — an offer withdrawn,
not a count that ran out) and `PAID_COHORT_ASSIGNMENT_ENABLED` → **true**. A third flag
(`LAUNCH_COHORT_OPEN`) was considered and rejected: it would have preserved the historical
`20` at the cost of a third interacting boolean in money code.

⚠️ **To reopen the launch offer, raise the allowance too.** Flipping
`PAID_COHORT_ASSIGNMENT_ENABLED` back alone reintroduces the £10 by the back door, because
every new lead falls to `LAUNCH_COHORT` again.

**Nobody was repriced, and the live check inverted an assumption.** Gabriel told Rich *"One
card mandate saved this morning is on the £10 — I'll leave that one alone rather than reprice
someone retrospectively."* Checked against quibo-live on 1 Sep: that mandate belongs to
`gabriel+subcontractor3@move37.fun` ("John DOe"), one of **three** rehearsal rows created on
28 Aug — the other two uncohorted (`gabriel_subcontractor3@`, `gabriel+subcontractor4@`, "John
Doe" / "Jane Doe"). **No real customer had ever been assigned a cohort or charged**, so
closing the offer repriced nobody at all. Census at the close: 28 `first-20-free`, 5
`internal`, 2 NULL, 1 `first-20`; `payments` held two £10 rows, both rehearsals (21 Aug
succeeded, 28 Aug `mandate_pending`). The three 28 Aug rows are relabelled `internal` — see
[stripe-go-live.md](stripe-go-live.md) §8, since `supabase-live` is read-only and this is a
hand-run statement.

**One customer-facing surface had to change with it.**
[components/upload/NextStepsPanel.tsx](../components/upload/NextStepsPanel.tsx) is the only
page that names a price, and it read the £10 from config unconditionally — its own header
comment instructed *"never mention the £49/£99 bands here"*. Shipping the config change alone
would have quoted £10 to a subbie who is then charged £49 or £99. It now names both bands and
the inclusive £999 boundary, from config.

## A reasoning error left visible on purpose

The note used to claim the Stripe account's live activation was "unverified, and every product
on it appears to be in sandbox". **Both halves were false.** Verified against the live Stripe
API on 11 Aug with a read-only restricted key: `acct_1T6DGUAnoseFtqQt` (Allen Living Limited)
is fully activated — `charges_enabled`, `payouts_enabled`, `details_submitted` all true, no
outstanding requirements, card payments active — and it had already taken live charges, the
most recent on the day of the check.

The mistake was switching the dashboard to sandbox to find the other products, then treating
what sandbox showed as evidence about live mode. Recorded rather than deleted so it is not
repeated. Full verdict and runbook: [stripe-go-live.md](stripe-go-live.md).

## What used to block the charge, and where each stands

1. **No Stripe keys wired anywhere** — staging's `STRIPE_PUBLISHABLE_KEY` was the literal
   `pk_test_REPLACE_ME`. **Resolved 12 Aug**: a separate Stripe sandbox named "Quibo"
   (`acct_1U3Y6nAjf7bFK8Y0`, GB/gbp, empty) with test keys in `.dev.vars`, and the rail proven
   end to end by `npm run probe:stripe` (PR #249): mandate → confirm → read the method back →
   off-session charge → idempotent replay returning the *same* PaymentIntent → decline raising
   `StripeCardError`. Note the sandbox's own descriptor is "QUIBO", composing "QUIBO* QUIBO",
   so it can **never** verify the "MOVE37 QUIBO" line — that is only checkable against live
   Allen Living.
2. **The band was not built** — `QUIBO_FEE_AMOUNT` was a lone flat `9900` placeholder.
   **Resolved by #336**, which added the bands and the £10.
3. **Nothing was mounted** — `CardMandateForm` and `POST /api/billing/charge` were imported by
   nothing, deliberately. **Now mounted** (12 Aug, `AuthorisationFlow`).

**The probe found a real defect, now fixed:** the `SetupIntent` was created with
`automatic_payment_methods` enabled and Stripe's default `allow_redirects: "always"`, which
offers Klarna/Bancontact/Revolut Pay. Confirming one demands a `return_url` that
`CardMandateForm` does not pass, so the mandate would have failed in the browser — and a
redirect method cannot be charged off-session later anyway. Pinned to `allow_redirects:
"never"`.

## Still open

- **Aaron's formal sign-off on the fee wording.** He reviewed it and his edits were applied,
  so this is a missing sign-off rather than unreviewed copy — see above. Two other task notes
  currently overstate this as "wording no accountant has reviewed" and describe the five
  no-win-no-fee claims as still published; both were true on 12 Aug and are not true now.
- **`terms-fee-wording-draft.md` rests on a stale safety argument.** Its header justifies
  publishing before sign-off on the grounds that "`BILLING_ENABLED` is still `false`: no card
  can be saved and no charge can fire". That flag has been `true` since 13 Aug, so the
  reasoning that made the early publish safe no longer holds and the doc should be re-argued
  rather than left implying a protection that is gone.
- **Rich's preference on the "usually £99" anchor** — copy, not code.
- **Whether the four-year uplift sits on top of the band** — needed before four-years-back is
  built.
- ~~The hand-run statement moving the 28 July leads to `first-20-free`.~~ **Done 19 Aug 2026**
  — verified against quibo-live, whose census now reads exactly the predicted 28
  `first-20-free` + 3 `internal` + 0 `first-20`. So no live lead is chargeable today: the next
  new web-form lead will be the first to carry `first-20` and its £10.
- **The refund guarantee** is not built and both its gates above still stand.
