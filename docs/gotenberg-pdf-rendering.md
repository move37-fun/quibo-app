# Branded PDF rendering

Quibo can render its cover and calculation record from self-contained HTML using Gotenberg 8.37.0 on Cloudflare Containers. The official HMRC forms still use the existing financial-field filler. The pack is one cover, the actual official forms, then the complete appendix. Ten official pages are currently enabled; SA110 remains behind its existing sign-off gate.

## Release state

The approved rollout enables new preparations in staging when merged to `develop`, and in production only after staging verification and promotion to `main`. The additive migration remains part of the existing deployment workflow. Provision each environment's private renderer before promoting its caller.

The flags affect new preparations only. An already purchased `gotenberg-v1` pack continues to use that recipe for recovery even with the flag off. A ready original PDF is served without contacting the registry or renderer. Missing historical profile records mean `legacy-v1`; database outages or mismatched ownership/digests refuse recovery rather than change recipe.

## Immutable recipe

- Upstream image: `gotenberg/gotenberg:8.37.0@sha256:f29984bd1e226bf1b93ba90af06000afa8b315853e99d27b9aaa41b93f15c769`.
- Deployed amd64 image: `registry.cloudflare.com/cfed206b3690d5baeb89e248191f81af/quibo-gotenberg-v1-staging-gotenberg-staging@sha256:e1b908ef0cdc18f643635803534a219557e9e3d391099ede637c42372ed68a41`.
- Gotenberg source is [MIT licensed](https://github.com/gotenberg/gotenberg/blob/v8.37.0/LICENSE). The image includes separately licensed Chromium and system packages.
- Nunito font and Quibo logo live in `public/pdf/gotenberg-v1/`. See `SOURCES.md` and `OFL.txt` for the pinned font source, checksums and SIL Open Font Licence. Runtime loading verifies the font/logo checksums.

Retain this image, profile id, embedded assets and `GOTENBERG_V1` service binding for supported purchase recovery. A changed recipe needs a new profile/binding; do not silently update the image behind `gotenberg-v1`.

## Local rendering and verification

Use the repository's Node version and Docker. Install qpdf and Poppler (`brew install qpdf poppler` on macOS; `apt-get install qpdf poppler-utils` on Linux).

```bash
docker build --platform linux/amd64 -t quibo-gotenberg-v1:local worker/gotenberg
docker run --rm --name quibo-gotenberg-local -p 127.0.0.1:3091:3000 quibo-gotenberg-v1:local
# In another terminal:
npm run verify:pdf-rendering -- http://127.0.0.1:3091 /tmp/quibo-pdf-layout
GOTENBERG_INTEGRATION_URL=http://127.0.0.1:3091 npm test -- test/gotenberg-layout.test.ts
```

ARM Macs can build with `--platform linux/arm64` to test layout. Local amd64 Chromium emulation failed with SSE3 unavailable during verification; the hosted amd64 renderer passed. Never change production architecture to accommodate local emulation.

Set `GOTENBERG_LOCAL_URL=http://127.0.0.1:3091` in local `.dev.vars` or the development process, then open `/dev/return-preview?profile=gotenberg-v1`. The chooser and fixture PDF route are development-only. All fixture authorisation/payment transports are simulated or refused. The local URL adapter is accepted only in development and only at exact loopback origins. A deployed app always requires the private binding.

The verifier uses non-sensitive fixtures, real logo/font bytes, qpdf checks, extracted-text assertions, bounding-box/footer checks, repeated table headings and official-page raster comparisons at 36 DPI. It also renders both revision instructions and missing historical evidence. It checks supplied-byte assembly independently twice. It never reads case records or writes to Storage. An optional third argument is a local saved financial snapshot JSON outside Git; protect its directory/files and delete it when no longer needed. Do not upload real snapshots or PDFs as CI artifacts.

## Deployment order

1. Merge the reviewed PR to `develop`. The existing workflow applies `20261009160000_return_rendering_profiles.sql` before deploying code. It creates the immutable profile registry and atomic stage RPC. RLS and service-role-only grants remain in force; no customer API receives direct registry access.
2. Provision the retained renderer with an authenticated Container-capable CLI (`npm run deploy:renderer:staging`, then `npm run deploy:renderer:production` before the production release). CI deploys Worker code using `--containers-rollout=none`, preserving the already provisioned Container metadata and image. Its current API token can deploy Workers but cannot manage Container applications. Do not use CI to provision or change a recipe: the manual scripts apply Container configuration, while the CI flag deliberately ignores local Container changes. A future recipe needs its own profile/binding, provisioning and pinned digest before promotion. See [Cloudflare rollout modes](https://developers.cloudflare.com/containers/configuration/rollouts/).
3. Deploy the app via the normal staging workflow. Verify the `GOTENBERG_V1` binding points to `quibo-gotenberg-v1-staging`. Default development and preview bindings use staging; production uses `quibo-gotenberg-v1-production`.
4. Use an authenticated, temporary private-binding caller to smoke-test `/health` with `x-quibo-rendering-profile: gotenberg-v1`. Remove the temporary caller after use. A container's `running` state alone is insufficient evidence of HTTP readiness. Confirm public and version-preview URLs are disabled using the renderer's Worker settings.
5. Enable `GOTENBERG_PDF_PAGES_ENABLED=true` **in staging only**, through a reviewed config/deploy. Walk both session and token ownership paths with dedicated non-sensitive cases and a sandbox card: preflight identifiers only, saved declaration, successful charge, exact downloaded staged bytes, revision publication and expired archive recovery. Do not use the supplied real customer token to authorise or charge.
6. After staging verification, promote the code/migration and provision `quibo-gotenberg-v1-production` with the retained recipe before enabling production new preparations. Check Cloudflare API token permissions for Worker/Container deployment and managed-image access in each environment.

Do not recreate the Container application under a different name or delete its namespace during a deployment. Environment names and the single stable `gotenberg-v1` Durable Object identify the retained renderer.

## Bounds and failures

One basic EU instance is allowed per environment, with Chromium concurrency one and queue four. Container internet access, Chromium JavaScript, private/public IP loading, downloadFrom, webhooks and LibreOffice routes are disabled. Only HTML/footer multipart conversion and the private readiness smoke route are forwarded. Cookies, auth and provider-specific headers are stripped. No persistent volume, database secret or payment binding reaches the renderer.

Multipart input is bounded to **5 MiB** and each PDF/final pack to **20 MiB**, including chunked streams. Conversion has a 120-second transport deadline; Gotenberg caps its request at 60 seconds. Startup readiness uses bounded exponential backoff (200 ms to 2 s, within 45 s), sharing a pending cold start and probing HTTP readiness. Only known transient allocation/readiness failures retry. A conversion POST is never replayed; a failed preparation permits a fresh explicit user attempt before payment.

The container sleeps after 60 seconds without activity. There are no background health polls or keep-alive alarms. Gotenberg temporary files are ephemeral; the immutable private purchase PDF stays in the existing 30-day Storage lifecycle, while its independent profile record survives artifact cleanup. The erasure map documents both stores without implementing erasure.

Inspect Worker logs with `wrangler tail --config worker/gotenberg/wrangler.jsonc --env staging`. New logs contain only event/profile/outcome/duration/size and client correlation id. Never log HTML, tokens, financial figures, provider bodies or raw errors. Use [Cloudflare Container metrics](https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-container-metrics/) for peak memory; metrics can arrive several minutes after a request. These metrics are separate from billing usage.

Gotenberg has no software subscription fee. [Cloudflare Containers pricing](https://developers.cloudflare.com/containers/platform/pricing/) is usage-based and requires Workers Paid: memory/disk use provisioned resources while awake, CPU is active usage, and sleep stops container charges. Worker/Durable Object charges also apply. A cold start and idle tail mean a short PDF request is not billed only for conversion time.

## Rollback

Close the new-preparation flag and deploy the app through the normal workflow. Keep both renderer bindings, the registry, retained images/assets and purchase snapshots. Do not rewrite a purchased artifact's rendering identity. Previously paid branded packs remain downloadable and recoverable; new preparations use the legacy wrapper. A renderer outage must not prevent download of an intact stored purchased PDF.

See [hosted evidence](evidence/cloudflare-pdf-rendering.md) for measurements and remaining rollout checks.
