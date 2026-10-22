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
- **Bundling the Queue entry without Next's `server-only` marker resolution** — `worker/index.ts` imports pipeline modules directly, so Wrangler's bundle sees their `import "server-only"` statements and fails even after `next build` passes. Keep the top-level Wrangler `alias` to the empty Worker marker module and verify with `npx opennextjs-cloudflare build` before deploying.


## Deployment summary (from CLAUDE.md)

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026 to get it under the ~40,000-char size at
> which a single loaded memory file warns. CLAUDE.md keeps the current state and the warnings; the
> detail lives here and loads with the code it describes.

- The trade/town pages are dynamically server-rendered with ISR (`revalidate = 300`), reading content from Supabase — they are **not** prebuilt at deploy, so adding trades/towns needs no rebuild. Lead capture POSTs to a server route backed by Supabase. OpenNext bundles it all into a Cloudflare Worker.
- Config: [open-next.config.ts](open-next.config.ts), [wrangler.jsonc](wrangler.jsonc). `next.config.ts` calls `initOpenNextCloudflareForDev()` so `getCloudflareContext()` works under `next dev`, and pins `outputFileTracingRoot` to this project (a stray lockfile in `$HOME` otherwise confuses Next's workspace-root inference).
- `npm run preview` builds and runs the worker locally; `npm run deploy:staging` / `npm run deploy:production` ship it. Lead persistence uses Supabase (live vs test projects); Supabase URL/secrets are configured in `wrangler.jsonc` + Worker secrets — see [docs/deployment.md](docs/deployment.md).

## Private PDF renderer

`worker/gotenberg/` is an independent Worker/Container deployment, with public and version-preview URLs disabled. Root app `GOTENBERG_V1` bindings explicitly select staging or production. The deploy workflow migrates first and deploys renderer changes before the app; unrelated commits leave the renderer untouched. New PDF preparation remains default-closed until the reviewed staging rollout. Retain the immutable managed image and historical binding when rolling back the flag.

`npm run cf-typegen` generates **bindings only** (`--include-runtime false`) because this Next project also typechecks browser DOM code. `npm run typecheck:renderer` generates Worker runtime globals in git-ignored `.superpowers/` and uses a separate renderer tsconfig. Do not generate Worker globals into the app's typecheck scope. Run `npm run verify:renderer` plus the dedicated amd64 fixture-layout CI gate. Full ordering and local setup: [PDF rendering runbook](../../docs/gotenberg-pdf-rendering.md).
