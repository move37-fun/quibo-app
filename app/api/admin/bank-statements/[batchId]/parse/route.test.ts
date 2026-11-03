import type { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The gate, the flag, the env reader, the audit writer, the transport, the
 * persistence layer (append + read-back), the store, the parsed-file summariser, and
 * the parse/reconcile library (reconcileBankStatement only — reconcileBankBatch moved
 * to the chain route's test) are all mocked. That's the whole handler's surface —
 * what's left under test is the route's OWN ordering and fail-closed contract, the
 * index-selects-one-file contract, and (below) the re-transmission guard: the
 * summariser is mocked directly so those tests can drive "this file already
 * reconciled" without needing a real reconciled statement.
 *
 * The flag is mocked with a getter over `vi.hoisted` state, mirroring
 * app/api/prepared-return/route.test.ts's PAPER_POST_FLOW_ENABLED pattern: the route
 * reads the live import binding at call time, so a getter lets each test drive both
 * states with no module re-import.
 */
const state = vi.hoisted(() => ({
  gateOk: true,
  aiParseEnabled: true,
  apiKey: "sk-ant-test" as string | undefined,
  recorded: true,
}));

const PROFILE = { id: "u-1", email: "gabriel@move37.fun", role: "admin" };

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.gateOk
      ? { ok: true, session: { userId: PROFILE.id, profile: PROFILE } }
      : { ok: false, response: new Response("forbidden", { status: 403 }) },
}));

vi.mock("@/config/ai-parse", () => ({
  get AI_PARSE_ENABLED() {
    return state.aiParseEnabled;
  },
}));

/**
 * HOISTED, not a plain module-scope const. `vi.mock` factories are hoisted above
 * ordinary declarations and run during module-graph evaluation, so a factory closing
 * over a plain `const` hits its temporal dead zone the moment anything in the graph
 * calls the real `readEnv` at import time. Nothing here used to: every config module
 * that reads env at import was mocked in this file. lib/bank-statements/pipeline.ts
 * now also imports `@/config/expense-categorize` (for `runCategorize`), which this
 * file does NOT mock, so its real body runs and calls this mock. Same shape as
 * lib/bank-statements/pipeline.test.ts's env mock.
 */
const readEnvMock = vi.hoisted(() =>
  vi.fn((key: string) =>
    key === "ANTHROPIC_API_KEY" ? state.apiKey : undefined,
  ),
);
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => readEnvMock(key),
}));

vi.mock("@/lib/bank-statements/prompt-recovery", () => ({
  beginBankParseExecution: async () => ({
    id: "execution",
    generation: 0,
    promptVersionId: "bank_parse",
    promptSha256: "a".repeat(64),
  }),
  finishBankParseExecution: async () => true,
}));
const logAdminAction = vi.fn(async (_entry: unknown) => state.recorded);
vi.mock("@/lib/ai-testing/prompts", () => ({
  resolveLivePromptVersion: async (kind: string) => ({
    id: kind,
    kind,
    text: "synthetic prompt",
    contentSha256: "a".repeat(64),
    status: "published",
  }),
}));
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

const sendStatementForParse = vi.fn();
// sendCardStatementForParse is stubbed even though this route never exercises the
// card family: pipeline.ts's PARSE_FAMILY table references it while building the
// (currently getter-deferred) credit_card entry, and vi.mock's proxy throws on any
// access to an export the factory didn't define — an incomplete double, not a
// correct one that merely goes unused. Keeping this test double complete is the
// fix-at-cause for that crash; it must not depend on PARSE_FAMILY staying shaped as
// getters, which is an implementation detail this file has no business assuming.
const sendCardStatementForParse = vi.fn();
vi.mock("@/lib/anthropic/parse-statement", () => ({
  // A fixed test value distinct from the real PARSE_MODEL — if a test ever asserted
  // against the real constant by accident, a drift there wouldn't mask a drift here.
  PARSE_MODEL: "claude-opus-5-test",
  sendStatementForParse: (input: unknown) => sendStatementForParse(input),
  sendCardStatementForParse: (input: unknown) =>
    sendCardStatementForParse(input),
}));

// This route stubs persistence. Protocol fingerprints are asserted at the store
// boundary, so keep this route test's partial statement-parser mocks isolated.
vi.mock("@/lib/ai/evidence", () => ({
  aiEvidenceFor: () => ({
    promptSha256: "test",
    schemaSha256: "test",
    ruleVersion: "test",
  }),
}));

const recordParsedStatement = vi.fn(async (_row: unknown) => true);
// A sentinel distinct from `[]` — asserting the route forwards THIS reference (not an
// empty array it invented) is what catches an argument swap like
// `summarizeParsedFiles([], rows)`, which `[]` as a default would silently pass.
const ROWS_FIXTURE = [{ sentinel: "rows-fixture" }] as unknown[];
const getParsedStatementsForBatch = vi.fn(async (_id: string) => ROWS_FIXTURE);
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  recordParsedStatement: (row: unknown) => recordParsedStatement(row),
  getParsedStatementsForBatch: (id: string) => getParsedStatementsForBatch(id),
}));

const getBatch = vi.fn();
const readBatch = vi.fn();
const createSignedUrls = vi.fn();
const createSignedUrl = vi.fn();
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({
    getBatch,
    readBatch,
    createSignedUrls,
    createSignedUrl,
  }),
}));

const parseBankStatementResponse = vi.fn();
const reconcileBankStatement = vi.fn();
vi.mock("@/lib/statement-parse/bank-statement", () => ({
  parseBankStatementResponse: (raw: string) => parseBankStatementResponse(raw),
  reconcileBankStatement: (s: unknown) => reconcileBankStatement(s),
}));

// Mocked directly so the re-transmission-guard tests can drive file state ("this file
// is reconciled already") without constructing a real reconciled statement.
const summarizeParsedFiles = vi.fn((_paths?: unknown, _rows?: unknown) => [
  { kind: "unparsed" },
]);
vi.mock("@/lib/bank-statements/parsed-status", () => ({
  summarizeParsedFiles: (paths: unknown, rows: unknown) =>
    summarizeParsedFiles(paths as never, rows as never),
}));

import { POST } from "@/app/api/admin/bank-statements/[batchId]/parse/route";

/** One batch file, defaulting to a plausible PDF unless overridden. */
function makeFile(path: string, size = 100, type = "application/pdf") {
  return { name: path.split("/").pop() as string, type, size, path };
}

/** POST with `{ index }` as the JSON body — the common case for most tests. */
function callPost(index: number, batchId = "batch-1"): Promise<Response> {
  return callPostRaw(JSON.stringify({ index }), batchId);
}

/** POST with `{ index, force }` — for the re-transmission-guard tests. */
function callPostForce(
  index: number,
  force: unknown,
  batchId = "batch-1",
): Promise<Response> {
  return callPostRaw(JSON.stringify({ index, force }), batchId);
}

/** POST with an arbitrary raw body, for the validation tests that need bodies
 * callPost's signature can't express (missing key, malformed JSON, wrong type). */
function callPostRaw(
  body: string | undefined,
  batchId = "batch-1",
): Promise<Response> {
  const req = new Request(
    `http://localhost/api/admin/bank-statements/${batchId}/parse`,
    { method: "POST", body },
  ) as unknown as NextRequest;
  return POST(req, {
    params: Promise.resolve({ batchId }),
  }) as unknown as Promise<Response>;
}

/** Stub global fetch to resolve per-URL, so a test can prove WHICH file's bytes
 * were fetched for WHICH signed URL. */
function stubFetch(byUrl: Record<string, Uint8Array>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const bytes = byUrl[url];
      if (!bytes) return { ok: false } as unknown as Response;
      return {
        ok: true,
        arrayBuffer: async () => bytes.buffer,
      } as unknown as Response;
    }),
  );
}

/** A reconciled outcome for whatever statement value is handed to it. */
function reconciledOutcome(statement: unknown) {
  return { status: "reconciled" as const, statement, issues: [] };
}

beforeEach(() => {
  state.gateOk = true;
  state.aiParseEnabled = true;
  state.apiKey = "sk-ant-test";
  state.recorded = true;

  logAdminAction.mockClear();
  logAdminAction.mockImplementation(async () => state.recorded);
  sendStatementForParse.mockReset();
  recordParsedStatement.mockClear();
  recordParsedStatement.mockImplementation(async () => true);
  getBatch.mockReset();
  readBatch.mockReset();
  readBatch.mockImplementation(async (id: string) => {
    const batch = await getBatch(id);
    return batch ? { kind: "found", batch } : { kind: "absent" };
  });
  createSignedUrls.mockReset();
  createSignedUrl.mockReset();
  getParsedStatementsForBatch.mockReset();
  getParsedStatementsForBatch.mockImplementation(async () => ROWS_FIXTURE);
  summarizeParsedFiles.mockReset();
  summarizeParsedFiles.mockReturnValue([{ kind: "unparsed" }]);
  parseBankStatementResponse.mockReset();
  parseBankStatementResponse.mockImplementation((raw: string) => ({
    ok: true,
    value: { raw },
  }));
  reconcileBankStatement.mockReset();
  reconcileBankStatement.mockImplementation((s: unknown) =>
    reconciledOutcome(s),
  );
  readEnvMock.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("POST /api/admin/bank-statements/[batchId]/parse", () => {
  it("404s while AI_PARSE_ENABLED is false, without reading the batch", async () => {
    state.aiParseEnabled = false;

    const res = await callPost(0);

    expect(res.status).toBe(404);
    expect(getBatch).not.toHaveBeenCalled();
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });

  it("503s not_configured without a key, before reading the batch", async () => {
    // undefined covers BOTH "never set" and the empty-string secret a non-interactive
    // `wrangler secret put` uploads: readEnv converts "" to undefined, so the two are
    // indistinguishable here by design (see lib/env.test.ts).
    state.apiKey = undefined;

    const res = await callPost(0);

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not_configured" });
    // The ordering is the point, not just the status. It is what lets
    // scripts/probe-anthropic-key.mjs prove a DEPLOYED key non-empty by asking for a
    // batch that does not exist: the credential is read first, so a probe mints no
    // signed URL, writes no audit row and transmits nothing. It also means an
    // unconfigured environment refuses without touching customer data at all.
    expect(getBatch).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });

  it("404s not_found for an unknown batch once the key is present", async () => {
    // The probe's PASS signal. Reaching this response proves readEnv returned a string,
    // so it must stay distinguishable from the plain-text 404 the flags return above —
    // hence the JSON body assertion rather than the status alone.
    getBatch.mockResolvedValue(null);

    const res = await callPost(0);

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });

  it("503s read_failed when the batch lookup fails", async () => {
    readBatch.mockResolvedValue({ kind: "unreadable" });

    const res = await callPost(0);

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "read_failed" });
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });

  it("400s when the body is not valid JSON", async () => {
    const res = await callPostRaw("not json");

    expect(res.status).toBe(400);
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("400s when index is missing from the body", async () => {
    const res = await callPostRaw(JSON.stringify({}));

    expect(res.status).toBe(400);
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("400s when index is not an integer", async () => {
    const res = await callPostRaw(JSON.stringify({ index: 1.5 }));

    expect(res.status).toBe(400);
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("400s when index is negative", async () => {
    const res = await callPost(-1);

    expect(res.status).toBe(400);
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("400s when index is out of range for the batch", async () => {
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [makeFile("lead-1/batch-1/a.pdf")],
    });

    const res = await callPost(1); // only index 0 exists

    expect(res.status).toBe(400);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("withholds transmission when the audit row could not be written (fail-closed)", async () => {
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    createSignedUrl.mockResolvedValue("https://signed/a.pdf");
    stubFetch({ "https://signed/a.pdf": new Uint8Array([1, 2, 3]) });
    state.recorded = false;

    const res = await callPost(0);

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "audit_unavailable" });
    // The load-bearing assertion: the status alone would pass even if the send had
    // already happened. No audit row must mean no transmission, not merely a matching
    // response code.
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });

  it("logs the audit row BEFORE transmitting a successful file", async () => {
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    createSignedUrl.mockResolvedValue("https://signed/a.pdf");
    stubFetch({ "https://signed/a.pdf": new Uint8Array([1, 2, 3]) });
    sendStatementForParse.mockResolvedValue({
      ok: true,
      text: "raw-text",
      usage: { inputTokens: 1, outputTokens: 1 },
    });

    await callPost(0);

    expect(logAdminAction).toHaveBeenCalledTimes(1);
    expect(sendStatementForParse).toHaveBeenCalledTimes(1);
    // invocationCallOrder is a global counter shared across every mock in the file,
    // so comparing it across two different mocks proves relative call order.
    expect(logAdminAction.mock.invocationCallOrder[0]).toBeLessThan(
      sendStatementForParse.mock.invocationCallOrder[0],
    );
  });

  it("selects the requested index's file AND its signed URL — a batch's middle file", async () => {
    // The per-file successor to the old cross-batch alignment test: with one file per
    // request, the property to prove is that `index` selects the SAME file's path and
    // the SAME signed URL, not just "some" file. A 3-file batch requesting the middle
    // index (not 0, and not the last) proves the pairing isn't accidentally hard-coded.
    const fileA = makeFile("lead-1/batch-1/a.pdf");
    const fileB = makeFile("lead-1/batch-1/b.pdf");
    const fileC = makeFile("lead-1/batch-1/c.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [fileA, fileB, fileC],
    });
    // createSignedUrl takes the index directly — assert it's called with the SAME
    // index the route was asked for, and answer only that one.
    const urlsByIndex = [
      "https://signed/a.pdf",
      "https://signed/b.pdf",
      "https://signed/c.pdf",
    ];
    createSignedUrl.mockImplementation(
      async (_batchId: string, idx: number) => urlsByIndex[idx] ?? null,
    );
    const bytesB = new Uint8Array([0xbb]);
    // a.pdf and c.pdf deliberately have no stub — if the route ever fetched the wrong
    // URL for the requested index, `stubFetch` would return `{ ok: false }` for it and
    // the test would fail on the reconciled-outcome assertion below.
    stubFetch({ "https://signed/b.pdf": bytesB });
    sendStatementForParse.mockResolvedValue({
      ok: true,
      text: "raw-b",
      usage: { inputTokens: 1, outputTokens: 1 },
    });

    const res = await callPost(1);
    const body = (await res.json()) as { path: string; outcome: string };

    expect(sendStatementForParse).toHaveBeenCalledTimes(1);
    const sentBytes = (
      sendStatementForParse.mock.calls[0][0] as { bytes: Uint8Array }
    ).bytes;
    expect(sentBytes).toEqual(bytesB);
    expect(body.path).toBe(fileB.path);
    expect(body.outcome).toBe("reconciled");
  });

  it("reports file_unavailable when the requested index's signed URL is null", async () => {
    const fileA = makeFile("lead-1/batch-1/a.pdf");
    const fileB = makeFile("lead-1/batch-1/b.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [fileA, fileB],
    });
    // b's mint failed — createSignedUrl returns null for the requested index.
    createSignedUrl.mockResolvedValue(null);

    const res = await callPost(1);
    const body = (await res.json()) as {
      path: string;
      outcome: string;
      reconCode: string | null;
    };

    expect(sendStatementForParse).not.toHaveBeenCalled();
    expect(body.path).toBe(fileB.path);
    expect(body.outcome).toBe("failed");
    expect(body.reconCode).toBe("file_unavailable");
  });

  it("records and reports a failed transport call", async () => {
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    createSignedUrl.mockResolvedValue("https://signed/a.pdf");
    stubFetch({ "https://signed/a.pdf": new Uint8Array([1]) });
    sendStatementForParse.mockResolvedValue({
      ok: false,
      error: "transport exploded",
    });

    const res = await callPost(0);
    const body = (await res.json()) as {
      outcome: string;
      reconCode: string | null;
    };

    expect(body.outcome).toBe("failed");
    expect(body.reconCode).toBe("transport_failed");
    expect(recordParsedStatement).toHaveBeenCalledTimes(1);
  });
});

describe("re-transmission guard and reporting", () => {
  it("refuses an already-reconciled file with 409 and transmits nothing", async () => {
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    summarizeParsedFiles.mockReturnValue([{ kind: "reconciled" }] as never);

    const res = await callPost(0);

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({ error: "already_reconciled" });
    // The whole point: nothing left the system boundary.
    expect(sendStatementForParse).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
    // Pin the guard's OWN arguments, not just its mocked return value. Without this,
    // a route that passed `summarizeParsedFiles([], rows)` (dropping the batch's real
    // file paths) would still make statuses[index] undefined, fall through the
    // optional-chain check, and transmit — while every test here stayed green, because
    // the 409 above is driven by the mock's return value, not by what was passed in.
    expect(summarizeParsedFiles).toHaveBeenCalledWith(
      [file.path],
      ROWS_FIXTURE,
    );
  });

  it("records the refusal as a denied audit entry", async () => {
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    summarizeParsedFiles.mockReturnValue([{ kind: "reconciled" }] as never);

    await callPost(0);

    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "statements_parsed",
        outcome: "denied",
      }),
    );
  });

  it("does NOT withhold the refusal when the audit write fails", async () => {
    // Unlike the transmission path, a refusal discloses nothing, so failing closed here
    // would protect nothing and turn a correct 409 into a confusing 503.
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    summarizeParsedFiles.mockReturnValue([{ kind: "reconciled" }] as never);
    state.recorded = false;

    const res = await callPost(0);

    expect(res.status).toBe(409);
  });

  it("transmits an already-reconciled file when force is true", async () => {
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    summarizeParsedFiles.mockReturnValue([{ kind: "reconciled" }] as never);
    createSignedUrl.mockResolvedValue("https://signed/a.pdf");
    stubFetch({ "https://signed/a.pdf": new Uint8Array([1, 2, 3]) });
    sendStatementForParse.mockResolvedValue({
      ok: true,
      text: "raw-text",
      usage: { inputTokens: 1, outputTokens: 1 },
    });

    const res = await callPostForce(0, true);

    expect(res.status).toBe(200);
    expect(sendStatementForParse).toHaveBeenCalledTimes(1);
  });

  it("rejects a non-boolean force with 400 before reading the batch", async () => {
    const res = await callPostForce(0, "yes");

    expect(res.status).toBe(400);
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("answers 503 read_failed when the stored rows cannot be read", async () => {
    // null is a READ FAILURE, never "no rows yet". Confusing the two would authorise a
    // re-transmission of a file that already parsed successfully.
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    getParsedStatementsForBatch.mockResolvedValue(null as never);

    const res = await callPost(0);

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ error: "read_failed" });
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });

  it("reports stored: false when persistence fails after a good parse", async () => {
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    createSignedUrl.mockResolvedValue("https://signed/a.pdf");
    stubFetch({ "https://signed/a.pdf": new Uint8Array([1, 2, 3]) });
    sendStatementForParse.mockResolvedValue({
      ok: true,
      text: "raw-text",
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    recordParsedStatement.mockResolvedValue(false);

    const res = await callPost(0);
    const body = (await res.json()) as { outcome: string; stored: boolean };

    expect(body.outcome).toBe("reconciled");
    expect(body.stored).toBe(false);
  });

  it("checks the REQUESTED index's status, not a hardcoded one — a batch's middle/last file", async () => {
    // Mirrors the pairing test at :288 ("a batch's middle file"), but for the guard: a
    // 3-file batch where only the LAST file already reconciled proves the route reads
    // statuses[index], not a fixed index. Both directions are needed — a route
    // hardcoded to `statuses[2]` would still pass the 409 assertion below (index 0
    // would wrongly look reconciled too), so only checking that the LAST file is also
    // reachable (the 200 below, for index 0) rules that hardcoding out.
    const fileA = makeFile("lead-1/batch-1/a.pdf");
    const fileB = makeFile("lead-1/batch-1/b.pdf");
    const fileC = makeFile("lead-1/batch-1/c.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [fileA, fileB, fileC],
    });
    summarizeParsedFiles.mockReturnValue([
      { kind: "unparsed" },
      { kind: "unparsed" },
      { kind: "reconciled" },
    ] as never);

    // Requesting the already-reconciled file (index 2): refused, nothing transmitted.
    const refused = await callPost(2);
    expect(refused.status).toBe(409);
    expect(sendStatementForParse).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();

    // Requesting an UNPARSED file in the SAME batch (index 0): goes through.
    createSignedUrl.mockResolvedValue("https://signed/a.pdf");
    stubFetch({ "https://signed/a.pdf": new Uint8Array([1, 2, 3]) });
    sendStatementForParse.mockResolvedValue({
      ok: true,
      text: "raw-text",
      usage: { inputTokens: 1, outputTokens: 1 },
    });

    const allowed = await callPost(0);
    expect(allowed.status).toBe(200);
    expect(sendStatementForParse).toHaveBeenCalledTimes(1);
  });
});
