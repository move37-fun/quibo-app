import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `runParseFile` and `runCategorise` are the orchestrations the two admin AI routes
 * used to hold inline, so these tests cover the invariants that used to be pinned
 * through an HTTP handler: the fail-closed audit row, log-before-transmit ordering,
 * the read-failure/no-rows distinction, the re-send guards, and the `stored` flag.
 *
 * Mocked: the flags, the env reader, the audit writer, both transports, the
 * persistence layers, the storage store and the admin lead-row reader. Left REAL on
 * purpose: `summariseParsedFiles` / `assessBatchForGrouping`, the parse/reconcile
 * library, `groupMoneyOut`, `categoriseGroups` and `summariseProposals` — so the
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
  taxonomySignedOff: true,
  apiKey: "sk-ant-test" as string | undefined,
}));

vi.mock("@/config/ai-parse", () => ({
  get AI_PARSE_ENABLED() {
    return state.aiParseEnabled;
  },
}));

vi.mock("@/config/expense-categorise", () => ({
  get EXPENSE_CATEGORISE_ENABLED() {
    return state.categoriseEnabled;
  },
}));

/**
 * Spread over the real module rather than replaced: the REAL `categoriseGroups` and
 * `summariseProposals` read `NEVER_ALLOWABLE` and `expenseCategoryById` from here, and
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

const logAdminAction = vi.fn();
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

const sendStatementForParse = vi.fn();
vi.mock("@/lib/anthropic/parse-statement", () => ({
  // A fixed test value distinct from the real PARSE_MODEL, so a drift in one cannot
  // mask a drift in the other.
  PARSE_MODEL: "claude-opus-5-test",
  sendStatementForParse: (input: unknown) => sendStatementForParse(input),
}));

const sendGroupsForCategorise = vi.fn();
vi.mock("@/lib/anthropic/categorise-groups", () => ({
  // A fixed test value distinct from the real CATEGORISE_MODEL, and from
  // PARSE_MODEL above, so a drift in any one cannot mask a drift in another.
  CATEGORISE_MODEL: "claude-opus-5-categorise-test",
  sendGroupsForCategorise: (input: unknown) => sendGroupsForCategorise(input),
}));

const recordParsedStatement = vi.fn();
const getParsedStatementsForBatch = vi.fn();
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  recordParsedStatement: (row: unknown) => recordParsedStatement(row),
  getParsedStatementsForBatch: (id: string) => getParsedStatementsForBatch(id),
}));

const getProposalsForBatch = vi.fn();
const recordProposals = vi.fn();
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: (id: string) => getProposalsForBatch(id),
  recordProposals: (rows: unknown) => recordProposals(rows),
}));

/**
 * The lead's tax year is read through `fetchById`, NOT `getLeadStore` — see
 * `runCategorise`'s own doc comment for why that deviation is deliberate.
 */
const fetchById = vi.fn();
vi.mock("@/lib/admin/data", () => ({
  fetchById: (table: string, id: string, select?: string) =>
    fetchById(table, id, select),
}));

const getBatch = vi.fn();
const createSignedUrl = vi.fn();
const listBatchIdsForLead = vi.fn();
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({
    getBatch,
    createSignedUrl,
    listBatchIdsForLead,
  }),
}));

import { parseBankStatementResponse } from "@/lib/statement-parse/bank-statement";
import { runCategorise, runParseFile } from "./pipeline";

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
 * `summariseParsedFiles` reads the file as `reconciled`. Built through the real parser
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
    // every fixture row it builds is a bank row. summariseParsedFiles now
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
 * Two files whose statements each reconcile on their own but do NOT form a run: the
 * SAME period under two filenames — the same statement uploaded twice, which
 * `groupMoneyOut` has no dedup for, so its lines would be counted twice. That is the
 * over-claim half of the `unchained` verdict; the under-claim half (a missing month)
 * is told apart from it where the rule lives, in parsed-status.test.ts.
 */
function brokenChainRows() {
  return [reconciledRowFor(FILE_PATH), reconciledRowFor(FILE_B)];
}

/**
 * A stored `categorise_proposals` row the REAL `summariseProposals` cannot rebuild —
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
 * `normaliseNarrative("Fuel")` is "fuel", and "fuel" matches no NEVER_ALLOWABLE
 * entry, so the REAL `categoriseGroups` honours the assignment.
 */
const PROPOSALS_JSON = JSON.stringify({
  assignments: [
    {
      merchantKey: "fuel",
      category: "motor_and_fuel",
      confidence: "high",
      reason: "Vehicle fuel for getting to site.",
    },
  ],
});

/** One batch file, defaulting to a plausible PDF. */
function makeFile(path: string, size = 100, type = "application/pdf") {
  return { name: path.split("/").pop() as string, type, size, path };
}

beforeEach(() => {
  state.aiParseEnabled = true;
  state.categoriseEnabled = true;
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

  it("never puts file contents or a transcribed figure in the audit metadata", async () => {
    await runParseFile({ batchId: BATCH, index: 0, force: false, actor: null });

    const entry = logAdminAction.mock.calls[0][0] as {
      metadata: Record<string, unknown>;
    };
    expect(Object.keys(entry.metadata).sort()).toEqual([
      "bytes",
      "mime",
      "model",
    ]);
  });
});

describe("runCategorise", () => {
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

    sendGroupsForCategorise.mockReset();
    sendGroupsForCategorise.mockResolvedValue({
      ok: true,
      text: PROPOSALS_JSON,
      usage: null,
    });
  });

  /* ── step 2: the two gates ── */

  it("refuses `disabled` while EXPENSE_CATEGORISE_ENABLED is off, reading nothing", async () => {
    // The gate lives HERE, not only in the route, so a background caller inherits it
    // rather than having to remember it.
    state.categoriseEnabled = false;

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({ kind: "refused", code: "disabled", status: 404 });
    expect(getBatch).not.toHaveBeenCalled();
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  it("refuses `disabled` while EXPENSE_TAXONOMY_SIGNED_OFF is off", async () => {
    // Every proposal is expressed in Aaron's categories, so proposing against an
    // unsigned taxonomy would generate regulated assertions we cannot stand behind.
    // A SECOND, independent condition — enabling the transport must not imply it.
    state.taxonomySignedOff = false;

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({ kind: "refused", code: "disabled", status: 404 });
    expect(getBatch).not.toHaveBeenCalled();
  });

  /* ── step 4: the transport's credential ── */

  it("refuses `not_configured` without a key, before touching customer data", async () => {
    state.apiKey = undefined;

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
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
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({ kind: "refused", code: "not_found", status: 404 });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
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
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "lead_missing_tax_year",
      status: 409,
    });
    expect(fetchById).not.toHaveBeenCalled();
  });

  /* ── step 6b: this batch must be the lead's CURRENT one ── */

  it("refuses a batch that a newer one has superseded", async () => {
    // listBatchIdsForLead is newest-first; categorising an older batch would propose
    // against statements the customer has already replaced.
    listBatchIdsForLead.mockResolvedValue([NEWER_BATCH, BATCH]);

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "batch_superseded",
      status: 409,
    });
    // Checked before the lead's tax year is even read — nothing about the lead can
    // make categorising a superseded batch worth doing.
    expect(fetchById).not.toHaveBeenCalled();
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  it("reports a batches read failure as 503, not as superseded", async () => {
    // null is a READ FAILURE, not an empty list. Conflating them would refuse a
    // perfectly good batch with a message sending someone to look for a newer upload
    // that does not exist.
    listBatchIdsForLead.mockResolvedValue(null);

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "batches_read_failed",
      status: 503,
    });
  });

  it("reports a lead read failure as its own 503, never an unhandled throw", async () => {
    // fetchById THROWS on a Supabase error rather than distinguishing not-found from
    // read-failed, so it is wrapped and given its own discriminant — otherwise it
    // would surface as a 500 among a set of otherwise deliberate codes.
    fetchById.mockRejectedValue(new Error("connection reset"));

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "lead_read_failed",
      status: 503,
    });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  it("refuses a lead with no tax year rather than defaulting one", async () => {
    // Belt-and-braces: leads.tax_year is NOT NULL since 12 Aug 2026, but this reads it
    // through the untyped fetchById. A default here would categorise a claim under the
    // wrong year's rules — and the year decides which rules the claim runs under.
    fetchById.mockResolvedValue({ tax_year: null });

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "lead_missing_tax_year",
      status: 409,
    });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  /* ── step 7: every file reconciled AND the batch chains ── */

  it("reports a parsed-statements read failure as 503, not as no rows", async () => {
    // Collapsing the two would let a transient blip authorise re-transmitting data
    // that was already stored.
    getParsedStatementsForBatch.mockResolvedValue(null);

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({ kind: "refused", code: "read_failed", status: 503 });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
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
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toMatchObject({
      kind: "refused",
      code: "batch_incomplete",
      status: 409,
      detail: { reconciled: 1, files: 2 },
    });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  it("refuses a fully reconciled batch that does not join up", async () => {
    getBatch.mockResolvedValue({
      id: BATCH,
      leadId: LEAD,
      files: [makeFile(FILE_PATH), makeFile(FILE_B)],
    });
    getParsedStatementsForBatch.mockResolvedValue(brokenChainRows());

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toMatchObject({
      kind: "refused",
      code: "batch_unchained",
      status: 409,
    });
    // No audit row and no transmission: the refusal is reached before either.
    expect(logAdminAction).not.toHaveBeenCalled();
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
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
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toMatchObject({
      kind: "refused",
      code: "batch_period_unreadable",
      status: 409,
    });
  });

  /* ── step 8: group every money-out line ── */

  it("refuses no_money_out before any transmission", async () => {
    getParsedStatementsForBatch.mockResolvedValue([
      reconciledRowFor(FILE_PATH, MONEY_IN_ONLY_JSON),
    ]);

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({ kind: "refused", code: "no_money_out", status: 409 });
    expect(logAdminAction).not.toHaveBeenCalled();
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  /* ── step 9: already attempted, and not forced ── */

  it("refuses a batch already categorised unless forced", async () => {
    // `attempted` is rows.length > 0, NOT proposals.length > 0: a batch whose rows all
    // failed to rebuild must not read as never-attempted and be re-sent.
    getProposalsForBatch.mockResolvedValue([unusableProposalRow()]);

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "already_categorised",
      status: 409,
    });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  it("names the batch in the metadata of a denied row", async () => {
    // A lead can have several batches, and batchId in metadata is what makes a denied
    // or failed row attributable to one of them.
    getProposalsForBatch.mockResolvedValue([unusableProposalRow()]);

    await runCategorise({ batchId: BATCH, force: false, actor: null });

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
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "already_categorised",
      status: 409,
    });
  });

  it("reports a proposals read failure as 503, not as never attempted", async () => {
    // Without this branch a read failure would crash summariseProposals rather than
    // refuse, and — worse — a transient blip would fall through as "never attempted"
    // and authorise a fresh transmission.
    getProposalsForBatch.mockResolvedValue(null);

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "proposals_read_failed",
      status: 503,
    });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  it("re-transmits when forced, writing no denied row", async () => {
    // force authorises a SECOND irreversible disclosure, so only its rejection path
    // being tested is not enough.
    getProposalsForBatch.mockResolvedValue([unusableProposalRow()]);

    const result = await runCategorise({
      batchId: BATCH,
      force: true,
      actor: null,
    });

    expect(result.kind).toBe("ok");
    expect(sendGroupsForCategorise).toHaveBeenCalledTimes(1);
    expect(logAdminAction).not.toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "denied" }),
    );
  });

  /* ── step 10: audit BEFORE transmitting, fail closed ── */

  it("refuses without transmitting when the audit row cannot be written", async () => {
    logAdminAction.mockResolvedValue(false);

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toEqual({
      kind: "refused",
      code: "audit_unavailable",
      status: 503,
    });
    expect(sendGroupsForCategorise).not.toHaveBeenCalled();
  });

  it("logs before it transmits", async () => {
    // Order, not presence — the same invariant as the parse path.
    const calls: string[] = [];
    logAdminAction.mockImplementation(async () => {
      calls.push("audit");
      return true;
    });
    sendGroupsForCategorise.mockImplementation(async () => {
      calls.push("send");
      return { ok: true, text: PROPOSALS_JSON, usage: null };
    });

    await runCategorise({ batchId: BATCH, force: false, actor: null });

    expect(calls).toEqual(["audit", "send"]);
  });

  it("never puts a merchant key, narrative or amount in the audit metadata", async () => {
    // merchantKey is transcribed customer narrative. Only the group count, the model
    // and the batch id (a uuid) may appear.
    await runCategorise({ batchId: BATCH, force: false, actor: null });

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
    sendGroupsForCategorise.mockResolvedValue({
      ok: false,
      error: "network blip",
    });

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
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
    sendGroupsForCategorise.mockResolvedValue({
      ok: true,
      text: JSON.stringify({ assignments: [] }),
      usage: null,
    });

    await expect(
      runCategorise({ batchId: BATCH, force: false, actor: null }),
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
      runCategorise({ batchId: BATCH, force: false, actor: null }),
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
      runCategorise({ batchId: BATCH, force: false, actor: null }),
    ).resolves.toMatchObject({ kind: "ok", report: { stored: false } });
  });

  it("passes the actor straight through to the audit row", async () => {
    // runCategorise does not know how identity was established — that is what lets a
    // background runner hand it a system actor.
    const actor = {
      id: "u-1",
      email: "gabriel@move37.fun",
      role: "admin" as const,
      display_name: null,
      avatar_url: null,
    };

    await runCategorise({ batchId: BATCH, force: false, actor });

    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: "categorise_proposed", actor }),
    );
  });

  it("passes systemActor straight through, for the background runner's automatic runs", async () => {
    // Same relay-only behaviour as runParseFile's equivalent test — this function
    // does not interpret systemActor, only forwards it to logAdminAction.
    await runCategorise({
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
