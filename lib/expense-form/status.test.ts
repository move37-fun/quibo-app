import { describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import { asProposal } from "@/lib/expense-categorize/types";
import type { ExcludedGroup } from "@/lib/live-questions/apply";
import type { Question } from "@/lib/live-questions/types";
import { asConfirmed, type ConfirmedClaim } from "@/lib/live-questions/types";
import { cardStatusFor } from "./status";

function group(merchantKey: string, totalPence: number): MerchantGroup {
  return {
    merchantKey,
    exampleDescription: merchantKey.toUpperCase(),
    lines: [],
    totalPence,
  };
}

function claim(merchantKey: string, claimablePence: number): ConfirmedClaim {
  const proposal = asProposal({
    group: group(merchantKey, claimablePence),
    outcome: {
      kind: "proposed",
      category: "materials",
      confidence: "high",
      reason: "A builders' merchant.",
    },
  });
  return {
    proposal: asConfirmed(proposal, {
      questionId: `confirm_group:${merchantKey}`,
      kind: "confirm_group",
      accepted: true,
      category: "materials",
    }),
    category: "materials",
    claimablePence,
    evidence: "document",
    basis: null,
  };
}

const NONE = {
  outstanding: [] as readonly Question[],
  confirmed: [] as readonly ConfirmedClaim[],
  excluded: [] as readonly ExcludedGroup[],
  reviewReasons: [] as readonly string[],
};

describe("cardStatusFor", () => {
  it("settles a fully answered vehicle without statement merchants at zero", () => {
    expect(
      cardStatusFor({
        ...NONE,
        merchantKeys: [],
        vehicleId: "veh-van",
        ownsVehicleRoster: true,
      }).status,
    ).toBe("excluded");
  });

  it("settles an unticked one-van merchant at zero when setup is answered", () => {
    expect(
      cardStatusFor({
        ...NONE,
        merchantKeys: ["shell"],
        vehicleId: "veh-van",
        ownsVehicleRoster: true,
      }).status,
    ).toBe("excluded");
  });

  it("is ready_for_draft when applyAnswers produced a claim", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["travis perkins"],
      vehicleId: null,
      confirmed: [claim("travis perkins", 1_020_000)],
    });
    expect(result.status).toBe("ready_for_draft");
    expect(result.claimablePence).toBe(1_020_000);
    expect(result.possiblePence).toBeNull();
  });

  it("is excluded when the group was excluded", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["parking fine"],
      vehicleId: null,
      excluded: [
        { group: group("parking fine", 7_000), reason: "A parking fine." },
      ],
    });
    expect(result.status).toBe("excluded");
    expect(result.claimablePence).toBeNull();
  });

  it("is needs_answer while a question for the group is outstanding", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["arco"],
      vehicleId: null,
      outstanding: [
        {
          id: "confirm_group:arco",
          kind: "confirm_group",
          group: group("arco", 37_200),
          category: "protective_clothing",
          reason: "A workwear supplier.",
        },
      ],
    });
    expect(result.status).toBe("needs_answer");
    // ⚠️ No possible amount at all — nothing has established what share
    // qualifies, so there is no figure to show. Inventing one here is the
    // fabrication Rich forbids.
    expect(result.possiblePence).toBeNull();
  });

  it("is needs_answer for a vehicle card whose OWN question is outstanding", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["shell"],
      vehicleId: "veh-van",
      outstanding: [
        {
          id: "motor_method:veh-van",
          kind: "motor_method",
          vehicle: { id: "veh-van", label: "White Transit", kind: "van" },
          locked: null,
        },
      ],
    });
    expect(result.status).toBe("needs_answer");
  });

  // The fourth status, which applyAnswers has no bucket for: answered, nothing
  // outstanding, and still withheld.
  it("is needs_review when a reason holds the claim with nothing left to ask", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["shell"],
      vehicleId: "veh-van",
      reviewReasons: ["capital-allowance_finance_type_review"],
    });
    expect(result.status).toBe("needs_review");
  });

  it("prefers an outstanding question over a review reason", () => {
    // Something the subbie can still answer beats something only we can resolve:
    // "needs an answer" is actionable and "needs review" is not.
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["shell"],
      vehicleId: "veh-van",
      reviewReasons: ["capital-allowance_finance_type_review"],
      outstanding: [
        {
          id: "vehicle_private_use:veh-van",
          kind: "vehicle_private_use",
          vehicle: { id: "veh-van", label: "White Transit", kind: "van" },
        },
      ],
    });
    expect(result.status).toBe("needs_answer");
  });

  it("sums a vehicle card's several groups when they are all claimed", () => {
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["shell", "kwik fit"],
      vehicleId: "veh-van",
      confirmed: [claim("shell", 148_800), claim("kwik fit", 30_000)],
    });
    expect(result.status).toBe("ready_for_draft");
    expect(result.claimablePence).toBe(178_800);
  });

  it("prefers an outstanding question over an existing claim on the same vehicle card", () => {
    // One merchant group settled, another still open — a vehicle card must not
    // report ready_for_draft while a question about it remains unanswered, or
    // the claimable figure it shows would be a partial one dressed as final.
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["shell", "kwik fit"],
      vehicleId: "veh-van",
      confirmed: [claim("shell", 148_800)],
      outstanding: [
        {
          id: "motor_method:veh-van",
          kind: "motor_method",
          vehicle: { id: "veh-van", label: "White Transit", kind: "van" },
          locked: null,
        },
      ],
    });
    expect(result.status).toBe("needs_answer");
    expect(result.claimablePence).toBeNull();
  });

  it("is needs_answer when nothing at all is known about the card", () => {
    // Nothing outstanding, claimed, excluded or under review: the group
    // reached the form but produced none of the four bucket outcomes. This
    // must land on needs_answer, not fall through silently — a card that
    // vanishes here would be indistinguishable from one that was approved.
    const result = cardStatusFor({
      ...NONE,
      merchantKeys: ["some merchant"],
      vehicleId: null,
    });
    expect(result.status).toBe("needs_answer");
    expect(result.claimablePence).toBeNull();
    expect(result.possiblePence).toBeNull();
  });
});
