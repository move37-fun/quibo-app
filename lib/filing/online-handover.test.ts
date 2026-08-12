import { describe, expect, it } from "vitest";
import {
  type FilingPersonalDetails,
  prepareSa103sReturn,
} from "@/lib/filing/sa103s-return";
import { onlineHandoverFrom } from "./online-handover";

/** A printed-identifier subbie who traded the whole year — the ordinary case. */
function personal(
  overrides: Partial<
    Extract<FilingPersonalDetails, { identifiers: "printed" }>
  > = {},
): FilingPersonalDetails {
  return {
    identifiers: "printed",
    fullName: "Jordan Reyes",
    utr: "1234567890",
    nino: "AB123456C",
    dateOfBirth: "1985-03-07",
    address: {
      line1: "12 Example Row",
      town: "Newcastle",
      postcode: "NE1 1AA",
    },
    businessPostcode: "NE6 5AA",
    businessDescription: "Plumber",
    taxYear: "2025/26",
    region: "rest_of_uk",
    trading: { startedInYear: false, ceasedInYear: false },
    supplementaryPages: {
      employment: false,
      selfEmployment: true,
      partnership: false,
      ukProperty: false,
      foreign: false,
      trusts: false,
      capitalGains: false,
      residence: false,
      additionalInformation: false,
    },
    ...overrides,
  } as FilingPersonalDetails;
}

const PROFIT = {
  turnover: 42_000,
  totalAllowableExpenses: 6_240,
  cisDeducted: 8_400,
};

function handover(figures = PROFIT, who: FilingPersonalDetails = personal()) {
  return onlineHandoverFrom(prepareSa103sReturn({ personal: who, figures }));
}

describe("onlineHandoverFrom — the figure rows", () => {
  it("lists the money boxes in the form's reading order", () => {
    expect(handover().figures.map((r) => r.box)).toEqual([
      "9",
      "20",
      "21",
      "28",
      "31",
      "38",
    ]);
  });

  it("copies money as bare digits — no currency symbol, no separators", () => {
    const box9 = handover().figures.find((r) => r.box === "9");
    expect(box9?.action).toEqual({
      kind: "copy",
      display: "£42,000",
      copyValue: "42000",
    });
  });

  it("renders an absent box 28/31 as 'leave it blank', never as zero", () => {
    // Expenses equal to turnover: box 21 is not positive, so prepareSa103sReturn
    // OMITS boxes 28 and 31 — the form completes them only if positive.
    const rows = handover({
      turnover: 42_000,
      totalAllowableExpenses: 42_000,
      cisDeducted: 8_400,
    }).figures;
    const box28 = rows.find((r) => r.box === "28");
    const box31 = rows.find((r) => r.box === "31");
    expect(box28?.action).toEqual({ kind: "blank" });
    expect(box31?.action).toEqual({ kind: "blank" });
    // Scoped to 28/31, not the whole row set: box 21 (net profit) legitimately equals
    // £0 in this fixture (turnover == expenses) and is correctly copied as "0" — that
    // is a real figure the form always wants, unlike 28/31's "complete if positive" rule.
    expect(JSON.stringify([box28, box31])).not.toContain('"copyValue":"0"');
  });
});

describe("onlineHandoverFrom — the business rows", () => {
  it("answers 5Q/6Q as No for a whole-year business and shows no date rows", () => {
    const rows = handover().business;
    expect(rows.map((r) => r.box)).toEqual(["1", "2", "5Q", "6Q", "7", "8"]);
    expect(rows.find((r) => r.box === "5Q")?.action).toEqual({
      kind: "answer",
      display: "No",
    });
  });

  it("surfaces box 5's date when the business started in the year", () => {
    const rows = handover(
      PROFIT,
      personal({
        trading: {
          startedInYear: true,
          startDate: "2025-06-01",
          ceasedInYear: false,
        },
      }),
    ).business;
    expect(rows.map((r) => r.box)).toEqual([
      "1",
      "2",
      "5Q",
      "5",
      "6Q",
      "7",
      "8",
    ]);
    expect(rows.find((r) => r.box === "5Q")?.action).toEqual({
      kind: "answer",
      display: "Yes",
    });
    // A date spans three inputs online, so it is typed, never copied.
    expect(rows.find((r) => r.box === "5")?.action).toEqual({
      kind: "type",
      display: "01 06 2025",
    });
  });

  it("carries the final date of trading into box 7 when the business ceased", () => {
    const rows = handover(
      PROFIT,
      personal({
        trading: {
          startedInYear: false,
          ceasedInYear: true,
          ceaseDate: "2025-11-30",
        },
      }),
    ).business;
    expect(rows.map((r) => r.box)).toEqual([
      "1",
      "2",
      "5Q",
      "6Q",
      "6",
      "7",
      "8",
    ]);
    expect(rows.find((r) => r.box === "7")?.action).toEqual({
      kind: "type",
      display: "30 11 2025",
    });
  });

  it("tells the subbie to leave box 8 empty rather than tick it", () => {
    const box8 = handover().business.find((r) => r.box === "8");
    expect(box8?.action).toEqual({ kind: "answer", display: "Leave empty" });
  });

  it("omits the whole business group on the handwritten route", () => {
    // 5Q/6Q were never asked on that ops path and box 7 derives from 6Q, so there is
    // nothing true to show. A blank row would read as lost details; a defaulted "No"
    // would assert the business traded all year.
    const rows = handover(PROFIT, {
      identifiers: "handwritten",
      fullName: "Jordan Reyes",
      businessDescription: "Plumber",
      taxYear: "2025/26",
      region: "rest_of_uk",
    } as FilingPersonalDetails);
    expect(rows.business).toEqual([]);
    expect(rows.figures.length).toBe(6);
  });
});

describe("onlineHandoverFrom — the PII allow-list", () => {
  it("carries no identity or bank detail anywhere in its payload", () => {
    const json = JSON.stringify(
      handover(
        PROFIT,
        personal({
          bankDetails: {
            bankName: "Example Bank plc",
            accountHolder: "Jordan Reyes",
            sortCode: "004455",
            accountNumber: "01234567",
          },
        }),
      ),
    );
    for (const secret of [
      "Jordan Reyes",
      "1234567890",
      "AB123456C",
      "1985-03-07",
      "12 Example Row",
      "004455",
      "01234567",
    ]) {
      expect(json).not.toContain(secret);
    }
  });
});
