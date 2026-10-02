// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { formCalculationExplanation } from "@/lib/filing/form-calculation-explanation";
import type { FilingFigures } from "@/lib/filing/sa103s-return";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { RecomputeResult } from "@/lib/recompute/types";

vi.mock("@/components/declaration/DeclarationGate", () => ({
  DeclarationGate: ({ onConfirmed }: { onConfirmed: () => void }) => (
    <button type="button" onClick={onConfirmed}>
      Confirm declaration
    </button>
  ),
}));
vi.mock("@/components/file-help/PrepareReturnForm", () => ({
  PrepareReturnForm: ({
    preflightOnly,
    onPreflight,
    autoDownloadWhenReady,
  }: {
    preflightOnly: boolean;
    onPreflight: (body: Record<string, unknown>) => void;
    autoDownloadWhenReady: boolean;
  }) => (
    <div data-testid="identity-form">
      <span>{preflightOnly ? "Before payment" : "Paid return"}</span>
      <span>
        {autoDownloadWhenReady ? "Automatic download" : "Manual download"}
      </span>
      {preflightOnly && (
        <button
          type="button"
          onClick={() => onPreflight({ personal: { fullName: "Test" } })}
        >
          Check details
        </button>
      )}
    </div>
  ),
}));
vi.mock("@/components/dashboard/AuthorizationFlow", () => ({
  AuthorizationFlow: ({
    onAuthorized,
    onCharge,
    filingDetails,
  }: {
    onAuthorized: () => void;
    onCharge: (status: "succeeded" | "failed") => void;
    filingDetails: Record<string, unknown>;
  }) => (
    <div data-testid="payment-control">
      <span>{JSON.stringify(filingDetails)}</span>
      <button
        type="button"
        onClick={() => {
          onCharge("succeeded");
          onAuthorized();
        }}
      >
        Pay successfully
      </button>
      <button
        type="button"
        onClick={() => {
          onCharge("failed");
          onAuthorized();
        }}
      >
        Payment declined
      </button>
    </div>
  ),
}));
vi.mock("@/components/billing/CardMandateForm", () => ({
  CardMandateForm: () => <div data-testid="new-card">Save another card</div>,
}));

import { ReturnCloseBody } from "./ReturnCloseBody";

const RESULT = {
  overpaidPence: 250_000,
  taxDuePence: 350_000,
  boxes: {
    box9: 30_000,
    box10: null,
    box20: 5_000,
    box21: 25_000,
    box24_1: null,
    box25: null,
    box28: 25_000,
    box31: 25_000,
    box38: 6_000,
  },
  expenses: {
    confirmedClaimsPence: 500_000,
    manualCostsPence: 0,
    manualCosts: [],
    missingVehiclePence: 0,
    vanPurchasePence: 0,
    mileagePence: 0,
    useOfHomePence: 0,
    totalPence: 500_000,
    withheld: [],
  },
  capitalAllowances: [],
} as unknown as RecomputeResult;
const APPLIED = {
  confirmed: [],
  excluded: [],
  outstanding: [],
} as unknown as AppliedAnswers;
const FIGURES = {
  turnover: 30_000,
  totalAllowableExpenses: 5_000,
  cisDeducted: 6_000,
  capitalAllowances: 0,
  zeroEmissionCarAllowance: 0,
  otherBusinessIncome: 0,
} as FilingFigures;
const fetchMock = vi.fn();

function renderBody(
  overrides: Partial<React.ComponentProps<typeof ReturnCloseBody>> = {},
) {
  return render(
    <ReturnCloseBody
      token="tok_live"
      result={RESULT}
      applied={APPLIED}
      flags={[]}
      needsCard={true}
      feePence={4900}
      alreadyAuthorized={false}
      declarationRecorded={false}
      figures={FIGURES}
      taxYear="2025/26"
      region="rest_of_uk"
      businessDescription="Construction"
      calculationRows={formCalculationExplanation(
        RESULT,
        "rest_of_uk",
        "2025/26",
      )}
      {...overrides}
    />,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    blob: async () => new Blob(["%PDF-1.4"], { type: "application/pdf" }),
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: () => "blob:preview",
    revokeObjectURL: () => {},
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("fetches the preview with a token in the POST body, never the URL", async () => {
  renderBody();
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("/api/upload/return-preview");
  expect(url).not.toContain("tok_live");
  expect(JSON.parse(String(init.body))).toEqual({
    ownership: { kind: "token", token: "tok_live" },
  });
});

it("explains the route from confirmed figures to PDF boxes beside the preview", async () => {
  renderBody();
  expect(
    await screen.findByText("How your figures were calculated"),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("link", {
        name: "See how your answers became the figures in this PDF",
      })
      .getAttribute("href"),
  ).toBe("#calculation-explanation");
  expect(screen.getByText("SA103S box 20")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Net profit.*£25,000/ }));
  expect(screen.getByText(/£30,000 \+ £0 − £5,000 = £25,000/)).toBeTruthy();
  expect(
    screen.getAllByText(/calculation appendix; no SA103S money box/),
  ).toHaveLength(2);
});

it("puts the payment offer before the preview and links to the next required step", async () => {
  const { container } = renderBody();
  const link = await screen.findByRole("link", { name: "Continue to payment" });
  expect(link.getAttribute("href")).toBe("#complete-return");
  expect(
    screen.getByText(/confirm your declaration and filing details first/i),
  ).toBeTruthy();
  expect(
    screen.getByText(/completed PDF downloads automatically after payment/i),
  ).toBeTruthy();
  const offer = container.querySelector("[data-slot=return-offer]");
  const preview = container.querySelector("[data-slot=return-preview]");
  const nextStep = container.querySelector("#complete-return");
  const explanation = container.querySelector("#calculation-explanation");
  if (!offer || !preview || !nextStep || !explanation) {
    throw new Error("Expected the offer, preview, next step, and explanation");
  }
  expect(offer.compareDocumentPosition(preview)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  expect(nextStep.compareDocumentPosition(explanation)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});

it("stops payment and explains an unsupported preview", async () => {
  fetchMock.mockResolvedValue({
    ok: false,
    status: 409,
    json: async () => ({ error: "unsupported_form_year" }),
  });
  renderBody();
  await screen.findByText(/only for the 2025\/26 tax year/i);
  expect(screen.queryByTestId("payment-control")).toBeNull();
  expect(
    screen.queryByRole("link", { name: "Continue to payment" }),
  ).toBeNull();
  expect(screen.getByText(/you will not be charged/i)).toBeTruthy();
});

it("does not promise a charge for a return with no fee", async () => {
  renderBody({ needsCard: false, feePence: null });
  await screen.findByRole("link", { name: "Complete your return" });
  expect(screen.queryByText(/one-off fee shown before payment/i)).toBeNull();
  expect(
    screen.getByText(
      /completed PDF will download automatically when you finish/i,
    ),
  ).toBeTruthy();
});

it("offers the completed return after a confirmed payment", async () => {
  renderBody({
    alreadyAuthorized: true,
    declarationRecorded: true,
    initialPaymentState: "ready",
  });
  await screen.findByRole("link", { name: "View and download your return" });
  expect(screen.getByText("Payment complete")).toBeTruthy();
  expect(
    screen.queryByRole("link", { name: "Continue to payment" }),
  ).toBeNull();
});

it("requires declaration and filing details before offering payment, then reveals the paid download", async () => {
  renderBody();
  await screen.findByText("Confirm declaration");
  expect(screen.queryByTestId("identity-form")).toBeNull();
  expect(screen.queryByTestId("payment-control")).toBeNull();

  fireEvent.click(screen.getByText("Confirm declaration"));
  expect(screen.getByText("Before payment")).toBeTruthy();
  expect(screen.queryByTestId("payment-control")).toBeNull();

  fireEvent.click(screen.getByText("Check details"));
  expect(screen.getByTestId("payment-control")).toBeTruthy();
  expect(screen.getByText(/"fullName":"Test"/)).toBeTruthy();

  fireEvent.click(screen.getByText("Pay successfully"));
  expect(screen.getByText("Paid return")).toBeTruthy();
  expect(screen.getByText("Automatic download")).toBeTruthy();
});

it("keeps the PDF locked and offers a new card after a decline", async () => {
  renderBody({ declarationRecorded: true });
  await screen.findByText("Check details");
  fireEvent.click(screen.getByText("Check details"));
  fireEvent.click(screen.getByText("Payment declined"));
  expect(screen.getByText("Before payment")).toBeTruthy();
  expect(screen.getByTestId("new-card")).toBeTruthy();
  expect(screen.queryByText("Paid return")).toBeNull();
});
