// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import {
  act,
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
  sessionStorage.clear();
  vi.stubGlobal("crypto", webcrypto);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/return-scope-answer") {
      const body = JSON.parse(String(init?.body));
      return Response.json({
        ok: true,
        latest:
          body.action === "read"
            ? null
            : {
                id: body.id,
                answer: body.answer,
                seq: 1,
                submittedAt: "2026-10-21T12:00:00Z",
              },
        ...(body.action === "record" ? { acknowledgedId: body.id } : {}),
      });
    }
    if (url === "/api/return-declaration") {
      return {
        ok: true,
        status: 201,
        json: async () => ({ ok: true, id: "decl_1" }),
      };
    }
    if (url === "/api/contact/details") {
      return Response.json({
        ok: true,
        details: {
          name: "Synthetic Customer",
          email: "synthetic@example.com",
          phone: null,
          trade: null,
        },
      });
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        handover: { taxYear: "2025/26", business: [], figures: [] },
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

async function chooseScope(answer: "Yes" | "No") {
  await waitFor(() =>
    expect(
      screen.getByRole("radio", { name: answer }).getAttribute("aria-disabled"),
    ).not.toBe("true"),
  );
  fireEvent.click(screen.getByRole("radio", { name: answer }));
  await screen.findByText("Answer saved.");
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps the opened filing step in place while a returned tab rechecks the answer", async () => {
  const originalFetch = fetchMock.getMockImplementation();
  let reads = 0;
  let finishRead!: (response: Response) => void;
  const no = {
    id: "saved-no",
    answer: "no",
    seq: 1,
    submittedAt: "2026-10-21T12:00:00Z",
  };
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url === "/api/return-scope-answer") {
      const body = JSON.parse(String(init?.body));
      if (body.action === "read") {
        reads += 1;
        if (reads > 1)
          return new Promise<Response>((resolve) => {
            finishRead = resolve;
          });
        return Response.json({ ok: true, latest: no });
      }
    }
    return originalFetch?.(url, init);
  });
  const { container } = renderBody({
    alreadyAuthorized: true,
    initialPaymentState: "ready",
    needsCard: false,
  });
  await screen.findByRole("heading", {
    name: "File your return online, step by step",
  });
  const step = screen.getByRole("button", { name: /Enter your income/ });
  fireEvent.click(step);
  expect(step.getAttribute("aria-expanded")).toBe("true");
  const guide = container.querySelector('[data-slot="online-filing-guidance"]');
  const accessGate = guide?.parentElement;

  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(reads).toBeGreaterThan(1));
  expect(container.querySelector('[data-slot="online-filing-guidance"]')).toBe(
    guide,
  );
  expect(container.querySelector("#filing-table")).toBeNull();
  expect(accessGate?.classList.contains("invisible")).toBe(true);
  expect(accessGate?.hasAttribute("inert")).toBe(true);

  await act(async () => finishRead(Response.json({ ok: true, latest: no })));
  expect(container.querySelector('[data-slot="online-filing-guidance"]')).toBe(
    guide,
  );
  expect(container.querySelector("#filing-table")).toBeNull();
  expect(step.getAttribute("aria-expanded")).toBe("true");
  expect(accessGate?.classList.contains("invisible")).toBe(false);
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
  "waits for an explicit No after payment before loading the table for %s",
  async (kind) => {
    renderBody(
      kind === "session"
        ? { token: undefined, ownership: { kind: "session", leadId: "mine" } }
        : {},
    );
    await confirmDeclaration();
    expect(screen.queryByRole("radio", { name: "Yes" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pay successfully" }));
    expect(screen.queryByRole("table")).toBeNull();
    expect(
      fetchMock.mock.calls.some(([url]) => url.includes("format=boxes")),
    ).toBe(false);
    await chooseScope("No");
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/prepared-return?format=boxes",
        expect.anything(),
      ),
    );
    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/prepared-return?format=boxes",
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
it("recovers only the filing guide after reload without charging", async () => {
  renderBody({ alreadyAuthorized: true, initialPaymentState: "ready" });
  await chooseScope("No");
  await screen.findByRole("heading", {
    name: "File your return online, step by step",
  });
  expect(
    screen.queryByRole("table", { name: "Figures to enter on HMRC" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
  expect(screen.queryByTestId("payment-control")).toBeNull();
  expect(
    fetchMock.mock.calls.every(
      ([url]) =>
        url.endsWith("format=boxes") || url === "/api/return-scope-answer",
    ),
  ).toBe(true);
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

it("shows the filing guide without a separate table after payment", async () => {
  renderBody({ initialPaymentState: "ready", alreadyAuthorized: true });
  await chooseScope("No");
  const guide = await screen.findByRole("heading", {
    name: "File your return online, step by step",
  });
  const online = screen.getByRole("link", { name: /File online with HMRC/ });
  expect(
    guide.compareDocumentPosition(online) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    screen.queryByRole("table", { name: "Figures to enter on HMRC" }),
  ).toBeNull();
  expect(online.getAttribute("href")).toBe(
    "https://www.gov.uk/log-in-file-self-assessment-tax-return",
  );
  expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
  expect(screen.getByText(/31 January 2027/)).toBeTruthy();
});

it("ends the paid Form with a standalone thank-you card and case support action", async () => {
  const { container } = renderBody({
    initialPaymentState: "ready",
    alreadyAuthorized: true,
  });
  expect(
    screen.queryByRole("heading", { name: "Thank you for using Quibo" }),
  ).toBeNull();
  await chooseScope("No");
  const heading = await screen.findByRole("heading", {
    name: "Thank you for using Quibo",
  });
  const card = heading.closest('[data-slot="card"]');
  const offer = container.querySelector('[data-slot="return-offer"]');
  expect(card).not.toBeNull();
  expect(card?.parentElement).toBe(offer?.parentElement);
  expect(offer?.parentElement?.lastElementChild).toBe(card);
  expect(card?.previousElementSibling?.textContent).toContain(
    "How your figures were calculated",
  );
  expect(card?.textContent).toContain("1 to 2 weeks");
  expect(card?.textContent).toContain("4 weeks or longer");
  expect(card?.querySelector("button")?.textContent).toContain(
    "Any issues? Contact support",
  );
  expect(
    screen.queryByRole("button", {
      name: "Need a correction? Contact support",
    }),
  ).toBeNull();
});

it("links a filed revision to HMRC's amendment process", async () => {
  renderBody({
    initialPaymentState: "ready",
    alreadyAuthorized: true,
    filed: true,
  });
  await chooseScope("No");
  expect(
    (
      await screen.findByRole("link", { name: /Amend your return with HMRC/ })
    ).getAttribute("href"),
  ).toBe("https://www.gov.uk/self-assessment-tax-returns/corrections");
  expect(screen.queryByText(/standard online deadline/)).toBeNull();
  const heading = await screen.findByRole("heading", {
    name: "Thank you for using Quibo",
  });
  const copy = heading.closest('[data-slot="card"]')?.textContent ?? "";
  expect(copy).toContain("submit your amendment");
  expect(copy).not.toContain("submit your return");
});

it("asks only for extra income inline for Yes and keeps the guide locked", async () => {
  renderBody({ alreadyAuthorized: true, initialPaymentState: "ready" });
  expect(
    screen.getByRole("radio", { name: "Yes" }).getAttribute("aria-checked"),
  ).toBe("false");
  expect(
    screen.getByRole("radio", { name: "No" }).getAttribute("aria-checked"),
  ).toBe("false");
  await chooseScope("Yes");
  expect(screen.getByText(/Your return needs additional pages/)).toBeTruthy();
  expect(
    screen.getByLabelText("How much extra income did you earn?"),
  ).toBeTruthy();
  expect(screen.queryByLabelText("Your name")).toBeNull();
  expect(screen.queryByLabelText("Email")).toBeNull();
  expect(screen.queryByLabelText("Supporting documents")).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.getByRole("button", { name: "Send message" })).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
  expect(
    fetchMock.mock.calls.some(([url]) => url.includes("format=boxes")),
  ).toBe(false);
  expect(
    screen.queryByRole("link", { name: /File online with HMRC/ }),
  ).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  const writes = fetchMock.mock.calls.filter(
    ([url, init]) =>
      url === "/api/return-scope-answer" &&
      JSON.parse(init.body).action === "record",
  );
  expect(writes).toHaveLength(1);
  expect(JSON.parse(writes[0][1].body).answer).toBe("yes");
});
