import { describe, expect, it } from "vitest";
import { aiEvidenceFor } from "./evidence";
import {
  fieldAtPath,
  reviewableFields,
  validCorrectValue,
} from "./review-labels";

describe("AI evidence fingerprints", () => {
  it("records distinct prompt and schema hashes per document family", () => {
    const bank = aiEvidenceFor("bank_parse");
    const card = aiEvidenceFor("card_parse");
    const cis = aiEvidenceFor("cis_parse");
    const categorize = aiEvidenceFor("categorize");
    for (const value of [bank, card, cis, categorize]) {
      expect(value.promptSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(value.schemaSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(value.ruleVersion.length).toBeGreaterThan(0);
    }
    expect(
      new Set([
        bank.promptSha256,
        card.promptSha256,
        cis.promptSha256,
        categorize.promptSha256,
      ]).size,
    ).toBe(4);
  });
});

describe("field review boundary", () => {
  const parsed = {
    transactions: [
      { moneyOutPence: 1250, date: "2025-04-06", description: "Tool merchant" },
    ],
    closingBalancePence: null,
  };

  it("exposes only existing scalar fields and preserves transaction indices", () => {
    expect(reviewableFields(parsed)).toContainEqual({
      path: "transactions.0.moneyOutPence",
      value: 1250,
    });
    expect(fieldAtPath(parsed, "transactions.0.date")?.value).toBe(
      "2025-04-06",
    );
    expect(fieldAtPath(parsed, "transactions.1.date")).toBeNull();
    expect(fieldAtPath(parsed, "transactions.__proto__.x")).toBeNull();
  });

  it("requires a corrected value of the right type", () => {
    expect(validCorrectValue("transactions.0.moneyOutPence", 1250, 1200)).toBe(
      true,
    );
    expect(
      validCorrectValue("transactions.0.moneyOutPence", 1250, "1200"),
    ).toBe(false);
    expect(validCorrectValue("closingBalancePence", null, 100)).toBe(true);
    expect(validCorrectValue("closingBalancePence", null, "100")).toBe(false);
    expect(validCorrectValue("deductionRateBasisPoints", null, 2000)).toBe(
      true,
    );
    expect(validCorrectValue("deductionRateBasisPoints", null, "2000")).toBe(
      false,
    );
  });
});
