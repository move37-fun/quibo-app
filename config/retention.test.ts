import { describe, expect, it } from "vitest";
import {
  isRetainedForCustomer,
  RETENTION_RULES,
  RETURN_RECORD_RETENTION_PERIOD,
  RETURN_RECORD_RETENTION_YEARS,
  type RetainedRecordKind,
  retentionRuleFor,
} from "@/config/retention";

describe("retention rules", () => {
  it("states the period as a number and as words that agree", () => {
    expect(RETURN_RECORD_RETENTION_YEARS).toBe(6);
    expect(RETURN_RECORD_RETENTION_PERIOD).toBe("six years");
  });

  it("declares a rule for every category, with who decided it", () => {
    const kinds: RetainedRecordKind[] = [
      "our_workings",
      "cis_statements",
      "customer_source_documents",
    ];
    expect(RETENTION_RULES.map((r) => r.kind)).toEqual(kinds);
    for (const rule of RETENTION_RULES) {
      expect(rule.decidedBy).not.toBe("");
    }
  });

  it("keeps our workings and their CIS statements for the enquiry window", () => {
    expect(retentionRuleFor("our_workings").years).toBe(
      RETURN_RECORD_RETENTION_YEARS,
    );
    expect(retentionRuleFor("cis_statements").years).toBe(
      RETURN_RECORD_RETENTION_YEARS,
    );
    expect(isRetainedForCustomer("our_workings")).toBe(true);
    expect(isRetainedForCustomer("cis_statements")).toBe(true);
  });

  // The whole point of the module. Turning this null into a number is a promise to a
  // data subject that cannot be walked back, so it takes a decision and a failing test
  // rather than a quiet edit.
  it("promises NOTHING about the customer's own bank statements and receipts", () => {
    expect(retentionRuleFor("customer_source_documents").years).toBeNull();
    expect(isRetainedForCustomer("customer_source_documents")).toBe(false);
  });

  it("refuses an undeclared category instead of defaulting to six years", () => {
    expect(() =>
      retentionRuleFor("invented" as RetainedRecordKind),
    ).toThrowError(/No retention rule declared/);
  });
});
