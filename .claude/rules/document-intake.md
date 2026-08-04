---
paths:
  - "components/bank-statements/**"
  - "components/cis-documents/**"
  - "components/declaration/**"
  - "lib/bank-statements/**"
  - "lib/cis-documents/**"
  - "lib/declarations/**"
  - "app/upload/**"
  - "app/api/cis-documents/**"
  # The admin-side mint of the same token — this file is the deep reference for its lifecycle.
  - "app/api/admin/cis-documents/**"
  - "app/api/bank-statements/**"
  - "app/api/return-declaration/**"
  - "config/uploads.ts"
  - "config/declaration.ts"
---

# Document Intake

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.

Beyond lead capture, two upload paths let a subcontractor hand over source documents. Both store **files + metadata only** — nothing parses, categorises, or recomputes from them, and neither feeds back into the estimate. Files go to **private** Supabase Storage buckets (signed URLs only); the backing tables have RLS enabled with no policies, so they're reachable only through the service-role client on the server.

- **Bank-statement upload** — an **optional step inside the calculator**. [components/bank-statements/StatementUploadForm.tsx](../../components/bank-statements/StatementUploadForm.tsx) renders as the `"upload"` step in [components/Calculator.tsx](../../components/Calculator.tsx), after lead capture and before the done screen; the user can skip it. It POSTs (leadId, sessionId, period, files) to [app/api/bank-statements/submit/route.ts](../../app/api/bank-statements/submit/route.ts), which validates the lead+session binding and writes a batch to the `bank_statement_uploads` table via [lib/bank-statements/store.ts](../../lib/bank-statements/store.ts). Bucket: `bank-statements`.
- **CIS-document upload** — a **standalone tokenised page** at [app/upload/[token]/page.tsx](../../app/upload/%5Btoken%5D/page.tsx). Links are minted two ways, both calling the same `createUploadLink()`: normally from the **admin lead detail page** (the CIS documents card → `POST /api/admin/cis-documents/link`, session-gated and audited `upload_link_generated`, fail-closed — see CLAUDE.md's *Upload links* bullet), or by an ops caller via `POST /api/cis-documents/link` (Bearer-gated by `CIS_OPS_TOKEN`), which stays as the break-glass path for when the dashboard is dark. The page resolves the token (`valid` / `expired` / `used` / `not_found`) and, when valid, renders [components/cis-documents/CisUploadForm.tsx](../../components/cis-documents/CisUploadForm.tsx). Submitting posts files + UTR/NI + consent to `POST /api/cis-documents/submit`, which encrypts the PII (`pgp_sym_encrypt`) and atomically claims the token (single-use, TTL from [config/uploads.ts](../../config/uploads.ts)) in the `cis_documents` table via [lib/cis-documents/store.ts](../../lib/cis-documents/store.ts). Bucket: `cis-statements`.
- **Return-declaration gate** — [components/declaration/DeclarationGate.tsx](../../components/declaration/DeclarationGate.tsx) (four fixed confirmations from [config/declaration.ts](../../config/declaration.ts)) and its endpoint `POST /api/return-declaration` (writes `return_declarations` via [lib/declarations/store.ts](../../lib/declarations/store.ts)) are **merged but not mounted**: nothing in the app imports the component, so nothing is written to `return_declarations` until it's wired into a flow. The endpoint requires **all four** confirmations to be true.

## Statement parsing — built as a pure library, UNWIRED

[lib/statement-parse/](../../lib/statement-parse/) turns a statement into structured data and then independently proves the transcription is arithmetically complete. It is **pure** — no network, no secrets, no `server-only` — and **nothing imports it**, so no document is sent anywhere and no parsed figure can reach a customer surface. There is no transport, table, route or feature flag; the transport is a later PR.

| Module | Responsibility |
| --- | --- |
| [money.ts](../../lib/statement-parse/money.ts) | Exact integer-pence parsing and totalling |
| [protocol.ts](../../lib/statement-parse/protocol.ts) | Shared prompt scaffolding, strict JSON extraction, leak markers |
| [bank-statement.ts](../../lib/statement-parse/bank-statement.ts) | Bank prompt, response validation, balance gate, batch chain |
| [cis-statement.ts](../../lib/statement-parse/cis-statement.ts) | CIS prompt, response validation, deduction gate |
| [types.ts](../../lib/statement-parse/types.ts) | Domain types and the `Reconciled<T>` brand |

**The four decisions that carry the integrity story** — read these before changing anything in that directory:

1. **Exact integer pence, never floats.** The gate is an *equality* check, so float drift decides pass/fail rather than merely blurring a figure. This is what makes **zero tolerance** affordable: with floats you are forced into an epsilon, and an epsilon is exactly what lets a small genuinely-missing transaction through. Amounts therefore cross the wire as JSON **strings** — a JSON number is IEEE-754 the instant `JSON.parse` touches it.
2. **The model is never told the reconciliation rule.** A model that knows `opening + credits − debits = closing` will *satisfy* it, inventing the line that closes the gap, and the result arrives looking like success. `RECONCILIATION_LEAK_MARKERS` in protocol.ts plus a test per document type enforce this.
3. **Forbidding invention requires providing an alternative action** — hence `unreadable[]`. "Be complete" and "don't guess" are contradictory without an escape hatch, and completeness wins. A declared gap fails the gate *even when the arithmetic balances*, because that means the model silently absorbed it.
4. **The document's own columns, not a signed amount.** Separate `moneyIn`/`moneyOut`, mirroring the printed statement — see the sign warning on `BankTransaction` in [lib/bank-feed/types.ts](../../lib/bank-feed/types.ts).

**Three gates.** A bank statement reconciles on its running balance (tolerance zero). A **batch** additionally chains: each statement's closing balance must be the next one's opening balance, *and* the periods must join up — the two are complementary, because a missing month whose transactions net to zero leaves the balances matching and only the dates reveal it. A CIS statement has no running balance, so it checks the two identities printed on its face: `liable === gross − materials` (exact) and `deducted === liable × rate` (±1p for contractors' rounding conventions). The CIS gate is a **misread detector, not a recomputation** — the contractor's printed figure is what they reported to HMRC and is never overwritten.

An unreconciled statement cannot reach a downstream step: `reconcile*()` is the only thing that can mint a `Reconciled<T>`, so passing raw parse output to a function that demands one is a **compile error**.

CIS parsing deliberately extracts **no identity fields** — no subcontractor UTR, NI, name or address. We already hold UTR/NI as pgcrypto ciphertext from the upload form, and every field named in a prompt is a field sent to a third-party model (UK GDPR Art. 5(1)(c)).

> ⛔ **The DPA is in place; the transport is still deliberately unwired.** Anthropic's DPA is
> incorporated by reference into the Commercial Terms and carries the EU SCCs plus the UK IDTA —
> evidence and the recurring sub-processor check live in [docs/anthropic-dpa.md](../../docs/anthropic-dpa.md).
> Anthropic is listed in [config/subprocessors.ts](../../config/subprocessors.ts) as **`planned`**,
> which is accurate only while nothing here transmits. Wiring a transport therefore means flipping
> that entry to `active` in the same change — [test/subprocessors-gate.test.ts](../../test/subprocessors-gate.test.ts)
> fails CI if you don't. Optional but recommended first: zero data retention (see the doc; note a
> ZDR org must parse with an Opus- or Sonnet-tier model, as Fable 5 requires 30-day retention).

> **Still not built (and not needed for the First-20 launch):** no categorise / recompute / second-check pass, and no handoff/export to Aaron.
