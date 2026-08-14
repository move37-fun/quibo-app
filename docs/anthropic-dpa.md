# Anthropic DPA — evidence record

**Status: DPA in place by incorporation, and Anthropic is now an `active` sub-processor that
does process customer documents.** The transport landed on 6 Aug 2026 (PR #215): the
admin-only route `POST /api/admin/bank-statements/[batchId]/parse` sends stored statements to
Anthropic behind `AI_PARSE_ENABLED`, which is set on **staging only** (`wrangler.jsonc`
preview vars) — production remains a separate decision. The Anthropic entry in
[config/subprocessors.ts](../config/subprocessors.ts) is `status: "active"` accordingly.
This document is the evidence that the *DPA* half of the
[document-intake](../.claude/rules/document-intake.md) gate is satisfied. The *naming* half
(a named, status-aware sub-processor list in [config/subprocessors.ts](../config/subprocessors.ts),
rendered on [app/privacy/page.tsx](../app/privacy/page.tsx) and enforced by
[test/subprocessors-gate.test.ts](../test/subprocessors-gate.test.ts)) has also shipped, in
the same plan ([spec](superpowers/specs/2026-08-03-anthropic-dpa-subprocessor-design.md),
[plan](superpowers/plans/2026-08-03-anthropic-dpa-subprocessors.md)).

## What was decided

Anthropic's Data Processing Addendum needs no negotiation and no separate signature: it is
incorporated **by reference** into the Commercial Terms of Service, so accepting the
Commercial Terms accepts the DPA. The work here is not procurement — it is *evidencing*
what was already accepted, and recording the operational obligations that come with it (the
recurring sub-processor check below, and retention). Read this alongside the correction
already logged in [CLAUDE.md](../CLAUDE.md): don't go looking for a DPA signature flow that
does not exist.

## The terms, as accepted

| Field | Value |
| --- | --- |
| Terms accepted | Anthropic Commercial Terms of Service, effective 17 Jun 2025 |
| DPA | Anthropic DPA, effective 24 Feb 2025 — incorporated by reference, no separate signature |
| Transfer mechanism | The DPA contains **both** EU SCCs (Module Two/Three) and the UK IDTA (ICO template v B.1.0, DPA Schedule 3 §B). Which one does the work follows from the contracting entity, now resolved as **Anthropic Ireland, Limited**: our own leg is UK → EEA (adequacy, no IDTA), and the **EU SCCs** carry the onward Ireland → US transfer. See Account evidence below |
| Training | Commercial Terms §C: "Anthropic may not train models on Customer Content from Services" |
| API retention | 30 days by default, auto-deleted; ZDR available on request |
| Post-termination | Deletion or return within 30 days (DPA §H.1) |
| Data-subject requests | Anthropic assists the controller (DPA §D.2) |
| Sub-processors | General authorisation, list at trust.anthropic.com/subprocessors (moved from anthropic.com/subprocessors, which redirects), **15-day** written objection window (DPA §C.1/§C.3) |

## Account evidence

This is the part that cannot be read off a public page — it has to come from the actual
Anthropic Console for the organisation this project uses, and from the two source documents
themselves. **Verified in the Console on 10 Aug 2026**; each line below now records either
what was read or what is still outstanding.

- **Organisation id: RESOLVED — `01cd0e9b-52d0-458b-9f39-ee165ec8646c`.** Read from the
  Anthropic Console for the organisation this project's `ANTHROPIC_API_KEY` belongs to,
  10 Aug 2026.
- **Account email that accepted the terms: RESOLVED — `gabriel@move37.fun`**, 10 Aug 2026.
  Recorded here because it is not derivable from anything in the repo: no `.dev.vars`/`.env`
  example, `wrangler.jsonc` binding or doc names it, and the only Anthropic secret we hold is
  `ANTHROPIC_API_KEY`, which does not identify its owner. Two consequences worth carrying:
  it is the identified actor behind "we accepted the Commercial Terms" (UK GDPR Art. 5(2)
  accountability), and it is the mailbox an Anthropic notice lands in — including a
  sub-processor change, against a **15-day** objection window (DPA §C.1/§C.3). So whoever
  ends up owning the monthly check below needs access to it, and a change of account owner
  is a change to this record.
- **Plan tier — Commercial, not Consumer: RESOLVED — Commercial, 10 Aug 2026.** Verified on
  console.anthropic.com, where the organisation manages **prepaid API credit** ("Credit
  Balance" with "Auto-recharge"). That is an API organisation billed for API usage, which is
  what the Commercial Terms govern — a Consumer account is a claude.ai subscription and has
  no credit balance, no API organisation and no organisation id. So the DPA **is**
  incorporated, and the stop condition below did **not** trigger: `AI_PARSE_ENABLED` may
  remain set on staging.

  Recorded precisely because this is the load-bearing fact: the Commercial Terms (and
  therefore the DPA incorporated into them) only govern a **Commercial** plan. **Had the plan
  been Consumer, the DPA would not be incorporated and the premise of this whole piece of
  work would fail** — the live staging transport would have had to be switched off
  (`AI_PARSE_ENABLED` unset) before anything else, and everything below this line redone
  against a different agreement. Note what was actually read is the billing posture, not a
  page captioned "Commercial"; if Anthropic ever exposes an explicit plan/terms line in the
  Console, capture that too.
- **Which Anthropic entity the agreement is with: RESOLVED — Anthropic Ireland, Limited.**
  The Commercial Terms define the counterparty by the customer's residence rather than
  leaving it to a signature block:

  > "'Anthropic' means Anthropic Ireland, Limited if Customer resides in the European
  > Economic Area ('EEA'), Switzerland or UK, and Anthropic, PBC if Customer resides
  > anywhere else."

  Allen Living Limited is registered in England & Wales, so the counterparty is the **Irish**
  entity. This was worth confirming rather than assuming: the plan had written "Anthropic
  PBC" throughout, and that was wrong.

  **What it changes.** The transfer splits into two legs. Quibo → Anthropic Ireland is
  UK → EEA, which UK adequacy for the EEA covers **without** the IDTA; the onward
  Anthropic Ireland → US leg is what the EU SCCs carry. So the UK IDTA (DPA Schedule 3 §B) is
  *not* the instrument doing the work for our own export, and
  [config/subprocessors.ts](../config/subprocessors.ts) names the SCCs on the onward transfer
  instead. That two-leg characterisation is a legal reading, not a fact off a page — flag it
  for the solicitor at the `/privacy` review.

  One residual: this is derived from the governing terms, not read off the Console. If the
  account was ever created under a non-UK address, the definition lands on Anthropic, PBC
  instead and this must be redone.

### The two source documents

- Anthropic Commercial Terms of Service — <https://www.anthropic.com/legal/commercial-terms>
  — effective date **17 June 2025**, confirmed 10 Aug 2026.
- Anthropic Data Processing Addendum —
  <https://www.anthropic.com/legal/data-processing-addendum> — effective date
  **24 February 2025**, confirmed 10 Aug 2026.

Both dates are the operative ones as at the 10 Aug 2026 verification, and they are what
[config/subprocessors.ts](../config/subprocessors.ts) cites in the Anthropic entry's
`verifiedAgainst` string — the two now agree.

Both pages are versioned by effective date and change **without notice**, so this is a
recurring re-read, not a closed question: if either date ever differs from the two above,
record what was seen instead of the expectation, because a changed DPA can change the
transfer route this document relies on.

**Still open — the archive.** Archived copies (PDF snapshots of both pages, showing the two
effective dates above) belong in a durable location outside this repo. CONFIRM: where the
archived Commercial Terms and DPA PDFs are stored (e.g. a compliance drive or the Anthropic
Console's own document history) and that both PDFs were actually saved with those dates
visible on them. Note the distinction that keeps this separate from the dates themselves:
a date read on a live page is evidence *today*, whereas a dated snapshot is evidence of what
the terms said *when we accepted them* — only the snapshot survives Anthropic revising the
page.

## The recurring obligation

Anthropic's sub-processor list carries a **general authorisation** model: Anthropic may appoint
new sub-processors without asking first, and Quibo has a **15-day** written objection window
from the date a change is published (DPA §C.1/§C.3). An objection right nobody is watching for
is theoretical, so this has to be a named, recurring task rather than something left to be
noticed:

- **Where the list now lives:** <https://trust.anthropic.com/subprocessors>. The address this
  document originally cited, `anthropic.com/subprocessors`, **307-redirects** there (observed
  10 Aug 2026) — it still resolves, so the old link is not broken, but the list has moved into
  Anthropic's Trust Center and the canonical URL is the one above.
- **Cadence:** check it for changes at least monthly. The trigger that used to sit alongside
  that — "before the release that flips the entry from `planned` to `active`" — has **passed**:
  the transport shipped on 6 Aug 2026 and the entry is `active`, so the monthly check is now
  the live control rather than a pre-launch one. The next release-shaped trigger is **enabling
  `AI_PARSE_ENABLED` for production**.
- **Owner: Gabriel Guérin** (confirmed 10 Aug 2026). Named rather than left to "whoever
  remembers", which is the whole reason this section exists. He also holds the account email
  above, so the person doing the checking is the person any Anthropic notice reaches.
- **The check has no baseline yet.** Nothing here or in the repo records what the list said on
  the day Anthropic became an active processor, so a first check can only *read* a list — it
  cannot detect a *change*, which is the thing the objection right actually depends on. Capture
  a dated snapshot before the first monthly check counts for anything.
- ⚠️ **Two premises to re-verify in a browser, both consequences of the Trust Center move.**
  The Trust Center is JavaScript-rendered, so a scripted fetch returns an empty shell — which
  is why the snapshot above has to be taken by hand, and why neither of these could be settled
  here:
  1. **Whether a subscription mechanism now exists.** This document's claim that there is
     "no email alert, no RSS feed" predates the move, and a trust portal commonly offers
     subscribe-to-updates. If one exists, it is strictly better than a monthly manual check —
     it removes the window in which a change can go unseen — and this section should be
     rewritten around it, with the manual check kept only as a backstop. That claim is also
     restated as a correction entry in [CLAUDE.md](../CLAUDE.md), so it would need fixing in
     both places.
  2. **Whether the 15-day clock still starts where we assume.** The DPA ties the window to the
     date a change is *published*; confirm the Trust Center still exposes a per-change date to
     count from, rather than only a current-state list.

## Art. 30 record of processing — statement parsing

The record of this processing activity. **Live as of 6 Aug 2026 on staging** — it was written
ahead of the transport, while the constraints were fresh, and now describes real processing.
One precision worth keeping: only **bank** statements are transmitted today. The CIS-statement
prompt exists in `lib/statement-parse/` but has no transport (`lib/anthropic/` builds and sends
bank statements only), so the CIS half of the Purpose row is in-scope-by-design, not yet
in-fact.

| Field | Value |
| --- | --- |
| Purpose | Parsing bank and CIS statements to prepare a CIS refund claim |
| Categories of data | Financial transaction data only — deliberately **no** identity fields (no UTR, NI number, name or address; see the reconciliation-gate design in `lib/statement-parse/`) |
| Recipient | **Anthropic Ireland, Limited** (the counterparty under the Commercial Terms' residence-based definition), with processing on Anthropic's US infrastructure |
| Transfer safeguard | **EU SCCs (Module Two/Three)** on the onward Ireland → US transfer. Our own Quibo → Anthropic Ireland leg is UK → EEA and rests on UK adequacy for the EEA, so the UK IDTA in DPA Schedule 3 §B is not the operative instrument here — see the entity note under Account evidence |
| Retention | 30 days by default (Anthropic auto-deletes); tightened to Zero Data Retention if/when requested — see below |

## Retention, and the ZDR follow-up

The 30-day default retention is the current, lawful posture under the DPA's SCCs + UK IDTA —
it is not a gap to close before this work can proceed. **Zero Data Retention (ZDR) is
available on request** through an Anthropic account representative, and is recorded here as
a deliberate **follow-up** that tightens the Anthropic row later, not a blocker: nothing in
this plan waits on a sales conversation.

One consequence to carry into that follow-up: **Claude Fable 5 requires 30-day retention and
returns `400 invalid_request_error` under ZDR.** If ZDR is ever granted for this
organisation, statement parsing must use an Opus- or Sonnet-tier model instead of Fable —
this is a constraint on a future implementation, not on anything built today.

## What this does and does not authorise

Both halves of the gate are now satisfied and the transport is live on **staging**: the DPA is
in place by incorporation (evidenced above, with the Commercial plan confirmed 10 Aug 2026),
and the naming half shipped as `config/subprocessors.ts` — the named, status-aware
sub-processor list rendered on `app/privacy/page.tsx` — whose Anthropic entry is `active`. That
flip was a deliberate act enforced by a CI gate (`test/subprocessors-gate.test.ts`), which
fails if a transport enters the tree while the entry still says `planned`, so the disclosure
cannot silently lag the code.

What is **not** authorised here is **production**. `AI_PARSE_ENABLED` is set in the preview
(staging) vars only; enabling it for production is a separate decision, and `wrangler.jsonc`
records the two things wanted first — an effort sweep against a real corpus of statements, and
zero data retention on the Anthropic account (see below). Nothing in this document should be
read as clearing that step.

## What stays open

Every `CONFIRM` marker above, collected in one place so nothing gets missed. **Only item 6 is
still open** — everything else has been resolved, and it cannot invalidate the DPA: it is about
evidencing the agreement, not about whether it is in place.

Item 7 is resolved in the sense the list asked for (an owner exists), but the *control* it names
is not yet functional — no baseline snapshot, and an unverified premise about notifications
after the list moved to Anthropic's Trust Center. Both are tracked on the Things task, not here.

1. ~~The Anthropic organisation id.~~ **RESOLVED: `01cd0e9b-52d0-458b-9f39-ee165ec8646c`**,
   read from the Anthropic Console on 10 Aug 2026.
2. ~~The account email that accepted the Commercial Terms.~~ **RESOLVED:
   `gabriel@move37.fun`**, 10 Aug 2026. Note this is also the mailbox that would receive an
   Anthropic sub-processor notice, which ties it to item 7.
3. ~~That the plan is Commercial, not Consumer.~~ **RESOLVED: Commercial, 10 Aug 2026** —
   verified on console.anthropic.com via prepaid API credit management ("Credit Balance" /
   "Auto-recharge"), which only an API organisation has. **The stop condition did not
   trigger**: the DPA is incorporated and `AI_PARSE_ENABLED` may stay set on staging.
4. ~~Which Anthropic entity the agreement is with.~~ **RESOLVED: Anthropic Ireland, Limited**,
   per the Commercial Terms' residence-based definition (see above). Re-check only if the
   account was created under a non-UK address.
5. ~~The effective dates of the Commercial Terms / DPA, checked against 17 Jun 2025 /
   24 Feb 2025.~~ **RESOLVED: both match** — Commercial Terms **17 Jun 2025**, DPA
   **24 Feb 2025**, confirmed 10 Aug 2026 and consistent with the date cited in
   `config/subprocessors.ts`. Re-read on any material change: the pages are revised without
   notice.
6. ⚠️ **STILL OPEN — where the archived PDF copies are stored**, and that each snapshot shows
   its effective date. Separate from item 5 on purpose: item 5 is what the live pages say
   today, this is durable evidence of what they said when we accepted them.
7. ~~A named owner for the monthly sub-processor-list check.~~ **RESOLVED: Gabriel Guérin**,
   10 Aug 2026. Naming the owner is not the same as the control working, though — see the
   recurring-obligation section for the two things that still stand in the way: there is **no
   baseline snapshot** to detect a change against, and the list has moved to Anthropic's Trust
   Center, which may now offer the subscription mechanism this document says does not exist.
8. ~~The Supabase live project's region.~~ **RESOLVED: `eu-west-1` (Ireland)**, read off the
   live project's dashboard. Note it stays a `third-country` entry regardless: Supabase, Inc.
   is US-incorporated, and storage in Ireland does not by itself rule out a transfer, because
   support and administrative access can still reach the data from the US.
9. ~~Stripe's contracting entity for a UK business.~~ **RESOLVED: Stripe Payments UK Limited**,
   Companies House 08480771, relying on the **UK IDTA** for UK transfers with processing in US
   AWS regions. Recorded from Stripe's privacy policy (International Data Transfers, and the
   US Consumer Privacy Notice). The EU–US DPF also cited there reaches a UK controller only via
   the UK Extension and only while the receiving entity stays certified, so the IDTA is what
   [config/subprocessors.ts](../config/subprocessors.ts) publishes as the safeguard.
10. ~~Plaid's Art. 44 instrument.~~ **RESOLVED: Standard Contractual Clauses**, per Plaid's
    privacy policy: it transfers EEA/UK data to the US and stores it "in AWS regions located in
    the United States", relying on "EU Commission- or UK Secretary of State-approved (as
    applicable) mechanisms … including standard contractual clauses", available on request,
    with transfer impact assessments carried out first. The same policy names **Plaid Financial
    Ltd** (London) as the responsible UK entity. Its "adequacy decisions" wording, listed first,
    is what made this look settled prematurely — no general UK adequacy decision covers the US.

Facts already confirmed and safe to reuse as literal strings (not `CONFIRM`, because they
are backed by an existing source in this repo or given directly, not recalled):

- **Cloudflare** — Workers execute across a global edge network; that is the honest
  description and should not be pinned to one country.
- **Twilio** — the app sends via `api.twilio.com` (US1 region), already recorded in
  [CLAUDE.md](../CLAUDE.md) — a US transfer.
- **Plaid** — Plaid Financial Ltd, FCA-authorised, FRN 804718, per
  [config/bank-feed.ts](../config/bank-feed.ts) — UK.
