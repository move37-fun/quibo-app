import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock the collaborators `summarizeBatchParse` calls, rather than the whole
// aggregator's Supabase reads (fetchById/fetchWhere/listProfiles/...): this keeps the
// test scoped to the guards under review — degrading a throw/read-failure to a safe
// shape — without standing up the entire lead-detail read path.
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: vi.fn(),
}));
const readSubmissions = vi.fn(
  async (_client: unknown, _leadId: string): Promise<unknown[]> => [],
);
vi.mock("@/lib/question-submissions/store", () => ({
  readSubmissions: (...args: [unknown, string]) => readSubmissions(...args),
}));
// assessBatchForGrouping feeds `chain`. Mocked alongside summarizeParsedFiles for
// the same reason: its own gap/overlap behaviour is unit-tested next to
// reconcileBankBatch (lib/bank-statements/parsed-status.test.ts), so what is under
// test here is only that summarizeBatchParse surfaces its verdict as a boolean.
vi.mock("@/lib/bank-statements/parsed-status", () => ({
  summarizeParsedFiles: vi.fn(),
  assessBatchForGrouping: vi.fn(),
}));
// getProposalsForBatch feeds alreadyCategorized. Mocked (not left to hit the real
// Supabase client) so its default null-vs-[] behaviour is under this test's control,
// same as the parse-side collaborators above.
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: vi.fn(),
}));

// --- CIS fixture (Fix 4): the getLeadDetail -> CisDocSummary.parse -> ParseRunner path ---
// This is the cheapest available substitute for a browser check that can't be performed
// here (admin magic-link auth + a real submitted CIS document). Mocked the same way as
// the bank collaborators above: the transport flag (a vi.hoisted getter, matching the
// route test's idiom), the resolver (loadCisDocumentParse), and every other Supabase read
// getLeadDetail makes, so the aggregator runs for real over controlled fixtures.
const cisState = vi.hoisted(() => ({ aiParseEnabled: true }));
vi.mock("@/config/ai-parse", () => ({
  get AI_PARSE_ENABLED() {
    return cisState.aiParseEnabled;
  },
}));

const loadCisDocumentParse = vi.fn();
vi.mock("@/lib/admin/cis-parse-view", () => ({
  loadCisDocumentParse: (id: string) => loadCisDocumentParse(id),
}));

// Fixture row for the raw `cis_documents` read, which getLeadDetail makes directly via
// getAdminSupabase() rather than through fetchWhere/fetchById.
const CIS_RAW_ROW = {
  id: "doc-1",
  upload_token: "tok-1",
  token_expires_at: null,
  submitted_at: "2026-08-01T00:00:00.000Z",
  consent_at: "2026-08-01T00:00:00.000Z",
  created_at: "2026-08-01T00:00:00.000Z",
};
const fetchById = vi.fn(
  async (table: string, _id?: string, _select?: string) =>
    table === "leads"
      ? { id: "lead-1", mobile: null, import_batch_id: null }
      : null,
);
const fetchWhere = vi.fn(
  async (..._args: unknown[]) => [] as Record<string, unknown>[],
);
vi.mock("@/lib/admin/data", () => ({
  fetchById: (table: string, id: string, select?: string) =>
    fetchById(table, id, select),
  fetchWhere: (...args: unknown[]) => fetchWhere(...args),
  // Only the `cis_documents` chain getLeadDetail builds directly; every other read in
  // this test goes through the fetchById/fetchWhere mocks above.
  getAdminSupabase: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [CIS_RAW_ROW] }),
        }),
      }),
    }),
  }),
}));

const listCisFiles = vi.fn(async (_leadId: string, _token: string) => [
  { name: "statement-1.pdf", path: "lead-1/tok-1/statement-1.pdf" },
]);
vi.mock("@/lib/admin/files", () => ({
  listCisFiles: (leadId: string, token: string) => listCisFiles(leadId, token),
}));

const listProfiles = vi.fn(async () => [] as Record<string, unknown>[]);
vi.mock("@/lib/admin/admins", () => ({
  listProfiles: () => listProfiles(),
}));

const listLeadNotes = vi.fn(async (_id: string) => [] as unknown[]);
vi.mock("@/lib/admin/lead-workflow", () => ({
  listLeadNotes: (id: string) => listLeadNotes(id),
}));

const getAllMessages = vi.fn(async () => [] as unknown[]);
vi.mock("@/lib/whatsapp/conversations", () => ({
  getAllMessages: () => getAllMessages(),
}));

import type {
  BankBatchParse,
  BankParseFile,
} from "@/lib/admin/bank-parse-view";
import type { CisDocumentParse } from "@/lib/admin/cis-parse-view";
import {
  categorizeDisabledReason,
  getLeadDetail,
  summarizeBatchParse,
} from "@/lib/admin/lead-detail";
import {
  assessBatchForGrouping,
  summarizeParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";

/** A branded stub statement — only its presence matters for these fixtures, never its fields. */
const BRANDED_STATEMENT = {
  closingBalancePence: 0,
} as unknown as Reconciled<ParsedBankStatement>;

const mockGetRows = vi.mocked(getParsedStatementsForBatch);
const mockSummarize = vi.mocked(summarizeParsedFiles);
const mockAssess = vi.mocked(assessBatchForGrouping);
const mockGetProposals = vi.mocked(getProposalsForBatch);

describe("summarizeBatchParse", () => {
  afterEach(() => {
    mockGetRows.mockReset();
    mockSummarize.mockReset();
    mockGetProposals.mockReset();
    mockAssess.mockReset();
    // The default verdict: a complete, chained batch. Tests that care about the
    // chain override it explicitly.
    mockAssess.mockReturnValue({ kind: "ready", chains: [], blocked: [] });
  });

  it("degrades to a read-failure shape when summarizeParsedFiles throws on a malformed stored row", async () => {
    // Simulates a legacy/malformed `parsed_statements.parsed` jsonb value that doesn't
    // match ParsedBankStatement — summarizeParsedFiles (via reconcileBankStatement)
    // does unguarded property access on it and throws.
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    mockSummarize.mockImplementation(() => {
      throw new TypeError(
        "Cannot read properties of undefined (reading 'length')",
      );
    });

    const result = await summarizeBatchParse(
      "batch-1",
      [{ path: "lead-1/batch-1/statement.pdf", name: "statement.pdf" }],
      true,
    );

    // Mirrors the `rows === null` read-failure branch: withholds files and flags
    // readFailed so the UI shows "Couldn't load parse state" and hides the Parse
    // button, instead of throwing and taking the whole admin lead page down.
    expect(result).toEqual({
      batchId: "batch-1",
      files: [],
      readFailed: true,
      alreadyCategorized: false,
      // A batch whose state could not be determined must not look chained — that
      // is what keeps the categorise button withheld rather than offered.
      chain: "unknown",
      isNewest: true,
    });
  });

  it("returns the summarised files when nothing throws", async () => {
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    mockSummarize.mockReturnValue([{ kind: "unparsed" }]);

    const result = await summarizeBatchParse(
      "batch-2",
      [{ path: "lead-1/batch-2/statement.pdf", name: "statement.pdf" }],
      true,
    );

    expect(result.batchId).toBe("batch-2");
    expect(result.readFailed).toBe(false);
    expect(result.files).toHaveLength(1);
    expect(result.alreadyCategorized).toBe(false);
    expect(result.chain).toBe("held");
    expect(result.isNewest).toBe(true);
  });

  it("reports the chain as broken when the batch does not chain, from the SAME statuses summarizeParsedFiles produced", async () => {
    // The whole point of sharing assessBatchForGrouping: a batch every file of
    // which reconciled can still have a missing month or a duplicated one, and
    // this label is what stops the admin being offered a button whose route
    // would only 409 batch_unchained.
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    const STATUSES = [{ kind: "unparsed" as const }];
    mockSummarize.mockReturnValue(STATUSES);
    mockAssess.mockReturnValue({ kind: "unchained", reason: "broken" });

    const result = await summarizeBatchParse(
      "batch-6",
      [{ path: "lead-1/batch-6/statement.pdf", name: "statement.pdf" }],
      true,
    );

    expect(result.chain).toBe("broken");
    expect(result.readFailed).toBe(false);
    // Fed the statuses, never a re-derived list of its own — a second derivation
    // is exactly the drift this function exists to prevent.
    expect(mockAssess).toHaveBeenCalledWith(STATUSES);
  });

  it("carries isNewest through untouched — the caller owns that ordering", async () => {
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    mockSummarize.mockReturnValue([{ kind: "unparsed" }]);

    const result = await summarizeBatchParse(
      "batch-7",
      [{ path: "lead-1/batch-7/statement.pdf", name: "statement.pdf" }],
      false,
    );

    expect(result.isNewest).toBe(false);
  });

  it("returns the read-failure shape when the store read itself fails, without calling summarizeParsedFiles", async () => {
    mockGetRows.mockResolvedValue(null);
    mockGetProposals.mockResolvedValue([]);

    const result = await summarizeBatchParse(
      "batch-3",
      [{ path: "lead-1/batch-3/statement.pdf" }],
      true,
    );

    expect(result).toEqual({
      batchId: "batch-3",
      files: [],
      readFailed: true,
      alreadyCategorized: false,
      chain: "unknown",
      isNewest: true,
    });
    expect(mockSummarize).not.toHaveBeenCalled();
  });

  it("reports alreadyCategorized when any categorize_proposals row exists for the batch", async () => {
    mockGetRows.mockResolvedValue([]);
    mockSummarize.mockReturnValue([{ kind: "unparsed" }]);
    mockGetProposals.mockResolvedValue([
      {
        batchId: "batch-4",
        leadId: "lead-1",
        taxYear: "2025/26",
        merchantKey: "sentinel-merchant",
        outcome: "proposed",
        category: "tools_and_equipment",
        proposedBy: null,
        confidence: "high",
        reason: "sentinel reason",
        matched: null,
        model: "sentinel-model",
        usage: null,
        proposedAt: "2026-08-11T00:00:00.000Z",
      },
    ]);

    const result = await summarizeBatchParse(
      "batch-4",
      [{ path: "lead-1/batch-4/statement.pdf", name: "statement.pdf" }],
      true,
    );

    expect(result.alreadyCategorized).toBe(true);
  });

  // THE "held" LABEL USED TO OVER-CLAIM HERE. Task 2/3 of the partial-categorisation
  // plan taught `assessBatchForGrouping` to return `kind: "ready"` even when only SOME
  // families chain (`blocked` names the rest) — before that, a batch with one good
  // family and one unreadable one reported `unchained`/`incomplete`, mapped to
  // "broken". So this exact verdict shape used to arrive as "broken" and now arrives
  // as "ready", and until this fix `summarizeBatchParse` collapsed BOTH "every family
  // usable" and "one usable, one blocked" onto the same "held" label — an admin-facing
  // regression with no change to this file. Feeding the mock a REALISTIC ready verdict
  // (one usable bank chain, one blocked credit-card family) is what exercises the
  // `verdict.blocked.length > 0` branch: every other case in this suite passes
  // `blocked: []`, so none of them would have caught a broken partial mapping.
  it("reports the chain as partial, not held, when a ready verdict still has a blocked family", async () => {
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    mockSummarize.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: BRANDED_STATEMENT },
      { kind: "failed", source: "credit_card", reconCode: null, detail: null },
    ]);
    mockAssess.mockReturnValue({
      kind: "ready",
      chains: [{ source: "bank", statements: [] }],
      blocked: [{ source: "credit_card", reason: "unreadable" }],
    });

    const result = await summarizeBatchParse(
      "batch-8",
      [
        { path: "lead-1/batch-8/bank.pdf", name: "bank.pdf" },
        { path: "lead-1/batch-8/card.pdf", name: "card.pdf" },
      ],
      true,
    );

    expect(result.chain).toBe("partial");
  });

  it("still reports held when a ready verdict blocks nothing", async () => {
    // The counterpart to the case above: an empty `blocked` array is the ONLY
    // shape that should still read "held".
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    mockSummarize.mockReturnValue([
      { kind: "reconciled", source: "bank", statement: BRANDED_STATEMENT },
    ]);
    mockAssess.mockReturnValue({
      kind: "ready",
      chains: [{ source: "bank", statements: [] }],
      blocked: [],
    });

    const result = await summarizeBatchParse(
      "batch-9",
      [{ path: "lead-1/batch-9/bank.pdf", name: "bank.pdf" }],
      true,
    );

    expect(result.chain).toBe("held");
  });

  it("treats a categorize_proposals read failure as NOT categorised, never crashing", async () => {
    // getProposalsForBatch returns null on a genuine read failure (never []). The
    // button is one caller among several, so this degrades to a false negative
    // (skip the confirm) rather than blocking on an unknown state — the route's own
    // 409 already_categorised guard still fires if the batch really was attempted.
    mockGetRows.mockResolvedValue([]);
    mockSummarize.mockReturnValue([{ kind: "unparsed" }]);
    mockGetProposals.mockResolvedValue(null);

    const result = await summarizeBatchParse(
      "batch-5",
      [{ path: "lead-1/batch-5/statement.pdf", name: "statement.pdf" }],
      true,
    );

    expect(result.alreadyCategorized).toBe(false);
    expect(result.readFailed).toBe(false);
  });
});

/** A fully-reconciled, single-file batch — the baseline every test below mutates. */
function reconciledFile(): BankParseFile {
  return {
    path: "lead-1/batch-1/statement.pdf",
    name: "statement.pdf",
    status: "reconciled",
    reconCode: null,
    detail: null,
  };
}

function parse(over: Partial<BankBatchParse>): BankBatchParse {
  return {
    batchId: "batch-1",
    files: [reconciledFile()],
    readFailed: false,
    alreadyCategorized: false,
    chain: "held",
    isNewest: true,
    ...over,
  };
}

describe("categorizeDisabledReason", () => {
  it("is null (enabled) when the tax year is present and every file reconciled", () => {
    expect(categorizeDisabledReason(parse({}), "2025/26")).toBeNull();
  });

  // `partial` must reach the button exactly like `held` does: Tasks 2/3 made a
  // batch with one usable family and one blocked one categorisable on the
  // usable family alone, and this label split (Task 4) is about what the admin
  // SEES, not about narrowing what may be categorised.
  it("is also null (enabled) for a partial batch — the label split must not re-gate it", () => {
    expect(
      categorizeDisabledReason(parse({ chain: "partial" }), "2025/26"),
    ).toBeNull();
  });

  it("names the missing tax year, independently of the reconciled state", () => {
    // Files are still fully reconciled here — isolating the tax-year condition
    // from the reconciled-files condition, per the Minor-3 instruction to test
    // each condition independently.
    expect(categorizeDisabledReason(parse({}), null)).toBe(
      "This lead has no tax year on file, so it cannot be categorised yet.",
    );
    expect(categorizeDisabledReason(parse({}), undefined)).toBe(
      "This lead has no tax year on file, so it cannot be categorised yet.",
    );
  });

  it("names an unreadable parse state, when the tax year IS present", () => {
    expect(
      categorizeDisabledReason(
        parse({ readFailed: true, files: [] }),
        "2025/26",
      ),
    ).toBe("Couldn't check this batch's reconciled state. Retry.");
  });

  it("names an unreconciled file, when the tax year IS present and the read succeeded", () => {
    expect(
      categorizeDisabledReason(
        parse({
          files: [
            reconciledFile(),
            { ...reconciledFile(), status: "unparsed" },
          ],
        }),
        "2025/26",
      ),
    ).toBe("Every file in this batch must be reconciled first.");
  });

  it("names an unreconciled batch for an empty file list too", () => {
    expect(categorizeDisabledReason(parse({ files: [] }), "2025/26")).toBe(
      "Every file in this batch must be reconciled first.",
    );
  });

  it("names a missing parse lookup", () => {
    expect(categorizeDisabledReason(undefined, "2025/26")).toBe(
      "This batch's state hasn't loaded. Retry.",
    );
  });

  it("orders the reconciled-files check BEFORE the chain check", () => {
    // A batch with an unparsed file can't chain either (the chain is meaningless
    // across a file nobody transcribed), so both conditions fail together — the
    // actionable reason is the missing parse, not the chain it causes.
    expect(
      categorizeDisabledReason(
        parse({
          files: [{ ...reconciledFile(), status: "unparsed" }],
          chain: "broken",
        }),
        "2025/26",
      ),
    ).toBe("Every file in this batch must be reconciled first.");
  });

  it("names a batch that doesn't chain, when every file HAS reconciled", () => {
    // Not the same condition as the one above: per-file reconciliation is
    // satisfied here, and the batch still misstates the year (a missing month
    // under-claims, the same month twice over-claims). The copy names no file,
    // date or balance.
    expect(
      categorizeDisabledReason(parse({ chain: "broken" }), "2025/26"),
    ).toBe("These statements don't join up. Check the batch chain first.");
  });

  it("names an unreadable period as its own reason, never as a missing month", () => {
    // A batch of ONE whose period line could not be read. The refusal stands —
    // nothing proves that statement covers the year — but the old copy sent an
    // operator looking for a statement that was never missing, because with a
    // single statement there is no pair that could fail to join.
    expect(
      categorizeDisabledReason(
        parse({ chain: "period_unreadable" }),
        "2025/26",
      ),
    ).toBe("Couldn't read this statement's period dates. Re-parse the file.");
  });

  it("leaves the button OPEN on a batch a newer one supersedes", () => {
    // `isNewest: false` describes the first account of every multi-account submit,
    // because one submit posts one batch per account. Since `loadCaseProposals`
    // began merging every batch, that account's proposals ARE read, so disabling
    // the button here would strand its spend as groups nobody can be asked about.
    // Nothing else is wrong with this batch, so there must be no reason at all.
    expect(
      categorizeDisabledReason(parse({ isNewest: false }), "2025/26"),
    ).toBeNull();
  });

  it("reports the tax-year reason on a superseded batch, not a supersede reason", () => {
    // The old gate ran AHEAD of the tax-year check, so this input used to report a
    // supersede message. This pins that the removed gate did not simply move down
    // the list: the only thing wrong with this batch is its missing year.
    expect(categorizeDisabledReason(parse({ isNewest: false }), null)).toBe(
      "This lead has no tax year on file, so it cannot be categorised yet.",
    );
  });

  it("orders the tax-year check BEFORE the reconciled-files check, matching the route's own step order", () => {
    // Both conditions fail here (no tax year AND an unreconciled file) — the
    // route's step 6 (tax year) runs before its step 7 (reconciled files), so
    // this must report the tax-year reason, never the reconciled-files one.
    const bothFail = parse({
      files: [{ ...reconciledFile(), status: "unparsed" }],
    });
    expect(categorizeDisabledReason(bothFail, null)).toBe(
      "This lead has no tax year on file, so it cannot be categorised yet.",
    );
  });
});

/**
 * Pins the ONLY path that exercises app/admin/leads/[id]/page.tsx -> CisDocSummary.parse
 * -> ParseRunner (see the file-level comment above): getLeadDetail is what actually
 * populates `parse` on each CIS document, and nothing else in the suite touches it.
 *
 * A fully-reconciled, gap-free fixture would not tell us anything the resolver's own
 * tests (lib/cis-documents/parse-target.test.ts, lib/statement-parse/file-status.test.ts)
 * don't already cover, so this fixture deliberately carries a `no_file` GAP at index 1 —
 * the property under test is that getLeadDetail forwards the resolver's file list
 * UNCHANGED (same order, same length), never compacting a hole out of it. Compacting
 * would silently shift every later file's index, and the route addresses a file BY that
 * index — so a compacted view would let an operator "parse file 2" and actually
 * transmit file 3.
 */
describe("getLeadDetail — CIS parse view (Fix 4)", () => {
  const CIS_PARSE_FIXTURE: CisDocumentParse = {
    documentId: "doc-1",
    readFailed: false,
    files: [
      {
        path: "lead-1/tok-1/statement-1.pdf",
        name: "statement-1.pdf",
        status: "reconciled",
        reconCode: null,
        detail: null,
      },
      // The gap: a stored entry with no path, which must survive as its own
      // element rather than being filtered out.
      {
        path: null,
        name: "File 2",
        status: "no_file",
        reconCode: null,
        detail: null,
      },
      {
        path: "lead-1/tok-1/statement-3.pdf",
        name: "statement-3.pdf",
        status: "unparsed",
        reconCode: null,
        detail: null,
      },
    ],
  };

  beforeEach(() => {
    cisState.aiParseEnabled = true;
    loadCisDocumentParse.mockReset().mockResolvedValue(CIS_PARSE_FIXTURE);
    fetchById.mockClear();
    fetchWhere.mockClear();
    readSubmissions.mockClear().mockResolvedValue([]);
    listCisFiles.mockClear();
    listProfiles.mockClear();
    listLeadNotes.mockClear();
    getAllMessages.mockClear();
  });

  it("populates CisDocSummary.parse with the resolver's files, unmodified and uncompacted, when the transport is on", async () => {
    const result = await getLeadDetail("lead-1");

    expect(result?.cisDocuments).toHaveLength(1);
    expect(fetchWhere).toHaveBeenCalledWith(
      "document_batches",
      "lead_id",
      "lead-1",
      expect.anything(),
    );
    expect(result?.cisDocuments[0].id).toBe("doc-1");
    // Same value the resolver returned — no re-shaping between the resolver and the card.
    expect(result?.cisDocuments[0].parse).toEqual(CIS_PARSE_FIXTURE);
    // Same length and order, gap included — this is the "no compaction" assertion.
    expect(result?.cisDocuments[0].parse?.files).toHaveLength(3);
    expect(result?.cisDocuments[0].parse?.files.map((f) => f.status)).toEqual([
      "reconciled",
      "no_file",
      "unparsed",
    ]);
    expect(loadCisDocumentParse).toHaveBeenCalledWith("doc-1");
  });

  it("loads the lead's submission history for the admin page", async () => {
    const history = [
      {
        id: "s-1",
        seq: 1,
        leadId: "lead-1",
        profileId: null,
        taxYear: "2025/26",
        source: "questions",
        entries: [
          {
            type: "answer",
            questionId: "turnover_declared",
            answer: {
              questionId: "turnover_declared",
              kind: "turnover_declared",
              turnoverPence: 100,
            },
          },
        ],
      },
    ];
    readSubmissions.mockResolvedValueOnce(history);

    const result = await getLeadDetail("lead-1");

    expect(readSubmissions).toHaveBeenCalledWith(expect.anything(), "lead-1");
    expect(result?.submissions).toEqual(history);
  });

  it("keeps stored parse statuses readable when the transport flag is off", async () => {
    cisState.aiParseEnabled = false;

    const result = await getLeadDetail("lead-1");

    expect(result?.cisDocuments).toHaveLength(1);
    expect(result?.cisDocuments[0].parse?.files[0].status).toBe("reconciled");
    expect(loadCisDocumentParse).toHaveBeenCalledWith("doc-1");
  });
  it("identifies automation from raw audit identity even when staff use its display name", async () => {
    listProfiles.mockResolvedValueOnce([
      { id: "admin-1", display_name: "system:auto-pipeline" },
    ]);
    fetchWhere.mockImplementation(async (...args: unknown[]) =>
      args[0] === "admin_audit_log"
        ? [
            {
              id: "staff",
              actor_id: "admin-1",
              actor_email: "sam@example.com",
              action: "statements_parsed",
              outcome: "success",
            },
            {
              id: "auto",
              actor_id: null,
              actor_email: "system:auto-pipeline",
              action: "statements_parsed",
              outcome: "success",
            },
            {
              id: "unknown",
              actor_id: null,
              actor_email: null,
              action: "statements_parsed",
              outcome: "success",
            },
          ]
        : [],
    );
    try {
      const result = await getLeadDetail("lead-1");
      expect(result?.auditTrail).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "staff",
            actorName: "system:auto-pipeline",
            isAutomation: false,
          }),
          expect.objectContaining({ id: "auto", isAutomation: true }),
          expect.objectContaining({ id: "unknown", isAutomation: false }),
        ]),
      );
    } finally {
      fetchWhere.mockImplementation(async (..._args: unknown[]) => []);
    }
  });
});
