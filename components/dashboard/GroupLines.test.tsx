// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import { formatPence, sumPence } from "@/lib/statement-parse/money";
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
    const { container } = render(
      <GroupLines group={screwfix} category="materials" />,
    );

    fireEvent.click(screen.getByText(/7 payments/i));

    const rows = container.querySelectorAll('[data-slot="group-line"]');
    expect(rows.length).toBe(screwfix.lines.length);
  });

  it("shows each payment's own date and amount", () => {
    render(<GroupLines group={screwfix} category="materials" />);

    fireEvent.click(screen.getByText(/7 payments/i));

    expect(screen.getByText("2025-04-12")).toBeTruthy();
    expect(screen.getByText("£42.50")).toBeTruthy();
    expect(screen.getByText("2026-03-02")).toBeTruthy();
    expect(screen.getByText("£34.96")).toBeTruthy();
  });

  // THE ASSERTION THAT MAKES THIS A CHECK RATHER THAN A DECORATION: the payments
  // on screen must account for the whole figure the customer is being asked to
  // accept, in the SAME order as the underlying lines. This compares rendered
  // text to rendered text (both sides go through `formatPence`) instead of
  // parsing pence back out of the DOM — `formatPence`'s own doc says
  // "Presentation only — never parse this back": round-tripping would silently
  // discard a sign, and would fail MISLEADINGLY, pointing at GroupLines, if the
  // formatter's output ever changed shape. The companion fixture-level test
  // below is what actually proves the underlying lines sum to the total; this
  // one only proves the rendered rows match the lines.
  it("shows payments that account for the group total exactly", () => {
    const { container } = render(
      <GroupLines group={screwfix} category="materials" />,
    );

    fireEvent.click(screen.getByText(/7 payments/i));

    const amountTexts = [
      ...container.querySelectorAll('[data-slot="group-line-amount"]'),
    ].map((row) => row.textContent);
    expect(amountTexts).toEqual(
      screwfix.lines.map((line) => formatPence(line.moneyOutPence)),
    );
  });

  // The other half of the total claim: proves the screwfix fixture's OWN lines
  // genuinely sum to its own totalPence, using the same exact-pence arithmetic
  // production code uses (never floats — see money.ts's module doc). Without
  // this, the test above could pass on a fixture where lines and totalPence
  // had simply drifted apart from each other.
  it("screwfix fixture: the lines sum to exactly the fixture's totalPence", () => {
    expect(sumPence(screwfix.lines.map((line) => line.moneyOutPence))).toBe(
      screwfix.totalPence,
    );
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
    render(<GroupLines group={one} category="tools_and_equipment" />);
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
    const { container } = render(
      <GroupLines group={empty} category="materials" />,
    );
    expect(container.querySelector('[data-slot="group-lines"]')).toBe(null);
  });

  // The empty-group test above only ever checks this selector is ABSENT — a
  // negative control alone can't tell "the attribute is correctly withheld"
  // apart from "the attribute never reaches the DOM at all". This is the
  // positive half: a real group must actually carry it.
  it("marks a real group's disclosure with data-slot=group-lines", () => {
    const { container } = render(
      <GroupLines group={screwfix} category="materials" />,
    );
    expect(container.querySelector('[data-slot="group-lines"]')).not.toBe(null);
  });

  // Two payments can share both a date AND an amount — a merchant legitimately
  // billing twice in a day — so the row key includes the array index
  // specifically to keep them from collapsing into one row.
  it("renders two rows for two payments sharing the same date and amount", () => {
    const duplicate: MerchantGroup = {
      merchantKey: "duplicate",
      exampleDescription: "DUPLICATE MERCHANT",
      lines: [
        {
          date: "2025-09-01",
          description: "DUPLICATE MERCHANT",
          moneyOutPence: 1_000,
        },
        {
          date: "2025-09-01",
          description: "DUPLICATE MERCHANT",
          moneyOutPence: 1_000,
        },
      ],
      totalPence: 2_000,
    };
    const { container } = render(
      <GroupLines group={duplicate} category="materials" />,
    );

    fireEvent.click(screen.getByText(/2 payments/i));

    expect(container.querySelectorAll('[data-slot="group-line"]').length).toBe(
      2,
    );
  });

  // AARON'S CONDITION, and the reason `category` is a required prop rather than
  // an optional one: the customer must be able to see how EACH payment was
  // classified before authorising the total, not just the total itself.
  it("shows the classification on every payment line", () => {
    render(<GroupLines group={screwfix} category="materials" />);

    fireEvent.click(screen.getByText(/7 payments/i));

    expect(screen.getAllByText("Materials").length).toBe(screwfix.lines.length);
  });

  // `place_unknown` and `cash_withdrawal` have no category yet — that is exactly
  // what those questions ask. Rendering nothing would read as "classified as
  // blank", which is a different and wrong claim.
  it("says so when the category is not yet decided", () => {
    render(<GroupLines group={screwfix} category={null} />);

    fireEvent.click(screen.getByText(/7 payments/i));

    expect(screen.getAllByText("Not yet classified").length).toBe(
      screwfix.lines.length,
    );
  });
});
