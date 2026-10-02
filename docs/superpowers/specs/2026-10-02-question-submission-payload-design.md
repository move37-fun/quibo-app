# One append-only store for customer answers

**Date:** 2026-10-02

**Status:** approved direction, clean-slate implementation
**Scope:** capture, tax and expense questions, transaction decisions, and vehicle responses

## Decision

`question_submissions` is the sole authority for customer answers and claim decisions. Each accepted submission creates an immutable, timestamped row containing a versioned JSON payload. Corrections append rows; they never rewrite history. The payload includes transaction line decisions and vehicle roster/method responses as well as ordinary form answers. Both administrators and a future customer dashboard use a server-side projection of this history, subject to their respective ownership checks.

Keep a slim `vehicles` table solely for server-issued vehicle IDs and verified lead/profile ownership. Vehicle labels, kinds, roster membership, mileage, and method choices live in JSON. Keep lead identity/contact, consent evidence, case tax year/region, UTR and other identity records, parsed documents, AI proposals, and immutable authorization snapshots in their dedicated stores; none is an answer to a question. If a customer *states* a tax year or region, record that response in JSON as well as setting the operational case context. A server-assumed value is never presented as a customer answer.

The user confirmed there are no real or paid users whose historical answer data needs retaining. Implement the final schema directly. **No backfill, dual write, compatibility window, or staged cutover is required.** This decision applies to existing answer/decision data, not to the guarantees for new submissions. Do not apply destructive DDL to the live production project as part of local implementation.

## Submission contract

Each row has an ID, monotonic sequence, lead ID, nullable verified profile ID (null means token holder, never later relabeled), tax year where relevant, source, server-recorded timestamp, and `payload jsonb`. Payload version 1 contains an `entries` array. Each entry has a stable semantic question ID, response type and value, an optional prompt/version/options snapshot, optional scope digest/line count/rule version, and an action (`set` or `clear`). Money values carry explicit currency, units and basis; monthly pay means one month **net of CIS**. An absent answer is not reconstructed from a default, product code, analytics event or assumed tax year.

Entries also support transaction decisions by batch and line key, recording category, work-use percentage, exclusion reason, gesture (`bulk` or `line`), and rule version. A bulk group answer and all of its line effects form one submission. Direct line corrections append later submissions, with the latest line decision winning. Vehicle entries carry the server-issued ID and the customer's label and kind. The first valid method choice for a vehicle wins as its cross-year lock; later yearly answers can update mileage but cannot change method. The registry's owner check precedes every vehicle answer write.

The original upload link remains scoped to vehicles created on its lead after verified adoption moves registry ownership to the profile. A method answer through either route checks the same first choice across the person's linked cases.

The database enforces valid top-level payload shape, append-only rows, and service-role-only access (RLS with no client policy). The server validates complete entry shapes and ownership before writing; calculation only consumes supported validated versions. Unknown future entries may be displayed safely to authorized readers but never flow into tax computation implicitly. A failed read is distinct from no answers and must withhold financial results. Paginate history so a PostgREST row cap cannot silently omit corrections.

## Operational guards

The current `return_authorizations.disposition_revision` and advisory-lock interlock must move from `transaction_dispositions.seq` to the latest submission sequence that contains a transaction decision. A post-authorization transaction decision must still be refused. Document-removal revision checks remain intact. Authorization snapshots remain immutable; current answers never rewrite an authorized return.

The estimate and returning-link paths extract only the current validated monthly-pay answer from the JSON store, without exposing other responses through token pages. The waitlist SQL function uses the same value. Lead capture and its initial submission commit atomically, including Meta idempotency and consent provenance. Returning-email capture neither creates a new lead nor records a new answer because it does not accept a new response. A capture failure leaves neither a lead nor a submission.

After readers and writers use the new store, retire `live_question_answers`, `transaction_dispositions`, `expense_method_locks`, and individual lead answer columns (`self_described_trade`, `asset_purchases`, `asset_disposals`, `declared_monthly_pay`, interim `capture_answers`, and the unused `waitlist_estimate_inputs` snapshot). Remove their application references and backfill scripts. Retain `leads.tax_year`, `tax_year_source`, `tax_region`, identity, consent, and operational fields.

## Verification

Test atomic multi-answer and capture writes, correction order and timestamps, clear semantics, line decisions and authorization revision guards, cross-year vehicle method locks, token versus profile attribution, scope staleness, malformed/unknown JSON refusal, monthly-pay extraction, and admin display. Run tests, typecheck, lint, build, Cloudflare preview where relevant, and browser checks before claiming the implementation complete.
