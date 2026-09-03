// @vitest-environment jsdom

/**
 * The pSEO hero — the first thing paid traffic sees.
 *
 * These exist because of a measured failure, not a hypothetical one. Campaign 2
 * sent roughly 1,000 views to these pages and produced almost no calculator
 * completions, and Rich's diagnosis on being shown the page (2026-09-02,
 * 00:21:06) was that it never mentioned money: "It's got nothing about money,
 * money saving, two to three grand, average save, average money back or anything
 * else, has it?"
 *
 * He was right, and it was true of all six published trades — every
 * `hero_headline` reads "[Trade] in {town}: that 20% isn't your tax bill" and
 * every `hero_subhead` ends "Check what you're owed in 60 seconds — free". So the
 * figure is asserted here, in the component, rather than left to content: the
 * headline and subhead are Supabase rows that can be reworded at any time, and
 * the page must not be able to go back to naming no figure at all.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TYPICAL_REFUND_RANGE } from "@/components/site/TypicalRefundPill";
import { Hero } from "./Hero";

afterEach(cleanup);

/** The real shape of a published row, `{town}` token and all. */
const HEADLINE = "Plumbers in {town}: that 20% isn't your tax bill";
const SUBHEAD = "Check what you're owed in 60 seconds — free.";

describe("pSEO Hero", () => {
  it("names the typical refund on the canonical trade page", () => {
    render(
      <Hero headline={HEADLINE} subhead={SUBHEAD} tradePlural="plumbers" />,
    );

    expect(screen.getByText(TYPICAL_REFUND_RANGE)).toBeTruthy();
    expect(screen.getByText(/typical refund/i)).toBeTruthy();
  });

  it("names it on a town page too", () => {
    // The ads point at both routes, so a figure on only one of them would leave
    // half the paid traffic on a page that mentions no money.
    render(
      <Hero
        headline={HEADLINE}
        subhead={SUBHEAD}
        tradePlural="plumbers"
        town="Newcastle"
      />,
    );

    expect(screen.getByText(TYPICAL_REFUND_RANGE)).toBeTruthy();
  });

  it("puts the figure between the headline and the subhead", () => {
    // Order matters and is cheap to regress by moving one line: the money has to
    // read immediately after the headline, not below a paragraph of prose.
    render(
      <Hero headline={HEADLINE} subhead={SUBHEAD} tradePlural="plumbers" />,
    );

    const h1 = screen.getByRole("heading", { level: 1 });
    const figure = screen.getByText(TYPICAL_REFUND_RANGE);
    const subhead = screen.getByText(SUBHEAD);

    // DOCUMENT_POSITION_FOLLOWING === 4: the compared node comes after.
    expect(h1.compareDocumentPosition(figure) & 4).toBeTruthy();
    expect(figure.compareDocumentPosition(subhead) & 4).toBeTruthy();
  });

  it("drops the ' in {town}' clause on the canonical page", () => {
    // Pre-existing behaviour, pinned here because the hero now has more moving
    // parts: a leaked "{town}" token in an h1 is visible to every visitor.
    render(
      <Hero headline={HEADLINE} subhead={SUBHEAD} tradePlural="plumbers" />,
    );

    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Plumbers: that 20% isn't your tax bill");
    expect(h1.textContent).not.toContain("{town}");
  });

  it("interpolates the town on a town page", () => {
    render(
      <Hero
        headline={HEADLINE}
        subhead={SUBHEAD}
        tradePlural="plumbers"
        town="Newcastle"
      />,
    );

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Plumbers in Newcastle: that 20% isn't your tax bill",
    );
  });
});
