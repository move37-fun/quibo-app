# Cloudflare PDF rendering evidence

Checked 9 October 2026. This records implementation verification; the new-preparation app flag is still false in staging and production.

## Hosting and placement

The staging Worker is `quibo-gotenberg-v1-staging`, with application `a03af4ec-d1c3-41fe-9114-f3c182c067f2`. It uses one basic instance, `constraints.jurisdiction = "eu"`, and the managed image digest documented in the runbook. The registry push succeeded, including the final binary body-limit recipe. The control API observed location `dub02`, region `WEUR`.

The Worker subdomain API returned `enabled: false` and `previews_enabled: false`. Rendering was exercised through a temporary authenticated caller's private service binding. That caller was deleted after verification, and the temporary Durable Object inspection methods were removed and the final renderer redeployed. The renderer has no application DB/payment bindings or credentials.

[Cloudflare placement documentation](https://developers.cloudflare.com/containers/concepts/placement/) maps EU jurisdiction to its European regions. This constrains container compute placement; it is not evidence of EEA-only vendor support, administration or global request transit. The app's existing Cloudflare processor disclosure remains third-country, with its purpose extended to PDF rendering.

[Cloudflare DPA v6.4](https://www.cloudflare.com/cloudflare-customer-dpa/) is effective 3 April 2026. Sections 6.2(a)/(b) provide SCC/UK Addendum safeguards for restricted transfers. It does not turn an EU compute constraint into an EEA-only vendor-access commitment. No new Gotenberg or Render vendor was added: Gotenberg is software executed in Quibo's Cloudflare account.

## Real rendering

| Check | Observed |
| --- | --- |
| First hosted cover on the initially provisioned renderer | 9.421 seconds |
| Initial warm long appendix | 2.750 seconds |
| Cover after idle/restart | 5.244 seconds; a separate final-image run took 5.606 seconds |
| Final-image warm long appendix | 2.347 seconds |
| Final matrix | Five conversions, all successful; 19.025 seconds including verification |
| Layout fixture | One A4 cover, ten official pages, fourteen appendix pages |
| Saved real financial snapshot | One cover, ten official pages, five appendix pages |
| Supplied-byte independent assembly | Byte-identical across two assemblies |
| Official forms | Legacy text and 36-DPI pixels identical on all ten pages; the real snapshot also matches the previously purchased original |
| Long source table | Seventy Unicode source rows; all saved source/working/reason/result/answer text survives |
| Over-height row | 650 numbered working tokens survive across page breaks |
| Table headers/footer | Repeated source headings; word bounding boxes preserve body/footer clearance |
| Other instructions | Both filed/not-filed revision covers remain one page; historical missing-evidence notice is present |
| OpenNext/workerd app runtime | Private staging service binding plus ASSETS produced a valid 14-page PDF (1,618,977 bytes); the development preview route returned 404 in production mode |
| Browser preview | Gotenberg selected, PDF 200/application-pdf, no page errors; billing remains simulated/refused |

An explicit attempt shortly after a redeploy refused conversion; a later explicit attempt succeeded. No automatic conversion replay was used. Local amd64 Chromium on the ARM Mac failed because SSE3 was unavailable; native ARM layout checks and hosted amd64 checks passed separately. Ordinary unit tests never require Docker/network.

No real authorisation, declaration, charge, customer-data write or Storage replacement was triggered. Snapshot/HTML/PDF scratch data remains outside Git with private file permissions. Only sanitised counts, outcomes and timings are recorded here.

## Burst, limits and sleep

Six simultaneous large conversions produced four correct PDFs and two bounded conversion refusals. Successful requests took approximately 12.2, 20.0, 27.7 and 36.1 seconds including extraction; each of the six requests made exactly one conversion POST. Each successful PDF contained its own marker and final row and none of the other five markers. Multipart input of 5 MiB plus one byte returned 413.

Cloudflare GraphQL workload metrics reported peak memory 664,252,416 bytes (about 633.5 MiB) during that burst. These samples lagged the requests by several minutes. Basic provisioned memory remains the billing measure, not this observed process peak.

Private inspection observed `running: false` before activation and `true` after successful readiness. A later inspection after the idle window observed `false`, including after final-image conversions. No Worker background polling or alarm maintained the instance. Inspection hooks and the caller were removed after this check.

## Remaining release checks

The migration passed in-process SQL tests and a rollback-only smoke check on the isolated local database. Shared staging migration/caller deployment, both ownership paths through sandbox checkout, staging flag activation and production promotion are **pending the reviewed develop merge**. The existing deploy workflow only runs on integration-branch pushes; this implementation does not merge its own PR or bypass that migration order.

The private transport, profile persistence, ownership, entitlement and recovery failures are covered by route/store tests. The dedicated CI job verifies actual pinned amd64 layout with qpdf/Poppler. Staging acceptance must confirm real deployed app bindings and downloaded paid bytes before enabling customer preparations.
