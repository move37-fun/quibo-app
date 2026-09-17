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
    expect(sql).toContain("where authorization.lead_id = new.lead_id");
  });
});
