import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { migrationSql } from "./helpers/migration-db";

// The normal unit suite has no database. The dedicated migration run supplies the
// guarded local URL and executes real PostgreSQL DDL inside rolled-back fixtures.
describe.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "admin records contraction",
  () => {
    it("removes refusal records and their table without affecting leads", () => {
      const contract = readFileSync(
        "supabase/maintenance/remove-blocked-returns.sql",
        "utf8",
      );
      const output = migrationSql(`BEGIN;
      INSERT INTO public.tr2_refusals (tax_year, blocked_keys) VALUES ('2025/26', ARRAY['employment']);
      ${contract}
      SELECT to_regclass('public.tr2_refusals') IS NULL;
      SELECT to_regclass('public.leads') IS NOT NULL;
      ROLLBACK;`);
      expect(output.match(/^t$/gm)).toHaveLength(2);
    });
  },
);
