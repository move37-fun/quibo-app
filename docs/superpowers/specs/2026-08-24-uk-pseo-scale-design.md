# UK city/region pSEO scale-out — design

**Date:** 2026-08-24
**Status:** design, awaiting review. No code written, no Supabase rows written.
**Task:** Things — "Generate all UK city/region pSEO pages in Supabase" (`BVeATgLgTfSt7inp33E6FT`), project *Growth & acquisition*.
**Branch:** `docs/uk-pseo-scale-design`, cut from `origin/develop` at `9909cf1`.

---

## 1. Problem

The trade × town landing pages cover one region (the North East). The task is to
scale them to national coverage so organic search feeds the top of the funnel
alongside the paid batch-of-ten launch.

The Things note frames this as a pure content task — "adding pages = adding DB
rows, no per-page files and no rebuild/redeploy". That is true of *rendering*
and false of *the goal*. Three things measured against `develop` at `9909cf1`
and against quibo-live change the shape of the work:

1. **Town pages are undiscoverable.** There is no `app/sitemap.ts`, no
   `robots.txt` anywhere in the repo or `public/`, no IndexNow code, and no
   internal link to any town page — the only `href`s in the pSEO template are
   the in-page anchors `#calculator`, `#trades` and `#final-cta`. The homepage
   *does* link the six canonical trade pages (`app/page.tsx:238` maps `TRADES`
   to `/${t.slug}`), so those are crawlable; the 18 town pages are orphans
   reachable only by typing the URL. Adding 300 more orphans would produce 300
   pages Google cannot find, and the project note's assumption that "pSEO pages
   need indexing time" cannot start its clock.
2. **`generated_pages` is inert.** Nothing in the codebase reads it; its own
   migration comment calls the consumer "the (separate) sitemap/IndexNow
   layer", which was never built. The task checklist item "Register paths in
   `generated_pages` for sitemap/IndexNow" therefore writes rows that no
   process consumes.
3. **Scotland is a region we refuse to serve.** `SCOTTISH_RATES_SIGNED_OFF` is
   `false`, so `isSupportedTaxRegion` is closed and a Scottish taxpayer hits
   `RegionGateStep` — which deliberately offers *no route to a human*, because
   no accountant will vouch for the Scottish bands. Glasgow, Edinburgh,
   Aberdeen and Dundee are otherwise obvious priority cities.

## 2. Decisions taken

Confirmed by Gabriel, 2026-08-24, during this brainstorm:

| Decision | Choice |
| --- | --- |
| Discovery layer | **In scope, and built first.** Rows land after the pages can be found. |
| Scotland | **Excluded entirely.** "All UK" means England + Wales + Northern Ireland — what we can actually serve. Revisit only if `SCOTTISH_RATES_SIGNED_OFF` ever opens. |
| Scale | **~10 new regions × 5 towns**, ≈300 town pages. Major cities only; expandable later without rework. |
| Sitemap source of truth | **Derive from the publish gates** (approach A), not from `generated_pages` (B), not at build time (C). |
| Content mechanism | **Versioned migration**, idempotent, proven on quibo-test first. |

Rejected, with reasons, so they are not revisited by accident:

- **B — sitemap reads `generated_pages.is_live`.** It is a second source of
  truth against `trades.is_published` / `towns.is_published`. Drift produces
  the worst available SEO failure: a sitemap full of 404s, submitted
  deliberately. It also means 336 rows kept in sync by hand.
- **C — generate the sitemap at build time.** The whole point of the Supabase +
  ISR model (`revalidate = 300`) is that publishing needs no redeploy. A
  build-time sitemap re-introduces exactly the deploy the model removes.

## 3. What exists today (measured, not assumed)

Read from quibo-live via the read-only MCP server on 2026-08-24:

- `trades`: **6 rows, all published** — `brickie`, `electrician`,
  `groundworker`, `other`, `plumber`, `roofer`. All six ids match
  `config/trades.ts`, so the dual-source trap the task note warns about is
  currently clean.
- All six `hero_headline` values carry a `{town}` token and share one
  template: *"<Trade> in {town}: that 20% isn't your tax bill"*. No
  `hero_subhead` carries the token.
- `regions`: **1 row**, `north-east` / "the North East".
- `towns`: **3 rows, all published** — `newcastle`, `sunderland`,
  `middlesbrough`.
- `generated_pages`: **24 rows, all `is_live`** (6 canonical + 18 town).

The North East region row is the template to copy, and is cheaper to replicate
than the task note implies:

- `local_stat_1` is genuinely regional — ONS Business Register and Employment
  Survey 2024, 44,000 construction employee jobs = 5.3% of regional employee
  jobs, cited to a Nomis URL in `source_note`.
- `local_stat_2` is **not** regional. It is the UK-wide four-year overpayment
  relief limit (para 3, Sch 1AB TMA 1970, per HMRC SACM12155). It is reusable
  verbatim for every region, so each new region needs **one** stat researched,
  not two.

**Two constraints discovered while reading the render path**, both of which
would be got wrong by omission:

- **`regions.display_name` is never rendered — UPDATE: no longer true.** This
  was accurate when written: `LocalBlock` uses `town.displayName` for its
  `<h2>` and otherwise renders only `local_block`, `local_stat_1` and
  `local_stat_2` — `display_name` never reaches it, and that is still the case
  today. But this branch's internal-linking work (§5, `AreasWeCover`) added a
  second path onto the page: `TownLink.regionDisplayName` (sourced from
  `regions.display_name` — see `lib/content/types.ts`) drops into two sentence
  frames, "In {region}" on the canonical page (grouping towns by region) and
  "Other areas in {region}" on a town page (the regional-siblings heading). All
  eleven `display_name` values were checked against both frames and read
  correctly in each — e.g. "In the North East", "Other areas in Wales". The
  comment on `RegionContent.displayName` in `lib/content/types.ts` ("drops
  straight into a sentence") was describing intent, not current behaviour, when
  this note was written; it is accurate now, via `AreasWeCover` rather than
  `LocalBlock`. The consequence for `LocalBlock` itself is unchanged: **each
  region's `local_block` prose must still name its own region**, because
  `LocalBlock` renders nothing else that does.
- **`source_note` is deliberately absent from `RegionContent`**, so citations
  can never reach the page. Keep it that way — do not add it to the type to
  "show sources".

## 4. Scope

### 4.1 Regions

Eleven total: the nine English ITL1 regions, plus Wales, plus Northern Ireland.
`north-east` exists, so **ten new rows**.

| `id` | `display_name` (rendered — via `AreasWeCover`/`TownLink.regionDisplayName`, in "In {region}" and "Other areas in {region}"; still not read by `LocalBlock`, so `local_block` prose must keep naming its own region) |
| --- | --- |
| `north-east` | the North East *(exists)* |
| `north-west` | the North West |
| `yorkshire-humber` | Yorkshire and the Humber |
| `east-midlands` | the East Midlands |
| `west-midlands` | the West Midlands |
| `east-of-england` | the East of England |
| `london` | London |
| `south-east` | the South East |
| `south-west` | the South West |
| `wales` | Wales |
| `northern-ireland` | Northern Ireland |

No Scottish region row is created. Not created-and-unpublished either: an
unpublished row invites a later "just flip the boolean" that would expose pages
the calculator refuses.

### 4.2 Towns

Five per region = **55 towns**, of which 3 exist, so **52 new rows**. Chosen for
construction-sector population rather than headline city size. `towns.id` is the
URL segment and must satisfy `^[a-z0-9-]+$` (`SAFE_ID` in `lib/content/store.ts`).
`is_priority` is set on the first town of each region.

| Region | Towns (`id`) |
| --- | --- |
| `north-east` | `newcastle`\*, `sunderland`\*, `middlesbrough`\*, `gateshead`, `durham` |
| `north-west` | `manchester`, `liverpool`, `preston`, `bolton`, `blackpool` |
| `yorkshire-humber` | `leeds`, `sheffield`, `bradford`, `hull`, `york` |
| `east-midlands` | `nottingham`, `leicester`, `derby`, `northampton`, `lincoln` |
| `west-midlands` | `birmingham`, `coventry`, `wolverhampton`, `stoke-on-trent`, `telford` |
| `east-of-england` | `norwich`, `ipswich`, `peterborough`, `cambridge`, `luton` |
| `london` | `london`, `croydon`, `romford`, `wembley`, `enfield` |
| `south-east` | `reading`, `southampton`, `portsmouth`, `brighton`, `milton-keynes` |
| `south-west` | `bristol`, `plymouth`, `exeter`, `swindon`, `bournemouth` |
| `wales` | `cardiff`, `swansea`, `newport`, `wrexham`, `bridgend` |
| `northern-ireland` | `belfast`, `derry`, `lisburn`, `newry`, `craigavon` |

\* already present.

`towns.id` is the primary key, so ids are globally unique — `newport` appears
once (Wales), and the Isle of Wight Newport is not a candidate. See §12 for the
Derry/Londonderry naming call.

### 4.3 Page arithmetic

6 published trades × 55 published towns = **330 town pages**, plus 6 canonical
= **336 URLs**. Well inside the 50,000-URL sitemap limit, so one sitemap file.

## 5. Discovery layer (the code half)

### 5.1 `app/sitemap.ts`

A dynamic sitemap route with `revalidate = 300`, matching the pages it lists.
URLs come from a new `listSitemapPaths()` in `lib/content/sitemap.ts`, which
queries published trades and published towns — **the same predicate the routes
gate on** (`app/[slug]/page.tsx` and `app/[slug]/[town]/page.tsx` both
`notFound()` unless `isPublished`). A URL that would 404 therefore cannot
appear, by construction rather than by discipline.

Emitted:

- the six canonical trade paths, `/{trade}-tax-calculator`
- the cross product of published trades × published towns,
  `/{trade}-tax-calculator/{town}`
- a static list of marketing pages: `/`, `/about`, `/contact`, `/privacy`,
  `/terms`, `/cookie-policy`, `/signup`

Absolute URLs are built from `BASE_URL` (already set per environment:
`https://quibo.co.uk` production, `https://staging.quibo.co.uk` preview).

`lastModified` is **omitted**. `towns` has no timestamp columns, and stamping
`now()` or a trade's `updated_at` onto a town page would be a fabricated date —
which trains Google to ignore the field. `changeFrequency` and `priority` are
omitted too; Google does not use them.

### 5.2 `app/robots.ts`

Fail-closed on environment:

- **`BASE_URL === "https://quibo.co.uk"`** → `Allow: /`, with
  `Disallow` on `/admin`, `/api`, `/login`, `/dashboard`, `/upload`,
  `/connect`, `/auth`, and `Sitemap: https://quibo.co.uk/sitemap.xml`.
- **Anything else, including `BASE_URL` unset** → `Disallow: /` and **no**
  sitemap line.

This branch is the point of the file, not a detail. Without it,
`staging.quibo.co.uk` would advertise a sitemap of 336 staging URLs and invite
crawling — duplicate content competing with production on our own keywords. The
existing per-page `robots: { index: false }` on `/connect/*` and `/upload/*`
stays; this is belt-and-braces at the host level.

### 5.3 Internal linking

`generated_pages` rows do not make a page reachable; links do. Add
`components/pseo/AreasWeCover.tsx`, fed by a new `listPublishedTowns()`:

- **On the canonical trade page:** every published town, grouped by region,
  linking `/{trade}-tax-calculator/{town}`. This puts all 55 town pages one hop
  from a homepage-linked page.
- **On a town page:** a back-link to the trade canonical plus the **four sibling
  towns in the same region only**.

Region-scoped siblings rather than all 55 is deliberate: 55 outbound links
repeated on all 330 town pages reads as boilerplate link-farming, whereas five
topically-adjacent links read as navigation.

Resulting crawl graph: homepage → 6 canonical → 55 towns (per trade) → regional
siblings.

### 5.4 `generated_pages` — demoted, not deleted

It stops being a URL source and becomes the **IndexNow ping ledger**: `path`,
plus `last_pinged` for a job that is explicitly not built here. Rows are
generated inside the seed migration — a `CROSS JOIN` of published trades ×
published towns for the 330 town paths, **plus one `town_id IS NULL` row per
published trade** for the 6 canonical paths, giving the 336 of §9 — so there is
nothing to hand-maintain. A comment on the table is
updated to say it is a ledger and **not** the sitemap's source of truth, so the
next reader does not re-wire (B) by mistake.

## 6. Content model

### 6.1 Region rows

Per new region: `local_block` prose, `local_stat_1`, `local_stat_2`,
`source_note`.

- `local_block` — two or three sentences that **name the region explicitly**
  (see §3: nothing else on the page does), describing CIS work in that region in
  plain subbie language.
- `local_stat_1` — one **real, sourced** regional figure: construction
  employment or business counts from ONS BRES via Nomis, CITB, or gov.uk. No
  invented numbers. If a region's figure cannot be sourced, that region ships
  with `local_stat_1` NULL — `LocalBlock` already filters empty stats and
  renders the remaining one, so a one-stat region degrades cleanly.
- `local_stat_2` — the North East's four-year-limit sentence, reused verbatim.
- `source_note` — full citation with URL for every figure, in the existing
  `local_stat_N: … (url)` format. Internal only; never rendered.

**Prohibited in any rendered field**, per the task note and the repo's
never-invent-a-figure rule: any refund figure, any "average CIS refund", any
"% who overpay", any per-trade percentage. Those are regulated figures that
live in `config/` behind sign-off gates, and a stat box is not a gate.

### 6.2 Town rows

`id`, `display_name`, `region_id`, `is_priority`, `is_published = true`.

### 6.3 Town-level differentiation — one new nullable column

This is the one addition beyond the confirmed scope, and the reason is
structural rather than editorial. `LocalBlock` sources its copy from the
**region**, so all five towns in a region render an identical local section
under a different `<h1>`; and all six trades share one headline template, so a
town's six pages differ only by the trade noun. At 3 towns nobody notices. At
336 pages that is the textbook doorway-page pattern, and the risk lands on the
whole domain, not just the thin pages.

Proposal: add nullable `towns.local_intro text` — one or two town-specific
sentences (a named development, a large local employer, a landmark) rendered by
`LocalBlock` above the region block. Cost: one column, one field in the `towns`
select in `lib/content/store.ts`, one optional paragraph in `LocalBlock`, plus
55 sentences of copy. Because it is nullable and `LocalBlock` already skips
empty content, **pages render correctly with it NULL** — so the rows can ship
first and the copy can be backfilled per town without a migration.

Rejected alternative: town-level *stats*. Sourcing a real construction figure
for Bridgend or Craigavon is disproportionate, and the failure mode is
inventing one.

## 7. Data flow

```
app/sitemap.ts        → listSitemapPaths()   → Supabase (service role) → XML
app/robots.ts         → readEnv("BASE_URL")  → allow/deny + sitemap ref
canonical trade page  → getTradeContent() + listPublishedTowns() → AreasWeCover
town page             → getTradeContent() + getTownContent() + regional siblings
seed migration        → regions, towns, generated_pages (CROSS JOIN)
```

No new client-side code, and no PII anywhere in this surface — these tables hold
editorial and geography data only.

## 8. Error-handling invariants

1. **Never emit an empty sitemap on a query error.** An empty sitemap is a
   deindexing signal. `listSitemapPaths()` reuses the `throwOnQueryError`
   pattern already in `lib/content/store.ts`, so an infra failure 500s the route
   and Google keeps the last good copy. A silent `?? []` here is the bug this
   invariant exists to prevent.
2. **Robots fails closed.** Unreadable or non-production `BASE_URL` ⇒
   `Disallow: /`. Never allow-by-default.
3. **Supabase unconfigured (local dev, no `.dev.vars`)** ⇒ the sitemap emits the
   marketing pages plus the canonical trade paths from the `config/trades.ts`
   fallback, and no town paths. Town pages already have no config fallback.
4. **`AreasWeCover` throws rather than degrading** on a query error, matching
   the store's stated rule that an infra failure must not masquerade as missing
   content. A silently empty list would break exactly the internal linking this
   work exists to add.

## 9. Testing

New unit tests (Vitest, mocked Supabase client, following
`lib/content/store.test.ts`):

- `lib/content/sitemap.test.ts` — published-only filtering; an unpublished
  trade removes its town paths too; an unpublished town is absent from every
  trade; a query error throws and never returns `[]`; unconfigured Supabase
  yields marketing + canonical only.
- `app/robots.test.ts` — production allows and advertises the sitemap; staging
  and unset `BASE_URL` both `Disallow: /` with no sitemap line. This is the
  fail-closed test and must not be deleted as redundant.

Migration verification (run against quibo-test, then quibo-live post-deploy):

- counts: 11 regions, 55 towns, 336 `generated_pages` rows;
- no region id or `local_block` mentioning Scotland;
- every `towns.region_id` resolves; every `generated_pages.path` resolves to a
  published trade/town pair;
- every non-NULL `local_stat_1` has a matching citation with a URL in
  `source_note`.

Content QA at volume — `scripts/verify-pseo-pages.mjs`: takes an absolute
`--base-url`, HEAD-checks every path in `generated_pages`, and reports
non-200s. It **prints the host it probed** in its output, applying the lesson
from the `probe-anthropic-key` trap in CLAUDE.md, where a relative-URL probe
proved the wrong environment and nothing in the output contradicted it.

Repo gauntlet before the PR: `npm test`, `npm run typecheck`, `npm run build`,
and `npm run preview` — the last because `sitemap.ts` and `robots.ts` are new
server routes on the Cloudflare runtime.

## 10. Rollout

**PR 1 — discovery (code).** `app/sitemap.ts`, `app/robots.ts`,
`lib/content/sitemap.ts`, `listPublishedTowns()`, `AreasWeCover`, the
`towns.local_intro` column plus its `LocalBlock` render, the `generated_pages`
comment change, and the tests. Ships against today's 24 pages, so the sitemap
and links are proven on real content before any volume arrives.

**PR 2 — content (migration).** `supabase/migrations/<ts>_seed_uk_regions_towns.sql`:
10 regions, 52 towns, `generated_pages` by `CROSS JOIN`. Idempotent via
`ON CONFLICT` and a scoped delete for the regenerated `generated_pages` rows,
matching the two existing seed migrations.

**PR 3 — backfill (optional, later).** `towns.local_intro` copy per town.

Sequencing note, and it is the sharp one: per the checked-in memory
`prod-env-no-approval-gate`, **merging `develop` → `main` auto-applies
migrations to quibo-live and deploys unattended**. There is no human gate. So
PR 2 must be verified on quibo-test and rendered on `staging.quibo.co.uk` — via
the verify script against the staging host — before the release PR is opened.

Publishing is all-at-once rather than staged by region: the indexing clock is
the scarce resource, and the Growth project note puts the seeds inside launch
week deliberately.

## 11. Out of scope

- **The IndexNow ping job.** The ledger is prepared; the job is not built.
- **Scotland**, in any form, including unpublished rows.
- **Images on the template** — separate Things task `CbbNcPDA994BGuQ78CDGRS`,
  and still awaiting Rich's call on whether images are worth adding at all.
- **New trades.** Six, unchanged. Note for whoever adds the seventh: the
  homepage trade links come from `config/trades.ts`, not Supabase, so a trade
  published in Supabase alone gets a crawlable page with no link to it.
- **Town-level stats** (§6.3).
- **Any change to the calculator, the engine, or any tax figure.** This work
  touches editorial and geography tables only.

## 12. Judgment calls to confirm

1. **Derry / Londonderry.** The spec uses `id = "derry"`, `display_name =
   "Derry"` — the form most used by residents, and the shorter URL. The
   alternative is `londonderry`. This is a naming call with a political edge,
   so it is flagged rather than settled silently.
2. **The `other` catch-all gets town variants.** It already has them (the
   existing 24 rows include `other-tax-calculator/newcastle`), so the seed keeps
   the pattern — "CIS subbies in {town}" reads acceptably. Say so if you would
   rather the catch-all stayed canonical-only; it would drop 55 pages.
3. **`/signup` in the sitemap.** Included as a conversion page. It carries no
   `noindex` today. Exclude it if it should not rank.
