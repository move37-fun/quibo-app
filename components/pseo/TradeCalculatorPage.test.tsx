import type { ReactElement, ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { PageView } from "@/components/analytics/PageView";
import { getTradeById, type Trade } from "@/config/trades";
import type { TownContent, TownLink, TradeContent } from "@/lib/content/types";
import { AreasWeCover } from "./AreasWeCover";
import { TradeCalculatorPage } from "./TradeCalculatorPage";

// Declared type is Trade (not Trade | undefined) so the narrowing survives
// capture by the fixture builders below — TS reverts to a const's DECLARED type
// across a function boundary, not the flow-narrowed type at this check.
const maybeTrade = getTradeById("plumber");
if (!maybeTrade) throw new Error("fixture trade missing from config/trades.ts");
const trade: Trade = maybeTrade;

function content(): TradeContent {
  return {
    trade,
    heroHeadline: "Plumbers in {town}, check your CIS refund",
    heroSubhead: "One figure in, an estimate out.",
    expenses: [],
    faqs: [],
    isPublished: true,
  };
}

function town(): TownContent {
  // `id` is the town SLUG — it is what reaches analytics, not displayName.
  return {
    id: "newcastle",
    displayName: "Newcastle",
    isPublished: true,
    region: { displayName: "the North East" },
  };
}

/** Two published towns across two regions, standing in for the real 55 —
 *  enough to prove wiring without asserting on the actual seed data. */
function areas(): TownLink[] {
  return [
    {
      id: "newcastle",
      displayName: "Newcastle",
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
}

/**
 * Walk a rendered element tree for the first element of a given component type.
 *
 * Structural rather than a DOM render on purpose: this page composes Navbar,
 * Footer and eight content sections, and the only thing under test here is the
 * WIRING — that a `PageView` is present and carries the trade/town actually
 * served. A full render would drag the auth-aware navbar in to prove one line.
 */
function findElement(node: ReactNode, type: unknown): ReactElement | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, type);
      if (hit) return hit;
    }
    return null;
  }
  if (!node || typeof node !== "object" || !("type" in node)) return null;
  const element = node as ReactElement<{ children?: ReactNode }>;
  if (element.type === type) return element;
  return findElement(element.props?.children, type);
}

/**
 * `page_view` had no call site anywhere, so we held no first-party count of
 * arrivals. These two cases exist because "declared but never called" is exactly
 * the failure being fixed — an untested wiring line is how it happened.
 */
describe("TradeCalculatorPage — landing-page visit counting", () => {
  it("counts a visit to the canonical trade page, with no town", () => {
    const tree = TradeCalculatorPage({ content: content() });

    const pageView = findElement(tree, PageView);
    expect(pageView).not.toBeNull();
    expect(pageView?.props).toMatchObject({
      product: "plumber",
      source: "plumber-tax-calculator",
      town: undefined,
    });
  });

  it("counts a town variant as its own landing page", () => {
    // The ads point at both, and they are different pages with different costs —
    // folding the town into the canonical count would make per-town spend unreadable.
    const tree = TradeCalculatorPage({ content: content(), town: town() });

    expect(findElement(tree, PageView)?.props).toMatchObject({
      product: "plumber",
      source: "plumber-tax-calculator",
      town: "newcastle",
    });
  });
});

/**
 * `AreasWeCover` is the sole crawl path to every town page (see its own file
 * comment). This is a wiring test, not a re-test of AreasWeCover's own
 * rendering (covered in AreasWeCover.test.tsx) — same "declared but never
 * called" rationale as the PageView tests above: an untested wiring line is
 * how a mount goes unnoticed.
 */
describe("TradeCalculatorPage — areas we cover wiring", () => {
  it("mounts AreasWeCover on the canonical page with every supplied town and no current-town filter", () => {
    const tree = TradeCalculatorPage({ content: content(), areas: areas() });

    const areasWeCover = findElement(tree, AreasWeCover);
    expect(areasWeCover).not.toBeNull();
    expect(areasWeCover?.props).toMatchObject({
      towns: areas(),
      currentTownId: undefined,
    });
  });

  it("mounts AreasWeCover on a town page scoped to the current town — the regional-siblings shape, not the all-towns one", () => {
    const tree = TradeCalculatorPage({
      content: content(),
      town: town(),
      areas: areas(),
    });

    expect(findElement(tree, AreasWeCover)?.props).toMatchObject({
      towns: areas(),
      currentTownId: "newcastle",
    });
  });

  it("passes an empty town list when areas is omitted, so AreasWeCover renders nothing", () => {
    // AreasWeCover itself early-returns null on an empty `towns` array (see
    // AreasWeCover.test.tsx, "renders nothing when no town is published") —
    // what matters HERE is that the template's `areas ?? []` fallback feeds
    // it that empty array rather than leaving the prop undefined.
    const tree = TradeCalculatorPage({ content: content() });

    expect(findElement(tree, AreasWeCover)?.props).toMatchObject({
      towns: [],
    });
  });
});
