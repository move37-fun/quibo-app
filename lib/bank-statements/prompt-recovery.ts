import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import {
  type BankPromptRecoveryInput,
  bankPromptRecoveryResult,
  bankPromptRecoveryReview,
} from "./prompt-recovery-types";

export type BankParseExecution = {
  id: string;
  generation: number;
  promptVersionId: string;
  promptSha256: string;
};

/** Missing identity or schema withholds a live bank transmission. */
export async function beginBankParseExecution(input: {
  batchId: string;
  documentId?: string;
  sha256?: string | null;
}): Promise<BankParseExecution | null> {
  if (!input.documentId || !input.sha256) return null;
  try {
    const service = getServiceSupabase();
    if (!service) return null;
    const { data, error } = await service.rpc("begin_bank_parse_execution", {
      p_batch_id: input.batchId,
      p_document_id: input.documentId,
      p_sha256: input.sha256,
    });
    if (
      error ||
      !data ||
      typeof data.id !== "string" ||
      !Number.isInteger(data.generation) ||
      data.generation < 0 ||
      typeof data.promptVersionId !== "string" ||
      !/^[a-f0-9]{64}$/.test(data.promptSha256)
    )
      return null;
    return data as BankParseExecution;
  } catch {
    return null;
  }
}

/** SQL keeps uncertain or unpersisted work unfinished; never infer completion from time. */
export async function finishBankParseExecution(id: string): Promise<boolean> {
  try {
    const service = getServiceSupabase();
    if (!service) return false;
    const { data, error } = await service.rpc("finish_bank_parse_execution", {
      p_execution_id: id,
    });
    return !error && data?.kind === "finished";
  } catch {
    return false;
  }
}

export async function reviewBankPromptRecovery(batchId: string) {
  try {
    const service = getServiceSupabase();
    if (!service) return null;
    const { data, error } = await service.rpc(
      "review_failed_bank_prompt_recovery",
      { p_batch_id: batchId },
    );
    const result = bankPromptRecoveryReview.safeParse(data);
    return error || !result.success ? null : result.data;
  } catch {
    return null;
  }
}

export async function recoverBankPrompt(
  input: BankPromptRecoveryInput & { batchId: string; actorId: string },
) {
  try {
    const service = getServiceSupabase();
    if (!service) return null;
    const { data, error } = await service.rpc("recover_failed_bank_prompt", {
      p_batch_id: input.batchId,
      p_expected_old: input.oldPromptId,
      p_expected_new: input.newPromptId,
      p_manifest: input.manifest,
      p_actor_id: input.actorId,
      p_reason: input.reason,
    });
    const result = bankPromptRecoveryResult.safeParse(data);
    return error || !result.success ? null : result.data;
  } catch {
    return null;
  }
}
