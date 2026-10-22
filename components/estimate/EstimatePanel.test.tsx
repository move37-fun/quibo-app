// @vitest-environment jsdom

/**
 * Two properties are pinned here, and both are the kind that break silently.
 *
 * 1. THE FIGURE IS IN THE SERVER-RENDERED HTML. Rich's one requirement for this page is
 *    that the subbie sees the money immediately, and the panel is a client component
 *    only so the figure stays correctable. Moving the `declaredEstimateFrom` call into a
 *    `useEffect` — the reflexive thing to do to a client component — would still look
 *    perfect in a browser and on every other test in this file, while shipping a page
 *    that shows nothing until hydration on the phones this campaign targets. So it is
 *    asserted through `renderToStaticMarkup`, with no client runtime at all.
 *
 * 2. A CORRECTION RECOMPUTES THROUGH THE SAME DOOR. A wrong figure typed into Facebook
 *    days earlier must be fixable, and the corrected estimate must be the same
 *    arithmetic as the first paint.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { EstimatePanel } from "@/components/estimate/EstimatePanel";
import { formatGBP } from "@/lib/format";

afterEach(cleanup);

describe("EstimatePanel", () => {
  it("puts the range in the markup with no client runtime", () => {
    const html = renderToStaticMarkup(
      <EstimatePanel initialMonthlyPay="3000" uploadHref="/upload/tok-1" />,
    );

    // The derived year (3,000 x 12 / 0.8) is the figure the engine worked on, and it is
    // stated because a subbie who remembers typing "3,000" reads an unexplained £45,000
    // as us having got it wrong.
    expect(html).toContain(formatGBP(45_000));
    // A real range, not a placeholder, and not an empty shell awaiting hydration.
    expect(html).toMatch(/£[\d,]+ – £[\d,]+/);
    expect(html).toContain("Estimate");
  });

  it("shows the money first and hides the field behind a correction link", () => {
    render(
      <EstimatePanel initialMonthlyPay="3000" uploadHref="/upload/tok-1" />,
    );

    // The field is not the first thing on the page when we already know the figure.
    expect(
      screen.queryByLabelText(/what's your average monthly pay/i),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: /not what I get paid/i }),
    ).toBeTruthy();
  });

  it("asks the question when the form never declared a figure", () => {
    render(<EstimatePanel initialMonthlyPay="" uploadHref="/upload/tok-1" />);

    // NEVER a £0 refund asserted at someone we invited by WhatsApp.
    expect(screen.queryByText(/£0/)).toBeNull();
    expect(
      screen.getByLabelText(/what's your average monthly pay/i),
    ).toBeTruthy();
    // The hint is load-bearing: the whole estimate hangs on this being the money that
    // LANDS, after CIS. A subbie answering with their gross invoice is grossed up twice.
    expect(screen.getByText(/after CIS comes off/i)).toBeTruthy();
  });

  it("recomputes when the subbie corrects the figure", () => {
    render(<EstimatePanel initialMonthlyPay="" uploadHref="/upload/tok-1" />);

    fireEvent.change(
      screen.getByLabelText(/what's your average monthly pay/i),
      {
        target: { value: "3000" },
      },
    );

    expect(screen.getByText(new RegExp(formatGBP(45_000)))).toBeTruthy();
  });

  it("shows the VAT refusal, with a way back to the field, above the threshold", () => {
    // £6,000 a month grosses up to exactly £90,000 — reachable, and that subbie needs
    // SA103F and a human rather than a self-serve range. (It was £6,250 before Aaron's
    // 4 Sep 2026 ruling moved the gross-up to ÷ 0.8.)
    render(
      <EstimatePanel initialMonthlyPay="6000" uploadHref="/upload/tok-1" />,
    );

    expect(screen.getByText(/needs a human/i)).toBeTruthy();
    // No refund range alongside the refusal.
    expect(screen.queryByText(/–\s*£/)).toBeNull();

    // Private-link estimates retain their own correction control, independently
    // of the retired edit flow in the public calculator.
    expect(
      screen.queryByRole("button", { name: /edit my numbers/i }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: /not what I get paid/i }),
    );
    expect(
      screen.getByLabelText(/what's your average monthly pay/i),
    ).toBeTruthy();
  });

  // Campaign-3 decision 4 — the account moment. This is the page Rich's flow puts it
  // on, and the claims have to be the durable ones only.
  it("tells the subbie their account exists and the link lasts 90 days", () => {
    render(
      <EstimatePanel initialMonthlyPay="3000" uploadHref="/upload/tok_1" />,
    );
    expect(screen.getByText(/account.s already set up/i)).toBeTruthy();
    expect(screen.getByText(/90 days/i)).toBeTruthy();
    expect(screen.getByText(/no password needed/i)).toBeTruthy();
  });

  it("does not claim the corrected figure is saved, or promise a login email", () => {
    // ⚠️ BOTH HALVES ARE PROMISES THIS PAGE CANNOT KEEP.
    // A figure corrected here lives in component state and nowhere else — the module
    // doc is explicit that nothing persists, since `leads.declared_monthly_pay` is the
    // evidence of what we advertised. So the reassurance names the link and the
    // documents, never "your progress", which would claim the typed number comes back.
    // And no email is sent at lead-form intake, so "we've emailed you a login" (Rich,
    // 00:40:12) would promise mail that never arrives — worse than saying nothing,
    // because Outlook junks our auth mail and they would go looking for it.
    render(
      <EstimatePanel initialMonthlyPay="3000" uploadHref="/upload/tok_1" />,
    );
    expect(screen.queryByText(/progress is saved/i)).toBeNull();
    expect(screen.queryByText(/email/i)).toBeNull();
  });

  it("sends the subbie on to the upload page it was given", () => {
    render(
      <EstimatePanel initialMonthlyPay="3000" uploadHref="/upload/tok-1" />,
    );

    // By the LINK role, which is the point: this navigates, so it must announce as a
    // link and not a button. It did not until `components/ui/button.tsx` stopped
    // letting Base UI stamp `role="button"` onto an anchor — see button.test.tsx.
    const cta = screen.getByRole("link", { name: /send your statements/i });
    expect(cta.getAttribute("href")).toBe("/upload/tok-1");
  });
});
