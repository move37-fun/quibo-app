# Upload consolidation implementation plan

**Goal:** Complete Stage 4 of the document-review redesign by putting CIS, bank and card paperwork on one upload page and showing fiscal-year statement coverage.

**Spec:** `docs/superpowers/specs/2026-09-16-document-review-redesign-design.md`, section 4 and staging stage 4.

**Branch:** `feature/upload-consolidation`, stacked on PR #578.

## Slice A: coverage

- [x] Derive the twelve fiscal-month coverage cells from successfully read bank and card statement date ranges.
- [x] Show the coverage bar only after at least one usable date range exists, with plain covered and missing-month copy.
- [x] Cover overlapping, partial and invalid ranges without trusting filenames or customer-entered account dates.

## Slice B: one paperwork page

- [x] Render the stepped journey's CIS, bank and card inputs on `/upload/[token]/cis` under one “Send us your paperwork” heading.
- [x] Keep the CIS arrival and skip markers distinct while both document stations point to the consolidated route.
- [x] Turn `/upload/[token]/bank` into a compatibility redirect after validating the token.
- [x] Use an explicit “That's everything I've got” action to enter AI review.
- [x] Render the two underlying document stations as one rail entry with separate CIS and statement markers.

## Verification and delivery

- [x] Run the full quality gate and browser smoke suite.
- [ ] Push a stacked PR against `feature/review-beats`.
