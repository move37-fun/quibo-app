# Fee wording rewrite — APPLIED to the pages, Aaron's sign-off still outstanding

**Status: APPLIED, 13 Aug 2026.** Gabriel's call, made twice: *"We'll change it based
on Aaron's reply"* and *"we'll merge develop into live soon, so the Terms rewrite will
be live soon."* The copy below is now what `app/terms/page.tsx` and the eight other
surfaces in the table actually say. This document is kept as the rationale and the
audit trail — the reasoning for each change, and Aaron's four open questions — not as
a proposal.

**What that does and does not mean.** It is safe because `BILLING_ENABLED` is still
`false`: no card can be saved and no charge can fire, so the published words describe
a rail nobody is on yet. It removed the *worse* state, where the site promised
*"we never charge a card before HMRC confirms"* while the built code charges at
handover — publishing accurate copy early beats publishing a false promise.

**Aaron answered all four on 13 Aug 2026, and two of his answers changed this copy** —
the fee paragraph was self-contradictory and the estimate sentence came out. See
[Aaron's answers](#aarons-answers--received-13-aug-2026-all-four); the wording below
is the revised version, not what he was sent. One item is now **Rich's**, not Aaron's:
whether to keep a floor so we never charge on a small estimate.

**Earlier instruction, now superseded** (recorded so the reversal is visible rather
than silently edited away): this section previously read *"Do not merge this into the
live pages as part of a mount PR — the rewrite lands only after sign-off."* That was
the right default while nothing was mounted. The mount landed on 12 Aug 2026 and the
release to production is imminent, which made "leave the false promise published" the
riskier of the two options.

**Decisions already taken, so nobody re-opens them:** Rich set the charge trigger
(handover of the completed return) and the refund policy (full refund until the
customer downloads it) on 12 Aug 2026. Aaron has the four tax and estimate questions
at the end of this doc and has not yet replied. The cancellation question is
**closed** — see section 5.

## Why it has to change

Our published Terms promise something the built code does not do, and Rich has now
decided in favour of the code rather than the promise.

| | |
| --- | --- |
| **Terms §3 + §6 say** | *"You are only charged the flat fee once HMRC has confirmed a refund and that refund is greater than the fee"*, and in bold: *"We never charge a card before those conditions are met."* |
| **The code does** | Charges when the return is produced. Nothing in the codebase can tell whether HMRC has paid — we are not the subbie's agent, so HMRC tells us nothing. |
| **Rich decided, 12 Aug 2026** | *"once we give them the file to load into HMRC website we charge, if for any reason they choose not generate file we dont"* |

Keeping the promise would mean building refund detection: the subbie proving payment
by sending the HMRC letter, or staying connected to his bank so we can watch the
money land. That is the expensive path Aaron's "we are not agents" point already
made hard, and Rich chose not to take it.

**One fact makes this safe to change now rather than awkward.** `BILLING_ENABLED`
has never been `true`, so no mandate has ever been created and no card has ever been
saved — the `payments` table on production is **empty (0 rows, verified 12 Aug
2026)**. Nobody is on the old terms with a card on file, so there is no existing
customer whose deal changes. That will stop being true the day billing goes live, so
this is the cheap moment to fix it.

## The trigger, stated precisely

We charge **when we hand over the completed return**, not when HMRC pays.

This is deliberately not "when your return is filed": the subbie submits it himself
on HMRC's website, so filing is an event we never observe and could not evidence if
a charge were disputed. Producing the return is an event we control and record.

No return produced ⇒ no charge. That is Rich's *"if for any reason they choose not
generate file we dont"*.

---

## Proposed copy

### Section 2 — currently "A flat fee, never a percentage"

**Current (live):**

> We charge a single, fixed fee for using Quibo — the flat fee shown at sign-up. It
> is the same amount whatever the size of your refund: we **never** take a
> percentage or a cut of what you get back. The fee that applies to you is the one
> stated up front, before you commit, with no hidden extras.

**Problem:** "the same amount whatever the size of your refund" becomes untrue the
day the bands ship (£49 / £99 by claim size).

**First draft — REJECTED by Aaron, 13 Aug 2026:**

> We charge a single, fixed fee for using Quibo. It is never a percentage of your
> refund and never a cut of what you get back — however large your refund turns out
> to be, our fee does not grow with it.
>
> The fee depends on the size of the claim we prepare, not on what HMRC eventually
> pays you: **£49** where the claim is under £999, and **£99** where it is £999 or
> more. Whichever applies to you is shown before you commit, and that is the amount
> you pay. No hidden extras.

**Aaron:** *"The second sentence contradicts the first. You say the fee doesn't grow
with the refund, but then say if your refund is over £999 the fee rises to £99. This
needs rewording to make sense and make clear."*

**He is right, and it is worth being precise about why.** The band is set from the
claim, and the claim *is* the refund being claimed (`claimPence` is
`result.overpaidPence` — see `AuthorisationFlow`). So the fee does grow with the
refund; it just grows once, in a single step, rather than continuously. "Our fee does
not grow with it" was simply false, and it was false in the direction that flatters us.

**Applied — heading "A fixed fee, never a percentage":**

> We charge a single, fixed fee for using Quibo — **never** a percentage of your
> refund, and never a cut of what you get back.
>
> There are two prices, and the size of the claim we prepare decides which one you
> pay: **£49** where the claim is under £999, and **£99** where it is £999 or more.
> That is the whole of it — **£99 is the most we ever charge**, however large your
> refund turns out to be. The price you are shown before you commit is the price you
> pay, with no hidden extras.

The fix is to state the **cap** rather than to deny the step. "£99 is the most we ever
charge" is the true and checkable version of what the rejected sentence was reaching
for — `feeToChargePence` cannot return more than `QUIBO_FEE_AMOUNT`.

### Section 3 — currently "No win, no fee"

**Current (live):**

> You are only charged the flat fee once HMRC has confirmed a refund and that refund
> is greater than the fee. If your claim doesn't result in a refund, or the refund
> doesn't exceed the fee, you pay nothing.
>
> Your refund is always paid directly to your own bank account by HMRC. Quibo never
> receives your refund and never nominates itself to be paid on your behalf — the
> money goes to you.

**Proposed — heading "When we charge"** (first paragraph replaced, second kept
verbatim):

> We charge when your return is ready: the moment we hand you the completed return
> to submit to HMRC. That is the point at which our work is done and yours begins —
> you submit it yourself, on HMRC's website, in your own name.
>
> If we never produce a return for you, we never charge you. If you check your
> figure and go no further, there is nothing to pay.
>
> We do not wait for HMRC to pay you before we charge, and we do not promise that
> your refund will be larger than our fee. Our estimate is deliberately
> conservative and always labelled an estimate — but HMRC decides what you are
> owed, and that decision can differ from any estimate.
>
> Your refund is always paid directly to your own bank account by HMRC. Quibo never
> receives your refund and never nominates itself to be paid on your behalf — the
> money goes to you.

**Note the "no win, no fee" heading and claim go entirely.** That is the substance
of the change, not a softening of it. Saying it plainly is safer than keeping the
phrase and qualifying it into meaninglessness.

### Section 5 — "Your right to cancel (14 days)"

**Current (live):**

> You have a statutory right to cancel within 14 days of signing up, without giving
> a reason. If you cancel within this period and no fee has yet become due, you owe
> us nothing.

**Why it has to move.** That "and no fee has yet become due" qualifier was doing all
the work: under the old promise we charged weeks later, after HMRC confirmed, so a
fee had almost never become due inside 14 days and the clause never fired. Charging
at handover means the fee becomes due **inside** the window on nearly every customer.

**Rich decided the policy on 12 Aug 2026:** *"they can cancel for refund anytime
before they open the file for HMRC"*.

**Proposed — heading kept, second sentence replaced:**

> You have a statutory right to cancel within 14 days of signing up, without giving
> a reason.
>
> On top of that, you can cancel for a **full refund at any time before you download
> your completed return** — even after we have prepared it, and even after we have
> taken the fee. Once you have downloaded it, the work has been delivered to you and
> the fee stands.
>
> If you cancel before we have prepared anything, there is nothing to pay.

**Note this is deliberately more generous than the statutory minimum**, and that is
what makes it the safe option rather than the risky one. Normally a trader keeps the
fee for a service delivered inside the cancellation window only where the customer
expressly asked for work to start and acknowledged losing the right. We ask for
neither. Offering a refund right up to the moment of use gives away at least as much
as the statutory right would, so there is nothing to engineer around and no reason to
put the wording in front of a solicitor before going live at £49/£99.

### Section 6 — "Saving your card"

**Current (live):**

> When you save a payment card with us, you pre-authorise us to charge the flat fee
> to that card off-session (without you needing to be present). We will only ever
> make that charge **once your refund has been confirmed by HMRC and exceeds the
> fee** — consistent with our no-win-no-fee terms above. We never charge a card
> before those conditions are met.

**Proposed:**

> When you save a payment card with us, you pre-authorise us to charge our fee to
> that card off-session (without you needing to be present). We will only ever make
> that charge **once we have handed you your completed return to submit** —
> consistent with "When we charge" above.
>
> The amount is the one shown to you at the moment you saved your card, and it does
> not change afterwards. If we never produce your return, your card is never
> charged, and if you change your mind before you download it we refund you in full.

That second paragraph is not decoration: it describes a guarantee the code now
enforces. The fee is resolved once, stored against the payment record, and the
charge uses the stored figure — so a later change to our pricing cannot re-price a
card already saved.

---

## A Terms-only change is not enough — all nine surfaces changed together

The same promise was published in **eight other places**. Changing Terms alone would
have left the site contradicting its own Terms, which is worse than the original state
because it looks like small print overriding a headline claim. **All nine were changed
in one commit, 13 Aug 2026**, for that reason.

Two things went further than the table below asked, both flagged for Rich:

- **The £99 / £299 year-based plans became the £49 / £99 claim-size bands.** The table
  called only for "both price shape and trigger"; this is the concrete shape. It is the
  newest pricing decision (Rich, 12 Aug 2026) and the only one the code can charge —
  `feeToChargePence` has no year dimension, and `config/billing.ts` says outright that
  the £299 older-years charge is a later, separate build. So the site was advertising a
  tier with no charge path. **The four-year *capability* is not sold on price any more;
  if the £299 upsell is real, it needs its own build and its own copy.**
- **`components/pseo/TrustStripFixed.tsx` was also touched**, which the table omits —
  only "flat" → "fixed" for one vocabulary, plus a comment that misquoted
  `TrustStrip.tsx`'s wording. It quotes no price and made no trigger claim.

| File | Text before | Needed |
| --- | --- | --- |
| `app/page.tsx` (HOW_IT_WORKS) | "We only charge once it's confirmed." | New trigger |
| `app/page.tsx` (PLANS ×2) | "No-win, no-fee" · "Charged only when your refund lands" · "Only charged if you're owed more than the fee" | Remove; also **£99 / £299 two-tier contradicts the £49/£99 bands** |
| `app/page.tsx` (FAQ "What does it cost?") | "£99 for the last two years or £299 for the full four… no-win, no-fee: you're only charged once your refund is confirmed" | Both price shape and trigger |
| `components/pseo/HowItWorks.tsx` | "you only ever pay a flat fee if a refund lands" | New trigger. **Renders on every pSEO trade and town page** |
| `components/pseo/HowItWorks.tsx` | "We charge a flat fee only once it's confirmed — never a cut." | New trigger |
| `components/site/Footer.tsx` | "We charge a flat fee on success — never a percentage — and you can cancel within 14 days." | "on success" goes. The bare "cancel within 14 days" becomes the section 5 policy: *"a fixed fee, never a percentage, and a full refund any time before you download your return"* |
| `app/about/page.tsx` | "it's no-win, no-fee: you're only charged once your refund is confirmed" | New trigger |
| `TrustStrip.tsx`, `app/layout.tsx`, `CaptureStep.tsx` | "Flat fee from £99" | Now "from £49" |

---

## Aaron's answers — received 13 Aug 2026, all four

Asked 12 Aug, answered inline in red on 13 Aug. Verbatim, because two of them changed
the copy.

1. **Does banding the fee by claim size still keep us clearly outside acting as an
   agent?** → **"ok"**. The two-band structure stands; it is not a contingent fee. This
   was the question that could have killed the bands, and it did not.

2. **Is "we hand you the completed return to submit to HMRC" accurate?** → **"this
   should be ok."** With a forward-looking caveat on the surrounding paragraph: *"That's
   correct for now, but we are going to look into them submitting through our software,
   so will need re wording then."* **Nothing to change today** — but if in-app submission
   is ever built, this section and the mandate sentence in `CardMandateForm` both
   describe an event that no longer happens, and both must move together.

3. **Is the estimate conservative enough to drop "only if the refund exceeds the
   fee"?** → **Not his call: "This is Rich's call."** His view, for Rich: *"I think £49
   bottom fee is still cheap enough for them to pay. We may then open the market to sole
   traders that do not have cis stopped. Again though, this i richs call as this is
   strategy to get customers."* So **no floor is being built**, and Aaron is not asking
   for one. ⚠️ **This is the one open item that could still change what we build** — if
   Rich wants a floor (no charge where the estimate is below some multiple of the fee),
   that is new logic in `feeToChargePence`'s callers, not a copy edit.

4. **Does the section 3 estimate sentence hold?** → **"Remove this, it implies our
   figures can be wrong."** Removed from section 3.

   **What was NOT removed, deliberately:** section 4, *"Estimates, not guarantees"*,
   which is pre-existing, was not part of what he reviewed, and says the same thing in
   its own right (*"a conservative estimate, not a guarantee… we can't promise a
   specific amount, or that you'll receive a refund at all"*). Aaron's objection is to
   that caveat sitting in the paragraph that takes the money; deleting the caveat
   everywhere would leave us charging with no estimate disclaimer at all, which is worse
   for us, not better. Section 3 now points at section 4 instead of repeating it.

**On the 14-day question, which was flagged to him as explicitly NOT his to sign off:**
*"No idea on this one. Its not like they can return the product, they will have received
the service already."* Treated as **no answer**, which is what it is — the refund-until-
download policy stands on Rich's decision and on being more generous than the statutory
minimum, not on this.

**Status: Aaron's two requested changes are applied. He has not seen the replacement
section 2 wording**, so a short confirmation of that one paragraph is worth sending
before `BILLING_ENABLED` flips — not a re-review of the whole document.

## What this costs to build

Rich's refund policy is not free, and neither consequence is obvious from his one
sentence.

**1. "Before they open the file" is not observable — a download is.** We cannot know
whether someone opened a PDF. There is no customer-facing download tracking anywhere
today: `return_declarations` has no such column, and every download-tracking path in
the repo is admin-side and audit-gated (`lib/admin/files.ts`, `FileLink.tsx`). So
**T6 gains a requirement: record the moment the customer downloads their return**,
and the customer wording says "download" because that is the event we can evidence.
Promising a refund "until you open it" while only being able to prove a download
would put us on the wrong side of our own words.

**2. It needs a refund path, which does not exist.** No refund code is built and none
should be for now: at 20 customers × £10, refunds go **by hand in the Stripe
dashboard**. `refunds.create` is already proven working on the account by
`npm run probe:stripe`, so this is a couple of clicks rather than a build. Revisit
only when volume or price makes hand-processing silly.

## Noted, not escalated

Recorded here rather than sent to anyone, per the standing rule: an item goes to Rich
only when it changes what we build or would mean taking money on a promise we are not
keeping. These are neither.

- **A statutory cancellation right may outlive our refund policy.** Because we obtain
  no express-request-and-acknowledgement, the statutory right arguably survives the
  download that ends our own refund offer. We are not mis-selling — we will honour
  what we publish — so this sits here as residual exposure rather than as a decision
  for anyone. It gets cheaper to revisit, not dearer, as volume grows.
- **"Usually £99" while charging £10.** Raised with Rich on 11 Aug, still unanswered,
  copy-only. A "usually" or "was" price normally has to be one actually charged for a
  reasonable period, and we have never sold at £99. Suggested alternative that keeps
  the anchor: *"£99 from September — first customers pay £10"*.
- **Whether the £10 review discount needs its own line in Terms.** The review is not
  enforced (it happens after the charge, with no gate and no clawback), so £10 is
  simply the price for those customers. If it is ever presented as conditional, that
  changes.
