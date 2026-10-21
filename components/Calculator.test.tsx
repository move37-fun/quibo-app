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
import { SCOTTISH_RATES_SIGNED_OFF } from "@/config/tax-rates";
import { getTradeById, type Trade } from "@/config/trades";
import { setTracker, type TrackEvent } from "@/lib/analytics/track";
import { RESUME_STORAGE_KEY, type ResumeState } from "@/lib/calculator/resume";
import { CookieConsentProvider } from "@/lib/consent/context";

// Declared type is Trade (not Trade | undefined) so the narrowing survives
// capture by the closures below — TS reverts to a const's DECLARED type across
// a function boundary, not the flow-narrowed type at the point of this check.
const maybeTrade = getTradeById("plumber");
if (!maybeTrade) throw new Error("fixture trade missing from config/trades.ts");
const trade: Trade = maybeTrade;

const events: TrackEvent[] = [];

function stored(overrides: Partial<ResumeState> = {}): ResumeState {
  return {
    v: 3,
    slug: trade.slug,
    figures: {
      monthlyPay: "3,000",
      cis: "8,400",
      materials: "",
      expenses: "3,500",
      assetPurchases: "",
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
  // jsdom has no scrolling layout; keep the browser API observable in step tests.
  vi.stubGlobal("scrollTo", vi.fn());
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
  it("keeps page scrolling available and returns to the header on later steps", async () => {
    const scrollTo = vi.mocked(window.scrollTo);
    await mountAt(`/${trade.slug}`);
    expect(document.documentElement.style.overflow).not.toBe("hidden");

    fireEvent.change(screen.getByPlaceholderText("e.g. 3,000"), {
      target: { value: "3,000" },
    });
    expect(document.documentElement.style.overflow).not.toBe("hidden");
    await act(async () => {
      fireEvent.click(screen.getByText("See my estimate →"));
    });
    expect(document.documentElement.style.overflow).not.toBe("hidden");
    expect(scrollTo).toHaveBeenCalledWith(0, 0);

    await act(async () => {
      fireEvent.click(screen.getByText(/Want the exact figure/));
    });
    expect(screen.getByLabelText("Full name")).toBeDefined();
    expect(document.documentElement.style.overflow).not.toBe("hidden");
  });

  it("shows the input step on a clean URL", async () => {
    await mountAt(`/${trade.slug}`);
    expect(screen.getByText("Your CIS refund estimate")).toBeDefined();
  });

  it("persists monthly pay with empty legacy optional fields", async () => {
    // The regression this guards: onCalculate must pass an explicit six-field
    // literal for the snapshot, never the raw form `values` — a variable is exempt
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
      ["assetPurchases", "cis", "expenses", "materials", "monthlyPay"].sort(),
    );
    expect(written.figures).toEqual({
      monthlyPay: "42,000",
      cis: "",
      expenses: "",
      materials: "",
      assetPurchases: "",
    });
    expect(written).not.toHaveProperty("showAdvanced");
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
    // The entered monthly income remains visible after the breakdown was removed.
    expect(screen.getByText(/Worked out from £3,000 a month/)).toBeDefined();
  });

  it("resumes the VAT gate for a total at the threshold", async () => {
    seed(stored({ figures: { ...stored().figures, monthlyPay: "10,000" } }));
    await mountAt(`/${trade.slug}?step=vat`);
    expect(screen.getByText("This one needs a human")).toBeDefined();
    expect(document.documentElement.style.overflow).not.toBe("hidden");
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
      expect(currentUrl()).toBe(`/${trade.slug}?step=result`);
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
    expect(document.documentElement.style.overflow).not.toBe("hidden");
    expect(events).toEqual([]);
  });

  it("restores the capture FORM after a reload, even for a session that already captured", async () => {
    // ⛔ THE DEAD END THIS REPLACED. Until 15 Sep 2026 a stored `captured` flag
    // repainted CaptureAcknowledgement here: "we will be in touch shortly with a
    // link". That is the no-token fallback's wording, and it was shown to EVERY
    // captured session, including the ones whose capture had minted a token and
    // navigated them to it. So a subbie already holding their link was told one
    // was coming, on a screen with no link, no back and nothing to press.
    //
    // The form is the recovery path: re-submitting the same address re-enters the
    // dedupe branch, which answers "we have sent your link to the mobile ending
    // ...". A pre-dedupe version of this would have created a second lead; that
    // is why the flag existed, and why it could only go once the dedupe shipped.
    //
    // The legacy key is passed deliberately: a browser mid-session across the
    // deploy still holds it, and it must be ignored rather than obeyed.
    seed(stored({ captured: true }));
    await mountAt(`/${trade.slug}?step=capture`);
    expect(await screen.findByLabelText("Full name")).toBeDefined();
    expect(screen.queryByText(/we have got your details/i)).toBeNull();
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

    /**
     * AN ADDRESS ALREADY ON FILE (Stage 2, Task 6). /api/leads answers 200 with
     * `returning: true` and neither an id nor a token, having texted the journey
     * link to the number it already holds. The subbie has to be told that, or the
     * screen would look like a capture that silently did nothing.
     *
     * Only the response BODY matters to the component, so the helper's 201 status
     * is immaterial here.
     */
    it("tells a returning subbie where their link went, and navigates nowhere", async () => {
      const replace = vi.fn();

      await captureWithoutToken({
        captureResponse: {
          ok: true,
          returning: true,
          maskedMobile: "•••0123",
          returnLinkStatus: "sent",
        },
        // Stubbed here, not before the mount: see the note on `beforeSubmit`.
        beforeSubmit: () =>
          vi.stubGlobal("location", { ...window.location, replace }),
      });

      expect(
        await screen.findByText(
          /sent your sign-in link via WhatsApp.*ending 0123/i,
        ),
      ).toBeTruthy();
      // The form must not come back: a second submit would send a second SMS.
      expect(screen.queryByLabelText("Full name")).toBeNull();
      // There is no token in this response, so there is nowhere to navigate to.
      expect(replace).not.toHaveBeenCalled();
    });

    it("does not claim a send when there was no number to send to", async () => {
      // `maskedMobile: null` is a real outcome (a lead imported without a number,
      // or a stored free-text mobile that will not normalise to E.164), and it is
      // returned by the ONE branch of sendReturnLink that sends nothing:
      // `{ sent: false, maskedMobile: null }`.
      //
      // ⛔ This used to assert "we have sent your link to the mobile we have on
      // file", which is false twice over: no link went, and there is no mobile on
      // file. The subbie then waited for a text that was never going to arrive.
      // Naming no digits was only half the job; the sentence still claimed a send.
      await captureWithoutToken({
        captureResponse: { ok: true, returning: true, maskedMobile: null },
      });

      expect(
        await screen.findByText(/could not send your WhatsApp sign-in link/i),
      ).toBeTruthy();
      expect(screen.queryByText(/we have sent your sign-in link/i)).toBeNull();
    });

    it.each([["•••123"], [null]])(
      "offers a way to reach a human, mask %s",
      async (maskedMobile) => {
        // NEVER TERMINAL, in either state. Even a text we did hand to Twilio can
        // fail afterwards, and an unset BASE_URL sends nothing while still
        // returning a mask, so "the message is on its way" is never a safe place
        // to leave someone whose claim is already on file. This screen carried no
        // control whatsoever before 15 Sep 2026.
        await captureWithoutToken({
          captureResponse: { ok: true, returning: true, maskedMobile },
        });

        const link = await screen.findByRole("link", {
          name: /get in touch/i,
        });
        expect(link.getAttribute("href")).toBe("/contact");
      },
    );

    it.each(["failed", "recent"])(
      "reports %s honestly and offers email sign-in",
      async (returnLinkStatus) => {
        await captureWithoutToken({
          captureResponse: {
            ok: true,
            returning: true,
            maskedMobile: "•••0123",
            returnLinkStatus,
          },
        });
        expect(
          (
            await screen.findByRole("link", { name: "Sign in by email" })
          ).getAttribute("href"),
        ).toBe("/login");
        expect(
          screen.getByText(/email address associated with your case/i),
        ).toBeTruthy();
        expect(
          screen.getByText(/click the sign-in link sent to your inbox/i),
        ).toBeTruthy();
        expect(
          screen.queryByText(/we have sent your sign-in link/i),
        ).toBeNull();
        expect(
          screen.getByText(
            returnLinkStatus === "failed"
              ? /could not send your WhatsApp sign-in link/i
              : /recently sent your sign-in link via WhatsApp/i,
          ),
        ).toBeTruthy();
      },
    );

    /**
     * THE RETURNING SCREEN IS LIVE-ONLY, AND THAT IS THE POINT OF NOT SETTING
     * `captured` THERE.
     *
     * The flag exists to stop a refresh producing a second lead, which it had to do
     * "while /api/leads still has no dedupe" (Stage 1). This stage IS that dedupe: the
     * returning branch creates nothing, a re-submission re-enters it, and Task 4's
     * ten-minute throttle stops even a second SMS. Setting it would instead park a
     * subbie who mistyped a STRANGER'S address on the generic acknowledgement forever
     * in that browser (it is persisted, and the restore effect paints it), told they
     * already have a claim they never made.
     */
    it("returns to the capture form after a reload, so a mistyped address can be corrected", async () => {
      await captureWithoutToken({
        captureResponse: {
          ok: true,
          returning: true,
          maskedMobile: "•••0123",
          returnLinkStatus: "sent",
        },
      });
      expect(
        await screen.findByText(/we have sent your sign-in link/i),
      ).toBeTruthy();

      // The reload: a fresh mount over the same sessionStorage, which is exactly what
      // the restore effect sees after a refresh.
      cleanup();
      await mountAt(`/${trade.slug}?step=capture`, false, true);

      expect(screen.getByLabelText("Full name")).toBeDefined();
      // Neither ending survives: the returning one is not persisted, and the generic
      // one would be a claim this subbie never made.
      expect(screen.queryByText(/we have sent your sign-in link/i)).toBeNull();
      expect(screen.queryByText(/we have got your details/i)).toBeNull();
    });

    it("offers the form again when the subbie goes back and re-enters capture", async () => {
      // The same dead end by a second door, and the one a reload does NOT rescue:
      // press Back to the estimate, click the CTA again, and a `returning` that was
      // never cleared would say "You have already started" with no form for the rest
      // of the page view. The acknowledgement describes one submission, not a durable
      // state of the session.
      await captureWithoutToken({
        captureResponse: {
          ok: true,
          returning: true,
          maskedMobile: "•••0123",
          returnLinkStatus: "sent",
        },
      });
      expect(
        await screen.findByText(/we have sent your sign-in link/i),
      ).toBeTruthy();

      // Stand in for the Back button: rewind the URL, then fire popstate. jsdom's
      // history.back() is asynchronous and unreliable under fake session history —
      // the same substitution, for the same reason, as use-step-url.test.tsx.
      await act(async () => {
        window.history.replaceState(null, "", `/${trade.slug}?step=result`);
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: /want the exact figure/i }),
        );
      });

      expect(screen.getByLabelText("Full name")).toBeDefined();
      expect(screen.queryByText(/we have sent your sign-in link/i)).toBeNull();
    });

    it("acknowledges a tokenless capture in place, but releases it on a reload", async () => {
      // BOTH HALVES MATTER, AND THEY USED TO DISAGREE.
      //
      // Live in this mount the acknowledgement is right: the lead is saved, no link
      // was minted, and there is nowhere to send this subbie. The form must not come
      // back underneath them mid-submission.
      await captureWithoutToken();
      expect(await screen.findByText(/we have got your details/i)).toBeTruthy();

      // Across a reload it is wrong, and this is what changed on 15 Sep 2026. The
      // flag that carried it was persisted, so the same screen came back for every
      // captured session, token or no token, with no link on it and nothing to
      // press. Returning to the form is the recovery: submitting the same address
      // again re-enters the dedupe branch, which texts the journey link to the
      // number already on the lead. This subbie in particular needs that, because
      // a link was never minted for them in the first place.
      cleanup();
      await mountAt(`/${trade.slug}?step=capture`, false, true);

      expect(await screen.findByLabelText("Full name")).toBeDefined();
      expect(screen.queryByText(/we have got your details/i)).toBeNull();
    });

    it("keeps the masked mobile out of sessionStorage", async () => {
      // resume.ts's allow-list carries no PII and a masked mobile is still personal
      // data, so the mask lives in component state only. The cost is that a cold
      // reload cannot repeat where the link went; it returns to the form instead,
      // where submitting the same address asks the server again and gets the mask
      // back. That is the accepted trade, not a bug to fix by persisting this.
      await captureWithoutToken({
        captureResponse: {
          ok: true,
          returning: true,
          maskedMobile: "•••0123",
          returnLinkStatus: "sent",
        },
      });

      expect(
        window.sessionStorage.getItem(RESUME_STORAGE_KEY) ?? "",
      ).not.toContain("•••123");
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
  // them mount any more; ParseProgressList's own coverage is untouched by this
  // change; only its reachability from a restored calculator URL is gone.
  it("fires no analytics when a restore is clamped away", async () => {
    await mountAt(`/${trade.slug}?step=result`);
    expect(events).toEqual([]);
  });
});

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
// could construct their starting state any more, by any means. Task 3 has
// since deleted the account-prompt events, the cis-to-upload step order and
// the sign-in-link route from Calculator.tsx outright, so there is nothing
// left for a restored test to reach even in principle. Patching these tests
// to expect "result" instead would have left them passing while asserting
// nothing about what their names describe, which is worse than removing them.

/**
 * The journey rail call site is the one thing Task 3 CHANGED rather than
 * deleted, and it survives the whole of stage 1 — so a regression here would
 * be silent otherwise: JourneyRailClient.test.tsx exercises the component in
 * isolation, not this call site's actual props.
 */
describe("Calculator — journey rail wiring", () => {
  it("shows four customer steps with AI review merged into Documents", async () => {
    await mountAt(`/${trade.slug}`, false);
    expect(screen.getByText("Form")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(
      screen.getByText("Form").closest("li")?.getAttribute("data-state"),
    ).toBe("upcoming");
  });

  it("makes no fetch beyond /api/leads once a lead is captured", async () => {
    // Task 7 deleted /api/case/progress and the rail's own fetch along with it:
    // JourneyRailClient no longer takes a leadId prop at all, so there is no
    // longer a live `leadId` state a regression could wire back in. This
    // assertion is stronger than it used to be for exactly that reason — it
    // now proves the rail makes no network call of any kind, not merely that
    // it was handed a null id. Still drives a real capture rather than
    // asserting on the input screen, so a fetch added anywhere else in the
    // post-capture path would be caught too.
    const fetchMock = await captureWithoutToken({
      captureResponse: { ok: true, id: "lead-1", account: true },
    });
    const urls = fetchMock.mock.calls.map((call) => call[0]);
    expect(urls).toEqual(["/api/leads"]);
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
