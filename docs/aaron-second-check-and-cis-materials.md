# Draft email to Aaron — second-check thresholds, CIS materials, and the mileage tier

**Status:** in a Gmail draft as of 2026-08-12, to `accountant@example.com`, not sent. Gabriel
reviews and sends. Batched deliberately into ONE email — the standing rule is not to add to
his queue blind, since four unanswered questions across two emails in forty minutes buried
all three.

**Not urgent, and none of it blocks go-live.** Every one of the three sits in the
under-claiming or do-nothing direction already: the second check is behind a closed gate so
it simply does not run; the CIS materials figure is not read into any box today; and the
mileage tier is aggregated across vehicles, which is the smaller of the two possible claims.
Say so in the covering line — it is what makes a slow reply fine rather than a blocker.

**Why an email and not a link:** he will not open a GitHub markdown file. Paste the body
below into the mail itself.

---

## Context for us, not for the email

- **Q1–Q3 (thresholds)** unblock `SECOND_CHECK_SIGNED_OFF` in
  [config/second-check.ts](../config/second-check.ts), which is `false` with provisional
  placeholder figures. Nothing reaches a customer until he answers.
- **Q4–Q5 (CIS materials)** decide whether the double-count the document-intake rule warns
  about is real. **It may not be** — the framing in that rule assumes the CIS statement's
  materials figure is an *expense*, and if it is actually part of turnover then there is no
  double count on the expense side at all. Do not build overlap detection until he answers:
  the wrong rule here is worse than no rule.
- **Q6** is a courtesy flag, not a question — two new customer questions were added and he
  signed off the original set.
- **Q7 (mileage tier)** was added on 2026-08-12, out of the method-lock re-key (PR #264).
  Re-keying the lock to the vehicle made it possible for one subbie to run mileage on two
  vehicles at once, which is what raises the question — his 2026-08-10 reply confirmed the
  *rates* (45p/25p) and the per-vehicle *method* rule, and says nothing about the 10,000-mile
  threshold. **Not blocking:** `computeExpenseComponents` already totals miles across
  vehicles and tiers once, which consumes the 45p band a single time and is the
  under-claiming direction. Per-vehicle tiering could only ever produce a larger claim, so
  it is the answer we must not assume. If he confirms per-vehicle, the loop in
  [lib/recompute/expenses.ts](../lib/recompute/expenses.ts) is where it changes.

---

## Email body

> Subject: Two tax questions on the refund checker — no rush
>
> Hi Aaron,
>
> Two things on the automated checks, neither urgent — both are switched off until you
> confirm, so nothing is waiting on a fast reply.
>
> **Part 1 — when should we ask a subbie to double-check their own figures?**
>
> We can flag a claim back to the customer to re-confirm before it goes anywhere. These are
> fixed rules, not a judgement call by the software. Suggested starting points, happy to be
> told they're wrong:
>
> 1. Total expenses above **60%** of what they were paid — worth a second look? *(suggested:
>    yes, 60%)*
> 2. Any single category — all their motor costs, or all their materials — above **40%** of
>    what they were paid? *(suggested: yes, 40%)*
> 3. Any single payment they've claimed above **£5,000**? *(suggested: yes, £5,000)*
> 4. When one of these fires, should it just ask them to confirm again, or should it stop
>    the return until someone looks at it? *(suggested: ask them to confirm again)*
>
> **Part 2 — materials on a CIS statement**
>
> A CIS payment and deduction statement usually shows a materials figure that's excluded
> from the 20% deduction. We want to be sure we're treating it consistently with what the
> subbie tells us they were paid, and with what they've actually spent.
>
> 5. When we ask a subbie for their "total paid before deductions" for the year, should that
>    figure **include** the materials element shown on their CIS statements? *(suggested:
>    yes — it's all turnover)*
> 6. If it does, is their own spend at a builders' merchant still a normal allowable expense
>    on top, or is there any risk of counting the same thing twice? *(suggested: yes, normal
>    expense, no double count — but this is the one we're least sure of)*
>
> **Part 3 — mileage when someone runs two vehicles**
>
> Following on from the mileage change you confirmed on the 10th: a subbie can now be on the
> mileage basis for more than one vehicle in the same year — a van and a pickup, say. The
> 45p rate applies to "the first 10,000 business miles", and I want to be sure whose 10,000
> that is.
>
> 7. If someone does 8,000 business miles in the van and 6,000 in the pickup, is that 14,000
>    miles total — first 10,000 at 45p, the remaining 4,000 at 25p? Or does each vehicle get
>    its own 10,000 at 45p? *(suggested: one 10,000 allowance for the person, not per
>    vehicle. That's what we do today, and I've deliberately picked the lower of the two —
>    if it's per vehicle we're currently under-claiming for anyone with two vehicles.)*
>
> **One thing to flag, not a question.** We've added two questions the subbie now answers
> themselves: how many months of the year they worked from home (the flat rate is per month,
> so we can't assume twelve for someone who started mid-year), and their total paid plus CIS
> deducted for the year. Shout if you'd rather either was asked differently.
>
> Thanks,
> Gabriel
