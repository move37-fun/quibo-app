// lib/expense-form/fields.test.ts
import { describe, expect, it } from "vitest";
import { questionId } from "@/lib/live-questions/types";
import { FORM_COPY } from "./copy";
import { fieldsFor, visibleCardFields } from "./fields";
import type { CardAnswerValue } from "./types";

function ctx(over: Partial<Parameters<typeof fieldsFor>[0]> = {}) {
  return {
    presentation: "tools_materials" as const,
    merchantKey: "travis perkins",
    merchants: ["Travis Perkins", "Screwfix"],
    statementTotalPence: 1_020_000,
    vehicleId: null,
    vehicleKind: null,
    arrangementEstablished: false,
    answers: new Map<string, CardAnswerValue>(),
    confirmQuestionId: null,
    exclusionReason: null,
    // The card's correction is still unmade by default — the state every
    // existing case here was written against.
    rescued: false,
    ...over,
  };
}

describe("fieldsFor", () => {
  it("names the merchants and the total in the tools helper text", () => {
    const [choice] = fieldsFor(ctx());
    expect(choice.label).toBe("Were these purchases for work?");
    expect(choice.help).toBe(
      "We found £10,200.00 at Travis Perkins and Screwfix. Leave out anything bought for personal use.",
    );
  });

  // Every visible question carries one or two short sentences — Rich requires it,
  // and `help` is non-optional so an un-helped field cannot be constructed.
  it("gives every field helper text", () => {
    for (const presentation of [
      "tools_materials",
      "clothing",
      "phone",
      "vehicle",
      "accountancy",
      "accommodation",
      "other",
    ] as const) {
      for (const field of fieldsFor(ctx({ presentation }))) {
        expect(field.help.length).toBeGreaterThan(0);
      }
    }
  });

  it("reveals the work-amount box only on Some, bounded by the group total", () => {
    const fields = fieldsFor(ctx());
    const amount = fields.find((f) => f.id === "work_amount_minor");
    // `equalsIfAnswered: "all"` (Task 20 fix round 1) is the second accepted
    // value that keeps this box visible through a "Some" -> "All for work"
    // correction — see `CardField.when`'s own doc.
    expect(amount?.when).toEqual({
      field: "business_use",
      equals: "some",
      equalsIfAnswered: "all",
    });
    expect(amount?.minMinor).toBe(0);
    expect(amount?.maxMinor).toBe(1_020_000);

    expect(visibleCardFields(fields, new Map()).map((f) => f.id)).toEqual([
      "business_use",
    ]);
    expect(
      visibleCardFields(
        fields,
        new Map([["business_use", { kind: "choice", value: "some" }]]),
      ).map((f) => f.id),
    ).toEqual(["business_use", "work_amount_minor"]);
  });

  describe("the ALL-if-answered gate (Task 20 fix round 1)", () => {
    /**
     * A FRESH "All for work" — nothing on record for `work_amount_minor` yet
     * — must still hide the box. `equalsIfAnswered` is gated on
     * `answers.has(f.id)`, never on the gate value alone, precisely so this
     * stays true: without that gate, every ALL selection (not only a
     * correction) would show a money box it has no figure for.
     */
    it("stays hidden on a fresh All, with no prior amount on record", () => {
      const fields = fieldsFor(ctx());
      expect(
        visibleCardFields(
          fields,
          new Map([["business_use", { kind: "choice", value: "all" }]]),
        ).map((f) => f.id),
      ).toEqual(["business_use"]);
    });

    /**
     * A CORRECTION — "All for work" with an amount already on record (from a
     * prior "Some") — must keep the box visible, so the corrected figure
     * stays on screen and further editable rather than vanishing the moment
     * the choice flips.
     */
    it("stays visible on a correction, with an amount already on record", () => {
      const fields = fieldsFor(ctx());
      expect(
        visibleCardFields(
          fields,
          new Map([
            ["business_use", { kind: "choice", value: "all" }],
            ["work_amount_minor", { kind: "money", pence: 1_020_000 }],
          ]),
        ).map((f) => f.id),
      ).toEqual(["business_use", "work_amount_minor"]);
    });
  });

  it("relabels the clothing amount away from the generic wording", () => {
    const fields = fieldsFor(ctx({ presentation: "clothing" }));
    const amount = fields.find((f) => f.id === "work_amount_minor");
    expect(amount?.label).toBe("Cost of safety clothing or uniform only");
  });

  it("asks the accountant what the fee covered, revealing one box on Both", () => {
    const fields = fieldsFor(ctx({ presentation: "accountancy" }));
    expect(fields[0].label).toBe("What did the accountant do?");
    // `equalsIfAnswered: "business_accounts"` (Task 20 fix round 1) — the
    // ALL-equivalent for this presentation, distinct from the generic "all"
    // every other `split()` caller uses, which is exactly the shape
    // `isChoiceAllValue` exists to look up rather than hardcode.
    expect(fields[1].when).toEqual({
      field: "service",
      equals: "both",
      equalsIfAnswered: "business_accounts",
    });
  });

  // ⚠️ THE SUPPRESSION ASYMMETRY. A STRUCTURAL fact already established omits the
  // field entirely; an ANSWERED VALUE still renders, prefilled, as an editable
  // summary. Rich's own output emits work_percent for the van and the phone
  // despite both being answered.
  it("asks the vehicle kind when unknown, but reserves payment arrangements for cars", () => {
    const unknown = fieldsFor(
      ctx({ presentation: "vehicle", vehicleId: "veh-1" }),
    ).map((f) => f.id);
    expect(unknown).toContain("vehicle_kind");
    expect(unknown).not.toContain("vehicle_arrangement");

    const van = fieldsFor(
      ctx({
        presentation: "vehicle",
        vehicleId: "veh-1",
        vehicleKind: "van",
      }),
    ).map((f) => f.id);
    expect(van).not.toContain("vehicle_kind");
    expect(van).not.toContain("vehicle_arrangement");
    expect(van).toContain("work_use_percent");

    const car = fieldsFor(
      ctx({ presentation: "vehicle", vehicleId: "veh-2", vehicleKind: "car" }),
    ).map((f) => f.id);
    expect(car).toContain("vehicle_arrangement");

    const carWithArrangement = fieldsFor(
      ctx({
        presentation: "vehicle",
        vehicleId: "veh-2",
        vehicleKind: "car",
        arrangementEstablished: true,
      }),
    ).map((f) => f.id);
    expect(carWithArrangement).not.toContain("vehicle_arrangement");
  });

  it("still renders an answered percentage, prefilled", () => {
    const fields = fieldsFor(
      ctx({
        presentation: "phone",
        merchantKey: "vodafone",
        merchants: ["Vodafone"],
        statementTotalPence: 45_600,
        answers: new Map([
          [
            "work_use_percent",
            { kind: "work_use_percent", percent: 70 as never },
          ],
        ]),
      }),
    );
    const percent = fields.find((f) => f.id === "work_use_percent");
    expect(percent).toBeDefined();
    expect(percent?.answer).toEqual({ kind: "work_use_percent", percent: 70 });
  });

  it("asks an unplaceable group what the payment was for", () => {
    const fields = fieldsFor(
      ctx({ presentation: "other", merchants: ["AMZN Mktp"] }),
    );
    expect(fields.some((f) => f.control === "choice")).toBe(true);
  });

  // Resolution 1 (override of this task's brief): a vehicle card's work-use
  // percentage has no meaning without a named vehicle, so on a vehicle card
  // with `vehicleId: null` the field must render (display-only) with a NULL
  // questionId — never a synthetic "__vehicle__" merchant key, which would mint
  // an id (`apportionment:__vehicle__`) that no real answer can ever match.
  it("gives an unnamed vehicle's work-use percentage a null questionId, never a synthetic merchant key", () => {
    const fields = fieldsFor(ctx({ presentation: "vehicle", vehicleId: null }));
    const percent = fields.find((f) => f.id === "work_use_percent");
    expect(percent).toBeDefined();
    expect(percent?.questionId).toBeNull();

    for (const f of fields) {
      expect(f.questionId ?? "").not.toContain("__vehicle__");
      expect(f.id).not.toContain("__vehicle__");
    }
  });

  // ── Task 5: exclusion-reason dispatch, which WINS over presentation ────────
  it("offers a category picker for a classifier personal call", () => {
    const fields = fieldsFor(
      ctx({ exclusionReason: "personal", merchantKey: "tesco" }),
    );
    const picker = fields.find((f) => f.control === "category");
    expect(picker?.questionId).toBe(questionId("personal_spend", "tesco"));
    expect(picker?.help.length).toBeGreaterThan(0);
  });

  it("offers a correction for a deny-list match", () => {
    const fields = fieldsFor(
      ctx({ exclusionReason: "never_allowable", merchantKey: "dvla" }),
    );
    const picker = fields.find((f) => f.control === "category");
    expect(picker?.questionId).toBe(questionId("deny_list_correction", "dvla"));
  });

  // The deviation note: a cash withdrawal needs an amount as well as a category,
  // which `when: {field, equals}` cannot reveal conditionally, so the runner keeps it.
  it("offers no card control for a cash withdrawal", () => {
    const fields = fieldsFor(
      ctx({ exclusionReason: "cash_withdrawal", merchantKey: "atm" }),
    );
    expect(fields.filter((f) => f.questionId !== null)).toHaveLength(0);
  });

  it("re-offers the ordinary choice control for a customer's own decline", () => {
    const fields = fieldsFor(
      ctx({
        exclusionReason: "declined",
        presentation: "tools_materials",
        merchantKey: "screwfix",
      }),
    );
    expect(fields.find((f) => f.id === "business_use")?.control).toBe("choice");
  });

  // Regression: before this dispatch existed, a `claimed_elsewhere` vehicle card
  // still rendered `workUsePercent`'s `vehicle_private_use:<id>` control whenever a
  // vehicle was named, regardless of method — a control pointing at a question
  // `questions.ts` only ever asks for a vehicle on ACTUALS, so a mileage-locked
  // vehicle showed a live-looking field for a question that was never outstanding.
  // There is nothing to correct on a double-claim refusal (see the `fieldsFor`
  // dispatch's own comment), so this reason must produce no fields at all.
  it("gives a claimed-elsewhere vehicle card no fields", () => {
    expect(
      fieldsFor(
        ctx({ presentation: "vehicle", exclusionReason: "claimed_elsewhere" }),
      ),
    ).toEqual([]);
  });

  // §8: the field asked "Any travel or meals for this trip?" and rendered NO
  // input, because `linked_costs` has no Answer kind. Until the linking lands,
  // the accommodation card must not ask a question it cannot take an answer to.
  it("asks no unanswerable trip-costs question on an overnight stay", () => {
    const fields = fieldsFor(
      ctx({ presentation: "accommodation", merchantKey: "premier inn" }),
    );
    expect(fields.find((f) => f.id === "trip_costs")).toBeUndefined();
    expect(fields.every((f) => f.questionId !== null)).toBe(true);
  });

  it("tells an overnight stay where its travel and meals go instead", () => {
    const fields = fieldsFor(
      ctx({ presentation: "accommodation", merchantKey: "premier inn" }),
    );
    expect(fields.find((f) => f.id === "overnight_work")?.help).toContain(
      FORM_COPY.anythingElse,
    );
  });
});
