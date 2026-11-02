import { describe, expect, it, vi } from "vitest";

/**
 * `reconcileBankStatement` is mocked so the `summarizeParsedFiles` tests exercise
 * THIS module's rules — dedup, re-derivation, index alignment — rather than the
 * reconciliation gate, which has its own suite. The mock keys off a marker field on
 * the fake statement.
 *
 * `reconcileBankBatch` (and `reconcileCardBatch`, below) are deliberately left REAL
 * (the spread of the original module). The whole reason `assessBatchForGrouping`
 * exists is that the chain catches what per-file reconciliation cannot, so mocking
 * the chain would leave the gap and overlap cases below asserting nothing but a
 * stub's opinion. The real function re-runs the module's OWN `reconcileBankStatement`
 * internally, which the mock does not intercept, so the statements in those tests
 * must genuinely reconcile — as they do.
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
  summarizeParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import type {
  ParsedStatementRecord,
  StatementSourceType,
} from "@/lib/bank-statements/parsed-store";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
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

/**
 * A row that was attempted but never produced a transcription (`parsed: null`) —
 * the "attempted, nothing parsed" failure path in `summarizeFiles`, which reports
 * the row's OWN stored `reconCode`/`detail` rather than re-deriving from a gate.
 * Used below to prove `summarizeParsedFiles` stamps the family from the row's
 * PERSISTED `sourceType` onto that failure, the same way it already does for
 * `reconciled`.
 */
function failedRow(
  over: Partial<ParsedStatementRecord> & { sourceType: StatementSourceType },
): ParsedStatementRecord {
  return row({
    outcome: "failed",
    parsed: null,
    reconCode: "transport_failed",
    detail: "upstream 529",
    ...over,
  });
}

/**
 * A genuinely reconciling card statement — `reconcileCardStatement` is REAL
 * (unmocked, unlike `reconcileBankStatement` above), so a row claiming to be a
 * card statement needs an actual arithmetic identity to pass its gate, not the
 * opaque `{ good: boolean }` marker `stmt()` uses for the bank family.
 */
function cardStmt() {
  return {
    cardLabel: "Barclaycard",
    periodStart: "2026-03-06",
    periodEnd: "2026-04-05",
    previousBalancePence: 10_000,
    newBalancePence: 10_000,
    transactions: [],
    unreadable: [],
  } as unknown as ParsedStatementRecord["parsed"];
}

describe("summarizeParsedFiles", () => {
  it("reports a file with no rows as unparsed", () => {
    expect(summarizeParsedFiles(["l1/jan.pdf"], [])).toEqual([
      { kind: "unparsed" },
    ] satisfies FileParseStatus[]);
  });

  it("reports a null path as no_file without consulting rows", () => {
    expect(summarizeParsedFiles([null], [])).toEqual([
      { kind: "no_file" },
    ] satisfies FileParseStatus[]);
  });

  it("keeps the result index-aligned with the paths given", () => {
    const statuses = summarizeParsedFiles(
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
    const statuses = summarizeParsedFiles(
      ["l1/jan.pdf"],
      [row({ outcome: "reconciled", parsed: stmt(false) })],
    );
    expect(statuses[0]).toEqual({
      kind: "failed",
      source: "bank",
      reconCode: "balance_mismatch",
      detail: "live detail",
    });
  });

  it("does NOT let a later parsed-null failure erase an earlier transcription", () => {
    // The append-only trap: a retry that dies at the signed-URL mint writes a `failed`
    // row with parsed: null AFTER a good attempt. Keeping "the latest row" would drop
    // the file out of the batch entirely — neither reconciled nor unparsed.
    const statuses = summarizeParsedFiles(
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
    const statuses = summarizeParsedFiles(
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
      source: "bank",
      reconCode: "transport_failed",
      detail: "upstream 529",
    });
  });

  it("ignores rows belonging to other files", () => {
    const statuses = summarizeParsedFiles(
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
    const statuses = summarizeParsedFiles(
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
    const statuses = summarizeParsedFiles(
      ["l1/jan.pdf"],
      [
        row({ parsed: stmt(false), parsedAt: "2026-08-05T00:00:00Z" }),
        row({ parsed: stmt(true), parsedAt: "2026-08-01T00:00:00Z" }),
      ],
    );
    expect(statuses[0].kind).toBe("failed");
  });

  it("routes a row by its PERSISTED sourceType, never by sniffing the parsed shape", () => {
    // A bank row and a card row for two different files, both genuinely valid
    // statements. Each must come back tagged with ITS OWN family — proving the
    // combinator dispatches by the stored column, not by which balance fields
    // happen to be present (a card row here carries no bank-shaped fields at
    // all, since `stmt()` is opaque; sniffing would have nothing to sniff).
    const statuses = summarizeParsedFiles(
      ["l1/jan.pdf", "l1/card.pdf"],
      [
        row({ filePath: "l1/jan.pdf", sourceType: "bank", parsed: stmt(true) }),
        row({
          filePath: "l1/card.pdf",
          sourceType: "credit_card",
          parsed: cardStmt(),
        }),
      ],
    );
    expect(statuses[0]).toMatchObject({ kind: "reconciled", source: "bank" });
    expect(statuses[1]).toMatchObject({
      kind: "reconciled",
      source: "credit_card",
    });
  });

  it("stamps a failed bank row with its family", () => {
    const statuses = summarizeParsedFiles(
      ["a.pdf"],
      [
        failedRow({
          filePath: "a.pdf",
          sourceType: "bank",
          reconCode: "balance_mismatch",
        }),
      ],
    );
    expect(statuses[0]).toMatchObject({ kind: "failed", source: "bank" });
  });

  it("stamps a failed credit card row with its family", () => {
    const statuses = summarizeParsedFiles(
      ["a.pdf"],
      [
        failedRow({
          filePath: "a.pdf",
          sourceType: "credit_card",
          reconCode: "missing_balances",
        }),
      ],
    );
    expect(statuses[0]).toMatchObject({
      kind: "failed",
      source: "credit_card",
    });
  });

  it("leaves unparsed and no_file without a family, because no row exists to name one", () => {
    const statuses = summarizeParsedFiles(["a.pdf", "b.pdf"], []);
    expect(statuses[0]).not.toHaveProperty("source");
    expect(statuses[1]).not.toHaveProperty("source");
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

/** A card statement that reconciles on its own — same reasoning as `bankStatement`,
 * against the REAL `reconcileCardBatch`/`reconcileCardStatement`. */
function cardStatement(
  over: Partial<ParsedCardStatement> = {},
): Reconciled<ParsedCardStatement> {
  return {
    cardLabel: "Barclaycard Platinum",
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    previousBalancePence: 50_000,
    newBalancePence: 50_000,
    transactions: [],
    unreadable: [],
    ...over,
  } as unknown as Reconciled<ParsedCardStatement>;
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

function bankStatus(over: Partial<ParsedBankStatement> = {}): FileParseStatus {
  return { kind: "reconciled", source: "bank", statement: bankStatement(over) };
}

function cardStatus(over: Partial<ParsedCardStatement> = {}): FileParseStatus {
  return {
    kind: "reconciled",
    source: "credit_card",
    statement: cardStatement(over),
  };
}

describe("assessBatchForGrouping", () => {
  it("is ready for a complete run whose periods and balances join up", () => {
    const verdict = assessBatchForGrouping([APRIL, MAY, JUNE].map(bankStatus));
    expect(verdict.kind).toBe("ready");
    if (verdict.kind !== "ready") return;
    expect(verdict.chains).toHaveLength(1);
    const [chain] = verdict.chains;
    // Period-ordered, which is what makes any figure derived from it read the run
    // in the order it happened.
    expect(chain.statements.map((s) => s.periodStart)).toEqual([
      "2025-04-06",
      "2025-05-06",
      "2025-06-06",
    ]);
  });

  it("is ready for a reconciled partial bank run with a missing month", () => {
    const verdict = assessBatchForGrouping([APRIL, JUNE].map(bankStatus));
    expect(verdict.kind).toBe("ready");
    if (verdict.kind !== "ready") return;
    expect(verdict.chains[0]?.statements).toHaveLength(2);
    expect(verdict.blocked).toEqual([]);
  });

  it("is UNCHAINED for the same month uploaded twice — the over-claim direction", () => {
    // Two filenames, one statement. Each reconciles individually, and
    // groupCandidates has no dedup, so that month's lines would be counted TWICE
    // and the customer would confirm a doubled merchant total.
    const verdict = assessBatchForGrouping([APRIL, APRIL, MAY].map(bankStatus));
    expect(verdict.kind).toBe("unchained");
  });

  it("is incomplete when any file is unparsed, failed or pathless", () => {
    for (const other of [
      { kind: "unparsed" } as const,
      { kind: "no_file" } as const,
      {
        kind: "failed",
        source: "bank",
        reconCode: "balance_mismatch",
        detail: null,
      } as const,
    ]) {
      expect(assessBatchForGrouping([bankStatus(APRIL), other])).toEqual({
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
    expect(
      assessBatchForGrouping([
        bankStatus({ periodStart: null, periodEnd: null }),
      ]),
    ).toEqual({ kind: "unchained", reason: "period_unreadable" });
  });

  it("still reports an overlap as a broken chain, not an unreadable period", () => {
    const overlapping = bankStatement({
      periodStart: "2025-05-01",
      periodEnd: "2025-06-05",
    });
    expect(
      assessBatchForGrouping([bankStatus(APRIL), bankStatus(overlapping)]),
    ).toEqual({
      kind: "unchained",
      reason: "broken",
    });
  });

  it("reports a dated statement alongside an undated one as a broken chain", () => {
    // Mixed causes resolve to the more serious reading: something here genuinely
    // cannot be ordered against its neighbour, so "unreadable period" alone would
    // understate it.
    expect(
      assessBatchForGrouping([
        bankStatus(APRIL),
        bankStatus({ periodStart: null, periodEnd: null }),
      ]),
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

  it("is terminal and ready with no chains when every file was held", () => {
    expect(
      assessBatchForGrouping([
        { kind: "held", source: "bank" },
        { kind: "held", source: "credit_card" },
      ]),
    ).toEqual({
      kind: "ready",
      chains: [],
      blocked: [
        { source: "bank", reason: "held" },
        { source: "credit_card", reason: "held" },
      ],
    });
  });

  it("keeps a healthy family usable when a sibling family was held", () => {
    const verdict = assessBatchForGrouping([
      bankStatus(APRIL),
      { kind: "held", source: "credit_card" },
    ]);
    expect(verdict.kind).toBe("ready");
    if (verdict.kind !== "ready") return;
    expect(verdict.chains).toHaveLength(1);
    expect(verdict.blocked).toContainEqual({
      source: "credit_card",
      reason: "held",
    });
  });

  /* ─────────────────── chain-awareness: the credit-card family ─────────────────── */

  describe("assessBatchForGrouping — chains", () => {
    it("is ready for a CARD-ONLY batch", () => {
      // Rich, 2026-09-04: "bank statements, and c card if they use also/instead".
      // Before chains this returned empty_batch and nothing reached categorisation.
      const verdict = assessBatchForGrouping([cardStatus()]);
      expect(verdict.kind).toBe("ready");
    });

    it("NEVER chains a bank statement to a card statement", () => {
      // Balances chosen so they WOULD join if the two were treated as one run.
      // Joining a card's new balance to a current account's opening balance is
      // meaningless arithmetic that can coincidentally pass.
      const verdict = assessBatchForGrouping([
        bankStatus({
          openingBalancePence: 45_000,
          closingBalancePence: 45_000,
        }),
        cardStatus({ previousBalancePence: 45_000, newBalancePence: 45_000 }),
      ]);
      expect(verdict.kind).toBe("ready");
      if (verdict.kind !== "ready") return;
      expect(verdict.chains).toHaveLength(2);
    });

    it("keeps a reconciled partial bank chain usable", () => {
      const verdict = assessBatchForGrouping([
        bankStatus(APRIL),
        bankStatus(JUNE),
      ]);
      expect(verdict.kind).toBe("ready");
      if (verdict.kind !== "ready") return;
      expect(verdict.chains.map((chain) => chain.source)).toEqual(["bank"]);
      expect(verdict.blocked).toEqual([]);
    });

    it("reports period_unreadable per CHAIN, not per batch", () => {
      // One bank statement + one card statement is a batch of TWO and two chains
      // of ONE, neither with a neighbour to gap against. Assessed at batch level
      // this reported `broken`, sending an operator to find a month that does not
      // exist.
      const verdict = assessBatchForGrouping([
        bankStatus({ periodStart: null, periodEnd: null }),
        cardStatus({ periodStart: null, periodEnd: null }),
      ]);
      expect(verdict).toEqual({
        kind: "unchained",
        reason: "period_unreadable",
      });
    });

    it("is incomplete when a file is unparsed, whatever its family", () => {
      expect(
        assessBatchForGrouping([cardStatus(), { kind: "unparsed" }]).kind,
      ).toBe("incomplete");
    });

    it("groups the healthy CARD chain while an overlapping BANK batch stays blocked", () => {
      // Task 2 REVERSES this test's old expectation on purpose — the old
      // assertion (`unchained`/`broken` for the whole batch) was the load-bearing
      // bug this plan exists to fix: a subbie with good bank statements and
      // broken card statements (or vice versa) got NOTHING categorised. The card
      // chain here reconciles cleanly on its own, so it must reach `ready` while
      // the bank family is reported as its own blocked entry, not as a batch-wide
      // refusal.
      const overlappingBank = bankStatement({
        periodStart: "2025-05-01",
        periodEnd: "2025-06-05",
      });
      const verdict = assessBatchForGrouping([
        bankStatus(APRIL),
        bankStatus(overlappingBank),
        cardStatus(), // reconciles fine on its own
      ]);
      expect(verdict.kind).toBe("ready");
      if (verdict.kind !== "ready") return;
      expect(verdict.chains.map((c) => c.source)).toEqual(["credit_card"]);
      expect(verdict.blocked).toEqual([{ source: "bank", reason: "broken" }]);
    });

    it("broken wins over period_unreadable when the two chains fail differently", () => {
      // The bank chain has an overlap (broken); the card chain is a lone
      // statement with no period dates (period_unreadable). `broken` must win
      // — it is the more serious reading and sends an operator to look for
      // something real, rather than the narrower "couldn't read a date".
      const verdict = assessBatchForGrouping([
        bankStatus(APRIL),
        bankStatus(
          bankStatement({ periodStart: "2025-05-01", periodEnd: "2025-06-05" }),
        ),
        cardStatus({ periodStart: null, periodEnd: null }),
      ]);
      expect(verdict).toEqual({ kind: "unchained", reason: "broken" });
    });
  });

  /* ──────────── the verdict becomes PER FAMILY (Task 2) ──────────── */

  describe("a batch with one good family and one bad", () => {
    // A second card period, contiguous with CARD_APRIL and carrying the same
    // (unchanged) previous/new balances as `cardStatement`'s own defaults — the
    // same trick APRIL/MAY/JUNE already use above: balances trivially match
    // because neither override touches them, so only the period dates decide
    // whether the chain joins.
    const CARD_APRIL = cardStatement({
      periodStart: "2025-04-06",
      periodEnd: "2025-05-05",
    });
    const CARD_MAY = cardStatement({
      periodStart: "2025-05-06",
      periodEnd: "2025-06-05",
    });
    const CARD_JUNE = cardStatement({
      periodStart: "2025-06-06",
      periodEnd: "2025-07-05",
    });

    it("is ready on the bank chain when every card file failed", () => {
      const verdict = assessBatchForGrouping([
        bankStatus(APRIL),
        bankStatus(MAY),
        {
          kind: "failed",
          source: "credit_card",
          reconCode: "missing_balances",
          detail: null,
        },
      ]);
      expect(verdict.kind).toBe("ready");
      if (verdict.kind !== "ready") return;
      expect(verdict.chains.map((c) => c.source)).toEqual(["bank"]);
      expect(verdict.blocked).toEqual([
        { source: "credit_card", reason: "unreadable" },
      ]);
    });

    it("is ready on the card chain when every bank file failed", () => {
      const verdict = assessBatchForGrouping([
        cardStatus(CARD_APRIL),
        cardStatus(CARD_MAY),
        {
          kind: "failed",
          source: "bank",
          reconCode: "balance_mismatch",
          detail: null,
        },
      ]);
      expect(verdict.kind).toBe("ready");
      if (verdict.kind !== "ready") return;
      expect(verdict.chains.map((c) => c.source)).toEqual(["credit_card"]);
      expect(verdict.blocked).toEqual([
        { source: "bank", reason: "unreadable" },
      ]);
    });

    it("blocks a family whose files all reconciled but whose chain does not join", () => {
      const overlappingBank = bankStatement({
        periodStart: "2025-05-01",
        periodEnd: "2025-06-05",
      });
      const verdict = assessBatchForGrouping([
        bankStatus(APRIL),
        bankStatus(overlappingBank),
        cardStatus(CARD_APRIL),
        cardStatus(CARD_MAY),
      ]);
      expect(verdict.kind).toBe("ready");
      if (verdict.kind !== "ready") return;
      expect(verdict.chains.map((c) => c.source)).toEqual(["credit_card"]);
      expect(verdict.blocked).toEqual([{ source: "bank", reason: "broken" }]);
    });

    it("is INCOMPLETE when every family failed to parse", () => {
      // Not `unchained`: a failure means we could not read everything, which is a
      // different operator-facing code from "we read it all and it does not join".
      const verdict = assessBatchForGrouping([
        {
          kind: "failed",
          source: "bank",
          reconCode: "missing_balances",
          detail: null,
        },
        {
          kind: "failed",
          source: "credit_card",
          reconCode: "missing_balances",
          detail: null,
        },
      ]);
      expect(verdict.kind).toBe("incomplete");
    });

    it("is unchained when no family is usable and every file DID parse", () => {
      const overlappingBank = bankStatement({
        periodStart: "2025-05-01",
        periodEnd: "2025-06-05",
      });
      const verdict = assessBatchForGrouping([
        bankStatus(APRIL),
        bankStatus(overlappingBank),
        cardStatus(CARD_APRIL),
        cardStatus(CARD_JUNE), // card chain broken — May missing
      ]);
      expect(verdict.kind).toBe("unchained");
    });

    it("is still incomplete while any file is unparsed, whatever the families say", () => {
      const verdict = assessBatchForGrouping([
        bankStatus(APRIL),
        bankStatus(MAY),
        { kind: "unparsed" },
      ]);
      expect(verdict.kind).toBe("incomplete");
    });

    it("is still incomplete on an unusable file", () => {
      const verdict = assessBatchForGrouping([
        bankStatus(APRIL),
        { kind: "no_file" },
      ]);
      expect(verdict.kind).toBe("incomplete");
    });

    it("blocks a family holding BOTH reconciled and failed statements, even beside a healthy family", () => {
      // The exact real-world shape this plan exists for (review fix 2,
      // 15 Sep 2026): a family is not "mostly fine" because most of its own
      // files reconciled — ANY failure in it is enough to block it, whatever
      // else is present. Without the "no failed statement" condition in the
      // rule, this bank family (2 reconciled, 1 failed) would wrongly reach
      // `chains` alongside the healthy card family, categorising incomplete
      // bank evidence as if it were the whole picture.
      const verdict = assessBatchForGrouping([
        bankStatus(APRIL),
        bankStatus(MAY),
        {
          kind: "failed",
          source: "bank",
          reconCode: "balance_mismatch",
          detail: null,
        },
        cardStatus(CARD_APRIL),
        cardStatus(CARD_MAY),
      ]);
      expect(verdict.kind).toBe("ready");
      if (verdict.kind !== "ready") return;
      expect(verdict.chains.map((c) => c.source)).toEqual(["credit_card"]);
      expect(verdict.blocked).toEqual([
        { source: "bank", reason: "unreadable" },
      ]);
    });
  });
});
