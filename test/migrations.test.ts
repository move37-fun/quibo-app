import { readdirSync } from "node:fs";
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
});
