# CLAUDE.md – TaxBack (Quibo) Development Guide

The **development guide** for this repo: code layout, commands, conventions. For install and first run see [README.md](README.md).

> **Deep detail lives in [.claude/rules/](.claude/rules/)**, which load only when you work on the matching files. Each section here keeps the current state, the warnings, and a pointer. Keep it that way — this file is loaded in full, every session.

## Corrections & gotchas

A running list of mistakes to not repeat. **Append whenever a correction is given**, each as
a tight **Trap → why it silently breaks → do instead** entry — the shape below. Keep them
tight: the full narrative for each of these lives in
[docs/corrections-log.md](docs/corrections-log.md), and a new entry's reasoning belongs there,
not here.

**Where a new entry goes.** If the trap bites while you are *editing a file*, it belongs in
the path-scoped rule that matches those paths — it then loads with that code instead of in
every session. Only traps that bite while *running a command*, or while reading the docs
themselves, stay here: no triggering file is open when those fire, so scoping them would
hide them exactly when they matter. Rules in [.claude/rules/](.claude/rules/) currently holding traps: `filing`, `migrations`, `calculator`, `privacy`, `deployment`, `rates`, `routing`, `consent`, `document-intake`, `expense-pipeline`, `recompute`, `lead-capture`, `ops-scripts`, `customer-mfa`.

- **Repeating a "built but not mounted" claim without grepping for the import** — these
  entries are written the day a component merges dark and are never revisited when it gets
  wired, so they rot in the one direction that matters: telling you a compliance gate Aaron
  **required** has no evidence behind it, and inviting "wiring it up" work that double-mounts
  it. Both CLAUDE.md and the document-intake rule said `DeclarationGate` was not mounted while
  it was live in **two** flows and `return_declarations` was filling with real records.
  **Do instead:** grep `import.*<Component>` before repeating any not-mounted claim.
  (`CardMandateForm` started rotting one day after it was written, which is the point.)

- **Running `next lint`** — removed in Next 16, so it silently no longer runs the linter.
  **Do instead:** `npm run lint` (Biome — `biome check .`; it replaced ESLint in #105).

- **Running `wrangler secret put` without an interactive terminal** — with no TTY it reads the
  value from **stdin**, so a coding agent's bash tool or CI-without-a-pipe uploads an **empty
  string** and still prints `✨ Success!`. `secret list` shows the name and `versions view`
  shows the binding, so everything *looks* configured while the value is `""`; `readEnv`
  requires `length > 0` and takes its unconfigured branch. **Do instead:** run it in a real
  terminal, or pipe the value (`wrangler secret put NAME --env preview < value.txt`).
  Distinguishing symptom: **503 means empty, 403 means wrong** — so 503-after-setting is empty.

- **Reading a Worker's HTTP status seconds after `wrangler secret put`** — each put publishes a
  **new version** and takes ~a minute to propagate across colos, so probes flap between old and
  new (an alternating 403/503 reads as a code bug and isn't one). `deployments list` showing one
  version at 100% does **not** mean the edge caught up. **Do instead:** wait ~60–90s, then
  probe repeatedly and require a *consistent* result before concluding anything.

- **Believing a relative-URL browser probe without reading which host answered** — the console
  snippet for `scripts/probe-anthropic-key.mjs` fetches a relative path, so it probes
  **whichever origin the tab is on**, and a signed-in staging tab is the likeliest. Because
  `ANTHROPIC_API_KEY` is per-environment, a healthy staging `404 not_found` transfers **nothing**
  to production. **Do instead:** require the `host` field the snippet now returns to read the
  environment you actually care about. (The script itself is immune — absolute URL, prints its host.)

- **Debugging a `useContext` null in the component tests without first checking for a leftover
  worktree** — Vite's glob **descends into dot-directories**, so every checkout under
  `.claude/worktrees/` contributed a second copy of the suite with no `node_modules`, making
  React resolve to null and 72 tests fail while pointing at innocent component code. CI never
  sees it, so it reads as "green on CI, broken on my machine" — and it blocks no-green-no-commit
  exactly when you have a worktree open to commit from. Now excluded in `vitest.config.ts`.
  **Do instead:** if you ever re-set `exclude`, **spread `configDefaults.exclude`** — assigning
  it replaces Vitest's defaults and silently re-enables `**/node_modules/**`.

- **Quoting a calculator field or its copy from any doc, including this one** — the 2–3 Sep 2026
  one-question redesign left **four docs stale in the same direction**, this file's overview
  included ("total paid before deductions", when the field is monthly and net). A test plan built
  on it sent a tester to type the annual gross, which grosses ~15× and diverts to the VAT gate
  with **no lead captured** — presenting as a broken calculator, not a wrong input.
  **Do instead:** open `components/calculator/steps/InputStep.tsx` and read the label and hint.
  Corrected here 9 Sep 2026; `.claude/rules/filing.md`, `.claude/rules/recompute.md` and
  `config/tax-rates.ts`'s comment still describe the removed tax-year selector.

- **Renaming an identifier to match this repo's British prose**: the repo rule used to say
  British "everywhere we author prose or names", which generated a standing task to rename
  three correct `normalize*` helpers backwards. Code spelling is American in every repo and
  a local rule cannot override it, so a British identifier is the bug and the American one
  is never "inconsistent with our style". **Do instead:** leave `normalize*` alone.
- **Reading an empty `read:signup-batch` as a broken script** — Stage 1 (14 Sep 2026) deleted
  `DoneStep`, the only producer of `account_prompt_shown`/`account_prompt_clicked`. The event
  names stay defined, unfired, for a later stage to reuse. **Do instead:** treat zero rows as
  "no producer yet", not a query bug or a dead campaign, until that screen is rebuilt.

- **Deleting `deriveSa103sValues` because it shows up unused** — Stage 1 deleted its only
  caller (`HmrcBoxGuide`) without deleting the function, which carries an `⛔ ORPHANED, NOT
  DEAD` comment explaining why a later stage is expected to need it. ⚠️ **`furthestPosition`
  was on this list and is NOT orphaned any more:** #557 gave it three production callers (the
  CIS, bank and questions station pages, which each combine the station they are with the
  position their artefacts imply). **Do instead:** read the comment above an "unused" export
  before deleting it, and grep for callers before repeating any orphan claim — an orphan is
  the one kind of trap a later PR can silently falsify by giving the function work.

- **Assuming the calculator's `canLeave` veto was the only unsaved-PII navigation warning** —
  `components/file-help/PrepareReturnForm.tsx` has its own independent `beforeunload` guard that
  survives the calculator no longer mounting the form, so reload/close/typed-URL is still
  covered on the dashboard's prepare-return screen. What has no guard is narrower: its in-app
  "Back" button, which `PreparedReturnFlow.tsx` never wires to the form's `onDirtyChange`.
  **Do instead:** grep for `beforeunload` as well as the in-app veto before claiming a warning is
  gone entirely.

- **Quoting the tokenised journey's route shape without checking `TOKEN_JOURNEY_STEPPED`** —
  there are two shapes in the tree at once, deliberately, and which one is live is per
  environment. Off (production, and code by default): `/upload/[token]` is the CIS page and
  `/cis`, `/review` and `/return` 404. On (staging only, since 15 Sep 2026): `/upload/[token]` is a
  redirector to the step the subbie's artefacts imply, `/upload/[token]/cis` is the CIS page,
  `/upload/[token]/review` is the AI-review step, and — since Stage 4, 16 Sep 2026 —
  **`/upload/[token]/return` is the close**, where the whole of the money happens. Every doc
  sentence naming an `/upload` path is true in only one of the two worlds. **Do instead:** read
  `config/token-journey.ts` and the `wrangler.jsonc` `env.preview.vars` / `env.production.vars`
  blocks before quoting a path, and say which world you mean.
  ⚠️ **ONE ROUTE BREAKS THE PATTERN AND IT IS THE PAID ONE.** `POST /api/upload/return-preview`
  gates on `PAPER_POST_FLOW_ENABLED` and `EXPENSE_TAXONOMY_SIGNED_OFF` and **not** on
  `TOKEN_JOURNEY_STEPPED`, so in production it serves a stamped preview to any token holder who
  posts to it while `/upload/[token]/return` 404s. Do not reason from "the page and the route
  check the same flags".

- **Reading a step page's own gate off the journey position** — `positionFromArtifacts` returns
  the station AFTER the furthest one passed, and `questions` passes at `answerCount > 0`. So ONE
  answered question puts a subbie's position at `form`, and the moment `form` gained a route
  (Stage 4) the redirector began sending people with eleven questions outstanding straight to a
  payment page. It was invisible before only because `stepPathFor("form")` returned null, and the
  station guard cannot help: `form` is the LAST station, so nothing is ever ahead of it.
  **Do instead:** gate a step page on the inputs it actually needs — for the close that is
  `caseFigureFrom` returning `ready` — never on position alone. Position says where someone has
  got to, not that what they got to is finished.

- **Copy that instructs the reader to do something the screen gives them no way to do** — five
  instances shipped this way in one day (15 Sep 2026) before being caught, all the same shape: a
  sentence asserts or instructs, and the state that produces it makes the sentence false or
  unactionable. The VAT gate said "get in touch" and rendered no link, on a screen while
  `/contact` had a working form all along (#564). The returning-subbie screen said "we have sent
  your link to the mobile we have on file" on the one branch of `sendReturnLink` that sends
  nothing (#565). Every expired-link screen said "ask Quibo for a fresh one" with nothing to
  press, and dated the link at "a few days" when the TTL has been 90 days (`UPLOAD_TOKEN_TTL_DAYS`,
  `config/uploads.ts`) since 28 Aug (#566). The MFA challenge told a locked-out customer to get
  in touch with no link anywhere in the file (#567). **Do instead:** for every sentence that
  instructs or asserts, name the exact state that produces it and check the sentence is true and
  actionable in ALL of them, not just the one you had in mind while writing it.

- **A test whose NAME carries the requirement and whose BODY does not** — this shape passed
  review seven times on one plan (Stage 3, 15 Sep 2026) before mutation testing caught it: the
  test's title states the constraint, but the assertions inside it hold under the wrong
  implementation too. Instances: an MFA test asserted the words "get in touch" appeared while
  nothing on the page was clickable; an idempotency test compared two timestamps written in the
  same millisecond, so it passed against an unconditional overwrite 1999 times in 2000; an
  "earliest stamp" test used a fixture where the correct rule and the wrong rule gave the same
  answer; a redirector test asserted where it redirected but never asserted the constraint the
  task existed to enforce; a review-step test named for a Next button's destination never
  checked its `href`; a guard tested falsiness where it needed `=== undefined`, which every other
  test in its own block happened to pass under regardless; and a loop test written into Task 8's
  own brief FAILS against a correct implementation. **Do instead:** for each load-bearing
  assertion, construct the plausible wrong implementation in your head and confirm the test
  would fail against it before trusting it passes against the right one — report mutation
  results, not a reading of the test file.

## Project Overview

**TaxBack** (brand: **Quibo**) is a per-trade **CIS tax-refund calculator** for UK construction subcontractors. A subbie picks their trade, answers **one question — their average MONTHLY pay, NET of CIS** ("What actually lands in your bank, after CIS comes off") — and gets a **conservative estimated refund range** plus lead capture. One shared pure engine powers every trade; each trade is a thin skin.

⚠️ **Both halves of that figure bite.** `annualGrossFromMonthlyNet` applies **× 12 ÷ `MONTHLY_GROSS_UP_FACTOR`** (= 1/(1−`DEFAULT_CIS_RATE`)) **once**, in `estimateFrom` — never in the engine. An **annual** figure is ×12'd again (~15× too big, trips the £90k VAT gate, **no lead captured**); a **gross** monthly figure is grossed up twice (~25% too big, plausible, errors nowhere). Same trap as `leads.declared_monthly_pay` — one reading, two surfaces.

⚠️ **The calculator asks nothing else.** The tax-year selector and the region question were both removed (Rich, 2026-09-02: *"just assume it's this year"*; Gabriel, 2026-09-03 for region), and the **five optional figures** — CIS deducted, materials, yearly expenses, assets bought/sold — render only behind `showAdvanced`, which **nothing sets except ResultStep's "Edit my numbers"**. `leads.tax_year` still fills, as `tax_year_source: "assumed"`; `PrepareReturnForm` asks region later, before any PII. ⚠️ Leaving expenses blank sets `expensesWereDefaulted`. The calculator itself no longer acts on that flag: Stage 1 (14 Sep 2026) removed its own `declaration`/`prepare_return` steps entirely, so there is no calculator-side filing branch left to guard. The gate that matters now sits downstream, on the dashboard path: `POST /api/dashboard/authorise` refuses with a 409 (`questions_outstanding` when `applied.outstanding.length > 0`, `statements_awaiting_processing` otherwise) until the figures are real, and `/dashboard/return` itself refuses without a `latestForLead` authorisation — so nothing reaches the prepare-return screen on a case still held or with questions unanswered.

**Product shape:** marketing landing + calculator + lead capture, plus **document-intake** steps (bank-statement and CIS upload behind the tokenised `/upload/[token]` link, and — for a signed-in customer — the dashboard) and — **live in production** — **paper-post filing** producing the real SA100 + SA103S to print, sign and post. The calculator itself has no upload step of its own: the journey does **not** stop at lead capture, but it continues off the token link rather than inside the calculator. ⚠️ **On staging it now runs off that link ALL THE WAY THROUGH THE MONEY** (Stage 4, 16 Sep 2026, behind `TOKEN_JOURNEY_STEPPED`): `/upload/[token]/return` shows the watermarked return, saves a card, authorises, charges, takes the declaration and the SA100 identity, and hands over the clean return, with **no sign-in anywhere**. **No** automated bank feeds and nothing filed to HMRC electronically; the calculator stays a **single-pass** estimate.

**Stack** (versions in [package.json](package.json)): Next.js 16 App Router + React 19 (Turbopack), TypeScript strict, Vitest, on **Cloudflare Workers** via OpenNext. Two non-obvious choices: **Tailwind v4 is CSS-first** (`@theme` in [app/globals.css](app/globals.css) — there is **no `tailwind.config.js`**), and shadcn/ui is the **`base-nova` style on Base UI**, so polymorphism uses a **`render` prop, not Radix's `asChild`**.

⚠️ **Routing:** two dynamic segments — `app/[slug]/page.tsx` and nested `app/[slug]/[town]/page.tsx`. The App Router cannot do a partial dynamic segment (`[trade]-tax-calculator`), so the whole slug is the param and the trade id is parsed from it (`tradeIdFromSlug`). Pages are **dynamically server-rendered with ISR** (`revalidate = 300`), **not** prerendered — content and publish state live in Supabase, so publishing goes live in minutes with no rebuild. An unknown or unpublished slug `notFound()`s.

## Essential Commands

```bash
npm run dev / build               # Next (Turbopack; pages render at request time, not prebuilt)
npm test / test:e2e               # Vitest; E2E is Playwright (boots its own dev server, no Supabase)
npm run typecheck / lint          # tsc --noEmit; Biome — `next lint` was removed in Next 16
npm run preview                   # Build the worker, run it on the Cloudflare runtime locally
npm run deploy:staging / deploy:production · npm run cf-typegen
```

Everything else is in `package.json`'s `scripts`. **Before a PR:** `npm test`, `npm run typecheck`, `npm run build` — plus `npm run preview` if you touched anything the Cloudflare runtime sees. **Node baseline:** [.nvmrc](.nvmrc) (≥22).

⚠️ **Four ops scripts carry contracts you cannot infer from their names:**
- `probe:stripe` / `probe:plaid` / `probe:truelayer` prove a rail against its **SANDBOX** and enable nothing. `probe:stripe` **REFUSES to run on a live key** and never touches `BILLING_ENABLED`.
- `check:subprocessors` is READ-ONLY and exit-coded: **0** no change, **1** CHANGED (a 15-day DPA §C.1/§C.3 objection window may be running), **2** could not check. Monthly CI opens an issue on 1 or 2; `-- --write` re-baselines only an **accepted** change.
- `read:signup-batch` is READ-ONLY and prints the host it read. Its window defaults to the instrumentation deploy because `page_view` / `account_prompt_shown` are **not backfillable**.
- `import:lead-cohort` **writes to the CONFIGURED project** — point env at quibo-test for dev — and **refuses to run without the provenance arguments** (`DRY_RUN=1` previews). ⚠️ **Never paste `<angle brackets>` into zsh:** `<file>` is read as input redirection.

> Full invocations, the backfill-vs-new-import distinction, and `next-devtools` MCP setup → [.claude/rules/ops-scripts.md](.claude/rules/ops-scripts.md).

## MCP Servers (`.mcp.json`)

The local `.mcp.json` is **git-ignored** (it carries Supabase secrets), so each developer creates their own. It registers `next-devtools`, `shadcn`, `shadcn-studio-mcp`, `supabase`, `supabase-live` and `stripe`. Commands and args are in that file; what is **not**:

- ⛔ **`supabase-live` is bound to the LIVE production project and started with `--read-only`.** That flag makes the server itself reject writes, migrations and DDL — a mechanism, not a convention. `supabase` is the **test** project (`jrfyfzmvrepjnlefimwm`) and is the default target for schema work. When in doubt, use `supabase`.
- `shadcn` adds registry items via the CLI; `shadcn-studio-mcp` **generates**. ⚠️ Studio's auth is the licence passed as **trailing args** (`API_KEY=…`, `EMAIL=…`), **not** env vars. Its directives are vendored in the [shadcn-studio skill](.claude/skills/shadcn-studio/SKILL.md) — the four `/cui` `/iui` `/rui` `/ftc` wrappers were removed on 7 Sep 2026 (zero uses); invoke the skill instead.
- `next-devtools` only works with `npm run dev` running. Reconnect the agent after editing `.mcp.json`.

## Project Structure

The layout is discoverable with `ls`. Where new code **belongs** is not, so only that is kept here:

| Adding… | Put it in… |
| --- | --- |
| A route or layout | `app/` |
| Reusable UI | `components/` |
| A new trade | `config/trades.ts` |
| A tax figure, band, rate, per-trade % | `config/tax-rates.ts` |
| An expense category or allowability rule | `config/expense-categories.ts` |
| A brand colour / token | `config/theme.ts` **and** `app/globals.css` |
| Pure domain logic (calculation, parsing) | `lib/` |

## Calculation Engine

One **pure, dependency-free** engine ([lib/engine/calculator.ts](lib/engine/calculator.ts) `calculateRefund`) runs identically on server and client and **contains no hard-coded tax figures** — every number comes from [config/tax-rates.ts](config/tax-rates.ts). Output is always a **RANGE** (`low`/`central`/`high`), never a single figure, always carrying **"Estimate — confirm before you file."** Add a test alongside any engine change.

⛔ **Scotland is CLOSED. `SCOTTISH_RATES_SIGNED_OFF` is `false`, and the gate — not "it never shipped" — is the protection.** Aaron **declined** to confirm the table (12 Aug 2026): treat the sign-off as **declined, not pending**, and not as waiting on Rich, who was deliberately never asked.
- Read bands only through `incomeTaxBandsFor(region)`, never `INCOME_TAX_BANDS` directly.
- **`CLASS4_NIC_BANDS` and `PERSONAL_ALLOWANCE` are reserved UK-wide and must stay region-blind.**
- Both customer-facing surfaces **refuse** an unsupported region through the one derived predicate **`isSupportedTaxRegion`** — never a hardcoded `region === "scotland"`, so re-opening Scotland re-opens both at once.
- Deliberate asymmetry: `incomeTaxBandsFor` **degrades** to rUK bands so internal callers always get an answer, while `isSupportedTaxRegion` lets the customer-facing surfaces **decline** to answer.
- The column is **`tax_region`, not `region`**.

> ⚠️ **Never invent an authoritative tax figure.** Only **2025/26** is signed off (Aaron), while a subbie can claim **four years back**, so every other year's figures need sourcing from gov.uk and confirming before any per-year engine reads them. Output remains an **estimate** and the UI must say so. A new regulated figure goes behind its own gate, **defaulting closed** — the `RATES_SIGNED_OFF` pattern in [config/trade-rates.ts](config/trade-rates.ts). ⚠️ A repo-wide `grep "TODO(aaron)"` returns **four** hits, all on customer-facing **regulated copy**, none on a figure — so hits there are **not** evidence a rate is unsigned, and zero hits would not mean the copy is cleared.

> Formula, inputs, exported helpers, the region-gate mechanism and the full sign-off history → [.claude/rules/rates.md](.claude/rules/rates.md).

## Trades & Routing

[config/trades.ts](config/trades.ts) is the single trade list (`id`, full `slug` `<trade>-tax-calculator`, display copy, `accent`, `photoAlt`). Add a trade there and its page serves automatically once the matching `trades` row is **published in Supabase**. ⚠️ The `id` is also the key into `TRADE_EXPENSE_RATES` — keep them in sync.

⚠️ **Town pages are reachable ONLY through [components/pseo/AreasWeCover.tsx](components/pseo/AreasWeCover.tsx)** — nothing else links to one, and a `generated_pages` row does **not** create a crawl path. The asymmetry is deliberate (55 outbound links repeated on every town page reads as link-farming). Note the homepage's trade links come from `config/trades.ts`, **not** Supabase, so a trade published in Supabase alone gets a crawlable page with nothing linking to it.

⚠️ **[app/robots.ts](app/robots.ts) is FAIL-CLOSED**: any `BASE_URL` other than `https://quibo.co.uk` — unset included — serves `Disallow: /` with no sitemap line, so staging can never be indexed as a duplicate competing on our own keywords. [app/sitemap.ts](app/sitemap.ts) derives every URL from the **same** `is_published` predicate the routes gate on, so it cannot list a 404, and a query error **throws** rather than returning a short list (a truncated sitemap is a deindexing signal). `generated_pages` is the IndexNow ledger, **not** the sitemap source.

> Slug parsing, the publish gate and the pSEO detail → [.claude/rules/routing.md](.claude/rules/routing.md).

## Design System and Styling

**shadcn/ui `base-nova` (Base UI) + Tailwind v4**, themed to Quibo: a single brand hue amber `#F7B135` mapped to `primary`, **no per-trade accents**. Style with semantic tokens and `cn()`, never raw hex. ⚠️ Tokens live in [app/globals.css](app/globals.css) **mirrored by** [config/theme.ts](config/theme.ts) — change a colour in **both**. **Dark mode is admin-only** (scoped to a `.dark` wrapper in the admin shell); the marketing site is light-only.

> Token scale, surfaces and the logo gradient → [.claude/rules/design-system.md](.claude/rules/design-system.md).

## Analytics & Events

All analytics go through one abstraction: [lib/analytics/track.ts](lib/analytics/track.ts) `track(event, payload, context)` → [app/api/events/route.ts](app/api/events/route.ts) → the server-only `events` table. Events: `calc_done`, `calc_vat_gate`, `calc_region_gate`, `lead_captured`, `consent_choice`. There is **no case-shaped record** — calculator figures live only in the `calc_done` payload, never in `leads`.

⚠️ **Meta Pixel coverage is measured on `lead_captured.consentAnalytics`, NOT on `consent_choice`** — the latter counts people who *answered the banner*, a different population from those who *signed up*, and is blind to whoever never answers. Two traps on it: `changed: true` marks a re-decision (count first decisions only), and `sessionKnown: false` marks a row whose `session_id` was **minted for that POST and never stored on the device**, so it must never be joined or counted as a visitor.

⚠️ **TWO browser session cookies, split because they answer to different law.** `qb_sid` is functional/strictly-necessary and minted **at capture**, not on page load; `qb_asid` is the analytics id and exists **only while consent is granted**. `track()` is the one door and stamps `sessionKnown` from the same resolution; `TrackContext` deliberately has **no `sessionId` field**. **Never fall back to `qb_sid` for analytics** — a subbie who captured a lead holds it, so stitching by it would measure someone who declined. Joining on `session_id` without filtering `sessionKnown` over-counts badly. ⚠️ Both cookies are declared on [/cookie-policy](app/cookie-policy/page.tsx) — change either one's name, lifetime or purpose and **that page changes in the same commit**.

> Per-event payload fields and the full rationale → [.claude/rules/analytics-events.md](.claude/rules/analytics-events.md).

## Lead Capture

Persistence is behind [lib/leads/store.ts](lib/leads/store.ts) `LeadStore` (Supabase when configured, in-memory stub otherwise). **Every lead requires `consent` AND a `taxYear`** — `leads.tax_year` is NOT NULL with **no default**, validated at `/api/leads` (400, not a failed insert). ⚠️ **`leads.consent_method` is server-determined and NEVER read from a request body** (UK GDPR Art. 7(1) — `consent = true` alone can't be defended), and cohort imports **refuse to run without the provenance arguments**.

⚠️ **Web capture creates the account and mints the upload token too** (7 Sep 2026, Rich's page 3). `POST /api/leads` calls `provisionCapturedLead` ([lib/leads/provision.ts](lib/leads/provision.ts)) **after** a successful insert — and, since 15 Sep 2026, **only on the insert branch** (see the next paragraph) — so `createCustomerAccount` no longer has a single call site and a web-captured lead is no longer a `leads` row and nothing else. **No session is minted and no mail is sent at capture**: a session granted on a typed address would open an existing subbie's claim, and auth email is capped at 30/hour project-wide shared with `/login` — the sign-in link is minted on demand via `/api/upload/sign-in-link`. Ordered AFTER the insert unlike [intake.ts](lib/lead-form/intake.ts), whose account-then-save order is the documented cause of the orphan `auth.users` rows in the erasure map.

⚠️ **ONE LEAD PER EMAIL — web capture DEDUPLICATES since 15 Sep 2026, so "web capture has no dedupe, every submission inserts" is now FALSE** (it was true, and is still written that way in the dated specs under `docs/superpowers/`, which are records of the problem rather than current claims). `POST /api/leads` calls `LeadStore.findLeadByEmail` **after validation and before the insert**, and an address already on file inserts **nothing**, provisions nothing, texts the existing journey link to the mobile **already on the lead**, and answers **200** `{ ok: true, returning: true, maskedMobile }` with **no `id` and no `token`**. An unknown address is unchanged: **201** `{ ok, id, account, token? }`. Three parts of the mechanism bite if changed:
- The match is `ilike` + the shared `escapeForIlike` (exported from [lib/live-questions/adopt.ts](lib/live-questions/adopt.ts), which needs the identical pair — it **drops** `*` rather than escaping it, since PostgREST rewrites `*` to `%` before Postgres ever sees the pattern and a backslash cannot protect it; missing that once let an unauthenticated `*@*.*` on this exact route match the newest lead in the table and disclose a stranger's masked mobile, fixed in `99d5ee0`), newest `created_at` wins, and a **query error returns null so the capture falls through to the insert** — a duplicate lead is repairable by hand, a refused capture is a lead the campaign paid for and lost.
- The send is [lib/leads/return-link.ts](lib/leads/return-link.ts), throttled ten minutes on **its own** column `leads.last_return_link_sent_at`, deliberately not `last_sign_in_link_sent_at` — sharing one would let either message silently suppress the other.
- ⛔ **The mobile comes from the found lead, NEVER from the request body.** A POSTed number reaching the send would let anyone type a stranger's address alongside their own phone and have that stranger's journey link, which opens a claim holding a UTR, an NI number and bank details, texted to them.

⚠️ **The returning branch is NOT a conversion: it fires no `lead_captured` and no Meta Pixel `Lead`.** Both assert a new signup, so firing either for an address already on file counts one subbie as two, corrupting Meta's bid optimisation and the reported CPA and polluting `lead_captured.consentAnalytics`, which is how Pixel coverage is measured (see Analytics & Events). `CaptureStep` returns **before** the analytics block rather than widening its condition, so the next event added there inherits that by default.

⚠️ **`leads.declared_monthly_pay` is the ONE lead-form answer that drives a customer-facing estimate** — every other (`cis_status`, `income_band`, `already_filed`) is inert. It is **pay as received, net of CIS, for ONE month**; `annualGrossFromMonthlyNet` does **× 12 ÷ 0.8** (Aaron, 4 Sep 2026; it was × 1.2 before). A gross figure there is grossed up twice (~25% too big); an annual one is ×12 again (~15× too big). Both look plausible and neither errors.

⚠️ **A MONEY FIGURE CANNOT GO IN A URL — hence `/estimate/[token]`.** The Meta Pixel reads the full document URL on page load and [/cookie-policy](app/cookie-policy/page.tsx) promises Meta "never receives your income, your CIS deductions, or any refund estimate", so `?monthly=3000` would silently falsify published copy. The URL carries an **opaque token** resolved server-side, and it is the **same** token as the upload link — a second one would be a door revocation does not close.

⚠️ **WhatsApp is a channel named in the main consent statement, not a separate opt-in** (26 Aug 2026 — a checkbox leads could be forced to tick is not freely-given consent, Art. 7(4)). So `leads.whatsapp_opt_in` is set `true` **server-side** on every successful web capture and the client cannot suppress it. It is **nullable and three-state, holding the LIVE permission**: `NULL` = *never asked under this statement* (pre-bump rows, every import) must stay distinguishable from `false` = *withdrawn*.
- `POST /api/admin/whatsapp/send` refuses **only an explicit `false`**, matches on `leadId` **or** the normalised number, and **a recorded decline on any matched row wins** — wrongly refusing costs an escalatable blocked message; wrongly sending to someone who declined is an unrecoverable breach.
- The guard is **WhatsApp-only: a WhatsApp refusal must never block an SMS.**

✅ **STOP/opt-out IS BUILT** (1 Sep 2026, `POST /api/twilio/incoming`); `whatsapp_consent_events` is the append-only history. Four traps:
- **The match is the WHOLE message, never a substring** — "stop by tomorrow with the forms" must not unsubscribe anyone. `YES` is deliberately absent from the START words.
- **START never promotes a `null` row to `true`** — `true` means "agreed to `WEB_CONSENT_STATEMENT`", wording a START sender has never seen.
- **`whatsapp_consent_events` is the SUPPRESSION record too**, so a STOP from a number with **no lead row** still refuses a send. It is `retain` in the erasure map: deleting it would forget the refusal, so the erasure itself would cause the breach.
- **A STOP over SMS is STILL not honoured** — a real gap, deliberately left: treating it as a WhatsApp withdrawal would withdraw a permission the subbie never withdrew.

Staff can change a value (`PATCH /api/admin/leads/[id]/whatsapp-opt-in`), but there is **no route back to `null`** — "never asked" is a fact about the past.

⚠️ **Still not built:** consent **withdrawal** and data **erasure**. The privacy page promises both and **nothing deletes anything**. [lib/privacy/erasure-map.ts](lib/privacy/erasure-map.ts) is the reviewable policy only — **it deletes nothing** — because deleting the `leads` row and letting cascades run **reports success while leaving data behind** (three tables `ON DELETE SET NULL`, six carry `lead_id` with no FK, Storage referenced by path). Equally pinned by test: `admin_audit_log` and `payments` **must survive** under Art. 17(3)(b)/(e).

> Flows, endpoints, stores, the consent redesign and the STOP mechanism → [.claude/rules/lead-capture.md](.claude/rules/lead-capture.md).

## Cookie Consent & the Meta Pixel

A first-party `quibo_consent` cookie drives an opt-in `analytics_ads` category gating the Meta Pixel. ⚠️ The same provider **suppresses** the banner and the Pixel on `/admin` and `/login`, so a staff member's marketing-site consent can't leak analytics onto an internal page. `/dashboard` came **out** of that list in Task 9, before the customer dashboard landed in Task 11 — so no commit ever had a real customer on `/dashboard` with consent suppressed. It now gates on `CUSTOMER_DASHBOARD_ENABLED` and gets the banner like any other customer page.

> Flows, invariants and the route gate → [.claude/rules/consent.md](.claude/rules/consent.md).

## Customer MFA (TOTP) — built, default OFF

A second factor on `/dashboard`, so an intercepted magic link is not on its own enough to open a subbie's claim (that surface holds their UTR, NI number, DOB, address, bank details, parsed statements and prepared SA100/SA103S). Supabase-native TOTP: enrol at `/dashboard/security`, challenge at `/login/verify`. Two env-driven flags ([config/mfa.ts](config/mfa.ts)), both unset ⇒ false: `CUSTOMER_MFA_ENABLED` and `CUSTOMER_MFA_REQUIRED` — the second **derived** as `REQUIRED && ENABLED`, so demanding a factor with no page to enrol one degrades to "not required" rather than locking every customer out of their own refund.

The token close does not establish a dashboard session and does not use TOTP. Its separate `AUTHORIZE_CODE_REQUIRED` gate proves possession of the mobile at the authorise-and-charge tap only; it defaults off until UK SMS delivery is proven. Enabling that code does not close the customer-login MFA attestation below, and changing either MFA flag does not protect the token branch.

⚠️ **ENFORCEMENT IS APP-LAYER; AN `aal2` RLS POLICY WOULD BE INERT HERE.** Every table has RLS on with **no policies** and all reads go through the **service-role** client, which bypasses RLS — the standard Supabase advice would protect nothing while looking exactly like the control an attestation describes. One pure function ([lib/auth/mfa-gate.ts](lib/auth/mfa-gate.ts)) at one choke point ([lib/auth/customer-session.ts](lib/auth/customer-session.ts)).

⚠️ **A VERIFIED FACTOR IS ENFORCED REGARDLESS OF EITHER FLAG** — optional to *enrol*, never optional to *present*. An **unverified** factor is ignored, so an abandoned enrolment can't lock anyone out; and `aal2` is **not** evidence a factor exists.

⛔ **DOES NOT CLOSE PLAID ATTESTATION 4 while `CUSTOMER_MFA_REQUIRED` is false** — do not tick that row; a false attestation is worse than an open gap. **Attestation 4 is the CUSTOMER login; attestation 8** (closed 26 Aug 2026, internal console MFA) is a different row — they read almost identically and sit four apart.

> Recovery (admin-only, fail-closed on audit, logs *before* deleting) and enablement order → [.claude/rules/customer-mfa.md](.claude/rules/customer-mfa.md), [docs/customer-mfa-enablement.md](docs/customer-mfa-enablement.md).

## Document Intake

Three upload doors have a **mounted UI** handing documents over as **files + metadata only**: the tokenised journey's in-flow `"cis"` form (files-only CIS statements, no identity, repeatable — the token is NOT spent), bank and credit card statements in the same card (**one page again since 22 Sep 2026** — the split into `/upload/[token]/bank` was made for a rail that had two document stations, and #586 collapsed those into one, so `/bank` is now a redirect to the single Documents page in both worlds), and a signed-in customer's verified `findAdoptableCases(profile.email)` match via `POST /api/dashboard/bank-statements/submit`. ⚠️ **The Documents page's route depends on `TOKEN_JOURNEY_STEPPED` (`config/token-journey.ts`), default-closed and set on staging only, absent from production (`wrangler.jsonc`'s `env.preview.vars`)**: off, it is `/upload/[token]` itself; on, `/upload/[token]` stops rendering a form at all and becomes a redirector to whichever step the subbie's artefacts imply, and the page moves to `/upload/[token]/cis`. ⚠️ **BOTH render the SAME `DocumentUploadCard` since 22 Sep 2026** (one `CisStepBody`, one layout, no `stepped` prop): what the flag still decides is only where the page points afterwards, which is why the two callers compute `reviewHref` and `nextHref` and the component derives neither. Never quote either path without saying which world you mean — see the corrections-list entry below. The calculator had its own bank-statement and `"cis"` steps; Stage 1 (14 Sep 2026) removed them along with every other calculator step past `capture`, so both file kinds are now reachable only through the token page. ⚠️ **Count doors from routes, not from mounted forms** (the mistake this section itself made until 14 Sep 2026): `POST /api/cis-documents/submit` (identity-bearing, claims the token, stamps `submitted_at`) still exists and is fully functional — it is `CisUploadForm`, its only UI, that has no production mounter today, not the route (see [.claude/rules/document-intake.md](.claude/rules/document-intake.md)). Bank statements' ownership type still carries **three** proofs (`session` / `token` / `case`), but `session` is now unconstructed in production — `session_id` NULL marks the token or dashboard door. Files land in **private** Supabase Storage buckets; tables have RLS on with **no policies** (service-role only). **Nothing downstream feeds back into the calculator estimate**, which stays single-pass.

⚠️ **The credit-card drop zone ships on the tokenised Documents page**, as the third zone of `DocumentUploadCard`. The signed-in **dashboard** stays bank-only, and only because its route reads no `cardFiles`. ⚠️ **`StatementUploadForm` is now a DASHBOARD-ONLY component** (`components/dashboard/CaseStatementUpload.tsx` is its one mounter): the token journey traded its several-labelled-accounts-per-page form for the one-batch card, so `bank_statement_uploads.account_label` is filled from the dashboard door alone and is NULL for everything the token journey sends. It was already NULL for the `AddMoreStatements` popover, and no downstream figure reads it. Do not increment a door count when a file family is added; re-derive it from routes, not from documents.

⚠️ **CIS documents are marked by TWO columns, though only ONE door has a mounted UI today.** The
tokenised page's in-flow `"cis"` form (files only, no identity, token NOT claimed — the
calculator had its own version of this step until Stage 1 removed it, 14 Sep 2026) stamps
`cis_documents.statements_received_at`; the identity-bearing submission (`POST
/api/cis-documents/submit`, route live, `CisUploadForm` its unmounted UI) stamps `submitted_at`
and spends the token. Any "did they send documents?" check must consider both — checking
`submitted_at` alone would tell a subbie who had just uploaded twelve statements that we were
still awaiting them, and existing rows written before the UI was retired still carry it. (Every
reader was caught and fixed before this branch merged — this is the trap to avoid in the NEXT
one, not something that shipped.)

The return-declaration gate **is mounted in TWO places, and the second needs no sign-in**: the dashboard's `PreparedReturnFlow` (behind `PAPER_POST_FLOW_ENABLED`) and, since Stage 4 (16 Sep 2026), `components/upload/ReturnCloseBody.tsx` on `/upload/[token]/return` — the calculator's own `"declaration"` step is gone since Stage 1, see [.claude/rules/document-intake.md](.claude/rules/document-intake.md) for the mount-point history — so `return_declarations` carries real records from both doors. ⚠️ `POST /api/return-declaration` now **refuses without an ownership proof** (`{kind:"session",leadId}` | `{kind:"token",token}`) and no longer reads `body.leadId` anywhere: before Stage 4 it took a bare lead id with no session and no token and wrote a personal legal attestation against it. Past it the prepared return ends in **ONE page carrying both ways to file** (9 Sep 2026, Rich's page 8 — it was a *route choice* screen before, and reintroducing that fork needs his say-so): printed SA100 + SA103S **and** a box-by-box online handover (`?format=boxes`) with HMRC's sign-in link, both reshaped from the **same** `prepareSa103sReturn` call, no figure recomputed, both behind `PAPER_POST_FLOW_ENABLED` with **no second flag**. The two statutory deadlines are **config, not prose**. ⚠️ `onlineHandoverFrom`'s return value is a **PII allow-list built field by field**, because `PreparedReturn` carries name, UTR, NI number, DOB, address and bank details and this payload goes straight to the client.

⚠️ **THE QUESTIONS STEP NOW HAS TWO DOORS, AND THE SECOND ONE NEEDS NO SIGN-IN.** `/dashboard/questions` (session) and **`/upload/[token]/questions`** (proved by the upload link, 10 Sep 2026 — Gabriel: *"I want everything doable with the token"*). Both render the SAME `ExpenseFormPage` plus the SAME runner remainder from the SAME `deriveReviewSurface` call ([lib/expense-form/review-surface.ts](lib/expense-form/review-surface.ts)), so they cannot drift about what a subbie is asked. `POST /api/dashboard/answers` takes an ownership discriminant (`{kind:"session",leadId}` | `{kind:"token",token}`) and, on the token branch, resolves the lead **server-side** and ignores the body's `leadId` entirely. ⛔ **The token page rides `EXPENSE_TAXONOMY_SIGNED_OFF` ALONE, never `CUSTOMER_DASHBOARD_ENABLED`** — that is the dashboard's flag, and riding it would take the campaign's own journey dark whenever the dashboard went dark. ⚠️ **Per-person artefacts written from a token belong to the LEAD** (`vehicles.lead_id`, `expense_method_locks.lead_id`) and are promoted onto the profile on first verified adoption ([lib/live-questions/promote.ts](lib/live-questions/promote.ts)); resolving a profile from the lead's never-verified email is **rejected**, because `createCustomerAccount` reports success for an existing account, so one mistyped address would write a stranger's permanent method lock. ⚠️ `live_question_answers.profile_id` is now **nullable** — NULL means "asserted by the token-holder" and is **never backfilled**, because the table is append-only.

⚠️ **The questions step is one page of cards.** `ExpenseFormPage` is built by `lib/expense-form/buildExpenseForm`, which calls `buildQuestions` internally — one definition of a missing fact, never a second hand-kept one. **The old runner (`LiveQuestionsFlow`/`QuestionRunner`) is still mounted, still needed, and rendered below the cards** — grepped and confirmed: `app/dashboard/questions/page.tsx` imports and renders both. It asks everything the cards cannot (turnover, CIS materials, disposal, and every vehicle-detail kind beyond `vehicle_private_use`), and that remainder is **derived by walking the cards' own field ids**, never from a hand-kept list of kinds — removing the runner would strand every brand-new lead on those questions, a regression caught in review on this branch rather than in production. **Presentation category is not claim category:** the nine `ExpenseCategoryId` values still decide allowability behind `EXPENSE_TAXONOMY_SIGNED_OFF`; `PresentationCategory` decides a card's title and question shape only — do not extend the former for a presentation-only gain. **Four statuses, two totals, deliberately no combined one:** `needs_answer | needs_review | ready_for_draft | excluded`, and only `ready_for_draft` reaches `draftTotalPence` — a combined figure is the number someone would put on a return, and it would be wrong while anything is still held. Full detail, the work-use/private-use inversion trap, and the staleness rules → [.claude/rules/expense-pipeline.md](.claude/rules/expense-pipeline.md).

**Pipeline flag states:**

| Stage | Gate(s) | In code | staging / production |
| --- | --- | --- | --- |
| Statement parsing | `AI_PARSE_ENABLED` | off | **SET in both** |
| Automatic run, no operator click | `AUTO_PIPELINE_ENABLED` | off | **LIVE in both** (staging 9 Sep, production 10 Sep 2026), and the `PIPELINE_TOKEN` secret both environments also need is set in both — so production really does run unattended. ⚠️ **The flag alone is never evidence of that**: `kickOffStatementPipeline` returns early without the secret, so a flag-only environment stays silently manual. Prove it the way production was proven — POST `/api/internal/statement-pipeline/step` with the right bearer and a deliberately invalid body: **400** `batchId must be a uuid` means non-empty *and* correct *and* flag on (order is bearer 401 → flag 404 → body 400), **401** means empty or wrong, and nothing is scheduled or sent either way |
| Categorisation | `EXPENSE_CATEGORIZE_ENABLED` **and** `EXPENSE_TAXONOMY_SIGNED_OFF` | off / `true` | **SET in both** |
| Live questions | `EXPENSE_TAXONOMY_SIGNED_OFF` (false ⇒ 404) | — | built, wired |
| Recompute | — | — | built, pure |
| Auto second-check | `SECOND_CHECK_SIGNED_OFF` | **`true`** | open — 30% of turnover, £5,000 single claim |
| Export to Aaron | — | — | **Not built.** |
| Stepped tokenised journey | `TOKEN_JOURNEY_STEPPED` | off | **staging only** — deliberately absent from production (`wrangler.jsonc`); redirector + `/cis`/`/review`/`/return` routes only exist in that world, see the corrections-list entry above |
| The close: preview, card, authorise, charge, declaration, identity, clean return | `TOKEN_JOURNEY_STEPPED` **and** `PAPER_POST_FLOW_ENABLED` **and** `EXPENSE_TAXONOMY_SIGNED_OFF` | off / `true` / `true` | **staging only**, riding the stepped flag. `/upload/[token]/return` is the whole of the money on the token journey. ⛔ **`CUSTOMER_DASHBOARD_ENABLED` IS DELIBERATELY ABSENT** — riding it would take the campaign's own journey dark whenever the dashboard went dark. ⚠️ `POST /api/upload/return-preview` checks only the last two, so in production the route serves while the page 404s |

Admin routes **remain as the fallback** wherever the auto pipeline is off — bypassed when on, never removed. `ANTHROPIC_API_KEY` is proven **non-empty in both** environments (18 Aug 2026), which proves **length, not validity**; quibo-live has run **zero** parses, so **the first real parse is still the first proof the key works**.

⚠️ **Six traps, each producing a wrong tax return that reconciles perfectly:**
- ⛔ **BOX 10 IS HARD-CODED TO `0` IN BOTH PREPARE PATHS WHILE RECOMPUTE PRODUCES A REAL ONE — LIVE IN PRODUCTION, NOT INTRODUCED BY STAGE 4, AND THE MOST SERIOUS OPEN DEFECT IN THE PRODUCT.** `lib/recompute/recompute.ts` sets `otherBusinessIncome` from the customer's disposal proceeds, and `config/hmrc-boxes.ts` makes box 21 `box9 + (box10 ?? 0) − box20`. But `return_authorizations` (migration `20260812100000`) stores `box21` and has **no `box10` column**, so `app/api/prepared-return/route.ts` and `app/dashboard/return/page.tsx` both pass `otherBusinessIncome: 0` and `prepareSa103sReturn` RECOMPUTES box 21 from that. For any subbie reporting a disposal the printed SA103S omits their proceeds: income understated, refund overstated, and the filed return disagrees with the snapshot that exists to record what they agreed to. The preview route repeats the zero **deliberately** (`app/api/upload/return-preview/route.ts`), so the preview and the paid pack match: fixing it there alone would make the two disagree. ⚠️ **Fixing it is implementing an already-signed-off rule, not inventing a figure** (`DISPOSAL_BOX_SIGNED_OFF` is true; Aaron, 21 Aug 2026), so it needs no new sign-off — it needs a migration adding `box10`, the store, and both prepare paths. **Do instead:** treat this as the next PR after Stage 4 and raise it with Gabriel as a live issue, never as a backlog item, and never "fix" one prepare path on its own.
- **Box 9 turnover is DECLARED by the customer** (`turnover_declared`), never derived from CIS statements — deriving it understates turnover and overstates the refund.
- **A car's capital allowance reaches box 24.1 or box 25, NEVER box 20** — it reduces box 28, not the expense total. One predicate, `allowanceTreatment(gramsPerKm, newAndUnused)`, returns rate *and* box together; new-and-unused is necessary but **not sufficient** (only zero-emission reaches the 100%). `CapitalAllowanceComponents` carries **two totals and no combined one**.
- **Disposal proceeds reach box 10 — EXCEPT for cars** (Aaron, 21 Aug 2026), whose cost never reached box 20. `disposalPlacement` is the one door. **A VAN IS ORDINARY KIT, not the exception.**
- **A car's capital allowance is outside every second-check rule by construction**, so the largest deduction the product can produce is unexamined.
- **A credit-card statement's identity is INVERTED against a bank statement's, and mapping one onto the other's field names still reconciles.** A bank statement closes on `opening + moneyIn − moneyOut = closing`; a card closes on `previous + purchases − payments = new`. Read a card's two columns as `moneyIn`/`moneyOut` and the arithmetic still balances — while recording every material and fuel purchase as INCOME and the card bill payment as the EXPENSE, earning the `Reconciled<T>` brand that exists to stop exactly that. `ParsedCardTransaction`'s distinct field names (`purchasePence` / `paymentOrCreditPence`) are the structural defence: the wrong reading is a type error, not a convention to remember.

⚠️ **The materials second-check fires on ANY shortfall (`1.0`) — Aaron's deliberate zero tolerance, not a placeholder.** He was given the alarm-fatigue counter-argument verbatim and overruled it. If it proves noisy against real data, take it **back to him**; never invent a tolerance he did not give.

**Two invariants hold the pipeline together.** An unreconciled statement **cannot** reach categorisation — the `Reconciled<T>` brand makes it a compile error, not a convention. And categorisation emits `Proposal` values and **never** a claim: only the live-questions step produces `Confirmed`, which is what stops an AI-suggested category landing on a return unconfirmed.

> Upload doors, storage and parsing → [.claude/rules/document-intake.md](.claude/rules/document-intake.md) · categorise + ask → [.claude/rules/expense-pipeline.md](.claude/rules/expense-pipeline.md) · recompute, capital allowances, disposal, second-check → [.claude/rules/recompute.md](.claude/rules/recompute.md).

## Paper-post filing (SA100 + SA103S) — LIVE in production

`components/file-help/PrepareReturnForm.tsx` collects the SA100 details; `POST /api/prepared-return?format=pdf` returns the filled **official** forms — **11 pages** (cover + SA100 TR1–TR8 + SA103S SES1–2) for the subbie to check, **sign and post themselves**. Software-not-agent. The flow is **stateless**: tax-identity PII passes through and **nothing is persisted**.

⚠️ **TWO MOUNTERS SINCE STAGE 4, AND THIS IS NO LONGER "the one customer-facing surface"**: `components/dashboard/PreparedReturnFlow.tsx` at the session-gated `/dashboard/return`, and `components/upload/ReturnCloseBody.tsx` at `/upload/[token]/return`, which needs no sign-in at all. `PrepareReturnForm` takes an `ownership` proof (`{kind:"session",leadId}` | `{kind:"token",token}`) rather than the old `authorizedCase`, and `/api/prepared-return` resolves the lead from the token server-side on that branch. Every existing refusal below stands identically on both doors — the snapshot read and the "authorise your figure first" 409 sit **below** the ownership switch for exactly that reason.
⚠️ **The token branch of `/api/prepared-return` carries only `PAPER_POST_FLOW_ENABLED`**, not `TOKEN_JOURNEY_STEPPED` or `EXPENSE_TAXONOMY_SIGNED_OFF`: its figure comes from `return_authorizations`, not from the taxonomy at request time. Worth a decision if the taxonomy gate is ever reclosed.

`PAPER_POST_FLOW_ENABLED` ([config/paper-post.ts](config/paper-post.ts)) is default-closed but **`true` on BOTH staging and production** since Aaron's sign-off of 24 Jul 2026 — **live, not pending**. The SA103S coordinate overlay ships too; the optional SA110 pages do **not** (`SA110_BOXES_SIGNED_OFF` is `false`, so output stays 11 pages).

⚠️ **It REFUSES rather than mis-files** — each a 400, never a best-effort return: a tax year that isn't the single form year in `public/hmrc/` (⚠️ `TAX_YEAR_OPTIONS` still lists four, but it is **no longer a customer-facing selector** — that was removed on 2026-09-02, so it now only validates an API body or a restored session, and a back-year reaches the refusal only by API; via the UI `PrepareReturnForm` returns *"We can't prepare that year yet"* **before** the form renders, so no PII is collected); turnover at or above the £90k `SA103S_SHORT_FORM_TURNOVER_LIMIT` (that subbie needs SA103F, and box 9 physically holds five digits); and an unsupported region. A wrong figure here is **a wrong tax return that looks perfectly filled in**.

> Full detail, and the traps that have each already produced a convincing wrong return → [.claude/rules/filing.md](.claude/rules/filing.md).

## HMRC MTD ITSA — sandbox de-risking only (NOT an integration)

[hmrc-sandbox-test/](hmrc-sandbox-test/) is a **standalone** project probing the HMRC **sandbox**. It is **not** wired into the app — the app's HMRC surface stays entirely offline/paper, and nothing here submits anything to HMRC. ⛔ **Never lift `lib/fraud-headers.ts` into production unchanged**: fraud-prevention headers are a legal requirement whose authenticity HMRC audits, and a CLI cannot honestly produce most of them (every fabricated value is marked `// SYNTHETIC:`). Because MTD IT is mandated only above £50k/£30k/£20k, **the manual CIS upload stays permanently**.

> Full detail → [.claude/rules/hmrc-sandbox.md](.claude/rules/hmrc-sandbox.md).

## Billing (Stripe) — TWO prices, one per cohort

A **one-off fee** taken via a saved-card mandate. Live keys are wired on production and **`BILLING_ENABLED` is `true`**. The fee lives in config, **never in Supabase**; only Stripe id references are persisted, never card data.

⚠️ **PAYMENT NO LONGER REQUIRES A SIGN-IN.** `CardMandateForm` is mounted on **two** surfaces since Stage 4 (16 Sep 2026): inside `AuthorizationFlow` on the session-gated `/dashboard/questions`, and inside `components/upload/ReturnCloseBody.tsx` on `/upload/[token]/return`, which is reached on the upload link alone. `POST /api/billing/setup-intent` and `POST /api/dashboard/authorize` both take the shared ownership discriminant (`{kind:"session",leadId}` | `{kind:"token",token}`); on the token branch the lead is resolved from the token server-side and `body.leadId` is not read at all. Any sentence saying the payment rail "sits behind /dashboard" is now false.

When `AUTHORIZE_CODE_REQUIRED` is set, the token branch requires a one-time code sent to the mobile already stored on the resolved lead before it can authorise or charge; the session branch is unchanged. The flag defaults closed until the [authorise-code enablement runbook](docs/authorise-code-enablement.md) has proved UK SMS delivery. Every successful authorisation then attempts an SMS receipt from the shared path, so token and session doors cannot drift; receipt failure never rolls back the recorded authorisation or changes its response.

⛔ **THE CHARGE FIRES AT AUTHORISATION; THE MANDATE AND TERMS BOTH SAY HANDOVER. LIVE IN PRODUCTION, PRE-EXISTING, AND NOT OURS TO REWORD.** `app/api/dashboard/authorize/route.ts` calls `chargeFilingFee` on the authorise click, for both proofs, while `components/billing/CardMandateForm.tsx` tells the subbie the fee is taken "once we hand you your completed return … nothing is taken before then", and `/terms` §3 publishes the same trigger. On BOTH doors the subbie still has a declaration and an identity form to complete after paying. Either the charge moves to handover or the published trigger changes, and both are Rich's and Aaron's to decide — this is the "charging on a promise we are not keeping" case the escalation rule names. **Do instead:** raise it; never quietly reword the mandate, Terms or the authorise copy to match the code.

⚠️ **`chargeFilingFee` bills the STORED `payments.amount_pence` by design, so the Task 8b fee-band fix does NOT retro-correct any mandate already saved at the wrong band.** Until 16 Sep 2026 the band came from the request body's `claimPence`, which nothing checked against the case, so a caller posting `0` was priced at £49 on a £5,000 refund. The basis is now derived server-side from the case's own figure — going forward only. **A live `payments` re-count is owed on quibo-live:** any row with `status` in (`mandate_saved`, `charge_pending`, `succeeded`) whose `amount_pence` disagrees with `bandedFeePence` over that lead's real figure was mandated at the wrong price. ⛔ Do not quote a count from this file — see the census warning below.

⛔ **"First-20 stays free" IS NO LONGER TRUE — the claim most likely to be repeated from memory.** Rich priced that cohort at **£10** (12 Aug 2026), so both cohorts are chargeable:

| Cohort | Price | Where it comes from |
| --- | --- | --- |
| `first-20` (`LAUNCH_COHORT`) | **£10** flat, whatever the claim | `INTRODUCTORY_FEE_AMOUNT`, for a video review (**not enforced** — no gate, no clawback) |
| `test-2` (`PAID_COHORT`) | **£49** under a £999 claim, **£99** at or over | `bandedFeePence` — the figures published on `/` and `/terms` |

⛔ **THE £10 IS CLOSED — 29 Aug 2026. A NEW LEAD IS ASSIGNED `test-2` AND PAYS THE BANDS.** The table still describes both prices correctly; what changed is which cohort a new lead gets. **It took TWO lines, and each alone is a trap:**
- `LAUNCH_COHORT_ALLOWANCE` 20 → **`0`** — an offer *withdrawn*, not a count that ran out: **one** client had ever been served.
- `PAID_COHORT_ASSIGNMENT_ENABLED` → **`true`**. Alone it does nothing, because `cohortForServedCount` also needs `served >= LAUNCH_COHORT_ALLOWANCE`.
- ⚠️ **`INTRODUCTORY_PRICING_ACTIVE` STAYS `true` — it is NOT the way to end the £10.** It governs whether `LAUNCH_COHORT` is chargeable *at all*, so flipping it makes that cohort **free**, not banded.
- ⚠️ **To reopen the launch offer, raise the allowance too** — reverting the assignment flag alone puts every new lead back on `first-20` and reintroduces the £10 by the back door.

⚠️ **The two prices were INVERTED in code until 19 Aug 2026** and both halves read as deliberate: **do not "restore" either.** ⚠️ **`first-20` and `first-20-free` are separate strings on purpose** — `LEGACY_FREE_COHORT` holds the 28 July Meta leads and is **never chargeable**, because charging them might be charging on a promise we made and **cannot produce** (`lead_import_batches.consent_statement` is NULL, source `not_captured`).

**What still refuses a charge:** `isBillingEligible` rejecting unpriced cohorts (NULL, `INTERNAL_COHORT`, `LEGACY_FREE_COHORT`), and the absence of a saved mandate. The exposure is the **next new lead**, at £49 or £99. ⚠️ The **money-back wording is still NOT built.**

⛔ **FOUR CUSTOMER-FACING SURFACES PUBLISH THE PRICE LIST, AND ALL FOUR MOVE TOGETHER WITH ANY PRICING CHANGE.** This file, and `.claude/rules/billing.md` twice, used to say `NextStepsPanel` was "the only page naming a price". That was already false before Stage 4 — `NextStepsPanel`'s own header says to keep its figures in step with `app/terms/page.tsx`, which publishes the same two bands, and has since the £10 closed on 29 Aug 2026. Grepped, the list is:
- [components/upload/NextStepsPanel.tsx](components/upload/NextStepsPanel.tsx) — both bands and the inclusive £999 boundary, **read from config** (`QUIBO_FEE_AMOUNT`, `QUIBO_FEE_LOWER_BAND_AMOUNT`, `FEE_BAND_BOUNDARY_PENCE`, `INTRODUCTORY_FEE_AMOUNT`).
- [app/terms/page.tsx](app/terms/page.tsx) §2 — "£49 where the claim is under £999, £99 where it is £999 or more", plus "£99 is the most we ever charge". ⚠️ **HARD-CODED, not read from config.**
- [app/page.tsx](app/page.tsx) — the FAQ answer, "£49 under £999, £99 at £999 or more". ⚠️ **HARD-CODED** (it imports `FEE_BAND_BOUNDARY_PENCE` for a different figure).
- [components/TrustStrip.tsx](components/TrustStrip.tsx) — "Fixed fee from £49", the LOWER band, which is what makes "from" honest. ⚠️ **HARD-CODED.**

⚠️ **Three of the four are literals, so a config change moves NONE of them.** That is the whole reason this sentence exists, and pointing it at one file was hiding exactly the surfaces it was supposed to protect.

⚠️ **The close is a FIFTH kind and needs no edit**, so do not add it to the list. `/upload/[token]/return`, `CardMandateForm` and `AuthorizationFlow` all name a figure, but it is **this customer's own stored `payments.amount_pence`** via `feeToShowPence`, never a published band — the function has no access to the claim and so cannot re-derive a price. It follows a pricing change automatically for new mandates and, deliberately, not at all for saved ones.

⛔ **NEVER quote a live census or `payments` count from this file — RE-COUNT.** Every count here has gone stale within days, and because `supabase-live` is `--read-only` the backfills were hand-run and exist in **no migration history**; [docs/stripe-go-live.md](docs/stripe-go-live.md) §8 is the only record. As of 1 Sep 2026 every live lead sat in an unchargeable cohort and `payments` held 2 rows, **both rehearsals** — no real customer has ever been charged.

> Flows, endpoints, stores, the pricing history and the census readings → [.claude/rules/billing.md](.claude/rules/billing.md).

## Bank feed (UK Open Banking / Plaid) — built, default OFF

A **single attended pull** of up to 24 months of transactions at connect time, then nothing — no background refresh, no consent renewal, no token-refresh scheduling. Built end-to-end but **dark in every environment**: `BANK_FEED_ENABLED` ([config/bank-feed.ts](config/bank-feed.ts)) defaults **false** and stays false until the provider confirms the data-recipient model **in writing**; nothing in the customer journey links to it. The narrower routes gate is sandbox-only, so the override is **inert against real bank data**. The manual bank-statement upload remains the shipping intake path.

**Two providers behind one seam.** **Plaid** is primary (FRN 804718) after **TrueLayer declined Quibo's application in July 2026, giving no reason**; TrueLayer's implementation is kept working as the fallback, so `BANK_FEED_PROVIDER` is a one-line switch. ⚠️ Plaid's flow is **sandbox-proven** (`npm run probe:plaid`, green 2026-07-29) — that proves the plumbing, **not** that any real bank returns the 24 months the estimate needs; the sandbox returned ~1 month and cannot answer that question.

> Full detail → [.claude/rules/bank-feed.md](.claude/rules/bank-feed.md).

## Admin Dashboard (internal) — feature-flagged, default OFF

An **internal, staff-only** dashboard behind Supabase magic-link auth, **off by default**: `ADMIN_DASHBOARD_ENABLED` ([config/admin.ts](config/admin.ts)) defaults **false**, and when off `/admin` + `/api/admin/*` `notFound()`. ⚠️ That flag gates **less than [middleware.ts](middleware.ts)'s matcher lists** (`/login`, `/admin`, `/dashboard`, `/api/admin/*` — customer routes are never touched): `/dashboard` rides `CUSTOMER_DASHBOARD_ENABLED`, and the shared sign-in surface rides the **derived** `AUTH_SURFACE_ENABLED` ([config/auth-surface.ts](config/auth-surface.ts)) — the union of the two — so a customer-only environment can actually sign a customer in. Redirects go through `signedInHomePath` so nobody lands on a dark route.

⚠️ Edge-runtime `middleware.ts`, **not** Next 16's Node-only `proxy.ts` (OpenNext/Workers rejects Node.js middleware). Auth handles **identity only** — every PII/table read still goes through the service-role client. CIS `utr_encrypted`/`ni_encrypted` are shown as "provided/not" and **never decrypted**. Three routes are **fail-closed on audit** (`file-url`, `login-link`, `cis-documents/link`): no audit row ⇒ no credential.

> Full detail → [.claude/rules/admin-dashboard.md](.claude/rules/admin-dashboard.md).

## Deployment (Cloudflare / OpenNext)

OpenNext bundles the app into a Cloudflare Worker ([open-next.config.ts](open-next.config.ts), [wrangler.jsonc](wrangler.jsonc)). Trade/town pages are server-rendered with ISR from Supabase, so they are **not** prebuilt and adding trades/towns needs no rebuild. ⚠️ `next.config.ts` pins `outputFileTracingRoot` to this project — **a stray lockfile in `$HOME` otherwise confuses Next's workspace-root inference** — and calls `initOpenNextCloudflareForDev()` so `getCloudflareContext()` works under `next dev`.

> Environments, secrets and the deploy runbook → [docs/deployment.md](docs/deployment.md) and [.claude/rules/deployment.md](.claude/rules/deployment.md).

## Branching & Git Workflow

> ⛔ **Never commit directly to `develop` or `main`** — **mechanically enforced** by a PreToolUse hook ([.claude/hooks/protect-branch.mjs](.claude/hooks/protect-branch.mjs)) that blocks `git commit`/`git push` on those branches. Both are protected, integration-only branches that change **only** via squash-merged PRs.

**The rule, always:** branch off `develop` → commit on that branch → open a PR into `develop` → release by promoting `develop → main` via a squash-merged PR. Because PRs are squash-merged, **the PR title IS the commit message** and must be a Conventional Commit. Branch names off `develop`: `feature/...`, `fix/...`, `docs/...`, `chore/...` (kebab-case).

**Run it, don't retype it:** [`/commit-push-pr`](.claude/commands/commit-push-pr.md) encodes the whole ship step and refuses to open the PR if the pre-PR checks fail; promote with [`/release`](.claude/commands/release.md). Neither ever commits to or pushes `develop`/`main`.

⚠️ **Never back-merge `main → develop`.** `develop` is the single source of truth and is never reset, rebased or back-merged; each release is a squashed *snapshot* of its tree onto `main`, and GitHub diffs trees rather than ancestry, so the two stay correctly in sync without one.

> The GitHub merge-policy flags and the local-checkout janitor (`post-merge` hook, `/sync`, `npm run git:prune`) → [.claude/rules/git-workflow.md](.claude/rules/git-workflow.md).

## Naming

- **Spelling: British English for PROSE, American English for CODE.** Copy, comments,
  commits, PR titles and bodies and docs are British: `organise`/`categorise`/`normalise`,
  `-our` (`behaviour`, `colour`), `analyse`, `licence` (noun) / `license` (verb),
  `cancelled`. The audience is UK subcontractors, so the words a subbie reads are British.
  **Identifiers are American, always**: `normalizeAmount`, `categorizeGroups`,
  `summarizeProposals`, `authorization-store.ts`, `categorize_proposals`. That half is not
  ours to vary: `~/.claude/CLAUDE.md` makes code spelling the one rule a repo cannot
  override, because a split symbol table is the confusion the convention exists to prevent.
  ⚠️ **A comment that NAMES a symbol follows the symbol**, American; the English around it
  stays British.
  - ⚠️ **Never respell a name we don't own.** External identifiers keep their source
    spelling: the `authorization` HTTP header, `unauthorized` as a wire-level error code,
    Biome's `organizeImports`, `next/image`'s `unoptimized`, OAuth's `authorization-code`
    grant, npm package names, and anything quoted from a third party.
  - ⚠️ **`admin_audit_log.action` is a FROZEN wire vocabulary**, so `categorise_proposed`
    and `categorise_overridden` keep their British spelling for ever. The table carries a
    `BEFORE DELETE OR UPDATE` append-only trigger and is retained under Art. 17(3)(b), so
    historical rows physically cannot be rewritten; renaming the vocabulary would force
    every reader to accept both spellings for ever. We do not own the past. New actions are
    American.
  - ⛔ **`npm run check:american-identifiers` enforces this** and is its own CI step, for
    the same reason `check:no-em-dash` is: CI runs typecheck/test/build but no lint step.
    It reads declarations, import paths, Supabase table references and filenames only, so
    British prose passes. The table check is the whole reason Task 7 existed: a table name
    is code under this rule, so the guard is what stops `categorise_proposals` coming back.
- ⛔ **No em dashes (`—`) in copy. Enforced, not advisory:** `npm run check:no-em-dash` ([scripts/check-no-em-dash.mjs](scripts/check-no-em-dash.mjs)) fails the build, and it is its own **CI step** because CI runs typecheck/test/build but **no lint step**, so putting it in `npm run lint` would have gated nothing. Replace each with what the sentence needs (colon, comma, semicolon, parentheses, or a full stop); never blanket-swap for a hyphen. Scope is deliberately narrow: strings and JSX prose under `app/ components/ config/ emails/ lib/`, **outside comments**, **excluding test files** — comments and `describe()` titles keep theirs, and the ~5,000 in comments were left alone on purpose.
  - ⚠️ **The en dash (`–`) is untouched and is the right mark in two places:** a date or number range (`6 April 2025 – 5 April 2026`) and an empty-cell placeholder in admin tables, which is what the old `"—"` became. Don't "finish the job" by removing those.
  - ⚠️ **A label we don't own keeps its dash**, as a hyphen: HMRC prints one in SA103S box 38 and in 5Q/6Q ("…after 5 April 2025? - you must put 'X' in one box"), and the box guide asks a subbie to match our label against the form on the desk, so repunctuating it makes it stop matching. `config/hmrc-boxes.test.ts` pins the verbatim wording and will catch it.
  - ⚠️ **`WEB_CONSENT_STATEMENT.text` keeps its em dash** and is the guard's ONE allowance ([config/consent-statements.ts](config/consent-statements.ts)). Its `version` is the key stored against every lead, so repunctuating it either silently redefines what those stored values refer to or forces a version bump over a dash. The allowance matches the **exact sentence**, not the file, so a new em dash anywhere in it still fails.
- **Routes:** trade slugs are `<trade>-tax-calculator` (kebab-case), defined in `config/trades.ts`.
- **Files:** components PascalCase (`Calculator.tsx`); config/lib modules kebab-case (`tax-rates.ts`).

## Work Ethics and Organization

The behavioural rules live **globally** in `~/.claude/rules/` — already loaded every session, so they are not restated here. Repo-specific: keep the engine tests green and add cases for new behaviour.

## Subagents

Project-scoped subagents live in [.claude/agents/](.claude/agents/), each a Markdown file with `name`, `description` and an optional `tools` allow-list. Auditors and reviewers are scoped **read-only**, so any change routes back through the main session for approval. Read that directory's frontmatter for the roster.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
