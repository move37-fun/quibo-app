import "server-only";
import { isAutoPipelineEnabled } from "@/config/auto-pipeline";
import { isBankSourceValidationEnabled } from "@/config/bank-source-validation";
import { getServiceSupabase } from "@/lib/supabase/server";
import { summarizeParsedFiles } from "./parsed-status";
import { getParsedStatementsForBatch } from "./parsed-store";
import { kickOffStatementPipeline } from "./pipeline-kickoff";
import { getBankValidationSnapshot } from "./source-validation-store";
import type { BankValidationSnapshot } from "./source-validation-types";
import { getBankStatementStore } from "./store";

export async function resumeBankSourceValidation(input: {
  batchId: string;
  actorId: string;
}): Promise<{ kind: "queued" | "refused" | "unavailable" }> {
  if (!isAutoPipelineEnabled() || !isBankSourceValidationEnabled())
    return { kind: "refused" };
  try {
    const read = await getBankStatementStore().readBatch(input.batchId);
    const rows = await getParsedStatementsForBatch(input.batchId);
    if (read.kind !== "found" || rows === null) return { kind: "unavailable" };
    const statuses = summarizeParsedFiles(
      read.batch.files.map((f) => f.path ?? null),
      rows,
    );
    if (
      statuses.some((s) => s.kind === "unparsed") ||
      !statuses.some((s) => s.kind === "source_verification_pending")
    )
      return { kind: "refused" };
    const snapshots: BankValidationSnapshot[] = [];
    for (const [index, status] of statuses.entries()) {
      if (status.kind !== "source_verification_pending") continue;
      const id = read.batch.files[index]?.id;
      const snapshot = id
        ? await getBankValidationSnapshot(input.batchId, id)
        : null;
      if (!snapshot) return { kind: "unavailable" };
      snapshots.push(snapshot);
    }
    const service = getServiceSupabase();
    if (!service) return { kind: "unavailable" };
    const { data, error } = await service.rpc("resume_bank_source_validation", {
      p_batch_id: input.batchId,
      p_snapshots: snapshots,
      p_actor_id: input.actorId,
    });
    if (error || !data) return { kind: "unavailable" };
    if (data.kind !== "queued") return { kind: "refused" };
    // The durable queue remains due if dispatch fails; its normal sweep recovers.
    await kickOffStatementPipeline(input.batchId);
    return { kind: "queued" };
  } catch {
    return { kind: "unavailable" };
  }
}
