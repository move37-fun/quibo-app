import { demoSnapshot } from "@/app/dev/return-preview/fixture";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
export const unicodeSource = "Électricité José München Łódź";
/** Non-sensitive evidence stresses pagination without changing the saved financial totals. */
export function layoutSnapshot(): AuthorizedFigures {
  const snapshot = structuredClone(demoSnapshot);
  const details = snapshot.calculationBreakdown?.rows.find(
    (row) => row.box === "20",
  )?.expenseDetails;
  const first = details?.[0];
  if (!first || !details) throw new Error("Missing source fixture");
  const count = 70;
  const expanded = Array.from({ length: count }, (_, index) => ({
    ...first,
    id: `fixture-${index}`,
    source: `${unicodeSource} SOURCE_${String(index).padStart(3, "0")}`,
    claimedPence:
      Math.floor(first.claimedPence / count) +
      (index < first.claimedPence % count ? 1 : 0),
    working:
      index === 0
        ? Array.from(
            { length: 650 },
            (_, n) => `OVERSIZED_${String(n).padStart(4, "0")}`,
          ).join(" ")
        : `WORKING_${String(index).padStart(3, "0")} saved calculation`,
    reason: `REASON_${String(index).padStart(3, "0")} retained explanation`,
  }));
  (details as (typeof first)[]).splice(0, 1, ...expanded);
  snapshot.answerSummary = [
    ...(snapshot.answerSummary ?? []),
    `${unicodeSource} confirmed answer with ${"a long saved answer ".repeat(80)} ANSWER_END`,
  ];
  return snapshot;
}
