import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `runParseFile` and `runCategorize` are the orchestrations the two admin AI routes
 * used to hold inline, so these tests cover the invariants that used to be pinned
 * through an HTTP handler: the fail-closed audit row, log-before-transmit ordering,
 * the read-failure/no-rows distinction, the re-send guards, and the `stored` flag.
 *
 * Mocked: the flags, the env reader, the audit writer, both transports, the
 * persistence layers, the storage store and the admin lead-row reader. Left REAL on
 * purpose: `summarizeParsedFiles` / `assessBatchForGrouping`, the parse/reconcile
 * library, `groupMoneyOut`, `categorizeGroups` and `summarizeProposals` — so the
 * fixtures below have to be genuine model responses. A hand-made statement that
 * failed to parse would make a test pass for the wrong reason (`invalid_response`
 * rather than the outcome under test), and a hand-made proposal row would be dropped
 * a step earlier than intended.
 *
 * Each flag is mocked with a getter over `vi.hoisted` state, mirroring the routes'
 * own tests: they are evaluated once at import, so `vi.mocked(readEnv)` cannot drive
 * them.
 */
const state = vi.hoisted(() => ({
  aiParseEnabled: true,
  categoriseEnabled: true,
  runtimeCategoriseEnabled: false,
  taxonomySignedOff: true,
  apiKey: "sk-ant-test" as string | undefined,
}));

vi.mock("@/config/ai-parse", () => ({
  get AI_PARSE_ENABLED() {
    return state.aiParseEnabled;
  },
  isAiParseEnabled: () => state.aiParseEnabled,
}));

vi.mock("@/config/expense-categorize", () => ({
  get EXPENSE_CATEGORIZE_ENABLED() {
    return state.categoriseEnabled;
  },
  isExpenseCategorizeEnabled: () => state.runtimeCategoriseEnabled,
}));

/**
 * Spread over the real module rather than replaced: the REAL `categorizeGroups` and
 * `summarizeProposals` read `NEVER_ALLOWABLE` and `expenseCategoryById` from here, and
 * stubbing those would leave the deny-list ordering and the category check asserting
 * nothing but this file's opinion. Only the sign-off flag is overridden.
 */
vi.mock("@/config/expense-categories", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/expense-categories")>()),
  get EXPENSE_TAXONOMY_SIGNED_OFF() {
    return state.taxonomySignedOff;
  },
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "ANTHROPIC_API_KEY" ? state.apiKey : undefined,
}));

const beginBankParseExecution = vi.fn();
const finishBankParseExecution = vi.fn();
vi.mock("@/lib/bank-statements/prompt-recovery", () => ({
  beginBankParseExecution: (...args: unknown[]) =>
    beginBankParseExecution(...args),
  finishBankParseExecution: (...args: unknown[]) =>
    finishBankParseExecution(...args),
}));
const logAdminAction = vi.fn();
const resolveLivePromptVersion = vi.fn();
const resolveTestPromptVersion = vi.fn();
vi.mock("@/lib/ai-testing/prompts", () => ({
  resolveLivePromptVersion: (kind: string, batchId: string) =>
    resolveLivePromptVersion(kind, batchId),
  resolveTestPromptVersion: (kind: string, runId: string) =>
    resolveTestPromptVersion(kind, runId),
}));
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

const sendStatementForParse = vi.fn();
const sendCardStatementForParse = vi.fn();
vi.mock("@/lib/anthropic/parse-statement", () => ({
  // A fixed test value distinct from the real PARSE_MODEL, so a drift in one cannot
  // mask a drift in the other.
  PARSE_MODEL: "claude-opus-5-test",
  sendStatementForParse: (input: unknown) => sendStatementForParse(input),
  // A SEPARATE mock, not a second call recorded on the bank one — the whole point
  // of Task 10's dispatch is that a card file goes through a DIFFERENT function, so
  // a test asserting `sendCardStatementForParse` was (or was not) called only means
  // something if the two are distinguishable spies.
  sendCardStatementForParse: (input: unknown) =>
    sendCardStatementForParse(input),
}));

const sendGroupsForCategorize = vi.fn();
vi.mock("@/lib/anthropic/categorize-groups", () => ({
  // A fixed test value distinct from the real CATEGORIZE_MODEL, and from
  // PARSE_MODEL above, so a drift in any one cannot mask a drift in another.
  CATEGORIZE_MODEL: "claude-opus-5-categorise-test",
  sendGroupsForCategorize: (input: unknown) => sendGroupsForCategorize(input),
}));

const recordParsedStatement = vi.fn();
const getParsedStatementsForBatch = vi.fn();
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  recordParsedStatement: (row: unknown) => recordParsedStatement(row),
  getParsedStatementsForBatch: (id: string, runId?: string) =>
    getParsedStatementsForBatch(id, runId),
}));

const getProposalsForBatch = vi.fn();
const recordProposals = vi.fn();
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: (id: string, runId?: string) =>
    getProposalsForBatch(id, runId),
  recordProposals: (rows: unknown) => recordProposals(rows),
}));

/**
 * The lead's tax year is read through `fetchById`, NOT `getLeadStore` — see
 * `runCategorize`'s own doc comment for why that deviation is deliberate.
 */
const fetchById = vi.fn();
vi.mock("@/lib/admin/data", () => ({
  fetchById: (table: string, id: string, select?: string) =>
    fetchById(table, id, select),
}));

const getBatch = vi.fn();
const readBatch = vi.fn();
const createSignedUrl = vi.fn();
const listBatchIdsForLead = vi.fn();
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({
    getBatch,
    readBatch,
    createSignedUrl,
    listBatchIdsForLead,
  }),
}));

import { parseBankStatementResponse } from "@/lib/statement-parse/bank-statement";
import { runCategorize, runParseFile } from "./pipeline";

const BATCH = "batch-1";
const NEWER_BATCH = "batch-2";
const LEAD = "lead-1";
const FILE_PATH = "lead-1/batch-1/a.pdf";
const FILE_B = "lead-1/batch-1/b.pdf";
const SIGNED_URL = "https://signed/a.pdf";

/**
 * A well-formed model response, lifted from lib/statement-parse/bank-statement.test.ts's
 * `response()` helper so both files exercise the same shape the parser really accepts.
 * The default figures close exactly: £1,000.00 opening + £500.00 in − £350.00 out =
 * £1,150.00 closing.
 */
function modelResponse(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    accountLabel: "Current Account",
    accountNumberLast4: "1234",
    statementCurrency: "GBP",
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    openingBalance: "1000.00",
    closingBalance: "1150.00",
    transactions: [
      {
        date: "2025-04-10",
        description: "Invoice 1041",
        moneyIn: "500.00",
        moneyOut: null,
      },
      {
        date: "2025-04-20",
        description: "Fuel",
        moneyIn: null,
        moneyOut: "350.00",
      },
    ],
    unreadable: [],
    ...over,
  });
}

/** Reconciles to the penny. */
const RECONCILING_JSON = modelResponse();
/**
 * Misses by a known 1p — zero tolerance, so a single penny is a `balance_mismatch`
 * finding rather than a rounding error.
 */
const MISMATCHING_JSON = modelResponse({ closingBalance: "1150.01" });
/**
 * Reconciles, but shows no period dates. A batch of ONE of these is the
 * `batch_period_unreadable` case: nothing failed to join up (there is no neighbour),
 * yet nothing proves the statement covers the year either.
 */
const UNDATED_JSON = modelResponse({ periodStart: null, periodEnd: null });
/**
 * Reconciles with money IN only — £1,000.00 opening + £500.00 in = £1,500.00 closing.
 * `groupMoneyOut` skips money in, so this is the `no_money_out` case.
 */
const MONEY_IN_ONLY_JSON = modelResponse({
  closingBalance: "1500.00",
  transactions: [
    {
      date: "2025-04-10",
      description: "Invoice 1041",
      moneyIn: "500.00",
      moneyOut: null,
    },
  ],
});

/**
 * A stored `parsed_statements` row whose transcription reconciles, so the REAL
 * `summarizeParsedFiles` reads the file as `reconciled`. Built through the real parser
 * for the same reason the fixtures are real: a fabricated statement would be reported
 * `failed`, and the re-send guard would never fire.
 */
function reconciledRowFor(filePath: string, json: string = RECONCILING_JSON) {
  const parsed = parseBankStatementResponse(json);
  if (!parsed.ok) throw new Error("fixture does not parse — fix the fixture");
  return {
    batchId: BATCH,
    leadId: LEAD,
    filePath,
    outcome: "reconciled" as const,
    reconCode: null,
    // This whole module is the bank-statement pipeline (see the file header) —
    // every fixture row it builds is a bank row. summarizeParsedFiles now
    // routes a row by this PERSISTED field, so a fixture omitting it would
    // silently fall out of the bank pass and read as unparsed.
    sourceType: "bank" as const,
    detail: null,
    parsed: parsed.value,
    model: "claude-opus-5-test",
    usage: null,
    parsedAt: "2026-09-01T00:00:00.000Z",
  };
}

/**
 * A stored `parsed_statements` row for a FAILED credit-card transcription — no
 * `parsed` value, so `summarizeFiles` falls back to the stored `reconCode`/`detail`
 * rather than re-deriving a `Reconciled<T>`. Used to hold the card family entirely
 * `unreadable` (Task 3's per-family verdict) alongside a bank family that reconciles
 * and chains, so `runCategorize` can be exercised against a partial `ready` verdict.
 */
function failedCardRowFor(filePath: string) {
  return {
    batchId: BATCH,
    leadId: LEAD,
    filePath,
    outcome: "failed" as const,
    reconCode: "balance_mismatch",
    sourceType: "credit_card" as const,
    detail: "closing balance did not match",
    parsed: null,
    model: "claude-opus-5-test",
    usage: null,
    parsedAt: "2026-09-01T00:00:00.000Z",
  };
}

/**
 * Two files whose statements each reconcile on their own but do NOT form a run: the
 * SAME period under two filenames — the same statement uploaded twice, which
 * `groupMoneyOut` has no dedup for, so its lines would be counted twice. That is the
 * over-claim half of the `unchained` verdict. Date gaps are now allowed as partial
 * coverage; parsed-status.test.ts pins that rule and continues to reject overlaps.
 */
function brokenChainRows() {
  return [reconciledRowFor(FILE_PATH), reconciledRowFor(FILE_B)];
}

/**
 * A stored `categorize_proposals` row the REAL `summarizeProposals` cannot rebuild —
 * `proposed` with no category, so it is dropped rather than coerced into a question
 * with nothing in it. It leaves `proposals` empty while `attempted` stays true, which
 * is the distinction the re-send guard turns on: a batch whose rows ALL failed to
 * rebuild must not read as never-attempted and be re-sent.
 */
function unusableProposalRow() {
  return {
    batchId: BATCH,
    leadId: LEAD,
    taxYear: "2025/26",
    merchantKey: "fuel",
    outcome: "proposed" as const,
    category: null,
    confidence: "high" as const,
    reason: "Fuel and motor spend.",
    matched: null,
    model: "claude-opus-5-categorise-test",
    usage: null,
    proposedAt: "2026-09-01T00:00:00.000Z",
    proposedBy: null,
  };
}

/**
 * A well-formed categorise response for the one group RECONCILING_JSON produces:
 * `normalizeNarrative("Fuel")` is "fuel", and "fuel" matches no NEVER_ALLOWABLE
 * entry, so the REAL `categorizeGroups` honours the assignment.
 */
const PROPOSALS_JSON = JSON.stringify({
  assignments: [
    {
      merchantKey: "fuel",
      category: "motor_and_fuel",
      confidence: "high",
      reason: "Vehicle fuel for getting to site.",
      personalReason: null,
    },
  ],
});

/**
 * One batch file, defaulting to a plausible bank PDF with no `sourceType` set — the
 * same untagged shape the token and dashboard doors persist (see
 * lib/bank-statements/store.ts's `fileMetadata`), so the default here exercises the
 * `?? "bank"` fallback rather than an explicit tag.
 */
function makeFile(
  path: string,
  size = 100,
  type = "application/pdf",
  sourceType?: "bank" | "credit_card",
) {
  return {
    name: path.split("/").pop() as string,
    type,
    size,
    path,
    sourceType,
  };
}

/**
 * A well-formed CREDIT-CARD model response. £200.00 previous + £300.00 purchase −
 * £50.00 payment = £450.00 new — reconciles on the CARD identity, which is the
 * inverse of the bank one (see the warning on ParsedCardTransaction in
 * lib/statement-parse/types.ts).
 */
function cardModelResponse(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    documentKind: "credit_card_statement",
    cardLabel: "Barclaycard Platinum",
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    previousBalance: "200.00",
    newBalance: "450.00",
    transactions: [
      {
        date: "2025-04-10",
        description: "TRAVIS PERKINS",
        purchase: "300.00",
        paymentOrCredit: null,
      },
      {
        date: "2025-04-20",
        description: "PAYMENT RECEIVED THANK YOU",
        purchase: null,
        paymentOrCredit: "50.00",
      },
    ],
    unreadable: [],
    ...over,
  });
}

/** Reconciles to the penny on the card identity. */
const CARD_RECONCILING_JSON = cardModelResponse();

beforeEach(() => {
  beginBankParseExecution.mockReset().mockResolvedValue({
    id: "execution-1",
    generation: 0,
    promptVersionId: "bank_parse",
    promptSha256: "a".repeat(64),
  });
  finishBankParseExecution.mockReset().mockResolvedValue(true);
  resolveLivePromptVersion.mockReset();
  resolveLivePromptVersion.mockImplementation(async (kind: string) => ({
    id: kind,
    kind,
    text: "synthetic prompt",
    contentSha256: "a".repeat(64),
    status: "published",
  }));
  resolveTestPromptVersion.mockReset();
  resolveTestPromptVersion.mockImplementation(async (kind: string) => ({
    id: kind,
    kind,
    text: "test prompt",
    status: "draft",
  }));
  state.aiParseEnabled = true;
  state.categoriseEnabled = true;
  state.runtimeCategoriseEnabled = false;
  state.taxonomySignedOff = true;
  state.apiKey = "sk-ant-test";

  logAdminAction.mockReset();
  logAdminAction.mockResolvedValue(true);
  sendStatementForParse.mockReset();
  sendStatementForParse.mockResolvedValue({
    ok: true,
    text: RECONCILING_JSON,
    usage: null,
  });
  sendCardStatementForParse.mockReset();
  sendCardStatementForParse.mockResolvedValue({
    ok: true,
    text: CARD_RECONCILING_JSON,
    usage: null,
  });
  recordParsedStatement.mockReset();
  recordParsedStatement.mockResolvedValue(true);
  getParsedStatementsForBatch.mockReset();
  getParsedStatementsForBatch.mockResolvedValue([]);
  getBatch.mockReset();
  getBatch.mockResolvedValue({
    id: BATCH,
    leadId: LEAD,
    files: [makeFile(FILE_PATH)],
  });
  readBatch.mockReset();
  readBatch.mockImplementation(async (id: string) => {
    const batch = await getBatch(id);
    return batch ? { kind: "found", batch } : { kind: "absent" };
  });
  createSignedUrl.mockReset();
  createSignedUrl.mockResolvedValue(SIGNED_URL);

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === SIGNED_URL
        ? ({
            ok: true,
            arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
          } as unknown as Response)
        : ({ ok: false } as unknown as Response),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runParseFile", () => {
  it("reads, sends and stores only the pinned test-run document", async () => {
    const onModelResponse = vi.fn().mockResolvedValue(true);
    const hash = createHash("sha256")
      .update(new Uint8Array([1, 2, 3]))
      .digest("hex");
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: LEAD,
      files: [{ ...makeFile(FILE_PATH), id: "doc-1", sha256: hash }],
    });
    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: true,
      actor: null,
      testRun: {
        id: "run-2",
        expectedDocument: {
          id: "doc-1",
          sha256: hash,
          path: FILE_PATH,
          mimeType: "application/pdf",
          sourceType: "bank",
        },
        getSignedUrl: async () => SIGNED_URL,
        onRequestPrepared: async () => true,
        onModelResponse,
      },
    });
    expect(result).toMatchObject({
      kind: "ok",
      report: { outcome: "reconciled" },
    });
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: "doc-1" }),
    );
    expect(getParsedStatementsForBatch).toHaveBeenCalledWith(BATCH, "run-2");
    expect(resolveTestPromptVersion).toHaveBeenCalledWith(
      "bank_parse",
      "run-2",
    );
    expect(resolveLivePromptVersion).not.toHaveBeenCalled();
    expect(sendStatementForParse).toHaveBeenCalledWith(
      expect.objectContaining({
        promptVersion: expect.objectContaining({ text: "test prompt" }),
        document: expect.objectContaining({ id: "doc-1", sha256: hash }),
        costContext: {
          leadId: LEAD,
          batchId: BATCH,
          documentId: "doc-1",
          testRunId: "run-2",
        },
        onRequestPrepared: expect.any(Function),
      }),
    );
    expect(recordParsedStatement).toHaveBeenCalledWith(
      expect.objectContaining({
        testRunId: "run-2",
        promptText: "test prompt",
      }),
    );
    expect(onModelResponse).toHaveBeenCalledWith(RECONCILING_JSON);
  });
  it("stops a test parse before saving a proposal when raw evidence cannot be saved", async () => {
    const hash = createHash("sha256")
      .update(new Uint8Array([1, 2, 3]))
      .digest("hex");
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: LEAD,
      files: [{ ...makeFile(FILE_PATH), id: "doc-1", sha256: hash }],
    });
    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: true,
      actor: null,
      testRun: {
        id: "run-2",
        expectedDocument: {
          id: "doc-1",
          sha256: hash,
          path: FILE_PATH,
          mimeType: "application/pdf",
          sourceType: "bank",
        },
        getSignedUrl: async () => SIGNED_URL,
        onRequestPrepared: async () => true,
        onModelResponse: async () => false,
      },
    });
    expect(result).toMatchObject({
      kind: "ok",
      report: { outcome: "failed", reconCode: "evidence_failed" },
    });
    expect(recordParsedStatement).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "failed",
        reconCode: "evidence_failed",
      }),
    );
  });
  it("refuses a changed test manifest before audit or model transmission", async () => {
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: LEAD,
      files: [
        { ...makeFile(FILE_PATH), id: "replacement", sha256: "b".repeat(64) },
      ],
    });
    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: true,
      actor: null,
      testRun: {
        id: "run-1",
        expectedDocument: {
          id: "original",
          sha256: "a".repeat(64),
          path: FILE_PATH,
          mimeType: "application/pdf",
          sourceType: "bank",
        },
        getSignedUrl: async () => SIGNED_URL,
        onRequestPrepared: async () => true,
      },
    });
    expect(result).toEqual({
      kind: "refused",
      code: "manifest_changed",
      status: 409,
    });
    expect(logAdminAction).not.toHaveBeenCalled();
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });
  it("refuses without transmitting when the audit row cannot be written", async () => {
    // The sharpest invariant in the file. logAdminAction returning false must stop the
    // send, because the transmission IS the disclosure and cannot be recalled.
    logAdminAction.mockResolvedValue(false);

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toEqual({
      kind: "refused",
      code: "audit_unavailable",
      status: 503,
    });
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });

  it("logs before it transmits", async () => {
    // Order, not merely presence: both calls happening in the wrong order is the bug.
    const calls: string[] = [];
    logAdminAction.mockImplementation(async () => {
      calls.push("audit");
      return true;
    });
    sendStatementForParse.mockImplementation(async () => {
      calls.push("send");
      return { ok: true, text: RECONCILING_JSON, usage: null };
    });

    await runParseFile({ batchId: BATCH, index: 0, force: false, actor: null });

    expect(calls).toEqual(["audit", "send"]);
  });

  it("treats a parsed-statements read failure as fail-closed, not as no rows", async () => {
    // A transient blip must not authorise re-transmitting a file that already parsed.
    getParsedStatementsForBatch.mockResolvedValue(null);

    await expect(
      runParseFile({ batchId: BATCH, index: 0, force: false, actor: null }),
    ).resolves.toEqual({ kind: "refused", code: "read_failed", status: 503 });
  });

  it("refuses a file that already reconciled unless forced", async () => {
    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(FILE_PATH),
    ]);

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toEqual({
      kind: "refused",
      code: "already_reconciled",
      status: 409,
    });
    expect(sendStatementForParse).not.toHaveBeenCalled();
    // The "denied" row is best-effort, NOT fail-closed: a refusal discloses nothing,
    // so withholding it would protect nothing.
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "denied" }),
    );
  });

  it("still refuses an already-reconciled file when the denied audit row fails", async () => {
    // The asymmetry with the transmission path, stated as a test: failing closed on a
    // refusal would turn a correct 409 into a confusing 503 while protecting nothing.
    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(FILE_PATH),
    ]);
    logAdminAction.mockResolvedValue(false);

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toEqual({
      kind: "refused",
      code: "already_reconciled",
      status: 409,
    });
  });

  it("re-sends a reconciled file when forced", async () => {
    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(FILE_PATH),
    ]);

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: true,
      actor: null,
    });

    expect(result.kind).toBe("ok");
    expect(sendStatementForParse).toHaveBeenCalledTimes(1);
  });

  it("records a failed row and reports it when reconciliation does not close", async () => {
    // Zero tolerance: a penny of discrepancy is a finding, not a rounding error, and
    // the row is STORED because the discrepancy is very often the missing
    // transaction's exact value.
    sendStatementForParse.mockResolvedValue({
      ok: true,
      text: MISMATCHING_JSON,
      usage: null,
    });

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toMatchObject({
      kind: "ok",
      report: {
        outcome: "failed",
        reconCode: "balance_mismatch",
        stored: true,
      },
    });
    expect(recordParsedStatement).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "failed", filePath: FILE_PATH }),
    );
  });

  it("reports stored:false when the row could not be written", async () => {
    // The work happened and the document WAS transmitted, but nothing persisted, so a
    // reload will show the file as outstanding. Reporting the outcome without this
    // would be a success claim with no row behind it.
    recordParsedStatement.mockResolvedValue(false);

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toMatchObject({ kind: "ok", report: { stored: false } });
  });

  it("refuses an out-of-range index before reading anything", async () => {
    const result = await runParseFile({
      batchId: BATCH,
      index: 99,
      force: false,
      actor: null,
    });

    expect(result).toMatchObject({
      kind: "refused",
      code: "index_out_of_range",
      status: 400,
    });
    expect(getParsedStatementsForBatch).not.toHaveBeenCalled();
  });

  it.each([-1, 0.5, Number.NaN])(
    "refuses the non-position index %p rather than throwing on undefined",
    async (index) => {
      // `batch.files[index]` is `undefined` for each of these, which would throw a
      // TypeError at the first `file.path` — AFTER the batch has been read. The admin
      // route's `readIndex` never lets one through, but this module is the shared
      // entry point, so it cannot rely on that.
      const result = await runParseFile({
        batchId: BATCH,
        index,
        force: false,
        actor: null,
      });

      expect(result).toMatchObject({
        kind: "refused",
        code: "index_out_of_range",
        status: 400,
      });
      expect(getParsedStatementsForBatch).not.toHaveBeenCalled();
      expect(sendStatementForParse).not.toHaveBeenCalled();
    },
  );

  it("reports a reconciled file and stores the row", async () => {
    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toEqual({
      kind: "ok",
      report: {
        path: FILE_PATH,
        outcome: "reconciled",
        reconCode: null,
        detail: null,
        stored: true,
      },
    });
    expect(recordParsedStatement).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "reconciled", filePath: FILE_PATH }),
    );
  });

  it("refuses `disabled` while the transport gate is off, reading nothing", async () => {
    // The gate lives HERE, not only in the route, so a background caller inherits it
    // rather than having to remember it.
    state.aiParseEnabled = false;

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toEqual({ kind: "refused", code: "disabled", status: 404 });
    expect(getBatch).not.toHaveBeenCalled();
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });

  it("refuses `not_configured` without a key, before touching customer data", async () => {
    state.apiKey = undefined;

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toEqual({
      kind: "refused",
      code: "not_configured",
      status: 503,
    });
    expect(getBatch).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("refuses `not_found` for an unknown batch", async () => {
    getBatch.mockResolvedValue(null);

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toEqual({ kind: "refused", code: "not_found", status: 404 });
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("reports a batch read error as unavailable rather than not_found", async () => {
    readBatch.mockResolvedValue({
      kind: "unreadable",
      error: "temporary timeout",
    });

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toEqual({
      kind: "refused",
      code: "read_failed",
      status: 503,
    });
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });

  it("reports file_unavailable without transmitting when the signed URL is null", async () => {
    createSignedUrl.mockResolvedValue(null);

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toMatchObject({
      kind: "ok",
      report: { outcome: "failed", reconCode: "file_unavailable" },
    });
    expect(sendStatementForParse).not.toHaveBeenCalled();
    // The URL is minted BEFORE the audit row, so a file we cannot even read is
    // reported without asserting a disclosure that never happened.
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("records a transport failure as a failed row and a failed audit row", async () => {
    sendStatementForParse.mockResolvedValue({
      ok: false,
      error: "transport exploded",
    });

    const result = await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
    });

    expect(result).toMatchObject({
      kind: "ok",
      report: { outcome: "failed", reconCode: "transport_failed" },
    });
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "failed" }),
    );
  });

  it("passes the actor straight through to the audit row", async () => {
    // runParseFile does not know how identity was established — that is what lets a
    // background runner hand it a system actor.
    const actor = {
      id: "u-1",
      email: "gabriel@move37.fun",
      role: "admin" as const,
      display_name: null,
      avatar_url: null,
    };

    await runParseFile({ batchId: BATCH, index: 0, force: false, actor });

    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: "statements_parsed", actor }),
    );
  });

  it("passes systemActor straight through, for the background runner's automatic runs", async () => {
    // This function does not interpret systemActor — it only relays it to
    // logAdminAction, which is what turns it into the named system actor on the
    // audit row rather than a bare null.
    await runParseFile({
      batchId: BATCH,
      index: 0,
      force: false,
      actor: null,
      systemActor: true,
    });

    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "statements_parsed",
        actor: null,
        systemActor: true,
      }),
    );
  });

  it("never puts file contents or a transcribed figure in the audit metadata, but DOES record the document family", async () => {
    await runParseFile({ batchId: BATCH, index: 0, force: false, actor: null });

    const entry = logAdminAction.mock.calls[0][0] as {
      metadata: Record<string, unknown>;
    };
    // sourceType is metadata (the document FAMILY, e.g. "bank"), never a figure —
    // its presence is what lets admin_audit_log say which prompt a file was sent
    // under.
    expect(Object.keys(entry.metadata).sort()).toEqual([
      "bytes",
      "mime",
      "model",
      "sourceType",
    ]);
    expect(entry.metadata.sourceType).toBe("bank");
  });

  it("records sourceType credit_card in the pre-transmit audit metadata for a card file", async () => {
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: LEAD,
      files: [makeFile(FILE_PATH, 100, "application/pdf", "credit_card")],
    });

    await runParseFile({ batchId: BATCH, index: 0, force: false, actor: null });

    const entry = logAdminAction.mock.calls[0][0] as {
      metadata: Record<string, unknown>;
    };
    expect(entry.metadata.sourceType).toBe("credit_card");
  });

  it("records sourceType in the failed-transport audit row too", async () => {
    sendStatementForParse.mockResolvedValue({
      ok: false,
      error: "transport exploded",
    });

    await runParseFile({ batchId: BATCH, index: 0, force: false, actor: null });

    const failedEntry = logAdminAction.mock.calls[1][0] as {
      metadata: Record<string, unknown>;
    };
    expect(failedEntry.metadata).toMatchObject({ sourceType: "bank" });
  });

  /**
   * Task 10: the dispatch that connects the card parser and gate (already built,
   * previously with no caller) to the pipeline. Before this, EVERY file — however
   * tagged — went through the bank transport, the bank parser and the bank gate.
   *
   * ⚠️ Each test below asserts on WHICH TRANSPORT WAS INVOKED, not merely on the
   * outcome — a test that only checked the outcome would pass even if both families
   * were silently sent through the bank door, which is the exact defect this task
   * exists to fix.
   */
  describe("family dispatch (bank vs credit card)", () => {
    it("sends a file with no sourceType through the BANK door — the regression guard on the live path", async () => {
      // `makeFile(FILE_PATH)` (the suite's default fixture) sets no sourceType,
      // matching the token/dashboard doors' untagged rows — see `?? \"bank\"` in
      // both this pipeline and lib/bank-statements/store.ts's fileMetadata.
      const result = await runParseFile({
        batchId: BATCH,
        index: 0,
        force: false,
        actor: null,
      });

      expect(result).toMatchObject({
        kind: "ok",
        report: { outcome: "reconciled" },
      });
      expect(sendStatementForParse).toHaveBeenCalledTimes(1);
      expect(sendCardStatementForParse).not.toHaveBeenCalled();
      expect(recordParsedStatement).toHaveBeenCalledWith(
        expect.objectContaining({ sourceType: "bank", outcome: "reconciled" }),
      );
    });

    it("sends a file explicitly tagged bank through the BANK door too", async () => {
      getBatch.mockResolvedValue({
        id: BATCH,
        leadId: LEAD,
        files: [makeFile(FILE_PATH, 100, "application/pdf", "bank")],
      });

      const result = await runParseFile({
        batchId: BATCH,
        index: 0,
        force: false,
        actor: null,
      });

      expect(result).toMatchObject({
        kind: "ok",
        report: { outcome: "reconciled" },
      });
      expect(sendStatementForParse).toHaveBeenCalledTimes(1);
      expect(sendCardStatementForParse).not.toHaveBeenCalled();
      expect(recordParsedStatement).toHaveBeenCalledWith(
        expect.objectContaining({ sourceType: "bank" }),
      );
    });

    it("sends a file tagged credit_card through the CARD door, reconciles it on the card identity, and records sourceType credit_card", async () => {
      getBatch.mockResolvedValue({
        id: BATCH,
        leadId: LEAD,
        files: [makeFile(FILE_PATH, 100, "application/pdf", "credit_card")],
      });

      const result = await runParseFile({
        batchId: BATCH,
        index: 0,
        force: false,
        actor: null,
      });

      expect(result).toMatchObject({
        kind: "ok",
        report: { outcome: "reconciled" },
      });
      // The transport used — not merely the outcome — is the assertion that matters.
      expect(sendCardStatementForParse).toHaveBeenCalledTimes(1);
      expect(sendStatementForParse).not.toHaveBeenCalled();
      expect(recordParsedStatement).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceType: "credit_card",
          outcome: "reconciled",
        }),
      );
    });

    it("fails a card file that does not close on the card identity, and still records it under sourceType credit_card", async () => {
      // A plain reconciliation-failure regression: the card GATE (previous +
      // purchases − payments = new) must still fire for a card file wired through
      // this dispatch, and the failed row must still be attributed to the card
      // family — nothing about routing a file to the card door should weaken the
      // gate itself.
      getBatch.mockResolvedValue({
        id: BATCH,
        leadId: LEAD,
        files: [makeFile(FILE_PATH, 100, "application/pdf", "credit_card")],
      });
      sendCardStatementForParse.mockResolvedValue({
        ok: true,
        text: cardModelResponse({ newBalance: "999.00" }),
        usage: null,
      });

      const result = await runParseFile({
        batchId: BATCH,
        index: 0,
        force: false,
        actor: null,
      });

      expect(result).toMatchObject({
        kind: "ok",
        report: { outcome: "failed", reconCode: "balance_mismatch" },
      });
      expect(recordParsedStatement).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceType: "credit_card",
          outcome: "failed",
        }),
      );
    });

    it("fails a card file whose response reports documentKind bank_statement as source_mismatch, WITHOUT retrying it as a bank statement", async () => {
      getBatch.mockResolvedValue({
        id: BATCH,
        leadId: LEAD,
        files: [makeFile(FILE_PATH, 100, "application/pdf", "credit_card")],
      });
      sendCardStatementForParse.mockResolvedValue({
        ok: true,
        text: cardModelResponse({ documentKind: "bank_statement" }),
        usage: null,
      });

      const result = await runParseFile({
        batchId: BATCH,
        index: 0,
        force: false,
        actor: null,
      });

      expect(result).toMatchObject({
        kind: "ok",
        report: { outcome: "failed", reconCode: "source_mismatch" },
      });
      if (result.kind === "ok") {
        expect(result.report.detail).toMatch(/source_mismatch/);
      }
      // A silent re-route is exactly the defect this dispatch exists to rule out:
      // the bank transport must never be reached for a file the drop zone tagged
      // credit_card, whatever the model's response said.
      expect(sendStatementForParse).not.toHaveBeenCalled();
      expect(recordParsedStatement).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceType: "credit_card",
          outcome: "failed",
        }),
      );
    });

    it("fails a BANK file whose response reports documentKind credit_card_statement as source_mismatch, WITHOUT retrying it as a card statement", async () => {
      // The mirror-image mis-file: a credit-card statement dropped in the BANK
      // zone. Before the bank-side documentKind check existed there was no
      // refusal available here at all — the two identities are the same
      // arithmetic shape, so a model mapping purchases to moneyIn and the card
      // payment to moneyOut would reconcile to the penny and record every
      // material purchase as income.
      sendStatementForParse.mockResolvedValue({
        ok: true,
        text: modelResponse({ documentKind: "credit_card_statement" }),
        usage: null,
      });

      const result = await runParseFile({
        batchId: BATCH,
        index: 0,
        force: false,
        actor: null,
      });

      expect(result).toMatchObject({
        kind: "ok",
        report: { outcome: "failed", reconCode: "source_mismatch" },
      });
      if (result.kind === "ok") {
        expect(result.report.detail).toMatch(/source_mismatch/);
      }
      // Never silently re-routed to the card door.
      expect(sendCardStatementForParse).not.toHaveBeenCalled();
      expect(recordParsedStatement).toHaveBeenCalledWith(
        expect.objectContaining({ sourceType: "bank", outcome: "failed" }),
      );
    });

    it("stores an unsupported-currency refusal with its own code", async () => {
      sendStatementForParse.mockResolvedValue({
        ok: true,
        text: modelResponse({ statementCurrency: "other" }),
        usage: null,
      });

      const result = await runParseFile({
        batchId: BATCH,
        index: 0,
        force: false,
        actor: null,
      });

      expect(result).toMatchObject({
        kind: "ok",
        report: { outcome: "failed", reconCode: "unsupported_currency" },
      });
      expect(recordParsedStatement).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceType: "bank",
          outcome: "failed",
          reconCode: "unsupported_currency",
        }),
      );
    });
  });
});

describe("runCategorize", () => {
  it("categorizes only its own run evidence with its pinned prompt", async () => {
    const onModelResponse = vi.fn().mockResolvedValue(true);
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: LEAD,
      files: [{ ...makeFile(FILE_PATH), id: "doc-1" }],
    });
    const result = await runCategorize({
      batchId: BATCH,
      force: false,
      actor: null,
      testRun: {
        id: "run-2",
        expectedDocumentIds: ["doc-1"],
        onRequestPrepared: async () => true,
        onModelResponse,
      },
    });
    expect(result.kind).toBe("ok");
    expect(getParsedStatementsForBatch).toHaveBeenCalledWith(BATCH, "run-2");
    expect(getProposalsForBatch).toHaveBeenCalledWith(BATCH, "run-2");
    expect(resolveTestPromptVersion).toHaveBeenCalledWith(
      "merchant_category",
      "run-2",
    );
    expect(resolveLivePromptVersion).not.toHaveBeenCalled();
    expect(sendGroupsForCategorize).toHaveBeenCalledWith(
      expect.objectContaining({
        costContext: { leadId: LEAD, batchId: BATCH, testRunId: "run-2" },
        promptVersion: expect.objectContaining({ text: "test prompt" }),
        onRequestPrepared: expect.any(Function),
      }),
    );
    expect(recordProposals).toHaveBeenCalledWith([
      expect.objectContaining({
        testRunId: "run-2",
        promptText: "test prompt",
      }),
    ]);
    expect(onModelResponse).toHaveBeenCalledWith(expect.any(String));
  });
  it("does not persist categories when test raw evidence cannot be saved", async () => {
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: LEAD,
      files: [{ ...makeFile(FILE_PATH), id: "doc-1" }],
    });
    const result = await runCategorize({
      batchId: BATCH,
      force: false,
      actor: null,
      testRun: {
        id: "run-2",
        expectedDocumentIds: ["doc-1"],
        onRequestPrepared: async () => true,
        onModelResponse: async () => false,
      },
    });
    expect(result).toEqual({
      kind: "refused",
      code: "evidence_failed",
      status: 503,
    });
    expect(recordProposals).not.toHaveBeenCalled();
  });
  /**
   * The READY baseline every test below breaks exactly one part of: one file, one
   * reconciled statement with a readable period, no newer batch, a tax year on the
   * lead, nothing categorised yet, and a well-formed model response.
   */
  beforeEach(() => {
    fetchById.mockReset();
    fetchById.mockResolvedValue({ tax_year: "2025/26" });

    listBatchIdsForLead.mockReset();
    // Newest-first, and this batch IS the newest.
    listBatchIdsForLead.mockResolvedValue([BATCH]);

    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(FILE_PATH),
    ]);

    getProposalsForBatch.mockReset();
    getProposalsForBatch.mockResolvedValue([]);
    recordProposals.mockReset();
    recordProposals.mockResolvedValue(true);

    sendGroupsForCategorize.mockReset();
    sendGroupsForCategorize.mockResolvedValue({
      ok: true,
      text: PROPOSALS_JSON,
      usage: null,
    });
  });

  /* ── step 2: the two gates ── */

  it("only transmits changed merchants when other proposals were reused after removal", async () => {
    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(
        FILE_PATH,
        modelResponse({
          transactions: [
            {
              date: "2025-04-10",
              description: "Invoice",
              moneyIn: "500.00",
              moneyOut: null,
            },
            {
              date: "2025-04-20",
              description: "Fuel",
              moneyIn: null,
              moneyOut: "300.00",
            },
            {
              date: "2025-04-21",
              description: "Screwfix",
              moneyIn: null,
              moneyOut: "50.00",
            },
          ],
        }),
      ),
    ]);
    getProposalsForBatch.mockResolvedValue([
      {
        ...unusableProposalRow(),
        merchantKey: "screwfix",
        category: "tools_and_equipment",
        reusedFromProposalId: "original-tools",
      },
    ]);
    const result = await runCategorize({
      batchId: BATCH,
      force: false,
      actor: null,
    });
    expect(result.kind).toBe("ok");
    expect(
      sendGroupsForCategorize.mock.calls[0][0].groups.map(
        (group: { merchantKey: string }) => group.merchantKey,
      ),
    ).toEqual(["fuel"]);
    expect(
      recordProposals.mock.calls[0][0].map(
        (row: { merchantKey: string }) => row.merchantKey,
      ),
    ).toEqual(["fuel"]);
  });

  it("refuses `disabled` while EXPENSE_CATEGORIZE_ENABLED is off, reading nothing", async () => {
    // The gate lives HERE, not only in the route, so a background caller inherits it
    // rather than having to remember it.
    state.categoriseEnabled = false;

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({ kind: "refused", code: "disabled", status: 404 });
    expect(getBatch).not.toHaveBeenCalled();
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("uses the current Queue invocation's categorization gate after a cold module import", async () => {
    state.categoriseEnabled = false;
    state.runtimeCategoriseEnabled = true;
    await runCategorize({ batchId: BATCH, force: false, actor: null });
    expect(getBatch).toHaveBeenCalled();
  });

  it("refuses `disabled` while EXPENSE_TAXONOMY_SIGNED_OFF is off", async () => {
    // Every proposal is expressed in Aaron's categories, so proposing against an
    // unsigned taxonomy would generate regulated assertions we cannot stand behind.
    // A SECOND, independent condition — enabling the transport must not imply it.
    state.taxonomySignedOff = false;

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({ kind: "refused", code: "disabled", status: 404 });
    expect(getBatch).not.toHaveBeenCalled();
  });

  /* ── step 4: the transport's credential ── */

  it("refuses `not_configured` without a key, before touching customer data", async () => {
    state.apiKey = undefined;

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "not_configured",
      status: 503,
    });
    expect(getBatch).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  /* ── step 5: the batch itself ── */

  it("refuses `not_found` for an unknown batch", async () => {
    getBatch.mockResolvedValue(null);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({ kind: "refused", code: "not_found", status: 404 });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  /* ── step 6: the lead's tax year, never defaulted ── */

  it("refuses a batch with no lead, without looking a lead up by a null id", async () => {
    // A batch with no lead cannot have a tax year, so it takes the SAME refusal
    // rather than a separate code.
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: null,
      files: [makeFile(FILE_PATH)],
    });

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "lead_missing_tax_year",
      status: 409,
    });
    expect(fetchById).not.toHaveBeenCalled();
  });

  /* ── the removed step 6b: a batch's POSITION in the lead's list no longer matters ── */

  it("categorises a batch that a newer one supersedes", async () => {
    // THE FIRST ACCOUNT OF EVERY MULTI-ACCOUNT SUBMIT LOOKS EXACTLY LIKE THIS.
    // One submit posts one batch per account, each kicking off its own pipeline, and
    // categorisation lands long after parsing — so account 1 always reaches this step
    // with account 2 already newest. It used to be refused `batch_superseded` every
    // time, which is why its spend became groups nobody could ever be asked about.
    // `loadCaseProposals` now reads every batch, so this work is necessary, not waste.
    listBatchIdsForLead.mockResolvedValue([NEWER_BATCH, BATCH]);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toMatchObject({ kind: "ok" });
    // It got PAST the position check rather than merely returning a different
    // refusal: the narratives were actually transmitted.
    expect(sendGroupsForCategorize).toHaveBeenCalled();
  });

  it("never reads the lead's batch list while categorising", async () => {
    // The guard is gone at the SOURCE, not merely bypassed. A re-added position check
    // would have to read this list first, so asserting the read never happens is what
    // fails if someone restores it; asserting only on the outcome would not.
    await runCategorize({ batchId: BATCH, force: false, actor: null });

    expect(listBatchIdsForLead).not.toHaveBeenCalled();
  });

  it("reports a lead read failure as its own 503, never an unhandled throw", async () => {
    // fetchById THROWS on a Supabase error rather than distinguishing not-found from
    // read-failed, so it is wrapped and given its own discriminant — otherwise it
    // would surface as a 500 among a set of otherwise deliberate codes.
    fetchById.mockRejectedValue(new Error("connection reset"));

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "lead_read_failed",
      status: 503,
    });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("refuses a lead with no tax year rather than defaulting one", async () => {
    // Belt-and-braces: leads.tax_year is NOT NULL since 12 Aug 2026, but this reads it
    // through the untyped fetchById. A default here would categorise a claim under the
    // wrong year's rules — and the year decides which rules the claim runs under.
    fetchById.mockResolvedValue({ tax_year: null });

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "lead_missing_tax_year",
      status: 409,
    });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  /* ── step 7: every file reconciled AND the batch chains ── */

  it("reports a parsed-statements read failure as 503, not as no rows", async () => {
    // Collapsing the two would let a transient blip authorise re-transmitting data
    // that was already stored.
    getParsedStatementsForBatch.mockResolvedValue(null);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({ kind: "refused", code: "read_failed", status: 503 });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("refuses an incomplete batch and says how far it got", async () => {
    // The detail is what tells an operator whether to chase a missing statement or a
    // failed parse.
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: LEAD,
      files: [makeFile(FILE_PATH), makeFile(FILE_B)],
    });
    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(FILE_PATH),
    ]);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toMatchObject({
      kind: "refused",
      code: "batch_incomplete",
      status: 409,
      detail: { reconciled: 1, files: 2 },
    });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("refuses a fully reconciled batch that does not join up", async () => {
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: LEAD,
      files: [makeFile(FILE_PATH), makeFile(FILE_B)],
    });
    getParsedStatementsForBatch.mockResolvedValue(brokenChainRows());

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toMatchObject({
      kind: "refused",
      code: "batch_unchained",
      status: 409,
    });
    // No audit row and no transmission: the refusal is reached before either.
    expect(logAdminAction).not.toHaveBeenCalled();
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("categorises reconciled bank statements across an uncovered date gap", async () => {
    const first = modelResponse({
      periodStart: "2025-04-06",
      periodEnd: "2025-05-05",
    });
    const second = modelResponse({
      periodStart: "2025-06-06",
      periodEnd: "2025-07-05",
      openingBalance: "1150.00",
      closingBalance: "1150.00",
      transactions: [],
    });
    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(FILE_PATH, first),
      reconciledRowFor(FILE_B, second),
    ]);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toMatchObject({ kind: "ok" });
    expect(sendGroupsForCategorize).toHaveBeenCalledTimes(1);
  });

  it("refuses a lone undated statement as batch_period_unreadable, NOT unchained", async () => {
    // One statement has no neighbour, so no join could have failed — telling an
    // operator the statements do not join up would send them hunting a missing month
    // that does not exist. Still a refusal: without the period, nothing proves the
    // statement covers the year.
    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(FILE_PATH, UNDATED_JSON),
    ]);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toMatchObject({
      kind: "refused",
      code: "batch_period_unreadable",
      status: 409,
    });
  });

  /**
   * Task 3, 15 Sep 2026 — a `ready` verdict may now carry `blocked` families
   * alongside its usable `chains` (Task 2). This function does not read `blocked`
   * at all: `candidateLinesForVerdict(verdict)` only ever walks `verdict.chains`, so
   * a blocked family simply contributes no candidate lines rather than refusing the
   * whole batch. See pipeline-steps.test.ts for the SAME verdict reaching a
   * `nextStep` decision to categorise, and pipeline-runner.test.ts for the ops alert
   * that fires alongside it.
   */
  it("categorises a partial verdict, writing proposals for the usable family only", async () => {
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: LEAD,
      files: [
        makeFile(FILE_PATH),
        makeFile(FILE_B, 100, "application/pdf", "credit_card"),
      ],
    });
    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(FILE_PATH),
      failedCardRowFor(FILE_B),
    ]);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "ok",
      report: {
        batchId: BATCH,
        merchants: 1,
        proposed: 1,
        personal: 0,
        unplaceable: 0,
        neverAllowable: 0,
        stored: true,
      },
    });
    // Only the bank chain's merchant reaches the model — the blocked card family
    // contributes no candidate lines at all, so there is nothing of its to appear.
    expect(recordProposals).toHaveBeenCalledWith([
      expect.objectContaining({
        merchantKey: "fuel",
        category: "motor_and_fuel",
      }),
    ]);
  });

  /* ── step 8: group every money-out line ── */

  it("sends only in-year spend from a statement crossing 5 April", async () => {
    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(
        FILE_PATH,
        modelResponse({
          periodStart: "2026-04-05",
          periodEnd: "2026-04-06",
          transactions: [
            {
              date: "2026-04-05",
              description: "Fuel",
              moneyIn: null,
              moneyOut: "150.00",
            },
            {
              date: "2026-04-06",
              description: "Fuel",
              moneyIn: null,
              moneyOut: "200.00",
            },
            {
              date: "2026-04-06",
              description: "Invoice",
              moneyIn: "500.00",
              moneyOut: null,
            },
          ],
        }),
      ),
    ]);
    const result = await runCategorize({
      batchId: BATCH,
      force: false,
      actor: null,
    });
    expect(result.kind).toBe("ok");
    expect(sendGroupsForCategorize).toHaveBeenCalledWith(
      expect.objectContaining({
        groups: [
          expect.objectContaining({
            totalPence: 15_000,
            lines: [expect.objectContaining({ date: "2026-04-05" })],
          }),
        ],
      }),
    );
  });

  it("refuses no_money_out before any transmission", async () => {
    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(FILE_PATH, MONEY_IN_ONLY_JSON),
    ]);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({ kind: "refused", code: "no_money_out", status: 409 });
    expect(logAdminAction).not.toHaveBeenCalled();
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  /* ── step 9: already attempted, and not forced ── */

  it("refuses a batch already categorised unless forced", async () => {
    // `attempted` is rows.length > 0, NOT proposals.length > 0: a batch whose rows all
    // failed to rebuild must not read as never-attempted and be re-sent.
    getProposalsForBatch.mockResolvedValue([unusableProposalRow()]);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "already_categorised",
      status: 409,
    });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("names the batch in the metadata of a denied row", async () => {
    // A lead can have several batches, and batchId in metadata is what makes a denied
    // or failed row attributable to one of them.
    getProposalsForBatch.mockResolvedValue([unusableProposalRow()]);

    await runCategorize({ batchId: BATCH, force: false, actor: null });

    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "denied",
        metadata: expect.objectContaining({ batchId: BATCH }),
      }),
    );
  });

  it("still refuses an already-categorised batch when the denied audit row fails", async () => {
    // The denied row is best-effort, NOT fail-closed: a refusal discloses nothing, so
    // withholding it would protect nothing.
    getProposalsForBatch.mockResolvedValue([unusableProposalRow()]);
    logAdminAction.mockResolvedValue(false);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "already_categorised",
      status: 409,
    });
  });

  it("reports a proposals read failure as 503, not as never attempted", async () => {
    // Without this branch a read failure would crash summarizeProposals rather than
    // refuse, and — worse — a transient blip would fall through as "never attempted"
    // and authorise a fresh transmission.
    getProposalsForBatch.mockResolvedValue(null);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "proposals_read_failed",
      status: 503,
    });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("re-transmits when forced, writing no denied row", async () => {
    // force authorises a SECOND irreversible disclosure, so only its rejection path
    // being tested is not enough.
    getProposalsForBatch.mockResolvedValue([unusableProposalRow()]);

    const result = await runCategorize({
      batchId: BATCH,
      force: true,
      actor: null,
    });

    expect(result.kind).toBe("ok");
    expect(sendGroupsForCategorize).toHaveBeenCalledTimes(1);
    expect(logAdminAction).not.toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "denied" }),
    );
  });

  /* ── step 10: audit BEFORE transmitting, fail closed ── */

  it("refuses without transmitting when the audit row cannot be written", async () => {
    logAdminAction.mockResolvedValue(false);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "audit_unavailable",
      status: 503,
    });
    expect(sendGroupsForCategorize).not.toHaveBeenCalled();
  });

  it("logs before it transmits", async () => {
    // Order, not presence — the same invariant as the parse path.
    const calls: string[] = [];
    logAdminAction.mockImplementation(async () => {
      calls.push("audit");
      return true;
    });
    sendGroupsForCategorize.mockImplementation(async () => {
      calls.push("send");
      return { ok: true, text: PROPOSALS_JSON, usage: null };
    });

    await runCategorize({ batchId: BATCH, force: false, actor: null });

    expect(calls).toEqual(["audit", "send"]);
  });

  it("never puts a merchant key, narrative or amount in the audit metadata", async () => {
    // merchantKey is transcribed customer narrative. Only the group count, the model
    // and the batch id (a uuid) may appear.
    await runCategorize({ batchId: BATCH, force: false, actor: null });

    const entry = logAdminAction.mock.calls[0][0] as {
      subjectId: unknown;
      metadata: Record<string, unknown>;
    };
    // subjectId is the lead id itself, never a fallback to batchId — leadId is proven
    // non-null before this call, so a `?? batchId` would be dead code masking the
    // real subject.
    expect(entry.subjectId).toBe(LEAD);
    expect(entry.metadata).toEqual({
      merchants: 1,
      model: "claude-opus-5-categorise-test",
      batchId: BATCH,
    });
  });

  it("reports a transport failure as 502 and writes a failed audit row", async () => {
    sendGroupsForCategorize.mockResolvedValue({
      ok: false,
      error: "network blip",
    });

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "transport_failed",
      status: 502,
    });
    // Two calls: the pre-transmit row, then the failed one. The transport's own error
    // string is deliberately discarded rather than surfaced.
    expect(logAdminAction).toHaveBeenCalledTimes(2);
    const failed = logAdminAction.mock.calls[1][0] as {
      outcome: string;
      metadata: unknown;
    };
    expect(failed.outcome).toBe("failed");
    expect(failed.metadata).toEqual({
      merchants: 1,
      model: "claude-opus-5-categorise-test",
      batchId: BATCH,
    });
  });

  /* ── step 11: validate the model's response ── */

  it("reports an invalid response as 502 and writes a failed audit row", async () => {
    // A structural failure means the model was not answering the question asked, so
    // it fails the whole batch rather than persisting a partial answer.
    sendGroupsForCategorize.mockResolvedValue({
      ok: true,
      text: JSON.stringify({ assignments: "invalid" }),
      usage: null,
    });

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "invalid_response",
      status: 502,
    });
    expect(logAdminAction).toHaveBeenCalledTimes(2);
    expect(logAdminAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: "failed" }),
    );
    expect(recordProposals).not.toHaveBeenCalled();
  });

  /* ── step 12: persist one row per merchant, then report ── */

  it("stores one row per merchant and reports the counts", async () => {
    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "ok",
      report: {
        batchId: BATCH,
        merchants: 1,
        proposed: 1,
        personal: 0,
        unplaceable: 0,
        neverAllowable: 0,
        stored: true,
      },
    });
    expect(recordProposals).toHaveBeenCalledWith([
      expect.objectContaining({
        batchId: BATCH,
        leadId: LEAD,
        taxYear: "2025/26",
        merchantKey: "fuel",
        outcome: "proposed",
        category: "motor_and_fuel",
        confidence: "high",
        matched: null,
      }),
    ]);
  });

  it("reports stored: false when persistence fails after a successful categorise", async () => {
    // The work happened — and the narratives WERE transmitted — but nothing
    // persisted. Reporting the outcome without this would be a success claim with no
    // row behind it.
    recordProposals.mockResolvedValue(false);

    await expect(
      runCategorize({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toMatchObject({ kind: "ok", report: { stored: false } });
  });

  it("passes the actor straight through to the audit row", async () => {
    // runCategorize does not know how identity was established — that is what lets a
    // background runner hand it a system actor.
    const actor = {
      id: "u-1",
      email: "gabriel@move37.fun",
      role: "admin" as const,
      display_name: null,
      avatar_url: null,
    };

    await runCategorize({ batchId: BATCH, force: false, actor });

    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: "categorise_proposed", actor }),
    );
  });

  it("passes systemActor straight through, for the background runner's automatic runs", async () => {
    // Same relay-only behaviour as runParseFile's equivalent test — this function
    // does not interpret systemActor, only forwards it to logAdminAction.
    await runCategorize({
      batchId: BATCH,
      force: false,
      actor: null,
      systemActor: true,
    });

    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "categorise_proposed",
        actor: null,
        systemActor: true,
      }),
    );
  });
});

describe("live bank execution fence", () => {
  const input = { batchId: BATCH, index: 0, force: false, actor: null };
  it("refuses before fetching when execution registration fails", async () => {
    beginBankParseExecution.mockResolvedValue(null);
    expect(await runParseFile(input)).toMatchObject({
      kind: "refused",
      code: "execution_unavailable",
    });
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });
  it("carries execution evidence until the parse result is durable", async () => {
    recordParsedStatement.mockImplementation(async () => {
      expect(finishBankParseExecution).not.toHaveBeenCalled();
      return true;
    });
    expect(await runParseFile(input)).toMatchObject({
      kind: "ok",
      report: { stored: true },
    });
    expect(sendStatementForParse).toHaveBeenCalledWith(
      expect.objectContaining({
        costContext: expect.objectContaining({
          bankParseExecutionId: "execution-1",
        }),
      }),
    );
    expect(recordParsedStatement).toHaveBeenCalledWith(
      expect.objectContaining({ bankParseExecutionId: "execution-1" }),
    );
    expect(finishBankParseExecution).toHaveBeenCalledWith("execution-1");
  });
  it("refuses a prompt that differs from the registered pin", async () => {
    beginBankParseExecution.mockResolvedValue({
      id: "execution-1",
      generation: 1,
      promptVersionId: "other",
      promptSha256: "b".repeat(64),
    });
    expect(await runParseFile(input)).toMatchObject({
      kind: "refused",
      code: "prompt_unavailable",
    });
    expect(sendStatementForParse).not.toHaveBeenCalled();
    expect(finishBankParseExecution).toHaveBeenCalled();
  });
  it("retains an unfinished invocation when finalization fails", async () => {
    finishBankParseExecution.mockResolvedValue(false);
    expect(await runParseFile(input)).toMatchObject({
      kind: "refused",
      code: "execution_unfinished",
    });
  });
  it("finalizes after a fetch exception and preserves the exception", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    await expect(runParseFile(input)).rejects.toThrow("offline");
    expect(finishBankParseExecution).toHaveBeenCalledWith("execution-1");
  });
  it("skips bank tracking for card parses", async () => {
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: LEAD,
      files: [makeFile(FILE_PATH, 100, "application/pdf", "credit_card")],
    });
    expect(await runParseFile(input)).toMatchObject({ kind: "ok" });
    expect(beginBankParseExecution).not.toHaveBeenCalled();
    expect(finishBankParseExecution).not.toHaveBeenCalled();
  });
});
