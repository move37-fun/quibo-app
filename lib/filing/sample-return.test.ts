import { describe, expect, it } from "vitest";
import { prepareSa103sReturn, renderPreparedReturnHtml } from "./sa103s-return";
import { SAMPLE_RETURN_INPUT } from "./sample-return";

/** Look up a prepared SA103S box by its number. */
function box(prepared: ReturnType<typeof prepareSa103sReturn>, num: string) {
  return prepared.sa103s.find((b) => b.box === num);
}

describe("SAMPLE_RETURN_INPUT — staging preview sample", () => {
  const prepared = prepareSa103sReturn(SAMPLE_RETURN_INPUT);

  it("computes the SA103S boxes from the sample figures (9/20/21/38)", () => {
    expect(box(prepared, "9")?.value).toBe(48_000); // turnover
    expect(box(prepared, "20")?.value).toBe(12_000); // total allowable expenses
    expect(box(prepared, "21")?.value).toBe(36_000); // net profit = box9 − box20
    expect(box(prepared, "38")?.value).toBe(9_600); // CIS deducted
  });

  it("renders the sample name and the SA103S form into the preview HTML", () => {
    const html = renderPreparedReturnHtml(prepared);
    expect(html).toContain("Sample Subbie");
    expect(html).toContain("SA103S");
  });
});
