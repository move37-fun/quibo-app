import { describe, expect, it } from "vitest";
import {
  DEFAULT_LEAD_STATUS,
  isLeadStatus,
  LEAD_STATUSES,
} from "./lead-status";

describe("LEAD_STATUSES", () => {
  it("matches the CHECK constraint in the migration, in pipeline order", () => {
    // Keep in lockstep with 20260727120000_lead_workflow_state.sql. If this fails,
    // one of the two moved without the other.
    expect([...LEAD_STATUSES]).toEqual([
      "new",
      "contacted",
      "docs_requested",
      "docs_received",
      "ready_to_file",
      "filed",
      "refund_received",
      "dead",
    ]);
  });

  it("has no duplicates", () => {
    expect(new Set(LEAD_STATUSES).size).toBe(LEAD_STATUSES.length);
  });

  it("defaults to a member of the vocabulary", () => {
    expect(isLeadStatus(DEFAULT_LEAD_STATUS)).toBe(true);
    // Must equal the column default in the migration.
    expect(DEFAULT_LEAD_STATUS).toBe("new");
  });
});

describe("isLeadStatus", () => {
  it("accepts every stage", () => {
    for (const s of LEAD_STATUSES) {
      expect(isLeadStatus(s)).toBe(true);
    }
  });

  it("rejects unknown values", () => {
    for (const v of ["", "nope", "docs", "Filed ", "status"]) {
      expect(isLeadStatus(v)).toBe(false);
    }
  });

  it("rejects near-misses rather than coercing them", () => {
    // Exact match only: the DB stores canonical lower_snake, so casing or padding
    // is a client bug worth a 400 — not something to silently fix up.
    expect(isLeadStatus("Filed")).toBe(false);
    expect(isLeadStatus("READY_TO_FILE")).toBe(false);
    expect(isLeadStatus(" contacted")).toBe(false);
    expect(isLeadStatus("ready-to-file")).toBe(false);
  });

  it("rejects non-strings", () => {
    for (const v of [null, undefined, 0, 1, {}, [], true]) {
      expect(isLeadStatus(v)).toBe(false);
    }
  });
});
