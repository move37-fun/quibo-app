// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CandidateLine } from "@/lib/expense-categorize/types";
import type { AnswerDraft, Question } from "@/lib/live-questions/types";
import { chooseSelectOption, openSelect } from "@/test/select-option";
import { categorySelectItems } from "./CategoryOptions";
import { LiveQuestionsFlow, QuestionRunner } from "./QuestionRunner";

// LiveQuestionsFlow re-derives the outstanding set by asking the App Router to
// re-run the server component. There is no router in jsdom, so this spy is how
// the re-derivation is observed at all.
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own — matches CaseOverview.test.tsx.
afterEach(() => {
  cleanup();
  refresh.mockClear();
});

function chooseCategory(value: string) {
  const trigger = screen.getByRole("combobox");
  const label = categorySelectItems("Not for the business").find(
    (item) => item.value === value,
  )?.label;
  if (!label) throw new Error(`Unknown category: ${value}`);
  const option = trigger
    .getAttribute("aria-label")
    ?.startsWith("How should we treat")
    ? `Actually, this was ${label.toLowerCase()}`
    : value === "not_business" &&
        trigger.getAttribute("aria-label")?.includes("cash withdrawal")
      ? "None of it was for the business"
      : label;
  chooseSelectOption(trigger, option);
}

/**
 * Three real payments, so a group's disclosure has something to disclose.
 * `Pence` is a plain `number` alias, so these are plain literals — no casts.
 * They sum to 10_000, which is the `totalPence` every fixture below now uses,
 * because GroupLines' contract is that the rows account for the whole total.
 */
const threeLines: readonly CandidateLine[] = [
  { date: "2025-05-02", description: "VODAFONE LTD", moneyOutPence: 3_000 },
  { date: "2025-06-02", description: "VODAFONE LTD", moneyOutPence: 3_500 },
  { date: "2025-07-02", description: "VODAFONE LTD", moneyOutPence: 3_500 },
];

const homeQuestion: Question = {
  id: "use_of_home_hours",
  kind: "use_of_home_hours",
};

const apportionQuestion: Question = {
  id: "apportionment:vodafone",
  kind: "apportionment",
  group: {
    merchantKey: "vodafone",
    exampleDescription: "VODAFONE",
    lines: threeLines,
    totalPence: 10_000,
  },
  category: "phone_and_internet",
};

/** The one vehicle almost every test here runs against. */
const VAN = { id: "veh-van", label: "White Transit", kind: "van" } as const;

const motorMethodQuestion: Question = {
  id: `motor_method:${VAN.id}`,
  kind: "motor_method",
  vehicle: VAN,
  // Unlocked: this vehicle has never had a method chosen, so the screen offers
  // the choice. The locked variants are covered separately below.
  locked: null,
};

const missingVehicleQuestion: Question = {
  id: `missing_vehicle_costs:${VAN.id}`,
  kind: "missing_vehicle_costs",
  vehicle: VAN,
};

/** The one vehicle the three capital-allowance question tests below run against. */
const CAR = { id: "veh-car", label: "Astra", kind: "car" } as const;

const vehiclePrivateUseQuestion: Question = {
  id: `vehicle_private_use:${VAN.id}`,
  kind: "vehicle_private_use",
  vehicle: VAN,
};

const vehicleAcquisitionQuestion: Question = {
  id: `vehicle_acquisition:${CAR.id}`,
  kind: "vehicle_acquisition",
  vehicle: CAR,
};

const vehicleCo2Question: Question = {
  id: `vehicle_co2:${CAR.id}`,
  kind: "vehicle_co2",
  vehicle: CAR,
};

const confirmGroupQuestion: Question = {
  id: "confirm_group:b&q",
  kind: "confirm_group",
  group: {
    merchantKey: "b&q",
    exampleDescription: "B&Q",
    lines: threeLines,
    totalPence: 10_000,
  },
  category: "materials",
  reason: "Building materials merchant.",
};

/**
 * A SECOND single-screen question, used by the navigation and save-failure tests
 * below purely as "the next question after `homeQuestion`" — its distinctive
 * reason text is the marker for whether the runner advanced.
 *
 * It was a `capital_item` question until that outcome was deleted (Aaron's
 * cash-basis ruling, 7 Aug 2026 — plant is claimed as an ordinary expense, so
 * there is no set-aside screen). The navigation tests it supports are unrelated
 * to capital treatment, so the fixture was substituted rather than the tests
 * dropped: deleting them would have quietly removed the runner's only coverage
 * of advancing, of staying put on a failed save, and of re-deriving a set.
 */
const secondGroupQuestion: Question = {
  id: "confirm_group:plant hire ltd",
  kind: "confirm_group",
  group: {
    merchantKey: "plant hire ltd",
    exampleDescription: "PLANT HIRE LTD",
    lines: threeLines,
    totalPence: 300_000,
  },
  category: "tools_and_equipment",
  reason: "Plant and equipment supplier.",
};

const placeUnknownQuestion: Question = {
  id: "place_unknown:mystery merchant",
  kind: "place_unknown",
  group: {
    merchantKey: "mystery merchant",
    exampleDescription: "MYSTERY MERCHANT",
    lines: threeLines,
    totalPence: 10_000,
  },
};

const cashWithdrawalQuestion: Question = {
  id: "cash_withdrawal:cash withdrawal barclays",
  kind: "cash_withdrawal",
  group: {
    merchantKey: "cash withdrawal barclays",
    exampleDescription: "CASH WITHDRAWAL BARCLAYS",
    lines: threeLines,
    totalPence: 10_000,
  },
};

const batchQuestions: Question[] = [
  {
    id: "confirm_batch:screwfix",
    kind: "confirm_batch",
    group: {
      merchantKey: "screwfix",
      exampleDescription: "SCREWFIX",
      lines: threeLines,
      totalPence: 10_000,
    },
    category: "tools_and_equipment",
    reason: "Tool retailer.",
  },
  {
    id: "confirm_batch:shell",
    kind: "confirm_batch",
    group: {
      merchantKey: "shell",
      exampleDescription: "SHELL",
      lines: threeLines,
      totalPence: 10_000,
    },
    category: "motor_and_fuel",
    reason: "Fuel retailer.",
  },
];

/**
 * Every single-screen question kind whose answer settles a CLAIM for the
 * whole merchant group, and so must render GroupLines above its answer
 * control (Aaron's condition — see GroupLines.tsx's doc). Deliberately
 * excludes `confirm_batch`, which settles a group claim too but renders as
 * a sweep row rather than its own screen — that one is covered separately by
 * "lets the customer see the payments behind each row of the batch sweep"
 * below.
 *
 * A named list, not four inline literals in the it.each: a new group-claim
 * question kind that isn't added here (with a fixture in `questionOfKind`)
 * ships with no disclosure and nothing fails — which is the exact bug this
 * whole change exists to prevent (mirrors SA100_TR2_QUESTIONS in
 * PrepareReturnForm.test.tsx).
 */
const GROUP_CLAIM_QUESTION_KINDS = [
  "confirm_group",
  "place_unknown",
  "cash_withdrawal",
  "apportionment",
] as const;

/** Looks up a single-screen fixture by its question kind, for the it.each below. */
function questionOfKind(kind: string): Question {
  const byKind: Record<string, Question> = {
    confirm_group: confirmGroupQuestion,
    place_unknown: placeUnknownQuestion,
    cash_withdrawal: cashWithdrawalQuestion,
    apportionment: apportionQuestion,
  };
  const q = byKind[kind];
  if (q === undefined) throw new Error(`no fixture for kind ${kind}`);
  return q;
}

describe("QuestionRunner", () => {
  it("accepts 'fewer than 25 hours' as an answer, not a validation error", () => {
    // USE_OF_HOME_MIN_HOURS_PER_MONTH exists because the bands are NOT a
    // continuous function — treating them as one over-claims for exactly the
    // mostly-on-site subbie the method was checked against.
    render(
      <QuestionRunner questions={[homeQuestion]} onAnswer={async () => true} />,
    );
    expect(screen.getByText(/fewer than 25 hours/i)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the phone guidance without prefilling it", () => {
    render(
      <QuestionRunner
        questions={[apportionQuestion]}
        onAnswer={async () => true}
      />,
    );
    expect(screen.getByText(/around 10%/i)).toBeTruthy();
    // Prefilling would make the apportionment OURS, which is what "software not
    // agents" forbids.
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    expect(input.value).toBe("");
  });

  it("names the single work van and posts a null id for a new one", () => {
    // Ids are minted by the API, never by the client — the method lock hangs
    // off them, so a client-supplied id would let one customer's regulated
    // choice be recorded against another's vehicle.
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[
          {
            id: "vehicle_roster",
            kind: "vehicle_roster",
            known: [],
            allowNone: false,
          },
        ]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByText("Yes"));
    fireEvent.change(screen.getByPlaceholderText(/White Transit/i), {
      target: { value: "White Transit" },
    });
    fireEvent.click(screen.getByText("Continue"));

    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "vehicle_roster",
      kind: "vehicle_roster",
      vehicles: [{ id: null, label: "White Transit", kind: "van" }],
    });
  });

  it("requires a yes or no van answer, while the nickname is optional", () => {
    // NO default segment: car and van now decide a capital allowance, not just
    // a mileage rate, so pre-selecting either would state something the
    // customer never said — the same reasoning as SegmentedRadio's own
    // `value={null}` contract.
    render(
      <QuestionRunner
        questions={[
          {
            id: "vehicle_roster",
            kind: "vehicle_roster",
            known: [],
            allowNone: false,
          },
        ]}
        onAnswer={async () => true}
      />,
    );
    const continueButton = () =>
      screen.getByText("Continue") as HTMLButtonElement;
    expect(continueButton().disabled).toBe(true);
    fireEvent.click(screen.getByText("Yes"));
    expect(continueButton().disabled).toBe(false);
  });

  it("keeps a returning subbie's existing van id", () => {
    // THIS TICK IS the "same vehicle as last year?" answer — it is what carries
    // the method lock forward to the right van rather than to the person.
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[
          {
            id: "vehicle_roster",
            kind: "vehicle_roster",
            known: [VAN],
            allowNone: false,
          },
        ]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByText("Yes"));
    fireEvent.click(screen.getByText("Continue"));

    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "vehicle_roster",
      kind: "vehicle_roster",
      // The known vehicle's own stored kind rides along; the server re-reads it
      // from its own row regardless, so this can never buy a different rate.
      vehicles: [{ id: VAN.id, label: VAN.label, kind: VAN.kind }],
    });
  });

  // The way out of a question everyone is now asked (decided 2026-08-25).
  // Continue is disabled until a vehicle is listed, so without this button a
  // subbie with no vehicle sits on a dead-end screen — which is exactly why the
  // roster used to be gated on categorised motor spend.
  it("lets a subbie say they have no van", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[
          {
            id: "vehicle_roster",
            kind: "vehicle_roster",
            known: [],
            allowNone: true,
          },
        ]}
        onAnswer={onAnswer}
      />,
    );

    // By ROLE, not by text: the card's description mentions the same words, so
    // a text query matches two nodes.
    fireEvent.click(screen.getByText("No"));
    fireEvent.click(screen.getByText("Continue"));

    // An EMPTY roster is the answer — a settled "no", not a skipped question.
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "vehicle_roster",
      kind: "vehicle_roster",
      vehicles: [],
    });
  });

  // The mirror: with motor spend on the case that spend has to belong to a
  // vehicle, so the way out is not offered. Rendering it anyway would let a
  // subbie strand their own fuel unattributable.
  it("offers the no-van answer even when the statements have motor payments", () => {
    render(
      <QuestionRunner
        questions={[
          {
            id: "vehicle_roster",
            kind: "vehicle_roster",
            known: [],
            allowNone: false,
          },
        ]}
        onAnswer={vi.fn(async () => true)}
      />,
    );

    expect(screen.getByText("No")).toBeTruthy();
  });

  // The question that stops a rider being paid at the car rate. Without it the
  // roster would record a motorcycle as a van and recompute would price its
  // miles at 45p against HMRC's 24p.
  it("offers only the one-van journey", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[
          {
            id: "vehicle_roster",
            kind: "vehicle_roster",
            known: [],
            allowNone: false,
          },
        ]}
        onAnswer={onAnswer}
      />,
    );

    expect(screen.queryByText("Car")).toBeNull();
    expect(screen.queryByText("Motorcycle")).toBeNull();
    fireEvent.click(screen.getByText("Yes"));
    fireEvent.click(screen.getByText("Continue"));

    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "vehicle_roster",
      kind: "vehicle_roster",
      vehicles: [{ id: null, label: "Your van", kind: "van" }],
    });
  });

  it("offers NO method choice for a locked vehicle, but still collects the miles", () => {
    // The method is settled; this year's mileage is not, and nothing carries it
    // forward. Suppressing the whole screen would silently zero the claim.
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[{ ...motorMethodQuestion, locked: "mileage" }]}
        onAnswer={onAnswer}
      />,
    );
    expect(screen.queryByText(/^actual costs/i)).toBeNull();
    const milesInput = screen.getByRole("spinbutton") as HTMLInputElement;
    fireEvent.change(milesInput, { target: { value: "8200" } });
    fireEvent.click(screen.getByText("Continue"));

    expect(onAnswer).toHaveBeenCalledWith({
      questionId: `motor_method:${VAN.id}`,
      kind: "motor_method",
      vehicleId: VAN.id,
      method: "mileage",
      businessMiles: 8200,
    });
  });

  it("states what picking each vehicle MEANS on the attribution screen", () => {
    // The consequence is the whole reason the question is being asked, and is
    // not something a subbie should have to infer from a choice made three
    // screens ago.
    const onAnswer = vi.fn(async () => true);
    const CAR = {
      id: "veh-car",
      label: "Blue Astra",
      kind: "car",
    } as const;
    render(
      <QuestionRunner
        questions={[
          {
            id: "vehicle_attribution:shell",
            kind: "vehicle_attribution",
            group: {
              merchantKey: "shell",
              exampleDescription: "SHELL",
              lines: threeLines,
              totalPence: 10_000,
            },
            choices: [
              { vehicle: VAN, method: "mileage" },
              { vehicle: CAR, method: "actuals" },
            ],
          },
        ]}
        onAnswer={onAnswer}
      />,
    );
    expect(
      screen.getByText(/White Transit.*isn't claimed separately/i),
    ).toBeTruthy();
    expect(screen.getByText(/Blue Astra.*this is claimed/i)).toBeTruthy();

    fireEvent.click(screen.getByText(/Blue Astra/i));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "vehicle_attribution:shell",
      kind: "vehicle_attribution",
      vehicleId: CAR.id,
    });
  });

  it("records actuals with no choice and no miles, since mileage is withdrawn", () => {
    // ⛔ REWRITTEN, NOT RELAXED (Rich, 22 Sep 2026). This used to assert that
    // picking "actual costs" from a two-way choice recorded the answer. An
    // unlocked vehicle has no choice any more: actual costs are the only
    // method, so the screen says so and records it on Continue.
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner questions={[motorMethodQuestion]} onAnswer={onAnswer} />,
    );

    // The withdrawn option is not merely unselected, it is absent, and there
    // is no miles field to reach.
    expect(screen.queryByText(/^mileage/i)).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();

    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: `motor_method:${VAN.id}`,
      kind: "motor_method",
      vehicleId: VAN.id,
      method: "actuals",
      businessMiles: null,
    });
  });

  it("STILL asks a mileage-locked vehicle for its miles, because it cannot switch", () => {
    // ⛔ THE HALF THE WITHDRAWAL MUST NOT TAKE WITH IT. gov.uk: "Once you use
    // the flat rates for a vehicle, you must continue to do so as long as you
    // use that vehicle for your business." Losing this question would leave a
    // locked vehicle silently claiming actual costs instead, which breaks the
    // rule and moves the subbie's refund in the same step.
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[{ ...motorMethodQuestion, locked: "mileage" }]}
        onAnswer={onAnswer}
      />,
    );

    const milesInput = screen.getByRole("spinbutton") as HTMLInputElement;
    fireEvent.change(milesInput, { target: { value: "8200" } });
    fireEvent.click(screen.getByText("Continue"));

    expect(onAnswer).toHaveBeenCalledWith({
      questionId: `motor_method:${VAN.id}`,
      kind: "motor_method",
      vehicleId: VAN.id,
      method: "mileage",
      businessMiles: 8200,
    });
  });

  it("treats 'nothing missing' as a complete answer with no amount asked", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[missingVehicleQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByText(/nothing missing/i));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: `missing_vehicle_costs:${VAN.id}`,
      kind: "missing_vehicle_costs",
      vehicleId: VAN.id,
      additionalPence: null,
    });
  });

  it("parses a declared missing-vehicle-cost amount into exact pence", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[missingVehicleQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByText(/there's something missing/i));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Total missing vehicle costs" }),
      {
        target: { value: "123.45" },
      },
    );
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: `missing_vehicle_costs:${VAN.id}`,
      kind: "missing_vehicle_costs",
      vehicleId: VAN.id,
      additionalPence: 12_345,
    });
  });

  it("refuses a negative amount client-side rather than letting the API 400 it", () => {
    // parseAmountToPence exists to read bank statements, where a debit is
    // printed as "-50" or "(50)", so it returns a NEGATIVE for both. The API
    // rejects negative pence outright — without this guard the screen accepted
    // the figure, the button was enabled and the save failed with a generic
    // error the customer could do nothing about.
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[missingVehicleQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByText(/there's something missing/i));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Total missing vehicle costs" }),
      {
        target: { value: "-50" },
      },
    );
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).not.toHaveBeenCalled();

    // The same field still accepts the positive figure, so the guard has not
    // simply disabled the screen.
    fireEvent.change(
      screen.getByRole("textbox", { name: "Total missing vehicle costs" }),
      {
        target: { value: "50" },
      },
    );
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: `missing_vehicle_costs:${VAN.id}`,
      kind: "missing_vehicle_costs",
      vehicleId: VAN.id,
      additionalPence: 5_000,
    });
  });

  it("asks for the private-use share of a named vehicle, with nothing prefilled", () => {
    // Named so a two-vehicle subbie knows which one is being asked about, and
    // framed as the PRIVATE share so it can't be misread as business use.
    render(
      <QuestionRunner
        questions={[vehiclePrivateUseQuestion]}
        onAnswer={async () => true}
      />,
    );
    expect(screen.getByText(/White Transit/)).toBeTruthy();
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    expect(input.value).toBe("");
  });

  it("keeps every outstanding question for one vehicle on one vehicle screen", () => {
    render(
      <QuestionRunner
        questions={[vehicleAcquisitionQuestion, vehicleCo2Question]}
        onAnswer={vi.fn(async () => true)}
      />,
    );

    const vehicle = screen.getByRole("region", {
      name: `${CAR.label} questions`,
    });
    expect(
      within(vehicle).getByText(/buy the Astra during the tax year/i),
    ).toBeTruthy();
    expect(within(vehicle).getByText(/CO2/i)).toBeTruthy();
    expect(screen.getByText("Vehicle 1 of 1")).toBeTruthy();
  });

  it("keeps one vehicle at the same progress position when its next dependent question appears", async () => {
    const onAnswer = vi.fn(async () => true);
    const { rerender } = render(
      <QuestionRunner
        questions={[vehicleAcquisitionQuestion]}
        onAnswer={onAnswer}
      />,
    );

    fireEvent.click(screen.getByRole("radio", { name: /yes/i }));
    fireEvent.change(screen.getByLabelText(/how much/i), {
      target: { value: "12500" },
    });
    fireEvent.click(screen.getByText("Continue"));
    await vi.waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(1));

    // The server refresh replaces the answered fact with the next dependency
    // for the same car. It is still one vehicle beat, not a newly completed
    // beat followed by another one.
    rerender(
      <QuestionRunner questions={[vehicleCo2Question]} onAnswer={onAnswer} />,
    );
    expect(screen.getByText("1 of 1")).toBeTruthy();
    expect(screen.getByText("Vehicle 1 of 1")).toBeTruthy();
    expect(screen.getByText(/CO2/i)).toBeTruthy();
  });

  it("posts the private-use share against the right vehicle", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[vehiclePrivateUseQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "20" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: `vehicle_private_use:${VAN.id}`,
      kind: "vehicle_private_use",
      vehicleId: VAN.id,
      privateUsePercent: 20,
    });
  });

  it("asks for the cost only once the car was bought this year, with nothing pre-selected", () => {
    render(
      <QuestionRunner
        questions={[vehicleAcquisitionQuestion]}
        onAnswer={async () => true}
      />,
    );
    // No cost field until "yes" is picked — an empty box would be
    // indistinguishable from an unanswered question.
    expect(screen.queryByLabelText(/how much/i)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /yes/i }));
    expect(screen.getByLabelText(/how much/i)).toBeTruthy();
  });

  // Aaron, 2026-08-18: a hire-purchase car can qualify for the allowance "but we
  // shouldn't include the finance/interest element as the cost of the car". One
  // figure arrives as `costPence`, so the WORDING is the only thing enforcing
  // that — a cash price and a total payable are indistinguishable once typed.
  // This pins it: the label asked "in total" until 2026-08-20, which invited a
  // monthly payer to add up their payments and over-claim by the whole interest
  // element (all of it, on a new electric car at 100%).
  it("asks for the car's price on its own, never a total that could include interest", () => {
    render(
      <QuestionRunner
        questions={[vehicleAcquisitionQuestion]}
        onAnswer={async () => true}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: /yes/i }));

    const label = screen.getByLabelText(/how much/i);
    expect(label.getAttribute("id")).toBe("vehicle-acquisition-cost");
    // "in total" is the exact phrasing that produced the over-claim.
    expect(document.body.textContent).not.toMatch(/in total/i);
    // And the monthly payer is told what to leave out, not merely not invited in.
    expect(document.body.textContent).toMatch(
      /don't include interest or fees/i,
    );
  });

  it("posts costPence: null when the car was not bought this year", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[vehicleAcquisitionQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: /no/i }));
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: `vehicle_acquisition:${CAR.id}`,
      kind: "vehicle_acquisition",
      vehicleId: CAR.id,
      acquiredInTaxYear: false,
      costPence: null,
    });
  });

  it("posts the parsed cost when the car was bought this year", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[vehicleAcquisitionQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: /yes/i }));
    fireEvent.change(screen.getByLabelText(/how much/i), {
      target: { value: "12500" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: `vehicle_acquisition:${CAR.id}`,
      kind: "vehicle_acquisition",
      vehicleId: CAR.id,
      acquiredInTaxYear: true,
      costPence: 1_250_000,
    });
  });

  it("refuses a negative acquisition cost client-side rather than letting the API 400 it", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[vehicleAcquisitionQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: /yes/i }));
    fireEvent.change(screen.getByLabelText(/how much/i), {
      target: { value: "-50" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("hints that the CO2 figure is on the V5C log book, with no default", () => {
    render(
      <QuestionRunner
        questions={[vehicleCo2Question]}
        onAnswer={async () => true}
      />,
    );
    expect(screen.getByText(/V5C/i)).toBeTruthy();
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    expect(input.value).toBe("");
  });

  it("posts the CO2 figure against the right vehicle", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner questions={[vehicleCo2Question]} onAnswer={onAnswer} />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "120" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: `vehicle_co2:${CAR.id}`,
      kind: "vehicle_co2",
      vehicleId: CAR.id,
      co2GramsPerKm: 120,
    });
  });

  it("refuses a negative cash amount for the same reason", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[cashWithdrawalQuestion]}
        onAnswer={onAnswer}
      />,
    );
    chooseCategory("materials");
    fireEvent.change(
      screen.getByRole("textbox", {
        name: "Business amount of this cash withdrawal",
      }),
      {
        target: { value: "(300)" },
      },
    );
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("answers a low-confidence confirm_group question as accepted or declined", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner questions={[confirmGroupQuestion]} onAnswer={onAnswer} />,
    );
    fireEvent.click(screen.getByText(/that's right/i));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "confirm_group:b&q",
      kind: "confirm_group",
      accepted: true,
      // WAS `null`, CHANGED DELIBERATELY. `null` meant "no override" and
      // `effectiveCategory` then read whatever the STORED proposal says at apply
      // time — but `questionId` is merchant-keyed and `buildQuestions` never
      // re-asks an answered question, so a force re-categorise that moved this
      // merchant to another category filed the claim under something the customer
      // never saw. It also left the append-only evidence row unable to say WHICH
      // proposal was accepted. Pinning the proposed id here is what makes both
      // true: the claim matches the screen, and the row is self-describing.
      category: "materials",
    });
  });

  it("lets the customer say an unplaceable merchant was not for the business", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner questions={[placeUnknownQuestion]} onAnswer={onAnswer} />,
    );
    chooseCategory("not_business");
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "place_unknown:mystery merchant",
      kind: "place_unknown",
      category: null,
    });
  });

  it("never offers use of home as something a transaction can be", () => {
    // Its claim is HMRC's hours-banded flat rate applied to declared hours, so
    // routing a household bill here claimed it in full AND stacked on top of
    // the flat rate — while apportioning household bills is the one method
    // Aaron explicitly declined.
    render(
      <QuestionRunner
        questions={[placeUnknownQuestion]}
        onAnswer={async () => true}
      />,
    );
    openSelect(screen.getByRole("combobox"));
    expect(screen.queryByRole("option", { name: "Use of home" })).toBeNull();
    // The rest of the list is intact — this is a removal of one option, not a
    // broken picker.
    expect(screen.getByRole("option", { name: "Materials" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Motor & fuel" })).toBeTruthy();
  });

  it("routes an unplaceable merchant to the category the customer names", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner questions={[placeUnknownQuestion]} onAnswer={onAnswer} />,
    );
    chooseCategory("materials");
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "place_unknown:mystery merchant",
      kind: "place_unknown",
      category: "materials",
    });
  });

  it("cash withdrawal: 'none of it was business' needs no amount and reports spentPence 0", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[cashWithdrawalQuestion]}
        onAnswer={onAnswer}
      />,
    );
    chooseCategory("not_business");
    // No amount field once "not business" is chosen.
    expect(screen.queryByPlaceholderText(/how much/i)).toBeNull();
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "cash_withdrawal:cash withdrawal barclays",
      kind: "cash_withdrawal",
      category: null,
      spentPence: 0,
    });
  });

  it("cash withdrawal: a business category asks for the amount and reports exact pence", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <QuestionRunner
        questions={[cashWithdrawalQuestion]}
        onAnswer={onAnswer}
      />,
    );
    chooseCategory("materials");
    fireEvent.change(
      screen.getByRole("textbox", {
        name: "Business amount of this cash withdrawal",
      }),
      {
        target: { value: "300" },
      },
    );
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "cash_withdrawal:cash withdrawal barclays",
      kind: "cash_withdrawal",
      category: "materials",
      spentPence: 30_000,
    });
  });

  it("the batch sweep writes ONE row per merchant group, never one row for the screen", () => {
    // Load-bearing: a single "all fine" row would make question_id
    // non-derivable per merchant and break the backup pack's per-merchant story.
    const onAnswer = vi.fn(async () => true);
    render(<QuestionRunner questions={batchQuestions} onAnswer={onAnswer} />);

    // Uncheck the second merchant, leave the first checked, then confirm.
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(2);
    fireEvent.click(checkboxes[1]);
    fireEvent.click(screen.getByText(/confirm and continue/i));

    expect(onAnswer).toHaveBeenCalledTimes(2);
    // Each row carries the category the customer was actually shown, not `null` —
    // see the confirm_group test above for why that value changed, and note that
    // the two rows carry DIFFERENT ids, which a per-screen row could never do.
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "tools_and_equipment",
    });
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "confirm_batch:shell",
      kind: "confirm_batch",
      accepted: false,
      // Recorded on the decline too: the evidence row must say which proposal was
      // rejected. It changes no claim — `accepted: false` excludes the group.
      category: "motor_and_fuel",
    });
  });

  it("moves to the next question after one is answered AND saved", async () => {
    render(
      <QuestionRunner
        questions={[homeQuestion, secondGroupQuestion]}
        onAnswer={async () => true}
      />,
    );
    expect(screen.getByText(/how many hours/i)).toBeTruthy();
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(
      await screen.findByText(/plant and equipment supplier/i),
    ).toBeTruthy();
  });

  it("stays on the question when the answer was NOT saved", async () => {
    // Advancing on a failed save shows progress the customer did not make: the
    // answer exists nowhere, so the flow has moved past a question that is
    // still outstanding.
    const onAnswer = vi.fn(async () => false);
    render(
      <QuestionRunner
        questions={[homeQuestion, secondGroupQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByText("Continue"));

    await vi.waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(1));
    expect(screen.getByText(/how many hours/i)).toBeTruthy();
    expect(screen.queryByText(/plant and equipment supplier/i)).toBeNull();
  });

  it("restarts at the top of a RE-DERIVED question set", async () => {
    // The set genuinely changes as answers land — `apportionment` does not
    // exist until its confirm answer has been given. Carrying the old step
    // index into the new list would skip straight past whatever appeared.
    const { rerender } = render(
      <QuestionRunner
        questions={[homeQuestion, secondGroupQuestion]}
        onAnswer={async () => true}
      />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByText("Continue"));
    await screen.findByText(/plant and equipment supplier/i);

    // The server re-derives: the answered question is gone and an
    // apportionment question has appeared in its place.
    rerender(
      <QuestionRunner
        questions={[apportionQuestion, secondGroupQuestion]}
        onAnswer={async () => true}
      />,
    );
    expect(screen.getByText(/how much of vodafone/i)).toBeTruthy();
  });

  it("renders the batch sweep before any single questions, still as separate rows", () => {
    render(
      <QuestionRunner
        questions={[...batchQuestions, homeQuestion]}
        onAnswer={async () => true}
      />,
    );
    expect(screen.getByText(/quick/i)).toBeTruthy();
    expect(screen.queryByText(/how many hours/i)).toBeNull();
  });

  it("renders a calm empty state with no crash when there is nothing to ask", () => {
    render(<QuestionRunner questions={[]} onAnswer={async () => true} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(GROUP_CLAIM_QUESTION_KINDS)(
    "lets the customer see the individual payments before answering a %s question",
    (kind) => {
      const question = questionOfKind(kind);
      const { container } = render(
        <QuestionRunner
          questions={[question]}
          onAnswer={vi.fn(async () => true)}
        />,
      );
      fireEvent.click(screen.getByText(/3 payments/i));
      expect(
        container.querySelectorAll('[data-slot="group-line"]').length,
      ).toBe(3);
    },
  );

  // The batch sweep accepts EVERY row on one click, with every row pre-checked,
  // so it is the screen Aaron's condition bites hardest on. `batchQuestions`
  // already exists in this file and holds two confirm_batch questions.
  it("lets the customer see the payments behind each row of the batch sweep", () => {
    const { container } = render(
      <QuestionRunner
        questions={batchQuestions}
        onAnswer={vi.fn(async () => true)}
      />,
    );
    const triggers = screen.getAllByText(/3 payments/i);
    expect(triggers.length).toBe(batchQuestions.length);
    for (const trigger of triggers) fireEvent.click(trigger);
    expect(container.querySelectorAll('[data-slot="group-line"]').length).toBe(
      batchQuestions.length * threeLines.length,
    );
  });
});

describe("LiveQuestionsFlow", () => {
  it("POSTs each answer against the ownership proof it was given", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveQuestionsFlow
        ownership={{ kind: "session", leadId: "lead-1" }}
        initialQuestions={[homeQuestion]}
      />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByText("Continue"));

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/dashboard/answers",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          ownership: { kind: "session", leadId: "lead-1" },
          answer: {
            questionId: "use_of_home_hours",
            kind: "use_of_home_hours",
            hoursPerMonth: 10,
          },
        }),
      }),
    );
    vi.unstubAllGlobals();
  });

  it("re-derives the question set after a successful save", async () => {
    // buildQuestions is a pure function of the persisted answers and the set
    // CHANGES as they land — `apportionment` cannot exist until its confirm
    // answer does. Without this refresh it could never appear in the session
    // that created it, and the claim was applied at 100%.
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveQuestionsFlow
        ownership={{ kind: "session", leadId: "lead-1" }}
        initialQuestions={[homeQuestion]}
      />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByText("Continue"));

    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    vi.unstubAllGlobals();
  });

  it("shows an error banner when the save fails, re-derives nothing and does not move on", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveQuestionsFlow
        ownership={{ kind: "session", leadId: "lead-1" }}
        initialQuestions={[homeQuestion, secondGroupQuestion]}
      />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByText("Continue"));

    await screen.findByRole("alert");
    // The unsaved answer keeps its question on screen — buildQuestions is
    // resumable, but skipping ahead would report progress that was not made.
    expect(screen.getByText(/how many hours/i)).toBeTruthy();
    expect(screen.queryByText(/plant and equipment supplier/i)).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("shows an error banner on a network failure, not an uncaught rejection", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveQuestionsFlow
        ownership={{ kind: "session", leadId: "lead-1" }}
        initialQuestions={[homeQuestion]}
      />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByText("Continue"));

    await screen.findByRole("alert");
    vi.unstubAllGlobals();
  });
});

describe("personal_spend", () => {
  const personalQuestion: Question = {
    id: "personal_spend:netflix com dd",
    kind: "personal_spend",
    group: {
      merchantKey: "netflix com dd",
      exampleDescription: "NETFLIX.COM DD",
      lines: threeLines,
      totalPence: 10_000,
    },
    reason: "Streaming entertainment subscription.",
  };

  it("shows personal merchants on one screen, left out by default", async () => {
    const onAnswer = vi.fn().mockResolvedValue(true);
    render(
      <QuestionRunner questions={[personalQuestion]} onAnswer={onAnswer} />,
    );

    expect(screen.getByText("NETFLIX.COM DD")).toBeTruthy();

    // Untouched screen submits the exclusion — skimming is the safe direction,
    // and that is the entire point of this screen.
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(onAnswer).toHaveBeenCalledWith({
      questionId: personalQuestion.id,
      kind: "personal_spend",
      category: null,
    });
  });

  it("defaults EVERY row to left out on a multi-merchant sweep, not just the first", async () => {
    // The single-question fixture above proves the default for one row; the
    // headline behaviour of this branch is that it holds for every row on a
    // real sweep, so this needs at least two.
    const secondPersonalQuestion: Question = {
      id: "personal_spend:gymbox ltd",
      kind: "personal_spend",
      group: {
        merchantKey: "gymbox ltd",
        exampleDescription: "GYMBOX LTD",
        lines: threeLines,
        totalPence: 10_000,
      },
      reason: "Gym membership.",
    };
    const onAnswer = vi.fn().mockResolvedValue(true);
    render(
      <QuestionRunner
        questions={[personalQuestion, secondPersonalQuestion]}
        onAnswer={onAnswer}
      />,
    );

    expect(screen.getAllByRole("combobox")).toHaveLength(2);

    // Untouched screen, both rows: submit without changing either select.
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(onAnswer).toHaveBeenCalledTimes(2);
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: personalQuestion.id,
      kind: "personal_spend",
      category: null,
    });
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: secondPersonalQuestion.id,
      kind: "personal_spend",
      category: null,
    });
  });

  it("lets the customer rescue a merchant into a category", async () => {
    const onAnswer = vi.fn().mockResolvedValue(true);
    render(
      <QuestionRunner questions={[personalQuestion]} onAnswer={onAnswer} />,
    );

    chooseCategory("tools_and_equipment");
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(onAnswer).toHaveBeenCalledWith({
      questionId: personalQuestion.id,
      kind: "personal_spend",
      category: "tools_and_equipment",
    });
  });

  // use_of_home is claimed from declared HOURS, never from a transaction, so it
  // must not be offered here any more than on place_unknown — TRANSACTION_CATEGORIES
  // is what enforces that, and this test is what stops a hand-rolled list creeping in.
  it("does not offer use of home as a rescue category", () => {
    const onAnswer = vi.fn().mockResolvedValue(true);
    render(
      <QuestionRunner questions={[personalQuestion]} onAnswer={onAnswer} />,
    );

    expect(screen.queryByRole("option", { name: /use of home/i })).toBeNull();
  });
});

/**
 * Going back and changing an answer — item 16 of the staging sign-off.
 *
 * The flow was forward-only, and not by oversight: the page re-derives the
 * OUTSTANDING question set after every save, so an answered question leaves
 * `questions` immediately and the runner resets to the top of the new list. A
 * subbie who mistyped their turnover reached the authorisation screen with a wrong
 * figure and nothing behind them to go back to.
 *
 * `onAnswer` resolves true throughout, because these cases are about navigation.
 * The failure path (an answer that did not save must not advance) is covered above.
 */
describe("QuestionRunner back-navigation", () => {
  const turnoverQuestion: Question = {
    id: "turnover_declared",
    kind: "turnover_declared",
  };

  const rosterQuestion: Question = {
    id: "vehicle_roster",
    kind: "vehicle_roster",
    known: [],
    allowNone: true,
  };

  // Typed, so `mock.calls[n][0]` is the answer rather than `never` — the
  // assertion that the corrected figure went to the SAME questionId depends on it.
  const saves = () =>
    vi.fn<(answer: AnswerDraft) => Promise<boolean>>(async () => true);
  const backButton = () =>
    screen.queryByRole("button", { name: /change an earlier answer/i });

  /** Answer the use-of-home question with `hours`. */
  function answerHours(hours: string) {
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: hours },
    });
    fireEvent.click(screen.getByText("Continue"));
  }

  /** Answer the turnover question. Two fields, targeted by placeholder. */
  function answerTurnover(paid: string, cis: string) {
    fireEvent.change(screen.getByPlaceholderText("e.g. 32000"), {
      target: { value: paid },
    });
    fireEvent.change(screen.getByPlaceholderText("e.g. 6400"), {
      target: { value: cis },
    });
    fireEvent.click(screen.getByText("Continue"));
  }

  it("offers no way back on the first question", () => {
    render(
      <QuestionRunner
        questions={[homeQuestion, turnoverQuestion]}
        onAnswer={saves()}
      />,
    );

    expect(backButton()).toBeNull();
  });

  it("re-opens the previous question, showing what was said", async () => {
    render(
      <QuestionRunner
        questions={[homeQuestion, turnoverQuestion]}
        onAnswer={saves()}
      />,
    );
    answerHours("10");

    const back = await screen.findByRole("button", {
      name: /change an earlier answer/i,
    });
    fireEvent.click(back);

    expect(screen.getByText(/already answered this one/i)).toBeTruthy();
    // The previous answer is SHOWN, not pre-filled — see PreviousAnswer's doc for
    // why twenty hand-written seed expressions were the worse half of that trade.
    expect(screen.getByText("10 hours a month")).toBeTruthy();
  });

  it("saves the corrected figure against the same question", async () => {
    const onAnswer = saves();
    render(
      <QuestionRunner
        questions={[homeQuestion, turnoverQuestion]}
        onAnswer={onAnswer}
      />,
    );
    answerHours("10");

    fireEvent.click(
      await screen.findByRole("button", { name: /change an earlier answer/i }),
    );
    answerHours("25");

    await vi.waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(2));
    // The SAME questionId, which is what makes this an edit rather than a second
    // answer: live_question_answers is append-only read latest-per-question, so
    // the corrected figure supersedes the first with nothing to clean up.
    expect(onAnswer.mock.calls[1][0]).toEqual({
      questionId: "use_of_home_hours",
      kind: "use_of_home_hours",
      hoursPerMonth: 25,
    });
    // And it rejoins the queue rather than staying on the edited question.
    await vi.waitFor(() =>
      expect(screen.queryByText(/already answered this one/i)).toBeNull(),
    );
  });

  it("walks two answers back when Back is pressed twice", async () => {
    render(
      <QuestionRunner
        questions={[homeQuestion, turnoverQuestion]}
        onAnswer={saves()}
      />,
    );
    answerHours("10");
    await screen.findByText(/What were you paid/i);
    answerTurnover("32000", "6400");

    fireEvent.click(
      await screen.findByRole("button", { name: /change an earlier answer/i }),
    );
    expect(
      screen.getByText("Paid £32,000.00, CIS deducted £6,400.00"),
    ).toBeTruthy();

    // A DEPTH, not a pop: the second press must reach the answer before this one
    // rather than re-opening the same one.
    fireEvent.click(
      screen.getByRole("button", { name: /change an earlier answer/i }),
    );
    expect(screen.getByText("10 hours a month")).toBeTruthy();
  });

  it("leaves the answer alone when the customer backs out of an edit", async () => {
    const onAnswer = saves();
    render(
      <QuestionRunner
        questions={[homeQuestion, turnoverQuestion]}
        onAnswer={onAnswer}
      />,
    );
    answerHours("10");

    fireEvent.click(
      await screen.findByRole("button", { name: /change an earlier answer/i }),
    );
    fireEvent.click(screen.getByText(/leave it as it is/i));

    expect(screen.queryByText(/already answered this one/i)).toBeNull();
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  /**
   * The two answers Back must not offer, and the reason it says so.
   *
   * A roster entry with no id MINTS a `vehicles` row, so re-answering would leave
   * the customer owning two of the same van — and the method lock hangs off the
   * vehicle id, so the duplicate would carry no history. Offering an edit that is
   * then ignored, or that quietly duplicates a vehicle, is worse than offering none.
   */
  it("does not offer to re-answer the vehicle roster, and says why", async () => {
    render(
      <QuestionRunner
        questions={[rosterQuestion, homeQuestion]}
        onAnswer={saves()}
      />,
    );

    fireEvent.click(screen.getByText("No"));
    fireEvent.click(screen.getByText("Continue"));

    // The next question arrives, and there is nothing on the Back path.
    await screen.findByRole("spinbutton");
    expect(backButton()).toBeNull();
    expect(screen.getByText(/vehicles stay on your account/i)).toBeTruthy();
  });

  it("still offers Back once every question is answered", async () => {
    // THE MOMENT THE COMPLAINT WAS ABOUT: reaching the end and finding no way to
    // change an earlier figure.
    render(<QuestionRunner questions={[homeQuestion]} onAnswer={saves()} />);
    answerHours("10");

    await screen.findByText(/nothing left to answer/i);
    expect(backButton()).not.toBeNull();
  });
});
