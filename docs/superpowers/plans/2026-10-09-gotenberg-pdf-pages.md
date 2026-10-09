# Gotenberg PDF Pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render branded Quibo cover and records pages with Gotenberg on Cloudflare Containers, combine them with the official forms, and preserve purchased-pack recovery.

**Architecture:** Pure filing functions fill the official forms, construct the print model and assemble supplied PDFs. A server-only orchestration layer renders the HTML through a private Cloudflare service binding. A durable artifact-to-profile registry preserves rendering recipes after PDF retention cleanup; existing ownership, declaration and payment checks remain authoritative.

**Tech Stack:** Existing Next.js/OpenNext, TypeScript, LibPDF, Supabase/Postgres, Vitest and Wrangler; native Durable Object Container API; Gotenberg 8.37.0. No browser automation dependency in the app and no Container SDK dependency.

**Spec:** [Approved design](../specs/2026-10-09-gotenberg-pdf-pages-design.md).

## Global Constraints

- Keep calculations, financial digests, official coordinates, region/year gates and supplementary-form sign-off gates unchanged. Preserve the legacy pure PDF API and its ordering; network orchestration belongs in `lib/pdf-rendering/`.
- `legacy-v1` and `gotenberg-v1` are the initial immutable recipes. A missing historical registry binding means legacy; registry failures or mismatches refuse profile-dependent recovery.
- Gotenberg base manifest: `sha256:f29984bd1e226bf1b93ba90af06000afa8b315853e99d27b9aaa41b93f15c769`; version 8.37.0; build `linux/amd64`; deploy the derived managed-registry image by digest. Never substitute a floating tag for an existing profile.
- Per environment: one `basic` container, 1 GiB memory, 0.25 vCPU, 4 GB disk, EU jurisdiction, queue four, one conversion, 60-second inactivity timeout. Disable public Worker/preview routes, JavaScript and Internet egress.
- Limits: 5 MB request, 20 MB response/final pack, 45-second readiness budget, 60-second conversion timeout, 120-second client deadline per document, sequential cover/appendix requests. Use 1024-based byte limits consistently with existing artifact storage.
- Retry known allocation/readiness failures only before forwarding the POST. Never replay an interrupted or timed-out conversion automatically.
- `GOTENBERG_PDF_PAGES_ENABLED` defaults false. Rollback closes new preparation while supported purchased-profile recovery remains available.
- Use British prose, American identifiers and no em dashes in customer copy. Bundle logo and redistributable Nunito; no machine fonts, external resources, raw customer input in HTML markup or customer journey URLs.
- Real journey data remains outside Git and CI. Generated renderer logs and app errors must exclude provider bodies, HTML, financial figures, customer URLs and credentials.
- Every task commit requires `npm test` and `npm run lint` to pass, in addition to its focused tests. Do not stage unrelated changes or rewrite pushed history.

## Review Focus

1. A profile toggle between preflight and authorisation must keep the exact prepared artifact eligible; Task 6 tests this.
2. A replacement with the same figures but a different recipe must never satisfy a historical purchase; Tasks 3 and 7 test this.
3. A lost response after POST forwarding must produce one conversion attempt, including through caller retries; Task 5 tests no automatic replay, and Task 6 tests a new explicit preparation attempt.
4. An oversized single table row or Unicode source must remain readable across page boundaries; Tasks 2 and 8 test this.
5. Simultaneous cold requests must share startup, retain request isolation and avoid retrying POSTs; Task 4 tests this and Task 8 exercises the hosted queue.

## File Structure and Ownership

- `lib/filing/sa103s-pdf.ts`: existing filler plus a bare official-form export; `lib/filing/branded-return-pdf.ts`: pure PDF validation and assembly.
- `lib/filing/print-model.ts`, `print-html.ts`: pure saved-content model and templates. `public/pdf/gotenberg-v1/`: versioned Nunito and logo assets with licence/source evidence.
- `lib/pdf-rendering/profiles.ts`, `profile-store.ts`, `client.ts`, `assets.ts`, `render-pack.ts`: recipe contracts, durable lookup, bounded transport, asset loading and orchestration.
- `worker/gotenberg/index.js`: thin native Durable Object adapter. `runtime.ts`: strict TypeScript lifecycle/forwarding logic, tested with a structural container interface. `Dockerfile`, `wrangler.jsonc`: isolated renderer deployment, independent of OpenNext.
- `lib/filing/prepared-artifact-store.ts` and one additive migration: atomic staging with rendering bindings; `lib/privacy/erasure-map.ts`: registry ownership/erasure policy.
- Initial-return routes, revision staging/download services, root Wrangler bindings, preview tooling and deployment scripts: wire the new path into existing ownership and purchase boundaries.

## Shared Types

Define these once in `lib/pdf-rendering/profiles.ts` and reuse their exact names:

```ts
type RenderingProfileId = "legacy-v1" | "gotenberg-v1";
type RenderingBinding = {
  artifactId: string;
  leadId: string;
  figureDigest: string;
  profile: RenderingProfileId;
};
type ProfileLookup =
  | { kind: "bound"; binding: RenderingBinding }
  | { kind: "legacy"; reason: "absent" | "previous_schema" }
  | { kind: "unavailable" };
type RenderFailureCode = "not_configured" | "invalid_request" | "startup_timeout"
  | "conversion_failed" | "deadline" | "oversized" | "profile_mismatch"
  | "invalid_pdf" | "profile_unavailable";
```

Use `RenderFailure extends Error` with a `code: RenderFailureCode` property and a sanitised message. Do not include a provider response or customer data in the error.

### Task 1: Expose Official Forms and Assemble Branded Packs

**Files:** Modify `lib/filing/sa103s-pdf.ts`; create `lib/filing/branded-return-pdf.ts`; test `lib/filing/sa103s-pdf.test.ts` and `lib/filing/branded-return-pdf.test.ts`.

**Interfaces:** Produce `fillOfficialReturnPdf(prepared: PreparedReturn, templates: FilingTemplates, options: Pick<FillPdfOptions, "overlayCoordinates" | "draftStamp">): Promise<Uint8Array<ArrayBuffer>>` and `assembleBrandedReturnPdf(official: Uint8Array, cover: Uint8Array, appendix: Uint8Array): Promise<Uint8Array<ArrayBuffer>>`.

- [ ] Create an isolated implementation worktree from current `origin/develop` using the git-worktree skill. Bring the approved spec and this plan into it; inspect its current rules and run baseline checks before changing product code.
- [ ] Add failing tests: `official_export_has_only_signed_off_forms`, `legacy_bytes_and_page_order_are_preserved`, `assembler_is_deterministic`, `rejects_non_A4_or_multi_page_cover`, `rejects_empty_appendix`, `supplementary_forms_are_not_removed`. Assert ten official pages with SA110 closed, actual gated supplementary count when open, and final count `1 + officialCount + appendixCount`.

Assertions for the named cases (variables come from each test's local fixture):

```ts
expect(officialDoc.getPageCount()).toBe(10); // SA110 closed
expect(assembledDoc.getPageCount()).toBe(1 + officialDoc.getPageCount() + appendixDoc.getPageCount());
expect(secondAssembly).toEqual(firstAssembly);
expect(legacyAfter).toEqual(legacyBefore);
```

- [ ] Run `npm test -- lib/filing/sa103s-pdf.test.ts lib/filing/branded-return-pdf.test.ts`; confirm the new exports are missing or the new assertions fail.
- [ ] Share the existing fill implementation behind an internal switch controlling Quibo pages. Preserve the legacy wrapper's operation order exactly; the new export skips cover/appendix creation without removing pages by index. The assembler loads the official bytes, copies the one-page cover at position zero and appends every appendix page, retaining original fixed metadata. Never use `PDF.create()`.
- [ ] Re-run the focused tests. Check A4 within 1 pt, final size at most `20 * 1024 * 1024`, parseability and all page-count assertions. Existing official field/coordinate and byte-equality tests must pass.
- [ ] Run the global commit checks and commit only this deliverable as `refactor(filing): expose official forms for branded PDF assembly`.

### Task 2: Build the Saved Print Model and HTML Templates

**Files:** Create `lib/filing/print-model.ts`, `print-html.ts`, their `.test.ts` files and `public/pdf/gotenberg-v1/` assets. Reuse `sa103s-return.ts`, `calculation-report.ts`, `expense-calculation-groups.ts`, `calculation-breakdown.ts`, `config/theme.ts` and `public/brandmark.svg`.

**Interfaces:** Produce `buildPrintModel(prepared: PreparedReturn, snapshot: AuthorizedFigures, revision?: RevisionPdfContext): PrintModel`; `renderPrintDocuments(model: PrintModel, assets: PrintAssets): { coverHtml: string; appendixHtml: string; footerHtml: string }`. Define `PrintAssets = { logoDataUrl: string; fontDataUrl: string }` and a readonly `PrintModel` containing existing cover copy/checklist, calculation rows/groups, report blocks, saved answers and optional revision context. Preserve source strings and pence amounts; do not calculate tax in this model.

- [ ] Add failing tests `escapes_customer_markup`, `keeps_every_saved_result_and_reason`, `groups_sources_without_double_counting`, `legacy_snapshot_has_saved_evidence_notice`, `malformed_saved_detail_refuses`, `revision_guidance_comes_from_existing_helpers`. Use saved test fixtures, assert `<script>` becomes escaped text and every row/input/formula/result/destination/reason and confirmed answer appears once in its intended section.

Assertions for the named cases (variables come from each test's local fixture):

```ts
expect(coverHtml).toContain("&lt;script&gt;");
expect(coverHtml).not.toContain("<script>");
expect(legacyAppendixHtml).toContain("An item-level breakdown was not saved for this purchase.");
for (const savedAnswer of savedAnswers) expect(appendixText).toContain(savedAnswer);
```

- [ ] Run `npm test -- lib/filing/print-model.test.ts lib/filing/print-html.test.ts`; confirm failure before implementing the builders.
- [ ] Implement the pure model and templates. Reuse `coverSheetTitleFor`, `postChecklistFor`, existing handwritten-blank notices and revision guidance. Use structured breakdown/grouping for tables and existing report blocks for shared prose. Avoid reconstructing missing evidence from documents.
- [ ] Bundle `Nunito[wght].ttf` as `nunito.ttf` and `OFL.txt` from the official Google Fonts Nunito directory; record the source revision and checksum in `public/pdf/gotenberg-v1/SOURCES.md`. Copy the current brandmark into the same immutable asset folder. Both assets become data URLs; do not use the probe's Arial. Apply the existing theme values in print CSS.
- [ ] Add tests `print_styles_repeat_headers_and_reserve_footer`, `oversized_row_can_split`, `long_unicode_source_is_preserved`. Assert no script/resource URLs, A4 print rules, repeating `thead`, footer clearance and no unsplittable rule on over-height rows. Actual pagination is verified in Task 8.
- [ ] Run focused tests and global commit checks; commit as `feat(filing): add branded HTML print templates`.

### Task 3: Persist Immutable Rendering Bindings Atomically

**Files:** Create `lib/pdf-rendering/profiles.ts`, `profile-store.ts` and tests; modify `lib/filing/prepared-artifact-store.ts`; create its `.test.ts`; create `supabase/migrations/20261009160000_return_rendering_profiles.sql` and `test/return-rendering-profiles-migration.test.ts`; modify `lib/privacy/erasure-map.ts` and its test. Verify the migration prefix is still unused at execution time.

**Interfaces:** Produce `RenderingProfileStore.lookup(artifactId: string, leadId: string, figureDigest: string): Promise<ProfileLookup>` and `getRenderingProfileStore(): RenderingProfileStore`. Extend artifact `stage` input with `renderingProfile?: RenderingProfileId`; retain `Promise<string | null>`. Add an optional fourth `expectedProfile?: RenderingProfileId` argument to `latestReady` and `readyById` (after existing arguments), preserving old callers. Export `assertPreparedArtifactProfile(artifactId: string, leadId: string, figureDigest: string): Promise<boolean>` for authorisation.

- [ ] Add failing tests `binding_survives_artifact_cleanup`, `profile_is_immutable`, `wrong_lead_or_digest_is_unavailable`, `lookup_error_is_not_legacy`, `missing_registry_allows_only_legacy`, `same_figures_wrong_profile_is_not_reused`, `failed_binding_insert_leaves_no_usable_artifact`.

Assertions for the named cases (variables come from each test's local fixture):

```ts
expect(await profiles.lookup(id, wrongLeadId, digest)).toEqual({ kind: "unavailable" });
expect(await profiles.lookup(id, leadId, wrongDigest)).toEqual({ kind: "unavailable" });
expect(await profiles.lookup(id, leadId, digest)).toEqual(bindingBeforeCleanup);
expect(transactionFailureArtifactId).toBeNull();
```

- [ ] Run the profile/store tests and `npm test -- test/migrations.test.ts test/return-rendering-profiles-migration.test.ts`; confirm the migration/new behavior is missing.
- [ ] Add `prepared_return_rendering_profiles` keyed by artifact UUID, with lead UUID, figure digest, profile ID and creation time. No FK to temporary artifacts and no copied financial data. Enable RLS, revoke API roles, grant service-role lookup/insert/erasure access and enforce immutable updates. Include this table in the erasure map.
- [ ] Add service-role-only `stage_prepared_return_with_profile(p_id uuid, p_lead_id uuid, p_figure_digest text, p_replaces_artifact_id uuid, p_object_path text, p_content_sha256 text, p_expires_at timestamptz, p_profile_id text) returns uuid` RPC. Insert artifact and registry rows in one transaction, rejecting conflicting/rebound IDs. Revoke execution from `public`, `anon`, `authenticated`, then grant `service_role` explicitly. Reuse the upload/checksum/removal flow; a failed transaction removes the unreferenced uploaded object.
- [ ] Implement both Supabase and memory behavior. Unspecified profile remains legacy. Recognised missing-table/function errors permit the existing legacy writer/read behavior only; `gotenberg-v1` staging refuses without the schema. Fetch registry entries by artifact ID before checking lead/digest, so a mismatch cannot be mistaken for absence. Profile-filter replacement queries must find a matching candidate rather than accepting only the newest mismatched row.
- [ ] Exercise the SQL in an isolated loopback database using the existing migration harness on port 55439, never shared quibo-test. Add assertions for service-role grants, atomic rollback and cleanup survival; test previous-schema behavior separately. Run global commit checks and commit as `feat(filing): persist immutable PDF rendering profiles`.

### Task 4: Implement the Private Cloudflare Renderer

**Files:** Create `worker/gotenberg/index.js`, `runtime.ts`, `runtime.test.ts`, `Dockerfile`, `wrangler.jsonc`; modify `package.json` with renderer deploy commands. Keep the native import confined to the thin adapter, so lifecycle logic can run in Vitest without importing `cloudflare:workers`.

**Interfaces:** Produce `ensureRendererReady(container: RendererContainer, timing: Timing): Promise<void>` and `handleRenderRequest(request: Request, container: RendererContainer, timing: Timing): Promise<Response>` in `runtime.ts`. Define the structural `RendererContainer` surface used from `ctx.container` and `Timing = { now(): number; sleep(ms: number): Promise<void> }`; production timing uses the Worker clock/scheduler, tests use fake time. `Gotenberg` is the exported Durable Object class; Worker binding is `RENDERER`.

- [ ] Add failing tests `cold_start_is_shared`, `running_is_not_readiness`, `temporary_allocation_retries_within_45000ms`, `unknown_start_error_refuses`, `conversion_is_forwarded_once`, `oversized_stream_is_rejected_without_forwarding`, `inactivity_is_reset_on_reactivation`, `unsupported_profile_or_route_refuses`, `concurrent_requests_keep_separate_bodies`. Assert requests larger than `5 * 1024 * 1024` get 413, readiness exhaustion gets 503, and only profile `gotenberg-v1` reaches `/forms/chromium/convert/html`.

Assertions for the named cases (variables come from each test's local fixture):

```ts
expect(conversionPost).toHaveBeenCalledTimes(1);
expect(container.setInactivityTimeout).toHaveBeenCalledWith(60_000);
expect(timing.now() - readinessStart).toBeLessThanOrEqual(45_000);
expect(oversizedResponse.status).toBe(413);
```

- [ ] Run `npm test -- worker/gotenberg/runtime.test.ts`; confirm missing exports/failing assertions.
- [ ] Implement a readiness single-flight promise per Durable Object, with bounded known-transient backoff (200 ms doubling to at most 2 seconds, within 45 seconds). Clear it on failure. Set the 60-second inactivity timeout after startup and on reactivation. Use health GETs only during a live conversion request; no keepalive, background poll or pending monitor.
- [ ] Implement size-bounded request forwarding and bounded response streaming, cancelling a reader on overflow or deadline. Return `X-Quibo-Rendering-Profile: gotenberg-v1`; scrub raw provider errors into the shared failure codes. Permit the internal conversion route and internal health smoke route only. Validate multipart input and remove incoming credentials before forwarding; the renderer has no database/payment credentials.
- [ ] Configure a native default-policy container on a Worker compatibility date supported by the installed runtime (pilot used `2026-10-08`), without changing the app's date. Set EU/basic/one-instance limits, no public or preview routes, independent staging/production names `quibo-gotenberg-v1-staging` and `quibo-gotenberg-v1-production`. Pin the base image, apply the spec's Chromium/egress/unused-module controls, and keep tini as process supervisor. Set `enableInternet: false` at startup.
- [ ] Add `deploy:renderer:staging` and `deploy:renderer:production` scripts using `wrangler deploy --config worker/gotenberg/wrangler.jsonc --env staging|production`. Build/push the amd64 image to the managed registry during deployment and verify the effective deployed digest before enabling callers.
- [ ] Run runtime tests, `wrangler deploy --config worker/gotenberg/wrangler.jsonc --env staging --dry-run`, global commit checks; commit as `feat(pdf): add private Cloudflare Gotenberg renderer`.

### Task 5: Add Bounded Client Transport and Pack Orchestration

**Files:** Create `config/pdf-rendering.ts` and test; create `lib/pdf-rendering/client.ts`, `assets.ts`, `render-pack.ts` and tests; modify root `wrangler.jsonc`, `.dev.vars.example`, the existing app type-generation instructions and package scripts as needed. Do not commit secret env files or generated duplicate runtime declarations.

**Interfaces:** Produce `newPreparationProfile(): RenderingProfileId`; `renderHtmlPdf(input: { html: string; footerHtml: string; profile: "gotenberg-v1" }, binding: RenderBinding, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>>`, where `RenderBinding.fetch(request: Request): Promise<Response>`; `resolveRenderBinding(profile: "gotenberg-v1"): RenderBinding`; `loadPrintAssets(request: Request, profile: "gotenberg-v1"): Promise<PrintAssets>`; `renderPreparedPack(input: { snapshot: AuthorizedFigures; request: Request; profile: RenderingProfileId; revision?: RevisionPdfContext }): Promise<Uint8Array<ArrayBuffer>>`.

- [ ] Add failing tests `flag_defaults_legacy`, `missing_private_binding_refuses`, `production_never_uses_local_url`, `redirect_and_wrong_profile_refuse`, `stream_without_content_length_obeys_limit`, `deadline_aborts_once`, `lost_conversion_response_is_not_replayed`, `stored_content_never_reads_live_documents`, `legacy_orchestration_never_contacts_renderer`.

Assertions for the named cases (variables come from each test's local fixture):

```ts
expect(binding.fetch).toHaveBeenCalledTimes(1); // Lost-response case
expect(failure.code).toBe("profile_mismatch"); // Wrong profile header
expect(productionLocalUrlFailure.code).toBe("not_configured");
expect(sequentialRenderOrder).toEqual(["cover", "appendix"]);
```

- [ ] Run `npm test -- config/pdf-rendering.test.ts lib/pdf-rendering/client.test.ts lib/pdf-rendering/assets.test.ts lib/pdf-rendering/render-pack.test.ts`; confirm failure before implementation.
- [ ] Implement config and client. Bind `GOTENBERG_V1` explicitly in root/default development and each app environment to the corresponding renderer. Default dev points to staging; `env.preview` uses staging and `env.production` uses production. Regenerate app binding types using the existing typegen command. Keep the feature flag false in committed environment defaults until rollout checks pass.
- [ ] Support `GOTENBERG_LOCAL_URL` only in development and only for exact localhost/loopback origins. Only the explicitly selected development loopback adapter may identify an untagged local Gotenberg response as `gotenberg-v1`; private binding responses must carry the profile header themselves. The local Docker instructions pin the same image. Development asset loading follows the existing request-origin normalization/Next public-file behavior; deployed loading uses ASSETS. Check logo/font checksums against the versioned recipe.
- [ ] Implement multipart conversion with embedded index/footer HTML, print backgrounds, CSS page size and resource-error refusal. Accept only parseable `application/pdf` responses carrying the expected profile header (or the explicit development adapter identity). Enforce body/response limits and the 120-second deadline; do not retry POSTs. Expose only sanitised duration/outcome/size/profile/correlation fields in logs.
- [ ] Implement pack orchestration using `preparePaidReturn`, existing report helpers, Task 1 exports and Task 2 templates. Legacy uses the untouched legacy wrapper; Gotenberg renders cover then appendix sequentially and assembles supplied bytes. Validate cover/appendix structure before staging; do not read live financial input during recovery.
- [ ] Run focused tests, app typecheck and global commit checks; commit as `feat(filing): orchestrate branded PDFs through a private binding`.

### Task 6: Integrate Initial Preflight, Authorisation and Paid Recovery

**Files:** Modify `app/api/prepared-return/route.ts` and its test; modify `app/api/dashboard/authorize/route.ts` and its test; extend `lib/filing/prepared-artifact-store.test.ts` and `lib/recompute/authorization-store.test.ts`.

**Interfaces:** Consume Tasks 3 and 5. Preserve preflight response `{ ok: true, artifactId, figureDigest }`, paid PDF response and authorization-store payload/digest contracts. Profile identity remains server-derived and is never accepted from the customer's body.

- [ ] Add failing route tests for both session and token ownership: `new_preflight_stages_gotenberg_profile_before_payment`, `preflight_does_not_return_pdf`, `unpaid_download_refuses`, `flag_toggle_keeps_preflight_binding`, `profile_persistence_failure_blocks_authorization`, `renderer_outage_serves_ready_artifact`, `historical_missing_pdf_uses_original_profile`, `replacement_profile_mismatch_refuses`, `explicit_retry_can_prepare_after_failure`. Assert no authorization/payment write on a staging/profile failure and no renderer call for a ready stored pack.

Assertions for the named cases (variables come from each test's local fixture):

```ts
expect(preflightBody).toEqual({ ok: true, artifactId, figureDigest });
expect(renderer).not.toHaveBeenCalled(); // Stored purchased PDF case
expect(authorizationSave).not.toHaveBeenCalled(); // Profile persistence failure
expect(paidDownloadBytes).toEqual(stagedBeforeFlagToggle);
```

- [ ] Run `npm test -- app/api/prepared-return/route.test.ts app/api/dashboard/authorize/route.test.ts lib/recompute/authorization-store.test.ts`; confirm the added assertions fail.
- [ ] Replace only the case-owned render/stage path. For a genuinely new preflight choose `newPreparationProfile()` and stage that profile atomically. For already-authorised preparation/recovery resolve the original artifact's registry profile before choosing replacements or rendering. Historical absent bindings stay legacy; unavailable bindings refuse recovery. Exact ready original bytes remain downloadable without contacting the renderer.
- [ ] Add `assertPreparedArtifactProfile` to the current markReady/readability choke point before the authorization row is saved. Validate ownership/digest binding, retain the artifact's profile across flag changes and never demand that it equals the current new-preparation flag. Keep the anonymous printed-form and retired preview paths on the legacy API.
- [ ] Re-run focused tests and existing ownership, entitlement, digest and original-purchase suites. Run global commit checks; commit as `feat(filing): use recorded rendering profiles in paid returns`.

### Task 7: Integrate Revision Publication and Archive Recovery

**Files:** Modify `lib/return-revisions/pdf.ts`, `service.ts`, `download.ts`; test `service.test.ts`, `download.test.ts`, `archive-generation.test.ts`; create `lib/return-revisions/pdf.test.ts`.

**Interfaces:** Extend `stageRevisionPdf(leadId, snapshot, revision, digest, request?, recovery?: { originalArtifactId: string; profile: RenderingProfileId }): Promise<string | null>`. Extend `PublishDependencies.stage` with the same optional recovery argument after its existing arguments. New publication selects the current new-preparation profile; recovery supplies the recorded original profile and `replacesArtifactId`.

- [ ] Add failing tests `publication_records_profile_before_publish`, `render_failure_keeps_previous_revision`, `filed_revision_has_amendment_guidance`, `ready_revision_download_ignores_renderer_outage`, `expired_revision_recovers_original_profile_with_flag_off`, `same_digest_wrong_profile_is_not_archive_replacement`, `registry_read_failure_refuses_recovery`.

Assertions for the named cases (variables come from each test's local fixture):

```ts
expect(recoveryStage.mock.calls[0][4]).toEqual({ originalArtifactId, profile: "gotenberg-v1" });
expect(revisionPublish).not.toHaveBeenCalled(); // Render failure case
expect(recoveredSnapshot).toEqual(savedRevisionSnapshot);
```

- [ ] Run `npm test -- lib/return-revisions/service.test.ts lib/return-revisions/download.test.ts lib/return-revisions/archive-generation.test.ts lib/return-revisions/pdf.test.ts`; confirm the new assertions fail.
- [ ] Route new staging through `renderPreparedPack` with revision context and atomic profile staging. Resolve `PublishedRevision.artifactId` for recovery, profile-check all replacement candidates, and propagate the explicit recovery profile through dependencies. Preserve immutable revision financial snapshots and existing declaration/purchase checks.
- [ ] Verify previous-schema legacy archive behavior and both original/refiled guidance branches. Run global commit checks; commit as `feat(filing): preserve branded rendering profiles in revisions`.

### Task 8: Verify Real Layout and Hosted Runtime Behavior

**Files:** Modify `app/dev/return-preview/page.tsx`, `preview.tsx`, `pdf/route.ts`, `preview.test.tsx`; create `scripts/verify-gotenberg-pdf.mts`, `test/gotenberg-layout.test.ts`, versioned non-sensitive fixtures under `test/fixtures/gotenberg/`; add `verify:pdf-rendering` script.

**Interfaces:** Add a development-only explicit legacy/Gotenberg preview choice; production remains 404 and the tooling never authorises or charges. Verification takes a caller-supplied scratch output directory, uses non-sensitive fixtures by default and performs no persistent customer-data writes. The provided real snapshot remains an optional local-only input outside the repository.

- [ ] Add failing tests `preview_profile_choice_is_dev_only`, `all_saved_text_survives_long_table`, `unicode_and_oversized_row_not_clipped`, `footer_clearance_and_repeated_headings`, `independent_assembly_is_deterministic`, `official_pages_match_legacy`. Assert all fixture text, one cover page, page bounds and the actual official count; use qpdf/pdftotext and raster comparison at 36 DPI in the verification script.

Assertions for the named cases (variables come from each test's local fixture):

```ts
expect(coverDoc.getPageCount()).toBe(1);
expect(extractedText).toContain(longUnicodeSource);
expect(officialPageText).toEqual(legacyOfficialPageText);
expect(officialPagePixels).toEqual(legacyOfficialPagePixels);
```

- [ ] Implement the preview choice and verifier. Test a multipage source table, long Unicode names/answers, an over-height row, category recap/rounding, historical missing evidence, both revision states and the supplementary-page gate. Render actual embedded Nunito/logo assets; check no external requests and no missing resources. Integration tests opt in with `GOTENBERG_INTEGRATION_URL`; ordinary unit tests perform no Docker/network calls. The verifier uses an explicit loopback fixture transport, not a production binding fallback.
- [ ] Run the focused preview tests and local renderer/layout verifier. On an ARM Mac, report an amd64 Chromium emulation failure separately; do not change the production image architecture. Native local rendering may test layout, but hosted amd64 checks are required before enablement.
- [ ] Deploy the staging renderer with its managed-registry image; establish readiness via a temporary private-binding caller, then remove that caller. Prove private service access and that public/preview URLs are disabled. Measure first/warm/restarted requests and allocation backoff, exercise six concurrent conversions on the one-instance/queue-four configuration, record successful/rejected responses and assert that overload causes no automatic POST replay or cross-request content mix, and confirm the container sleeps after the 60-second inactivity window without Worker polling. Capture sanitised evidence and inspect peak memory and oversized-body refusal. Do not send live billing requests.
- [ ] Compare the real-data scratch pack to its original if the authorised snapshot is still available, without putting the snapshot/HTML/PDF in Git. Run global commit checks; commit as `test(filing): verify branded layouts and container lifecycle`.

### Task 9: Document, Review and Stage the Rollout

**Files:** Create `docs/gotenberg-pdf-rendering.md`, `docs/evidence/cloudflare-pdf-rendering.md`; modify `config/subprocessors.ts`, applicable subprocessor tests, `.claude/rules/filing.md`, `.claude/rules/deployment.md`, `.github/workflows/deploy.yml` and package scripts only where the actual deployment needs them. Keep production preparation closed until staging and review are green.

- [ ] Extend tests to require PDF-rendering disclosure on the existing active Cloudflare entry and to verify per-environment private binding names, false default flag and disabled renderer public/preview URLs. Read current official Cloudflare DPA/placement sources and record evidence; do not infer EEA-only vendor access or add a separate Gotenberg vendor.

Assertions for the named cases (variables come from each test's local fixture):

```ts
expect(effectiveRendererConfig.workers_dev).toBe(false);
expect(effectiveRendererConfig.preview_urls).toBe(false);
expect(bindings.preview.GOTENBERG_V1).toBe("quibo-gotenberg-v1-staging");
expect(bindings.production.GOTENBERG_V1).toBe("quibo-gotenberg-v1-production");
```

- [ ] Document image digest/source licence, local Docker startup, independent renderer deploy commands, initial provisioning/readiness checks, retry/deadline limits, sanitised log inspection, usage pricing, retained recipe bindings, migration-first ordering and rollback. CI must typecheck/test/dry-run the renderer as well as the app. Add a dedicated fixture-layout job with qpdf/poppler and the pinned amd64 Docker image, executing `verify:pdf-rendering` against loopback only; renderer deploy precedes caller enablement. Preserve existing required app checks and avoid deploying renderer workloads on every unrelated commit.
- [ ] Run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`; then build/run the OpenNext preview and exercise an actual private-binding preparation. Verify no raw provider error reaches logs/customer responses. Re-run checks only after relevant changes or failures.
- [ ] Apply the additive registry migration through the existing develop/staging deployment workflow, deploy/verify staging renderer and caller bindings, then enable staging preparation. Walk both supported ownership paths through staging preflight, declarations, sandbox payment and downloaded PDF, plus revision publication and archive recovery. Do not use the supplied real customer token to trigger authorisation or a payment.
- [ ] Perform whole-branch code review using the selected execution workflow, fix findings and rerun affected checks. Open a PR targeting `develop` with the concrete behavior, validation, deployment order and measured latency. Do not merge or push directly to main.
- [ ] Leave production enablement as a reviewed promotion after successful staging. Deploy its retained renderer/profile binding before enabling its new-preparation flag. Roll back by closing that flag; do not remove registry rows, rewrite purchases or delete bindings required for supported archive recovery.

## Self-Review and Handoff

The tasks cover the approved spec's content/layout, pure official assembler, private transport, durable rendering binding, initial and revision flows, outage handling, disclosure, hosted verification and rollback. Test/run steps define observable outcomes, and optional recovery parameters preserve existing callers. Deployment smoke checks are separate from unit success. The managed-registry push must succeed before the integration is enabled, since only public-image pull was proven in the pilot.

Recommended execution: **Native**, with one implementer working through these coupled interfaces in order and a fresh whole-branch reviewer at the end. Product implementation waits for plan review and execution-method selection, as required by the brainstorming/writing-plans handoff.
