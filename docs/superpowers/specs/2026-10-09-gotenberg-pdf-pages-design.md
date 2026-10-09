# Branded Quibo PDF pages with Gotenberg

## Intent and agreed direction

Gabriel wants the Quibo pages added to customer PDF packs to look professional, with the logo, readable typography and well-designed calculation tables. HTML/CSS supplies the layout, Gotenberg renders those pages, and LibPDF combines them with the filled official HMRC forms. Gabriel selected Gotenberg after the local feasibility probe. Cloudflare browser rendering is not part of this design.

Success means the cover and calculation appendix improve visually while preserving the exact financial figures, source explanations, filing instructions and purchase protections. The new layout must work for initial returns and confirmed revisions through both customer ownership paths.

Gabriel selected Cloudflare Containers after a hosted pilot succeeded on the existing Cloudflare account without a plan upgrade. Gotenberg remains the renderer. Use a private renderer Worker beside Quibo's existing Worker, with EU container placement and idle shutdown. No separate Render subscription is needed. Container, Worker and Durable Object usage still shares the account's included allowances and can incur metered charges; the pilot did not establish a monthly bill.

## Evidence and present architecture

The throwaway probe used an existing authorised snapshot in quibo-test, not fabricated figures. It included 11 calculation rows, 20 expense-source entries and 21 confirmed answers. Gotenberg 8.37.0 rendered a one-page cover and six-page appendix. LibPDF assembled these with the ten official pages. All 151 saved-text checks passed; official-page extracted text and low-resolution raster output matched the original. Two independent renders and assemblies were byte-identical when original document metadata was preserved. This establishes feasibility for that sample, not capacity or reproducibility across browser versions or platforms.

The hosted pilot used one basic Cloudflare Container: 1 GiB memory, 0.25 vCPU and 4 GB disk, constrained to the EU and observed in Dublin. The first cover request took 15.646 seconds, warm six-page appendix requests took 4.546 and 4.832 seconds, and a later cold cover request took 5.902 seconds. The hosted merged pack passed all 151 saved-content checks, a qpdf syntax check, ten official-page text comparisons and ten pixel comparisons at 36 DPI. Independent hosted renders and assemblies were byte-identical for this sample. Automatic idle shutdown was confirmed; the pilot Worker, container application and Durable Object namespace were then deleted.

Initial provisioning and an immediate request after manually stopping the container temporarily failed because Cloudflare could not provide an instance. Later requests succeeded. Production needs bounded startup/readiness retries; these are not evidence of safe retries after a conversion has begun. The local Docker upload to Cloudflare's managed registry also failed through Docker networking, so the pilot pulled the pinned public Docker Hub image directly. Cloudflare does not cache external-registry images. Production uses a pinned managed-registry image, with successful upload and hosted smoke testing as deployment checks. Neither the pilot nor local resource caps establish concurrency or worst-case latency limits.

`lib/filing/sa103s-pdf.ts` currently draws the cover, fills the official templates and appends records. It is a pure engine accepting template bytes; it performs no network I/O. `app/api/prepared-return/route.ts` renders and stages private PDFs during case-owned preflight and rebuilds missing purchased artifacts from immutable figures. `lib/return-revisions/pdf.ts` stages revised packs using the frozen revision context. Existing downloads reuse a valid stored artifact before regenerating it.

`preparedArtifactDigest` fingerprints the financial explanation. Artifact storage separately checks content SHA-256. The 30-day cleanup deletes both PDF objects and `prepared_return_artifacts` rows. Therefore a rendering recipe stored only on that temporary artifact row would be lost before historical recovery.

## Scope and alternatives

The first implementation covers newly prepared case-owned paid packs and new confirmed revisions. Both the token journey and signed-in dashboard use the same orchestration. Existing stored packs remain downloadable, and missing historical packs recover using their original rendering profile and saved figures.

The independent anonymous printed-form path, retired preview responses and current pure PDF API retain their existing behaviour. Development preview tooling gains an explicit way to inspect the new templates without creating purchases. No customer journey pages, tax calculations, HMRC field coordinates, payment prices, declarations or filing rules are redesigned.

Alternatives considered:

- Cloudflare-managed rendering: fewer hosting responsibilities, but Gabriel selected Gotenberg and Gotenberg has now passed both local and Cloudflare-hosted probes.
- Keep drawing Quibo pages directly in LibPDF: avoids a service dependency but retains manual text placement and offers less convenient layout authoring.
- Gotenberg for Quibo pages, LibPDF for official forms and assembly: selected; separates visual layout from regulated form placement.

## Rendering components and data flow

1. A pure print-model builder consumes `PreparedReturn`, the existing calculation blocks and structured saved breakdown, the recorded answers, and optional revision context. It reuses existing copy and `expenseCalculationGroups`; it does not recompute tax or infer reasons for excluded expenses.
2. Pure HTML template functions render a separate cover and appendix. All customer-derived strings are escaped. Assets are embedded or supplied alongside `index.html`; there are no external fonts, images, scripts or customer journey URLs.
3. A server-only Gotenberg client posts each document to `/forms/chromium/convert/html`, using A4 print CSS, background printing, footer numbering and resource-failure detection. Cover and appendix requests run sequentially to limit memory use. Headers and footers carry their own styles and embedded assets.
4. A pure official-form function exposes the existing filled SA100/SA103S pages, including any separately gated supplementary form. It does not create or render Quibo pages. The existing `fillPreparedReturnPdf` remains the legacy wrapper and keeps its callers' existing contract.
5. A pure assembler imports the cover and appendix into the loaded official document. Order is cover, official forms, calculation appendix. It preserves fixed official-template metadata and introduces no current timestamps or random document IDs. It accepts rendered PDF bytes as input and performs no HTTP calls.
6. One server orchestration function outside the pure filing modules selects the recorded rendering profile, obtains the assets, renders the Quibo pages and returns the validated final pack. Initial preflight and revision staging use it. The existing ownership, readiness, declaration, snapshot-digest and payment checks remain at their current boundaries.

Do not generate a legacy pack and then remove pages by hard-coded indexes in production. Expose the official-form stage directly so supplementary pages and future template changes cannot cause accidental removal.

## Print design and content requirements

The probe is a visual starting point, not a final template. Production uses the Quibo logo, semantic brand colours derived from the existing theme, and a redistributable font with an appropriate licence. Do not redistribute the machine's Arial font used in the throwaway probe. Keep assets checked into the repository and shared by local and hosted rendering.

The cover must fit on one A4 page, prominently identify Quibo's keep-back page, explain intentional blanks, preserve every completion step and existing deadline statement, and distinguish original returns, pre-filing revisions and already-filed amendments. Copy comes from the existing filing helpers and revision guidance, not duplicate literals or newly invented advice.

The appendix preserves every saved result, input, formula, destination and explanation. Expense components, exact pence totals, whole-pound rounding, effective category subtotals, source working and excluded amounts remain visible. Source entries explain category totals and must not be added again. Confirmed answers remain included. Historical purchases without item-level evidence retain the existing explicit notice; no live documents are used to reconstruct it.

Tables repeat their headings on continuation pages. Rows stay together when they fit; oversized content must wrap and continue without being clipped or lost. Headings stay with the first following body line. Footer space is reserved, appendix pages are numbered within their section, and monochrome printing remains readable. Avoid large background fills that waste ink.

## Durable rendering profiles and compatibility

Introduce a small service-role-only rendering registry keyed by prepared artifact ID. Each record binds the artifact to its lead ID, existing figure digest and rendering-profile ID. Profiles are `legacy-v1` and `gotenberg-v1`; their code-defined recipes identify Quibo templates, assets and the tested Gotenberg image digest. Registry rows contain no duplicate financial data, tokens, raw statements or personal tax identifiers.

The registry survives the existing PDF/artifact cleanup. Do not add a foreign key that cascades when the temporary artifact row is deleted. Registry rows belong in the lead's data-erasure map. A missing record on a historical artifact means `legacy-v1`. Missing-table compatibility is restricted to recognised schema errors and may serve legacy flows; a new Gotenberg preparation must refuse until it can save its profile.

The artifact row and registry binding must be committed together after the PDF upload. Failed metadata persistence must not produce an artifact eligible for authorisation or revision publication. A failed upload or metadata transaction can leave no usable pack; use existing cleanup/retry behaviour for unreferenced files. An original rendering binding is immutable. Recovery creates replacement artifacts with the same lead, digest and profile, linked through the existing replacement mechanism.

Original purchases recover the profile using their authorised original artifact ID. Published revisions recover it using their original revision artifact ID. The profile therefore remains resolvable after temporary PDF rows disappear. Verify the registry's lead and digest against the ownership-resolved snapshot; artifact IDs alone do not grant access. When reusing a replacement found by `latestReady`, verify its registry profile matches the purchased profile as well as its lead and figure digest. Identical figures do not make two layouts interchangeable. Registry read failures refuse profile-dependent recovery; only a genuinely absent historical binding selects legacy rendering.

Do not change historical financial digest values or append-only authorisations merely to add branding. Initial profile selection occurs at preflight and is recorded with that artifact. Authorisation verifies the staged artifact's recorded profile and binding. A layout or flag change between preflight and authorisation must not substitute another pack. Revision publication records the profile through its staged artifact binding before publishing the snapshot.

The new-preparation flag defaults closed. Turning it off selects legacy rendering for future preparation, but recovery of an existing Gotenberg purchase continues using its recorded profile. Retain each supported profile's templates and renderer recipe. Renderer upgrades are explicit, tested changes; never move a floating tag underneath a historical recipe. Exact stored bytes are the purchase artifact; recovered output preserves its saved content and selected rendering profile, without promising byte equality across different platforms.

## Gotenberg hosting and transport

Run a dedicated Cloudflare renderer Worker for each environment, separate from the OpenNext app Worker. Quibo reaches it through a private HTTP service binding. Disable `workers_dev`, preview URLs and public routes on the renderer Worker. The app verifies customer ownership; the renderer accepts only the internal conversion contract and has no Supabase, Stripe, customer-session or upload-token credentials. The pilot's public secret-protected endpoint is throwaway tooling and is not the production transport.

Use Cloudflare's native Durable Object Container API with one stable instance name per rendering recipe, `max_instances: 1`, the `basic` size and an explicit `eu` placement constraint. Staging and production use separate applications so staging probes cannot consume production's queue. Start the container on demand and set a 60-second inactivity timeout after start and on Durable Object reactivation. Explicitly handle container allocation and readiness; `running` alone does not prove Gotenberg is ready. No keepalive polling or pending lifecycle monitor may prevent idle shutdown.

Pin Gotenberg 8.37.0 to manifest digest `sha256:f29984bd1e226bf1b93ba90af06000afa8b315853e99d27b9aaa41b93f15c769`, build for `linux/amd64`, and push the derived image to Cloudflare's managed registry. Pin the deployed reference by its resulting digest. Keep that image, template version and assets together in `gotenberg-v1`. Future recipes use a new profile and renderer binding; do not replace the historical recipe's image beneath an existing profile. Bindings for supported purchased profiles remain available when new preparation is disabled.

Allow one Chromium conversion at a time and a queue of four. Disable JavaScript, public/private outbound requests, unused download/webhook capabilities and office conversion. Start with `enableInternet: false`, while retaining the supplied request-local HTML and assets. Clear browser state between conversions. Use no persistent customer-data disk and log neither HTML bodies nor credentials, customer URLs or financial figures. Completed packs remain in existing private Supabase storage.

The internal request contains the rendering-profile ID and the supplied multipart HTML/assets. The Worker validates the supported profile, permitted conversion route and 5 MB body limit before forwarding it. Stream-limit rendered responses to 20 MB before buffering. A response identifies the verified recipe, and the app refuses a mismatched profile. There is no arbitrary caller-supplied URL or redirect following. Local development can use an explicitly configured loopback-only Gotenberg endpoint; deployed operation requires the private binding and never falls back to a public URL.

Use a 45-second total startup/readiness budget, a 60-second Gotenberg conversion timeout and a 120-second app deadline per document. Retry known temporary allocation/unready conditions with capped backoff only before forwarding the conversion POST. The deadline covers all attempts. Never automatically replay a POST after forwarding, a conversion timeout or a lost response; a customer retry uses the existing preparation flow. Cover and appendix render sequentially, so the enclosing request must permit up to 240 seconds while retaining the current preparation state and progress indication.

Document local Docker startup, managed-image upload, deployment of both renderer environments, private-binding smoke tests, health/readiness checks, image upgrades, rollback and usage inspection. Cloudflare's billing includes provisioned memory and disk for the whole awake interval, with active CPU metered separately, plus Worker/Durable Object usage. Keep the initial one-instance cap and inactivity timeout; scaling or changing instance size requires measured evidence and an explicit cost decision.

## Failure behaviour and operations

Validate each rendered document as a parseable PDF. The cover must contain exactly one A4 page; an appendix expected from saved records must not be empty. Validate the merged pack against the actual expected official-page count plus rendered Quibo pages, rather than only a minimum of 11 pages. Verify PDF size limits before staging. Unexpected format, missing assets, queue overload, timeouts and authentication failures are preparation failures.

Initial failures use the existing retryable preparation response and block authorisation/payment progression. Revision failures do not publish or replace a prior confirmed revision. Existing ready stored artifacts are served even when Gotenberg is unavailable. There is no silent fallback from an existing `gotenberg-v1` recipe to legacy layout.

Emit structured render duration, outcome, size and non-sensitive correlation IDs through existing Worker observability. Include the rendering-profile ID and a bounded failure code; exclude raw provider bodies and sensitive URLs. Health checks and authenticated deployment smoke tests establish service readiness. This work adds no SMS or WhatsApp alerts; any future alerting requires the project's separate throttling design.

## Privacy and deployment evidence

Cloudflare already hosts Quibo and is listed as an active subprocessor. Extend that existing disclosure and evidence to cover PDF rendering and the configured EU compute constraint. Verify the applicable Cloudflare entity and DPA against the existing evidence; do not add Render or label the Gotenberg software project as a separate recipient. EU compute placement alone does not prove that every vendor support or control-plane operation occurs within the EEA. The renderer receives the minimum customer financial explanations needed for these pages.

Apply additive schema changes before enabling the new writer. Exercise old-schema compatibility in an isolated database; do not mutate the shared test schema as an exploratory shortcut. Runtime configuration defaults to legacy rendering until the registry migration, hosted renderer, private bindings and subprocessor disclosure are verified.

## Verification and rollout

- Unit tests prove escaped HTML, complete saved evidence, category/subtotal handling, revision-specific copy, legacy notices, recorded profile selection and immutable historical digests.
- Local Gotenberg integration tests use the pinned image and bundled assets. Cover one-page fit, a multi-page expense table, long Unicode source names, long answers, over-height rows, embedded fonts, repeated headers and footer clearance. Automated tests contain synthetic non-sensitive fixtures; the provided real journey snapshot stays out of Git and CI.
- Structural and content checks prove every saved figure/explanation survives rendering and merging. Compare official-page raster output and extracted text with the legacy engine for representative returns, including revisions and supplementary-page gates.
- API tests cover both ownership paths, preflight/profile binding, successful-payment entitlement, retry after render failure, revision publication failure, renderer outage with stored downloads, 30-day artifact cleanup and profile-aware historical recovery. Include previous-schema and missing-registry cases.
- Hosted staging verification measures cold/restarted and warm requests, transient allocation retries, queue pressure, peak memory, oversized-input refusal and automatic idle shutdown. Prove that public/preview URLs cannot reach the renderer, Quibo can call it through its private binding, request bodies/credentials are absent from logs and missing bindings fail closed. The basic instance must pass before enabling customer preparation; otherwise propose the measured required capacity and its price for approval.
- Run the documented test, lint, typecheck and build checks, then verify the OpenNext/Workers preview because the change adds server-side network transport. Exercise the staging browser flow through preparation, declarations, test payment and download before production enablement.
- Roll back new preparation by closing the flag. Existing purchased artifacts and supported recovery profiles remain available. Do not delete rendering registry rows or replace purchased PDFs during rollout or rollback.

## Source references

Checked 9 October 2026:

- [Gotenberg HTML-to-PDF API](https://gotenberg.dev/docs/convert-with-chromium/convert-html-to-pdf)
- [Gotenberg configuration, authentication and Chromium controls](https://gotenberg.dev/docs/configuration)
- [Gotenberg installation and resource guidance](https://gotenberg.dev/docs/getting-started/installation)
- [Cloudflare Containers deployment](https://developers.cloudflare.com/containers/guides/deploy/)
- [Cloudflare Durable Object Container API](https://developers.cloudflare.com/containers/api/durable-object-container/)
- [Cloudflare container image management](https://developers.cloudflare.com/containers/guides/image-management/)
- [Cloudflare container EU placement constraints](https://developers.cloudflare.com/containers/concepts/placement/)
- [Cloudflare Containers limits and pricing](https://developers.cloudflare.com/containers/platform/pricing/)
- [Cloudflare private service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)

## Approval boundary

This document is the written design for review. Its approval permits writing the implementation plan. Implementing the integration, creating hosted infrastructure and deploying the feature follow the approved plan and chosen execution method.
