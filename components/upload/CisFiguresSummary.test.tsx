// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { CisReviewDraft } from "@/lib/cis-documents/review";
import { CisFiguresSummary } from "./CisFiguresSummary";

afterEach(cleanup);

const ready: CisReviewDraft = {
  status: "ready",
  grossPence: 4_200_000,
  deductedPence: 840_000,
  materialsPence: 0,
  reconciledFiles: 2,
  failedFiles: 1,
  outOfYearFiles: 0,
  evidenceVersion: "v1",
  confirmed: true,
  claimMaterials: false,
};

describe("CisFiguresSummary", () => {
  it("names checked vouchers excluded because they belong to another tax year", () => {
    render(<CisFiguresSummary draft={{ ...ready, outOfYearFiles: 1 }} />);
    expect(
      screen.getByText(/1 checked CIS statement belongs to another tax year/),
    ).toBeTruthy();
  });
  it("asks for a manual check when a CIS tax month cannot be read", () => {
    render(
      <CisFiguresSummary
        draft={{
          ...ready,
          status: "unavailable",
          reviewReason: "period_unreadable",
        }}
      />,
    );
    expect(screen.getByRole("status").textContent).toMatch(
      /tax month.*manual check/i,
    );
  });
  it("does not show zero checked income when every CIS file failed", () => {
    render(
      <CisFiguresSummary
        draft={{
          ...ready,
          grossPence: 0,
          deductedPence: 0,
          reconciledFiles: 0,
          failedFiles: 2,
          confirmed: false,
        }}
      />,
    );
    expect(screen.queryByText("£0.00")).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(
      /could not check any CIS statements/i,
    );
  });
  it("shows gross, deducted, and derived net in pounds with failed-file context", () => {
    render(<CisFiguresSummary draft={ready} />);
    expect(screen.getByText("£42,000.00")).toBeTruthy();
    expect(screen.getByText("£8,400.00")).toBeTruthy();
    expect(screen.getByText("£33,600.00")).toBeTruthy();
    expect(screen.getByText(/1 statement could not be checked/)).toBeTruthy();
  });

  it("does not present an unavailable or waiting read as zero income", () => {
    const { rerender } = render(
      <CisFiguresSummary draft={{ ...ready, status: "waiting" }} />,
    );
    expect(screen.queryByText(/£0\.00/)).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(
      /checking your CIS statements/i,
    );
    rerender(<CisFiguresSummary draft={{ ...ready, status: "unavailable" }} />);
    expect(screen.queryByText(/£0\.00/)).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(
      /can.t load the CIS figures/i,
    );
    rerender(
      <CisFiguresSummary draft={{ ...ready, status: "not_required" }} />,
    );
    expect(screen.queryByRole("status")).toBeNull();
  });
});
