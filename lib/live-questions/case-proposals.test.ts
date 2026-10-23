import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CandidateLine } from "@/lib/expense-categorize/types";

/**
 * Every dependency is mocked at the module level, mirroring
 * app/api/admin/bank-statements/[batchId]/categorize/route.test.ts — the
 * pure summarisers (summarizeParsedFiles, candidateLinesForVerdict,
 * groupCandidates, summarizeProposals) already have their own unit tests, so
 * what's under test HERE is this module's OWN wiring: which store reads it
 * makes, in what order, and which `null` (or absence) maps to which
 * `CaseProposals` kind.
 *
 * `dedupeCandidateLines` (Task 9, lib/expense-categorize/dedupe-lines.ts) is
 * deliberately NOT mocked here, unlike everything else — its own suite covers
 * its logic, but the "several batches across dedupeCandidateLines meets the
 * real merge" test below (in the "across several batches" describe block)
 * needs the REAL function to prove the merge actually collapses a repeated
 * statement, not a mock that would pass regardless.
 */
const listBatchIdsForLead = vi.fn();
const getBatch = vi.fn();
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({ listBatchIdsForLead, getBatch }),
}));

const getParsedStatementsForBatch = vi.fn();
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: (id: string) => getParsedStatementsForBatch(id),
}));

const summarizeParsedFiles = vi.fn();
const assessBatchForGrouping = vi.fn();
// Spreads the REAL module and overrides only the two derivations this suite
// stands in for. `mergeBlockedFamilies` in particular must stay real: it is a
// pure dedupe with no reconciler behind it, and a stub could only disagree with
// the behaviour `BlockedDocumentsNotice` actually renders. A factory that
// returned a bare object would replace the whole module and make every export it
// omitted undefined at run time, which `tsc` does not catch.
vi.mock("@/lib/bank-statements/parsed-status", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/bank-statements/parsed-status")
  >()),
  summarizeParsedFiles: (paths: unknown, rows: unknown) =>
    summarizeParsedFiles(paths, rows),
  // The "may this batch be grouped at all" verdict — every file reconciled AND
  // the run joins up — is one shared derivation, tested against the real
  // reconcileBankBatch/reconcileCardBatch in
  // lib/bank-statements/parsed-status.test.ts. Mocked here for the same reason
  // as summarizeParsedFiles: what is under test is which verdict maps to which
  // CaseProposals kind.
  assessBatchForGrouping: (statuses: unknown) =>
    assessBatchForGrouping(statuses),
}));

const getProposalsForBatch = vi.fn();
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: (id: string) => getProposalsForBatch(id),
}));

const taxYearFor = vi.fn();
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ taxYearFor }),
}));

const summarizeProposals = vi.fn();
vi.mock("@/lib/bank-statements/proposal-status", () => ({
  summarizeProposals: (groups: unknown, rows: unknown) =>
    summarizeProposals(groups, rows),
}));

const candidateLinesForVerdict = vi.fn();
vi.mock("@/lib/expense-categorize/candidate-lines", () => ({
  candidateLinesForVerdict: (verdict: unknown, resolveSourceIndex: unknown) =>
    candidateLinesForVerdict(verdict, resolveSourceIndex),
}));

const groupCandidates = vi.fn();
vi.mock("@/lib/expense-categorize/merchant", () => ({
  groupCandidates: (lines: unknown) => groupCandidates(lines),
}));

import { loadCaseProposals } from "@/lib/live-questions/case-proposals";

/** A batch row with one file, unless overridden — the common case. */
function batchRow(paths: (string | null)[] = ["a.pdf"]) {
  return {
    id: "batch-1",
    leadId: "lead-1",
    // Carried through to the screen so it can NAME the case it is showing —
    // a count and a date, never a filename or a path.
    uploadedAt: "2026-09-01T10:00:00.000Z",
    files: paths.map((path, i) => ({
      name: `file-${i}`,
      type: "application/pdf",
      size: 1,
      path,
    })),
  };
}

/** A parsed_statements row opaque to every mock here — summarizeParsedFiles
 * is mocked directly, so nothing ever inspects its shape beyond filePath. */
function parsedRow(filePath: string) {
  return { filePath, sentinel: `row-${filePath}` };
}

/** A reconciled statement, distinct-by-reference so a test can assert the
 * exact statement candidateLinesForVerdict was called with. */
const RECONCILED_STATEMENT = { sentinel: "reconciled-statement" };

/** A "ready" verdict wrapping one bank chain holding the given statements —
 * the shape every test that needs a groupable batch builds. `blocked` is
 * always present (empty by default), matching the real verdict's contract —
 * a test that needs a blocked family overrides it explicitly. */
function readyVerdict(statements: unknown[]) {
  return {
    kind: "ready",
    chains: [{ source: "bank", statements }],
    blocked: [],
  };
}

/** The normalised lines candidateLinesForVerdict hands to groupCandidates.
 * A REAL (if arbitrary) `CandidateLine` rather than an opaque sentinel,
 * because the merge now runs every batch's lines through the real, un-mocked
 * `dedupeCandidateLines` before `groupCandidates` ever sees them — what
 * `groupCandidates` itself does with a line is still covered by its own
 * suite, but the shape has to survive the dedupe step first. */
const LINES: CandidateLine[] = [
  { date: "2025-06-01", description: "sentinel-line", moneyOutPence: 100 },
];

/** A group and a proposal, opaque and distinct-by-reference (groupCandidates/
 * summarizeProposals are mocked directly, so their real shapes never matter to
 * this test file). */
const GROUP = { sentinel: "group" };
const PROPOSAL = { sentinel: "proposal" };

describe("loadCaseProposals", () => {
  // Every mock is shared module state across `it` blocks (vi.fn() declared
  // once, above), so leaving call counts/return values in place would let
  // an earlier test's setup leak into a later assertion.
  afterEach(() => {
    vi.clearAllMocks();
  });

  beforeEach(() => {
    taxYearFor.mockResolvedValue("2025/26");
    // Default: a complete, chained batch — the only verdict that permits
    // grouping. Every test about an incomplete or unchained batch overrides it.
    assessBatchForGrouping.mockReturnValue(
      readyVerdict([RECONCILED_STATEMENT]),
    );
    candidateLinesForVerdict.mockReturnValue(LINES);
  });

  it("rebuilds a classified merchant from in-year lines only", async () => {
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow());
    getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
    ]);
    candidateLinesForVerdict.mockReturnValue([
      { date: "2026-04-05", description: "Builder", moneyOutPence: 100 },
      { date: "2026-04-06", description: "Builder", moneyOutPence: 200 },
    ]);
    groupCandidates.mockReturnValue([GROUP]);
    getProposalsForBatch.mockResolvedValue([{ sentinel: "row" }]);
    summarizeProposals.mockReturnValue({
      proposals: [PROPOSAL],
      missingMerchantKeys: [],
      attempted: true,
    });
    expect((await loadCaseProposals("lead-1")).kind).toBe("ready");
    expect(groupCandidates).toHaveBeenCalledWith([
      { date: "2026-04-05", description: "Builder", moneyOutPence: 100 },
    ]);
  });

  it("does not use a proposal classified for another tax year", async () => {
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow());
    getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
    ]);
    groupCandidates.mockReturnValue([GROUP]);
    getProposalsForBatch.mockResolvedValue([
      { taxYear: "2024/25", sentinel: "old-row" },
    ]);
    summarizeProposals.mockReturnValue({
      proposals: [],
      missingMerchantKeys: ["builder"],
      attempted: false,
    });
    expect((await loadCaseProposals("lead-1")).kind).toBe(
      "awaiting_processing",
    );
    expect(summarizeProposals).toHaveBeenCalledWith([GROUP], []);
  });

  it("keeps typed file families aligned with the names in the contributing batch", async () => {
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    const batch = batchRow(["one.pdf", "two.pdf"]);
    getBatch.mockResolvedValue({
      ...batch,
      files: [
        {
          ...batch.files[0],
          name: "card-looking-bank.pdf",
          sourceType: "bank",
        },
        { ...batch.files[1], name: "plain.pdf", sourceType: "credit_card" },
      ],
    });
    getParsedStatementsForBatch.mockResolvedValue([
      parsedRow("one.pdf"),
      parsedRow("two.pdf"),
    ]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      { kind: "reconciled", source: "credit_card", statement: {} },
    ]);
    groupCandidates.mockReturnValue([GROUP]);
    getProposalsForBatch.mockResolvedValue([]);
    summarizeProposals.mockReturnValue({
      proposals: [PROPOSAL],
      missingMerchantKeys: [],
      attempted: true,
    });

    const result = await loadCaseProposals("lead-1");
    expect(result.kind).toBe("ready");
    if (result.kind !== "ready") return;
    expect(result.fileNames).toEqual(["card-looking-bank.pdf", "plain.pdf"]);
    expect(result.fileFamilies).toEqual(["bank", "credit_card"]);
  });

  it("returns a lone batch's proposals, regrouped from the live parse", async () => {
    // Retitled from "returns the NEWEST batch's proposals..." (Task 10, 16
    // Sep 2026): this fixture's two mocks (getBatch, getParsedStatementsForBatch,
    // etc.) all return the SAME value regardless of the id they are called
    // with, which made the old two-id version of this test pass under the
    // new every-batch behaviour for a coincidental reason (dedupeCandidateLines
    // happened to collapse the resulting duplicate line) rather than a real
    // one — see "the source-file resolver..." and the "across several
    // batches" describe block below for the tests that actually exercise
    // more than one batch. This test is now a genuine single-batch fixture.
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
    ]);
    groupCandidates.mockReturnValue([GROUP]);
    getProposalsForBatch.mockResolvedValue([{ sentinel: "row" }]);
    summarizeProposals.mockReturnValue({
      proposals: [PROPOSAL],
      missingMerchantKeys: ["some-merchant"],
      attempted: true,
    });

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({
      kind: "ready",
      proposals: [PROPOSAL],
      missingMerchantKeys: ["some-merchant"],
      // Returned so the page can offer "open the statement behind this payment".
      // The one contributing batch's id — a stale id here would address a
      // real document of theirs from a batch these proposals were not
      // actually built from.
      batchId: "batch-1",
      fileNames: ["file-0"],

      sourceBatches: [
        { batchId: "batch-1", fileNames: ["file-0"], fileFamilies: [null] },
      ],

      fileFamilies: [null],
      coverageFiles: [
        {
          name: "file-0",
          family: "bank",
          state: "read",
          periodStart: null,
          periodEnd: null,
          address: { kind: "batch_index", groupId: "batch-1", index: 0 },
        },
      ],

      // How many documents these questions came from, and when they arrived.
      // The screen renders both so an empty or stale case cannot be mistaken
      // for a failed parse — which cost an hour on 10 Sep 2026.
      fileCount: 1,
      uploadedAt: "2026-09-01T10:00:00.000Z",
      // Nothing was blocked in this fixture — `readyVerdict`'s default.
      blockedFamilies: [],
    });
    expect(getBatch).toHaveBeenCalledWith("batch-1");
    expect(getParsedStatementsForBatch).toHaveBeenCalledWith("batch-1");
    expect(getProposalsForBatch).toHaveBeenCalledWith("batch-1");
    // filePaths come from the BATCH's own file list (getBatch), not derived
    // from the parsed rows — pinning the exact argument is what would catch a
    // regression back to a rows-derived list, since `.mockReturnValue` alone
    // would pass either way regardless of what was passed in.
    expect(summarizeParsedFiles).toHaveBeenCalledWith(
      ["a.pdf"],
      [parsedRow("a.pdf")],
    );
    // candidateLinesForVerdict is fed the LIVE verdict, not the stored row,
    // plus the resolver that stamps each line with the file it came from.
    // groupCandidates then receives exactly what candidateLinesForVerdict gave
    // back, passed through the real dedupeCandidateLines (a no-op here, since
    // there is only one line) — the hand-off this module owns.
    expect(candidateLinesForVerdict).toHaveBeenCalledWith(
      readyVerdict([RECONCILED_STATEMENT]),
      expect.any(Function),
    );
    expect(groupCandidates).toHaveBeenCalledWith(LINES);
    expect(summarizeProposals).toHaveBeenCalledWith(
      [GROUP],
      [{ sentinel: "row" }],
    );
  });

  it("returns 'none' when the lead has no batch", async () => {
    listBatchIdsForLead.mockResolvedValue([]);

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({ kind: "none" });
    // No batch to read, so nothing further is ever attempted.
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("distinguishes 'nothing uploaded' from 'uploaded but not processed'", async () => {
    listBatchIdsForLead.mockResolvedValue([]);
    // Nobody uploaded anything. This subbie may be labour-only and is
    // entitled to authorise a return with no bank-derived expenses.
    expect(await loadCaseProposals("lead-1")).toEqual({ kind: "none" });

    vi.clearAllMocks();
    assessBatchForGrouping.mockReturnValue(
      readyVerdict([RECONCILED_STATEMENT]),
    );
    candidateLinesForVerdict.mockReturnValue(LINES);
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
    ]);
    groupCandidates.mockReturnValue([GROUP]);
    getProposalsForBatch.mockResolvedValue([]);
    // `clearAllMocks` only clears call history, not a prior test's
    // `mockReturnValue` — so summarizeProposals needs its own explicit
    // "nobody has categorised this batch" result here, or it would carry
    // over the "ready" shape an earlier test left behind.
    summarizeProposals.mockReturnValue({
      proposals: [],
      missingMerchantKeys: [],
      attempted: false,
    });
    // They uploaded and nobody has run categorise. Their expenses exist and
    // are missing from the figure — they must not authorise this silently.
    expect(await loadCaseProposals("lead-1")).toEqual({
      kind: "awaiting_processing",
    });
  });

  it("returns 'awaiting_processing' when a fully-reconciled batch has no proposals yet", async () => {
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
    ]);
    groupCandidates.mockReturnValue([GROUP]);
    getProposalsForBatch.mockResolvedValue([]);
    summarizeProposals.mockReturnValue({
      proposals: [],
      missingMerchantKeys: ["some-merchant"],
      attempted: false,
    });

    const result = await loadCaseProposals("lead-1");

    // "No batch" is the honest empty state; "batch uploaded but never
    // categorised" is the dangerous one — the two must read differently to
    // a caller deciding whether it is safe to authorise a figure.
    expect(result).toEqual({ kind: "awaiting_processing" });
  });

  it("returns 'unavailable' — never 'none' — when the batch list read fails", async () => {
    listBatchIdsForLead.mockResolvedValue(null);

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({ kind: "unavailable" });
  });

  it("returns 'unavailable' when the parsed-rows read fails", async () => {
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue(null);

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({ kind: "unavailable" });
    // A read failure this early must never reach the proposal read.
    expect(getProposalsForBatch).not.toHaveBeenCalled();
  });

  it("returns 'unavailable' — distinct from a parsed-rows failure — when the proposal-rows read fails", async () => {
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
    ]);
    groupCandidates.mockReturnValue([GROUP]);
    getProposalsForBatch.mockResolvedValue(null);

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({ kind: "unavailable" });
    // A missing proposal read must never reach summarizeProposals — there is
    // nothing honest it could be called with.
    expect(summarizeProposals).not.toHaveBeenCalled();
  });

  it("returns 'awaiting_processing' when the batch's ONLY family fails to reconcile, leaving no family usable", async () => {
    // Retitled from "...rather than partial proposals when one of the
    // batch's files failed to reconcile" (Task 2 review, 15 Sep 2026): that
    // framing claimed a universal rule which is no longer true — a failed
    // file blocks ONLY its own family now, and a batch CAN return real,
    // partial proposals when a different family is healthy (see the next
    // test). This case is still correctly `awaiting_processing` because both
    // files here are the SAME family (bank), so the one failure leaves that
    // family — the only one present — with no usable chain at all.
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf", "b.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([
      parsedRow("a.pdf"),
      parsedRow("b.pdf"),
    ]);
    // One bank file reconciled, the other failed its balance check, and
    // there is no card family present to fall back on.
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      {
        kind: "failed",
        source: "bank",
        reconCode: "balance_mismatch",
        detail: null,
      },
    ]);
    assessBatchForGrouping.mockReturnValue({
      kind: "incomplete",
      reconciled: 1,
      files: 2,
    });

    const result = await loadCaseProposals("lead-1");

    // The batch exists and has real, unreconciled spend on it — not the same
    // as no batch at all, so a caller deciding whether to authorise must be
    // able to tell the two apart.
    expect(result).toEqual({ kind: "awaiting_processing" });
    // No usable family at all, so candidateLinesForVerdict must never be
    // called — there is nothing honest it could be handed.
    expect(candidateLinesForVerdict).not.toHaveBeenCalled();
  });

  it("returns REAL proposals from the usable family when a DIFFERENT family is blocked (Task 2)", async () => {
    // The exact shape this plan exists for: a healthy bank chain alongside a
    // card family whose files failed. `assessBatchForGrouping` now returns
    // `ready` on the bank chain alone, carrying the card family in
    // `blocked` — this module must build real proposals from the usable
    // family rather than folding a genuinely partial-but-real verdict into
    // `awaiting_processing`, AND carry `blocked` across as `blockedFamilies`
    // so the screen can disclose it (Task 5).
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf", "b.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([
      parsedRow("a.pdf"),
      parsedRow("b.pdf"),
    ]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      {
        kind: "failed",
        source: "credit_card",
        reconCode: "missing_balances",
        detail: null,
      },
    ]);
    const partialVerdict = {
      kind: "ready",
      chains: [{ source: "bank", statements: [RECONCILED_STATEMENT] }],
      blocked: [{ source: "credit_card", reason: "unreadable" }],
    };
    assessBatchForGrouping.mockReturnValue(partialVerdict);
    candidateLinesForVerdict.mockReturnValue(LINES);
    groupCandidates.mockReturnValue([GROUP]);
    getProposalsForBatch.mockResolvedValue([{ sentinel: "row" }]);
    summarizeProposals.mockReturnValue({
      proposals: [PROPOSAL],
      missingMerchantKeys: [],
      attempted: true,
    });

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({
      kind: "ready",
      proposals: [PROPOSAL],
      missingMerchantKeys: [],
      batchId: "batch-1",
      fileNames: ["file-0", "file-1"],

      sourceBatches: [
        {
          batchId: "batch-1",
          fileNames: ["file-0", "file-1"],
          fileFamilies: [null, null],
        },
      ],

      fileFamilies: [null, null],
      coverageFiles: [
        {
          name: "file-0",
          family: "bank",
          state: "read",
          periodStart: null,
          periodEnd: null,
          address: { kind: "batch_index", groupId: "batch-1", index: 0 },
        },
        {
          name: "file-1",
          family: "credit_card",
          state: "unreadable",
          periodStart: null,
          periodEnd: null,
          address: { kind: "batch_index", groupId: "batch-1", index: 1 },
        },
      ],

      fileCount: 2,
      uploadedAt: "2026-09-01T10:00:00.000Z",
      // Carried straight off the verdict, never re-derived — see the module
      // doc on `CaseProposals.blockedFamilies`.
      blockedFamilies: [{ source: "credit_card", reason: "unreadable" }],
    });
    // The PARTIAL verdict — chains AND blocked together — is what reached
    // candidateLinesForVerdict unmodified: this module needed no special
    // case for `blocked` to get here, only the existing `kind === "ready"`
    // check, exactly as for a fully-usable batch.
    expect(candidateLinesForVerdict).toHaveBeenCalledWith(
      partialVerdict,
      expect.any(Function),
    );
  });

  it("returns 'awaiting_processing' when the batch has a file nobody has parsed yet, even though the parsed rows that DO exist all reconciled", async () => {
    // Three files on the batch, but only ONE parsed_statements row — the
    // other two files have never been attempted. Judging completeness from
    // the rows alone (rather than the batch's own file list) would miss
    // this entirely and silently group only the one file's spend.
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf", "b.pdf", "c.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      { kind: "unparsed" },
      { kind: "unparsed" },
    ]);
    assessBatchForGrouping.mockReturnValue({
      kind: "incomplete",
      reconciled: 1,
      files: 3,
    });

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({ kind: "awaiting_processing" });
    expect(candidateLinesForVerdict).not.toHaveBeenCalled();
    // The one assertion that actually GUARDS the getBatch deviation: a buggy
    // implementation that still calls getBatch (satisfying every assertion
    // above) but derives filePaths from the parsed rows instead of
    // `batch.files` would call summarizeParsedFiles with only `["a.pdf"]` —
    // silently treating the batch as fully reconciled on 1 of 3 files. This
    // pins the THREE-file list the batch actually holds.
    expect(summarizeParsedFiles).toHaveBeenCalledWith(
      ["a.pdf", "b.pdf", "c.pdf"],
      [parsedRow("a.pdf")],
    );
  });

  it("returns 'awaiting_processing' when every file reconciled but the batch does not JOIN UP", async () => {
    // The case per-file reconciliation cannot see, and the one that reaches a
    // customer: a MISSING MONTH (April–June plus August–March) would group a
    // partial year, so every merchant total shown is understated and the customer
    // confirms understated spend; the same statement uploaded TWICE reconciles
    // twice and groupCandidates has no dedup, so that month's lines are counted
    // twice and they confirm a doubled total. Both arrive here as `unchained` —
    // the gap/overlap distinction is made against real statements in
    // lib/bank-statements/parsed-status.test.ts — and both must be
    // `awaiting_processing` rather than figures nobody can tell are wrong.
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf", "b.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([
      parsedRow("a.pdf"),
      parsedRow("b.pdf"),
    ]);
    const STATUSES = [
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
    ];
    summarizeParsedFiles.mockReturnValue(STATUSES);
    // The reason is irrelevant HERE on purpose: every unchained verdict is
    // `awaiting_processing` to the customer, because a reason that names a
    // missing month is operator vocabulary, not something to show the person
    // whose spend it misstates.
    assessBatchForGrouping.mockReturnValue({
      kind: "unchained",
      reason: "broken",
    });

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({ kind: "awaiting_processing" });
    expect(candidateLinesForVerdict).not.toHaveBeenCalled();
    expect(getProposalsForBatch).not.toHaveBeenCalled();
    // Fed the shared summariser's own statuses, never a second derivation of its
    // own — the drift a single verdict exists to prevent.
    expect(assessBatchForGrouping).toHaveBeenCalledWith(STATUSES);
  });

  it("groups the CHAIN-ORDERED statements the verdict returns", async () => {
    // reconcileBankBatch sorts by period start, so the verdict's statements read
    // the run in the order it happened — not the order the files were uploaded.
    const ORDERED = [{ sentinel: "period-ordered" }];
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
    ]);
    assessBatchForGrouping.mockReturnValue(readyVerdict(ORDERED));
    groupCandidates.mockReturnValue([GROUP]);
    getProposalsForBatch.mockResolvedValue([{ sentinel: "row" }]);
    summarizeProposals.mockReturnValue({
      proposals: [PROPOSAL],
      missingMerchantKeys: [],
      attempted: true,
    });

    await loadCaseProposals("lead-1");

    expect(candidateLinesForVerdict).toHaveBeenCalledWith(
      readyVerdict(ORDERED),
      expect.any(Function),
    );
  });

  it("returns 'none' when the reconciled batch has no money-out lines", async () => {
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
    ]);
    groupCandidates.mockReturnValue([]);
    getProposalsForBatch.mockResolvedValue([]);

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({ kind: "none" });
    // Task 10 (16 Sep 2026) moved the proposal-rows read INSIDE the per-batch
    // loop, so it now runs before the merged-across-every-batch
    // `groups.length === 0` check rather than after it — a batch's own
    // proposal rows are read unconditionally as part of building its
    // contribution, whether or not the FINAL merge ends up empty. What must
    // still never happen with no money-out lines is calling
    // `summarizeProposals` — there is no group for it to summarise.
    expect(getProposalsForBatch).toHaveBeenCalledWith("batch-1");
    expect(summarizeProposals).not.toHaveBeenCalled();
  });

  it("returns 'unavailable' when the batch row itself cannot be read", async () => {
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(null);

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({ kind: "unavailable" });
    expect(getParsedStatementsForBatch).not.toHaveBeenCalled();
  });

  // NOTE on getBatch's own never-throws contract: this file mocks
  // getBankStatementStore entirely, so a client-level rejection inside
  // getBatch can't be exercised HERE — that half is covered at the store
  // layer instead ("returns null, rather than letting a client-level
  // rejection propagate..." in lib/bank-statements/store.test.ts). Together
  // the two tests prove the full chain: a thrown rejection inside the
  // Supabase client yields `null` from getBatch (store test), and `null`
  // from getBatch yields `unavailable` from loadCaseProposals (the test
  // immediately above, using the same mocked-null path).

  it("returns 'awaiting_processing' when the batch holds zero files", async () => {
    // The edge `assessBatchForGrouping` handles explicitly: with no files,
    // filePaths is `[]`, so `summarizeParsedFiles` returns `[]` too, and
    // `[].every(...)` would be vacuously true — a zero-file batch would read as
    // "fully reconciled" and fall through to `groupCandidates([])`. The verdict
    // reports it `incomplete` instead, which now maps to `awaiting_processing`
    // rather than `none` — the batch row exists, so this is not the same as
    // no upload at all.
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow([]));
    getParsedStatementsForBatch.mockResolvedValue([]);
    summarizeParsedFiles.mockReturnValue([]);
    assessBatchForGrouping.mockReturnValue({
      kind: "incomplete",
      reconciled: 0,
      files: 0,
    });

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({ kind: "awaiting_processing" });
    expect(summarizeParsedFiles).toHaveBeenCalledWith([], []);
    expect(candidateLinesForVerdict).not.toHaveBeenCalled();
  });

  it("returns 'awaiting_processing' when one of the batch's file entries carries no path", async () => {
    // A `BankFile` whose jsonb entry has no `path` (never signed, never
    // transmitted) surfaces from summarizeParsedFiles as `{ kind: "no_file" }`
    // — not "reconciled" and not "unparsed" — so it must fail the
    // all-reconciled check same as any other non-reconciled status.
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow([null, "b.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([parsedRow("b.pdf")]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "no_file" },
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
    ]);
    assessBatchForGrouping.mockReturnValue({
      kind: "incomplete",
      reconciled: 1,
      files: 2,
    });

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({ kind: "awaiting_processing" });
    expect(summarizeParsedFiles).toHaveBeenCalledWith(
      [null, "b.pdf"],
      [parsedRow("b.pdf")],
    );
    expect(candidateLinesForVerdict).not.toHaveBeenCalled();
  });

  it("returns 'ready' with an EMPTY proposals array when the batch was categorised but every stored row was unusable", async () => {
    // `attempted: true` with `proposals: []` is legitimately reachable: the
    // batch WAS categorised (rows exist), but every row's stored outcome
    // failed to rebuild (e.g. a stale category id, or an unrecognised
    // outcome string — see summarizeProposals' own tests). Collapsing this
    // into `none` would hide spend nobody has actually categorised behind
    // the same "nothing to ask about yet" empty state a never-attempted
    // batch gets — worth flagging for Task 8 (the page), which must not
    // assume `ready` always carries at least one proposal.
    listBatchIdsForLead.mockResolvedValue(["batch-1"]);
    getBatch.mockResolvedValue(batchRow(["a.pdf"]));
    getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
    summarizeParsedFiles.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
    ]);
    groupCandidates.mockReturnValue([GROUP]);
    getProposalsForBatch.mockResolvedValue([{ sentinel: "unusable-row" }]);
    summarizeProposals.mockReturnValue({
      proposals: [],
      missingMerchantKeys: ["some-merchant"],
      attempted: true,
    });

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({
      kind: "ready",
      proposals: [],
      missingMerchantKeys: ["some-merchant"],
      batchId: "batch-1",
      fileNames: ["file-0"],

      sourceBatches: [
        { batchId: "batch-1", fileNames: ["file-0"], fileFamilies: [null] },
      ],

      fileFamilies: [null],
      coverageFiles: [
        {
          name: "file-0",
          family: "bank",
          state: "read",
          periodStart: null,
          periodEnd: null,
          address: { kind: "batch_index", groupId: "batch-1", index: 0 },
        },
      ],

      fileCount: 1,
      uploadedAt: "2026-09-01T10:00:00.000Z",
      // Nothing was blocked in this fixture — `readyVerdict`'s default.
      blockedFamilies: [],
    });
  });

  /**
   * The source-index resolver — what lets a payment on the customer's screen open
   * the statement it was transcribed from.
   *
   * Asserted by CALLING the resolver `loadCaseProposals` handed to
   * `candidateLinesForVerdict`, rather than by checking a stamped line:
   * `candidateLinesForVerdict`/`groupCandidates` are mocked here (their own
   * stamping is tested in lib/expense-categorize/candidate-lines.test.ts and
   * merchant.test.ts), so the resolver is the whole of this module's own
   * contribution.
   */
  describe("the source-file resolver it passes to candidateLinesForVerdict", () => {
    /** The resolver from the most recent candidateLinesForVerdict call. */
    function resolverFromCall() {
      const call = candidateLinesForVerdict.mock.calls.at(-1);
      const resolve = call?.[1] as
        | ((statement: unknown) => number | null)
        | undefined;
      if (!resolve) throw new Error("candidateLinesForVerdict got no resolver");
      return resolve;
    }

    it("maps each statement to its own position in the batch's file list", async () => {
      // TWO files, and the reconciled statements in the OPPOSITE order to the
      // batch's file list — which is the real case, since reconcileBankBatch
      // re-sorts by period start. Keying on the statement object is what makes
      // the mapping survive that; a position-based one would cross the two over
      // and open the wrong month, looking entirely correct on screen.
      const first = { sentinel: "april" };
      const second = { sentinel: "may" };
      listBatchIdsForLead.mockResolvedValue(["batch-1"]);
      getBatch.mockResolvedValue(batchRow(["april.pdf", "may.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([
        parsedRow("april.pdf"),
        parsedRow("may.pdf"),
      ]);
      summarizeParsedFiles.mockReturnValue([
        { kind: "reconciled", source: "bank", statement: first },
        { kind: "reconciled", source: "bank", statement: second },
      ]);
      assessBatchForGrouping.mockReturnValue(readyVerdict([second, first]));
      groupCandidates.mockReturnValue([GROUP]);
      getProposalsForBatch.mockResolvedValue([{ sentinel: "row" }]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      await loadCaseProposals("lead-1");
      const resolve = resolverFromCall();

      // 0 asserted explicitly: it is the first file and so the commonest value,
      // and it is falsy — the one a `!index` guard downstream would silently drop.
      expect(resolve(first)).toBe(0);
      expect(resolve(second)).toBe(1);
    });

    it("returns null for a statement the batch has no path for", async () => {
      // A file the batch lists with no storage path. Its INDEX would address a
      // document nothing can open, so the resolver withholds it rather than
      // handing back a position — null renders no link, which is honest, where a
      // link that always errors is not.
      const pathless = { sentinel: "pathless" };
      listBatchIdsForLead.mockResolvedValue(["batch-1"]);
      getBatch.mockResolvedValue(batchRow([null]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("x.pdf")]);
      summarizeParsedFiles.mockReturnValue([
        { kind: "reconciled", source: "bank", statement: pathless },
      ]);
      assessBatchForGrouping.mockReturnValue(readyVerdict([pathless]));
      groupCandidates.mockReturnValue([GROUP]);
      getProposalsForBatch.mockResolvedValue([{ sentinel: "row" }]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      await loadCaseProposals("lead-1");

      expect(resolverFromCall()(pathless)).toBeNull();
    });

    it("returns null for a statement it has never seen", async () => {
      listBatchIdsForLead.mockResolvedValue(["batch-1"]);
      getBatch.mockResolvedValue(batchRow(["a.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      summarizeParsedFiles.mockReturnValue([
        { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      ]);
      groupCandidates.mockReturnValue([GROUP]);
      getProposalsForBatch.mockResolvedValue([{ sentinel: "row" }]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      await loadCaseProposals("lead-1");

      expect(resolverFromCall()({ sentinel: "stranger" })).toBeNull();
    });
  });

  /**
   * Task 10 (16 Sep 2026): one submit posts ONE BATCH PER ACCOUNT
   * (StatementUploadForm's own module doc), so `listBatchIdsForLead` can
   * return several ids for a single lead. These tests are translated from
   * the plan's own snippets rather than copied verbatim: this file mocks
   * `summarizeProposals`, `candidateLinesForVerdict` and `groupCandidates`
   * (see the top-of-file comment), so assertions on grouped OUTPUT
   * (`group.lines`, `group.merchantKey`) are unreachable here — what this
   * module owns, and what these tests pin instead, is which store reads it
   * makes per batch and what it hands to those mocked collaborators.
   * `dedupeCandidateLines` is the one collaborator left un-mocked, so the
   * "does not double-count" test below exercises the real function.
   */
  describe("loadCaseProposals across several batches", () => {
    it("includes every account, not just the newest batch", async () => {
      // Two ready batches. Every store mock returns a fixed value regardless
      // of which id it is called with, so the only way to tell the two
      // batches apart in the assertions below is which arguments each mock
      // was called WITH, and which real CandidateLine reached groupCandidates.
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch.mockResolvedValue(batchRow(["a.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      getProposalsForBatch.mockResolvedValue([]);
      const lineFromB2: CandidateLine[] = [
        {
          date: "2025-06-02",
          description: "TOOLSTATION 99",
          moneyOutPence: 3000,
        },
      ];
      const lineFromB1: CandidateLine[] = [
        {
          date: "2025-06-01",
          description: "SCREWFIX 1234",
          moneyOutPence: 4200,
        },
      ];
      // b2 is processed first (listBatchIdsForLead is newest-first), so the
      // first candidateLinesForVerdict call is for b2 and the second for b1.
      candidateLinesForVerdict
        .mockReturnValueOnce(lineFromB2)
        .mockReturnValueOnce(lineFromB1);
      groupCandidates.mockReturnValue([GROUP]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      const result = await loadCaseProposals("lead-1");
      expect(result.kind).toBe("ready");
      if (result.kind === "ready") {
        expect(result.coverageFiles.map((file) => file.address)).toEqual([
          { kind: "batch_index", groupId: "b2", index: 0 },
          { kind: "batch_index", groupId: "b1", index: 0 },
        ]);
      }

      // BOTH batches were read — the whole point of this task: a subbie who
      // sent two accounts must have both looked at, not just the newest.
      expect(getBatch).toHaveBeenCalledWith("b2");
      expect(getBatch).toHaveBeenCalledWith("b1");
      expect(getParsedStatementsForBatch).toHaveBeenCalledWith("b2");
      expect(getParsedStatementsForBatch).toHaveBeenCalledWith("b1");
      expect(getProposalsForBatch).toHaveBeenCalledWith("b2");
      expect(getProposalsForBatch).toHaveBeenCalledWith("b1");
      // groupCandidates receives the CONCATENATION of both batches' lines —
      // the observable proof that neither account's spend was dropped. (The
      // two lines are distinct, so dedupeCandidateLines — real here — is a
      // no-op and does not disturb this assertion.)
      expect(groupCandidates).toHaveBeenCalledWith([
        ...lineFromB2,
        ...lineFromB1,
      ]);
    });

    it("groups every batch's lines in a SINGLE call, not once per batch and concatenated", async () => {
      // Renamed from "counts one merchant once when it appears in both
      // accounts": grouping BY merchant key is groupCandidates' own job and
      // is already covered by its own suite. What THIS task adds is that
      // grouping happens once over the merged array — grouping per batch and
      // concatenating the results would give one merchant two cards.
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch.mockResolvedValue(batchRow(["a.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      getProposalsForBatch.mockResolvedValue([]);
      const lineFromB2: CandidateLine[] = [
        {
          date: "2025-06-02",
          description: "SCREWFIX 1234",
          moneyOutPence: 3000,
        },
      ];
      const lineFromB1: CandidateLine[] = [
        {
          date: "2025-06-01",
          description: "SCREWFIX 1234",
          moneyOutPence: 4200,
        },
      ];
      candidateLinesForVerdict
        .mockReturnValueOnce(lineFromB2)
        .mockReturnValueOnce(lineFromB1);
      groupCandidates.mockReturnValue([GROUP]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      await loadCaseProposals("lead-1");

      expect(groupCandidates).toHaveBeenCalledTimes(1);
      expect(groupCandidates).toHaveBeenCalledWith([
        ...lineFromB2,
        ...lineFromB1,
      ]);
    });

    it("does not double-count the same statement sent twice", async () => {
      // The one place the REAL dedupeCandidateLines meets the real merge:
      // both batches hand back an equal (same date, same normalised
      // description, same pence) but DISTINCT-BY-REFERENCE line, mirroring a
      // statement genuinely submitted twice across two batches.
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch.mockResolvedValue(batchRow(["a.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      getProposalsForBatch.mockResolvedValue([]);
      const sameLine = (): CandidateLine[] => [
        {
          date: "2025-06-01",
          description: "SCREWFIX 1234",
          moneyOutPence: 4200,
        },
      ];
      candidateLinesForVerdict
        .mockReturnValueOnce(sameLine())
        .mockReturnValueOnce(sameLine());
      groupCandidates.mockReturnValue([GROUP]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      await loadCaseProposals("lead-1");

      // dedupeCandidateLines (real, un-mocked in this file) must have
      // collapsed the two equal-but-distinct lines into ONE before
      // groupCandidates ever sees them — first occurrence wins, so the
      // survivor is b2's copy.
      expect(groupCandidates).toHaveBeenCalledWith(sameLine());
    });

    it("reports unavailable when the OLDER batch's getBatch read fails, not just the newest", async () => {
      // A naive "only ever check the newest batch" implementation would
      // report ready here, since the newest batch (b2) reads perfectly
      // fine — the failure is on b1, the OLDER one.
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch.mockImplementation((id: string) =>
        Promise.resolve(id === "b2" ? batchRow(["a.pdf"]) : null),
      );
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      summarizeParsedFiles.mockReturnValue([
        { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      ]);
      getProposalsForBatch.mockResolvedValue([]);

      const result = await loadCaseProposals("lead-1");

      expect(result).toEqual({ kind: "unavailable" });
    });

    it("reports unavailable when the OLDER batch's parsed-rows read fails, not just the newest", async () => {
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch.mockResolvedValue(batchRow(["a.pdf"]));
      getParsedStatementsForBatch.mockImplementation((id: string) =>
        Promise.resolve(id === "b2" ? [parsedRow("a.pdf")] : null),
      );
      summarizeParsedFiles.mockReturnValue([
        { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      ]);
      getProposalsForBatch.mockResolvedValue([]);

      const result = await loadCaseProposals("lead-1");

      expect(result).toEqual({ kind: "unavailable" });
    });

    it("keeps each contributing batch's own source-file index", async () => {
      // An index addresses ONE batch's file list; the produced line also
      // carries that batch id. Asserted on the RESOLVER passed to candidateLinesForVerdict
      // per call — the same technique the nested "source-file resolver"
      // describe block above uses — since candidateLinesForVerdict itself is
      // mocked and does not stamp anything onto a real line here.
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch.mockResolvedValue(batchRow(["a.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      summarizeParsedFiles.mockReturnValue([
        { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      ]);
      getProposalsForBatch.mockResolvedValue([]);
      groupCandidates.mockReturnValue([GROUP]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      const result = await loadCaseProposals("lead-1");

      expect(result.kind === "ready" && result.batchId).toBe("b2");

      const resolverForNewest = candidateLinesForVerdict.mock.calls[0]?.[1] as
        | ((statement: unknown) => number | null)
        | undefined;
      const resolverForOlder = candidateLinesForVerdict.mock.calls[1]?.[1] as
        | ((statement: unknown) => number | null)
        | undefined;
      if (!resolverForNewest || !resolverForOlder) {
        throw new Error("expected two candidateLinesForVerdict calls");
      }

      // The newest contributing batch (b2) keeps an index into its own
      // file list for the SAME statement object every batch's mock reuses...
      expect(resolverForNewest(RECONCILED_STATEMENT)).toBe(0);
      // The older bank batch keeps its index too; each produced line carries
      // its own batch id to the opener, so it cannot open b2's card file.
      expect(resolverForOlder(RECONCILED_STATEMENT)).toBe(0);
      expect(
        result.kind === "ready" && result.sourceBatches.map((b) => b.batchId),
      ).toEqual(["b2", "b1"]);
    });

    it("still reports awaiting_processing when no batch is usable", async () => {
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch.mockResolvedValue(batchRow(["a.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      summarizeParsedFiles.mockReturnValue([{ kind: "unparsed" }]);
      assessBatchForGrouping.mockReturnValue({
        kind: "incomplete",
        reconciled: 0,
        files: 1,
      });

      const result = await loadCaseProposals("lead-1");

      expect(result).toEqual({ kind: "awaiting_processing" });
      expect(candidateLinesForVerdict).not.toHaveBeenCalled();
    });

    /* ── a batch that is not ready is never SILENTLY dropped ── */

    it("holds the whole case while ANY batch is still incomplete, rather than answering without it", async () => {
      // THE MOST CONSEQUENTIAL BRANCH OF THE MERGE. A two-account submit starts
      // two independent pipelines that finish at different times, so this window
      // opens on every one of them. Answering `ready` here would hand back a
      // figure with a whole bank account missing, which the subbie can authorise
      // and be CHARGED for, with nothing on screen saying anything is absent.
      // `incomplete` is temporary, so waiting costs a short delay and risks
      // nothing.
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch.mockResolvedValue(batchRow(["a.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      getProposalsForBatch.mockResolvedValue([]);
      summarizeParsedFiles.mockReturnValue([
        { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      ]);
      // b2 is ready and would carry the case on its own. b1 is still parsing.
      assessBatchForGrouping
        .mockReturnValueOnce(readyVerdict([RECONCILED_STATEMENT]))
        .mockReturnValueOnce({ kind: "incomplete", reconciled: 0, files: 1 });
      candidateLinesForVerdict.mockReturnValue(LINES);
      groupCandidates.mockReturnValue([GROUP]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      const result = await loadCaseProposals("lead-1");

      expect(result).toEqual({ kind: "awaiting_processing" });
      // It did not quietly answer from b2 alone.
      expect(summarizeProposals).not.toHaveBeenCalled();
    });

    it("still answers when a batch can NEVER chain, but names its families as blocked", async () => {
      // `unchained` is permanent without new documents, so holding for ever would
      // strand the case. This batch contributes no lines, but the figure must SAY
      // it excludes them: a silent drop is the same invisible under-claim the
      // merge exists to end.
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch.mockResolvedValue(batchRow(["a.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      getProposalsForBatch.mockResolvedValue([]);
      summarizeParsedFiles
        .mockReturnValueOnce([
          {
            kind: "reconciled",
            source: "bank",
            statement: RECONCILED_STATEMENT,
          },
        ])
        .mockReturnValueOnce([
          {
            kind: "reconciled",
            source: "credit_card",
            statement: RECONCILED_STATEMENT,
          },
        ]);
      assessBatchForGrouping
        .mockReturnValueOnce(readyVerdict([RECONCILED_STATEMENT]))
        .mockReturnValueOnce({ kind: "unchained", reason: "broken" });
      candidateLinesForVerdict.mockReturnValue(LINES);
      groupCandidates.mockReturnValue([GROUP]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      const result = await loadCaseProposals("lead-1");

      expect(result.kind).toBe("ready");
      // The unusable batch's family is declared, with its own reason.
      expect(result.kind === "ready" && result.blockedFamilies).toEqual([
        { source: "credit_card", reason: "broken" },
      ]);
    });

    it("names each blocked family ONCE, however many batches blocked it", async () => {
      // `BlockedDocumentsNotice` renders one label per entry with no dedupe of
      // its own, so without this the subbie reads "we could not use your credit
      // card statements and credit card statements". That notice is the whole
      // compensating control for a partial figure.
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch.mockResolvedValue(batchRow(["a.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      getProposalsForBatch.mockResolvedValue([]);
      summarizeParsedFiles.mockReturnValue([
        { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      ]);
      // Both batches are usable on their bank chain and both block cards.
      assessBatchForGrouping.mockReturnValue({
        kind: "ready",
        chains: [{ source: "bank", statements: [RECONCILED_STATEMENT] }],
        blocked: [{ source: "credit_card", reason: "unreadable" }],
      });
      candidateLinesForVerdict.mockReturnValue(LINES);
      groupCandidates.mockReturnValue([GROUP]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      const result = await loadCaseProposals("lead-1");

      expect(result.kind === "ready" && result.blockedFamilies).toEqual([
        { source: "credit_card", reason: "unreadable" },
      ]);
    });

    /* ── the figures the screen NAMES the case by ── */

    it("counts the files of every contributing batch, not just the newest", async () => {
      // Rendered to the customer as how many documents these questions came
      // from. It is the count that would have made the original bug visible, so
      // reporting only the newest batch's would re-hide it.
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch
        .mockResolvedValueOnce(batchRow(["a.pdf", "b.pdf"]))
        .mockResolvedValueOnce(batchRow(["c.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      getProposalsForBatch.mockResolvedValue([]);
      summarizeParsedFiles.mockReturnValue([
        { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      ]);
      assessBatchForGrouping.mockReturnValue(
        readyVerdict([RECONCILED_STATEMENT]),
      );
      candidateLinesForVerdict.mockReturnValue(LINES);
      groupCandidates.mockReturnValue([GROUP]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      const result = await loadCaseProposals("lead-1");

      expect(result.kind === "ready" && result.fileCount).toBe(3);
    });

    it("dates the case by the NEWEST contributing batch, never the oldest", async () => {
      // Customer-visible as when their documents arrived. The newest is the
      // weaker true claim; the oldest would name a date that misdescribes when
      // we actually received what the figure is built from.
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch
        .mockResolvedValueOnce({
          ...batchRow(["a.pdf"]),
          uploadedAt: "2026-09-10T10:00:00.000Z",
        })
        .mockResolvedValueOnce({
          ...batchRow(["a.pdf"]),
          uploadedAt: "2026-09-01T10:00:00.000Z",
        });
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      getProposalsForBatch.mockResolvedValue([]);
      summarizeParsedFiles.mockReturnValue([
        { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      ]);
      assessBatchForGrouping.mockReturnValue(
        readyVerdict([RECONCILED_STATEMENT]),
      );
      candidateLinesForVerdict.mockReturnValue(LINES);
      groupCandidates.mockReturnValue([GROUP]);
      summarizeProposals.mockReturnValue({
        proposals: [PROPOSAL],
        missingMerchantKeys: [],
        attempted: true,
      });

      const result = await loadCaseProposals("lead-1");

      expect(result.kind === "ready" && result.uploadedAt).toBe(
        "2026-09-10T10:00:00.000Z",
      );
    });

    it("reports unavailable when the OLDER batch's proposal-rows read fails", async () => {
      // The third of the three per-batch reads. Checking only the newest one
      // would let a partial merge through on exactly the account this change
      // exists to stop losing.
      listBatchIdsForLead.mockResolvedValue(["b2", "b1"]);
      getBatch.mockResolvedValue(batchRow(["a.pdf"]));
      getParsedStatementsForBatch.mockResolvedValue([parsedRow("a.pdf")]);
      summarizeParsedFiles.mockReturnValue([
        { kind: "reconciled", source: "bank", statement: RECONCILED_STATEMENT },
      ]);
      assessBatchForGrouping.mockReturnValue(
        readyVerdict([RECONCILED_STATEMENT]),
      );
      candidateLinesForVerdict.mockReturnValue(LINES);
      getProposalsForBatch
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(null);

      const result = await loadCaseProposals("lead-1");

      expect(result).toEqual({ kind: "unavailable" });
    });
  });
});
