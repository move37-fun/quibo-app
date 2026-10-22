# CLAUDE.md – TaxBack (Quibo) Development Guide

The **development guide** for this repo: code layout, commands, conventions. For install and first run see [README.md](README.md).

> **Deep detail lives in [.claude/rules/](.claude/rules/)**, which load only when you work on the matching files. Each section here keeps the current state, the warnings, and a pointer. Keep it that way — this file is loaded in full, every session.

## Corrections & gotchas

A running list of mistakes to not repeat, each a tight **Trap → why it silently breaks → do
instead** line. **Append whenever a correction is given**, but keep the full narrative —
evidence, dates, the specific incident — in [docs/corrections-log.md](docs/corrections-log.md),
not here.

**Where a new entry goes.** If the trap bites while *editing a file*, it belongs in the
path-scoped rule that matches those paths, not here — it then loads with that code instead of
every session. Only traps that bite while *running a command*, or reading the docs themselves,
stay here. Rules currently holding traps: `filing`, `migrations`, `calculator`, `privacy`,
`deployment`, `rates`, `routing`, `consent`, `document-intake`, `expense-pipeline`, `recompute`,
`lead-capture`, `ops-scripts`, `customer-mfa`. **Drop an entry once it's fully superseded by a
later fix** — `git log` and `docs/corrections-log.md` are the history, this list is only for
live traps.

- **Repeating a "built but not mounted" claim without grepping the import** — these rot in the
  one direction that matters: telling you a compliance gate Aaron **required** has no evidence
  behind it, and inviting "wiring it up" work that double-mounts it. **Do instead:** grep
  `import.*<Component>` before repeating any not-mounted claim.
- **Sharing a Next dev preview on `127.0.0.1` while the server only allows `localhost`** —
  the page renders, but Next blocks `/_next/hmr` and its shadcn/React controls never hydrate.
  **Do instead:** keep `127.0.0.1` in `allowedDevOrigins` and verify a real click through the
  shared URL, not just an HTTP 200.
- **Running `next lint`** — removed in Next 16, silently runs nothing. **Do instead:**
  `npm run lint` (Biome — `biome check .`, which replaced ESLint in #105).
- **Running `wrangler secret put` without an interactive terminal** — with no TTY it reads the
  value from stdin, so a bash tool or CI-without-a-pipe uploads an **empty string** and still
  prints `✨ Success!`. `secret list`/`versions view` look configured regardless. **Do instead:**
  run it in a real terminal, or pipe the value. Distinguishing symptom: **503 means empty, 403
  means wrong**.
- **Reading a Worker's HTTP status seconds after `wrangler secret put`** — each put publishes a
  new version that takes ~60–90s to propagate across colos, so probes flap between old and new.
  **Do instead:** wait, then require a *consistent* repeated result before concluding anything.
- **Believing a relative-URL browser probe without reading which host answered** — the console
  snippet for `scripts/probe-anthropic-key.mjs` fetches a relative path, so it probes whichever
  origin the tab is on (a signed-in staging tab is the likeliest), and `ANTHROPIC_API_KEY` is
  per-environment. **Do instead:** require the `host` field the snippet returns. (The script
  itself is immune — absolute URL, prints its host.)
- **Reading an empty `read:signup-batch` as a broken script** — Stage 1 (14 Sep 2026) deleted
  `DoneStep`, the only producer of `account_prompt_shown`/`account_prompt_clicked`. The event
  names stay defined, unfired, for a later stage to reuse. **Do instead:** treat zero rows as
  "no producer yet", not a query bug, until that screen is rebuilt.
- **Deleting an export flagged `⛔ ORPHANED, NOT DEAD`** — a later PR can give it real callers
  and falsify the comment (`furthestPosition` did: PR #557 gave it three production callers).
  **Do instead:** read the comment and grep for callers before deleting or repeating any orphan
  claim.
- **Assuming the calculator's `canLeave` veto is the only unsaved-PII navigation warning** —
  `components/file-help/PrepareReturnForm.tsx` has its own independent `beforeunload` guard that
  survives the calculator no longer mounting the form. The real gap is narrower: its in-app
  "Back" button, which `PreparedReturnFlow.tsx` never wires to `onDirtyChange`. **Do instead:**
  grep for `beforeunload` as well as any in-app veto before claiming a warning is gone entirely.
- **Quoting the tokenised journey's route shape without checking `TOKEN_JOURNEY_STEPPED`** — two
  route shapes exist in the tree at once, and which is live is per environment (off in
  production, on only for staging's stepped `/cis`/`/review`/`/return` world). Full mechanics,
  including the one route that breaks the pattern (`POST /api/upload/return-preview` gates on
  different flags than its own page) → [.claude/rules/document-intake.md](.claude/rules/document-intake.md).
- **Assuming anything still alerts a human when the automatic pipeline stalls** — nothing does.
  `lib/ops/notify.ts` and its ~25 call sites went in Sep 2026 with the rest of the SMS
  notifications, after an unthrottled alert re-fired by the every-minute sweep cron sent
  8,000+ messages and cost $500+ in one month. A stalled batch, a blocked family and a
  dropped hop are now `console.error` only, and a Worker's console is gone in minutes.
  **Do instead:** find stalls by opening `/admin`; if you restore any alert, give it a
  throttle keyed on (batch, reason) first, and remember WhatsApp bills through the same
  Twilio account, so moving the channel fixes nothing on its own.
- ⚠️ **Blaming that bill on `resume_hop_ceiling` — it was ALREADY GUARDED.** #537 (11 Sep)
  added the one-minute cron and the `stepCount < MAX_PIPELINE_STEPS_PER_BATCH` candidate
  filter in the SAME commit, so on production the fast cron never ran without it. The
  branch that actually looped was `dispatch_failed`/`hop_not_scheduled`, raised by
  `dispatchNextHop` from inside `resumeBatch`: **a failed dispatch writes no claim row**, so
  `stepCount` freezes below the ceiling and the filter can never retire the batch. Closed
  by `PIPELINE_RESUME_GIVE_UP_AFTER_MS`. **Do instead:** when a ceiling looks like it bounds
  a retry, check whether the failing path increments the thing the ceiling counts.
- **Copy that instructs the reader to do something the screen gives no way to do, or a test
  whose NAME carries a requirement its BODY never asserts** — both shapes shipped repeatedly in
  Sep 2026 before being caught. **Do instead:** for an instructive/assertive sentence, name the
  exact state that produces it and confirm it's true and actionable in all of them; for a
  load-bearing test assertion, construct the plausible wrong implementation in your head and
  confirm the test would fail against it. Full incidents → [docs/corrections-log.md](docs/corrections-log.md).
- **Sharing screenshots from a hidden folder with only image previews or labelled links** —
  Gabriel cannot readily find the files in Finder. **Do instead:** verify the files exist,
  copy review images to a visible folder, and show each full absolute path as text and a
  clickable link. Handoff details → [docs/browser-testing.md#screenshot-handoff](docs/browser-testing.md#screenshot-handoff).

## Project Overview

**TaxBack** (brand: **Quibo**) is a per-trade **CIS tax-refund calculator** for UK construction subcontractors. A subbie picks their trade, answers **one question — their average MONTHLY pay, NET of CIS** ("What actually lands in your bank, after CIS comes off") — and gets a **conservative estimated refund range** plus lead capture. One shared pure engine powers every trade; each trade is a thin skin.

⚠️ **Both halves of that figure bite.** `annualGrossFromMonthlyNet` applies **× 12 ÷ `MONTHLY_GROSS_UP_FACTOR`** (= 1/(1−`DEFAULT_CIS_RATE`)) **once**, in `estimateFrom` — never in the engine. An **annual** figure is ×12'd again (~15× too big, trips the £90k VAT gate, **no lead captured**); a **gross** monthly figure is grossed up twice (~25% too big, plausible, errors nowhere). The saved `capture.monthly_pay_net_cis` answer has the same meaning — one reading, two surfaces.

⚠️ **The calculator asks nothing else.** The tax-year selector and region question are removed, and optional figures and the result's editing flow were removed on 20 Oct 2026. New submissions use the signed-off expense and CIS defaults; legacy submitted snapshots remain readable. A stored estimate cannot reopen the input through Back or an old URL. On `?step=result` and `?step=capture`, only the header, calculator and footer remain; both steps scroll normally. The downstream real-figure gate remains: `POST /api/dashboard/authorise` refuses with a 409 until the figures are real, and `/dashboard/return` refuses without a `latestForLead` authorisation.

**Product shape:** marketing landing + calculator + lead capture, plus **document-intake** steps (bank-statement and CIS upload behind the tokenised `/upload/[token]` link, or a signed-in customer's dashboard) and — **live in production** — **paper-post filing**, producing the real SA100 + SA103S to print, sign and post. ⚠️ **On staging it now runs off the token link ALL THE WAY THROUGH THE MONEY** (behind `TOKEN_JOURNEY_STEPPED`): `/upload/[token]/return` shows the calculated refund and £99 fee, saves a card, authorizes, charges and downloads the return with personal fields left blank — with **no sign-in**. No automated bank feeds and nothing filed to HMRC electronically; the calculator stays a **single-pass** estimate.

**Stack** (versions in [package.json](package.json)): Next.js 16 App Router + React 19 (Turbopack), TypeScript strict, Vitest, on **Cloudflare Workers** via OpenNext. Two non-obvious choices: **Tailwind v4 is CSS-first** (`@theme` in [app/globals.css](app/globals.css) — there is **no `tailwind.config.js`**), and shadcn/ui is the **`base-nova` style on Base UI**, so polymorphism uses a **`render` prop, not Radix's `asChild`**.

⚠️ **Routing:** two dynamic segments — `app/[slug]/page.tsx` and nested `app/[slug]/[town]/page.tsx`. The whole slug is the param and the trade id is parsed from it (`tradeIdFromSlug`). Pages are **dynamically server-rendered with ISR** (`revalidate = 300`), **not** prerendered — content and publish state live in Supabase, so publishing goes live in minutes with no rebuild. An unknown or unpublished slug `notFound()`s.

## Essential Commands

```bash
npm run dev / build               # Next (Turbopack; pages render at request time, not prebuilt)
npm test / test:e2e               # Vitest; E2E is Playwright (boots its own dev server, no Supabase)
npm run typecheck / lint          # tsc --noEmit; Biome — `next lint` was removed in Next 16
npm run preview                   # Build the worker, run it on the Cloudflare runtime locally
npm run deploy:staging / deploy:production · npm run cf-typegen
```

Everything else is in `package.json`'s `scripts`. **Before a PR:** `npm test`, `npm run typecheck`, `npm run build` — plus `npm run preview` if you touched anything the Cloudflare runtime sees. **Node baseline:** [.nvmrc](.nvmrc) (≥22).

**Browser QA in Microsoft Edge:** [docs/browser-testing.md](docs/browser-testing.md) covers
DevTools MCP, `browser:edge` / `browser:admin`, private admin sessions, Edge smoke tests and mobile screenshots.

**Visual evidence before completion:** For every feature or change affecting visible UI,
verify the finished result in the dedicated Edge testing profile and capture screenshots
at desktop and mobile widths where relevant. Include focused screenshots directly in the
final response, with each verified full absolute path shown visibly and linked, so Gabriel can
find and open the original files quickly. Prefer a visible folder for review images.
Use synthetic data; never share credentials or customer information. If capture is blocked,
state the blocker and which visual checks remain unverified. Screenshots accompany functional
verification, never replace it. Backend-only and documentation-only changes use relevant
validation evidence instead. Handoff details → [docs/browser-testing.md#screenshot-handoff](docs/browser-testing.md#screenshot-handoff).

⚠️ **Three ops scripts carry contracts you cannot infer from their names:**
- `probe:stripe` / `probe:plaid` / `probe:truelayer` prove a rail against its **SANDBOX** only. `probe:stripe` **REFUSES to run on a live key** and never touches `BILLING_ENABLED`.
- `check:subprocessors` is READ-ONLY and exit-coded: **0** no change, **1** CHANGED (a 15-day DPA objection window may be running), **2** could not check. `-- --write` re-baselines only an **accepted** change.
- `read:signup-batch` is READ-ONLY; its window defaults to the instrumentation deploy since `page_view`/`account_prompt_shown` are **not backfillable**.

> Full invocations and `next-devtools` MCP setup → [.claude/rules/ops-scripts.md](.claude/rules/ops-scripts.md).

## MCP Servers (`.mcp.json`)

The local `.mcp.json` is **git-ignored** (it carries Supabase secrets), so each developer creates their own. It registers `next-devtools`, `shadcn`, `shadcn-studio-mcp`, `supabase`, `supabase-live` and `stripe`.

- ⛔ **`supabase-live` is bound to the LIVE production project and started with `--read-only`.** That flag makes the server itself reject writes, migrations and DDL. `supabase` is the **test** project (`jrfyfzmvrepjnlefimwm`) and the default target for schema work.
- `shadcn` adds registry items via the CLI; `shadcn-studio-mcp` **generates**. ⚠️ Studio's auth is the licence passed as **trailing args**, **not** env vars — its directives are vendored in the [shadcn-studio skill](.claude/skills/shadcn-studio/SKILL.md).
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

⛔ **Scotland is CLOSED. `SCOTTISH_RATES_SIGNED_OFF` is `false`, and the gate is the protection.** Aaron **declined** to confirm the table (12 Aug 2026) — treat the sign-off as declined, not pending.
- Read bands only through `incomeTaxBandsFor(region)`, never `INCOME_TAX_BANDS` directly.
- **`CLASS4_NIC_BANDS` and `PERSONAL_ALLOWANCE` are reserved UK-wide and must stay region-blind.**
- Both customer-facing surfaces refuse an unsupported region through one derived predicate **`isSupportedTaxRegion`** — never a hardcoded `region === "scotland"`.
- The column is **`tax_region`, not `region`**.

> ⚠️ **Never invent an authoritative tax figure.** Only **2025/26** is signed off (Aaron), while a subbie can claim **four years back**, so every other year needs sourcing from gov.uk and confirming before any per-year engine reads it. A new regulated figure goes behind its own gate, **defaulting closed** — the `RATES_SIGNED_OFF` pattern in [config/trade-rates.ts](config/trade-rates.ts).

> Formula, inputs, exported helpers, region-gate mechanism, full sign-off history → [.claude/rules/rates.md](.claude/rules/rates.md).

## Trades & Routing

[config/trades.ts](config/trades.ts) is the single trade list. ⚠️ The `id` is also the key into `TRADE_EXPENSE_RATES` — keep them in sync.

⚠️ **Town pages are reachable ONLY through [components/pseo/AreasWeCover.tsx](components/pseo/AreasWeCover.tsx)** — a `generated_pages` row does **not** create a crawl path (deliberate — avoids reading as link-farming). The homepage's trade links come from `config/trades.ts`, **not** Supabase, so a trade published in Supabase alone gets a crawlable page with nothing linking to it.

⚠️ **[app/robots.ts](app/robots.ts) is FAIL-CLOSED**: any `BASE_URL` other than `https://quibo.co.uk` — unset included — serves `Disallow: /` with no sitemap line. [app/sitemap.ts](app/sitemap.ts) derives every URL from the **same** `is_published` predicate the routes gate on, and a query error **throws** rather than returning a short list.

> Slug parsing, the publish gate and pSEO detail → [.claude/rules/routing.md](.claude/rules/routing.md).

## Design System and Styling

**shadcn/ui `base-nova` (Base UI) + Tailwind v4**, themed to Quibo: a single brand hue amber `#F7B135` mapped to `primary`, **no per-trade accents**. Style with semantic tokens and `cn()`, never raw hex. ⚠️ Tokens live in [app/globals.css](app/globals.css) **mirrored by** [config/theme.ts](config/theme.ts) — change a colour in **both**. **Dark mode is admin-only**; the marketing site is light-only.

> Token scale, surfaces and the logo gradient → [.claude/rules/design-system.md](.claude/rules/design-system.md).

## Analytics & Events

All analytics go through one abstraction: [lib/analytics/track.ts](lib/analytics/track.ts) `track(event, payload, context)` → [app/api/events/route.ts](app/api/events/route.ts) → the server-only `events` table. Events: `calc_done`, `calc_vat_gate`, `calc_region_gate`, `lead_captured`, `consent_choice`. There is **no case-shaped record** — calculator figures live only in the `calc_done` payload.

⚠️ **Meta Pixel coverage is measured on `lead_captured.consentAnalytics`, NOT on `consent_choice`** — the latter counts people who *answered the banner*, a different population from those who signed up. `changed: true` marks a re-decision (count first decisions only); `sessionKnown: false` marks a row whose `session_id` was minted for that POST and never stored on the device — never join or count it as a visitor.

⚠️ **TWO browser session cookies, split because they answer to different law.** `qb_sid` is functional and minted **at capture**; `qb_asid` is the analytics id and exists **only while consent is granted**. `track()` is the one door; `TrackContext` deliberately has **no `sessionId` field**. **Never fall back to `qb_sid` for analytics.** Both cookies are declared on [/cookie-policy](app/cookie-policy/page.tsx) — change either one there in the same commit.

> Per-event payload fields and the full rationale → [.claude/rules/analytics-events.md](.claude/rules/analytics-events.md).

## Lead Capture

Persistence is behind [lib/leads/store.ts](lib/leads/store.ts) `LeadStore` (Supabase when configured, in-memory stub otherwise). **Every lead requires `consent` AND a `taxYear`** — `leads.tax_year` is NOT NULL with **no default**, validated at `/api/leads` (400, not a failed insert). ⚠️ **`leads.consent_method` is server-determined and NEVER read from a request body** (UK GDPR Art. 7(1)), and trusted lead-form consent evidence is stored per lead. Future one-time imports use n8n; the retired cohort import command is unavailable.

⚠️ **Web capture creates the account, mints the upload token AND WhatsApps the link.** `POST /api/leads` calls `provisionCapturedLead` **after** a successful insert, then `sendIntakeLink` ([lib/whatsapp/intake-send.ts](lib/whatsapp/intake-send.ts)) — the **same** sender the Facebook lead-form path uses, so the three consent gates (a template exists, the wording named the channel, they have not withdrawn) cannot drift between the two doors. Link is `/estimate/<token>` with a declared figure, `/upload/<token>` without. **Still no session and STILL NO MAIL at capture** — the sign-in link is minted on demand via `/api/upload/sign-in-link` (auth email is capped at 30/hour project-wide, shared with `/login`). **Returning customers receive their existing case link through the shared WhatsApp sender** (`return-link.ts`), using the dedicated approved return template and its own ten-minute throttle. The acknowledgement reports sent/recent/failed and offers email sign-in in every state.

⚠️ **ONE LEAD PER EMAIL — web capture DEDUPLICATES.** `POST /api/leads` calls `LeadStore.findLeadByEmail` **after validation and before the insert**: an address already on file inserts **nothing**, provisions nothing, WhatsApps the existing journey link to the mobile **already on the lead**, and answers **200** `{ ok: true, returning: true, maskedMobile, returnLinkStatus }` with no `id`/`token`. An unknown address is unchanged: **201**. Three parts bite if changed:
- The match is `ilike` + shared `escapeForIlike` (also used by [lib/live-questions/adopt.ts](lib/live-questions/adopt.ts), which **drops** `*` rather than escaping it, since PostgREST rewrites `*` to `%` before Postgres ever sees the pattern); newest `created_at` wins, and a **query error returns null so capture falls through to the insert** — a duplicate lead is repairable by hand, a refused capture is lost.
- The send is [lib/leads/return-link.ts](lib/leads/return-link.ts), throttled ten minutes on **its own** column `leads.last_return_link_sent_at`.
- ⛔ **The mobile comes from the found lead, NEVER from the request body.**

⚠️ **The returning branch is NOT a conversion** — fires no `lead_captured` and no Meta Pixel `Lead` (either would count one subbie as two, corrupting Meta's bid optimisation and `lead_captured.consentAnalytics`).

⚠️ **`capture.monthly_pay_net_cis` in `question_submissions` drives the customer-facing estimate** — pay as received, net of CIS, for ONE month; `annualGrossFromMonthlyNet` does **× 12 ÷ 0.8**. All capture, tax, expense, transaction and vehicle choices are timestamped in append-only JSON submissions. `vehicles` holds only stable ids and ownership; person identity, contact and consent stay in dedicated fields. UTR and NI numbers are not collected or stored as app properties.

⚠️ **THE SMS NOTIFICATIONS WERE REMOVED IN Sep 2026, BUT THE RETURN LINK SURVIVED.** Three
automatic SMS notifications went (ops alerts, the parse-ready text, the charge receipt). Two
SMS paths remain: `POST /api/upload/authorize-code` (an
auth factor, and `AUTHORIZE_CODE_REQUIRED` is off everywhere so it sends nothing today) and
the admin composer's manual SMS channel (staff's only contact route outside WhatsApp's 24-hour
window). **A successful charge now sends the approved WhatsApp payment guide template**
when the lead has explicit WhatsApp permission and has not sent STOP. It includes the
stored fee and a private online filing guide link, reserved once per payment. We still
send no charge SMS or app receipt email; Stripe may send its own receipt email.

⚠️ **A MONEY FIGURE CANNOT GO IN A URL** — hence `/estimate/[token]`, an **opaque token** resolved server-side, the **same** token as the upload link.

⚠️ **WhatsApp is a channel named in the main consent statement, not a separate opt-in.** `leads.whatsapp_opt_in` is set `true` **server-side** on every successful web capture and the client cannot suppress it. It is **nullable and three-state**: `NULL` = *never asked under this statement*, distinguishable from `false` = *withdrawn*. `POST /api/admin/whatsapp/send` refuses **only an explicit `false`**; the guard is **WhatsApp-only**, never blocks SMS.

✅ **STOP/opt-out IS BUILT** (`POST /api/twilio/incoming`); `whatsapp_consent_events` is the append-only history. The match is the **whole message**, never a substring; START never promotes a `null` row to `true`; the events table is also the **suppression record**, so a STOP from a number with no lead row still refuses a send; a STOP over SMS is **still not honoured** (deliberate — a real gap). Staff can change a value but there is **no route back to `null`**.

⚠️ **Still not built:** consent **withdrawal** and data **erasure**. [lib/privacy/erasure-map.ts](lib/privacy/erasure-map.ts) is the reviewable policy only — **it deletes nothing** (deleting the `leads` row would report success while leaving data behind across tables with no FK). `admin_audit_log` and `payments` **must survive** under Art. 17(3)(b)/(e).

> Flows, endpoints, stores, the consent redesign and the STOP mechanism → [.claude/rules/lead-capture.md](.claude/rules/lead-capture.md).

## Cookie Consent & the Meta Pixel

A first-party `quibo_consent` cookie drives an opt-in `analytics_ads` category gating the Meta Pixel. ⚠️ The same provider **suppresses** the banner and the Pixel on `/admin` and `/login`. `/dashboard` gates on `CUSTOMER_DASHBOARD_ENABLED` and gets the banner like any other customer page.

> Flows, invariants and the route gate → [.claude/rules/consent.md](.claude/rules/consent.md).

## Customer MFA (TOTP) — built, default OFF

A second factor on `/dashboard`, so an intercepted magic link is not on its own enough to open a subbie's claim. Supabase-native TOTP: enrol at `/dashboard/security`, challenge at `/login/verify`. Two env-driven flags ([config/mfa.ts](config/mfa.ts)), both unset ⇒ false: `CUSTOMER_MFA_ENABLED` and `CUSTOMER_MFA_REQUIRED` — the second **derived** as `REQUIRED && ENABLED`.

The token close does not establish a dashboard session and does not use TOTP. Its separate `AUTHORIZE_CODE_REQUIRED` gate proves possession of the mobile at authorise-and-charge only; defaults off until UK SMS delivery is proven.

⚠️ **ENFORCEMENT IS APP-LAYER; AN `aal2` RLS POLICY WOULD BE INERT HERE.** Every table has RLS on with **no policies**, and all reads go through the **service-role** client, which bypasses RLS. One pure function ([lib/auth/mfa-gate.ts](lib/auth/mfa-gate.ts)) at one choke point ([lib/auth/customer-session.ts](lib/auth/customer-session.ts)).

⚠️ **A VERIFIED FACTOR IS ENFORCED REGARDLESS OF EITHER FLAG** — optional to *enrol*, never optional to *present*.

⛔ **DOES NOT CLOSE PLAID ATTESTATION 4 while `CUSTOMER_MFA_REQUIRED` is false** — do not tick that row. Attestation 8 (internal console MFA) is a different row, already closed.

> Recovery and enablement order → [.claude/rules/customer-mfa.md](.claude/rules/customer-mfa.md), [docs/customer-mfa-enablement.md](docs/customer-mfa-enablement.md).

## Document Intake

**Shared case journey (Gabriel, 15 Oct 2026):** the calculator's post-capture
private-link flow and signed-in existing cases use the same Documents, Questions
and Return controllers in `components/case-journey/`. Changes apply to both by
default. Keep ownership checks, feature gates and account selection in thin route
wrappers; introduce a flow-specific exception only with an explicit reason.


Three upload doors hand documents over as **files + metadata only**: the tokenised journey's in-flow `"cis"` form (files-only CIS statements, token NOT spent), its bank-statement form on `/upload/[token]/bank`, and a signed-in customer's verified match via `POST /api/dashboard/bank-statements/submit`. ⚠️ **The CIS form's route depends on `TOKEN_JOURNEY_STEPPED`**, default-closed, staging-only: off, it lives at `/upload/[token]` itself; on, `/upload/[token]` becomes a redirector to whichever step the subbie's artefacts imply, and the CIS form moves to `/upload/[token]/cis`. Never quote either path without saying which world you mean.

⚠️ **Count doors from routes, not mounted forms** — `POST /api/cis-documents/submit` (identity-bearing, claims the token) is fully functional; only its UI (`CisUploadForm`) has no production mounter. Files land in **private** Supabase Storage; tables have RLS on with **no policies** (service-role only).

⚠️ **CIS document arrival uses `statements_received_at` on every upload door.** The internal `identity_claimed` boolean preserves single-use identity uploads independently of that receipt date. Files-only uploads remain repeatable. UTR/NI, legacy `submitted_at`, and manually entered statement periods are removed in a separate contract release after compatible readers deploy.

The payment and filing-guide close share `ReturnCloseBody.tsx` on `/dashboard/return?case=…` (session) and `/upload/[token]/return` (private link). `POST /api/return-declaration` **refuses without an ownership proof** (`{kind:"session",leadId}` | `{kind:"token",token}`). Both routes validate the frozen online guide before charging. Generated-return PDF and preflight requests return 410. The older `PreparedReturnFlow` component remains in the tree but has no route mounter.

⚠️ **THE QUESTIONS STEP HAS TWO DOORS, AND THE SECOND NEEDS NO SIGN-IN.** `/dashboard/questions` (session) and `/upload/[token]/questions` (token). Both render the SAME `ExpenseFormPage` from the SAME `deriveReviewSurface` call, so they cannot drift about what a subbie is asked. `POST /api/dashboard/answers` resolves the lead **server-side** on the token branch. ⛔ **The token page rides `EXPENSE_TAXONOMY_SIGNED_OFF` ALONE, never `CUSTOMER_DASHBOARD_ENABLED`.** Per-token artefacts belong to the **lead** and are promoted onto the profile on first verified adoption.

⚠️ **The questions step is one page of cards** (`ExpenseFormPage`/`buildExpenseForm`), but **the old runner is still mounted below it** — it asks what the cards cannot (turnover, CIS materials, vehicle-detail kinds), derived by walking the cards' own field ids, never a hand-kept list. Four statuses, two totals, deliberately no combined one — only `ready_for_draft` reaches `draftTotalPence`.

**Equipment-sale questions and proceeds were removed from the journey (7 Oct 2026, Gabriel).** Retired sale answers are ignored by recompute; there is no compatibility flow or retained proceeds in the calculated return. Box 10 remains a generic financial-form field.

> Upload doors, pipeline flag states, the remaining live-defect traps (turnover is declared not derived, a car's capital allowance never hits box 20, capital allowances sit outside second-check, card-statement field inversion) → [.claude/rules/document-intake.md](.claude/rules/document-intake.md) · categorise + ask → [.claude/rules/expense-pipeline.md](.claude/rules/expense-pipeline.md) · recompute, capital allowances, second-check → [.claude/rules/recompute.md](.claude/rules/recompute.md).

**Pipeline flag states:**

| Stage | Gate(s) | staging / production |
| --- | --- | --- |
| Statement parsing | `AI_PARSE_ENABLED` | **SET in both** |
| Automatic run, no operator click | `AUTO_PIPELINE_ENABLED` + `PIPELINE_TOKEN` secret | **LIVE in both** — ⚠️ the flag alone is never evidence; without the secret it stays silently manual. Prove it via `POST /api/internal/statement-pipeline/step` with a deliberately invalid body: **400** means flag+secret both on, **401** means wrong or empty |
| Durable Queue transport for bank/card/CIS | `DURABLE_STATEMENT_QUEUE_ENABLED` + `STATEMENT_QUEUE` binding | **Staging ON, production OFF** after additive schema and Queue/DLQ provisioning. Production stays on legacy HTTP until a separate release decision. Queue messages carry opaque IDs only; an uncertain AI ledger request becomes a staff-review hold, never an automatic second send. See [rollout runbook](docs/durable-statement-processing-rollout.md). |
| Categorisation | `EXPENSE_CATEGORIZE_ENABLED` **and** `EXPENSE_TAXONOMY_SIGNED_OFF` | **SET in both** |
| Live questions | `EXPENSE_TAXONOMY_SIGNED_OFF` (false ⇒ 404) | built, wired |
| Recompute | — | built, pure |
| Auto second-check | `SECOND_CHECK_SIGNED_OFF` | open — 30% of turnover, £5,000 single claim |
| Export to Aaron | — | **Not built.** |
| Stepped tokenised journey + the close (refund, card, authorize, charge, paid return) | `TOKEN_JOURNEY_STEPPED` (+ `PAPER_POST_FLOW_ENABLED` + `EXPENSE_TAXONOMY_SIGNED_OFF` for the close) | **staging only** — deliberately absent from production. ⛔ `CUSTOMER_DASHBOARD_ENABLED` is deliberately not one of the gates |

Admin routes **remain as the fallback** wherever the auto pipeline is off. `ANTHROPIC_API_KEY` is proven **non-empty in both** environments, which proves length, not validity — quibo-live has run **zero** real parses.

⛔ **NO STAGE IN THIS TABLE ALERTS ANYONE ANY MORE.** The ops SMS alerts were removed in Sep 2026 (see the corrections list), so every stall is silent apart from a `console.error` the Worker discards within minutes. The admin fallback is now the only way a stalled batch is found.

⚠️ **The materials second-check fires on ANY shortfall (`1.0`) — Aaron's deliberate zero tolerance, not a placeholder.** If it proves noisy against real data, take it back to him; never invent a tolerance he did not give.

**Two invariants hold the pipeline together.** An unreconciled statement **cannot** reach categorisation — the `Reconciled<T>` brand makes it a compile error. Categorisation emits `Proposal` values and **never** a claim: only live-questions produces `Confirmed`.

## Online filing handoff and retained paper-form code

**Customer delivery (21 October 2026):** the paid return shows a 13-step online filing guide with saved figures beside the relevant HMRC steps and genuine 2025/26 teaching screenshots. The separate filing table was removed. Both shared case routes use the same saved-purchase box handover; published revisions and durable receipt links do too. Generated-return PDF and preflight APIs are retired (410). Historical artifacts remain for audit and rollback, with no generated PDF delivery. The guide-specific WhatsApp receipt template must be approved and configured before enabling new receipts. See [.claude/rules/filing.md](.claude/rules/filing.md) for the current delivery contract.

Apply `20261021190000_online_guide_revision_publication.sql` before deploying artifact-free revision publication; the migration keeps legacy workers compatible during rollout.

### Retained SA100 + SA103S implementation

The following describes historical paper-form generation. Its PDF endpoints are retired; the customer deliverable is the online guide.

`components/upload/ReturnCloseBody.tsx` offers the refund, fee and paid online guide with no tax or identity questionnaire. `POST /api/prepared-return?format=boxes` serves the frozen figures after successful payment. Anonymous HTML preparation remains separately validated; generated PDF formats return 410.

⚠️ **TWO ROUTES, ONE FORM BODY**: `/dashboard/return` (session) and `/upload/[token]/return` (private link) both mount `ReturnCloseBody.tsx`. Every case route re-verifies its ownership proof. The token branch of `/api/prepared-return` also requires `TOKEN_JOURNEY_STEPPED`; the signed-in branch does not.

`PAPER_POST_FLOW_ENABLED` ([config/paper-post.ts](config/paper-post.ts)) is default-closed but **`true` on BOTH staging and production** since Aaron's sign-off (24 Jul 2026) — **live, not pending**. Optional SA110 pages stay gated off (`SA110_BOXES_SIGNED_OFF` false), so output stays 11 pages.

⚠️ **It REFUSES rather than mis-files** — each a 400, never a best-effort return: an unsupported tax year, turnover at/above the £90k `SA103S_SHORT_FORM_TURNOVER_LIMIT` (that subbie needs SA103F), or an unsupported region.

> Full detail and the traps that have each produced a convincing wrong return → [.claude/rules/filing.md](.claude/rules/filing.md).

## HMRC MTD ITSA — sandbox de-risking only (NOT an integration)

[hmrc-sandbox-test/](hmrc-sandbox-test/) is a **standalone** project probing the HMRC **sandbox**. It is **not** wired into the app. ⛔ **Never lift `lib/fraud-headers.ts` into production unchanged** — every fabricated value is marked `// SYNTHETIC:`. Because MTD IT is mandated only above £50k/£30k/£20k, **the manual CIS upload stays permanent**.

> Full detail → [.claude/rules/hmrc-sandbox.md](.claude/rules/hmrc-sandbox.md).

## Billing (Stripe) — TWO prices, one per cohort

A **one-off fee** taken via a saved-card mandate. Live keys are wired on production and **`BILLING_ENABLED` is `true`**. The fee lives in config, **never in Supabase**.

⚠️ **PAYMENT NO LONGER REQUIRES A SIGN-IN.** `ReturnCloseBody.tsx` mounts the card and payment flow on both Form routes; `/dashboard/questions` stops before payment. `POST /api/billing/setup-intent` and `POST /api/dashboard/authorize` both take the shared ownership discriminant. When `AUTHORIZE_CODE_REQUIRED` is set, the token branch requires a one-time code sent to the mobile on file before authorising or charging.

⚠️ **THE CHARGE FIRES ON THE FINAL PRICED CONFIRMATION.** On both Form routes, the frozen figures are checked for online-guide readiness before charging; successful payment unlocks the guide. Saving a card takes no payment. Keep the exact stored fee visible on every charge-capable button, including phone-code and second-check confirmations, and keep the mandate, Terms and intake copy aligned with that trigger.

⚠️ **`chargeFilingFee` bills the STORED `payments.amount_pence`**, so the fee-band fix does **not** retro-correct any mandate already saved at the wrong band — a live `payments` re-count is owed on quibo-live for any row priced before the fix.

⛔ **"First-20 stays free" IS NO LONGER TRUE.** `first-20` (`LAUNCH_COHORT`) is **£10** flat (video review, not enforced); `test-2` (`PAID_COHORT`) is **£49** under a £999 claim, **£99** at or over. **THE £10 IS CLOSED** (29 Aug 2026: `LAUNCH_COHORT_ALLOWANCE` → 0, `PAID_COHORT_ASSIGNMENT_ENABLED` → true) — a new lead is now assigned `test-2` and pays the bands. `first-20-free` (`LEGACY_FREE_COHORT`, the 28 Jul Meta leads) is a separate string and is **never chargeable**.

⛔ **FOUR CUSTOMER-FACING SURFACES PUBLISH THE PRICE LIST and all four move together with any pricing change**: [components/upload/NextStepsPanel.tsx](components/upload/NextStepsPanel.tsx) reads config; [app/terms/page.tsx](app/terms/page.tsx) §2, [app/page.tsx](app/page.tsx)'s FAQ, and [components/TrustStrip.tsx](components/TrustStrip.tsx) are **hard-coded literals**, so a config change moves none of them. The close (`/upload/[token]/return`) is a **fifth kind that needs no edit** — it shows this customer's own stored `payments.amount_pence`, never a published band.

⛔ **NEVER quote a live census or `payments` count from this file — RE-COUNT.** Every count here goes stale within days, and because `supabase-live` is `--read-only` the backfills were hand-run and exist in **no migration history** — [docs/stripe-go-live.md](docs/stripe-go-live.md) §8 is the only record.

> Flows, endpoints, stores, the pricing history and the census readings → [.claude/rules/billing.md](.claude/rules/billing.md).

## Bank feed (UK Open Banking / Plaid) — built, default OFF

A **single attended pull** of up to 24 months of transactions at connect time, then nothing — no background refresh, no consent renewal. Built end-to-end but **dark in every environment**: `BANK_FEED_ENABLED` ([config/bank-feed.ts](config/bank-feed.ts)) defaults **false** until the provider confirms the data-recipient model **in writing**. **Plaid** is primary (TrueLayer declined Quibo's application, Jul 2026, kept working as the fallback). Plaid's flow is **sandbox-proven** only — that proves the plumbing, **not** that any real bank returns the 24 months the estimate needs. The manual bank-statement upload remains the shipping intake path.

> Full detail → [.claude/rules/bank-feed.md](.claude/rules/bank-feed.md).

## Admin Dashboard (internal) — feature-flagged, default OFF

An **internal, staff-only** dashboard behind Supabase magic-link auth, **off by default**: `ADMIN_DASHBOARD_ENABLED` ([config/admin.ts](config/admin.ts)) — when off, `/admin` + `/api/admin/*` `notFound()`. `/dashboard` rides `CUSTOMER_DASHBOARD_ENABLED`, and the shared sign-in surface rides the **derived** `AUTH_SURFACE_ENABLED` (the union of the two).

⚠️ Edge-runtime `middleware.ts`, **not** Next 16's Node-only `proxy.ts` (OpenNext/Workers rejects Node.js middleware). Auth handles **identity only** — every PII read still goes through the service-role client. Three routes are **fail-closed on audit** (`file-url`, `login-link`, `cis-documents/link`): no audit row ⇒ no credential.

> Full detail → [.claude/rules/admin-dashboard.md](.claude/rules/admin-dashboard.md).

## Deployment (Cloudflare / OpenNext)

OpenNext bundles the app into a Cloudflare Worker ([open-next.config.ts](open-next.config.ts), [wrangler.jsonc](wrangler.jsonc)). Trade/town pages are server-rendered with ISR from Supabase, so they are **not** prebuilt. ⚠️ `next.config.ts` pins `outputFileTracingRoot` to this project and calls `initOpenNextCloudflareForDev()` so `getCloudflareContext()` works under `next dev`.

> Environments, secrets and the deploy runbook → [docs/deployment.md](docs/deployment.md) and [.claude/rules/deployment.md](.claude/rules/deployment.md).

## Branching & Git Workflow

> ⛔ **Never commit directly to `develop` or `main`** — **mechanically enforced** by a PreToolUse hook ([.claude/hooks/protect-branch.mjs](.claude/hooks/protect-branch.mjs)) that blocks `git commit`/`git push` on those branches. Both change **only** via squash-merged PRs.

**The rule, always:** branch off `develop` → commit on that branch → open a PR into `develop` → release by promoting `develop → main` via a squash-merged PR. Because PRs are squash-merged, **the PR title IS the commit message** and must be a Conventional Commit. Branch names off `develop`: `feature/...`, `fix/...`, `docs/...`, `chore/...` (kebab-case).

**Run it, don't retype it:** [`/commit-push-pr`](.claude/commands/commit-push-pr.md) encodes the whole ship step and refuses to open the PR if the pre-PR checks fail; promote with [`/release`](.claude/commands/release.md). Neither ever commits to or pushes `develop`/`main`.

⚠️ **Never back-merge `main → develop`.** `develop` is the single source of truth; each release is a squashed *snapshot* of its tree onto `main`, and GitHub diffs trees rather than ancestry, so the two stay correctly in sync without one.

> The GitHub merge-policy flags and the local-checkout janitor (`post-merge` hook, `/sync`, `npm run git:prune`) → [.claude/rules/git-workflow.md](.claude/rules/git-workflow.md).

## Naming

- **Spelling: British English for PROSE, American English for CODE.** Copy, comments,
  commits, PR titles and bodies and docs are British: `organise`/`categorise`/`normalise`,
  `-our` (`behaviour`, `colour`), `analyse`, `licence` (noun) / `license` (verb), `cancelled`.
  **Identifiers are American, always**: `normalizeAmount`, `categorizeGroups`,
  `authorization-store.ts`. That half is not ours to vary — `~/.claude/CLAUDE.md` makes code
  spelling the one rule a repo cannot override, because a split symbol table is the exact
  confusion the convention exists to prevent. ⚠️ **A comment that NAMES a symbol follows the
  symbol**, American; the English around it stays British.
  - ⚠️ **Never respell a name we don't own.** External identifiers keep their source spelling:
    the `authorization` HTTP header, `unauthorized` as a wire-level error code, Biome's
    `organizeImports`, `next/image`'s `unoptimized`, OAuth's `authorization-code` grant, npm
    package names, anything quoted from a third party.
  - ⚠️ **`admin_audit_log.action` is a FROZEN wire vocabulary** — `categorise_proposed` and
    `categorise_overridden` keep their British spelling forever (an append-only trigger means
    historical rows can't be rewritten). New actions are American.
  - ⛔ **`npm run check:american-identifiers` enforces this** as its own CI step (CI runs
    typecheck/test/build but no lint step). It reads declarations, import paths, Supabase table
    references and filenames only, so British prose passes.
- ⛔ **No em dashes (`—`) in copy. Enforced, not advisory:** `npm run check:no-em-dash`
  ([scripts/check-no-em-dash.mjs](scripts/check-no-em-dash.mjs)) fails the build as its own CI
  step. Replace each with a colon, comma, semicolon, parentheses, or a full stop — never
  blanket-swap for a hyphen. Scope: strings and JSX prose under `app/ components/ config/
  emails/ lib/`, **outside comments**, **excluding test files**.
  - ⚠️ **The en dash (`–`) is untouched** — right for a date/number range and admin-table empty
    cells.
  - ⚠️ **A label we don't own keeps its dash as a hyphen** — HMRC prints one in SA103S box 38
    and in 5Q/6Q; `config/hmrc-boxes.test.ts` pins the verbatim wording.
  - The consent copy uses `web-2026-10-no-em-dash`; historical consent versions retain their original meaning in Git. The copy guard has no exemptions.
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
