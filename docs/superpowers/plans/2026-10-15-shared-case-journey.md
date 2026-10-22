# Shared case journey

The approved design makes Documents, Questions, Form and resume decisions shared
between the calculator's private-link continuation and a signed-in customer's
existing case. Estimate and capture remain the public entry steps. Account case
selection remains account-specific; selecting a case resumes the shared journey.

## Boundaries

- Entry routes validate their own flags and ownership, then pass a verified case
  context to shared server components under `components/case-journey/`.
- Session context uses the verified profile's vehicles/method locks and tax
  context. Token context uses lead-owned artefacts. Never infer a profile from
  an unverified lead email or expose/mint an upload token for a session.
- Shared navigation maps the same stations to either URL family. Public journey
  gates, expired-link messages, paid archives and revision selectors survive.
- The existing processing, CIS review and file-action endpoints accept the same
  ownership discriminant. Session requests re-check verified email membership
  and MFA; legacy token requests retain their current refusal contracts.

## Execution (native, in this session)

1. Establish a clean branch and baseline. Add failing session ownership tests for
   document progress/CIS review/file actions. Introduce a shared API resolver,
   preserving non-enumeration, MFA responses and payment/edit guards.
2. Generalise the existing Documents controls to the ownership discriminant and
   share the server page between both routes. Test progress, upload destinations,
   opening, retrying, holding and removing files under both ownership proofs.
3. Extract the private-link Questions controller into a shared case page. Use the
   verified context for artefact reads and all client actions. Exercise CIS
   confirmation, vehicle questions, pending processing and continuation parity.
4. Extract the Return controller into a shared case page. Preserve frozen paid
   downloads, pending charges, declaration/payment gates and revisions. Route both
   resume entries using the same artefact/processing decision.
5. Remove superseded page orchestration and document the shared-flow default in
   project guidance. Run the full unit suite, lint, typecheck, build, identifier
   and copy guards, Cloudflare preview and browser checks. Review the diff, then
   commit and open a PR into develop when checks pass.

## Review focus

- A caller-selected case id alone cannot read or mutate data.
- Token requests never resolve a person from email; account requests retain MFA.
- Failed reads never become empty/complete cases.
- Newly uploaded files invalidate readiness in both flows.
- Paid cases remain downloadable without recomputing mutable answers; revision
  selectors and account query parameters compose correctly.

## Completed verification

- Full Vitest suite: 6,200 passed, 44 skipped (`npm test -- --maxWorkers=4`).
- Typecheck, Biome lint, identifier/copy guards and production build pass.
- OpenNext build and local Cloudflare preview pass; unauthenticated dashboard
  redirects and a bogus token returns 404.
- Real Chromium checks on the existing synthetic staging case cover all six
  route/station combinations at desktop and mobile widths, document disclosure
  clicks and CIS figure inputs. No browser errors or horizontal overflow.
- Independent review findings resolved: account ID persistence, adoption before
  profile roster reads, and frozen unpaid cases. Flag-off tokens keep their
  account continuation instead of redirecting to a disabled payment route.
