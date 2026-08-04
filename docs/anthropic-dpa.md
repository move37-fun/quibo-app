# Anthropic DPA — evidence record

**Status: DPA in place by incorporation; Anthropic is a `planned` sub-processor and
processes nothing today.** `lib/statement-parse/` has no transport, no route and no
`@anthropic-ai/sdk` dependency — nothing sends a customer's statements anywhere yet. This
document is the evidence that the *DPA* half of the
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
| Sub-processors | General authorisation, list at anthropic.com/subprocessors, **15-day** written objection window (DPA §C.1/§C.3) |

## Account evidence

This is the part that cannot be read off a public page — it has to come from the actual
Anthropic Console for the organisation this project uses, and from the two source documents
themselves. None of it has been read yet; every line below is a `CONFIRM` action, not a
recorded fact.

- **Organisation id:** CONFIRM: read from the Anthropic Console → Settings → Organization.
- **Account email that accepted the terms:** CONFIRM: read from the Anthropic Console →
  Settings → the account that completed onboarding/billing setup.
- **Plan tier — Commercial, not Consumer:** CONFIRM: read from the Anthropic Console →
  Settings → Plan/Billing. This is the load-bearing fact: the Commercial Terms (and
  therefore the DPA incorporated into them) only govern a **Commercial** plan. **If the
  plan turns out to be Consumer, the DPA is not incorporated and the premise of this whole
  piece of work fails** — the statement-parse transport would need a different agreement
  before it could ever be wired, and everything below this line would need to be redone
  against that agreement instead.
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
  — expected effective date **17 June 2025**.
- Anthropic Data Processing Addendum —
  <https://www.anthropic.com/legal/data-processing-addendum> — expected effective date
  **24 February 2025**.

Both pages are versioned by effective date and change without notice, so the dates actually
displayed when archived must be checked against the two expected dates above — if either
differs, record what was seen instead of the expectation, because a changed DPA can change
the transfer route this document relies on. Archived copies (PDF snapshots of both pages,
taken on the date this evidence was gathered) belong in a durable location outside this
repo: CONFIRM: where the archived Commercial Terms and DPA PDFs are stored (e.g. a
compliance drive or the Anthropic Console's own document history) and confirm both PDFs
were actually saved with the dates above visible on them.

## The recurring obligation

Anthropic's sub-processor list (<https://www.anthropic.com/subprocessors>) carries a
**general authorisation** model: Anthropic may appoint new sub-processors without asking
first, and Quibo has a **15-day** written objection window from the date a change is
published (DPA §C.1/§C.3). Anthropic publishes **no subscription mechanism** for changes to
that list — no email alert, no RSS feed — so the only way to exercise the objection right is
to check the page by hand. An objection right nobody is watching for is theoretical, so this
has to be a named, recurring task rather than something left to be noticed:

- **Cadence:** check <https://www.anthropic.com/subprocessors> for changes at least monthly,
  and immediately before any release that flips the Anthropic `config/subprocessors.ts`
  entry from `planned` to `active` (i.e. before the statement-parse transport is wired).
- **Owner:** CONFIRM: assign a named person or role (not "whoever remembers") — this
  document exists specifically because an unwatched right has no practical effect.

## Art. 30 record of processing — statement parsing

The record of this processing activity, ready for whenever the transport above is actually
wired (it is written now while the constraints are fresh, not once the deadline is live):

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

## What this does not authorise

Nothing here wires the transport. `lib/statement-parse/` remains a pure library with no
route, no dependency, and no flag — this document only evidences that the DPA half of the
gate is satisfied. The naming half has already shipped: `config/subprocessors.ts` is the
named, status-aware sub-processor list, rendered on `app/privacy/page.tsx`. Flipping the
Anthropic entry in `config/subprocessors.ts` from `planned` to `active` is a separate,
deliberate act, enforced by a CI gate (`test/subprocessors-gate.test.ts`) so it cannot
happen silently alongside a transport landing.

## What stays open

Every `CONFIRM` marker above, collected in one place so nothing gets missed:

1. The Anthropic organisation id.
2. The account email that accepted the Commercial Terms.
3. That the plan is Commercial, not Consumer — **and if it is Consumer, stop: the DPA is not
   incorporated and this whole document's premise fails.**
4. ~~Which Anthropic entity the agreement is with.~~ **RESOLVED: Anthropic Ireland, Limited**,
   per the Commercial Terms' residence-based definition (see above). Re-check only if the
   account was created under a non-UK address.
5. The effective dates actually shown on the archived Commercial Terms / DPA PDFs, checked
   against 17 Jun 2025 / 24 Feb 2025.
6. Where the archived PDF copies are stored.
7. A named owner for the monthly sub-processor-list check.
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
