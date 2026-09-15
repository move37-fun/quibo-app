import { describe, expect, it } from "vitest";
import { toBankParseFiles } from "@/lib/admin/bank-parse-view";
import type { FileParseStatus } from "@/lib/bank-statements/parsed-status";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";

/** A branded statement, only ever used to prove it does NOT reach the output. */
const BRANDED = {
  closingBalancePence: 123456,
} as unknown as Reconciled<ParsedBankStatement>;

describe("toBankParseFiles", () => {
  it("names a file with no stored name by its position", () => {
    const out = toBankParseFiles(
      [{ path: "l1/a.pdf" }],
      [{ kind: "unparsed" }],
    );
    expect(out[0].name).toBe("File 1");
  });

  it("never carries the transcribed statement into the client shape", () => {
    const out = toBankParseFiles(
      [{ path: "l1/a.pdf", name: "Jan.pdf" }],
      [{ kind: "reconciled", source: "bank", statement: BRANDED }],
    );
    expect(out[0]).toEqual({
      path: "l1/a.pdf",
      name: "Jan.pdf",
      status: "reconciled",
      reconCode: null,
      detail: null,
    });
    expect(JSON.stringify(out)).not.toContain("123456");
  });

  it("carries the recon code and diagnostic through for a failure", () => {
    const statuses: FileParseStatus[] = [
      {
        kind: "failed",
        source: "bank",
        reconCode: "balance_mismatch",
        detail: "does not add up",
      },
    ];
    const out = toBankParseFiles(
      [{ path: "l1/a.pdf", name: "Jan.pdf" }],
      statuses,
    );
    expect(out[0].status).toBe("failed");
    expect(out[0].reconCode).toBe("balance_mismatch");
    expect(out[0].detail).toBe("does not add up");
  });

  it("keeps a path-less file in place rather than dropping it", () => {
    const out = toBankParseFiles(
      [{ name: "Broken" }, { path: "l1/b.pdf", name: "Feb.pdf" }],
      [{ kind: "no_file" }, { kind: "unparsed" }],
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ path: null, status: "no_file" });
    // Index 1 must still be Feb — compacting would shift it to 0 and desync every
    // index the runner posts to the parse route.
    expect(out[1]).toMatchObject({ path: "l1/b.pdf", status: "unparsed" });
  });
});
