import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { isBankSourceValidationEnabled } from "@/config/bank-source-validation";
import { logAdminAction } from "@/lib/admin/audit";
import type { Profile } from "@/lib/admin/session";
import { saveCorpusModelResponse } from "@/lib/ai-corpus/store";
import {
  PARSE_MODEL,
  sendCisStatementForParse,
} from "@/lib/anthropic/parse-statement";
import { runCategorize, runParseFile } from "@/lib/bank-statements/pipeline";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import { runBankSourceValidation } from "@/lib/bank-statements/source-validation";
import { recordParsedCisStatement } from "@/lib/cis-documents/parsed-store";
import { listDocumentParseAttempts } from "@/lib/documents/parse-store";
import { readEnv } from "@/lib/env";
import {
  parseCisStatementResponse,
  reconcileCisStatement,
} from "@/lib/statement-parse/cis-statement";
import { assessRunningBalance } from "@/lib/statement-parse/running-balance";
import { resolveTestPromptVersion } from "./prompts";
import type { RequestSnapshot } from "./request-snapshot";
import { sha256Bytes } from "./request-snapshot";
import {
  currentRunContract,
  loadTestRun,
  requireAdminActor,
  TestRunError,
} from "./runs";
import {
  PROMPT_KINDS,
  type TestRunDocument,
  type TestRunRecord,
} from "./types";

type StepResult = {
  kind: "parse" | "verify_bank_source" | "categorize" | "complete";
  documentId?: string;
  batchId?: string;
  outcome:
    | "reconciled"
    | "running_balances_verified"
    | "proposed"
    | "skipped"
    | "failed"
    | "completed";
  code?: string;
};

async function recordCorpusResponse(
  client: SupabaseClient,
  input: {
    runId: string;
    documentId?: string;
    stage: "bank_parse" | "card_parse" | "cis_parse" | "merchant_category";
    rawResponse: string;
  },
): Promise<boolean> {
  try {
    await saveCorpusModelResponse(client, input);
    return true;
  } catch {
    return false;
  }
}

function manifestIsValid(run: TestRunRecord): boolean {
  const seen = new Set<string>();
  return (
    run.manifest.length > 0 &&
    run.manifest.length <= 100 &&
    run.manifest.every((file) => {
      if (
        !file ||
        !file.documentId ||
        seen.has(file.documentId) ||
        !file.batchId ||
        !/^[0-9a-f]{64}$/.test(file.sha256) ||
        !file.storagePath ||
        file.mimeType !== "application/pdf" ||
        !file.storagePath.startsWith(`test/${run.testLeadId}/`) ||
        !["bank", "credit_card", "cis"].includes(file.documentType) ||
        (file.documentType === "cis"
          ? file.storageBucket !== "cis-statements"
          : file.storageBucket !== "bank-statements")
      )
        return false;
      seen.add(file.documentId);
      return true;
    })
  );
}

async function requireCurrentContract(run: TestRunRecord) {
  const current = await currentRunContract();
  for (const kind of PROMPT_KINDS) {
    const pinned = run.settingsSnapshot[kind];
    const active = current.settings[kind];
    // JSONB does not preserve object key order; compare the actual contract fields.
    if (
      !pinned ||
      pinned.model !== active.model ||
      pinned.maxTokens !== active.maxTokens ||
      pinned.effort !== active.effort ||
      pinned.thinking !== active.thinking ||
      run.schemaHashes[kind] !== current.schemaHashes[kind]
    )
      throw new TestRunError("conflict");
  }
}

async function appendSnapshot(
  client: SupabaseClient,
  runId: string,
  token: string,
  identity: { documentId?: string; batchId: string },
  snapshot: RequestSnapshot,
): Promise<boolean> {
  const { data, error } = await client.rpc("append_admin_ai_test_snapshot", {
    p_run_id: runId,
    p_token: token,
    p_snapshot: { ...snapshot, ...identity },
  });
  return !error && data === true;
}

async function finishStep(
  client: SupabaseClient,
  runId: string,
  token: string,
  result: StepResult,
  status: "running" | "completed" | "failed" = "running",
) {
  const { data, error } = await client.rpc("finish_admin_ai_test_step", {
    p_run_id: runId,
    p_token: token,
    p_result: result,
    p_status: status,
  });
  if (error || data !== true) throw new TestRunError("unavailable");
  return { runId, status, step: result };
}

async function verifyCisDocument(
  client: SupabaseClient,
  file: TestRunDocument,
  leadId: string,
): Promise<boolean> {
  const { data, error } = await client
    .from("documents")
    .select(
      "id,lead_id,batch_id,document_type,storage_bucket,storage_path,sha256,mime_type,file_index,removed_at",
    )
    .eq("id", file.documentId)
    .maybeSingle();
  return (
    !error &&
    !!data &&
    data.removed_at === null &&
    data.lead_id === leadId &&
    data.batch_id === file.batchId &&
    data.document_type === "cis" &&
    data.storage_bucket === "cis-statements" &&
    data.storage_path === file.storagePath &&
    data.mime_type === file.mimeType &&
    data.sha256 === file.sha256 &&
    data.file_index === file.fileIndex
  );
}

async function parseCisTestDocument(
  client: SupabaseClient,
  run: TestRunRecord,
  token: string,
  file: TestRunDocument,
  actor: Profile,
): Promise<StepResult> {
  const base: StepResult = {
    kind: "parse",
    documentId: file.documentId,
    batchId: file.batchId,
    outcome: "failed",
  };
  if (!AI_PARSE_ENABLED) return { ...base, code: "disabled" };
  if (!(await verifyCisDocument(client, file, run.testLeadId)))
    return { ...base, code: "manifest_changed" };
  const apiKey = readEnv("ANTHROPIC_API_KEY");
  if (!apiKey) return { ...base, code: "not_configured" };
  const promptVersion = await resolveTestPromptVersion("cis_parse", run.id);
  if (!promptVersion) return { ...base, code: "prompt_unavailable" };
  const failedAttempt = async (
    code: string,
    usage: { inputTokens: number; outputTokens: number } | null = null,
  ): Promise<StepResult> => {
    const stored = await recordParsedCisStatement({
      documentId: file.batchId,
      leadId: run.testLeadId,
      filePath: file.storagePath,
      testRunId: run.id,
      promptText: promptVersion.text,
      outcome: "failed",
      reconCode: code,
      detail: "The document could not be checked.",
      parsed: null,
      model: PARSE_MODEL,
      usage,
    });
    return { ...base, code: stored ? code : "persistence_failed" };
  };
  const { data: signed, error: signError } = await client.storage
    .from("cis-statements")
    .createSignedUrl(file.storagePath, 600);
  if (signError || !signed?.signedUrl)
    return { ...base, code: "file_unavailable" };
  let response: Response;
  try {
    response = await fetch(signed.signedUrl);
  } catch {
    return { ...base, code: "file_unavailable" };
  }
  if (!response.ok) return { ...base, code: "file_unavailable" };
  const bytes = new Uint8Array(await response.arrayBuffer());
  if ((await sha256Bytes(bytes)) !== file.sha256)
    return { ...base, code: "manifest_changed" };
  const mime = file.mimeType;
  const audited = await logAdminAction({
    action: "statements_parsed",
    actor,
    subjectType: "file",
    subjectId: file.documentId,
    leadId: run.testLeadId,
    metadata: {
      bytes: bytes.byteLength,
      mime,
      model: PARSE_MODEL,
      testRunId: run.id,
    },
  });
  if (!audited) return { ...base, code: "audit_unavailable" };
  const sent = await sendCisStatementForParse({
    costContext: {
      leadId: run.testLeadId,
      documentId: file.documentId,
      batchId: file.batchId,
      testRunId: run.id,
    },
    bytes,
    mime,
    apiKey,
    promptVersion,
    document: {
      id: file.documentId,
      name: file.name,
      mime,
      sizeBytes: bytes.byteLength,
      sha256: file.sha256,
    },
    onRequestPrepared: (snapshot) =>
      appendSnapshot(
        client,
        run.id,
        token,
        { documentId: file.documentId, batchId: file.batchId },
        snapshot,
      ),
  });
  if (!sent.ok) return failedAttempt("transport_failed");
  if (
    !(await recordCorpusResponse(client, {
      runId: run.id,
      documentId: file.documentId,
      stage: "cis_parse",
      rawResponse: sent.text,
    }))
  )
    return failedAttempt("evidence_failed", sent.usage);
  const parsed = parseCisStatementResponse(sent.text);
  if (!parsed.ok) return failedAttempt("invalid_response", sent.usage);
  const reconciled = reconcileCisStatement(parsed.value);
  const first =
    reconciled.status === "unreconciled" ? reconciled.issues[0] : null;
  const stored = await recordParsedCisStatement({
    documentId: file.batchId,
    leadId: run.testLeadId,
    filePath: file.storagePath,
    testRunId: run.id,
    promptText: promptVersion.text,
    outcome: reconciled.status === "unreconciled" ? "failed" : "reconciled",
    reconCode: first?.code ?? null,
    detail: first?.detail ?? null,
    parsed: reconciled.statement,
    model: PARSE_MODEL,
    usage: sent.usage,
  });
  if (!stored) return { ...base, code: "persistence_failed" };
  return reconciled.status === "unreconciled"
    ? { ...base, code: first?.code ?? "unreconciled" }
    : { ...base, outcome: "reconciled" };
}

/** One leased step per call keeps long model requests resumable and run-scoped. */
export async function advanceTestRun(
  client: SupabaseClient,
  runId: string,
  actor: Profile,
) {
  requireAdminActor(actor);
  const initial = await loadTestRun(client, runId);
  if (initial.status === "completed" || initial.status === "failed")
    return { runId, status: initial.status, step: null };
  if (!manifestIsValid(initial)) throw new TestRunError("unavailable");
  const token = crypto.randomUUID();
  const { data: claimed, error: claimError } = await client.rpc(
    "claim_admin_ai_test_step",
    {
      p_run_id: runId,
      p_token: token,
    },
  );
  if (claimError)
    throw new TestRunError(
      claimError.code === "23514" ? "conflict" : "unavailable",
    );
  if (claimed !== true) throw new TestRunError("conflict");
  try {
    const run = await loadTestRun(client, runId);
    try {
      await requireCurrentContract(run);
    } catch (error) {
      if (!(error instanceof TestRunError) || error.code !== "conflict")
        throw error;
      // A deployment may change code-owned settings/schema. Preserve old evidence,
      // retire the incompatible run under its lease, and let staff rerun the case.
      return finishStep(
        client,
        runId,
        token,
        {
          kind: "complete",
          outcome: "failed",
          code: "contract_changed",
        },
        "failed",
      );
    }

    for (const file of run.manifest) {
      if (
        run.stepResults.some(
          (result) =>
            result.kind === "parse" && result.documentId === file.documentId,
        )
      )
        continue;
      // An earlier worker may have saved the attempt then crashed before releasing
      // its lease. The run ID, never latest-for-document, determines what to resume.
      const attempts = await listDocumentParseAttempts(
        {
          documentId: file.documentId,
          testRunId: run.id,
        },
        client,
      );
      if (attempts.length) {
        const latest = attempts[attempts.length - 1];
        return finishStep(client, runId, token, {
          kind: "parse",
          documentId: file.documentId,
          batchId: file.batchId,
          outcome: latest.outcome === "reconciled" ? "reconciled" : "failed",
          code: latest.reconCode ?? undefined,
        });
      }
      if (file.documentType === "cis") {
        const result = await parseCisTestDocument(
          client,
          run,
          token,
          file,
          actor,
        );
        return finishStep(client, runId, token, result);
      }
      const result = await runParseFile({
        batchId: file.batchId,
        index: file.fileIndex,
        force: true,
        actor,
        testRun: {
          id: run.id,
          expectedDocument: {
            id: file.documentId,
            sha256: file.sha256,
            path: file.storagePath,
            mimeType: file.mimeType,
            sourceType: file.documentType,
          },
          getSignedUrl: async (path) => {
            const { data, error } = await client.storage
              .from("bank-statements")
              .createSignedUrl(path, 600);
            return error ? null : (data?.signedUrl ?? null);
          },
          onRequestPrepared: (snapshot) =>
            appendSnapshot(
              client,
              run.id,
              token,
              { documentId: file.documentId, batchId: file.batchId },
              snapshot,
            ),
          onModelResponse: (rawResponse) =>
            recordCorpusResponse(client, {
              runId: run.id,
              documentId: file.documentId,
              stage:
                file.documentType === "credit_card"
                  ? "card_parse"
                  : "bank_parse",
              rawResponse,
            }),
        },
      });
      if (result.kind === "refused")
        return finishStep(client, runId, token, {
          kind: "parse",
          documentId: file.documentId,
          batchId: file.batchId,
          outcome: "failed",
          code: result.code,
        });
      return finishStep(client, runId, token, {
        kind: "parse",
        documentId: file.documentId,
        batchId: file.batchId,
        outcome:
          result.report.outcome === "reconciled" && result.report.stored
            ? "reconciled"
            : "failed",
        code: !result.report.stored
          ? "persistence_failed"
          : (result.report.reconCode ?? undefined),
      });
    }

    if (isBankSourceValidationEnabled()) {
      for (const file of run.manifest) {
        if (
          file.documentType !== "bank" ||
          run.stepResults.some(
            (step) =>
              step.kind === "verify_bank_source" &&
              step.documentId === file.documentId,
          )
        )
          continue;
        const attempts = await listDocumentParseAttempts(
          { documentId: file.documentId, testRunId: run.id },
          client,
        );
        const latest = attempts.at(-1);
        if (
          latest?.outcome === "reconciled" ||
          assessRunningBalance(latest?.parsed).kind !== "candidate"
        )
          continue;
        const result = await runBankSourceValidation({
          batchId: file.batchId,
          index: file.fileIndex,
          testRunId: run.id,
        });
        if (result.kind !== "verified" && result.kind !== "rejected")
          throw new TestRunError("unavailable");
        return finishStep(client, runId, token, {
          kind: "verify_bank_source",
          documentId: file.documentId,
          batchId: file.batchId,
          outcome:
            result.kind === "verified" ? "running_balances_verified" : "failed",
          ...(result.kind === "rejected" ? { code: result.reason } : {}),
        });
      }
    }

    const bankBatchIds = [
      ...new Set(
        run.manifest
          .filter((file) => file.documentType !== "cis")
          .map((file) => file.batchId),
      ),
    ];
    for (const batchId of bankBatchIds) {
      if (
        run.stepResults.some(
          (result) =>
            result.kind === "categorize" && result.batchId === batchId,
        )
      )
        continue;
      const existing = await getProposalsForBatch(batchId, run.id);
      if (existing === null) throw new TestRunError("unavailable");
      if (existing.length)
        return finishStep(client, runId, token, {
          kind: "categorize",
          batchId,
          outcome: "proposed",
        });
      const expectedDocumentIds = run.manifest
        .filter((file) => file.batchId === batchId)
        .map((file) => file.documentId);
      const result = await runCategorize({
        batchId,
        force: false,
        actor,
        testRun: {
          id: run.id,
          expectedDocumentIds,
          onRequestPrepared: (snapshot) =>
            appendSnapshot(client, run.id, token, { batchId }, snapshot),
          onModelResponse: (rawResponse) =>
            recordCorpusResponse(client, {
              runId: run.id,
              stage: "merchant_category",
              rawResponse,
            }),
        },
      });
      if (result.kind === "ok")
        return finishStep(client, runId, token, {
          kind: "categorize",
          batchId,
          outcome: result.report.stored ? "proposed" : "failed",
          code: result.report.stored ? undefined : "persistence_failed",
        });
      const skipped = [
        "batch_incomplete",
        "batch_unchained",
        "batch_period_unreadable",
        "no_money_out",
      ].includes(result.code);
      return finishStep(client, runId, token, {
        kind: "categorize",
        batchId,
        outcome: skipped ? "skipped" : "failed",
        code: result.code,
      });
    }

    const failed = run.stepResults.some(
      (result) =>
        result.outcome === "failed" &&
        !(
          isBankSourceValidationEnabled() &&
          result.kind === "parse" &&
          run.stepResults.some(
            (step) =>
              step.kind === "verify_bank_source" &&
              step.documentId === result.documentId &&
              step.outcome === "running_balances_verified",
          )
        ),
    );
    return finishStep(
      client,
      runId,
      token,
      {
        kind: "complete",
        outcome: failed ? "failed" : "completed",
      },
      failed ? "failed" : "completed",
    );
  } catch (error) {
    try {
      await client.rpc("release_admin_ai_test_step", {
        p_run_id: runId,
        p_token: token,
      });
    } catch {
      /* The original error is the actionable one. Lease expires if DB is down. */
    }
    throw error;
  }
}
