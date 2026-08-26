// @vitest-environment jsdom

/**
 * The cross-trade link section. Two things matter here and neither is markup.
 *
 * THE LINK SET: a town page must reach the SAME town on every other published
 * trade, and must never link back to itself — a self-link is the one link in the
 * set that carries no information and, repeated over 330 pages, is exactly the
 * boilerplate signal this section is supposed to avoid contributing to.
 *
 * THE HEADING: "Not a {trade}?" reads correctly for the five named trades but
 * NOT for the catch-all, whose name is "subcontractor" — everyone on that page
 * is a subcontractor, they just aren't one of the named trades. That case gets
 * its own heading, and it is asserted here because it is invisible until someone
 * loads /other-tax-calculator/{town} and reads it.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import type { TradeLink } from "@/lib/content/types";
import { OtherTrades } from "./OtherTrades";

const TRADES: TradeLink[] = [
  { id: "plumber", slug: "plumber-tax-calculator", plural: "plumbers" },
  {
    id: "electrician",
    slug: "electrician-tax-calculator",
    plural: "electricians",
  },
  { id: "other", slug: "other-tax-calculator", plural: "any other trade" },
];

afterEach(cleanup);

describe("OtherTrades — the link set", () => {
  it("links the same town on every OTHER published trade, never itself", () => {
    render(
      <OtherTrades
        currentTradeId="plumber"
        currentTradeName="plumber"
        townId="bolton"
        townDisplayName="Bolton"
        trades={TRADES}
      />,
    );

    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/electrician-tax-calculator/bolton",
      "/other-tax-calculator/bolton",
    ]);
  });

  it("names both the trade and the town in the anchor text", () => {
    render(
      <OtherTrades
        currentTradeId="plumber"
        currentTradeName="plumber"
        townId="bolton"
        townDisplayName="Bolton"
        trades={TRADES}
      />,
    );

    expect(
      screen.getByRole("link", { name: "electricians in Bolton" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "any other trade in Bolton" }),
    ).toBeTruthy();
  });

  it("renders nothing when the current trade is the only published one", () => {
    const { container } = render(
      <OtherTrades
        currentTradeId="plumber"
        currentTradeName="plumber"
        townId="bolton"
        townDisplayName="Bolton"
        trades={[TRADES[0]]}
      />,
    );

    expect(container.innerHTML).toBe("");
  });

  it("renders nothing when the trade list is empty — the unconfigured-Supabase path", () => {
    const { container } = render(
      <OtherTrades
        currentTradeId="plumber"
        currentTradeName="plumber"
        townId="bolton"
        townDisplayName="Bolton"
        trades={[]}
      />,
    );

    expect(container.innerHTML).toBe("");
  });
});

describe("OtherTrades — heading", () => {
  it("asks 'Not a {trade}?' for a named trade", () => {
    render(
      <OtherTrades
        currentTradeId="plumber"
        currentTradeName="plumber"
        townId="bolton"
        townDisplayName="Bolton"
        trades={TRADES}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Not a plumber?" }),
    ).toBeTruthy();
  });

  it("does NOT ask 'Not a subcontractor?' on the catch-all trade page", () => {
    render(
      <OtherTrades
        currentTradeId="other"
        currentTradeName="subcontractor"
        townId="bolton"
        townDisplayName="Bolton"
        trades={TRADES}
      />,
    );

    expect(screen.queryByText(/Not a subcontractor/)).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Find your trade in Bolton" }),
    ).toBeTruthy();
  });

  it("links INTO the named trades from the catch-all page", () => {
    render(
      <OtherTrades
        currentTradeId="other"
        currentTradeName="subcontractor"
        townId="bolton"
        townDisplayName="Bolton"
        trades={TRADES}
      />,
    );

    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/plumber-tax-calculator/bolton",
      "/electrician-tax-calculator/bolton",
    ]);
  });
});
