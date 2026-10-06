import { describe, expect, it } from "vitest";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import {
  disposition,
  group,
  line,
  proposalFor,
  THREE,
} from "@/lib/dispositions/test-fixtures";
import {
  asProposal,
  type MerchantGroup,
  type Proposal,
} from "@/lib/expense-categorize/types";
import { exclusionReasonFor } from "@/lib/expense-form/exclusion-reason";
import { fieldsFor } from "@/lib/expense-form/fields";
import { dispositionKeys } from "@/lib/expense-form/scope";
import {
  specimenAnswers,
  specimenProposals,
} from "@/lib/expense-form/specimen-fixture";
import { cardStatusFor } from "@/lib/expense-form/status";
import { applyAnswers as applyCurrentAnswers } from "./apply";
import type { Vehicle } from "./method-lock";
import { type Answer, questionId } from "./types";

// These fixtures include historical car and multiple-vehicle cases. Their
// claim logic remains available for saved returns; the live journey enforces
// one van by default.
const applyAnswers = (...args: Parameters<typeof applyCurrentAnswers>) =>
  applyCurrentAnswers(args[0], args[1], args[2], args[3], args[4], false);

function proposal(
  merchantKey: string,
  outcome: Proposal["outcome"],
  totalPence = 10_000,
): Proposal {
  return asProposal({
    group: {
      merchantKey,
      exampleDescription: merchantKey.toUpperCase(),
      lines: [],
      totalPence,
    },
    outcome,
  });
}

const motor = proposal("shell", {
  kind: "proposed",
  category: "motor_and_fuel",
  confidence: "high",
  reason: "Fuel.",
});

/**
 * A LOW-confidence materials group — the fixture Task 8's "Some" tests are
 * built on. Low confidence is deliberate: `confirmGroup` below writes a
 * `confirm_group` answer, and `decidingAnswer`/`effectiveCategory` key that
 * question id on the proposal's OWN confidence, so the fixture and the helper
 * must agree about which of `confirm_batch`/`confirm_group` is in play.
 */
const materials = proposal(
  "travis perkins",
  {
    kind: "proposed",
    category: "materials",
    confidence: "low",
    reason: "Builders' merchant.",
  },
  1_020_000,
);

/** A confirm_group answer accepting (or declining) a group under `category`. */
function confirmGroup(
  merchantKey: string,
  accepted: boolean,
  category: ExpenseCategoryId | null,
): Answer {
  return {
    questionId: questionId("confirm_group", merchantKey),
    kind: "confirm_group",
    accepted,
    category,
  };
}
/**
 * The single-vehicle case, which is what almost every test below is about.
 *
 * The method now comes from the case's own `motor_method` ANSWER rather than
 * from a lock handed in beside it — see `methodsFromAnswers`. `applyWith` keeps
 * that plumbing out of each test so the assertions stay about what is claimed.
 */
// Both are "van": this file tests the method-lock/mileage-vs-actuals split,
// which treats car and van identically, so "van" preserves the original
// fixture intent — the CAR/VAN names distinguish two vehicles, not two kinds.
const VAN: Vehicle = { id: "veh-van", label: "White Transit", kind: "van" };
const CAR: Vehicle = { id: "veh-car", label: "Blue Astra", kind: "van" };

const actuals = "actuals" as const;
const mileage = "mileage" as const;

function rosterAnswer(...vehicles: Vehicle[]): Answer {
  return {
    questionId: "vehicle_roster",
    kind: "vehicle_roster",
    vehicles,
  };
}

function methodAnswer(vehicle: Vehicle, method: "mileage" | "actuals"): Answer {
  return {
    questionId: `motor_method:${vehicle.id}`,
    kind: "motor_method",
    vehicleId: vehicle.id,
    method,
    businessMiles: method === "mileage" ? 8_000 : null,
  };
}

/** applyAnswers for a one-vehicle case running on `method`. */
function applyWith(
  proposals: readonly Proposal[],
  answers: readonly Answer[],
  method: "mileage" | "actuals",
) {
  return applyAnswers(proposals, [
    rosterAnswer(VAN),
    methodAnswer(VAN, method),
    ...answers,
  ]);
}

describe("applyAnswers", () => {
  it("does not claim travel spending when the customer did not stay away", () => {
    const hotel = proposal("hotel", {
      kind: "proposed",
      category: "travel_and_subsistence",
      confidence: "high",
      reason: "Hotel payment.",
    });
    const answers: Answer[] = [
      rosterAnswer(),
      { questionId: "stays_away", kind: "stays_away", staysAway: false },
      {
        questionId: "confirm_batch:hotel",
        kind: "confirm_batch",
        accepted: true,
        category: "travel_and_subsistence",
      },
    ];
    const result = applyAnswers([hotel], answers);
    expect(result.confirmed).toEqual([]);
    expect(result.excluded).toMatchObject([
      { group: { merchantKey: "hotel" } },
    ]);
  });
  it("keeps 'said no' distinct from 'not asked yet'", () => {
    // Collapsing these makes an unasked question read as a declined claim — a
    // silent UNDER-claim, as invisible as the over-claim direction.
    const declined = applyWith(
      [motor],
      [
        {
          questionId: "confirm_batch:shell",
          kind: "confirm_batch",
          accepted: false,
          category: null,
        },
      ],
      actuals,
    );
    // Declined: the merchant lands in `excluded` and stops being asked about.
    expect(declined.excluded).toHaveLength(1);
    expect(
      declined.outstanding.some(
        (q) => "group" in q && q.group.merchantKey === "shell",
      ),
    ).toBe(false);

    const unasked = applyWith([motor], [], actuals);
    // Never asked: nothing is excluded, and the merchant is STILL being asked about.
    // Asserted per-merchant, not by count — case-level questions (turnover_declared,
    // missing_vehicle_costs) are always present, so a count assertion here would pass
    // even if the merchant question vanished.
    expect(unasked.excluded).toHaveLength(0);
    expect(
      unasked.outstanding.some(
        (q) => "group" in q && q.group.merchantKey === "shell",
      ),
    ).toBe(true);
  });

  it("lets no motor proposal reach confirmed when mileage was chosen", () => {
    // THE double-claim guard. Vehicle capital allowances included.
    const applied = applyWith(
      [motor],
      [
        {
          questionId: "confirm_batch:shell",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
      ],
      mileage,
    );
    expect(applied.confirmed).toHaveLength(0);
  });

  it("keeps motor spend out after a no-vehicle answer while allowing an explicit category correction", () => {
    const answer = {
      questionId: "confirm_batch:shell",
      kind: "confirm_batch",
      accepted: true,
    } as const;
    const motorClaim = applyAnswers(
      [motor],
      [rosterAnswer(), { ...answer, category: "motor_and_fuel" }],
    );
    expect(motorClaim.confirmed).toHaveLength(0);
    expect(motorClaim.excluded).toHaveLength(1);

    const corrected = applyAnswers(
      [motor],
      [rosterAnswer(), { ...answer, category: "materials" }],
    );
    expect(corrected.confirmed).toHaveLength(1);
    expect(corrected.confirmed[0]?.category).toBe("materials");
    expect(corrected.confirmed[0]?.claimablePence).toBe(10_000);
  });

  it("reduces a claim by the private-use percentage the customer gave", () => {
    const phone = proposal(
      "vodafone",
      {
        kind: "proposed",
        category: "phone_and_internet",
        confidence: "high",
        reason: "Mobile.",
      },
      10_000,
    );
    const applied = applyWith(
      [phone],
      [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
        {
          questionId: "apportionment:vodafone",
          kind: "apportionment",
          privateUsePercent: 10,
        },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.claimablePence).toBe(9_000);
    // The reduction is RECORDED, not just applied — this is the only place that
    // knows why £10,000 of phone bills became a £9,000 claim, so it is the only
    // place that can tell the authorisation screen. Without it the screen showed
    // a £90.00 header over £100.00 of lines with nothing to reconcile them.
    expect(applied.confirmed[0]?.basis).toEqual({
      grossPence: 10_000,
      declaredSpentPence: null,
      privateUsePercent: 10,
    });
  });

  it("claims only the declared work part of a partly-personal group", () => {
    // Rich's "Some" answer: £10,200 found at builders' merchants, £7,860 of it for
    // work. The claim is the declared part, and the basis records the gross so the
    // customer can still check it against the lines they see.
    const applied = applyAnswers(
      [materials],
      [
        confirmGroup("travis perkins", true, "materials"),
        {
          questionId: questionId("group_work_amount", "travis perkins"),
          kind: "group_work_amount",
          merchantKey: "travis perkins",
          workPence: 786_000,
        },
      ],
    );
    const claim = applied.confirmed.find(
      (c) => c.proposal.group.merchantKey === "travis perkins",
    );
    expect(claim?.claimablePence).toBe(786_000);
    expect(claim?.basis?.grossPence).toBe(1_020_000);
    expect(claim?.basis?.declaredSpentPence).toBe(786_000);
  });

  it("does not treat an absent work amount as zero", () => {
    // ⚠️ Absent means PENDING. Reading it as zero would silently drop a real cost
    // while the screen showed the group as answered.
    const applied = applyAnswers(
      [materials],
      [confirmGroup("travis perkins", true, "materials")],
    );
    const claim = applied.confirmed.find(
      (c) => c.proposal.group.merchantKey === "travis perkins",
    );
    expect(claim?.claimablePence).toBe(1_020_000);
  });

  it("reduces a claim ONCE when both a declared work amount and an apportionment answer exist for the same group, choosing the declared amount", () => {
    // ⚠️ `claimFrom` would happily apply BOTH reductions in sequence — a double
    // reduction that reconciles and under-claims. The form never renders both
    // controls for one group, but nothing in the code stopped a future call
    // site supplying both, so this pins the precedence: declared wins outright,
    // and the apportionment answer is not even consulted.
    const phone = proposal(
      "vodafone",
      {
        kind: "proposed",
        category: "phone_and_internet",
        confidence: "high",
        reason: "Mobile.",
      },
      10_000,
    );
    const applied = applyWith(
      [phone],
      [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
        {
          questionId: "apportionment:vodafone",
          kind: "apportionment",
          privateUsePercent: 10,
        },
        {
          questionId: questionId("group_work_amount", "vodafone"),
          kind: "group_work_amount",
          merchantKey: "vodafone",
          workPence: 8_000,
        },
      ],
      actuals,
    );
    // NOT afterPrivateUse(8_000, 10) = 7_200 — a double reduction. The declared
    // £8,000 IS the claim.
    expect(applied.confirmed[0]?.claimablePence).toBe(8_000);
    expect(applied.confirmed[0]?.basis).toEqual({
      grossPence: 10_000,
      declaredSpentPence: 8_000,
      privateUsePercent: null,
    });
  });

  it("uses the phone percentage after a materials merchant is reclassified as phone", () => {
    const applied = applyWith(
      [materials],
      [
        confirmGroup("travis perkins", true, "phone_and_internet"),
        {
          questionId: questionId("group_work_amount", "travis perkins"),
          kind: "group_work_amount",
          merchantKey: "travis perkins",
          workPence: 200_000,
        },
        {
          questionId: questionId("apportionment", "travis perkins"),
          kind: "apportionment",
          privateUsePercent: 50,
        },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.claimablePence).toBe(510_000);
  });

  it("marks cash as an assertion, never as a document", () => {
    const cash = proposal(
      "cash withdrawal barclays",
      { kind: "unplaceable", reason: "unknown" },
      40_000,
    );
    const applied = applyWith(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "materials",
          spentPence: 30_000,
        },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.evidence).toBe("customer_assertion");
    expect(applied.confirmed[0]?.claimablePence).toBe(30_000);
    // The SAME silent mismatch as apportionment, one question away: £400 of
    // withdrawals on screen, £300 claimed in the header. `grossPence` is the
    // group total, never the declared portion.
    expect(applied.confirmed[0]?.basis).toEqual({
      grossPence: 40_000,
      declaredSpentPence: 30_000,
      privateUsePercent: null,
    });
  });

  it("claims a big plant purchase IN FULL — the cash basis, not a set-aside", () => {
    // Aaron chose the cash basis for everyone, 7 Aug 2026: "payments for tools,
    // plant and equipment are simply claimed as ordinary expenses in the year
    // they're paid, so they go into the box 20 total like any other cost — the
    // £3,000 digger is treated the same as the £30 drill."
    //
    // This test replaces one asserting the OPPOSITE ("never claims a capital
    // item"), which excluded the spend and would have dropped a £3,000 purchase
    // out of box 20 — an under-claim that reconciles perfectly against every
    // other figure on the page. Amount is deliberately large: nothing in this
    // path may branch on it.
    const digger = proposal(
      "plant hire ltd",
      {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Plant and equipment supplier.",
      },
      300_000,
    );
    const applied = applyWith(
      [digger],
      [
        {
          questionId: "confirm_batch:plant hire ltd",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
      ],
      actuals,
    );
    expect(applied.excluded).toHaveLength(0);
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.category).toBe("tools_and_equipment");
    expect(applied.confirmed[0]?.claimablePence).toBe(300_000);
  });

  it("confirms the plain happy path: accepted, no apportionment", () => {
    // This is the path almost every real transaction takes. Asserted field by
    // field, not as one deep-equal, so a drift in any single property shows up
    // as which one broke rather than "the object changed".
    const tools = proposal(
      "screwfix",
      {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Tools.",
      },
      5_000,
    );
    const applied = applyWith(
      [tools],
      [
        {
          questionId: "confirm_batch:screwfix",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.category).toBe("tools_and_equipment");
    expect(applied.confirmed[0]?.claimablePence).toBe(5_000);
    expect(applied.confirmed[0]?.evidence).toBe("document");
    // NULL, because the claim is the sum of the group's own lines. A basis here
    // would put a note on the authorisation screen explaining a reduction that
    // never happened.
    expect(applied.confirmed[0]?.basis).toBeNull();
  });

  it("excludes a never_allowable outcome without asking about it", () => {
    // Deny-list hits are stated, never asked — and must never slip into confirmed.
    const fine = proposal(
      "hmrc penalty",
      { kind: "never_allowable", matched: "HMRC penalty" },
      20_000,
    );
    const applied = applyWith([fine], [], actuals);
    expect(applied.excluded).toHaveLength(1);
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded[0]?.reason).toContain("HMRC penalty");
  });

  it("claims a corrected deny-list group", () => {
    // "payment on account" is builders'-merchant wording as well as HMRC's, so
    // the MATCH can be wrong even though the rule behind it is not. The
    // customer is the only person who knows which it was.
    const tradeAccount = proposal(
      "travis perkins",
      { kind: "never_allowable", matched: "payment on account" },
      120_00,
    );
    const applied = applyWith(
      [tradeAccount],
      [
        {
          questionId: questionId("deny_list_correction", "travis perkins"),
          kind: "deny_list_correction",
          category: "materials",
        },
      ],
      actuals,
    );
    expect(applied.excluded).toHaveLength(0);
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.category).toBe("materials");
    expect(applied.confirmed[0]?.claimablePence).toBe(120_00);
    // The classification rests entirely on the customer contradicting the deny
    // list's reading of the narrative, exactly like a rescued personal group.
    expect(applied.confirmed[0]?.evidence).toBe("customer_assertion");
  });

  it("excludes an uncorrected deny-list group, naming the phrase that matched", () => {
    const fine = proposal(
      "dvla",
      { kind: "never_allowable", matched: "parking fine" },
      60_00,
    );
    const applied = applyWith([fine], [], actuals);
    expect(applied.excluded).toHaveLength(1);
    // Verbatim, because the card shows the customer the same phrase — their
    // correction has to be informed rather than a guess at our objection.
    expect(applied.excluded[0]?.reason).toContain("parking fine");
  });

  it("keeps a corrected deny-list group excluded when they agree with the deny list", () => {
    // `null` is the expected answer and the one an untouched card submits: the
    // rule stands, and the exclusion still names the phrase that matched.
    const fine = proposal(
      "dvla",
      { kind: "never_allowable", matched: "parking fine" },
      60_00,
    );
    const applied = applyWith(
      [fine],
      [
        {
          questionId: questionId("deny_list_correction", "dvla"),
          kind: "deny_list_correction",
          category: null,
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(1);
    expect(applied.excluded[0]?.reason).toContain("parking fine");
  });

  it("asks the private-use share of a corrected deny-list group before claiming all of it", () => {
    // ⚠️ THE OVER-CLAIM GUARD. `phone_and_internet` needs apportionment
    // (config/expense-categories.ts: "around 10% is typical"), and a correction
    // is an unrestricted category choice — so without the follow-up question a
    // rescued group puts its WHOLE total on SA103S box 20 with the private
    // share never asked for. Every figure would be real and it would reconcile.
    const bill = proposal(
      "bt payment on account",
      { kind: "never_allowable", matched: "payment on account" },
      60_000,
    );
    const correction: Answer = {
      questionId: questionId("deny_list_correction", "bt payment on account"),
      kind: "deny_list_correction",
      category: "phone_and_internet",
    };

    const asked = applyWith([bill], [correction], actuals);
    expect(
      asked.outstanding.some(
        (q) =>
          q.kind === "apportionment" &&
          q.group.merchantKey === "bt payment on account",
      ),
    ).toBe(true);

    // Answered, the claim is REDUCED — asserted in pence, because the bucket
    // alone cannot fail on a 100% claim.
    const answered = applyWith(
      [bill],
      [
        correction,
        {
          questionId: questionId("apportionment", "bt payment on account"),
          kind: "apportionment",
          privateUsePercent: 10,
        },
      ],
      actuals,
    );
    expect(answered.confirmed).toHaveLength(1);
    expect(answered.confirmed[0]?.claimablePence).toBe(54_000);
    expect(answered.confirmed[0]?.basis?.privateUsePercent).toBe(10);
  });

  it("refuses a deny-list correction to motor spend under a mileage claim", () => {
    // THE REASON THIS BRANCH SHARES THE `personal` BRANCH'S TAIL. A correction
    // is an ordinary claim from here on, so it must meet the same mileage
    // double-claim guard — every motor cost is already inside a mileage claim.
    const fuel = proposal(
      "dvla",
      { kind: "never_allowable", matched: "parking fine" },
      60_00,
    );
    const applied = applyWith(
      [fuel],
      [
        {
          questionId: questionId("deny_list_correction", "dvla"),
          kind: "deny_list_correction",
          category: "motor_and_fuel",
        },
      ],
      mileage,
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(1);
    expect(applied.excluded[0]?.reason).toContain("mileage");
  });

  it("leaves an unanswered unplaceable proposal outstanding, not excluded", () => {
    // The three-bucket guard on THIS branch specifically: the bare `continue`
    // here must mean "not asked yet", never "declined".
    const mystery = proposal(
      "mystery merchant",
      { kind: "unplaceable", reason: "unknown" },
      15_000,
    );
    const applied = applyWith([mystery], [], actuals);
    expect(applied.excluded).toHaveLength(0);
    expect(applied.confirmed).toHaveLength(0);
  });

  it("confirms a place_unknown answer as an assertion for the full amount", () => {
    // The customer told us what it was; the statement did not — same evidence
    // rule as cash, for a different reason.
    const unknown = proposal(
      "mystery merchant",
      { kind: "unplaceable", reason: "unknown" },
      15_000,
    );
    const applied = applyWith(
      [unknown],
      [
        {
          questionId: "place_unknown:mystery merchant",
          kind: "place_unknown",
          category: "materials",
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.evidence).toBe("customer_assertion");
    expect(applied.confirmed[0]?.claimablePence).toBe(15_000);
  });

  it("excludes cash_withdrawal and place_unknown answers that say 'not business'", () => {
    // A subbie saying "that wasn't business" must never produce a claim, for
    // either unplaceable sub-kind.
    const cash = proposal(
      "cash withdrawal barclays",
      { kind: "unplaceable", reason: "unknown" },
      40_000,
    );
    const cashApplied = applyWith(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: null,
          spentPence: 0,
        },
      ],
      actuals,
    );
    expect(cashApplied.excluded).toHaveLength(1);
    expect(cashApplied.confirmed).toHaveLength(0);

    const unknown = proposal(
      "mystery merchant",
      { kind: "unplaceable", reason: "unknown" },
      15_000,
    );
    const unknownApplied = applyWith(
      [unknown],
      [
        {
          questionId: "place_unknown:mystery merchant",
          kind: "place_unknown",
          category: null,
        },
      ],
      actuals,
    );
    expect(unknownApplied.excluded).toHaveLength(1);
    expect(unknownApplied.confirmed).toHaveLength(0);
  });

  it("resolves confirm_group through its own question id, not confirm_batch's", () => {
    // Medium/low confidence uses a DIFFERENT question id string. A bug here
    // would silently drop every low-confidence claim.
    const paint = proposal(
      "b&q",
      {
        kind: "proposed",
        category: "materials",
        confidence: "medium",
        reason: "Materials.",
      },
      8_000,
    );
    const applied = applyWith(
      [paint],
      [
        {
          questionId: "confirm_group:b&q",
          kind: "confirm_group",
          accepted: true,
          category: null,
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.category).toBe("materials");
    expect(applied.confirmed[0]?.claimablePence).toBe(8_000);
  });

  it("lets the customer override the proposed category", () => {
    // The customer is the authority; the categoriser only proposes. Confirmed
    // must carry what they chose, not what was suggested.
    const kit = proposal(
      "toolstation",
      {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Tools.",
      },
      5_000,
    );
    const applied = applyWith(
      [kit],
      [
        {
          questionId: "confirm_batch:toolstation",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.category).toBe("materials");
  });

  it("moves selected van payments with a corrected merchant category while leaving unticked payments out", () => {
    const lines = [
      line("2025-04-12", "SHELL FUEL", 4_000),
      line("2025-05-12", "SHELL PERSONAL", 2_000),
      line("2025-06-12", "SHELL TOOLS", 1_000),
    ];
    const group: MerchantGroup = {
      merchantKey: "shell-fuel",
      exampleDescription: "SHELL FUEL",
      lines,
      totalPence: 7_000,
    };
    const proposal = asProposal({
      group,
      outcome: {
        kind: "proposed",
        category: "motor_and_fuel",
        confidence: "high",
        reason: "Fuel.",
      },
    });
    const [selected, unticked, differentCategory] = dispositionKeys(lines);
    const dispositions = new Map([
      [
        selected,
        disposition({
          lineKey: selected,
          merchantKey: group.merchantKey,
          category: "motor_and_fuel",
          decidedBy: "line",
        }),
      ],
      [
        unticked,
        disposition({
          lineKey: unticked,
          merchantKey: group.merchantKey,
          category: null,
          decidedBy: "line",
        }),
      ],
      [
        differentCategory,
        disposition({
          lineKey: differentCategory,
          merchantKey: group.merchantKey,
          category: "tools_and_equipment",
          decidedBy: "line",
        }),
      ],
    ]);
    const applied = applyAnswers(
      [proposal],
      [
        {
          questionId: "confirm_batch:shell-fuel",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      ],
      [],
      [],
      dispositions,
    );
    expect(applied.confirmed).toHaveLength(2);
    expect(
      applied.confirmed.find((claim) => claim.category === "materials")
        ?.claimablePence,
    ).toBe(4_000);
    expect(
      applied.confirmed.find(
        (claim) => claim.category === "tools_and_equipment",
      )?.claimablePence,
    ).toBe(1_000);
    expect(
      applied.confirmed.some((claim) => claim.category === "motor_and_fuel"),
    ).toBe(false);
  });

  it("excludes a cash withdrawal answered 'fuel' under a mileage lock", () => {
    // Review-caught double-claim leak: the unplaceable branch pushed straight
    // to confirmed with no mileage check at all. A subbie on mileage paying
    // cash for fuel must not get a motor_and_fuel claim alongside their
    // mileage claim.
    const cash = proposal(
      "cash withdrawal barclays",
      { kind: "unplaceable", reason: "unknown" },
      40_000,
    );
    const applied = applyWith(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 40_000,
        },
      ],
      mileage,
    );
    expect(applied.excluded).toHaveLength(1);
    expect(applied.confirmed).toHaveLength(0);
  });

  it("excludes a place_unknown answered 'fuel' under a mileage lock", () => {
    // Same leak, the other unplaceable sub-kind — the guard must cover both.
    const unknown = proposal(
      "mystery merchant",
      { kind: "unplaceable", reason: "unknown" },
      15_000,
    );
    const applied = applyWith(
      [unknown],
      [
        {
          questionId: "place_unknown:mystery merchant",
          kind: "place_unknown",
          category: "motor_and_fuel",
        },
      ],
      mileage,
    );
    expect(applied.excluded).toHaveLength(1);
    expect(applied.confirmed).toHaveLength(0);
  });

  it("excludes a confirm_batch answer that OVERRIDES the category to fuel under a mileage lock", () => {
    // The guard and the claim must test the SAME category. Guarding on the
    // PROPOSED category while filing under the ANSWERED one let a customer
    // override a non-motor merchant to motor_and_fuel and have it confirmed
    // under a mileage lock — the double-claim the lock exists to prevent,
    // reachable through POST /api/dashboard/answers, which accepts any of the
    // nine categories.
    const kit = proposal(
      "toolstation",
      {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Tools.",
      },
      5_000,
    );
    const applied = applyWith(
      [kit],
      [
        {
          questionId: "confirm_batch:toolstation",
          kind: "confirm_batch",
          accepted: true,
          category: "motor_and_fuel",
        },
      ],
      mileage,
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(1);
  });

  it("excludes a confirm_group answer that OVERRIDES the category to fuel under a mileage lock", () => {
    // Same leak on the medium/low-confidence path — one guard, both question
    // kinds, because they differ only in the question id they resolve through.
    const paint = proposal(
      "b&q",
      {
        kind: "proposed",
        category: "materials",
        confidence: "medium",
        reason: "Materials.",
      },
      8_000,
    );
    const applied = applyWith(
      [paint],
      [
        {
          questionId: "confirm_group:b&q",
          kind: "confirm_group",
          accepted: true,
          category: "motor_and_fuel",
        },
      ],
      mileage,
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(1);
  });

  it("apportions a cash withdrawal answered as an apportionable category", () => {
    // The claim must follow the same rule as the question: money the customer
    // routed into motor or phone gets their private-use percentage taken off,
    // whatever shape the transaction arrived in.
    const cash = proposal(
      "cash withdrawal barclays",
      { kind: "unplaceable", reason: "unknown" },
      40_000,
    );
    const applied = applyWith(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 30_000,
        },
        {
          questionId: "apportionment:cash withdrawal barclays",
          kind: "apportionment",
          privateUsePercent: 20,
        },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.claimablePence).toBe(24_000);
    // BOTH reductions on one claim, which is why the basis carries two nullable
    // fields rather than a two-kind union: a union would have made this case
    // unrepresentable and the screen would have explained only half the gap.
    expect(applied.confirmed[0]?.basis).toEqual({
      grossPence: 40_000,
      declaredSpentPence: 30_000,
      privateUsePercent: 20,
    });
  });

  it("ignores an apportionment answer once the category no longer needs one", () => {
    // The apportionment answer is keyed on the MERCHANT, so re-answering the
    // merchant as something that needs no percentage would otherwise keep
    // shaving that percentage off — a silent under-claim.
    const phone = proposal(
      "vodafone",
      {
        kind: "proposed",
        category: "phone_and_internet",
        confidence: "high",
        reason: "Mobile.",
      },
      10_000,
    );
    const applied = applyWith(
      [phone],
      [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
        {
          questionId: "apportionment:vodafone",
          kind: "apportionment",
          privateUsePercent: 10,
        },
      ],
      actuals,
    );
    expect(applied.confirmed[0]?.category).toBe("materials");
    expect(applied.confirmed[0]?.claimablePence).toBe(10_000);
    // And the basis follows the same gate: a stale percentage that no longer
    // applies must not be EXPLAINED either. A basis here would tell the customer
    // a share was taken off a figure that was claimed in full.
    expect(applied.confirmed[0]?.basis).toBeNull();
  });

  it("refuses to claim a group whose effective category is use of home, with an explanation", () => {
    // Same double-claim shape as mileage-plus-motor-costs. Use of home is
    // claimed from HMRC's hours-banded flat rate against the hours the customer
    // declares (`use_of_home_hours`), so the flat rate ALREADY covers this
    // spend — adding the transaction on top counts it twice, and apportioning
    // household bills is the one method Aaron explicitly declined.
    const energy = proposal(
      "british gas",
      {
        kind: "proposed",
        category: "use_of_home",
        confidence: "medium",
        reason: "Household energy.",
      },
      24_000,
    );
    const applied = applyWith(
      [energy],
      [
        {
          questionId: "confirm_group:british gas",
          kind: "confirm_group",
          accepted: true,
          category: null,
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(1);
    // Customer-readable and SPECIFIC — this reason ends up in the backup pack,
    // so it has to read as an explanation a subbie could follow.
    expect(applied.excluded[0]?.reason).toBe(
      "Household costs are not included as expenses.",
    );
  });

  it("claims a use-of-home group normally once the customer re-categorises it", () => {
    // The reason the question is still asked at all: the categoriser proposes,
    // the customer decides. A household-looking merchant that was actually
    // materials is claimable, and never asking would silently lose it.
    const merchant = proposal(
      "british gas",
      {
        kind: "proposed",
        category: "use_of_home",
        confidence: "medium",
        reason: "Household energy.",
      },
      24_000,
    );
    const applied = applyWith(
      [merchant],
      [
        {
          questionId: "confirm_group:british gas",
          kind: "confirm_group",
          accepted: true,
          category: "materials",
        },
      ],
      actuals,
    );
    expect(applied.excluded).toHaveLength(0);
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.category).toBe("materials");
    expect(applied.confirmed[0]?.claimablePence).toBe(24_000);
  });

  it("still confirms a cash-for-fuel claim under an actuals lock", () => {
    // The mileage guard's DIRECTION is load-bearing: over-correcting it (e.g.
    // dropping the `dropMotor &&` check) would silently deny every actuals
    // subbie their legitimate cash-bought-fuel claim — the same invisible
    // failure as the bug just fixed, pointing the other way.
    const cash = proposal(
      "cash withdrawal barclays",
      { kind: "unplaceable", reason: "unknown" },
      40_000,
    );
    const applied = applyWith(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 30_000,
        },
      ],
      actuals,
    );
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.claimablePence).toBe(30_000);
  });

  it("excludes a personal merchant the customer left out", () => {
    const netflix = proposal("netflix com dd", {
      kind: "personal",
      confidence: "medium",
      reason: "Streaming entertainment subscription.",
    });
    const result = applyAnswers(
      [netflix],
      [
        {
          questionId: questionId("personal_spend", "netflix com dd"),
          kind: "personal_spend",
          category: null,
        },
      ],
    );

    expect(result.confirmed).toEqual([]);
    expect(result.excluded).toEqual([
      {
        group: netflix.group,
        reason: "You told us this was personal spending.",
      },
    ]);
  });

  // Outstanding, NOT excluded. Collapsing the two would make an unasked question
  // read as a declined claim — the three-bucket rule this file exists for.
  it("leaves an unanswered personal merchant outstanding", () => {
    const result = applyAnswers(
      [
        proposal("netflix com dd", {
          kind: "personal",
          confidence: "medium",
          reason: "Streaming entertainment subscription.",
        }),
      ],
      [],
    );

    expect(result.confirmed).toEqual([]);
    expect(result.excluded).toEqual([]);
    expect(result.outstanding.some((q) => q.kind === "personal_spend")).toBe(
      true,
    );
  });

  // The classification rests on the customer contradicting our reading of the
  // merchant, so it is an assertion even though a bank line exists.
  it("claims a rescued personal merchant as a customer assertion", () => {
    const result = applyAnswers(
      [
        proposal("amazon", {
          kind: "personal",
          confidence: "medium",
          reason: "General online retailer.",
        }),
      ],
      [
        {
          questionId: questionId("personal_spend", "amazon"),
          kind: "personal_spend",
          category: "tools_and_equipment",
        },
      ],
    );

    expect(result.excluded).toEqual([]);
    expect(result.confirmed).toHaveLength(1);
    expect(result.confirmed[0]).toMatchObject({
      category: "tools_and_equipment",
      claimablePence: 10_000,
      evidence: "customer_assertion",
    });
  });
});

/**
 * The two-vehicle cases, which the per-person lock could not represent at all.
 *
 * gov.uk: "You do not have to use flat rates for all your vehicles." So a subbie
 * may run mileage on one and actual costs on another at the same time, and the
 * motor spend has to be split between them.
 */
describe("applyAnswers with more than one vehicle", () => {
  const mixed: Answer[] = [
    rosterAnswer(VAN, CAR),
    methodAnswer(VAN, "mileage"),
    methodAnswer(CAR, "actuals"),
  ];
  const accepted: Answer = {
    questionId: "confirm_batch:shell",
    kind: "confirm_batch",
    accepted: true,
    category: null,
  };

  it("leaves motor spend OUTSTANDING while nobody has said which vehicle it was for", () => {
    expect(
      applyCurrentAnswers([motor], [...mixed, accepted]).outstanding[0]?.kind,
    ).toBe("vehicle_roster");
    // Neither claimed nor excluded. Claiming it would claim spend the mileage
    // rate already covers; excluding it would silently lose a real cost on the
    // actuals car. The customer is the only one who can say which.
    const applied = applyAnswers([motor], [...mixed, accepted]);
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(0);
    expect(
      applied.outstanding.some(
        (q) =>
          q.kind === "vehicle_attribution" && q.group.merchantKey === "shell",
      ),
    ).toBe(true);
  });

  /**
   * ⛔ THE OVERLAP THE UNATTRIBUTED HOLD USED TO SWALLOW. The hold sits ABOVE
   * the decline exclusion, so a declined-AND-unattributed group took the hold's
   * "still line-editable" branch and `continue`d before the decline was
   * considered. `questions.ts` gates `pushAttribution` on `accepted &&`, so a
   * declined group pushes NO question either: `outstanding` can be empty, a
   * figure is on screen, and a per-line edit would be written and read by
   * nothing. The ledger and the write route both read this set, so closing it
   * here closes both ends at once.
   */
  it("reports a DECLINED unattributed motor group as NOT line-editable", () => {
    const declined: Answer = {
      questionId: "confirm_batch:shell",
      kind: "confirm_batch",
      accepted: false,
      category: null,
    };
    const applied = applyAnswers([motor], [...mixed, declined]);
    expect(applied.lineEditableMerchantKeys.has("shell")).toBe(false);
    // ⚠️ AND IT STILL TAKES THE HOLD'S BUCKETING, unchanged: the guards were
    // NOT reordered, so the group lands in neither bucket exactly as before.
    // Only the editability flag moved.
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(0);
  });

  // The other side of the same line: an ACCEPTED unattributed group is a hold,
  // not a refusal, so a per-line decision on it is read the moment the vehicle
  // is named.
  it("reports an ACCEPTED unattributed motor group as still line-editable", () => {
    const applied = applyAnswers([motor], [...mixed, accepted]);
    expect(applied.lineEditableMerchantKeys.has("shell")).toBe(true);
  });

  it("asks which vehicle a corrected deny-list motor group belongs to", () => {
    // ⚠️ THE THIRD-BUCKET GUARD for this branch. `motorDisposition` returns
    // "unattributed" whenever the vehicles disagree on method and nothing names
    // one, and `claimRescuedGroup` returns early on it — which is safe ONLY
    // because the attribution question is asked. Skip that and the group is
    // invisible in all three buckets with no reason given, the failure mode
    // this module's own header exists to prevent.
    const charge = proposal(
      "tfl congestion charge penalty",
      { kind: "never_allowable", matched: "congestion charge penalty" },
      15_000,
    );
    const applied = applyAnswers(
      [charge],
      [
        ...mixed,
        {
          questionId: questionId(
            "deny_list_correction",
            "tfl congestion charge penalty",
          ),
          kind: "deny_list_correction",
          category: "motor_and_fuel",
        },
      ],
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(0);
    expect(
      applied.outstanding.some(
        (q) =>
          q.kind === "vehicle_attribution" &&
          q.group.merchantKey === "tfl congestion charge penalty",
      ),
    ).toBe(true);
  });

  it("claims the spend once it is attributed to the ACTUALS vehicle", () => {
    const applied = applyAnswers(
      [motor],
      [
        ...mixed,
        accepted,
        {
          questionId: "vehicle_attribution:shell",
          kind: "vehicle_attribution",
          vehicleId: CAR.id,
        },
      ],
    );
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.confirmed[0]?.category).toBe("motor_and_fuel");
  });

  it("drops the spend once it is attributed to the MILEAGE vehicle", () => {
    const applied = applyAnswers(
      [motor],
      [
        ...mixed,
        accepted,
        {
          questionId: "vehicle_attribution:shell",
          kind: "vehicle_attribution",
          vehicleId: VAN.id,
        },
      ],
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded[0]?.reason).toContain("mileage");
  });

  it("never asks which vehicle when BOTH are on actual costs", () => {
    // Attribution cannot change the outcome when the methods agree, so asking
    // would be pure friction — and a screen a one-van subbie must never see.
    const applied = applyAnswers(
      [motor],
      [
        rosterAnswer(VAN, CAR),
        methodAnswer(VAN, "actuals"),
        methodAnswer(CAR, "actuals"),
        accepted,
      ],
    );
    expect(applied.confirmed).toHaveLength(1);
    expect(
      applied.outstanding.some((q) => q.kind === "vehicle_attribution"),
    ).toBe(false);
  });

  it("drops motor spend for both when BOTH vehicles are on mileage", () => {
    const applied = applyAnswers(
      [motor],
      [
        rosterAnswer(VAN, CAR),
        methodAnswer(VAN, "mileage"),
        methodAnswer(CAR, "mileage"),
        accepted,
      ],
    );
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(1);
  });

  it("ignores a method answer for a vehicle no longer on the roster", () => {
    // A van sold and dropped from this year's roster must not make the case look
    // mixed-method — that would raise an attribution question listing a vehicle
    // the customer no longer has.
    const applied = applyAnswers(
      [motor],
      [
        rosterAnswer(CAR),
        methodAnswer(CAR, "actuals"),
        methodAnswer(VAN, "mileage"), // stale: VAN is not on this year's roster
        accepted,
      ],
    );
    expect(applied.confirmed).toHaveLength(1);
    expect(
      applied.outstanding.some((q) => q.kind === "vehicle_attribution"),
    ).toBe(false);
  });
});

/**
 * The per-line disposition path.
 *
 * ⚠️ PERCENTAGES HERE ARE ASYMMETRIC ON PURPOSE (70/30, never 50/50). A 50%
 * work share is its own inversion, so a transposed work/private figure — the
 * exact defect `lib/expense-form/percent.ts` exists to prevent — passes a
 * 50/50 test unnoticed.
 */
describe("applyAnswers with dispositions", () => {
  /** The group answer every disposition test below hangs off. */
  const ACCEPTED: Answer = {
    questionId: "confirm_batch:screwfix",
    kind: "confirm_batch",
    accepted: true,
    category: "materials",
  };

  /** Every line of `g` decided as `materials` by a whole-group (bulk) gesture. */
  function bulkMaterials(g: MerchantGroup) {
    const keys = dispositionKeys(g.lines);
    return new Map(
      keys.map((k) => [
        k,
        disposition({ lineKey: k, category: "materials", decidedBy: "bulk" }),
      ]),
    );
  }

  it("is byte-identical to today when the map is empty", () => {
    const before = applyAnswers(specimenProposals(), specimenAnswers());
    const after = applyAnswers(
      specimenProposals(),
      specimenAnswers(),
      [],
      [],
      new Map(),
    );
    expect(after).toEqual(before);
  });

  it("claims a corrected line under ITS OWN category, not the group's", () => {
    const g = group(THREE); // 4820 + 1200 + 31000
    const keys = dispositionKeys(g.lines);
    const all = bulkMaterials(g);
    all.set(
      keys[2],
      disposition({ lineKey: keys[2], category: "phone_and_internet" }),
    );

    const { confirmed } = applyAnswers(
      [proposalFor(g)],
      [ACCEPTED],
      [],
      [],
      all,
    );
    const phone = confirmed.find((c) => c.category === "phone_and_internet");
    expect(phone?.claimablePence).toBe(31000);
  });

  it("leaves a group's other lines under the group's answer", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const all = bulkMaterials(g);
    all.set(
      keys[2],
      disposition({ lineKey: keys[2], category: "phone_and_internet" }),
    );

    const { confirmed } = applyAnswers(
      [proposalFor(g)],
      [ACCEPTED],
      [],
      [],
      all,
    );
    const materials = confirmed.find((c) => c.category === "materials");
    expect(materials?.claimablePence).toBe(6020); // 4820 + 1200
  });

  it("drops a line the customer marked not-for-business from `confirmed` entirely", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const all = bulkMaterials(g);
    all.set(keys[2], disposition({ lineKey: keys[2], category: null }));

    const { confirmed } = applyAnswers(
      [proposalFor(g)],
      [ACCEPTED],
      [],
      [],
      all,
    );
    const total = confirmed.reduce((t, c) => t + c.claimablePence, 0);
    expect(total).toBe(6020);
    expect(confirmed.some((c) => c.claimablePence === 31000)).toBe(false);
  });

  it("applies a line's OWN work-use share, not the group's apportionment answer", () => {
    // 70% work on the corrected line, 100% on the other two. Asymmetric so an
    // inverted work/private read would show up as 9,300 rather than 21,700.
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const all = bulkMaterials(g);
    all.set(
      keys[2],
      disposition({
        lineKey: keys[2],
        category: "phone_and_internet",
        workUsePercent: 70,
      }),
    );

    const { confirmed } = applyAnswers(
      [proposalFor(g)],
      [ACCEPTED],
      [],
      [],
      all,
    );
    const phone = confirmed.find((c) => c.category === "phone_and_internet");
    expect(phone?.claimablePence).toBe(21700); // 31000 × 70%
    expect(phone?.basis?.privateUsePercent).toBe(30);
  });

  it("keeps the VEHICLE branch on live_question_answers even when dispositions exist", () => {
    // The specimen's van is held by a missing `motor_method` answer. Handing
    // applyAnswers a non-empty disposition map for an UNRELATED merchant key
    // must not change that: vehicle questions are per-vehicle, have no group to
    // go stale against, and are not this change's business.
    const unrelated = new Map([
      [
        "some-key",
        disposition({ lineKey: "some-key", merchantKey: "screwfix" }),
      ],
    ]);
    const before = applyAnswers(specimenProposals(), specimenAnswers());
    const after = applyAnswers(
      specimenProposals(),
      specimenAnswers(),
      [],
      [],
      unrelated,
    );
    // ALL THREE BUCKETS, not just `outstanding`. Asserting only the question set
    // would miss a disposition map that left the questions alone while quietly
    // changing what the van claimed, which is the half that moves money.
    expect(after.outstanding).toEqual(before.outstanding);
    expect(after.confirmed).toEqual(before.confirmed);
    expect(after.excluded).toEqual(before.excluded);
  });

  // ── The double claim these tests exist to make impossible ──────────────────

  /** A fuel merchant with real lines, so dispositions can be keyed onto them. */
  const FUEL_LINES = [
    line("2025-04-12", "SHELL 8841", 7350),
    line("2025-05-19", "SHELL 8841", 6180),
  ];
  const fuelGroup: MerchantGroup = {
    merchantKey: "shell",
    exampleDescription: "SHELL 8841",
    lines: FUEL_LINES,
    totalPence: 13530,
  };
  const fuelProposal = asProposal({
    group: fuelGroup,
    outcome: {
      kind: "proposed",
      category: "motor_and_fuel",
      confidence: "high",
      reason: "Fuel.",
    },
  });
  const acceptFuel: Answer = {
    questionId: "confirm_batch:shell",
    kind: "confirm_batch",
    accepted: true,
    category: "motor_and_fuel",
  };

  it("⛔ claims NO actual fuel cost for a van on mileage, dispositions or not", () => {
    // THE DOUBLE CLAIM THIS WHOLE TASK IS GUARDED AGAINST. The Task 6 fan-out
    // sets `exclusionReason` from the group ANSWER's own kind only, so it
    // cannot see the method lock: these dispositions carry a real category and
    // a null exclusion reason for spend that is already inside the mileage
    // claim. Routing them to a claim would put actual fuel costs on the return
    // on top of 45p a mile for the same van — every figure real, the
    // arithmetic reconciling perfectly, the return wrong.
    const all = new Map(
      dispositionKeys(FUEL_LINES).map((k) => [
        k,
        disposition({
          lineKey: k,
          merchantKey: "shell",
          category: "motor_and_fuel",
          decidedBy: "bulk",
        }),
      ]),
    );

    const applied = applyAnswers(
      [fuelProposal],
      [rosterAnswer(VAN), methodAnswer(VAN, "mileage"), acceptFuel],
      [],
      [],
      all,
    );

    // Assert the ABSENCE, not a total: a zero total would also pass if the
    // claim were merely apportioned down to nothing.
    expect(applied.confirmed.some((c) => c.category === "motor_and_fuel")).toBe(
      false,
    );
    expect(applied.confirmed).toHaveLength(0);
    // And it is EXCLUDED rather than left outstanding — questions.ts stops
    // asking about motor spend once mileage is locked, so a merely-unanswered
    // group would be invisible in all three buckets.
    expect(applied.excluded).toHaveLength(1);
    expect(applied.excluded[0]?.reason).toBe(
      "Excluded: mileage was claimed instead.",
    );
  });

  it("⛔ refuses a line RE-CATEGORISED into motor spend under a mileage lock", () => {
    // The same double claim by the other door: the GROUP is materials, so every
    // group-level guard passes, and one line is corrected to motor_and_fuel
    // inside it. The case-level mileage refusal has to be re-checked against the
    // claim's own category, or a fuel receipt bought at a builders' merchant is
    // claimed on top of the mileage rate.
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const all = bulkMaterials(g);
    all.set(
      keys[2],
      disposition({ lineKey: keys[2], category: "motor_and_fuel" }),
    );

    const applied = applyAnswers(
      [proposalFor(g)],
      [rosterAnswer(VAN), methodAnswer(VAN, "mileage"), ACCEPTED],
      [],
      [],
      all,
    );

    expect(applied.confirmed.some((c) => c.category === "motor_and_fuel")).toBe(
      false,
    );
    // The rest of the group is untouched — the refusal is per claim, not per group.
    expect(
      applied.confirmed.find((c) => c.category === "materials")?.claimablePence,
    ).toBe(6020);
    // RECORDED, not silently dropped: the refusal reaches the backup pack.
    expect(applied.excluded).toEqual([
      { group: g, reason: "Excluded: mileage was claimed instead." },
    ]);
    // ⚠️ AND THE SURVIVING CLAIM STILL REACHES THE RETURN. `cardStatusFor`
    // checks claims BEFORE excluded (status.ts:135 vs 153), so recording the
    // refusal does not hide the £60.20 — this is the assertion that pins the
    // ordering the code comment now relies on.
    expect(
      cardStatusFor({
        merchantKeys: ["screwfix"],
        vehicleId: null,
        outstanding: applied.outstanding,
        confirmed: applied.confirmed,
        excluded: applied.excluded,
        reviewReasons: [],
      }),
    ).toMatchObject({ status: "ready_for_draft", claimablePence: 6020 });
  });

  it("⛔ keeps a PARTLY refused group's controls, not only its figure", () => {
    // S3. The same shape as the test above — materials group, the £310 line
    // corrected to motor spend, the one van on mileage — so the group lands in
    // BOTH of `applyAnswers`' buckets: £60.20 claimed, one cluster refused.
    // `cardStatusFor` reports `ready_for_draft` with the surviving figure, so
    // the card has to keep the controls that produced it.
    //
    // ⛔ IT DID NOT. Reading `excludedByApply` alone, `exclusionReasonFor`
    // called this `claimed_elsewhere`, for which `fieldsFor` deliberately
    // returns NO fields (nothing to correct on a double-claim refusal). The
    // subbie saw a live figure with nothing on the card to change, which reads
    // as a card-layer bug rather than the per-line refusal it is.
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const all = bulkMaterials(g);
    all.set(
      keys[2],
      disposition({ lineKey: keys[2], category: "motor_and_fuel" }),
    );

    const applied = applyAnswers(
      [proposalFor(g)],
      [rosterAnswer(VAN), methodAnswer(VAN, "mileage"), ACCEPTED],
      [],
      [],
      all,
    );

    // The two facts the card layer reads, derived exactly as `build.ts` derives
    // them rather than asserted by hand.
    const excludedByApply = applied.excluded.some(
      (e) => e.group.merchantKey === "screwfix",
    );
    const claimedByApply = applied.confirmed.some(
      (c) => c.proposal.group.merchantKey === "screwfix",
    );
    expect(excludedByApply).toBe(true);
    expect(claimedByApply).toBe(true);

    expect(
      cardStatusFor({
        merchantKeys: ["screwfix"],
        vehicleId: null,
        outstanding: applied.outstanding,
        confirmed: applied.confirmed,
        excluded: applied.excluded,
        reviewReasons: [],
      }),
    ).toMatchObject({ status: "ready_for_draft", claimablePence: 6020 });

    // A partly refused group is CLAIMABLE, which is what null means here.
    const reason = exclusionReasonFor(
      proposalFor(g).outcome,
      ACCEPTED,
      false,
      excludedByApply,
      claimedByApply,
    );
    expect(reason).toBeNull();

    const fieldContext = {
      presentation: "tools_materials" as const,
      merchantKey: "screwfix",
      merchants: [g.exampleDescription],
      statementTotalPence: g.totalPence,
      vehicleId: null,
      vehicleKind: null,
      arrangementEstablished: false,
      answers: new Map(),
      confirmQuestionId: "confirm_batch:screwfix",
      rescued: false,
    };
    // The confirm choice AND the work-amount box, i.e. the ordinary controls
    // this card would carry if nothing had been refused at all.
    expect(
      fieldsFor({ ...fieldContext, exclusionReason: reason }).map((f) => f.id),
    ).toEqual(["business_use", "work_amount_minor"]);

    // THE CONTRAST THAT MAKES THE ASSERTION ABOVE MEAN SOMETHING: a group with
    // no surviving claim is still `claimed_elsewhere`, and still gets no
    // control. Without this, a `fieldsFor` that had simply stopped honouring the
    // reason would pass the test above.
    expect(
      exclusionReasonFor(proposalFor(g).outcome, ACCEPTED, false, true, false),
    ).toBe("claimed_elsewhere");
    expect(
      fieldsFor({ ...fieldContext, exclusionReason: "claimed_elsewhere" }),
    ).toEqual([]);
  });

  it("⛔ records a FULLY refused group as excluded, with no phantom question", () => {
    // Every line re-categorised into use of home, so every cluster is refused
    // and the group produces no claim at all. Dropping them silently left
    // `cardStatusFor` falling through to `needs_answer` with an EMPTY
    // `outstandingQuestionIds` — a card demanding an answer to a question
    // nothing will ever ask — and left the exclusion out of the backup pack.
    const g = group(THREE);
    const all = new Map(
      dispositionKeys(g.lines).map((k) => [
        k,
        disposition({ lineKey: k, category: "use_of_home", decidedBy: "bulk" }),
      ]),
    );

    const applied = applyAnswers([proposalFor(g)], [ACCEPTED], [], [], all);

    expect(applied.confirmed).toHaveLength(0);
    // ONE entry, not three: three refused lines sharing a reason are one fact
    // about the group, and this list is rendered verbatim to the customer.
    expect(applied.excluded).toHaveLength(1);
    expect(applied.excluded[0]?.reason).toBe(
      "Household costs are not included as expenses.",
    );

    const status = cardStatusFor({
      merchantKeys: ["screwfix"],
      vehicleId: null,
      outstanding: applied.outstanding,
      confirmed: applied.confirmed,
      excluded: applied.excluded,
      reviewReasons: [],
    });
    expect(status.status).toBe("excluded");
    expect(status.outstandingQuestionIds).toEqual([]);
  });

  it("⛔ records a group whose lines are ALL excluded, with no phantom question", () => {
    // THE SIBLING OF THE FULLY-REFUSED TEST ABOVE, REACHED BY A DIFFERENT ROUTE.
    // There, every cluster is refused by a case-level rule (use of home), so the
    // clusters exist and carry a reason. Here the subbie has marked every payment
    // at this merchant "not for the business", so there are NO clusters at all:
    // `claimsFromResolvedLines` drops a null-category line, and a group that
    // pushes into neither bucket falls through `cardStatusFor`'s whole order to
    // `needs_answer` with an EMPTY `outstandingQuestionIds` — a card demanding an
    // answer to a question nothing will ever ask, since the group's own
    // confirmation is already answered.
    //
    // ⚠️ UNREACHABLE UNDER THE OLD ALL-OR-NOTHING GATE, and ordinary under the
    // per-line control: "none of these were for work" is a thing a subbie does.
    const g = group(THREE);
    const all = new Map(
      dispositionKeys(g.lines).map((k) => [
        k,
        disposition({ lineKey: k, category: null, decidedBy: "line" }),
      ]),
    );

    const applied = applyAnswers([proposalFor(g)], [ACCEPTED], [], [], all);

    expect(applied.confirmed).toHaveLength(0);
    // ONE entry, and an honest one: these lines were not disallowed and were not
    // misread, the customer left them out.
    expect(applied.excluded).toHaveLength(1);
    expect(applied.excluded[0]?.reason).toBe(
      "You told us none of these payments were for the business.",
    );

    const status = cardStatusFor({
      merchantKeys: ["screwfix"],
      vehicleId: null,
      outstanding: applied.outstanding,
      confirmed: applied.confirmed,
      excluded: applied.excluded,
      reviewReasons: [],
    });
    expect(status.status).toBe("excluded");
    expect(status.outstandingQuestionIds).toEqual([]);
    // ⚠️ AND THE EMPTY LIST IS EMPTY FOR A REASON, NOT BY ACCIDENT. Nothing is
    // asking about this merchant at all, which is what makes "excluded" the
    // truthful status rather than a badge hiding an unanswered question.
    expect(
      applied.outstanding.some(
        (q) => "group" in q && q.group.merchantKey === "screwfix",
      ),
    ).toBe(false);
  });

  it("leaves an UNATTRIBUTED motor line outstanding, and ASKS which vehicle", () => {
    // Mixed methods (one van on mileage, one on actuals) and no
    // `vehicle_attribution` answer, so no bank line says which vehicle the
    // corrected line belongs to. Excluding it would answer a question the
    // customer is still being asked; claiming it might claim spend sitting under
    // the mileage van. It stays in neither bucket, exactly as the group path
    // treats the same case.
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const all = bulkMaterials(g);
    all.set(
      keys[2],
      disposition({ lineKey: keys[2], category: "motor_and_fuel" }),
    );

    const applied = applyAnswers(
      [proposalFor(g)],
      [
        rosterAnswer(VAN, CAR),
        methodAnswer(VAN, "mileage"),
        methodAnswer(CAR, "actuals"),
        ACCEPTED,
      ],
      [],
      [],
      all,
    );

    expect(applied.confirmed.some((c) => c.category === "motor_and_fuel")).toBe(
      false,
    );
    expect(applied.excluded).toHaveLength(0);
    expect(
      applied.confirmed.find((c) => c.category === "materials")?.claimablePence,
    ).toBe(6020);
    // ⛔⛔ AND SOMETHING IS ASKING — THE GAP IS CLOSED (Task 10A). This assertion
    // was written INVERTED, asserting the ABSENCE of this question, to pin a
    // real hole rather than let a reader assume a safety net that was not there:
    // `buildQuestions` computed `motorDisposed` from the GROUP's effective
    // category, this group is materials, and only a group whose OWN category was
    // `motor_and_fuel` reached `pushAttribution`. So a line re-categorised into
    // motor spend inside a non-motor group was neither claimed, nor excluded,
    // nor outstanding: money disappeared and nobody was asked why.
    //
    // `buildQuestions` now takes the disposition map and asks when ANY LINE of a
    // group is motor spend (`anyLineIsMotorSpend`, questions.ts), so "neither
    // bucket" means "we are still asking" on this path exactly as it does on the
    // group path. That is what makes `apply.ts`'s per-cluster `unattributed`
    // early return safe rather than a silent drop.
    expect(
      applied.outstanding.some(
        (q) =>
          q.kind === "vehicle_attribution" &&
          "group" in q &&
          q.group.merchantKey === "screwfix",
      ),
    ).toBe(true);
  });

  it("⛔ refuses a line RE-CATEGORISED into use of home", () => {
    // Use of home is claimed from HMRC's hours-banded flat rate, which already
    // covers this spend; adding the transaction counts it twice.
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const all = bulkMaterials(g);
    all.set(
      keys[2],
      disposition({ lineKey: keys[2], category: "use_of_home" }),
    );

    const { confirmed } = applyAnswers(
      [proposalFor(g)],
      [ACCEPTED],
      [],
      [],
      all,
    );
    expect(confirmed.some((c) => c.category === "use_of_home")).toBe(false);
    expect(
      confirmed.find((c) => c.category === "materials")?.claimablePence,
    ).toBe(6020);
  });

  // ── The two fall-back conditions, one per error direction ──────────────────

  it("falls back to the group path when none of THIS group's lines are decided", () => {
    // A re-parse reshapes a group and none of the stored line keys survive. The
    // disposition path would find every line undecided, emit no cluster, and
    // silently claim nothing for a group the customer accepted — a pure
    // under-claim with a perfectly normal-looking screen. Falling back keeps
    // today's figure.
    const g = group(THREE);
    const stale = new Map([
      [
        "stale-key",
        disposition({ lineKey: "stale-key", category: "materials" }),
      ],
    ]);

    const { confirmed } = applyAnswers(
      [proposalFor(g)],
      [ACCEPTED],
      [],
      [],
      stale,
    );
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]?.claimablePence).toBe(37020); // the whole group total
  });

  it("⛔ does NOT claim a line decided not-for-business beside an undecided one", () => {
    // S1, and the reason this task had to land before the per-line control.
    // Line 1 (£48.20) is decided as materials, line 3 (£310.00) is marked "not
    // for the business", and line 2 (£12.00) is a payment nobody has decided
    // yet — a later statement, or a line the subbie simply has not reached.
    //
    // ⛔ THE OLD GATE CLAIMED THE EXCLUDED £310. "Every line decided" failed on
    // line 2, which sent the whole group back to the group path, and that path
    // ignores the lines entirely: it claimed all £370.20 under the group's own
    // answer. Every figure on the screen stayed correct and the return was
    // wrong, in the direction HMRC cares about.
    //
    // ⚠️ THE THREE AMOUNTS ARE ASYMMETRIC ON PURPOSE. With equal lines an
    // implementation that dropped the WRONG one would pass.
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const partial = new Map([
      [
        keys[0],
        disposition({
          lineKey: keys[0],
          category: "materials",
          decidedBy: "bulk",
        }),
      ],
      [
        keys[2],
        disposition({ lineKey: keys[2], category: null, decidedBy: "line" }),
      ],
    ]);

    const { confirmed } = applyAnswers(
      [proposalFor(g)],
      [ACCEPTED],
      [],
      [],
      partial,
    );

    // 4820 decided + 1200 inherited from the group's own answer. Not 37020 (the
    // old over-claim), and not 4820 either (dropping the undecided line, which
    // is the opposite error).
    expect(confirmed.reduce((t, c) => t + c.claimablePence, 0)).toBe(6020);
    expect(
      confirmed.find((c) => c.category === "materials")?.claimablePence,
    ).toBe(6020);
    // Asserted as an ABSENCE as well as a total: a cluster carrying the excluded
    // line would have to show up somewhere, and a total alone could be reached
    // by a coincidence of apportionment.
    expect(confirmed.some((c) => c.claimablePence === 31000)).toBe(false);
    expect(confirmed.some((c) => c.claimablePence === 37020)).toBe(false);
  });

  it("⛔ does not drop a NEWLY UPLOADED line from a part-decided group", () => {
    // THE MIDPOINT. A later statement adds a fourth payment to a merchant the
    // subbie already answered: the first three lines carry dispositions, the new
    // one does not. `claimsFromResolvedLines` drops an undecided line — rightly,
    // nobody has accepted it — so taking the disposition path naively would make
    // the £99 vanish from the claim with nothing on screen to say so.
    //
    // ⚠️ THE MECHANISM CHANGED IN TASK 10A AND THE FIGURE DID NOT. This used to
    // be protected by an "every line decided" gate that sent the whole group
    // back to the group path; that gate also re-claimed any line the customer
    // had EXCLUDED, which is why it had to go. Now `reconcileGroupLines` fills
    // the undecided line in from the group's own answer instead, so the new
    // spend is still claimed and a decided exclusion is still honoured.
    const grown = group([...THREE, line("2025-07-08", "SCREWFIX 402", 9900)]);
    const partial = new Map(
      dispositionKeys(THREE).map((k) => [
        k,
        disposition({ lineKey: k, category: "materials", decidedBy: "bulk" }),
      ]),
    );

    const { confirmed } = applyAnswers(
      [proposalFor(grown)],
      [ACCEPTED],
      [],
      [],
      partial,
    );
    expect(confirmed).toHaveLength(1);
    // 4820 + 1200 + 31000 + 9900. The silent-drop figure would be 37020.
    expect(confirmed[0]?.claimablePence).toBe(46920);
  });

  // ── The over-claim guard: a group-level reduction the rows do not carry ─────

  /** A phone merchant, whose category is one that needs an apportionment. */
  const PHONE_LINES = [
    line("2025-04-14", "VODAFONE LTD", 4820),
    line("2025-05-14", "VODAFONE LTD", 1200),
    line("2025-06-14", "VODAFONE LTD", 31000),
  ];
  const phoneGroup: MerchantGroup = {
    merchantKey: "vodafone",
    exampleDescription: "VODAFONE LTD",
    lines: PHONE_LINES,
    totalPence: 37020,
  };
  const phoneProposal = asProposal({
    group: phoneGroup,
    outcome: {
      kind: "proposed",
      category: "phone_and_internet",
      confidence: "high",
      reason: "Mobile bill.",
    },
  });
  const acceptPhone: Answer = {
    questionId: "confirm_batch:vodafone",
    kind: "confirm_batch",
    accepted: true,
    category: "phone_and_internet",
  };
  /** 30% private ⇒ 70% work. Asymmetric: inverted this would be 30, not 70. */
  const apportionPhone: Answer = {
    questionId: "apportionment:vodafone",
    kind: "apportionment",
    privateUsePercent: 30,
  };

  it("⛔ caps the rows at the group share when an APPORTIONMENT is not carried", () => {
    // The customer said 70% work. The rows still say 100% — the fan-out was
    // missing, partial, or predates the answer. Trusting the rows here claims the
    // full 37020 where the group's own answer claims 25914: an over-claim on a
    // real return, every figure real and the arithmetic reconciling.
    //
    // ⚠️ IT USED TO REFUSE THE WHOLE PATH; SINCE TASK 10A IT CAPS EACH LINE AT
    // THE GROUP'S SHARE. Same figure, and the reason for the change is what the
    // refusal ALSO did: it discarded every per-line category correction and
    // re-claimed every per-line exclusion in the group. Capping touches only the
    // share, which is the only thing that was wrong.
    const all = new Map(
      dispositionKeys(PHONE_LINES).map((k) => [
        k,
        disposition({
          lineKey: k,
          merchantKey: "vodafone",
          category: "phone_and_internet",
          workUsePercent: 100,
          decidedBy: "bulk",
        }),
      ]),
    );

    const { confirmed } = applyAnswers(
      [phoneProposal],
      [acceptPhone, apportionPhone],
      [],
      [],
      all,
    );
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]?.claimablePence).toBe(25914); // 37020 × 70%
    expect(confirmed[0]?.claimablePence).not.toBe(37020);
    expect(confirmed[0]?.basis?.privateUsePercent).toBe(30);
  });

  it("⛔ keeps a per-line CATEGORY correction when the share is not carried", () => {
    // S1's sibling, and the half the old refusal got wrong quietly. The rows say
    // 100% work where the customer's apportionment says 70, so the SHARE cannot
    // be trusted — but the CATEGORY on line 3 can: the subbie moved that £310
    // payment to materials. The whole-group refusal threw both away and re-filed
    // all £370.20 as phone spend at 70%, so the correction vanished with nothing
    // on screen to say so. Two different facts; only one of them was wrong.
    const keys = dispositionKeys(PHONE_LINES);
    const all = new Map(
      keys.map((k) => [
        k,
        disposition({
          lineKey: k,
          merchantKey: "vodafone",
          category: "phone_and_internet",
          workUsePercent: 100,
          decidedBy: "bulk",
        }),
      ]),
    );
    all.set(
      keys[2],
      disposition({
        lineKey: keys[2],
        merchantKey: "vodafone",
        category: "materials",
        workUsePercent: 100,
        // ⚠️ `"bulk"` DELIBERATELY, so this test asks ONE question: does the
        // CATEGORY survive a share that cannot be trusted? A `"line"` row is
        // exempt from the cap entirely (see the paired test below), which would
        // make a passing figure here prove nothing about the category.
        decidedBy: "bulk",
      }),
    );

    const { confirmed } = applyAnswers(
      [phoneProposal],
      [acceptPhone, apportionPhone],
      [],
      [],
      all,
    );

    // 70%, not the rows' 100%: the stale share is still capped at what the
    // customer declared, so the over-claim guard has not been traded away.
    expect(
      confirmed.find((c) => c.category === "phone_and_internet")
        ?.claimablePence,
    ).toBe(4214); // (4820 + 1200) × 70%
    // AND the correction survives. The discard produced a single 25,914p phone
    // claim and no materials claim at all.
    expect(
      confirmed.find((c) => c.category === "materials")?.claimablePence,
    ).toBe(21700); // 31000 × 70%
    expect(confirmed).toHaveLength(2);
  });

  it("⛔ caps a stale BULK row at the group's share but never a deliberate LINE one", () => {
    // THE PAIR, IN ONE GROUP, BECAUSE THE CONTRAST IS THE BEHAVIOUR. The cap
    // exists for a row the whole-group fan-out wrote and never rewrote, which is
    // always `decidedBy: "bulk"`. A `"line"` row is the opposite: a subbie in the
    // ledger saying "this ONE payment was 90% for work" when the group answer
    // said 70. Capping that to 70 is a silent UNDER-claim of the customer's own
    // deliberate statement — the same loss this task removed from the other
    // direction, arriving from this one.
    //
    // ⚠️ THREE DISTINCT SHARES (70 group / 100 stale / 90 deliberate), none of
    // them 50 and none of them each other's complement. An inverted read would
    // produce 30 and 10, and a cap that ignored `source` would produce 21,700 for
    // the third line — all three are excluded by the assertions below.
    const keys = dispositionKeys(PHONE_LINES);
    const all = new Map(
      keys.slice(0, 2).map((k) => [
        k,
        disposition({
          lineKey: k,
          merchantKey: "vodafone",
          category: "phone_and_internet",
          workUsePercent: 100, // stale: the fan-out never carried the 70
          decidedBy: "bulk",
        }),
      ]),
    );
    all.set(
      keys[2],
      disposition({
        lineKey: keys[2],
        merchantKey: "vodafone",
        category: "phone_and_internet",
        workUsePercent: 90, // deliberate, and ABOVE the group's 70
        decidedBy: "line",
      }),
    );

    const { confirmed } = applyAnswers(
      [phoneProposal],
      [acceptPhone, apportionPhone],
      [],
      [],
      all,
    );

    // Two clusters, same category, different share — which is exactly what
    // `claimsFromResolvedLines` clusters on.
    expect(confirmed).toHaveLength(2);
    // The bulk rows ARE capped: (4820 + 1200) × 70%, not × 100%.
    expect(confirmed.some((c) => c.claimablePence === 4214)).toBe(true);
    expect(confirmed.some((c) => c.claimablePence === 6020)).toBe(false);
    // The line row is NOT capped: 31000 × 90%.
    expect(confirmed.some((c) => c.claimablePence === 27900)).toBe(true);
    // 31000 × 70% — what an ungated cap would have silently claimed instead.
    expect(confirmed.some((c) => c.claimablePence === 21700)).toBe(false);
    // The private share the customer sees on the deliberate line is 10, not 30.
    expect(
      confirmed.find((c) => c.claimablePence === 27900)?.basis
        ?.privateUsePercent,
    ).toBe(10);
  });

  it("takes the disposition path when the rows DO carry the apportionment", () => {
    // Same answer, rows correctly stamped at 70% work by the Task 6 fan-out, and
    // one line corrected to materials — which keeps the group's 70% share, since
    // the apportionment was about the whole group's spend.
    const keys = dispositionKeys(PHONE_LINES);
    const all = new Map(
      keys.map((k) => [
        k,
        disposition({
          lineKey: k,
          merchantKey: "vodafone",
          category: "phone_and_internet",
          workUsePercent: 70,
          decidedBy: "bulk",
        }),
      ]),
    );
    all.set(
      keys[2],
      disposition({
        lineKey: keys[2],
        merchantKey: "vodafone",
        category: "materials",
        workUsePercent: 70,
      }),
    );

    const { confirmed } = applyAnswers(
      [phoneProposal],
      [acceptPhone, apportionPhone],
      [],
      [],
      all,
    );
    expect(
      confirmed.find((c) => c.category === "phone_and_internet")
        ?.claimablePence,
    ).toBe(4214); // (4820 + 1200) × 70%
    expect(
      confirmed.find((c) => c.category === "materials")?.claimablePence,
    ).toBe(21700); // 31000 × 70%
  });

  it("⛔ caps the rows at the group share when a DECLARED WORK AMOUNT is not carried", () => {
    // Rich's "Some" box: £277.65 of £370.20 was for work, i.e. 75%. The rows say
    // 100%, so trusting them unchecked would claim the whole group. Capped at
    // 75, every cluster carries the reduction the customer actually declared.
    const g = group(THREE);
    const all = bulkMaterials(g);

    const { confirmed } = applyAnswers(
      [proposalFor(g)],
      [
        ACCEPTED,
        {
          questionId: questionId("group_work_amount", "screwfix"),
          kind: "group_work_amount",
          merchantKey: "screwfix",
          workPence: 27765,
        },
      ],
      [],
      [],
      all,
    );
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]?.claimablePence).toBe(27765); // 37020 × 75%
    expect(confirmed[0]?.claimablePence).not.toBe(37020);
  });

  it("takes the disposition path when the rows DO carry the declared work amount", () => {
    // ⚠️ THE ARITHMETIC COUNTERPART to the test above, and the pair is the point.
    // The fall-back test catches a guard that NEVER FIRES (it would claim 37020);
    // only this one catches a guard that fires with the WRONG SHARE, because it
    // asserts the per-cluster figures the derived 75% produces rather than a
    // group total. Invert the derivation to 25 and `expected` stops matching the
    // rows' 75, so this falls back to a single 27,765p claim and fails.
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const all = new Map(
      keys.map((k) => [
        k,
        disposition({
          lineKey: k,
          category: "materials",
          workUsePercent: 75,
          decidedBy: "bulk",
        }),
      ]),
    );
    all.set(
      keys[2],
      disposition({
        lineKey: keys[2],
        category: "tools_and_equipment",
        workUsePercent: 75,
      }),
    );

    const { confirmed } = applyAnswers(
      [proposalFor(g)],
      [
        ACCEPTED,
        {
          questionId: questionId("group_work_amount", "screwfix"),
          kind: "group_work_amount",
          merchantKey: "screwfix",
          workPence: 27765, // 75% of 37020, exactly
        },
      ],
      [],
      [],
      all,
    );
    expect(
      confirmed.find((c) => c.category === "materials")?.claimablePence,
    ).toBe(4515); // (4820 + 1200) × 75%
    expect(
      confirmed.find((c) => c.category === "tools_and_equipment")
        ?.claimablePence,
    ).toBe(23250); // 31000 × 75%
    // The clusters still sum to the amount the customer declared as work — the
    // split changed which box each part lands in, never the total claimed.
    expect(confirmed.reduce((t, c) => t + c.claimablePence, 0)).toBe(27765);
  });

  it("claims the rows' own reduced share when NO group-level answer survives", () => {
    // `groupWorkSharePercent` returns null — there is no `apportionment` and no
    // `group_work_amount` — so `reconcileGroupLines` has no `expected` to cap
    // against and the rows' own 60% governs. INTENDED, and an under-claim
    // relative to the group path (which would claim the full 37,020p): the rows
    // are a narrower statement than the group answer, and honouring the narrower
    // one is the direction that cannot put spend on a return the customer did
    // not put there.
    const g = group(THREE);
    const all = new Map(
      dispositionKeys(g.lines).map((k) => [
        k,
        disposition({
          lineKey: k,
          category: "materials",
          workUsePercent: 60,
          decidedBy: "bulk",
        }),
      ]),
    );

    const { confirmed } = applyAnswers(
      [proposalFor(g)],
      [ACCEPTED],
      [],
      [],
      all,
    );
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]?.claimablePence).toBe(22212); // 37020 × 60%
    expect(confirmed[0]?.basis?.privateUsePercent).toBe(40);
  });
});

/**
 * ⛔ THE SHARE THE LEDGER SEEDS ITS CONTROL WITH. `applyAnswers` is the only
 * place that knows it — it depends on the case's own answers, which a
 * `Proposal` cannot see — and before it was published the ledger showed an
 * undecided line as 100% work while the claim gave it the group's share. A
 * Save that changed nothing then posted the invented 100 back as a `"line"`
 * row, which `reconcileGroupLines` deliberately exempts from the cap.
 *
 * ⚠️ 40% PRIVATE / 60% WORK, NEVER 50/50: a half-and-half share is invariant
 * under the inversion that this pair of fields has already caused twice.
 */
describe("applyAnswers — groupWorkShareByMerchantKey", () => {
  const phone = proposal(
    "vodafone",
    {
      kind: "proposed",
      category: "phone_and_internet",
      confidence: "high",
      reason: "Mobile.",
    },
    60_000,
  );

  it("publishes the WORK share for a group carrying a private-use apportionment", () => {
    const applied = applyWith(
      [phone],
      [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
        {
          questionId: "apportionment:vodafone",
          kind: "apportionment",
          privateUsePercent: 40,
        },
      ],
      actuals,
    );
    // 60, not 40 — the answer stores PRIVATE use and the ledger wants WORK use.
    expect(applied.groupWorkShareByMerchantKey.get("vodafone")).toBe(60);
    // And the group is line-editable, which is what makes the share meaningful:
    // the two facts are recorded by one call so they cannot come apart.
    expect(applied.lineEditableMerchantKeys.has("vodafone")).toBe(true);
  });

  it("records NO share for a group no group-level answer would have reduced", () => {
    const applied = applyWith(
      [materials],
      [confirmGroup("travis perkins", true, "materials")],
      actuals,
    );
    expect(applied.lineEditableMerchantKeys.has("travis perkins")).toBe(true);
    // Absent, not 100: "nothing has been said" is a different fact from "they
    // said all of it", and `reconciledWorkUsePercent` reads the absence.
    expect(applied.groupWorkShareByMerchantKey.has("travis perkins")).toBe(
      false,
    );
  });
});

/**
 * ⛔ THE FRESH-CASE SEQUENCE, END TO END, IN THE FIGURES IT MOVES.
 *
 * A subbie opens ONE payment on a brand-new case and presses Save without
 * changing anything, THEN answers the apportionment. Six £100 phone payments,
 * 40% private. The claim must be £360 — what the group path would have
 * produced — and not £400.
 *
 * ⚠️ THE FIX IS AT WRITE TIME, AND THIS PAIR OF TESTS IS WHY. The second test
 * pins what `applyAnswers` does with an UNCAPPED `"line"` row at 100: it
 * honours it, for £400. That is the exemption working as designed and it is
 * not a bug to fix here — a row genuinely written after the group answer
 * SHOULD win. Read time cannot tell the two apart (`Answer` carries no
 * timestamp, and the `"bulk"` rows whose `decided_at` would proxy for one are
 * hidden by the latest-per-line read), which is exactly why the fan-out caps
 * the row when it writes it. If someone ever "simplifies" that away, the first
 * test goes red and the second explains what they have re-enabled.
 */
describe("applyAnswers — the fresh-case no-change Save cannot out-rank a later group answer", () => {
  const EE_LINES = Array.from({ length: 6 }, (_, i) =>
    line(`2025-0${i + 1}-01`, "EE MOBILE", 10_000),
  );
  const EE_GROUP: MerchantGroup = {
    merchantKey: "ee",
    exampleDescription: "EE MOBILE",
    lines: EE_LINES,
    totalPence: 60_000,
  };
  const EE: Proposal = asProposal({
    group: EE_GROUP,
    outcome: {
      kind: "proposed",
      category: "phone_and_internet",
      confidence: "high",
      reason: "Mobile network.",
    },
  });
  const KEYS = dispositionKeys(EE_LINES);
  const ANSWERS: readonly Answer[] = [
    {
      questionId: "confirm_batch:ee",
      kind: "confirm_batch",
      accepted: true,
      category: null,
    },
    {
      questionId: "apportionment:ee",
      kind: "apportionment",
      privateUsePercent: 40,
    },
  ];

  /** `first` is the share on the one line the subbie touched. */
  const claimWithFirstLineAt = (first: number) => {
    const dispositions = new Map(
      KEYS.map((lineKey, i) => [
        lineKey,
        disposition({
          lineKey,
          merchantKey: "ee",
          category: "phone_and_internet",
          workUsePercent: i === 0 ? first : 60,
          decidedBy: i === 0 ? "line" : "bulk",
        }),
      ]),
    );
    // ⚠️ SUMMED, never `confirmed[0]`. `claimsFromResolvedLines` emits one
    // cluster per distinct (category, share) pair, so an uncapped line at a
    // different share splits the group into TWO claims and reading the first
    // would silently assert about whichever cluster happened to come out on
    // top. The figure that matters is what the group claims in total.
    return applyAnswers([EE], ANSWERS, [], [], dispositions).confirmed.reduce(
      (total, c) => total + c.claimablePence,
      0,
    );
  };

  it("claims £360 once the fan-out has capped the stranded row", () => {
    // What the fan-out now leaves behind: the touched line reduced to the
    // group's own 60, the other five written at 60.
    expect(claimWithFirstLineAt(60)).toBe(36_000);
  });

  it("would claim £400 if that row reached here uncapped — the defect, pinned", () => {
    // 5 × £100 × 0.6 + £100 × 1.0. Every figure is real and the arithmetic
    // reconciles, which is why nobody notices.
    expect(claimWithFirstLineAt(100)).toBe(40_000);
  });
});
