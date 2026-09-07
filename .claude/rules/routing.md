---
paths:
  - "app/[slug]/**"
  - "lib/content/**"
---

# Trade and town routing

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

The two dynamic segments are server-rendered with ISR and read publish state from
Supabase, so publishing goes live within minutes with no rebuild. Static assumptions
break both caching and publish-timing expectations.

## Traps

- **Assuming `[slug]` / `[town]` pages are statically prerendered** — they're dynamic SSR + 5-min ISR that read content and publish state from Supabase, with no `generateStaticParams`, so static assumptions break caching and publish-timing expectations. Treat them as dynamic (publishing goes live within minutes, no rebuild).


## Trades, slugs and pSEO discovery

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026 to get it under the ~40,000-char size at
> which a single loaded memory file warns. CLAUDE.md keeps the current state and the warnings; the
> detail lives here and loads with the code it describes.

- [config/trades.ts](config/trades.ts) is the single trade list. Each `Trade` has an `id`, a full `slug` (`<trade>-tax-calculator`), display copy (`headline`, `subhead`, `plural`), a brand `accent` (`amber` | `pink` | `green`), and `photoAlt`. Helpers: `getTradeBySlug`, `getTradeById`, `allTradeSlugs`.
- Add a trade here and its page is served automatically (dynamic SSR + ISR) once the matching `trades` row is published in Supabase. The `id` is also the lookup key into `TRADE_EXPENSE_RATES` in `tax-rates.ts` — keep them in sync.
- **Discovery.** [app/sitemap.ts](app/sitemap.ts) serves `/sitemap.xml`, deriving every URL from `trades.is_published` × `towns.is_published` — the **same predicate the routes gate on** — so the sitemap structurally cannot list a 404. `generated_pages` is **not** the source: it is the IndexNow ping ledger (`last_pinged`), and wiring the sitemap back to it would create a second source of truth that drifts. Its table comment says so. A query error **throws** rather than returning a short list, because a truncated sitemap is a deindexing signal; a `?? []` there would be the bug that behaviour exists to prevent. [app/robots.ts](app/robots.ts) is **fail-closed** — anything other than `BASE_URL === "https://quibo.co.uk"`, an unset value included, serves `Disallow: /` with no sitemap line, so staging can never be indexed as a duplicate of production competing on our own keywords.
- **Town pages are reachable ONLY through [components/pseo/AreasWeCover.tsx](components/pseo/AreasWeCover.tsx)** — nothing else in the app links to one, and a `generated_pages` row does not create a crawl path. The canonical trade page lists every published town grouped by region; a town page lists only its regional siblings plus a link back up. That asymmetry is deliberate: 55 outbound links repeated across every town page reads as boilerplate link-farming. Note the homepage's trade links come from `config/trades.ts`, **not** Supabase, so a trade published in Supabase alone gets a crawlable page with no link to it.
