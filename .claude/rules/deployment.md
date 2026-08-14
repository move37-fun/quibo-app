---
paths:
  - "middleware.ts"
  - "wrangler.jsonc"
  - "open-next.config.ts"
  - "next.config.ts"
---

# Deployment — Cloudflare Workers via OpenNext

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

The app ships as a Cloudflare Worker built by OpenNext, which constrains what Next
features are usable. The trap below fails **after** a green typecheck, test and build,
which is what makes it expensive.

## Traps

- **Using Next 16's `proxy.ts` for middleware** — `proxy` always runs on the **Node.js** runtime (it can't be set to edge; exporting `runtime` throws), and `@opennextjs/cloudflare` rejects Node.js middleware at build time (`Node.js middleware is not currently supported`), so the deploy fails *after* a green typecheck/test/build. Keep the edge-runtime **`middleware.ts`** (export `middleware`) instead — it's still supported in Next 16 and is the runtime the Supabase SSR cookie-refresh pattern expects.
