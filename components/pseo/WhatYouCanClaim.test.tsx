// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TradeExpense } from "@/lib/content/types";
import { WhatYouCanClaim } from "./WhatYouCanClaim";

function expenses(): TradeExpense[] {
  return [{ label: "Van, fuel & mileage", description: "Between jobs." }];
}

/**
 * Asserted on the RENDERED heading, not on the prop.
 *
 * The landing-page test could only check that `heading` was passed — it walks the
 * element tree structurally, so a child component's internals are opaque to it.
 * That let the prop ship inert (added to the signature, never used in the h2) with
 * a green suite; Biome's unused-parameter warning is what caught it. These two
 * cases are the guard that the override actually reaches the DOM, and that trade
 * pages still get the trade-named default.
 */
describe("WhatYouCanClaim — heading", () => {
  it("defaults to the trade-named heading", () => {
    render(<WhatYouCanClaim tradeName="plumber" expenses={expenses()} />);

    expect(
      screen.getByRole("heading", { name: "What plumbers can claim" }),
    ).toBeTruthy();
  });

  it("uses the override when one is given, naming no trade", () => {
    render(
      <WhatYouCanClaim
        heading="What you can claim"
        tradeName="subcontractor"
        expenses={expenses()}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "What you can claim" }),
    ).toBeTruthy();
    expect(screen.queryByText(/subcontractors can claim/)).toBeNull();
  });
});
