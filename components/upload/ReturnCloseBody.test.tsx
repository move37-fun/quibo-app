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
    onPay,
  }: {
    onPay: (paymentId: string, amountPence: number) => Promise<void>;
  }) => (
    <button
      type="button"
      data-testid="new-card"
      onClick={() => void onPay("replacement-1", 9900)}
    >
      Save another card
    </button>
  ),
}));

import { ReturnCloseBody } from "./ReturnCloseBody";

async function confirmDeclaration() {
  for (const checkbox of screen.getAllByRole("checkbox")) {
    fireEvent.click(checkbox);
  }
  fireEvent.click(
    screen.getByRole("button", { name: "Confirm and continue to payment" }),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Confirm and continue to payment" }),
    ).toBeNull(),
  );
}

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
      feePence={9900}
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
      json: async () => ({
        ok: true,
        artifactId: "artifact",
        figureDigest: "digest",
      }),
      blob: async () => new Blob(["%PDF-1.4"], { type: "application/pdf" }),
    };
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL() {
        return "blob:preview";
      }
      static revokeObjectURL() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("shows the exact calculated refund, flat fee and guarantee with no Form questions or preview", () => {
  const { container } = renderBody();
  expect(screen.getByText("Your calculated refund")).toBeTruthy();
  expect(screen.getByText("£2,500.00")).toBeTruthy();
  expect(screen.queryByText("£2,401.00")).toBeNull();
  expect(
    screen.queryByText("Your calculated refund after the £99 fee"),
  ).toBeNull();
  expect(screen.getByText("£99")).toBeTruthy();
  expect(
    screen.getByText(
      "No subscription. No percentage of your refund. Claim a full refund of your £99 fee within three months of your filing date if HMRC pays you nothing or less than £99.",
    ),
  ).toBeTruthy();
  expect(
    container.querySelector(
      "object, iframe, input:not([type=checkbox]), [data-slot=return-preview]",
    ),
  ).toBeNull();
  expect(screen.queryByTestId("identity-form")).toBeNull();
  expect(screen.getAllByRole("checkbox")).toHaveLength(4);
  expect(fetchMock).not.toHaveBeenCalledWith(
    "/api/upload/return-preview",
    expect.anything(),
  );
  expect(screen.queryByTestId("payment-control")).toBeNull();
});
it.each([false, true])(
  "blocks payment until all four confirmations are saved, including recovery=%s",
  async (alreadyAuthorized) => {
    renderBody({
      alreadyAuthorized,
      declarationRecorded: true,
      initialPaymentState: alreadyAuthorized
        ? "payment_failed"
        : "card_required",
    });
    const boxes = screen.getAllByRole("checkbox");
    const continueButton = screen.getByRole("button", {
      name: "Confirm and continue to payment",
    });
    expect((continueButton as HTMLButtonElement).disabled).toBe(true);
    for (const box of boxes.slice(0, 3)) fireEvent.click(box);
    expect((continueButton as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId("payment-control")).toBeNull();
    expect(screen.queryByTestId("new-card")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(boxes[3]);
    fireEvent.click(boxes[0]);
    expect((continueButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(boxes[0]);
    let resolveSave!: (value: unknown) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    fireEvent.click(continueButton);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    for (const box of screen.getAllByRole("checkbox")) {
      expect(
        box.hasAttribute("disabled") ||
          box.getAttribute("aria-disabled") === "true",
      ).toBe(true);
    }
    expect(screen.queryByTestId("payment-control")).toBeNull();
    expect(screen.queryByTestId("new-card")).toBeNull();
    resolveSave({ ok: true, json: async () => ({ ok: true, id: "decl_2" }) });
    await screen.findByTestId(
      alreadyAuthorized ? "new-card" : "payment-control",
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      ownership: { kind: "token", token: "tok_live" },
      confirmations: {
        accurate: true,
        personally_responsible: true,
        checked_income_expenses: true,
        nothing_omitted: true,
      },
    });
  },
);
it("keeps payment inaccessible when saving consent fails", async () => {
  fetchMock.mockResolvedValueOnce({
    ok: false,
    json: async () => ({ ok: false, error: "Could not save confirmation." }),
  });
  renderBody();
  for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
  fireEvent.click(
    screen.getByRole("button", { name: "Confirm and continue to payment" }),
  );
  await screen.findByText("Could not save confirmation.");
  expect(screen.queryByTestId("payment-control")).toBeNull();
  expect(screen.queryByTestId("new-card")).toBeNull();
});
it("starts the calculation explanation collapsed", () => {
  renderBody();
  expect(
    screen
      .getByRole("button", { name: "How your figures were calculated" })
      .getAttribute("aria-expanded"),
  ).toBe("false");
});
it.each(["token", "session"])(
  "waits for an explicit No after payment before downloading for %s",
  async (kind) => {
    renderBody(
      kind === "session"
        ? { token: undefined, ownership: { kind: "session", leadId: "mine" } }
        : {},
    );
    await confirmDeclaration();
    expect(screen.queryByRole("radio", { name: "Yes" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pay successfully" }));
    const downloadButton = await screen.findByRole("button", {
      name: "Download my PDF",
    });
    expect((downloadButton as HTMLButtonElement).disabled).toBe(true);
    expect(
      fetchMock.mock.calls.some(([url]) => url.includes("format=pdf")),
    ).toBe(false);
    fireEvent.click(screen.getByRole("radio", { name: "No" }));
    fireEvent.click(downloadButton);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/prepared-return?format=pdf",
        expect.anything(),
      ),
    );
    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/prepared-return?format=pdf",
    );
    if (!call) throw new Error("Missing paid download request");
    const [, init] = call;
    expect(JSON.parse(init.body)).toEqual({
      ownership:
        kind === "session"
          ? { kind, leadId: "mine" }
          : { kind, token: "tok_live" },
    });
  },
);
it("never downloads after a failed payment", async () => {
  renderBody();
  await confirmDeclaration();
  fireEvent.click(screen.getByRole("button", { name: "Payment declined" }));
  await screen.findByText("Payment was not taken");
  expect(fetchMock.mock.calls.some(([url]) => url.includes("format=pdf"))).toBe(
    false,
  );
});
it("keeps pending payment locked", () => {
  renderBody({
    alreadyAuthorized: true,
    needsCard: false,
    initialPaymentState: "payment_pending",
  });
  expect(screen.getByText(/Your bank is confirming/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Download my PDF" })).toBeNull();
});
it("offers a paid download after reload without charging or collecting details", async () => {
  renderBody({ alreadyAuthorized: true, initialPaymentState: "ready" });
  fireEvent.click(screen.getByRole("radio", { name: "No" }));
  fireEvent.click(screen.getByRole("button", { name: "Download my PDF" }));
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/prepared-return?format=pdf",
      expect.anything(),
    ),
  );
  expect(screen.queryByTestId("identity-form")).toBeNull();
  expect(screen.queryByTestId("payment-control")).toBeNull();
});

it("shows the warning, contact form and document uploader inline for Yes and keeps the PDF locked", () => {
  renderBody({ alreadyAuthorized: true, initialPaymentState: "ready" });
  expect(
    screen.getByRole("radio", { name: "Yes" }).getAttribute("aria-checked"),
  ).toBe("false");
  expect(
    screen.getByRole("radio", { name: "No" }).getAttribute("aria-checked"),
  ).toBe("false");
  fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
  expect(screen.getByText(/Your return needs additional pages/)).toBeTruthy();
  expect(screen.getByLabelText("Your name")).toBeTruthy();
  expect(screen.getByLabelText("Email")).toBeTruthy();
  expect(screen.getByLabelText("Supporting documents")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Send message and documents" }),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Download my PDF" })).toBeNull();
  expect(
    screen.queryByRole("link", { name: /File online with HMRC/ }),
  ).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("retries the exact replacement setup confirmed by the card form", async () => {
  renderBody({
    alreadyAuthorized: true,
    initialPaymentState: "payment_failed",
  });
  await confirmDeclaration();
  fireEvent.click(screen.getByRole("button", { name: "Save another card" }));

  await waitFor(() =>
    expect(
      fetchMock.mock.calls.some(([url]) => url === "/api/billing/retry"),
    ).toBe(true),
  );
  const call = fetchMock.mock.calls.find(
    ([url]) => url === "/api/billing/retry",
  );
  expect(JSON.parse(call?.[1].body)).toMatchObject({
    ownership: { kind: "token", token: "tok_live" },
    paymentId: "replacement-1",
  });
});

it.each(["card_required", "payment_pending", "payment_failed"] as const)(
  "withholds online filing guidance before successful payment (%s)",
  (initialPaymentState) => {
    const { container } = renderBody({ initialPaymentState });
    expect(
      screen.queryByRole("link", { name: /File online with HMRC/ }),
    ).toBeNull();
    expect(
      container.querySelector('[data-slot="online-filing-guidance"]'),
    ).toBeNull();
  },
);

it("shows the PDF download before online filing after payment", () => {
  renderBody({ initialPaymentState: "ready", alreadyAuthorized: true });
  const download = screen.getByRole("button", { name: "Download my PDF" });
  const online = screen.getByRole("link", { name: /File online with HMRC/ });
  const support = screen.getByRole("button", {
    name: "Need a correction? Contact support",
  });
  expect(
    online.compareDocumentPosition(support) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    download.compareDocumentPosition(online) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(online.getAttribute("href")).toBe(
    "https://www.gov.uk/log-in-file-self-assessment-tax-return",
  );
  expect(screen.getByText(/31 January 2027/)).toBeTruthy();
  expect(screen.getByText(/does not submit your return/)).toBeTruthy();
});

it("links a filed revision to HMRC's amendment process", () => {
  renderBody({
    initialPaymentState: "ready",
    alreadyAuthorized: true,
    filed: true,
  });
  expect(
    screen
      .getByRole("link", { name: /Amend your return with HMRC/ })
      .getAttribute("href"),
  ).toBe("https://www.gov.uk/self-assessment-tax-returns/corrections");
  expect(screen.queryByText(/standard online deadline/)).toBeNull();
});
