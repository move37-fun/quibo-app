# Software, not agent — the regulatory perimeter record

The regulatory keystone under "taxes that file themselves": whether a customer using Quibo
software to complete and submit their **own** return (the individual OAuth path, not us as
their agent) stays clean as the flow becomes more automated — no agent registration, no
assignment, refund to the taxpayer's own bank. Master Build Brief §16.

**Current state: ASKED, CHASED ONCE, STILL WAITING.** Email to HMRC SDST sent 10 Aug 2026,
chased on the same thread 21 Aug 2026. There is nothing to do here until they reply.

Prior working-out lives in UpNote — read/extend it rather than starting fresh:
`upnote://x-callback-url/openNote?noteId=019f4c68-f1e3-74cc-ac8d-ad726ab03f77`
("Investigate filing direct with HMRC without being their agent"). Companion doc:
[hmrc-cis-deductions-api.md](hmrc-cis-deductions-api.md) for the sandbox findings, and
[.claude/rules/hmrc-sandbox.md](../.claude/rules/hmrc-sandbox.md) for why the sandbox work is
de-risking only.

## Why this file exists

This record lived in the note of the Things task "Confirm the software-not-agent filing path
holds for automated self-filing" (`Ktcn6bfzd1PMrhfntU6PYA`). **It was not truncated — it was
moved out 151 characters ahead of the cap.**

The 24 Aug 2026 sweep of all 1,583 note bodies in the Things database found it at **9,849
characters** against a silent write cap of ~10,000, still open and still growing (8,042 → 9,849
characters on 22 Aug alone). The very next appended chase line would have crossed the cap, and
a write that crosses it is **truncated and still reports success**. Four other Quibo notes have
already been destroyed that way; this is the first one caught before the fact rather than after.

Nothing here is lost or reconstructed — this is the complete note, moved verbatim in substance
so the task can carry a short brief and a pointer instead.

## Aaron has been asked, and has declined to answer — 10 Aug 2026

This record previously said "Aaron owns the repayment-agent line and confirms it holds." **That
is not what happened**, and the wrong version is how this gets asked a fourth time. What he has
actually said, in full:

- **7 Jul** ("First-20 FB ad"): "No agent registration required as we are not agents. We do not
  touch their refund. We charge for helping them calculate their return."
- **20 Jul** ("Software-not-agent line — one thing to confirm in writing"), asked specifically
  about the **paper-post** flow: "I don't think this makes us agents." Hedged, but on record and
  scoped to paper.
- **23–24 Jul** (funnel walkthrough): "For now we prepare a pdf for them to print, sign and file
  by post. Eventually they file through us as their software provider, not agent." +
  "Confirmed." A statement of intended direction, not a regulatory opinion on it.
- **8 Jul** (Stripe thread), accepting the consequence: "We are not agents so hmrc won't speak
  or send us [anything]."
- **30 Jul** ("Quick confirmation needed — we file as software, not as the customer's agent") —
  **the exact question, asked properly**: the six facts of the flow, then (1) does it hold under
  the repayment-agent rules as this automates, (2) where is the line that flips software into
  agent, (3) what must we show the customer at the point of submission. His entire reply:
  **"Re the agent status. I don't know, what does ai say?"** Thread is two messages and has been
  dead since.

So the **paper** flow has his word; **automated submission** rests on Gabriel's own reasoning in
that 30 Jul email, unconfirmed by anyone with authority. **Do not re-ask Aaron** — he answered
to the edge of his competence and said so plainly. This is regulatory perimeter, not tax
computation.

## Two things nobody has looked at at all — 10 Aug 2026

They are separate questions.

### 1. The repayment-agent regime was asserted, never researched

The 10 Jul research (UpNote note above) is solid but answers a **different** question: it reads
HMRC's *developer* documentation and establishes that the individual-OAuth submit path is a
documented first-class journey, distinct from the agent path (ASA + digital handshake replacing
64-8). That is the **technical** perimeter. It is not the same as HMRC's repayment-agent rules /
*Raising standards in the tax advice market* / the HMRC Agent Standard. There is no UpNote note
on "repayment agent" at all.

The facts already in our favour are exactly the ones that crackdown targeted, which is
encouraging and is **not** a substitute for the work: no 64-8, no nomination, no deed of
assignment, refund direct to the taxpayer, flat fee on a card rather than a percentage of the
refund.

### 2. AML supervision has never been raised with anyone

Zero mentions in the mail, the repo or UpNote. "Tax adviser" under MLR 2017 is defined broadly
(advice about another person's tax affairs by way of business) and supervision is a registration
requirement **backed by criminal offence** — it is **independent of agent status**, so every
"we are not agents" answer above leaves it untouched. The argument in our favour is that the
product is designed not to advise, and Aaron's own words are the evidence ("We are software not
agents so we don't advise on this" — the mileage-vs-actuals answer, 31 Jul). That is an
argument, not an opinion. **Now tracked separately** — this task no longer carries it.

## Nothing is blocked today — 10 Aug 2026

Which is why this should not be panic-priced. `PAPER_POST_FLOW_ENABLED` is live on both
environments and the paper path has Aaron's word. There is no MTD integration in quibo-app, no
submission code, and the authentic-fraud-prevention-headers prerequisite is itself blocked on a
real integration existing. This gates Part 2 and the automation of submission, **not this
week**.

## Route chosen: HMRC Software Developer Support Team — 10 Aug 2026

Gabriel's call. Reasoning: the production-credentials application already forces HMRC to accept
the product as filing on the individual path, so that approval **is** confirmation of the
filing-perimeter half, obtained on a path we have to walk anyway.

It will **not** opine on repayment-agent status in the consumer-protection sense, and it will
**not** touch AML supervision — see the separate task.

## Email sent — 10 Aug 2026

To `SDSTeam@hmrc.gov.uk`, subject "Third-party software submitting an individual's own Self
Assessment return — available routes and approval path". Sets out the sandbox application
(Business Details MTD v2.0, CIS Deductions MTD v3.0, Test Fraud Prevention Headers v1.0,
authorization-code journey proven 27 Jul 2026) and the intended model: taxpayer authenticates
with their own Government Gateway credentials, reviews and declares themselves; no agent code,
no ASA, no 64-8; repayment direct to the taxpayer; flat card fee, never a share of a repayment.

**Four questions asked:**

1. Is the individual non-agent model correct for a product of this kind, and does anything in
   our description land us in the agent journey instead?
2. **The non-MTD rail** — see the finding below.
3. If such a route exists, the production-approval path, and whether the Production Approvals
   Checklist / authentic fraud-prevention headers apply in the same form.
4. What we must display at the point of submission to make clear the customer is the one
   filing. **Q4 is the question Aaron did not answer**, redirected to people whose job it is.

**How to read the reply.** Q2 is the one to act on; Q1 and Q4 may well come back as "not our
remit", which is itself informative — it would mean the filing-perimeter half cannot be closed
by SDST at all and the paid opinion has to cover it alongside AML. A bounce on Q1/Q4 is **not**
a failure of this route: Q2 and Q3 are squarely SDST's territory and are the reason the email
was worth sending.

## The bigger finding, which is not the agent question — 10 Aug 2026

**MTD ITSA cannot serve most of our customers, and no other rail has ever been identified.**
Three facts we already hold, which nobody had put together:

- Every MTD IT endpoint refuses a non-enrolled taxpayer with `403 CLIENT_OR_AGENT_NOT_AUTHORISED`,
  after a *successful* OAuth with full read/write scope — proven in our own sandbox run,
  recorded in [hmrc-cis-deductions-api.md](hmrc-cis-deductions-api.md). There is no cheap
  eligibility pre-check.
- Mandation is >£50k (Apr 2026), >£30k (Apr 2027), >£20k (Apr 2028). Against the Jul 2026 income
  bands that is **1 of 28 quibo-live leads** today, and ~29% never qualify at all.
- The **entire** HMRC de-risking effort to date (`hmrc-sandbox-test/`, the CIS Deductions spike)
  is MTD ITSA. Nothing in the repo, the mail or UpNote identifies any route by which third-party
  software can electronically submit a **non-MTD** individual's SA100/SA103S.

So "automated self-filing" may have **no rail at all** for the customer base we actually have,
which would make this a product-shape question rather than a compliance one — and it would mean
the paper-post flow is not an interim step but the **permanent** path for most subbies (which is
already the stated conclusion for the manual CIS upload, for the same reason). That is Q2 in the
SDST email and it is the answer to wait for. **Do not build submission plumbing until it lands.**

## Chased, on the same thread — 21 Aug 2026

Eleven days, no substantive reply: the only response is the automatic acknowledgement of 10 Aug
08:59 citing high volumes of MTD IT queries. The 19 Aug chase date passed unactioned, and the
date had already drifted to 24 Aug. Reply sent on the original thread (Gmail thread
`19feadd647097568`).

> ⚠️ **The chase deliberately did not re-ask all four questions**, and the reason matters if this
> is ever chased again. HMRC's pause bulletin arrived at 11:54 on 10 Aug — **three hours after**
> our email went at 08:58 — and it asks developers not to make contact about production access
> while the review runs. Q3 is precisely a production-approval-path question, so chasing it
> verbatim would have engaged the one instruction the bulletin gives.

The chase therefore:

- **Explicitly withdrew Q3**, stating we are not asking about access, eligibility or timing.
- **Pressed Q2 as the priority**, with the argument that the pause does not bear on it because it
  is not a request for access — it asks whether any rail exists at all for a non-MTD individual,
  and "there is no such route" is an answer we can act on.
- **Restated Q1 and Q4**, and invited "not our remit" as a useful reply so they can be
  redirected.

**Do not reinstate Q3 in any later chase while the pause is in force.** If SDST answers Q2 with a
route, Q3 revives on its own and can be asked fresh once the end-of-September update lands
(tracked on "Request HMRC production credentials for MTD ITSA", review date 2026-09-30).

**Kept separate, as this record has always insisted:** the readiness-criteria documentation
request went out the same day on its **own** new thread (Gmail thread `1a0263e277ab635e`), not
folded in here. Second-chase date 2026-09-01.
