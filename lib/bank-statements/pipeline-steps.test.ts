import { describe, expect, it } from "vitest";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import type { FileParseStatus } from "./parsed-status";
import { nextStep } from "./pipeline-steps";

/**
 * A reconciled status needs a Reconciled<ParsedBankStatement>. The brief's own
 * `{} as never` fixture does NOT survive this: `nextStep` routes a fully-reconciled
 * batch through `assessBatchForGrouping`, which calls the real `reconcileBankBatch`
 * — and that throws (`Cannot read properties of undefined (reading 'length')` in
 * `reconcileBankStatement`) on a statement with no `transactions` array, rather than
 * merely reporting `unchained`. So this builds a genuinely reconciling single-file
 * batch instead, the same shape `lib/bank-statements/parsed-status.test.ts`'s own
 * `bankStatement()` helper uses: one statement with matching opening/closing
 * balances and no transactions reconciles trivially, and a batch of one has no
 * neighbour to chain against, so `assessBatchForGrouping` reports `ready`. The cast
 * to the branded type is confined to this helper — nextStep never inspects the
 * statement's contents, only its `kind` — but the object underneath now has to be
 * real enough for `reconcileBankBatch` to accept it.
 */
function reconciled(): FileParseStatus {
  const statement: Partial<ParsedBankStatement> = {
    accountLabel: "Current Account",
    accountNumberLast4: "1234",
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    openingBalancePence: 100_000,
    closingBalancePence: 100_000,
    transactions: [],
    unreadable: [],
  };
  return {
    kind: "reconciled",
    source: "bank",
    statement: statement as Reconciled<ParsedBankStatement>,
  };
}

const untouched = { attempted: false };

describe("nextStep", () => {
  it("stops on an empty batch rather than treating it as finished", () => {
    // assessBatchForGrouping deliberately calls a zero-file batch `incomplete`
    // rather than vacuously ready. Reporting `done` here would mark a batch with no
    // statements as processed.
    expect(nextStep([], untouched)).toEqual({
      kind: "stop",
      reason: "no_files",
    });
  });

  it("parses the first unparsed file", () => {
    expect(
      nextStep(
        [reconciled(), { kind: "unparsed" }, { kind: "unparsed" }],
        untouched,
      ),
    ).toEqual({ kind: "run", step: { kind: "parse", fileIndex: 1 } });
  });

  it("stops on a pathless file, which can never be transmitted", () => {
    // `no_file` means the stored jsonb has no path, so the batch can never complete.
    // Retrying would burn the cap for nothing.
    expect(nextStep([reconciled(), { kind: "no_file" }], untouched)).toEqual({
      kind: "stop",
      reason: "file_unusable",
    });
  });

  it("stops on a failed parse rather than re-sending it", () => {
    // This build has no automatic retry, and a re-send is a fresh disclosure of a
    // customer's document. The admin fallback exists for exactly this.
    expect(
      nextStep(
        [
          reconciled(),
          {
            kind: "failed",
            source: "bank",
            reconCode: "balance_mismatch",
            detail: null,
          },
        ],
        untouched,
      ),
    ).toEqual({ kind: "stop", reason: "parse_failed" });
  });

  it("prefers an outstanding parse over stopping on a later failure", () => {
    // Files are parsed in order, so an earlier unparsed file is the next step even
    // when a later one has already failed. Stopping first would leave the operator
    // a half-parsed batch with no explanation of why it halted early.
    expect(
      nextStep(
        [
          { kind: "unparsed" },
          { kind: "failed", source: "bank", reconCode: "x", detail: null },
        ],
        untouched,
      ),
    ).toEqual({ kind: "run", step: { kind: "parse", fileIndex: 0 } });
  });

  it("categorises once every file has reconciled and the batch chains", () => {
    expect(nextStep([reconciled()], untouched)).toEqual({
      kind: "run",
      step: { kind: "categorise" },
    });
  });

  it("is done when categorise has already been attempted", () => {
    // `attempted` rather than `proposals.length > 0`: a batch whose rows all failed
    // to rebuild must not read as never-attempted and be re-sent.
    expect(nextStep([reconciled()], { attempted: true })).toEqual({
      kind: "done",
    });
  });
});
