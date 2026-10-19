// @vitest-environment jsdom
import "@/test/dom-stubs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BatchReviewClient } from "@/components/admin/BatchReviewClient";
import type {
  CategorizeReview,
  ReviewLine,
} from "@/lib/categorize-review/types";
import { CategorizeReviewTable } from "./CategorizeReviewTable";

/**
 * Scoped to the SOURCE LINK, not to the whole table.
 *
 * The link is where a subtle regression hides: `sourceFileIndex` is a position, and
 * 0 — the first file of the batch, and therefore the commonest value — is falsy. A
 * `!index` guard would drop the link on almost every single-file upload while passing
 * any test written against a two-file fixture. `GroupLines` carries the same guard and
 * its own copy of this assertion; this file exists because the two are separate
 * components, so one can regress without the other failing.
 */

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function outLine(overrides: Partial<ReviewLine> = {}): ReviewLine {
  return {
    date: "2025-04-12",
    description: "SCREWFIX DIRECT 1234",
    amountPence: 4_250,
    direction: "out",
    merchantKey: "screwfix",
    status: {
      kind: "proposed",
      category: "materials",
      confidence: "high",
      reason: "Trade counter",
    },
    sourceFileIndex: 0,
    ...overrides,
  };
}

function review(overrides: Partial<CategorizeReview> = {}): CategorizeReview {
  const line = outLine();
  return {
    groups: [
      {
        merchantKey: "screwfix",
        exampleDescription: "SCREWFIX DIRECT 1234",
        totalPence: 4_250,
        status: line.status,
        modelStatus: line.status,
        provenance: { kind: "model" },
        lines: [line],
      },
    ],
    incomeLines: [],
    lines: [line],
    totalOutPence: 4_250,
    proposedTotalPence: 4_250,
    attempted: true,
    ...overrides,
  };
}

describe("CategorizeReviewTable's source link", () => {
  it("keeps the admin review view-only while exposing AI reasoning and source transactions", () => {
    const base = review();
    const group = base.groups[0];
    if (!group) throw new Error("Missing review group fixture");
    render(
      <BatchReviewClient
        review={review({
          groups: [{ ...group, modelProposalId: "proposal-1" }],
        })}
        filePaths={["lead/statement.pdf"]}
      />,
    );
    expect(
      screen.getAllByRole("columnheader").map((cell) => cell.textContent),
    ).toEqual([
      "Expand",
      "Merchant",
      "Total",
      "Payments",
      "What we concluded",
      "Category",
    ]);
    expect(
      screen.queryByRole("combobox", { name: /Correct the category/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Confirm AI answer" }),
    ).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Materials")).toBeTruthy();
    expect(screen.getByText("“Trade counter”")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Show payments/ }));
    expect(screen.getByRole("button", { name: "Statement" })).toBeTruthy();
  });

  it("offers a link for file index 0 once the row is expanded", () => {
    render(
      <CategorizeReviewTable
        review={review()}
        onOpenSource={async () => undefined}
      />,
    );

    // Expanding is a click anywhere on the row — item 8 of the sign-off review.
    fireEvent.click(screen.getByText("SCREWFIX DIRECT 1234"));

    expect(screen.getByRole("button", { name: "Statement" })).toBeTruthy();
  });

  it("passes the file INDEX to the minter, not a path", () => {
    const onOpenSource = vi.fn().mockResolvedValue(undefined);
    render(
      <CategorizeReviewTable
        review={review({
          // Second file of the batch, so a hardcoded 0 would pass the test above
          // and fail this one.
          lines: [outLine({ sourceFileIndex: 1 })],
          groups: [
            {
              merchantKey: "screwfix",
              exampleDescription: "SCREWFIX DIRECT 1234",
              totalPence: 4_250,
              status: outLine().status,
              modelStatus: outLine().status,
              provenance: { kind: "model" },
              lines: [outLine({ sourceFileIndex: 1 })],
            },
          ],
        })}
        onOpenSource={onOpenSource}
      />,
    );

    fireEvent.click(screen.getByText("SCREWFIX DIRECT 1234"));
    fireEvent.click(screen.getByRole("button", { name: "Statement" }));

    expect(onOpenSource).toHaveBeenCalledWith(1);
  });

  // Shared mounts without a source minter cannot offer file access.
  it("offers no link without a minter", () => {
    render(<CategorizeReviewTable review={review()} />);

    fireEvent.click(screen.getByText("SCREWFIX DIRECT 1234"));

    expect(screen.queryByRole("button", { name: "Statement" })).toBeNull();
  });

  // A batch parsed before the source index shipped.
  it("offers no link for a line with no known source file", () => {
    render(
      <CategorizeReviewTable
        review={review({
          lines: [outLine({ sourceFileIndex: null })],
          groups: [
            {
              merchantKey: "screwfix",
              exampleDescription: "SCREWFIX DIRECT 1234",
              totalPence: 4_250,
              status: outLine().status,
              modelStatus: outLine().status,
              provenance: { kind: "model" },
              lines: [outLine({ sourceFileIndex: null })],
            },
          ],
        })}
        onOpenSource={async () => undefined}
      />,
    );

    fireEvent.click(screen.getByText("SCREWFIX DIRECT 1234"));

    expect(screen.queryByRole("button", { name: "Statement" })).toBeNull();
  });

  // Money in never passes through `groupMoneyOut`, so its lines are stamped
  // separately — a different code path to the group lines above, and one that would
  // regress on its own.
  it("offers a link on a money-in line too", () => {
    const income = outLine({
      direction: "in",
      merchantKey: null,
      status: { kind: "income" },
      description: "BUILDCO PAYMENT",
      sourceFileIndex: 0,
    });
    render(
      <CategorizeReviewTable
        review={review({ incomeLines: [income] })}
        onOpenSource={async () => undefined}
      />,
    );

    expect(screen.getByText("BUILDCO PAYMENT")).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Statement" }).length,
    ).toBeGreaterThan(0);
  });
});

it("sorts whole merchant groups without detaching their expandable source transactions", () => {
  const base = review();
  const first = base.groups[0];
  const alpha = {
    ...first,
    merchantKey: "alpha",
    exampleDescription: "ALPHA MERCHANT",
    totalPence: 100,
    lines: [
      outLine({
        merchantKey: "alpha",
        description: "Alpha source payment",
        amountPence: 100,
      }),
    ],
  };
  render(
    <CategorizeReviewTable review={{ ...base, groups: [first, alpha] }} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Merchant" }));
  const headers = screen.getAllByRole("row").slice(1);
  expect(headers[0].textContent).toContain("ALPHA MERCHANT");
  expect(
    screen
      .getByRole("columnheader", { name: "Merchant" })
      .getAttribute("aria-sort"),
  ).toBe("ascending");
  fireEvent.click(screen.getByRole("button", { name: "Total" }));
  const sorted = screen.getAllByRole("row").slice(1);
  expect(sorted[0].textContent).toContain("ALPHA MERCHANT");
  fireEvent.click(
    screen.getByRole("button", { name: "Show payments to ALPHA MERCHANT" }),
  );
  expect(screen.getByText("Alpha source payment")).toBeTruthy();
  expect(
    screen.queryByText("SCREWFIX DIRECT 1234", { selector: "li span" }),
  ).toBeNull();
});
