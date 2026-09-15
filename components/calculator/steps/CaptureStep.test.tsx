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
        onBack={() => {}}
        onCaptured={over.onCaptured ?? (() => {})}
      />
    </CookieConsentProvider>,
  );
}

/** Fill every required field and tick consent, ready to submit. */
function fillTheForm() {
  fireEvent.change(labelled("Full name") as HTMLInputElement, {
    target: { value: "Dave Smith" },
  });
  fireEvent.change(labelled("Mobile number") as HTMLInputElement, {
    target: { value: "07700900123" },
  });
  fireEvent.change(labelled("Email") as HTMLInputElement, {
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
function labelled(text: string | RegExp) {
  const label = screen.getByText(text, { selector: "label" });
  return document.getElementById(label.getAttribute("for") ?? "");
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
      expect(labelled(text)?.tagName).toBe("INPUT");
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
      const placeholder = labelled(text)?.getAttribute("placeholder");
      expect(placeholder).toMatch(/^e\.g\. /);
      expect(placeholder?.toLowerCase()).not.toContain(text.toLowerCase());
    }
  });

  it("asks the Other calculator for a trade, and no one else", () => {
    const other = getTradeById("other");
    if (!other)
      throw new Error("the other trade is missing from config/trades.ts");
    renderStep();
    expect(
      screen.queryByText(/what.s your trade/i, { selector: "label" }),
    ).toBe(null);
    cleanup();
    renderStep({ trade: other });
    expect(labelled(/what.s your trade/i)?.tagName).toBe("INPUT");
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
   * The monthly figure the estimate was computed from, sent to /api/leads
   * verbatim (Stage 2, Task 1) so a later link chooser (Task 4) has something to
   * choose on. It must be the SAME state ResultStep displays — sending anything
   * else would let the persisted figure disagree with the estimate this subbie
   * actually saw.
   */
  describe("the monthly figure", () => {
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
