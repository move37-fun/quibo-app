# Dashboard journey parity

## Goal

A customer with an existing case can complete the same Documents → Questions → Form → payment → PDF journey from either their signed-in dashboard or their private upload link. Case data, calculations, eligibility, payment, and the finished document must have one source of truth. A reload resumes the recorded case state; it must not offer a second charge.

## Scope and routes

- `/dashboard` remains the signed-in case picker and overview.
- `/dashboard/documents?case=<id>` is the signed-in Documents step. It reuses the existing signed-in upload and document-list components, with a clear link to Questions. Its case query is checked against the verified session's adoptable cases on every request.
- `/dashboard/questions?case=<id>` keeps the shared expense form, question runner, and correction controls. It stops before authorisation or card capture. A ready case links to Form; an incomplete or unsupported case cannot reach payment.
- `/dashboard/return?case=<id>` becomes the signed-in Form and payment step, matching the token close: stamped preview, calculation explanation, declaration, filing details, preflight, explicit priced payment, and clean PDF delivery. The signed-in proof is `{kind:"session",leadId}`; the token page continues to use `{kind:"token",token}`.
- The token URLs keep their current shape and gating. No dashboard route redirects through an upload token or exposes one.

## Shared boundaries

The two Form routes assemble the same case outcome with `loadCaseFigure` and derive the same price, mandate and entitlement state from the case. They pass plain serialisable data plus a `CaseOwnership` proof to a single Form body. The body accepts its preview, questions and documents links as route-specific URLs. Shared presentation and payment state live there; ownership resolution remains on the server.

`POST /api/upload/return-preview` accepts both ownership proofs, verifies each before loading case data, and keeps the existing refusal rules. Its route name can be retained to avoid unnecessary API migration. `POST /api/billing/retry` likewise accepts a session proof as well as the existing token proof. The prepared-return and authorise routes already accept both. No request body supplies authoritative amounts or figures.

The journey rail derives position from persisted artefacts for either route. Its navigation source is extended to verified session case URLs; the rail never embeds an upload token on dashboard pages. The dashboard Documents step may use its existing signed-in document widgets rather than copying the token upload manager, but it must expose the same relevant document families and the same ability to see and remove uploaded files before Questions.

## Reload and data retention

Answers, uploaded documents, declaration, mandate, authorisation, payment and stored PDF are already server-backed. Filing identity fields are not. Add a private, short-lived case-scoped filing draft to persist Form values before payment, guarded by the same case ownership checks and excluded from logs or analytics. Retain it for 30 days from its last save; update the privacy copy to say so. Reopen the Form with that draft; after preflight, show the same review state and permit payment without re-entering details. A changed answer or figure invalidates the preflight and requires preparation again. The paid PDF remains the stored exact artifact. A URL is resumable only while its access proof is valid; the upload token has a finite lifetime.

## Safety and failure states

- Unsupported tax years, regions, missing answers, blocked documents, loss, or unavailable templates stop before card capture or charge.
- The paid artifact is prepared and verified before a payment control appears.
- A payment retry uses the stored mandate's fee and idempotent charge route. A reload after charge success offers the existing PDF and cannot create a new authorisation.
- A draft read failure shows a retry state; it must not silently replace known saved data with blank fields. A draft write failure keeps the current values on screen and warns before leaving.
- If the PDF or filing draft has expired, regeneration can require the customer to re-enter their filing details. An existing successful charge must never be repeated.

## Verification

Route and component tests cover both ownership proofs, case isolation, incomplete and unsupported cases, reload after each persisted stage, failed payment recovery, and one PDF for one successful charge. Browser checks cover the dashboard route sequence and token sequence at the dev server, including an actual reload after preflight and after payment using non-live test payment means.
