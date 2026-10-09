# Calculator flow review design

## Outcome

A subcontractor who uploads a full year of bank, credit card, and CIS statements can see every file reach a terminal processing state, trace every listed payment to its statement, review merchant costs, and reach Form only when the return is ready. The Questions page gives one clear CIS status and does not ask for figures already confirmed from parsed CIS evidence. Manual figures remain available when CIS evidence cannot be checked.

## Processing and review

The CIS pipeline's chain depth is a per-invocation safety limit. The submission step cap is a separate spend limit. A scheduled continuation stops at the chain limit and the minute sweep starts a new chain using the next submission hop. Twelve CIS files must reach terminal states across two chains. A stopped or failed parse must be visible as such, never stay indefinitely in a waiting state due to a counter. The existing reconciliation checks and sign-off gates remain authoritative.

The Questions page uses one CIS waiting message. The file list refreshes through its status poll, and the CIS review card refreshes while files are pending. A manual status check reports the outcome of that check, including when no change occurred. It may resume stalled bank/card batches through the existing route; CIS continuation comes from its sweep. No action silently re-sends customer documents to the model.

## Questions and navigation

The Form station remains visible but has no link while questions remain outstanding, CIS figures await confirmation, or bank/card document processing has not finished. The destination keeps its server-side gate. The rail must not advertise a route that immediately bounces to Questions.

The Van Costs card retains its existing Van / Other choices and tax treatment. Its payments appear within merchant groups, with accessible names and statement references. Selecting a previously excluded payment must restore the merchant group's work-use share so the claim calculation counts it. Method-lock and mileage exclusions continue to prevent double claims.

The left summary column follows scrolling on desktop and remains in normal flow on small screens. Remove spinner arrows from number inputs used for amounts without changing keyboard input or validation.

## Provenance

Owner Drawings are bank debits excluded by the never-allowable rule, not fabricated expenses. Their missing statement links arise because line provenance currently holds only a file index for the newest contributing batch. A line's customer-visible source must carry both batch id and file index. The file URL route still verifies that the requested batch belongs to the authenticated lead, and still mints URLs only on demand. Older batches and a card batch uploaded after a bank batch must remain traceable.

## CIS figures

Parsed CIS gross pay, deduction, and printed materials are reviewable in the existing CIS confirmation card. Confirming it writes the `turnover_declared` and `cis_materials_declared` answers, so the two old runner questions are unnecessary while CIS review owns those figures. They remain a manual fallback when there are no CIS statements. If uploaded statements are unreadable, the same CIS card accepts corrected figures and confirmation. A materials figure printed on a CIS statement is not automatically a deductible cost; the existing personal-payment confirmation remains required. The customer's total turnover declaration still covers income that may be absent from uploaded statements.

## Verification

Use failing tests for the 12-file CIS sequence, return navigation, cross-batch statement links, Van Costs inclusion after decline, and CIS question suppression/fallback. Check page behavior at desktop and mobile widths, and run the repository's test, typecheck, lint, and build commands. The local development server should run on port 3031 for review. Localhost availability and live record inspection are independent of the code-level tests.
