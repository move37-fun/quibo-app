import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { StatementSourceType } from "@/lib/uploads/files";

export interface HeldFileDecision {
  leadId: string;
  batchId: string;
  fileIndex: number;
  filePath: string;
  sourceType: StatementSourceType;
  decidedAt: string;
}

export async function listHeldFileDecisions(
  batchId: string,
): Promise<readonly HeldFileDecision[] | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return null;
    const { data, error } = await svc
      .from("statement_file_decisions")
      .select(
        "lead_id, batch_id, file_index, file_path, source_type, decided_at",
      )
      .eq("batch_id", batchId)
      .eq("action", "hold")
      .order("decided_at", { ascending: true });
    if (error) {
      console.error("[statement-hold] decision read failed", error.message);
      return null;
    }
    return (data ?? []).map((row) => ({
      leadId: row.lead_id,
      batchId: row.batch_id,
      fileIndex: row.file_index,
      filePath: row.file_path,
      sourceType: row.source_type as StatementSourceType,
      decidedAt: row.decided_at,
    }));
  } catch (error) {
    console.error(
      "[statement-hold] unexpected decision read failure",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

export async function recordHeldFile(
  decision: Omit<HeldFileDecision, "decidedAt">,
): Promise<boolean> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return false;
    const { error } = await svc.from("statement_file_decisions").upsert(
      {
        lead_id: decision.leadId,
        batch_id: decision.batchId,
        file_index: decision.fileIndex,
        file_path: decision.filePath,
        source_type: decision.sourceType,
        action: "hold",
      },
      { onConflict: "batch_id,file_index,action", ignoreDuplicates: true },
    );
    if (error) {
      console.error("[statement-hold] decision insert failed", error.message);
      return false;
    }
    return true;
  } catch (error) {
    console.error(
      "[statement-hold] unexpected decision insert failure",
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}

export async function recordStatementReviewComplete(
  leadId: string,
): Promise<boolean> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return false;
    const { error } = await svc
      .from("statement_review_completions")
      .upsert(
        { lead_id: leadId },
        { onConflict: "lead_id", ignoreDuplicates: true },
      );
    if (error) {
      console.error("[statement-hold] completion insert failed", error.message);
      return false;
    }
    return true;
  } catch (error) {
    console.error(
      "[statement-hold] unexpected completion insert failure",
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}
