import type { ReactElement, ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { CalculatorSection } from "@/components/pseo/CalculatorSection";
import { FaqSection } from "@/components/pseo/FaqSection";
import { TrustStripFixed } from "@/components/pseo/TrustStripFixed";
import { WhatYouCanClaim } from "@/components/pseo/WhatYouCanClaim";
import { WorkedExample } from "@/components/pseo/WorkedExample";
import { HomeOfferVideo } from "@/components/site/HomeOfferVideo";
import { TYPICAL_REFUND_RANGE } from "@/components/site/TypicalRefundPill";
import Home from "./page";

/**
 * Walk a rendered element tree collecting its literal text.
 *
 * Structural rather than a DOM render, for the reason given at length in
 * components/pseo/TradeCalculatorPage.test.tsx: this page composes the
 * auth-aware Navbar, the Footer and eight content sections, and a full render
 * would drag all of that in to assert on one paragraph. Child COMPONENTS are
 * opaque here — their own props are inspected directly instead — so text found
 * by this walk belongs to the page itself.
 */
function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") {
    return "";
  }
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (typeof node !== "object" || !("props" in node)) return "";
  const element = node as ReactElement<{ children?: ReactNode }>;
  return textOf(element.props?.children);
}

/**
 * The page's text with whitespace collapsed.
 *
 * The walk above joins sibling nodes with a space, so an interpolation like
 * `Typical CIS Refund {TYPICAL_REFUND_RANGE}` arrives double-spaced even though
 * React renders it with one. Normalising here keeps the assertions about copy
 * rather than about how JSX splits text nodes.
 */
function pageText(node: ReactNode): string {
  return textOf(node).replace(/\s+/g, " ").trim();
}

/** Every element in the tree whose type matches, in document order. */
function findAll(node: ReactNode, type: unknown): ReactElement[] {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((child) => findAll(child, type));
  if (!("type" in node)) return [];
  const element = node as ReactElement<{ children?: ReactNode }>;
  const here = element.type === type ? [element] : [];
  return [...here, ...findAll(element.props?.children, type)];
}

/** The first element of a given type, or a thrown error naming what is missing. */
function findOne(node: ReactNode, type: unknown, what: string): ReactElement {
  const [first] = findAll(node, type);
  if (!first) throw new Error(`${what} is not mounted on the landing page`);
  return first;
}

/** Every `href` reachable in the page's own markup (not inside child components). */
function hrefs(node: ReactNode): string[] {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(hrefs);
  if (!("props" in node)) return [];
  const element = node as ReactElement<{
    children?: ReactNode;
    href?: unknown;
    render?: ReactNode;
  }>;
  const own =
    typeof element.props?.href === "string" ? [element.props.href] : [];
  // Base UI polymorphism passes the real anchor through `render`, so a
  // `<Button render={<a href="…" />}>` hides its href one level down.
  return [
    ...own,
    ...hrefs(element.props?.render),
    ...hrefs(element.props?.children),
  ];
}

/**
 * Where a section sits in the page tree, including the client focus wrappers.
 * Throws on a miss so that "comes before" can
 * never be satisfied by two sections that are both absent.
 */
function indexOfSection(tree: ReactElement, type: unknown): number {
  const sections: unknown[] = [];
  function visit(node: ReactNode) {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!node || typeof node !== "object" || !("type" in node)) return;
    const element = node as ReactElement<{ children?: ReactNode }>;
    sections.push(element.type);
    visit(element.props?.children);
  }
  visit(tree);
  const index = sections.indexOf(type);
  if (index === -1)
    throw new Error("section is not mounted on the landing page at all");
  return index;
}

describe("landing page — Rich's 4 Sep 2026 layout", () => {
  it("leads with the typical-refund claim, read from its single source", () => {
    // Rich's mockup headline is "Typical CIS Refund £2000-£3000". The figure must
    // come from TYPICAL_REFUND_RANGE rather than a literal: that component exists
    // precisely so this published money claim cannot drift between the homepage
    // and the pSEO pages the ads point at.
    const text = pageText(Home());

    expect(text).toContain(`Typical CIS Refund ${TYPICAL_REFUND_RANGE}`);
  });

  it("keeps the hero to Rich's two lines — the claim, then how long it takes", () => {
    // Rich's mockup goes straight from the headline to "takes under 10 seconds".
    // The advance-not-a-bill paragraph that sat between them was cut on
    // 2026-09-07, checking the live page against that mockup. The absence half of
    // this assertion is the point: that sentence reads as an accuracy fix, so the
    // pull to reinstate it is real, and `metadata.description` still carries the
    // wording to reinstate. It is a deliberate omission, not an oversight.
    const text = pageText(Home());

    expect(text).toContain("Find out how much you can reclaim below");
    expect(text).not.toMatch(/off your invoices is an advance/i);
  });

  it("mounts the estimate widget above the trust strip", () => {
    // Same measured ordering as the pSEO pages: campaign 2 put a trust card
    // between the headline and the calculator and got almost no completions.
    const tree = Home();

    expect(indexOfSection(tree, CalculatorSection)).toBeLessThan(
      indexOfSection(tree, TrustStripFixed),
    );
  });

  it("keeps the £99 explainer below the calculator and above the supporting sections", () => {
    const tree = Home();
    expect(indexOfSection(tree, CalculatorSection)).toBeLessThan(
      indexOfSection(tree, HomeOfferVideo),
    );
    expect(indexOfSection(tree, HomeOfferVideo)).toBeLessThan(
      indexOfSection(tree, WhatYouCanClaim),
    );
  });

  it("runs the estimate on the catch-all trade, since no trade is asked", () => {
    const calculator = findOne(Home(), CalculatorSection, "the calculator");

    expect((calculator.props as { trade: { id: string } }).trade.id).toBe(
      "other",
    );
  });

  it("has no trade picker or trade links left in the page body", () => {
    // "There is no need for trade selection or location, that was ai seo … we can
    // have them on other pages" — Rich, 4 Sep 2026. The footer still lists every
    // trade; it is a child component, so its links are out of this walk's reach.
    const links = hrefs(Home());

    expect(links).not.toContain("#trades");
    expect(links.filter((h) => h.includes("-tax-calculator"))).toEqual([]);
  });

  it("shows the worked example on the plumber profile", () => {
    // Deliberately plumber while the calculator above runs on "other": the
    // example is an illustration rather than anyone's estimate, and both trades
    // carry the same 0.25 average, so no figure changes either way.
    const example = findOne(Home(), WorkedExample, "the worked example");

    expect((example.props as { trade: { id: string } }).trade.id).toBe(
      "plumber",
    );
  });

  it("lists the seven claimable-cost cards under a trade-less heading", () => {
    const claims = findOne(Home(), WhatYouCanClaim, "the claimable-costs grid");
    const props = claims.props as {
      heading?: string;
      expenses: { label: string }[];
    };

    expect(props.heading).toBe("What you can claim");
    expect(props.expenses.map((e) => e.label)).toEqual([
      "Van, fuel & mileage",
      "Tools & equipment",
      "Materials you fronted",
      "Workwear & PPE",
      "Certification & training",
      "Phone, internet & admin",
    ]);
  });

  it("asks Rich's five FAQs, in his order", () => {
    // Five, not six: the mockup's blank sixth accordion row is an artefact of the
    // editor it was drawn in, confirmed as an oversight rather than a question.
    const faq = findOne(Home(), FaqSection, "the FAQ");
    const { faqs } = faq.props as { faqs: { question: string }[] };

    expect(faqs.map((f) => f.question)).toEqual([
      "Am I actually owed anything?",
      "Do I usually get a refund?",
      "What does it cost?",
      "Does the money come to me?",
      "Could I just do this myself?",
    ]);
  });
});
