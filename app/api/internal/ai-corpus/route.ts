import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { logAdminAction } from "@/lib/admin/audit";
import type { Profile } from "@/lib/admin/session";
import {
  authorizeCorpusRunner,
  type CorpusRunnerEnv,
  isCorpusCommand,
} from "@/lib/ai-corpus/runner-guard";
import {
  listCorpusModelResponses,
  saveCorpusReport,
  upsertCorpusCase,
} from "@/lib/ai-corpus/store";
import type { CorpusResult } from "@/lib/ai-corpus/types";
import {
  createTestCase,
  type TestDocumentType,
  uploadTestDocuments,
} from "@/lib/ai-testing/cases";
import { loadRunResults } from "@/lib/ai-testing/results";
import { advanceTestRun } from "@/lib/ai-testing/run-worker";
import { loadTestRun, startTestRun } from "@/lib/ai-testing/runs";
import { readEnv } from "@/lib/env";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Body = Record<string, unknown> & { command: string };
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function invalid() {
  return NextResponse.json({ error: "invalid" }, { status: 400 });
}
function unavailable() {
  return NextResponse.json({ error: "unavailable" }, { status: 503 });
}

async function parseBody(
  request: Request,
): Promise<{ body: Body; form: FormData | null } | null> {
  if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    if (!form) return null;
    const command = form.get("command");
    if (typeof command !== "string") return null;
    try {
      const body = JSON.parse(command) as Body;
      return body && typeof body === "object" ? { body, form } : null;
    } catch {
      return null;
    }
  }
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body)
    ? { body: body as Body, form: null }
    : null;
}

async function dedicatedActor(
  client: SupabaseClient,
  id: string,
): Promise<Profile | null> {
  const { data, error } = await client
    .from("profiles")
    .select("id,email,role,display_name,avatar_url")
    .eq("id", id)
    .maybeSingle();
  if (error || !data || data.id !== id || data.role !== "admin") return null;
  return data as Profile;
}

async function activeTestCase(
  client: SupabaseClient,
  caseId: string,
): Promise<boolean> {
  if (!UUID.test(caseId)) return false;
  const { data, error } = await client
    .from("leads")
    .select("id,is_test,test_deletion_started_at")
    .eq("id", caseId)
    .eq("is_test", true)
    .is("test_deletion_started_at", null)
    .maybeSingle();
  return (
    !error &&
    data?.id === caseId &&
    data.is_test === true &&
    data.test_deletion_started_at === null
  );
}

async function runCommand(
  client: SupabaseClient,
  actor: Profile,
  body: Body,
  form: FormData | null,
) {
  let caseId: string | undefined;
  let result: unknown;
  if (body.command === "create_case") {
    if (typeof body.name !== "string" || typeof body.taxYear !== "string")
      return invalid();
    result = await createTestCase(client, {
      name: body.name,
      taxYear: body.taxYear,
      actor,
    });
    caseId = (result as { id: string }).id;
  } else if (body.command === "upload") {
    if (
      !form ||
      typeof body.caseId !== "string" ||
      !Array.isArray(body.documentTypes) ||
      body.documentTypes.some(
        (type) => !["bank", "credit_card", "cis"].includes(type),
      )
    )
      return invalid();
    caseId = body.caseId;
    if (!(await activeTestCase(client, caseId)))
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    const files = form.getAll("files");
    const types = body.documentTypes as TestDocumentType[];
    if (
      !files.length ||
      files.length !== body.documentTypes.length ||
      files.some((item) => !(item instanceof File))
    )
      return invalid();
    const prepared = await Promise.all(
      (files as File[]).map(async (file, index) => ({
        name: file.name,
        type: file.type,
        size: file.size,
        bytes: new Uint8Array(await file.arrayBuffer()),
        documentType: types[index],
      })),
    );
    result = await uploadTestDocuments(client, {
      caseId,
      files: prepared,
      actor,
    });
  } else if (body.command === "start") {
    if (
      typeof body.caseId !== "string" ||
      !Array.isArray(body.documentIds) ||
      body.documentIds.some((id) => typeof id !== "string")
    )
      return invalid();
    caseId = body.caseId;
    if (!(await activeTestCase(client, caseId)))
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    result = await startTestRun(client, {
      caseId,
      documentIds: body.documentIds as string[],
      actor,
    });
  } else if (body.command === "advance" || body.command === "results") {
    if (typeof body.runId !== "string" || !UUID.test(body.runId))
      return invalid();
    const run = await loadTestRun(client, body.runId);
    caseId = run.testLeadId;
    if (!(await activeTestCase(client, caseId)))
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (body.command === "advance")
      result = await advanceTestRun(client, body.runId, actor);
    else
      result = {
        ...(await loadRunResults(client, body.runId, actor)),
        modelResponses: await listCorpusModelResponses(client, body.runId),
      };
  } else if (body.command === "link") {
    const link = body.link;
    if (!link || typeof link !== "object" || Array.isArray(link))
      return invalid();
    const input = link as Record<string, unknown>;
    if (
      typeof input.caseId !== "string" ||
      typeof input.scenarioId !== "string" ||
      typeof input.fixtureVersion !== "string" ||
      typeof input.documentSha256 !== "string" ||
      (input.role !== "single" && input.role !== "grouped") ||
      (input.documentId != null && typeof input.documentId !== "string")
    )
      return invalid();
    caseId = input.caseId;
    if (!(await activeTestCase(client, caseId)))
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    result = await upsertCorpusCase(client, {
      caseId,
      scenarioId: input.scenarioId,
      fixtureVersion: input.fixtureVersion,
      documentSha256: input.documentSha256,
      role: input.role,
      documentId: input.documentId as string | null | undefined,
    });
  } else if (body.command === "save_report") {
    const report = body.report;
    if (
      !report ||
      typeof report !== "object" ||
      Array.isArray(report) ||
      typeof body.fixtureVersion !== "string"
    )
      return invalid();
    const corpusReport = report as CorpusResult;
    caseId = corpusReport.caseIds?.[0];
    if (typeof caseId !== "string" || !(await activeTestCase(client, caseId)))
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    result = {
      id: await saveCorpusReport(client, {
        ...corpusReport,
        fixtureVersion: body.fixtureVersion,
      }),
    };
  } else return invalid();

  if (body.command !== "results" && caseId) {
    const logged = await logAdminAction({
      action: "ai_corpus_runner_action",
      actor,
      subjectType: "lead",
      subjectId: caseId,
      leadId: caseId,
      metadata: {
        command: body.command,
        ...(typeof body.runId === "string" ? { runId: body.runId } : {}),
      },
    });
    if (!logged)
      return NextResponse.json(
        { error: "audit_unavailable", result },
        { status: 503 },
      );
  }
  return NextResponse.json(result);
}

export async function POST(request: Request) {
  const env: CorpusRunnerEnv = {
    AI_CORPUS_TARGET: readEnv("AI_CORPUS_TARGET"),
    BASE_URL: readEnv("BASE_URL"),
    SUPABASE_URL: readEnv("SUPABASE_URL"),
    AI_CORPUS_RUN_TOKEN: readEnv("AI_CORPUS_RUN_TOKEN"),
    AI_CORPUS_ACTOR_ID: readEnv("AI_CORPUS_ACTOR_ID"),
  };
  const gate = authorizeCorpusRunner(request, env);
  if (!gate.ok)
    return NextResponse.json({ error: gate.code }, { status: gate.status });
  const parsed = await parseBody(request);
  if (
    !parsed ||
    !isCorpusCommand(parsed.body.command) ||
    (parsed.form !== null && parsed.body.command !== "upload")
  )
    return invalid();
  const client = getServiceSupabase();
  if (!client) return unavailable();
  try {
    const actor = await dedicatedActor(client, gate.actorId);
    if (!actor)
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    return await runCommand(client, actor, parsed.body, parsed.form);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "invalid") return invalid();
    if (code === "not_found")
      return NextResponse.json({ error: code }, { status: 404 });
    if (code === "conflict")
      return NextResponse.json({ error: code }, { status: 409 });
    return unavailable();
  }
}
