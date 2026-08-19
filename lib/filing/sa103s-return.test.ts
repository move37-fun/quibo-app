import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { DECLARATION_VERSION } from "@/config/declaration";
import {
  SA103S_ACCOUNTING_BASIS,
  SA103S_CASH_BASIS_EMPTY_BOXES,
  SA103S_TAX_YEAR_END,
} from "@/config/hmrc-boxes";
import { SA103S_LAYOUT_SIGNED_OFF_BOXES } from "@/config/hmrc-pdf-layout";
import { formatGBP } from "@/lib/format";
import {
  accountingDateFor,
  type FilingSupplementaryPages,
  type FilingTradingPeriod,
  PREPARE_AND_POST_NOTICE,
  postChecklistFor,
  prepareSa103sReturn,
  renderPreparedReturnHtml,
  type Sa103sReturnInput,
  unsupportedSupplementaryPageKeys,
  unsupportedSupplementaryPages,
  unsupportedSupplementaryPagesMessage,
} from "./sa103s-return";

// Synthetic figures + synthetic personal details — NEVER real data. This mirrors how the
// generator is used until PII collection is unblocked: everything is a supplied parameter.
function fixture(
  overrides: Partial<Sa103sReturnInput> = {},
): Sa103sReturnInput {
  return {
    figures: {
      turnover: 42_000,
      totalAllowableExpenses: 9_000,
      cisDeducted: 8_400,
      capitalAllowances: 0,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 0,
    },
    personal: {
      // The default route: we print every identifier the subbie gave us.
      identifiers: "printed",
      region: "rest_of_uk",
      fullName: "Jordan Reyes",
      utr: "1234567890",
      nino: "AB123456C",
      dateOfBirth: "1985-03-07",
      address: {
        line1: "12 Example Row",
        town: "Newcastle",
        postcode: "NE1 1AA",
      },
      businessPostcode: "NE1 1AA",
      businessDescription: "Plumber",
      taxYear: "2025-26",
      // Traded the whole year — "No" to both 5Q and 6Q, the common case.
      trading: { startedInYear: false, ceasedInYear: false },
      // The nine TR2 answers. Self-employment Yes with everything else No is the only set
      // this flow can file; the route refuses anything else.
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
      // bankDetails intentionally omitted — the optional repayment block's default state.
    },
    ...overrides,
  };
}

/** Look up a prepared SA103S box by its number. */
function box(prepared: ReturnType<typeof prepareSa103sReturn>, num: string) {
  return prepared.sa103s.find((b) => b.box === num);
}

/**
 * Narrow a prepared return to its printed form so the identifier fields can be read. Throws
 * rather than casting: `fixture()` always prints, so a handwritten return reaching here means
 * the test set up something other than what it is asserting about.
 */
function printedSa100(prepared: ReturnType<typeof prepareSa103sReturn>) {
  if (prepared.sa100.identifiers !== "printed") {
    throw new Error("expected a printed return, got a handwritten one");
  }
  return prepared.sa100;
}

describe("prepareSa103sReturn — box mapping (SSOT)", () => {
  const prepared = prepareSa103sReturn(fixture());

  it("maps turnover → Box 9, total expenses → Box 20, CIS → Box 38", () => {
    expect(box(prepared, "9")?.value).toBe(42_000);
    expect(box(prepared, "20")?.value).toBe(9_000);
    expect(box(prepared, "38")?.value).toBe(8_400);
  });

  it("computes net profit (Box 21) as Box 9 − Box 20 exactly", () => {
    const box9 = box(prepared, "9")?.value as number;
    const box20 = box(prepared, "20")?.value as number;
    expect(box(prepared, "21")?.value).toBe(box9 - box20);
    expect(box(prepared, "21")?.value).toBe(33_000);
  });

  it("exposes exactly the filing boxes in the form's reading order", () => {
    expect(prepared.sa103s.map((b) => b.box)).toEqual([
      "9",
      "20",
      "21",
      "28",
      "31",
      "38",
    ]);
  });

  it("sets boxes 28 and 31 to box 21, and omits them when it isn't a profit", () => {
    // Aaron's formula: both are totals that collapse to box 21 on this route. "Complete if
    // positive", so a nil profit drops them from the prepared return entirely rather than
    // carrying a 0 that would be printed into the form.
    expect(box(prepared, "28")?.value).toBe(box(prepared, "21")?.value);
    expect(box(prepared, "31")?.value).toBe(box(prepared, "28")?.value);

    const nilProfit = prepareSa103sReturn(
      fixture({
        figures: {
          turnover: 42_000,
          totalAllowableExpenses: 42_000,
          cisDeducted: 8_400,
          capitalAllowances: 0,
          zeroEmissionCarAllowance: 0,
          otherBusinessIncome: 0,
        },
      }),
    );
    expect(box(nilProfit, "21")?.value).toBe(0);
    expect(box(nilProfit, "28")).toBeUndefined();
    expect(box(nilProfit, "31")).toBeUndefined();
  });

  it("rounds fractional figures to whole pounds", () => {
    const p = prepareSa103sReturn(
      fixture({
        figures: {
          turnover: 42_000.4,
          totalAllowableExpenses: 9_000.6,
          cisDeducted: 8_399.5,
          capitalAllowances: 0,
          zeroEmissionCarAllowance: 0,
          otherBusinessIncome: 0,
        },
      }),
    );
    expect(box(p, "9")?.value).toBe(42_000);
    expect(box(p, "20")?.value).toBe(9_001);
    expect(box(p, "38")?.value).toBe(8_400);
    // identity still holds on the rounded figures
    expect(box(p, "21")?.value).toBe(42_000 - 9_001);
  });
});

describe("prepareSa103sReturn — SA100 details + framing", () => {
  const prepared = prepareSa103sReturn(fixture());

  it("surfaces the supplied personal details in the SA100 section", () => {
    expect(prepared.sa100).toMatchObject({
      fullName: "Jordan Reyes",
      utr: "1234567890",
      nino: "AB123456C",
      taxYear: "2025-26",
      sa103sEnclosed: true,
    });
    expect(printedSa100(prepared).address.town).toBe("Newcastle");
  });

  it("carries the prepare-and-post notice (software-not-agent framing)", () => {
    expect(prepared.notice).toBe(PREPARE_AND_POST_NOTICE);
    expect(prepared.notice.toLowerCase()).toContain("sign and post");
    expect(prepared.notice.toLowerCase()).toContain("does not file");
  });

  it("references the version-locked declaration by version, not by reproducing its copy", () => {
    expect(prepared.declarationVersion).toBe(DECLARATION_VERSION);
    // The four verbatim declaration statements must NOT be reproduced by the generator.
    expect(prepared.notice).not.toContain("true and accurate");
  });

  it("is deterministic — same input, same output", () => {
    expect(prepareSa103sReturn(fixture())).toEqual(
      prepareSa103sReturn(fixture()),
    );
  });
});

describe("renderPreparedReturnHtml", () => {
  it("renders the figures and personal details into print-ready HTML", () => {
    const html = renderPreparedReturnHtml(prepareSa103sReturn(fixture()));
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("@page { size: A4");
    expect(html).toContain("Jordan Reyes");
    expect(html).toContain("Box 9");
    expect(html).toContain(formatGBP(42_000));
    expect(html).toContain(formatGBP(33_000)); // net profit
    expect(html).toContain(DECLARATION_VERSION);
  });

  it("HTML-escapes user-supplied details (no injection)", () => {
    const html = renderPreparedReturnHtml(
      prepareSa103sReturn(
        // Only the name differs from the fixture, so it is spread rather than restated —
        // a re-declared block silently stops tracking the type as fields are added.
        fixture({
          personal: {
            ...fixture().personal,
            fullName: "<script>alert(1)</script>",
          },
        }),
      ),
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("purity — no PII collection / no side effects", () => {
  // Strip comments before scanning so prose that MENTIONS a banned pattern (e.g. the header
  // comment "no `Date.now()`") can't false-positive — we only care about real code.
  const code = readFileSync(
    fileURLToPath(new URL("./sa103s-return.ts", import.meta.url)),
    "utf8",
  )
    .replace(/\/\*[\s\S]*?\*\//g, "") // block comments
    .replace(/\/\/[^\n]*/g, ""); // line comments

  it("imports nothing from Supabase, env, or a store", () => {
    expect(code).not.toMatch(/lib\/supabase/);
    expect(code).not.toMatch(/lib\/env/);
    expect(code).not.toMatch(/\/store["']/);
  });

  it("makes no network call and reads no clock", () => {
    expect(code).not.toMatch(/\bfetch\s*\(/);
    expect(code).not.toMatch(/\bDate\.now\s*\(/);
    expect(code).not.toMatch(/new Date\s*\(/);
  });
});

describe("accountingDateFor — SA103S box 7", () => {
  const wholeYear: FilingTradingPeriod = {
    startedInYear: false,
    ceasedInYear: false,
  };

  it("uses the tax year end for a business that traded all year", () => {
    // Aaron, 5 Aug 2026: "fill it automatically as 05/04/2026. On the cash basis
    // with tax-year reporting it's 5 April for these returns (31 March to 5 April
    // are treated the same), so no need to ask the subcontractor."
    expect(accountingDateFor(wholeYear, SA103S_TAX_YEAR_END)).toBe(
      "2026-04-05",
    );
  });

  it("uses the final date of trading when the business ceased in the year", () => {
    // His wrinkle, and the whole reason this is a function rather than a
    // constant: "if 6Q is ever answered 'Yes', box 7 should show the final date
    // of trading (the box 6 date) instead of 5 April." Printing 5 April for a
    // business that stopped in November is a wrong date that renders perfectly.
    expect(
      accountingDateFor(
        { startedInYear: false, ceasedInYear: true, ceaseDate: "2025-11-14" },
        SA103S_TAX_YEAR_END,
      ),
    ).toBe("2025-11-14");
  });

  it("is unaffected by a mid-year start", () => {
    // Starting mid-year does not change the date the accounts are made up TO.
    expect(
      accountingDateFor(
        { startedInYear: true, startDate: "2025-09-01", ceasedInYear: false },
        SA103S_TAX_YEAR_END,
      ),
    ).toBe("2026-04-05");
  });

  it("falls back to the tax year end if a cease date is somehow absent", () => {
    // Belt and braces: the type makes ceaseDate present iff ceasedInYear, and the
    // route enforces it. Never return undefined into a date comb — that would
    // throw at draw time on an otherwise valid return.
    expect(
      accountingDateFor(
        { startedInYear: false, ceasedInYear: true },
        SA103S_TAX_YEAR_END,
      ),
    ).toBe("2026-04-05");
  });

  it("is what the prepared return carries", () => {
    expect(printedSa100(prepareSa103sReturn(fixture())).accountingDate).toBe(
      "2026-04-05",
    );
  });
});

describe("unsupportedSupplementaryPages — the TR2 stop condition", () => {
  // Aaron, 6 Aug 2026, overruling the blanket "No" that shipped in PR #213: "We
  // need to ask the client and anything other than a no at this stage we cannot
  // proceed. (We can add these later)." So this predicate decides whether a
  // return can be produced AT ALL — it is not a warning.
  const onlySelfEmployed: FilingSupplementaryPages = {
    employment: false,
    selfEmployment: true,
    partnership: false,
    ukProperty: false,
    foreign: false,
    trusts: false,
    capitalGains: false,
    residence: false,
    additionalInformation: false,
  };

  it("supports the one answer set this flow can actually file", () => {
    // Self-employment yes, everything else no. The SA100 + SA103S pack we
    // generate is exactly this return and no other.
    expect(unsupportedSupplementaryPages(onlySelfEmployed)).toEqual([]);
  });

  it("names the question when a subbie also has a PAYE job", () => {
    // The hazard the shipped constant's own comment recorded: a subbie with a
    // PAYE job alongside CIS work truthfully answers YES to Q1 and needs SA102
    // pages this flow does not produce. Under the blanket "No" we printed a
    // false declaration on a return they sign, and it rendered perfectly.
    expect(
      unsupportedSupplementaryPages({ ...onlySelfEmployed, employment: true }),
    ).toEqual(["Employment"]);
  });

  it("names every blocking question, not just the first", () => {
    // The customer-facing explanation lists what is missing, so a subbie with
    // two problems is told about both rather than sent round the loop twice.
    expect(
      unsupportedSupplementaryPages({
        ...onlySelfEmployed,
        ukProperty: true,
        capitalGains: true,
      }),
    ).toEqual(["UK property", "Capital Gains Tax summary"]);
  });

  // The KEYS are what we record; the labels are what the customer reads. They
  // come from one filter so they cannot disagree about which questions blocked
  // a return — a count grouped by label would silently re-bucket itself the
  // moment HMRC (or we) reword a question, destroying the build-priority
  // signal the whole tr2_refusals table exists to produce.
  it("reports the same blocking questions as stable keys", () => {
    const blocked = {
      ...onlySelfEmployed,
      ukProperty: true,
      capitalGains: true,
    };
    expect(unsupportedSupplementaryPageKeys(blocked)).toEqual([
      "ukProperty",
      "capitalGains",
    ]);
    // Same count, same order, same questions — just the other projection.
    expect(unsupportedSupplementaryPageKeys(blocked)).toHaveLength(
      unsupportedSupplementaryPages(blocked).length,
    );
  });

  it("reports no keys for the one answer set we can file", () => {
    expect(unsupportedSupplementaryPageKeys(onlySelfEmployed)).toEqual([]);
  });

  it("blocks a return that denies self-employment", () => {
    // Q2 is the one question this flow needs answered YES: the pack encloses an
    // SA103S, so a "No" means the subbie is on the wrong route entirely. Left
    // unchecked we would enclose self-employment pages for someone who just
    // told us they were not self-employed.
    expect(
      unsupportedSupplementaryPages({
        ...onlySelfEmployed,
        selfEmployment: false,
      }),
    ).toEqual(["Self-employment"]);
  });
});

describe("prepareSa103sReturn — handwritten identifiers", () => {
  // Aaron, 5 Aug 2026: "These need to be collected from the subcontractor and printed, or if
  // you intend them to be hand-written, the cover page needs to say so explicitly." This is
  // that second route: we print the arithmetic, the subbie writes in what only they know.
  function handwritten(): Sa103sReturnInput {
    return {
      figures: {
        turnover: 37_956,
        totalAllowableExpenses: 6_180,
        cisDeducted: 7_592,
        capitalAllowances: 0,
        zeroEmissionCarAllowance: 0,
        otherBusinessIncome: 0,
      },
      personal: {
        identifiers: "handwritten",
        region: "rest_of_uk",
        fullName: "Jordan Reyes",
        businessDescription: "Plumber",
        taxYear: "2025-26",
      },
    };
  }

  it("prints the figures exactly as the printed route does", () => {
    // THE POINT OF THE MODE: only the identity changes. If the arithmetic differed between the
    // two routes we would have two engines, which is how a figure drifts unnoticed.
    const prepared = prepareSa103sReturn(handwritten());
    expect(box(prepared, "9")?.value).toBe(37_956);
    expect(box(prepared, "20")?.value).toBe(6_180);
    expect(box(prepared, "21")?.value).toBe(31_776);
    expect(box(prepared, "28")?.value).toBe(31_776);
    expect(box(prepared, "31")?.value).toBe(31_776);
    expect(box(prepared, "38")?.value).toBe(7_592);
  });

  it("carries the name, trade and tax year, which we do know", () => {
    // Without a name on both documents the SA103S reaches HMRC unattributed, so the parts we
    // legitimately know are still printed. The mode is about identifiers, not about printing
    // nothing.
    const { sa100 } = prepareSa103sReturn(handwritten());
    expect(sa100.fullName).toBe("Jordan Reyes");
    expect(sa100.businessDescription).toBe("Plumber");
    expect(sa100.taxYear).toBe("2025-26");
    expect(sa100.sa103sEnclosed).toBe(true);
  });

  it("carries no identifier of any kind", () => {
    // THE LOAD-BEARING ASSERTION. The bug this mode exists to prevent is a return that renders
    // perfectly while carrying SOMEONE ELSE'S identity — exactly what the 4 Aug review copy
    // did, printing Andrew Bain's figures onto the staging sample's UTR 1234567890, NI
    // QQ123456C and Example Bank plc account. An ABSENT key is the only safe state: the PDF
    // filler's "absent ⇒ skip" branch then leaves those boxes untouched, whereas an empty
    // string would draw nothing while still type-checking as a printed return.
    const { sa100 } = prepareSa103sReturn(handwritten());
    for (const key of [
      "utr",
      "nino",
      "dateOfBirth",
      "address",
      "businessPostcode",
      "bankDetails",
      "trading",
      "accountingDate",
    ]) {
      expect(sa100).not.toHaveProperty(key);
    }
  });

  it("tells the subbie on the cover sheet exactly what to write in", () => {
    // Aaron's condition, verbatim: "the cover page needs to say so explicitly". A pack of
    // half-blank HMRC forms with no instruction sheet is worse than no pack — on-screen copy is
    // gone the moment the tab closes and HMRC's own guidance sheet is dropped from the PDF, so
    // this list is the only instruction that travels with the paper.
    const checklist = postChecklistFor("handwritten").join(" ").toLowerCase();
    for (const needed of [
      "utr",
      "national insurance",
      "date of birth",
      "address",
      "sort code",
    ]) {
      expect(checklist).toContain(needed);
    }
  });

  it("warns that a Yes on TR2 means the pack is not enough", () => {
    // Aaron, 6 Aug 2026: "We need to ask the client and anything other than a no at this stage
    // we cannot proceed." On this route the subbie answers TR2 themselves, so the check cannot
    // live in the route — the cover sheet has to carry it, or they post a return missing the
    // supplementary pages a Yes requires.
    const checklist = postChecklistFor("handwritten").join(" ");
    expect(checklist).toContain("TR 2");
    expect(checklist.toLowerCase()).toContain("before you post");
  });

  it("does not tell the printed route to fill anything in by hand", () => {
    // The two checklists must not bleed into each other: telling someone whose UTR is already
    // printed to write their UTR in sends them hunting for a blank box that isn't there.
    const printed = postChecklistFor("printed").join(" ").toLowerCase();
    expect(printed).not.toContain("in black ink");
    expect(printed).toContain("sign the declaration");
  });

  it("leaves the HTML aid free of empty identifier rows", () => {
    // renderPreparedReturnHtml lists UTR and NI as <dt>/<dd> pairs. Rendering them empty would
    // show the subbie a return that looks like it lost their details.
    const html = renderPreparedReturnHtml(prepareSa103sReturn(handwritten()));
    expect(html).toContain("Jordan Reyes");
    expect(html).not.toContain("Unique Taxpayer Reference");
    expect(html).toContain("Box 9");
  });

  it("is deterministic — same input, same output", () => {
    expect(prepareSa103sReturn(handwritten())).toEqual(
      prepareSa103sReturn(handwritten()),
    );
  });
});

/**
 * THE CASH-BASIS INVARIANT — Aaron, 7 Aug 2026: "we should use the cash basis for
 * everyone", so "box 8 on the SA103S must be left unticked (ticking it declares
 * traditional accounting — unticked is cash basis), and the capital allowances boxes
 * 23 to 25.2 and the balancing charges box 26 all stay empty."
 *
 * Every one of those requirements was already met before this suite existed — BY
 * OMISSION, because SA103S_BOX_MAP does not list those boxes. That is exactly why the
 * tests are worth writing: nothing stated the rule, so nothing would have caught a
 * future change that added one of those boxes and silently altered a signed
 * declaration while every figure still reconciled.
 *
 * Asserted on the DERIVED RETURN, never on the map's literal contents: a value can
 * only be printed if it reaches `PreparedReturn.sa103s`.
 */
describe("prepareSa103sReturn — the cash basis is asserted, not assumed", () => {
  it("declares the cash basis and nothing else", () => {
    expect(SA103S_ACCOUNTING_BASIS).toBe("cash");
  });

  /**
   * The figure sets a subbie could realistically produce, chosen to exercise every
   * branch that decides which boxes appear at all — boxes 28/31 drop out when the net
   * profit is not positive, so a loss-making return has a genuinely different box list
   * from a profitable one and needs checking separately.
   */
  const shapes: readonly {
    name: string;
    figures: {
      turnover: number;
      totalAllowableExpenses: number;
      cisDeducted: number;
      capitalAllowances: number;
      zeroEmissionCarAllowance: number;
      otherBusinessIncome: number;
    };
  }[] = [
    {
      name: "a healthy profit",
      figures: {
        turnover: 42_000,
        totalAllowableExpenses: 9_000,
        cisDeducted: 8_400,
        capitalAllowances: 0,
        zeroEmissionCarAllowance: 0,
        otherBusinessIncome: 0,
      },
    },
    {
      name: "a nil profit",
      figures: {
        turnover: 20_000,
        totalAllowableExpenses: 20_000,
        cisDeducted: 4_000,
        capitalAllowances: 0,
        zeroEmissionCarAllowance: 0,
        otherBusinessIncome: 0,
      },
    },
    {
      name: "a loss (boxes 28/31 drop out)",
      figures: {
        turnover: 12_000,
        totalAllowableExpenses: 18_000,
        cisDeducted: 2_400,
        capitalAllowances: 0,
        zeroEmissionCarAllowance: 0,
        otherBusinessIncome: 0,
      },
    },
    {
      name: "no expenses at all",
      figures: {
        turnover: 30_000,
        totalAllowableExpenses: 0,
        cisDeducted: 6_000,
        capitalAllowances: 0,
        zeroEmissionCarAllowance: 0,
        otherBusinessIncome: 0,
      },
    },
    {
      name: "just under the short-form turnover limit",
      figures: {
        turnover: 89_999,
        totalAllowableExpenses: 12_345,
        cisDeducted: 17_999,
        capitalAllowances: 0,
        zeroEmissionCarAllowance: 0,
        otherBusinessIncome: 0,
      },
    },
  ];

  it.each(shapes)(
    "never populates a cash-basis-empty box — $name",
    ({ figures }) => {
      const prepared = prepareSa103sReturn(fixture({ figures }));
      const printedBoxes = prepared.sa103s.map((b) => b.box);

      for (const forbidden of SA103S_CASH_BASIS_EMPTY_BOXES) {
        expect(printedBoxes).not.toContain(forbidden);
      }
    },
  );

  it("populates only boxes 9, 20, 21, 28, 31 and 38 — the whole set for a return with no vehicle claim", () => {
    // The positive half of the assertion above. Without it, a change that stopped
    // printing EVERY box would pass the "no forbidden box" tests vacuously — the
    // same vacuous-pass trap RECONCILIATION_LEAK_MARKERS has its own non-empty test
    // for.
    const prepared = prepareSa103sReturn(fixture());
    expect(prepared.sa103s.map((b) => b.box)).toEqual([
      "9",
      "20",
      "21",
      "28",
      "31",
      "38",
    ]);
  });

  it("lists a non-empty set of forbidden boxes, including box 8", () => {
    // Guards the guard: an emptied SA103S_CASH_BASIS_EMPTY_BOXES would make every
    // assertion above pass while checking nothing.
    expect(SA103S_CASH_BASIS_EMPTY_BOXES.length).toBeGreaterThan(0);
    expect(SA103S_CASH_BASIS_EMPTY_BOXES).toContain("8");
    // The capital-allowance block (minus box 25, which the car-on-actuals feature
    // legitimately populates — see config/hmrc-boxes.ts) and the balancing charge,
    // per Aaron's wording.
    for (const box of ["23", "24", "25.1", "25.2", "26"]) {
      expect(SA103S_CASH_BASIS_EMPTY_BOXES).toContain(box);
    }
  });

  it("THROWS if a forbidden box ever reaches the prepared return", async () => {
    // The fail-closed floor, and the only test here that proves the guard does
    // anything. Simulates the realistic future mistake: someone adds a
    // STILL-forbidden capital-allowance box to SA103S_BOX_MAP (box 23, AIA — cars
    // never qualify for it) and wires it to an existing value, without ever adding
    // a real box-23 term to computeSa103sBoxes. Box 25 is deliberately NOT used
    // here any more: it left SA103S_CASH_BASIS_EMPTY_BOXES together with the
    // car-on-actuals feature, so it is now a legitimate box, not an example of a
    // forbidden one.
    vi.resetModules();
    vi.doMock("@/config/hmrc-boxes", async () => {
      const actual = await vi.importActual<
        typeof import("@/config/hmrc-boxes")
      >("@/config/hmrc-boxes");
      return {
        ...actual,
        SA103S_BOX_MAP: [
          ...actual.SA103S_BOX_MAP,
          {
            box: "23",
            // Reuses an existing key so the value lookup resolves — the point is that
            // a REAL FIGURE reaches box 23, not that the map is malformed.
            key: "netProfit" as const,
            label: "Annual Investment Allowance",
            hint: "Should never be filled on the cash basis.",
          },
        ],
      };
    });
    onTestFinished(() => {
      vi.doUnmock("@/config/hmrc-boxes");
      vi.resetModules();
    });

    const { prepareSa103sReturn: prepare } = await import("./sa103s-return");
    expect(() => prepare(fixture())).toThrow(/cash-basis invariant violated/i);
    expect(() => prepare(fixture())).toThrow(/23/);
  });
});

/**
 * BOX 25 — "Other capital allowances", the car claimed on actual costs.
 *
 * The box only reaches the form through `Sa103sFigures.capitalAllowances`, and it is the
 * one capital-allowance box the cash basis permits (config/hmrc-boxes.ts). What is asserted
 * here is the pair of behaviours that keep the return reconciling with itself: the figure
 * appears when there is one, and the box is ABSENT rather than zeroed when there is not.
 */
describe("prepareSa103sReturn — box 25", () => {
  it("prints box 25 when a car carries an allowance", () => {
    const prepared = prepareSa103sReturn(
      fixture({
        figures: {
          turnover: 42_000,
          totalAllowableExpenses: 9_000,
          cisDeducted: 8_400,
          capitalAllowances: 1_200,
          zeroEmissionCarAllowance: 0,
          otherBusinessIncome: 0,
        },
      }),
    );
    expect(box(prepared, "25")?.value).toBe(1_200);
    // And box 28 is reduced by it — the two are inseparable, which is the whole
    // reason a silently-omitted box 25 would be worse than refusing to print.
    expect(box(prepared, "21")?.value).toBe(33_000);
    expect(box(prepared, "28")?.value).toBe(31_800);
  });

  it("omits box 25 entirely when there is no allowance", () => {
    // Absent, not zero: a printed 0 is a positive assertion the subbie never made.
    const prepared = prepareSa103sReturn(fixture());
    expect(box(prepared, "25")).toBeUndefined();
  });

  it("sits between boxes 21 and 28, the form's own reading order", () => {
    const prepared = prepareSa103sReturn(
      fixture({
        figures: {
          turnover: 42_000,
          totalAllowableExpenses: 9_000,
          cisDeducted: 8_400,
          capitalAllowances: 1_200,
          zeroEmissionCarAllowance: 0,
          otherBusinessIncome: 0,
        },
      }),
    );
    expect(prepared.sa103s.map((b) => b.box)).toEqual([
      "9",
      "20",
      "21",
      "25",
      "28",
      "31",
      "38",
    ]);
  });
});

/**
 * THE LAYOUT INVARIANT — a box whose COORDINATES are not signed off is never printed, and a
 * return carrying a value for one is REFUSED rather than quietly shipped without it.
 *
 * ALL OR NOTHING is the point. Dropping box 25 while box 28 still subtracts it produces a
 * form that does not reconcile against itself: HMRC would read a net business profit £1,200
 * below the box 21 the same page shows, with nothing on the page to explain the difference.
 * Refusing is loud; the alternative is a wrong-looking return the subbie signs.
 */
describe("prepareSa103sReturn — the layout invariant", () => {
  const withCar = fixture({
    figures: {
      turnover: 42_000,
      totalAllowableExpenses: 9_000,
      cisDeducted: 8_400,
      capitalAllowances: 1_200,
      zeroEmissionCarAllowance: 0,
      otherBusinessIncome: 0,
    },
  });

  it("REFUSES rather than printing an allowance whose box is not signed off", () => {
    expect(() =>
      prepareSa103sReturn({ ...withCar, signedOffBoxes: [] }),
    ).toThrow(/layout invariant violated/i);
    expect(() =>
      prepareSa103sReturn({ ...withCar, signedOffBoxes: [] }),
    ).toThrow(/box 25/);
  });

  it("names box 25 specifically when it is the only box missing its coordinates", () => {
    // The realistic rollback: every other box stays signed off and box 25 alone is
    // pulled from the list. The refusal must still fire, and must name the box a
    // human would look for on the form.
    const withoutBox25 = SA103S_LAYOUT_SIGNED_OFF_BOXES.filter(
      (key) => key !== "capitalAllowances",
    );
    expect(() =>
      prepareSa103sReturn({ ...withCar, signedOffBoxes: withoutBox25 }),
    ).toThrow(/box 25/);
  });

  it("prepares normally when the box IS signed off — box 25 ships in the list", () => {
    // The guard must not be firing on the shipped configuration, which is what makes
    // the two tests above meaningful rather than vacuous.
    expect(SA103S_LAYOUT_SIGNED_OFF_BOXES).toContain("capitalAllowances");
    expect(() => prepareSa103sReturn(withCar)).not.toThrow();
  });

  it("does not refuse for a box that carries no value", () => {
    // Box 25 is absent from a no-car return, so pulling it from the signed-off list is
    // harmless there: nothing is omitted and nothing subtracts it. The refusal is about
    // VALUES that cannot be placed, not about boxes that exist.
    //
    // THE ROLLBACK SHAPE, deliberately, and not `signedOffBoxes: []`. An empty list
    // leaves boxes 9/20/21/28/31/38 unsigned as well, so it throws for a reason that has
    // nothing to do with box 25 — which would make this test assert the OPPOSITE of its
    // own name while staying green.
    expect(() =>
      prepareSa103sReturn({
        ...fixture(), // no capital allowance, so box 25 never reaches the return
        signedOffBoxes: SA103S_LAYOUT_SIGNED_OFF_BOXES.filter(
          (key) => key !== "capitalAllowances",
        ),
      }),
    ).not.toThrow();
  });
});

/**
 * SA110 IS COMPUTED FROM BOX 31, NOT BOX 21 — the same box-21/28/31 identity
 * break as recompute.ts's tax calculation (CRITICAL, whole-branch review).
 * `SA110_BOXES_SIGNED_OFF` is false today, so nothing reaches a customer with
 * this figure yet — but the pages are BUILT and gated, not absent, so a wrong
 * figure here would print the day that gate opens, in the same envelope as an
 * SA103S box 31 that already carries the allowance.
 */
describe("prepareSa103sReturn — SA110 tax calculation uses box 31", () => {
  it("taxes the POST-ALLOWANCE profit, not box 21", () => {
    const withCar = prepareSa103sReturn(
      fixture({
        figures: {
          turnover: 42_000,
          totalAllowableExpenses: 9_000,
          cisDeducted: 8_400,
          capitalAllowances: 1_200,
          zeroEmissionCarAllowance: 0,
          otherBusinessIncome: 0,
        },
      }),
    );
    const withoutCar = prepareSa103sReturn(fixture());

    // Box 21 is identical (£33,000) in both cases — only box 28/31 differ, by
    // the £1,200 allowance. If SA110 were still built from box21, the two
    // would produce the SAME tax despite a £1,200 difference in taxable profit.
    expect(box(withCar, "21")?.value).toBe(box(withoutCar, "21")?.value);
    expect(box(withCar, "28")?.value).toBe(31_800);

    // £1,200 less taxable profit at 20% income tax + 6% Class 4 NIC (both
    // £33,000 and £31,800 sit in the basic-rate/main-NIC band) is exactly
    // £312.00 less combined tax.
    expect(withoutCar.sa110.totalTaxDue - withCar.sa110.totalTaxDue).toBe(312);
  });

  it("floors at nil rather than taxing a negative profit, when the allowance wipes it out", () => {
    const wiped = prepareSa103sReturn(
      fixture({
        figures: {
          turnover: 42_000,
          totalAllowableExpenses: 9_000,
          cisDeducted: 8_400,
          capitalAllowances: 33_000, // >= box21, so box28/31 are null
          zeroEmissionCarAllowance: 0,
          otherBusinessIncome: 0,
        },
      }),
    );
    expect(box(wiped, "28")).toBeUndefined();
    expect(wiped.sa110.incomeTax).toBe(0);
    expect(wiped.sa110.class4Nic).toBe(0);
    expect(Number.isNaN(wiped.sa110.totalTaxDue)).toBe(false);
  });
});

describe("the refusal message for a return we cannot prepare", () => {
  const message = () =>
    unsupportedSupplementaryPagesMessage(["1. Employment", "4. UK property"]);

  it("uses Aaron's reviewed wording", () => {
    // Verbatim from his reply of 2026-08-18, which is the copy he signed off for
    // this dead end. Both sentences are load-bearing: the first says the service
    // does not cover it (rather than that we cannot help at all), and the second
    // offers a manual route WITHOUT promising one.
    expect(message()).toContain(
      "needs some additional information that our standard CIS service doesn't currently cover",
    );
    expect(message()).toContain(
      "We may still be able to help you complete your return manually",
    );
    expect(message()).toContain(
      "we'll review what's needed and confirm whether we can help",
    );
  });

  it("promises nothing about price, because that is not Aaron's to give", () => {
    // His 2026-08-10 aside — "we offer to prepare for free if they wait while we
    // build the segment" — was a suggestion in passing, and the copy he actually
    // reviewed sidesteps price entirely. A free preparation is a cost and a
    // promise, which makes it Rich's call. Until he makes it, this must not
    // imply one.
    expect(message()).not.toMatch(/free|no charge|at no cost|without charge/i);
  });

  it("commits only to REVIEWING, never to preparing the return", () => {
    // The distinction his wording turns on. "We may still be able to help" and
    // "confirm whether we can help" are conditional on purpose — he expects some
    // segments never to be built ("Flat no for; 3,5,6,7 and 8"), so a promise to
    // prepare would be one we could not keep for most people who read it.
    expect(message()).not.toMatch(/we will prepare|we'll prepare your return/i);
  });

  it("still names the answers that blocked it", () => {
    // His copy does not name them, and it needs to: "additional information"
    // alone leaves the subbie unable to tell us — or an accountant — what the
    // actual problem is.
    expect(message()).toContain("1. Employment");
    expect(message()).toContain("4. UK property");
  });

  it("still tells them not to change their answers", () => {
    // Predates the offer and outlives it. A softer refusal that dangles help is
    // exactly the screen that teaches people to answer No until the software
    // relents, and a wrong No is a false statement on a return they sign.
    expect(message()).toContain("they need to be true on the return you sign");
  });

  it("gives them a way to actually send their details", () => {
    // "Send us your details" is an instruction with no route in his wording.
    expect(message()).toMatch(/@/);
  });
});
