# Real statement reconciliation

## Evidence

The production and staging admin test runners agree. A scanned bank statement has all 72 payments, but one payment printed in the Out column was transcribed as In because its description included “refund.” The existing balance gate held the file. Three real CIS documents yielded their printed gross and deducted totals but were held because none prints a deduction-rate percentage. The third document is a dated payment table with printed column totals and no formal period end or liable amount. The 111 generated documents passed in both environments.

## Bank change

The model prompt must direct payment orientation by printed column and running-balance placement, without disclosing the independent reconciliation equation. A staging draft with this wording reconciled the scanned bank statement with all 72 rows and the printed £34,369.63 in / £30,446.94 out totals. Retain the exact-pence balance gate. Keep a mismatch held for review; never flip a transaction merely because half the residual equals its amount.

## CIS change

Add optional printed net-paid total and dated payment rows to the response and persisted parsed shape. Distinguish an absent field (null) from illegible printed content (`unreadable`). Keep the current printed-rate path. For a statement without a printed rate, accept a single-period document only when printed gross, materials, liable, deducted, and net-paid amounts satisfy both subtraction identities and the deduction is consistent within 1p with an allowed CIS rate. For a dated payment table, require every row's printed gross, deduction, and net, each row's subtraction identity, printed column totals equal the sums of the rows, and all dated rows within one UK tax year. Check each row against a permitted CIS rate when materials are zero. When materials are present but not itemized per row, require a printed aggregate liable amount and validate the deduction rate against it. A printed period end or rate must agree when present. Missing or ambiguous evidence stays held.

This alternative checks the contractor's printed figures; it does not replace the authoritative deducted amount with a calculation. It avoids inventing a rate or period end. The parser continues to omit subcontractor identifiers from its response.

The customer CIS review must scope a reconciled dated table by every payment date when no period end is printed. All dates must be valid and agree on whether they belong to the case tax year. A table with mixed or unreadable dates remains held; a table wholly in another year is visible as out-of-year evidence. A missing period end on a single-period voucher still requires review.

## Verification and rollout

Write failing pure parser and gate tests first, including one-penny mismatches and mixed-year rows. Run focused and repository checks. Compare a staging draft prompt against the real files and the 111-document generated corpus. Publish new prompts only after the matching code and schema are deployed. Test the same files in production after release. Existing customer batches retain their pinned prompt versions; any exceptional retry needs an audited manifest check.
