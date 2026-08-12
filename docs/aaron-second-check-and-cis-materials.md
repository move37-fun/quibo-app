# Draft email to Aaron — second-check thresholds and the CIS materials question

**Status:** draft, not sent. For Gabriel to send once he has checked what is already
outstanding with Aaron — the standing rule is not to add to his queue blind, since four
unanswered questions across two emails in forty minutes buried all three.

**Not urgent.** Both items sit behind closed gates and nothing ships on either answer, so
say so in the covering line — it is what makes a slow reply fine rather than a blocker.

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
> **One thing to flag, not a question.** We've added two questions the subbie now answers
> themselves: how many months of the year they worked from home (the flat rate is per month,
> so we can't assume twelve for someone who started mid-year), and their total paid plus CIS
> deducted for the year. Shout if you'd rather either was asked differently.
>
> Thanks,
> Gabriel
