import { chooseSelectOption, openSelect } from "@/test/select-option";
// @vitest-environment jsdom

/**
 * The lead-capture screen. The assertion that carries weight is the consent gate: UK
 * GDPR requires a deliberate opt-in, so nothing may be pre-ticked and submit stays
 * disabled until it is. A pre-ticked box renders perfectly and is a consent record that
 * cannot be defended under Art. 7(1).
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../test/dom-stubs";
import {
  type CaptureOutcome,
  CaptureStep,
} from "@/components/calculator/steps/CaptureStep";
import { CONSENT } from "@/config/consent";
import { WEB_CONSENT_STATEMENT } from "@/config/consent-statements";
import { getTradeById, type Trade } from "@/config/trades";
import { CookieConsentProvider } from "@/lib/consent/context";

const trackMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/track", () => ({ track: trackMock }));

const found = getTradeById("plumber");
if (!found)
  throw new Error("the plumber trade is missing from config/trades.ts");
const trade: Trade = found;

function renderStep(
  over: {
    trade?: Trade;
    monthlyPay?: string;
    cisDeducted?: number;
    materials?: number;
    expenses?: number;
    onCaptured?: (outcome: CaptureOutcome) => void;
  } = {},
) {
  return render(
    <CookieConsentProvider>
      <CaptureStep
        trade={over.trade ?? trade}
        taxYear="2025/26"
        region="rest_of_uk"
        monthlyPay={over.monthlyPay ?? ""}
        cisDeducted={over.cisDeducted}
        materials={over.materials}
        expenses={over.expenses}
        onBack={() => {}}
        onCaptured={over.onCaptured ?? (() => {})}
      />
    </CookieConsentProvider>,
  );
}

/** Fill every required field and tick consent, ready to submit. */
function fillTheForm() {
  fireEvent.change(labeled("Full name") as HTMLInputElement, {
    target: { value: "Dave Smith" },
  });
  fireEvent.change(labeled("Mobile number") as HTMLInputElement, {
    target: { value: "07700900123" },
  });
  fireEvent.change(labeled("Email") as HTMLInputElement, {
    target: { value: "dave@example.com" },
  });
  fireEvent.click(
    screen.getByRole("checkbox", { name: /I agree that Quibo/i }),
  );
}

const submit = () =>
  screen.getByRole("button", {
    name: /send me my exact figure/i,
  }) as HTMLButtonElement;

/** The input a field's visible <label> points at. */
function labeled(text: string | RegExp) {
  const label = screen.getByText(text, { selector: "label" });
  return document.getElementById(label.getAttribute("for") ?? "");
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // `vi.stubGlobal` is not covered by restoreAllMocks either — the returning-address
  // block below stubs `fbq`, and a leaked stub would let the next test assert
  // against a pixel spy it never installed.
  vi.unstubAllGlobals();
  // vi.fn() from vi.hoisted isn't covered by restoreAllMocks, and the capture
  // helper reads the FIRST lead_captured call — a stale one would let a test
  // assert against the previous test's payload.
  trackMock.mockClear();
});

describe("CaptureStep", () => {
  it("pre-ticks nothing and keeps submit disabled until consent is given", () => {
    renderStep();
    // Back to one checkbox on this step (the separate WhatsApp opt-in is gone), but the
    // query stays name-scoped rather than reverting to a bare role query — it survives a
    // future field added to this form without silently starting to match the wrong box.
    const box = screen.getByRole("checkbox", {
      name: /I agree that Quibo/i,
    });
    expect(box.getAttribute("aria-checked")).toBe("false");
    expect(submit().disabled).toBe(true);
    fireEvent.click(box);
    expect(submit().disabled).toBe(false);
  });

  it("renders the consent wording from config, not a retyped copy", () => {
    // The lead row stores WEB_CONSENT_STATEMENT.version; a hard-coded string here
    // would let the shown wording drift from the recorded one.
    renderStep();
    expect(screen.getByText(WEB_CONSENT_STATEMENT.text)).toBeTruthy();
  });

  /**
   * Art. 13 wants the privacy information reachable where the data is collected, so the
   * footer's copy of this link is not enough — it has to be on this step. See
   * docs/consent-wording-decision.md, which closed the long-standing TODO(consent-copy).
   */
  it("links the Privacy Policy at the point of collection", () => {
    renderStep();
    const link = screen.getByRole("link", { name: /Privacy Policy/i });
    expect(link.getAttribute("href")).toBe("/privacy");
  });

  /**
   * The checkbox's accessible name is what a screen-reader user is agreeing to, and it
   * must stay EXACTLY the wording recorded against the lead as
   * `consent_statement_version`. Moving the Privacy Policy link inside <FormLabel> would
   * silently fold "Privacy Policy" into that name (and make the link toggle the box), so
   * the shown consent would no longer match the recorded one.
   */
  it("keeps the privacy link out of the checkbox's accessible name", () => {
    renderStep();
    const box = screen.getByRole("checkbox", { name: /I agree that Quibo/i });
    expect(box.getAttribute("aria-labelledby")).toBeTruthy();
    const label = document.getElementById(
      box.getAttribute("aria-labelledby") as string,
    );
    expect(label?.textContent).toBe(WEB_CONSENT_STATEMENT.text);
    expect(label?.querySelector("a")).toBeNull();
  });

  it("gives every input a visible label", () => {
    renderStep();
    for (const text of ["Full name", "Mobile number", "Email"]) {
      expect(labeled(text)?.tagName).toBe("INPUT");
    }
  });

  /**
   * Guards the rule stated in TextField's own doc: a placeholder is a FORMAT EXAMPLE,
   * never the field's name. The label has to survive the customer typing into the box,
   * so a placeholder that merely repeats the label is the defect — and it is exactly
   * what a later "add missing placeholders" pass would reintroduce. Asserting the
   * shape (an "e.g." example that is not the label) rather than the exact strings
   * leaves the copy free to change without breaking this.
   */
  it("gives every input a format-example placeholder, never its label", () => {
    renderStep();
    for (const text of ["Full name", "Mobile number", "Email"]) {
      const placeholder = labeled(text)?.getAttribute("placeholder");
      expect(placeholder).toMatch(/^e\.g\. /);
      expect(placeholder?.toLowerCase()).not.toContain(text.toLowerCase());
    }
  });

  it("preselects the known trade using its display label", () => {
    renderStep();
    expect(
      screen.getByRole("combobox", { name: /what.s your trade/i }).textContent,
    ).toContain("Plumber");
    expect(screen.queryByLabelText("Tell us your trade")).toBeNull();
  });

  it("lists named trades alphabetically with Other last", () => {
    renderStep();
    openSelect(screen.getByRole("combobox", { name: /what.s your trade/i }));
    const labels = screen
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(labels.at(-1)).toBe("Other");
    const namedTrades = labels.slice(0, -1);
    expect(namedTrades).toEqual(
      [...namedTrades].sort((a, b) =>
        (a ?? "").localeCompare(b ?? "", "en-GB"),
      ),
    );
  });

  it("requires a selection and a description when Other is chosen", async () => {
    const other = getTradeById("other");
    if (!other) throw new Error("Missing Other trade");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true, id: "lead" }), { status: 201 }),
      );
    renderStep({ trade: other });
    fillTheForm();
    expect(submit().disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    chooseSelectOption(
      screen.getByRole("combobox", { name: /what.s your trade/i }),
      "Other",
    );
    expect(submit().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Tell us your trade"), {
      target: { value: "   " },
    });
    expect(submit().disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Tell us your trade"), {
      target: { value: "Stone mason" },
    });
    expect(submit().disabled).toBe(false);
    // Clearing an answer must close the gate again without needing a submit.
    fireEvent.change(screen.getByLabelText("Tell us your trade"), {
      target: { value: "" },
    });
    expect(submit().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Tell us your trade"), {
      target: { value: "Stone mason" },
    });
    fireEvent.click(submit());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      tradeSelection: "other",
      selfDescribedTrade: "Stone mason",
    });
  });

  it("omits an old Other description after choosing a listed trade", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true, id: "lead" }), { status: 201 }),
      );
    renderStep();
    fillTheForm();
    const selector = screen.getByRole("combobox", {
      name: /what.s your trade/i,
    });
    chooseSelectOption(selector, "Other");
    fireEvent.change(screen.getByLabelText("Tell us your trade"), {
      target: { value: "Old text" },
    });
    chooseSelectOption(selector, "Carpenter");
    expect(screen.queryByLabelText("Tell us your trade")).toBeNull();
    fireEvent.click(submit());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      tradeSelection: "carpenter",
      selfDescribedTrade: "Carpenter",
    });
  });

  /**
   * `lead_captured.consentAnalytics` is what makes the Meta Pixel's coverage
   * knowable: the share of real captures carrying `true` IS the share Meta sees.
   * It has to track the same `analyticsGranted` that gates the `Lead` pixel
   * event a few lines below it in the component, or the metric would describe a
   * different population than the one actually reported to Meta.
   */
  describe("consent state on lead_captured", () => {
    /** Fill the form, tick consent, submit against a stubbed 201. */
    async function captureLead() {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ ok: true, id: "lead-1" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );
      renderStep();
      fillTheForm();
      fireEvent.click(submit());

      await waitFor(() =>
        expect(
          trackMock.mock.calls.some(([event]) => event === "lead_captured"),
        ).toBe(true),
      );
      const call = trackMock.mock.calls.find(
        ([event]) => event === "lead_captured",
      );
      return call?.[1] as Record<string, unknown>;
    }

    it("records that the pixel did not see an unconsented capture", async () => {
      // No stored choice: the visitor either rejected or never answered the
      // banner. Both are invisible to Meta, and both must land here as false.
      expect(await captureLead()).toMatchObject({ consentAnalytics: false });
    });

    it("records that the pixel saw a consented capture", async () => {
      const value = { v: CONSENT.VERSION, analytics_ads: true, ts: 0 };
      // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
      document.cookie = `${CONSENT.COOKIE_NAME}=${encodeURIComponent(
        JSON.stringify(value),
      )}; Path=/`;
      expect(await captureLead()).toMatchObject({ consentAnalytics: true });
      // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
      document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0`;
    });
  });

  /**
   * What the capture hands back to the container.
   *
   * The account and the 90-day upload token are minted server-side per insert
   * (app/api/leads -> lib/leads/provision.ts) and reach the browser once, in this
   * response. Neither is persisted anywhere — the token is a credential — so this
   * callback is the ONLY way the done screen can learn either of them.
   */
  describe("what it reports back on success", () => {
    it("hands the container the lead id, the token and the account flag", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: true,
            id: "lead-1",
            token: "tok_1",
            account: true,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        ),
      );
      const onCaptured = vi.fn();
      renderStep({ onCaptured });
      fillTheForm();
      fireEvent.click(submit());

      await waitFor(() => expect(onCaptured).toHaveBeenCalled());
      expect(onCaptured).toHaveBeenCalledWith({
        leadId: "lead-1",
        token: "tok_1",
        account: true,
      });
    });

    it("reports a missing account as false, never as absent", async () => {
      // Provisioning is best-effort and never throws, so a 201 with no account is
      // a real outcome. The done screen has no third state: anything other than a
      // reported `true` must read as "no account", or it promises one that a
      // GoTrue outage never created.
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ ok: true, id: "lead-1" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );
      const onCaptured = vi.fn();
      renderStep({ onCaptured });
      fillTheForm();
      fireEvent.click(submit());

      await waitFor(() => expect(onCaptured).toHaveBeenCalled());
      expect(onCaptured).toHaveBeenCalledWith({
        leadId: "lead-1",
        token: undefined,
        account: false,
      });
    });
  });

  /**
   * A RETURNING ADDRESS CREATED NO LEAD (Stage 2, Task 5). The route answers 200
   * `{ ok: true, returning: true, maskedMobile }` with no id and no token, and the
   * journey link goes out by SMS to the number already on file.
   *
   * So every conversion signal on this screen has to stay silent. `lead_captured`
   * and the Meta Pixel `Lead` event both assert a new signup; firing either here
   * counts one subbie as two, which corrupts Meta's bid optimisation and inflates
   * reported CPA. It also lands in `lead_captured.consentAnalytics`, which is the
   * measure of the Pixel's own coverage (CLAUDE.md), so the pollution reaches the
   * metric the campaign is judged on.
   */
  describe("a returning address", () => {
    /** Submit the filled form against Task 5's returning response. */
    async function submitReturning(maskedMobile: string | null = "•••0123") {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: true,
            returning: true,
            maskedMobile,
            returnLinkStatus: maskedMobile ? "sent" : "failed",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
      const onCaptured = vi.fn();
      renderStep({ onCaptured });
      fillTheForm();
      fireEvent.click(submit());
      // Waiting on the callback, not on an event, so this resolves on the WRONG
      // behaviour too: a component that still treats `ok: true` as a capture calls
      // it with the new-lead shape, and the assertions below are what fail.
      await waitFor(() => expect(onCaptured).toHaveBeenCalled());
      return onCaptured;
    }

    it("fires no conversion when the address was already on file", async () => {
      // Consent is GRANTED deliberately. Withheld, `analyticsGranted` is false and
      // the pixel assertion would pass for the wrong reason — green even if the
      // returning branch were deleted.
      const value = { v: CONSENT.VERSION, analytics_ads: true, ts: 0 };
      // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
      document.cookie = `${CONSENT.COOKIE_NAME}=${encodeURIComponent(
        JSON.stringify(value),
      )}; Path=/`;
      const fbq = vi.fn();
      // jsdom's globalThis IS window, so this is the `window.fbq` the step calls.
      vi.stubGlobal("fbq", fbq);

      await submitReturning();

      // Matched on the event name rather than the whole call, so the assertion
      // cannot start passing because an argument was added or dropped.
      expect(
        trackMock.mock.calls.some(([event]) => event === "lead_captured"),
      ).toBe(false);
      expect(fbq).not.toHaveBeenCalled();

      // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
      document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0`;
    });

    it("reports the returning outcome, with no lead id and no token", async () => {
      // The container needs to know this was a recognition rather than a capture:
      // there is no token to navigate on and nothing to bind an upload to.
      const onCaptured = await submitReturning();
      expect(onCaptured).toHaveBeenCalledWith({
        returning: true,
        returnLinkStatus: "sent",
        maskedMobile: "•••0123",
      });
    });

    it("passes a null mask through rather than inventing a destination", async () => {
      // A lead with no mobile on file yields null. The screen falls back to "the
      // mobile we have on file"; naming digits we do not hold would be a lie.
      const onCaptured = await submitReturning(null);
      expect(onCaptured).toHaveBeenCalledWith({
        returning: true,
        returnLinkStatus: "failed",
        maskedMobile: null,
      });
    });
  });

  /**
   * The monthly figure the estimate was computed from, sent to /api/leads
   * verbatim (Stage 2, Task 1) so a later link chooser (Task 4) has something to
   * choose on. It must be the SAME state ResultStep displays — sending anything
   * else would let the persisted figure disagree with the estimate this subbie
   * actually saw.
   */
  describe("the monthly figure", () => {
    it("sends entered advanced figures so they survive beyond analytics", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ ok: true, id: "lead-1" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );
      renderStep({ cisDeducted: 0, materials: 120, expenses: 500 });
      fillTheForm();
      fireEvent.click(submit());

      await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
      const [, init] = fetchSpy.mock.calls[0];
      expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({
        cisDeducted: 0,
        materials: 120,
        expenses: 500,
      });
    });

    it("sends the monthlyPay prop verbatim in the capture request", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ ok: true, id: "lead-1" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );
      renderStep({ monthlyPay: "3,000" });
      fillTheForm();
      fireEvent.click(submit());

      await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
      const [, init] = fetchSpy.mock.calls[0];
      const sent = JSON.parse((init as RequestInit).body as string);
      expect(sent.monthlyPay).toBe("3,000");
    });

    it("sends an empty string, never undefined, when no figure was submitted", async () => {
      // A restored session with no submitted figures still has to POST a body
      // /api/leads can read as "absent" — omitting the key entirely would work
      // too, but the empty string is what a fresh CaptureStep mount actually
      // produces, so this pins that shape rather than the alternative.
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ ok: true, id: "lead-1" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );
      renderStep();
      fillTheForm();
      fireEvent.click(submit());

      await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
      const [, init] = fetchSpy.mock.calls[0];
      const sent = JSON.parse((init as RequestInit).body as string);
      expect(sent.monthlyPay).toBe("");
    });
  });

  it("posts nothing while consent is unticked", () => {
    // The disabled button is the visible gate; zod re-validates consent on submit, so
    // even a submit that bypasses the button cannot produce a request.
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    renderStep();
    fireEvent.submit(submit().closest("form") as HTMLFormElement);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
