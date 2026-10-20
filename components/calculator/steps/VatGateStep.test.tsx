// @vitest-environment jsdom

/**
 * The VAT gate screen.
 *
 * ⛔ THE ASYMMETRY WITH RegionGateStep IS THE WHOLE DESIGN, AND UNTIL 15 Sep 2026
 * IT EXISTED ONLY IN PROSE. Both screens refuse to estimate, and they refuse for
 * opposite reasons:
 *
 *  - VAT: this subbie IS a customer we want, just not one a self-serve estimate
 *    suits. So the screen promises a human, and must give them a way to reach one.
 *  - Region: Aaron declined to confirm the Scottish bands because he does not know
 *    Scottish rules, so there is nobody behind a contact link who can price that
 *    refund. `RegionGateStep.test.tsx` pins that it offers no route to a human.
 *
 * That sibling file's own header says this screen "offers a human", and this screen
 * said the words ("Get in touch and we'll work it out with you properly") while
 * rendering no link, no address and no form. Its only control sent the subbie back
 * to change the income figure that had just disqualified them. So the two gates were
 * in practice identical, and the one carrying a promise was the one that broke it.
 *
 * The tests below are therefore the mirror image of the region gate's, and the
 * load-bearing one is "offers a real route to a human". Deleting the link to make
 * the two screens look consistent would silently restore the dead end.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../../test/dom-stubs";
import { VatGateStep } from "@/components/calculator/steps/VatGateStep";

afterEach(cleanup);

describe("VatGateStep", () => {
  it("says this one needs a human, and explains why", () => {
    render(<VatGateStep />);
    expect(screen.getByText("This one needs a human")).toBeTruthy();
    expect(screen.getByText(/VAT-registration territory/)).toBeTruthy();
  });

  it("offers a real route to a human, not just the promise of one", () => {
    // THE load-bearing assertion, and the defect this file was created for. The copy
    // has always said "get in touch"; until this shipped there was nothing to press.
    render(<VatGateStep />);
    const link = screen.getByRole("link", { name: /get in touch/i });
    expect(link.getAttribute("href")).toBe("/contact");
  });

  it("does not send them back to edit as the only way out", () => {
    // What made this a dead end rather than merely a missing link: the single control
    // was "Edit my numbers", so the only action on offer was to go back and change the
    // income figure that had just disqualified them. Contact must stay available.
    render(<VatGateStep />);
    expect(screen.getByRole("link", { name: /get in touch/i })).toBeTruthy();
    expect(screen.queryByText("Edit my numbers")).toBeNull();
  });

  it("offers no edit action", () => {
    render(<VatGateStep />);
    expect(screen.queryByText("Edit my numbers")).toBeNull();
  });

  it("shows the threshold but never a refund figure", () => {
    // The threshold is the reason for the refusal, so it belongs here. What must NOT
    // appear is an estimate: no engine call ran for this subbie, and a figure would
    // mean one had.
    render(<VatGateStep />);
    expect(screen.getByText(/£90,000 or more/)).toBeTruthy();
    expect(screen.queryByText(/could be owed/i)).toBe(null);
  });

  it("keeps the standing gov.uk disclosure", () => {
    // Present on every terminal screen in the flow; a gate is no reason to drop it.
    render(<VatGateStep />);
    expect(screen.getByText(/claim free at gov.uk/)).toBeTruthy();
  });
});
