import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseListSort } from "@/lib/admin/list-sort";
import type { CorpusResult } from "./types";

const SHA256 = /^[0-9a-f]{64}$/;

export interface CorpusCaseLink {
  scenarioId: string;
  fixtureVersion: string;
  documentSha256: string;
  role: "single" | "grouped";
  caseId: string;
  documentId?: string | null;
}

function nonempty(value: string): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/** The SQL RPC serialises concurrent upserts and refuses customer-owned cases. */
export async function upsertCorpusCase(
  client: SupabaseClient,
  input: CorpusCaseLink,
): Promise<{ caseId: string; documentId: string | null }> {
  if (
    !nonempty(input.scenarioId) ||
    !nonempty(input.fixtureVersion) ||
    !SHA256.test(input.documentSha256) ||
    !["single", "grouped"].includes(input.role) ||
    !nonempty(input.caseId)
  )
    throw new Error("Invalid corpus case link");
  const { data, error } = await client.rpc("link_ai_corpus_case", {
    p_scenario_id: input.scenarioId,
    p_fixture_version: input.fixtureVersion,
    p_document_sha256: input.documentSha256,
    p_role: input.role,
    p_case_id: input.caseId,
    p_document_id: input.documentId ?? null,
  });
  if (error || !data || typeof data.caseId !== "string")
    throw new Error("Corpus case link unavailable");
  return { caseId: data.caseId, documentId: data.documentId ?? null };
}

export async function saveCorpusReport(
  client: SupabaseClient,
  report: CorpusResult & { fixtureVersion: string },
): Promise<string> {
  const caseId = report.caseIds[0];
  if (
    !nonempty(caseId ?? "") ||
    !nonempty(report.scenarioId) ||
    !nonempty(report.fixtureVersion)
  )
    throw new Error("Corpus report requires a test case and fixture version");
  if (!Object.values(report.sourceHashes).every((hash) => SHA256.test(hash)))
    throw new Error("Corpus report contains an invalid source hash");
  const payload = JSON.stringify(report);
  if (Buffer.byteLength(payload, "utf8") > 2 * 1024 * 1024)
    throw new Error("Corpus report exceeds 2 MiB");
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        report.scenarioId,
        report.fixtureVersion,
        report.sourceHashes,
        report.caseIds,
        report.runIds,
      ]),
    )
    .digest("hex");
  const { data, error } = await client
    .from("ai_corpus_reports")
    .upsert(
      {
        idempotency_key: key,
        scenario_id: report.scenarioId,
        fixture_version: report.fixtureVersion,
        case_id: caseId,
        run_id: report.runIds[0] ?? null,
        status: report.status,
        report,
      },
      { onConflict: "idempotency_key" },
    )
    .select("id")
    .single();
  if (error || !data?.id) throw new Error("Corpus report unavailable");
  return data.id as string;
}

export async function saveCorpusModelResponse(
  client: SupabaseClient,
  input: {
    runId: string;
    documentId?: string | null;
    stage: string;
    rawResponse: string;
  },
): Promise<string> {
  if (
    !nonempty(input.runId) ||
    !nonempty(input.stage) ||
    Buffer.byteLength(input.rawResponse, "utf8") > 1024 * 1024
  )
    throw new Error("Invalid corpus model response evidence");
  const { data, error } = await client.rpc("save_ai_corpus_model_response", {
    p_run_id: input.runId,
    p_document_id: input.documentId ?? null,
    p_stage: input.stage,
    p_raw_response: input.rawResponse,
  });
  if (error || typeof data !== "string")
    throw new Error("Corpus model response unavailable");
  return data;
}

/** Raw text is available only to the scoped runner for a verified test run. */
export async function listCorpusModelResponses(
  client: SupabaseClient,
  runId: string,
): Promise<{ stage: string; rawResponse: string }[]> {
  if (!nonempty(runId)) throw new Error("Corpus run ID is required");
  const { data, error } = await client
    .from("ai_corpus_model_responses")
    .select("stage,raw_response,created_at")
    .eq("test_run_id", runId)
    .order("created_at", { ascending: true });
  if (error) throw new Error("Corpus model evidence unavailable");
  return (data ?? []).map((row) => ({
    stage: row.stage as string,
    rawResponse: row.raw_response as string,
  }));
}

export async function listCorpusReports(
  client: SupabaseClient,
  options: { caseId?: string; offset: number; limit: number; sort?: string },
): Promise<{ total: number; reports: Record<string, unknown>[] }> {
  if (
    !Number.isSafeInteger(options.offset) ||
    options.offset < 0 ||
    !Number.isSafeInteger(options.limit) ||
    options.limit < 1 ||
    options.limit > 100
  )
    throw new Error("Invalid corpus report page");
  const sort = parseListSort(options.sort, [
    "scenario_id",
    "status",
    "fixture_version",
    "created_at",
  ] as const);
  let query = client
    .from("ai_corpus_reports")
    .select(
      "id,scenario_id,fixture_version,case_id,run_id,status,report,created_at,updated_at",
      { count: "exact" },
    );
  if (options.caseId) query = query.eq("case_id", options.caseId);
  const { data, count, error } = await query
    .order(sort?.column ?? "created_at", {
      ascending: sort?.direction === "asc",
    })
    .order("id", { ascending: true })
    .range(options.offset, options.offset + options.limit - 1);
  if (error || count === null) throw new Error("Corpus reports unavailable");
  return { total: count, reports: (data ?? []) as Record<string, unknown>[] };
}
