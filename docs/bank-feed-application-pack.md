# Bank-feed aggregator — application pack

> Ready-to-paste answers for the **Plaid** onboarding forms and the first compliance call. The
> **why** behind the provider choice is in [bank-feed-aggregator.md](bank-feed-aggregator.md).
>
> **Gabriel submits these** — applications are binding and need your identity. **The pack is
> complete**: entity, director, beneficial-ownership, infrastructure and volume details are all
> confirmed. No placeholders remain.
>
> ⚠ **TrueLayer declined this pack in July 2026 and gave no reason.** Everything below is
> vendor-neutral except Step 1 (console signup) and Step 8, so it is re-submitted to Plaid
> essentially unchanged. Steps 2–6 in particular were never TrueLayer-specific.

## Before you start

**Nothing outstanding.** Every field a provider asks for is answered below, so this is ready for a
final read-through and then submission.

**Ask for a reason if they decline.** TrueLayer did not give one, which is why
[bank-feed-aggregator.md](bank-feed-aggregator.md#what-the-decline-changes) cannot say whether the
refusal was commercial or about the data-recipient model — and therefore cannot say whether Plaid is
likely to do the same. A one-line reason is worth asking for explicitly.

**Start with Step 0.** The commercial thread is the long pole — the sandbox is instant, a production
answer takes days to weeks — so open it the same day rather than after the integration is built.

Two things to have to hand, neither of which lives in this document:

- A **shared team account** for the Plaid dashboard — not a personal login (see Step 1 for why
  that choice is permanent).
- Companies House and ICO records open in a tab, to sanity-check the Step 2 entity details against
  the register as you paste them.

## Commercial thread record — live state (Plaid)

> **This is the provenance record for the two written go-live confirmations.** It lives here, not in
> the Things task, because the Things `notes` field **silently truncates a write at roughly 10,000
> characters** and returns success — that is how the acceptance criteria were once lost from the task
> note. The task keeps a short brief and points here; the narrative belongs in this file.
>
> **Last updated: 26 Aug 2026.** Append, do not rewrite — a superseded statement is evidence of what
> was believed when a decision was taken.

**Contact:** Sara Jusu-Sheriff, New Business Representative, UK & Europe — sjususheriff@plaid.com,
+447949486535. She opened the conversation on 30 Jul 2026 after the sandbox signup, so it runs in the
**"Hello from Plaid!"** email thread rather than through the contact-sales form of Step 0. Plaid
dashboard Client ID `6a69ca62b66a5b000deec55f`.

### The two confirmations, as restated on 6 Aug 2026

Both were written down **before** the conversation opened, so that a friendly sales reply could not be
mistaken for an answer to either. Neither is optional; each can invalidate the current design.

> **Status after 17 Aug 2026 (see the chronology).** **Criterion 2 is answered** — (b) plainly, and (c)
> granted as 200 credits of live data. **Criterion 1 moved against us**: Sara's reading is that showing a
> customer *any* raw transaction data, *"even the merchant name"*, is the Agency model, and she handed the
> determination back to us rather than making it. That is an impression, not the written confirmation this
> gate requires, so a **compliance-team review has been requested** — 17 Aug 16:45, see
> the chronology. `BANK_FEED_ENABLED` stays `false`.

1. **The data-recipient model is accepted** for this use case **without agent registration**. The
   original wording asked for it "on the entry tier" — that phrasing is now obsolete, see the
   commercial facts below. The entire regulatory posture rests on this. If Plaid insists on agent
   status the cost changes materially: professional indemnity *and* cyber insurance, director
   fit-and-proper KYC, systems-and-controls evidence, and an FCA PSD Agent registration taking four to
   six weeks. This is why **Co-branded Consent must stay OFF** until the answer is in writing; the
   brand colour was supplied at onboarding but co-branding was not enabled.
2. **Transaction-history depth.** A written per-bank table **is not coming** (see 5 Aug below), so this
   gate now accepts **any** of: (a) informal observed or typical ranges for the CMA9 plus Monzo,
   Starling, Tide and Revolut; (b) a plain statement on whether the "24 months of detailed and enriched
   transaction history" in Plaid's own dashboard copy is broadly achievable for UK institutions or
   reflects US coverage; or (c) **permission to measure it ourselves** on a small number of real
   production connections before committing to a term. **Option (c) is the strongest and is the one to
   push.** The requirement is unchanged: a claim filed in January 2027 for tax year 2025/26 needs data
   back to April 2025 — roughly twenty-one months — and a bank that connects but returns only twelve
   months is unusable for a late-filed claim.

### Chronology

**29 Jul 2026 — TrueLayer's decline arrives.** A templated non-engagement decline answering neither
question. Plaid becomes primary and both confirmations are re-sought from it. No reason was given,
which is why [bank-feed-aggregator.md](bank-feed-aggregator.md#what-the-decline-changes) still cannot
say whether that refusal was commercial or about the data-recipient model — **ask Plaid for a reason
explicitly if it declines too.**

**5 Aug 2026 — enquiry sent, answered same day.** Two things came back.

- **The question that decides criterion 1**, in her words: *"in order for me to determine whether your
  use case sits within the non-agency tier, do you deliver this information directly to HMRC or is
  there any point in the flow in which it sits with the end user (the person connecting their
  account)?"* That is a test for whether Quibo is itself providing an account information service to
  the customer, which would be the regulated activity.
- **Criterion 2 is unobtainable as originally written**: *"the amount of historical transaction data
  available depends primarily on the underlying financial institution, as Plaid can only return the
  data made available through each bank's Open Banking interface. We don't currently publish a
  guaranteed bank-by-bank history-depth matrix, and we generally can't guarantee a specific history
  window for every institution."* She asked her team whether any guidance can be shared for the UK
  institutions listed. **Do not keep waiting for the written table.**

**6 Aug 2026, 12:55 — our answer on the regulatory question.** Neither, in the sense the question
implies: transactions are consumed internally as an input to preparing a return; what the customer
receives is a draft SA100/SA103S and the tax figures in it, **not** a consolidated view of their
accounts. No HMRC integration at all, nothing submitted on the customer's behalf, and HMRC pays any
refund directly to the customer. The same email **volunteered** the designed-but-unbuilt
category-confirmation step, disclosed deliberately because discovering it later would look withheld.

**6 Aug 2026, 14:25 — she asks two follow-ups, and the preface is the important part:** *"I have two
questions regarding your data flow **before I can get to your other questions**. Firstly, what is
shown in the draft the customer receives? And secondly, does the component where you get customers to
confirm individual payments required in your model as this would sit under regulatory requirements?"*
So both confirmations **and** every commercial question are queued behind this single review. Silence
on pricing is not disinterest; it is a gate.

**6 Aug 2026, 15:38 — our answer, in two halves.**

- **What the draft contains:** six annual totals only — box 9 turnover, box 20 total allowable
  expenses, box 21 net profit, box 28 net business profit, box 31 total taxable profits, box 38 CIS
  deducted — plus the identity and administrative fields HMRC requires. **No transaction, no date, no
  merchant name and no individual payment amount appears anywhere**; no schedule, no breakdown, no
  statement copy, no separate expense report. Verified against the generator rather than answered from
  memory.
- **A correction of our own 12:55 email.** The "was this GBP 58 at Screwfix a business purchase?"
  framing **overstated** the confirmation step. Transactions are grouped by merchant before
  classification and the classifier never sees an amount (`renderGroupsForPrompt` sends the merchant
  key, one example narrative and a count), so the unit put to the customer is a **merchant group, not a
  payment** — "Screwfix, 7 payments, GBP 412 total - materials for your trade?", one answer covering
  the group. We also stated plainly that **some** confirmation is required by design, not as a nicety:
  a software-proposed category is a distinct type from a customer-confirmed one and the return
  generator will not accept the former, and box 20 must be the customer's real figure or the return
  does not generate at all. And that the step is **designed but not built** — no code path today shows
  a customer anything derived from their transactions.
- **History depth was deliberately deferred by us**, not forgotten: *"I will hold the history-depth
  points until you have what you need on the data flow."* It has been parked by our own choice since,
  so it must be re-raised explicitly or it stays parked.

**10 Aug 2026 — state: the ball is with Plaid**, and has been since 6 Aug 15:38. Friday 7 Aug and
Monday 10 Aug are the only working days since, so **two working days** for a determination she has to
take internally. A chase is drafted and **scheduled for Wednesday 12 Aug** — far enough to be
reasonable, and before the one-week mark of Thursday 13. Sending it sooner costs nothing but reads as
impatient with a contact who has answered same-day twice.

**Check the accountant's reply before that chase goes out** (see the next section). If his ruling has
landed it belongs in the chase, because it converts "the question is with our accountant" into a
settled fact. If it has not, send anyway: the draft already tells Sara the point is open and that we
will report the answer either way, so she is on notice that the description may be refined and cannot
later say it was withheld.

**10 Aug 2026, 14:32 — the chase went the SAME DAY, superseding the Wednesday-12-Aug plan above.**
Aaron answered at 11:43 that morning, which removed the only reason to wait: the email could report the
accountant question as settled by a chartered accountant rather than pending one. It discharged that
commitment, pressed the non-agency determination as the single blocking item, offered a call, re-raised
history depth with option (c) foregrounded, re-listed the six commercial questions, and noted the
security remediation is in hand. Delivered to Sara, threaded into "Hello from Plaid!".

**12 Aug 2026 — the one piece of work that email left outstanding is finished.** It told Sara the
payment-level drill-down was already shipped but that "the only outstanding work is to carry that same
drill-down through to the final expenses total, which we are building". `AuthorisationSummary` landed
that day (#251) and renders `GroupLines` against each confirmed claim, so the chain from an individual
payment to the total the customer authorises is now inspectable end to end. Nothing we have told Plaid
has been contradicted by a build since — checked deliberately, because a determination obtained on a
description we then revise is worth nothing.

**17 Aug 2026 — chased, and the week of silence has a mundane explanation: Sara was on leave.** The
chase went at 12:54 and her auto-reply came back four seconds later — out of the office, "will return
on 17th August", limited email access meanwhile. So the silence is annual leave rather than a stalled
determination or disinterest, and the chase happens to have landed on her first day back. Precisely: no
auto-reply fired on the 10 Aug email, so she was **at her desk when it arrived** and has most likely seen
it; the leave began at some point after 10 Aug 14:32 and nothing dates its start more exactly than that.

The chase was kept short: where does the non-agency determination stand, what is still needed from us,
and — since it changes what we build — a request to hear a **no** with its reasoning rather than wait for
one. It carried the 12 Aug drill-down completion as its only new fact, restated that the bank feed stays
switched off in every environment until the answer is in writing, and repeated that option (c) on history
depth is the easiest of the three to grant. **Next chase ~21 Aug** if nothing comes back; she has answered
same-day twice when actually at her desk, so give her the week before pressing again.

**17 Aug 2026, 15:33 — she replied the same day, superseding the ~21 Aug chase plan above.** Two hours
and forty minutes after the auto-reply, on her first day back: *"Back at my desk today. Thank you for the
nudge."* She answered the depth questions in full and, on the regulatory model, handed the determination
back to us rather than making it. **Criterion 2 is effectively answered; criterion 1 moved AGAINST us.**

- **History depth (b) — answered, and better than feared.** *"'up to 24 months' is a general product
  claim, not US coverage."* For **UK current accounts** it is *"broadly achievable at the large
  institutions"* — she named Barclays, HSBC, Lloyds, NatWest, Santander, Monzo, Tide and Revolut. So the
  dashboard copy is not a US artefact, which is what criterion 2(b) asked.
- **Two caveats, and the second is the one that bites.** *"A small number of institutions sit below it on
  current accounts, so it is not universal across the list you sent me."* And: *"credit cards are
  materially shorter at most of the big banks, often in the 6-to-12-month range. If your subcontractors
  buy materials on a credit card, that is where your exposure is, not the current account."* **Treat
  cards as a separate measurement, not a variation on the current-account number** — a subbie putting
  materials on a card is an ordinary pattern in this trade, and 6–12 months is well under the ~21 the
  January-2027 claim needs. **Starling and Nationwide were on our list and absent from hers**; that is
  unexplained, so do not read it either way until asked.
- **The per-bank table is dead for a stated reason.** *"We don't have a document that signals the exact
  depth per institution as this is simply impossible measure given that financial institutions change
  their coverage themselves."* Consistent with 5 Aug. Stop asking.
- **History depth (c) — GRANTED.** *"we can grant you access to the limited production environment which
  gives you access to 200 credits worth of live data."* This is the option the pack called the strongest
  and the one to push, and it converts the go/no-go from an unanswerable paper question into a
  measurement we run ourselves before committing to a term. **Take it** — while establishing that
  accepting it does not start a billing clock or imply acceptance of a regulatory model still in dispute.

**The Agency problem, in her words.** *"You would be pushed into the Agency model if you show any of the
raw transaction data back to your end users, even the merchant name you described in one of your
examples. This does not effect how you use our co-branding."* She then quoted our own description back —
each payment classified individually, the customer able to drill from the total into the individual
payments, confirmation at merchant-group level — and concluded it *"gives me the impression that you
would fall under the Agency model."*

Three things bound that, and none of them is comfort:

1. **It is not the written determination.** *"For the moment this is up to you to decipher based on the
   definition I have provided, we can then check this later in more depth with our compliance team if
   necessary."* A New Business Representative's impression is not what `BANK_FEED_ENABLED` is gated on,
   and the offer of a compliance review is the thing to take up — **explicitly, now**, rather than
   deciding it ourselves and being overruled after we have built on it.
2. **She ruled with the current description in hand.** The 17 Aug chase carried the 12 Aug drill-down
   completion, and she quoted that exact wording back, so nothing was withheld and the standing coupling
   rule is satisfied. The determination is not vulnerable to "you told us the old shape".
3. **The line she draws and Aaron's ruling point opposite ways.** Aaron requires each payment classified
   to an expense with the detail inspectable behind the total; her line is that showing the customer *any*
   raw transaction data, *"even the merchant name"*, is Agency. So this cannot be resolved by dropping the
   feature — it is required by the accountant, and box 20 must be the customer's real figure. The genuine
   open question, and the one to put to compliance, is whether a **derived merchant group** (grouped
   before classification; the classifier never sees an amount — it gets a merchant key, one example
   narrative and a count) is "raw transaction data" at all, and whether showing someone their own payments
   *solely to confirm the treatment of each for their own return* is providing account information to them
   or preparing a different work product, as with the credit-scoring and loan-application examples in
   Plaid's own PSD2 guidance.

**Co-branding is cleared as a separate matter** — *"This does not effect how you use our co-branding"* —
so the co-branded-consent worry recorded under criterion 1 is not the thing that decides Agency status.
It stays OFF regardless until the model is confirmed in writing.

**Still unanswered after three messages:** every commercial question — per-connection pricing, minimum
commitment or floor, whether `/item/remove` stops the billing clock, whether abandoned Link sessions are
billed, and the DPA / sub-processor list / processing locations. The 6 Aug preface said these were queued
behind the regulatory review; that review has now produced something, so the queue should clear.

**If the compliance read comes back Agency**, that is the material-cost branch already priced under
criterion 1 — professional indemnity *and* cyber insurance, director fit-and-proper KYC,
systems-and-controls evidence, and an FCA PSD Agent registration at four to six weeks. **That, and only
that, is what goes to Rich**: a determination with a cost, not an impression.

**17 Aug 2026, 16:45 — replied, and this is the message the ball now sits behind.** Logged on 21 Aug:
the email was sent but recorded neither here nor in the Things task, so for four working days both read
as though the compliance review were merely something to take up rather than something already asked
for. That is exactly the failure this record exists to prevent, and the standing instruction is to
append the same day.

- **The compliance read was requested explicitly**, taking up her offer rather than deciding the model
  ourselves and risking being overruled after we had built on it. The question was narrowed to one
  thing: does showing a customer their own payments *solely so they can confirm how each was treated for
  their own return* amount to providing account information to them, or is it the preparation of a
  different work product, as with the credit-scoring and loan-application examples in Plaid's own PSD2
  guidance?
- **Nothing was withheld and nothing was argued around.** The email conceded that the 12 Aug drill-down
  is the part most likely to cross her line on the plain reading of *"any of the raw transaction data,
  even the merchant name"*, while stating why it cannot simply be dropped: Aaron requires each payment
  classified with the detail inspectable behind the total, and box 20 must be the customer's real
  figure. It also asked for a **plain no with reasoning** in preference to a soft maybe, on the stated
  ground that a no is actionable and a delay is not.
- **(c) was accepted**, with three guard questions attached: how the limited production environment is
  enabled and what Plaid needs from us, whether the 200 credits expire, and — the one that matters —
  whether accepting it starts a billing clock or implies acceptance of a plan or a regulatory model
  still in dispute. Taking the credits must not be read as accepting terms still under discussion.
- **Depth housekeeping:** the Starling and Nationwide absence was queried rather than read either way,
  the credit-card exposure was accepted as the real one and will be measured separately from current
  accounts, and the per-bank table was dropped for good.
- **The commercial list was re-raised** — so "three messages" above is now four, and every commercial
  question remains unanswered.
- **Security remediation** was flagged as in hand, with the 7 Feb 2027 deadline acknowledged.

**Before any of the 200 credits are spent.** `TRANSACTION_LOOKBACK_MONTHS` becomes Plaid's
`days_requested`, which is **fixed at Item creation and can never be widened** (see the header of
[config/bank-feed.ts](../config/bank-feed.ts)), and 200 credits is finite. So the current-account
versus credit-card split has to be decided **before the first real connection**, not discovered during
it. Do **not** build measurement tooling yet: if the compliance read comes back Agency the feature may
not proceed at all, and that work would be written against a design that no longer exists.

**21 Aug 2026 — state: the ball is with Plaid, and this round is already sent.** No Plaid mail has
arrived since, the thread checked including trash on 21 Aug. Four working days have passed, and this
answer has to come from a compliance team rather than from Sara's own desk, so her same-day pattern is
not the benchmark. **Next chase Monday 24 Aug**, the one-week mark. Related and due sooner: the
questionnaire that compliance team will read still answers Q5 "No" on MFA, so correcting it is
ordering-critical now rather than housekeeping.

**26 Aug 2026, 15:15 — chased, two days late.** Nine days since the compliance read was formally
requested, and no Plaid mail has arrived in that time (thread re-read the same day before sending, so
this chase does not cross a reply). The Monday-24-Aug mark set above slipped by two days.

**Deliberately short, and deliberately scoped to the determination alone.** Three paragraphs: is it
still in the compliance team's queue, is anything needed from us, and — repeating the standing request
from 17 Aug — if it is heading towards Agency, say so early with the reasoning, because that answer
changes what we build rather than only when we switch it on. It restated that the bank connection
stays off in every environment until the model is in writing.

- **What it left out, on purpose.** The other three open items from 17 Aug were *not* re-raised: how
  the limited production environment is enabled and whether accepting the 200 credits starts a billing
  clock, the Starling/Nationwide absence, and the four commercial questions. Scoping the chase to the
  determination is the signal about which answer is actually blocking. **They remain unanswered and
  must be re-raised once it lands** — the "still unanswered" list has now survived two chases, so it
  will not resurface on its own.
- ⚠️ **IT WENT FROM `gabriel@quibo.co.uk`, NOT `gabriel@move37.fun`.** Every other message in this
  thread, including the 15:06 email an hour earlier, used the move37.fun address. The change was not
  deliberate as far as this record knows, and it is worth verifying rather than assuming benign: a
  mid-thread From-domain change can affect filtering on the recipient's side, and this is the one
  thread where a message quietly not arriving would be read as Plaid going silent rather than as our own
  delivery problem. **If this chase goes unanswered, rule out delivery before concluding anything about
  Plaid's intent.**
- **Three emails reached Sara within ninety minutes**, which is context for however she responds. The
  other two were in the separate attestations thread — zero trust at 13:46 and customer MFA at 15:06 —
  and both said in terms that they can wait behind the non-agency question, so the priority was stated
  rather than left to be inferred. The separation of threads held; nothing about the attestations was
  raised here.

**Next chase: allow a week, so ~Wed 2 Sep.** But note what a third unanswered round would mean rather
than simply scheduling a fourth: Sara offered the compliance team's view herself on 17 Aug, so if this
produces nothing, the move is to **ask for a named compliance contact or a call** rather than to nudge
the same desk again. Chasing a fifth time is not a strategy, and the determination is the one item
`BANK_FEED_ENABLED` is gated on.

Worth stating plainly, because it bounds how urgent any of this is: **nothing has flowed through the
pipeline on production.** As at 17 Aug 2026 quibo-live holds 31 leads and **zero** rows in
`parsed_statements`, `categorise_proposals`, `live_question_answers`, `return_authorisations` and
`bank_feed_transactions`. The customer-facing confirmation step is deployed and reachable
(`CUSTOMER_DASHBOARD_ENABLED` is now `"true"` in **both** wrangler environments, production included),
but no customer has yet been shown anything derived from their transactions, and no Open Banking data
ever has or can be — `BANK_FEED_ENABLED` is unset in both environments.

### The open commitment that can invalidate the answer

> ✅ **DISCHARGED 10 Aug 2026** — Aaron ruled, and the ruling did **not** require per-payment
> confirmation, so the description Sara is ruling on never changed. Kept below because the coupling it
> describes is the general rule, not a one-off: any build that changes what a customer sees must reach
> her *before* she rules. See the 10 Aug 14:32 and 12 Aug entries above.

The 15:38 email told Sara that whether merchant-group confirmation is sufficient — or whether **each
payment must be shown individually** — is with our accountant, and that *"if his answer is that each
payment must be shown individually, we will build that, and I will tell you."*

**Watch the coupling.** If Aaron rules per-payment, the factual basis Sara is ruling on changes, and
she must be told **before** she rules, not after. A determination obtained on a description we then
revise is worth nothing.

**Asked 10 Aug 2026 09:29**, deliberately as **its own thread** rather than folded into that morning's
other email to him (mileage rates, the method lock, car capital allowances). Batching is the normal
practice here and was wrong in this one case: that email is a build-blocking batch which can wait for a
considered reply, whereas this question is racing an external decision that could land any day, and
batching would have buried it behind three harder questions. The ask deliberately offers him an exit
from a long answer — *"even 'group is fine except where a merchant is obviously mixed' would let me
move"* — and names the hard case explicitly (supermarkets, fuel, phone bills, Amazon, where one
merchant group can hold business and private spend side by side) so he rules on that rather than on
Screwfix.

Tracked as its own task, resurfacing 12 Aug alongside the Plaid chase.

### Commercial facts, from the onboarding wizard rather than from sales

**There is no entry tier.** UK products are custom-plan **only** — *"Access to UK products is only
available on a custom plan and requires an additional set of onboarding steps"* — and every product
carries a "Custom plan" chip. The billing step states these contracts *"typically have a 12+ month
term"*, with the Transactions rate *"to be provided during contract discussions"*. The reported
500–2,000 USD/month floor is **not** confirmed, but the total absence of a self-serve tier is
consistent with it. Submitting the billing form does **not** create an agreement (*"Completing this
form does not lock you into an agreement with Plaid"*).

This is what makes option (c) above the ask that matters most: **a twelve-month commitment for a
feature whose central requirement cannot be verified in the sandbox and will not be answered on
paper.** Framed as mutual when put to her — if the depth is not there, Plaid acquires a customer who
churns immediately.

### Settled — strike from the question list

**The UK entity's FCA authorisation.** Plaid Financial Ltd, registered in England and Wales, company
number 11103959, registered office New Penderel House, 4th Floor, 283-288 High Holborn, London
WC1V 7HP, authorised as a payment institution under the Payment Services Regulations 2017,
**FRN 804718** — stated in Plaid's own email footer and matching
[config/subprocessors.ts](../config/subprocessors.ts). Plaid BV (Netherlands, DNB licence R179714) is
the separate EU entity, which is why the onboarding geography was set to **UK only**: selecting the EU
would pull a second regulator and a second contracting party into scope and make the Plaid Financial
Ltd entry in the privacy policy an incomplete disclosure.

### Still unanswered by Plaid, as at 10 Aug 2026

None of these were touched in any reply. All must be settled before anything is signed.

- **Pricing shape** — per successful **connection**, not per connected account per month. The
  connection is torn down after one pull, so a monthly meter bills for access we deliberately do not
  keep.
- Any **minimum commitment or monthly floor**, and what happens when a tier is exceeded.
- Whether **`/item/remove` stops the billing clock**.
- Whether **abandoned or failed Link sessions** are billed.
- The **DPA and current sub-processor list** — needed to name Plaid accurately in the published privacy
  policy before any customer connects an account.
- **Data residency** for UK-originated transaction data.

### Onboarding submitted, 6 Aug 2026 — nothing outstanding on our side

KYB and entity verification; risk diligence; industry set to Professional services →
"Accounting, auditing, tax preparation" (deliberately **not** the Financial services grouping, which
would undercut the non-agency argument); geography UK only; product **Transactions only** with **both**
add-ons declined — Transactions Refresh in particular, because on-demand re-pulling contradicts the
one-attended-pull model; use case "Personal tax preparation"; ownership with Richard Allen as Control
Person and 99% beneficial owner; billing contact Richard Allen.

The security questionnaire went in with **three honest Nos** (no documented security policy, no
vulnerability-management programme, no documented retention/deletion policy) plus the attestation to
remediate.

**⚠ That attestation now has a date.** Plaid's compliance system emailed on 6 Aug 2026 13:29 ("Urgent:
Security remediation required"): the identified gaps must **all** be closed by **7 February 2027** *"in
order to retain data access"*. It is the first hard date anyone at Plaid has given us. It does not block
the two confirmations, but it does bound them.

### If either answer disappoints

The provider seam exists precisely so that switching costs **one new implementation of
`BankFeedProvider`** rather than a rewrite. TrueLayer is a possible re-approach if Plaid's terms are
poor, though the contact-form route there is currently cold. Yapily remains the unopened third option
(Step 8) — and note the **competitive-leverage clause was deliberately left out** of the Plaid emails,
so it is still available if the Yapily thread is genuinely opened.

## Step 0 — Open the commercial thread (do this the same day as Step 1)

The sandbox is instant; a production answer is not. This is the long pole, so start it in parallel
rather than after the integration is built.

**Where:** Plaid's **Contact sales** form (top nav on [plaid.com](https://plaid.com); you will also
reach it from the production-access prompt in the dashboard). **Not** Plaid's support channels —
those are for existing paying clients and will route you to the wrong team.

**Why it has to be a sales conversation at all:** UK/EU AIS production access is sales-led. There is
no self-serve upgrade, and — checked 2026-07-29 — Plaid's free **Trial plan** (which does give real
production data on 10 Items) is **US/Canada only**, so it is not a shortcut for us. The sandbox
cannot answer the history-depth question and there is no UK tier that can. Hence: written answers.

### ⚠ Lead with the regulatory model, or you will be routed into the agent path

This is the single most important framing difference from the TrueLayer version of this step.
**Plaid actively markets the agent model** as *the* answer for firms without their own licence — see
[FCA registration and how Plaid can help](https://plaid.com/blog/fca-registration-and-how-plaid-can-help/):
"become an agent of Plaid… Plaid will apply to the FCA to register you as their agent." That is the
expensive path (PII + cyber insurance, director fit-and-proper KYC, FCA register entry, 4–6 weeks).

Plaid nonetheless acknowledges the data-recipient distinction in its own words
([PSD2 compliance](https://plaid.com/blog/aisp/)): an authorised AISP may pass account information to
a third party for that third party to provide a **different** service — their examples are credit
scoring and loan applications — and that third party need not be authorised so long as it is not
itself performing a regulated activity. **Tax-return preparation is the same shape.** Cite that back
to them; it is much harder to wave away than our own assertion.

If you do not name it, onboarding will default you into the agent model.

### Send the whole brief in the first message

Plaid's contact-sales free-text box takes a **long** message (checked 2026-07-30). An earlier version
of this step split it into a 200-character routing hint plus a follow-up brief — that cap was
TrueLayer's form, not Plaid's, and copying it across cost a round trip for nothing.

Send everything up front. Two reasons it is strictly better than a short opener:

- **The regulatory ask goes on record before anyone frames the deal.** Once a rep has slotted you
  into standard onboarding, "actually, not agent" is a retraction. In the first message it is simply
  the requirement.
- **It self-routes.** A rep who cannot answer the model question forwards the message; one who
  receives two vague lines replies with a discovery call instead.

> Quibo (Allen Living Limited) — UK CIS tax-refund preparation for construction subcontractors. We
> would like to scope UK production access for **Transactions**.
>
> Our Plaid integration is already built and working end to end against the sandbox: Hosted Link →
> customer consent → a single `/transactions/get` pull → `/item/remove`. There is no integration work
> left on our side, so the only open questions are commercial and regulatory.
>
> There are three of those, and I would rather put all three in writing now than find one of them on
> a call — so please route this to someone who can speak to all three.
>
> **1. Regulatory model — we are asking for data recipient, not agent.** Allen Living Limited is not
> FCA-authorised and is **not** providing an account information service to end users. We prepare
> tax returns; bank transaction data is an *input* to that work, and we do not hold out an AIS. This
> is the arrangement Plaid describes in its own PSD2 guidance — an authorised AISP passing account
> information to a third party so that third party can provide a *different* service (your examples
> being credit scoring and loan applications). Tax-return preparation is the same shape.
>
> Please confirm **in writing** (a) that the data-recipient model is available for this use case on
> your entry tier, and (b) what would push us over the line into needing agent status — specifically,
> how much of the consent journey we may brand as Quibo before that boundary is crossed. To be
> unambiguous: we are **not** seeking agent registration, and a quote that assumes it would not be
> useful to us.
>
> **2. Access pattern — one attended pull, then nothing.** We read up to **24 months** of
> transactions **once**, at connect time, with the customer present and SCA'd
> (`days_requested: 730`). No ongoing refresh, no background access, no 90-day consent renewal, no
> stored access tokens. We call `/item/remove` immediately after the pull, on both the success and
> the failure path. If that pattern sits awkwardly with your standard pricing, it would be useful to
> know that early.
>
> **3. History depth is our go/no-go.** A claim filed in January 2027 for tax year 2025/26 needs
> transactions back to April 2025 — about 21 months. A bank that connects but returns only 12 months
> is not usable for us, so this is the single number that decides whether we can ship the feature.
> Your sandbox returns roughly one month of synthetic data against a 730-day request, so it cannot
> answer this and we are not able to test our way to it.
>
> Volumes: low double digits of connections per month initially, scaling as our funnel opens. We are
> pre-revenue on this feature, so the entry tier matters.
>
> Could you please send:
>
> - a written table of **transaction history depth per UK bank** on an attended call — including
>   Lloyds, Barclays, NatWest, HSBC, Santander, Nationwide, and Monzo, Starling, Tide, Revolut;
> - **per-successful-connection pricing** rather than per-account-per-month, since we tear the
>   connection down;
> - any **minimum commitment** or monthly floor, and the smallest viable plan;
> - whether **`/item/remove` stops the billing clock**, and whether **abandoned Link sessions** are
>   billed;
> - your **DPA and sub-processor list**, and where data is processed and stored.
>
> Happy to take a call once those are in writing.

**Two clauses that must not be cut when editing this down.** "We are **not** seeking agent
registration" — without it, onboarding defaults you into the agent path (see above). And "your
examples being credit scoring and loan applications" — that is Plaid's own PSD2 guidance describing
the arrangement we want, and quoting them back to themselves is far harder to dismiss than our own
assertion. The rest is compressible; those two are load-bearing.

**Optional leverage clause**, if and only if you are actually doing Step 8 in parallel — do not
bluff, they talk to the same banks we do:

> We are evaluating one other UK provider alongside you, so written answers on points 1 and 3 are
> what will decide this.

**If the box does turn out to be capped**, lead with this and send the brief as the follow-up:

```
UK AIS production access. Sandbox integration already working. Need DATA-RECIPIENT onboarding (not agent) — one attended pull, up to 24 months, no ongoing refresh. Pricing + per-bank history depth?
```

<sub>197 characters. Shorter fallback (159) if the counter still disagrees:</sub>

```
UK AIS production. Data-recipient model, NOT agent. One attended pull, 24 months, no refresh. Need per-connection pricing + written per-bank history depth.
```

Expect a reply in a day or two, then a call — where Steps 3, 6 and 7 apply. **Open the Yapily thread
in parallel regardless of how promising the reply looks** (Step 8): a second quote is the only real
leverage on pricing, and after TrueLayer's unexplained refusal a second option is worth having.

**If they answer the pricing questions but dodge the regulatory one, that is the signal to press,
not to proceed.** An unresolved model is what makes the whole build unusable, and it is the most
likely explanation for TrueLayer's refusal.

## Step 1 — Free sandbox (free, no commitment)

Sign up at [dashboard.plaid.com](https://dashboard.plaid.com). The sandbox is free and self-serve,
with no contract and no card. It gives `client_id` / `secret` for sandbox and lets the integration be
built and validated before any commercial conversation concludes.

- Use a **shared team account**, not a personal login.
- Sandbox and production keys are **different**, so nothing built against sandbox leaks into
  production. `PLAID_ENVIRONMENT` defaults to sandbox, and the probe refuses to run against
  production at all.
- Add `http://localhost:3000/api/bank-feed/callback` (and the deployed `BASE_URL` equivalent) to
  **Developers → API → Allowed redirect URIs** before running the probe.

**Step-by-step runbook, including dashboard configuration and how to prove the connect flow
end-to-end (`npm run probe:plaid`):**
[bank-feed-plaid-sandbox-proof.md](bank-feed-plaid-sandbox-proof.md).

> The equivalent TrueLayer runbook is kept at
> [bank-feed-sandbox-proof.md](bank-feed-sandbox-proof.md) — still accurate, and still the way to
> exercise the fallback provider.

## Step 2 — Entity details (KYB)

| Field | Value |
| --- | --- |
| Legal entity | **Allen Living Limited** |
| Trading name / product | **Quibo** |
| Jurisdiction | England & Wales |
| Companies House number | **14787139** |
| VAT registration number | **GB522631322** |
| Date of incorporation | **8 April 2023** |
| Registered office | **C/O Ablm Associates Ltd, Regus Stuart House, St Johns Street, Peterborough, Cambridgeshire, PE1 5DD** |
| Trading address | **Smallburn House, Smallburn, Ponteland, NE20 0AD** |
| ICO registration | **ZC177345** — registered 18 Jun 2026, expires **17 Jun 2027** |
| Website | `https://quibo.co.uk` |
| Primary contact | `hello@quibo.co.uk` |

> The registered office is a formation-agent / accountant address; the **trading address** is where
> the business actually operates. Give both — KYB forms that ask only for "business address"
> generally want the trading one, and a mismatch against Companies House is a common review flag.

### Directors and beneficial ownership

| Field | Value |
| --- | --- |
| Director | **Richard Allen** |
| Date of birth | 6 December 1972 |
| Nationality | British |
| Residential address | Smallburn House, Smallburn, Ponteland, NE20 0AD |
| Role | Director; ultimate beneficial owner (UBO) |

**Share capital:**

| Shareholder | Holding | Share class | % |
| --- | --- | --- | --- |
| Richard Allen | 99 shares | Ordinary A | **99%** |
| Benjamin Allen | 1 share | Ordinary B | **1%** |

Richard Allen is the **only** person with significant control — director and 99% owner. Benjamin
Allen's 1% is well below the 25% beneficial-owner threshold, so he is **not** a UBO and should not
need to be verified. Disclose the holding anyway: forms ask for the full ownership split, and
volunteering it is cheaper than having it queried later.

> If Allen Living has any director beyond Richard Allen, add them here — KYB is checked against
> Companies House and an incomplete director list is a review flag.

> Source of truth for the entity name, company number, ICO number and contact:
> [app/privacy/page.tsx](../app/privacy/page.tsx) and [app/terms/page.tsx](../app/terms/page.tsx).
> If any change, change them there too.
>
> **Diary the ICO expiry — 17 June 2027.** A lapsed ICO registration will fail a periodic KYB review.

> **Never invent or substitute a VAT number.** Providers verify it — HMRC's public checker
> ([check-vat-number](https://www.tax.service.gov.uk/check-vat-number/enter-vat-details)) returns the
> registered name and address in seconds, so a wrong digit or another group company's number reads as
> a KYB discrepancy rather than a clerical slip. Putting the **CRN** in a field labelled VAT is the
> same failure with better intentions. Plaid's own KYB step makes the field mandatory because it is
> US-shaped (an EIN, which every US company has) — if a provider demands one from an unregistered
> entity, `N/A` is accepted as free text there.

### SIC code — a standing KYB discrepancy

Companies House lists **one** SIC code for Allen Living Limited: **68209, "Other letting and
operating of own or leased real estate."** Nothing about tax services or software. A KYB reviewer
sees that before reading a word of the product description, and it cannot be explained away on the
form — TrueLayer's unexplained refusal is at least consistent with it, though nothing confirms that.

Cheap to fix at the next confirmation statement (**due 28 November 2026**) by adding a code that
matches what the company actually does — e.g. **69201** (tax consultancy) or **62012** (business
software development). Until then, expect it to be raised and be ready to explain the pivot.

### App details (public — registered with OAuth institutions)

Plaid registers these with the banks and shows them to customers in Plaid Portal when they manage
their connections, so they must match the customer-facing brand exactly.

| Field | Value |
| --- | --- |
| Application name | **Quibo** |
| Icon | [public/brandmark-1024.png](../public/brandmark-1024.png) — 1024×1024 PNG, Plaid's required size (max 4MB), squared from [public/brandmark.svg](../public/brandmark.svg) whose viewBox is portrait |
| Brand colour | `#F7B135` — the primary amber in [config/theme.ts](../config/theme.ts) |
| Support email | `hello@quibo.co.uk` |

> ⚠ **Do not enable Co-branded Consent until the agent-vs-data-recipient boundary is answered in
> writing** (Step 3, question 2). The brand colour is used *only* if co-branding is on, and how much
> of the consent journey may carry Quibo's branding is precisely what decides whether we stay a data
> recipient. Supplying the colour is harmless; switching co-branding on pre-empts the answer.

> The support email goes to **banks**, not only Plaid — OAuth institutions use it to raise data
> privacy and security questions, so it has to be monitored.

## Step 3 — Regulatory model (the important one)

**Request the third-party / data-recipient model explicitly.** Do not let the form default you into
the agent route — it drags in PII + cyber insurance, director "fit and proper" KYC and a 4–6 week FCA
registration you don't need.

Paste this as the justification:

> Allen Living Limited is not FCA-authorised and is not seeking to provide account information
> services. Our product, Quibo, prepares CIS tax-refund claims for UK construction subcontractors.
> Bank transaction data is an **input** to preparing a customer's tax return — it is not a
> customer-facing account-information product, and we do not present or hold out an AIS to end users.
> We are therefore applying as a **data recipient**: the payment service user authenticates and
> consents on your (the AISP's) screen and instructs you to share the resulting account and
> transaction data with us. We are not seeking agent status.

**Ask compliance to confirm in writing:**

> ⚠ **Point 1 below is partly obsolete and the live wording is in the
> [commercial thread record](#the-two-confirmations-as-restated-on-6-aug-2026).** There is **no
> entry/self-serve tier** for UK products — they are custom-plan only — so asking for the model "on the
> entry tier" asks for something that does not exist. Ask for it **without agent registration**
> instead. Read the record before sending anything from this step.

1. That the data-recipient model is accepted for this use case, and that it is available on the
   entry/self-serve tier rather than only on enterprise contracts.
2. **What would push us into the agent model** — specifically, how much of the consent journey we can
   brand as Quibo before the boundary is crossed. This determines whether a seamless funnel is ever
   possible without insurance and FCA registration.
3. Whether anything changes when the end user is a sole trader / subcontractor using a **personal**
   current account for business income (common for CIS subbies).

## Step 4 — Use case and data scope

**Product description:**

> Quibo is a CIS tax-refund service for UK construction subcontractors. A subcontractor enters their
> figures, gets a conservative estimated refund range, and — if they become a customer — asks us to
> prepare the claim. To do that we need to identify allowable business expenses from their bank
> transactions across the relevant tax year. Today customers do this by uploading bank statement
> images manually; Open Banking replaces that with one secure connection.

**Data scope requested:**

| Item | Value |
| --- | --- |
| Permissions | Accounts, account details, transactions, balances |
| Lookback | **Up to 24 months** (a claim filed in Jan 2027 for tax year 2025/26 needs back to Apr 2025) |
| Access pattern | **Single attended pull** at connect time, customer present and SCA'd |
| Ongoing refresh | **None.** No unattended/background access, no 90-day consent renewal required |
| Retention | Only what's needed to prepare and evidence the claim |
| Account types | Personal current accounts and business accounts (sole traders often use personal) |
| **Expected volume** | **Low double digits of connections per month initially**, starting conservative off the First-20 cohort and scaling as the funnel opens. Reviewable and adjustable over time. |

Emphasise the access pattern in the pricing conversation — it is unusual and it should be cheaper
than a continuous feed.

On volume, say the number is a **conservative opening estimate that will be reviewed**, not a
committed forecast. Providers size the entry tier off it, and you want room to scale without
renegotiating — so pair it with question 2 in Step 7 (minimum commitment) and check what happens
when you exceed the tier.

## Step 5 — Security and data handling

All of the following is **true today** and verifiable in the repo — safe to state on a form:

| Control | Implementation |
| --- | --- |
| Hosting | Cloudflare Workers via OpenNext ([wrangler.jsonc](../wrangler.jsonc)) |
| Database & storage | Supabase (Postgres + Storage), **AWS `eu-west-1` (Ireland)** |
| Data residency | **EU / Ireland.** All customer data is stored and processed in the EEA — no transfer outside it |
| Table access | RLS enabled with **no policies** on every data table — reachable only via the server-side service-role client ([lib/supabase/server.ts](../lib/supabase/server.ts)) |
| File storage | **Private** buckets (`cis-statements`, `bank-statements`); no public access |
| File retrieval | Short-lived **60-second** signed URLs minted server-side ([lib/admin/files.ts](../lib/admin/files.ts)) |
| PII at rest | UTR / NI encrypted with pgcrypto `pgp_sym_encrypt` into `bytea` columns — ciphertext only, never logged ([lib/cis-documents/store.ts](../lib/cis-documents/store.ts)) |
| Secrets | Cloudflare Worker secrets; never committed ([docs/deployment.md](deployment.md)) |
| Admin access | Staff-only dashboard behind Supabase magic-link auth, role checked server-side via service role; encrypted PII shown only as "provided / not provided", never decrypted |
| Webhook integrity | Signature verification via SubtleCrypto (Stripe + Twilio patterns already in place) |
| Data protection | ICO-registered, **ZC177345** |

Do **not** claim ISO 27001, SOC 2, or penetration testing — none are in place.

## Step 6 — Coverage checklist (verify before signing)

Bank-brand counts published by comparison sites are inconsistent. Check these specific institutions
in the provider's coverage list, because they're what construction subcontractors actually bank with:

**High street:** Lloyds · Barclays · NatWest · HSBC · Santander · Nationwide · Halifax · TSB ·
Co-operative · Metro

**Challengers / business:** Monzo · Starling · Tide · Revolut

For each, confirm **how many months of transaction history** that specific bank returns on an
attended call — the answer varies by bank and is the single most important number for this use case.
A provider that connects to a bank but only returns 12 months is not usable for a late-filed claim.

> ⚠ **The sandbox cannot answer this, and a green probe does not.** `npm run probe:plaid` passed on
> 2026-07-29 asking for the full 730 days, and the deepest mock account returned **about one month**
> — Plaid's synthetic sandbox data is simply thin. The request is correct; the depth is unknown. Ask
> for a **written per-bank table**, not a headline number, and do not let "the integration works"
> stand in for it.

## Step 7 — Questions for the commercial call

1. **Pricing shape** — per successful connection, or per connected account per month? We tear the
   connection down after one pull, so a monthly per-account meter bills for something we never use.
2. **Minimum commitment** — is there a monthly minimum or annual floor? What's the smallest viable
   plan? **Ask this first.** Reported four-figure minimums are the single most likely reason Plaid
   does not work at current volumes, and every other answer is moot if this one disqualifies us.
2b. **Does `/item/remove` stop the billing clock?** The whole per-connection pricing argument depends
   on it. We call it immediately after the one pull, on both the success and failure paths — so if
   an Item is billed per month regardless of removal, tell us now.
2c. **Are abandoned or failed Link sessions billed?** A customer who opens the hosted page and gives
   up creates no Item; we need to know whether that still costs.
3. **Sandbox → production** — exactly what's required, and how long does it take?
4. **History depth per bank** — a written table, not a headline number (see Step 6).
5. **Failure/retry billing** — are failed or abandoned connection attempts billed?
6. **DPA and sub-processors** — we need to name you in our privacy policy
   ([app/privacy/page.tsx](../app/privacy/page.tsx) has a `TODO` for exactly this) and need your DPA
   and sub-processor list.
7. **Data residency** — where is data processed and stored?
8. **Exit** — can we migrate consents to another provider, or does switching mean re-consenting every
   customer?

## Step 8 — Yapily, in parallel

File the same pack with Yapily as the fallback and for negotiating leverage. Applications are free
and slow, so a second one costs nothing and insures against a repeat of the TrueLayer outcome.

- Authorised AISP + PISP in the UK, ~42 UK brands — fewer than Plaid, more than TrueLayer.
- Reported ~£200–500/mo production, i.e. **between** TrueLayer and Plaid. If Plaid's minimums are the
  problem, this is the obvious next call.
- Sales-led. Same data-recipient framing from Step 3 applies verbatim.

**If Yapily also declines without a commercial reason**, stop treating this as vendor selection —
see [bank-feed-aggregator.md](bank-feed-aggregator.md#what-the-decline-changes). Three refusals of
the same framing is evidence about the *model*, and the real choice becomes the agent model (4–6
weeks, PII + cyber insurance, FCA register entry) or no bank feed at all. The manual bank-statement
upload ships either way.

### For the record — TrueLayer (declined)

Filed July 2026, **declined, no reason given**. The console signup and sandbox runbook are still
accurate ([bank-feed-sandbox-proof.md](bank-feed-sandbox-proof.md)) and the implementation still
works, so re-opening the conversation would not mean rebuilding anything.

- Directly FCA-authorised, FRN 901096; ~32 UK brands; ~£150–300/mo production, self-serve console.
- Was chosen originally on cost and self-serve onboarding — both still true.

## After a provider is signed

1. Name the provider in [app/privacy/page.tsx](../app/privacy/page.tsx), replacing the role-based
   sharing list — there's a `TODO` marking the spot.
2. Update [CLAUDE.md](../CLAUDE.md) and [README.md](../README.md), which currently state there are no
   automated bank feeds. That statement is accurate until the integration ships — change it then, not
   at signature.
3. Resolve the live-copy accuracy gap flagged in
   [bank-feed-aggregator.md](bank-feed-aggregator.md#follow-ups-this-decision-unblocks).
