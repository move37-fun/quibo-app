# Deployment & environments

The app is a Next.js app served from **Cloudflare Workers** (via OpenNext) with
**Supabase** for lead persistence. Two environments mirror the two Supabase
projects.

| Environment | Branch    | URL                   | Cloudflare Worker | Supabase project |
| ----------- | --------- | --------------------- | ----------------- | ---------------- |
| Production  | `main`    | `quibo.co.uk` (+ www) | `quibo`           | **live**         |
| Staging     | `develop` | `staging.quibo.co.uk` | `quibo-staging`   | **test**         |

Config lives in [wrangler.jsonc](../wrangler.jsonc) (`env.production` / `env.preview`).

## Waitlist release and later launch

The waitlist migration (`20260925120000_waitlist_leads.sql`) must reach the **test**
Supabase project before staging, then the **live** project before production. The
audit vocabulary migration (`20260925123000_waitlist_audit_vocabulary.sql`) follows
the same order. Use the linked CLI with the correct project ref and verify migration
history before each Worker deploy. The live Supabase MCP is read-only.

For the waitlist campaign, deploy `WAITLIST_HOME_ENABLED=true` to staging; leave
`WAITLIST_ONLY_MODE` unset there so `/calculator` and all development routes work.
Production uses both flags as `true`, closing customer journeys, legacy capture
routes, and non-legal marketing pages. Staff `/login` and `/admin` stay reachable.
Leave `WAITLIST_SIGNUP_CLOSED`, `WAITLIST_LAUNCH_PRICE_PENCE` and
`WAITLIST_LAUNCH_TEMPLATE_SID` unset for this release. Signup stores the member and
private token, but sends no WhatsApp message and returns no link. The staff send
button remains disabled while public token routes are closed.

After each deployment, probe `/`, `/privacy`, `/cookie-policy`, `/admin`, and a
deliberately invalid token URL. On production, `/calculator`, `/estimate/<invalid>`,
`/upload/<invalid>`, and `/dashboard` must redirect to `/`; `POST /api/leads` must
be closed. On staging, `/calculator` must still render and legacy routes must reach
their normal handlers. Confirm the waitlist signup creates a lead with the 50%
offer and `pending` invitation status, and that Twilio has no outbound message for
the test lead. Check robots on staging remains `Disallow: /`.

When the product and price are ready, configure a positive
`WAITLIST_LAUNCH_PRICE_PENCE` and an approved Utility template SID in
`WAITLIST_LAUNCH_TEMPLATE_SID`. The template must contain positional variables
`{{1}}` (first name) and `{{2}}` (private link), and no other variables. Set
`WAITLIST_SIGNUP_CLOSED=true`, `WAITLIST_ONLY_MODE=false` and
`WAITLIST_HOME_ENABLED=false` in production, then deploy and verify a staff test
token opens the estimate and journey. Only then use `/admin/waitlist` to send a
single batch of at most 20. Check its Twilio receipts, the invitation status and
the audit log before continuing. Held or stale sending cases require staff to
check Twilio and either record a confirmed SID or explicitly return the lead to
pending; there is no automatic retry.

If a waitlist release must be rolled back, restore the prior Worker deployment or
set `WAITLIST_ONLY_MODE=true` and `WAITLIST_HOME_ENABLED=true` to close public
journeys. Keep the additive waitlist columns and membership records; dropping them
would erase the offer and invite state. Stop staff batch sends until the issue is
resolved.

## How leads are stored

The capture form POSTs to `POST /api/leads` (a route handler on the Worker).
That handler validates the payload and inserts into the Supabase `leads` table
using the **service-role key** (see [lib/supabase/server.ts](../lib/supabase/server.ts)
and [lib/leads/store.ts](../lib/leads/store.ts)). The service role bypasses RLS;
the `leads` table has RLS **on with no policies**, so it's server-only — no
database key ever reaches the browser. With no env configured the route falls
back to an in-memory stub (handy for local dev/tests).

## Environment variables

| Name                          | Where it lives                                  | Secret? |
| ----------------------------- | ----------------------------------------------- | ------- |
| `SUPABASE_URL`                | `vars` per env in `wrangler.jsonc`              | no      |
| `SUPABASE_SERVICE_ROLE_KEY`   | Cloudflare secret (`wrangler secret put`)       | **yes** |
| `BASE_URL`                    | `vars` per env in `wrangler.jsonc`              | no      |
| `SUPABASE_PII_ENCRYPTION_KEY` | Cloudflare secret (`wrangler secret put`)       | **yes** |
| `CIS_OPS_TOKEN`               | Cloudflare secret (`wrangler secret put`)       | **yes** |
| `PAPER_POST_FLOW_ENABLED`     | `vars` per env in `wrangler.jsonc`              | no      |
| `FILE_HELP_PREVIEW_ENABLED`   | `vars` per env in `wrangler.jsonc`              | no      |
| `META_PIXEL_ID`               | `vars` per env in `wrangler.jsonc`              | no      |
| `META_CAPI_ACCESS_TOKEN`      | Cloudflare secret (`wrangler secret put`)       | **yes** |

`BASE_URL` is the absolute site origin (no trailing slash) used to build CIS upload
links. `SUPABASE_PII_ENCRYPTION_KEY` is the pgcrypto symmetric key that encrypts UTR /
NI at rest — **rotating it makes existing ciphertext undecryptable** (keep the old key
or re-encrypt). `CIS_OPS_TOKEN` gates the ops-only "mint an upload link" endpoint
(`POST /api/cis-documents/link`, `Authorization: Bearer <token>`).

New waitlist signups record one server-side `waitlist_joined` event. If the browser has
accepted analytics and advertising cookies and has a valid `_fbp` cookie, the server
can also send a bare Meta Conversions API `Lead` event. Configure `META_PIXEL_ID` and
the `META_CAPI_ACCESS_TOKEN` Worker secret for the relevant environment; without
both, signup and first-party measurement still work, but Meta receives no server
conversion. No name, phone number, email, income, estimate or private link is sent
in this event.

### Filing-flow gates

Both are **non-secret, default-closed** (unset ⇒ the surface 404s) and set per
environment in `wrangler.jsonc`:

- **`PAPER_POST_FLOW_ENABLED`** — the customer-facing "prepare my return" step and
  `POST /api/prepared-return`. Real tax-identity PII flows through it. On for **staging
  and production** as of Aaron's sign-off, 24 Jul 2026.
- **`FILE_HELP_PREVIEW_ENABLED`** — `GET /api/file-help/preview`, a no-PII sample of the
  filled SA100 + SA103S built from fabricated figures. **Staging only.** It is the surface
  Aaron reviews to sign off the coordinate layout
  (`SA103S_PDF_LAYOUT_SIGNED_OFF` in `config/hmrc-pdf-layout.ts`, now **`true`**). The
  preview always draws the overlay and stamps it "DRAFT" while that flag is `false`; now
  that it is `true`, the preview and the customer PDF show the same thing.

`SA103S_PDF_LAYOUT_SIGNED_OFF` is a **code constant, not an env var** — it gates every
coordinate overlay on both forms (the SA103S figures and header, plus the SA100 date of
birth, office address, box 2 / box 21 ticks and repayment boxes). Flipping it back to
`false` is the safe response to any doubt about placement: the subbie then receives the
official forms with only HMRC's own named AcroForm fields filled.

The table above is not the full set — variables belonging to one feature are documented in
that feature's own section: Stripe under [Billing (Stripe)](#billing-stripe), Twilio under
[WhatsApp / SMS inbox (Twilio)](#whatsapp--sms-inbox-twilio).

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

# CIS document upload (PII encryption + ops link minting):
npx wrangler secret put SUPABASE_PII_ENCRYPTION_KEY --env preview    # long random string (test)
npx wrangler secret put SUPABASE_PII_ENCRYPTION_KEY --env production # long random string (live)
npx wrangler secret put CIS_OPS_TOKEN --env preview                  # ops shared secret (test)
npx wrangler secret put CIS_OPS_TOKEN --env production               # ops shared secret (live)
```

### 4. Custom domains

`quibo.co.uk` must be an active zone in the same Cloudflare account. The
`routes` entries in `wrangler.jsonc` use `custom_domain: true`, so the first
deploy of each environment provisions the hostname and its certificate
automatically (no manual DNS record needed). Ensure DNS for the zone is managed
by Cloudflare.

- Production binds `quibo.co.uk` and `www.quibo.co.uk`.
- Staging binds `staging.quibo.co.uk`.

## Deploying (automated)

Deploys run from GitHub Actions ([.github/workflows/deploy.yml](../.github/workflows/deploy.yml))
on every push to an integration branch — i.e. **the moment a PR is merged**:

| Merge into | Triggers                                                                 |
| ---------- | ------------------------------------------------------------------------ |
| `develop`  | verify → migrate **test** project → deploy `quibo-staging` (automatic)   |
| `main`     | verify → **manual approval** → migrate **live** project → deploy `quibo` |

Each run re-runs the full quality gate (`typecheck` + `test` + `build`), then applies
any new Supabase migrations (`supabase db push`, forward-only, no-op when up to date),
then deploys the worker. Migrations run **before** the worker deploy so new code never
runs against missing schema; keep migrations additive/backward-compatible so the
currently-live worker keeps working during the gap.

Production is gated behind the GitHub **`production` Environment**'s required reviewers —
the deploy job pauses for approval in the Actions UI after `main` is pushed. Staging
(`develop`) runs unattended. `ci.yml` gates the PR itself (PR-only); `deploy.yml` re-gates
and deploys on merge, so each merge produces exactly one CI run and one deploy run.

### Required GitHub configuration

**Environments** (Settings → Environments): create `staging` (restrict to `develop`,
no reviewers) and `production` (restrict to `main`, **add required reviewer(s)** — this
is the approval gate).

**Environment secrets** (set on each environment):

| Secret                 | `staging`                  | `production`               |
| ---------------------- | -------------------------- | -------------------------- |
| `SUPABASE_DB_PASSWORD` | **test** project DB password | **live** project DB password |
| `SUPABASE_ACCESS_TOKEN`| Supabase PAT               | Supabase PAT               |
| `CLOUDFLARE_API_TOKEN` | CF token (shared OK)       | CF token (shared OK)       |

**Repo-level variables:** `SUPABASE_TEST_PROJECT_REF`, `SUPABASE_LIVE_PROJECT_REF`
(the two project refs — not secret).

**Repo-level secret:** `CLOUDFLARE_ACCOUNT_ID` (same account for both envs).

The Cloudflare API token needs: Account → Workers Scripts (Edit) + Workers KV Storage
(Edit); Zone `quibo.co.uk` → Workers Routes (Edit) + DNS (Edit, required because routes
use `custom_domain: true`). `SUPABASE_SERVICE_ROLE_KEY` is **not** needed in CI — it
already lives as a Cloudflare per-env secret and persists across deploys.

### Manual deploy (break-glass)

```bash
npm run deploy:staging      # build + deploy the preview env (staging.quibo.co.uk)
npm run deploy:production   # build + deploy the production env (quibo.co.uk)
```

Run staging first, smoke-test the lead flow end to end (submit a test lead, then
confirm the row landed in the **test** Supabase project), then promote to production.

## Statement pipeline sweep (Cloudflare cron)

Each environment declares its own Cloudflare **cron trigger** in
[wrangler.jsonc](../wrangler.jsonc) — `"triggers": { "crons": ["* * * * *"] }` under
`env.production` and `env.preview` — which fires once a minute and POSTs to
`/api/internal/statement-pipeline/sweep`, resuming any statement batch whose pipeline
stalled on a dropped hop. This replaced a GitHub Actions schedule
(`pipeline-sweep.yml`, deleted) whose target lived in a single repository variable, so
it could point at staging or production but never both — production had **no
backstop at all** until this change. Declaring the cron per environment closes that
gap: each environment restarts its own stalled batches independently.

**The handler is `worker/index.ts`'s `scheduled()` export.** OpenNext generates a
`fetch`-only Worker entry, and a cron trigger declared on a Worker with no
`scheduled()` handler fires into nothing and reports success — so `worker/index.ts`
takes ownership of the generated entry (spreading the default export, adding
`scheduled`) rather than deploying OpenNext's own. `scheduled()` calls
`worker/sweep-tick.ts`'s `sweepStalledBatches`, which POSTs to the sweep route with the
`PIPELINE_TOKEN` bearer credential — it does **not** call pipeline code directly,
because `scheduled()` runs outside the async-local context `getCloudflareContext()`
needs, so any flag or secret read from inside it would silently read as unset.

**Reading a run:** the status code is the result, logged as `[pipeline-cron] swept`
(200/404) or `[pipeline-cron] sweep failed` (401/other). `200` swept (the body's four
counts say what happened); `404` means `AUTO_PIPELINE_ENABLED` is unset in the target
environment, a reported no-op; `401` means `PIPELINE_TOKEN` does not match. A `200`
reporting `resumed: 0` with everything `idle` can also mean the flag is set but
`PIPELINE_TOKEN` is missing — the body says so, the status cannot.

⚠️ **`PIPELINE_TOKEN` is set on BOTH environments.** If you ever re-set it, do it
**from a real terminal**: with no TTY `wrangler secret put` reads stdin, uploads an
**empty string** and still prints success. Distinguishing symptom on the routes:
**503 means empty, 403/401 means wrong**.

### Verifying the cron is actually registered

⛔ **A `wrangler` dry run CANNOT prove this, and measurably so.** Even
`npx wrangler deploy --env preview --dry-run` completes without error against a
`wrangler.jsonc` whose cron expression has been replaced with the literal
`definitely-not-a-cron` — the dry run neither names nor validates cron expressions, so
a clean dry run (or a clean typecheck/test/build) is not evidence the trigger will ever
fire.

**The only real proof is watching a tick land**, after an actual deploy:

```bash
npx wrangler tail --env preview
```

Expected: within ~60 seconds, a log line reading `[pipeline-cron] swept` (with
`status: 200`, or `404` if `AUTO_PIPELINE_ENABLED` is unset in that environment).
Seeing that line is the evidence; a green deploy on its own is not.

The old repository variable and secret (`PIPELINE_SWEEP_BASE_URL`,
`PIPELINE_SWEEP_TOKEN`) are unused now that the workflow is gone, and are removed
separately from this change.

## Smoke test after deploy

1. Open the environment URL, run a calculation, submit the capture form.
2. Confirm a 201 from `POST /api/leads` (network tab).
3. Confirm a new row in the correct Supabase project's `leads` table.

## Auth email templates (branded)

The auth emails (signup confirmation, magic link, invite, email change,
reauthentication) are branded HTML authored with react-email in [emails/](../emails/). They live in **Supabase config**, not the app
runtime — updating them touches no Worker code. The rendered HTML is committed under
[supabase/email-templates/](../supabase/email-templates/) and pushed via the Management
API. Requires `SUPABASE_ACCESS_TOKEN` (a Supabase PAT) in `.dev.vars` or the environment.

To update an email:

```bash
# 1. Edit the templates in emails/ (preview live with: npx react-email dev)
# 2. Re-render to committed HTML
npm run render:emails
# 3. Push to TEST, sign up (or send yourself a magic link), check it renders in real clients
npm run push:email-templates -- --test
# 4. When happy, push to LIVE
npm run push:email-templates -- --live
```

> The logo is a hosted PNG at `https://quibo.co.uk/brandmark-email.png`
> ([public/brandmark-email.png](../public/brandmark-email.png), regenerate with
> `npm run export:brandmark`). It **must be deployed to production before** the
> templates reference it, or the logo will break in sent emails.

## Billing (Stripe)

Billing is **built and armed** — `BILLING_ENABLED` in [config/billing.ts](../config/billing.ts)
is `true` as of 13 Aug 2026. No card has been charged in any environment yet, but that is now
down to the cohort gate and an unreachable customer dashboard rather than to this flag; the
production keys are **live** keys. The manual
account, entity and payout work is a separate, owner-tagged runbook:
**[docs/stripe-go-live.md](stripe-go-live.md)**. Do not go looking for the entity steps here.

Three environment variables, per environment:

| Variable | Kind | Production (`quibo.co.uk`) | Staging (`staging.quibo.co.uk`) |
| --- | --- | --- | --- |
| `STRIPE_SECRET_KEY` | **secret** | `sk_live_…` | `sk_test_…` |
| `STRIPE_WEBHOOK_SECRET` | **secret** | `whsec_…` from the live endpoint | `whsec_…` from the test endpoint |
| `STRIPE_PUBLISHABLE_KEY` | non-secret `var` in `wrangler.jsonc` | `pk_live_…` | `pk_test_…` |

Secrets are set per environment, **in a real terminal** — with no TTY, `wrangler secret put`
uploads an empty string and still reports success:

```sh
npx wrangler secret put STRIPE_SECRET_KEY     --env production   # or --env preview
npx wrangler secret put STRIPE_WEBHOOK_SECRET --env production   # or --env preview
```

`STRIPE_PUBLISHABLE_KEY` is not a secret because it is safe in the browser; it is still set
per environment rather than as a `NEXT_PUBLIC_` build-time var, because this app reads env at
runtime on the Worker. It reaches the client through the setup-intent route's response.

Absent keys are not an error state: `getStripe()` returns `null` when `STRIPE_SECRET_KEY` is
unset, and the webhook route answers 503, mirroring `SUPABASE_SERVICE_ROLE_KEY`.

### Pointing the webhook

| Environment | Endpoint URL | Stripe mode |
| --- | --- | --- |
| Production | `https://quibo.co.uk/api/stripe/webhook` | **live** |
| Staging | `https://staging.quibo.co.uk/api/stripe/webhook` | **test** |

Subscribe each endpoint to **`payment_intent.succeeded`** and
**`payment_intent.payment_failed`** only — that is exactly what
[app/api/stripe/webhook/route.ts](../app/api/stripe/webhook/route.ts) handles; every other
event type is acknowledged with a 200 and dropped. A `setup_intent` webhook is deliberately
not needed: [lib/billing/charge.ts](../lib/billing/charge.ts) retrieves the payment method
from the SetupIntent directly.

Signature verification uses `constructEventAsync` with a SubtleCrypto provider — required on
the Workers runtime, where the synchronous `constructEvent` throws — and reads the raw body
verbatim, so anything that re-parses the request body breaks it.

The Stripe account is **shared** with two other businesses — verified 11 Aug 2026: five live
endpoints already registered on it, four enabled — so name our endpoint `quibo-production`
(or `quibo-staging`) rather than accepting a default, and never edit theirs. The account-wide
statement descriptor is theirs too; Quibo's name reaches the customer's statement through a
per-payment suffix instead. See [docs/stripe-go-live.md](stripe-go-live.md) §2 and §6.

## WhatsApp / SMS inbox (Twilio)

The admin WhatsApp inbox (`/admin/whatsapp`) reads the `whatsapp_messages` table.
Rows arrive three ways:

1. **Inbound webhook (real time)** — `POST /api/twilio/incoming` records each
   incoming customer WhatsApp/SMS as Twilio delivers it. The route is public but
   verifies the `X-Twilio-Signature` (so only genuine Twilio calls are accepted);
   it needs `TWILIO_AUTH_TOKEN` set (Worker secret) and `BASE_URL` correct for the
   environment (it rebuilds the signed URL from `BASE_URL`). **One-time step**
   (console **or** CLI — see "Pointing the webhook" below): set the sender's
   **"A message comes in"** webhook (`HTTP POST`) to:
   - Production → `https://quibo.co.uk/api/twilio/incoming`
   - Staging → `https://staging.quibo.co.uk/api/twilio/incoming`
   Until this is set, incoming messages stay in Twilio and never reach the app.
2. **Outbound sends** — replies sent from the dashboard (`POST /api/admin/whatsapp/send`)
   write their own row, with whatever status the Twilio API returned synchronously
   (`queued`). Each send additionally sets a per-message **`StatusCallback`** pointing at
   `POST /api/twilio/status`, so Twilio reports that message's delivery progress back and
   the row moves on to `sent` → `delivered`, or `undelivered`/`failed`. **No Twilio console
   configuration is needed** for this — the callback URL travels with each message (built
   from `BASE_URL`, so that var must be right for the environment). It's the only way a UK
   SMS geo-permission block is visible in the inbox rather than silently swallowed. The
   route verifies the signature exactly like the inbound one, and only ever **updates
   `status`** on an existing row — it never inserts, and never touches `direction`,
   `sent_at` or `lead_id`.

   > Keep delivery receipts off `/api/twilio/incoming`. That route maps every payload to
   > `direction: "inbound"` and upserts on `twilio_sid`, so a receipt arriving there would
   > rewrite the outbound message's own row as inbound and — because the 24h window is
   > measured from the newest *inbound* message — falsely reopen the WhatsApp window.
   > Separate URLs prevent it; `lib/whatsapp/incoming.ts` also drops delivery statuses as
   > defence in depth.
3. **History backfill (one-off / catch-up)** — `npm run backfill:whatsapp` pulls the
   full Twilio message log into `whatsapp_messages` (idempotent upsert on
   `twilio_sid`). Point env at the target project and provide the Twilio creds, e.g.:
   ```bash
   SUPABASE_URL=<project url> SUPABASE_SERVICE_ROLE_KEY=<service-role key> \
   TWILIO_ACCOUNT_SID=<AC…> TWILIO_AUTH_TOKEN=<token> \
   npm run backfill:whatsapp            # add DRY_RUN=1 to preview without writing
   ```
   Use this to seed a project before the webhook is live, or to reconcile after any
   gap (a later backfill also corrects `sent_at` to Twilio's real timestamp).

One shared Twilio account holds **two numbers, one per environment**:

| Environment | Number | Inbound webhook target |
| ----------- | ------ | ---------------------- |
| Production (`quibo-live`) | `+447728327316` | `https://quibo.co.uk/api/twilio/incoming` |
| Staging (`quibo-test`)    | `+447414145403` | `https://staging.quibo.co.uk/api/twilio/incoming` |

Because it's one account, `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` (Worker secrets,
`wrangler secret put … --env preview|production`) are the **same** for both — only the
`TWILIO_WHATSAPP_FROM` / `TWILIO_SMS_FROM` vars differ per env in `wrangler.jsonc`.

**Adding/rotating a per-env number** (what was done for the staging number):
1. **SMS webhook** — set the number's `sms_url` to that env's `/api/twilio/incoming`
   (already done for both numbers; see the CLI/console steps below).
2. **WhatsApp Sender** — register the number as a WhatsApp Sender (Console → Messaging
   → Senders → WhatsApp senders: needs a WABA, display-name approval, and verifying the
   number, which must not already be on the consumer WhatsApp app). WhatsApp inbound is
   routed by the **Sender's** `callback_url`, *not* the number's `sms_url` — point it at
   that env's `/api/twilio/incoming`. **A number can't send WhatsApp until its Sender is
   ONLINE**, so only flip that env's `TWILIO_WHATSAPP_FROM` in `wrangler.jsonc` afterwards.
3. **UK SMS geo-permission** on the account for SMS to actually deliver (see PHASE2.md).

**`LEAD_FORM_TEMPLATE_SID` — the template EXISTS now, but is NOT SET in either env.** The
Facebook lead-form automation (`lib/lead-form/intake.ts`) sends its first message outside
the 24-hour customer-service window, so it must be an **approved template**, identified by
its Twilio **Content SID** (`HX…`). It is a non-secret var (a commented placeholder sits
next to `TWILIO_SMS_FROM` in both blocks), not a `wrangler secret`.

The template is **`lead_form_intake`, `HXa1991cfb1c1124ed78b5a8b8a5bd3e6a`** (`en_GB`,
`twilio/text`), created on the Quibo Twilio account on 31 Aug 2026 and **APPROVED by Meta
as UTILITY** — `status: "approved"`, `rejection_reason: ""`, read from
`GET /v1/Content/HXa1991…/ApprovalRequests` on **1 Sep 2026**.

> This paragraph used to say "submitted for approval", while `wrangler.jsonc` said
> "approved", and the two sat in the repo contradicting each other for a day. Neither was
> checkable without asking Twilio, and the pessimistic reading is the dangerous one here:
> it invites someone to re-submit a template that is already live, or to hold a campaign
> for an approval that already landed. **Read the API, don't reconcile the prose.** The
> account's full template list, with approval status, is one call:
> `GET https://content.twilio.com/v1/ContentAndApprovals?PageSize=50`.

Its body takes exactly the two positional variables the code sends:

> Hi {{1}}, it's Quibo — thanks for asking for your CIS refund check. Send us your CIS
> statements and bank statements through your secure link and we'll work out what you're
> owed: {{2}} — takes about two minutes.

⚠️ **It deliberately does NOT state that the link expires**, though it does — after
`UPLOAD_TOKEN_TTL_HOURS` (90 days). Three reasons, and each one is a reason not to
"helpfully" add it back: staff can **revoke** a link early, so a stated lifetime is a
promise a single click breaks; 90 days creates no urgency and reads as licence to defer,
which is how the July batch went 27 leads to 1 submission; and the TTL is config, so
baking it into wording would mean re-submitting to Meta every time it moved. Expiry
belongs on the upload page, which already handles expired and revoked links.

#### The media-header version — `lead_form_intake_media`

James Barlow asked in the 2026-08-28 call for **pictures of a paper statement** in the
message: subbies do not know what a "CIS statement" or a "bank statement" looks like when
it arrives as a request, and that is the step where the first campaign leaked — 28 leads,
one document. The header image is `public/whatsapp/what-to-send.png`, generated by
`npm run gen:whatsapp-header` (a Playwright render; fictional contractor and
subcontractor matching the specimen generators, watermarked SPECIMEN so it can never pass
as a genuine HMRC document).

Submit it with `npm run submit:whatsapp-template -- --yes`. Three things about that flow
are not obvious and each has bitten someone:

- **It is a NEW template with a NEW Content SID, never an edit.** Twilio templates are
  immutable (the Console offers "duplicate", not "edit"), and WhatsApp fixes the header
  type — Image, Video or Document — at approval from the sample submitted. The picture
  therefore cannot be added to the approved `lead_form_intake`.
- **The media URL must already be public when Meta reviews it**, so ordering is forced:
  the image ships in `public/`, which reaches `https://quibo.co.uk/…` only once develop
  has been **released to main**. Submitting earlier is a rejection, not a retry. The
  script refuses to submit until it has fetched the URL and seen `image/*` come back —
  that preflight is the whole reason it exists.
- **The body is byte-identical to the approved text-only template**, deliberately. That
  wording already passed Meta; changing picture and words together would make a rejection
  uninformative.

**Rejection is not a campaign risk.** `lead_form_intake` stays approved and configured, so
leaving `LEAD_FORM_TEMPLATE_SID` where it is keeps the flow running on text only.

⚠️ **Do NOT reuse `document_statement_request` (`HXe8f1c9…`)** even though it is already
approved UTILITY and looks close. It takes **three named** variables
(`{{first_name}}`, `{{tax_year}}`, `{{upload_link}}`) while `intake.ts` sends **two
positional** ones (`{"1": firstName, "2": link}`) — the substitution would silently not
happen — and it asks only for bank statements when the link covers CIS documents too.

**Whether the two environments need separate SIDs is UNCONFIRMED.** The older claim here
was that they must, on the grounds that approval binds to one WhatsApp Business account.
What is actually observable on this account: Content templates and their approval records
are **account-level** (one approval per Content SID, with no per-sender or per-WABA
breakdown in the API response), and **both** UK senders — `+447728327316` (production)
and `+447414145403` (preview) — are `ONLINE` under the same Twilio account, with
`waba_id` null on both. That is consistent with one WABA covering both numbers, in which
case one SID serves both. Confirm in the Twilio console before relying on either reading;
if it does turn out to be one WABA, the "never copy one between env blocks" rule below
is unnecessary rather than merely cautious.

Until it is set, the automation is **not broken, just quieter**: the lead is captured,
the upload link is minted and audited, and only the WhatsApp send is skipped — the
result comes back `messageSent: false` for a human to send by hand. The template must
declare two variables: `{{1}}` the subbie's first name, `{{2}}` the upload link.

**`LEAD_FORM_TOKEN` — a real secret, per environment, and unset means LOCKED.** The
shared bearer token gating `POST /api/leads/from-lead-form`, the unattended n8n webhook
that turns a Facebook lead-ads sheet row into a captured lead. Set it with
`wrangler secret put LEAD_FORM_TOKEN --env preview|production`, **in a real terminal** —
run non-interactively it reads stdin, uploads an empty string and still prints success
(see the corrections list in CLAUDE.md). Give each environment its **own** value: a
staging token that also opens production turns a test run into real leads and real
WhatsApp messages.

It is **deliberately separate from `CIS_OPS_TOKEN`** — revoking one door must never
close the other — and unset ⇒ the route **refuses everything** rather than opening
(`isAuthorised` in the route). That direction is the point: without the gate the
endpoint is an open lead-insertion *and WhatsApp-send* oracle, so a missing secret has
to fail closed. The same value goes in the n8n HTTP Request node's `Authorization`
header; rotating it means updating both sides, and the route rejects the old value the
moment the new secret propagates (~60–90s).

### Pointing the webhook (console or CLI)

Instead of the console you can set the inbound webhook with the
[Twilio CLI](https://www.twilio.com/docs/twilio-cli/general-usage/work-with-webhooks).
Authenticate first with `twilio profiles:create` (or export `TWILIO_ACCOUNT_SID` +
`TWILIO_AUTH_TOKEN` — the same shared-account creds, no new secrets).

Note SMS and WhatsApp route differently: `phone-numbers:update --sms-url` controls
**SMS** on the PSTN number, not WhatsApp. WhatsApp inbound is routed by the WhatsApp
**Sender**, most cleanly via the **Messaging Service** it's attached to — so prefer
the Messaging Service command for WhatsApp (it also covers SMS on the same service).

```bash
# SMS on the number
twilio phone-numbers:list                                 # find the PN… SID
twilio phone-numbers:update PNxxxxxxxx \
  --sms-url https://quibo.co.uk/api/twilio/incoming \
  --sms-method POST \
  --sms-fallback-url https://quibo.co.uk/api/twilio/incoming

# WhatsApp (recommended: via the Messaging Service the sender is attached to)
twilio api:messaging:v1:services:list                     # find the MG… SID
twilio api:messaging:v1:services:update --sid MGxxxxxxxx \
  --inbound-request-url https://quibo.co.uk/api/twilio/incoming \
  --inbound-method POST

# Verify
twilio phone-numbers:list                                 # shows smsUrl
twilio api:messaging:v1:services:fetch --sid MGxxxxxxxx   # shows inboundRequestUrl
```

> **One sender → one inbound URL.** With a single shared account and one WhatsApp
> number, the sender can POST inbound to only one environment at a time — live
> inbound goes to prod **or** staging, not both. Use the backfill to reconcile the
> other environment. Receiving live in both would need a separate staging sender/number.
