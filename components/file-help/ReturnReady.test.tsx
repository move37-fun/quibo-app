// @vitest-environment jsdom

/**
 * The finished-return screen — Rich's page 8, one page carrying BOTH ways to file.
 *
 * Presentational only: it renders the rows `onlineHandoverFrom` produced and computes
 * nothing. So these tests are about the things that are easy to get wrong without looking
 * wrong — a copy button on a row it has no business being on (a clipboard string fits a
 * money box; it fits neither a date, split across three separate HMRC inputs, nor a tick),
 * and, since 9 Sep 2026, the property that makes this ONE page rather than a fork: both
 * deadlines and both actions present together.
 *
 * NB: this repo has no `@testing-library/jest-dom`, so assertions use plain
 * `.textContent`/`.getAttribute()` and `toBeTruthy()` rather than `toBeInTheDocument()` /
 * `toHaveTextContent()` / `toHaveAttribute()` — see HmrcBoxGuide.test.tsx for the same
 * convention.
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
import { ReturnReadyView } from "@/components/file-help/ReturnReady";
import type { OnlineHandover } from "@/lib/filing/online-handover";

const HANDOVER: OnlineHandover = {
  taxYear: "2025/26",
  business: [
    {
      box: "5Q",
      label: "Did this business start after 5 April 2025?",
      hint: "You must answer this one.",
      action: { kind: "answer", display: "No" },
    },
    {
      box: "7",
      label: "Date your books or accounts are made up to",
      action: { kind: "type", display: "05 04 2026" },
    },
  ],
  figures: [
    {
      box: "9",
      label: "Your turnover",
      action: { kind: "copy", display: "£42,000", copyValue: "42000" },
    },
    {
      box: "28",
      label: "Net business profit for tax purposes",
      action: { kind: "blank" },
    },
  ],
};

/** Every required prop, so a test only names what it actually cares about. */
function renderView(
  overrides: Partial<Parameters<typeof ReturnReadyView>[0]> = {},
) {
  const props = {
    handover: HANDOVER,
    onDownloadPdf: vi.fn(),
    downloading: false,
    downloadError: null,
    onBack: vi.fn(),
    ...overrides,
  };
  render(<ReturnReadyView {...props} />);
  return props;
}

afterEach(() => {
  cleanup();
});

describe("ReturnReadyView", () => {
  it("shows every box number and its figure", () => {
    renderView();
    expect(screen.getByText("Box 9")).toBeTruthy();
    expect(screen.getByText("£42,000")).toBeTruthy();
    expect(screen.getByText("05 04 2026")).toBeTruthy();
  });

  it("offers a copy button on money rows only", () => {
    renderView();
    // One money row in the fixture ⇒ exactly one copy button. A date or a Yes/No has no
    // clipboard form: the online journey splits a date across three inputs.
    expect(
      screen.getAllByRole("button", { name: /copy figure/i }),
    ).toHaveLength(1);
    const dateRow = screen.getByText("05 04 2026").closest("li");
    expect(
      within(dateRow as HTMLElement).queryByRole("button", {
        name: /copy figure/i,
      }),
    ).toBeNull();
  });

  it("tells the subbie to leave an absent box blank rather than enter zero", () => {
    renderView();
    const box28 = screen.getByText("Box 28").closest("li");
    expect(box28?.textContent ?? "").toMatch(/leave this box empty/i);
    expect(box28?.textContent ?? "").not.toContain("£0");
  });

  it("says plainly that Quibo does not file", () => {
    renderView();
    // The product's legal posture (software, not an agent), not decoration.
    expect(screen.getByText(/we don't file on your behalf/i)).toBeTruthy();
  });

  // THE ONE-PAGE PROPERTY. Until 9 Sep 2026 a subbie had to pick print or online BEFORE
  // either deadline was on screen, and each route's screen named only its own. Both dates
  // being visible at once is the whole reason the fork was collapsed, so it is pinned here
  // rather than left to the eye.
  it("names BOTH deadlines, each with its year, on the one page", () => {
    renderView();
    expect(screen.getByText(/31 October 2026/)).toBeTruthy();
    expect(screen.getByText(/31 January 2027/)).toBeTruthy();
  });

  it("offers both the download and the HMRC link together", () => {
    renderView();
    expect(
      screen.getByRole("button", { name: /download my return/i }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: /sign in to hmrc/i })).toBeTruthy();
  });

  it("asks the parent for the PDF when the download is pressed", () => {
    const { onDownloadPdf } = renderView();
    fireEvent.click(
      screen.getByRole("button", { name: /download my return/i }),
    );
    expect(onDownloadPdf).toHaveBeenCalledTimes(1);
  });

  it("keeps the label beside the spinner while the PDF is being built", () => {
    renderView({ downloading: true });
    // Spinner PLUS text: a bare spinner collapses the accessible name to "Loading" and
    // drops the label for sighted users too, and the Worker fills 11 pages.
    const button = screen.getByRole("button", { name: /preparing your pdf/i });
    expect(button.hasAttribute("disabled")).toBe(true);
  });

  /**
   * The download button PAINTS (outlined), so it must not be link-shaped: `p-0` on a
   * filled or outlined variant draws the border around zero padding and collapses the
   * control to its own text's line box, about 20px against a 44px touch target.
   *
   * Inherited from the deleted FilingRouteChoice.test.tsx, which guarded both route
   * buttons the same way. Kept here rather than dropped with that file: the bespoke
   * `block`/`cta` sizes are gone from the cva, but nothing stops a future edit reaching
   * for `p-0` by hand on the one painted control this screen has left.
   *
   * Asserts the class rather than a measured height because jsdom computes no layout —
   * `offsetHeight` is 0 for everything, so a height assertion would pass on the bug.
   */
  it("gives the download button real height, not p-0", () => {
    renderView();
    const cls = screen.getByRole("button", {
      name: /download my return/i,
    }).className;
    expect(cls).toContain("h-8"); // h-8, the stock default size.
    expect(cls).not.toContain("p-0");
  });

  it("shows a failed download without taking the box list with it", () => {
    renderView({ downloadError: "We couldn't build your PDF." });
    expect(screen.getByText("We couldn't build your PDF.")).toBeTruthy();
    // The two routes fail independently — the figures are still there to type in.
    expect(screen.getByText("Box 9")).toBeTruthy();
    expect(screen.getByRole("link", { name: /sign in to hmrc/i })).toBeTruthy();
  });

  it("reports the online route when the subbie follows the HMRC link", () => {
    // Carries the "online" half of `filing_route_chosen` now the route-choice click is
    // gone. Fires on the click, before the new tab takes them away.
    const onSignInToHmrc = vi.fn();
    renderView({ onSignInToHmrc });
    fireEvent.click(screen.getByRole("link", { name: /sign in to hmrc/i }));
    expect(onSignInToHmrc).toHaveBeenCalledTimes(1);
  });

  it("accounts for the repayment bank details it does not carry", () => {
    renderView();
    // SA100 boxes 4–7 are not in this list — the payload deliberately carries no bank detail
    // — so the screen has to say where they go instead. A subbie who typed them into the
    // prepare-return form would otherwise believe the refund destination was handled and
    // file without one.
    const heading = screen.getByText(/where your refund goes/i);
    const panel = heading.parentElement as HTMLElement;
    expect(panel.textContent).toMatch(/sort code/i);
    expect(panel.textContent).toMatch(/account number/i);
    // It names the FIELDS and never a value: no digit belongs in this panel, because the
    // handover payload holds no sort code or account number to print.
    expect(panel.textContent).not.toMatch(/\d/);
  });

  it("links to HMRC's own sign-in page", () => {
    renderView();
    const link = screen.getByRole("link", { name: /sign in to hmrc/i });
    expect(link.getAttribute("href")).toBe(
      "https://www.gov.uk/log-in-file-self-assessment-tax-return",
    );
  });
});
