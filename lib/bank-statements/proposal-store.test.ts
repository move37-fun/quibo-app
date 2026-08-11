import { describe, expect, it } from "vitest";
import { buildProposalInsert, type ProposalRow } from "./proposal-store";

const base: ProposalRow = {
  batchId: "b1",
  leadId: "l1",
  taxYear: "2025/26",
  merchantKey: "screwfix",
  outcome: "proposed",
  category: "tools_and_equipment",
  confidence: "high",
  reason: "Trade tool merchant.",
  matched: null,
  model: "claude-opus-5",
  usage: { inputTokens: 10, outputTokens: 20 },
};

describe("buildProposalInsert", () => {
  it("maps every domain field to its snake_case column", () => {
    expect(buildProposalInsert(base)).toEqual({
      batch_id: "b1",
      lead_id: "l1",
      tax_year: "2025/26",
      merchant_key: "screwfix",
      outcome: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Trade tool merchant.",
      matched: null,
      model: "claude-opus-5",
      usage: { inputTokens: 10, outputTokens: 20 },
    });
  });

  it("writes NO amount column — amounts stay in parsed_statements", () => {
    // Duplicating amounts here would double the retention surface of the most
    // sensitive field for no new answer.
    const keys = Object.keys(buildProposalInsert(base));
    expect(keys).not.toContain("total_pence");
    expect(keys).not.toContain("amount");
    expect(JSON.stringify(buildProposalInsert(base))).not.toContain("4599");
  });

  it("carries the deny-list entry and no category for never_allowable", () => {
    const insert = buildProposalInsert({
      ...base,
      outcome: "never_allowable",
      category: null,
      confidence: null,
      reason: null,
      matched: "parking fine",
    });
    expect(insert.matched).toBe("parking fine");
    expect(insert.category).toBeNull();
  });
});
