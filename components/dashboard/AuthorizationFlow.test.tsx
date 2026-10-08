// @vitest-environment jsdom
/**
 * `AuthorizationFlow` is where the money outcome becomes visible or is lost.
 *
 * Authorising is the moment the filing fee is taken (the charge lives at the end
 * of POST /api/dashboard/authorize), and `return_authorizations` is append-only —
 * the customer never repeats this request. So whatever this component does with
 * the response is the ONLY account of the payment they ever get. Before these
 * tests the route reported `charge` and the client discarded it, which meant a
 * successful charge showed no receipt and a DECLINED card showed the plain
 * success screen.
 *
 * The no-mandate case is the regression guard, and it matters more than the
 * charged ones: a customer with no card saved must see no mention of a fee. That
 * case is no longer "the launch cohort" — since 19 Aug 2026 they are priced at £10
 * and do save a card — it is billing being off, or a cohort we have not priced.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { ConfirmedClaim } from "@/lib/live-questions/types";
import type { RecomputeResult } from "@/lib/recompute/types";
import { chooseSelectOption } from "@/test/select-option";
import { AuthorizationFlow } from "./AuthorizationFlow";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/components/billing/CardMandateForm", () => ({
  CardMandateForm: ({
    onSaved,
  }: {
    onSaved: (paymentId: string, amountPence: number) => void;
  }) => (
    <button type="button" onClick={() => onSaved("payment-1", 4900)}>
      Save test card
    </button>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

function claim(claimablePence: number): ConfirmedClaim {
  return {
    proposal: {
      group: {
        merchantKey: "screwfix",
        exampleDescription: "SCREWFIX DIRECT",
        totalPence: claimablePence,
        lines: [],
      },
    } as unknown as ConfirmedClaim["proposal"],
    category: "materials",
    claimablePence,
    evidence: "document",
    // Nothing reduced: this flow's tests are about the authorise round trip, and
    // the basis note is asserted in AuthorizationSummary.test.tsx.
    basis: null,
  };
}

const RESULT: RecomputeResult = {
  status: "final",
  outstandingCount: 0,
  expenses: {
    confirmedClaimsPence: 500_000,
    manualCostsPence: 0,
    manualCosts: [],
    missingVehiclePence: 0,
    mileagePence: null,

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
  declaredCisMaterialsPence: null,
  capitalAllowancePence: 0,
  capitalAllowances: [],
};

const APPLIED: AppliedAnswers = {
  confirmed: [claim(500_000)],
  excluded: [],
  outstanding: [],
  // No group is line-editable in these fixtures: none of them exercises the
  // ledger, and an empty set declines every per-line control (fail-closed).
  lineEditableMerchantKeys: new Set<string>(),
  groupWorkShareByMerchantKey: new Map(),
};

const LEDGER_ROW: LedgerRow = {
  lineKey: "screwfix:2025-05-19:1200",
  merchantKey: "screwfix",
  date: "2025-05-19",
  description: "SCREWFIX DIRECT",
  amountPence: 1200,
  category: "materials",
  workUsePercent: 100,
  source: "line",
  sourceFileIndex: 0,
  notEditableReason: null,
};

/** Stub the authorise route with the body it would return. */
function stubAuthorize(body: unknown, ok = true): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async () =>
      new Response(body === undefined ? "not json" : JSON.stringify(body), {
        status: ok ? 201 : 409,
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderFlow(
  props: Partial<React.ComponentProps<typeof AuthorizationFlow>> = {},
) {
  return render(
    <AuthorizationFlow
      // Stage 4, 16 Sep 2026: the single `leadId` prop became the shared
      // `CaseOwnership` discriminant so the tokenised close can mount the SAME
      // authorise step. This is the session member spelled out; every
      // assertion in this file is unchanged.
      ownership={{ kind: "session", leadId: "lead-1" }}
      result={RESULT}
      applied={APPLIED}
      flags={[]}
      {...props}
    />,
  );
}

async function authorize() {
  fireEvent.click(screen.getByRole("button", { name: /authorise/i }));
  await waitFor(() =>
    expect(screen.getByText(/we've recorded that you're happy/i)).toBeTruthy(),
  );
}

describe("AuthorizationFlow — a lead that has already authorised", () => {
  // The reload half of the production double-charge, 21 Aug 2026. The "done"
  // state lived only in this component's `useState`, so re-rendering the page
  // brought the authorise button back with nothing on screen saying the customer
  // had already authorised and been charged £10.
  beforeEach(() => {
    stubAuthorize({ ok: true, charge: "none", feePence: null });
  });

  it("offers NO authorise button", () => {
    renderFlow({ alreadyAuthorized: true });
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
  });

  it("says the figure is already recorded", () => {
    renderFlow({ alreadyAuthorized: true });
    expect(screen.getByText(/we've recorded that you're happy/i)).toBeTruthy();
  });

  it("claims NOTHING about a card", () => {
    // This render knows nothing about how the earlier charge went, so inventing a
    // receipt would be a statement about someone's money that we cannot support.
    const { container } = renderFlow({ alreadyAuthorized: true });
    expect(container.querySelector('[data-slot="charge-receipt"]')).toBeNull();
    expect(container.querySelector('[data-slot="charge-failed"]')).toBeNull();
  });

  it("never asks for a card, even when one would otherwise be due", () => {
    // needsCard and alreadyAuthorized can both be true if the mandate read fails.
    // Asking a customer who has already paid to save a card would be the worst
    // possible reading of that state.
    renderFlow({ alreadyAuthorized: true, needsCard: true });
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
  });

  it("still offers the authorise button when it has NOT been authorised", () => {
    renderFlow({ alreadyAuthorized: false });
    expect(screen.getByRole("button", { name: /authorise/i })).toBeTruthy();
  });
});

/**
 * ⛔ ONE COMPONENT, TWO MOUNTS, AND THE DONE SENTENCE IS ONLY TRUE ON ONE OF THEM
 * unless the caller says otherwise (fixed 16 Sep 2026).
 *
 * The dashboard hands the case back to us and really does get in touch. The
 * tokenised close renders `DeclarationGate` immediately below this component and
 * the identity form after that, and hands the return over ON THAT PAGE — so a
 * subbie who has just pressed "Pay £X and see my form" was reading that we would
 * be in touch instead, which is the same shape as an instruction a screen gives
 * no way to follow.
 */
describe("AuthorizationFlow — what the done branch promises", () => {
  beforeEach(() => {
    stubAuthorize({ ok: true, charge: "none", feePence: null });
  });

  it("promises to be in touch on the DASHBOARD, which is where that is true", () => {
    // The default, so the live dashboard's wording is unchanged by the new prop.
    renderFlow({ alreadyAuthorized: true });

    expect(
      screen.getByText(/be in touch about signing and posting your return/i),
    ).toBeTruthy();
    expect(screen.queryByText(/carry on below/i)).toBeNull();
  });

  it("points DOWN THE PAGE instead when the next step renders there", () => {
    renderFlow({ alreadyAuthorized: true, onwardStepFollows: true });

    // ⛔ BOTH HALVES. Asserting only that the new sentence appears would pass
    // against an implementation that printed both, which would promise to be in
    // touch AND tell them to carry on in the same breath.
    expect(
      screen.getByText(/carry on below to finish your return/i),
    ).toBeTruthy();
    expect(
      screen.queryByText(/be in touch about signing and posting your return/i),
    ).toBeNull();
  });

  it("directs a declined token payment to save another card", () => {
    stubAuthorize({ ok: true, charge: "failed", feePence: 4900 });
    const { container } = renderFlow({ onwardStepFollows: true });

    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));

    return waitFor(() => {
      const declined = container.querySelector('[data-slot="charge-failed"]');
      expect(declined?.textContent).toMatch(
        /save a new card below and retry payment/i,
      );
    });
  });
});

describe("AuthorizationFlow", () => {
  beforeEach(() => {
    stubAuthorize({ ok: true, charge: "none", feePence: null });
  });

  it("prices the authorise action from the saved mandate", () => {
    // The gap this closes: a customer who ALREADY holds a mandate saw no price at
    // the moment they clicked authorise — the moment their card is charged.
    // `CardMandateForm` showed it when they saved the card, possibly in an earlier
    // session, and the receipt shows it afterwards; in between there was no figure.
    renderFlow({ savedFeePence: 4900 });

    expect(
      screen.getByRole("button", { name: /pay £49\.00 and see my form/i }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Authorise this figure" }),
    ).toBeNull();
  });

  it("leaves the authorise action unpriced when there is no saved mandate", () => {
    // The default, and the regression guard this file already treats as the one
    // that matters most: a customer with no card saved must see no mention of a
    // fee. It is also why `savedFeePence` is optional — the prop is inert until a
    // caller supplies it, so nothing half-built can reach a customer.
    renderFlow();

    expect(
      screen.getByRole("button", { name: "Authorise this figure" }),
    ).toBeTruthy();
    expect(screen.queryByText(/one-off fee/i)).toBeNull();
    expect(screen.queryByText(/£49/)).toBeNull();
  });

  it("does NOT price the card-first screen — the mandate form owns that figure", () => {
    // `needsCard` renders CardMandateForm, which fetches and displays the amount it
    // is about to have authorised. Pricing the summary underneath it too would put
    // two fee figures on one screen, and the mandate form's is the authoritative one
    // (it comes back from the setup-intent that persists it).
    renderFlow({ needsCard: true, savedFeePence: 4900 });

    expect(
      screen.queryByRole("button", { name: /pay £49\.00 and see my form/i }),
    ).toBeNull();
  });

  it("shows the exact saved-card fee on the final payment button", () => {
    const onCardSaved = vi.fn();
    renderFlow({ needsCard: true, payToDownload: true, onCardSaved });

    fireEvent.click(screen.getByRole("button", { name: "Save test card" }));

    expect(onCardSaved).toHaveBeenCalledWith(4900);
    expect(
      screen.getByRole("button", {
        name: "Pay £49.00 and download my return",
      }),
    ).toBeTruthy();
  });

  it("sends ONLY the proof of ownership — never a figure", async () => {
    const fetchMock = stubAuthorize({
      ok: true,
      charge: "none",
      feePence: null,
    });
    renderFlow();
    await authorize();

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("/api/dashboard/authorize");
    // A client-supplied box 20 would let anyone authorise any number, and it
    // would render perfectly on every screen afterwards.
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      ownership: { kind: "session", leadId: "lead-1" },
    });
  });

  it("sends the TOKEN proof unchanged when that is how the caller was mounted", async () => {
    // The tokenised close mounts this same component. What must survive is that
    // the token member goes over the wire as-is and NO lead id is invented
    // beside it: the route resolves the case from the token alone, and a lead
    // id in this body would be an attacker-chosen case with nothing between it
    // and a figure snapshot and a card charge.
    const fetchMock = stubAuthorize({
      ok: true,
      charge: "none",
      feePence: null,
    });
    renderFlow({ ownership: { kind: "token", token: "tok_live" } });
    await authorize();

    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      ownership: { kind: "token", token: "tok_live" },
    });
  });

  it("gives a receipt naming the amount actually charged", async () => {
    stubAuthorize({ ok: true, charge: "succeeded", feePence: 1000 });
    const { container } = renderFlow();
    await authorize();

    const receipt = container.querySelector('[data-slot="charge-receipt"]');
    expect(receipt?.textContent).toContain("£10.00");
    // The statement descriptor is repeated here on purpose: this is when the
    // customer next looks at their statement, and "MOVE37" is not a name they
    // recognise. It comes from config so the card form and this line cannot
    // drift apart.
    expect(receipt?.textContent).toContain("MOVE37");
  });

  it("says the bank is still confirming a processing charge", async () => {
    stubAuthorize({ ok: true, charge: "processing", feePence: 1000 });
    const { container } = renderFlow();
    await authorize();

    expect(
      container.querySelector('[data-slot="charge-receipt"]')?.textContent,
    ).toMatch(/still confirming/i);
  });

  it("TELLS the customer their card was declined, and that the authorisation stands", async () => {
    stubAuthorize({ ok: true, charge: "failed", feePence: 1000 });
    const { container } = renderFlow();
    await authorize();

    const failed = container.querySelector('[data-slot="charge-failed"]');
    // "Nothing has been charged" is the load-bearing half: without it a customer
    // who was never charged has no way to know, and will assume they paid.
    expect(failed?.textContent).toMatch(/nothing has been charged/i);
    // The route saves the authorisation BEFORE charging and never makes it
    // conditional on the card, so this must not read as "do it again".
    expect(failed?.textContent).toMatch(/authorised either way/i);
    expect(container.querySelector('[data-slot="charge-receipt"]')).toBeNull();
  });

  it("says NOTHING about a card when there is no mandate", async () => {
    // charge: "none" — no mandate to charge, so nothing was taken. The regression
    // guard: any mention of a fee here would tell someone who paid nothing that
    // they were charged, which is the one claim we can never make by accident.
    stubAuthorize({ ok: true, charge: "none", feePence: null });
    const { container } = renderFlow();
    await authorize();

    expect(container.querySelector('[data-slot="charge-receipt"]')).toBeNull();
    expect(container.querySelector('[data-slot="charge-failed"]')).toBeNull();
    expect(screen.queryByText(/card/i)).toBeNull();
  });

  it("says nothing about a card when the gate skipped the charge", async () => {
    stubAuthorize({ ok: true, charge: "skipped", feePence: 1000 });
    const { container } = renderFlow();
    await authorize();

    expect(container.querySelector('[data-slot="charge-receipt"]')).toBeNull();
    expect(container.querySelector('[data-slot="charge-failed"]')).toBeNull();
  });

  it("still confirms the authorisation when the response body is unreadable", async () => {
    // The route had already committed the authorisation by the time it answered,
    // so a body we cannot parse must not present as a failure — it must only
    // cost us the fee wording.
    stubAuthorize(undefined);
    const { container } = renderFlow();
    await authorize();

    expect(container.querySelector('[data-slot="charge-receipt"]')).toBeNull();
    expect(container.querySelector('[data-slot="charge-failed"]')).toBeNull();
    expect(container.querySelector('[data-slot="authorise-error"]')).toBeNull();
  });

  it("reports a refused authorisation as an error, not as done", async () => {
    stubAuthorize({ error: "questions_outstanding" }, false);
    const { container } = renderFlow();
    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));

    await waitFor(() =>
      expect(
        container.querySelector('[data-slot="authorise-error"]'),
      ).toBeTruthy(),
    );
    expect(screen.queryByText(/we've recorded that you're happy/i)).toBeNull();
  });

  // The link that carries the AUTHORISED figure into the SA100. It must appear
  // only AFTER authorising, because the prepared-return page is built from the
  // snapshot and refuses without one — offering it earlier would send the
  // customer to a dead end.
  it("offers the prepared return only once the figure is authorised", async () => {
    const { container } = renderFlow({
      preparedReturnHref: "/dashboard/return?case=lead-1",
    });

    expect(
      container.querySelector('[data-slot="prepare-return-cta"]'),
    ).toBeNull();

    await authorize();

    const cta = container.querySelector('[data-slot="prepare-return-cta"]');
    expect(cta?.getAttribute("href")).toBe("/dashboard/return?case=lead-1");
  });

  // Null is what a dark PAPER_POST_FLOW_ENABLED produces, and it must leave the
  // post-authorise screen exactly as it was.
  it("shows no prepared-return link when that flow is dark", async () => {
    const { container } = renderFlow({ preparedReturnHref: null });
    await authorize();

    expect(
      container.querySelector('[data-slot="prepare-return-cta"]'),
    ).toBeNull();
  });
});

describe("AuthorizationFlow — token authorise code", () => {
  const TOKEN_OWNERSHIP = { kind: "token", token: "tok_live" } as const;

  function response(status: number, body: unknown) {
    return new Response(JSON.stringify(body), { status });
  }

  it("reveals the code pane when the token branch requires one", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(409, { error: "code_required" })),
    );
    renderFlow({ ownership: TOKEN_OWNERSHIP });

    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));

    expect(await screen.findByLabelText(/6-digit code/i)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /send me a code/i }),
    ).toBeTruthy();
  });

  it("keeps the fee visible when a phone code is required before charging", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(409, { error: "code_required" })),
    );
    renderFlow({
      ownership: TOKEN_OWNERSHIP,
      savedFeePence: 4900,
      payToDownload: true,
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Pay £49.00 and download my return",
      }),
    );

    expect(
      await screen.findByRole("button", {
        name: "Confirm code and pay £49.00",
      }),
    ).toBeTruthy();
  });

  it("requests a code with the token and names the masked mobile", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(409, { error: "code_required" }))
      .mockResolvedValueOnce(
        response(200, { ok: true, maskedMobile: "•••••••5678" }),
      );
    vi.stubGlobal("fetch", fetchMock);
    renderFlow({ ownership: TOKEN_OWNERSHIP });

    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /send me a code/i }),
    );

    await waitFor(() =>
      expect(screen.getByText(/sent a code to .*5678/i)).toBeTruthy(),
    );
    expect(fetchMock.mock.calls[1][0]).toBe("/api/upload/authorize-code");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
      token: "tok_live",
    });
  });

  it("does not claim a code was sent when delivery fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(response(409, { error: "code_required" }))
        .mockResolvedValueOnce(response(502, { error: "send_failed" })),
    );
    renderFlow({ ownership: TOKEN_OWNERSHIP });

    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /send me a code/i }),
    );

    expect(
      await screen.findByText(/couldn't send a code.*try again/i),
    ).toBeTruthy();
    expect(screen.queryByText(/we sent (you )?a code/i)).toBeNull();
  });

  it("falls back to the existing sign-in route when the lead has no mobile", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(409, { error: "code_required" }))
      .mockResolvedValueOnce(
        response(200, { ok: true, maskedMobile: null, fallback: "sign_in" }),
      )
      .mockResolvedValueOnce(
        response(200, { ok: true, maskedEmail: "d••••@example.com" }),
      );
    vi.stubGlobal("fetch", fetchMock);
    renderFlow({ ownership: TOKEN_OWNERSHIP });

    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /send me a code/i }),
    );

    expect(await screen.findByText(/emailed you a sign-in link/i)).toBeTruthy();
    expect(fetchMock.mock.calls[2][0]).toBe("/api/upload/sign-in-link");
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({
      token: "tok_live",
    });
  });

  it("requires exactly six digits before enabling confirmation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(409, { error: "code_required" })),
    );
    renderFlow({ ownership: TOKEN_OWNERSHIP });
    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));

    const input = await screen.findByLabelText(/6-digit code/i);
    const confirm = screen.getByRole("button", {
      name: /confirm and authorise/i,
    });
    expect(confirm).toHaveProperty("disabled", true);

    fireEvent.change(input, { target: { value: "12a456" } });
    expect(input).toHaveProperty("value", "12456");
    expect(confirm).toHaveProperty("disabled", true);

    fireEvent.change(input, { target: { value: "123456" } });
    expect(confirm).toHaveProperty("disabled", false);
  });

  it("shows the remaining attempts and clears a rejected code", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(409, { error: "code_required" }))
      .mockResolvedValueOnce(
        response(409, { error: "code_invalid", attemptsRemaining: 3 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    renderFlow({ ownership: TOKEN_OWNERSHIP });
    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));

    const input = await screen.findByLabelText(/6-digit code/i);
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.click(
      screen.getByRole("button", { name: /confirm and authorise/i }),
    );

    expect(await screen.findByText(/3 tries left/i)).toBeTruthy();
    expect(screen.getByLabelText(/6-digit code/i)).toHaveProperty("value", "");
  });

  it("carries the valid code through a second-check confirmation", async () => {
    const flags = [
      {
        code: "expense_ratio_high",
        message: "Your expenses are high compared with what you were paid.",
        merchantKey: null,
      },
    ];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(409, { error: "code_required" }))
      .mockResolvedValueOnce(
        response(409, { error: "second_check_flags", flags }),
      )
      .mockResolvedValueOnce(
        response(201, { ok: true, charge: "none", feePence: null }),
      );
    vi.stubGlobal("fetch", fetchMock);
    renderFlow({ ownership: TOKEN_OWNERSHIP });

    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));
    fireEvent.change(await screen.findByLabelText(/6-digit code/i), {
      target: { value: "123456" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /confirm and authorise/i }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /I've checked these/i }),
    );

    await screen.findByText(/we've recorded that you're happy/i);
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({
      ownership: TOKEN_OWNERSHIP,
      acknowledgedFlagCodes: ["expense_ratio_high"],
      code: "123456",
    });
  });
});

describe("AuthorizationFlow — a second check that ASKS rather than refuses", () => {
  // Aaron, 2026-08-18: "If one fires — yes, ask them to double-check and confirm
  // it." His option (a), not (b) halt-for-a-human. PR #265 had implemented the
  // stricter reading, so a 409 is now answerable on screen instead of terminal.
  const FLAGS = [
    {
      code: "expense_ratio_high",
      message: "Your expenses are high compared with what you were paid.",
      merchantKey: null,
    },
  ];

  /** 409 with flags on the first POST, success on the second. */
  function stubFlaggedThenOk() {
    let call = 0;
    // Params are DECLARED so `mock.calls[1]` is indexable — a no-arg vi.fn infers a
    // zero-length tuple and every assertion on the second request fails to compile
    // rather than failing to pass. Same reason the refusal-store mock in
    // app/api/prepared-return/route.test.ts spells its input out.
    const fetchMock = vi.fn(async (_url?: unknown, _init?: RequestInit) => {
      call += 1;
      return call === 1
        ? new Response(
            JSON.stringify({ error: "second_check_flags", flags: FLAGS }),
            { status: 409 },
          )
        : new Response(
            JSON.stringify({ ok: true, charge: "none", feePence: null }),
            { status: 201 },
          );
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  /**
   * The first attempt. Deliberately NOT the file's `authorize()` helper, which
   * waits for the success screen — the whole point here is that it does not appear.
   */
  async function attemptAuthorize() {
    fireEvent.click(
      screen.getByRole("button", { name: /^Authorise this figure$/i }),
    );
    await waitFor(() =>
      expect(
        screen.getByText(/double-check these before you confirm/i),
      ).toBeTruthy(),
    );
  }

  async function reconfirm() {
    fireEvent.click(
      screen.getByRole("button", { name: /I've checked these/i }),
    );
    await waitFor(() =>
      expect(
        screen.getByText(/we've recorded that you're happy/i),
      ).toBeTruthy(),
    );
  }

  it("shows the flagged points instead of a bare failure", async () => {
    // The screen a customer sees is the one that has to be trustworthy: a total the
    // rules think looks aggressive must not read as "something went wrong".
    stubFlaggedThenOk();
    const { container } = renderFlow();
    await attemptAuthorize();

    expect(
      container.querySelector('[data-slot="second-check-prompt"]'),
    ).not.toBeNull();
    expect(container.querySelector('[data-slot="authorise-error"]')).toBeNull();
    expect(
      screen.getByText(/expenses are high compared with what you were paid/i),
    ).toBeTruthy();
  });

  it("names the fee on the final confirmation after a second check", async () => {
    stubFlaggedThenOk();
    renderFlow({ savedFeePence: 4900, payToDownload: true });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Pay £49.00 and download my return",
      }),
    );

    expect(
      await screen.findByRole("button", {
        name: "I've checked these. Pay £49.00 and download my return",
      }),
    ).toBeTruthy();
  });

  it("says they are approving the WHOLE return, not only the flagged points", async () => {
    // Aaron has made this point TWICE — 2026-08-13 ("so long as that doesn't then
    // imply the rest of the information doesn't need their approval") and again on
    // 2026-08-18. It is the thing he cares most about here, and exactly the framing
    // that erodes as screens get tightened, so it is pinned.
    stubFlaggedThenOk();
    renderFlow();
    await attemptAuthorize();

    expect(screen.getByText(/whole return/i)).toBeTruthy();
  });

  it("does not present the threshold as an HMRC limit", async () => {
    // His framing is part of the sign-off: "These are review prompts only, not HMRC
    // limits or an indication that anything below them is automatically correct."
    stubFlaggedThenOk();
    renderFlow();
    await attemptAuthorize();

    expect(screen.getByText(/not HMRC limits/i)).toBeTruthy();
  });

  it("re-POSTs naming the flag codes the customer was shown", async () => {
    // The codes, not a boolean: the route checks them against the flags it
    // recomputes, which is what stops a direct POST waving the check through.
    const fetchMock = stubFlaggedThenOk();
    renderFlow();
    await attemptAuthorize();
    await reconfirm();

    const init = fetchMock.mock.calls[1]?.[1];
    expect(JSON.parse(String(init?.body))).toEqual({
      ownership: { kind: "session", leadId: "lead-1" },
      acknowledgedFlagCodes: ["expense_ratio_high"],
    });
  });

  it("confirms the authorisation after the customer re-confirms", async () => {
    stubFlaggedThenOk();
    const { container } = renderFlow();
    await attemptAuthorize();
    await reconfirm();

    expect(
      container.querySelector('[data-slot="authorised-notice"]'),
    ).not.toBeNull();
  });

  it("withholds flagged authorisation until an inline edit lands and refreshes", async () => {
    let authorizeCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/dispositions")) {
          return new Response(null, { status: 200 });
        }
        authorizeCalls += 1;
        return authorizeCalls === 1
          ? new Response(
              JSON.stringify({
                error: "second_check_flags",
                flags: FLAGS,
              }),
              { status: 409 },
            )
          : new Response(JSON.stringify({ charge: "none", feePence: null }), {
              status: 201,
            });
      }),
    );
    renderFlow({ ledgerRows: [LEDGER_ROW] });
    await attemptAuthorize();
    vi.useFakeTimers();

    fireEvent.click(screen.getByRole("button", { name: /materials/i }));
    // ⚠️ ONE GESTURE NOW, NOT THREE. The row's controls are always open
    // (22 Sep 2026), so changing the category IS the correction: there is no
    // "Change this" to reveal it and no "Save" to commit it.
    chooseSelectOption(
      screen.getByRole("combobox", { name: /^Select category for / }),
      "Other",
    );

    expect(
      screen.queryByRole("button", { name: /I've checked these/i }),
    ).toBeNull();
    expect(screen.getAllByText(/saving your changes/i)).toHaveLength(2);

    await act(async () => {
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
    });

    expect(refresh).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("button", { name: /I've checked these/i }),
    ).toBeTruthy();
  });

  it("still shows a plain failure for a real error, not the flag prompt", async () => {
    // A 500 — or a 409 that is not a second check — must not be dressed up as
    // something the customer can simply click past.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "not_saved" }), { status: 500 }),
      ),
    );
    const { container } = renderFlow();
    fireEvent.click(
      screen.getByRole("button", { name: /^Authorise this figure$/i }),
    );
    await waitFor(() =>
      expect(
        container.querySelector('[data-slot="authorise-error"]'),
      ).not.toBeNull(),
    );
    expect(
      container.querySelector('[data-slot="second-check-prompt"]'),
    ).toBeNull();
  });
});

it("renders only the priced download control in the compact final card", async () => {
  const fetchMock = stubAuthorize({ charge: "succeeded", feePence: 9900 });
  renderFlow({ compact: true, savedFeePence: 9900, payToDownload: true });
  const button = screen.getByRole("button", {
    name: "Pay £99 and download my PDF",
  });
  expect(button).toBeTruthy();
  fireEvent.click(button);
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  const [, init] = fetchMock.mock.calls[0];
  expect(JSON.parse(init.body)).not.toHaveProperty("filingDetails");
});

it("authorizes the exact setup record confirmed by the card form", async () => {
  const fetchMock = stubAuthorize({
    ok: true,
    charge: "succeeded",
    feePence: 4900,
  });
  renderFlow({ needsCard: true });
  fireEvent.click(screen.getByRole("button", { name: "Save test card" }));
  fireEvent.click(screen.getByRole("button", { name: /pay £49/i }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
    paymentId: "payment-1",
  });
});
