import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Capture must REPLACE its history entry, not push onto it.
 *
 * `assign` left the token page stacked on top of the calculator, so Back returned
 * into the post-capture flow with the token gone (it is memory-only) and stranded
 * the subbie on an ending with no route onward. That is the defect this guards.
 *
 * ASSERTED AS SOURCE SHAPE because jsdom refuses to redefine `location`, so the
 * two calls are indistinguishable at runtime. See the note in
 * components/Calculator.test.tsx.
 */
describe("capture navigation", () => {
  const source = readFileSync(
    join(process.cwd(), "components/Calculator.tsx"),
    "utf8",
  );

  it("replaces the history entry when handing over to the token page", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal source text being matched, not a template literal
    expect(source).toContain("window.location.replace(`/upload/${token}`)");
  });

  it("never pushes the token page onto history", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal source text being matched, not a template literal
    expect(source).not.toContain("window.location.assign(`/upload/${token}`)");
  });
});
