import type { ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CalculatorSection } from "@/components/pseo/CalculatorSection";
import { FaqSection } from "@/components/pseo/FaqSection";
import { TrustStripFixed } from "@/components/pseo/TrustStripFixed";
import { WhatYouCanClaim } from "@/components/pseo/WhatYouCanClaim";
import { WorkedExample } from "@/components/pseo/WorkedExample";
import { CalculatorHome } from "@/components/site/CalculatorHome";
import { TYPICAL_REFUND_RANGE } from "@/components/site/TypicalRefundPill";
import { WaitlistLanding } from "@/components/waitlist/WaitlistLanding";
import Home, { generateMetadata } from "./page";

afterEach(() => vi.unstubAllEnvs());

describe("waitlist homepage", () => {
  it("selects the waitlist with a canonical, price-free social description", () => {
    vi.stubEnv("WAITLIST_HOME_ENABLED", "true");
    expect(Home().type).toBe(WaitlistLanding);
    const metadata = generateMetadata();
    expect(metadata.title).toMatch(/waitlist/i);
    expect(metadata.description).toContain(
      "50% off the launch price once pricing is announced",
    );
    expect(metadata.description).not.toMatch(/£49|£99/);
    expect(metadata.alternates).toEqual({ canonical: "/" });
    expect(metadata.openGraph).toMatchObject({ url: "https://quibo.co.uk/" });
  });

  it("keeps the original home when the waitlist switches are off", () => {
    vi.stubEnv("WAITLIST_HOME_ENABLED", "false");
    vi.stubEnv("WAITLIST_ONLY_MODE", "false");
    expect(Home().type).toBe(CalculatorHome);
  });
});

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
 * Where a section sits among the page's top-level children — see the same helper
 * in TradeCalculatorPage.test.tsx. Throws on a miss so that "comes before" can
 * never be satisfied by two sections that are both absent.
 */
function indexOfSection(tree: ReactElement, type: unknown): number {
  const children = (tree.props as { children?: ReactNode }).children;
  const list = Array.isArray(children) ? children : [children];
  const index = list.findIndex(
    (child) =>
      !!child &&
      typeof child === "object" &&
      "type" in child &&
      (child as ReactElement).type === type,
  );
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
    const text = pageText(CalculatorHome());

    expect(text).toContain(`Typical CIS Refund ${TYPICAL_REFUND_RANGE}`);
  });

  it("keeps the hero to Rich's two lines — the claim, then how long it takes", () => {
    // Rich's mockup goes straight from the headline to "takes under 10 seconds".
    // The advance-not-a-bill paragraph that sat between them was cut on
    // 2026-09-07, checking the live page against that mockup. The absence half of
    // this assertion is the point: that sentence reads as an accuracy fix, so the
    // pull to reinstate it is real, and `metadata.description` still carries the
    // wording to reinstate. It is a deliberate omission, not an oversight.
    const text = pageText(CalculatorHome());

    expect(text).toContain("Find out how much you can reclaim below");
    expect(text).not.toMatch(/off your invoices is an advance/i);
  });

  it("mounts the estimate widget above the trust strip", () => {
    // Same measured ordering as the pSEO pages: campaign 2 put a trust card
    // between the headline and the calculator and got almost no completions.
    const tree = CalculatorHome();

    expect(indexOfSection(tree, CalculatorSection)).toBeLessThan(
      indexOfSection(tree, TrustStripFixed),
    );
  });

  it("runs the estimate on the catch-all trade, since no trade is asked", () => {
    const calculator = findOne(
      CalculatorHome(),
      CalculatorSection,
      "the calculator",
    );

    expect((calculator.props as { trade: { id: string } }).trade.id).toBe(
      "other",
    );
  });

  it("has no trade picker or trade links left in the page body", () => {
    // "There is no need for trade selection or location, that was ai seo … we can
    // have them on other pages" — Rich, 4 Sep 2026. The footer still lists every
    // trade; it is a child component, so its links are out of this walk's reach.
    const links = hrefs(CalculatorHome());

    expect(links).not.toContain("#trades");
    expect(links.filter((h) => h.includes("-tax-calculator"))).toEqual([]);
  });

  it("shows the worked example on the plumber profile", () => {
    // Deliberately plumber while the calculator above runs on "other": the
    // example is an illustration rather than anyone's estimate, and both trades
    // carry the same 0.25 average, so no figure changes either way.
    const example = findOne(
      CalculatorHome(),
      WorkedExample,
      "the worked example",
    );

    expect((example.props as { trade: { id: string } }).trade.id).toBe(
      "plumber",
    );
  });

  it("lists the seven claimable-cost cards under a trade-less heading", () => {
    const claims = findOne(
      CalculatorHome(),
      WhatYouCanClaim,
      "the claimable-costs grid",
    );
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
      "Use of home as office",
    ]);
  });

  it("asks Rich's five FAQs, in his order", () => {
    // Five, not six: the mockup's blank sixth accordion row is an artefact of the
    // editor it was drawn in, confirmed as an oversight rather than a question.
    const faq = findOne(CalculatorHome(), FaqSection, "the FAQ");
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
