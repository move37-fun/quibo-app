/**
 * The journey header's branching, which is the whole of its behaviour.
 *
 * Each case below is a state a real lead reaches: every lead captured before the form
 * asked for pay has no figure, every imported cohort row has no WhatsApp message, and
 * the VAT and region gates deliberately produce no range at all.
 */

// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { JourneyHeader } from "@/components/journey/JourneyHeader";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup never
// registers: without this the previous render leaks into `screen`.
afterEach(cleanup);

describe("JourneyHeader", () => {
  it("greets by first name and states the range", () => {
    render(
      <JourneyHeader
        firstName="Dave"
        refundRange="£1,200 to £1,800"
        whatsappSent={false}
      />,
    );

    expect(screen.getByText("Hey Dave, keep going.")).toBeTruthy();
    expect(screen.getByText("£1,200 to £1,800")).toBeTruthy();
  });

  it("carries the hedge wherever it carries a figure", () => {
    // ⛔ THE ASSERTION THAT MATTERS MOST HERE. This band renders on five steps, so a
    // figure without "Estimate, confirm before you file" would be the most-repeated
    // unqualified refund claim in the product.
    render(
      <JourneyHeader
        firstName="Dave"
        refundRange="£1,200 to £1,800"
        whatsappSent={false}
      />,
    );

    expect(
      screen.getByText("Estimate only. Confirm before you file."),
    ).toBeTruthy();
  });

  it("drops the figure and its hedge together when there is no range", () => {
    // A lead with no declared pay, or one the VAT/region gate refused. Showing the
    // hedge alone would hint at a figure we are withholding.
    render(
      <JourneyHeader
        firstName="Dave"
        refundRange={null}
        whatsappSent={false}
      />,
    );

    expect(screen.getByText("Hey Dave, keep going.")).toBeTruthy();
    expect(
      screen.queryByText("Estimate only. Confirm before you file."),
    ).toBeNull();
  });

  it("greets nobody rather than greeting an empty name", () => {
    render(
      <JourneyHeader
        firstName={null}
        refundRange="£1,200 to £1,800"
        whatsappSent={false}
      />,
    );

    expect(screen.queryByText(/^Hey/)).toBeNull();
    expect(screen.getByText("£1,200 to £1,800")).toBeTruthy();
  });

  it("only promises a WhatsApp message when one actually went", () => {
    // ⛔ The failure this guards is telling a subbie to check WhatsApp when the send
    // was declined, unconfigured or dropped by Twilio, sending them hunting for a
    // message that does not exist.
    const { rerender } = render(
      <JourneyHeader
        firstName="Dave"
        refundRange={null}
        whatsappSent={false}
      />,
    );
    expect(screen.queryByText(/sent this link to your WhatsApp/i)).toBeNull();

    rerender(
      <JourneyHeader firstName="Dave" refundRange={null} whatsappSent={true} />,
    );
    expect(screen.getByText(/sent this link to your WhatsApp/i)).toBeTruthy();
  });

  it("renders nothing at all when it has nothing to say", () => {
    // An empty bordered band above the rail is worse than no band. The component owns
    // this so no caller needs a conditional of its own.
    const { container } = render(
      <JourneyHeader
        firstName={null}
        refundRange={null}
        whatsappSent={false}
      />,
    );

    expect(container.querySelector("[data-slot='journey-header']")).toBeNull();
  });
});
