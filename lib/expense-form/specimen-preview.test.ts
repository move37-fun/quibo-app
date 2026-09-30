import { describe, expect, it } from "vitest";
import {
  specimenPreviewProposals,
  specimenPreviewStatementFiles,
  specimenProposals,
} from "./specimen-fixture";

describe("specimenPreviewProposals", () => {
  it("ties each payment to the statement PDF that contains it", () => {
    const files = specimenPreviewStatementFiles();
    expect(files).toHaveLength(13);
    expect(files[0]).toBe("bank/statement-01-2025-04-06-to-2025-05-05.pdf");
    const travis = specimenPreviewProposals().find(
      (proposal) => proposal.group.exampleDescription === "Travis Perkins",
    );
    expect(travis?.group.lines[0]?.sourceFileIndex).toBe(0);
    expect(travis?.group.lines[5]?.sourceFileIndex).toBe(5);
  });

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

  it("can add the specimen's exclusions and separate fictional reason examples", () => {
    const baseline = specimenPreviewProposals();
    const withExcluded = specimenPreviewProposals({ includeExcluded: true });
    expect(withExcluded).toHaveLength(baseline.length + 6);
    expect(
      withExcluded
        .filter((proposal) => proposal.outcome.kind === "never_allowable")
        .map((proposal) => [
          proposal.group.exampleDescription,
          proposal.group.lines.length,
        ]),
    ).toEqual([
      ["Self Assessment tax payment", 1],
      ["Parking fine", 1],
    ]);
    expect(
      withExcluded
        .filter((proposal) => proposal.outcome.kind === "personal")
        .map((proposal) => [
          proposal.group.exampleDescription,
          proposal.group.lines.length,
        ]),
    ).toEqual([
      ["Tesco", 12],
      ["Greggs", 4],
      ["Subway", 1],
      ["HIGH STREET FASHION", 1],
      ["STREAMING MEMBERSHIP", 1],
    ]);
    expect(
      withExcluded.filter(
        (proposal) => proposal.outcome.kind === "unplaceable",
      ),
    ).toHaveLength(2);
  });
});
