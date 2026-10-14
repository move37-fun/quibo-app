# AI intake corpus: staging setup and first run

The checked-in corpus runs against `staging.quibo.co.uk` and the **quibo-test**
Supabase project (`jrfyfzmvrepjnlefimwm`) only. The runner creates disposable
test cases; it cannot run against production. The reviewed PDFs and assertions
live in [`test/fixtures/ai-intake-corpus`](../test/fixtures/ai-intake-corpus/README.md).

## 1. Deploy the code and database migration to staging

Merge this branch into `develop` through the usual review. The existing deploy
workflow applies migrations to quibo-test before publishing `quibo-staging`.
Confirm that the staging deploy succeeds and that
`supabase/migrations/20261014110000_ai_corpus_reports.sql` is present in the
test project's migration history. In the quibo-test SQL editor, a read-only
check is:

```sql
select to_regclass('public.ai_corpus_case_links') as case_links,
       to_regclass('public.ai_corpus_reports') as reports,
       to_regclass('public.ai_corpus_model_responses') as model_responses;
```

All three fields should be non-null. Check the project URL and project ref in
the Supabase dashboard before running any SQL; never apply this to quibo-live.

## 2. Create a dedicated test admin actor

Use a dedicated admin account in **quibo-test**, provisioned through the normal
admin account process. In that project's `public.profiles` table, confirm its
`role` is `admin` and copy its UUID `id`. This UUID becomes
`AI_CORPUS_ACTOR_ID`. The API verifies that this profile exists and has the
admin role on every request; an arbitrary UUID will return 403.

## 3. Configure the scoped runner capability

Generate one random token with `openssl rand -hex 32`. Store the value in two
places, exactly the same in both:

1. Cloudflare Worker **`quibo-staging`** (`--env preview`) secret
   `AI_CORPUS_RUN_TOKEN`.
2. GitHub repository Actions secret `AI_CORPUS_RUN_TOKEN` (used by the
   scheduled and manually dispatched `AI intake corpus` workflow).

Set `AI_CORPUS_ACTOR_ID` as a secret on **`quibo-staging`** to the UUID from
step 2. Do not set either secret on `quibo` / production. The staging
`AI_CORPUS_TARGET`, `BASE_URL`, and `SUPABASE_URL` are already configured in
`wrangler.jsonc`; the route checks all three before reading the bearer token.

Use the Cloudflare dashboard or run `npx wrangler secret put <NAME> --env
preview` in a **real interactive terminal** and paste the value when prompted.
Without a TTY, Wrangler can silently upload an empty value. Keep the token out
of command arguments, shell history, committed files, and CI logs. Each secret
write publishes a new Worker version; allow roughly 60–90 seconds for
propagation and require repeatable probe results.

## 4. Smoke-test one PDF, then run the whole corpus

From the reviewed branch and Node version in `.nvmrc`, run the local checks:

```sh
npm ci
npm run corpus:validate
npm run corpus:local
```

For a first live probe, supply the host and token from a local secret manager
or a silent terminal prompt, then run:

```sh
export AI_CORPUS_URL=https://staging.quibo.co.uk
# Set and export AI_CORPUS_RUN_TOKEN without printing it or adding it to history.
npm run corpus:run -- --id 02-parser-formats/05-refund-credit --max-model-calls 10
```

This scenario has one bank PDF. Inspect
`.superpowers/ai-corpus/reports/02-parser-formats/05-refund-credit/` for
`actual.json`, `diff.json`, and `summary.md`, and open the linked case and run
in `/admin/ai-testing` → Corpus. A nonzero exit means failed, blocked, or
unreviewed assertions; review its report before rerunning. The runner resumes
the same scenario version from its private journal. Raw model responses are
private evidence and must not be uploaded as public CI artifacts.

Then use GitHub Actions → **AI intake corpus** → **Run workflow** on the
deployed `develop` branch, with a model-call budget (default 300). Its artifact
contains the per-scenario actual JSON, field differences, and summaries. The
workflow runs weekly as well. A local full run is also available:

```sh
npm run corpus:run -- --all --max-model-calls 300
```

The van-finance acceptance case is
`09-van-finance/01-bank-card-payments`. It verifies the bank and card PDFs,
finance-provider payment badge, initially unselected payments, scripted user
answers, settlement exclusion, and recomputation. Its live parser and model
categorization results remain unverified until this staging run completes.

## 5. Review calculation baseline changes

`npm run corpus:update-derived` writes candidate assertion JSON and a
field-level diff under `.superpowers/corpus-derived-candidates/`; it does not
overwrite checked-in expectations. Pull requests also upload this candidate
as an artifact. A calculation change merged to `develop` opens a separate
baseline review PR when derived financial fields change. Review the source
facts and each changed figure before merging that PR. Model output never
updates the baseline automatically.
