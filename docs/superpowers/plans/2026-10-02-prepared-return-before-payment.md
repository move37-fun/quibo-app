# Prepared return before payment implementation plan

**Goal:** An eligible token holder confirms filing details, pays only after the exact completed PDF exists, and can download that PDF again after a reload.

**Architecture:** The existing preflight validates and renders the PDF, stores it in a private Supabase bucket, and returns an opaque artifact id. The authorization route repeats preflight against current figures, binds the resulting artifact to its append-only authorization, then charges. The paid PDF route reads that bound artifact. A scheduled cleanup removes expired artifacts.

**Tech Stack:** Next.js, TypeScript, Vitest, Supabase Storage/Postgres, OpenNext Worker.

**Spec:** The accepted recommendation in this conversation (2026-10-02): confirmation summary; optional repayment bank details; render, verify, and privately store the complete PDF before charging; paid re-download.

## Constraints

- Keep all customer-facing reads compatible with the old schema until migrations deploy.
- Never expose clean PDF bytes or a signed Storage URL before payment.
- Token proves case ownership; payment entitlement protects download.
- The PDF must contain the same figures as the authorization snapshot.
- Never log UTR, NINO, address, bank details, or PDF bytes.
- UI copy uses British English and no em dashes.

## Tasks

1. Add a private artifact store and migration. Test private ownership, expiry, and failure paths.
2. Extend preflight to render and validate the PDF and store it. Test refusal when rendering or storage fails.
3. Bind the artifact to token authorizations and verify figure identity before charging. Test stale figures and missing artifacts.
4. Serve the bound artifact only after entitlement, and add a paid download after reload. Test access control.
5. Add a clear filing-detail confirmation summary before payment. Test required/optional detail presentation.
6. Add timed artifact cleanup, update privacy documentation, run full tests, lint, typecheck, build, and Cloudflare preview. Push to PR #662, confirm CI, squash-merge into develop.

## Review focus

- A different token cannot retrieve another lead's artifact.
- A modified figure cannot charge against a stale artifact.
- A missing Storage object prevents a charge.
- A PDF remains inaccessible after only saving a card.
- Expiry does not invalidate an already-paid customer's entitlement silently; provide a correction and regeneration path.
