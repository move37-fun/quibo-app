# Online-guide-only payment design

## Intent

The paid deliverable is the online filing guide. A customer who pays should reach it without waiting for a generated SA100/SA103S PDF. Generated return PDFs are no longer offered through customer, receipt, revision, sample-preview, or development routes. Uploaded source documents are outside this change.

## Decision

Keep the payment and authorization records as the purchase proof. The existing immutable authorization snapshot, saved calculation breakdown, declaration, ownership proof, fee, idempotent charge reservation, and payment-to-authorization binding remain the basis for the guide. Neither initial authorization nor a retry generates, stores, checks, or recovers a PDF artifact.

`POST /api/prepared-return?format=boxes` remains the online guide API. It reads only the paid, frozen authorization or a published paid revision and keeps the existing tax-year, region, figure, ownership, and payment gates. Receipt capabilities continue to open the guide. `format=pdf` and `format=preflight` cease to serve generated returns; unknown/retired formats have explicit refusals. Anonymous `format=boxes` is refused; the legacy anonymous HTML aid remains available because it serves no generated PDF. The sample PDF preview is retired. Existing PDF objects and database references remain untouched for historical audit and safe rollback; they grant no download after this release.

The old PDF code may stay in the repository if other tests or internal tools still compile against it, but no reachable route may expose generated return PDF bytes. Removing dead renderer/storage modules and database columns is a later contract step, after deployed code no longer depends on them. Bank and CIS statement uploads and staff access to those source documents remain available.

## Error handling and performance

The authorization request refuses unsupported figures before charging, using the same validation as the guide, then saves the immutable record and charges the selected mandate. A failed guide validation never charges. A payment retry reads its frozen authorization and validates that the guide can be built, then charges the existing reservation or confirmed replacement card. No path recreates a PDF. A paid guide failure remains retryable without a second charge.

The staging baseline was 12.64 seconds for PDF preflight, 1.86 seconds for card setup, and 0.67 seconds for declaration saving on an eligible synthetic case. Acceptance requires a live staging authorization without a PDF/preflight request or renderer call and a recorded button-to-result timing. The goal is under five seconds for the authorization request in the synthetic test case, subject to external Stripe latency; if it exceeds that, report the measured request boundary and investigate before declaring it fast.

## Verification

Tests cover both ownership proofs, failed and pending charges, replacement-card retry, existing paid purchases, receipt links, published revisions, unsupported figures, and refusal of every generated-PDF route. A browser check covers declaration, card setup, paid guide and scope answer at desktop and mobile widths. Stripe sandbox payment must use test credentials; if the browser tool cannot enter them, exercise the server charge contract with the sandbox probe and report the browser limit separately.

## Compatibility and release

Retired generated-return requests return an explicit unavailable response without serving bytes. The revision artifact column is nullable, but its published-row constraint and publication function require an artifact. Apply the additive migration before deploying the worker: it permits guide-only revisions while preserving legacy artifact validation for staggered rollout. Existing paid records retain their snapshots and payment bindings. The unrelated dirty checkout must be preserved; changes to files already modified for the guide must keep those edits intact.
