import { describe, expect, it } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import type { Vehicle } from "./method-lock";
import { buildQuestions as buildCurrentQuestions } from "./questions";
import { type Answer, questionId } from "./types";

// The historical car and multiple-vehicle calculation paths remain readable
// for already-saved cases. New journey calls use the default one-van gate.
const buildQuestions = (...args: Parameters<typeof buildCurrentQuestions>) =>
  buildCurrentQuestions(args[0], args[1], args[2], args[3], args[4], false);

function proposal(merchantKey: string, outcome: Proposal["outcome"]): Proposal {
  return asProposal({
    group: {
      merchantKey,
      exampleDescription: merchantKey.toUpperCase(),
      lines: [],
      totalPence: 1_000,
    },
    outcome,
  });
}

const motor = proposal("shell", {
  kind: "proposed",
  category: "motor_and_fuel",
  confidence: "high",
  reason: "A fuel retailer.",
});

/**
 * The single-vehicle case, which almost every test below is about.
 *
 * The method now lives on the case's own `motor_method` ANSWER (per vehicle),
 * not on a lock handed in beside it — see `methodsFromAnswers`. `ask` injects
 * the roster and method answers so each test stays about the question set.
 * Passing `null` means nothing has been chosen yet.
 */
// Both are "van": this file tests method-lock/mileage behaviour, which treats
// car and van identically, so "van" preserves the original fixture intent —
// the CAR/VAN names distinguish two vehicles here, not two VehicleKinds.
const VAN: Vehicle = { id: "veh-van", label: "White Transit", kind: "van" };
const CAR: Vehicle = { id: "veh-car", label: "Blue Astra", kind: "van" };

function rosterAnswer(...vehicles: Vehicle[]): Answer {
  return { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles };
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

/** One vehicle's private-use share, answered. */
function privateUseAnswer(vehicle: Vehicle, privateUsePercent: number): Answer {
  return {
    questionId: questionId("vehicle_private_use", vehicle.id),
    kind: "vehicle_private_use",
    vehicleId: vehicle.id,
    privateUsePercent,
  };
}

/** Whether (and for how much) a car was bought this tax year. */
function acquisitionAnswer(
  vehicle: Vehicle,
  acquiredInTaxYear: boolean,
  costPence: number | null,
): Answer {
  return {
    questionId: questionId("vehicle_acquisition", vehicle.id),
    kind: "vehicle_acquisition",
    vehicleId: vehicle.id,
    acquiredInTaxYear,
    costPence,
  };
}

function ask(
  proposals: readonly Proposal[],
  answers: readonly Answer[],
  method: "mileage" | "actuals" | null,
) {
  return method === null
    ? buildQuestions(proposals, answers)
    : buildQuestions(proposals, [
        rosterAnswer(VAN),
        methodAnswer(VAN, method),
        ...answers,
      ]);
}

const actuals = "actuals" as const;

describe("buildQuestions", () => {
  it.each([
    "materials",
    "tools_and_equipment",
    "protective_clothing",
    "professional_fees",
    "other",
  ] as const)(
    "keeps a %s merchant outstanding while Some work has no selected payments",
    (category) => {
      const expense = proposal("merchant", {
        kind: "proposed",
        category,
        confidence: "high",
        reason: "Work expense.",
      });
      const pending: Answer = {
        questionId: "confirm_batch:merchant",
        kind: "confirm_batch",
        accepted: true,
        category,
        selectedLineKeys: [],
      };
      expect(
        buildCurrentQuestions([expense], [pending]).some(
          (question) => question.id === pending.questionId,
        ),
      ).toBe(true);
      expect(
        buildCurrentQuestions(
          [expense],
          [{ ...pending, selectedLineKeys: ["selected-payment"] }],
        ).some((question) => question.id === pending.questionId),
      ).toBe(false);
      expect(
        buildCurrentQuestions(
          [expense],
          [{ ...pending, accepted: false }],
        ).some((question) => question.id === pending.questionId),
      ).toBe(false);
    },
  );

  it("treats unticked payments for a saved single van as a zero claim", () => {
    const answers = [
      rosterAnswer(VAN),
      methodAnswer(VAN, "actuals"),
      privateUseAnswer(VAN, 30),
    ];
    const questions = buildCurrentQuestions([motor], answers);
    expect(
      questions.some((question) => question.id === "confirm_batch:shell"),
    ).toBe(false);
    expect(
      buildQuestions([motor], answers).some(
        (question) => question.id === "confirm_batch:shell",
      ),
    ).toBe(true);
  });

  it("asks whether the customer stays away before asking about travel spending", () => {
    const travel = proposal("hotel", {
      kind: "proposed",
      category: "travel_and_subsistence",
      confidence: "high",
      reason: "Hotel payment.",
    });
    const unanswered = buildCurrentQuestions([travel], [rosterAnswer()]);
    expect(unanswered.map((question) => question.kind)).toContain("stays_away");
    expect(unanswered.map((question) => question.kind)).not.toContain(
      "confirm_batch",
    );

    const no = buildCurrentQuestions(
      [travel],
      [
        rosterAnswer(),
        { questionId: "stays_away", kind: "stays_away", staysAway: false },
      ],
    );
    expect(no.map((question) => question.kind)).not.toContain("confirm_batch");

    const yes = buildCurrentQuestions(
      [travel],
      [
        rosterAnswer(),
        { questionId: "stays_away", kind: "stays_away", staysAway: true },
      ],
    );
    expect(yes.map((question) => question.kind)).toContain("confirm_batch");
  });
  it("asks WHICH VEHICLES first, before anything else, when motor spend is present", () => {
    // The roster gates the method question, which in turn gates every other
    // motor question — HMRC's rule is per vehicle, so "which method?" has
    // nothing to attach to until the vehicles are named. Nothing may be asked
    // ahead of it, and nothing else may be asked alongside it.
    const questions = ask([motor], [], null);
    expect(questions.map((q) => q.kind)).toEqual(["vehicle_roster"]);
  });

  it("asks a method for each rostered vehicle once the roster is known", () => {
    expect(
      buildCurrentQuestions([motor], [rosterAnswer(VAN, CAR)], []).map(
        (q) => q.kind,
      ),
    ).toEqual(["vehicle_roster"]);
    const questions = buildQuestions([motor], [rosterAnswer(VAN, CAR)], []);
    expect(questions.map((q) => q.kind)).toEqual([
      "motor_method",
      "motor_method",
    ]);
  });

  it("offers no choice for a vehicle already locked, but still asks", () => {
    // The METHOD is settled ("once you use the flat rates for a vehicle, you
    // must continue to do so"), but this year's MILEAGE is not, and nothing
    // carries it forward. Suppressing the question entirely — which the
    // per-person lock did — would silently zero a returning subbie's claim.
    const questions = buildQuestions(
      [motor],
      [rosterAnswer(VAN)],
      [
        {
          vehicleId: VAN.id,
          method: "mileage",
          chosenAt: "2025-06-01T00:00:00.000Z",
          firstTaxYear: "2025/26",
        },
      ],
    );
    const method = questions.find((q) => q.kind === "motor_method");
    expect(method).toMatchObject({ locked: "mileage", vehicle: VAN });
  });

  it("does not re-ask the method question once THIS YEAR's answer exists", () => {
    const questions = ask([motor], [], "actuals");
    expect(questions.some((q) => q.kind === "motor_method")).toBe(false);
  });

  it("drops every motor question when mileage was chosen", () => {
    // The double-claim guard, at the question layer.
    const questions = ask([motor], [], "mileage");
    expect(
      questions.some((q) => "group" in q && q.group.merchantKey === "shell"),
    ).toBe(false);
  });

  it("asks a cash withdrawal as cash, not as an unsure merchant", () => {
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = ask([cash], [], null);
    expect(questions.map((q) => q.kind)).toContain("cash_withdrawal");
    expect(questions.map((q) => q.kind)).not.toContain("place_unknown");
  });

  it("never asks about a never-allowable group", () => {
    // Aaron's deny list is regulated; the customer does not overrule it.
    // Asserted per-merchant, NOT as a total count: `turnover_declared` is
    // case-level and always present (see below), so a length assertion here
    // would be testing the wrong thing.
    const fine = proposal("parking fine", {
      kind: "never_allowable",
      matched: "parking fine",
    });
    const questions = ask([fine], [], null);
    expect(
      questions.some(
        (q) => "group" in q && q.group.merchantKey === "parking fine",
      ),
    ).toBe(false);
    expect(questions.some((q) => q.kind === "turnover_declared")).toBe(true);
  });

  it("never asks a question about a deny-list group, corrected or not", () => {
    // ⚠️ THE GUARD FOR SPEC §4.3. If this ever fails, a subbie is being asked
    // whether their own parking fine is claimable, the "things to check" count
    // has grown, and Aaron's "stated, not negotiable" ruling has been inverted
    // into an interrogation. The correction is answerable ONLY from its card.
    //
    // ⚠️ TWO DIFFERENT ASSERTIONS, and the difference is the point. Nothing at
    // all may be asked about an UNCORRECTED group. Once the customer has
    // affirmatively rescued it into a category, it may — and must — get the
    // same follow-ups any other rescue gets (see the two tests below); what
    // must never exist, in either state, is a question asking them to confirm
    // the deny-list rule itself. So the corrected case narrows to that id.
    const fine = proposal("dvla", {
      kind: "never_allowable",
      matched: "parking fine",
    });
    const denyListQuestions = (questions: ReturnType<typeof ask>) =>
      questions.filter((q) => q.id.startsWith("deny_list_correction:"));

    // Uncorrected: NOTHING about this group, of any kind.
    expect(
      ask([fine], [], null).filter(
        (q) =>
          ("group" in q && q.group.merchantKey === "dvla") ||
          q.id.startsWith("deny_list_correction:"),
      ),
    ).toEqual([]);

    const corrected: Answer[] = [
      {
        questionId: questionId("deny_list_correction", "dvla"),
        kind: "deny_list_correction",
        category: "materials",
      },
    ];
    // Corrected: no question ever asks the rule. (`materials` needs no
    // apportionment, so in fact nothing about this group is asked here either —
    // but the assertion that must hold forever is this one.)
    expect(denyListQuestions(ask([fine], corrected, null))).toEqual([]);
  });

  it("asks the private-use share of a corrected deny-list group", () => {
    // ⚠️ THE OVER-CLAIM GUARD. `phone_and_internet` needs apportionment, and a
    // correction is an unrestricted category choice — so without this question
    // `claimFrom` has no percentage to apply and the rescued group claims 100%
    // of its total. Asked for exactly the reason a rescued cash withdrawal or
    // personal merchant is asked: it is an ordinary claim from here on.
    const bill = proposal("bt payment on account", {
      kind: "never_allowable",
      matched: "payment on account",
    });
    const questions = ask(
      [bill],
      [
        {
          questionId: questionId(
            "deny_list_correction",
            "bt payment on account",
          ),
          kind: "deny_list_correction",
          category: "phone_and_internet",
        },
      ],
      "actuals",
    );
    expect(
      questions.some(
        (q) =>
          q.kind === "apportionment" &&
          q.group.merchantKey === "bt payment on account",
      ),
    ).toBe(true);
  });

  it("asks which vehicle a corrected deny-list motor group belongs to, before its private share", () => {
    // Attribution FIRST, and the ordering is deliberate: if it turns out to be
    // the mileage van the group is dropped whole, so the private-use question
    // would have been friction on spend we never claim.
    const charge = proposal("tfl congestion charge penalty", {
      kind: "never_allowable",
      matched: "congestion charge penalty",
    });
    const questions = buildQuestions(
      [charge],
      [
        rosterAnswer(VAN, CAR),
        methodAnswer(VAN, "mileage"),
        methodAnswer(CAR, "actuals"),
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
    expect(
      questions.some(
        (q) =>
          q.kind === "vehicle_attribution" &&
          q.group.merchantKey === "tfl congestion charge penalty",
      ),
    ).toBe(true);
    expect(questions.some((q) => q.kind === "apportionment")).toBe(false);
  });

  it("drops a question once it has been answered", () => {
    const unknown = proposal("acme ltd", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const answered = ask(
      [unknown],
      [
        {
          questionId: "place_unknown:acme ltd",
          kind: "place_unknown",
          category: "materials",
        },
      ],
      actuals,
    );
    expect(
      answered.some((q) => "group" in q && q.group.merchantKey === "acme ltd"),
    ).toBe(false);
  });

  it("no longer asks about working from home unprompted", () => {
    // Spec §10: v3.3 takes homeworking off the standard flow; it is reached
    // through the "Anything else?" card instead. ⛔ The version that gates it
    // on a PRIOR ANSWER is circular — that question is the only writer of its
    // own answer, so it could never be asked at all. Do not reinstate that.
    const questions = buildQuestions([], []);
    expect(questions.map((q) => q.kind)).not.toContain("use_of_home_hours");
  });

  it("still asks the month count once hours have been given", () => {
    // Reached through "Anything else?", the hours answer exists — and the
    // months question must still follow it, because the flat rate is charged
    // per month.
    const questions = buildQuestions(
      [],
      [
        {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: 60,
        },
      ],
    );
    expect(questions.map((q) => q.kind)).toContain("use_of_home_months");
  });

  it("asks no month count below the 25-hour floor", () => {
    const questions = buildQuestions(
      [],
      [
        {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: 5,
        },
      ],
    );
    expect(questions.map((q) => q.kind)).not.toContain("use_of_home_months");
  });

  it("always asks turnover, because nothing stored carries it", () => {
    // `leads` holds no turnover, the calculator's figures live only in an
    // analytics payload, and an imported cohort lead never saw a calculator —
    // so recompute has no figure at all unless this is asked. Gating it on a
    // proposal existing would make a clean-statement subbie unrecomputable.
    expect(ask([], [], null).some((q) => q.kind === "turnover_declared")).toBe(
      true,
    );
  });

  it("always asks the CIS materials figure, even though it reaches no box", () => {
    // Asked precisely BECAUSE we do not use it. Aaron ruled on 2026-08-13 that
    // the materials figure on a CIS voucher is not proof of a cost, and asked
    // that we "make it clear we do not use that figure as the cost, so they
    // need to tell us the cost separately" — a question we ask and visibly set
    // aside says that far better than a line of small print.
    expect(
      ask([], [], null).some((q) => q.kind === "cis_materials_declared"),
    ).toBe(true);
  });

  it("stops asking for materials once answered, including a ZERO", () => {
    // Zero is "my statements show no materials", a real answer. Re-asking it
    // would be indistinguishable from never having been answered, and the case
    // could never reach a final figure.
    const questions = ask(
      [],
      [
        {
          questionId: "cis_materials_declared",
          kind: "cis_materials_declared",
          materialsPence: 0,
        },
      ],
      null,
    );
    expect(questions.some((q) => q.kind === "cis_materials_declared")).toBe(
      false,
    );
  });

  it("asks WHAT was sold, but only after they say they sold something", () => {
    // Aaron's exception of 2026-08-21: a car is relieved through box 24.1/25, so its
    // proceeds must never join the tools in box 10. The amount alone cannot tell us
    // which it was, so the follow-up is what makes box 10 safe to fill.
    const beforeAnswering = ask([], [], null);
    expect(beforeAnswering.some((q) => q.kind === "disposal_asset_kind")).toBe(
      false,
    );

    const sold = ask(
      [],
      [
        {
          questionId: "disposal_proceeds",
          kind: "disposal_proceeds",
          proceedsPence: 45_000,
        },
      ],
      null,
    );
    expect(sold.some((q) => q.kind === "disposal_asset_kind")).toBe(true);
  });

  it("does NOT ask what was sold when they sold nothing", () => {
    // A nil disposal is a complete answer with nothing to place, so asking what the
    // nothing was would be pure friction — and it would leave the case unable to
    // reach a final figure until they answered a meaningless question.
    const nil = ask(
      [],
      [
        {
          questionId: "disposal_proceeds",
          kind: "disposal_proceeds",
          proceedsPence: 0,
        },
      ],
      null,
    );
    expect(nil.some((q) => q.kind === "disposal_asset_kind")).toBe(false);
  });

  it("asks for use-of-home MONTHS once the hours answer clears the floor", () => {
    // HMRC's flat rate is per month, so the duration is a separate question —
    // assuming twelve would over-claim for a part-year trader.
    const questions = ask(
      [],
      [
        {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: 60,
        },
      ],
      null,
    );
    expect(questions.some((q) => q.kind === "use_of_home_months")).toBe(true);
  });

  it("does NOT ask for months when the hours answer earns no claim", () => {
    // Below 25 hours useOfHomeMonthlyRate returns null, so there is no
    // flat-rate claim for a month count to scale — asking would be friction on
    // a question they have already effectively answered "no" to.
    const questions = ask(
      [],
      [
        {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: 10,
        },
      ],
      null,
    );
    expect(questions.some((q) => q.kind === "use_of_home_months")).toBe(false);
  });

  it("does NOT ask for months before the hours question is answered at all", () => {
    // Unanswered is not the same as "answered below the floor": asking for a
    // duration before knowing whether there is a claim puts the questions in a
    // nonsensical order.
    expect(ask([], [], null).some((q) => q.kind === "use_of_home_months")).toBe(
      false,
    );
  });

  it("uses confidence to choose confirm_batch vs confirm_group, and never to drop", () => {
    // Confidence only changes HOW something is asked, never WHETHER — a
    // low-confidence guess must not be silently discarded.
    const high = proposal("toolstation", {
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Tool retailer.",
    });
    const medium = proposal("wickes", {
      kind: "proposed",
      category: "materials",
      confidence: "medium",
      reason: "Builders merchant.",
    });
    const low = proposal("unknown supplier", {
      kind: "proposed",
      category: "materials",
      confidence: "low",
      reason: "Possible materials supplier.",
    });
    const questions = ask([high, medium, low], [], null);
    const kindFor = (merchantKey: string) =>
      questions.find((q) => "group" in q && q.group.merchantKey === merchantKey)
        ?.kind;

    expect(kindFor("toolstation")).toBe("confirm_batch");
    expect(kindFor("wickes")).toBe("confirm_group");
    // Low confidence still produces a question — it is asked individually,
    // not dropped.
    expect(kindFor("unknown supplier")).toBe("confirm_group");
  });

  it("adds an apportionment question only once the category has been accepted", () => {
    // The derived-not-static property the whole design rests on: apportionment
    // must not exist ahead of the acceptance that justifies it.
    const phone = proposal("vodafone", {
      kind: "proposed",
      category: "phone_and_internet",
      confidence: "high",
      reason: "Phone and broadband provider.",
    });

    const beforeAccept = ask([phone], [], "actuals");
    expect(beforeAccept.some((q) => q.kind === "apportionment")).toBe(false);

    const afterAccept = ask(
      [phone],
      [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
      ],
      actuals,
    );
    expect(
      afterAccept.some(
        (q) =>
          q.kind === "apportionment" &&
          "group" in q &&
          q.group.merchantKey === "vodafone",
      ),
    ).toBe(true);
  });

  it("opens the vehicle questions for motor spend the CUSTOMER asserted, not only motor the model proposed", () => {
    // A subbie whose fuel is bought with cash never had a proposed
    // motor_and_fuel group, so no method lock was ever written — and the next
    // year they were asked fresh and could pick mileage, the silent
    // year-to-year switch the lock exists to prevent. The roster is now the
    // first of those questions, and the method follows it.
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = ask(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 4_000,
        },
      ],
      null,
    );
    expect(questions[0]?.kind).toBe("vehicle_roster");
  });

  it("does not invent a method question for an asserted NON-motor category", () => {
    // The direction guard: over-correcting the above would ask every subbie who
    // ever spent cash to choose a vehicle method they have no vehicle for.
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = ask(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "materials",
          spentPence: 4_000,
        },
      ],
      null,
    );
    expect(questions.some((q) => q.kind === "motor_method")).toBe(false);
  });

  it("prompts for the vehicle costs a cash-bought-fuel answer reveals", () => {
    // Same predicate as the method question, so the absence-is-a-question rule
    // has to follow it: an actuals subbie whose only motor evidence is a cash
    // withdrawal still needs asking about tax, MOT and insurance.
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = ask(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 4_000,
        },
      ],
      actuals,
    );
    expect(questions.some((q) => q.kind === "missing_vehicle_costs")).toBe(
      true,
    );
  });

  it("asks for apportionment on a cash withdrawal answered as an apportionable category", () => {
    // Otherwise identical spend is treated two different ways: a proposed motor
    // group gets asked, while the same money arriving as cash is claimed at
    // 100%. Over-claim, and invisible.
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = ask(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 4_000,
        },
      ],
      actuals,
    );
    expect(
      questions.some(
        (q) =>
          q.kind === "apportionment" &&
          "group" in q &&
          q.group.merchantKey === "cash withdrawal barclays",
      ),
    ).toBe(true);
  });

  it("asks for apportionment on an unplaceable merchant answered as phone & internet", () => {
    const unknown = proposal("acme comms", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = ask(
      [unknown],
      [
        {
          questionId: "place_unknown:acme comms",
          kind: "place_unknown",
          category: "phone_and_internet",
        },
      ],
      actuals,
    );
    expect(questions.some((q) => q.kind === "apportionment")).toBe(true);
  });

  it("asks for apportionment when a confirm answer OVERRIDES into an apportionable category", () => {
    // The question set must follow the answered category, not the proposed one.
    const tools = proposal("toolstation", {
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Tool retailer.",
    });
    const questions = ask(
      [tools],
      [
        {
          questionId: "confirm_batch:toolstation",
          kind: "confirm_batch",
          accepted: true,
          category: "phone_and_internet",
        },
      ],
      actuals,
    );
    expect(questions.some((q) => q.kind === "apportionment")).toBe(true);
  });

  it("stops asking for apportionment when a confirm answer OVERRIDES out of one", () => {
    const phone = proposal("vodafone", {
      kind: "proposed",
      category: "phone_and_internet",
      confidence: "high",
      reason: "Phone and broadband provider.",
    });
    const questions = ask(
      [phone],
      [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      ],
      actuals,
    );
    expect(questions.some((q) => q.kind === "apportionment")).toBe(false);
  });

  it("never asks apportionment for spend a mileage lock already excludes", () => {
    // It would be a question about a claim that cannot exist.
    const cash = proposal("cash withdrawal barclays", {
      kind: "unplaceable",
      reason: "unknown",
    });
    const questions = ask(
      [cash],
      [
        {
          questionId: "cash_withdrawal:cash withdrawal barclays",
          kind: "cash_withdrawal",
          category: "motor_and_fuel",
          spentPence: 4_000,
        },
      ],
      "mileage",
    );
    expect(questions.some((q) => q.kind === "apportionment")).toBe(false);
  });

  it("STILL asks about a group proposed as use of home, even though it can never be claimed as one", () => {
    // apply.ts refuses to claim under use_of_home (the hours-banded flat rate
    // already covers that spend), but the question is the customer's ONLY route
    // to correct a mis-proposed category — a household-looking merchant that was
    // actually materials is perfectly claimable. Dropping the question to save a
    // tap would silently lose it, which is the invisible under-claim direction.
    const energy = proposal("british gas", {
      kind: "proposed",
      category: "use_of_home",
      confidence: "medium",
      reason: "Household energy.",
    });
    const questions = ask([energy], [], actuals);
    expect(
      questions.some(
        (q) =>
          q.kind === "confirm_group" &&
          "group" in q &&
          q.group.merchantKey === "british gas",
      ),
    ).toBe(true);
  });

  it("asks which vehicle a motor group was for ONLY when the methods disagree", () => {
    // No bank line says which van a Shell transaction was for, so on a
    // mixed-method case the customer is the only one who can say. When the
    // methods agree the answer cannot change the outcome, so asking would be
    // pure friction — and a screen a one-van subbie must never see.
    const mixed = buildQuestions(
      [motor],
      [
        rosterAnswer(VAN, CAR),
        methodAnswer(VAN, "mileage"),
        methodAnswer(CAR, "actuals"),
        {
          questionId: "confirm_batch:shell",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
      ],
      [],
    );
    const attribution = mixed.find((q) => q.kind === "vehicle_attribution");
    expect(attribution).toBeDefined();
    // Both vehicles offered, each stating the method that decides the outcome.
    expect(attribution).toMatchObject({
      choices: [
        { vehicle: VAN, method: "mileage" },
        { vehicle: CAR, method: "actuals" },
      ],
    });

    const agreed = buildQuestions(
      [motor],
      [
        rosterAnswer(VAN, CAR),
        methodAnswer(VAN, "actuals"),
        methodAnswer(CAR, "actuals"),
        {
          questionId: "confirm_batch:shell",
          kind: "confirm_batch",
          accepted: true,
          category: null,
        },
      ],
      [],
    );
    expect(agreed.some((q) => q.kind === "vehicle_attribution")).toBe(false);
  });

  it("asks missing_vehicle_costs once per ACTUALS vehicle, skipping the mileage one", () => {
    // Two vans on actual costs have two sets of tax/MOT/insurance; the mileage
    // van has none to be missing, because the flat rate covers them.
    const questions = buildQuestions(
      [motor],
      [
        rosterAnswer(VAN, CAR),
        methodAnswer(VAN, "mileage"),
        methodAnswer(CAR, "actuals"),
      ],
      [],
    );
    const missing = questions.filter((q) => q.kind === "missing_vehicle_costs");
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ vehicle: CAR });
  });

  it("gates missing_vehicle_costs on actuals AND a ROSTERED VEHICLE, not on motor spend", () => {
    // On mileage there are no motor costs to be missing, so it is not asked.
    expect(
      ask([motor], [], "actuals").some(
        (q) => q.kind === "missing_vehicle_costs",
      ),
    ).toBe(true);
    expect(
      ask([motor], [], "mileage").some(
        (q) => q.kind === "missing_vehicle_costs",
      ),
    ).toBe(false);

    // THE DECISION OF 2026-08-25, and the case this assertion used to get
    // backwards: a van on actuals with NO motor proposals at all is still asked
    // about its tax/MOT/insurance. This test previously asserted the opposite
    // and read as "with no vehicle at all we must not ask a subbie without one
    // about their MOT" — but the fixture has a vehicle (`ask` supplies a roster
    // answer); what it was really asserting was the `motorSpend` gate. A subbie
    // whose statements show no motor spend is the one MOST likely to have
    // unrecorded vehicle costs, so gating on that was backwards.
    expect(
      ask([], [], "actuals").some((q) => q.kind === "missing_vehicle_costs"),
    ).toBe(true);

    // With no vehicle at all — an explicit empty roster, the "I didn't use a
    // vehicle" answer — nothing motor-related is asked. This is what the old
    // assertion claimed to be testing and never was.
    expect(
      buildQuestions(
        [],
        [
          {
            questionId: questionId("vehicle_roster"),
            kind: "vehicle_roster",
            vehicles: [],
          },
        ],
      ).some((q) => q.kind === "missing_vehicle_costs"),
    ).toBe(false);
  });
});

describe("capital-allowance questions — actuals only, cars only", () => {
  const astra: Vehicle = { id: "v1", label: "Astra", kind: "car" };
  const corsa: Vehicle = { id: "v2", label: "Corsa", kind: "car" };
  const transit: Vehicle = { id: "v1", label: "Transit", kind: "van" };

  it("asks private use for every ACTUALS vehicle", () => {
    const questions = buildQuestions(
      [motor],
      [rosterAnswer(astra), methodAnswer(astra, "actuals")],
    );
    expect(questions.map((q) => q.id)).toContain(
      questionId("vehicle_private_use", "v1"),
    );
  });

  // Aaron: "If mileage claimed then no capital allowances anyway." Enforced by
  // the question set, not by a later filter.
  it("asks NOTHING capital-allowance-shaped for a mileage vehicle", () => {
    const questions = buildQuestions(
      [motor],
      [rosterAnswer(astra), methodAnswer(astra, "mileage")],
    );
    const ids = questions.map((q) => q.id);
    expect(ids).not.toContain(questionId("vehicle_private_use", "v1"));
    expect(ids).not.toContain(questionId("vehicle_acquisition", "v1"));
  });

  // A van's purchase is an ordinary expense under the cash basis, so it has no
  // allowance to compute — but it DOES still get the private-use question,
  // because that apportions its missing_vehicle_costs.
  it("asks a van for private use but never for acquisition", () => {
    const questions = buildQuestions(
      [motor],
      [rosterAnswer(transit), methodAnswer(transit, "actuals")],
    );
    const ids = questions.map((q) => q.id);
    expect(ids).toContain(questionId("vehicle_private_use", "v1"));
    expect(ids).not.toContain(questionId("vehicle_acquisition", "v1"));
  });

  it("asks how it was financed once acquisition says the car was bought this year", () => {
    // The finance question sits BETWEEN acquisition and CO2 as of 2026-08-19: a
    // lease earns no allowance on the car's value at all and PCP is held for a
    // human, so sending a leaseholder to find their V5C would be friction on an
    // answer that cannot change their figure.
    const base = [
      rosterAnswer(astra),
      methodAnswer(astra, "actuals"),
      privateUseAnswer(astra, 20),
    ];

    const notBought = buildQuestions(
      [motor],
      [...base, acquisitionAnswer(astra, false, null)],
    );
    expect(notBought.map((q) => q.id)).not.toContain(
      questionId("vehicle_finance_type", "v1"),
    );

    const bought = buildQuestions(
      [motor],
      [...base, acquisitionAnswer(astra, true, 2_000_000)],
    );
    expect(bought.map((q) => q.id)).toContain(
      questionId("vehicle_finance_type", "v1"),
    );
    // ...and CO2 is NOT asked yet, because it may turn out never to be needed.
    expect(bought.map((q) => q.id)).not.toContain(
      questionId("vehicle_co2", "v1"),
    );
  });

  it("asks CO2 only for a finance type that can actually claim", () => {
    const base = [
      rosterAnswer(astra),
      methodAnswer(astra, "actuals"),
      privateUseAnswer(astra, 20),
      acquisitionAnswer(astra, true, 2_000_000),
    ];
    const financeAnswer = (financeType: string) => ({
      questionId: questionId("vehicle_finance_type", "v1"),
      kind: "vehicle_finance_type" as const,
      vehicleId: "v1",
      financeType: financeType as "outright",
    });

    for (const t of ["outright", "hire_purchase"]) {
      const q = buildQuestions([motor], [...base, financeAnswer(t)]);
      expect(
        q.map((x) => x.id),
        t,
      ).toContain(questionId("vehicle_co2", "v1"));
    }
    // A lease claims nothing on the car's value; PCP and "not sure" are held for a
    // human. None of the three can use a CO2 figure, so none is asked for one.
    for (const t of ["lease", "pcp", "not_sure"]) {
      const q = buildQuestions([motor], [...base, financeAnswer(t)]);
      expect(
        q.map((x) => x.id),
        t,
      ).not.toContain(questionId("vehicle_co2", "v1"));
    }
  });

  describe("the PCP holding pen, which one question now lifts", () => {
    const base = [
      rosterAnswer(astra),
      methodAnswer(astra, "actuals"),
      privateUseAnswer(astra, 20),
      acquisitionAnswer(astra, true, 2_000_000),
    ];
    const financeAnswer = (financeType: string) => ({
      questionId: questionId("vehicle_finance_type", "v1"),
      kind: "vehicle_finance_type" as const,
      vehicleId: "v1",
      financeType: financeType as "outright",
    });
    const ownerAnswer = (ownerOption: string) => ({
      questionId: questionId("vehicle_finance_owner_option", "v1"),
      kind: "vehicle_finance_owner_option" as const,
      vehicleId: "v1",
      ownerOption: ownerOption as "yes",
    });

    it("asks whether they can keep the car, but ONLY for a held type", () => {
      // Aaron declined to decide a PCP from the customer's label for it. This asks
      // about the substance instead, and only where the label left a hold.
      for (const held of ["pcp", "not_sure"]) {
        const q = buildQuestions([motor], [...base, financeAnswer(held)]);
        expect(
          q.map((x) => x.id),
          held,
        ).toContain(questionId("vehicle_finance_owner_option", "v1"));
      }
      // An outright purchase, a declared HP and a declared lease are already
      // decided. Re-asking would invite a stray answer to re-route one.
      for (const decided of ["outright", "hire_purchase", "lease"]) {
        const q = buildQuestions([motor], [...base, financeAnswer(decided)]);
        expect(
          q.map((x) => x.id),
          decided,
        ).not.toContain(questionId("vehicle_finance_owner_option", "v1"));
      }
    });

    it("lets a PCP with a route to ownership go on to CO2", () => {
      // His category (b): "finance agreement under which they will or may become
      // the owner". Reaching CO2 is what proves the hold was actually lifted.
      const q = buildQuestions(
        [motor],
        [...base, financeAnswer("pcp"), ownerAnswer("yes")],
      );
      expect(q.map((x) => x.id)).toContain(questionId("vehicle_co2", "v1"));
    });

    it("stops a PCP that is really a lease, without asking for CO2", () => {
      const q = buildQuestions(
        [motor],
        [...base, financeAnswer("pcp"), ownerAnswer("no")],
      );
      expect(q.map((x) => x.id)).not.toContain(questionId("vehicle_co2", "v1"));
    });

    it("KEEPS the car held when they cannot tell from the agreement", () => {
      // The residual case the withheld reason now means. Not asked again, and not
      // advanced — a person has to read the paperwork.
      const q = buildQuestions(
        [motor],
        [...base, financeAnswer("pcp"), ownerAnswer("unsure")],
      );
      const ids = q.map((x) => x.id);
      expect(ids).not.toContain(questionId("vehicle_co2", "v1"));
      expect(ids).not.toContain(
        questionId("vehicle_finance_owner_option", "v1"),
      );
    });
  });

  it("asks each of two actuals cars separately", () => {
    const questions = buildQuestions(
      [motor],
      [
        rosterAnswer(astra, corsa),
        methodAnswer(astra, "actuals"),
        methodAnswer(corsa, "actuals"),
      ],
    );
    const ids = questions.map((q) => q.id);
    expect(ids).toContain(questionId("vehicle_acquisition", "v1"));
    expect(ids).toContain(questionId("vehicle_acquisition", "v2"));
  });
});

describe("personal spend questions", () => {
  it("asks about a personal merchant", () => {
    const questions = buildQuestions(
      [
        proposal("netflix com dd", {
          kind: "personal",
          confidence: "medium",
          reason: "Streaming entertainment subscription.",
        }),
      ],
      [],
    );

    expect(questions.find((q) => q.kind === "personal_spend")).toMatchObject({
      kind: "personal_spend",
      reason: "Streaming entertainment subscription.",
    });
  });

  it("stops asking once the customer has left it out", () => {
    const questions = buildQuestions(
      [
        proposal("netflix com dd", {
          kind: "personal",
          confidence: "medium",
          reason: "Streaming entertainment subscription.",
        }),
      ],
      [
        {
          questionId: questionId("personal_spend", "netflix com dd"),
          kind: "personal_spend",
          category: null,
        },
      ],
    );

    expect(questions.some((q) => q.kind === "personal_spend")).toBe(false);
    // And nothing follows it: leaving spend out asks nothing further.
    expect(questions.some((q) => q.kind === "apportionment")).toBe(false);
  });

  // A rescued merchant is a claim like any other, so it inherits the same
  // apportionment tail. Skipping it would confirm the group at 100% business.
  it("asks for apportionment on a rescued personal merchant", () => {
    const questions = buildQuestions(
      [
        proposal("bt broadband", {
          kind: "personal",
          confidence: "medium",
          reason: "Household broadband.",
        }),
      ],
      [
        {
          questionId: questionId("personal_spend", "bt broadband"),
          kind: "personal_spend",
          category: "phone_and_internet",
        },
      ],
    );

    expect(
      questions.some(
        (q) => q.id === questionId("apportionment", "bt broadband"),
      ),
    ).toBe(true);
  });
});

/**
 * The vehicle roster is asked of EVERYONE (decided 2026-08-25).
 *
 * It used to be gated on `hasMotorSpend` — the categoriser having produced a
 * `motor_and_fuel` group — which answered "does this subbie drive?" with
 * evidence that cannot contain the answer. These tests pin the DECISION rather
 * than the mechanism: a subbie with no parsed statements is still offered
 * mileage and a capital allowance, and one with no vehicle can say so and move
 * on.
 */
describe("the vehicle roster is unconditional", () => {
  const car: Vehicle = { id: "v-car", label: "Astra", kind: "car" };

  const noVehicles: Answer = {
    questionId: questionId("vehicle_roster"),
    kind: "vehicle_roster",
    vehicles: [],
  };

  it("asks which vehicles even with NO proposals at all — the cash-fuel subbie", () => {
    // This case has no bank evidence whatsoever, which is the state every live
    // lead has been in (0 parsed statements on quibo-live, 2026-08-25).
    const roster = buildQuestions([], []).find(
      (q) => q.kind === "vehicle_roster",
    );
    expect(roster).toBeDefined();
    // ...and it has to be answerable by someone with no vehicle.
    expect(roster).toMatchObject({ allowNone: true });
  });

  it("asks it ALONGSIDE the case-level questions, not instead of them", () => {
    // A lone vehicle screen in front of the flow everyone already had would be
    // friction charged to every subbie. Nothing below the roster can be
    // withdrawn by its answer, so nothing waits for it.
    const kinds = buildQuestions([], []).map((q) => q.kind);
    expect(kinds).toContain("vehicle_roster");
    expect(kinds).toContain("turnover_declared");
    expect(kinds).toContain("cis_materials_declared");
  });

  it("treats an empty roster as a settled NO, not an outstanding question", () => {
    // Without this the "I didn't use a vehicle" answer would be re-asked
    // forever, which is why the gate could not simply be deleted.
    const questions = buildQuestions([], [noVehicles]);
    expect(questions.some((q) => q.kind === "vehicle_roster")).toBe(false);
    expect(questions.some((q) => q.kind === "motor_method")).toBe(false);
    expect(questions.some((q) => q.kind === "missing_vehicle_costs")).toBe(
      false,
    );
  });

  it("accepts no van even when statements contain motor payments", () => {
    const roster = buildQuestions([motor], []).find(
      (q) => q.kind === "vehicle_roster",
    );
    expect(roster).toMatchObject({ allowNone: true });

    // Motor payments stay out of the claim under the customer's no-van answer.
    expect(
      buildQuestions([motor], [noVehicles]).some(
        (q) => q.kind === "vehicle_roster",
      ),
    ).toBe(false);
  });

  it("carries a car to its capital-allowance questions on ZERO bank lines", () => {
    // The end-to-end point of the decision. Every input here is an ANSWER; no
    // proposal exists, so under the old gate none of this was reachable.
    const rostered: Answer = {
      questionId: questionId("vehicle_roster"),
      kind: "vehicle_roster",
      vehicles: [car],
    };
    const method: Answer = {
      questionId: questionId("motor_method", car.id),
      kind: "motor_method",
      vehicleId: car.id,
      method: "actuals",
      businessMiles: null,
    };

    // First the method, because HMRC's rule is per vehicle.
    expect(
      buildQuestions([], [rostered]).some((q) => q.kind === "motor_method"),
    ).toBe(true);

    // Then the questions that decide the allowance.
    const kinds = buildQuestions([], [rostered, method]).map((q) => q.kind);
    expect(kinds).toContain("vehicle_private_use");
    expect(kinds).toContain("vehicle_acquisition");
    expect(kinds).toContain("missing_vehicle_costs");
  });
});
