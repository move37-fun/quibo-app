# Online filing guide implementation plan

> Execute inline using superpowers:executing-plans. Gabriel explicitly requested autonomous implementation; review pauses are superseded by that instruction.

**Goal:** Replace customer PDF delivery with a saved filing table and illustrated HMRC walkthrough.
**Architecture:** Keep the shared return controller and paid authorisation pipeline. Serve read-only box handovers for original purchases, revisions and receipts; render a single responsive table and walkthrough.
**Tech stack:** Existing React 19 / Next 16 / Base UI / Vitest / Edge.
**Spec:** docs/superpowers/specs/2026-10-20-online-filing-guide-design.md

## Constraints and review focus
- No new tax arithmetic; frozen paid figures only.
- Both token and session ownership remain checked; receipt capabilities remain read-only.
- Draft/cross-case revisions never produce filing guides.
- Historical screenshot year and source stay visible; no fabricated current screens.
- Unpaid, pending and failed charges stay locked; retry never charges again just to show a table.

## Tasks
- [x] Table: first write failing component and payment-transition tests, implement paid box loading and copyable input rows with comparison-only profits. Tests cover optional nil allowances and failed loading.
- [x] API: test and implement published-revision box responses, paid receipt box access and private no-store headers. Keep existing PDF formats retained.
- [x] Walkthrough: inspect official HMRC training frames, save focused screenshots and source manifest, implement an accessible sequential guide with each applicable saved figure next to its question and year caveats.
- [x] Copy and receipt delivery: replace customer PDF/download promises across active checkout, terms, confirmation and return pages; change durable receipt destination to the HTML guide without exposing its credential to external sites.
- [x] Verify: targeted tests, full suite, typecheck, lint, build, Cloudflare preview and real desktop/mobile Edge interactions. Run final independent review and resolve substantive findings, then commit and open a PR to develop.

## Execution ledger
- Work isolated at /Users/gabriel.guerin/.codex/worktrees/04d9/quibo-app, branch feature/hmrc-online-filing-guide. Original dirty checkout left untouched.
- Official HMRC self-employment webinar zLfUkXKKjOE (2025-05-23) downloaded and inspected. It demonstrates 2024/25, which must be disclosed. Source captions explain calculated profits and single-total expenses.

- Table and loader tests pass; 251 targeted tests passed after integrating the paid table and illustrated guide.
- Baseline was green: 581 test files, 6,529 tests passed, 12 files / 44 tests skipped.
- Found current HMRC teaching videos published July 2026 for 2025/26; replaced all initial older references. Saved 17 genuine frames with timestamps and SHA-256 provenance.
- Edge functional check passed: synthetic declaration/payment transition, bare-digit clipboard, no PDF requests, pending lock and recovery, no page errors, no horizontal mobile overflow.
- Ruling: retain internal PDF preflight/artifact infrastructure and historical PDF APIs; replace customer delivery and copy only. This preserves payment evidence and avoids an unrelated billing-contract migration.
- Receipt template boundary: old approved external wording promises PDF. New table-specific configuration refuses the legacy template; submission script prepares payment_confirmation_table_v2. Meta account credentials are unavailable here, so approval/configuration remains an explicit release prerequisite. No messages sent.

- Final verification: 585 test files / 6,545 tests passed; 12 files / 44 tests skipped. Typecheck, lint (existing warnings only), production build, no-em-dash and identifier checks passed.
- Cloudflare local preview built and served home/terms/table wording and screenshot assets (200), refused malformed receipt (404), and redirected retained receipt links to the HTML guide (303). Preview stopped after smoke checks.
- Independent review found flag-off paid-token boxes access and Questions postal copy; both fixed and reviewer rechecked with no further important findings. New regression failed before the gate fix and passed afterward; unpaid access remains refused.
- Final dedicated Edge evidence: desktop/mobile table and illustrated steps captured under the original checkout’s ignored `.superpowers/browser-testing/online-filing/` directory. Bare-digit clipboard, payment recovery, pending lock and absence of PDF requests all verified using synthetic data.
- No production deployment, merge, customer message or live payment performed. Original dirty checkout preserved. Branch will be committed and opened as a PR to develop for review.

- Integration: develop merged #734 while this PR was being prepared. Merged it without rewriting history, preserved its post-payment additional-pages gate, and applied that gate to receipt delivery as well. Receipt support remains text-only because its capability grants no case upload ownership. Updated revision E2E to verify tables instead of downloads; both Edge tests passed. Re-ran desktop/mobile capture including Yes support and No table access.
- Final merged verification: 587 files / 6,560 tests passed; 12 files / 44 tests skipped. Two Edge revision E2E passed. Typecheck, lint, production build, Cloudflare preview smoke, copy/identifier checks and final independent re-review passed. Dedicated Edge capture reconfirmed explicit Yes support, No table, clipboard, pending lock/recovery, zero PDF requests/errors/overflow.
