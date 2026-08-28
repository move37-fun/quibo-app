# Anthropic DPA — evidence record

**Status: DPA in place by incorporation, and Anthropic is now an `active` sub-processor that
does process customer documents.** The transport landed on 6 Aug 2026 (PR #215): the
admin-only route `POST /api/admin/bank-statements/[batchId]/parse` sends stored statements to
Anthropic behind `AI_PARSE_ENABLED`, which is set in **BOTH staging and production**
([wrangler.jsonc](../wrangler.jsonc) — production vars since **12 Aug 2026**, preview before
that). ⚠️ This document said "staging only, production remains a separate decision" until
27 Aug 2026; that was written at the 10 Aug verification and went stale two days later. The
Anthropic entry in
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

✅ **The archive — DONE, 27 Aug 2026.** PDF snapshots of both pages, each showing its effective
date, are filed in Move37's Google Drive at **Quibo / Compliance / Sub-processor agreements /
Anthropic/**, with a `README` carrying their SHA-256 checksums. They live outside this repo on
purpose — they are a third party's legal documents, not source. Full detail, and the
never-overwrite rule, in item 6 of [What stays open](#what-stays-open) below. Note the
distinction that keeps this separate from the dates themselves: a date read on a live page is
evidence *today*, whereas a dated snapshot is evidence of what the terms said *when we accepted
them* — only the snapshot survives Anthropic revising the page.

## The recurring obligation

Anthropic's sub-processor list carries a **general authorisation** model: Anthropic may appoint
new sub-processors without asking first, and Quibo has a **15-day** written objection window
from the date a change is published (DPA §C.1/§C.3). An objection right nobody is watching for
is theoretical, so this is now a **mechanism rather than a reminder** (26 Aug 2026):

- **Where the list lives:** <https://trust.anthropic.com/subprocessors>. The address this
  document originally cited, `anthropic.com/subprocessors`, **307-redirects** there (observed
  10 Aug 2026) — it still resolves, so the old link is not broken, but the list has moved into
  Anthropic's Trust Center and the canonical URL is the one above.
- **The control:** [.github/workflows/subprocessor-check.yml](../.github/workflows/subprocessor-check.yml)
  runs `npm run check:subprocessors` on the **1st of each month**, renders the list and diffs it
  against the committed baseline at
  [docs/evidence/anthropic-subprocessors.json](evidence/anthropic-subprocessors.json). Any
  difference opens a labelled GitHub issue carrying the diff and the deadline; a check that
  cannot complete opens one too, because silence and success must not look alike. Run it by
  hand any time with `npm run check:subprocessors`, and re-baseline an accepted change with
  `npm run check:subprocessors -- --write`.
- **The baseline is the part that was missing.** Until 26 Aug 2026 nothing recorded what the
  list said on the day Anthropic became an active processor, so a check could only *read* a
  list — it could not detect a *change*, which is the only thing the objection right depends
  on. The first baseline records **20 sub-processors, captured 26 Aug 2026**. Git history is
  deliberately the evidence trail: a diff carries both what moved and the date it was noticed,
  which a PDF snapshot does not.
- **Owner: Gabriel Guérin** (confirmed 10 Aug 2026). Still named, but the naming is no longer
  what the control rests on — the cron is. He holds the account email above, so the person
  reading any Anthropic notice is the person the issue is assigned to.
- ⚠️ **BOTH release-shaped triggers have now PASSED, and the second one passed UN-EXERCISED.**
  "Before the release that flips the entry from `planned` to `active`" went on 6 Aug 2026 with
  the transport. "Before enabling `AI_PARSE_ENABLED` for production" went on **12 Aug 2026** —
  and no re-check happened, because there was no baseline to re-check against until 26 Aug.
  Recorded rather than quietly dropped: this is precisely the gap the cron closes, and writing
  it as a future safeguard would misdescribe a control that was absent when it was needed.
  What limits the exposure is that quibo-live had run **zero** parses (0 batches, 0 proposals,
  18 Aug 2026), so no customer document had actually reached Anthropic from production in the
  interval. **There is no remaining human cadence trigger** — the monthly cron is the control.
- ✅ **The two premises flagged on 10 Aug 2026 have both been settled, and one was WRONG.**
  Verified in a real browser on 26 Aug 2026:
  1. **A subscription mechanism DOES exist** — the Trust Center offers "Subscribe to updates".
     This document's older claim of "no email alert, no RSS feed" predated the move and is
     **false**; the same claim in [.claude/rules/privacy.md](../.claude/rules/privacy.md) was
     corrected in the same change. ⚠️ **But it is NOT "strictly better" than the diff, as this
     document previously assumed.** The Updates feed publishes compliance and accessibility
     notices, and **none** of the entries visible on 26 Aug 2026 concerned a sub-processor
     change — so subscribing may never fire on the one event that matters. Treat it as a
     complement of unproven coverage. ✅ **DONE — `gabriel@move37.fun` is subscribed**
     (Gabriel, 27 Aug 2026; Vanta's "Anthropic has shared their Trust Center with you" mail to
     that address the same morning, which also granted access to Anthropic's private SOC 2
     Type 2 / CSA STAR L2 and SOC 3 reports). ⚠️ **Being subscribed is not evidence the feed
     covers sub-processor changes** — that remains untested until a real change occurs, and the
     first one to arrive should be checked against what the cron reports. If a change is caught
     by the diff and NOT by an email, this is the record that says so.
  2. **The 15-day clock is countable.** <https://trust.anthropic.com/updates> stamps every
     entry `Published <date>`. The check prints a deadline counted from *today*, which can only
     ever overstate how long is left — so on a real change, read the published date and count
     from that instead.
- ⚠️ **"It must be done by hand" was also wrong, and is why this stayed open for a fortnight.**
  A scripted `curl` genuinely returns a ~6KB shell (the page is JavaScript-rendered, and the
  GraphQL endpoint behind it is Cloudflare bot-protected and requires a signed request), which
  made "by hand" look like the only option. A real browser is a different thing: Playwright was
  already a devDependency for the E2E smoke tests, and renders it in seconds.
- ⚠️ **The list is PAGINATED, ten per page.** On 26 Aug 2026 it held twenty entries across two
  pages. A scraper that reads the rendered table once captures ten and looks entirely
  successful — so the script pages to the end and **refuses** rather than returning a short
  list. Do not "simplify" that traversal away.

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

⚠️ **This section used to say production was NOT authorised. That lapsed on 12 Aug 2026** and
the paragraph was not updated, so for a fortnight this record understated where the transport
was live. `AI_PARSE_ENABLED` is now `"true"` in the production vars too, so the admin-triggered
parse route is reachable on quibo-live.

The two conditions `wrangler.jsonc` recorded as wanted first are **not both met**, and that is
worth reading before anyone runs the first production parse: an effort sweep against a real
corpus of statements (which could not happen — quibo-live held zero bank-statement batches),
and **zero data retention on the Anthropic account, still OUTSTANDING**. Under the 30-day
default retention the posture remains lawful under the DPA's SCCs (see Retention below); ZDR
would tighten it, and a ZDR organisation must parse with an Opus- or Sonnet-tier model, since
Fable 5 requires 30-day retention.

## What stays open

Every `CONFIRM` marker above, collected in one place so nothing gets missed. ✅ **NOTHING IS
STILL OPEN** as of 27 Aug 2026 — item 6, the last one, closed when the archived PDFs were
filed. Keep the resolved entries rather than deleting them: each records what was actually
checked and when, which is what makes a later re-verification possible.

Item 7 is now resolved in full, with nothing left for a human: an owner exists, the control
works (a committed baseline and a monthly scheduled diff, both landed 26 Aug 2026), and
`gabriel@move37.fun` is subscribed to the Trust Center updates as a complement (27 Aug 2026).
See "The recurring obligation" above.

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
6. ~~Where the archived PDF copies are stored, and that each snapshot shows its effective
   date.~~ **RESOLVED: 27 Aug 2026.** Both are filed in Move37's Google Drive at
   **Quibo / Compliance / Sub-processor agreements / Anthropic/**, alongside a `README` that
   records their SHA-256 checksums so any copy can be re-verified with `shasum -a 256`:
   - `anthropic-commercial-terms_eff-2025-06-17_captured-2026-08-27.pdf` — 15 pages, effective
     date visible on every page in the footer.
   - `anthropic-dpa_eff-2025-02-24_captured-2026-08-27.pdf` — 22 pages, same.

   Captured by rendering the live pages in a real browser; each page carries a header naming
   the source URL and a footer with the capture timestamp and effective date. Separate from
   item 5 on purpose: item 5 is what the live pages say today, this is durable evidence of what
   they said when we accepted them.

   ⚠️ **The rule that keeps this evidence worth holding: when Anthropic revises either
   document, ADD the new version — never overwrite.** A claim processed in August 2026 was
   processed under the 24 Feb 2025 DPA whatever supersedes it, so overwriting destroys the only
   copy of the terms actually accepted. The one exception, recorded in the folder's README, is
   replacing a defective *capture* of the same document — which happened once on 27 Aug 2026,
   when a first render printed the site's cookie banner over the clauses.
7. ~~A named owner for the monthly sub-processor-list check.~~ **RESOLVED: Gabriel Guérin**,
   10 Aug 2026, and **the control itself now works** as of 26 Aug 2026: a committed baseline
   ([docs/evidence/anthropic-subprocessors.json](evidence/anthropic-subprocessors.json), 20
   entries) plus a monthly scheduled diff that opens an issue on any change. Both blockers this
   entry used to name are gone — and both of the premises behind them turned out to be false:
   the Trust Center **does** offer subscribe-to-updates, and the page **can** be read by a real
   browser rather than only by hand. See "The recurring obligation".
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
