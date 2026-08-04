# Secure a DPA with Anthropic and name it as a sub-processor

**Date:** 2026-08-03
**Status:** approved

## Problem

[.claude/rules/document-intake.md](../../../.claude/rules/document-intake.md) blocks the
statement-parse transport behind one sentence:

> ⛔ **Wiring the transport needs a DPA first.** Sending a customer's bank or CIS statements to
> Anthropic makes that vendor a processor of their financial data: it must be covered by a DPA and
> **named as a sub-processor in [app/privacy/page.tsx](../../../app/privacy/page.tsx)**.

Both halves of that gate are open, but not for the reasons the sentence implies.

**The DPA needs no negotiation.** Anthropic's Data Processing Addendum (effective 24 Feb 2025) is
incorporated *by reference* into the Commercial Terms (effective 17 Jun 2025) — accepting the
Commercial Terms accepts the DPA, and there is no separate signature flow to chase. It already
carries **both** the EU SCCs (Module Two/Three) **and** the UK International Data Transfer Addendum
(ICO template v B.1.0, DPA Schedule 3 §B), which is the mechanism Allen Living Limited needs as a
UK controller. So the work is not procurement — it is *evidencing* what was accepted, and
recording the operational obligations that come with it.

**The naming half is larger than it looks**, because the privacy page cannot absorb one new row:

1. The sharing list ([app/privacy/page.tsx](../../../app/privacy/page.tsx) line 163) is
   **role-based** — "our hosting and database provider" — with a `TODO` at line 162 to replace it
   with named sub-processors.
2. There is **no international-transfers section at all**. That is a missing UK GDPR Art. 13(1)(f)
   disclosure *today*, for Supabase and Cloudflare, independent of Anthropic.
3. The list also **overstates** sharing in the other direction: it names "our payment processor"
   and "our FCA-regulated Open Banking provider" as current recipients when neither processes any
   customer data — `BILLING_ENABLED` and `BANK_FEED_ENABLED` both default false and neither flow is
   mounted.

Point 3 is the trap this spec is shaped around. Adding Anthropic to a named list of current
recipients would tell a subcontractor that their bank statements go to a US AI vendor **when they
do not**: `lib/statement-parse/` has no transport, no route, and no `@anthropic-ai/sdk` dependency.
Wrong in the reassuring direction is a compliance gap; wrong in the alarming direction is still a
false statement, and it destroys the page's informational value. A named table therefore needs a
status dimension — and a status claim on a legal page needs a mechanism behind it, or it goes stale
the first time someone wires the transport.

## Non-goals

- **Wiring the transport.** No SDK dependency, no route, no flag flip.
  `lib/statement-parse/` stays a pure library that transmits nothing.
- **Requesting zero data retention (ZDR).** Tracked as a follow-up (see *Retention*), not a
  blocker.
- **The solicitor review** of `/privacy` and `/terms`, which remains outstanding for the whole page.
- **Consent withdrawal** — a separate documented gap
  ([docs/consent-withdrawal.md](../../../docs/consent-withdrawal.md)).
- Naming a retention period. See *Retention* below: this spec will not invent one.

## Design

### 1. `docs/anthropic-dpa.md` — the evidence record

A decision record in the shape of [docs/consent-withdrawal.md](../../../docs/consent-withdrawal.md)
and [docs/bank-feed-aggregator.md](../../../docs/bank-feed-aggregator.md): what was decided, what
the evidence is, and what remains open. Contents:

| Field | Value |
| --- | --- |
| Terms accepted | Anthropic Commercial Terms of Service, effective 17 Jun 2025 |
| DPA | Anthropic DPA, effective 24 Feb 2025 — incorporated by reference, no separate signature |
| Transfer mechanism | EU SCCs (Module Two/Three) **and** UK IDTA, ICO template v B.1.0 (DPA Schedule 3 §B) |
| Training | Commercial Terms §C: "Anthropic may not train models on Customer Content from Services" |
| API retention | 30 days by default, auto-deleted; ZDR available on request |
| Post-termination | Deletion or return within 30 days (DPA §H.1) |
| Data-subject requests | Anthropic assists the controller (DPA §D.2) |
| Sub-processors | General authorisation, Schedule 4 list at `anthropic.com/subprocessors`, **15-day** written objection window (DPA §C.1/§C.3) |

Plus the account-specific evidence that cannot be read off a public page: organisation id, the
account that accepted, the date, and where the archived Terms/DPA PDFs live.

Two obligations the doc exists to stop us losing:

- **Which Anthropic entity contracted.** The DPA says the importer is "the Anthropic entity that
  executed the Agreement", and Anthropic Ireland Limited serves the EU. Which entity signed
  determines whether the UK IDTA or the bare EU SCCs is the operative route, so it must be read off
  the account rather than assumed.
- **Sub-processor changes are a recurring manual task.** The 15-day objection right is real, but
  Anthropic publishes **no subscription mechanism** for changes to the Schedule 4 list. An
  objection right nobody is watching for is theoretical, so the doc names the check and its owner.

The doc also carries the Art. 30 record-of-processing line for this processing activity, and the
open questions listed under *Verification* below.

### 2. `config/subprocessors.ts` — one source of truth

A typed list in `config/`, alongside [config/billing.ts](../../../config/billing.ts),
[config/bank-feed.ts](../../../config/bank-feed.ts) and
[config/admin.ts](../../../config/admin.ts):

```ts
export type SubprocessorStatus = "active" | "planned";

export type Subprocessor = {
  /** Legal entity name as it should appear to a data subject. */
  name: string;
  /** What it does for us, in plain English — not a product category. */
  purpose: string;
  /** Where the personal data is processed. */
  country: string;
  /** Null only when `country` is inside the UK/EEA and no transfer occurs. */
  transferMechanism: string | null;
  /** `planned` means contracted or built, but processing no customer data yet. */
  status: SubprocessorStatus;
};
```

**The privacy page renders from this list**, so the page and the CI gate read the same data and
cannot drift apart. A second hand-kept copy in JSX is exactly the drift the admin dashboard already
avoids by deriving its command palette from `lib/admin/nav.ts`.

Initial entries — `active`: Supabase (database + private document storage), Cloudflare (hosting and
request routing), Twilio (SMS and WhatsApp). `planned`: Anthropic (statement parsing), Plaid
(Open Banking), Stripe (the one-off filing fee).

### 3. `app/privacy/page.tsx` — four edits

**(a) Split the sharing section in two.** *Who we share it with today* renders the `active` entries
with purpose, country and transfer basis. *Planned, but not in use yet* renders the `planned`
entries in the future tense — the same pattern the marketing copy already uses for Open Banking
("When our one-tap bank connection launches"), so go-live is a tense switch, not a rewrite. The
line-162 `TODO` is removed because it is now resolved.

**(b) Add an international-transfers section.** The missing Art. 13(1)(f) disclosure: which data
leaves the UK, the mechanism relied on (SCCs and the UK IDTA), and how to request a copy of the
safeguards. This closes a gap that predates Anthropic.

**(c) Leave the retention `TODO` at line 181 in place.** See *Retention*.

**(d) Freeze `LAST_UPDATED`.** Line 24 computes `new Date()` at module scope. The comment claims
build time, but these pages are dynamically server-rendered, so the "Last updated" date advances on
its own with no policy change — and on a legal page that date *is* the evidence of when a
disclosure was published, which is precisely what this change creates. It becomes a hardcoded
constant, bumped deliberately when the policy changes.

### 4. `test/subprocessors.test.ts` — the gate

The mechanism that keeps the status column honest, in the style of
[test/migrations.test.ts](../../../test/migrations.test.ts) (CI assertions over repo structure):

1. **Transport implies disclosure.** If an Anthropic transport exists — `@anthropic-ai/sdk` in
   `package.json`, an import of it anywhere in the tree, or `lib/statement-parse/` imported from
   `app/` — then the Anthropic entry **must** be `status: "active"`. Wiring the transport without
   updating the disclosure fails CI.
2. **Active non-UK/EEA entries carry a mechanism.** Any `active` entry whose `country` is outside
   the UK/EEA must have a non-empty `transferMechanism`.
3. **The gate cannot pass vacuously.** The list is non-empty; at least one entry is `active`; every
   entry has a non-empty `name`, `purpose` and `country`. This mirrors the non-empty test guarding
   `RECONCILIATION_LEAK_MARKERS` — a gate whose assertions can all be satisfied by an empty input
   is not a gate.

Assertion 1 is the load-bearing one. Assertions 2 and 3 stop it being quietly disarmed.

## Retention

Anthropic's API default is **30-day** retention with automatic deletion, which is lawful under the
DPA's SCCs + UK IDTA. **ZDR is available on request** through an Anthropic account representative
and is the better posture for bank statements and tax figures, so it is recorded as a follow-up
that tightens the Anthropic row later — it does **not** gate this work, and nothing here waits on a
sales cycle.

One consequence to record if ZDR is granted: **Claude Fable 5 requires 30-day retention and returns
`400 invalid_request_error` under ZDR.** A ZDR organisation must use an Opus- or Sonnet-tier model
for statement parsing. That is a constraint on a future implementation, not on this change.

Separately, the page's *own* retention section (line 181) stays a `TODO`. The honest reason: the
period depends on the HMRC enquiry window that applies to a filed claim, which is Aaron's call, and
a plausible-looking invented figure on a published privacy policy is worse than an acknowledged
gap.

## Verification

Facts that must be read off a live source before the corresponding row is written, not recalled:

- **The Supabase live project's region.** Session memory says `eu-west-1` (Ireland); a country claim
  on a legal page must be confirmed in the Supabase dashboard.
- **Cloudflare Workers' processing location.** Workers execute at the edge across many countries.
  The row must say that honestly rather than pinning it to one country.
- **Twilio's processing location.** The app sends via `api.twilio.com` (US1), per the number-region
  fix already recorded in [CLAUDE.md](../../../CLAUDE.md) — so this is a US transfer and needs a
  mechanism.
- **The contracting Anthropic entity**, per §1 above.

## Documentation

- **[CLAUDE.md](../../../CLAUDE.md)** — two corrections entries in the established
  Trap → why it silently breaks → do instead shape: (i) naming a built-but-dark vendor as a current
  recipient, which produces a privacy policy that is false in the alarming direction while every
  test stays green; (ii) hunting for an Anthropic DPA signature that does not exist, because the
  DPA is incorporated by reference.
- **[.claude/rules/document-intake.md](../../../.claude/rules/document-intake.md)** — repoint the
  ⛔ gate at `docs/anthropic-dpa.md` and `test/subprocessors.test.ts`, and restate what genuinely
  remains before the transport can be wired: flipping the Anthropic entry to `active` (a deliberate
  act, now enforced by CI) and, optionally, ZDR.

## Testing

`npm test` (the new gate plus the existing suite), `npm run typecheck`, `npm run lint`,
`npm run build`. No Cloudflare-runtime surface changes, so `npm run preview` is not required.

## Adjacent finding — live copy already claims the AI processing (decided: in scope)

The `planned, but not in use yet` framing in §3(a) is contradicted by copy that is **live today**:

- [app/page.tsx](../../../app/page.tsx) line 49: "Send us your bank statements and **our AI reads
  every transaction** to find the expenses you can claim."
- [app/about/page.tsx](../../../app/about/page.tsx) line 26: "Upload your statements and **the AI
  works through each line** — no scrolling through a year of payments yourself."

Both are present tense, and neither is true: nothing reads any transaction, because
`lib/statement-parse/` has no transport. Note the contrast in the *same sentences* — the Open
Banking claim beside them was already corrected to "is on the way" / "coming soon", and
[app/page.tsx](../../../app/page.tsx) line 96 reads "When our one-tap bank connection launches".
The AI claim was left in the present tense when the Open Banking claim was fixed.

This matters to this spec in two ways. A privacy policy saying Anthropic is *not yet* used, on a
site whose homepage says the AI reads every transaction, is internally contradictory — and a
reader deciding whether to upload their statements gets opposite answers from the two pages. It is
also the same defect class as the one in *Problem* point 3, pointing the other way: a built-but-dark
capability described as live.

**Decision (2026-08-03): correct the tense — but the inventory is wider than first stated, so the
correction is split.**

A fuller sweep found this is not two strings. [app/about/page.tsx](../../../app/about/page.tsx)
carries an entire section on the premise: its `metadata.description`, the heading "How the AI does
the heavy lifting", the line "The AI does the digging and the maths", and **all four** `AI_STEPS`
entries. Two of those — "Sorts the work costs from the rest" and "Only asks when it's unsure" —
describe a categorisation and clarification loop that is **not built at all**, not merely unwired;
[.claude/rules/document-intake.md](../../../.claude/rules/document-intake.md) records that there is
no categorise pass. Only "Drafts the paperwork" is largely real, via the paper-post PDF flow.

So the implementation fixes **only [app/page.tsx](../../../app/page.tsx) line 49** — the one claim on
the customer's own journey that directly contradicts the new `planned` disclosure, and one that sits
in the same sentence as an Open Banking claim already written in the future tense.

Rewriting the about page's AI narrative is a product-positioning decision in the owner's voice, not
a compliance fix, so it gets its own PR. Bundling it here would hide a significant product change
inside a compliance diff.

The alternative considered and rejected was leaving the copy and softening the privacy page's
`planned` section instead. Rejected because it resolves the contradiction in the wrong direction —
the privacy page would then describe processing that does not happen, which is the same defect as
*Problem* point 3, and the page a data subject actually relies on is the worse place to carry it.

## What this does not make lawful

Flipping the Anthropic entry to `active` remains a deliberate decision, and this change does not
authorise the transport by itself. The Art. 5(1)(c) control on the prompts stands unchanged:
CIS parsing extracts **no identity fields** — no UTR, NI number, name or address — because every
field named in a prompt is a field sent to a third-party model. The reconciliation-gate design in
[lib/statement-parse/](../../../lib/statement-parse/) is likewise untouched.
