import { readFileSync } from "node:fs";
import { PDF } from "@libpdf/core";
import { describe, expect, it } from "vitest";
import {
  demoAnswers,
  demoApplied,
  demoResult,
} from "@/app/dev/return-preview/fixture";
import { buildCalculationBreakdown } from "@/lib/filing/calculation-breakdown";
import {
  authorizedCalculationRows,
  authorizedRefundPence,
  preparePaidReturn,
} from "@/lib/filing/paid-return";
import {
  fillPreparedReturnPdf,
  issueAddressValue,
} from "@/lib/filing/sa103s-pdf";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";

const snapshot: AuthorizedFigures = {
  taxYear: "2025/26",
  taxRegion: "rest_of_uk",
  box9: 40000,
  box10: 500,
  box20: 6000,
  box38: 8000,
  box25: 800,
  box24_1: 1200,
  taxDuePence: 350000,
  overpaidPence: 450000,
};

describe("paid handwritten return", () => {
  it("keeps personal and unanswered fields blank", () => {
    const prepared = preparePaidReturn(snapshot);
    expect(prepared.sa100).toEqual({
      identifiers: "handwritten",
      fullName: "",
      businessDescription: "Construction subcontractor",
      taxYear: "2025/26",
      sa103sEnclosed: true,
    });
    expect(issueAddressValue(prepared)).toBe("");
  });
  it("copies every authorized financial box", () => {
    const prepared = preparePaidReturn(snapshot);
    for (const [box, value] of [
      ["9", 40000],
      ["10", 500],
      ["20", 6000],
      ["38", 8000],
      ["25", 800],
      ["24.1", 1200],
    ]) {
      expect(prepared.sa103s.find((entry) => entry.box === box)?.value).toBe(
        value,
      );
    }
  });
  it("prepares a trading loss for the online guide without inventing a loss-relief election", () => {
    const prepared = preparePaidReturn(
      { ...snapshot, box9: 3312, box10: 0, box20: 21242, box25: 0, box24_1: 0 },
      { delivery: "online" },
    );
    expect(prepared.sa103s.find((entry) => entry.box === "22")?.value).toBe(
      17930,
    );
    expect(prepared.sa103s.find((entry) => entry.box === "32")?.value).toBe(
      17930,
    );
    expect(
      prepared.sa103s.some((entry) =>
        ["21", "28", "31", "33", "34", "35"].includes(entry.box),
      ),
    ).toBe(false);
  });
  it.each([
    [{ taxYear: "2024/25" }, "unsupported_form_year"],
    [{ taxRegion: "scotland" }, "unsupported_region"],
    [{ box9: 90000 }, "turnover_above_short_form_limit"],
    [{ box20: 40501 }, "net_loss"],
    [{ box25: 35000 }, "net_loss"],
    [{ box10: -1 }, "invalid_figures"],
    [{ box38: Number.NaN }, "invalid_figures"],
  ])("refuses unsupported or incomplete returns: %s", (override, reason) => {
    expect(() =>
      preparePaidReturn({ ...snapshot, ...override } as AuthorizedFigures),
    ).toThrow(reason);
  });
  it("renders the official pack with blank-field instructions", async () => {
    const prepared = preparePaidReturn(snapshot);
    const bytes = await fillPreparedReturnPdf(
      prepared,
      {
        sa100: new Uint8Array(
          readFileSync(
            new URL("../../public/hmrc/SA100-2026.pdf", import.meta.url),
          ),
        ),
        sa103s: new Uint8Array(
          readFileSync(
            new URL("../../public/hmrc/SA103S-2026.pdf", import.meta.url),
          ),
        ),
      },
      { overlayCoordinates: true },
    );
    const pdf = await PDF.load(bytes);
    expect(pdf.getPages().length).toBeGreaterThanOrEqual(11);
    const cover = pdf
      .getPages()[0]
      .extractText()
      .lines.map((line) =>
        line.spans
          .map((span) => span.chars.map((char) => char.char).join(""))
          .join(""),
      )
      .join(" ");
    expect(cover).toContain("National Insurance");
    expect(cover).toContain("full name");
    expect(cover).toContain("UTR");
    expect(cover).not.toContain("PREVIEW");
    expect(cover).toContain("fill in by hand");
    expect(cover).toContain("start date in box 5");
    expect(cover).toContain("final trading date if you ceased");
  });
});

describe("authorized close figures", () => {
  it("shows frozen source working instead of reconstructing paid totals", () => {
    const calculationBreakdown = buildCalculationBreakdown(
      demoResult,
      "rest_of_uk",
      "2025/26",
      demoAnswers,
      demoApplied,
    );
    const purchased = { ...snapshot, calculationBreakdown };
    const rows = authorizedCalculationRows(purchased);
    expect(rows.find((row) => row.box === "20")?.expenseTotalPence).toBe(
      500000,
    );
    expect(
      rows
        .find((row) => row.box === "20")
        ?.expenseDetails?.some((detail) =>
          detail.source.includes("Public liability"),
        ),
    ).toBe(true);
    rows[0].label = "Later edit";
    expect(authorizedCalculationRows(purchased)[0].label).not.toBe(
      "Later edit",
    );
  });
  it("uses the saved refund without re-pricing a return", () => {
    expect(authorizedRefundPence(snapshot)).toBe(450000);
    expect(
      authorizedCalculationRows(snapshot).find((row) => row.box === "20")
        ?.result,
    ).toBe("£6,000.00");
  });
  it("derives older snapshots from the stored boxes", () => {
    expect(
      authorizedRefundPence({
        ...snapshot,
        overpaidPence: undefined,
        taxDuePence: 350000,
      }),
    ).toBe(450000);
  });
});
