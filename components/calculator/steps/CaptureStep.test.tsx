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
import { CaptureStep } from "@/components/calculator/steps/CaptureStep";
import { CONSENT } from "@/config/consent";
import {
  WEB_CONSENT_STATEMENT,
  WHATSAPP_OPT_IN_STATEMENT,
} from "@/config/consent-statements";
import { getTradeById, type Trade } from "@/config/trades";
import { CookieConsentProvider } from "@/lib/consent/context";

const trackMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/track", () => ({ track: trackMock }));

const found = getTradeById("plumber");
if (!found)
  throw new Error("the plumber trade is missing from config/trades.ts");
const trade: Trade = found;

function renderStep(over: { trade?: Trade } = {}) {
  return render(
    <CookieConsentProvider>
      <CaptureStep
        trade={over.trade ?? trade}
        taxYear="2025/26"
        region="rest_of_uk"
        onBack={() => {}}
        onCaptured={() => {}}
      />
    </CookieConsentProvider>,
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
    // By name, not position: there are two checkboxes on this step now, and only this
    // one gates submit.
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

  it("gives every input a visible label", () => {
    renderStep();
    for (const text of ["Full name", "Mobile number", "Email"]) {
      expect(labelled(text)?.tagName).toBe("INPUT");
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

  it("posts nothing while consent is unticked", () => {
    // The disabled button is the visible gate; zod re-validates consent on submit, so
    // even a submit that bypasses the button cannot produce a request.
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    renderStep();
    fireEvent.submit(submit().closest("form") as HTMLFormElement);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  /**
   * The WhatsApp opt-in is OPTIONAL and must behave unlike the consent box beside it:
   * unticked by default (no pre-ticking, same Art. 7 rule), but never a second gate on
   * submit. A subbie who declines WhatsApp still gets their figure.
   */
  describe("the WhatsApp opt-in", () => {
    /** Fill the form and submit against a stubbed 201; returns the posted JSON body. */
    async function submitCapture(tickWhatsApp: boolean) {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ ok: true, id: "lead-1" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );
      renderStep();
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
      if (tickWhatsApp) {
        fireEvent.click(
          screen.getByRole("checkbox", { name: /Message me on WhatsApp/i }),
        );
      }
      fireEvent.click(submit());

      await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
      const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
      return JSON.parse(String(init.body)) as Record<string, unknown>;
    }

    it("is not pre-ticked, and does not gate submit", () => {
      renderStep();
      const wa = screen.getByRole("checkbox", {
        name: /Message me on WhatsApp/i,
      });
      expect(wa.getAttribute("aria-checked")).toBe("false");
      // Marketing consent ALONE enables submit. If this ever fails, the opt-in has
      // become a second gate and an optional channel is blocking the service.
      fireEvent.click(
        screen.getByRole("checkbox", { name: /I agree that Quibo/i }),
      );
      expect(submit().disabled).toBe(false);
    });

    it("renders the opt-in wording from config, not a retyped copy", () => {
      // The lead row stores WHATSAPP_OPT_IN_STATEMENT.version; a hard-coded string here
      // would let the shown wording drift from the recorded one.
      renderStep();
      expect(screen.getByText(WHATSAPP_OPT_IN_STATEMENT.text)).toBeTruthy();
    });

    it("posts false when the opt-in is left unticked, and still captures", async () => {
      expect(await submitCapture(false)).toMatchObject({
        whatsappOptIn: false,
      });
    });

    it("posts true when the opt-in is ticked", async () => {
      expect(await submitCapture(true)).toMatchObject({ whatsappOptIn: true });
    });
  });
});
