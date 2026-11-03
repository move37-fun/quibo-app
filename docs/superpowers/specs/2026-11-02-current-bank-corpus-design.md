# Current-year synthetic bank corpus

## Intent and authorisation
On 2 November 2026 Gabriel selected hybrid reconstruction and explicitly authorised implementation while away, PR work, staging validation, and production deployment subject to release/environment gates. This supersedes another interactive design/plan approval round.

## Approaches
Selected: preserve usable source page geometry, column positions, styling and format cues. Replace identities, references, merchants, dates and figures. Reconstruct damaged, ambiguous or absent tables using source conventions. Alternative: rebuilding every page as a new template loses subtle source fidelity. Merely overlaying dates cannot fix incomplete rows or stale underlying text.

## Requirements
Create exactly 22 new GBP PDFs, one per source layout, within 6 April 2026 to 5 April 2027. Every page visibly says SYNTHETIC TEST DOCUMENT / NOT A REAL BANK STATEMENT. Internal testing only. Remove original account-holder details from visible and extracted content, including image layers. Never alter Downloads originals. Preserve existing corpus originals separately as historical regression evidence.

Maintain source page counts and ordering conventions where practical; document deviations (summary-only sources need transaction tables; mixed-account sources become one fictional GBP account). Integer-pence source ledgers independently verify opening + credits - debits = closing, running balances, summaries and in-period dates. Include business purchases and personal/non-allowable spending. Expectations derive from ledgers, never model output.

Use existing corpus engine with per-scenario 2026/27 override. Assert parsed dates/amounts/balances and actual nonempty categorisation by merchant. Keep rejection coverage separate. Bank names identify layouts, not universal support. No reconciliation relaxation or bank-specific runtime exceptions. Only general defects demonstrated by fixtures justify runtime changes. No tax-rate or claim-calculation changes.

## Validation and release
Inspect extraction and every rendered page. Check hashes, watermarks, identity removal and arithmetic. Run fixture/parser/categoriser tests, full tests, lint, typecheck, build and relevant Worker checks. Independent final review before integration. Do not update the release branch. Open a successor PR from this isolated branch, referencing #826 and replacing its release scope; close #826 only when the successor is reviewable. This avoids two competing active release PRs and honours branch protection requested by the user. Stage through GitHub Actions and review actual parse/reconcile/category evidence for all 22. All 22 new positive fixtures must succeed in parsing, reconciliation and nonempty categorisation. Do not relabel them as rejection cases following a failure. Historical negative fixtures retain their separate rejection expectations. Production additionally requires the GitHub production environment gate. Publish approved prompt through production AI Testing UI only, then reparse/recategorise Alex Mould via governed admin actions. Never WhatsApp/SMS Alex. Never write through production read-only database connector. Authentication/approval blockers stop dependent actions only.

## Builder discretion
Choose PDF tooling and replacement coordinates after inspecting source objects. Commit reproducible assets/generator and source facts. Keep dense, reverse, multiline and end-of-day variations rather than replacing all layouts with one toy table. New PDFs must stand alone with complete reconciliation anchors.

## Builder review resolutions
Use a test-only tax-year validator admitting 2026/27 for corpus and AI Testing cases. Production capture year options and rate gates remain unchanged. Test pipeline only parses and categorises; it does not compute a 2026/27 tax liability.

## Implementation review
The independent reviewer requested explicit running-balance assertions and retention of continuation-row challenges. The final oracle checks every printed running balance (and explicit null for unprinted end-of-day balances); a mutation test removes anchors and proposals and requires failure. Barclays and Revolut carry separate fictional reference lines, NatWest/Ulster/Monzo use multiline narratives, Starling retains TYPE and END OF DAY ACCOUNT BALANCE, and Wise uses narrative/date entries. Source logo crops were reviewed separately for account data.

The corpus comparator follows JSON Pointer array indices, so `/transactions/length` is not an executable cardinality assertion. A general `transactionCount` projection exposes the count explicitly and is covered by a regression test. No parser reconciliation rule was relaxed.

## Live evidence corrections
The first v16 staging run reconciled First Direct but included its separate Type column in merchant narratives. The reviewed general prompt fix excludes separate transaction metadata while retaining narrative words and continuation references. No bank-specific normalizer or reconciliation change is needed.

HSBC was safely rejected because the central pale overprint crossed a payment digit. Reviewed fixture version 2.4.1 retains the full-width red top and bottom synthetic-document banners on all 60 pages and removes the central overprint. All other extracted text, font sizes and coordinates were compared with the previous PDF bytes and remain identical. Ledgers, dates, balances and category expectations are unchanged; PDF hashes and their oracle keys necessarily change.

## Release reconciliation review
An adversarial review reproduced two unsafe inferences inherited from the prior release branch: changing a non-null opening balance could conceal an omitted first-day debit, and deriving a missing opening from retained rows could accept a truncated prefix. The release restores the independent printed opening-and-closing requirement and never changes those values. Printed running balances provide additional checks only. A wholly same-date ledger may use either printed orientation only when all anchors and fixed endpoints agree. Four regression cases failed before this correction and pass afterwards; the current fixtures already contain both endpoints. Historical negative expectations must follow reviewed source evidence, never manufactured balances.

Production deployment remains blocked until the governed prompt publication can be completed with an authenticated production admin session: v3 lacks the currency/running-balance instructions used by the new schema. Existing batches also retain their original prompt pins. The staging-only publication is not evidence of production publication or customer recovery.
