# Review beats implementation plan

**Goal:** Complete Stage 3 of the document-review redesign by separating fast statement decisions from the slower case interview on the token journey.

**Spec:** `docs/superpowers/specs/2026-09-16-document-review-redesign-design.md`, sections 6.1, 6.3 and staging stage 3.

**Branch:** `feature/review-beats`, stacked on PR #577.

## Slice A: statement sweep

- [x] Add a review-only sweep presentation to `ExpenseFormPage`: one actionable merchant card at a time, ordered by statement value.
- [x] Keep high-confidence merchant groups on the existing batched confirmation screen before individual sweep cards.
- [x] Show position, a compact progress meter, the two unsummed totals, and the remaining decision count.
- [x] Preserve the existing full-card presentation for signed-in and legacy mounts.
- [x] Keep the current per-line ledger door on every sweep card.

## Slice B: interview beat

- [x] Render the token journey's sweep and interview sequentially instead of mounting both rhythms together.
- [x] Give the interview an explicit heading, question position, and vehicle context while preserving every existing question kind.
- [x] Keep the optional additional-expenses card reachable after the required interview.

## Verification and delivery

- [x] Cover ordering, progress, separation, empty states and vehicle context.
- [x] Run the full quality gate and browser smoke suite.
- [ ] Push a stacked PR against `feature/parsing-destination` so Stage 3 can be reviewed before #577 merges.
