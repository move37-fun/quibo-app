import { describe, expect, it } from "vitest";
import { asProposal, type CandidateLine } from "@/lib/expense-categorize/types";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { buildLedger, filterLedger, NO_LINE_EDITING } from "./ledger";
import { disposition, group, proposalFor } from "./test-fixtures";

const line = (
  date: string,
  description: string,
  moneyOutPence: number,
  sourceFileIndex?: number,
) => ({ date, description, moneyOutPence, sourceFileIndex }) as CandidateLine;

const SCREWFIX = group([
  line("2025-04-12", "SCREWFIX 402", 4820, 0),
  line("2025-06-02", "SCREWFIX 402", 31000, 1),
]);
const SHELL = {
  ...group([line("2025-05-19", "SHELL FULHAM 50%", 6200)]),
  merchantKey: "shell",
};

const proposals = new Map([
  ["screwfix", proposalFor(SCREWFIX)],
  ["shell", proposalFor(SHELL)],
]);

// A group with NO entry in `proposals`, exercising `unclassifiedLines`: it has
// never been classified, so `buildLedger` must still show its spend rather
// than silently drop it because no proposal exists to fall back to.
const COSTA = {
  ...group([
    line("2025-07-01", "COSTA COFFEE", 350),
    line("2025-07-15", "COSTA COFFEE", 400),
  ]),
  merchantKey: "costa",
};

describe("buildLedger", () => {
  it("shows a corrected merchant category on selected payments without reselecting unticked ones", () => {
    const merchant = {
      ...group([
        line("2025-04-12", "SHELL FUEL", 4_000),
        line("2025-05-12", "SHELL PERSONAL", 2_000),
        line("2025-06-12", "SHELL TOOLS", 1_000),
      ]),
      merchantKey: "shell-corrected",
    };
    const [selected, unticked, differentCategory] = dispositionKeys(
      merchant.lines,
    );
    const rows = buildLedger(
      [merchant],
      new Map([
        [
          merchant.merchantKey,
          asProposal({
            group: merchant,
            outcome: {
              kind: "proposed",
              category: "motor_and_fuel",
              confidence: "high",
              reason: "Fuel.",
            },
          }),
        ],
      ]),
      new Map([
        [
          selected,
          disposition({
            lineKey: selected,
            merchantKey: merchant.merchantKey,
            category: "motor_and_fuel",
          }),
        ],
        [
          unticked,
          disposition({
            lineKey: unticked,
            merchantKey: merchant.merchantKey,
            category: null,
          }),
        ],
        [
          differentCategory,
          disposition({
            lineKey: differentCategory,
            merchantKey: merchant.merchantKey,
            category: "tools_and_equipment",
          }),
        ],
      ]),
      {
        lineEditableMerchantKeys: new Set([merchant.merchantKey]),
        groupWorkShareByMerchantKey: new Map(),
        correctedCategoryByMerchantKey: new Map([
          [merchant.merchantKey, "materials"],
        ]),
      },
    );
    expect(rows.find((row) => row.lineKey === selected)?.category).toBe(
      "materials",
    );
    expect(rows.find((row) => row.lineKey === unticked)?.category).toBeNull();
    expect(
      rows.find((row) => row.lineKey === differentCategory)?.category,
    ).toBe("tools_and_equipment");
  });

  it("flattens every group into one list, newest payment first", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    expect(rows.map((r) => r.date)).toEqual([
      "2025-06-02",
      "2025-05-19",
      "2025-04-12",
    ]);
  });

  it("carries sourceFileIndex through so a row can open its statement", () => {
    const rows = buildLedger([SCREWFIX], proposals, new Map());
    expect(rows.find((r) => r.date === "2025-04-12")?.sourceFileIndex).toBe(0);
  });

  it("gives a line with no sourceFileIndex an explicit null, never undefined", () => {
    const rows = buildLedger([SHELL], proposals, new Map());
    expect(rows[0].sourceFileIndex).toBeNull();
  });

  it("still shows a group with no proposal, as unclassified rather than hidden", () => {
    // COSTA has no entry in `proposals`, so this exercises `unclassifiedLines`.
    const rows = buildLedger([COSTA], proposals, new Map());
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.category).toBeNull();
      expect(r.workUsePercent).toBe(100);
      expect(r.source).toBe("suggested");
    }
    // Neither COSTA line carries a sourceFileIndex: confirms the same `?? null`
    // normalisation applies on the no-proposal path, not only alongside a proposal.
    expect(rows.every((r) => r.sourceFileIndex === null)).toBe(true);
  });

  it("honours a disposition on an otherwise-unclassified group's line, leaving its sibling suggested", () => {
    const keys = dispositionKeys(COSTA.lines);
    const dispositions = new Map([
      [
        keys[0],
        disposition({
          lineKey: keys[0],
          merchantKey: "costa",
          category: "tools_and_equipment",
        }),
      ],
    ]);
    const rows = buildLedger([COSTA], proposals, dispositions);
    const decidedRow = rows.find((r) => r.lineKey === keys[0]);
    const siblingRow = rows.find((r) => r.lineKey === keys[1]);
    expect(decidedRow?.category).toBe("tools_and_equipment");
    expect(decidedRow?.source).toBe("line");
    expect(siblingRow?.category).toBeNull();
    expect(siblingRow?.source).toBe("suggested");
  });
});

/**
 * ⛔ WHAT THE LEDGER SHOWS MUST BE WHAT THE CLAIM USES, BECAUSE THE CUSTOMER
 * CAN POST IT BACK.
 *
 * `resolveGroupLines` gives a line with no disposition row `workUsePercent:
 * 100`, which means "we have no row", not "the customer said 100". The ledger
 * rendered that 100 and seeded its "Change this" control from it, so a subbie
 * who opened one row and pressed Save WITHOUT CHANGING ANYTHING posted 100 back
 * as a `decidedBy: "line"` row — and `reconcileGroupLines` deliberately EXEMPTS
 * a `"line"` row from the group-share cap. Six £100 payments under a 40%-private
 * apportionment became a £400 claim against the group path's £360.
 *
 * ⚠️ THE SHARE HERE IS 60/40, NEVER 50/50. A half-and-half split is invariant
 * under the work/private inversion this codebase has already been bitten by
 * twice, so it would pass against an implementation that had the two the wrong
 * way round.
 */
describe("buildLedger — the share it shows is the share the claim uses", () => {
  const EE = {
    ...group([
      line("2025-04-01", "EE MOBILE", 10000),
      line("2025-05-01", "EE MOBILE", 10000),
    ]),
    merchantKey: "ee",
  };
  const eeProposals = new Map([["ee", proposalFor(EE)]]);
  /** 60% work, i.e. the 40%-private apportionment already converted. */
  const SHARES = new Map([["ee", 60]]);
  const EDITABLE = new Set(["ee"]);

  it("shows an UNDECIDED line at the group's own share, not a bare 100", () => {
    const rows = buildLedger([EE], eeProposals, new Map(), {
      lineEditableMerchantKeys: EDITABLE,
      groupWorkShareByMerchantKey: SHARES,
    });
    for (const r of rows) {
      expect(r.workUsePercent).toBe(60);
      // ⚠️ AND IT IS STILL "suggested". A reconciled share does not turn a
      // suggestion into a decision — the provenance label must keep saying "We
      // suggested this", or the screen claims a decision nobody made.
      expect(r.source).toBe("suggested");
    }
  });

  it("caps a STALE bulk row down to the group's share", () => {
    // The swallowed-fan-out case: a `"bulk"` row still saying 100 while the
    // group answer has since been reduced to 60.
    const keys = dispositionKeys(EE.lines);
    const stale = new Map([
      [
        keys[0],
        disposition({
          lineKey: keys[0],
          merchantKey: "ee",
          category: "phone_and_internet",
          workUsePercent: 100,
          decidedBy: "bulk",
        }),
      ],
    ]);
    const rows = buildLedger([EE], eeProposals, stale, {
      lineEditableMerchantKeys: EDITABLE,
      groupWorkShareByMerchantKey: SHARES,
    });
    expect(rows.find((r) => r.lineKey === keys[0])?.workUsePercent).toBe(60);
  });

  it("leaves a LINE row alone in BOTH directions", () => {
    // 90 is above the group's 60 and must survive: the customer said this one
    // payment was 90% for work, later and more specifically than the group
    // answer. Capping it would be a silent under-claim.
    const keys = dispositionKeys(EE.lines);
    const edited = new Map([
      [
        keys[0],
        disposition({
          lineKey: keys[0],
          merchantKey: "ee",
          category: "phone_and_internet",
          workUsePercent: 90,
          decidedBy: "line",
        }),
      ],
      [
        keys[1],
        disposition({
          lineKey: keys[1],
          merchantKey: "ee",
          category: "phone_and_internet",
          workUsePercent: 25,
          decidedBy: "line",
        }),
      ],
    ]);
    const rows = buildLedger([EE], eeProposals, edited, {
      lineEditableMerchantKeys: EDITABLE,
      groupWorkShareByMerchantKey: SHARES,
    });
    expect(rows.find((r) => r.lineKey === keys[0])?.workUsePercent).toBe(90);
    expect(rows.find((r) => r.lineKey === keys[1])?.workUsePercent).toBe(25);
  });

  it("falls back to 100 for a group with no recorded share, unchanged from before", () => {
    // No group-level answer would have reduced this group's claim, so there is
    // nothing to cap against and the pre-existing behaviour stands.
    const rows = buildLedger([EE], eeProposals, new Map(), {
      lineEditableMerchantKeys: EDITABLE,
      groupWorkShareByMerchantKey: new Map(),
    });
    expect(rows.every((r) => r.workUsePercent === 100)).toBe(true);
  });

  /**
   * `groupWorkUsePercent` is what `PaymentInclusion` reads to restore a
   * re-ticked payment — it must keep reporting the group's TRUE current
   * share even once a row's OWN `workUsePercent` has frozen at a stale
   * excluded value, which is exactly what `reconciledWorkUsePercent` leaves
   * untouched for a `"line"` row (see that function's own doc).
   */
  it("keeps reporting the group's real share even once a row is excluded", () => {
    const keys = dispositionKeys(EE.lines);
    const excluded = new Map([
      [
        keys[0],
        disposition({
          lineKey: keys[0],
          merchantKey: "ee",
          category: null,
          workUsePercent: 0,
          decidedBy: "line",
        }),
      ],
    ]);
    const rows = buildLedger([EE], eeProposals, excluded, {
      lineEditableMerchantKeys: EDITABLE,
      groupWorkShareByMerchantKey: SHARES,
    });
    const excludedRow = rows.find((r) => r.lineKey === keys[0]);
    // The row's OWN figure is frozen at the excluded 0 — that is correct, it
    // is what the claim currently uses.
    expect(excludedRow?.workUsePercent).toBe(0);
    // But the group's real answer (60%) is still readable, for a control that
    // wants to restore this payment rather than guess.
    expect(excludedRow?.groupWorkUsePercent).toBe(60);
  });

  it("defaults groupWorkUsePercent to 100 for a group with no recorded share", () => {
    const rows = buildLedger([EE], eeProposals, new Map(), {
      lineEditableMerchantKeys: EDITABLE,
      groupWorkShareByMerchantKey: new Map(),
    });
    expect(rows.every((r) => r.groupWorkUsePercent === 100)).toBe(true);
  });
});

describe("filterLedger", () => {
  const decided = () => {
    const keys = dispositionKeys(SCREWFIX.lines);
    return new Map([
      [keys[0], disposition({ lineKey: keys[0], category: null })],
    ]);
  };

  it("needsYou returns exactly the rows with source 'suggested'", () => {
    const rows = buildLedger([SCREWFIX], proposals, decided());
    const got = filterLedger(rows, { needsYou: true });
    expect(got).toHaveLength(1);
    expect(got[0].date).toBe("2025-06-02");
  });

  it("notClaimed returns the rows whose category is null AND decided", () => {
    const rows = buildLedger([SCREWFIX], proposals, decided());
    const got = filterLedger(rows, { notClaimed: true });
    expect(got).toHaveLength(1);
    expect(got[0].date).toBe("2025-04-12");
  });

  it("notClaimed excludes an outstanding suggested null-category row, keeping only the genuinely excluded one", () => {
    // An `unplaceable` proposal gives a "suggested" row with a null category:
    // outstanding ("we cannot say and nor have you"), not excluded. A filter
    // that checked `category === null` alone, with no `source` clause, would
    // wrongly return this row too.
    const mystery = {
      ...group([line("2025-08-01", "MYSTERY MERCHANT", 500)]),
      merchantKey: "mystery",
    };
    const unplaceable = asProposal({
      group: mystery,
      outcome: { kind: "unplaceable", reason: "Can't tell what this is." },
    });
    const rows = buildLedger(
      [SCREWFIX, mystery],
      new Map([...proposals, ["mystery", unplaceable]]),
      decided(),
    );
    const got = filterLedger(rows, { notClaimed: true });
    expect(got.map((r) => r.date)).toEqual(["2025-04-12"]);
  });

  it("search matches the raw narrative, case-insensitively", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    expect(filterLedger(rows, { search: "shell" })).toHaveLength(1);
    expect(filterLedger(rows, { search: "SHELL" })).toHaveLength(1);
  });

  it("filters to any merchant behind an aggregate confirmation total", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    const got = filterLedger(rows, { merchantKeys: ["shell"] });
    expect(got).toHaveLength(1);
    expect(got[0].merchantKey).toBe("shell");
  });

  it("filters to the exact lines behind an aggregate confirmation total", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    const got = filterLedger(rows, { lineKeys: [rows[1].lineKey] });
    expect(got).toEqual([rows[1]]);
  });

  it("treats the search term as LITERAL text, never as a pattern", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    // "%" must match the literal % in "SHELL FULHAM 50%", and match nothing else.
    expect(filterLedger(rows, { search: "%" })).toHaveLength(1);
    // A wildcard must match literally too, so it finds nothing here.
    expect(filterLedger(rows, { search: "*" })).toHaveLength(0);
  });

  it("month filters on the statement date, not on when it was decided", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, decided());
    // The April row was DECIDED in September 2026 by the fixture's decidedAt.
    expect(filterLedger(rows, { month: "2025-04" })).toHaveLength(1);
    expect(filterLedger(rows, { month: "2026-09" })).toHaveLength(0);
  });

  it("combines filters as AND, so two chips narrow rather than widen", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    expect(
      filterLedger(rows, { merchantKey: "screwfix", month: "2025-06" }),
    ).toHaveLength(1);
    expect(
      filterLedger(rows, { merchantKey: "shell", month: "2025-06" }),
    ).toHaveLength(0);
  });
});

/**
 * K1 at the LEDGER end. The route 409s exactly these lines; this is the other
 * half of the same rule, so a subbie sees a reason rather than a dead button.
 */
describe("buildLedger — which payments may be corrected on their own", () => {
  it("offers no control, and says why, for a merchant never classified", () => {
    const rows = buildLedger([COSTA], proposals, new Map(), NO_LINE_EDITING);
    expect(rows.every((r) => r.notEditableReason === "not_classified")).toBe(
      true,
    );
  });

  /**
   * ⛔ THE GROUP IS `proposed`, which is what the first version keyed on, and
   * it is still not line-editable: `applyAnswers` `continue`s before its
   * disposition path (a decline, a mileage-lock refusal, a use-of-home
   * refusal). The set it reports is the only thing that knows.
   */
  it("declines a proposed group applyAnswers did NOT reach the line path for", () => {
    const rows = buildLedger([SCREWFIX], proposals, new Map(), NO_LINE_EDITING);
    expect(
      rows.every((r) => r.notEditableReason === "decided_as_a_whole"),
    ).toBe(true);
  });

  it("offers the control for a group applyAnswers reports as line-editable", () => {
    const rows = buildLedger([SCREWFIX], proposals, new Map(), {
      lineEditableMerchantKeys: new Set(["screwfix"]),
      groupWorkShareByMerchantKey: new Map(),
    });
    expect(rows.every((r) => r.notEditableReason === null)).toBe(true);
  });

  // ⚠️ THE DEFAULT DECLINES. A caller that cannot say which groups are
  // line-editable must not offer a control on any of them.
  it("declines everything when the caller supplies no set at all", () => {
    const rows = buildLedger([SCREWFIX], proposals, new Map());
    expect(rows.every((r) => r.notEditableReason !== null)).toBe(true);
  });
});
