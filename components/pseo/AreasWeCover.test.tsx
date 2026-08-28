// @vitest-environment jsdom

/**
 * The internal-link section. What matters here is the LINK SET, because these
 * links are the only crawl path to a town page: the canonical page must reach
 * every town, and a town page must not repeat all of them as boilerplate.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import type { TownLink } from "@/lib/content/types";
import { AreasWeCover } from "./AreasWeCover";

const TOWNS: TownLink[] = [
  {
    id: "newcastle",
    displayName: "Newcastle",
    regionId: "north-east",
    regionDisplayName: "the North East",
  },
  {
    id: "sunderland",
    displayName: "Sunderland",
    regionId: "north-east",
    regionDisplayName: "the North East",
  },
  {
    id: "leeds",
    displayName: "Leeds",
    regionId: "yorkshire-humber",
    regionDisplayName: "Yorkshire and the Humber",
  },
];

afterEach(cleanup);

describe("AreasWeCover — canonical trade page", () => {
  it("links every published town, grouped under its region", () => {
    render(
      <AreasWeCover tradeSlug="electrician-tax-calculator" towns={TOWNS} />,
    );

    expect(
      screen.getByRole("link", { name: "Newcastle" }).getAttribute("href"),
    ).toBe("/electrician-tax-calculator/newcastle");
    expect(
      screen.getByRole("link", { name: "Leeds" }).getAttribute("href"),
    ).toBe("/electrician-tax-calculator/leeds");
    expect(screen.getByText("In the North East")).toBeTruthy();
    expect(screen.getByText("In Yorkshire and the Humber")).toBeTruthy();
  });
});

describe("AreasWeCover — town page", () => {
  it("links only the siblings in the same region, never itself", () => {
    render(
      <AreasWeCover
        tradeSlug="electrician-tax-calculator"
        towns={TOWNS}
        currentTownId="newcastle"
      />,
    );

    expect(
      screen.getByRole("link", { name: "Sunderland" }).getAttribute("href"),
    ).toBe("/electrician-tax-calculator/sunderland");
    expect(screen.queryByRole("link", { name: "Newcastle" })).toBeNull();
    // Leeds is in another region — 55 links on every town page reads as boilerplate.
    expect(screen.queryByRole("link", { name: "Leeds" })).toBeNull();
  });

  it("offers a route back to the trade canonical", () => {
    render(
      <AreasWeCover
        tradeSlug="electrician-tax-calculator"
        towns={TOWNS}
        currentTownId="newcastle"
      />,
    );
    expect(
      screen.getByRole("link", { name: "All areas" }).getAttribute("href"),
    ).toBe("/electrician-tax-calculator");
  });
});

describe("AreasWeCover — nothing to link", () => {
  it("renders nothing when no town is published", () => {
    const { container } = render(
      <AreasWeCover tradeSlug="electrician-tax-calculator" towns={[]} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the current town isn't in the list", () => {
    const { container } = render(
      <AreasWeCover
        tradeSlug="electrician-tax-calculator"
        towns={TOWNS}
        currentTownId="nowhere"
      />,
    );
    expect(container.firstChild).toBeNull();
  });
});
