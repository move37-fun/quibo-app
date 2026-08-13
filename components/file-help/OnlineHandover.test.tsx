// @vitest-environment jsdom

/**
 * The online handover screen. Presentational only — it renders the rows
 * `onlineHandoverFrom` produced and computes nothing — so these tests are about the ONE
 * behaviour that is easy to get wrong without looking wrong: a copy button appearing on a
 * row it has no business being on. A clipboard string fits a money box; it fits neither a
 * date (split across three separate HMRC inputs) nor a tick.
 *
 * NB: this repo has no `@testing-library/jest-dom`, so assertions use plain
 * `.textContent`/`.getAttribute()` and `toBeTruthy()` rather than `toBeInTheDocument()` /
 * `toHaveTextContent()` / `toHaveAttribute()` — see HmrcBoxGuide.test.tsx for the same
 * convention.
 */

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { OnlineHandoverView } from "@/components/file-help/OnlineHandover";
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

afterEach(() => {
  cleanup();
});

describe("OnlineHandoverView", () => {
  it("shows every box number and its figure", () => {
    render(<OnlineHandoverView handover={HANDOVER} onBack={vi.fn()} />);
    expect(screen.getByText("Box 9")).toBeTruthy();
    expect(screen.getByText("£42,000")).toBeTruthy();
    expect(screen.getByText("05 04 2026")).toBeTruthy();
  });

  it("offers a copy button on money rows only", () => {
    render(<OnlineHandoverView handover={HANDOVER} onBack={vi.fn()} />);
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
    render(<OnlineHandoverView handover={HANDOVER} onBack={vi.fn()} />);
    const box28 = screen.getByText("Box 28").closest("li");
    expect(box28?.textContent ?? "").toMatch(/leave this box empty/i);
    expect(box28?.textContent ?? "").not.toContain("£0");
  });

  it("names the online deadline and says plainly that Quibo does not file", () => {
    render(<OnlineHandoverView handover={HANDOVER} onBack={vi.fn()} />);
    expect(screen.getByText(/31 January/)).toBeTruthy();
    expect(screen.getByText(/we don't file (it )?for you/i)).toBeTruthy();
  });

  it("accounts for the repayment bank details it does not carry", () => {
    render(<OnlineHandoverView handover={HANDOVER} onBack={vi.fn()} />);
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
    render(<OnlineHandoverView handover={HANDOVER} onBack={vi.fn()} />);
    const link = screen.getByRole("link", { name: /sign in to hmrc/i });
    expect(link.getAttribute("href")).toBe(
      "https://www.gov.uk/log-in-file-self-assessment-tax-return",
    );
  });
});
