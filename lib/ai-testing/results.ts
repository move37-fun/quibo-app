import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Profile } from "@/lib/admin/session";
import { getCurrentBankValidations } from "@/lib/bank-statements/source-validation-store";
import type { BankValidationResult } from "@/lib/bank-statements/source-validation-types";
import { bankSourceRowsDigest } from "@/lib/statement-parse/bank-source-digest";
import { assessRunningBalance } from "@/lib/statement-parse/running-balance";
import type { ParsedBankStatement } from "@/lib/statement-parse/types";
import { loadTestRun, requireAdminActor, TestRunError } from "./runs";
import type { TestRunDocument } from "./types";

export interface TestFileResult {
  document: TestRunDocument;
  outcome: "reconciled" | "running_balances_verified" | "failed" | "pending";
  validationMode?: "running_balances" | "source_rejected";
  sourceVerification?: BankValidationResult;
  code: string | null;
  parsed: unknown;
  promptSha256: string | null;
  schemaSha256: string | null;
  attempts: number;
}

export interface TestProposalResult {
  id: string;
  batchId: string;
  merchantKey: string;
  outcome: string;
  category: string | null;
  confidence: string | null;
  reason: string | null;
  personalReason: string | null;
  matched: string | null;
  modelCategory: string | null;
  modelConfidence: string | null;
  modelReason: string | null;
  modelPersonalReason: string | null;
  codeOverride: string | null;
  proposedBy: string | null;
}

/** Admin-only projection; no latest-for-case or latest-for-batch fallback. */
export async function loadRunResults(
  client: SupabaseClient,
  runId: string,
  actor: Profile,
) {
  requireAdminActor(actor);
  const run = await loadTestRun(client, runId);
  const documentIds = run.manifest.map((file) => file.documentId);
  const batchIds = [...new Set(run.manifest.map((file) => file.batchId))];
  if (!documentIds.length || !batchIds.length)
    throw new TestRunError("unavailable");
  const [attemptResult, proposalResult] = await Promise.all([
    client
      .from("document_parse_attempts")
      .select(
        "id,document_id,outcome,recon_code,parsed,prompt_sha256,schema_sha256,parsed_at",
      )
      .eq("test_run_id", runId)
      .in("document_id", documentIds)
      .order("parsed_at", { ascending: true })
      .order("id", { ascending: true }),
    client
      .from("categorize_proposals")
      .select(
        "id,batch_id,merchant_key,outcome,category,confidence,reason,personal_reason,matched,model_category,model_confidence,model_reason,model_personal_reason,code_override,proposed_by,proposed_at",
      )
      .eq("test_run_id", runId)
      .in("batch_id", batchIds)
      .order("proposed_at", { ascending: true })
      .order("id", { ascending: true }),
  ]);
  if (attemptResult.error || proposalResult.error)
    throw new TestRunError("unavailable");
  const grouped = new Map<string, Record<string, unknown>[]>();
  for (const row of attemptResult.data ?? []) {
    const rows = grouped.get(row.document_id) ?? [];
    rows.push(row);
    grouped.set(row.document_id, rows);
  }
  const validationGroups = await Promise.all(
    batchIds.map((batchId) => getCurrentBankValidations(batchId, run.id)),
  );
  if (validationGroups.some((group) => group === null))
    throw new TestRunError("unavailable");
  const validations = validationGroups.flatMap((group) => group ?? []);
  const files: TestFileResult[] = await Promise.all(
    run.manifest.map(async (document) => {
      const attempts = grouped.get(document.documentId) ?? [];
      const latest = attempts[attempts.length - 1];
      const step = [...run.stepResults]
        .reverse()
        .find(
          (result) =>
            result.kind === "parse" &&
            result.documentId === document.documentId,
        );
      const source = validations.find(
        (v) =>
          v.snapshot.documentId === document.documentId &&
          v.snapshot.attemptId === latest?.id &&
          v.snapshot.sha256 === document.sha256,
      )?.result;
      const verified =
        latest !== undefined &&
        source?.kind === "verified" &&
        assessRunningBalance(latest?.parsed).kind === "candidate" &&
        (await bankSourceRowsDigest(
          (latest.parsed as ParsedBankStatement).transactions,
        )) === source.evidence.orderedRowsDigest;
      return {
        ...(verified
          ? {
              validationMode: "running_balances" as const,
              sourceVerification: source,
            }
          : source?.kind === "rejected"
            ? {
                validationMode: "source_rejected" as const,
                sourceVerification: source,
              }
            : {}),
        document,
        outcome: verified
          ? "running_balances_verified"
          : latest?.outcome === "reconciled"
            ? "reconciled"
            : latest || step?.outcome === "failed"
              ? "failed"
              : "pending",
        code: verified
          ? null
          : source?.kind === "rejected"
            ? source.reason
            : typeof latest?.recon_code === "string"
              ? latest.recon_code
              : typeof step?.code === "string"
                ? step.code
                : null,
        parsed: latest?.parsed ?? null,
        promptSha256:
          typeof latest?.prompt_sha256 === "string"
            ? latest.prompt_sha256
            : null,
        schemaSha256:
          typeof latest?.schema_sha256 === "string"
            ? latest.schema_sha256
            : null,
        attempts: attempts.length,
      };
    }),
  );
  const proposals: TestProposalResult[] = (proposalResult.data ?? []).map(
    (row) => ({
      id: row.id,
      batchId: row.batch_id,
      merchantKey: row.merchant_key,
      outcome: row.outcome,
      category: row.category,
      confidence: row.confidence,
      reason: row.reason,
      personalReason: row.personal_reason,
      matched: row.matched,
      modelCategory: row.model_category,
      modelConfidence: row.model_confidence,
      modelReason: row.model_reason,
      modelPersonalReason: row.model_personal_reason,
      codeOverride: row.code_override,
      proposedBy: row.proposed_by,
    }),
  );
  return { run, files, proposals };
}

export async function updateRunNote(
  client: SupabaseClient,
  runId: string,
  note: string,
  actor: Profile,
): Promise<void> {
  requireAdminActor(actor);
  if (typeof note !== "string" || note.length > 1000)
    throw new TestRunError("invalid");
  await loadTestRun(client, runId);
  const { error } = await client
    .from("ai_test_runs")
    .update({ note: note.trim() || null })
    .eq("id", runId);
  if (error) throw new TestRunError("unavailable");
}
