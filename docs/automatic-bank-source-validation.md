# Automatic bank statement source validation

Bank statements without printed opening/closing balances can be used automatically
when their saved rows pass exact running-balance arithmetic and independent PDF
source checks. This is a separate evidence mode from full statement reconciliation.
It introduces no staff approval step and makes no extra AI request.

## Processing and evidence

`BANK_RUNNING_BALANCE_VALIDATION_ENABLED` defaults closed. With it enabled, the
shared Queue/HTTP pipeline schedules `verify_bank_source` after saved parsing and
before categorization. A private database claim is recorded before extraction.
Duplicate delivery is idempotent; a terminated or transient attempt can be retried
locally once, then records a safe technical rejection. Local work does not consume
AI admission or increment AI hop counts. Existing exhausted pipeline ceilings stay.

The verifier hashes the actual stored bytes, independently enumerates source rows
using text coordinates/column headers, compares ordered dates, narratives, amounts,
directions and running balances, and checks account suffix, GBP, periods, page
numbering and printed endpoint provenance. It neither invents a printed opening
balance nor relaxes the penny-exact full reconciler. Supported direct-text tables
can be ascending or descending, with separate IN/OUT or signed amount columns.
A separate Type column is excluded, while Type words in narratives are retained.

Initial support conservatively rejects images/Form objects, unsupported paint or
clipping/opacity, optional layers, annotations, cropped pages, Type 3 fonts, unknown
monetary regions and unclassified pages. This validates the supplied document's
extractable evidence, not authenticity or whether every source document was supplied.
No collection of synthetic examples proves every bank statement format works.

Immutable verification records bind the PDF hash, canonical document/attempt,
manifest, recovery generation, test-run scope and verifier version. Current readers
rederive the snapshot and exact row digest. New parses (including parsed-null),
replacement/removal, holds or recovery invalidate stale evidence. Timestamp-tied
latest attempts are ambiguous and fail closed. Categorization proposals and new
return authorizations carry matching verification IDs and use atomic writer guards.
Source-bound proposals cannot be copied into another manifest. Existing frozen
returns keep their saved figures; ordinary CIS and customer-answer gates remain.

The Documents UI says “Checking statement against source” and “Running balances
verified.” Unknown or unsupported evidence remains safely rejected. A customer
refresh action only refreshes/resumes the normal pipeline; it is not source approval.

## Rollout and rollback

Deploy both `20261103120000_bank_source_validation.sql` and
`20261103121000_bank_source_proposal_binding.sql`, plus the audited resume action in
`20261103122000_bank_source_resume.sql`, through the normal GitHub deploy
workflow with the flag closed. Then enable staging in a reviewed configuration PR.
Run all 22 current provider fixtures and eight source fixtures through the live
corpus, inspect actual per-document outcomes, and exercise a synthetic automatic
case outside AI Testing. Expected new results: four categorized and four safe
rejections. Production remains closed until those release gates and the production
GitHub environment gate pass. Enable production in its release configuration.

Historical retired batches can use **Resume automatic checks** in the admin document
details. The server checks the current saved evidence and atomically audits/enrolls
the batch. It refuses source verdicts already recorded, held/frozen/stale evidence,
unread siblings and requested parse retries. It preserves source execution and AI
budgets. New uploads need no administrative action.

No new parser prompt is required by this change. Prompt publication, if needed,
uses the governed AI Testing UI. Existing cases resume local validation against
their saved parse, without repinning prompts or retransmitting PDFs. If an existing
case has unsupported source geometry, report that exact limitation; do not add a
staff approval shortcut or bypass CIS readiness.

Rollback disables the feature flag. Source-only statements/proposals then cease
to be usable while ordinary fully reconciled evidence retains its existing path.
Do not delete immutable attempts or verification records.

Validation: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`,
`npm run preview`, `npm run corpus:validate`, `npm run corpus:local`, and
`node scripts/ai-corpus/verify-bank-source-races.mjs` (task-owned loopback PostgreSQL).

## PDF graphics repair, validator 2026-11-03.2

The local verifier now interprets invoked opaque graphics state, ordinary vector
paint, clipping and Type3 glyph programs instead of rejecting a resource merely
because it exists. Every source code must map to an extracted character; actual
glyph ink must remain visible and within the page. Unknown image definitions,
Form text, opacity, covered evidence and unproved clipping still refuse safely.
The inspected immutable regulatory gradient resource is bound to its complete
rendering definition and accepted only on a fully classified information page.

Bare printed periods, GBP-prefixed signed columns, centered wrapped narratives,
summary totals, repeated regulatory footers and explicitly empty ancillary pot
pages are independently checked. The full original bytes and ordered row values
remain the evidence; no inferred opening/closing balance or tolerance was added.

The additive version migration updates all consuming SQL and the governed Resume
automatic checks action together. Old results remain immutable and cannot back
current proposals. Historical eligible saved parses receive a new local attempt;
parse/API budgets and requests are not reset. Deploy the matching code and schema,
then use the existing admin action. Customer readiness still separately requires
eligible tax-year data and the other required document families.

Permanent release coverage is 34 PDFs: 22 fully reconciled positives, six running-
balance source-verified positives, six safe-rejection cases. Passing them proves
only the represented layouts. The two authorized actual PDFs also verified all
191 and70 source rows privately in the local Cloudflare runtime; production
recovery must be checked separately after deployment.
