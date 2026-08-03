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
| Transfer mechanism | The DPA contains **both** EU SCCs (Module Two/Three) and the UK IDTA (ICO template v B.1.0, DPA Schedule 3 §B) — which one governs Quibo's transfers depends on the contracting entity (CONFIRM, see Account evidence below) |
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
- **Which Anthropic entity the agreement is with:** CONFIRM: read from the Anthropic
  Console → Settings → Organization (or the accepted Commercial Terms' signature block, if
  the console doesn't show it directly). The DPA defines the importer as "the Anthropic
  entity that executed the Agreement", and Anthropic Ireland Limited is known to serve the
  EU — but for a **UK** controller, which entity actually contracted decides whether the UK
  IDTA or the bare EU SCCs is the operative transfer route (DPA Schedule 3 §B is the UK
  addendum; it only applies if the contracting entity's export triggers it). Do not assume
  Ireland — confirm it.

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
| Recipient | Anthropic — CONFIRM: name the exact contracting entity once confirmed above (Account evidence) |
| Transfer safeguard | EU SCCs (Module Two/Three) and the UK IDTA (ICO template v B.1.0), per the DPA table above |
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
4. Which Anthropic entity the agreement is with.
5. The effective dates actually shown on the archived Commercial Terms / DPA PDFs, checked
   against 17 Jun 2025 / 24 Feb 2025.
6. Where the archived PDF copies are stored.
7. A named owner for the monthly sub-processor-list check.
8. The Supabase live project's region — session memory says `eu-west-1`/Ireland;
   CONFIRM: read from the Supabase dashboard → Project Settings → General, because a
   country claim on a legal page must come from the dashboard, not recall. (Supabase, Inc.
   is US-incorporated regardless of storage region — storage in Ireland does not by itself
   rule out a transfer, because support and administrative access can still reach the data
   from the US.)
9. Stripe's contracting entity for a UK business — CONFIRM: read from the Stripe Dashboard
   → Settings → Business details, or the merchant agreement Quibo accepted (Stripe operates
   through jurisdiction-specific entities, e.g. a UK entity for UK merchants, and this has
   not been read off either source yet).

Facts already confirmed and safe to reuse as literal strings (not `CONFIRM`, because they
are backed by an existing source in this repo or given directly, not recalled):

- **Cloudflare** — Workers execute across a global edge network; that is the honest
  description and should not be pinned to one country.
- **Twilio** — the app sends via `api.twilio.com` (US1 region), already recorded in
  [CLAUDE.md](../CLAUDE.md) — a US transfer.
- **Plaid** — Plaid Financial Ltd, FCA-authorised, FRN 804718, per
  [config/bank-feed.ts](../config/bank-feed.ts) — UK.
