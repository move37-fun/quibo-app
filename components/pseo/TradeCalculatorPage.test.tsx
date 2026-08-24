import type { ReactElement, ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { PageView } from "@/components/analytics/PageView";
import { getTradeById, type Trade } from "@/config/trades";
import type { TownContent, TradeContent } from "@/lib/content/types";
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
