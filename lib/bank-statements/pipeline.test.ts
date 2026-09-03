import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `runParseFile` is the orchestration the admin parse route used to hold inline, so
 * these tests cover the invariants that used to be pinned through an HTTP handler:
 * the fail-closed audit row, log-before-transmit ordering, the read-failure/no-rows
 * distinction, the re-send guard, and the `stored` flag.
 *
 * Mocked: the flag, the env reader, the audit writer, the transport, the persistence
 * layer and the storage store. Left REAL on purpose: `summariseParsedFiles` and the
 * parse/reconcile library, so the fixtures below have to be genuine model responses —
 * a hand-made statement that failed to parse would make a test pass for the wrong
 * reason (`invalid_response` rather than the outcome under test).
 *
 * The flag is mocked with a getter over `vi.hoisted` state, mirroring the parse
 * route's own test: it is evaluated once at import, so `vi.mocked(readEnv)` cannot
 * drive it.
 */
const state = vi.hoisted(() => ({
  aiParseEnabled: true,
  apiKey: "sk-ant-test" as string | undefined,
}));

vi.mock("@/config/ai-parse", () => ({
  get AI_PARSE_ENABLED() {
    return state.aiParseEnabled;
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

const recordParsedStatement = vi.fn();
const getParsedStatementsForBatch = vi.fn();
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  recordParsedStatement: (row: unknown) => recordParsedStatement(row),
  getParsedStatementsForBatch: (id: string) => getParsedStatementsForBatch(id),
}));

const getBatch = vi.fn();
const createSignedUrl = vi.fn();
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({ getBatch, createSignedUrl }),
}));

import { parseBankStatementResponse } from "@/lib/statement-parse/bank-statement";
import { runParseFile } from "./pipeline";

const BATCH = "batch-1";
const LEAD = "lead-1";
const FILE_PATH = "lead-1/batch-1/a.pdf";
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
 * A stored `parsed_statements` row whose transcription reconciles, so the REAL
 * `summariseParsedFiles` reads the file as `reconciled`. Built through the real parser
 * for the same reason the fixtures are real: a fabricated statement would be reported
 * `failed`, and the re-send guard would never fire.
 */
function reconciledRowFor(filePath: string) {
  const parsed = parseBankStatementResponse(RECONCILING_JSON);
  if (!parsed.ok) throw new Error("fixture does not parse — fix the fixture");
  return {
    batchId: BATCH,
    leadId: LEAD,
    filePath,
    outcome: "reconciled" as const,
    reconCode: null,
    detail: null,
    parsed: parsed.value,
    model: "claude-opus-5-test",
    usage: null,
    parsedAt: "2026-09-01T00:00:00.000Z",
  };
}

/** One batch file, defaulting to a plausible PDF. */
function makeFile(path: string, size = 100, type = "application/pdf") {
  return { name: path.split("/").pop() as string, type, size, path };
}

beforeEach(() => {
  state.aiParseEnabled = true;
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
