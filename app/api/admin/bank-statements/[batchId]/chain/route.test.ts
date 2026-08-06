import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Four collaborators are mocked: the gate, the flag, the store (getBatch only — this
 * route never mints a signed URL) and the two library functions it calls
 * (reconcileBankStatement, reconcileBankBatch), plus getParsedStatementsForBatch. This
 * route makes no network call and writes nothing, so there is no transport or audit
 * mock here — see .../parse/route.test.ts for that half.
 */
const state = vi.hoisted(() => ({
  gateOk: true,
  aiParseEnabled: true,
}));

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.gateOk
      ? {
          ok: true,
          session: {
            userId: "u-1",
            profile: { id: "u-1", email: "gabriel@move37.fun", role: "admin" },
          },
        }
      : { ok: false, response: new Response("forbidden", { status: 403 }) },
}));

vi.mock("@/config/ai-parse", () => ({
  get AI_PARSE_ENABLED() {
    return state.aiParseEnabled;
  },
}));

const getBatch = vi.fn();
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({ getBatch, createSignedUrls: vi.fn() }),
}));

const getParsedStatementsForBatch = vi.fn();
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: (batchId: string) =>
    getParsedStatementsForBatch(batchId),
}));

const reconcileBankStatement = vi.fn();
const reconcileBankBatch = vi.fn();
vi.mock("@/lib/statement-parse/bank-statement", () => ({
  reconcileBankStatement: (s: unknown) => reconcileBankStatement(s),
  reconcileBankBatch: (s: unknown) => reconcileBankBatch(s),
}));

import {
  classifyBatch,
  POST,
} from "@/app/api/admin/bank-statements/[batchId]/chain/route";

function makeFile(path: string) {
  return {
    name: path.split("/").pop() as string,
    type: "application/pdf",
    size: 10,
    path,
  };
}

/** One parsed_statements row, as returned by getParsedStatementsForBatch. */
function makeRow(
  filePath: string,
  parsed: unknown,
  overrides: Partial<{ outcome: string; parsedAt: string }> = {},
) {
  return {
    batchId: "batch-1",
    leadId: "lead-1",
    filePath,
    outcome: overrides.outcome ?? "reconciled",
    reconCode: null,
    detail: null,
    parsed,
    model: "claude-opus-5",
    usage: null,
    parsedAt: overrides.parsedAt ?? "2026-01-01T00:00:00.000Z",
  };
}

function callPost(batchId = "batch-1"): Promise<Response> {
  return POST(
    new Request(`http://localhost/api/admin/bank-statements/${batchId}/chain`, {
      method: "POST",
    }),
    { params: Promise.resolve({ batchId }) },
  ) as unknown as Promise<Response>;
}

beforeEach(() => {
  state.gateOk = true;
  state.aiParseEnabled = true;
  getBatch.mockReset();
  getParsedStatementsForBatch.mockReset();
  getParsedStatementsForBatch.mockResolvedValue([]);
  reconcileBankStatement.mockReset();
  reconcileBankBatch.mockReset();
});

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

describe("POST /api/admin/bank-statements/[batchId]/chain", () => {
  it("404s while AI_PARSE_ENABLED is false, without reading the batch", async () => {
    state.aiParseEnabled = false;

    const res = await callPost();

    expect(res.status).toBe(404);
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("404s when the batch does not exist", async () => {
    getBatch.mockResolvedValue(null);

    const res = await callPost();

    expect(res.status).toBe(404);
    expect(getParsedStatementsForBatch).not.toHaveBeenCalled();
  });

  it("re-reconciles stored rows rather than trusting the stored outcome column", async () => {
    // The row was written with outcome 'reconciled', but re-running the gate now
    // disagrees (the balance rule could have tightened since, or the row could simply
    // be wrong). Trusting the column would report the batch 'reconciled'; the correct
    // behaviour is to re-derive and report 'failed'. This is the load-bearing test for
    // the brand-doesn't-survive-the-database rule: no cast, no shortcut.
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    const storedParsed = { accountLabel: "stale-but-marked-reconciled" };
    getParsedStatementsForBatch.mockResolvedValue([
      makeRow(file.path, storedParsed, { outcome: "reconciled" }),
    ]);
    reconcileBankStatement.mockReturnValue({
      status: "unreconciled",
      statement: storedParsed,
      issues: [
        { code: "balance_mismatch", detail: "x", discrepancyPence: 100 },
      ],
    });

    const res = await callPost();
    const body = (await res.json()) as {
      batch: string;
      unparsedFiles: string[];
    };

    expect(reconcileBankStatement).toHaveBeenCalledWith(storedParsed);
    expect(body.batch).toBe("failed");
    // The chain is only meaningful over a complete, individually-reconciled set —
    // since re-reconciliation found 0 of 1 files trustworthy, it must never run.
    expect(reconcileBankBatch).not.toHaveBeenCalled();
  });

  it("uses only the LATEST row when a file was re-parsed (a retry appended a second row)", async () => {
    const file = makeFile("lead-1/batch-1/a.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [file],
    });
    const staleStatement = { accountLabel: "stale" };
    const freshStatement = { accountLabel: "fresh" };
    // Oldest first, per getParsedStatementsForBatch's contract.
    getParsedStatementsForBatch.mockResolvedValue([
      makeRow(file.path, staleStatement, {
        parsedAt: "2026-01-01T00:00:00.000Z",
      }),
      makeRow(file.path, freshStatement, {
        parsedAt: "2026-01-02T00:00:00.000Z",
      }),
    ]);
    reconcileBankStatement.mockImplementation((s: unknown) => ({
      status: "reconciled",
      statement: s,
      issues: [],
    }));
    reconcileBankBatch.mockReturnValue({
      status: "reconciled",
      statements: [],
      issues: [],
    });

    await callPost();

    expect(reconcileBankStatement).toHaveBeenCalledTimes(1);
    expect(reconcileBankStatement).toHaveBeenCalledWith(freshStatement);
  });

  it("reports files that have no row at all as unparsed", async () => {
    const fileA = makeFile("lead-1/batch-1/a.pdf");
    const fileB = makeFile("lead-1/batch-1/b.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [fileA, fileB],
    });
    getParsedStatementsForBatch.mockResolvedValue([
      makeRow(fileA.path, { accountLabel: "a" }),
    ]);
    reconcileBankStatement.mockReturnValue({
      status: "reconciled",
      statement: { accountLabel: "a" },
      issues: [],
    });

    const res = await callPost();
    const body = (await res.json()) as {
      batch: string;
      unparsedFiles: string[];
    };

    expect(body.unparsedFiles).toEqual([fileB.path]);
    // One of two reconciled, the other never attempted — not a chain break, a gap.
    expect(body.batch).toBe("partial");
    expect(reconcileBankBatch).not.toHaveBeenCalled();
  });

  it("skips a row with no parsed statement (a transport/validation failure) without treating it as unparsed", async () => {
    const fileA = makeFile("lead-1/batch-1/a.pdf");
    const fileB = makeFile("lead-1/batch-1/b.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [fileA, fileB],
    });
    getParsedStatementsForBatch.mockResolvedValue([
      makeRow(fileA.path, { accountLabel: "a" }),
      makeRow(fileB.path, null, { outcome: "failed" }),
    ]);
    reconcileBankStatement.mockReturnValue({
      status: "reconciled",
      statement: { accountLabel: "a" },
      issues: [],
    });

    const res = await callPost();
    const body = (await res.json()) as {
      batch: string;
      unparsedFiles: string[];
    };

    // b was attempted (it has a row), just unsuccessfully — it must not appear in
    // unparsedFiles, and reconcileBankStatement must never be called with null.
    expect(body.unparsedFiles).toEqual([]);
    expect(reconcileBankStatement).toHaveBeenCalledTimes(1);
    expect(reconcileBankStatement).toHaveBeenCalledWith({ accountLabel: "a" });
    expect(body.batch).toBe("partial");
  });

  it("reports 'reconciled' when every file reconciled and the chain holds", async () => {
    const fileA = makeFile("lead-1/batch-1/a.pdf");
    const fileB = makeFile("lead-1/batch-1/b.pdf");
    getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [fileA, fileB],
    });
    getParsedStatementsForBatch.mockResolvedValue([
      makeRow(fileA.path, { accountLabel: "a" }),
      makeRow(fileB.path, { accountLabel: "b" }),
    ]);
    reconcileBankStatement.mockImplementation((s: unknown) => ({
      status: "reconciled",
      statement: s,
      issues: [],
    }));
    reconcileBankBatch.mockReturnValue({
      status: "reconciled",
      statements: [],
      issues: [],
    });

    const res = await callPost();
    const body = (await res.json()) as {
      batch: string;
      unparsedFiles: string[];
    };

    expect(body.batch).toBe("reconciled");
    expect(body.unparsedFiles).toEqual([]);
    expect(reconcileBankBatch).toHaveBeenCalledTimes(1);
  });
});
