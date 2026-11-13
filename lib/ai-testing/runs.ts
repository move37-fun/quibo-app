import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ADMIN_ROLE } from "@/config/admin";
import type { Profile } from "@/lib/admin/session";
import {
  CATEGORIZE_EFFORT,
  CATEGORIZE_MAX_TOKENS,
  CATEGORIZE_MODEL,
} from "@/lib/anthropic/categorize-groups";
import {
  PARSE_EFFORT,
  PARSE_MAX_TOKENS,
  PARSE_MODEL,
} from "@/lib/anthropic/parse-statement";
import { CATEGORIZE_RESPONSE_SCHEMA } from "@/lib/expense-categorize/protocol";
import {
  BANK_RESPONSE_JSON_SCHEMA,
  CARD_RESPONSE_JSON_SCHEMA,
  CIS_RESPONSE_JSON_SCHEMA,
} from "@/lib/statement-parse/response-schema";
import { hashRequestValue } from "./request-snapshot";
import {
  PROMPT_KINDS,
  type TestRunRecord,
  type TestRunSettings,
} from "./types";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class TestRunError extends Error {
  constructor(
    public readonly code:
      | "forbidden"
      | "invalid"
      | "not_found"
      | "conflict"
      | "unavailable",
  ) {
    super(code);
  }
}

export function requireAdminActor(actor: Profile): void {
  if (actor.role !== ADMIN_ROLE) throw new TestRunError("forbidden");
}

/** This is the current code-owned contract; a run pins it before the first send. */
export async function currentRunContract() {
  const settings: Record<(typeof PROMPT_KINDS)[number], TestRunSettings> = {
    bank_parse: {
      model: PARSE_MODEL,
      maxTokens: PARSE_MAX_TOKENS,
      effort: PARSE_EFFORT,
      thinking: "disabled",
    },
    card_parse: {
      model: PARSE_MODEL,
      maxTokens: PARSE_MAX_TOKENS,
      effort: PARSE_EFFORT,
    },
    cis_parse: {
      model: PARSE_MODEL,
      maxTokens: PARSE_MAX_TOKENS,
      effort: PARSE_EFFORT,
    },
    merchant_category: {
      model: CATEGORIZE_MODEL,
      maxTokens: CATEGORIZE_MAX_TOKENS,
      effort: CATEGORIZE_EFFORT,
    },
  };
  const schemas = {
    bank_parse: BANK_RESPONSE_JSON_SCHEMA,
    card_parse: CARD_RESPONSE_JSON_SCHEMA,
    cis_parse: CIS_RESPONSE_JSON_SCHEMA,
    merchant_category: CATEGORIZE_RESPONSE_SCHEMA,
  };
  const schemaHashes = Object.fromEntries(
    await Promise.all(
      PROMPT_KINDS.map(async (kind) => [
        kind,
        await hashRequestValue(schemas[kind]),
      ]),
    ),
  );
  return { settings, schemaHashes, schemas };
}

export async function startTestRun(
  client: SupabaseClient,
  input: {
    caseId: string;
    documentIds: string[];
    draftId?: string;
    actor: Profile;
  },
): Promise<{ id: string }> {
  requireAdminActor(input.actor);
  if (
    !UUID.test(input.caseId) ||
    !input.documentIds.length ||
    input.documentIds.length > 100 ||
    input.documentIds.some((id) => !UUID.test(id)) ||
    new Set(input.documentIds).size !== input.documentIds.length ||
    (input.draftId !== undefined && !UUID.test(input.draftId))
  )
    throw new TestRunError("invalid");
  const contract = await currentRunContract();
  const { data, error } = await client.rpc("start_admin_ai_test_run", {
    p_case_id: input.caseId,
    p_document_ids: input.documentIds,
    p_draft_id: input.draftId ?? null,
    p_actor: input.actor.id,
    p_settings: contract.settings,
    p_schema_hashes: contract.schemaHashes,
  });
  if (error) {
    if (error.code === "23505") throw new TestRunError("conflict");
    if (error.code === "23514") throw new TestRunError("conflict");
    if (error.code === "PT404") throw new TestRunError("not_found");
    if (error.code === "22023") throw new TestRunError("invalid");
    throw new TestRunError("unavailable");
  }
  if (typeof data !== "string" || !UUID.test(data))
    throw new TestRunError("unavailable");
  return { id: data };
}

export async function loadTestRun(
  client: SupabaseClient,
  runId: string,
): Promise<TestRunRecord> {
  if (!UUID.test(runId)) throw new TestRunError("invalid");
  const { data, error } = await client
    .from("ai_test_runs")
    .select(
      "id,test_lead_id,status,manifest,prompt_version_ids,settings_snapshot,schema_hashes,step_results,request_snapshots,errors,note,created_by,created_at,started_at,finished_at",
    )
    .eq("id", runId)
    .maybeSingle();
  if (error) throw new TestRunError("unavailable");
  if (!data) throw new TestRunError("not_found");
  if (
    !Array.isArray(data.manifest) ||
    !Array.isArray(data.step_results) ||
    !data.prompt_version_ids ||
    typeof data.prompt_version_ids !== "object"
  )
    throw new TestRunError("unavailable");
  return {
    id: data.id,
    testLeadId: data.test_lead_id,
    status: data.status,
    manifest: data.manifest,
    promptVersionIds: data.prompt_version_ids,
    settingsSnapshot: data.settings_snapshot,
    schemaHashes: data.schema_hashes,
    stepResults: data.step_results,
    requestSnapshots: data.request_snapshots,
    errors: data.errors,
    createdBy: data.created_by,
    createdAt: data.created_at,
    startedAt: data.started_at,
    finishedAt: data.finished_at,
    note: data.note,
  } as TestRunRecord;
}
