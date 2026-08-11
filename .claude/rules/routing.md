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
