# CLAUDE.md – TaxBack (Quibo) Development Guide

This document is the **development guide** for AI and developers working in the repo. For getting started (install, first run, deploy), see [README.md](README.md). **README** is for humans and setup; **CLAUDE.md** is for code layout, commands, conventions, and the design system.

> **Deep-reference detail lives in [.claude/rules/](.claude/rules/).** To keep this file scannable, the full write-ups for the design system, analytics event payloads, document intake, and the git-workflow internals have moved there; each section below keeps a summary + pointer.

## Corrections & gotchas

A running list of mistakes to not repeat. **Append whenever a correction is given**, each as a tight **Trap → why it silently breaks → do instead** entry (the shape below) so the next session doesn't repeat it.

- **Trusting a blanket sign-off claim instead of the figure's own status comment** — this entry used to say every figure in [config/tax-rates.ts](config/tax-rates.ts) was a `TODO(aaron)` placeholder. That stopped being true and the entry outlived it: there are now **zero** such markers, the file states it is accountant-signed-off for **2025/26**, and `RATES_SIGNED_OFF`, `HMRC_BOXES_SIGNED_OFF` and `SA103S_PDF_LAYOUT_SIGNED_OFF` are all `true`. A stale warning is not harmless here — it points a session at a `grep` that returns nothing, which reads as "the file is broken" rather than "the doc is wrong", and it invites re-litigating figures Aaron has already confirmed. Sign-off is **per-figure and per-year**, never global: 2025/26 is confirmed, other tax years are **not** (only one year's figures exist, yet a subbie can claim four years back — see the historic-rates work), and individual rules are still open with Aaron (the SA100/SA103S rounding rule, the AIA/WDA asset treatment). Read the constant's own status comment. **Output stays an ESTIMATE either way** and the UI must say so — that never depended on sign-off.
- **Believing a "built but not mounted" line without grepping for the import** — these entries are written the day a component merges dark and are never revisited when it gets wired, so they rot in the one direction that matters. Both [CLAUDE.md](CLAUDE.md) and [.claude/rules/document-intake.md](.claude/rules/document-intake.md) said `DeclarationGate` was "merged but not mounted: **nothing in the app imports the component**" while it was imported and rendered in **two** live flows — [Calculator.tsx:517](components/Calculator.tsx) (behind `PAPER_POST_FLOW_ENABLED`, set in staging *and* production since 24 Jul 2026) and [CisUploadForm.tsx:227](components/cis-documents/CisUploadForm.tsx) — so `return_declarations` was filling with real records the docs said could not exist. Wrong in this direction is the dangerous one: it tells a reader that a compliance gate Aaron **required** has no evidence behind it, and it invites "wiring it up" work that would double-mount a gate whose whole contract is that `prepare_return` is reachable only through its `onConfirmed`. It also flatly contradicted a load-bearing comment in [PrepareReturnForm.tsx](components/file-help/PrepareReturnForm.tsx) — two statements that cannot both be true, with nothing to force the issue. Grep for `import.*<Component>` before repeating any not-mounted claim; the sibling claims (`CardMandateForm`, the categorise library) were re-checked at the same time and are still accurate.
- **Running `next lint`** — it was removed in Next 16, so it no longer runs the linter. Use `npm run lint` (Biome — `biome check .`; ESLint was replaced by Biome in #105) instead.
- **Assuming `[slug]` / `[town]` pages are statically prerendered** — they're dynamic SSR + 5-min ISR that read content and publish state from Supabase, with no `generateStaticParams`, so static assumptions break caching and publish-timing expectations. Treat them as dynamic (publishing goes live within minutes, no rebuild).
- **Using Next 16's `proxy.ts` for middleware** — `proxy` always runs on the **Node.js** runtime (it can't be set to edge; exporting `runtime` throws), and `@opennextjs/cloudflare` rejects Node.js middleware at build time (`Node.js middleware is not currently supported`), so the deploy fails *after* a green typecheck/test/build. Keep the edge-runtime **`middleware.ts`** (export `middleware`) instead — it's still supported in Next 16 and is the runtime the Supabase SSR cookie-refresh pattern expects.
- **Running `wrangler secret put` without an interactive terminal** — with no TTY it reads the value from **stdin**, so through a non-interactive shell (a coding agent's bash tool, a `!`-prefixed command, CI without a pipe) it happily uploads an **empty string** and still prints `✨ Success! Uploaded secret`. `wrangler secret list` then shows the name, and `wrangler versions view` shows the binding — so everything *looks* configured while the value is `""`. Code that treats empty as unset (`readEnv`, which requires `length > 0`) takes its unconfigured branch, and you debug a phantom "secret not visible to the Worker" (this is how staging's `/api/twilio/incoming` sat on 503 while production returned 403 on the same commit). Run it in a **real terminal**, or pipe the value (`wrangler secret put NAME --env preview < value.txt`). Distinguishing symptom: an *empty* token yields the unconfigured response (503), a *wrong* one yields the auth failure (403) — so 503-after-setting means empty, not missing.
- **Reading `leads.source` as the campaign (or as the calculator slug) without checking which writer made the row** — it used to be *both*: the web capture wrote the slug, the importer wrote the campaign name, so the column's own `COMMENT` was a false statement for every production row and a `group by source` mixed two vocabularies. Since [20260730130000](supabase/migrations/20260730130000_split_lead_campaign_from_source.sql) they're split — `source` = journey (slug \| `'meta_lead_ads'`), `campaign` = cohort name. Query `campaign` for cohort reporting, and never re-fold one into the other: the importer's adopt path scopes email matching on `campaign`, so collapsing them would let one Meta cohort's export adopt another's rows (and, on a live run against unstamped rows, insert duplicates instead).
- **Giving two migrations the same 14-digit version prefix** — the filenames differ, the SQL is valid, and nothing in `npm test`/`typecheck`/`lint`/`build` reads `supabase/migrations/`, so the PR goes green and merges. It breaks at *deploy* time, in the bookkeeping insert the CLI runs **after** a migration's statements (`INSERT INTO supabase_migrations.schema_migrations(version, name, statements)`), because `version` is that table's **PRIMARY KEY** — so the error names the history table, not your migration, and reads like a CLI bug. Each file is one transaction, so the DDL rolls back cleanly (no partial schema to repair), but `db push` aborts on the first failure and **migrations run before the worker ships** — so every later migration is skipped *and* the environment keeps serving stale code. This is how Deploy #159 (develop → quibo-test) and #160 (main → quibo-live) both died on `20260730120000`, owned by both `audit_login_link_vocabulary` and `split_lead_campaign_from_source`. Rename the **unapplied** file (never one already recorded in a project) to a free version — `--include-all` already tolerates the out-of-order insert. [test/migrations.test.ts](test/migrations.test.ts) now fails a duplicate at CI time.
- **Reading a Worker's HTTP status seconds after `wrangler secret put`** — each put publishes a **new version**, and it takes ~a minute to propagate across colos, so probes flap between the old and new version (staging returned an alternating 403/503 across ten identical requests, which reads as a code bug and isn't one). `wrangler deployments list` showing one version at 100% does **not** mean the edge has caught up. Wait ~60–90s, then probe repeatedly and require a *consistent* result before concluding anything.
- **Debugging a `useContext` null in the component tests without first checking for a leftover worktree** — `vitest.config.ts` sets `include: ["**/*.test.{ts,tsx}"]`, and Vite's glob **descends into dot-directories**, so every throwaway checkout under `.claude/worktrees/` contributed a *second copy* of the whole suite. Those copies have no `node_modules` of their own, so React resolved to null and 72 tests failed with `TypeError: Cannot read properties of null (reading 'useContext')` in `AutoRefresh`/`ChatThread`/`CommandPalette` — pointing at the component code, which was fine. CI never sees it (fresh checkout, no worktrees), so it reads as "green on CI, broken on my machine", and it **blocks the no-green-no-commit rule** precisely while you have a worktree open to commit *from*. `tsc` skips dot-directories from wildcard `include` on its own (0 of 3479 files) and `biome.json` lists `!.claude`, so Vitest was the only tool missing the exclusion — it now excludes `**/.claude/worktrees/**`, and `.gitignore` keeps the directory out of `git status` too. If you ever re-set `exclude`, **spread `configDefaults.exclude`**: assigning it replaces Vitest's defaults, silently re-enabling `**/node_modules/**`.
- **Locking a `SECURITY DEFINER` function down with `revoke all on function … from public`** — it reads like it worked and doesn't. Supabase grants EXECUTE on every new function in `public` to **`anon` and `authenticated` explicitly** (via `ALTER DEFAULT PRIVILEGES`), and revoking the `PUBLIC` *pseudo-role* never touches an explicit per-role grant. So the migration says "server-role only" in a comment while the live ACL reads `anon=EXECUTE, authenticated=EXECUTE` — and because SECURITY DEFINER runs as the **owner**, the function bypasses the very table revokes it sits behind, reachable at `/rest/v1/rpc/<name>` with the public anon key. Nothing in `npm test`/`typecheck`/`lint`/`build` looks at grants, so it merges green; only Supabase's advisor (lints **0028**/**0029**) tells you. Always `revoke all on function … from public, anon, authenticated;` then `grant execute … to service_role;` (the explicit re-grant is required — revoking from PUBLIC can drop the service role's implicit one). **A `drop`+recreate RESETS grants**, so a revoke in an *earlier* migration stops protecting a function a later migration recreates: this is how [20260801090000](supabase/migrations/20260801090000_bank_feed_provider_session.sql) silently re-opened `claim_bank_feed_state`, already revoked in `20260728170000`, by changing its return type. Third occurrence in this repo, after [20260703080845](supabase/migrations/20260703080845_revoke_cis_pii_public_grants.sql) (CIS PII functions) — [test/migrations.test.ts](test/migrations.test.ts) now fails any SECURITY DEFINER function whose newest api-role revoke predates its newest `create`.
- **"Helpfully" telling the statement-parse model what the reconciliation gate checks** — adding `opening + money in − money out must equal the closing balance` to a prompt in [lib/statement-parse/](lib/statement-parse/) reads like an accuracy improvement and is the one edit that destroys the whole design. A model that knows the identity will **satisfy** it, inventing the transaction that closes the gap — so the gate passes, the figures look complete, and a fabricated expense lands on a tax return. Independent verification only works while the verifier's rule is unknown to the producer, which is why the prompt states absolute prohibitions ("every number must be printed on the document") and never a relationship between figures. Nothing about the output *looks* wrong when this breaks — that is the danger. `RECONCILIATION_LEAK_MARKERS` in [lib/statement-parse/protocol.ts](lib/statement-parse/protocol.ts) plus a "NEVER states the reconciliation rule" test per document type now fail CI on any such phrase; the marker list has its own non-empty test, because emptying it would make those assertions pass vacuously. Related trap in the same directory: reintroducing float money (`Math.round(parseFloat(s) * 100)`, or amounts as JSON numbers) silently forces a tolerance onto an equality check, and a tolerance is exactly what lets a small genuinely-missing transaction through.
- **Letting the paper-post flow generate a return for whatever tax year the calculator's selector produced** — `TAX_YEAR_OPTIONS` in [components/Calculator.tsx](components/Calculator.tsx) offers four years (a subbie can claim four years back), but `public/hmrc/` holds **one** form year and `SA103S_BOX_MAP` is signed off for that year only. The old route checked `taxYear` was merely *non-empty*, so a 2022/23 claim printed onto the **2025-26 SA100/SA103S** — a wrong-year return that looks perfectly filled in, posted to HMRC by someone who believes it's right. Nothing catches this: the figures are valid, the PDF renders, the tests were green. There's also a notation trap — the UI produces `"2025/26"` while `SA_PDF_TEMPLATE_VERSION` is `"2025-26"`, so a naive `===` rejects the *supported* year. Normalise the separator, then reject anything that isn't the template year (the route now 400s, and `PrepareReturnForm` explains it before the subbie fills anything in).
- **Building any part of the generated PDF with `PDF.create()`** — a fresh LibPDF document is stamped with a wall-clock `/CreationDate`, `/ModDate` **and a random `/ID`**, and `PDF.merge` carries the first source's metadata through. So adding a cover sheet that way makes the output non-deterministic (the byte-equality test fails, intermittently and confusingly) *and* smuggles a clock into `lib/filing/`, whose whole contract is "no `Date.now()`, same input same output". Add pages to a **loaded template** instead (`doc.addPage({ insertAt: 0 })`) — it inherits the template's fixed metadata.
- **Counting the leftmost cell of an HMRC money comb as a whole-pound digit cell** — the row's first 13.7pt cell holds the **pre-printed `£`**, inset ~3.7pt from its left edge, i.e. exactly where `HMRC_CELL_DIGIT_DX` puts *our* digits. Nothing looks wrong for a realistic figure, because right-alignment fills from the right: a 5-digit turnover in a 6-cell list leaves the `£` cell empty and the output is byte-identical either way. It only bites at the top of the range, where the extra cell lets `placeCombChars` accept one digit too many and print it **on top of the `£`** instead of throwing — so the failure mode is a silently defaced figure on a posted return, not an error. HMRC's own sizing is the tell: box 9 (turnover) has **one fewer** pound cell than boxes 20/21/28/31/38 (5 vs 6, so £99,999 max), matching the form's printed "turnover was below £90,000". List only the pound cells in `cellXs`, and note the corollary — box 9's 5 cells mean the short form genuinely cannot hold ≥£100k, which is why [app/api/prepared-return/route.ts](app/api/prepared-return/route.ts) now 400s at `SA103S_SHORT_FORM_TURNOVER_LIMIT` (a ≥£90k subbie needs SA103F, and we were handing them a convincingly-filled *wrong form*). A test in [lib/filing/sa103s-pdf.test.ts](lib/filing/sa103s-pdf.test.ts) re-derives every printed `£` from the template and asserts it falls outside every configured pound cell.
- **Deriving SA103S box 28/31 as "= box 21" without recording *why*** — Aaron's instruction ("just totals, can be done via a formula") is only true because this simplified <£90k route leaves boxes 22–27, 29 and 30 **empty**; the form's actual sums are `box 28 = box 21 + 26 + 27 − (22…25.2)` and `box 31 = box 28 + 30 − 29`. Populate any of those boxes later — a capital allowance, a loss brought forward, other business income — and the constant becomes a **wrong figure that still reconciles against box 21**, so nothing on the page or in the tests looks off. Both are also "complete **if positive**" on the form, so `computeSa103sBoxes` returns `null` (not `0`) when box 21 isn't a profit, `prepareSa103sReturn` drops those boxes entirely, and the filler's existing "absent ⇒ skip" branch leaves the cells untouched. Writing a `0` there would be a positive assertion the subbie never made.
- **Answering SA103S 5Q/6Q with a default instead of asking** — the form prints "you must put 'X' in one box" against each, so leaving them blank is an incomplete return *and* pre-selecting "No" states on a signed return that the business traded the whole year. Most subbies do, which is exactly what makes the default tempting and wrong: for anyone who started or ceased mid-year it is a false declaration that renders correctly and passes every test. `FilingTradingPeriod` is therefore a **required** field (an omission is a compile error), the route rejects anything that isn't a strict boolean, and the UI ships with nothing pre-selected.
- **Asserting a filled SA100 AcroForm value by reading the page back with `extractText()`** — once `form.flatten()` runs, a field's value lives in a Form **XObject** appearance stream that `extractText()` does not recurse into, so it can't even see the UTR. The assertion doesn't fail loudly; it just never finds the text, which reads as "the fill is broken" when the fill is fine (the literal *is* in the saved bytes). Assert the composed value via a pure exported helper (`issueAddressValue`) instead. Related: when drift-proofing comb coordinates, match cells at the **expected** bottom edge derived from the config, never "the nearest matching row" — a single-cell tick's x is shared by every question on the page, so nearest-match silently snaps to a neighbouring row and the check passes no matter what the coordinate says.
- **Naming a built-but-dark vendor as a current recipient in [app/privacy/page.tsx](app/privacy/page.tsx)** — the old role-based list named "our payment processor" and "our FCA-regulated Open Banking provider" as recipients while `BILLING_ENABLED` and `BANK_FEED_ENABLED` were both false and neither flow was mounted, so the policy claimed sharing that wasn't happening. Doing the same for Anthropic is worse, not better: it tells a subbie their bank statements go to a US AI vendor when `lib/statement-parse/` transmits nothing. Wrong in the reassuring direction is a compliance gap; wrong in the alarming direction is still a false statement on the one page a data subject relies on, and **nothing fails** — the copy renders, every test passes. Add the vendor to [config/subprocessors.ts](config/subprocessors.ts) as `planned`, and let [test/subprocessors-gate.test.ts](test/subprocessors-gate.test.ts) force it to `active` when a transport actually lands.
- **Hunting for a signed Anthropic DPA** — there isn't one to chase, and looking for a signature flow reads like a blocker that doesn't exist. The DPA (eff. 24 Feb 2025) is incorporated **by reference** into the Commercial Terms (eff. 17 Jun 2025), and already carries both the EU SCCs and the UK IDTA (ICO template v B.1.0), so accepting the Commercial Terms is what puts it in place. What *does* need doing is evidencing it and watching the sub-processor list — the 15-day objection window in DPA §C.1/§C.3 has **no subscription mechanism**, so it's a manual recurring check. See [docs/anthropic-dpa.md](docs/anthropic-dpa.md).
- **Making the calculator's step restorable from the URL without clamping `prepare_return` back to the declaration gate** — [PrepareReturnForm](components/file-help/PrepareReturnForm.tsx) hard-codes all four declaration confirmations to `true`, and says why in a comment: "the calculator only reaches this form via DeclarationGate's onConfirmed, which requires all four ticked." That invariant was true while `step` lived only in `useState`. Put the step in the URL and `?step=prepare_return` mounts the form directly, so the client asserts four statements the subbie never made — and [app/api/prepared-return/route.ts](app/api/prepared-return/route.ts), the "authoritative gate", can't catch it: it re-validates the declaration's *version and completeness*, which is all still perfectly satisfied by a hard-coded `true`. The output is a signed-looking return whose declaration nobody made, and nothing renders wrong. `clampStep` in [lib/calculator/resume.ts](lib/calculator/resume.ts) therefore NEVER returns `prepare_return` — a restore lands on `declaration` and asks again — with a test asserting that across every context. The general rule: before making any step deep-linkable, check what each screen assumes about *how it was reached*, because a URL satisfies none of it.
- **Trusting the consent cookie's `Path=/` to mean "scoped to the marketing site"** — [lib/consent/cookie.ts](lib/consent/cookie.ts) writes `quibo_consent` with `Path=/`, i.e. domain-wide, for a choice ("load the Meta Pixel for marketing analytics") that is only meaningful on the public site. So a staff member who accepted analytics on quibo.co.uk carried that grant onto `/admin` too, and [components/consent/MetaPixel.tsx](components/consent/MetaPixel.tsx)'s `PageView` event transmits the current page URL — `/admin/leads/<uuid>` was reaching Meta, disclosing which customer record a staff member had open. Nothing rendered wrong and no test failed: the Pixel loaded exactly as coded, on exactly the routes the cookie covers. Nobody had caught this in a browser because the admin dashboard sits behind `ADMIN_DASHBOARD_ENABLED` (default false) and a magic link, so it's rarely opened outside a session already signed in. Fixed with a route gate in the **provider** ([lib/consent/context.tsx](lib/consent/context.tsx)), not in each consumer — there are **four** `useConsent` consumers (the banner, `MetaPixel`, `CookieSettingsLink`, and `Calculator`'s `Lead` event), and gating each one individually means a fifth consumer inherits the bug on day one. `/dashboard` was in the same suppression list too, but only because it was *then* a staff-only placeholder behind the same flag. Task 9 introduced the customer surface's own flag, `CUSTOMER_DASHBOARD_ENABLED`, and took `/dashboard` OUT of `CONSENT.INTERNAL_ROUTE_PREFIXES` ahead of the customer dashboard itself landing in Task 11 — so there was never a commit where a real customer sat on `/dashboard` with consent still suppressed. As of Task 11, `app/dashboard/page.tsx` gates on `CUSTOMER_DASHBOARD_ENABLED` (not `ADMIN_DASHBOARD_ENABLED`) and renders the real customer case overview, so a real data subject on `/dashboard` now gets the banner like any other customer page (tracked in [.claude/rules/consent.md](.claude/rules/consent.md)). Deeper root cause, recorded rather than fixed: the cookie is domain-wide for a decision only meaningful on the public site — a `Path`-scoped cookie would make this route gate unnecessary, but scoping an existing cookie raises its own migration questions (every stored choice, every write call site), so the derived route gate is the right fix **for now**, not a change to the cookie's scope.
- **Trusting `parsed_statements.outcome` as the answer to "did this file parse?"** — the
  column is a snapshot from whenever the row was written, and the `Reconciled<T>` brand
  cannot survive jsonb, so a stored `reconciled` may disagree with what the gate says
  today. Worse, the table is **append-only**: a retry that dies at the signed-URL mint
  writes a `failed` row with `parsed: null` *after* a good attempt, so a naive "latest row
  per path" drops that file out of the batch entirely — neither reconciled nor unparsed,
  silently vanishing from a tax year. Both rules now live in one place,
  `summariseParsedFiles` ([lib/bank-statements/parsed-status.ts](lib/bank-statements/parsed-status.ts)),
  shared by the chain route, the admin lead page and the parse route's re-transmission
  guard — because a second surface with its own copy would drift, and what it would drift
  about is whether to send a customer's bank statement to a third party again. Related:
  `parsed_statements.detail` **does** contain a transcribed balance despite its old comment
  swearing it never would; that is acceptable in that table only (the sibling `parsed`
  column holds the whole transcription) and must never be copied into
  `admin_audit_log.metadata`, whose no-figures rule is real.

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
npm run probe:plaid      # Prove the connect flow against the Plaid SANDBOX (primary provider;
                         # needs credentials in .dev.vars + port 3000 free). Does NOT enable it.
npm run probe:truelayer  # Same, for the TrueLayer fallback.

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
- **Inputs:** `totalPaidBeforeDeductions` (required); `cisDeducted` (optional, defaults to the standard CIS rate × total); `annualExpenses` (optional, defaults to the trade-average %); `trade`.
- **Output is a RANGE** (`low` / `central` / `high`), never a single figure, always carrying the disclaimer **"Estimate — confirm before you file."** Helpers `applyBands`, `incomeTaxOn`, `class4NicOn`, `expenseRateForTrade` are exported and tested.
- **Tests:** [lib/engine/calculator.test.ts](lib/engine/calculator.test.ts) — hand-computed expected values cover bands, NIC, defaults, overrides, no-refund, sub-allowance, clamping, and invalid input. Add a test alongside any engine change; `npm test` must stay green.

> ⚠️ **Never invent an authoritative tax figure.** The 2025/26 figures in [config/tax-rates.ts](config/tax-rates.ts) are accountant-signed-off (Aaron) — there are no `TODO(aaron)` placeholders left to search for. Sign-off is **per-year**: 2025/26 is the only year present, while a subbie can claim four years back, so every other year's figures still need sourcing from gov.uk and confirming before any per-year engine reads them. Output remains an **estimate** and the UI must say so. A new regulated figure goes behind its own gate, defaulting closed — the `RATES_SIGNED_OFF` pattern in [config/trade-rates.ts](config/trade-rates.ts).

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

Persistence is behind [lib/leads/store.ts](lib/leads/store.ts) `LeadStore` — Supabase-backed when configured,
otherwise an in-memory stub; call sites never branch on the implementation. **Both require `consent`.**
Consent *provenance* is recorded too, because `consent = true` alone can't be defended under UK GDPR Art. 7(1):
`leads.consent_method` is **server-determined and never read from a request body**, and cohort imports go
through a script that **refuses to run without the provenance arguments**. **Not built:** consent
**withdrawal** — the privacy page promises it and there is no mechanism (see
[docs/consent-withdrawal.md](docs/consent-withdrawal.md)).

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

## Document Intake

Two upload paths — an optional bank-statement step inside [components/Calculator.tsx](components/Calculator.tsx) and a tokenised CIS-document page at [app/upload/[token]/page.tsx](app/upload/%5Btoken%5D/page.tsx) — hand source documents over as **files + metadata only**: nothing in the running app parses, recomputes, or feeds back into the estimate. Files land in **private** Supabase Storage buckets; backing tables have RLS on with no policies (service-role only). The return-declaration gate **is mounted** — in the calculator's `"declaration"` step (behind `PAPER_POST_FLOW_ENABLED`, on in staging and production) and on the tokenised CIS upload page — so `return_declarations` carries real records.

**Statement parsing exists as a pure library, wired behind `AI_PARSE_ENABLED`** — [lib/statement-parse/](lib/statement-parse/) holds the prompt contracts, strict response validation and the reconciliation gates for both bank and CIS statements. The library itself stays **pure** — no network, no secrets, no `server-only`. The transport lives outside it in [lib/anthropic/](lib/anthropic/), is reached through the
admin route `POST /api/admin/bank-statements/[batchId]/parse` — now driven from a UI in the
Bank statements card on the admin lead detail, one file per request — and is gated by
`AI_PARSE_ENABLED` ([config/ai-parse.ts](config/ai-parse.ts)), which is unset (off) by default. The gate is what makes parsed output trustworthy (never the temperature), and an unreconciled statement is blocked from downstream steps by the `Reconciled<T>` brand — a compile error, not a convention. Anthropic is covered by a DPA and named as an **active** sub-processor in [app/privacy/page.tsx](app/privacy/page.tsx) — sending a customer's statements to a third-party model makes that vendor a processor of their financial data.

**Categorisation exists as a pure library but is UNWIRED** — [lib/expense-categorise/](lib/expense-categorise/) proposes an HMRC trade-expense category per merchant, with the taxonomy in [config/expense-categories.ts](config/expense-categories.ts) behind `EXPENSE_TAXONOMY_SIGNED_OFF`, **signed off and `true` since 5 Aug 2026** (Aaron: "Agree with all"). Sign-off is not wiring: there is still no transport, table, route or flag, nothing imports the library, and no figure reaches a customer surface. It consumes `Reconciled<ParsedBankStatement>`, so unreconciled figures cannot reach it — a compile error, not a convention. It emits `Proposal` values and **never** a claim: only the live-questions step (below) can produce `Confirmed`, which is what stops an AI-suggested category landing on a return unconfirmed. `NEVER_ALLOWABLE` is filled from Aaron's confirmed list, but is deliberately **narrow**, and three of his seven items are not reachable by substring matching: **client entertaining has no machine-checkable backstop at all** (indistinguishable from allowable subsistence by narrative — Aaron confirmed on 7 Aug 2026 that it stays a confirmation question, "2. Agreed with it being a confirmation"), while ordinary clothing and non-business food rely on customer confirmation. **Capital spend is not a separate route at all**: Aaron chose the **cash basis for everyone** on 7 Aug 2026, so tools, plant and equipment are ordinary expenses in the year they are paid and land in the box 20 total like any other cost — the £3,000 digger is treated the same as the £30 drill. The `capital_item` outcome that used to set them aside is **deleted**; the one survivor of capital treatment is a car on actual costs (SA103S box 25), owned by the unbuilt car-on-actuals task. Use-of-home is HMRC's hours-banded flat rate, and Aaron has now confirmed **both** the method (5 Aug) and the band **figures** (7 Aug, "1. Agreed").

**The live-questions flow is now BUILT** — [lib/live-questions/](lib/live-questions/) turns a categoriser `Proposal[]` plus the customer's own answers into `Confirmed` claims (`applyAnswers`), and [components/dashboard/QuestionRunner.tsx](components/dashboard/QuestionRunner.tsx) + `POST /api/dashboard/answers` ([app/dashboard/questions/page.tsx](app/dashboard/questions/page.tsx)) is the screen that actually asks and persists them, reached from the customer dashboard. **What this does NOT mean:** categorisation is still unwired (above), so `app/dashboard/questions/page.tsx` always calls `buildQuestions` with an empty `Proposal[]` — the only question any real customer is asked today is the unconditional `use_of_home_hours` one, and no recompute step exists to turn a `Confirmed` claim into a return figure. Building the runner ahead of that wiring is deliberate: every other question kind is real, tested code waiting for proposals to flow into it, not a stub.

**Still not built:** no recompute / second-check pass, the categorise step is still unwired so no AI-derived proposal reaches a real customer, and no export to Aaron.

> Full flows, endpoints, stores, and the not-built scope → [.claude/rules/document-intake.md](.claude/rules/document-intake.md).

## HMRC MTD ITSA — sandbox de-risking only (NOT an integration)

[hmrc-sandbox-test/](hmrc-sandbox-test/) is a **standalone** project probing the HMRC **sandbox**. It is
**not** wired into the app and adds no HMRC dependency — the app's HMRC surface stays entirely offline/paper,
and nothing here submits anything to HMRC. **Never lift `lib/fraud-headers.ts` into production unchanged**:
fraud-prevention headers are a legal requirement whose authenticity HMRC audits, and a CLI cannot honestly
produce most of them (every fabricated value is marked `// SYNTHETIC:`). Because MTD IT is mandated only
above £50k/£30k/£20k, **the manual CIS upload stays permanently**.

> Full detail (flows, endpoints, stores, invariants) → [.claude/rules/hmrc-sandbox.md](.claude/rules/hmrc-sandbox.md) — loaded automatically when you work in these files.

## Billing (Stripe) — paid "test 2" cohort only

A **flat one-off fee** charged when the subbie files, via a saved-card mandate. **TEST MODE only** until live
keys are wired by hand. `BILLING_ENABLED` in [config/billing.ts](config/billing.ts) defaults **false**, and
`isBillingEligible(cohort)` is the authoritative default-closed gate — **First-20 stays free and the charge
path can never fire for it**. The fee lives in config, **never in Supabase**; only Stripe id references are
persisted, never card data. The mandate form and charge route are built but **not mounted**.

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
customer routes are never touched, and when off those routes `notFound()`. Edge-runtime `middleware.ts`,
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
