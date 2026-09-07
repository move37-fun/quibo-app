import { describe, expect, it } from "vitest";
import { toCisParseFiles } from "@/lib/admin/cis-parse-view";

describe("toCisParseFiles", () => {
  it("never lets a transcription cross to the client", () => {
    // THE PRIVACY BOUNDARY. A reconciled status carries the whole transcribed statement
    // — every figure — and props cross to the browser. The staff member who needs the
    // figures opens the source document through FileLink, which mints a 60s signed URL
    // and writes a file_opened audit row.
    const out = toCisParseFiles(
      [{ path: "p.pdf", name: "march.pdf", type: "application/pdf" }],
      [
        {
          kind: "reconciled",
          statement: { grossPence: 500_000, deductedPence: 100_000 } as never,
        },
      ],
    );
    expect(out).toEqual([
      {
        path: "p.pdf",
        name: "march.pdf",
        status: "reconciled",
        reconCode: null,
        detail: null,
      },
    ]);
    expect(JSON.stringify(out)).not.toContain("500000");
    expect(JSON.stringify(out)).not.toContain("grossPence");
  });

  it("carries a failure's code and detail, which is what makes it actionable", () => {
    expect(
      toCisParseFiles(
        [{ path: "p.pdf", name: "march.pdf", type: "application/pdf" }],
        [{ kind: "failed", reconCode: "liable_mismatch", detail: "off by £1" }],
      ),
    ).toEqual([
      {
        path: "p.pdf",
        name: "march.pdf",
        status: "failed",
        reconCode: "liable_mismatch",
        detail: "off by £1",
      },
    ]);
  });

  it("never compacts, so an index still selects the same file", () => {
    const out = toCisParseFiles(
      [
        { path: "", name: "broken.pdf", type: "" },
        { path: "b.pdf", name: "april.pdf", type: "application/pdf" },
      ],
      [{ kind: "no_file" }, { kind: "unparsed" }],
    );
    expect(out).toHaveLength(2);
    expect(out[0]?.path).toBeNull();
    expect(out[1]?.name).toBe("april.pdf");
  });

  it("defaults a missing status to no_file rather than assuming unparsed", () => {
    // "Unparsed" would invite a transmission for a file we know nothing about.
    const out = toCisParseFiles(
      [{ path: "a.pdf", name: "a.pdf", type: "application/pdf" }],
      [],
    );
    expect(out[0]?.status).toBe("no_file");
  });
});
