/**
 * Shared test fixtures for the dispositions pipeline (resolve, claims, and
 * later the ledger). Extracted from resolve.test.ts so a second suite building
 * the same merchant group, proposal and disposition shapes cannot drift from
 * the first — both `resolve.test.ts` and `claims.test.ts` import from here.
 */
import type {
  CandidateLine,
  MerchantGroup,
} from "@/lib/expense-categorize/types";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import type { Disposition } from "./store";

export const line = (
  date: string,
  description: string,
  moneyOutPence: number,
) => ({ date, description, moneyOutPence }) as CandidateLine;

/** Three Screwfix payments, the middle one of which the subbie will correct. */
export const group = (lines: readonly CandidateLine[]): MerchantGroup => ({
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX 402",
  lines,
  totalPence: lines.reduce((t, l) => t + l.moneyOutPence, 0),
});

export const proposalFor = (g: MerchantGroup): Proposal =>
  asProposal({
    group: g,
    outcome: {
      kind: "proposed",
      category: "materials",
      confidence: "high",
      reason: "Builders' merchant.",
    },
  });

export const disposition = (over: Partial<Disposition> = {}): Disposition => ({
  lineKey: "unset",
  merchantKey: "screwfix",
  category: "other",
  workUsePercent: 100,
  exclusionReason: null,
  decidedBy: "line",
  decidedAt: "2026-09-16T00:00:00.000Z",
  ...over,
});

export const THREE = [
  line("2025-04-12", "SCREWFIX 402", 4820),
  line("2025-05-19", "SCREWFIX 402", 1200),
  line("2025-06-02", "SCREWFIX 402", 31000),
];
