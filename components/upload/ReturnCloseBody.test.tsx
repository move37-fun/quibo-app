// @vitest-environment jsdom

/**
 * `ReturnCloseBody` is the screen a subbie pays from, so what it must never do
 * matters more than what it renders.
 *
 * Two properties carry the weight here:
 *
 *  1. The token is a CREDENTIAL. The preview is a POST precisely so it never
 *     sits in a URL, and a regression to `<iframe src={`…/${token}`}>` would
 *     look tidier and put the credential in the address bar, the referrer and
 *     every analytics payload on the page.
 *  2. NOTHING THAT TAKES MONEY RENDERS UNTIL THE RETURN IS ON SCREEN. The
 *     preview route refuses in three places the page's own gate cannot see
 *     (turnover above the short form's ceiling, a net loss, an unsupported form
 *     year), so a subbie can pass every server-side gate and still be someone
 *     whose return we cannot produce. Offering them a card there takes a fee for
 *     a document `/api/prepared-return` then refuses.
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { RecomputeResult } from "@/lib/recompute/types";

vi.mock("@/components/billing/CardMandateForm", () => ({
  CardMandateForm: () => <div data-testid="card-form" />,
}));

import { ReturnCloseBody } from "./ReturnCloseBody";

const RESULT: RecomputeResult = {
  status: "final",
  outstandingCount: 0,
  expenses: {
    confirmedClaimsPence: 500_000,
    missingVehiclePence: 0,
    mileagePence: null,
    useOfHomePence: null,
    totalPence: 500_000,
    withheld: [],
  },
  boxes: {
    box9: 30_000,
    box10: null,
    box20: 5_000,
    box21: 25_000,
    box25: null,
    box24_1: null,
    box28: 25_000,
    box31: 25_000,
    box38: 6_000,
  },
  taxDuePence: 323_180,
  overpaidPence: 276_820,
  withheldDisposalPence: null,
  withheldDisposalReason: null,
  declaredCisMaterialsPence: null,
  capitalAllowancePence: 0,
  capitalAllowances: [],
};

const APPLIED: AppliedAnswers = {
  confirmed: [],
  excluded: [],
  outstanding: [],
};

const fetchMock = vi.fn();
const createObjectURL = vi.fn(() => "blob:preview-1");
const revokeObjectURL = vi.fn();

/** A successful preview response: PDF bytes, nothing else. */
function stubPreview(ok = true, status = 200) {
  fetchMock.mockResolvedValue({
    ok,
    status,
    blob: async () => new Blob(["%PDF-1.4"], { type: "application/pdf" }),
  } as unknown as Response);
}

function renderBody(
  props: Partial<React.ComponentProps<typeof ReturnCloseBody>> = {},
) {
  return render(
    <ReturnCloseBody
      token="tok_live"
      result={RESULT}
      applied={APPLIED}
      flags={[]}
      needsCard={false}
      feePence={null}
      alreadyAuthorized={false}
      {...props}
    />,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  stubPreview();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ReturnCloseBody — the preview request", () => {
  it("POSTs the token as an ownership proof and puts it in no URL", async () => {
    renderBody();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];

    // ⛔ THE CREDENTIAL IS IN THE BODY, NOT THE PATH. An `<iframe src>` would be
    // simpler and would put the token in the address bar and the referrer.
    expect(url).toBe("/api/upload/return-preview");
    expect(url).not.toContain("tok_live");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      ownership: { kind: "token", token: "tok_live" },
    });
  });

  it("renders the returned bytes through an object URL", async () => {
    const { container } = renderBody();

    await waitFor(() =>
      expect(container.querySelector("object")).not.toBeNull(),
    );
    expect(container.querySelector("object")?.getAttribute("data")).toBe(
      "blob:preview-1",
    );
  });

  it("revokes the object URL when the page goes away", async () => {
    // An object URL pins the whole PDF in memory for the life of the document.
    const { container, unmount } = renderBody();
    await waitFor(() =>
      expect(container.querySelector("object")).not.toBeNull(),
    );

    unmount();

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:preview-1");
  });
});

describe("ReturnCloseBody — no return on screen means no payment", () => {
  it("offers no card and no authorise control while the preview is still loading", () => {
    // Synchronous assertion, deliberately: this is the first paint, before the
    // fetch has resolved.
    renderBody({ needsCard: true, feePence: 4_900 });

    expect(screen.queryByTestId("card-form")).toBeNull();
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
    expect(screen.getByText(/getting your return ready/i)).toBeTruthy();
  });

  it("offers no card and no authorise control when the preview is REFUSED", async () => {
    // ⛔ THE ONE THAT COSTS MONEY. A 409 is the preview route saying it cannot
    // produce this return at all — turnover over the short form's ceiling, a net
    // loss, an unsupported form year. `/api/prepared-return` refuses the same
    // case for the same reasons, so a card taken here buys nothing.
    stubPreview(false, 409);
    renderBody({ needsCard: true, feePence: 4_900 });

    await screen.findByText(/needs one of us to look at it/i);

    expect(screen.queryByTestId("card-form")).toBeNull();
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
    // And the sentence that is true here comes with something to press.
    expect(
      screen.getByRole("link", { name: /get in touch/i }).getAttribute("href"),
    ).toBe("/contact");
  });

  it("offers a retry, not a person, when the preview merely failed", async () => {
    // A 500 is our own fault and a reload can genuinely fix it, so this branch
    // must NOT send the subbie to /contact for something that will clear itself.
    stubPreview(false, 500);
    renderBody({ needsCard: true, feePence: 4_900 });

    await screen.findByText(/reload this page to try again/i);

    expect(screen.queryByTestId("card-form")).toBeNull();
    expect(screen.queryByRole("link", { name: /get in touch/i })).toBeNull();
  });

  it("STILL shows an authorised customer their acknowledgement when the preview fails", async () => {
    // The exception, and it must be one: they have already paid. Hiding the
    // acknowledgement of a payment because a document failed to render would be
    // the worse error by a distance.
    stubPreview(false, 500);
    const { container } = renderBody({ alreadyAuthorized: true });

    await waitFor(() =>
      expect(
        container.querySelector('[data-slot="authorised-notice"]'),
      ).not.toBeNull(),
    );
  });
});

describe("ReturnCloseBody — the fee at the moment of the click", () => {
  it("names the stored fee and the trigger it is taken on", async () => {
    renderBody({ needsCard: false, feePence: 4_900 });

    const line = await screen.findByText(/one-off fee/i);
    expect(line.textContent).toContain("£49.00");
    // The trigger is Rich's, and `CardMandateForm` and Terms §3 carry the same
    // sentence. If one changes they all change.
    expect(line.textContent).toContain(
      "once we hand you your completed return to file with HMRC",
    );
  });

  it("names no fee while the card step is still in front of them", async () => {
    // `CardMandateForm` states the amount it is about to have authorised, so a
    // second figure on the same screen is one too many.
    renderBody({ needsCard: true, feePence: 4_900 });

    await screen.findByTestId("card-form");
    expect(screen.queryByText(/one-off fee/i)).toBeNull();
  });

  it("names no fee once the charge has already been taken", async () => {
    renderBody({ alreadyAuthorized: true, feePence: 4_900 });

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText(/one-off fee/i)).toBeNull();
  });
});
