import { describe, expect, it } from "vitest";
import {
  specimenPreviewProposals,
  specimenProposals,
} from "./specimen-fixture";

describe("specimenPreviewProposals", () => {
  it("uses individual statement payments without changing specimen totals", () => {
    const preview = specimenPreviewProposals();
    const golden = specimenProposals();
    expect(preview.reduce((sum, p) => sum + p.group.totalPence, 0)).toBe(
      golden.reduce((sum, p) => sum + p.group.totalPence, 0),
    );
    for (const proposal of preview) {
      expect(proposal.group.lines.length).toBeGreaterThan(0);
      expect(
        proposal.group.lines.reduce((sum, line) => sum + line.moneyOutPence, 0),
      ).toBe(proposal.group.totalPence);
    }
    expect(
      preview
        .filter(
          (proposal) =>
            proposal.outcome.kind === "proposed" &&
            proposal.outcome.category === "materials",
        )
        .map((proposal) => [
          proposal.group.exampleDescription,
          proposal.group.lines.length,
        ]),
    ).toEqual([
      ["Travis Perkins", 12],
      ["Screwfix", 12],
    ]);
    expect(
      preview
        .filter((proposal) => proposal.group.merchantKey.startsWith("food"))
        .map((proposal) => [
          proposal.group.exampleDescription,
          proposal.group.lines.length,
        ]),
    ).toEqual([
      ["Tesco", 12],
      ["Greggs", 4],
      ["Subway", 1],
    ]);
  });
});
