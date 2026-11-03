import { describe, expect, it } from "vitest";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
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

/**
 * A reconciled bank statement, building on the same default shape as `reconciled()`
 * above but overridable, so two of these can be given ADJACENT periods and matching
 * balances to form a genuine two-statement chain — `reconciled()` alone is a batch of
 * one with no neighbour to join against, which the Task 3 tests below need.
 */
function bankStatement(
  over: Partial<ParsedBankStatement> = {},
): Reconciled<ParsedBankStatement> {
  const statement: Partial<ParsedBankStatement> = {
    accountLabel: "Current Account",
    accountNumberLast4: "1234",
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    openingBalancePence: 100_000,
    closingBalancePence: 100_000,
    transactions: [],
    unreadable: [],
    ...over,
  };
  return statement as Reconciled<ParsedBankStatement>;
}

/** Two adjacent bank statements whose closing/opening balances join — a real chain. */
const jan = bankStatement({
  periodStart: "2025-04-06",
  periodEnd: "2025-05-05",
});
const feb = bankStatement({
  periodStart: "2025-05-06",
  periodEnd: "2025-06-05",
});

function reconciledBank(
  statement: Reconciled<ParsedBankStatement>,
): FileParseStatus {
  return { kind: "reconciled", source: "bank", statement };
}

function failedCard(): FileParseStatus {
  return {
    kind: "failed",
    source: "credit_card",
    reconCode: "balance_mismatch",
    detail: null,
  };
}

function failedBank(): FileParseStatus {
  return {
    kind: "failed",
    source: "bank",
    reconCode: "balance_mismatch",
    detail: null,
  };
}

function reconciledCard(): FileParseStatus {
  const statement: ParsedCardStatement = {
    cardLabel: "Barclaycard",
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    previousBalancePence: 50_000,
    newBalancePence: 50_000,
    transactions: [],
    unreadable: [],
  };
  return {
    kind: "reconciled",
    source: "credit_card",
    statement: statement as Reconciled<ParsedCardStatement>,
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

  it("stops on a failed parse when it is the batch's only family, rather than re-sending it", () => {
    // This build has no automatic retry, and a re-send is a fresh disclosure of a
    // customer's document. The admin fallback exists for exactly this.
    //
    // ⚠️ REASON CHANGED, 15 Sep 2026 (Task 3): this used to stop here with its own
    // `parse_failed` reason, from a batch-wide check that ran before any verdict was
    // computed. That check is gone — both files here are the SAME family (bank), so
    // the one failure blocks that family entirely and `assessBatchForGrouping` finds
    // no usable chain, reaching the verdict check below as `incomplete` and stopping
    // with `batch_unchained` like any other non-ready verdict. The behaviour this
    // test guards (no re-send) is unchanged; only the reason code is.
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
    ).toEqual({ kind: "stop", reason: "batch_unchained" });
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

  it("categorises when reconciled bank statements have an uncovered date gap", () => {
    const june = bankStatement({
      periodStart: "2025-06-06",
      periodEnd: "2025-07-05",
    });

    expect(
      nextStep([reconciledBank(jan), reconciledBank(june)], untouched),
    ).toEqual({ kind: "run", step: { kind: "categorise" } });
  });

  it("finishes without categorising when every failed file was held", () => {
    expect(nextStep([{ kind: "held", source: "bank" }], untouched)).toEqual({
      kind: "done",
    });
  });

  /**
   * Task 3, 15 Sep 2026 — the pipeline now acts on the PER-FAMILY verdict Task 2
   * introduced, instead of stopping the whole batch on any failure. See the
   * `assessBatchForGrouping` doc comment in parsed-status.ts for the underlying rule.
   */
  it("categorises when one family failed but another is usable", () => {
    const decision = nextStep(
      [reconciledBank(jan), reconciledBank(feb), failedCard()],
      untouched,
    );
    expect(decision).toEqual({ kind: "run", step: { kind: "categorise" } });
  });

  it("keeps a good card family usable when the bank family failed", () => {
    expect(nextStep([failedBank(), reconciledCard()], untouched)).toEqual({
      kind: "run",
      step: { kind: "categorise" },
    });
  });

  it("still stops when NO family is usable", () => {
    const decision = nextStep([failedCard(), failedBank()], untouched);
    expect(decision.kind).toBe("stop");
  });

  it("still runs outstanding parses first, even with a failure already recorded", () => {
    // Ordering is unaffected by the deleted batch-wide check: it never governed
    // ordering, only whether a stop happened before the verdict was read.
    const decision = nextStep([failedCard(), { kind: "unparsed" }], untouched);
    expect(decision).toEqual({
      kind: "run",
      step: { kind: "parse", fileIndex: 1 },
    });
  });

  it("still stops on an unusable file", () => {
    // `no_file` carries no `source`, so it can never be a per-family question — see
    // the guard comment above it in nextStep.
    const decision = nextStep(
      [reconciledBank(jan), { kind: "no_file" }],
      untouched,
    );
    expect(decision).toEqual({ kind: "stop", reason: "file_unusable" });
  });

  it("is done when categorise has already been attempted", () => {
    // `attempted` rather than `proposals.length > 0`: a batch whose rows all failed
    // to rebuild must not read as never-attempted and be re-sent.
    expect(nextStep([reconciled()], { attempted: true })).toEqual({
      kind: "done",
    });
  });
});
