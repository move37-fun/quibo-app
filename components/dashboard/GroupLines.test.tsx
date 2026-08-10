// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import { GroupLines } from "./GroupLines";

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own.
afterEach(cleanup);

// NOTE: `Pence` is a plain `number` alias (lib/statement-parse/money.ts:27), NOT a
// branded type — so amounts are plain numeric literals here. Do not add `as Pence`
// casts; they are no-ops and every existing fixture in this repo omits them.

/** Seven payments summing EXACTLY to totalPence — the figure the customer accepts. */
const screwfix: MerchantGroup = {
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX DIRECT 1234",
  lines: [
    {
      date: "2025-04-12",
      description: "SCREWFIX DIRECT 1234",
      moneyOutPence: 4_250,
    },
    {
      date: "2025-05-03",
      description: "SCREWFIX DIRECT 1234",
      moneyOutPence: 11_900,
    },
    {
      date: "2025-06-21",
      description: "SCREWFIX DIRECT 5678",
      moneyOutPence: 7_015,
    },
    {
      date: "2025-08-09",
      description: "SCREWFIX DIRECT 1234",
      moneyOutPence: 2_399,
    },
    {
      date: "2025-10-30",
      description: "SCREWFIX DIRECT 9012",
      moneyOutPence: 6_640,
    },
    {
      date: "2026-01-14",
      description: "SCREWFIX DIRECT 1234",
      moneyOutPence: 5_500,
    },
    {
      date: "2026-03-02",
      description: "SCREWFIX DIRECT 3456",
      moneyOutPence: 3_496,
    },
  ],
  totalPence: 41_200,
};

describe("GroupLines", () => {
  it("shows every payment in the group once opened, truncating nothing", () => {
    const { container } = render(<GroupLines group={screwfix} />);

    fireEvent.click(screen.getByText(/7 payments/i));

    const rows = container.querySelectorAll('[data-slot="group-line"]');
    expect(rows.length).toBe(screwfix.lines.length);
  });

  it("shows each payment's own date and amount", () => {
    render(<GroupLines group={screwfix} />);

    fireEvent.click(screen.getByText(/7 payments/i));

    expect(screen.getByText("2025-04-12")).toBeTruthy();
    expect(screen.getByText("£42.50")).toBeTruthy();
    expect(screen.getByText("2026-03-02")).toBeTruthy();
    expect(screen.getByText("£34.96")).toBeTruthy();
  });

  // THE ASSERTION THAT MAKES THIS A CHECK RATHER THAN A DECORATION: the payments
  // on screen must account for the whole figure the customer is being asked to
  // accept. A slice, a cap, or a dropped row fails here even if the list looks
  // plausible.
  it("shows payments that account for the group total exactly", () => {
    const { container } = render(<GroupLines group={screwfix} />);

    fireEvent.click(screen.getByText(/7 payments/i));

    const rows = [
      ...container.querySelectorAll('[data-slot="group-line-amount"]'),
    ];
    const shownPence = rows.reduce((sum, row) => {
      const digits = (row.textContent ?? "").replace(/[^0-9]/g, "");
      return sum + Number(digits);
    }, 0);
    expect(shownPence).toBe(screwfix.totalPence);
  });

  it("says 'payment' rather than 'payments' for a single-line group", () => {
    const one: MerchantGroup = {
      merchantKey: "toolstation",
      exampleDescription: "TOOLSTATION 77",
      lines: [
        {
          date: "2025-07-01",
          description: "TOOLSTATION 77",
          moneyOutPence: 1_999,
        },
      ],
      totalPence: 1_999,
    };
    render(<GroupLines group={one} />);
    expect(screen.getByText(/1 payment$/i)).toBeTruthy();
  });

  // An empty disclosure is a control that reveals nothing. Production groups
  // always have lines, so this is the fixture/bug case.
  it("renders nothing when the group has no lines", () => {
    const empty: MerchantGroup = {
      merchantKey: "empty",
      exampleDescription: "EMPTY",
      lines: [],
      totalPence: 0,
    };
    const { container } = render(<GroupLines group={empty} />);
    expect(container.querySelector('[data-slot="group-lines"]')).toBe(null);
  });
});
