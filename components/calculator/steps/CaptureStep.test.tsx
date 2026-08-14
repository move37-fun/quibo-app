// @vitest-environment jsdom

/**
 * The lead-capture screen. The assertion that carries weight is the consent gate: UK
 * GDPR requires a deliberate opt-in, so nothing may be pre-ticked and submit stays
 * disabled until it is. A pre-ticked box renders perfectly and is a consent record that
 * cannot be defended under Art. 7(1).
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../test/dom-stubs";
import { CaptureStep } from "@/components/calculator/steps/CaptureStep";
import { WEB_CONSENT_STATEMENT } from "@/config/consent-statements";
import { getTradeById, type Trade } from "@/config/trades";
import { CookieConsentProvider } from "@/lib/consent/context";

const found = getTradeById("plumber");
if (!found)
  throw new Error("the plumber trade is missing from config/trades.ts");
const trade: Trade = found;

function renderStep(over: { trade?: Trade } = {}) {
  return render(
    <CookieConsentProvider>
      <CaptureStep
        trade={over.trade ?? trade}
        sessionId="s-1"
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
});

describe("CaptureStep", () => {
  it("pre-ticks nothing and keeps submit disabled until consent is given", () => {
    renderStep();
    const box = screen.getByRole("checkbox");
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

  it("posts nothing while consent is unticked", () => {
    // The disabled button is the visible gate; zod re-validates consent on submit, so
    // even a submit that bypasses the button cannot produce a request.
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    renderStep();
    fireEvent.submit(submit().closest("form") as HTMLFormElement);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
