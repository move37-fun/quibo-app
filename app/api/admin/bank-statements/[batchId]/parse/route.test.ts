import type { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Six collaborators are mocked: the gate, the flag, the env reader, the audit writer,
 * the transport, the persistence layer, the store, and the parse/reconcile library.
 * That's the whole handler's surface — what's left under test is the route's OWN
 * ordering and fail-closed contract, which is the part with a security argument
 * behind it (the library and the transport already have their own unit tests).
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

const readEnvMock = vi.fn((key: string) =>
  key === "ANTHROPIC_API_KEY" ? state.apiKey : undefined,
);
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => readEnvMock(key),
}));

const logAdminAction = vi.fn(async (_entry: unknown) => state.recorded);
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

const sendStatementForParse = vi.fn();
vi.mock("@/lib/anthropic/parse-statement", () => ({
  // A fixed test value distinct from the real PARSE_MODEL — if a test ever asserted
  // against the real constant by accident, a drift there wouldn't mask a drift here.
  PARSE_MODEL: "claude-opus-5-test",
  sendStatementForParse: (input: unknown) => sendStatementForParse(input),
}));

const recordParsedStatement = vi.fn(async (_row: unknown) => true);
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  recordParsedStatement: (row: unknown) => recordParsedStatement(row),
}));

const getBatch = vi.fn();
const createSignedUrls = vi.fn();
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({ getBatch, createSignedUrls }),
}));

const parseBankStatementResponse = vi.fn();
const reconcileBankStatement = vi.fn();
const reconcileBankBatch = vi.fn();
vi.mock("@/lib/statement-parse/bank-statement", () => ({
  parseBankStatementResponse: (raw: string) => parseBankStatementResponse(raw),
  reconcileBankStatement: (s: unknown) => reconcileBankStatement(s),
  reconcileBankBatch: (s: unknown) => reconcileBankBatch(s),
}));

import {
  classifyBatch,
  POST,
} from "@/app/api/admin/bank-statements/[batchId]/parse/route";

describe("classifyBatch", () => {
  it("is reconciled only when every file reconciled AND the chain held", () => {
    expect(classifyBatch({ total: 3, reconciled: 3, chainHeld: true })).toBe(
      "reconciled",
    );
  });

  it("is partial when some files reconciled and some did not", () => {
    expect(classifyBatch({ total: 4, reconciled: 3, chainHeld: false })).toBe(
      "partial",
    );
  });

  it("is failed when nothing reconciled", () => {
    expect(classifyBatch({ total: 3, reconciled: 0, chainHeld: false })).toBe(
      "failed",
    );
  });

  it("is partial when every file reconciled but the batch chain broke", () => {
    // A missing month leaves each statement individually valid while the run has a
    // hole in it. Calling that "reconciled" would let a year with a gap flow onward.
    expect(classifyBatch({ total: 3, reconciled: 3, chainHeld: false })).toBe(
      "partial",
    );
  });

  it("is failed for an empty batch", () => {
    // An empty batch is not a reconciled year — the library's own empty_batch rule.
    expect(classifyBatch({ total: 0, reconciled: 0, chainHeld: false })).toBe(
      "failed",
    );
  });
});

/** One batch file, defaulting to a plausible PDF unless overridden. */
function makeFile(path: string, size = 100, type = "application/pdf") {
  return { name: path.split("/").pop() as string, type, size, path };
}

function callPost(batchId = "batch-1"): Promise<Response> {
  const req = new Request(
    `http://localhost/api/admin/bank-statements/${batchId}/parse`,
    { method: "POST" },
  ) as unknown as NextRequest;
  return POST(req, {
    params: Promise.resolve({ batchId }),
  }) as unknown as Promise<Response>;
}

/** Stub global fetch to resolve per-URL, so a test can prove WHICH file's bytes
 * were fetched for WHICH signed URL — the crux of the alignment test below. */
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
  createSignedUrls.mockReset();
  parseBankStatementResponse.mockReset();
  parseBankStatementResponse.mockImplementation((raw: string) => ({
    ok: true,
    value: { raw },
  }));
  reconcileBankStatement.mockReset();
  reconcileBankStatement.mockImplementation((s: unknown) =>
    reconciledOutcome(s),
  );
  reconcileBankBatch.mockReset();
  reconcileBankBatch.mockReturnValue({
    status: "reconciled",
    statements: [],
    issues: [],
  });
  readEnvMock.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("POST /api/admin/bank-statements/[batchId]/parse", () => {
  it("withholds transmission when the audit row could not be written (fail-closed)", async () => {
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    createSignedUrls.mockResolvedValue(["https://signed/a.pdf"]);
    stubFetch({ "https://signed/a.pdf": new Uint8Array([1, 2, 3]) });
    state.recorded = false;

    const res = await callPost();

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
    createSignedUrls.mockResolvedValue(["https://signed/a.pdf"]);
    stubFetch({ "https://signed/a.pdf": new Uint8Array([1, 2, 3]) });
    sendStatementForParse.mockResolvedValue({
      ok: true,
      text: "raw-text",
      usage: { inputTokens: 1, outputTokens: 1 },
    });

    await callPost();

    expect(logAdminAction).toHaveBeenCalledTimes(1);
    expect(sendStatementForParse).toHaveBeenCalledTimes(1);
    // invocationCallOrder is a global counter shared across every mock in the file,
    // so comparing it across two different mocks proves relative call order.
    expect(logAdminAction.mock.invocationCallOrder[0]).toBeLessThan(
      sendStatementForParse.mock.invocationCallOrder[0],
    );
  });

  it("404s while AI_PARSE_ENABLED is false, without reading the batch", async () => {
    state.aiParseEnabled = false;

    const res = await callPost();

    expect(res.status).toBe(404);
    expect(getBatch).not.toHaveBeenCalled();
    expect(sendStatementForParse).not.toHaveBeenCalled();
  });

  it("classifies 'partial' when one file fails transport and the other reconciles, recording both", async () => {
    const fileA = makeFile("lead-1/batch-1/a.pdf");
    const fileB = makeFile("lead-1/batch-1/b.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [fileA, fileB],
    });
    createSignedUrls.mockResolvedValue([
      "https://signed/a.pdf",
      "https://signed/b.pdf",
    ]);
    stubFetch({
      "https://signed/a.pdf": new Uint8Array([1]),
      "https://signed/b.pdf": new Uint8Array([2]),
    });
    sendStatementForParse
      .mockResolvedValueOnce({ ok: false, error: "transport exploded" })
      .mockResolvedValueOnce({
        ok: true,
        text: "raw-b",
        usage: { inputTokens: 1, outputTokens: 1 },
      });

    const res = await callPost();
    const body = (await res.json()) as { batch: string };

    expect(body.batch).toBe("partial");
    expect(recordParsedStatement).toHaveBeenCalledTimes(2);
  });

  it("pairs each file with its own document when a signed URL is missing mid-batch", async () => {
    // The alignment case (the Critical fix): createSignedUrls MUST stay index-aligned
    // with `files` — a null slot means "this file's URL is unavailable", never a
    // dropped/compacted one. If the route paired file[i] with the wrong url, this
    // test would catch it: b's bytes would never appear, but a's or c's document
    // would be sent twice, or under the wrong path.
    const fileA = makeFile("lead-1/batch-1/a.pdf");
    const fileB = makeFile("lead-1/batch-1/b.pdf");
    const fileC = makeFile("lead-1/batch-1/c.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [fileA, fileB, fileC],
    });
    // b's mint failed — its slot is null, NOT dropped from the array.
    createSignedUrls.mockResolvedValue([
      "https://signed/a.pdf",
      null,
      "https://signed/c.pdf",
    ]);
    const bytesA = new Uint8Array([0xaa]);
    const bytesC = new Uint8Array([0xcc]);
    stubFetch({
      "https://signed/a.pdf": bytesA,
      "https://signed/c.pdf": bytesC,
    });
    sendStatementForParse.mockResolvedValue({
      ok: true,
      text: "raw",
      usage: { inputTokens: 1, outputTokens: 1 },
    });

    const res = await callPost();
    const body = (await res.json()) as {
      files: { path: string; outcome: string; reconCode: string | null }[];
    };

    // Exactly two transmissions — b is never sent anywhere, under any path.
    expect(sendStatementForParse).toHaveBeenCalledTimes(2);
    const sentBytes = sendStatementForParse.mock.calls.map(
      (call) => (call[0] as { bytes: Uint8Array }).bytes,
    );
    expect(sentBytes[0]).toEqual(bytesA);
    expect(sentBytes[1]).toEqual(bytesC);

    const [reportA, reportB, reportC] = body.files;
    expect(reportA.path).toBe(fileA.path);
    expect(reportA.outcome).toBe("reconciled");
    expect(reportB.path).toBe(fileB.path);
    expect(reportB.outcome).toBe("failed");
    expect(reportB.reconCode).toBe("file_unavailable");
    expect(reportC.path).toBe(fileC.path);
    expect(reportC.outcome).toBe("reconciled");
  });
});
