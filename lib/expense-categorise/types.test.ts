import { describe, expect, it } from "vitest";
import type { MerchantGroup, ProposalOutcome } from "./types";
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

describe("the capital_item outcome", () => {
  it("can express a capital item without claiming it as an expense", () => {
    // Aaron, 5 Aug 2026: "for assets we need to remember to claim capital
    // allowances". So capital spend must NOT go on the deny list — denying it
    // would silently discard a legitimate AIA/WDA claim, the mirror image of
    // over-claiming and just as invisible. It gets its own outcome instead.
    const outcome: ProposalOutcome = {
      kind: "capital_item",
      reason:
        "An asset purchase — claimed through capital allowances, not as an expense.",
    };

    expect(outcome.kind).toBe("capital_item");
  });

  it("is distinct from unplaceable, which means something different", () => {
    // `unplaceable` means "the classifier could not tell"; `capital_item` means
    // "we know what it is and it belongs in a different relief". Collapsing the
    // two would lose exactly what the AIA/WDA route needs to find these again.
    const unplaceable: ProposalOutcome = {
      kind: "unplaceable",
      reason: "Could not tell what this is.",
    };
    const capital: ProposalOutcome = {
      kind: "capital_item",
      reason: "An asset purchase.",
    };

    expect(unplaceable.kind).not.toBe(capital.kind);
  });
});
