# CLAUDE.md – TaxBack (Quibo) Development Guide

This document is the **development guide** for AI and developers working in the repo. For getting started (install, first run, deploy), see [README.md](README.md). **README** is for humans and setup; **CLAUDE.md** is for code layout, commands, conventions, and the design system.

> **Deep-reference detail lives in [.claude/rules/](.claude/rules/).** To keep this file scannable, the full write-ups for the design system, analytics event payloads, document intake, and the git-workflow internals have moved there; each section below keeps a summary + pointer.

## Corrections & gotchas

A running list of mistakes to not repeat. **Append whenever a correction is given**, each as a tight **Trap → why it silently breaks → do instead** entry (the shape below) so the next session doesn't repeat it.

- **Treating the figures in [config/tax-rates.ts](config/tax-rates.ts) as authoritative** — every one is a `TODO(aaron)` placeholder pending accountant sign-off, so shipping them as final numbers puts wrong tax figures in front of users. Keep the output an estimate until sign-off lands.
- **Running `next lint`** — it was removed in Next 16, so it no longer runs the linter. Use `npm run lint` (Biome — `biome check .`; ESLint was replaced by Biome in #105) instead.
- **Assuming `[slug]` / `[town]` pages are statically prerendered** — they're dynamic SSR + 5-min ISR that read content and publish state from Supabase, with no `generateStaticParams`, so static assumptions break caching and publish-timing expectations. Treat them as dynamic (publishing goes live within minutes, no rebuild).
- **Using Next 16's `proxy.ts` for middleware** — `proxy` always runs on the **Node.js** runtime (it can't be set to edge; exporting `runtime` throws), and `@opennextjs/cloudflare` rejects Node.js middleware at build time (`Node.js middleware is not currently supported`), so the deploy fails *after* a green typecheck/test/build. Keep the edge-runtime **`middleware.ts`** (export `middleware`) instead — it's still supported in Next 16 and is the runtime the Supabase SSR cookie-refresh pattern expects.
- **Running `wrangler secret put` without an interactive terminal** — with no TTY it reads the value from **stdin**, so through a non-interactive shell (a coding agent's bash tool, a `!`-prefixed command, CI without a pipe) it happily uploads an **empty string** and still prints `✨ Success! Uploaded secret`. `wrangler secret list` then shows the name, and `wrangler versions view` shows the binding — so everything *looks* configured while the value is `""`. Code that treats empty as unset (`readEnv`, which requires `length > 0`) takes its unconfigured branch, and you debug a phantom "secret not visible to the Worker" (this is how staging's `/api/twilio/incoming` sat on 503 while production returned 403 on the same commit). Run it in a **real terminal**, or pipe the value (`wrangler secret put NAME --env preview < value.txt`). Distinguishing symptom: an *empty* token yields the unconfigured response (503), a *wrong* one yields the auth failure (403) — so 503-after-setting means empty, not missing.
- **Reading a Worker's HTTP status seconds after `wrangler secret put`** — each put publishes a **new version**, and it takes ~a minute to propagate across colos, so probes flap between the old and new version (staging returned an alternating 403/503 across ten identical requests, which reads as a code bug and isn't one). `wrangler deployments list` showing one version at 100% does **not** mean the edge has caught up. Wait ~60–90s, then probe repeatedly and require a *consistent* result before concluding anything.

## Project Overview

**TaxBack** is a per-trade **CIS tax-refund calculator** for UK construction subcontractors, under the **Quibo** brand. A subcontractor picks their trade, enters one figure (total paid before deductions), and gets a **conservative estimated refund range** plus an optional lead-capture step ("want the exact figure?"). One shared, pure calculation engine powers every trade; each trade is a thin "skin" (headline, copy, brand accent, photo).

**Product shape:** marketing landing + calculator + lead capture, plus optional **document-intake** steps — a bank-statement upload inside the calculator flow and a CIS-document upload reached through a tokenised link (`/upload/[token]`). **No** automated bank feeds, auth, or payments: intake is manual file upload only, and the calculator remains a single-pass estimate — nothing re-derives figures from the uploaded files. Lead persistence is behind a `LeadStore` interface: **Supabase-backed** when configured, falling back to an in-memory stub for local dev/tests.

**Tech stack:**

- **Next.js 16** (App Router, React 19; Turbopack by default) with **TypeScript** (strict)
- **Tailwind CSS v4** (CSS-first `@theme`; no `tailwind.config.js`) with **shadcn/ui — the `base-nova` style on Base UI** (`@base-ui/react`; migrated from Radix/new-york), components owned in `components/ui/`. Base UI uses a `render` prop for polymorphism (not Radix's `asChild`).
- **Cloudflare Workers** via **OpenNext** ([@opennextjs/cloudflare](https://opennext.js.org/cloudflare)) — `wrangler` for preview/deploy
- **Vitest** for unit tests (the calculation engine is fully unit-tested)
- Fonts via `next/font/google` (Space Grotesk display, Inter body)

**Routing model:** two **dynamic segments** — `app/[slug]/page.tsx` (canonical trade page, e.g. `plumber-tax-calculator`) and the nested `app/[slug]/[town]/page.tsx` (town variant, e.g. `plumber-tax-calculator/newcastle`). The App Router can't do a partial dynamic segment (`[trade]-tax-calculator`), so the whole slug is the param and the trade id is parsed from it (`tradeIdFromSlug`). Pages are **dynamically server-rendered with ISR** (`export const revalidate = 300` — re-fetched at most every 5 min), **not** statically prerendered: trade/town content and publish state live in Supabase (read via `lib/content/store.ts`), so publishing a trade or town goes live within minutes with no rebuild. There's no `generateStaticParams`/`dynamicParams = false`; an unknown slug — or a trade/town that isn't published — hits the publish gate and `notFound()`s (404).

## Essential Commands

```bash
# Development
npm run dev          # Next dev server (http://localhost:3000)

# Quality (run before opening a PR)
npm test             # Vitest unit tests (engine)
npm run test:watch   # Vitest in watch mode
npm run test:e2e     # Playwright E2E smoke (Chromium; boots its own dev server, no Supabase)
npm run typecheck    # tsc --noEmit
npm run build        # next build (Turbopack; pages render at request time, not prebuilt)
npm run lint         # biome check . (Biome lint + format; replaced ESLint in #105. `next lint` was removed in Next 16)

# Bank feed (Open Banking)
npm run probe:truelayer  # Prove the connect flow against the TrueLayer SANDBOX (needs credentials
                         # in .dev.vars + port 3000 free). Does NOT enable the feature.

# Lead cohort import (ops) — writes to the CONFIGURED project; point env at quibo-test for dev
# NB don't paste <angle brackets> into zsh — "<file>" is read as input redirection.
# New import (mints a batch row). DRY_RUN=1 previews; refuses to run without provenance args.
npm run import:lead-cohort -- --csv "export.csv" --cohort NAME --platform meta_lead_ads \
  --imported-by you@example.com --consent-statement-file ./wording.txt \
  --consent-statement-source meta_form_definition --yes
# Backfill a cohort whose batch already exists (stamps evidence ids only, no new batch row,
# no wording args — adopt/skip only, an insert aborts):
npm run import:lead-cohort -- --csv "export.csv" --cohort NAME --batch-id UUID --yes

# Cloudflare (OpenNext)
npm run preview      # Build the worker and run it on the Cloudflare runtime locally
npm run deploy       # Build and deploy to Cloudflare Workers
npm run cf-typegen   # Regenerate cloudflare-env.d.ts from wrangler bindings
```

**Node baseline:** see [.nvmrc](.nvmrc). The repo expects a recent Node (≥22).

**Before a PR:** run `npm test`, `npm run typecheck`, and `npm run build`. If you changed anything that affects the Cloudflare runtime (bindings, config, server code), also run `npm run preview` to validate the worker bundle.

**Next.js DevTools MCP (for coding agents):** Next 16 exposes a built-in MCP endpoint at `/_next/mcp` whenever `npm run dev` is running, giving coding agents live access to routes, build/runtime errors, and page metadata. To use it, add the `next-devtools` server to your **local** `.mcp.json` (that file is git-ignored — it also carries Supabase secrets — so each developer adds it themselves), then reconnect your agent:

```json
"next-devtools": { "command": "npx", "args": ["-y", "next-devtools-mcp@latest"] }
```

The tools only work with `npm run dev` running (the `next-devtools-mcp` bridge discovers that dev server's `/_next/mcp`). See the [Next.js MCP guide](https://nextjs.org/docs/app/guides/mcp).

## MCP Servers (`.mcp.json`)

The local `.mcp.json` (git-ignored — it carries Supabase secrets; each developer creates their own) registers **five** servers, not just `next-devtools`:

| Server | What it is | Notes |
| --- | --- | --- |
| `next-devtools` | Live routes / build & runtime errors from the dev server | Needs `npm run dev` running — see above |
| `shadcn` | shadcn/ui registry tools | For adding/inspecting UI primitives. Reads the registries in [components.json](components.json): the stock `@shadcn` registry **plus Shadcn Studio Pro** (`@ss-components`, `@ss-blocks`, `@ss-themes` → premium components/blocks/themes). Studio adds need `EMAIL` + `LICENSE_KEY` in the git-ignored `.env` and `style: "new-york-v4"` (see the design-system rule). Reconnect the server after editing `.mcp.json`/registries so it picks them up. |
| `supabase` | Supabase MCP bound to the **test** project (`jrfyfzmvrepjnlefimwm`) | Default target for schema exploration and SQL work |
| `supabase-live` | Supabase MCP bound to the **LIVE production** project (`symmsokstcriudmhjdna`), started with `--read-only` | ⛔ **Production data — reads only, enforced.** The `--read-only` flag on the `supabase-live` server args (in the git-ignored `.mcp.json`) makes the server itself reject writes/migrations/DDL — this is a mechanism, not just the reads-only rule. When in doubt, work against `supabase` (test). Same mindset as the `RATES_SIGNED_OFF` gate: the dangerous path stays closed by default. |
| `shadcn-studio-mcp` | Shadcn Studio's **own** MCP server (`npx -y shadcn-studio-mcp`) — conversational generation/refinement of Studio blocks, components, and full pages | Distinct from `shadcn`: that one adds registry items via the CLI; this one generates. Auth is the license passed as **trailing args** (`API_KEY=…`, `EMAIL=…`), not env vars. Installed at **project scope** (`.mcp.json`), not `--scope user` as the vendor's default suggests — per the global MCP policy (`~/.claude/MCP.md`) and Shadcn Studio's own per-project docs. Restart the session to load/approve it. Its workflow directives (`/cui` `/iui` `/rui` `/ftc`) are vendored in [.claude/rules/shadcn-studio.md](.claude/rules/shadcn-studio.md) — scoped so they don't override the repo's guardrails. |

## Project Structure

```
quibo-app/
├── app/                  # Next.js App Router
│   ├── layout.tsx        # Root layout: fonts, metadata, viewport themeColor
│   ├── globals.css       # Tailwind v4 @theme + brand design system (CSS vars)
│   ├── page.tsx          # Home: lists all trade calculators
│   ├── [slug]/page.tsx   # Trade landing page — dynamic SSR + 5-min ISR (content from Supabase)
│   ├── [slug]/[town]/page.tsx  # Town variant — same template + region "local block"
│   ├── upload/[token]/page.tsx  # CIS-document upload — resolves a tokenised link, renders the upload form
│   ├── about|contact|privacy|terms/  # Static marketing / legal pages
│   └── api/              # Server routes
│       ├── leads/route.ts            # Persists a captured lead via the LeadStore
│       ├── events/route.ts           # Persists analytics events via the EventStore
│       ├── contact/route.ts          # Persists a contact enquiry
│       ├── cis-documents/link/route.ts    # Ops-only: mints a tokenised CIS upload link
│       ├── cis-documents/submit/route.ts  # Accepts CIS files + encrypted PII, claims the token
│       ├── bank-statements/submit/route.ts # Accepts bank-statement files + batch metadata
│       └── return-declaration/route.ts     # Records a return declaration (endpoint exists; not yet called by the UI)
├── components/           # Reusable UI (Calculator, TrustStrip) + shadcn primitives in ui/
│   ├── bank-statements/  # StatementUploadForm — optional upload step inside the calculator
│   ├── cis-documents/    # CisUploadForm — rendered by the /upload/[token] page
│   └── declaration/      # DeclarationGate — built, NOT mounted anywhere yet
├── config/               # Standalone config / single sources of truth
│   ├── tax-rates.ts      # ALL tax figures & rules (placeholders pending sign-off)
│   ├── trades.ts         # Trade list → drives routes + skins
│   ├── uploads.ts        # Upload limits + CIS token TTL
│   ├── declaration.ts    # Fixed declaration statements + version
│   ├── theme.ts          # Brand colour tokens (derived from material-theme.json)
│   └── material-theme.json  # Material Theme Builder export (provenance)
├── lib/
│   ├── engine/           # Pure calculation engine + types + tests
│   ├── content/store.ts  # Reads published trade/town content from Supabase
│   ├── analytics/track.ts   # Single track(event, payload) abstraction
│   ├── leads/store.ts    # LeadStore interface + Supabase / in-memory implementations
│   ├── cis-documents/store.ts    # Mints/resolves upload tokens; stores files + encrypted PII
│   ├── bank-statements/store.ts  # Stores bank-statement files + batch metadata
│   ├── declarations/store.ts     # DeclarationStore (writes return_declarations)
│   ├── supabase/server.ts   # Service-role Supabase client (server-side only)
│   ├── env.ts            # Typed env-var access
│   └── format.ts         # GBP formatting / money parsing
├── supabase/             # Supabase config + SQL migrations (leads, events, content, uploads…)
├── public/               # Static assets (brandmark.svg)
├── next.config.ts        # Next config (+ OpenNext dev bindings init)
├── open-next.config.ts   # OpenNext Cloudflare config
└── wrangler.jsonc        # Cloudflare Worker config
```

**Where to put things:**

| If you're adding…                          | Put it in…          |
| ------------------------------------------ | ------------------- |
| A new route or layout                      | `app/`              |
| Reusable UI (widget, form, placeholder…)   | `components/`       |
| A new trade                                | `config/trades.ts`  |
| A tax figure, band, rate, or per-trade %   | `config/tax-rates.ts` |
| A brand colour / token                     | `config/theme.ts` + `app/globals.css` |
| Pure domain logic (calculation, parsing)   | `lib/`              |

## Calculation Engine

The engine is **pure, framework-agnostic, and dependency-free** (it imports only the rates config). It runs identically on the server (page render) and the client (live calculator). **It contains no hard-coded tax figures** — every number comes from `config/tax-rates.ts`.

- **Entry point:** [lib/engine/calculator.ts](lib/engine/calculator.ts) `calculateRefund(input)`; types in [lib/engine/types.ts](lib/engine/types.ts).
- **Formula:**
  ```
  profit  = total − expenses
  taxDue  = incomeTax(profit − personalAllowance) + class4NIC(profit)
  refund  = cisDeducted − taxDue
  ```
- **Inputs:** `totalPaidBeforeDeductions` (required); `cisDeducted` (optional, defaults to the standard CIS rate × total); `annualExpenses` (optional, defaults to the trade-average %); `trade`.
- **Output is a RANGE** (`low` / `central` / `high`), never a single figure, always carrying the disclaimer **"Estimate — confirm before you file."** Helpers `applyBands`, `incomeTaxOn`, `class4NicOn`, `expenseRateForTrade` are exported and tested.
- **Tests:** [lib/engine/calculator.test.ts](lib/engine/calculator.test.ts) — hand-computed expected values cover bands, NIC, defaults, overrides, no-refund, sub-allowance, clamping, and invalid input. Add a test alongside any engine change; `npm test` must stay green.

> ⚠️ **Every tax figure is a placeholder pending Aaron's (accountant) sign-off.** Search `TODO(aaron)` in [config/tax-rates.ts](config/tax-rates.ts). Do **not** invent authoritative figures. Until sign-off, all output is an estimate and the UI must say so.

## Trades & Routing

- [config/trades.ts](config/trades.ts) is the single trade list. Each `Trade` has an `id`, a full `slug` (`<trade>-tax-calculator`), display copy (`headline`, `subhead`, `plural`), a brand `accent` (`amber` | `pink` | `green`), and `photoAlt`. Helpers: `getTradeBySlug`, `getTradeById`, `allTradeSlugs`.
- Add a trade here and its page is served automatically (dynamic SSR + ISR) once the matching `trades` row is published in Supabase. The `id` is also the lookup key into `TRADE_EXPENSE_RATES` in `tax-rates.ts` — keep them in sync.

## Design System and Styling

**shadcn/ui `base-nova` (Base UI) + Tailwind v4** themed to the Quibo brand. The theme structure (radius `0.625` + extended `--radius-*` scale, `@theme inline` map, `--sidebar-*`/`--chart-*` tokens, `shadcn/tailwind.css` base) comes from the base-nova preset; the **colours are ours** — single brand hue amber `#F7B135` mapped to `primary`, no per-trade accents; style with semantic tokens + `cn()`, not raw hex. Tokens live in [app/globals.css](app/globals.css) mirrored by [config/theme.ts](config/theme.ts) (change a colour in **both**). The amber→pink logo gradient is the one custom flourish (`--brand-gradient`, `.tb-mark`, `.tb-glow`). **Dark mode is admin-only** — scoped to a `.dark` wrapper in the admin shell (see below); the marketing site is light-only.

> Full detail (brand hue, tokens, surfaces, gradient) → [.claude/rules/design-system.md](.claude/rules/design-system.md).

## Analytics & Events

All analytics flow through one abstraction: [lib/analytics/track.ts](lib/analytics/track.ts) `track(event, payload, context)`, POSTed fire-and-forget to [app/api/events/route.ts](app/api/events/route.ts) and persisted to the server-only `events` table via the `EventStore` (swap providers via the `Tracker` interface + `setTracker()`). Events: **`calc_done`** (result shown), **`calc_vat_gate`** (£90k gate blocks the calc), **`lead_captured`** (capture succeeds); `?ref=` is threaded into `lead_captured` + the lead. There is **no case-shaped record** — calculator figures live only in the `calc_done` payload, not in `leads`.

> Per-event payload fields and the full rationale → [.claude/rules/analytics-events.md](.claude/rules/analytics-events.md).

## Lead Capture

Persistence is behind [lib/leads/store.ts](lib/leads/store.ts) `LeadStore`. `getLeadStore()` (server-side) returns the right implementation: a `SupabaseLeadStore` (inserts into the `leads` table via the service-role client) when Supabase is configured, otherwise the `memoryLeadStore` in-memory stub for local dev/tests — call sites never branch on the implementation. Both require `consent`. The capture form POSTs to [app/api/leads/route.ts](app/api/leads/route.ts), which calls `getLeadStore().save()`. The capture step lives in [components/Calculator.tsx](components/Calculator.tsx) (the three "screens" — landing widget, inputs+result, capture — are steps within that one client component). Schema lives in [supabase/migrations/](supabase/migrations/); see [docs/deployment.md](docs/deployment.md) for the live/test project setup.

### Consent provenance (how consent was obtained, not just that it was)

`consent = true` on its own can't be defended — UK GDPR Art. 7(1) requires showing **who, when, what they were shown, and how**. Note that **every** production lead so far is an *import* (all 28 quibo-live rows are the `Quibo_UK_First20_Leads` Meta cohort; the calculator's own capture step has produced zero live rows), so this is the normal path, not an edge case.

- **`leads.consent_method`** — `web_form` | `meta_lead_form`, CHECK-constrained and mirrored by [lib/leads/consent-method.ts](lib/leads/consent-method.ts) (**change both**). **Server-determined and never read from a request body**: `/api/leads` hardcodes `web_form`, so a caller can't claim its consent came from a lead-ads form it never saw. Plus `consent_evidence_ref` (the platform's own per-lead id — **uniquely indexed where non-null, which is what makes re-importing idempotent**), `consent_statement_version`, and `import_batch_id`.
- **`lead_import_batches`** — cohort-level provenance recorded **once per import**: form/campaign ids, the **verbatim** consent wording, export filename + SHA-256, `imported_by`, `row_count`. **Append-only (trigger-enforced)** and RLS-on/no-policies like every other table; a correction is a new row via `supersedes_batch_id`, never an edit. `consent_statement` is nullable *only* alongside `consent_statement_source = 'not_captured'` (CHECK-paired) — so an absence can never be dressed up as verbatim evidence.
- **Imports go through [scripts/import-lead-cohort.ts](scripts/import-lead-cohort.ts)** (`npm run import:lead-cohort`, `tsx`), which **refuses to run without the provenance arguments** — that refusal is the fix-at-cause, since the First-20 cohort was imported by ad-hoc SQL and that's exactly how 28 rows ended up unattributable. It also requires `--yes` for a real write and prints the target host first. Idempotent: skip / **adopt** (stamp an existing pre-provenance row) / insert. **`--batch-id` backfills into an existing batch** instead of minting one — that's the mode for the historical First-20 rows, which already have a batch and need only their evidence ids; it takes no wording args (the batch is append-only, so restating wording means a *superseding* row) and aborts on an insert, since the batch's `row_count` couldn't be corrected. Mapping is pure + tested in [lib/leads/cohort-import.ts](lib/leads/cohort-import.ts) (with [lib/csv/parse.ts](lib/csv/parse.ts) — the export has quoted fields with **embedded newlines**, so a naive split shears rows).
- **Web wording is versioned** in [config/consent-statements.ts](config/consent-statements.ts) (distinct from [config/consent.ts](config/consent.ts), which is cookie/PECR). Our copy lives in git so a version key suffices; a third-party form can't be re-read historically, so imports snapshot bytes instead. The interim wording still awaits legal sign-off — **bump the version, don't edit the text in place**.
- Read it at `/admin/lead-imports` and on the lead detail's **Consent & provenance** card.
- **Known limit, deliberately recorded rather than papered over:** the First-20 batch is `not_captured`. The export has no consent column at all, and the form is already named `-updated` with no version history, so the wording those leads saw isn't recoverable.
- **Not built:** consent **withdrawal**. The privacy page promises "withdraw your consent at any time" and there is no mechanism — see [docs/consent-withdrawal.md](docs/consent-withdrawal.md).

## Document Intake

Two upload paths — an optional bank-statement step inside [components/Calculator.tsx](components/Calculator.tsx) and a tokenised CIS-document page at [app/upload/[token]/page.tsx](app/upload/%5Btoken%5D/page.tsx) — hand source documents over as **files + metadata only**: nothing parses, recomputes, or feeds back into the estimate. Files land in **private** Supabase Storage buckets; backing tables have RLS on with no policies (service-role only). A return-declaration gate is built but **not mounted**. **Not built:** no compute/parse/second-check engine and no export to Aaron — collection + storage only.

> Full flows, endpoints, stores, and the not-built scope → [.claude/rules/document-intake.md](.claude/rules/document-intake.md).

## HMRC MTD ITSA — sandbox de-risking only (NOT an integration)

[hmrc-sandbox-test/](hmrc-sandbox-test/) is a **standalone** project (its own `package.json`, run with `tsx`) that probes the HMRC **sandbox** at `test-api.service.hmrc.gov.uk`. It is **not** wired into the app and adds no HMRC dependency to `quibo-app` — the app's HMRC surface stays entirely offline/paper (fill the official SA100/SA103S PDFs; the subbie files). Nothing here submits anything to HMRC.

- **What it answers:** can we read a subcontractor's data out of MTD ITSA — and is a failure "not subscribed" or "no data"? Those look alike, so `classify()` separates them: `403 RESOURCE_FORBIDDEN` = the app isn't subscribed in the Developer Hub; `404 MATCHING_RESOURCE_NOT_FOUND` **with** `X-CorrelationId` = the MTD service said "no data", which is a **pass**; the same 404 **without** it = the gateway rejected the path/`Accept` version.
- **Two OAuth flows, not interchangeable.** `client_credentials` gives an *application*-restricted token (Hello World, Create Test User, the fraud-prevention validator). Every **MTD ITSA endpoint is user-restricted** and needs the *authorization-code* grant — browser redirect, test-user sign-in, registered redirect URI. Using the first where the second is required returns `401 INCORRECT_ACCESS_TOKEN_TYPE`.
- **Fraud-prevention headers are a legal requirement** on every MTD IT call, and HMRC audits their **authenticity** for production approval. A CLI cannot honestly produce most of them, so each header carries a typed `provenance` (`browser`/`server`/`synthetic`) and every fabricated value is marked `// SYNTHETIC:` — `grep -rn SYNTHETIC hmrc-sandbox-test/lib/fraud-headers.ts`. **A `VALID_HEADERS` verdict means the format is right, not that the values are true.** Never lift that module into production unchanged.
- **Fully proven** as of 27 Jul 2026 — steps [1]–[11] return `ACCESS: PROVEN` (exit 0). The portal prerequisites (Business Details **v2.0** + CIS Deductions **v3.0** subscriptions, registered redirect URI) are all in place.
- **Most relevant API:** [CIS Deductions (MTD) v3.0](https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/cis-deductions-api/3.0) returns the deductions contractors already reported for a subcontractor — the input Quibo currently collects by manual statement upload. **Spiked and DEFERRED** — see [docs/hmrc-cis-deductions-api.md](docs/hmrc-cis-deductions-api.md).
- **Every MTD ITSA endpoint requires the taxpayer to be enrolled in MTD for Income Tax.** A non-enrolled test user completes OAuth *successfully*, receives full `read:self-assessment write:self-assessment` scope, and is only then refused `403 CLIENT_OR_AGENT_NOT_AUTHORISED` at the data call — so there is **no cheap eligibility pre-check**. MTD IT is mandated >£50k (Apr 2026), >£30k (Apr 2027), >£20k (Apr 2028); today that is **1 of 28 quibo-live leads**, and ~29% never qualify. The manual CIS upload therefore stays permanently.

## Billing (Stripe) — paid "test 2" cohort only

A **flat one-off fee** charged when the subbie files, via a saved-card mandate. **First-20 stays free** — the charge path can never fire for it. Everything is **TEST MODE only** until live keys are wired by hand; the live account/entity/bank setup happens outside the repo.

- **Config gate** — [config/billing.ts](config/billing.ts): `BILLING_ENABLED` (defaults **false**; one-line flip to go live, mirrors `RATES_SIGNED_OFF`), `QUIBO_FEE_AMOUNT` (pence, **placeholder** — pricing not final), `QUIBO_FEE_CURRENCY`, `PAID_COHORT = "test-2"`, and `isBillingEligible(cohort)` — the authoritative default-closed gate (`BILLING_ENABLED && cohort === PAID_COHORT`). **Never store the fee in Supabase.** The refund-guarantee / money-back promise is deliberately **not built** (pending Aaron's wording), only commented.
- **Two-step flow.** Mandate: [lib/billing/mandate.ts](lib/billing/mandate.ts) `createMandate()` creates a Stripe Customer + SetupIntent (`usage: off_session`) and returns `{ clientSecret, customerId, paymentId, publishableKey }`. Charge: [lib/billing/charge.ts](lib/billing/charge.ts) `chargeFilingFee()` creates an off-session, `confirm: true` PaymentIntent with a **stable idempotency key** (`filing-fee-<paymentId>`), returns `{ status, paymentIntentId }`, and **never throws on a declined card** (returns `failed`). Both are double-gated by `isBillingEligible`.
- **Persistence** — [lib/billing/store.ts](lib/billing/store.ts) `PaymentStore` (Supabase + in-memory stub, chosen by `getPaymentStore()`), writing the `payments` table via the service-role client (explicit column inserts; RLS on, no policies; anon/authenticated grants revoked). **Stores only Stripe id references — never card data.** Client: [lib/stripe/server.ts](lib/stripe/server.ts) `getStripe()` (fetch HTTP client for Workers; `null` when unconfigured). Keys in [lib/env.ts](lib/env.ts): `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` (secrets) + `STRIPE_PUBLISHABLE_KEY` (non-secret).
- **Routes** — `POST /api/billing/setup-intent` (mandate), `POST /api/billing/charge` (hard-gated by `isBillingEligible`), `POST /api/stripe/webhook` (signature-verified with `constructEventAsync` + SubtleCrypto — required on Workers; handles `payment_intent.succeeded` / `.payment_failed`).
- **Built but NOT mounted** — [components/billing/CardMandateForm.tsx](components/billing/CardMandateForm.tsx) (Stripe Elements card capture) and the charge route are imported by nothing (like `DeclarationGate`). Wiring them into a cohort-aware filing flow is a later task — deliberately not done so First-20 can't be charged.

## Bank feed (UK Open Banking / TrueLayer) — built, default OFF

A **single attended pull** of up to 24 months of transactions at connect time, then nothing — no background refresh, no 90-day consent renewal, no token-refresh scheduling. If you find yourself adding any of those, re-read the header block in [config/bank-feed.ts](config/bank-feed.ts). The flow is **built end-to-end** (ops mints a link → `/connect/[token]` → consent → attended pull → persisted) but **dark in every environment**, and nothing in the customer journey links to it. The manual bank-statement upload remains the shipping intake path.

- **Two gates, deliberately separate.** `BANK_FEED_ENABLED` in [config/bank-feed.ts](config/bank-feed.ts) is the **product** gate — defaults **false** (one-line flip, mirrors `BILLING_ENABLED`), stays false until TrueLayer confirms the data-recipient model **in writing** ([docs/bank-feed-application-pack.md](docs/bank-feed-application-pack.md), Steps 3 and 6), and drives `isBankFeedEnabled()` → `getBankFeedProvider()`. `areBankFeedRoutesEnabled({hasCredentials, sandbox, provingOverride})` is the narrower **routes** gate → `getBankFeedProviderForRoutes()`, which every `/api/bank-feed/*` handler uses: open when the product gate is on **or** when this is a sandbox environment with `BANK_FEED_SANDBOX_ROUTES_ENABLED="true"`. Without the second gate the flow is **unprovable** — all three routes 404 everywhere, including the sandbox they were built against. The `sandbox &&` term is the safety property: the override is **inert against live TrueLayer**, so proving the plumbing can never become a back door to real customer bank data.
- **Three-file split, deliberate.** [truelayer-protocol.ts](lib/bank-feed/truelayer-protocol.ts) = pure URLs/scopes/lookback/mapping; [truelayer-transport.ts](lib/bank-feed/truelayer-transport.ts) = the `fetch` calls, credentials passed as args; [truelayer.ts](lib/bank-feed/truelayer.ts) = `server-only`, reads env, binds creds to the transport. The first two are importable outside Next, which is what lets the sandbox probe exercise the **real** code path rather than a copy. `offline_access` is deliberately **not** requested.
- **Proving it** — `npm run probe:truelayer` ([scripts/truelayer-sandbox-probe.mts](scripts/truelayer-sandbox-probe.mts)) runs the whole flow against the TrueLayer **sandbox** (consent link → local callback with `state` check → token exchange → accounts → transactions) and prints the history depth each account actually returned. It bypasses `getBankFeedProvider()` **on purpose** so a green run can never be mistaken for — or cause — a go-live, and it refuses to run when `TRUELAYER_ENVIRONMENT=live`. Runbook: [docs/bank-feed-sandbox-proof.md](docs/bank-feed-sandbox-proof.md).
- **Redirect URI is one constant** — `BANK_FEED_CALLBACK_PATH` (`/api/bank-feed/callback`), so the URI registered in TrueLayer Console, the consent link and the token exchange match by construction (TrueLayer rejects a mismatch of even a trailing slash). Same reasoning as [lib/whatsapp/webhook-url.ts](lib/whatsapp/webhook-url.ts).
- **Routes** — `POST /api/bank-feed/link` (ops-only, Bearer `CIS_OPS_TOKEN`) mints a connect link for a lead; `GET /api/bank-feed/start?token=` validates it, mints a **short-lived** OAuth state (`OAUTH_STATE_TTL_MINUTES`, deliberately NOT the days-long `CONNECT_LINK_TTL_HOURS` link token) and 302s to consent; `GET /api/bank-feed/callback` claims the state **atomically in SQL** (`claim_bank_feed_state` — a replayed callback loses the race, which is why it is not re-implemented in TS), does the pull inline while the customer is present, persists via [lib/bank-feed/store.ts](lib/bank-feed/store.ts), and redirects to `/connect/result`. The access token is never persisted or logged.
- Env in [lib/env.ts](lib/env.ts): `TRUELAYER_CLIENT_SECRET` (secret) + `TRUELAYER_CLIENT_ID` / `TRUELAYER_ENVIRONMENT` / `BANK_FEED_SANDBOX_ROUTES_ENABLED` (non-secret; `TRUELAYER_ENVIRONMENT` absent ⇒ **sandbox**, the safe direction). `BASE_URL` must be set for `/start` — the redirect URI has to be absolute and pre-registered in Console.

## Admin Dashboard (internal) — feature-flagged, default OFF

An **internal, staff-only** dashboard (v1) behind Supabase magic-link auth. **Off by default** and it cannot affect the live customer app until enabled: the gate `ADMIN_DASHBOARD_ENABLED` in [config/admin.ts](config/admin.ts) defaults **false** (one-line flip, mirrors `BILLING_ENABLED`), and the `middleware.ts` matcher is scoped to `/login`, `/admin`, `/dashboard`, `/api/admin/*` only — customer routes are never touched. When off, those routes `notFound()`. (Edge-runtime `middleware.ts`, **not** Next 16's Node-only `proxy.ts` — OpenNext/Workers rejects Node.js middleware.)

- **Auth** — magic-link / email OTP only (no passwords). New `@supabase/ssr` cookie clients ([lib/supabase/auth-server.ts](lib/supabase/auth-server.ts), [lib/supabase/auth-browser.ts](lib/supabase/auth-browser.ts)) handle **identity only**; **all PII/table reads still go through the service-role client** ([lib/supabase/server.ts](lib/supabase/server.ts)) on the server. Url + anon key are read at runtime (`SUPABASE_ANON_KEY`) and threaded to the browser via a server prop — no `NEXT_PUBLIC_` (same reason as `STRIPE_PUBLISHABLE_KEY`). Role/routing + the impersonation "acting-as" seam live in [lib/admin/session.ts](lib/admin/session.ts); `admin → /admin`, else `/dashboard` (placeholder for the future user dashboard). [app/auth/callback/route.ts](app/auth/callback/route.ts) is the single sign-in completion surface and redeems **two** credential shapes: a PKCE `code` (`exchangeCodeForSession`, from the login form — needs the `code_verifier` cookie, so same-browser only) **or** `token_hash` + `type` (`verifyOtp`, from an admin-minted login link — needs no verifier, which is what lets a *different* person on a *different* machine redeem it). `type` is allow-listed to `magiclink` because `EmailOtpType` is structurally just `string`. Both branches share one `signed_in` audit write, which is why there's no separate `/auth/confirm`.
- **Auth emails (branded)** — the auth emails (magic link, invite, email change, reauthentication) are branded HTML built with react-email in [emails/](emails/), rendered to [supabase/email-templates/](supabase/email-templates/) and pushed to Supabase via [scripts/push-email-templates.mjs](scripts/push-email-templates.mjs) (`npm run render:emails`, then `npm run push:email-templates -- --test|--live`). They're **Supabase config, not app runtime**; the logo is a hosted PNG ([public/brandmark-email.png](public/brandmark-email.png), `npm run export:brandmark`). See [docs/deployment.md](docs/deployment.md).
- **Role model** — `profiles` table (id FK `auth.users`, `role app_role` enum, `invited_by`, `display_name`, `avatar_url`), RLS on / **no policies** like every other table; role read via the service role, never a client claim. A `handle_new_user` trigger auto-creates a `user`-role profile on signup (id + email only — it does **not** seed a name). Seed/promote admins with `npm run seed:admins -- <email> …` ([scripts/seed-admins.mjs](scripts/seed-admins.mjs)); admins self-serve invite others from `/admin/admins` (`POST /api/admin/invite`). Invites collect an **email only** — the name is self-serve, not set for you.
- **Login links (email-independent recovery)** — every other route to a session depends on an email *arriving*, so a spam filter or SMTP rate limit locks a colleague out with no recovery but hand-running `seed-admins`. A row action on `/admin/admins` ([components/admin/LoginLinkButton.tsx](components/admin/LoginLinkButton.tsx) → `POST /api/admin/login-link`) mints a single-use link to hand over out-of-band. **Keyed by profile *id*, never an email** — `generateLink` *creates* the account when the address has none, so an email-taking variant would be an account-provisioning backdoor; [lib/admin/admins.ts](lib/admin/admins.ts) `createLoginLink()` reads the address off the existing `profiles` row, and holds that invariant so a second caller can't skip it. Built from `properties.hashed_token`, **not** the returned `action_link` (which completes via Supabase's own `/auth/v1/verify` and returns tokens in a URL *fragment* a server route can't read). **Lifetime isn't ours** — `generateLink` takes no expiry, so it's the project's `mailer_otp_exp` (1h default); there is deliberately no TTL constant in `config/`. Single use is enforced by GoTrue consuming the token. The UI **shows** the URL in a read-only field (a deliberate departure from `FileLink`'s never-in-the-DOM rule — you're about to paste it to a colleague), mitigated by keeping it in client state only, never a server-rendered prop; it never *opens* the link, which would spend the token and replace the admin's own session.
- **Upload links (CIS intake, from the lead page)** — minting a CIS upload link was **curl-only**: `POST /api/cis-documents/link` behind the shared `CIS_OPS_TOKEN` secret, recipe in that route's header. So the everyday First-20 step ("send this subbie a link to upload their statements") needed a terminal, a copy of a production secret and a hand-typed lead UUID. An action in the lead detail's **CIS documents** card ([components/admin/UploadLinkButton.tsx](components/admin/UploadLinkButton.tsx) → `POST /api/admin/cis-documents/link`) now mints it in place, through the **same** store method (`getCisDocumentStore().createUploadLink()`), so token shape, the 14-day `UPLOAD_TOKEN_TTL_HOURS` and the BASE_URL-or-refuse rule can't drift between the two doors. **The ops endpoint stays** — it's session-independent, so it still works when the dashboard is dark; this is a second, better-attributed door, not a replacement. **Fail-closed** like `file-url`/`login-link` (below): the link authorises submitting a subbie's UTR, NI number, DOB, address and statements for 14 days, so no audit row ⇒ no link. The UI **shows** the URL in a read-only field (same departure from `FileLink`'s never-in-the-DOM rule, kept to client state only) and never *opens* it — that's the customer's form. Routes branch on a new `reason` discriminant on `CreateLinkResult` ([lib/cis-documents/store.ts](lib/cis-documents/store.ts)), never on the human `error` prose, which gets reworded. **Revocation is NOT built:** nothing dedupes unspent tokens, so each mint leaves another live capability until it expires or is used — the card shows the outstanding count ("1 live link") so the choice is visible rather than papered over.
- **Profile (self-serve)** — an admin sets their own `display_name` + `avatar_url` at [/admin/profile](app/admin/profile/page.tsx) ([components/admin/ProfileForm.tsx](components/admin/ProfileForm.tsx) → `PATCH /api/admin/profile`), reached from the sidebar **account menu**, not the nav body (`ADMIN_NAV_ACCOUNT` in [lib/admin/nav.ts](lib/admin/nav.ts) — listed there so the breadcrumb still resolves). The route has **no target-user parameter**: the row written is always the session's, so there is no "edit someone else's profile" path to guard. Validation is pure + tested in [lib/admin/profile-fields.ts](lib/admin/profile-fields.ts) — name ≤ 80 chars and no control characters, avatar must be an **https** URL (a `javascript:`/`data:` src would render attacker-chosen content; `http:` is mixed content). Length limits are mirrored by CHECK constraints — change **both**. Avatars render via `next/image` **`unoptimized`**: the default loader validates the host against `images.remotePatterns`, and wildcarding that for arbitrary avatar hosts would make the Worker's `/_next/image` an open image proxy (a plain `<img>` isn't an option — Biome's `performance/noImgElement` rejects it). Edits are audited as `profile_updated`, recording **which fields changed, never their values**.
- **Shell + theming** — base-nova sidebar that **collapses to icons** ([components/admin/AppSidebar.tsx](components/admin/AppSidebar.tsx)): brandmark + "Quibo", primary links + a collapsible **Records** submenu, and a footer **account menu** (current user → theme switch + **Log out**, via `POST /auth/signout`). Admin-only **light/dark** toggle ([components/admin/AdminThemeProvider.tsx](components/admin/AdminThemeProvider.tsx)) applies a `.dark` class to the admin wrapper only. Layout: [app/admin/layout.tsx](app/admin/layout.tsx) (`SidebarProvider` + `SidebarInset`).
- **Command palette (⌘K)** — one keyboard entry point for the whole dashboard, mounted in the shell header ([components/admin/CommandPalette.tsx](components/admin/CommandPalette.tsx), primitive [components/ui/command.tsx](components/ui/command.tsx) — cmdk inside the repo's Base UI Dialog, adapted so it needs no `input-group`). Jumps to any destination, runs two actions (switch theme, log out), and searches **leads + contact enquiries + WhatsApp contacts** together via `GET /api/admin/search`. Destinations are **derived from [lib/admin/nav.ts](lib/admin/nav.ts)**, so a new nav link is typeable for free; a second hand-kept list would drift silently. Notes:
  - **No `or=(...)` filter is ever built from the search term.** PostgREST's `or` is a comma/paren grammar, so interpolating user input into it is filter injection — instead every column gets its own `.ilike()` and [lib/admin/search.ts](lib/admin/search.ts) merges the sets in JS. LIKE metacharacters are escaped in [lib/admin/search-query.ts](lib/admin/search-query.ts) (pure + tested), which also drops `*` — PostgREST rewrites `*` to `%` *before* Postgres sees the pattern, so a backslash can't protect it.
  - **The WhatsApp query pins direction to the customer's side** (`inbound.from_number` / `outbound.to_number`, the rule `customerNumber()` already encodes). Matching both columns regardless of direction would make a search for **our own Twilio number** return the entire inbox. This source is the only one that finds a number with **no lead row**.
  - **Deliberately not audited** — `lib/admin/audit.ts`'s rule is that ordinary reads aren't logged, and this discloses strictly less than the leads table already renders unlogged. Bulk *extraction* stays audited; if the palette ever gains an export, that export gets a row.
  - **Known limit:** `leads.mobile` is free text, so a stored `07911 123456` won't `ilike`-match a typed `+447911123456` (both patterns are tried; spacing still defeats it). WhatsApp is the reliable phone index — Twilio stores E.164.
  - Enquiries have no detail page, so a result lands on `/admin/contact-enquiries?q=<term>` — `DataTableClient` gained an `initialSearch` prop seeding its existing global filter, which makes **every** table's filter linkable.
- **Overview = action queue + funnel** ([app/admin/page.tsx](app/admin/page.tsx), a thin renderer over `getOverview()` in [lib/admin/overview.ts](lib/admin/overview.ts)). It answers two questions — "what needs doing now" and "where do leads fall out" — instead of the seven row-count tiles it replaced (those survive as a compact strip at the foot, [components/admin/RecordsStrip.tsx](components/admin/RecordsStrip.tsx)). Both halves are **read-only aggregation over existing tables**: no migration, no new route, no new write path, so no new audit surface.
  - **The funnel counts artefacts, not `leads.status`** ([lib/admin/funnel.ts](lib/admin/funnel.ts), pure + tested) — a submitted CIS doc ∪ a bank-statement batch, a `return_declarations` row, a **`succeeded`** payment (a saved mandate is not money). Only **Filed** reads status (`filed | refund_received`), because no artefact records filing, and the UI labels that stage "from recorded status". This deliberately diverges from the plan the backlog sketched: status is maintained by hand and lags reality — at the time of building, all 23 quibo-test leads sat at `new` while 5 had uploaded statements and 4 had declared, so a status-derived funnel would have reported 0% conversion with the evidence sitting in the database.
  - **Two properties that look like bugs and are not:** conversion is a **ratio of adjacent stage counts, not cohort retention** (a lead can declare without ever uploading — 2 do on quibo-test), and **monotonicity is not enforced**, so a later stage may exceed an earlier one and show >100%. Bars scale against the largest stage rather than clamping, because hiding the anomaly would make a data problem look like a healthy funnel. `null` (table unreadable) stays distinct from `0` throughout — collapsing them would invent conversion rates.
  - **The queue is objective and oldest-first** ([lib/admin/action-queue.ts](lib/admin/action-queue.ts), pure + tested): unanswered inbound WhatsApp (carrying the 24h-window flag, since a closed window needs a template that isn't built), failed payments (surfacing the decline code, which is PII-free), **docs in but status not advanced** — the item that repairs the funnel's own bookkeeping — and no docs after `STALE_DOCS_DAYS` (7, a strict `>` so it doesn't fire on the boundary day). Empty groups are dropped rather than rendered as zeros. **Deliberately omitted:** an unassigned-leads group (all 23 are unassigned, so it would be pure noise until owners are routinely set).
  - **`dead` is the trap to remember:** it sits **last** in `LEAD_STATUSES` (index 7, *after* `refund_received`) because that array is pipeline-first with the side-exit appended, so any bare `indexOf(status) >= n` progression test scores a dead lead as fully progressed — and inverted, as early-stage drift worth chasing forever. Both the funnel and the queue exclude it explicitly; see `TERMINAL_LEAD_STATUSES` / `isBeforeDocsReceived`.
- **Record views** — paginated tables for leads, cis_documents, bank_statement_uploads, payments, return_declarations, contact_enquiries, admin_audit_log (config in [lib/admin/tables.ts](lib/admin/tables.ts), data layer [lib/admin/data.ts](lib/admin/data.ts)); read-only apart from the lead workflow controls below. Lead detail ([app/admin/leads/[id]/page.tsx](app/admin/leads/%5Bid%5D/page.tsx)) joins a lead to its docs/uploads/payments/declarations/events + WhatsApp thread + audit trail. **CIS `utr_encrypted`/`ni_encrypted` are shown only as "provided/not" — never decrypted.** Files open via **short-lived (60s) signed URLs** minted server-side (`POST /api/admin/file-url`, buckets `cis-statements` / `bank-statements`). Each table exports the **current view** (filtered + sorted rows, visible columns, all pages) to CSV client-side — serialisation in [lib/admin/csv.ts](lib/admin/csv.ts), which deliberately diverges from the on-screen [format-cell.tsx](lib/admin/format-cell.tsx): full ids not `abc12345…`, blank not `—`, sortable `YYYY-MM-DD` dates, bare decimals (no `£`) so spreadsheets read numbers as numbers, and a `'` guard on formula-like values (**CSV injection** — a lead controls their own `name`). The serialise + download needs no server round-trip (the rows are already in the browser), but each export then reports itself to the audit trail via `POST /api/admin/export-log` — **the only route whose sole job is to log**. Best-effort and **self-reported**: the row count comes from the browser and can't be verified server-side, and unlike `file-url` a logging failure does **not** withhold the file (every row is already on screen, so blocking the download would protect nothing). Body validation is allow-listed in [lib/admin/export-audit.ts](lib/admin/export-audit.ts) — unknown table ⇒ 400, column keys narrowed to the view's own, and **the search term is never sent** (only whether one was active), since it could itself be a customer's email.
- **Lead workflow state** — `leads.status` (pipeline stage: `new → contacted → docs_requested → docs_received → ready_to_file → filed → refund_received`, plus `dead`; CHECK-constrained in SQL, mirrored by [lib/admin/lead-status.ts](lib/admin/lead-status.ts) — change **both**), `leads.assigned_to` (FK `profiles`), and an **append-only** `lead_notes` table (RLS on / no policies, like every other table). The Workflow card on the lead detail ([components/admin/LeadWorkflowCard.tsx](components/admin/LeadWorkflowCard.tsx) + [components/admin/LeadNotes.tsx](components/admin/LeadNotes.tsx)) auto-saves status/owner via `PATCH /api/admin/leads/[id]` and appends notes via `POST /api/admin/leads/[id]/notes`. A **status change also writes a `status_change` note**, so "who moved this to filed" is answerable without an audit log. Invariants (known stage; assignee must be an admin) live in [lib/admin/lead-workflow.ts](lib/admin/lead-workflow.ts), not the routes, so a second caller can't bypass them. Owner/author names resolve through **one precedence chain** in [lib/admin/display-name.ts](lib/admin/display-name.ts) — `display_name` → email local-part → short id — used by **every** staff-facing surface (sidebar, `/admin/admins`, owner picker, note authors, `/dashboard`, both audit surfaces). Its `NamedProfile` fields are **snake_case on purpose**, so a `ProfileRow` can be passed straight in; a camelCase `displayName` would leave rows structurally assignable but silently nameless. Keep `display_name` in `listProfiles()`'s select for the same reason. The audit log isn't an exception to the chain but an **extension of it**: it denormalises `actor_email` at write time, and that becomes the chain's *last* step, so a row still names its actor after the profile is deleted. Status + Owner also show as columns on the leads table (`profileLabels` on the `TableView` resolves the FK to a flat string so the client table can still sort/filter it; `ProfileLabelSpec` lives in `display-name.ts`, not `tables.ts`, so that module keeps its no-imports promise). A view's `profileLabels.column`/`fallback` **must** appear in its `select` or every label silently renders `—` — pinned by [lib/admin/tables.test.ts](lib/admin/tables.test.ts). There is **no edit or delete** for notes. Attribution beyond the notes timeline now lives in the audit log below.
- **WhatsApp inbox + live reply** — `whatsapp_messages` table (RLS on, no policies), backfilled from the **Twilio API** (full history, not the Sheet) by [scripts/backfill-whatsapp.mjs](scripts/backfill-whatsapp.mjs) (`npm run backfill:whatsapp`; `DRY_RUN=1`). Idempotent (upsert on unique `twilio_sid`); matches to leads by E.164 phone ([lib/admin/phone.ts](lib/admin/phone.ts), unit-tested). Incoming messages also arrive **in real time** via the signature-verified webhook `POST /api/twilio/incoming` ([app/api/twilio/incoming/route.ts](app/api/twilio/incoming/route.ts), [lib/whatsapp/incoming.ts](lib/whatsapp/incoming.ts)) — same idempotent upsert + E.164 lead-match, `X-Twilio-Signature` checked via SubtleCrypto (Workers-safe, like the Stripe webhook); wire Twilio's **"A message comes in"** to it per [docs/deployment.md](docs/deployment.md). The inbox ([app/admin/whatsapp/page.tsx](app/admin/whatsapp/page.tsx)) groups messages by contact ([lib/whatsapp/thread.ts](lib/whatsapp/thread.ts), pure + tested) and **sends real replies** via `POST /api/admin/whatsapp/send` → Twilio REST (fetch, Workers-safe; [lib/whatsapp/send.ts](lib/whatsapp/send.ts)), **guarded by the 24h customer-service window** (outside it, a template is required — not built) + a send confirm. Each send also sets a per-message `StatusCallback` → `POST /api/twilio/status` ([app/api/twilio/status/route.ts](app/api/twilio/status/route.ts), [lib/whatsapp/status.ts](lib/whatsapp/status.ts)), which **updates that row's `status` only** so outbound messages progress past `queued` to `delivered`/`failed` (this is how a UK SMS geo-permission block becomes visible). Both webhook URLs come from one builder ([lib/whatsapp/webhook-url.ts](lib/whatsapp/webhook-url.ts)) so the URL Twilio signs is by construction the URL we hash. Env: `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` (secrets) + `TWILIO_WHATSAPP_FROM` (`whatsapp:+E164`) + `BASE_URL`. **One shared Twilio account, one number per environment** — production `+447728327316`, staging `+447414145403` — so the SID/token secrets match across envs and only the `TWILIO_WHATSAPP_FROM` / `TWILIO_SMS_FROM` vars differ (each env's number + WhatsApp Sender points its inbound webhook at that env's URL; see [docs/deployment.md](docs/deployment.md)).
- **Admin action audit log** — an **append-only** `admin_audit_log` table (RLS on / no policies) written by one helper, [lib/admin/audit.ts](lib/admin/audit.ts) `logAdminAction()`, from **all 12** handlers: the 9 mutating/minting `/api/admin/*` routes, the log-only `POST /api/admin/export-log`, plus `signed_in` / `signed_out` on the two `/auth/*` routes. Actions: `file_opened`, `message_sent`, `admin_invited`, `admin_role_changed`, `profile_updated`, `lead_status_changed`, `lead_owner_changed`, `lead_note_added`, `table_exported`, `signed_in`, `signed_out`, `login_link_generated`, `upload_link_generated`; `outcome` is `success | denied | failed`, so guard refusals (24h window, self-demotion, last-admin) are recorded too. Read at `/admin/audit` (a `TABLE_VIEWS` entry) and as an **Audit trail** card on the lead detail — that card is the only place an **owner reassignment** shows up, since the notes timeline records status moves only. Both surfaces resolve the actor to a **display name**, falling back to the denormalised `actor_email` when `actor_id` matches no live profile (the FK-less design means a deleted admin must still be named, not `—`). `/admin/audit` additionally keeps **Actor email** as its own column: `display_name` is self-chosen and **not unique**, so on an audit trail the email stays the unambiguous ground truth.
  - **`logAdminAction()` never throws** — it returns a boolean and uses the *nullable* `getServiceSupabase()`, so a logging failure can't turn a working mutation into a 500. **Three routes are fail-closed**, all because they hand back a credential: `POST /api/admin/file-url`, `POST /api/admin/login-link` and `POST /api/admin/cis-documents/link`. Each mints → logs → and returns **503 `audit_unavailable`** *without* the URL/link if the row couldn't be written — a signed URL is a staff member reading a customer's UTR/bank statement, a login link is a whole session as another person, and an upload link is a 14-day capability to submit a subbie's tax identity. Order is deliberate (a credential withheld costs nothing — mint another; a row asserting a disclosure that never happened is worse than a blocked read, which self-reports).
  - **Two deliberate schema deviations**, both documented in the migration header: **no FKs** on `actor_id`/`lead_id` (an FK would null `actor_id` across the *whole history* when an admin's `auth.users` row is deleted, and would *reject* the write for the profileless fallback in `getCurrentProfile()`; `actor_email` is denormalised instead — `events.session_id` precedent), and **no CHECK** on `action`/`subject_type` (a vocabulary drift would take fail-closed file access down; the TS unions in `audit.ts` + column comments are the source of truth). `outcome` keeps its CHECK. An **append-only trigger** rejects `UPDATE`/`DELETE` — the service role bypasses RLS, so without it the trail's own subject could rewrite it.
  - `lead_id` for a file open is derived from the storage path (both admin buckets are `{lead_id}/…`), so no extra query and no new client trust — [lib/admin/audit-fields.ts](lib/admin/audit-fields.ts) (pure + tested). **PII rule: metadata never holds message bodies or note text** (already in `whatsapp_messages`/`lead_notes`); the recipient number is recorded *only* in the "sent but the message row didn't persist" branch, where the audit row is the sole evidence of the contact.
  - All **11** `/api/admin/*` routes share one gate, [lib/admin/api-guard.ts](lib/admin/api-guard.ts) `requireAdminApi()` (flag → 404, non-admin → 403), replacing seven copy-pasted lines each so a new route can't ship unguarded. (11 gated vs 10 logged: `GET /api/admin/search` is a read, and ordinary reads are deliberately not logged.) A **403 is deliberately not logged**: nothing rate-limits these routes and a revoked ex-admin keeps a cookie until it expires, so a request loop could push the real trail past the view's row cap.
- **Not built beyond the 24h window** — approved WhatsApp templates + SMS fallback for out-of-window replies (see [PHASE2.md](PHASE2.md)); UK SMS geo-permission must be enabled on the Twilio account.

## Deployment (Cloudflare / OpenNext)

- The trade/town pages are dynamically server-rendered with ISR (`revalidate = 300`), reading content from Supabase — they are **not** prebuilt at deploy, so adding trades/towns needs no rebuild. Lead capture POSTs to a server route backed by Supabase. OpenNext bundles it all into a Cloudflare Worker.
- Config: [open-next.config.ts](open-next.config.ts), [wrangler.jsonc](wrangler.jsonc). `next.config.ts` calls `initOpenNextCloudflareForDev()` so `getCloudflareContext()` works under `next dev`, and pins `outputFileTracingRoot` to this project (a stray lockfile in `$HOME` otherwise confuses Next's workspace-root inference).
- `npm run preview` builds and runs the worker locally; `npm run deploy:staging` / `npm run deploy:production` ship it. Lead persistence uses Supabase (live vs test projects); Supabase URL/secrets are configured in `wrangler.jsonc` + Worker secrets — see [docs/deployment.md](docs/deployment.md).

## Branching & Git Workflow

> ⛔ **Never commit directly to `develop` or `main`** — now **mechanically enforced** by a PreToolUse hook ([.claude/hooks/protect-branch.mjs](.claude/hooks/protect-branch.mjs), wired in [.claude/settings.json](.claude/settings.json)) that blocks `git commit`/`git push` on those branches. Both are protected, integration-only branches: they change only via squash-merged PRs. All work happens on a short-lived branch cut from `develop`.

**The rule, always:** branch off `develop` → commit on that branch → open a PR into `develop` (squash-merged, so its **title must be a Conventional Commit** — the title *is* the single commit that lands) → release by promoting `develop → main` via a squash-merged PR.

**Run it, don't retype it:** [`/commit-push-pr`](.claude/commands/commit-push-pr.md) encodes the whole ship step — it branches off `develop` when you're on a protected branch, runs the pre-PR checks (`npm test`, `npm run typecheck`, `npm run build`) and refuses to open the PR if they fail, then commits, pushes, and opens the PR into `develop` with a Conventional-Commit title. Promote `develop → main` with [`/release`](.claude/commands/release.md). Neither ever commits to or pushes `develop`/`main` directly.

**Flow:**

```
                 feature/add-roofer ─┐
                                     │ (PR)
                                     ▼
develop ─────────────────────────────────────────►  (release PR)  ──►  main
                                     ▲
                 fix/calc-rounding ──┘

  cut branch off develop  ─►  commit on the branch  ─►  PR into develop  ─►  promote develop → main
  ✗ never commit on develop          ✗ never commit on main          (both change only via squash-merged PRs)
```

**Branch naming** (off `develop`): `feature/...`, `fix/...`, `docs/...`, `chore/...` (kebab-case).

> The *why* behind the shape — the GitHub merge-policy flags, how `develop`/`main` stay in sync under squash, and the local-checkout janitor (`post-merge` hook, `/sync`, `npm run git:prune`) → [.claude/rules/git-workflow.md](.claude/rules/git-workflow.md).

## Naming

- **Routes:** trade slugs are `<trade>-tax-calculator` (kebab-case), defined in `config/trades.ts`.
- **Files:** components PascalCase (`Calculator.tsx`); config/lib modules kebab-case (`tax-rates.ts`).
- **Git branches:** `main` (production) / `develop` (default integration); all work happens on branches cut from `develop` — see [Branching & Git Workflow](#branching--git-workflow) for the full rule.

## Work Ethics and Organization

The **behavioural rules** — fix at cause, one fix at a time, be-better-not-just-helpful, Karpathy (think before coding / simplicity first / surgical changes), comment on changes, detailed summaries — now live **globally** in `~/.claude/rules/` (they used to be duplicated here as `.cursor/rules/*.mdc`) and apply to every project; follow them here too.

Repo-specific:

- **Testing** — keep the engine tests green and add cases for new behaviour ([testing.mdc](.cursor/rules/testing.mdc)).

## Subagents

Project-scoped subagents live in [.claude/agents/](.claude/agents/) and are available to delegate focused work. Each is defined by a Markdown file with frontmatter (`name`, `description`, and an optional `tools` allow-list — auditors and reviewers are scoped read-only so any change routes back through the main session for approval).

| Agent | Purpose | Tools |
| ----- | ------- | ----- |
| [quality-auditor](.claude/agents/quality-auditor.md) | Audits code-quality metrics (coverage, type safety, duplication, complexity) and scores /100. | (inherits all) |
| [security-auditor](.claude/agents/security-auditor.md) | Scans for vulnerabilities (injection, authz, crypto, data exposure, OWASP Top 10) with severity levels. | read-only (`Read, Grep, Glob, Bash`) |
| [code-reviewer](.claude/agents/code-reviewer.md) | Reviews changes for correctness, conventions, clarity, and test coverage. | read-only (`Read, Grep, Glob, Bash`) |
| [test-writer](.claude/agents/test-writer.md) | Writes and extends Vitest unit tests, prioritising the calculation engine. | read/write (`Read, Grep, Glob, Bash, Edit, Write`) |
| [doc-writer](.claude/agents/doc-writer.md) | Generates and improves docs (README, API docs, architecture, guides, CHANGELOG). | (inherits all) |
| [git-janitor](.claude/agents/git-janitor.md) | Tidies the local checkout: syncs `develop`/`main`, fast-forwards tracking branches, safe-deletes merged branches + worktrees. Runs [scripts/git-sync-prune.sh](scripts/git-sync-prune.sh). | `Bash, Read, Grep, Glob` |

## Key Files Reference

| Purpose                          | Location                                                        |
| -------------------------------- | --------------------------------------------------------------- |
| Tax figures & rules (1 file)     | [config/tax-rates.ts](config/tax-rates.ts)                      |
| Trades (routes + skins)          | [config/trades.ts](config/trades.ts)                            |
| Brand theme tokens               | [config/theme.ts](config/theme.ts), [config/material-theme.json](config/material-theme.json) |
| Design system (CSS)              | [app/globals.css](app/globals.css)                              |
| Calculation engine               | [lib/engine/calculator.ts](lib/engine/calculator.ts), [lib/engine/types.ts](lib/engine/types.ts) |
| Engine tests                     | [lib/engine/calculator.test.ts](lib/engine/calculator.test.ts)  |
| Calculator UI (3 steps)          | [components/Calculator.tsx](components/Calculator.tsx)          |
| shadcn UI primitives             | [components/ui/](components/ui/), [components.json](components.json), [lib/utils.ts](lib/utils.ts) |
| Analytics                        | [lib/analytics/track.ts](lib/analytics/track.ts)                |
| Lead store (Supabase + stub)     | [lib/leads/store.ts](lib/leads/store.ts)                        |
| Lead capture route               | [app/api/leads/route.ts](app/api/leads/route.ts)               |
| Consent provenance (method + batches) | [lib/leads/consent-method.ts](lib/leads/consent-method.ts), [config/consent-statements.ts](config/consent-statements.ts), [supabase/migrations/20260729120000_lead_consent_provenance.sql](supabase/migrations/20260729120000_lead_consent_provenance.sql) |
| Cohort import (provenance-required) | [scripts/import-lead-cohort.ts](scripts/import-lead-cohort.ts), [lib/leads/cohort-import.ts](lib/leads/cohort-import.ts), [lib/csv/parse.ts](lib/csv/parse.ts) |
| Bank-statement upload (calc step)| [components/bank-statements/StatementUploadForm.tsx](components/bank-statements/StatementUploadForm.tsx), [lib/bank-statements/store.ts](lib/bank-statements/store.ts) |
| CIS-document upload (tokenised)  | [app/upload/[token]/page.tsx](app/upload/%5Btoken%5D/page.tsx), [components/cis-documents/CisUploadForm.tsx](components/cis-documents/CisUploadForm.tsx), [lib/cis-documents/store.ts](lib/cis-documents/store.ts) |
| Return-declaration gate (unmounted) | [components/declaration/DeclarationGate.tsx](components/declaration/DeclarationGate.tsx), [lib/declarations/store.ts](lib/declarations/store.ts) |
| Bank-feed gate + provider seam (unwired) | [config/bank-feed.ts](config/bank-feed.ts), [lib/bank-feed/provider.ts](lib/bank-feed/provider.ts), [lib/bank-feed/types.ts](lib/bank-feed/types.ts) |
| TrueLayer client (protocol / transport / env) | [lib/bank-feed/truelayer-protocol.ts](lib/bank-feed/truelayer-protocol.ts), [lib/bank-feed/truelayer-transport.ts](lib/bank-feed/truelayer-transport.ts), [lib/bank-feed/truelayer.ts](lib/bank-feed/truelayer.ts) |
| Bank-feed sandbox proof (runbook + probe) | [docs/bank-feed-sandbox-proof.md](docs/bank-feed-sandbox-proof.md), [scripts/truelayer-sandbox-probe.mts](scripts/truelayer-sandbox-probe.mts) |
| Billing config gate (fee + flag) | [config/billing.ts](config/billing.ts)                          |
| Stripe billing (mandate + charge) | [lib/billing/mandate.ts](lib/billing/mandate.ts), [lib/billing/charge.ts](lib/billing/charge.ts), [lib/billing/store.ts](lib/billing/store.ts), [lib/stripe/server.ts](lib/stripe/server.ts) |
| Billing routes + webhook         | [app/api/billing/setup-intent/route.ts](app/api/billing/setup-intent/route.ts), [app/api/billing/charge/route.ts](app/api/billing/charge/route.ts), [app/api/stripe/webhook/route.ts](app/api/stripe/webhook/route.ts) |
| Card mandate form (unmounted)    | [components/billing/CardMandateForm.tsx](components/billing/CardMandateForm.tsx) |
| Admin dashboard gate + role model | [config/admin.ts](config/admin.ts), [lib/admin/session.ts](lib/admin/session.ts), [middleware.ts](middleware.ts) |
| Admin auth clients (ssr)         | [lib/supabase/auth-server.ts](lib/supabase/auth-server.ts), [lib/supabase/auth-browser.ts](lib/supabase/auth-browser.ts), [app/login/page.tsx](app/login/page.tsx), [app/auth/callback/route.ts](app/auth/callback/route.ts) |
| Admin views + data layer         | [app/admin/](app/admin/), [lib/admin/data.ts](lib/admin/data.ts), [lib/admin/tables.ts](lib/admin/tables.ts), [lib/admin/lead-detail.ts](lib/admin/lead-detail.ts) |
| Admin overview (funnel + queue)  | [lib/admin/overview.ts](lib/admin/overview.ts), [lib/admin/funnel.ts](lib/admin/funnel.ts), [lib/admin/action-queue.ts](lib/admin/action-queue.ts), [components/admin/FunnelCard.tsx](components/admin/FunnelCard.tsx), [components/admin/ActionQueue.tsx](components/admin/ActionQueue.tsx), [components/admin/RecordsStrip.tsx](components/admin/RecordsStrip.tsx) |
| Admin files (signed URLs)        | [lib/admin/files.ts](lib/admin/files.ts), [app/api/admin/file-url/route.ts](app/api/admin/file-url/route.ts) |
| Admin table CSV export           | [lib/admin/csv.ts](lib/admin/csv.ts), [components/admin/DataTableClient.tsx](components/admin/DataTableClient.tsx), [lib/admin/export-audit.ts](lib/admin/export-audit.ts), [app/api/admin/export-log/route.ts](app/api/admin/export-log/route.ts) |
| Lead workflow (status/owner/notes) | [lib/admin/lead-status.ts](lib/admin/lead-status.ts), [lib/admin/lead-workflow.ts](lib/admin/lead-workflow.ts), [lib/admin/display-name.ts](lib/admin/display-name.ts), [app/api/admin/leads/[id]/route.ts](app/api/admin/leads/%5Bid%5D/route.ts), [app/api/admin/leads/[id]/notes/route.ts](app/api/admin/leads/%5Bid%5D/notes/route.ts), [components/admin/LeadWorkflowCard.tsx](components/admin/LeadWorkflowCard.tsx), [components/admin/LeadNotes.tsx](components/admin/LeadNotes.tsx) |
| Admin seeding + invite           | [scripts/seed-admins.mjs](scripts/seed-admins.mjs), [lib/admin/admins.ts](lib/admin/admins.ts), [app/api/admin/invite/route.ts](app/api/admin/invite/route.ts) |
| Admin login link (email-independent) | [lib/admin/admins.ts](lib/admin/admins.ts) `createLoginLink()`, [app/api/admin/login-link/route.ts](app/api/admin/login-link/route.ts), [components/admin/LoginLinkButton.tsx](components/admin/LoginLinkButton.tsx), [app/auth/callback/route.ts](app/auth/callback/route.ts) |
| Admin CIS upload-link mint (fail-closed) | [app/api/admin/cis-documents/link/route.ts](app/api/admin/cis-documents/link/route.ts), [components/admin/UploadLinkButton.tsx](components/admin/UploadLinkButton.tsx), [lib/cis-documents/store.ts](lib/cis-documents/store.ts) `createUploadLink()` |
| Admin profile (name + avatar)    | [app/admin/profile/page.tsx](app/admin/profile/page.tsx), [components/admin/ProfileForm.tsx](components/admin/ProfileForm.tsx), [app/api/admin/profile/route.ts](app/api/admin/profile/route.ts), [lib/admin/profile-fields.ts](lib/admin/profile-fields.ts), [lib/admin/display-name.ts](lib/admin/display-name.ts) |
| Admin audit log (append-only)    | [lib/admin/audit.ts](lib/admin/audit.ts), [lib/admin/audit-fields.ts](lib/admin/audit-fields.ts), [lib/admin/api-guard.ts](lib/admin/api-guard.ts), [app/admin/audit/page.tsx](app/admin/audit/page.tsx) |
| Admin command palette (⌘K)       | [components/admin/CommandPalette.tsx](components/admin/CommandPalette.tsx), [components/ui/command.tsx](components/ui/command.tsx), [lib/admin/palette-items.ts](lib/admin/palette-items.ts), [lib/admin/search-query.ts](lib/admin/search-query.ts), [lib/admin/search.ts](lib/admin/search.ts), [app/api/admin/search/route.ts](app/api/admin/search/route.ts) |
| Admin shell + theming            | [app/admin/layout.tsx](app/admin/layout.tsx), [components/admin/AppSidebar.tsx](components/admin/AppSidebar.tsx), [components/admin/AdminThemeProvider.tsx](components/admin/AdminThemeProvider.tsx), [lib/admin/nav.ts](lib/admin/nav.ts), [app/auth/signout/route.ts](app/auth/signout/route.ts) |
| WhatsApp inbox + live reply      | [app/admin/whatsapp/page.tsx](app/admin/whatsapp/page.tsx), [components/admin/ChatThread.tsx](components/admin/ChatThread.tsx), [lib/whatsapp/thread.ts](lib/whatsapp/thread.ts), [lib/whatsapp/send.ts](lib/whatsapp/send.ts), [app/api/admin/whatsapp/send/route.ts](app/api/admin/whatsapp/send/route.ts) |
| WhatsApp inbound webhook (real-time) | [app/api/twilio/incoming/route.ts](app/api/twilio/incoming/route.ts), [lib/whatsapp/incoming.ts](lib/whatsapp/incoming.ts) |
| Twilio delivery-status callbacks | [app/api/twilio/status/route.ts](app/api/twilio/status/route.ts), [lib/whatsapp/status.ts](lib/whatsapp/status.ts), [lib/whatsapp/webhook-url.ts](lib/whatsapp/webhook-url.ts) |
| WhatsApp backfill + phone match  | [scripts/backfill-whatsapp.mjs](scripts/backfill-whatsapp.mjs), [lib/admin/phone.ts](lib/admin/phone.ts), [PHASE2.md](PHASE2.md) |
| HMRC MTD ITSA sandbox probe (standalone, unwired) | [hmrc-sandbox-test/](hmrc-sandbox-test/), [hmrc-sandbox-test/README.md](hmrc-sandbox-test/README.md), [hmrc-sandbox-test/lib/fraud-headers.ts](hmrc-sandbox-test/lib/fraud-headers.ts) |
| CIS Deductions API decision (deferred) | [docs/hmrc-cis-deductions-api.md](docs/hmrc-cis-deductions-api.md) |
| Trade page (dynamic SSR + ISR)   | [app/[slug]/page.tsx](app/%5Bslug%5D/page.tsx)                  |
| Town variant page                | [app/[slug]/[town]/page.tsx](app/%5Bslug%5D/%5Btown%5D/page.tsx) |
| Cloudflare / OpenNext config     | [open-next.config.ts](open-next.config.ts), [wrangler.jsonc](wrangler.jsonc) |

When adding commands or changing structure/conventions, update this file (and keep README in sync rather than duplicating).
