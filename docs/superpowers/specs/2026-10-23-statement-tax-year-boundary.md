# Statement tax-year boundary

## Intent

The 13-month synthetic case parses correctly but its 2025/26 CIS draft includes the extra 2026/27 voucher. Bank and card expense candidates can likewise include transactions outside the case year. A checked document must remain visible as evidence without letting an out-of-year amount enter questions or the return.

## Approaches

1. **Reject the 13th document:** simple, but loses valid transactions from a statement crossing 5 April and prevents evidence of a continuous account chain. Rejected.
2. **Filter only at return generation:** protects the final sum but leaves wrong amounts in AI categorisation, questions, and customer confirmations. Rejected.
3. **Filter after full-document reconciliation, before categorisation and review:** preserves evidence and chain checks; includes only transactions dated inside the case year and CIS tax months ending inside it. Chosen.

## Design

- Derive inclusive 6 April–5 April bounds from the lead's tax year. Validate dates instead of relying on lexical comparison alone. The case's year is server-owned; missing or invalid years fail closed.
- Bank/card parsing and reconciliation remain over every transaction in each document. Expense candidates are filtered by each bank debit or card purchase date before merchant grouping and model categorisation. Apply the same filter when rebuilding case proposals, including existing completed categorisation rows. The merchant classification can be reused, but the group's amount and source lines must be rebuilt from in-year transactions only. Payments/credits remain excluded.
- CIS review sums only reconciled statements whose tax-month `periodEnd` is in the case year. An unknown end date makes the draft unavailable for review; out-of-year evidence remains visible and is counted separately. Include a scope version in `evidenceVersion` so a prior confirmation cannot silently survive a change in included figures.
- Show the number of excluded out-of-year CIS statements on the customer review. Existing parsed model requests are not resent for validation.

## Verification

Unit and integration tests cover 5/6 April boundaries, mixed statements, a repeated merchant across years, the 13th CIS month, unknown periods, and saved confirmation invalidation. Verify the existing synthetic staging case after deployment using read-only draft and Questions projections, then check Edge desktop/mobile screenshots. No migration is required.
