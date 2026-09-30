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
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import type { FilingFigures } from "@/lib/filing/sa103s-return";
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
    manualCostsPence: 0,
    manualCosts: [],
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
  // No group is line-editable in these fixtures: none of them exercises the
  // ledger, and an empty set declines every per-line control (fail-closed).
  lineEditableMerchantKeys: new Set<string>(),
  groupWorkShareByMerchantKey: new Map(),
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

/** Display-only figures — the route re-reads them from the snapshot. */
const FIGURES: FilingFigures = {
  turnover: 30_000,
  totalAllowableExpenses: 5_000,
  cisDeducted: 6_000,
  capitalAllowances: 0,
  zeroEmissionCarAllowance: 0,
  otherBusinessIncome: 0,
};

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
      declarationRecorded={false}
      figures={FIGURES}
      taxYear="2025/26"
      region="rest_of_uk"
      businessDescription="Construction subcontractor"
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
  it("prices the authorise button itself, from the stored mandate", async () => {
    // ⚠️ THIS SCREEN CARRIED A SUBSTITUTE SENTENCE UNTIL 16 SEP 2026, because
    // "Pay £X and see my form" was false while the form was unreachable here.
    // The declaration and identity steps make it true, so the price moved onto
    // the button and the sentence was DELETED — two places naming one price is
    // how a screen ends up quoting two.
    const { container } = renderBody({ needsCard: false, feePence: 4_900 });

    const button = await screen.findByRole("button", { name: /pay/i });
    expect(button.textContent).toContain("£49.00");
    expect(
      container.querySelector('[data-slot="filing-fee"]')?.textContent,
    ).toContain("£49.00");
    // The substitute line is gone, not merely hidden.
    expect(
      container.querySelector('[data-slot="fee-at-authorise"]'),
    ).toBeNull();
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

/**
 * ⛔ THE TWO GATES AFTER THE MONEY, and the second is the one that cannot be got
 * wrong.
 *
 * `PrepareReturnForm` hard-codes all four declaration confirmations to `true`,
 * and `/api/prepared-return` cannot catch the breach because it re-validates the
 * declaration's version and completeness — which a hard-coded `true` satisfies
 * perfectly. So a form mounted before a `return_declarations` row exists does not
 * fail: it produces a signed-looking return whose declaration nobody made. Every
 * assertion below is therefore about the form being ABSENT, not about the gate
 * being present.
 */
describe("ReturnCloseBody — declaration, then identity", () => {
  /** The identity form, identified by a field only it renders. */
  const identityForm = () =>
    screen.queryByText("Unique Taxpayer Reference (UTR)", {
      selector: "label",
    });
  /**
   * The declaration gate, identified by its HEADING — the intro sentence below
   * it repeats the same words, so a bare text query matches two nodes.
   */
  const declarationGate = () =>
    screen.queryByRole("heading", { name: /before we prepare your return/i });
  const findDeclarationGate = () =>
    screen.findByRole("heading", { name: /before we prepare your return/i });

  it("shows no declaration and no identity form before they authorise", async () => {
    renderBody({ feePence: 4_900 });

    // Waited for, so the absences below are real absences rather than a screen
    // that had not finished its first paint.
    await screen.findByRole("button", { name: /pay/i });

    expect(declarationGate()).toBeNull();
    expect(identityForm()).toBeNull();
  });

  it("shows the declaration once authorised, and STILL no identity form", async () => {
    // ⛔ THE LOAD-BEARING ONE. Authorised but undeclared: the gate is up and the
    // form must not be, because the form's own declaration payload is a
    // hard-coded `true` that the route will accept without question.
    renderBody({ alreadyAuthorized: true, declarationRecorded: false });

    expect(await findDeclarationGate()).toBeTruthy();
    expect(identityForm()).toBeNull();
  });

  it("shows the identity form once a declaration is on record, and no gate", async () => {
    renderBody({ alreadyAuthorized: true, declarationRecorded: true });

    expect(
      await screen.findByText("Unique Taxpayer Reference (UTR)", {
        selector: "label",
      }),
    ).toBeTruthy();
    expect(declarationGate()).toBeNull();
  });

  it("does not reach the identity form on a recorded declaration alone", async () => {
    // Both gates, independently. A declaration exists but nothing has been
    // authorised or paid, so neither the gate nor the form may render.
    renderBody({ alreadyAuthorized: false, declarationRecorded: true });

    await screen.findByRole("button", { name: /authorise|pay/i });

    expect(identityForm()).toBeNull();
  });

  it("reveals the declaration the moment they authorise, without a reload", async () => {
    // `onAuthorized` exists for this: the same fact is read from
    // `return_authorizations` on every load, so this only saves the round trip.
    // Without it the subbie would press "Pay £49.00 and see my form" and be
    // shown nothing to press next, which is the copy defect this journey spent
    // 15 Sep 2026 removing from five screens.
    fetchMock.mockImplementation(async (url: string) =>
      url === "/api/dashboard/authorize"
        ? ({
            ok: true,
            status: 201,
            json: async () => ({
              ok: true,
              charge: "succeeded",
              feePence: 4900,
            }),
          } as unknown as Response)
        : ({
            ok: true,
            status: 200,
            blob: async () =>
              new Blob(["%PDF-1.4"], { type: "application/pdf" }),
          } as unknown as Response),
    );

    renderBody({ feePence: 4_900 });

    const pay = await screen.findByRole("button", { name: /pay/i });
    expect(declarationGate()).toBeNull();

    fireEvent.click(pay);

    expect(await findDeclarationGate()).toBeTruthy();
    // The receipt is still on screen: `AuthorizationFlow` stays mounted, because
    // its done branch is the only place a declined card is ever reported.
    expect(screen.getByText(/we've taken the £49.00 filing fee/i)).toBeTruthy();
    // And still no identity form: authorising is one gate, not both.
    expect(identityForm()).toBeNull();

    // ⛔ AND THE SENTENCE ABOVE IT MUST NOT PROMISE A CALLBACK. The declaration
    // gate is on screen RIGHT NOW and the return is handed over on this page, so
    // "we'll check it over and be in touch about signing and posting your
    // return" was false here (fixed 16 Sep 2026). Asserted on this mount rather
    // than only on the component's own prop, because the prop existing proves
    // nothing about whether this page passes it.
    expect(
      screen.queryByText(/be in touch about signing and posting your return/i),
    ).toBeNull();
    expect(
      screen.getByText(/carry on below to finish your return/i),
    ).toBeTruthy();
  });

  it("reveals the identity form only after the gate's POST has succeeded", async () => {
    // The whole transition, through the real gate: tick every statement, submit,
    // and the form appears BECAUSE a row was written, not because a checkbox
    // was ticked.
    fetchMock.mockImplementation(async (url: string) =>
      url === "/api/return-declaration"
        ? ({
            ok: true,
            status: 201,
            json: async () => ({ ok: true, id: "decl_1" }),
          } as unknown as Response)
        : ({
            ok: true,
            status: 200,
            blob: async () =>
              new Blob(["%PDF-1.4"], { type: "application/pdf" }),
          } as unknown as Response),
    );

    renderBody({ alreadyAuthorized: true, declarationRecorded: false });

    await findDeclarationGate();
    expect(identityForm()).toBeNull();

    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    fireEvent.click(
      screen.getByRole("button", { name: /confirm and continue/i }),
    );

    await waitFor(() => expect(identityForm()).not.toBeNull());

    // And the proof it sent is the TOKEN, naming no case — the route resolves
    // the lead itself.
    const call = fetchMock.mock.calls.find(
      (c) => c[0] === "/api/return-declaration",
    ) as [string, RequestInit];
    expect(JSON.parse(String(call[1].body)).ownership).toEqual({
      kind: "token",
      token: "tok_live",
    });
  });

  it("keeps the gate up when the declaration POST is refused", async () => {
    // A refused declaration must leave the form unmounted: the failure mode this
    // whole block exists for is a form reachable without a recorded row.
    fetchMock.mockImplementation(async (url: string) =>
      url === "/api/return-declaration"
        ? ({
            ok: false,
            status: 500,
            json: async () => ({ ok: false, error: "Could not save." }),
          } as unknown as Response)
        : ({
            ok: true,
            status: 200,
            blob: async () =>
              new Blob(["%PDF-1.4"], { type: "application/pdf" }),
          } as unknown as Response),
    );

    renderBody({ alreadyAuthorized: true, declarationRecorded: false });

    await findDeclarationGate();
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    fireEvent.click(
      screen.getByRole("button", { name: /confirm and continue/i }),
    );

    await screen.findByRole("alert");
    expect(identityForm()).toBeNull();
  });
});
