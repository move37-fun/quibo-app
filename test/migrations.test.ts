import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Repo-hygiene guard over supabase/migrations/ — not domain logic, which is why it lives in
 * test/ rather than lib/.
 *
 * WHY THIS EXISTS: two migrations merged with the same version prefix (20260730120000 —
 * audit_login_link_vocabulary in #181, split_lead_campaign_from_source in #183). Nothing caught
 * it: the filenames differ, the SQL is valid, and typecheck/lint/tests don't look at this
 * directory. It surfaced only at deploy time, in the *bookkeeping* insert the Supabase CLI runs
 * after a migration's statements —
 * `INSERT INTO supabase_migrations.schema_migrations(version, name, statements)` — because
 * `version` is that table's PRIMARY KEY. Both Deploy #159 (develop → quibo-test) and #160
 * (main → quibo-live) died there, and because migrations run before the worker ships, neither
 * environment got its code deployed either.
 *
 * `npm test` runs in ci.yml (PR gate), in deploy.yml's verify job (merged-commit gate), and in
 * the local /pre-pr gauntlet, so asserting here moves the failure to the earliest point it can
 * be caught cheaply.
 */
const MIGRATIONS_DIR = fileURLToPath(
  new URL("../supabase/migrations", import.meta.url),
);

/** Supabase's own naming contract: a 14-digit UTC timestamp, an underscore, then a label. */
const FILENAME_PATTERN = /^(\d{14})_(.+)\.sql$/;

const filenames = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith(".sql"))
  .sort();

/** Every migration's SQL, in version order — `filenames` is sorted, so index order is age. */
const migrations = filenames.map((name) => ({
  name,
  sql: readFileSync(join(MIGRATIONS_DIR, name), "utf8"),
}));

/**
 * `create [or replace] function public.<name>(…)` occurrences in one migration, each paired
 * with the SQL from that point to the next such declaration — enough to tell whether THAT
 * function is the one marked `security definer`, without parsing SQL properly.
 */
function functionDeclarations(sql: string): { name: string; body: string }[] {
  const starts = [
    ...sql.matchAll(
      /create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\s*\(/gi,
    ),
  ].map((match) => ({ name: match[1], index: match.index ?? 0 }));

  return starts.map(({ name, index }, i) => ({
    name,
    body: sql.slice(index, starts[i + 1]?.index ?? sql.length),
  }));
}

/** True when this migration revokes `fn` from BOTH API roles (order within the list is free). */
function revokesFromApiRoles(sql: string, fn: string): boolean {
  const revokes = sql.matchAll(
    new RegExp(
      `revoke\\s+[\\s\\S]*?on\\s+function\\s+public\\.${fn}\\s*\\([^)]*\\)\\s*from\\s+([^;]+);`,
      "gi",
    ),
  );

  return [...revokes].some(
    (match) =>
      /\banon\b/i.test(match[1]) && /\bauthenticated\b/i.test(match[1]),
  );
}

describe("supabase/migrations", () => {
  it("has migrations to check", () => {
    // Guards against the checks below silently passing on an empty read (wrong path, renamed
    // directory) and reporting green while asserting nothing.
    expect(filenames.length).toBeGreaterThan(0);
  });

  it("names every migration <14-digit version>_<label>.sql", () => {
    // The CLI derives the version from the filename; one it can't parse is skipped without
    // comment, so the schema silently drifts from the repo.
    const malformed = filenames.filter((name) => !FILENAME_PATTERN.test(name));

    expect(malformed).toEqual([]);
  });

  it("gives every migration a unique version", () => {
    const filesByVersion = new Map<string, string[]>();

    for (const name of filenames) {
      const version = FILENAME_PATTERN.exec(name)?.[1];
      if (!version) continue; // Shape is the previous test's business.

      const existing = filesByVersion.get(version);
      if (existing) {
        existing.push(name);
      } else {
        filesByVersion.set(version, [name]);
      }
    }

    // Reported as version → files so the failure message names both culprits, which is the
    // one thing the deploy-time duplicate-key error never told us.
    const duplicates = Object.fromEntries(
      [...filesByVersion].filter(([, files]) => files.length > 1),
    );

    expect(duplicates).toEqual({});
  });

  it("revokes execute from anon + authenticated on every SECURITY DEFINER function", () => {
    // A SECURITY DEFINER function runs as its OWNER, so it bypasses the revokes on the tables
    // it touches — leaving it callable by `anon` hands an unauthenticated caller a hole
    // straight through them via /rest/v1/rpc/<name>.
    //
    // The trap: `revoke all on function … from public` does NOT close it. Supabase grants
    // EXECUTE on new functions in `public` to `anon` and `authenticated` EXPLICITLY (ALTER
    // DEFAULT PRIVILEGES), and revoking the PUBLIC pseudo-role leaves an explicit per-role
    // grant intact. So the migration reads as if it locked the function down while the
    // advisor (0028/0029) says otherwise. 20260703080845 fixed exactly this for the CIS PII
    // functions; claim_bank_feed_state then shipped with the broken form twice.
    //
    // Version order matters, which is the part a "some migration revokes it" check misses: a
    // `drop`+recreate RESETS the function's grants, so a revoke in an EARLIER migration stops
    // protecting it. That is how 20260801090000 regressed a function already revoked in
    // 20260728170000. Hence: the newest api-role revoke must not predate the newest create.
    const offenders: Record<string, string> = {};

    for (const [i, { name, sql }] of migrations.entries()) {
      for (const declaration of functionDeclarations(sql)) {
        if (!/security\s+definer/i.test(declaration.body)) continue;

        // Only migrations from this one onward can protect this (re)creation.
        const covered = migrations
          .slice(i)
          .some((later) => revokesFromApiRoles(later.sql, declaration.name));

        if (!covered) {
          offenders[declaration.name] =
            `created SECURITY DEFINER in ${name} with no later ` +
            "`revoke … from public, anon, authenticated`";
        }
      }
    }

    expect(offenders).toEqual({});
  });
});
