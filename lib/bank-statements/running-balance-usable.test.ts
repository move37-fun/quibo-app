import { expect, expectTypeOf, it } from "vitest";
import { candidateLinesFromBank } from "@/lib/expense-categorize/candidate-lines";
import { verifyBankSource } from "@/lib/statement-parse/bank-source";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import {
  bankSourcePdf,
  sourceStatement,
} from "../../test/helpers/bank-source-pdf";
import { assessBatchForGrouping, summarizeParsedFiles } from "./parsed-status";
import type { ParsedStatementRecord } from "./parsed-store";
import { nextStep } from "./pipeline-steps";
import type {
  SourceVerifiedRunningBalanceStatement,
  UsableBankStatement,
} from "./running-balance-usable";

async function verifiedRecord(
  statement = sourceStatement(),
  index = 1,
): Promise<ParsedStatementRecord> {
  const source = await verifyBankSource(
    await bankSourcePdf(statement),
    statement,
  );
  if (source.kind !== "verified") throw new Error("Synthetic source failed");
  const uuid = (n: number) =>
    `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  return {
    batchId: uuid(1),
    leadId: uuid(2),
    filePath: `synthetic-${index}.pdf`,
    outcome: "failed",
    reconCode: "missing_balances",
    sourceType: "bank",
    detail: null,
    parsed: statement,
    model: "synthetic",
    usage: null,
    parsedAt: "2026-11-03T12:00:00Z",
    documentId: uuid(index + 10),
    attemptId: uuid(index + 20),
    sourceSha256: "a".repeat(64),
    sourceValidationEnabled: true,
    sourceValidation: {
      id: uuid(index + 30),
      snapshot: {
        batchId: uuid(1),
        leadId: uuid(2),
        documentId: uuid(index + 10),
        attemptId: uuid(index + 20),
        sha256: "a".repeat(64),
        parseDigest: "b".repeat(64),
        manifestDigest: "c".repeat(64),
        recoveryGeneration: 0,
        validatorVersion: "2026-11-03.2",
        testRunId: null,
      },
      result: source,
    },
  };
}
it("keeps the running-balance brand separate and excludes raw parses from spend constructors", () => {
  expectTypeOf<ParsedBankStatement>().not.toExtend<UsableBankStatement>();
  expectTypeOf<SourceVerifiedRunningBalanceStatement>().not.toExtend<
    Reconciled<ParsedBankStatement>
  >();
  expectTypeOf<
    Parameters<typeof candidateLinesFromBank>[0]
  >().toEqualTypeOf<UsableBankStatement>();
});
it("automatically schedules source verification before categorisation", async () => {
  const row = await verifiedRecord();
  row.sourceValidation = undefined;
  const pending = summarizeParsedFiles([row.filePath], [row]);
  expect(pending[0].kind).toBe("source_verification_pending");
  expect(nextStep(pending, { attempted: false })).toEqual({
    kind: "run",
    step: { kind: "verify_bank_source", fileIndex: 0 },
  });
  const verified = await verifiedRecord();
  const statuses = summarizeParsedFiles([verified.filePath], [verified]);
  expect(statuses[0].kind).toBe("running_balances_verified");
  expect(assessBatchForGrouping(statuses).kind).toBe("ready");
  expect(nextStep(statuses, { attempted: false })).toEqual({
    kind: "run",
    step: { kind: "categorise" },
  });
  if (statuses[0].kind === "running_balances_verified")
    expect(candidateLinesFromBank(statuses[0].statement)).toHaveLength(3);
});
it("does not rescue invalid balances, stale evidence or a later parsed-null failure", async () => {
  const row = await verifiedRecord();
  const paths = [row.filePath];
  expect(
    summarizeParsedFiles(paths, [
      row,
      {
        ...row,
        attemptId: "new",
        parsed: null,
        sourceValidation: undefined,
        parsedAt: "2026-11-03T12:01:00Z",
      },
    ])[0].kind,
  ).toBe("failed");
  expect(
    summarizeParsedFiles(paths, [{ ...row, sourceSha256: "d".repeat(64) }])[0]
      .kind,
  ).toBe("source_verification_pending");
  expect(
    summarizeParsedFiles(paths, [{ ...row, sourceValidationEnabled: false }])[0]
      .kind,
  ).toBe("failed");
  (row.parsed as ParsedBankStatement).transactions[1].moneyOutPence = 100;
  expect(summarizeParsedFiles(paths, [row])[0].kind).toBe("failed");
});
it("projects deterministic source rejection without automatically reparsing", async () => {
  const row = await verifiedRecord();
  if (!row.sourceValidation) throw new Error("missing test evidence");
  row.sourceValidation.result = {
    kind: "rejected",
    reason: "unsupported_layout",
  };
  const statuses = summarizeParsedFiles([row.filePath], [row]);
  expect(statuses[0].kind).toBe("source_verification_failed");
  expect(nextStep(statuses, { attempted: false }).kind).toBe("stop");
});
it.each(["touching", "gap", "broken", "overlap", "different account"])(
  "checks %s statement boundaries from actual movements",
  async (kind) => {
    const first = await verifiedRecord();
    const s = sourceStatement();
    s.periodStart =
      kind === "overlap"
        ? "2026-05-15"
        : kind === "gap"
          ? "2026-07-01"
          : "2026-06-01";
    s.periodEnd = kind === "gap" ? "2026-07-31" : "2026-06-30";
    for (const row of s.transactions) {
      row.date = row.date.replace(
        "2026-05",
        kind === "gap" ? "2026-07" : "2026-06",
      );
      row.runningBalancePence =
        (row.runningBalancePence ?? 0) + 94000 + (kind === "broken" ? 1 : 0);
    }
    if (kind === "different account") s.accountNumberLast4 = "7788";
    const second = await verifiedRecord(s, 2);
    const verdict = assessBatchForGrouping(
      summarizeParsedFiles([first.filePath, second.filePath], [first, second]),
    );
    expect(verdict.kind).toBe(
      kind === "touching" || kind === "gap" ? "ready" : "unchained",
    );
  },
);
