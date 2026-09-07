---
paths:
  - "scripts/**"
  - "package.json"
  - ".github/workflows/**"
---

# Ops scripts, probes and the next-devtools MCP

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026 to get it under the ~40,000-char size at
> which a single loaded memory file warns. CLAUDE.md keeps the current state and the warnings; the
> detail lives here and loads with the code it describes.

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
npm run read:signup-batch            # Read capture→account against the PRE-COMMITTED rule in
                                     # docs/signup-gate-position.md. Window defaults to the
                                     # instrumentation deploy (page_view / account_prompt_shown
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
