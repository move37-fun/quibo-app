# Parsing destination implementation plan

**Goal:** Complete Stage 2 of the document-review redesign: make `/upload/[token]/review` a truthful, leaveable account of reading, reconciliation and categorisation, with failures that remain visible when the customer chooses to continue.

**Spec:** `docs/superpowers/specs/2026-09-16-document-review-redesign-design.md`, section 5 and staging stage 2.

**Branch:** `feature/parsing-destination`, from the `develop` commit that contains PR #576.

## Decisions grounded in the current pipeline

The parser returns one validated response per file. It emits no page-level events, and the categoriser stores one atomic insert for the whole batch. The screen must not fabricate either kind of progress. While a file is outstanding it says `Reading`; once reconciled it can truthfully show the transaction count and statement period from the branded statement. While categorisation is outstanding it says `Sorting`; once proposal rows exist it can show the real category counts.

The existing review route is already upload-free, discloses that AI read the documents, polls safely, and provides an explicit onward control. This stage extends that shipped foundation rather than replacing it.

A failed statement cannot contribute trusted transaction lines: failure means it did not earn the `Reconciled<T>` brand. “Carry on without it” therefore persists a file-level held decision and keeps that document visible as held. It must never turn its untrusted transcription into claimable lines. Any remaining reconciled statements must still pass their own family chain before categorisation can proceed.

The completion text is sent by the server-side pipeline, not by the polling browser. It uses the mobile already stored on the lead, a dedicated `last_parse_ready_sent_at` throttle, and the existing upload token. Closing the page cannot prevent it.

## Slice A: truthful three-band destination

- [x] Extend the customer parse projection with reconciled per-file evidence: transaction count, period start/end, and the applicable bank/card reconciliation kind. Keep balances, storage paths, raw reconciliation codes and operator detail outside the response.
- [x] Rebuild stored proposals against the current, reconciled merchant groups and project customer-safe sorting counts. Dedupe lines across batches with the same rule as the questions surface.
- [x] Add a review-only three-band presentation: Reading, Checking it adds up, Sorting.
- [x] State the bank and credit-card arithmetic in plain language beside the corresponding files.
- [x] End with one evidence-backed sentence and `Start reviewing`; keep it gated on completed categorisation.
- [x] Preserve compact legacy rendering on the bank, CIS and questions mounts.
- [x] Cover the pure projection, privacy boundary, responsive DOM and old-response compatibility.

## Slice B: hold a failed document explicitly

- [ ] Add an append-only, server-only file-decision table keyed by lead, batch and file index. A `hold` row records the token-holder’s decision; it does not rewrite parsed evidence.
- [ ] Add a token-authorised route that resolves the lead server-side, proves the batch belongs to it, accepts only a terminal failed file, and appends the hold.
- [ ] Apply held decisions before every customer/categorisation assessment that can influence proposals or a return. A held status contributes no lines and remains reportable.
- [ ] Add `Carry on without it` to failed rows, with pending, success and retryable-error states. Keep `Send the missing page` as the preferred action.
- [ ] Keep held files and their reason visible on review, questions and confirmation surfaces.
- [ ] Add erasure-map coverage and migration tests.

## Slice C: text when ready

- [ ] Add `last_parse_ready_sent_at` as its own lead throttle column and store methods. Do not share the return-link, sign-in-link or authorise-code throttles.
- [ ] Add an idempotent server helper that sends the existing token journey URL to the lead’s stored mobile only after every usable batch is categorised or explicitly held.
- [ ] Trigger the helper after a successful categorisation persist. Sending is best-effort and must not change pipeline success.
- [ ] Render the leaveable promise only when a usable mobile exists; otherwise retain the existing truthful “close and come back” copy without promising a text.
- [ ] Test no-mobile, throttled, send-failure, multi-batch-not-ready and successful-send cases without logging the token or mobile.

## Verification and delivery

- [ ] Run focused tests after each task, then the full unit suite, typecheck, lint, identifier and prose checks, Next build and Playwright smoke suite.
- [ ] Run the OpenNext Cloudflare preview and exercise the review route without exposing a real token in logs or screenshots.
- [ ] Review the diff across correctness, security/privacy, accessibility, mobile layout and rollback behavior.
- [ ] Push the branch and open a PR with the feature default behavior and migration order stated explicitly.
