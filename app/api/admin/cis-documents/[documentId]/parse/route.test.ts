import type { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The gate, the flag, the env reader, the audit writer, the transport, the persistence
 * layer, the file resolver, the summariser and the parse/reconcile library are all
 * mocked. What is left under test is the route's OWN ordering and fail-closed contract,
 * the index-selects-one-file contract, and the re-transmission guard.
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

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "ANTHROPIC_API_KEY" ? state.apiKey : undefined,
}));

const logAdminAction = vi.fn(async (_entry: unknown) => state.recorded);
vi.mock("@/lib/ai-testing/prompts", () => ({
  resolveLivePromptVersion: async (kind: string) => ({
    id: kind,
    kind,
    text: "synthetic prompt",
  }),
}));
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

const sendCisStatementForParse = vi.fn();
// sendCardStatementForParse: same reasoning as the bank parse route's own test file.
// This route doesn't call lib/bank-statements/pipeline.ts today, but this mock is a
// double of the WHOLE @/lib/anthropic/parse-statement module, and an incomplete
// double is what turned a getter-only implementation detail elsewhere into a crash
// here once — keep it complete regardless of which door this route currently uses.
const sendCardStatementForParse = vi.fn();
vi.mock("@/lib/anthropic/parse-statement", () => ({
  PARSE_MODEL: "claude-opus-5-test",
  sendCisStatementForParse: (input: unknown) => sendCisStatementForParse(input),
  sendCardStatementForParse: (input: unknown) =>
    sendCardStatementForParse(input),
}));

const recordParsedCisStatement = vi.fn(async (_row: unknown) => true);
const ROWS_FIXTURE = [{ sentinel: "rows-fixture" }] as unknown[];
const getParsedCisStatementsForDocument = vi.fn(
  async (_id: string) => ROWS_FIXTURE,
);
vi.mock("@/lib/cis-documents/parsed-store", () => ({
  recordParsedCisStatement: (row: unknown) => recordParsedCisStatement(row),
  getParsedCisStatementsForDocument: (id: string) =>
    getParsedCisStatementsForDocument(id),
}));

const getCisParseTarget = vi.fn();
vi.mock("@/lib/cis-documents/parse-target", () => ({
  getCisParseTarget: (id: string) => getCisParseTarget(id),
}));

const createSignedUrl = vi.fn();
vi.mock("@/lib/admin/files", () => ({
  createSignedUrl: (bucket: string, path: string) =>
    createSignedUrl(bucket, path),
}));

const summarizeFiles = vi.fn((_p?: unknown, _r?: unknown, _f?: unknown) => [
  { kind: "unparsed" },
]);
vi.mock("@/lib/statement-parse/file-status", () => ({
  summarizeFiles: (p: unknown, r: unknown, f: unknown) =>
    summarizeFiles(p as never, r as never, f as never),
}));

const parseCisStatementResponse = vi.fn();
const reconcileCisStatement = vi.fn();
vi.mock("@/lib/statement-parse/cis-statement", () => ({
  parseCisStatementResponse: (raw: string) => parseCisStatementResponse(raw),
  reconcileCisStatement: (s: unknown) => reconcileCisStatement(s),
}));

import { POST } from "@/app/api/admin/cis-documents/[documentId]/parse/route";

function target(files: { path: string; name: string; type: string }[]) {
  return {
    ok: true,
    target: {
      documentId: "doc-1",
      leadId: "lead-1",
      uploadToken: "tok",
      files: files.map((file) => ({ ...file, batchId: "batch-1" })),
    },
  };
}

const PDF = {
  path: "lead-1/tok/march.pdf",
  name: "march.pdf",
  type: "application/pdf",
};

function callPostRaw(body: string | undefined, documentId = "doc-1") {
  const req = new Request(
    `http://localhost/api/admin/cis-documents/${documentId}/parse`,
    { method: "POST", body },
  ) as unknown as NextRequest;
  return POST(req, {
    params: Promise.resolve({ documentId }),
  }) as unknown as Promise<Response>;
}

const callPost = (index: number) => callPostRaw(JSON.stringify({ index }));

function stubFetch(
  byUrl: Record<string, Uint8Array>,
  contentType = "application/pdf",
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const bytes = byUrl[url];
      if (!bytes) return { ok: false } as unknown as Response;
      return {
        ok: true,
        headers: new Headers({ "content-type": contentType }),
        arrayBuffer: async () => bytes.buffer,
      } as unknown as Response;
    }),
  );
}

beforeEach(() => {
  state.gateOk = true;
  state.aiParseEnabled = true;
  state.apiKey = "sk-ant-test";
  state.recorded = true;

  logAdminAction.mockClear();
  logAdminAction.mockImplementation(async () => state.recorded);
  sendCisStatementForParse.mockReset();
  recordParsedCisStatement.mockClear();
  recordParsedCisStatement.mockImplementation(async () => true);
  getCisParseTarget.mockReset();
  getCisParseTarget.mockResolvedValue(target([PDF]));
  getParsedCisStatementsForDocument.mockReset();
  getParsedCisStatementsForDocument.mockImplementation(
    async () => ROWS_FIXTURE,
  );
  summarizeFiles.mockReset();
  summarizeFiles.mockReturnValue([{ kind: "unparsed" }]);
  parseCisStatementResponse.mockReset();
  reconcileCisStatement.mockReset();
  createSignedUrl.mockReset();
  createSignedUrl.mockResolvedValue("https://signed/march.pdf");
});

// vi.stubGlobal is not auto-restored between tests, so a `fetch` stub set by one test
// (e.g. the force-resend case below) would otherwise bleed into the next and let it
// reach transmission with no real byte source. Mirrors the bank route test's own
// afterEach for the same reason.
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("POST /api/admin/cis-documents/[documentId]/parse — guards", () => {
  it("defers to the admin gate", async () => {
    state.gateOk = false;
    expect((await callPost(0)).status).toBe(403);
  });

  it("404s while AI_PARSE_ENABLED is off, transmitting nothing", async () => {
    state.aiParseEnabled = false;
    expect((await callPost(0)).status).toBe(404);
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("400s on malformed JSON", async () => {
    const res = await callPostRaw("not json");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_body" });
  });

  it.each([
    ["missing", JSON.stringify({})],
    ["not a number", JSON.stringify({ index: "0" })],
    ["not an integer", JSON.stringify({ index: 1.5 })],
    ["negative", JSON.stringify({ index: -1 })],
  ])("400s when index is %s", async (_label, body) => {
    expect((await callPostRaw(body)).status).toBe(400);
  });

  it("400s on a non-boolean force, never coercing a truthy string", async () => {
    // A typo must not become a fresh, irreversible disclosure.
    const res = await callPostRaw(JSON.stringify({ index: 0, force: "yes" }));
    expect(res.status).toBe(400);
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("503s when ANTHROPIC_API_KEY is empty", async () => {
    state.apiKey = "";
    const res = await callPost(0);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not_configured" });
  });

  it("404s for an unknown document", async () => {
    getCisParseTarget.mockResolvedValue({ ok: false, reason: "not_found" });
    expect((await callPost(0)).status).toBe(404);
  });

  it("503s — not 404s — when the document read fails", async () => {
    getCisParseTarget.mockResolvedValue({ ok: false, reason: "read_failed" });
    const res = await callPost(0);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "read_failed" });
  });

  it("400s for an index past the end of the file list", async () => {
    expect((await callPost(1)).status).toBe(400);
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("400s when the submission has no parseable files at all", async () => {
    getCisParseTarget.mockResolvedValue(target([]));
    expect((await callPost(0)).status).toBe(400);
  });
});

describe("the re-transmission guard", () => {
  it("503s when the parsed rows cannot be read", async () => {
    // A refusal costs a retry; a wrong transmission cannot be recalled.
    getParsedCisStatementsForDocument.mockResolvedValue(null as never);
    const res = await callPost(0);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "read_failed" });
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("409s rather than re-sending a file that already reconciled", async () => {
    summarizeFiles.mockReturnValue([
      { kind: "reconciled", statement: {} },
    ] as never);
    const res = await callPost(0);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "already_reconciled" });
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
    // Constraint 1 requires this guard to run BEFORE the signed URL is even minted —
    // pin that the URL was never requested, not just that nothing was transmitted.
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "denied" }),
    );
  });

  it("re-sends a reconciled file when force is explicitly true", async () => {
    summarizeFiles.mockReturnValue([
      { kind: "reconciled", statement: {} },
    ] as never);
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) });
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { a: 1 },
      issues: [],
    });

    const res = await callPostRaw(JSON.stringify({ index: 0, force: true }));
    expect(res.status).toBe(200);
    expect(sendCisStatementForParse).toHaveBeenCalledTimes(1);
  });

  it("forwards the rows it read, not an array it invented", async () => {
    // Only the summariser's OWN arguments are under test here; the rest of the request
    // just needs to complete without hitting a real network call, since summarizeFiles
    // runs unconditionally before the reconciled-file branch.
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) });
    sendCisStatementForParse.mockResolvedValue({ ok: false, error: "n/a" });
    await callPost(0);
    expect(summarizeFiles).toHaveBeenCalledWith(
      [PDF.path],
      ROWS_FIXTURE,
      expect.any(Function),
    );
  });
});

describe("index selects one file", () => {
  it("signs, transmits, and reports the REQUESTED index's file — a three-file submission, middle index", async () => {
    // Every other test in this file uses a one-file target, so nothing pins that
    // `index` selects the SAME file's path throughout — a route hard-coded to
    // `target.files[0]` would still pass all of them while signing, transmitting,
    // auditing and reporting the WRONG document whenever index !== 0. A three-file
    // fixture requesting the MIDDLE one (not 0, not the last) rules that out.
    const fileA = {
      path: "lead-1/tok/a.pdf",
      name: "a.pdf",
      type: "application/pdf",
    };
    const fileB = {
      path: "lead-1/tok/b.pdf",
      name: "b.pdf",
      type: "application/pdf",
    };
    const fileC = {
      path: "lead-1/tok/c.pdf",
      name: "c.pdf",
      type: "application/pdf",
    };
    getCisParseTarget.mockResolvedValue(target([fileA, fileB, fileC]));
    summarizeFiles.mockReturnValue([
      { kind: "unparsed" },
      { kind: "unparsed" },
      { kind: "unparsed" },
    ] as never);
    // createSignedUrl takes the PATH, not the index — answer by path so a route that
    // signed the wrong file gets the wrong URL, not accidentally the right one.
    const urlByPath: Record<string, string> = {
      [fileA.path]: "https://signed/a.pdf",
      [fileB.path]: "https://signed/b.pdf",
      [fileC.path]: "https://signed/c.pdf",
    };
    createSignedUrl.mockImplementation(
      async (_bucket: string, path: string) => urlByPath[path] ?? null,
    );
    const bytesB = new Uint8Array([0xbb]);
    // a.pdf and c.pdf are deliberately left unstubbed: if the route ever fetched a
    // URL for the wrong file, that fetch answers `{ ok: false }` (stubFetch's own
    // fallback) rather than silently serving B's bytes, so a wrong-file send fails
    // this test's outcome/body assertions instead of passing unnoticed.
    stubFetch({ "https://signed/b.pdf": bytesB });
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "raw-b",
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { b: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { b: 1 },
      issues: [],
    });

    const res = await callPost(1);
    const body = (await res.json()) as { path: string; outcome: string };

    expect(createSignedUrl).toHaveBeenCalledWith("cis-statements", fileB.path);
    expect(sendCisStatementForParse).toHaveBeenCalledTimes(1);
    const sentBytes = (
      sendCisStatementForParse.mock.calls[0][0] as { bytes: Uint8Array }
    ).bytes;
    expect(sentBytes).toEqual(bytesB);
    expect(body.path).toBe(fileB.path);
    expect(body.outcome).toBe("reconciled");
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: `cis-statements/${fileB.path}` }),
    );
  });
});

describe("audit before transmission", () => {
  it("withholds the transmission when the audit row cannot be written", async () => {
    state.recorded = false;
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) });
    const res = await callPost(0);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "audit_unavailable" });
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("names the CIS bucket in the subject and carries no figure", async () => {
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) });
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { a: 1 },
      issues: [],
    });

    await callPost(0);
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "statements_parsed",
        subjectType: "file",
        subjectId: `cis-statements/${PDF.path}`,
        leadId: "lead-1",
        // Deep equality on purpose (see the "AUDIT ORDER" note in the route header) —
        // this is what catches an ADDED field, not just a wrong one. The fixture's stub
        // fetch response is `new Uint8Array([1])`, so byteLength is 1.
        metadata: {
          bytes: 1,
          mime: "application/pdf",
          model: "claude-opus-5-test",
        },
      }),
    );
  });
});

describe("outcomes", () => {
  beforeEach(() => {
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) });
  });

  it("records file_unavailable when the stored file cannot be read", async () => {
    createSignedUrl.mockResolvedValue(null);
    const res = await callPost(0);
    expect(await res.json()).toMatchObject({
      outcome: "failed",
      reconCode: "file_unavailable",
    });
    expect(sendCisStatementForParse).not.toHaveBeenCalled();
  });

  it("records transport_failed with the transport's diagnostic", async () => {
    sendCisStatementForParse.mockResolvedValue({ ok: false, error: "boom" });
    const res = await callPost(0);
    expect(await res.json()).toMatchObject({
      outcome: "failed",
      reconCode: "transport_failed",
      detail: "boom",
    });
  });

  it("records invalid_response when validation rejects the model's shape", async () => {
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    parseCisStatementResponse.mockReturnValue({
      ok: false,
      error: "grossAmountPaid was not a valid amount",
    });
    const res = await callPost(0);
    expect(await res.json()).toMatchObject({
      outcome: "failed",
      reconCode: "invalid_response",
    });
  });

  it("stores the first issue when reconciliation fails, and still reports the parse", async () => {
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 3, outputTokens: 4 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "unreconciled",
      statement: { a: 1 },
      issues: [
        {
          code: "liable_mismatch",
          detail: "liable ≠ gross − materials",
          discrepancyPence: 100,
        },
      ],
    });

    const res = await callPost(0);
    expect(await res.json()).toMatchObject({
      outcome: "failed",
      reconCode: "liable_mismatch",
      stored: true,
    });
    // A failed reconciliation is a finding, not an absence — the statement is stored.
    expect(recordParsedCisStatement).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "failed",
        reconCode: "liable_mismatch",
        parsed: { a: 1 },
        usage: { inputTokens: 3, outputTokens: 4 },
      }),
    );
  });

  it("stores and reports a reconciled statement", async () => {
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 2 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { a: 1 },
      issues: [],
    });

    const res = await callPost(0);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      path: PDF.path,
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      stored: true,
    });
    // Pins the bucket name (both "cis-statements" and "bank-statements" typecheck as
    // valid AdminBucket members, so only an assertion catches the wrong one) and that
    // the call carries a PATH, not the requested index.
    expect(createSignedUrl).toHaveBeenCalledWith("cis-statements", PDF.path);
  });

  it("reports stored:false when the row could not be written", async () => {
    // The document WAS transmitted; saying "reconciled" with no row behind it would be
    // a success claim the next reload contradicts.
    recordParsedCisStatement.mockResolvedValue(false);
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 2 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { a: 1 },
      issues: [],
    });
    expect(await (await callPost(0)).json()).toMatchObject({ stored: false });
  });

  it("takes the MIME from the response when the stored entry has none", async () => {
    // The bucket-listing fallback path: StoredFile carries no type.
    getCisParseTarget.mockResolvedValue(
      target([{ path: PDF.path, name: PDF.name, type: "" }]),
    );
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) }, "image/png");
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 2 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { a: 1 },
      issues: [],
    });

    await callPost(0);
    expect(sendCisStatementForParse).toHaveBeenCalledWith(
      expect.objectContaining({ mime: "image/png" }),
    );
  });

  it("prefers the stored entry's MIME over the response's, when both are present", async () => {
    // The only other MIME test has file.type === "" on both sides that matter, so a
    // route with the precedence REVERSED (`response header || file.type`) would still
    // pass it. Here file.type is "application/pdf" and the fetch stub serves
    // "image/png" — the STORED type must win.
    getCisParseTarget.mockResolvedValue(target([PDF]));
    stubFetch({ "https://signed/march.pdf": new Uint8Array([1]) }, "image/png");
    sendCisStatementForParse.mockResolvedValue({
      ok: true,
      text: "{}",
      usage: { inputTokens: 1, outputTokens: 2 },
    });
    parseCisStatementResponse.mockReturnValue({ ok: true, value: { a: 1 } });
    reconcileCisStatement.mockReturnValue({
      status: "reconciled",
      statement: { a: 1 },
      issues: [],
    });

    await callPost(0);
    expect(sendCisStatementForParse).toHaveBeenCalledWith(
      expect.objectContaining({
        mime: "application/pdf",
        costContext: expect.objectContaining({ leadId: "lead-1" }),
      }),
    );
  });
});
