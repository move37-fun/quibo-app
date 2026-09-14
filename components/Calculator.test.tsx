// @vitest-environment jsdom

/**
 * Tests for the calculator's resume behaviour.
 *
 * The regressions that matter here are all silent. A step token with nothing
 * behind it renders an empty card rather than an error. A restore that re-fires
 * analytics inflates the funnel by one conversion per refresh, invisibly. And a
 * restore that lands inside PrepareReturnForm asserts four declarations the
 * subbie never made, on a form that renders perfectly.
 *
 * NOT covered (stated so the gap isn't mistaken for coverage): the visual
 * one-frame flash of the input screen before a restore lands (by design — see the
 * spec, §5), and real browser Back-button wiring (see use-step-url.test.tsx).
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
import "../test/dom-stubs";
import { Calculator } from "@/components/Calculator";
import { SA100_TR2_QUESTIONS } from "@/config/hmrc-pdf-layout";
import { SELF_REPORTED_FILING_OPEN } from "@/config/self-reported-filing";
import { SCOTTISH_RATES_SIGNED_OFF } from "@/config/tax-rates";
import { getTradeById, type Trade } from "@/config/trades";
import {
  setTracker,
  type TrackEvent,
  type TrackPayload,
} from "@/lib/analytics/track";
import { RESUME_STORAGE_KEY, type ResumeState } from "@/lib/calculator/resume";
import { CookieConsentProvider } from "@/lib/consent/context";
import type { OnlineHandover } from "@/lib/filing/online-handover";
import { fileInputIn, pdf, pick } from "../test/stubs/file-picker";

// Declared type is Trade (not Trade | undefined) so the narrowing survives
// capture by the closures below — TS reverts to a const's DECLARED type across
// a function boundary, not the flow-narrowed type at the point of this check.
const maybeTrade = getTradeById("plumber");
if (!maybeTrade) throw new Error("fixture trade missing from config/trades.ts");
const trade: Trade = maybeTrade;

const events: TrackEvent[] = [];

function stored(overrides: Partial<ResumeState> = {}): ResumeState {
  return {
    v: 2,
    slug: trade.slug,
    figures: {
      monthlyPay: "3,000",
      cis: "8,400",
      materials: "",
      expenses: "3,500",
      assetPurchases: "",
      assetDisposals: "",
    },
    taxYear: "2025/26",
    showAdvanced: false,
    captured: false,
    ...overrides,
  };
}

function seed(state: ResumeState) {
  window.sessionStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(state));
}

/** Mount at a URL, flushing the mount effects that perform the restore. */
async function mountAt(
  url: string,
  paperPostEnabled = false,
  accountsEnabled = false,
) {
  window.history.replaceState(null, "", url);
  await act(async () => {
    render(
      <CookieConsentProvider>
        <Calculator
          trade={trade}
          expenseRate={0.25}
          paperPostEnabled={paperPostEnabled}
          accountsEnabled={accountsEnabled}
        />
      </CookieConsentProvider>,
    );
  });
}

function currentUrl(): string {
  return `${window.location.pathname}${window.location.search}`;
}

beforeEach(() => {
  events.length = 0;
  setTracker({
    track: (event) => {
      events.push(event);
    },
  });
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  // Several helpers below stub `fetch`; unstubbing here keeps a stub from leaking
  // into the next test, which would answer requests it never set up.
  vi.unstubAllGlobals();
});

describe("Calculator resume", () => {
  it("shows the input step on a clean URL", async () => {
    await mountAt(`/${trade.slug}`);
    expect(screen.getByText("Your CIS refund estimate")).toBeDefined();
  });

  it("persists exactly the six money fields to sessionStorage on submit", async () => {
    // The regression this guards: onCalculate must pass an explicit six-field
    // literal to setSubmitted, never the raw form `values` — a variable is exempt
    // from excess-property checking, so a future non-money field added to
    // inputSchema would otherwise ride along into sessionStorage unnoticed (PII
    // risk, and a corrupt payload that fails resumeStateSchema on the next read).
    await mountAt(`/${trade.slug}`);
    fireEvent.change(screen.getByPlaceholderText("e.g. 3,000"), {
      target: { value: "42,000" },
    });
    await act(async () => {
      fireEvent.click(screen.getByText("See my estimate →"));
    });

    const raw = window.sessionStorage.getItem(RESUME_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const written = JSON.parse(raw as string) as ResumeState;
    expect(Object.keys(written.figures).sort()).toEqual(
      [
        "assetDisposals",
        "assetPurchases",
        "cis",
        "expenses",
        "materials",
        "monthlyPay",
      ].sort(),
    );
  });

  it("falls back to the input step when a step token has nothing behind it", async () => {
    // The regression this exists for: rendering `result` with no estimate shows an
    // empty card, which is strictly worse than starting over.
    await mountAt(`/${trade.slug}?step=result`);
    expect(screen.getByText("Your CIS refund estimate")).toBeDefined();
    expect(currentUrl()).toBe(`/${trade.slug}`);
  });

  it("resumes the result step with the stored figures", async () => {
    seed(stored());
    await mountAt(`/${trade.slug}?step=result`);
    expect(screen.getByText("You could be owed around")).toBeDefined();
    // The income the estimate was built from, proving the figures came back.
    expect(screen.getByText("£45,000")).toBeDefined();
  });

  it("resumes the VAT gate for a total at the threshold", async () => {
    seed(stored({ figures: { ...stored().figures, monthlyPay: "10,000" } }));
    await mountAt(`/${trade.slug}?step=vat`);
    expect(screen.getByText("This one needs a human")).toBeDefined();
  });

  // The region gate, driven through the STORED region rather than the Base UI select:
  // seeding it exercises the same onCalculate path a click would, without depending on
  // portal/popup behaviour in jsdom. Every expectation tracks SCOTTISH_RATES_SIGNED_OFF
  // so re-opening Scotland flips these rather than breaking them.
  describe("the region gate", () => {
    /** The gate's headline, matched loosely because the copy uses a curly apostrophe. */
    const GATE_HEADLINE = /We can.t do Scotland yet/;

    it("blocks the calculation and records the refusal", async () => {
      seed(stored({ region: "scotland" }));
      await mountAt(`/${trade.slug}`);
      fireEvent.change(screen.getByPlaceholderText("e.g. 3,000"), {
        target: { value: "42,000" },
      });
      await act(async () => {
        fireEvent.click(screen.getByText("See my estimate →"));
      });

      if (SCOTTISH_RATES_SIGNED_OFF) {
        expect(screen.getByText("You could be owed around")).toBeDefined();
        expect(events).toContain("calc_done");
        return;
      }

      expect(screen.getByText(GATE_HEADLINE)).toBeDefined();
      // The gate fires its own event precisely BECAUSE this subbie never reaches
      // calc_done — without it, refused demand for a declined market is invisible.
      expect(events).toContain("calc_region_gate");
      // And the estimate must not also be reported: no engine figure was shown.
      expect(events).not.toContain("calc_done");
    });

    it("resumes the gate after a reload", async () => {
      seed(stored({ region: "scotland" }));
      await mountAt(`/${trade.slug}?step=region`);
      if (SCOTTISH_RATES_SIGNED_OFF) return;
      expect(screen.getByText(GATE_HEADLINE)).toBeDefined();
      // A restore is not a new calculation.
      expect(events).toEqual([]);
    });

    it("drops a stale region token once the region is supported again", async () => {
      // The subbie switched their main home back to rest-of-UK. The gate screen must
      // not survive that in the URL, or they are told we cannot help someone we can.
      seed(stored({ region: "rest_of_uk" }));
      await mountAt(`/${trade.slug}?step=region`);
      expect(screen.queryByText(GATE_HEADLINE)).toBe(null);
      expect(currentUrl()).toBe(`/${trade.slug}`);
    });
  });

  it("floors a prepare_return token to file_help while the branch is closed", async () => {
    // Was "lands on the declaration gate, never inside the PII form". Both halves of
    // the self-reported filing branch are now unreachable (SELF_REPORTED_FILING_OPEN
    // is false — finding 13), so the token floors one step further, to the file-help
    // intro. The original invariant it guarded — a restore must never mount
    // PrepareReturnForm and assert four declarations nobody made — holds a fortiori.
    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=prepare_return`, true);
    if (SELF_REPORTED_FILING_OPEN) {
      expect(screen.getByText("Before we prepare your return")).toBeDefined();
      expect(currentUrl()).toBe(`/${trade.slug}?step=declaration`);
    } else {
      expect(screen.getByText("We'll help you file it")).toBeDefined();
      expect(currentUrl()).toBe(`/${trade.slug}?step=file_help`);
    }
  });

  it("offers the document journey on file_help, not a self-reported return", async () => {
    // The bypass this closes (finding 13). The old "Prepare my return →" CTA led to a
    // real, signable SA100 + SA103S built from figures the subbie TYPED — no documents
    // behind them, no second check, and no charge for the £49/£99 deliverable. This
    // context is the strongest case for it: paper post enabled AND real, non-defaulted
    // expenses. The CTA must still be absent, and the one that replaced it must reach
    // the bank-statement step.
    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=file_help`, true);
    expect(screen.getByText("We'll help you file it")).toBeDefined();

    if (SELF_REPORTED_FILING_OPEN) {
      expect(screen.queryByText("Prepare my return →")).not.toBeNull();
      return;
    }

    expect(screen.queryByText("Prepare my return →")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByText("Send us your statements →"));
    });
    expect(currentUrl()).toBe(`/${trade.slug}?step=upload`);
  });

  it("withholds the document-journey CTA when there is no lead to bind an upload to", async () => {
    // `{step === "upload" && leadId}` renders NOTHING without a lead, and file_help IS
    // reachable with a null leadId — onCaptured sends a capture with no id straight to
    // "done", one click away. Offering the CTA there would land the subbie on a blank
    // screen, which is worse than the bypass this change closes.
    seed(stored({ captured: true }));
    await mountAt(`/${trade.slug}?step=file_help`, true);
    expect(screen.getByText("We'll help you file it")).toBeDefined();
    expect(screen.queryByText("Send us your statements →")).toBeNull();
  });

  it("keeps the sign-in-link button after a reload, alongside the case progress", async () => {
    // FINDING 14, and the reason this test exists rather than an assertion inside
    // another one. The button used to be keyed on the upload token, which is a
    // credential and so is deliberately absent from resume.ts's allow-list. A refresh
    // therefore withdrew the subbie's ONLY route back to their own case, while
    // DoneCaseProgress — keyed on the persisted `leadId` — carried on rendering: the
    // screen looked completely healthy with the way back silently gone.
    //
    // A restore is exactly the state that used to fail: nothing is in memory, every
    // value comes from sessionStorage.
    seed(stored({ captured: true, leadId: "lead-1", accountReady: true }));
    await mountAt(`/${trade.slug}?step=done`, false, true);

    expect(screen.getByText(/Email me a sign-in link/)).toBeDefined();
  });

  /**
   * Capture now hands the subbie straight to their own tokenised page, where every
   * document goes and where the AI's progress is shown.
   */
  describe("after capture", () => {
    /**
     * ⚠️ ASSERTED THROUGH BEHAVIOUR, NOT A MOCKED `location`. jsdom refuses to
     * redefine `location` or `location.assign` (`vi.spyOn` throws "Cannot redefine
     * property", and `vi.stubGlobal` does not take either), so the navigation itself
     * cannot be observed here. What CAN be observed is that the redirect branch ran:
     * the flow leaves capture and does NOT render the in-flow CIS step.
     *
     * That the navigation is a DOCUMENT one is guarded where it belongs — as source
     * shape, in test/no-soft-nav-into-internal-routes.test.ts, which fails if any
     * public file soft-navigates into a credential-bearing route. A mock here would
     * have proven less and broken on the next jsdom upgrade.
     */
    it("leaves the in-flow journey when a token came back", async () => {
      await captureThenCisStep({
        captureResponse: {
          ok: true,
          id: "lead-1",
          token: "tok_abc",
          account: true,
        },
      });

      // The redirect branch returns before `setStep("cis")`, so the CIS step is
      // absent — the subbie is on their way to /upload/tok_abc instead.
      expect(screen.queryByText("Send us your CIS statements")).toBeNull();
    });

    it("falls back to the in-flow CIS step when no token came back", async () => {
      // A REAL STATE, not a hypothetical: provisionCapturedLead is best-effort and
      // never throws, so a GoTrue outage returns a lead id and no token. Redirecting
      // anyway would land a subbie on /upload/undefined having just handed over their
      // name and phone.
      await captureThenCisStep();

      expect(screen.getByText("Send us your CIS statements")).toBeDefined();
    });

    it("still never stores the token", async () => {
      // Finding 14's rule survives the new use: the token goes straight into the
      // navigation and never enters component state or sessionStorage.
      await captureThenCisStep({
        captureResponse: {
          ok: true,
          id: "lead-1",
          token: "tok_abc",
          account: true,
        },
      });

      expect(
        window.sessionStorage.getItem(RESUME_STORAGE_KEY) ?? "",
      ).not.toContain("tok_abc");
    });
  });

  it.each([["cis"], ["upload"]] as const)(
    "shows what we already hold on the %s step, not just an empty form",
    async (step) => {
      // JAMES, 11 SEP 2026: uploaded his documents, pressed the browser's back
      // arrow, and landed on a screen with no sign they had arrived. The forms hold
      // their "received" acknowledgement in component state, so a back navigation
      // remounts them blank — and the only honest answer is one the server holds.
      // Keyed on the PERSISTED `leadId`, so it survives the reload too.
      const parseStatus = {
        ok: true,
        progress: {
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          total: 1,
          spendLines: 0,
          merchants: 0,
          categorised: "pending",
          cis: {
            files: [{ name: "cis-april.pdf" }],
            receivedAt: "2026-09-10T09:00:00.000Z",
          },
          restarted: false,
        },
      };
      vi.stubGlobal(
        "fetch",
        vi.fn().mockImplementation((url: string) =>
          Promise.resolve(
            new Response(
              JSON.stringify(
                url === "/api/upload/parse-status"
                  ? parseStatus
                  : { ok: true, stage: "documents_received" },
              ),
              {
                status: 200,
                headers: { "content-type": "application/json" },
              },
            ),
          ),
        ),
      );

      seed(stored({ captured: true, leadId: "lead-1", accountReady: true }));
      await mountAt(`/${trade.slug}?step=${step}`, false, true);

      // Both halves: the CIS statements this step used to be silent about, and the
      // bank statements the done screen already showed.
      expect(await screen.findByText("cis-april.pdf")).toBeDefined();
      expect(screen.getByText("march.pdf")).toBeDefined();
      vi.unstubAllGlobals();
    },
  );

  it("shows the per-file statement list on the done screen after a reload", async () => {
    // WHY THIS IS THE TEST THAT MATTERS. The list has existed since B2 shipped, but
    // only on /upload/[token] — the calculator's done screen showed the coarse
    // three-stage card alone, so a subbie who had just uploaded 24 files and wanted
    // to know which of them we had read was on the one screen that could not say.
    // It renders here off the PERSISTED `leadId`, so a refresh keeps it.
    const parseStatus = {
      ok: true,
      progress: {
        files: [
          { name: "march.pdf", state: "read" },
          { name: "april.pdf", state: "waiting" },
        ],
        read: 1,
        total: 2,
        spendLines: 0,
        merchants: 0,
        categorised: "pending",
        restarted: false,
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url === "/api/upload/parse-status"
                ? parseStatus
                : // Any other URL — including the journey rail's own
                  // /api/case/progress fetch — gets a generic ok reply so nothing
                  // here throws. It carries no `presence` field, so the rail reads
                  // it as unreadable and draws nothing; that's fine, this test is
                  // about the per-file list, not the rail.
                  { ok: true, stage: "documents_received" },
            ),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        ),
      ),
    );

    seed(stored({ captured: true, leadId: "lead-1", accountReady: true }));
    await mountAt(`/${trade.slug}?step=done`, false, true);

    expect(await screen.findByText("march.pdf")).toBeDefined();
    expect(screen.getByText("april.pdf")).toBeDefined();
    expect(screen.getByText(/1 of 2 statements read/i)).toBeDefined();
    vi.unstubAllGlobals();
  });

  it("still withholds the sign-in-link button when no account was provisioned", async () => {
    // The other half: `accountReady` is persisted too, so a restore must not start
    // promising an account that provisioning never created. provisionCapturedLead is
    // best-effort and never throws, so this is a real state, not a hypothetical.
    seed(stored({ captured: true, leadId: "lead-1", accountReady: false }));
    await mountAt(`/${trade.slug}?step=done`, false, true);

    expect(screen.queryByText(/Email me a sign-in link/)).toBeNull();
  });

  it("fires no analytics on any restore", async () => {
    // One refresh must not read as another completed calculation.
    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=file_help`);
    // Proves the restore actually reached the screen whose file_help_opened /
    // hmrc_box_guide_opened / prepared_return_opened events this test polices —
    // without this, a clamp that floored the token (or a failed storage read)
    // would still pass with an empty `events` array for the wrong reason.
    expect(screen.getByText("We'll help you file it")).toBeDefined();
    expect(events).toEqual([]);
  });

  it("fires no analytics when a restore is clamped away", async () => {
    await mountAt(`/${trade.slug}?step=result`);
    expect(events).toEqual([]);
  });
});

/**
 * Tests for the filing_route_chosen event — added by Calculator.tsx, not by
 * PrepareReturnForm (which only reports the route; see its own test file for that
 * half). The wiring under test: track() is called with trade/town + the route and
 * NOTHING else, and it fires at most once per route even if the subbie goes back
 * and re-chooses.
 *
 * Reaching the choice screen needs the full chain — file_help → declaration →
 * prepare_return's form → the server's prepared-return response — because
 * PrepareReturnForm only reveals the choice screen once `?format=boxes` has come
 * back with a handover (see PrepareReturnForm.tsx's "the choice screen exists only
 * once the server has accepted"). Everything up to "file_help" is seeded via
 * sessionStorage, as the resume tests above do, rather than replayed through the
 * input step — nothing about this wiring depends on how file_help was reached.
 *
 * ⛔ DORMANT, NOT DELETED. `filing_route_chosen` fires only from Calculator.tsx's
 * `prepare_return` step, and that step is unreachable while the self-reported filing
 * branch is closed (SELF_REPORTED_FILING_OPEN — finding 13). The wiring below is still
 * correct and still shipped, so the suite is gated rather than removed: flip the
 * constant and it runs again. If the branch is ever deleted outright rather than
 * closed, delete this block with it — a permanently-skipped suite reads as coverage
 * and is not.
 */
describe.skipIf(!SELF_REPORTED_FILING_OPEN)(
  "Calculator — filing_route_chosen",
  () => {
    /** The input a field's visible <label> points at. Duplicated from
     * PrepareReturnForm.test.tsx (module-private there) rather than imported. */
    function labelled(text: string) {
      const label = screen.getByText(text, { selector: "label" });
      return document.getElementById(label.getAttribute("for") ?? "");
    }

    /** Answer one Yes/No question by clicking its segmented control. Duplicated from
     * PrepareReturnForm.test.tsx for the same reason as `labelled` above. */
    function answer(question: string, choice: "Yes" | "No") {
      const group = screen.getByRole("radiogroup", { name: question });
      fireEvent.click(
        Array.from(group.querySelectorAll('[role="radio"]')).find(
          (radio) => radio.textContent?.trim() === choice,
        ) as HTMLElement,
      );
    }

    // Minimal stand-in for the route's real response. `satisfies` so a rename in
    // HandoverAction breaks this fixture at compile time, not by leaving the test
    // green while the live flow renders nothing.
    const HANDOVER = {
      taxYear: "2025/26",
      business: [
        {
          box: "1",
          label: "Description of business",
          action: { kind: "answer", display: "Plumber" },
        },
      ],
      figures: [
        {
          box: "9",
          label: "Your turnover",
          action: { kind: "copy", display: "£42,000", copyValue: "42000" },
        },
      ],
    } satisfies OnlineHandover;

    /**
     * Answers BOTH endpoints this flow hits, by URL: the declaration gate's POST
     * /api/return-declaration, and the prepare-return form's POST
     * /api/prepared-return?format=boxes. A single blanket response would hand the
     * declaration gate the boxes payload, which has no `id` — DeclarationGate reads
     * that as a failed confirmation and never calls onConfirmed, so the two have to
     * be told apart.
     */
    function stubFetch() {
      return vi.fn().mockImplementation((url: string) => {
        if (url === "/api/return-declaration") {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, id: "decl-1" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        if (url === "/api/prepared-return?format=boxes") {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, handover: HANDOVER }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        throw new Error(`stubFetch: unexpected request to ${url}`);
      });
    }

    /** From "file_help", click through to the declaration gate. */
    async function goToDeclaration() {
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: /prepare my return/i }),
        );
      });
      await screen.findByText("Before we prepare your return");
    }

    /** Tick every declaration checkbox and submit, landing on the (blank) prepare-return form. */
    async function confirmDeclarationAndContinue() {
      for (const checkbox of screen.getAllByRole("checkbox")) {
        fireEvent.click(checkbox);
      }
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: /confirm and continue/i }),
        );
      });
      await screen.findByText("Prepare your return");
    }

    /**
     * Fill every field on a freshly-rendered (blank) prepare-return form and submit it,
     * ending on the filing route choice screen ("Show me my figures" / "Download my
     * return (PDF)" both visible). The nine TR2 answers mirror
     * PrepareReturnForm.test.tsx's fillAndSubmit: Self Employment "Yes", every other
     * question "No" — the only combination the route accepts. Extracted so the
     * round-trip test below can call it TWICE, once per PrepareReturnForm instance —
     * going back out to "file_help" and back in mounts a genuinely new, blank form.
     */
    async function fillAndSubmitPrepareReturnForm() {
      // The region question, which THIS route has to answer because the calculator no
      // longer asks it upstream (2026-09-03). The dashboard route supplies it as a prop
      // and is not asked. Base UI's select needs the full pointer sequence in jsdom — a
      // bare click opens nothing, and a bare click on an option selects nothing.
      const regionTrigger = screen.getByRole("combobox", {
        name: /main home/i,
      });
      fireEvent.pointerDown(regionTrigger);
      fireEvent.pointerUp(regionTrigger);
      fireEvent.click(regionTrigger);
      const regionOption = await screen.findByRole("option", {
        name: "England, Wales or Northern Ireland",
      });
      fireEvent.pointerDown(regionOption);
      fireEvent.pointerUp(regionOption);
      fireEvent.click(regionOption);

      for (const [label, value] of [
        ["Full name", "Dave Smith"],
        ["Unique Taxpayer Reference (UTR)", "1234567890"],
        ["National Insurance number", "AB123456C"],
        ["Date of birth", "1985-06-01"],
        ["Address line 1", "1 Example Street"],
        ["Town or city", "Newcastle"],
        ["Postcode", "NE1 4ST"],
        ["Postcode of your business address", "NE1 4ST"],
        ["What work do you do?", "Plumber"],
      ] as const) {
        fireEvent.change(labelled(label) as HTMLInputElement, {
          target: { value },
        });
      }
      answer("Did this business start after 5 April 2025?", "No");
      answer("Did this business cease before 6 April 2026?", "No");
      for (const { key, number, label } of SA100_TR2_QUESTIONS) {
        answer(`${number}. ${label}`, key === "selfEmployment" ? "Yes" : "No");
      }

      await act(async () => {
        fireEvent.submit(
          screen
            .getByRole("button", { name: /prepare/i })
            .closest("form") as HTMLFormElement,
        );
      });
      await screen.findByRole("button", { name: /download/i });
    }

    /**
     * Drive an already-captured calculator from "file_help" through the declaration
     * gate and a fully-answered prepare-return form, ending on the finished return —
     * the one page carrying both ways to file (Rich's page 8).
     */
    async function mountAtFinishedReturn() {
      seed(stored({ captured: true, leadId: "lead-1" }));
      await mountAt(`/${trade.slug}?step=file_help`, true);
      await goToDeclaration();
      await confirmDeclarationAndContinue();
      await fillAndSubmitPrepareReturnForm();
    }

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("tracks which filing route the subbie chose, with no figure in the payload", async () => {
      vi.stubGlobal("fetch", stubFetch());
      const calls: Array<{ event: TrackEvent; payload?: TrackPayload }> = [];
      setTracker({
        track: (event, payload) => {
          calls.push({ event, payload });
        },
      });

      await mountAtFinishedReturn();
      // The "online" route is reported by following HMRC's own link now the route-choice
      // screen is gone — see ReturnReadyView's `onSignInToHmrc`.
      await act(async () => {
        fireEvent.click(screen.getByRole("link", { name: /sign in to hmrc/i }));
      });

      const fired = calls.filter((c) => c.event === "filing_route_chosen");
      expect(fired.length).toBe(1);
      expect(fired[0]?.payload).toEqual({
        product: "plumber",
        source: "plumber-tax-calculator",
        town: undefined,
        route: "online",
        // Stamped by track() on every event: whether the id on this row joins to
        // the rest of the session. False here — no analytics consent in this test.
        sessionKnown: false,
      });
      // Trade and town + the route only — never a monetary, tax or personal figure,
      // even though this screen is displaying the subbie's real return figures.
      expect(Object.keys(fired[0]?.payload as object).sort()).toEqual([
        "product",
        "route",
        "sessionKnown",
        "source",
        "town",
      ]);
    });

    it("fires at most once per route, even after going back and re-choosing it", async () => {
      // Task 7b's Back button is the first REPEATABLE path to this screen: without
      // the guard in Calculator.tsx, going back to the form and following HMRC's link
      // again would double-count the only signal this event exists to produce.
      vi.stubGlobal("fetch", stubFetch());
      const events: TrackEvent[] = [];
      setTracker({
        track: (event) => {
          events.push(event);
        },
      });

      await mountAtFinishedReturn();
      await act(async () => {
        fireEvent.click(screen.getByRole("link", { name: /sign in to hmrc/i }));
      });

      // Back out of the finished return to the (still filled-in) form and resubmit it —
      // the same route round-trip a second time. ONE hop now, not two: the box list and
      // the choice screen are the same page.
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /back/i }));
      });
      await act(async () => {
        fireEvent.submit(
          screen
            .getByRole("button", { name: /prepare/i })
            .closest("form") as HTMLFormElement,
        );
      });
      await screen.findByRole("button", { name: /download/i });
      await act(async () => {
        fireEvent.click(screen.getByRole("link", { name: /sign in to hmrc/i }));
      });

      expect(
        events.filter((event) => event === "filing_route_chosen").length,
      ).toBe(1);
    });

    it("counts a subbie once per calculator session, even after a full exit through file_help and back in", async () => {
      // The guard's scope, pinned. It is deliberately the WHOLE calculator session,
      // not one PrepareReturnForm instance: a subbie who backs all the way out to
      // file_help, re-confirms the declaration (mounting a genuinely NEW, blank
      // form) and picks "online" again is still the same subbie making the same
      // choice about the same return. Counting that second choice would inflate the
      // metric exactly as the simpler back-and-forth in the test above would — the
      // event answers "how many subbies chose the online route", not "how many
      // times was the button pressed". So this asserts the event STILL fires only
      // once, even across the fuller round trip — the opposite of what a
      // "per form" reading of the guard would predict.
      vi.stubGlobal("fetch", stubFetch());
      const events: TrackEvent[] = [];
      setTracker({
        track: (event) => {
          events.push(event);
        },
      });

      await mountAtFinishedReturn();
      await act(async () => {
        fireEvent.click(screen.getByRole("link", { name: /sign in to hmrc/i }));
      });

      // TWO "Back"s in sequence: out of the finished return to the (still filled-in)
      // form, then the FORM'S OWN Back — out to "file_help" entirely, unmounting
      // PrepareReturnForm. It was three while the route choice sat in the middle.
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /back/i }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /back/i }));
      });
      await screen.findByText("We'll help you file it");

      // Re-enter through the declaration gate — a fresh PrepareReturnForm, fields
      // blank again — and choose "online" a second time.
      await goToDeclaration();
      await confirmDeclarationAndContinue();
      await fillAndSubmitPrepareReturnForm();
      await act(async () => {
        fireEvent.click(screen.getByRole("link", { name: /sign in to hmrc/i }));
      });

      expect(
        events.filter((event) => event === "filing_route_chosen").length,
      ).toBe(1);
    });
  },
);

/**
 * Drive a REAL capture through to the CIS step, stopping there.
 *
 * Split out of `captureThenSkipToDone` (below) so the same capture drive can be
 * reused by a test that wants to land on "cis" itself, without also performing the
 * two skip clicks that walk past both upload steps to "done".
 *
 * The restore-based `skipUploadToDone` in the describe below cannot be used for the
 * sign-in-link tests: it rehydrates from sessionStorage, and the upload token
 * deliberately does not live there (it is a credential — see the state comments in
 * Calculator.tsx). Only a genuine capture response carries the token and the
 * account flag, and without both the button is not rendered at all.
 */
async function captureThenCisStep(
  over: {
    /** What POST /api/leads answers — the token and account flag come from here. */
    captureResponse?: Record<string, unknown>;
    /** What POST /api/upload/sign-in-link answers. */
    signInLink?: { status: number; body: Record<string, unknown> };
  } = {},
) {
  // ⚠️ NO `token`, DELIBERATELY, AND THE OMISSION IS THE POINT.
  //
  // Since 10 Sep 2026 a capture that returns a token REDIRECTS to /upload/<token>
  // instead of advancing to the in-flow "cis" step, so a fixture carrying one would
  // never reach the steps every test below this helper is about. A capture with a lead
  // id and NO token is a real state — `provisionCapturedLead` is best-effort and never
  // throws — and it is exactly the fallback path these steps now serve.
  //
  // The redirect itself is covered in its own describe block ("after capture").
  const captureResponse = over.captureResponse ?? {
    ok: true,
    id: "lead-1",
    account: true,
  };
  const signInLink = over.signInLink ?? {
    status: 200,
    body: { ok: true, maskedEmail: "d••••@hotmail.co.uk" },
  };
  const json = (body: Record<string, unknown>, status: number) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (url === "/api/leads") return json(captureResponse, 201);
    if (url === "/api/upload/sign-in-link")
      return json(signInLink.body, signInLink.status);
    // UploadStepGate probes this on both upload steps. Answered EXPLICITLY
    // rather than left to the throw below: the fixture carries no token by
    // design (see the note above), so the honest answer is `false`, and the
    // gate then draws the session door these tests are about. Left to the
    // throw, the same door appears only because the gate catches a failed
    // probe — the right screen for the wrong reason.
    if (url === "/api/upload/resume-target")
      return json({ hasToken: false }, 200);
    throw new Error(`unexpected request to ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  seed(stored());
  await mountAt(`/${trade.slug}?step=capture`, false, true);
  fireEvent.change(screen.getByLabelText("Full name"), {
    target: { value: "Dave Smith" },
  });
  fireEvent.change(screen.getByLabelText("Mobile number"), {
    target: { value: "07700900123" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "dave@example.com" },
  });
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I agree that Quibo/i }),
  );
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: /send me my exact figure/i }),
    );
  });
  // The CIS step no longer paints on the same tick as the capture: UploadStepGate
  // probes /api/upload/resume-target first, and draws the session door only once
  // that answers. Waited for HERE so every caller can go on reaching for controls
  // inside the form synchronously, as they always did.
  //
  // SKIPPED WHEN THE FIXTURE CARRIES A TOKEN, because that capture REDIRECTS to
  // /upload/<token> instead of advancing, and the "after capture" tests assert
  // exactly that this heading never appears.
  if (!captureResponse.token) {
    await screen.findByText(/send us your CIS statements/i);
  }
  return fetchMock;
}

/**
 * Drive a REAL capture through to the done screen.
 *
 * Awaits `captureThenCisStep` (the capture itself, landing on "cis") and then
 * performs the two "I'll do this later" clicks needed to walk past both upload
 * steps — the CIS one, then the bank-statement one — to "done". The CIS form's
 * skip button carries the same text as the bank form's, so the same query
 * resolves each in turn.
 */
async function captureThenSkipToDone(
  over: Parameters<typeof captureThenCisStep>[0] = {},
) {
  const fetchMock = await captureThenCisStep(over);
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: /i'll do this later/i }),
    );
  });
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: /i'll do this later/i }),
    );
  });
  return fetchMock;
}

/** Press the done screen's sign-in-link button. */
async function pressSignInLink() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /sign-in link/i }));
  });
}

/**
 * The account gate's own instrumentation.
 *
 * The gate — the optional "Email me a sign-in link" prompt on the done screen —
 * is where the funnel was decided to sit
 * (docs/signup-gate-position.md), and NOTHING recorded it. Without these two
 * events a low capture-to-account conversion cannot be told apart from a CTA
 * nobody was shown, which is exactly the distinction the pre-committed decision
 * rule turns on.
 */
describe("Calculator — account prompt events", () => {
  /** Drive a captured calculator from the upload step to "done" by skipping. */
  async function skipUploadToDone(accountsEnabled: boolean) {
    // A RESTORE HOLDS NO TOKEN, which is what these tests are about — the done
    // screen's sign-in prompt is the fallback for exactly that state.
    //
    // Stubbed rather than left unanswered, so the door is drawn for the reason
    // the test claims. Unstubbed, `globalThis.fetch` is Node's undici (jsdom
    // implements no fetch and vitest.config.ts declares no setupFiles), which
    // REJECTS a relative URL while parsing it — "Failed to parse URL from
    // /api/upload/resume-target", before any socket is opened. The gate catches
    // that and degrades, so the session door would still appear, but only
    // because the probe errored; an explicit `{ hasToken: false }` is the
    // honest answer for a restore and makes the door prove what it should.
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation((url: string) =>
          Promise.resolve(
            new Response(
              JSON.stringify(
                url === "/api/upload/resume-target"
                  ? { hasToken: false }
                  : { ok: true },
              ),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          ),
        ),
    );
    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=upload`, false, accountsEnabled);
    // The upload steps now wait on UploadStepGate's token probe before drawing
    // the session door, so this control is no longer present on first paint.
    const skip = await screen.findByRole("button", {
      name: /i'll do this later/i,
    });
    await act(async () => {
      fireEvent.click(skip);
    });
  }

  it("records the prompt when the done screen offers an account", async () => {
    // Driven through a real capture because that is now the only way the offer is
    // drawn: the CTA needs a reported account and a live token, and the restore
    // path carries neither. The assertion is what it always was.
    await captureThenSkipToDone();

    expect(events.filter((e) => e === "account_prompt_shown").length).toBe(1);
  });

  it("records NO prompt when accounts are dark, because none is rendered", async () => {
    // CUSTOMER_DASHBOARD_ENABLED unset means DoneStep renders no sign-in-link CTA
    // at all. Recording a "shown" there would invent a denominator: every one of
    // those visitors would count as having declined an offer never made.
    await skipUploadToDone(false);

    expect(events.filter((e) => e === "account_prompt_shown").length).toBe(0);
  });

  it("records NO prompt on a restore into the done screen", async () => {
    // The invariant the restore effect states in caps: "Fires NO analytics —
    // events record what a subbie did, not what we re-rendered." A shown-event
    // keyed on RENDERING done would inflate this by one per refresh, and it is
    // the denominator of the gate's conversion rate.
    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=done`, false, true);

    expect(events.filter((e) => e === "account_prompt_shown").length).toBe(0);
  });

  it("records the prompt once per session, not once per visit to the screen", async () => {
    // "Help me file my return" and back is a repeatable route to this screen —
    // the same trap filing_route_chosen already guards against.
    await captureThenSkipToDone();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /help me file my return/i }),
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /back/i }));
    });

    expect(events.filter((e) => e === "account_prompt_shown").length).toBe(1);
  });

  it("records the click when the subbie presses the sign-in-link button", async () => {
    await captureThenSkipToDone();
    await pressSignInLink();

    expect(events.filter((e) => e === "account_prompt_clicked").length).toBe(1);
  });

  it("offers no link at all on a restore, having lost the token", async () => {
    // The token is never written to sessionStorage, so a reload on the done screen
    // has nothing to authenticate the request with. The subbie signs in from
    // /login instead — an absent button beats one that cannot work.
    await skipUploadToDone(true);

    expect(screen.queryByRole("button", { name: /sign-in link/i })).toBeNull();
  });

  /**
   * The committed rule, applied to the CTA's REAL conditions.
   *
   * docs/signup-gate-position.md commits the event to staying silent "with no CTA
   * rendered", because a shown with no offer counts a visitor as having declined
   * one that was never made. `accountsEnabled` used to be the whole of that, back
   * when it was the CTA's single condition; it is now one of three, so both other
   * ways the offer goes missing have to be silent too.
   */
  it("records NO prompt when the token is gone, since nothing was offered", async () => {
    await skipUploadToDone(true);

    expect(events.filter((e) => e === "account_prompt_shown").length).toBe(0);
  });

  it("records NO prompt when provisioning made no account", async () => {
    // The case that would have distorted the metric hardest: a GoTrue outage
    // suppresses real clicks and, unfixed, would have inflated the denominator at
    // the same moment — the conversion rate reading worse for two reasons at once.
    await captureThenSkipToDone({
      captureResponse: {
        ok: true,
        id: "lead-1",
        // No token: with one, capture now redirects to /upload/<token> and the done
        // screen is never reached, which would make this assertion pass for the wrong
        // reason. `account: false` is what these tests are actually about.
        account: false,
      },
    });

    expect(events.filter((e) => e === "account_prompt_shown").length).toBe(0);
  });
});

/**
 * The sign-in link itself — the one thing the done screen's button was missing.
 *
 * It used to report the click and POST nothing, so a subbie who asked for a link
 * got an event and no email. The token that authenticates the request reaches the
 * browser exactly once, in the capture response, which is why these tests drive a
 * real capture rather than restoring one.
 */
/**
 * Where the "cis" step sits in the journey, and where BOTH of its exits lead —
 * filed under its own heading rather than the sign-in-link describe below, because a
 * step-ordering invariant is not where anyone would look for it under a heading about
 * upload tokens.
 */
describe("Calculator — step ordering around the cis step", () => {
  it("sends a captured lead to the CIS step, not straight to the bank upload", async () => {
    // Rich's order: CIS statements (page 4) come before bank statements (page 5).
    // Uses the capture half of captureThenSkipToDone and stops before the skips.
    await captureThenCisStep();
    expect(screen.getByText(/send us your CIS statements/i)).toBeTruthy();
  });

  it("continues to the bank-statement step after a successful CIS upload, not only after skipping it", async () => {
    // The skip path (captureThenSkipToDone) already proves onSkip -> "upload". This
    // proves the OTHER exit — a real, successful submission's onDone -> "upload" —
    // which nothing at the Calculator level exercised before: CisStatementUploadForm's
    // own test proves onDone fires, but not what step the Calculator moves to next.
    const fetchMock = await captureThenCisStep();
    fetchMock.mockImplementation((url: string) => {
      const json = (body: Record<string, unknown>, status: number) =>
        Promise.resolve(
          new Response(JSON.stringify(body), {
            status,
            headers: { "content-type": "application/json" },
          }),
        );
      if (url === "/api/cis-documents/statements")
        return json({ ok: true }, 201);
      throw new Error(`unexpected request to ${url}`);
    });

    const input = fileInputIn(document.body);
    pick(input, [pdf("cis-april.pdf")]);
    fireEvent.click(screen.getByRole("checkbox"));
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /send my statements/i }),
      );
    });
    // ⚠️ NO INTERSTITIAL AND NO SECOND CLICK. A successful submission now
    // advances straight to the bank step — advancing IS the confirmation
    // (James, 11 Sep 2026), so the "Statements received" screen that used to
    // sit here, and its Continue button, are both gone from this flow.
    //
    // Page 5's heading now states the tax year rather than saying "bank statements"
    // (it also offers a credit-card zone) — see StatementUploadForm.test.tsx.
    expect(await screen.findByText(/6 April 2025/)).toBeTruthy();
    expect(screen.queryByText(/statements received/i)).toBeNull();
  });
});

describe("Calculator — the done screen's sign-in link", () => {
  it("posts the LEAD ID to the sign-in-link route, not the upload token", async () => {
    const fetchMock = await captureThenSkipToDone();
    await pressSignInLink();

    const call = fetchMock.mock.calls.find(
      ([url]) => url === "/api/upload/sign-in-link",
    );
    if (!call) throw new Error("the sign-in-link route was never called");
    // The lead id is the ONLY thing in the body — no email, no token, no figure.
    //
    // It used to be the token, and the swap is the fix for finding 14 rather than a
    // preference: the token is in-memory only (a credential resume.ts refuses to
    // persist), so a reload withdrew this button while the case-progress panel — keyed
    // on the PERSISTED lead id — kept rendering. The route accepts either and the
    // tokenised page still posts a token.
    expect(JSON.parse((call[1] as { body: string }).body)).toEqual({
      leadId: "lead-1",
    });
  });

  it("confirms to the subbie that the email went, and where to look", async () => {
    await captureThenSkipToDone();
    await pressSignInLink();

    expect(screen.getByRole("status").textContent).toMatch(
      /d••••@hotmail\.co\.uk/,
    );
    expect(screen.getByText(/junk folder/i)).toBeTruthy();
  });

  it("says wait, not broken, when GoTrue is rate-limiting", async () => {
    // 30 auth emails an hour, project-wide and shared with /login. A generic
    // failure would send someone to support over a problem that clears itself.
    await captureThenSkipToDone({
      signInLink: { status: 429, body: { ok: false, error: "rate_limited" } },
    });
    await pressSignInLink();

    expect(screen.getByRole("status").textContent).toMatch(/give it a minute/i);
  });

  it("shows a failure when the route could not send", async () => {
    await captureThenSkipToDone({
      signInLink: { status: 502, body: { ok: false, error: "failed" } },
    });
    await pressSignInLink();

    expect(screen.getByRole("alert").textContent).toMatch(/couldn.t send/i);
  });

  it("makes no account promise when provisioning made no account", async () => {
    // A GoTrue outage still saves the lead and still returns 201, so this screen
    // must not tell the subbie their account is ready — and must not offer a link
    // to it, since signInWithOtp creates nothing and would send no mail while the
    // route still answers ok.
    await captureThenSkipToDone({
      captureResponse: {
        ok: true,
        id: "lead-1",
        // No token: with one, capture now redirects to /upload/<token> and the done
        // screen is never reached, which would make this assertion pass for the wrong
        // reason. `account: false` is what these tests are actually about.
        account: false,
      },
    });

    expect(screen.queryByText(/your account is ready/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /sign-in link/i })).toBeNull();
    // The lead is still captured and the reassurance still holds.
    expect(
      screen.getByText(/won.t need to fill any of that in again/i),
    ).toBeTruthy();
  });
});

describe("Calculator cookie behaviour", () => {
  /** Session cookies this component could plausibly write. */
  const sessionCookies = () =>
    document.cookie
      .split("; ")
      .map((c) => c.split("=")[0])
      .filter((name) => name === "qb_sid" || name === "qb_asid");

  beforeEach(() => {
    for (const entry of document.cookie.split("; ")) {
      const name = entry.split("=")[0];
      if (!name) continue;
      // biome-ignore lint/suspicious/noDocumentCookie: test setup needs raw cookie access
      document.cookie = `${name}=; Path=/; Max-Age=0`;
    }
  });

  it("stores no session cookie on mount", async () => {
    // The calculator mounts on every trade page, so anything it wrote here would
    // land before the visitor had answered the banner or asked for anything.
    // `qb_sid` is minted at capture instead, and `qb_asid` only on consent.
    await mountAt(`/${trade.slug}`);

    expect(sessionCookies()).toEqual([]);
  });
});

/**
 * The session door, deferred.
 *
 * Since 10 Sep 2026 capture redirects every web subbie to /upload/<token>, but
 * ?step=upload stayed reachable from sessionStorage, so a typed or bookmarked
 * URL opened a second upload journey against the same lead (reported 14 Sep
 * 2026).
 */
describe("Calculator — a restored upload step defers to the token journey", () => {
  // jsdom does not implement form submission, and the gate calls it directly to
  // perform a document navigation.
  //
  // ⚠️ RESTORED AFTER EVERY CASE. A leaked prototype stub silently disables real
  // form submission for every later test in this file, so an unrelated case
  // could go on passing for the wrong reason.
  const realSubmit = HTMLFormElement.prototype.submit;
  const submit = vi.fn();

  beforeEach(() => {
    submit.mockClear();
    HTMLFormElement.prototype.submit = submit;
  });

  afterEach(() => {
    HTMLFormElement.prototype.submit = realSubmit;
  });

  /** Answer the gate's probe, and anything else with a harmless ok. */
  function stubProbe(hasToken: boolean) {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation((url: string) =>
          Promise.resolve(
            new Response(
              JSON.stringify(
                url === "/api/upload/resume-target"
                  ? { hasToken }
                  : { ok: true },
              ),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          ),
        ),
    );
  }

  it("posts back into the tokenised journey when a token still exists", async () => {
    stubProbe(true);

    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=upload`);

    // A document navigation, so the token travels only in the 303's Location
    // header and never enters this page.
    await waitFor(() => expect(submit).toHaveBeenCalled());
    // And the session door was never offered alongside it.
    expect(
      screen.queryByRole("button", { name: /i'll do this later/i }),
    ).toBeNull();
  });

  // ⚠️ THE FALLBACK MUST SURVIVE. A capture can return a lead id and no token,
  // because provisionCapturedLead is best effort and never throws. The session
  // door is the only upload route those subbies have.
  it("still opens the session door when no token resolves", async () => {
    stubProbe(false);

    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=upload`);

    expect(
      await screen.findByRole("button", { name: /i'll do this later/i }),
    ).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
  });
});
