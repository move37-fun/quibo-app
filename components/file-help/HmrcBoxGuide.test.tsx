// @vitest-environment jsdom

/**
 * The box guide. Two invariants, neither of which looks broken if it regresses:
 *
 * 1. `HMRC_BOXES_SIGNED_OFF` decides whether a box NUMBER is shown at all. A number
 *    rendered while the gate is closed is an unconfirmed mapping presented as fact, on
 *    a screen whose whole job is telling someone which HMRC box to write a figure in.
 * 2. Copy puts the BARE numeric value on the clipboard — no "£", no commas — because it
 *    pastes straight into a form box. A "£1,234" there is a rejected return.
 *
 * Each row is also asserted to be a real <li>: the rows are built on the registry's
 * `Item`, which renders a <div> unless given `render={<li />}`, and a <div> inside the
 * <ul> would silently drop the "list, N items" announcement.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { HmrcBoxGuide } from "@/components/file-help/HmrcBoxGuide";
import { HMRC_BOXES_SIGNED_OFF } from "@/config/hmrc-boxes";
import type { RefundEstimate } from "@/lib/engine/types";

const estimate: RefundEstimate = {
  low: 1800,
  central: 2100,
  high: 2400,
  noRefundDue: false,
  disclaimer: "Estimate — confirm before you file.",
  // Real (not trade-average) expenses, so box 20/21 carry figures rather than the
  // withheld state — that is the path with a Copy button to assert against.
  expensesWereDefaulted: false,
  cisWasDefaulted: false,
  breakdown: {
    totalPaidBeforeDeductions: 42000,
    materials: 0,
    expenses: 9000,
    profit: 33000,
    region: "rest_of_uk",
    incomeTax: 4100,
    class4Nic: 2200,
    taxDue: 6300,
    cisDeducted: 8400,
    refund: 2100,
  },
};

function renderGuide() {
  return render(
    <HmrcBoxGuide estimate={estimate} taxYear="2025/26" onBack={() => {}} />,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("HmrcBoxGuide", () => {
  it("keeps every row a real list item", () => {
    renderGuide();
    const rows = screen.getAllByRole("listitem");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.tagName).toBe("LI");
    }
  });

  it("labels each row from the sign-off gate, never both ways", () => {
    // Holds in both gate states, so it keeps meaning the same thing when the gate
    // flips rather than needing a rewrite.
    renderGuide();
    for (const row of screen.getAllByRole("listitem")) {
      const text = row.textContent ?? "";
      const hasNumber = /Box \d+/.test(text);
      const hasPending = /Box number to be confirmed/.test(text);
      expect(hasNumber).not.toBe(hasPending);
      expect(hasNumber).toBe(HMRC_BOXES_SIGNED_OFF);
    }
  });

  it("copies the bare number, with no currency symbol or separators", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    renderGuide();
    fireEvent.click(screen.getAllByRole("button", { name: /copy figure/i })[0]);

    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toMatch(/^\d+$/);
  });

  it("tells the subbie to leave box 25 blank, without offering a figure to copy", () => {
    // The estimate has no vehicle question at all, so box 25 is `notApplicable` — a
    // DIFFERENT instruction from boxes 28/31's "only if you made a profit", which is
    // the form's own rule and says nothing about this box. Reusing that wording here
    // would print a rule the form does not contain, on the screen whose whole job is
    // telling someone what to write in an HMRC box.
    renderGuide();
    const row = screen
      .getAllByRole("listitem")
      // The row's text runs straight into the label ("Box 25Other capital…"), so the
      // lookahead — not \b — is what stops this also matching a future box 25.1.
      .find((li) => /Box 25(?![\d.])/.test(li.textContent ?? ""));
    expect(row).toBeTruthy();
    expect(row?.textContent).toContain("Leave blank");
    expect(row?.textContent).not.toContain("if you made a profit");
    // No figure and nothing to copy — there is no value to hand over.
    expect(row?.querySelector("button")).toBeNull();
  });

  it("shows the engine's own disclaimer rather than a retyped one", () => {
    renderGuide();
    expect(screen.getByText(estimate.disclaimer)).toBeTruthy();
  });
});
