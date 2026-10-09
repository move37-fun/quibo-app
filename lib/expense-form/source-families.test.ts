import { describe, expect, it } from "vitest";
import { buildExpenseForm } from "./build";
import { sourceFamiliesForCard } from "./source-families";
import { specimenProposals } from "./specimen-fixture";

const specimenCard = (() => {
  const card = buildExpenseForm({
    proposals: specimenProposals(),
    answers: [],
    taxYear: "2025/26",
  }).cards.find((candidate) => candidate.groups.length > 0);
  if (!card) throw new Error("Expected a statement-backed specimen card");
  return card;
})();

function withIndexes(...indexes: (number | null)[]) {
  const group = specimenCard.groups[0];
  const line = group.lines[0];
  return {
    ...specimenCard,
    groups: [
      {
        ...group,
        lines: indexes.map((sourceFileIndex) => ({ ...line, sourceFileIndex })),
      },
    ],
  };
}

describe("sourceFamiliesForCard", () => {
  it("returns bank and card badges from typed file metadata in stable order", () => {
    expect(
      sourceFamiliesForCard(withIndexes(1), ["credit_card", "bank"]),
    ).toEqual(["bank"]);
    expect(
      sourceFamiliesForCard(withIndexes(0), ["credit_card", "bank"]),
    ).toEqual(["credit_card"]);
    expect(
      sourceFamiliesForCard(withIndexes(0, 1, 0), ["credit_card", "bank"]),
    ).toEqual(["bank", "credit_card"]);
  });

  it("leaves missing and out-of-range sources neutral, regardless of filename", () => {
    expect(sourceFamiliesForCard(withIndexes(null, 4, -1), [null])).toEqual([]);
    expect(sourceFamiliesForCard(withIndexes(0), [null])).toEqual([]);
  });

  it("uses the payment's own batch when a newer card upload has the same index", () => {
    const card = withIndexes(0);
    card.groups[0].lines[0].sourceBatchId = "older-bank";
    expect(
      sourceFamiliesForCard(
        card,
        ["credit_card"],
        new Map([["older-bank", ["bank"]]]),
      ),
    ).toEqual(["bank"]);
  });
});
