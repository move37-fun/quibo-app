import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Every dependency is mocked at the module level, mirroring
 * app/api/admin/bank-statements/[batchId]/categorize/route.test.ts — the
 * pure summarisers (summarizeParsedFiles, candidateLinesForVerdict,
 * groupCandidates, summarizeProposals) already have their own unit tests, so
 * what's under test HERE is this module's OWN wiring: which store reads it
 * makes, in what order, and which `null` (or absence) maps to which
 * `CaseProposals` kind.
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
vi.mock("@/lib/bank-statements/parsed-status", () => ({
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

/** The normalised lines candidateLinesForVerdict hands to groupCandidates —
 * opaque and distinct-by-reference, since what those two functions actually do
 * with a statement is covered by their own suites. */
const LINES = [{ sentinel: "lines" }];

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
    // Default: a complete, chained batch — the only verdict that permits
    // grouping. Every test about an incomplete or unchained batch overrides it.
    assessBatchForGrouping.mockReturnValue(
      readyVerdict([RECONCILED_STATEMENT]),
    );
    candidateLinesForVerdict.mockReturnValue(LINES);
  });

  it("returns the newest batch's proposals, regrouped from the live parse", async () => {
    listBatchIdsForLead.mockResolvedValue(["batch-newest", "batch-older"]);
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
      // The NEWEST batch's id, the same one every read above is scoped to — a
      // stale id here would address a real document of theirs from a superseded
      // upload, with nothing on screen to reveal it.
      batchId: "batch-newest",
      // How many documents these questions came from, and when they arrived.
      // The screen renders both so an empty or stale case cannot be mistaken
      // for a failed parse — which cost an hour on 10 Sep 2026.
      fileCount: 1,
      uploadedAt: "2026-09-01T10:00:00.000Z",
      // Nothing was blocked in this fixture — `readyVerdict`'s default.
      blockedFamilies: [],
    });
    // Newest batch id only — never the older one.
    expect(getBatch).toHaveBeenCalledWith("batch-newest");
    expect(getParsedStatementsForBatch).toHaveBeenCalledWith("batch-newest");
    expect(getProposalsForBatch).toHaveBeenCalledWith("batch-newest");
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
    // back — the hand-off this module owns.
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

    const result = await loadCaseProposals("lead-1");

    expect(result).toEqual({ kind: "none" });
    expect(getProposalsForBatch).not.toHaveBeenCalled();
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
});
