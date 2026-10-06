# Admin Lead Answers: grouped current view and submission history

**Date:** 2026-10-06  
**Status:** Design approved in conversation; awaiting written-spec approval before planning.

## Problem

The Answers tab on an admin lead profile currently presents question submissions as raw key/value entries. This is difficult to scan, especially for expense answers where transaction decisions need the same category and merchant context that users see during review. Admins also need both the latest effective state and the full timestamped history of changes.

## Goals

- Make the lead’s current answers easy to scan in the admin profile.
- Group expense information using the same categories, labels, order, and review derivation as the customer-facing flow.
- Keep the answer history available, newest first, without losing timestamps or original submitted entries.
- Keep this view read-only and restricted to the existing authenticated admin route.
- Shape data so the same structured questions projection can later support a user dashboard.

## Approved structure

The Answers tab will be organized into these areas:

1. **Capture answers** — initial lead-capture answers remain in their own section.
2. **Latest expense review** — the effective expense state, grouped by customer-facing category, then merchant, then individual transaction. Category names and ordering come from the shared expense review code.
3. **Tax and vehicle answers** — shown in separate sections so they are not mixed into the expense ledger.
4. **Submission history** — all submissions shown newest first. Each item can be expanded to inspect its timestamp, source, and original entries.

The latest expense view should expose each transaction’s date, description, amount, effective category/decision, and work-use share when available. Merchant sections should show useful totals and a clear current decision summary. Individual transaction details remain expandable to keep the default view readable.

## Data and derivation

- Build the projection on the server using the existing admin authorization boundary. Do not expose database clients or unrestricted reads to the browser.
- Reconstruct transaction proposals from statement data using the existing `loadCaseProposals` path, and combine them with the latest JSON answer and transaction-decision records.
- Reuse the customer-facing review derivation and category definitions (including `deriveReviewSurface` and `reviewGroups` where applicable). Do not create a second category ordering or decision interpretation for admins.
- The latest view represents the latest effective state. The history view preserves every append-only submission, with its timestamp and source, and presents the original entries without rewriting them into the current state.
- Tax and vehicle scope answers remain visible in their own sections even when they do not belong in the expense grouping.
- Keep all controls read-only. This change does not add admin answer editing or mutation APIs.

## Loading and failure states

The UI must distinguish these states rather than silently treating them as an empty list:

- No statement data exists: explain that transaction review is not available because no statement has been submitted.
- Statements are still processing: say that transaction answers will appear when processing completes.
- Statement/proposal data is unavailable due to a read or processing error: show an unavailable state and retain any separately readable answer history.
- Data is ready but contains no transactions: show an explicit empty result.

An error reading submissions or transaction decisions must not be presented as “no answers.” A failure in one source should not hide sections whose data was read successfully.

## Scope and constraints

- No database schema changes or migrations are part of this view change.
- Preserve the existing immutable submission history and timestamps.
- Preserve the duplicate-key fix in `components/admin/LeadAnswers.tsx` already present in the worktree.
- Use the existing category/merchant semantics, including excluded or incomplete items, as derived by the shared review flow; do not infer new tax treatment in the admin UI.
- The page remains responsive and readable on narrower viewports, with transaction details disclosed on demand.

## Acceptance criteria

- An admin can identify the lead’s latest expense state by category and merchant without scanning raw JSON keys.
- Expanding a merchant reveals its individual transactions and their effective decisions, including work-use share when available.
- Capture, tax, and vehicle answers remain discoverable in clearly separated sections.
- The complete timestamped submission history remains available newest first, with original entry data.
- Missing, processing, ready-empty, and unavailable transaction states have distinct explanations.
- No answer data is editable from this view, and data access remains behind the server-side admin gate.
- No duplicated category taxonomy or separate admin-only derivation is introduced.

## Review and verification

After written-spec approval, implementation planning will identify the exact server projection, component changes, and manual local review steps. The requested outcome is a live local preview for the user to inspect in the admin lead profile.
