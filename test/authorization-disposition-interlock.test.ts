import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  fileURLToPath(
    new URL(
      "../supabase/migrations/20260917170000_authorization_disposition_interlock.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("authorization/disposition database interlock", () => {
  it("temporarily suspends the append-only trigger only around its backfill", () => {
    const disabled = sql.indexOf(
      "disable trigger return_authorizations_append_only",
    );
    const backfill = sql.indexOf("update public.return_authorizations as ra");
    const enabled = sql.indexOf(
      "enable trigger return_authorizations_append_only",
    );
    expect(disabled).toBeGreaterThan(-1);
    expect(backfill).toBeGreaterThan(disabled);
    expect(enabled).toBeGreaterThan(backfill);
  });

  it("serializes both competing inserts on the same per-lead lock", () => {
    const locks = sql.match(/pg_advisory_xact_lock/g) ?? [];
    expect(locks).toHaveLength(2);
    expect(sql).toContain("hashtextextended(new.lead_id::text, 9172026)");
  });

  it("rejects a snapshot when its disposition revision is stale", () => {
    expect(sql).toContain("current_revision <> new.disposition_revision");
    expect(sql).toContain("errcode = '40001'");
  });

  it("rejects every disposition after an authorization exists", () => {
    expect(sql).toMatch(
      /before insert on public\.transaction_dispositions[\s\S]*tg_transaction_dispositions_before_authorization/,
    );
    expect(sql).toContain("where ra.lead_id = new.lead_id");
  });
});
