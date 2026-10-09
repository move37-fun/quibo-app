import { expect, it } from "vitest";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import { preparedArtifactDigest } from "./prepared-artifact-digest";

const snapshot: AuthorizedFigures = {
  taxYear: "2025/26",
  taxRegion: "rest_of_uk",
  box9: 30000,
  box10: 0,
  box20: 5000,
  box25: null,
  box24_1: null,
  box38: 6000,
  taxDuePence: 100000,
  overpaidPence: 500000,
};
it("retains historical artifact bindings byte for byte", async () => {
  expect(await preparedArtifactDigest(snapshot)).toBe(
    "696c6b9118514a80dc0d929213df441d09633d7804f58c83235e3be380ae1c18",
  );
});
it("fingerprints explanation changes even with identical money", async () => {
  const row = {
    id: "20",
    label: "Expenses",
    inputs: ["Fuel"],
    formula: "100 × 80%",
    result: "£80",
    destination: "Box 20",
    reason: "Work share",
  };
  const original = {
    ...snapshot,
    calculationBreakdown: { version: 1 as const, rows: [row] },
  };
  const changed = {
    ...snapshot,
    calculationBreakdown: {
      version: 1 as const,
      rows: [{ ...row, formula: "80 × 100%" }],
    },
  };
  expect(await preparedArtifactDigest(original)).not.toBe(
    await preparedArtifactDigest(changed),
  );
  expect(await preparedArtifactDigest(original)).toBe(
    await preparedArtifactDigest({
      ...snapshot,
      calculationBreakdown: {
        rows: [
          { ...row, ...Object.fromEntries(Object.entries(row).reverse()) },
        ],
        version: 1,
      },
    }),
  );
});
