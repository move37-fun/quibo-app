import { describe, expect, it, vi } from "vitest";

/**
 * `reconcileBankStatement` is mocked so these tests exercise THIS module's rules —
 * dedup, re-derivation, index alignment — rather than the reconciliation gate, which
 * has its own suite. The mock keys off a marker field on the fake statement.
 */
vi.mock("@/lib/statement-parse/bank-statement", () => ({
  reconcileBankStatement: (s: { good?: boolean }) =>
    s.good
      ? { status: "reconciled", statement: s, issues: [] }
      : {
          status: "unreconciled",
          statement: s,
          issues: [{ code: "balance_mismatch", detail: "live detail" }],
        },
}));

import {
  type FileParseStatus,
  summariseParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import type { ParsedStatementRecord } from "@/lib/bank-statements/parsed-store";

/** Minimal row; `parsed` is cast because the real shape is irrelevant to these rules. */
function row(over: Partial<ParsedStatementRecord>): ParsedStatementRecord {
  return {
    batchId: "b1",
    leadId: "l1",
    filePath: "l1/jan.pdf",
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    parsed: null,
    model: "m",
    usage: null,
    parsedAt: "2026-08-01T00:00:00Z",
    ...over,
  };
}

/** A fake statement the mocked gate will accept or reject. */
function stmt(good: boolean) {
  return { good } as unknown as ParsedStatementRecord["parsed"];
}

describe("summariseParsedFiles", () => {
  it("reports a file with no rows as unparsed", () => {
    expect(summariseParsedFiles(["l1/jan.pdf"], [])).toEqual([
      { kind: "unparsed" },
    ] satisfies FileParseStatus[]);
  });

  it("reports a null path as no_file without consulting rows", () => {
    expect(summariseParsedFiles([null], [])).toEqual([
      { kind: "no_file" },
    ] satisfies FileParseStatus[]);
  });

  it("keeps the result index-aligned with the paths given", () => {
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf", null, "l1/mar.pdf"],
      [row({ filePath: "l1/mar.pdf", parsed: stmt(true) })],
    );
    expect(statuses.map((s) => s.kind)).toEqual([
      "unparsed",
      "no_file",
      "reconciled",
    ]);
  });

  it("re-derives reconciliation instead of trusting the stored outcome", () => {
    // The row SAYS reconciled; the live gate disagrees. The live answer wins.
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf"],
      [row({ outcome: "reconciled", parsed: stmt(false) })],
    );
    expect(statuses[0]).toEqual({
      kind: "failed",
      reconCode: "balance_mismatch",
      detail: "live detail",
    });
  });

  it("does NOT let a later parsed-null failure erase an earlier transcription", () => {
    // The append-only trap: a retry that dies at the signed-URL mint writes a `failed`
    // row with parsed: null AFTER a good attempt. Keeping "the latest row" would drop
    // the file out of the batch entirely — neither reconciled nor unparsed.
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf"],
      [
        row({ parsed: stmt(true), parsedAt: "2026-08-01T00:00:00Z" }),
        row({
          outcome: "failed",
          parsed: null,
          reconCode: "file_unavailable",
          detail: "Could not read the stored file.",
          parsedAt: "2026-08-02T00:00:00Z",
        }),
      ],
    );
    expect(statuses[0].kind).toBe("reconciled");
  });

  it("falls back to the latest row's stored code when nothing ever transcribed", () => {
    // No `parsed` to re-derive from, so the stored row is the only record of what failed.
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf"],
      [
        row({
          outcome: "failed",
          parsed: null,
          reconCode: "transport_failed",
          detail: "upstream 529",
        }),
      ],
    );
    expect(statuses[0]).toEqual({
      kind: "failed",
      reconCode: "transport_failed",
      detail: "upstream 529",
    });
  });

  it("ignores rows belonging to other files", () => {
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf"],
      [row({ filePath: "l1/feb.pdf", parsed: stmt(true) })],
    );
    expect(statuses[0].kind).toBe("unparsed");
  });
});
