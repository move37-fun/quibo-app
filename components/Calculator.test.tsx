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

  // The four tests this task removed from here (a prepare_return token floored to
  // file_help; the file_help document-journey CTA, with and without a lead id; the
  // sign-in-link button surviving a reload on "done") all drove their fixture
  // through seed(stored({captured:true, ...})) + mountAt(`?step=<post-capture
  // step>`) — the restore technique this task's clampStep change closes off.
  // Every one of those steps (file_help, upload, done, prepare_return) now clamps
  // to "result" on a cold load regardless of what's stored, so none of that
  // screen content is reachable this way any more; lib/calculator/clamp-step.test.ts
  // covers the security property directly (every post-capture step, every stored
  // context), and the screen content itself is dead code awaiting deletion once
  // the Step union narrows. Keeping these here rewritten to expect "result" would
  // pass for the wrong reason — they'd stop testing what their names say — so they
  // are removed rather than patched.
  it("restores the capture form, not the acknowledgement, before any capture happened", async () => {
    // The companion to the acknowledgement test below: pre-capture, "capture"
    // restores to the live form, and a restore fires no analytics either way —
    // "one refresh must not read as another completed calculation."
    seed(stored());
    await mountAt(`/${trade.slug}?step=capture`);
    expect(screen.getByLabelText("Full name")).toBeDefined();
    expect(events).toEqual([]);
  });

  it("restores the capture acknowledgement in place after a reload, not the form", async () => {
    // The reload path finding-14-style regressions live in: a captured session
    // that got no token (see CaptureAcknowledgement in Calculator.tsx) has nowhere
    // else to go, so "capture" has to keep meaning "show what's true" rather than
    // "show the blank form" once `captured` is stored. clampStep now hands
    // "capture" straight back in this context (it used to floor to "done"); it is
    // Calculator.tsx's `captured` state, read at restore time, that then paints
    // the acknowledgement instead of CaptureStep. Re-showing the form here would
    // let a second submit create a duplicate lead — the exact risk this reload
    // path exists to avoid.
    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=capture`);
    expect(await screen.findByText(/we have got your details/i)).toBeTruthy();
    expect(screen.queryByLabelText("Full name")).toBeNull();
  });

  /**
   * Capture now hands the subbie straight to their own tokenised page, where every
   * document goes and where the AI's progress is shown.
   */
  describe("after capture", () => {
    /**
     * `vi.stubGlobal("location", ...)` replaces the whole global rather than
     * patching `location.replace` in place (`vi.spyOn` throws "Cannot redefine
     * property" — jsdom refuses that), the same technique the "acknowledges in
     * place" test below uses. Asserting only that the CIS step is absent is no
     * longer enough on its own: EVERY capture outcome leaves it absent now (the
     * no-token fallback stopped rendering it too), so deleting this whole redirect
     * branch would still leave that assertion green. The direct assertion on
     * `replace` is what actually proves the redirect ran.
     *
     * That the navigation is a DOCUMENT one (not router.push/<Link>) is guarded
     * where it belongs — as source shape, in
     * test/no-soft-nav-into-internal-routes.test.ts, which fails if any public
     * file soft-navigates into a credential-bearing route.
     */
    it("leaves the in-flow journey when a token came back", async () => {
      const replace = vi.fn();

      await captureWithoutToken({
        captureResponse: {
          ok: true,
          id: "lead-1",
          token: "tok_abc",
          account: true,
        },
        // Stubbed here, not before the mount: see the note on `beforeSubmit`.
        beforeSubmit: () =>
          vi.stubGlobal("location", { ...window.location, replace }),
      });

      expect(replace).toHaveBeenCalledWith("/upload/tok_abc");
    });

    it("acknowledges in place when capture returns a lead but no token", async () => {
      // provisionCapturedLead is best-effort and never throws, so a GoTrue outage
      // saves the lead, mints no token and still answers 201. The subbie must not be
      // moved to a step that is about to stop existing, and must not be shown the
      // form again: a second submit would create a second lead.
      const replace = vi.fn();

      await captureWithoutToken({
        // Stubbed here, not before the mount: see the note on `beforeSubmit`.
        beforeSubmit: () =>
          vi.stubGlobal("location", { ...window.location, replace }),
      });

      // No jest-dom in this repo (see NextStepsPanel.test.tsx's note) — matched
      // with the truthy/null style the rest of this file already uses, not the
      // brief's literal `toBeInTheDocument()`.
      expect(await screen.findByText(/we have got your details/i)).toBeTruthy();
      expect(screen.queryByLabelText("Full name")).toBeNull();
      expect(replace).not.toHaveBeenCalled();
    });

    it("still never stores the token", async () => {
      // Finding 14's rule survives the new use: the token goes straight into the
      // navigation and never enters component state or sessionStorage.
      await captureWithoutToken({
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

  // Three tests removed from here (per-file statement lists on "cis"/"upload"/
  // "done", and the no-account sign-in-link withholding on "done") all drove their
  // fixture through seed(stored({captured:true, ...})) + mountAt(`?step=<post-
  // capture step>`, ...). Every one of those steps now clamps to "result" on a
  // cold load — see the note above the two capture-restore tests — so none of
  // them mount any more; ParseProgressList/DoneStep's own coverage is untouched
  // by this change; only their reachability from a restored calculator URL is
  // gone.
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
 * Drive a REAL capture whose response has a lead id and deliberately NO token —
 * `provisionCapturedLead` is best-effort and never throws, so this is a real
 * outcome (a GoTrue outage, a mint failure), not a hypothetical.
 *
 * Only through the submit click: since Task 1 closed the fallback in place (see
 * `CaptureAcknowledgement` in Calculator.tsx), the app no longer moves off
 * "capture" from here, so there is nothing further downstream to drive. This
 * task went further and closed the restore route into "cis"/"upload"/"done" too
 * (clampStep now floors every one of them to "result"), so there is no longer a
 * way — live or restored — to seed a lead sitting on any of those screens; the
 * helper that used to do that (`captureThenSkipToDone`) and the describe blocks
 * built on it were removed with this change.
 */
async function captureWithoutToken(
  over: {
    /** What POST /api/leads answers. */
    captureResponse?: Record<string, unknown>;
    /**
     * Run after the mount has settled — so the step-url hook has already read the
     * real, unstubbed `window.location` to land on "capture" — and just before the
     * submit click that fires `onCaptured`. A caller that stubs `location` (e.g. to
     * spy on `replace`) must do it here, not before calling this helper: stubbing
     * earlier hands the mount's restore effect a frozen PRE-navigation snapshot
     * (`{...window.location}` copies values, not live getters), so it never sees
     * `?step=capture` and the form never renders at all.
     */
    beforeSubmit?: () => void;
  } = {},
) {
  const captureResponse = over.captureResponse ?? {
    ok: true,
    id: "lead-1",
    account: true,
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
  over.beforeSubmit?.();
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: /send me my exact figure/i }),
    );
  });
  return fetchMock;
}

// Three describe blocks removed from here — "Calculator — account prompt
// events", "Calculator — step ordering around the cis step" and "Calculator —
// the done screen's sign-in link" — along with the `captureThenSkipToDone`,
// `skipUploadToDone` and `pressSignInLink` helpers they were built on. All
// three constructed their fixture by seeding a captured session and mounting
// at `?step=cis`/`?step=upload`/`?step=done`, then clicking through forms that
// only render on those steps. This task's clampStep change floors every one of
// them to "result" on a restore, and — per the comment on `captureWithoutToken`
// above — there has been no LIVE route into any of them since Task 1 either
// (a capture with a token document-navigates away; one without stays on
// "capture" and shows the acknowledgement). So none of these describe blocks
// could construct their starting state any more, by any means: the account-
// prompt events, the cis-to-upload step order, and the sign-in-link route are
// still real code in Calculator.tsx, but unreachable until the Step union
// narrows and that code is deleted outright (a later task). Patching these
// tests to expect "result" instead would leave them passing while asserting
// nothing about what their names describe, which is worse than removing them.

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
