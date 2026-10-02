import { describe, expect, it } from "vitest";
import { missingAiReviewColumn, withoutAiReviewColumns } from "./schema-compat";

describe("AI review migration compatibility", () => {
  it("recognizes only missing review columns", () => {
    expect(
      missingAiReviewColumn({
        code: "42703",
        message: "column categorize_proposals.seq does not exist",
      }),
    ).toBe(true);
    expect(
      missingAiReviewColumn({
        code: "PGRST204",
        message:
          "Could not find the 'prompt_sha256' column in the schema cache",
      }),
    ).toBe(true);
    expect(
      missingAiReviewColumn({
        code: "42703",
        message: "column tax_year does not exist",
      }),
    ).toBe(false);
    expect(
      missingAiReviewColumn({
        code: "42501",
        message: "permission denied for table",
      }),
    ).toBe(false);
  });

  it("removes only new evidence fields from a legacy insert", () => {
    expect(
      withoutAiReviewColumns({
        merchant_key: "screwfix",
        model: "claude",
        prompt_sha256: "hash",
        source_proposal_id: "source-1",
      }),
    ).toEqual({ merchant_key: "screwfix", model: "claude" });
  });
});
