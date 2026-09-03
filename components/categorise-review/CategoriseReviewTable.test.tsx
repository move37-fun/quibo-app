// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CategoriseReview,
  ReviewLine,
} from "@/lib/categorise-review/types";
import { CategoriseReviewTable } from "./CategoriseReviewTable";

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

function review(overrides: Partial<CategoriseReview> = {}): CategoriseReview {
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

describe("CategoriseReviewTable's source link", () => {
  it("offers a link for file index 0 once the row is expanded", () => {
    render(
      <CategoriseReviewTable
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
      <CategoriseReviewTable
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

  // A read-only mount — which is what the batch page renders while the taxonomy is
  // unsigned, since there is no client wrapper there to mint a URL.
  it("offers no link without a minter", () => {
    render(<CategoriseReviewTable review={review()} />);

    fireEvent.click(screen.getByText("SCREWFIX DIRECT 1234"));

    expect(screen.queryByRole("button", { name: "Statement" })).toBeNull();
  });

  // A batch parsed before the source index shipped.
  it("offers no link for a line with no known source file", () => {
    render(
      <CategoriseReviewTable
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
      <CategoriseReviewTable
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
