# Saved calculation breakdown in the return pack

## Purpose and approved scope

Customers pay for financial figures they must check, sign and submit themselves. The return pack must explain how those figures were reached. Gabriel approved including income and CIS sources, expense categories and work-use adjustments, excluded amounts, the mapping to form boxes, and the tax and refund calculation. The appendix must use the explanation shown on the Form page and remain tied to the purchased figures.

Success means a customer can trace the totals on the official forms through a readable appendix headed **For your records**, and downloading again cannot silently substitute a calculation based on later document changes.

This extends the existing calculation appendix and purchase snapshot. It introduces no tax rules, prices, questionnaires, identity collection or payment behaviour. The official SA100 and SA103S pages and their sign-off gates remain unchanged.

## Current implementation

`formCalculationExplanation` builds detailed rows for the Form page from recompute results, scoped answers and applied claims. Rows include sources, formulas, expense categories, individual adjustments, exclusions, destinations and tax-band working.

`calculationReportLines` currently prints box totals, short arithmetic, indicative tax/refund and an answer summary. `AuthorizedFigures` carries these totals and answers, but does not carry the full displayed explanation. Recovering a paid PDF therefore cannot safely reconstruct source-level working from current documents.

Preflight already stages a private PDF before charging. Authorization compares its figure digest with the independently assembled purchase snapshot. Downloads use the bound artifact or rebuild from the immutable authorization. Both session and token journeys follow these protections.

## Approach

Freeze the existing structured explanation at the same moment as its figures, before charging. Add a nullable, versioned `calculation_breakdown` JSONB column to the append-only authorization table. Store an envelope shaped as `{ version: 1, rows: FormCalculationRow[] }`, preserving calculation order. The snapshot contains the explanation required for display and printing, rather than full documents or raw recompute inputs.

Alternatives considered:

- Rebuilding from current documents uses less storage but can disagree with a purchased return. Rejected.
- Saving only PDF text would freeze the explanation but require separate representations for the Form page and the PDF. Structured rows let both reuse the same saved account of the calculation.

The JSON field is optional only for historical authorizations. New case purchases must contain a complete, valid breakdown. Its data comes exclusively from verified server inputs, never a request body.

## Snapshot and purchase consistency

Generate the rows with `formCalculationExplanation` using the same result, region, tax year, scoped answers and applied claims that produce the Form page and purchase figures. Use one helper to assemble this field for preflight and authorization, preventing separate assembly rules from drifting.

Extend `AuthorizedFigures`, `SaveAuthorizationInput`, memory persistence, Supabase inserts and projections to carry the envelope. Validate the version and row structure on persisted reads; a malformed present value must refuse recovery rather than masquerade as a historical absent value. Preserve pence amounts and existing rounding explanations. Do not recalculate saved tax using newer rates on read.

Include the breakdown in `preparedArtifactDigest` when it is present. Its canonical serialization must be deterministic. Absence must retain the exact existing digest input, so old artifact bindings remain valid. A detail-only change must change the digest even when box totals are unchanged. Preflight and authorization must reject mismatched breakdowns before charging through their existing digest comparison.

After purchase, the Form page uses the saved explanation where available, just as paid downloads do. Unpaid pages continue to show the current verified explanation. No ownership or payment entitlement check is relaxed.

## Appendix content and presentation

Keep the official forms first. Add separately headed appendix pages titled **For your records: calculation breakdown**, with a note that this section explains the figures and should be kept with the customer's records. Retain the existing statement that HMRC determines the final repayment.

Render the existing rows in their calculation order. Each section shows its heading, sources or inputs, working, result, destination and explanation. The expense section shows category totals, exact pre-rounding total and source-level working, including work-use adjustments and zero claims with exclusion reasons. Do not add component and source totals together; source detail explains the category totals.

Income and CIS sources must describe the evidence actually used. A declared figure must be labelled as declared rather than implying a document independently established it. Confirmed answers remain included.

Use readable typography, clear headings, enough spacing and page numbering. Wrap long lines, paginate arbitrarily long source lists, and repeat the appendix identity on continuation pages. No content may overlap the footer or disappear at a page boundary. Preserve monetary precision and render formulas with glyphs supported by the existing PDF fonts.

Update the dev preview pack to exercise the same renderer. The marketing benefit can remain “A clear breakdown of your calculations” once new purchases receive the detailed appendix.

## Historical purchases and errors

Historical authorizations with no breakdown continue to use their existing artifacts and digest. When an old artifact must be rebuilt, print the saved totals and confirmed answers with an explicit note that an item-level breakdown was not saved for this purchase. Never create historical detail from live documents or retrofit append-only authorization records.

Missing historical detail is distinct from corrupted new detail. Invalid saved data, preflight failure or a snapshot mismatch must stop the relevant operation with the existing recoverable error pattern. No successful charge is required to be repeated to repair a PDF, and no logging may expose the saved financial detail.

## Schema and rollout

Use an additive migration with nullable JSONB, consistent with the existing service-role-only access and append-only protections. Apply the migration before deploying code that selects or writes the column. Leave old rows null; no backfill is permitted. Include deployment order in the PR and filing documentation.

Work remains in an isolated branch, preserving the shared checkout's unfinished changes. Deliver through a PR targeting `develop`; do not merge or deploy without separate authorization.

## Verification and acceptance

- Tests demonstrate that preflight and authorization produce identical breakdowns and digests from identical inputs, and that an explanation-only change causes a mismatch before charging.
- Memory and Supabase tests verify saving, reading, version validation, malformed-present refusal and historical-null compatibility.
- A realistic fixture covers income, CIS, mixed-use expenses, category totals, excluded amounts, capital allowances, rounding, tax bands and refund arithmetic. Its appendix reconciles with the same official form boxes.
- PDF extraction verifies every section and confirmed answer survives wrapping and multiple pages. Render and visually inspect a representative multi-page PDF, including long sources and page boundaries.
- Recovery tests alter live documents after purchase and establish that saved detail and figures remain unchanged. Historical downloads keep their existing artifact binding and fallback limitations.
- Verify both session and token purchase/download paths, existing consent and payment gates, and the saved Form-page explanation.
- Run the full test suite, lint, typecheck, production build and Cloudflare runtime preview checks required by the repository before the implementation PR is ready.

## Review boundary

This document specifies the approved feature design. Implementation starts only after Gabriel reviews this written specification, then reviews the implementation plan and selects its execution method, as required by the invoked brainstorming skill.
