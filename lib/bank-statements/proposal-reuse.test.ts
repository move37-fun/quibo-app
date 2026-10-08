import { describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import { reusableProposalIds } from "./proposal-reuse";
import type { ProposalRecord } from "./proposal-store";

const group: MerchantGroup = {
  merchantKey: "screwfix",
  exampleDescription: "Screwfix",
  totalPence: 4000,
  lines: [
    {
      date: "2025-04-10",
      description: "Screwfix",
      moneyOutPence: 1000,
      sourceFileIndex: 1,
    },
    {
      date: "2025-04-20",
      description: "Screwfix",
      moneyOutPence: 3000,
      sourceFileIndex: 2,
    },
  ],
};
const row: ProposalRecord = {
  id: "proposal-1",
  batchId: "old",
  leadId: "lead",
  taxYear: "2025/26",
  merchantKey: "screwfix",
  outcome: "proposed",
  category: "tools_and_equipment",
  confidence: "high",
  reason: "Tools.",
  matched: null,
  model: "original",
  usage: null,
  proposedAt: "2026-10-01",
  proposedBy: null,
};

describe("reusable merchant proposals", () => {
  it("reuses the latest valid proposal despite source indexes shifting", () => {
    const current = {
      ...group,
      lines: group.lines.map((line) => ({ ...line, sourceFileIndex: 0 })),
    };
    expect(
      reusableProposalIds(
        [group],
        [current],
        [row, { ...row, id: "correction", seq: 2, proposedBy: "admin" }],
      ),
    ).toEqual(["correction"]);
  });

  it("recategorises a merchant when one of its payments is removed", () => {
    expect(
      reusableProposalIds(
        [group],
        [{ ...group, totalPence: 1000, lines: [group.lines[0]] }],
        [row],
      ),
    ).toEqual([]);
  });

  it("checks payment details rather than only merchant names and totals", () => {
    const changed = {
      ...group,
      lines: group.lines.map((line) => ({ ...line, date: "2025-04-11" })),
    };
    expect(reusableProposalIds([group], [changed], [row])).toEqual([]);
  });

  it("does not carry a removed merchant or an invalid latest outcome forward", () => {
    expect(reusableProposalIds([group], [], [row])).toEqual([]);
    expect(
      reusableProposalIds(
        [group],
        [group],
        [
          row,
          { ...row, id: "invalid", category: null, proposedAt: "2026-10-02" },
        ],
      ),
    ).toEqual([]);
  });
});
