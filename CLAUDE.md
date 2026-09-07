# CLAUDE.md – TaxBack (Quibo) Development Guide

This document is the **development guide** for AI and developers working in the repo. For getting started (install, first run, deploy), see [README.md](README.md). **README** is for humans and setup; **CLAUDE.md** is for code layout, commands, conventions, and the design system.

> **Deep-reference detail lives in [.claude/rules/](.claude/rules/).** To keep this file scannable, the full write-ups for the design system, analytics event payloads, document intake, and the git-workflow internals have moved there; each section below keeps a summary + pointer.

## Corrections & gotchas

A running list of mistakes to not repeat. **Append whenever a correction is given**, each as
a tight **Trap → why it silently breaks → do instead** entry (the shape below).

**Where a new entry goes.** If the trap bites while you are *editing a file*, it belongs in
the path-scoped rule that matches those paths — it then loads with that code instead of in
every session. Only traps that bite while *running a command*, or while reading the docs
themselves, stay here: no triggering file is open when those fire, so scoping them would
hide them exactly when they matter. Rules currently holding traps: [filing](.claude/rules/filing.md), [migrations](.claude/rules/migrations.md), [calculator](.claude/rules/calculator.md), [privacy](.claude/rules/privacy.md), [deployment](.claude/rules/deployment.md), [rates](.claude/rules/rates.md), [routing](.claude/rules/routing.md), [consent](.claude/rules/consent.md), [document-intake](.claude/rules/document-intake.md), [lead-capture](.claude/rules/lead-capture.md).

- **Believing a "built but not mounted" line without grepping for the import** — these entries are written the day a component merges dark and are never revisited when it gets wired, so they rot in the one direction that matters. Both [CLAUDE.md](CLAUDE.md) and [.claude/rules/document-intake.md](.claude/rules/document-intake.md) said `DeclarationGate` was "merged but not mounted: **nothing in the app imports the component**" while it was imported and rendered in **two** live flows — [Calculator.tsx:517](components/Calculator.tsx) (behind `PAPER_POST_FLOW_ENABLED`, set in staging *and* production since 24 Jul 2026) and [CisUploadForm.tsx:227](components/cis-documents/CisUploadForm.tsx) — so `return_declarations` was filling with real records the docs said could not exist. Wrong in this direction is the dangerous one: it tells a reader that a compliance gate Aaron **required** has no evidence behind it, and it invites "wiring it up" work that would double-mount a gate whose whole contract is that `prepare_return` is reachable only through its `onConfirmed`. It also flatly contradicted a load-bearing comment in [PrepareReturnForm.tsx](components/file-help/PrepareReturnForm.tsx) — two statements that cannot both be true, with nothing to force the issue. Grep for `import.*<Component>` before repeating any not-mounted claim; the sibling claims (`CardMandateForm`, the categorise library) were re-checked at the same time and were accurate then. **`CardMandateForm` is now mounted** (12 Aug 2026, `AuthorisationFlow`) — it took one day for that entry to start rotting, which is the point.

- **Running `next lint`** — it was removed in Next 16, so it no longer runs the linter. Use `npm run lint` (Biome — `biome check .`; ESLint was replaced by Biome in #105) instead.

- **Running `wrangler secret put` without an interactive terminal** — with no TTY it reads the value from **stdin**, so through a non-interactive shell (a coding agent's bash tool, a `!`-prefixed command, CI without a pipe) it happily uploads an **empty string** and still prints `✨ Success! Uploaded secret`. `wrangler secret list` then shows the name, and `wrangler versions view` shows the binding — so everything *looks* configured while the value is `""`. Code that treats empty as unset (`readEnv`, which requires `length > 0`) takes its unconfigured branch, and you debug a phantom "secret not visible to the Worker" (this is how staging's `/api/twilio/incoming` sat on 503 while production returned 403 on the same commit). Run it in a **real terminal**, or pipe the value (`wrangler secret put NAME --env preview < value.txt`). Distinguishing symptom: an *empty* token yields the unconfigured response (503), a *wrong* one yields the auth failure (403) — so 503-after-setting means empty, not missing.

- **Reading a Worker's HTTP status seconds after `wrangler secret put`** — each put publishes a **new version**, and it takes ~a minute to propagate across colos, so probes flap between the old and new version (staging returned an alternating 403/503 across ten identical requests, which reads as a code bug and isn't one). `wrangler deployments list` showing one version at 100% does **not** mean the edge has caught up. Wait ~60–90s, then probe repeatedly and require a *consistent* result before concluding anything.

- **Believing a relative-URL browser probe without reading which host answered** — the console snippet for [scripts/probe-anthropic-key.mjs](scripts/probe-anthropic-key.mjs) fetches `/api/admin/...`, so it probes **whichever origin the tab is on**, and a signed-in staging tab is the likeliest one to have open. Run from `staging.quibo.co.uk/admin` it returns a perfectly healthy `404 not_found` — the exact success signal — about the **staging** secret. `ANTHROPIC_API_KEY` is per-environment, so that transfers *nothing* to production, which is the only environment the check exists for. This is not hypothetical: on 18 Aug 2026 the launch-week go/no-go was reported settled on a staging 404 while quibo-live stayed unproven, and nothing in the output contradicted it. (Production was then proven separately the same day, from a `quibo.co.uk` tab — so the *outcome* was fine; the *method* silently wasn't, and that is what this entry is about.) The snippet now returns `host` alongside `status` — **require it to read the environment you actually care about**. The script itself is immune (absolute URL from `--base-url`, and it prints the host it probed); only the paste-into-console shortcut carries this trap, and the shortcut is the one people use.

- **Debugging a `useContext` null in the component tests without first checking for a leftover worktree** — `vitest.config.ts` sets `include: ["**/*.test.{ts,tsx}"]`, and Vite's glob **descends into dot-directories**, so every throwaway checkout under `.claude/worktrees/` contributed a *second copy* of the whole suite. Those copies have no `node_modules` of their own, so React resolved to null and 72 tests failed with `TypeError: Cannot read properties of null (reading 'useContext')` in `AutoRefresh`/`ChatThread`/`CommandPalette` — pointing at the component code, which was fine. CI never sees it (fresh checkout, no worktrees), so it reads as "green on CI, broken on my machine", and it **blocks the no-green-no-commit rule** precisely while you have a worktree open to commit *from*. `tsc` skips dot-directories from wildcard `include` on its own (0 of 3479 files) and `biome.json` lists `!.claude`, so Vitest was the only tool missing the exclusion — it now excludes `**/.claude/worktrees/**`, and `.gitignore` keeps the directory out of `git status` too. If you ever re-set `exclude`, **spread `configDefaults.exclude`**: assigning it replaces Vitest's defaults, silently re-enabling `**/node_modules/**`.

## Project Overview

**TaxBack** is a per-trade **CIS tax-refund calculator** for UK construction subcontractors, under the **Quibo** brand. A subcontractor picks their trade, enters one figure (total paid before deductions), and gets a **conservative estimated refund range** plus an optional lead-capture step ("want the exact figure?"). One shared, pure calculation engine powers every trade; each trade is a thin "skin" (headline, copy, brand accent, photo).

**Product shape:** marketing landing + calculator + lead capture, plus optional **document-intake** steps — a bank-statement upload inside the calculator flow and a CIS-document upload reached through a tokenised link (`/upload/[token]`) — and, **live in production**, a **paper-post filing** step that prepares the subbie's real SA100 + SA103S to print, sign and post (see [Paper-post filing](#paper-post-filing-sa100--sa103s--live-in-production) — the journey does **not** stop at lead capture). **No** automated bank feeds, auth, or payments: intake is manual file upload only, nothing is filed to HMRC electronically, and the calculator remains a single-pass estimate — nothing re-derives figures from the uploaded files. Lead persistence is behind a `LeadStore` interface: **Supabase-backed** when configured, falling back to an in-memory stub for local dev/tests.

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
npm run probe:plaid      # Prove the connect flow against the Plaid SANDBOX (primary provider;
                         # needs credentials in .dev.vars + port 3000 free). Does NOT enable it.
npm run probe:truelayer  # Same, for the TrueLayer fallback.

# Billing (Stripe)
npm run probe:stripe     # Prove the saved-card rail (mandate → off-session charge → idempotent
                         # retry → decline) against the Quibo SANDBOX. Needs a sk_test_
                         # STRIPE_SECRET_KEY in .dev.vars; REFUSES to run on a live key.
                         # Does NOT touch BILLING_ENABLED, and never the live account.

# Anthropic sub-processor watch (compliance) — READ-ONLY; prints the URL it read
npm run check:subprocessors           # Render trust.anthropic.com/subprocessors in a real
                                      # browser and diff it against the committed baseline in
                                      # docs/evidence/anthropic-subprocessors.json. Exit 0 = no
                                      # change, 1 = CHANGED (a 15-day DPA §C.1/§C.3 objection
                                      # window may be running), 2 = could not check. Runs
                                      # monthly via .github/workflows/subprocessor-check.yml,
                                      # which opens an issue on 1 or 2.
npm run check:subprocessors -- --write # Re-baseline after an ACCEPTED change, then commit it.

# Signup-gate batch reading (ops) — READ-ONLY; prints the host + environment it read
# ⚠️ ITS HEADLINE METRIC IS VOID SINCE 7 SEP 2026 and the script says so in its own output:
# capture→account no longer measures intent, because POST /api/leads provisions the account on
# every successful insert, so the ratio trends to ~100% by construction. The pre-committed rule
# in docs/signup-gate-position.md needs RE-DECIDING BY A HUMAN before the next batch is read.
# The surviving intent signal is account_prompt_shown → account_prompt_clicked, which the
# script also prints. The funnel counts and the exclusions below are all still sound.
npm run read:signup-batch            # Read capture→account against the (now void) PRE-COMMITTED
                                     # rule in docs/signup-gate-position.md. Window defaults to
                                     # the instrumentation deploy (page_view / account_prompt_shown
                                     # are NOT backfillable); excludes the imported July cohort
                                     # and internal rows, which were never offered an account.
npm run read:signup-batch -- --since 2026-08-24 --window-days 7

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
| `shadcn-studio-mcp` | Shadcn Studio's **own** MCP server (`npx -y shadcn-studio-mcp`) — conversational generation/refinement of Studio blocks, components, and full pages | Distinct from `shadcn`: that one adds registry items via the CLI; this one generates. Auth is the license passed as **trailing args** (`API_KEY=…`, `EMAIL=…`), not env vars. Installed at **project scope** (`.mcp.json`), not `--scope user` as the vendor's default suggests — per the global MCP policy (`~/.claude/MCP.md`) and Shadcn Studio's own per-project docs. Restart the session to load/approve it. Its workflow directives (`/cui` `/iui` `/rui` `/ftc`) are vendored in the [shadcn-studio skill](.claude/skills/shadcn-studio/SKILL.md) — loaded on invocation, and scoped so they don't override the repo's guardrails. |

## Project Structure

The layout is discoverable from the repo itself (`ls`, `find`) — what is **not** discoverable is where new
code belongs, so only that table is kept here.

**Where to put things:**

| If you're adding…                          | Put it in…          |
| ------------------------------------------ | ------------------- |
| A new route or layout                      | `app/`              |
| Reusable UI (widget, form, placeholder…)   | `components/`       |
| A new trade                                | `config/trades.ts`  |
| A tax figure, band, rate, or per-trade %   | `config/tax-rates.ts` |
| An expense category or allowability rule  | `config/expense-categories.ts` |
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
- **Inputs:** `totalPaidBeforeDeductions` (required); `cisDeducted` (optional, defaults to the standard CIS rate × total); `annualExpenses` (optional, defaults to the trade-average %); `region` (optional, defaults to rest-of-UK); `trade`.
- **Region-aware income tax.** Income tax on non-savings, non-dividend income is **devolved to Scotland**, so `incomeTaxOn(taxable, region)` reads its band table through `incomeTaxBandsFor(region)` — never from `INCOME_TAX_BANDS` directly. **`CLASS4_NIC_BANDS` and `PERSONAL_ALLOWANCE` are reserved UK-wide and must stay region-blind.** The calculator asks "Where's your main home?" (HMRC sets Scottish taxpayer status by main residence, so it is never inferred from the pSEO town). `SCOTTISH_RATES_SIGNED_OFF` is the one-line rollback and is now **`false` — the gate is CLOSED**, so `incomeTaxBandsFor` returns rUK bands for everyone and `SCOTTISH_INCOME_TAX_BANDS` is inert. It shipped open (uniquely among the regulated figures) and was closed on 12 Aug 2026 because **Aaron declined to confirm the table** — "I don't know Scottish or Welsh rules… stick to uk taxpayers only for now… that would be Richs call". Those figures **never reached a real customer**, but no longer for the reason this line used to give: the releases that would have carried them **have since merged** (#305 on 14 Aug, #315 on 17 Aug), and what they carried was the **closed** gate, because it was shut on 12 Aug before the first of them went out. The protection is `SCOTTISH_RATES_SIGNED_OFF`, not an unmerged release — so do not treat "it never shipped" as a standing reason for anything. Treat the sign-off as declined, not pending — and **not** as waiting on Rich either: the decision on 12 Aug 2026 was to serve the **rest-of-UK market only** (England, Wales and NI — Wales matches rUK exactly), with no Scottish build-out planned, so Rich was deliberately never asked. Reopening is two decisions away, neither in progress: serve Scotland at all, then find an accountant who will vouch for the table. The 2025/26 figures remain cited per band to gov.uk/gov.scot, which is not the same as confirmed. **Both customer-facing surfaces now REFUSE an unsupported region** rather than estimating on the wrong schedule, and both go through the one derived predicate **`isSupportedTaxRegion`** — never a hardcoded `region === "scotland"`. The calculator shows a `region` step ([RegionGateStep](components/calculator/steps/RegionGateStep.tsx), "We can't do Scotland yet"): no engine call, no `calc_done`, a `calc_region_gate` event instead. `POST /api/prepared-return` 400s, and that is the sharper of the two — it returns a PDF the subbie **signs and posts**, and without the guard its SA110 tax would come off the rUK table and reconcile against every other box. Because the predicate is derived from `SCOTTISH_RATES_SIGNED_OFF`, re-opening Scotland re-opens both at once and can never leave one refusing while the other prepares. Note the deliberate asymmetry: `incomeTaxBandsFor` **degrades** a closed gate to rUK bands so internal callers always get an answer, while `isSupportedTaxRegion` exists so the customer-facing surfaces can decline to answer. The gate screen also offers **no route to a human** — unlike the VAT gate — because there is no accountant who will vouch for Scottish bands; a contact link there would be a lead nobody can serve. The £428 is therefore no longer *served* to anyone who tells us they live in Scotland: they get a refusal, not a generous figure. It survives only where no region is asked (the pSEO worked example, illustrative rather than anyone's estimate), remains the documented reason the refusal exists, and the crossover tests keep measuring it. The question and `leads.tax_region` stay — **the column is `tax_region`, not `region`**, and **both are now in production**: the column is present on quibo-live (checked 17 Aug 2026) and the region step ships from `main`. A gated subbie never reaches capture, so Scottish demand surfaces as `calc_region_gate` events rather than lead rows.
- **Output is a RANGE** (`low` / `central` / `high`), never a single figure, always carrying the disclaimer **"Estimate — confirm before you file."** Helpers `applyBands`, `incomeTaxOn`, `class4NicOn`, `expenseRateForTrade` are exported and tested.
- **Tests:** [lib/engine/calculator.test.ts](lib/engine/calculator.test.ts) — hand-computed expected values cover bands, NIC, defaults, overrides, no-refund, sub-allowance, clamping, and invalid input. Add a test alongside any engine change; `npm test` must stay green.

> ⚠️ **Never invent an authoritative tax figure.** The 2025/26 figures in [config/tax-rates.ts](config/tax-rates.ts) are accountant-signed-off (Aaron) — **no `TODO(aaron)` marker remains on any tax figure**, in that file or anywhere in `config/`. Four markers *do* still exist, and a repo-wide `grep "TODO(aaron)"` returns them: all four are on customer-facing **regulated copy** awaiting Aaron, not on a figure — three in [app/about/page.tsx](app/about/page.tsx) (lines 93, 149, 163) and one in [app/contact/page.tsx](app/contact/page.tsx) (line 54). So hits from that grep are **not** evidence that a rate is unsigned, and zero hits would not be evidence that the copy is cleared. Sign-off is **per-year**: 2025/26 is the only year present, while a subbie can claim four years back, so every other year's figures still need sourcing from gov.uk and confirming before any per-year engine reads them. Output remains an **estimate** and the UI must say so. A new regulated figure goes behind its own gate, defaulting closed — the `RATES_SIGNED_OFF` pattern in [config/trade-rates.ts](config/trade-rates.ts).

## Trades & Routing

- [config/trades.ts](config/trades.ts) is the single trade list. Each `Trade` has an `id`, a full `slug` (`<trade>-tax-calculator`), display copy (`headline`, `subhead`, `plural`), a brand `accent` (`amber` | `pink` | `green`), and `photoAlt`. Helpers: `getTradeBySlug`, `getTradeById`, `allTradeSlugs`.
- Add a trade here and its page is served automatically (dynamic SSR + ISR) once the matching `trades` row is published in Supabase. The `id` is also the lookup key into `TRADE_EXPENSE_RATES` in `tax-rates.ts` — keep them in sync.
- **Discovery.** [app/sitemap.ts](app/sitemap.ts) serves `/sitemap.xml`, deriving every URL from `trades.is_published` × `towns.is_published` — the **same predicate the routes gate on** — so the sitemap structurally cannot list a 404. `generated_pages` is **not** the source: it is the IndexNow ping ledger (`last_pinged`), and wiring the sitemap back to it would create a second source of truth that drifts. Its table comment says so. A query error **throws** rather than returning a short list, because a truncated sitemap is a deindexing signal; a `?? []` there would be the bug that behaviour exists to prevent. [app/robots.ts](app/robots.ts) is **fail-closed** — anything other than `BASE_URL === "https://quibo.co.uk"`, an unset value included, serves `Disallow: /` with no sitemap line, so staging can never be indexed as a duplicate of production competing on our own keywords.
- **Town pages are reachable ONLY through [components/pseo/AreasWeCover.tsx](components/pseo/AreasWeCover.tsx)** — nothing else in the app links to one, and a `generated_pages` row does not create a crawl path. The canonical trade page lists every published town grouped by region; a town page lists only its regional siblings plus a link back up. That asymmetry is deliberate: 55 outbound links repeated across every town page reads as boilerplate link-farming. Note the homepage's trade links come from `config/trades.ts`, **not** Supabase, so a trade published in Supabase alone gets a crawlable page with no link to it.

## Design System and Styling

**shadcn/ui `base-nova` (Base UI) + Tailwind v4** themed to the Quibo brand. The theme structure (radius `0.625` + extended `--radius-*` scale, `@theme inline` map, `--sidebar-*`/`--chart-*` tokens, `shadcn/tailwind.css` base) comes from the base-nova preset; the **colours are ours** — single brand hue amber `#F7B135` mapped to `primary`, no per-trade accents; style with semantic tokens + `cn()`, not raw hex. Tokens live in [app/globals.css](app/globals.css) mirrored by [config/theme.ts](config/theme.ts) (change a colour in **both**). The amber→pink logo gradient is the one custom flourish (`--brand-gradient`, `.tb-mark`, `.tb-glow`). **Dark mode is admin-only** — scoped to a `.dark` wrapper in the admin shell (see below); the marketing site is light-only.

> Full detail (brand hue, tokens, surfaces, gradient) → [.claude/rules/design-system.md](.claude/rules/design-system.md).

## Analytics & Events

All analytics flow through one abstraction: [lib/analytics/track.ts](lib/analytics/track.ts) `track(event, payload, context)`, POSTed fire-and-forget to [app/api/events/route.ts](app/api/events/route.ts) and persisted to the server-only `events` table via the `EventStore` (swap providers via the `Tracker` interface + `setTracker()`). Events: **`calc_done`** (result shown), **`calc_vat_gate`** (£90k gate blocks the calc), **`lead_captured`** (capture succeeds), **`consent_choice`** (the cookie banner is answered); `?ref=` is threaded into `lead_captured` + the lead. There is **no case-shaped record** — calculator figures live only in the `calc_done` payload, not in `leads`.

**Meta Pixel coverage is measured on `lead_captured`, NOT on `consent_choice`.** `consent_choice` records the banner answer — including the **rejection**, which only reaches us because `/api/events` is not itself consent-gated — but it counts people who *answered the banner*, a different population from people who *signed up*, and it is blind to the visitor who never answers at all. The coverage number is **`lead_captured.consentAnalytics`**: the share of real captures carrying `true` **is** the share Meta sees, replacing the "20–40%" that has been asserted everywhere with no source. Two traps live on `consent_choice` itself — `changed: true` marks a re-decision through the footer's Cookie settings (count first decisions only, or one person shows up as several), and `sessionKnown: false` marks a row whose `session_id` was **minted for that single POST and never stored on the device**, so it must never be joined or counted as a distinct visitor.

⚠️ **`sessionKnown` is now on EVERY event, and most rows are unjoinable.** There are **two** browser session cookies as of 24 Aug 2026, split because they answer to different law: **`qb_sid`** is functional and strictly necessary (binds a captured lead to this browser so the statement upload can prove ownership) and is minted **at capture**, not on page load; **`qb_asid`** is the analytics id and exists **only while consent is granted**. `track()` is the one door — it resolves the id per event and stamps `sessionKnown` from the same resolution — and `TrackContext` deliberately has **no `sessionId` field** so no call site can hand it one. Without consent every event gets a fresh, unstored id, so joining on `session_id` without filtering `sessionKnown` over-counts visitors badly. **Never fall back to `qb_sid` for analytics**: a subbie who captured a lead holds it, and stitching by it would measure someone who declined, indistinguishably from consented traffic. Both cookies are declared on [/cookie-policy](app/cookie-policy/page.tsx) — change either one's name, lifetime or purpose and that page changes in the same commit. Full detail → [.claude/rules/analytics-events.md](.claude/rules/analytics-events.md).

> Per-event payload fields and the full rationale → [.claude/rules/analytics-events.md](.claude/rules/analytics-events.md).

## Lead Capture

Persistence is behind [lib/leads/store.ts](lib/leads/store.ts) `LeadStore` — Supabase-backed when configured,
otherwise an in-memory stub; call sites never branch on the implementation. **Both require `consent`, and both require a `taxYear`** — `leads.tax_year` is NOT NULL with **no default** (12 Aug 2026), required on the `Lead` type, and validated against `TAX_YEAR_OPTIONS` at `/api/leads` (400, not a failed insert). It stays out of the estimate, which is always computed on the signed-off 2025/26 rates, but it decides which year's rules a claim runs under downstream, so a lead without one couldn't be worked.
Consent *provenance* is recorded too, because `consent = true` alone can't be defended under UK GDPR Art. 7(1):
`leads.consent_method` is **server-determined and never read from a request body**, and cohort imports go
through a script that **refuses to run without the provenance arguments**.

**Web capture now creates the account too** (7 Sep 2026, Rich's page 3). `POST /api/leads`
calls `provisionCapturedLead` ([lib/leads/provision.ts](lib/leads/provision.ts)) after a
successful insert, which creates the Supabase auth account and mints the 90-day upload
token (`UPLOAD_TOKEN_TTL_HOURS = 2160` in [config/uploads.ts](config/uploads.ts)) — so
`createCustomerAccount` no longer has a single call site, and a web-captured
lead is no longer a `leads` row and nothing else. **No session is minted and no mail is
sent at capture**: a session granted on a typed address would open an existing subbie's
claim, and auth email is capped at 30/hour project-wide shared with `/login`. The
sign-in link is minted on demand via `/api/upload/sign-in-link`. Provisioning is ordered
AFTER the insert, unlike [lib/lead-form/intake.ts](lib/lead-form/intake.ts), whose
account-then-save order is the documented cause of orphan `auth.users` rows.

**One lead-form answer is NOT follow-up metadata: `leads.declared_monthly_pay`** (3 Sep
2026). Every other Facebook-form answer we store (`cis_status`, `income_band`,
`already_filed`) carries a comment saying it never touches the refund calculation; this one
drives a customer-facing estimate, so it is the single field on the table where a bad value
becomes **a number we advertised at somebody**. It is **pay as received, net of CIS, for one
month** — `annualGrossFromMonthlyNet` multiplies it by 12 and divides by 0.8 (Aaron's
ruling of 4 Sep 2026; it was × 1.2 before), so a gross figure stored there is grossed up
twice (~25% too big) and an annual one is multiplied by 12 again (~15× too big), both
plausible on screen and neither reporting an error. `POST /api/leads/from-lead-form`
takes it as `monthlyPay` (and, unlike `mobile`, **accepts a JSON number** — a numeric money
cell has lost nothing, whereas a numeric phone cell has already lost its leading `+` to
Sheets' formula parsing), and `runLeadFormIntake` uses its presence to pick **which page the
WhatsApp link opens**: `/estimate/<token>` with a figure, `/upload/<token>` without.

⚠️ **A MONEY FIGURE CANNOT GO IN A URL, and `/estimate/[token]` exists because of it.** The
Meta Pixel reads the full document URL on page load and [/cookie-policy](app/cookie-policy/page.tsx)
promises Meta "never receives your income, your CIS deductions, or any refund estimate", so
`?monthly=3000` would silently falsify published copy — see the header of
[lib/calculator/resume.ts](lib/calculator/resume.ts), and `clampStep`, which refuses cold-load
deep links anyway. The URL carries an **opaque token** and the figure is resolved server-side.
It is the **same** token as the upload link (via `findLeadForUnexpiredToken`, which ignores
`submitted_at`, so it keeps working after they upload): a second minted token would be a door
revocation does not close. The Pixel is deliberately **not** suppressed on that page — the
campaign's conversion measurement runs through it, and a token is none of the three things we
promised Meta would never get.

**WhatsApp is one of the channels named in the main consent statement, not a separate
opt-in.** An earlier design asked a second, optional checkbox; it was replaced on 26 Aug
2026 after Gabriel asked whether leads could be forced to tick it — they can't (UK GDPR
Art. 7(4): consent gating the service is not freely given; Recital 32 rules out
pre-ticking). `WEB_CONSENT_STATEMENT` ([config/consent-statements.ts](config/consent-statements.ts))
now names WhatsApp alongside phone, text and email as a channel for the service already
being asked for, so `leads.whatsapp_opt_in` is set `true` server-side on every successful
web capture — the client cannot suppress it. It is still **nullable, three-state, and the
LIVE permission state rather than a capture-time answer**: `NULL` means *never asked under
this statement* — the rows that predate the bump, and every import — and must stay
distinguishable from a `false` that means *withdrawn* via some future STOP or staff
action. `POST /api/admin/whatsapp/send` refuses **only** an explicit `false` (403
`whatsapp_opt_in_declined`, audited as `denied`) — that guard is **unchanged** by this
redesign, since it never needed to know *why* a lead is `true` or `null`, only whether
either is `false` — and it is scoped to **WhatsApp only**, since the main consent
statement covers every channel it names, so a WhatsApp refusal must never block an SMS.
The lookup resolves every row matching **either** the supplied `leadId` **or** the
normalised phone number, and **a recorded decline on any matched row wins** over an
ambiguous match — the two failure modes aren't symmetric, since wrongly refusing costs a
visible, escalatable blocked message, while wrongly sending to someone who declined is an
unrecoverable breach.

✅ **STOP/opt-out handling IS NOW BUILT** (1 Sep 2026) — this used to read "nothing in the
inbound webhook honours a later no", and that is no longer true. `POST /api/twilio/incoming`
classifies the body through [lib/whatsapp/opt-out.ts](lib/whatsapp/opt-out.ts) and applies it
via [lib/whatsapp/apply-opt-out.ts](lib/whatsapp/apply-opt-out.ts): STOP writes `false` to
**every** lead row matching the number (duplicates are normal, and the send guard's
decline-wins rule is why one row is not enough), START lifts an explicit `false`, and the
sender gets one confirmation — free-form, needing no template, because they just messaged us
so the 24h window is open by definition. `whatsapp_consent_events` is the append-only
history. Four things worth knowing before changing any of it:
- **The match is the WHOLE message, never a substring.** "stop by tomorrow with the forms"
  must not unsubscribe anyone. `YES` is deliberately absent from the START words, though
  Twilio's canonical list includes it: a "yes" to an unrelated question would manufacture a
  consent record on a row nobody ever asked.
- **START never promotes a `null` row to `true`.** `true` means "agreed to
  `WEB_CONSENT_STATEMENT`", and someone typing START has never seen that wording. `null`
  already permits sending, so the promotion buys nothing and costs the column its honesty.
- **`whatsapp_consent_events` is the SUPPRESSION record too**, read by number in
  `whatsAppOptInFor`, so a STOP from a number with **no lead row** still refuses a send —
  without it that case resolves to `undefined`, which allows. It is `retain` in the erasure
  map for the same reason: deleting it would forget the refusal and the next import would
  message them again, so the erasure itself would cause the breach.
- **Scope is WhatsApp only, and a STOP over SMS is STILL not honoured.** The SMS send path
  has no opt-out check at all. That is a real remaining gap, deliberately left rather than
  overlooked — `leads.whatsapp_opt_in` governs one channel, and treating an SMS STOP as a
  WhatsApp withdrawal would withdraw a permission the subbie never withdrew.

Staff can change a recorded value too, via `PATCH /api/admin/leads/[id]/whatsapp-opt-in` and
the control on the lead detail page (audited as `whatsapp_opt_in_changed`). It takes a strict
boolean: there is **no route back to `null`**, because "never asked" is a fact about the past
and cannot be restored by picking it from a menu.

**Still not built:** consent **withdrawal** and data **erasure** — the privacy page promises both and there is no mechanism that
deletes anything (see [docs/consent-withdrawal.md](docs/consent-withdrawal.md)). What *does* exist, since
13 Aug 2026, is [lib/privacy/erasure-map.ts](lib/privacy/erasure-map.ts): a pure, tested declaration of
every store holding lead data and what must happen to each. **It deletes nothing** — it is the reviewable
policy the eventual mechanism has to implement, and it exists because the obvious implementation (delete
the `leads` row, let the cascades run) **reports success while leaving data behind**: three tables are
`ON DELETE SET NULL` so their rows survive orphaned (including `whatsapp_messages`' free-text bodies),
six carry `lead_id` with **no FK at all** (including `parsed_statements`, the full parsed transaction
set, and `parsed_cis_statements`, the same position for a CIS submission's figures), and Storage objects are referenced **by path**, so no row delete has ever removed an uploaded
statement. The opposite error is equally real and equally pinned by test: `admin_audit_log` and
`payments` **must survive** under Art. 17(3)(b)/(e).

> Full detail (flows, endpoints, stores, invariants) → [.claude/rules/lead-capture.md](.claude/rules/lead-capture.md) — loaded automatically when you work in these files.

## Cookie Consent & the Meta Pixel

A first-party `quibo_consent` cookie drives an opt-in `analytics_ads` category that gates
the Meta Pixel; the same provider also **suppresses** the banner and the Pixel on
`/admin` and `/login`, so a staff member's marketing-site consent can't leak analytics onto
an internal page. `/dashboard` came OUT of this list in Task 9, ahead of the customer
dashboard itself landing in Task 11 — so there was never a commit where a real customer sat
on `/dashboard` with consent still suppressed. As of Task 11, `app/dashboard/page.tsx` gates
on its own `CUSTOMER_DASHBOARD_ENABLED` flag ([config/customer-dashboard.ts](config/customer-dashboard.ts))
and renders the real customer case overview, not the staff placeholder — a real data subject
is now on `/dashboard` and gets the banner like any other customer page.

> Full detail (flows, invariants, the route gate) → [.claude/rules/consent.md](.claude/rules/consent.md) — loaded automatically when you work in these files.

## Customer MFA (TOTP) — built, default OFF

A second factor on `/dashboard`, so an intercepted magic link is not on its own enough to open a subbie's claim — that surface holds their UTR, NI number, date of birth, address, bank details, parsed statements and prepared SA100/SA103S. Supabase-native TOTP: enrol and remove at `/dashboard/security`, challenge at `/login/verify`.

**Two flags** ([config/mfa.ts](config/mfa.ts)), both env-driven and unset ⇒ false: `CUSTOMER_MFA_ENABLED` (does the enrolment surface exist here) and `CUSTOMER_MFA_REQUIRED` (must every customer hold a factor). The second is **DERIVED as `REQUIRED && ENABLED`**, so a config that demands a factor while offering no page to enrol one degrades to "not required" instead of locking every customer out of their own refund. Note the direction: failing *closed* here would be a self-inflicted outage, not a control.

⚠️ **ENFORCEMENT IS APP-LAYER, AND AN `aal2` RLS POLICY WOULD BE INERT HERE.** The standard Supabase advice is a restrictive policy keyed on the `aal` claim, and it is wrong for this repo: every table has RLS enabled with **no policies** and all reads go through the **service-role** client, which bypasses RLS. Such a policy would protect nothing while looking exactly like the control an attestation describes. The rule is one pure function ([lib/auth/mfa-gate.ts](lib/auth/mfa-gate.ts)) applied at one choke point ([lib/auth/customer-session.ts](lib/auth/customer-session.ts)) — `getCurrentProfile()` is composed, never taught about MFA, because it is shared with `/admin`.

⚠️ **A VERIFIED FACTOR IS ENFORCED REGARDLESS OF EITHER FLAG.** "Optional" means optional to *enrol*, never optional to *present* — the alternative is a factor that exists and protects nothing. Two corollaries that look like bugs and are not: an **unverified** factor is ignored entirely, so an abandoned enrolment cannot lock anyone out; and `aal2` is **not** evidence a factor exists (enrol → reach aal2 → unenrol leaves exactly that state), so under mandatory MFA such a customer is sent to enrol rather than waved through.

⛔ **THIS DOES NOT CLOSE PLAID ATTESTATION 4 while `CUSTOMER_MFA_REQUIRED` is false.** The wording is that the application "has implemented" MFA, and optional MFA very likely does not meet it — do not tick that row; the project's one rule is that a false attestation is worse than an open gap. Also keep the rows distinct: **attestation 4 is the CUSTOMER login; attestation 8** (closed 26 Aug 2026, console MFA on Supabase/Cloudflare/GitHub/Stripe) **is internal systems.** They read almost identically and sit four apart. Both gates the task note put ahead of this build were still shut when it was written: the non-agency determination had been silent since our 17 Aug compliance request, and the mandatory-vs-optional question had not been put to Sara.

**Recovery is a human step and there is no way around it:** Supabase returns **no recovery codes** and customer sign-in is magic-link only, so a lost authenticator needs `POST /api/admin/customers/mfa/unenrol` — admin-only and **fail-closed on audit** (it is an MFA bypass, so an untraced one must not exist), and it **logs before deleting**, inverting login-link's order because this deletion cannot be re-minted.

> Enablement order, and the per-project Supabase console setting that must be on first → [docs/customer-mfa-enablement.md](docs/customer-mfa-enablement.md).

## Document Intake

Two surfaces — an optional bank-statement step inside [components/Calculator.tsx](components/Calculator.tsx) and the tokenised page at [app/upload/[token]/page.tsx](app/upload/%5Btoken%5D/page.tsx), which carries **both** the single-use CIS submission and a repeatable bank-statement one — hand source documents over as **files + metadata only** at the point of upload. Bank statements therefore have **three ownership proofs** — this used to say two:
a calculator session, that upload token, or a signed-in customer's own verified
`findAdoptableCases(profile.email)` match via `POST /api/dashboard/bank-statements/submit`
(`session_id` NULL marks either the token or the dashboard door, since neither has a
calculator session to bind to). The token door exists because 28 of 31 live leads are Meta/cohort imports with no session, so the session check rejected ~90% of real customers **in the store**, leaving `bank_statement_uploads` empty; it reuses the CIS link rather than minting a second one because 46 of 47 minted links expired unused. The dashboard door exists for the mirror-image gap: a returning signed-in customer has neither the anonymous calculator session nor a staff-minted link, so before it shipped `/dashboard` had nowhere to send a second upload from. Parsing and categorisation are separate, flag-gated steps downstream of that upload (see the table below) — neither feeds back into the calculator estimate, which stays a single-pass figure computed before any document is read. Files land in **private** Supabase Storage buckets; backing tables have RLS on with no policies (service-role only). The return-declaration gate **is mounted** — in the calculator's `"declaration"` step (behind `PAPER_POST_FLOW_ENABLED`, on in staging and production) and on the tokenised CIS upload page — so `return_declarations` carries real records. Past that gate, the prepared return now ends in a **route choice** rather than a single output: the printed SA100 + SA103S to sign and post, or a box-by-box online handover to type into the subbie's own HMRC account (`POST /api/prepared-return?format=boxes` → [lib/filing/online-handover.ts](lib/filing/online-handover.ts)). The two deadlines are the reason the choice exists and they are **config, not prose** — `SA_PAPER_FILING_DEADLINE` / `SA_ONLINE_FILING_DEADLINE` in [config/hmrc-boxes.ts](config/hmrc-boxes.ts), statutory for the form year and to be bumped with it. Both routes are reshaped from the **same** `prepareSa103sReturn` call — no figure is recomputed for either — and both sit behind `PAPER_POST_FLOW_ENABLED` with **no second flag**. The handover sends **no identity or bank detail to the browser**: `onlineHandoverFrom`'s return value is a PII allow-list, built field by field, because `PreparedReturn` carries the subbie's name, UTR, NI number, date of birth, address and bank details and this payload goes straight to the client.

**Current state of the pipeline** — status only; the mechanism behind each row is in the rule:

| Stage | State |
| --- | --- |
| Statement parsing ([lib/statement-parse/](lib/statement-parse/)) | Pure library, wired behind `AI_PARSE_ENABLED` ([config/ai-parse.ts](config/ai-parse.ts)), which is unset (off) *in code* but **now SET in both staging and production** (12 Aug 2026). **No longer "admin-triggered only" — that statement is now false.** A customer's upload can now drive parse and categorise with no operator click at all, via the `waitUntil` trampoline behind `AUTO_PIPELINE_ENABLED` ([config/auto-pipeline.ts](config/auto-pipeline.ts)); the trigger is hooked into `writeBatch` ([lib/bank-statements/store.ts](lib/bank-statements/store.ts)) so all three upload doors reach it. **Do not overstate this: `AUTO_PIPELINE_ENABLED` is off in code and unset in BOTH staging and production** — nothing fires automatically anywhere today, and enabling it is a separate, deliberate human step (see [.claude/rules/document-intake.md](.claude/rules/document-intake.md)'s "concurrency is now locked" note for the lease that serialises automatic runs against each other). The admin route **remains, unchanged, as the fallback** — bypassed when the flag is on, never removed. `ANTHROPIC_API_KEY` is **present by name in BOTH environments** (`wrangler secret list`, checked 18 Aug 2026) — so the older "production is inert until the secret is set" line is wrong, but a listed **name is not evidence of a non-empty value**: a non-interactive `wrangler secret put` uploads `""` and still prints success, and only `readEnv`'s `length > 0` check notices (503 `not_configured`). A secret cannot be read back, so **prove it behaviourally** — `npm run probe:anthropic-key` asks the deployed Worker for a nonexistent batch, reaching the credential check and stopping at the batch lookup (404 `not_found` ⇒ non-empty; 503 ⇒ empty), transmitting nothing. **BOTH environments are now proven non-empty** — staging and then production, each returning 404 `not_found` on 18 Aug 2026, production confirmed from a `quibo.co.uk` tab with the host echoed in the result. They had to be proven **separately**: the secret is per-environment and the staging pass transferred nothing, which is how the distinction was first missed (see the corrections list). What is proven is **length, not validity** — the route checks `length > 0`, then hands the key to Anthropic, so a wrong-but-non-empty key passes this and fails later, at the model call, as an auth failure against a customer's file. Nothing has exercised the key against Anthropic yet, so **the first real parse is still the first proof that it works**. quibo-live has run **zero** parses (0 batches, 0 proposals, 18 Aug 2026), so the first real customer's upload is also this key's first exercise. Transport lives outside it in [lib/anthropic/](lib/anthropic/); Anthropic is an **active** sub-processor, published on /privacy. |
| Categorisation ([lib/expense-categorise/](lib/expense-categorise/)) | **WIRED and now ENABLED**, behind TWO gates that must both hold: `EXPENSE_CATEGORISE_ENABLED` ([config/expense-categorise.ts](config/expense-categorise.ts)), unset (off) *in code* but **SET in staging and production** (12 Aug 2026), and `EXPENSE_TAXONOMY_SIGNED_OFF` ([config/expense-categories.ts](config/expense-categories.ts)), `true` since 5 Aug 2026. **No longer admin-triggered only, for the same reason as the parse row above** — it fires automatically behind `AUTO_PIPELINE_ENABLED`, off in code and unset everywhere until someone sets it; the admin route stays as the fallback, bypassed rather than removed. Still a **separate** var from `AI_PARSE_ENABLED` — a distinct disclosure, so enabling one never implies the other. Transmitted via `POST /api/admin/bank-statements/[batchId]/categorise`, which writes the append-only `categorise_proposals` table. Aaron's **cash basis for everyone** (7 Aug 2026) deleted the `capital_item` outcome — tools and plant are ordinary expenses in the year paid, so the £3,000 digger is treated like the £30 drill. |
| Live questions ([lib/live-questions/](lib/live-questions/)) | **BUILT and WIRED** — `QuestionRunner` + `POST /api/dashboard/answers`, now fed real proposals for the case's newest reconciled batch via `loadCaseProposals`. Gated the same way as the categorise route: `EXPENSE_TAXONOMY_SIGNED_OFF` false 404s this page too. Two limits stay true regardless: `EXPENSE_CATEGORISE_ENABLED` defaults off, so a lead nobody has run the admin categorise route against is asked nothing beyond the **unconditional** questions — `use_of_home_hours`, `turnover_declared`, `cis_materials_declared`, `disposal_proceeds` and, since 25 Aug 2026, **`vehicle_roster`** (which used to hang on the categoriser having produced a `motor_and_fuel` group, so a subbie who runs a vehicle in cash was never asked and silently lost both the mileage claim and any capital allowance — an empty roster is now the "no vehicle" answer, offered only when there is no motor spend to strand); and a lead with no `tax_year` is **refused, not defaulted**, by the categorise route, so such a lead can never have been categorised at all — that refusal is now belt-and-braces, since `leads.tax_year` is **NOT NULL and mandatory at capture** (12 Aug 2026) with the historical import rows backfilled. |
| Recompute ([lib/recompute/](lib/recompute/)) | **BUILT, pure** — no network, no clock, deterministic. Turns `ConfirmedClaim[]` plus the case-level answers into the SA103S boxes via the existing `computeSa103sBoxes`, never a second copy of the box arithmetic. **REFUSES rather than approximates** on THREE inputs: a tax year we hold no signed-off figures for (only 2025/26 exists, while `TAX_YEAR_OPTIONS` offers four); a region we hold no signed-off bands for (via `isSupportedTaxRegion`, the same predicate as the calculator's gate, so Scotland re-opens everywhere at once); and a missing turnover — box 9 is **declared by the customer** (`turnover_declared`), never derived from CIS statements, which cover CIS work only and would understate turnover and so overstate the refund. A car on actual costs is priced separately by `computeCapitalAllowances` and reaches **box 24.1 or box 25, never box 20** — it reduces box 28 instead of the expense total, so it is carried apart from `ExpenseComponents.withheld` and never folded in. **WHICH of the two is decided by ONE predicate**, `allowanceTreatment(gramsPerKm, newAndUnused)` in [config/capital-allowances.ts](config/capital-allowances.ts), which returns the rate *and* the box together so they cannot disagree: a new, unused zero-emission car takes the 100% first-year allowance in **box 24.1**, everything else a writing-down allowance in **box 25** — including a *second-hand* electric car, which drops to the main pool at 18% (Aaron, 18 Aug 2026). New-and-unused is necessary but **not sufficient**: only a zero-emission car can reach the 100%, so a brand-new 45 g/km hybrid is main pool. `CapitalAllowanceComponents` therefore carries **two totals and no combined one** — box 28 subtracts their sum, so a lingering total would sit one careless `+` from relieving the same car twice. It WITHHOLDS per vehicle, never estimates, on: no signed-off capital-allowance rates for the tax year (`capital_allowance_rates_not_signed_off` — only 2025/26 exists); a car not bought in the tax year, whose pool balance we don't hold (`capital_allowance_not_first_year`); outstanding CO2, private-use or new-and-unused answers (`capital_allowance_inputs_outstanding` — the last of those only for a zero-emission car, where alone it can change the figure); and a finance agreement needing a human (`capital_allowance_finance_type_for_review`) — which since 21 Aug 2026 is **much rarer and means something narrower**: PCP and "not sure" no longer stop dead, because `resolveFinanceType` sorts them by one further question ("at the end of the agreement, can you keep the car?") into buckets Aaron had **already** ruled on in his own category list — a route to ownership is his "hire purchase / finance agreement under which they will or may become the owner", and no route is his lease. That adds **no new tax rule**; reaching this withheld reason now means the customer answered "I can't tell from my agreement", which is a genuine hold rather than a whole category waiting on a policy. A **lease** is the one case that is a decided nil rather than a withholding: no allowance on the car's value at all, and its payments are already relieved as ordinary motor spend through categorisation. **Disposal proceeds** of previously-expensed kit reach **box 10**, never turnover, which also changes box 21 to the form's printed `box 9 + box 10 − box 20`. The **box number itself is now confirmed** — Aaron, 21 Aug 2026: "Box 10 is correct if on a cash basis" — so box 30 is ruled out and the old "we chose the number" caveat is closed. ⚠️ **His confirmation carried an exception, and it is the half that needed building**: cars "will be dealt with on the capital allowances, so we need to know if the disposal proceeds relate to cars or anything that capital allowances should be claimed on". A car's cost never reached box 20, so taxing its proceeds in box 10 while the allowance side goes unadjusted is a wrong return that reconciles perfectly. Hence `disposalPlacement` in [config/disposal.ts](config/disposal.ts) — the one door, which takes the amount **and** a `DisposalAssetKind` and hands back a named reason rather than a bare figure. Nothing reaches box 10 until the customer has said it was not a car. **A VAN IS ORDINARY KIT, not the exception**: under the cash basis its purchase was an expense, so its sale really is box 10 income — reading the carve-out as "any vehicle" would withhold a disposal that should be declared. **Mounted** on `/dashboard/questions` once every question is answered; every refusal falls back to the plain card rather than showing a figure. `POST /api/dashboard/authorise` records the customer's authorisation into the append-only `return_authorisations` table, **recomputing server-side** and snapshotting the figures — the body carries a lead id and nothing else. Nothing downstream acts on it yet. |
| Auto second-check ([lib/recompute/second-check.ts](lib/recompute/second-check.ts)) | **BUILT and now OPEN.** `SECOND_CHECK_SIGNED_OFF` ([config/second-check.ts](config/second-check.ts)) is **`true`** since 19 Aug 2026 on Aaron's figures of 18 Aug: **30% of turnover** (half the 60% placeholder he was offered, so materially stricter) and **£5,000** on a single claim. The per-category rule is **DELETED from the type**, not disabled — he said "Any single expense category — Don't need this one", and a missing union member forces a fresh conversation where a dormant constant would not. Deterministic rules only, **no model**: whether a claim is over-claimed is a regulated judgement. `evaluateSecondCheck` still takes its thresholds as an argument so the arithmetic is asserted independently of what is signed off; `runSecondCheck` is the one door a flag reaches a customer through. **A flag now ASKS rather than blocks** — his ruling was "ask them to double-check and confirm it", so `POST /api/dashboard/authorise` 409s on a first attempt but accepts an `acknowledgedFlagCodes` set that it re-validates against the flags it recomputes on that request (never a boolean — that would be bypassable by a direct POST), and snapshots the accepted codes onto the append-only row. ✅ **EVERY THRESHOLD IS NOW HIS — the materials rule is LIVE, and it fires on ANY shortfall.** `minMaterialsClaimedRatio` was the last one that was ours and inert; asked for a percentage on 21 Aug 2026 he declined to name one and set a zero tolerance instead: "anything below what's on the CIS statement is just a warning, and they can either accept it and move on or correct it". So `1.0` is the encoding of "any shortfall", not a placeholder — `claimed / declared < 1.0` fires a penny short and stays quiet on an exact match. ⚠️ **He was given the counter-argument and overruled it**, so do not "restore" it: the field used to argue a tolerance was *required* because some shortfall is normal (VAT, cash purchases, a different tax year) and a strict test "would fire on almost every honest case and train people to click past the check". That reasoning went to him verbatim, with the examples. The alarm-fatigue risk is real and unresolved — if the flag proves noisy against real categorised data that is a finding to take **back to him**, never a licence to invent a tolerance he did not give. It is also the one flag pointing at money the subbie is **owed** rather than at an over-claim, which is why over-firing here costs a click and under-firing costs the relief. ⚠️ **A car's capital allowance is outside every rule here by construction** (they run over box 20; an allowance reaches box 24.1 or 25 and reduces box 28), so the single largest deduction the product can produce is unexamined. |
| Export to Aaron | **Not built.** |

Two invariants hold the pipeline together. An unreconciled statement **cannot** reach
categorisation — the `Reconciled<T>` brand makes it a compile error, not a convention. And
categorisation emits `Proposal` values and **never** a claim: only the live-questions step
produces `Confirmed`, which is what stops an AI-suggested category landing on a return
unconfirmed.

> Full flows, endpoints, the taxonomy's deliberate gaps, and the not-built scope → [.claude/rules/document-intake.md](.claude/rules/document-intake.md).

## Paper-post filing (SA100 + SA103S) — LIVE in production

The one customer-facing surface that produces a **real HMRC return**. The calculator's `prepare_return` step collects the SA100 personal details, and `POST /api/prepared-return` returns the filled **official** forms: `?format=pdf` gives **11 pages** (cover sheet + SA100 TR1–TR8 + SA103S SES1–2), which the subbie checks, **signs and posts themselves**. Software-not-agent — Quibo prepares the figures, the subbie files. The flow is **stateless**: tax-identity PII passes through it and **nothing is persisted**.

`PAPER_POST_FLOW_ENABLED` ([config/paper-post.ts](config/paper-post.ts)) is env-driven and **default-closed** (unset ⇒ the CTA never renders, the `prepare_return` step is unreachable, and the route 404s) — but it is **`true` on BOTH staging and production** following Aaron's sign-off on **24 Jul 2026**. Treat this as **live, not pending**: the mounted `DeclarationGate` is the only door into it, which is why `return_declarations` carries real records. The SA103S coordinate overlay ships to customers too (`SA103S_PDF_LAYOUT_SIGNED_OFF`, `true` since 3 Aug 2026); the optional SA110 tax-calculation pages do **not** (`SA110_BOXES_SIGNED_OFF` is `false`, so the output stays 11 pages — 13 if that gate ever opens).

It **REFUSES rather than mis-files.** Each of these is a 400, never a best-effort return: a tax year that isn't the single form year committed to `public/hmrc/` (while `TAX_YEAR_OPTIONS` offers four), turnover at or above `SA103S_SHORT_FORM_TURNOVER_LIMIT` (£90k — that subbie needs SA103F, and box 9 physically holds five digits), and an unsupported region via `isSupportedTaxRegion`. A wrong figure here is not a rendering bug; it is a wrong tax return that looks perfectly filled in.

> Full detail, and the traps that have each already produced a convincing wrong return → [.claude/rules/filing.md](.claude/rules/filing.md).

## HMRC MTD ITSA — sandbox de-risking only (NOT an integration)

[hmrc-sandbox-test/](hmrc-sandbox-test/) is a **standalone** project probing the HMRC **sandbox**. It is
**not** wired into the app and adds no HMRC dependency — the app's HMRC surface stays entirely offline/paper,
and nothing here submits anything to HMRC. **Never lift `lib/fraud-headers.ts` into production unchanged**:
fraud-prevention headers are a legal requirement whose authenticity HMRC audits, and a CLI cannot honestly
produce most of them (every fabricated value is marked `// SYNTHETIC:`). Because MTD IT is mandated only
above £50k/£30k/£20k, **the manual CIS upload stays permanently**.

> Full detail (flows, endpoints, stores, invariants) → [.claude/rules/hmrc-sandbox.md](.claude/rules/hmrc-sandbox.md) — loaded automatically when you work in these files.

## Billing (Stripe) — TWO prices, one per cohort

A **one-off fee** charged when we hand the return over, via a saved-card mandate. Live keys are wired on
production and **`BILLING_ENABLED` is `true`** ([config/billing.ts](config/billing.ts), 13 Aug 2026). The fee
lives in config, **never in Supabase**; only Stripe id references are persisted, never card data. The mandate
form **is mounted** (dashboard authorisation step, 12 Aug 2026) and the charge fires **at handover** — when
the customer authorises their figure.

⛔ **"First-20 stays free" IS NO LONGER TRUE — corrected 19 Aug 2026, and it is the claim most likely to be
repeated from memory.** Rich priced that cohort at **£10** on 12 Aug 2026 ("We give them the discount as long
as they do us video review"), so there are now **two prices and both cohorts are chargeable**:

| Cohort | Price | Where it comes from |
| --- | --- | --- |
| `first-20` (`LAUNCH_COHORT`) | **£10** flat, whatever the claim | `INTRODUCTORY_FEE_AMOUNT`, in exchange for a video review (**not enforced** — it happens after the charge, so no gate and no clawback) |
| `test-2` (`PAID_COHORT`) | **£49** under a £999 claim, **£99** at or over | `bandedFeePence` — the figures published on `/` and `/terms` |

**Those two were INVERTED in code until this fix**, and both halves read as deliberate: `feeToChargePence`
returned £10 for *every* cohort and discarded the band it had just computed, while `isBillingEligible` admitted
`PAID_COHORT` **alone**. So the group Rich agreed should pay £10 could not be charged at all, and the group
whose £49/£99 is published would have been charged £10. Nobody was ever charged either figure (`payments` was
0 rows on quibo-live), so there was nothing to unwind — **do not "restore" either half**.

⛔ **AND THE £10 IS NOW CLOSED TOO — 29 Aug 2026. A NEW LEAD PAYS THE BANDS.** Rich ended the launch price in
the Gmail thread **"Update"** (he put £10-vs-£50 to Gabriel and floated a half-price-off-£99 discount; Gabriel's
reply ended the £10, skipped the discount, and kept the published £49/£99 — Rich commented inline on the rest of
that email and **not** on pricing, so it is decided, not pending). The table above still describes both prices
correctly; what changed is **which cohort a new lead is assigned**, and therefore that `test-2` — not
`first-20` — is the row that applies to anyone arriving today.

**It took TWO lines, and each alone is a trap:**

- `LAUNCH_COHORT_ALLOWANCE` 20 → **`0`** — no launch places remain. An offer *withdrawn*, not a count that ran
  out: **one** client had ever been served.
- `PAID_COHORT_ASSIGNMENT_ENABLED` → **`true`**. Alone it does nothing, because `cohortForServedCount` also
  needs `served >= LAUNCH_COHORT_ALLOWANCE`, which failed at 1 of 20.
- ⚠️ **`INTRODUCTORY_PRICING_ACTIVE` STAYS `true` — it is NOT the way to end the £10.** It governs whether
  `LAUNCH_COHORT` is chargeable *at all*, so flipping it makes that cohort **free**, not banded. Deliberate:
  ending the introductory phase must never silently charge a testimonial customer full price.
- ⚠️ **To reopen the launch offer, raise the allowance too.** Reverting `PAID_COHORT_ASSIGNMENT_ENABLED` alone
  puts every new lead back on `first-20` and reintroduces the £10 by the back door.

**Nobody was repriced, and the live check inverted an assumption worth keeping.** All three uncohorted/launch
rows on quibo-live were Gabriel's own rehearsals (`gabriel+subcontractor3-4@move37.fun`, "John Doe" / "Jane
Doe", 28 Aug), including the one holding a saved £10 mandate — so **no real customer had ever been assigned a
cohort or charged**, and write-once protected nobody because there was nobody to protect. Census at the close:
28 `first-20-free` + 5 `internal` + 2 NULL + 1 `first-20`; `payments` two £10 rows, both rehearsals. ✅ **The
three 28 Aug rows were relabelled `internal` on 1 Sep 2026** (docs/stripe-go-live.md §8 — a hand-run write,
since `supabase-live` is read-only), so the census now reads **28 `first-20-free` + 8 `internal` = 36, with
0 `first-20`, 0 `test-2` and nothing NULL**: every live lead sits in an unchargeable cohort, and no row can be
assigned a price on first use. `test-2` goes to 1 with the first real lead after this ships.
⚠️ **`payments` is no longer 0 rows on quibo-live** (2, both rehearsals), so do not repeat that line from the
paragraph below. **Re-count rather than trusting this one** — same §8.

**The one customer-facing surface that had to move with it:** [components/upload/NextStepsPanel.tsx](components/upload/NextStepsPanel.tsx)
is the only page naming a price, and it read the £10 from config unconditionally — its own header comment said
*"never mention the £49/£99 bands here"*. Shipping the config change alone would have quoted £10 to a subbie
then charged £49 or £99. It now names both bands and the inclusive £999 boundary, from config.

**What used to stop a charge, kept because the reasoning is still load-bearing.** Pricing the launch cohort made
money movable; `PAID_COHORT_ASSIGNMENT_ENABLED` (#335) stopped the bands being handed out on a row count. Both
sides of that are now spent — the flag is open and the cohort it used to protect is closed — but:

- What still refuses a charge: `isBillingEligible` rejecting unpriced cohorts (NULL, `INTERNAL_COHORT`,
  `LEGACY_FREE_COHORT`), and the absence of a saved mandate. ⚠️ **NOT the 28 July leads** — moved to
  `first-20-free` on 19 Aug 2026 and unchargeable. The exposure is the NEXT NEW lead, which now saves a card at
  **£49 or £99**, not £10 — which is why `config/subprocessors.ts` flipped Stripe to `active` ahead of it.
- Why the promotion was a flag and not a counter, and why that argument no longer decides anything: the served
  count is an **interpretation** with a known undercount, **nothing watches** the 20th authorisation, and the
  money-back wording is still **not built**. None of those were resolved — the pricing decision took the
  promotion out of the counter's hands entirely. The money-back gap in particular is **still open**.

Two older "nothing can be charged yet" reasons have **lapsed** — verify before repeating either.
`CUSTOMER_DASHBOARD_ENABLED` is **`"true"` in both wrangler environments** ([wrangler.jsonc](wrangler.jsonc):104
production, :303 preview) and on `main`, so `/dashboard` renders and the mandate form with it; `leads.cohort`
**and** `return_authorisations` **both exist on quibo-live** (the 12 Aug migrations landed with release #305 on
14 Aug, so the "develop→main has never merged" premise those notes rest on is itself stale). `payments` was 0
rows at 18 Aug 2026.

✅ **The 3 formerly NULL-cohort live leads were internal, not customers, and the backfill labelling them was
APPLIED on 19 Aug 2026.** Two are Aaron (`aaron@ablm.co.uk`, the accountant) and one is Gabriel, all
`plumber-tax-calculator` on 31 Jul 2026 within three and a half minutes, no documents, no follow-through; they
were NULL because the `leads_cohort` backfill keyed on the Meta import campaign. They now carry
`INTERNAL_COHORT` (`"internal"`), which is unchargeable because `isBillingEligible` enumerates the priced
cohorts and this is not one. **The live census is 28 `first-20` + 3 `internal`, nothing NULL** (verified after
the write; the 28 Meta rows were untouched then, and have since moved to `first-20-free` — see below).
**Since risen to 5 `internal` (33 rows total)** — PR #397 relabelled two more rehearsal leads `internal`; this
paragraph's 3 is a point-in-time count from the 19 Aug write, not the current one. This landed with hours to spare rather than by luck: NULL was
**not a resting state** — `resolveCohortForLead` assigns a cohort to any lead lacking one, and #336 then made
that cohort the **£10 launch cohort**, so an unlabelled staff row re-entering the flow would have been asked to
save a card and charged £10. Run by hand in the Supabase SQL editor, not as a migration, because `supabase-live`
is `--read-only` — so it exists in no migration history and [docs/stripe-go-live.md](docs/stripe-go-live.md) §8
is the only record. **Re-count rather than trusting this paragraph** — same §8.

⚠️ **HISTORY — read the £10-closure block above first; the "chargeable today" claim below is SPENT.** This
paragraph explains why `first-20` and `first-20-free` are separate strings, which is still true and still
load-bearing. What is no longer true is its conclusion that a new lead is assigned `first-20` at £10: since
29 Aug 2026 a new lead is assigned `test-2` at £49/£99. Keep it for the split's reasoning, not for the census
or the price.

⚠️ **THREE COHORTS NOW, AND ONLY ONE IS CHARGEABLE TODAY.** #336 priced `first-20` at £10 while
`resolveCohortForLead` hands that same cohort to **every new lead** (served count 0), so one string briefly
meant both "acquired in July under a launch offer we cannot reconstruct" and "new lead who pays £10". The 28
July Meta leads are therefore split out into **`LEGACY_FREE_COHORT` (`"first-20-free"`)**, never chargeable,
leaving `first-20` as the £10 cohort for new leads. Charging a new lead £10 is uncontroversial — nobody promised
them a free check; charging the July 28 might be charging on a promise we made and **cannot produce**
(`lead_import_batches.consent_statement` is NULL, source `not_captured`, and its note says the wording shown to
them is not recoverable). The split makes that unanswerable question moot rather than betting a charge on it.
Gabriel, 19 Aug 2026: those 28 are a month old with 0 authorisations and will "probably never reply" — the leads
that matter are the new ones. It does **not** touch `LAUNCH_COHORT_ALLOWANCE`, which counts authorised returns,
not cohort rows. ✅ **DONE — code and rows both**, the latter hand-run on quibo-live on 19 Aug 2026 and
verified: **28 `first-20-free` + 3 `internal`, with 0 `first-20` and 0 NULL**. That last reading holds only
until the first new lead arrives, which will be assigned `first-20` and IS chargeable at £10 — intended, not
drift. The `internal` count has since moved too, but for a different reason than drift: PR #397 relabelled
two more rehearsal leads `internal`, so the census is now **28 `first-20-free` + 5 `internal` = 33**. Like the `internal` backfill, it was a hand-run statement rather than a migration, so
[docs/stripe-go-live.md](docs/stripe-go-live.md) §8 is the only record. Re-count rather than trusting this
paragraph — same §8.

> Full detail (flows, endpoints, stores, invariants) → [.claude/rules/billing.md](.claude/rules/billing.md) — loaded automatically when you work in these files.

## Bank feed (UK Open Banking / Plaid) — built, default OFF

A **single attended pull** of up to 24 months of transactions at connect time, then nothing — no background
refresh, no consent renewal, no token-refresh scheduling. Built end-to-end but **dark in every environment**:
`BANK_FEED_ENABLED` in [config/bank-feed.ts](config/bank-feed.ts) defaults **false** and stays false until
the provider confirms the data-recipient model **in writing**; nothing in the customer journey links to it.
The narrower routes gate is sandbox-only, so the override is **inert against real bank data**. The manual
bank-statement upload remains the shipping intake path.

**Two providers behind one seam.** **Plaid** is primary (FRN 804718) after **TrueLayer declined Quibo's
application in July 2026, giving no reason**; TrueLayer's implementation is kept working as the fallback, so
`BANK_FEED_PROVIDER` is a one-line switch. Plaid's flow is **sandbox-proven** (`npm run probe:plaid`, green
2026-07-29) — but that proves the plumbing, NOT that any real bank returns the 24 months the estimate needs;
the sandbox returned ~1 month and cannot answer that question.

> Full detail (flows, endpoints, stores, invariants) → [.claude/rules/bank-feed.md](.claude/rules/bank-feed.md) — loaded automatically when you work in these files.

## Admin Dashboard (internal) — feature-flagged, default OFF

An **internal, staff-only** dashboard behind Supabase magic-link auth, **off by default**: the gate
`ADMIN_DASHBOARD_ENABLED` in [config/admin.ts](config/admin.ts) defaults **false**, and the
[middleware.ts](middleware.ts) matcher is scoped to `/login`, `/admin`, `/dashboard`, `/api/admin/*` only —
customer routes are never touched, and when off `/admin` + `/api/admin/*` `notFound()`. That flag gates
**less than the matcher lists**: `/dashboard` rides `CUSTOMER_DASHBOARD_ENABLED`, and the shared sign-in
surface (`/login`, `/auth/callback`, plus middleware's session refresh) rides the derived
`AUTH_SURFACE_ENABLED` ([config/auth-surface.ts](config/auth-surface.ts)) — the union of the two — so a
customer-only environment can actually sign a customer in. Redirects for a signed-in user go through
`signedInHomePath` ([lib/auth/home-path.ts](lib/auth/home-path.ts)) so nobody lands on a dark route.
Edge-runtime `middleware.ts`,
**not** Next 16's Node-only `proxy.ts` (OpenNext/Workers rejects Node.js middleware). Auth handles
**identity only** — every PII/table read still goes through the service-role client. CIS
`utr_encrypted`/`ni_encrypted` are shown as "provided/not" and **never decrypted**. Three routes are
**fail-closed on audit** (`file-url`, `login-link`, `cis-documents/link`): no audit row ⇒ no credential.

> Full detail (flows, endpoints, stores, invariants) → [.claude/rules/admin-dashboard.md](.claude/rules/admin-dashboard.md) — loaded automatically when you work in these files.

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

- **Spelling: British English, everywhere we author prose or names** — copy, comments, commit messages, PR titles and bodies, docs, and our own identifiers. The product is a UK CIS tax-refund tool: subbies read the copy, and the domain is HMRC's, so `organise`/`categorise`/`normalise`, `-our` (`behaviour`, `colour`), `analyse`, `licence` (noun) / `license` (verb), `cancelled`. **This deliberately overrides the American-English default in `~/.claude/CLAUDE.md`**, which defers to a repo's own convention on conflict — stated here explicitly so a session reading the global rule doesn't find this repo silent and switch it.
  - **Never respell a name we don't own.** External identifiers keep their source spelling: the `authorization` HTTP header, `unauthorized` as a wire-level error code, Biome's `organizeImports`, `next/image`'s `unoptimized`, OAuth's `authorization-code` grant, npm package names, and anything quoted from a third party. The rule governs prose and *our* names, not names we have to match — respelling one of those is a bug, not a correction.
  - **Known legacy, don't "fix" it piecemeal:** `normalizeDisplayName` / `normalizeAvatarUrl` ([lib/admin/profile-fields.ts](lib/admin/profile-fields.ts)) and `normalizeE164` ([lib/admin/phone.ts](lib/admin/phone.ts)) predate this rule and are ours. They're slated for a rename in one pass, so a *new* `normalize*` is wrong while these three stay until then.
- **Routes:** trade slugs are `<trade>-tax-calculator` (kebab-case), defined in `config/trades.ts`.
- **Files:** components PascalCase (`Calculator.tsx`); config/lib modules kebab-case (`tax-rates.ts`).
- **Git branches:** `main` (production) / `develop` (default integration); all work happens on branches cut from `develop` — see [Branching & Git Workflow](#branching--git-workflow) for the full rule.

## Work Ethics and Organization

The **behavioural rules** — fix at cause, one fix at a time, be-better-not-just-helpful, Karpathy (think before coding / simplicity first / surgical changes), comment on changes, detailed summaries — now live **globally** in `~/.claude/rules/` (they used to be duplicated here as `.cursor/rules/*.mdc`) and apply to every project; follow them here too.

Repo-specific:

- **Testing** — keep the engine tests green and add cases for new behaviour ([testing.mdc](.cursor/rules/testing.mdc)).

## Subagents

Project-scoped subagents live in [.claude/agents/](.claude/agents/) and are available to delegate focused work. Each is defined by a Markdown file with frontmatter (`name`, `description`, and an optional `tools` allow-list — auditors and reviewers are scoped read-only so any change routes back through the main session for approval).

The live roster — each agent's name, purpose, and `tools` allow-list — is the frontmatter of the files in
[.claude/agents/](.claude/agents/), which every session already lists. Read those rather than duplicating them here.


When adding commands or changing structure/conventions, update this file (and keep README in sync rather than duplicating).

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
