import { describe, expect, it } from "vitest";
import type {
  CandidateLine,
  MerchantGroup,
} from "@/lib/expense-categorize/types";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { resolveGroupLines } from "./resolve";
import type { Disposition } from "./store";

const line = (date: string, description: string, moneyOutPence: number) =>
  ({ date, description, moneyOutPence }) as CandidateLine;

/** Three Screwfix payments, the middle one of which the subbie will correct. */
const group = (lines: readonly CandidateLine[]): MerchantGroup => ({
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX 402",
  lines,
  totalPence: lines.reduce((t, l) => t + l.moneyOutPence, 0),
});

const proposalFor = (g: MerchantGroup): Proposal =>
  asProposal({
    group: g,
    outcome: {
      kind: "proposed",
      category: "materials",
      confidence: "high",
      reason: "Builders' merchant.",
    },
  });

const disposition = (over: Partial<Disposition> = {}): Disposition => ({
  lineKey: "unset",
  merchantKey: "screwfix",
  category: "other",
  workUsePercent: 100,
  exclusionReason: null,
  decidedBy: "line",
  decidedAt: "2026-09-16T00:00:00.000Z",
  ...over,
});

const THREE = [
  line("2025-04-12", "SCREWFIX 402", 4820),
  line("2025-05-19", "SCREWFIX 402", 1200),
  line("2025-06-02", "SCREWFIX 402", 31000),
];

describe("resolveGroupLines", () => {
  it("falls back to the proposal for a line with no disposition, marked as ours not theirs", () => {
    const g = group(THREE);
    const got = resolveGroupLines(g, proposalFor(g), new Map());
    expect(got).toHaveLength(3);
    for (const r of got) {
      expect(r.category).toBe("materials");
      expect(r.source).toBe("suggested");
      expect(r.decided).toBe(false);
    }
  });

  it("uses the disposition where one exists", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const got = resolveGroupLines(
      g,
      proposalFor(g),
      new Map([
        [keys[1], disposition({ lineKey: keys[1], category: "other" })],
      ]),
    );
    expect(got[1].category).toBe("other");
    expect(got[1].source).toBe("line");
    expect(got[1].decided).toBe(true);
  });

  it("leaves the other lines in a group alone when ONE is corrected", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const got = resolveGroupLines(
      g,
      proposalFor(g),
      new Map([
        [keys[1], disposition({ lineKey: keys[1], category: "other" })],
      ]),
    );
    expect(got[0].source).toBe("suggested");
    expect(got[0].category).toBe("materials");
    expect(got[2].source).toBe("suggested");
    expect(got[2].category).toBe("materials");
  });

  it("carries a NULL category through as a decision, not as an absence", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const got = resolveGroupLines(
      g,
      proposalFor(g),
      new Map([[keys[0], disposition({ lineKey: keys[0], category: null })]]),
    );
    expect(got[0].category).toBeNull();
    expect(got[0].decided).toBe(true);
  });

  it("gives two identical payments independent resolutions", () => {
    const dup = line("2025-04-12", "SCREWFIX 402", 4820);
    const g = group([dup, dup]);
    const keys = dispositionKeys(g.lines);
    const got = resolveGroupLines(
      g,
      proposalFor(g),
      new Map([[keys[1], disposition({ lineKey: keys[1], category: null })]]),
    );
    expect(got[0].decided).toBe(false);
    expect(got[1].decided).toBe(true);
  });

  it("resolves an UNPLACEABLE proposal to null and undecided, not to excluded", () => {
    const g = group(THREE);
    const unplaceable = asProposal({
      group: g,
      outcome: { kind: "unplaceable", reason: "We can't tell what this is." },
    });
    const got = resolveGroupLines(g, unplaceable, new Map());
    expect(got[0].category).toBeNull();
    expect(got[0].decided).toBe(false);
  });
});
