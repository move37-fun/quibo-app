// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Question } from "@/lib/live-questions/types";
import { LiveQuestionsFlow, QuestionRunner } from "./QuestionRunner";

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own — matches CaseOverview.test.tsx.
afterEach(cleanup);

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
    lines: [],
    totalPence: 10_000,
  },
  category: "phone_and_internet",
};

const motorMethodQuestion: Question = {
  id: "motor_method",
  kind: "motor_method",
};

const missingVehicleQuestion: Question = {
  id: "missing_vehicle_costs",
  kind: "missing_vehicle_costs",
};

const confirmGroupQuestion: Question = {
  id: "confirm_group:b&q",
  kind: "confirm_group",
  group: {
    merchantKey: "b&q",
    exampleDescription: "B&Q",
    lines: [],
    totalPence: 8_000,
  },
  category: "materials",
  reason: "Building materials merchant.",
};

const capitalItemQuestion: Question = {
  id: "capital_item:plant-hire",
  kind: "capital_item",
  group: {
    merchantKey: "plant hire ltd",
    exampleDescription: "PLANT HIRE LTD",
    lines: [],
    totalPence: 300_000,
  },
  category: "other",
  reason: "Looks like a mini-digger.",
};

const placeUnknownQuestion: Question = {
  id: "place_unknown:mystery merchant",
  kind: "place_unknown",
  group: {
    merchantKey: "mystery merchant",
    exampleDescription: "MYSTERY MERCHANT",
    lines: [],
    totalPence: 15_000,
  },
};

const cashWithdrawalQuestion: Question = {
  id: "cash_withdrawal:cash withdrawal barclays",
  kind: "cash_withdrawal",
  group: {
    merchantKey: "cash withdrawal barclays",
    exampleDescription: "CASH WITHDRAWAL BARCLAYS",
    lines: [],
    totalPence: 40_000,
  },
};

const batchQuestions: Question[] = [
  {
    id: "confirm_batch:screwfix",
    kind: "confirm_batch",
    group: {
      merchantKey: "screwfix",
      exampleDescription: "SCREWFIX",
      lines: [],
      totalPence: 5_000,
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
      lines: [],
      totalPence: 12_000,
    },
    category: "motor_and_fuel",
    reason: "Fuel retailer.",
  },
];

describe("QuestionRunner", () => {
  it("accepts 'fewer than 25 hours' as an answer, not a validation error", () => {
    // USE_OF_HOME_MIN_HOURS_PER_MONTH exists because the bands are NOT a
    // continuous function — treating them as one over-claims for exactly the
    // mostly-on-site subbie the method was checked against.
    render(<QuestionRunner questions={[homeQuestion]} onAnswer={() => {}} />);
    expect(screen.getByText(/fewer than 25 hours/i)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the phone guidance without prefilling it", () => {
    render(
      <QuestionRunner questions={[apportionQuestion]} onAnswer={() => {}} />,
    );
    expect(screen.getByText(/around 10%/i)).toBeTruthy();
    // Prefilling would make the apportionment OURS, which is what "software not
    // agents" forbids.
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    expect(input.value).toBe("");
  });

  it("records the motor method choice immediately when actuals is picked, with no miles asked", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionRunner questions={[motorMethodQuestion]} onAnswer={onAnswer} />,
    );
    fireEvent.click(screen.getByText(/^actual costs/i));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "motor_method",
      kind: "motor_method",
      method: "actuals",
      businessMiles: null,
    });
  });

  it("asks for business miles only after mileage is picked, and reports the parsed figure", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionRunner questions={[motorMethodQuestion]} onAnswer={onAnswer} />,
    );
    // No miles question until the method is chosen.
    expect(screen.queryByRole("spinbutton")).toBeNull();

    fireEvent.click(screen.getByText(/^mileage/i));
    const milesInput = screen.getByRole("spinbutton") as HTMLInputElement;
    expect(milesInput.value).toBe("");

    fireEvent.change(milesInput, { target: { value: "8200" } });
    fireEvent.click(screen.getByText("Continue"));

    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "motor_method",
      kind: "motor_method",
      method: "mileage",
      businessMiles: 8200,
    });
  });

  it("treats 'nothing missing' as a complete answer with no amount asked", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionRunner
        questions={[missingVehicleQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByText(/nothing missing/i));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "missing_vehicle_costs",
      kind: "missing_vehicle_costs",
      additionalPence: null,
    });
  });

  it("parses a declared missing-vehicle-cost amount into exact pence", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionRunner
        questions={[missingVehicleQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByText(/there's something missing/i));
    fireEvent.change(screen.getByPlaceholderText("£"), {
      target: { value: "123.45" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "missing_vehicle_costs",
      kind: "missing_vehicle_costs",
      additionalPence: 12_345,
    });
  });

  it("refuses a negative amount client-side rather than letting the API 400 it", () => {
    // parseAmountToPence exists to read bank statements, where a debit is
    // printed as "-50" or "(50)", so it returns a NEGATIVE for both. The API
    // rejects negative pence outright — without this guard the screen accepted
    // the figure, the button was enabled and the save failed with a generic
    // error the customer could do nothing about.
    const onAnswer = vi.fn();
    render(
      <QuestionRunner
        questions={[missingVehicleQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByText(/there's something missing/i));
    fireEvent.change(screen.getByPlaceholderText("£"), {
      target: { value: "-50" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).not.toHaveBeenCalled();

    // The same field still accepts the positive figure, so the guard has not
    // simply disabled the screen.
    fireEvent.change(screen.getByPlaceholderText("£"), {
      target: { value: "50" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "missing_vehicle_costs",
      kind: "missing_vehicle_costs",
      additionalPence: 5_000,
    });
  });

  it("refuses a negative cash amount for the same reason", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionRunner
        questions={[cashWithdrawalQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "materials" },
    });
    fireEvent.change(screen.getByPlaceholderText(/how much/i), {
      target: { value: "(300)" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("answers a low-confidence confirm_group question as accepted or declined", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionRunner questions={[confirmGroupQuestion]} onAnswer={onAnswer} />,
    );
    fireEvent.click(screen.getByText(/that's right/i));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "confirm_group:b&q",
      kind: "confirm_group",
      accepted: true,
      category: null,
    });
  });

  it("acknowledges a capital item without minting a claim", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionRunner questions={[capitalItemQuestion]} onAnswer={onAnswer} />,
    );
    expect(screen.getByText(/mini-digger/i)).toBeTruthy();
    fireEvent.click(screen.getByText("Got it"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "capital_item:plant-hire",
      kind: "capital_item",
      acknowledged: true,
    });
  });

  it("lets the customer say an unplaceable merchant was not for the business", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionRunner questions={[placeUnknownQuestion]} onAnswer={onAnswer} />,
    );
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "not_business" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "place_unknown:mystery merchant",
      kind: "place_unknown",
      category: null,
    });
  });

  it("routes an unplaceable merchant to the category the customer names", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionRunner questions={[placeUnknownQuestion]} onAnswer={onAnswer} />,
    );
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "materials" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "place_unknown:mystery merchant",
      kind: "place_unknown",
      category: "materials",
    });
  });

  it("cash withdrawal: 'none of it was business' needs no amount and reports spentPence 0", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionRunner
        questions={[cashWithdrawalQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "not_business" },
    });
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
    const onAnswer = vi.fn();
    render(
      <QuestionRunner
        questions={[cashWithdrawalQuestion]}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "materials" },
    });
    fireEvent.change(screen.getByPlaceholderText(/how much/i), {
      target: { value: "300" },
    });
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
    const onAnswer = vi.fn();
    render(<QuestionRunner questions={batchQuestions} onAnswer={onAnswer} />);

    // Uncheck the second merchant, leave the first checked, then confirm.
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(2);
    fireEvent.click(checkboxes[1]);
    fireEvent.click(screen.getByText(/confirm and continue/i));

    expect(onAnswer).toHaveBeenCalledTimes(2);
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: null,
    });
    expect(onAnswer).toHaveBeenCalledWith({
      questionId: "confirm_batch:shell",
      kind: "confirm_batch",
      accepted: false,
      category: null,
    });
  });

  it("moves to the next question after one is answered", () => {
    render(
      <QuestionRunner
        questions={[homeQuestion, capitalItemQuestion]}
        onAnswer={() => {}}
      />,
    );
    expect(screen.getByText(/how many hours/i)).toBeTruthy();
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByText("Continue"));
    expect(screen.getByText(/mini-digger/i)).toBeTruthy();
  });

  it("renders the batch sweep before any single questions, still as separate rows", () => {
    render(
      <QuestionRunner
        questions={[...batchQuestions, homeQuestion]}
        onAnswer={() => {}}
      />,
    );
    expect(screen.getByText(/quick/i)).toBeTruthy();
    expect(screen.queryByText(/how many hours/i)).toBeNull();
  });

  it("renders a calm empty state with no crash when there is nothing to ask", () => {
    render(<QuestionRunner questions={[]} onAnswer={() => {}} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("LiveQuestionsFlow", () => {
  it("POSTs each answer against the leadId it was given", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveQuestionsFlow leadId="lead-1" initialQuestions={[homeQuestion]} />,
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
          leadId: "lead-1",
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

  it("shows an error banner when the save fails, without blocking the next question", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveQuestionsFlow
        leadId="lead-1"
        initialQuestions={[homeQuestion, capitalItemQuestion]}
      />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByText("Continue"));

    // A save failure is not retried and does not block moving on — buildQuestions
    // is resumable, so the unsaved answer is simply asked again next visit.
    await screen.findByRole("alert");
    expect(screen.getByText(/mini-digger/i)).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("shows an error banner on a network failure, not an uncaught rejection", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveQuestionsFlow leadId="lead-1" initialQuestions={[homeQuestion]} />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByText("Continue"));

    await screen.findByRole("alert");
    vi.unstubAllGlobals();
  });
});
