import { describe, expect, it } from "vitest";
import { readPdfOperations } from "./pdf-content";

const parse = (s: string) => [
  ...readPdfOperations(Uint8Array.from(s, (c) => c.charCodeAt(0))),
];

describe("bounded PDF content syntax", () => {
  it("does not treat comments or operator words inside strings as drawing commands", () => {
    const operations = parse(
      "% gs Do f\nBT /F1 10 Tf (shop gs \\(W\\) and (nested)) Tj ET",
    );
    expect(operations.map((o) => o.operator)).toEqual(["BT", "Tf", "Tj", "ET"]);
    expect(operations[2].operands).toEqual([
      {
        kind: "string",
        bytes: [...new TextEncoder().encode("shop gs (W) and (nested)")],
      },
    ]);
  });
  it("decodes escaped names, octal/literal escapes, hex bytes and array operands", () => {
    const ops = parse("/G#33 gs [(A\\101\\n\\\r\nB) -20 <00ff8>] TJ");
    expect(ops[0].operands).toEqual([{ kind: "name", value: "G3" }]);
    expect(ops[1].operands).toEqual([
      {
        kind: "array",
        items: [
          { kind: "string", bytes: [65, 65, 10, 66] },
          { kind: "number", value: -20 },
          { kind: "string", bytes: [0, 255, 128] },
        ],
      },
    ]);
  });
  it("preserves marked-content dictionaries without executing their values", () => {
    const ops = parse(
      "/Artifact << /Type /Pagination /Attached [/Bottom] /Flag true /Other null >> BDC EMC",
    );
    expect(ops.map((o) => o.operator)).toEqual(["BDC", "EMC"]);
    expect(ops[0].operands[1]).toMatchObject({
      kind: "dictionary",
      entries: {
        Type: { kind: "name", value: "Pagination" },
        Flag: { kind: "boolean", value: true },
        Other: { kind: "null" },
      },
    });
  });
  it("preserves raw high bytes and reports operation byte boundaries", () => {
    const bytes = Uint8Array.from([40, 128, 255, 41, 32, 84, 106]);
    expect([...readPdfOperations(bytes)]).toEqual([
      {
        operator: "Tj",
        operands: [{ kind: "string", bytes: [128, 255] }],
        start: 0,
        end: 7,
      },
    ]);
  });
  it.each([
    "(unterminated Tj",
    "<zz> Tj",
    "[1 2 TJ",
    "<< /X >> BDC",
    "/Bad#zz gs",
    "1 2",
    "BI /W 1 ID bytes EI",
    "] Tj",
    "1e999 cm",
    "<< /A 1 /A 2 >> BDC",
  ])("refuses malformed or unsupported content: %s", (input) => {
    expect(() => parse(input)).toThrow();
  });
  it("bounds nested operands and operation count", () => {
    expect(() => parse(`${"[".repeat(40)}${"]".repeat(40)} TJ`)).toThrow();
    expect(() => [
      ...readPdfOperations(new TextEncoder().encode("q Q q"), {
        maxOperations: 2,
      }),
    ]).toThrow();
  });
});
