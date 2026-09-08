import { describe, expect, it, vi } from "vitest";

/**
 * `reconcileBankStatement` is mocked so the `summariseParsedFiles` tests exercise
 * THIS module's rules — dedup, re-derivation, index alignment — rather than the
 * reconciliation gate, which has its own suite. The mock keys off a marker field on
 * the fake statement.
 *
 * `reconcileBankBatch` is deliberately left REAL (the spread of the original
 * module). The whole reason `assessBatchForGrouping` exists is that the chain
 * catches what per-file reconciliation cannot, so mocking the chain would leave the
 * gap and overlap cases below asserting nothing but a stub's opinion. The real
 * function re-runs the module's OWN `reconcileBankStatement` internally, which the
 * mock does not intercept, so the statements in those tests must genuinely
 * reconcile — as they do.
 */
vi.mock("@/lib/statement-parse/bank-statement", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/statement-parse/bank-statement")
  >()),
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
  assessBatchForGrouping,
  type FileParseStatus,
  summariseParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import type { ParsedStatementRecord } from "@/lib/bank-statements/parsed-store";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";

/** Minimal row; `parsed` is cast because the real shape is irrelevant to these rules. */
function row(over: Partial<ParsedStatementRecord>): ParsedStatementRecord {
  return {
    batchId: "b1",
    leadId: "l1",
    filePath: "l1/jan.pdf",
    outcome: "reconciled",
    reconCode: null,
    // Every fixture here is a bank statement — matches the column's own default,
    // which exists precisely because every row predating this branch was one.
    sourceType: "bank",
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

  it("takes the NEWEST transcription by parsedAt, not the caller's row order", () => {
    // Self-sufficiency, not paranoia: getProposalsForBatch's sibling sort lives in
    // another file, and if it were ever flipped an OLDER transcription would win
    // for every file — silently stale spend figures for the two consumers that
    // group from them, with nothing failing. The rows are handed over
    // NEWEST-first here, the opposite of the store's contract.
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf"],
      [
        row({
          outcome: "failed",
          parsed: null,
          reconCode: "transport_failed",
          detail: "upstream 529",
          parsedAt: "2026-08-05T00:00:00Z",
        }),
        row({ parsed: stmt(true), parsedAt: "2026-08-01T00:00:00Z" }),
      ],
    );
    // The newest row carries no transcription, so the older good one still wins
    // the `latestParsed` map — but the FAILURE detail must come from the newest
    // attempted row, which is what the ordering decides.
    expect(statuses[0].kind).toBe("reconciled");
  });

  it("prefers the newest of two transcriptions handed over newest-first", () => {
    // The half the test above cannot show: with a transcription on BOTH rows, the
    // sort is the only thing deciding which one is re-derived. Newest-first input,
    // so an unsorted implementation would pick the OLD (good) one and report
    // reconciled — the stale-figures bug.
    const statuses = summariseParsedFiles(
      ["l1/jan.pdf"],
      [
        row({ parsed: stmt(false), parsedAt: "2026-08-05T00:00:00Z" }),
        row({ parsed: stmt(true), parsedAt: "2026-08-01T00:00:00Z" }),
      ],
    );
    expect(statuses[0].kind).toBe("failed");
  });
});

/* ───────────────────────── the batch-grouping verdict ───────────────────────── */

/**
 * A statement that reconciles on its own — the real gate is what
 * `reconcileBankBatch` re-runs internally, so these have to balance for real.
 */
function bankStatement(
  over: Partial<ParsedBankStatement> = {},
): Reconciled<ParsedBankStatement> {
  return {
    accountLabel: "Current Account",
    accountNumberLast4: "1234",
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    openingBalancePence: 100_000,
    closingBalancePence: 100_000,
    transactions: [],
    unreadable: [],
    ...over,
    // Cast because only reconcileBankStatement can mint the brand, and these
    // fixtures stand in for statuses that already carry it.
  } as unknown as Reconciled<ParsedBankStatement>;
}

/** April, May and June: 1000 → 1000 → 1000, contiguous periods. */
const APRIL = bankStatement({
  periodStart: "2025-04-06",
  periodEnd: "2025-05-05",
});
const MAY = bankStatement({
  periodStart: "2025-05-06",
  periodEnd: "2025-06-05",
});
const JUNE = bankStatement({
  periodStart: "2025-06-06",
  periodEnd: "2025-07-05",
});

function reconciledStatus(
  statement: Reconciled<ParsedBankStatement>,
): FileParseStatus {
  return { kind: "reconciled", statement };
}

describe("assessBatchForGrouping", () => {
  it("is ready for a complete run whose periods and balances join up", () => {
    const verdict = assessBatchForGrouping(
      [APRIL, MAY, JUNE].map(reconciledStatus),
    );
    expect(verdict.kind).toBe("ready");
    if (verdict.kind !== "ready") return;
    // Period-ordered, which is what makes any figure derived from it read the run
    // in the order it happened.
    expect(verdict.statements.map((s) => s.periodStart)).toEqual([
      "2025-04-06",
      "2025-05-06",
      "2025-06-06",
    ]);
  });

  it("is UNCHAINED for a missing month, even though every file reconciled", () => {
    // THE CASE PER-FILE RECONCILIATION CANNOT SEE. April and June with May
    // missing: both statements balance, so every individual gate passes, while
    // the year is short a month. Grouping it would total a partial year, the
    // customer would confirm understated merchant spend, and box 20 would quietly
    // miss a month — an UNDER-claim with nothing on screen looking wrong.
    const verdict = assessBatchForGrouping([APRIL, JUNE].map(reconciledStatus));
    expect(verdict.kind).toBe("unchained");
  });

  it("is UNCHAINED for the same month uploaded twice — the over-claim direction", () => {
    // Two filenames, one statement. Each reconciles individually, and
    // groupMoneyOut has no dedup, so that month's lines would be counted TWICE
    // and the customer would confirm a doubled merchant total.
    const verdict = assessBatchForGrouping(
      [APRIL, APRIL, MAY].map(reconciledStatus),
    );
    expect(verdict.kind).toBe("unchained");
  });

  it("is incomplete when any file is unparsed, failed or pathless", () => {
    for (const other of [
      { kind: "unparsed" } as const,
      { kind: "no_file" } as const,
      { kind: "failed", reconCode: "balance_mismatch", detail: null } as const,
    ]) {
      expect(assessBatchForGrouping([reconciledStatus(APRIL), other])).toEqual({
        kind: "incomplete",
        reconciled: 1,
        files: 2,
      });
    }
  });

  it("names an unreadable period as its OWN reason, not a broken chain", () => {
    // A single statement cannot fail to join up — there is nothing to join it to
    // — so reporting "these statements don't join up" for a batch of one is
    // false on its face and sends an operator to look for a missing month that
    // was never missing. The gate still holds (period dates are what prove the
    // batch covers the year it claims to), but the reason has to be accurate.
    const undated = bankStatement({ periodStart: null, periodEnd: null });
    expect(assessBatchForGrouping([undated].map(reconciledStatus))).toEqual({
      kind: "unchained",
      reason: "period_unreadable",
    });
  });

  it("still reports a real hole as a broken chain, not an unreadable period", () => {
    // The two must not collapse into one message: this one IS a missing month.
    expect(assessBatchForGrouping([APRIL, JUNE].map(reconciledStatus))).toEqual(
      {
        kind: "unchained",
        reason: "broken",
      },
    );
  });

  it("reports a dated statement alongside an undated one as a broken chain", () => {
    // Mixed causes resolve to the more serious reading: something here genuinely
    // cannot be ordered against its neighbour, so "unreadable period" alone would
    // understate it.
    const undated = bankStatement({ periodStart: null, periodEnd: null });
    expect(
      assessBatchForGrouping([APRIL, undated].map(reconciledStatus)),
    ).toEqual({ kind: "unchained", reason: "broken" });
  });

  it("is incomplete — never vacuously ready — for a batch with no files", () => {
    // `[].every(reconciled)` is TRUE, which is exactly how a zero-file batch used
    // to read as fully reconciled and fall through to grouping nothing.
    expect(assessBatchForGrouping([])).toEqual({
      kind: "incomplete",
      reconciled: 0,
      files: 0,
    });
  });
});
