import type { StatementSourceType } from "@/lib/bank-statements/parsed-store";
import type { ExpenseCard } from "./types";

/** Source badges use recorded file families, never a guess from a filename. */
export function sourceFamiliesForCard(
  card: ExpenseCard,
  fileFamilies: readonly (StatementSourceType | null)[],
  familiesByBatch: ReadonlyMap<
    string,
    readonly (StatementSourceType | null)[]
  > = new Map(),
): readonly StatementSourceType[] {
  const present = new Set<StatementSourceType>();
  for (const group of card.groups) {
    for (const line of group.lines) {
      const index = line.sourceFileIndex;
      if (
        index === null ||
        index === undefined ||
        !Number.isInteger(index) ||
        index < 0
      )
        continue;
      const family = line.sourceBatchId
        ? familiesByBatch.get(line.sourceBatchId)?.[index]
        : fileFamilies[index];
      if (family) present.add(family);
    }
  }
  return (["bank", "credit_card"] as const).filter((family) =>
    present.has(family),
  );
}
