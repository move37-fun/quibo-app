import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import {
  listCorpusModelResponses,
  listCorpusReports,
  saveCorpusModelResponse,
  saveCorpusReport,
  upsertCorpusCase,
} from "./store";
import type { CorpusResult } from "./types";

const hashA = "a".repeat(64);
const hashB = "b".repeat(64);

function linkageDb() {
  const records = new Map<
    string,
    { caseId: string; documentId: string | null }
  >();
  const isTest = new Set(["case-a", "case-b"]);
  const rpc = vi.fn(
    async (_name: string, args: Record<string, string | null>) => {
      if (!isTest.has(args.p_case_id ?? ""))
        return { data: null, error: { message: "not_test" } };
      const key = [
        args.p_scenario_id,
        args.p_fixture_version,
        args.p_document_sha256,
        args.p_role,
      ].join("|");
      if (!records.has(key))
        records.set(key, {
          caseId: args.p_case_id ?? "",
          documentId: args.p_document_id ?? null,
        });
      const value = records.get(key);
      return {
        data: { caseId: value?.caseId, documentId: value?.documentId },
        error: null,
      };
    },
  );
  return { client: { rpc } as unknown as SupabaseClient, records, rpc };
}

it("reuses an exact scenario/version/hash/role link, and isolates changed bytes", async () => {
  const db = linkageDb();
  const input = {
    scenarioId: "scenario",
    fixtureVersion: "2.1.0",
    documentSha256: hashA,
    role: "single" as const,
    caseId: "case-a",
    documentId: "doc-a",
  };
  expect(await upsertCorpusCase(db.client, input)).toEqual({
    caseId: "case-a",
    documentId: "doc-a",
  });
  expect(
    await upsertCorpusCase(db.client, {
      ...input,
      caseId: "case-b",
      documentId: "doc-b",
    }),
  ).toEqual({ caseId: "case-a", documentId: "doc-a" });
  expect(
    await upsertCorpusCase(db.client, {
      ...input,
      documentSha256: hashB,
      caseId: "case-b",
      documentId: "doc-b",
    }),
  ).toEqual({ caseId: "case-b", documentId: "doc-b" });
  expect(db.records.size).toBe(2);
});

it("refuses a customer case and malformed fixture hash", async () => {
  const db = linkageDb();
  const input = {
    scenarioId: "scenario",
    fixtureVersion: "2.1.0",
    documentSha256: hashA,
    role: "single" as const,
    caseId: "customer",
  };
  await expect(upsertCorpusCase(db.client, input)).rejects.toThrow();
  await expect(
    upsertCorpusCase(db.client, { ...input, documentSha256: "bad" }),
  ).rejects.toThrow();
});

const report: CorpusResult = {
  scenarioId: "scenario",
  status: "passed",
  executor: "live",
  caseIds: ["case-a"],
  runIds: ["run-a"],
  actual: { parsed: true },
  diffs: [],
  sourceHashes: { "bank.pdf": hashA },
  modelCalls: 1,
  artifacts: [],
};

it("saves a private report with an idempotency key and no raw model response", async () => {
  const upsert = vi.fn((_record: unknown) => ({
    select: () => ({
      single: async () => ({ data: { id: "report-a" }, error: null }),
    }),
  }));
  const from = vi.fn(() => ({ upsert }));
  const client = { from } as unknown as SupabaseClient;
  expect(
    await saveCorpusReport(client, { ...report, fixtureVersion: "2.1.0" }),
  ).toBe("report-a");
  expect(from).toHaveBeenCalledWith("ai_corpus_reports");
  expect(upsert.mock.calls[0]?.[0]).toMatchObject({
    case_id: "case-a",
    run_id: "run-a",
    report,
  });
});

it("requires a test run and caps raw response evidence at one MiB", async () => {
  const rpc = vi.fn(async () => ({ data: "evidence-a", error: null }));
  const client = { rpc } as unknown as SupabaseClient;
  await expect(
    saveCorpusModelResponse(client, {
      runId: "",
      stage: "bank_parse",
      rawResponse: "x",
    }),
  ).rejects.toThrow();
  await expect(
    saveCorpusModelResponse(client, {
      runId: "run-a",
      stage: "bank_parse",
      rawResponse: "x".repeat(1024 * 1024 + 1),
    }),
  ).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
  expect(
    await saveCorpusModelResponse(client, {
      runId: "run-a",
      stage: "bank_parse",
      rawResponse: "{}",
    }),
  ).toBe("evidence-a");
  expect(rpc).toHaveBeenCalledWith(
    "save_ai_corpus_model_response",
    expect.objectContaining({ p_run_id: "run-a" }),
  );
});

it("lists only reports through a bounded, test-case-scoped query", async () => {
  const calls: unknown[][] = [];
  const query = {
    select: (...args: unknown[]) => {
      calls.push(["select", ...args]);
      return query;
    },
    eq: (...args: unknown[]) => {
      calls.push(["eq", ...args]);
      return query;
    },
    order: (...args: unknown[]) => {
      calls.push(["order", ...args]);
      return query;
    },
    range: async () => ({
      data: [{ id: "report-a", report }],
      count: 1,
      error: null,
    }),
  };
  const client = { from: () => query } as unknown as SupabaseClient;
  const listed = await listCorpusReports(client, {
    caseId: "case-a",
    offset: 0,
    limit: 20,
  });
  expect(listed).toMatchObject({ total: 1, reports: [{ id: "report-a" }] });
  expect(calls).toContainEqual(["eq", "case_id", "case-a"]);
  await listCorpusReports(client, {
    offset: 0,
    limit: 20,
    sort: "status:desc",
  });
  expect(calls).toContainEqual(["order", "status", { ascending: false }]);
  await listCorpusReports(client, {
    offset: 0,
    limit: 20,
    sort: "untrusted:asc",
  });
  expect(calls).not.toContainEqual(["order", "untrusted", { ascending: true }]);
  await expect(
    listCorpusReports(client, { offset: 0, limit: 1000 }),
  ).rejects.toThrow();
});

it("loads raw responses only for a run-scoped private evidence query", async () => {
  const calls: unknown[][] = [];
  const query = {
    select: () => query,
    eq: (...args: unknown[]) => {
      calls.push(args);
      return query;
    },
    order: async () => ({
      data: [{ stage: "bank_parse", raw_response: "{}" }],
      error: null,
    }),
  };
  const from = vi.fn(() => query);
  const client = { from } as unknown as SupabaseClient;
  expect(await listCorpusModelResponses(client, "run-a")).toEqual([
    { stage: "bank_parse", rawResponse: "{}" },
  ]);
  expect(from).toHaveBeenCalledWith("ai_corpus_model_responses");
  expect(calls).toContainEqual(["test_run_id", "run-a"]);
});
