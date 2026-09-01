// @vitest-environment jsdom

/**
 * The route-choice screen. Presentational only — it holds no figures and makes no
 * request — so these tests are about the choice contract itself: both deadlines present
 * and attached to the right card, the non-agent line stated plainly, and a PDF failure
 * surfaced without disabling the online route (the two routes fail independently).
 *
 * NB: this repo has no `@testing-library/jest-dom` or `@testing-library/user-event` — see
 * HmrcBoxGuide.test.tsx / OnlineHandover.test.tsx for the same convention. Assertions use
 * plain `.textContent`/`.getAttribute()`/`toBeTruthy()`, and clicks use the synchronous
 * `fireEvent` rather than `userEvent`.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { FilingRouteChoice } from "@/components/file-help/FilingRouteChoice";
import {
  SA_ONLINE_FILING_DEADLINE,
  SA_PAPER_FILING_DEADLINE,
} from "@/config/hmrc-boxes";

function setup(
  overrides: Partial<Parameters<typeof FilingRouteChoice>[0]> = {},
) {
  const props = {
    taxYear: "2025/26",
    onFileOnline: vi.fn(),
    onDownloadPdf: vi.fn(),
    downloading: false,
    error: null,
    ...overrides,
  };
  render(<FilingRouteChoice {...props} />);
  return props;
}

afterEach(cleanup);

/**
 * The card carrying a given title, as a scoped query root.
 *
 * Scoping matters here more than it usually does: an unscoped `getByText(/31 October/)`
 * matches anywhere in the document, so the two deadlines could be SWAPPED between the cards
 * and every assertion would still pass — a screen telling a subbie the paper route runs to
 * January. Each `li` is one route, so `within` a card is the only query that can see the
 * difference.
 */
function card(title: RegExp) {
  const li = screen.getByText(title).closest("li");
  if (!li) throw new Error(`No card found for ${title}`);
  return within(li as HTMLElement);
}

describe("FilingRouteChoice", () => {
  it("puts each deadline, with its year, on its own card", () => {
    setup();
    // The YEAR is the point, not just the day: from 1 November the unyeared "31 October" this
    // replaced advertised a deadline that had already passed, next to a live Download button.
    // Read from config so a year bump moves the screen and this assertion together.
    expect(
      card(/file it online yourself/i).getByText(
        new RegExp(SA_ONLINE_FILING_DEADLINE),
      ),
    ).toBeTruthy();
    expect(
      card(/print it and post it/i).getByText(
        new RegExp(SA_PAPER_FILING_DEADLINE),
      ),
    ).toBeTruthy();
    expect(SA_PAPER_FILING_DEADLINE).toMatch(/\d{4}$/);
    expect(SA_ONLINE_FILING_DEADLINE).toMatch(/\d{4}$/);
  });

  it("tells the subbie the paper route closes and online is what's left", () => {
    setup();
    // The paper deadline is the earlier of the two, so this clause is what stops someone
    // downloading the pack in December and posting it.
    expect(
      card(/print it and post it/i).getByText(/file online/i),
    ).toBeTruthy();
  });

  it("describes the online route as the self-employment section, not the whole return", () => {
    setup();
    // "every figure" over-promised: the handover covers the SA103S pages, and the repayment
    // bank details (SA100 boxes 4–7) are never in it.
    const online = card(/file it online yourself/i);
    expect(online.getByText(/self-employment pages/i)).toBeTruthy();
    expect(online.queryByText(/every figure and which box/i)).toBeNull();
  });

  it("keeps a visible label on the download button while it works", () => {
    setup({ downloading: true });
    // A bare <Spinner /> collapses the button's accessible name to "Loading" and leaves
    // sighted users with no label either — and this state lasts seconds while the Worker
    // fills an 11-page PDF.
    const button = screen.getByRole("button", { name: /preparing your pdf/i });
    expect((button.textContent ?? "").trim()).toBeTruthy();
    expect(button.textContent).toMatch(/preparing your pdf/i);
  });

  it("calls onFileOnline when the online route is chosen", () => {
    const props = setup();
    fireEvent.click(
      screen.getByRole("button", { name: /show me my figures/i }),
    );
    expect(props.onFileOnline).toHaveBeenCalledTimes(1);
  });

  it("calls onDownloadPdf when the paper route is chosen", () => {
    const props = setup();
    fireEvent.click(screen.getByRole("button", { name: /download/i }));
    expect(props.onDownloadPdf).toHaveBeenCalledTimes(1);
  });

  it("says plainly that Quibo does not file", () => {
    setup();
    expect(screen.getByText(/we don't file/i)).toBeTruthy();
  });

  /**
   * Both route buttons PAINT — one filled, one outlined — so they must carry the `cta`
   * size, not `block`. `block` is the padding-less size for the dotted subtle-link
   * ("Back"), and on a painted variant its `p-0` drew the fill/border around zero
   * padding: the control's height collapsed to its own text's line box (~20px), under
   * half a 44px touch target, on the screen that decides how a subbie files.
   *
   * Asserts the class rather than a measured height because jsdom computes no layout —
   * `offsetHeight` is 0 for everything, so a height assertion would pass on the bug.
   */
  it.each([
    ["online", /show me my figures/i],
    ["paper", /download/i],
  ])("gives the %s route button real height, not p-0", (_route, name) => {
    setup();
    const cls = screen.getByRole("button", { name }).className;
    // h-8, the stock default. This asserted `py-3.5` (from the bespoke `cta` size)
    // and then `h-9`; both are gone. The POINT is unchanged throughout: these two
    // buttons PAINT, so they must not be link-shaped — `p-0` on a filled or outlined
    // variant collapses the control to its text's line box, about 20px.
    expect(cls).toContain("h-8");
    expect(cls).not.toContain("p-0");
  });

  it("surfaces a PDF failure without hiding either route", () => {
    setup({ error: "We couldn't prepare your PDF. Please try again." });
    expect(screen.getByText(/couldn't prepare your pdf/i)).toBeTruthy();
    const onlineButton = screen.getByRole("button", {
      name: /show me my figures/i,
    }) as HTMLButtonElement;
    expect(onlineButton.disabled).toBe(false);
  });
});
