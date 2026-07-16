# CLAUDE.md – TaxBack (Quibo) Development Guide

This document is the **development guide** for AI and developers working in the repo. For getting started (install, first run, deploy), see [README.md](README.md). **README** is for humans and setup; **CLAUDE.md** is for code layout, commands, conventions, and the design system.

> **Deep-reference detail lives in [.claude/rules/](.claude/rules/).** To keep this file scannable, the full write-ups for the design system, analytics event payloads, and document intake have moved there; each section below keeps a summary + pointer.

## Corrections & gotchas

A running list of mistakes to not repeat. **Append to this list whenever a correction is given** — record each as a one-line "don't do X, do Y instead" entry so the next session doesn't repeat it.

- Don't invent or hard-code authoritative tax figures — every figure in [config/tax-rates.ts](config/tax-rates.ts) is a `TODO(aaron)` placeholder pending accountant sign-off; output stays an estimate until then.
- Don't run `next lint` — it was removed in Next 16; use `npm run lint` (ESLint flat config).
- Don't assume pages are statically prerendered — `[slug]` / `[town]` are dynamic SSR + 5-min ISR reading content and publish state from Supabase; there's no `generateStaticParams`.

## Project Overview

**TaxBack** is a per-trade **CIS tax-refund calculator** for UK construction subcontractors, under the **Quibo** brand. A subcontractor picks their trade, enters one figure (total paid before deductions), and gets a **conservative estimated refund range** plus an optional lead-capture step ("want the exact figure?"). One shared, pure calculation engine powers every trade; each trade is a thin "skin" (headline, copy, brand accent, photo).

**Product shape:** marketing landing + calculator + lead capture, plus optional **document-intake** steps — a bank-statement upload inside the calculator flow and a CIS-document upload reached through a tokenised link (`/upload/[token]`). **No** automated bank feeds, auth, or payments: intake is manual file upload only, and the calculator remains a single-pass estimate — nothing re-derives figures from the uploaded files. Lead persistence is behind a `LeadStore` interface: **Supabase-backed** when configured, falling back to an in-memory stub for local dev/tests.

**Tech stack:**

- **Next.js 16** (App Router, React 19; Turbopack by default) with **TypeScript** (strict)
- **Tailwind CSS v4** (CSS-first `@theme`; no `tailwind.config.js`) with **shadcn/ui** (Radix primitives, components owned in `components/ui/`)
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
npm run lint         # eslint . (ESLint flat config; `next lint` was removed in Next 16)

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

The local `.mcp.json` (git-ignored — it carries Supabase secrets; each developer creates their own) registers **four** servers, not just `next-devtools`:

| Server | What it is | Notes |
| --- | --- | --- |
| `next-devtools` | Live routes / build & runtime errors from the dev server | Needs `npm run dev` running — see above |
| `shadcn` | shadcn/ui registry tools | For adding/inspecting UI primitives (`components.json`) |
| `supabase` | Supabase MCP bound to the **test** project (`jrfyfzmvrepjnlefimwm`) | Default target for schema exploration and SQL work |
| `supabase-live` | Supabase MCP bound to the **LIVE production** project (`symmsokstcriudmhjdna`), started with `--read-only` | ⛔ **Production data — reads only, enforced.** The `--read-only` flag on the `supabase-live` server args (in the git-ignored `.mcp.json`) makes the server itself reject writes/migrations/DDL — this is a mechanism, not just the reads-only rule. When in doubt, work against `supabase` (test). Same mindset as the `RATES_SIGNED_OFF` gate: the dangerous path stays closed by default. |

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

**shadcn/ui** (Radix + Tailwind v4) themed to the Quibo brand. Single brand hue — amber `#F7B135` mapped to shadcn's `primary`, no per-trade accents; style with semantic tokens + `cn()`, not raw hex. Tokens live in [app/globals.css](app/globals.css) mirrored by [config/theme.ts](config/theme.ts) (change a colour in **both**). The amber→pink logo gradient is the one custom flourish (`--brand-gradient`, `.tb-mark`, `.tb-glow`).

> Full detail (brand hue, tokens, surfaces, gradient) → [.claude/rules/design-system.md](.claude/rules/design-system.md).

## Analytics & Events

All analytics flow through one abstraction: [lib/analytics/track.ts](lib/analytics/track.ts) `track(event, payload, context)`, POSTed fire-and-forget to [app/api/events/route.ts](app/api/events/route.ts) and persisted to the server-only `events` table via the `EventStore` (swap providers via the `Tracker` interface + `setTracker()`). Events: **`calc_done`** (result shown), **`calc_vat_gate`** (£90k gate blocks the calc), **`lead_captured`** (capture succeeds); `?ref=` is threaded into `lead_captured` + the lead. There is **no case-shaped record** — calculator figures live only in the `calc_done` payload, not in `leads`.

> Per-event payload fields and the full rationale → [.claude/rules/analytics-events.md](.claude/rules/analytics-events.md).

## Lead Capture

Persistence is behind [lib/leads/store.ts](lib/leads/store.ts) `LeadStore`. `getLeadStore()` (server-side) returns the right implementation: a `SupabaseLeadStore` (inserts into the `leads` table via the service-role client) when Supabase is configured, otherwise the `memoryLeadStore` in-memory stub for local dev/tests — call sites never branch on the implementation. Both require `consent`. The capture form POSTs to [app/api/leads/route.ts](app/api/leads/route.ts), which calls `getLeadStore().save()`. The capture step lives in [components/Calculator.tsx](components/Calculator.tsx) (the three "screens" — landing widget, inputs+result, capture — are steps within that one client component). Schema lives in [supabase/migrations/](supabase/migrations/); see [docs/deployment.md](docs/deployment.md) for the live/test project setup.

## Document Intake

Two upload paths hand source documents over as **files + metadata only** — nothing parses or recomputes from them, none feed back into the estimate. Files land in **private** Supabase Storage buckets; backing tables have RLS on with no policies (service-role only). (1) **Bank-statement upload** — optional `"upload"` step inside [components/Calculator.tsx](components/Calculator.tsx), bucket `bank-statements`. (2) **CIS-document upload** — standalone tokenised page [app/upload/[token]/page.tsx](app/upload/%5Btoken%5D/page.tsx), single-use link minted by ops, PII encrypted via `pgp_sym_encrypt`, bucket `cis-statements`. (3) **Return-declaration gate** — built but **not mounted** (nothing imports it yet). **Not built:** no compute/parse/second-check engine and no export to Aaron — collection + storage only.

> Full flows, endpoints, stores, and the not-built scope → [.claude/rules/document-intake.md](.claude/rules/document-intake.md).

## Billing (Stripe) — paid "test 2" cohort only

A **flat one-off fee** charged when the subbie files, via a saved-card mandate. **First-20 stays free** — the charge path can never fire for it. Everything is **TEST MODE only** until live keys are wired by hand; the live account/entity/bank setup happens outside the repo.

- **Config gate** — [config/billing.ts](config/billing.ts): `BILLING_ENABLED` (defaults **false**; one-line flip to go live, mirrors `RATES_SIGNED_OFF`), `QUIBO_FEE_AMOUNT` (pence, **placeholder** — pricing not final), `QUIBO_FEE_CURRENCY`, `PAID_COHORT = "test-2"`, and `isBillingEligible(cohort)` — the authoritative default-closed gate (`BILLING_ENABLED && cohort === PAID_COHORT`). **Never store the fee in Supabase.** The refund-guarantee / money-back promise is deliberately **not built** (pending Aaron's wording), only commented.
- **Two-step flow.** Mandate: [lib/billing/mandate.ts](lib/billing/mandate.ts) `createMandate()` creates a Stripe Customer + SetupIntent (`usage: off_session`) and returns `{ clientSecret, customerId, paymentId, publishableKey }`. Charge: [lib/billing/charge.ts](lib/billing/charge.ts) `chargeFilingFee()` creates an off-session, `confirm: true` PaymentIntent with a **stable idempotency key** (`filing-fee-<paymentId>`), returns `{ status, paymentIntentId }`, and **never throws on a declined card** (returns `failed`). Both are double-gated by `isBillingEligible`.
- **Persistence** — [lib/billing/store.ts](lib/billing/store.ts) `PaymentStore` (Supabase + in-memory stub, chosen by `getPaymentStore()`), writing the `payments` table via the service-role client (explicit column inserts; RLS on, no policies; anon/authenticated grants revoked). **Stores only Stripe id references — never card data.** Client: [lib/stripe/server.ts](lib/stripe/server.ts) `getStripe()` (fetch HTTP client for Workers; `null` when unconfigured). Keys in [lib/env.ts](lib/env.ts): `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` (secrets) + `STRIPE_PUBLISHABLE_KEY` (non-secret).
- **Routes** — `POST /api/billing/setup-intent` (mandate), `POST /api/billing/charge` (hard-gated by `isBillingEligible`), `POST /api/stripe/webhook` (signature-verified with `constructEventAsync` + SubtleCrypto — required on Workers; handles `payment_intent.succeeded` / `.payment_failed`).
- **Built but NOT mounted** — [components/billing/CardMandateForm.tsx](components/billing/CardMandateForm.tsx) (Stripe Elements card capture) and the charge route are imported by nothing (like `DeclarationGate`). Wiring them into a cohort-aware filing flow is a later task — deliberately not done so First-20 can't be charged.

## Deployment (Cloudflare / OpenNext)

- The trade/town pages are dynamically server-rendered with ISR (`revalidate = 300`), reading content from Supabase — they are **not** prebuilt at deploy, so adding trades/towns needs no rebuild. Lead capture POSTs to a server route backed by Supabase. OpenNext bundles it all into a Cloudflare Worker.
- Config: [open-next.config.ts](open-next.config.ts), [wrangler.jsonc](wrangler.jsonc). `next.config.ts` calls `initOpenNextCloudflareForDev()` so `getCloudflareContext()` works under `next dev`, and pins `outputFileTracingRoot` to this project (a stray lockfile in `$HOME` otherwise confuses Next's workspace-root inference).
- `npm run preview` builds and runs the worker locally; `npm run deploy:staging` / `npm run deploy:production` ship it. Lead persistence uses Supabase (live vs test projects); Supabase URL/secrets are configured in `wrangler.jsonc` + Worker secrets — see [docs/deployment.md](docs/deployment.md).

## Branching & Git Workflow

> ⛔ **Never commit directly to `develop` or `main`.** Both are **protected, integration-only** branches — they only ever change via a merged pull request, never via a direct commit or push. All work happens on a short-lived branch cut from `develop`.

**The rule, always:**

1. **Branch off `develop`.** Start every change — feature, fix, docs, chore — from an up-to-date `develop`.
2. **Commit to that branch**, never to `develop` or `main`.
3. **Open a PR into `develop`.** Review + green checks (`npm test`, `npm run typecheck`, `npm run build`) before merge. The PR is **squash-merged**, so its **title must be a Conventional Commit** — that title becomes the single commit on `develop`.
4. **Release** by promoting `develop → main` via a **squash-merged** PR. `main` reflects production only — one commit per release.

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

**Merge policy:** the repo is **squash-merge only** — merge-commit and rebase-merge are disabled at the GitHub level (`allow_merge_commit=false`, `allow_rebase_merge=false`). Every PR lands as **one commit** on its target, and GitHub is configured so the squashed commit's **message is the PR title** (`squash_merge_commit_title=PR_TITLE`) and its body is the PR description (`squash_merge_commit_message=PR_BODY`). So the **PR title must be a Conventional Commit** (`feat:`, `fix:`, `chore:`, …) — it *is* the commit message. The remote branch is deleted automatically on merge (`delete_branch_on_merge=true`).

**How `develop` and `main` stay in sync under squash:** squash-merging `develop → main` makes each release **one commit on `main`**, whose parent chain diverges from `develop`'s history. That is expected, not a problem. `develop` is the single source of truth and is **never reset, rebased, or back-merged from `main`**; each release is a squashed **snapshot** of `develop`'s tree onto `main`. Because GitHub diffs *trees* (not commit ancestry), the next release PR's diff is exactly the changes since the last release — so the two stay correctly in sync **without any `main → develop` back-merge** (never do one; it only adds noise).

**If you find yourself on `develop` or `main` with uncommitted changes:** stop, create a branch (`git switch -c feature/...`) and commit there. Do not push the protected branch.

**Keeping the local checkout tidy:** a committed `post-merge` git hook ([.githooks/post-merge](.githooks/post-merge)) runs [scripts/git-sync-prune.sh](scripts/git-sync-prune.sh) after any pull that lands on `develop`/`main`. It `fetch --prune`s, fast-forwards local branches to their upstream, and removes worktrees / deletes branches it detects as **done** — never touching unmerged, dirty, locked, or the active worktree. Because a squash-merged branch is never an ancestor of `develop`/`main`, "done" is detected by **remote state**, not ancestry: an upstream that `fetch --prune` removed (GitHub deletes it on squash-merge, since `delete_branch_on_merge=true`), or — for a never-pushed branch — a merged PR reported by `gh`. Deletion uses `git branch -D` **gated by** that remote-state check (the gate is the safety, since `-d` would always refuse a squashed branch). Run it any time with `npm run git:prune` or via the [git-janitor](.claude/agents/git-janitor.md) subagent. **One-time per clone**, enable the hook with `git config core.hooksPath .githooks` (hook paths aren't shared by git).

## Naming

- **Routes:** trade slugs are `<trade>-tax-calculator` (kebab-case), defined in `config/trades.ts`.
- **Files:** components PascalCase (`Calculator.tsx`); config/lib modules kebab-case (`tax-rates.ts`).
- **Git branches:** `main` (production) / `develop` (default integration); all work happens on branches cut from `develop` — see [Branching & Git Workflow](#branching--git-workflow) for the full rule.

## Work Ethics and Organization

The behavioural rules in [.cursor/rules/](.cursor/rules/) still apply to this codebase:

- **Fix at cause** — root cause, not band-aids ([fix-at-cause.mdc](.cursor/rules/fix-at-cause.mdc)).
- **One fix at a time** — change, validate, iterate; undo a failed fix before retrying ([debug-one-fix-at-a-time.mdc](.cursor/rules/debug-one-fix-at-a-time.mdc)).
- **Be better, not just helpful** — correct over polite, precise over verbose ([dont-be-helpful-be-better.mdc](.cursor/rules/dont-be-helpful-be-better.mdc)).
- **Think before coding / simplicity first / surgical changes** — Karpathy guidelines ([karpathy-guidelines.mdc](.cursor/rules/karpathy-guidelines.mdc)).
- **Document intent** — comment non-obvious logic; keep comments in sync ([comment-on-changes.mdc](.cursor/rules/comment-on-changes.mdc)).
- **Detailed summaries** — concrete and actionable ([detailed-summarization.mdc](.cursor/rules/detailed-summarization.mdc)).
- **Testing** — keep the engine tests green and add cases for new behaviour ([testing.mdc](.cursor/rules/testing.mdc)).

> **Legacy rules:** several files in `.cursor/rules/` (and `.cursor/`, `.eas/`, `.github/`, env files) are carried over from the previous **Expo / React Native / Supabase** app that this project replaced — e.g. `typescript-react-native-expo.mdc`, `supabase-two-projects-migrations.mdc`, `release-notes.mdc`, `app-version-develop.mdc`, `use-design-tokens.mdc`. They do **not** apply to this Next.js app and are pending cleanup. Don't follow or cite them.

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
| Bank-statement upload (calc step)| [components/bank-statements/StatementUploadForm.tsx](components/bank-statements/StatementUploadForm.tsx), [lib/bank-statements/store.ts](lib/bank-statements/store.ts) |
| CIS-document upload (tokenised)  | [app/upload/[token]/page.tsx](app/upload/%5Btoken%5D/page.tsx), [components/cis-documents/CisUploadForm.tsx](components/cis-documents/CisUploadForm.tsx), [lib/cis-documents/store.ts](lib/cis-documents/store.ts) |
| Return-declaration gate (unmounted) | [components/declaration/DeclarationGate.tsx](components/declaration/DeclarationGate.tsx), [lib/declarations/store.ts](lib/declarations/store.ts) |
| Billing config gate (fee + flag) | [config/billing.ts](config/billing.ts)                          |
| Stripe billing (mandate + charge) | [lib/billing/mandate.ts](lib/billing/mandate.ts), [lib/billing/charge.ts](lib/billing/charge.ts), [lib/billing/store.ts](lib/billing/store.ts), [lib/stripe/server.ts](lib/stripe/server.ts) |
| Billing routes + webhook         | [app/api/billing/setup-intent/route.ts](app/api/billing/setup-intent/route.ts), [app/api/billing/charge/route.ts](app/api/billing/charge/route.ts), [app/api/stripe/webhook/route.ts](app/api/stripe/webhook/route.ts) |
| Card mandate form (unmounted)    | [components/billing/CardMandateForm.tsx](components/billing/CardMandateForm.tsx) |
| Trade page (dynamic SSR + ISR)   | [app/[slug]/page.tsx](app/%5Bslug%5D/page.tsx)                  |
| Town variant page                | [app/[slug]/[town]/page.tsx](app/%5Bslug%5D/%5Btown%5D/page.tsx) |
| Cloudflare / OpenNext config     | [open-next.config.ts](open-next.config.ts), [wrangler.jsonc](wrangler.jsonc) |

When adding commands or changing structure/conventions, update this file (and keep README in sync rather than duplicating).
