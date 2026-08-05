import { describe, expect, it } from "vitest";
import type { MerchantGroup } from "./types";
import { asProposal } from "./types";

const group: MerchantGroup = {
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX DIRECT 1234",
  lines: [
    {
      date: "2025-06-02",
      description: "SCREWFIX DIRECT 1234",
      moneyOutPence: 4599,
    },
  ],
  totalPence: 4599,
};

describe("asProposal", () => {
  it("carries the group and outcome through unchanged", () => {
    const proposal = asProposal({
      group,
      outcome: {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Trade tool merchant.",
      },
    });

    expect(proposal.group.merchantKey).toBe("screwfix");
    expect(proposal.outcome).toEqual({
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Trade tool merchant.",
    });
  });

  it("adds no claimed or confirmed state of its own", () => {
    // The brand is type-level only. If a runtime "claimed"/"confirmed" field
    // ever appears here it would be readable by a caller that skipped the
    // confirmation step, which is exactly what the brand exists to prevent.
    const proposal = asProposal({
      group,
      outcome: { kind: "unplaceable", reason: "Could not tell what this is." },
    });

    expect(Object.keys(proposal).sort()).toEqual(["group", "outcome"]);
  });
});
