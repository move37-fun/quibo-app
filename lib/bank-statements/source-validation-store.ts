import "server-only";
import { z } from "zod";
import { isBankSourceValidationEnabled } from "@/config/bank-source-validation";
import { BANK_SOURCE_VALIDATOR_VERSION } from "@/lib/statement-parse/running-balance";
import { getServiceSupabase } from "@/lib/supabase/server";
import {
  type BankValidationResult,
  type BankValidationSnapshot,
  bankValidationResultSchema,
  bankValidationSnapshotSchema,
  currentBankValidationSchema,
} from "./source-validation-types";

async function rpc(
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const service = getServiceSupabase();
  if (!service) throw new Error("Bank source store unavailable");
  const { data, error } = await service.rpc(name, args);
  if (error) throw new Error("Bank source operation unavailable");
  return data;
}

export async function getBankValidationSnapshot(
  batchId: string,
  documentId: string,
  testRunId?: string,
): Promise<BankValidationSnapshot | null> {
  try {
    const parsed = bankValidationSnapshotSchema.safeParse(
      await rpc("bank_source_snapshot", {
        p_batch_id: batchId,
        p_document_id: documentId,
        p_test_run_id: testRunId ?? null,
        p_version: BANK_SOURCE_VALIDATOR_VERSION,
      }),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const lifecycle = z.union([
  bankValidationResultSchema,
  z.object({
    kind: z.literal("claimed"),
    id: z.uuid(),
    snapshot: bankValidationSnapshotSchema,
  }),
  z.object({ kind: z.literal("busy") }),
  z.object({ kind: z.literal("stale") }),
  z.object({ kind: z.literal("unavailable") }),
  z.object({ kind: z.literal("retry") }),
]);
export async function beginBankSourceValidation(
  snapshot: BankValidationSnapshot,
) {
  try {
    return lifecycle.parse(
      await rpc("begin_bank_source_validation", { p_snapshot: snapshot }),
    );
  } catch {
    return { kind: "unavailable" as const };
  }
}
export async function finishBankSourceValidation(
  id: string,
  result: BankValidationResult | { kind: "transient" },
) {
  try {
    return lifecycle.parse(
      await rpc("finish_bank_source_validation", {
        p_attempt_id: id,
        p_result: result,
      }),
    );
  } catch {
    return { kind: "unavailable" as const };
  }
}

/** Closed flags never query the new schema. An unavailable read is never empty evidence. */
export async function getCurrentBankValidations(
  batchId: string,
  testRunId?: string,
) {
  if (!isBankSourceValidationEnabled()) return [];
  try {
    const result = z
      .object({
        kind: z.literal("available"),
        validations: z.array(currentBankValidationSchema),
      })
      .parse(
        await rpc("get_current_bank_source_validations", {
          p_batch_id: batchId,
          p_test_run_id: testRunId ?? null,
          p_version: BANK_SOURCE_VALIDATOR_VERSION,
        }),
      );
    return result.validations;
  } catch {
    return null;
  }
}

/** Read before assembling a return; the insert compares these under the lead lock. */
export async function getLeadBankSourceValidationIds(
  leadId: string,
): Promise<string[] | null | undefined> {
  if (!isBankSourceValidationEnabled()) return undefined;
  try {
    return z.array(z.uuid()).parse(
      await rpc("current_lead_bank_source_validation_ids", {
        p_lead_id: leadId,
      }),
    );
  } catch {
    return null;
  }
}
