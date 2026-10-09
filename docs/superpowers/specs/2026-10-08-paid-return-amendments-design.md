# Amend answers after a paid return

## Purpose and approved behavior

Gabriel approved letting customers correct answers after payment while preserving their purchased return. Customers can create revised returns for the same paid tax year without another charge, review the updated refund, and explicitly confirm all four declarations before downloading each revised PDF. Customers who have already filed see amendment guidance before proceeding.

Success means changing an answer never silently changes a purchased or previously confirmed return. Every downloadable version has its own saved figures, explanation and declaration evidence. Returning to the link keeps both the original and confirmed revisions accessible.

## Current behavior and constraints

Both `/upload/[token]/return` and `/dashboard/return?case=…` mount `ReturnCloseBody`. Paid pages read `AuthorizationStore.latestForLead`, and `/api/prepared-return` downloads the artifact bound to that authorization or rebuilds from its frozen figures. The current Questions form writes append-only answers but does not give a paid customer a deliberate revision workflow.

`returnEntitlement` proves successful payment for a lead, without identifying a purchased tax year or authorization. `return_declarations` proves agreement to the statement version for a lead, without binding it to revised figures. Neither is enough on its own to authorize a revision. The existing authorization/preflight path must continue protecting initial purchases and failed-payment recovery.

Only the currently supported tax year, region and form types remain supported. Existing expense-method locks, signed-off tax rules, second checks, ownership proofs, document readiness and incomplete-figure refusals remain authoritative. This change introduces no tax calculations or electronic filing.

## Selected approach

Keep initial purchase authorizations unchanged. Add a purchase binding and a dedicated revision store using the existing immutable figure shape, calculation breakdown, digest and PDF generator. Reuse the Questions form and declaration component; introduce explicit revision creation, publication and version selection.

Alternatives considered:

- Recalculate the purchased return on every download. Rejected because later answers or documents would change a return the customer had already approved.
- Append revisions to the current authorization table and keep selecting the latest row. Rejected because that would couple revised figures to the original payment/recovery path and lose an explicit original-version selector.
- Store purchase bindings and revision publications separately. Selected because original downloads remain stable, revision operations cannot call the charge path, and every published version has an explicit identity.

## Customer flow

The paid Form retains **Download my PDF** for the original and adds **Amend my answers**, with copy explaining that revisions for this tax year are included in the fee. A compact version list shows **Original return** and dated **Revision 1**, **Revision 2**, etc. The currently selected version supplies both the prominent refund and its calculation explanation. The original remains a labeled, separate choice after a revision exists.

Selecting Amend asks **Have you already filed this return with HMRC?**, with unselected Yes and No options. No starts or resumes a draft. Yes first displays the amendment guidance below and requires an explicit **Continue with an amendment** action. Record the customer's answer and guidance acknowledgment as evidence for this draft, not as proof that HMRC received a filing.

The draft opens the existing Questions page with a visible revision notice, a link to the purchased return and **Continue to revised return**. Existing current answers seed the draft; subsequent changes use the existing append-only answer writes. An existing open draft resumes rather than creating another one. Saving draft answers never publishes a PDF.

The revised Form shows the live revised refund, the selected prior version's refund for comparison, the calculation explanation and **No additional payment required**. It has no Stripe form, payment button or repricing. Show all four existing declarations unchecked. After declaration, the action is **Confirm and download revised PDF**. Existing second-check prompts must be shown and explicitly acknowledged for the revised figures.

Successful confirmation publishes a frozen revision and downloads its PDF. It also adds that revision to the version list. An error leaves the draft and prior versions available. Leaving a draft does not discard saved answers or replace any confirmed version. No draft-discard/answer rollback feature is included in this change.

## Already-filed guidance

For Yes, explain that updating answers in Quibo does not amend a return with HMRC. Link to the official [changing a Self Assessment return guidance](https://www.gov.uk/self-assessment-tax-returns/corrections), checked 8 October 2026. Customers must follow the process appropriate to how they originally filed. For a paper amendment, the guidance says to mark the revised pages as an amendment and include their name and UTR; these personal fields remain for the customer to complete after download.

Do not assert that this customer is within an amendment deadline, because the app does not know their statutory filing circumstances. Ask them to check the official guidance, including the process outside the usual amendment window. Do not add guessed deadline constants or request identity/tax reference fields.

The cover and records appendix of a Yes revision must identify it as an amendment and repeat the relevant completion/filing instructions. A No revision is labeled as a revised return prepared before filing and says to use the revised version when filing. Official SA100/SA103S financial placement remains unchanged. Prior versions retain their original wording.

## Purchase and revision records

Add service-role-only tables with RLS and no customer policies:

- `paid_return_purchases`: immutable purchase ID, lead ID, tax year, successful payment ID and original authorization ID. The original authorization is the source of the purchased figures and artifact binding. Enforce matching ownership and year, unique payment binding and one purchase per lead/tax year for this flow.
- `paid_return_revisions`: draft ID, purchase ID, predecessor version ID, version number, filing answer, guidance acknowledgment timestamp, status (`draft` or `published`), creation timestamp, actor profile ID (nullable on token proof), and publication fields. Publication fields contain the full immutable `AuthorizedFigures` snapshot, prepared artifact ID, digest, declaration ID, acknowledged second-check codes and source revisions. Only one draft per purchase may exist.

A draft transitions to published once. Published fields cannot be updated or deleted by application operations. Future revisions create a new draft. A predecessor refers to a confirmed version within the same purchase, never another customer's version. Number revisions by publication order; concurrent requests cannot allocate the same number.

Extend declarations additively with nullable revision ID and figure digest. Initial-purchase declarations keep their existing behavior; revision declarations bind to a server-computed digest. No client-supplied financial snapshot is accepted.

Do not duplicate raw statements, Stripe credentials or personal tax identifiers in these records. Retain only the frozen figures, explanation and evidence needed for the version. Prepared PDFs continue using the existing private storage and retention/recovery policy. An expired PDF is regenerated from that version's snapshot, never current answers.

## Existing purchases and initial purchase binding

Create the purchase binding for new purchases against the exact authorization prepared for the successful payment. Make that association available during charge completion/recovery so a later answer or authorization cannot change which return was bought. Repeated completion or webhook delivery is idempotent.

Resolve legacy paid cases only when their existing original authorization/artifact association is unambiguous and its tax year is supported. Persist that proven binding without rewriting the append-only authorization. Multiple indistinguishable candidates, corrupt snapshots or missing payment evidence refuse revision creation with a recoverable message; their existing original download remains available. Never manufacture a legacy snapshot from current answers or infer a year from the presence of any paid lead record.

If binding persistence temporarily fails after a successful charge, show the original paid download and allow idempotent binding recovery. Do not charge again. Failed or pending charges do not grant amendment entitlement.

## API and ownership boundaries

Use one server ownership resolver shared by revision operations. Session proof must verify the selected case against the session's verified address and existing MFA rules. Token proof must resolve the unexpired token and require the current stepped-journey gates. Version/draft IDs are selectors, never ownership proofs. Unauthorized or cross-case selectors return the same 404.

- `POST /api/return-revisions/start`: ownership, filing answer and acknowledgment for Yes. Validate the paid purchase/year and create or resume the single active draft. Return only the draft selector and journey destination.
- Extend `/api/return-declaration` with an optional revision selector. For a revision, reload its live case, compute the digest and save all four confirmations bound to it. Return declaration ID and digest. Initial-purchase calls remain compatible.
- `POST /api/return-revisions/publish`: ownership, draft selector, declaration selector and acknowledged flag codes. Recompute from verified server inputs, require fresh matching declarations and exact second-check acknowledgment, prepare and stage the exact PDF, then atomically publish its snapshot. This endpoint never imports or invokes Stripe setup, charge or retry helpers.
- Extend `/api/prepared-return` with an optional revision selector for download. The default continues serving the original purchase. A revision request independently checks purchase entitlement, ownership, published state and artifact digest. Preflight/draft selectors cannot download a clean revised return.

Both Form doors accept a revision selector to render a draft or a published version. Both Questions doors accept the active draft selector and validate it server-side. Paid-customer answer/disposition mutations require the active draft; direct requests without it refuse with `revision_required` and a clear instruction to start an amendment. Existing unpaid editing remains unchanged.

The active draft concerns answer edits only. Document uploads/removals retain their existing protections; this feature does not loosen document-removal locks or expense-method locks. If existing live documents changed, a draft may use only the current supported, ready case inputs, and the revised explanation must identify the sources actually used.

## Consistency, errors and concurrent requests

Reuse the current case-figure loader and pure recompute path. At declaration and publication, fingerprint figures, tax year, explanation and decision-bearing source revisions. A change after declarations, including an explanation-only change, requires review and all four declarations again. Existing declarations for the original or another revision cannot unlock publication.

Stage a validated PDF before publication. In a service-role-only transaction, lock the purchase/draft, recheck decision-bearing answer/disposition sequences and document-removal revision, validate the matching declaration and assign the immutable publication fields. Relevant answer mutations must participate in the same concurrency discipline. A racing change or concurrent publication cannot produce a PDF tied to different answers than those confirmed.

Repeated publication of the same draft/digest returns its existing published version. A retry after response loss cannot create another version or charge. Stage failure or commit failure leaves the last confirmed versions unchanged; unused staged objects follow the existing cleanup policy. Never mark a failed draft published to simplify recovery.

If payment status, purchase binding, ownership, source readiness or stored snapshots cannot be established, refuse the revision operation. Original paid downloads do not depend on the revision service being healthy. Show specific actionable messages for stale declarations, unresolved inputs, preparation failure and missing entitlement. Log operation/error codes without financial payloads or private links.

## Rollout and scope

Add nullable declaration columns and new tables/functions in a unique-version migration. Preserve all old rows and initial-purchase readers. Revoke function access from public, anon and authenticated and grant only service_role, following the repository migration rules. Exercise constraints in an isolated database before any shared test migration.

Gate new revision entry points until the additive schema is available. Existing customer routes and original downloads remain compatible with the previous schema; a missing revision table is not permission to bypass checks. Apply the migration to the test project for the requested real sandbox browser flow once implementation is ready. No production migration, deployment or merge is part of this task.

Revisions are included for the same purchase and tax year regardless of the revised refund amount. No extra fee, subscription, new pricing band or unlimited-retention promise is introduced. A different tax year needs its own supported paid case. Keep the real test server available on port 3047.

## Verification and acceptance

1. Run a browser journey on a paid sandbox case: start an unfiled revision, change an expense answer, see a changed refund, confirm all four declarations, publish and download without Stripe requests. Refresh and download both original and revised versions.
2. Compare the original's digest and PDF bytes before and after amendment; frozen financials and explanation must match exactly while its stored artifact remains available. Force expiry recovery and verify the original still uses its original snapshot.
3. Complete a second revision and confirm the original and first revision remain selectable. Verify leaving/resuming a draft and duplicate start/publication requests.
4. Assert server refusal for unpaid/pending/failed cases, another lead or tax year, expired tokens, malformed/foreign selectors, drafts requested as PDFs, missing declarations, any unchecked statement, declarations for another version, changed answers after declaration and mismatched second-check codes.
5. Test concurrent answer saves/publication and repeated requests after response loss. No race may publish mismatched figures or charge twice. Assert no charge/setup/retry calls in every revision publication test.
6. Exercise both session and token routes, including session MFA. The same paid/revision rules and frozen displayed figures apply to both.
7. Test the already-filed question, acknowledgment, official guidance link, and amendment-specific cover/appendix. Confirm no name, UTR or other identity fields are collected by the app.
8. Exercise migration constraints, previous-schema compatibility, historical unambiguous bindings and ambiguous-record refusal. Keep existing unpaid payment and paid-download regressions green.
9. Run the full test suite, lint, typecheck, production build and Cloudflare runtime preview. Visually inspect desktop/mobile Form, Questions notices and a generated revised PDF before completion.

## Review boundary

This written specification is ready for review. Under the brainstorming skill's architectural path, implementation begins after review of this spec, then review of the implementation plan and selection of its execution method. Gabriel's Go ahead approved the product behavior; the technical artifacts did not yet exist at that point.
