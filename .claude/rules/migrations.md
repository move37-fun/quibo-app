---
paths:
  - "supabase/migrations/**"
  - "test/migrations.test.ts"
---

# Supabase migrations

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

Migrations are the one place where a green PR still breaks production: nothing in
`npm test`/`typecheck`/`lint`/`build` reads `supabase/migrations/`, and migrations run
**before** the worker ships, so a failure there leaves the environment serving stale
code with every later migration skipped.

The duplicate-version and function-grant traps below are caught at CI time by
[test/migrations.test.ts](../../test/migrations.test.ts) — it fails a duplicate version
prefix, and fails any SECURITY DEFINER function whose newest api-role revoke predates
its newest `create`. Read them anyway: the test tells you *that* something is wrong,
these entries tell you *why* the obvious fix is not the right one.

## Traps

- **Running an older worktree against the shared test database after another branch replaced its schema** — migration history can be fully current while the worktree still selects columns and tables that were deliberately dropped. A 200 from the Questions route does not mean those reads succeeded; they may log errors and degrade to empty answers. **Do instead:** compare the worktree's code and migration set with the test project's current schema before restoring old columns or suppressing errors. Bring the matching reader and writer change into the worktree, then verify the affected page and server logs together.

- **Adding a migration and immediately selecting its columns in customer routes while developing against shared quibo-test** — the feature branch's migration is not applied there until the develop deploy job runs. The Form page failed reading `categorize_proposals.seq`; model parse and proposal inserts would also fail on new metadata columns. **Do instead:** keep customer-facing reads and writes compatible with the previous schema until the migration deploys, while leaving admin evidence writes closed. Test both schema states, and exercise the migration in an isolated local database.

- **Giving two migrations the same 14-digit version prefix** — the filenames differ, the SQL is valid, and nothing in `npm test`/`typecheck`/`lint`/`build` reads `supabase/migrations/`, so the PR goes green and merges. It breaks at *deploy* time, in the bookkeeping insert the CLI runs **after** a migration's statements (`INSERT INTO supabase_migrations.schema_migrations(version, name, statements)`), because `version` is that table's **PRIMARY KEY** — so the error names the history table, not your migration, and reads like a CLI bug. The CLI used for that incident rolled the file back cleanly (no partial schema to repair), but `db push` aborts on the first failure and **migrations run before the worker ships** — so every later migration is skipped *and* the environment keeps serving stale code. This is how Deploy #159 (develop → quibo-test) and #160 (main → quibo-live) both died on `20260730120000`, owned by both `audit_login_link_vocabulary` and `split_lead_campaign_from_source`. Rename the **unapplied** file (never one already recorded in a project) to a free version — `--include-all` already tolerates the out-of-order insert. [test/migrations.test.ts](test/migrations.test.ts) now fails a duplicate at CI time.

- **Locking a `SECURITY DEFINER` function down with `revoke all on function … from public`** — it reads like it worked and doesn't. Supabase grants EXECUTE on every new function in `public` to **`anon` and `authenticated` explicitly** (via `ALTER DEFAULT PRIVILEGES`), and revoking the `PUBLIC` *pseudo-role* never touches an explicit per-role grant. So the migration says "server-role only" in a comment while the live ACL reads `anon=EXECUTE, authenticated=EXECUTE` — and because SECURITY DEFINER runs as the **owner**, the function bypasses the very table revokes it sits behind, reachable at `/rest/v1/rpc/<name>` with the public anon key. Nothing in `npm test`/`typecheck`/`lint`/`build` looks at grants, so it merges green; only Supabase's advisor (lints **0028**/**0029**) tells you. Always `revoke all on function … from public, anon, authenticated;` then `grant execute … to service_role;` (the explicit re-grant is required — revoking from PUBLIC can drop the service role's implicit one). **A `drop`+recreate RESETS grants**, so a revoke in an *earlier* migration stops protecting a function a later migration recreates: this is how [20260801090000](supabase/migrations/20260801090000_bank_feed_provider_session.sql) silently re-opened `claim_bank_feed_state`, already revoked in `20260728170000`, by changing its return type. Third occurrence in this repo, after [20260703080845](supabase/migrations/20260703080845_revoke_cis_pii_public_grants.sql) (CIS PII functions) — [test/migrations.test.ts](test/migrations.test.ts) now fails any SECURITY DEFINER function whose newest api-role revoke predates its newest `create`.

- **Assuming a rollback-wrapped SQL fixture proves the migration runner establishes a transaction block** — newer Supabase CLI pipelines reject a bare `LOCK TABLE` even though the identical SQL passes inside the fixture's `BEGIN`. **Do instead:** execute lock-dependent contraction as one atomic `DO` statement, and verify the complete migration without a caller transaction in a disposable local database. Inspect applied migration history after failure; only edit an unapplied file. Incident and upstream evidence: [corrections log](../../docs/corrections-log.md).
