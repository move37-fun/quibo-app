import { describe, expect, it } from "vitest";
import { SA103S_BOX_MAP } from "@/config/hmrc-boxes";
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
  capitalAllowances: 0,
  zeroEmissionCarAllowance: 0,
  otherBusinessIncome: 0,
};

function handover(figures = PROFIT, who: FilingPersonalDetails = personal()) {
  return onlineHandoverFrom(prepareSa103sReturn({ personal: who, figures }));
}

describe("onlineHandoverFrom — the figure rows", () => {
  it("derives every money row from SA103S_BOX_MAP, in the map's own order", () => {
    // Compared against the MAP, deliberately, and not against a literal ["9","20",…]: that
    // literal is exactly what this assertion replaced. The handover used to iterate its own
    // copy of the list, so a box added to the map (box 25, for a car claimed on actual costs,
    // is the planned one) would print on the paper return and be missing from the online
    // handover — an online-filed return short a box, with nothing failing.
    expect(handover().figures.map((r) => r.box)).toEqual(
      SA103S_BOX_MAP.map((b) => b.box),
    );
  });

  it("carries each box's plain-English hint, not just the bare form label", () => {
    // Boxes 21 and 28/31 relate on this route — box 28/31 = box 21 minus any capital
    // allowance in box 25. The hint is the only thing on screen that says so — HmrcBoxGuide
    // has always shown it, and the online surface (the one the subbie actually types from)
    // showed identical-looking amounts under bare labels, which reads as separate amounts
    // to add up.
    const rows = handover().figures;
    for (const entry of SA103S_BOX_MAP) {
      expect(rows.find((r) => r.box === entry.box)?.hint).toBe(entry.hint);
    }
    // Must state the relationship to box 21 WITHOUT asserting there is never a capital
    // allowance to apply — see config/hmrc-boxes.test.ts for the regression this guards.
    expect(rows.find((r) => r.box === "28")?.hint?.toLowerCase()).toContain(
      "box 21",
    );
    expect(rows.find((r) => r.box === "28")?.hint?.toLowerCase()).not.toContain(
      "no adjustments",
    );
  });

  it("keeps the hint on a box it tells the subbie to leave blank", () => {
    // The blank rows are 28 and 31, whose hints end with "Leave it blank if box 21 isn't a
    // profit" — the row most in need of an explanation is the one with no figure on it.
    const rows = handover({
      turnover: 42_000,
      totalAllowableExpenses: 42_000,
      cisDeducted: 8_400,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 0,
    }).figures;
    expect(rows.find((r) => r.box === "28")?.hint).toBeTruthy();
  });

  it("hands box 25 over with its figure when a car carries an allowance", () => {
    // The online route must carry every box the paper pack does. A subbie typing into
    // their own HMRC account off a list that silently dropped box 25 would file a box 28
    // reduced by an allowance they never entered — the online twin of the non-reconciling
    // printed return.
    const rows = handover({
      turnover: 42_000,
      totalAllowableExpenses: 9_000,
      cisDeducted: 8_400,
      capitalAllowances: 1_200,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 0,
    }).figures;
    expect(rows.find((r) => r.box === "25")?.action).toEqual({
      kind: "copy",
      display: "£1,200",
      copyValue: "1200",
    });
    // And box 28 shows the reduced figure, so the two agree on screen.
    expect(rows.find((r) => r.box === "28")?.action).toMatchObject({
      copyValue: "31800",
    });
  });

  it("tells the subbie to leave box 25 blank when there is no vehicle claim", () => {
    // Absent from the prepared return ⇒ a `blank` action, never a zero — the same rule
    // boxes 28/31 already follow.
    expect(handover().figures.find((r) => r.box === "25")?.action).toEqual({
      kind: "blank",
    });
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
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 0,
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
    // The FIGURE rows survive — derived from the map rather than counted, so adding a
    // box (box 25 did) does not turn this into a stale literal that has to be bumped.
    expect(rows.figures.length).toBe(SA103S_BOX_MAP.length);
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
    // Every value the fixture supplies that has no business in a payload sent to the browser.
    // The home town and home POSTCODE are on the list even though the BUSINESS postcode is
    // legitimately shown (SA103S box 2) — the fixture gives the two different postcodes, so
    // asserting on "NE1 1AA" still detects a leak of the correspondence address.
    for (const secret of [
      "Jordan Reyes", // fullName, and the account holder's name
      "1234567890", // UTR
      "AB123456C", // NI number
      "1985-03-07", // date of birth
      "12 Example Row", // address line 1
      "Newcastle", // home town
      "NE1 1AA", // home postcode — NOT the business postcode, which box 2 does show
      "Example Bank plc", // bank name
      "004455", // sort code
      "01234567", // account number
    ]) {
      expect(json).not.toContain(secret);
    }
  });
});
