# Deployment & environments

The app is a Next.js app served from **Cloudflare Workers** (via OpenNext) with
**Supabase** for lead persistence. Two environments mirror the two Supabase
projects.

| Environment | Branch    | URL                   | Cloudflare Worker | Supabase project |
| ----------- | --------- | --------------------- | ----------------- | ---------------- |
| Production  | `main`    | `quibo.co.uk` (+ www) | `quibo`           | **live**         |
| Staging     | `develop` | `staging.quibo.co.uk` | `quibo-staging`   | **test**         |

Config lives in [wrangler.jsonc](../wrangler.jsonc) (`env.production` / `env.preview`).

## How leads are stored

The capture form POSTs to `POST /api/leads` (a route handler on the Worker).
That handler validates the payload and inserts into the Supabase `leads` table
using the **service-role key** (see [lib/supabase/server.ts](../lib/supabase/server.ts)
and [lib/leads/store.ts](../lib/leads/store.ts)). The service role bypasses RLS;
the `leads` table has RLS **on with no policies**, so it's server-only — no
database key ever reaches the browser. With no env configured the route falls
back to an in-memory stub (handy for local dev/tests).

## Environment variables

| Name                        | Where it lives                                  | Secret? |
| --------------------------- | ----------------------------------------------- | ------- |
| `SUPABASE_URL`              | `vars` per env in `wrangler.jsonc`              | no      |
| `SUPABASE_SERVICE_ROLE_KEY` | Cloudflare secret (`wrangler secret put`)       | **yes** |

For local dev, copy [.dev.vars.example](../.dev.vars.example) → `.dev.vars`
(gitignored) and point it at the **test** project.

## One-time setup

### 1. Database schema (test, then live)

```bash
# Test project (for develop / staging)
npx supabase link --project-ref <TEST_PROJECT_REF>
npm run db:push                       # applies supabase/migrations to test

# Live project (for main / production)
npx supabase link --project-ref <LIVE_PROJECT_REF>
npm run db:push                       # applies the same migrations to live
```

(Optional) regenerate typed DB types from the linked project: `npm run db:types`.

### 2. Fill in the Supabase URLs

In [wrangler.jsonc](../wrangler.jsonc) replace the two `SUPABASE_URL`
placeholders with your real project URLs (test → `env.preview`, live →
`env.production`).

### 3. Set the service-role secrets

```bash
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --env preview      # paste TEST key
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --env production   # paste LIVE key
```

### 4. Custom domains

`quibo.co.uk` must be an active zone in the same Cloudflare account. The
`routes` entries in `wrangler.jsonc` use `custom_domain: true`, so the first
deploy of each environment provisions the hostname and its certificate
automatically (no manual DNS record needed). Ensure DNS for the zone is managed
by Cloudflare.

- Production binds `quibo.co.uk` and `www.quibo.co.uk`.
- Staging binds `staging.quibo.co.uk`.

## Deploying

```bash
npm run deploy:staging      # build + deploy the preview env (staging.quibo.co.uk)
npm run deploy:production   # build + deploy the production env (quibo.co.uk)
```

Run staging first, smoke-test the lead flow end to end (submit a test lead, then
confirm the row landed in the **test** Supabase project), then promote to
production. CI wiring for auto-deploy on push to `develop`/`main` can be added
once the manual flow is confirmed.

## Smoke test after deploy

1. Open the environment URL, run a calculation, submit the capture form.
2. Confirm a 201 from `POST /api/leads` (network tab).
3. Confirm a new row in the correct Supabase project's `leads` table.
