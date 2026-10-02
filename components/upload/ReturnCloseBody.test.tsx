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
    ledgerEditable,
    payToDownload,
  }: {
    onAuthorized: () => void;
    onCharge: (status: "succeeded" | "failed") => void;
    filingDetails: Record<string, unknown>;
    ledgerEditable: boolean;
    payToDownload: boolean;
  }) => (
    <div data-testid="payment-control">
      <span>{JSON.stringify(filingDetails)}</span>
      <span>{ledgerEditable ? "Editable ledger" : "Read-only ledger"}</span>
      <span>{payToDownload ? "Pay to download" : "Pay to continue"}</span>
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
  CardMandateForm: ({
    onSaved,
  }: {
    onSaved: (paymentId: string, amountPence: number) => void;
  }) => (
    <button
      type="button"
      data-testid="new-card"
      onClick={() => onSaved("replacement-1", 4900)}
    >
      Save another card
    </button>
  ),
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
      initialFullName="Jane Smith"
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
  fetchMock.mockImplementation(async (url: string) => {
    if (url === "/api/return-declaration") {
      return {
        ok: true,
        status: 201,
        json: async () => ({ ok: true, id: "decl_1" }),
      };
    }
    return {
      ok: true,
      status: 200,
      blob: async () => new Blob(["%PDF-1.4"], { type: "application/pdf" }),
    };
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

it("uses a signed-in case proof and dashboard links on the dashboard Form", async () => {
  renderBody({
    token: undefined,
    ownership: { kind: "session", leadId: "mine" },
    reviewHref: "/dashboard/questions?case=mine#expense-review",
  });
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("/api/upload/return-preview");
  expect(JSON.parse(String(init.body))).toEqual({
    ownership: { kind: "session", leadId: "mine" },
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

it("combines the offer and all four declarations in a plain card before the preview", async () => {
  const { container } = renderBody();
  const button = (await screen.findByRole("button", {
    name: "Continue to filing details",
  })) as HTMLButtonElement;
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
  expect(offer.contains(button)).toBe(true);
  expect(offer.querySelectorAll('[role="checkbox"]')).toHaveLength(4);
  expect(offer.className).toContain("bg-card");
  expect(offer.className).not.toContain("gradient");
  expect(
    screen
      .getByRole("link", { name: "Review preview PDF" })
      .getAttribute("href"),
  ).toBe("#return-preview");
  expect(button.disabled).toBe(true);
  const boxes = screen.getAllByRole("checkbox");
  for (const box of boxes.slice(0, 3)) fireEvent.click(box);
  expect(button.disabled).toBe(true);
  fireEvent.click(boxes[3]);
  expect(button.disabled).toBe(false);
  expect(preview.compareDocumentPosition(explanation)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  expect(explanation.compareDocumentPosition(nextStep)).toBe(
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
    screen.queryByRole("button", { name: "Continue to filing details" }),
  ).toBeNull();
  expect(screen.getByText(/you will not be charged/i)).toBeTruthy();
});

it("does not promise a charge for a return with no fee", async () => {
  renderBody({ needsCard: false, feePence: null });
  await screen.findByRole("button", { name: "Continue to filing details" });
  expect(screen.queryByText(/one-off fee shown before payment/i)).toBeNull();
  expect(screen.getByText(/completed PDF is free/i)).toBeTruthy();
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
    screen.queryByRole("button", { name: "Continue to filing details" }),
  ).toBeNull();
});

it("requires declaration and filing details before offering payment, then reveals the paid download", async () => {
  renderBody();
  const continueButton = (await screen.findByRole("button", {
    name: "Continue to filing details",
  })) as HTMLButtonElement;
  expect(screen.queryByTestId("identity-form")).toBeNull();
  expect(screen.queryByTestId("payment-control")).toBeNull();

  for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
  fireEvent.click(continueButton);
  await waitFor(() => expect(screen.getByText("Before payment")).toBeTruthy());
  expect(
    fetchMock.mock.calls.some(([url]) => url === "/api/return-declaration"),
  ).toBe(true);
  expect(screen.queryByTestId("payment-control")).toBeNull();

  fireEvent.click(screen.getByText("Check details"));
  expect(screen.getByTestId("payment-control")).toBeTruthy();
  expect(screen.getByText(/"fullName":"Test"/)).toBeTruthy();
  expect(screen.getByText("Read-only ledger")).toBeTruthy();
  expect(screen.getByText("Pay to download")).toBeTruthy();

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

it("requires an explicit priced Pay action after saving a replacement card", async () => {
  renderBody({ declarationRecorded: true });
  await screen.findByText("Check details");
  fireEvent.click(screen.getByText("Check details"));
  fireEvent.click(screen.getByText("Payment declined"));

  fireEvent.click(screen.getByRole("button", { name: "Save another card" }));

  expect(
    screen.getByRole("button", {
      name: "Pay £49.00 and download my return",
    }),
  ).toBeTruthy();
  expect(
    fetchMock.mock.calls.some(([url]) => url === "/api/billing/retry"),
  ).toBe(false);
  expect(screen.queryByText("Paid return")).toBeNull();
});
