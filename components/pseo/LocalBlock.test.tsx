// @vitest-environment jsdom

/**
 * The local block's early-return guard, asserted on rendered DOM.
 *
 * What matters here is the GUARD, not the markup: `localIntro` and
 * `region.localBlock` are now two independent reasons for the section to exist,
 * and a two-term guard (pre-dating `localIntro`) would have hidden a town's own
 * copy whenever its region carried none — invisible at 3 towns, the doorway-page
 * pattern at 55 towns × 6 trades. Each case below is one cell of that guard's
 * truth table, checked by what a browser would actually show rather than by
 * reading the boolean expression.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import type { TownContent } from "@/lib/content/types";
import { LocalBlock } from "./LocalBlock";

/** Base fixture: a town whose region has both prose and both stats. Individual
 *  tests override just the fields the guard cares about. */
const TOWN: TownContent = {
  id: "newcastle",
  displayName: "Newcastle",
  isPublished: true,
  localIntro: "Newcastle's build-out along the Quayside keeps subbies busy.",
  region: {
    displayName: "the North East",
    localBlock: "The North East has a long CIS construction history.",
    localStat1: "12,000+ subcontractors registered",
    localStat2: "Construction accounts for around 86,000 jobs in the region.",
  },
};

afterEach(cleanup);

describe("LocalBlock — guard truth table", () => {
  it("renders both paragraphs when the town has an intro and the region has content", () => {
    render(<LocalBlock town={TOWN} />);

    expect(
      screen.getByRole("heading", { name: "CIS refunds in Newcastle" }),
    ).toBeTruthy();
    expect(screen.getByText(TOWN.localIntro as string)).toBeTruthy();
    expect(
      screen.getByText("The North East has a long CIS construction history."),
    ).toBeTruthy();
  });

  it("renders the intro alone when the region is completely bare — the case the column exists for", () => {
    const town: TownContent = {
      ...TOWN,
      region: {
        displayName: "the North East",
        localBlock: null,
        localStat1: null,
        localStat2: null,
      },
    };
    render(<LocalBlock town={town} />);

    // The section still exists…
    expect(
      screen.getByRole("heading", { name: "CIS refunds in Newcastle" }),
    ).toBeTruthy();
    expect(screen.getByText(town.localIntro as string)).toBeTruthy();
    // …but carries nothing from the (empty) region.
    expect(
      screen.queryByText("The North East has a long CIS construction history."),
    ).toBeNull();
  });

  it("renders the region content alone when the town has no intro — pre-existing behaviour", () => {
    const town: TownContent = { ...TOWN, localIntro: null };
    render(<LocalBlock town={town} />);

    expect(
      screen.getByRole("heading", { name: "CIS refunds in Newcastle" }),
    ).toBeTruthy();
    expect(
      screen.getByText("The North East has a long CIS construction history."),
    ).toBeTruthy();
    expect(
      screen.queryByText(
        "Newcastle's build-out along the Quayside keeps subbies busy.",
      ),
    ).toBeNull();
  });

  it("renders nothing at all when neither the town nor the region has anything to show", () => {
    const town: TownContent = {
      ...TOWN,
      localIntro: null,
      region: {
        displayName: "the North East",
        localBlock: null,
        localStat1: null,
        localStat2: null,
      },
    };
    const { container } = render(<LocalBlock town={town} />);

    expect(container.firstChild).toBeNull();
  });
});

describe("LocalBlock — stats filter", () => {
  it("renders only the stat that is present, not an empty sibling for the missing one", () => {
    const town: TownContent = {
      ...TOWN,
      localIntro: null,
      region: { ...TOWN.region, localStat2: null },
    };
    const { container } = render(<LocalBlock town={town} />);

    expect(screen.getByText("12,000+ subcontractors registered")).toBeTruthy();
    expect(
      screen.queryByText(
        "Construction accounts for around 86,000 jobs in the region.",
      ),
    ).toBeNull();
    // One stat card in the grid, not two (the second would be an empty box).
    expect(container.querySelectorAll(".grid > div").length).toBe(1);
  });
});
