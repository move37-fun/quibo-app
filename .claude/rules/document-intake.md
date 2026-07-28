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

> **Not built (and not needed for the First-20 launch):** there is no compute engine — no parse / categorise / recompute / second-check pass over uploaded statements — and no handoff/export to Aaron. Uploads are collected and stored; any processing is a future, separate task.
