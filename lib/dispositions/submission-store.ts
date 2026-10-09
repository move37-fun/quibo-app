import type { SupabaseClient } from "@supabase/supabase-js";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { ExclusionReason } from "@/lib/expense-form/exclusion-reason";
import { TRANSACTION_CATEGORIES } from "@/lib/expense-form/transaction-categories";
import {
  appendSubmission,
  readSubmissions,
} from "@/lib/question-submissions/store";
import type {
  Disposition,
  DispositionStore,
  SaveDispositionInput,
} from "./store";

/** Latest per-line decisions from the same append-only JSON history as answers. */
export class SupabaseDispositionStore implements DispositionStore {
  constructor(private readonly client: SupabaseClient) {}

  async listDispositions(
    leadId: string,
  ): Promise<ReadonlyMap<string, Disposition> | null> {
    return (await this.dispositionSnapshot(leadId))?.dispositions ?? null;
  }

  async dispositionSnapshot(leadId: string): Promise<{
    dispositions: ReadonlyMap<string, Disposition>;
    revision: number;
  } | null> {
    const rows = await readSubmissions(this.client, leadId);
    if (rows === null) return null;
    const dispositions = new Map<string, Disposition>();
    let revision = 0;
    for (const row of rows) {
      for (const entry of row.entries) {
        if (entry.type !== "disposition") continue;
        if (
          typeof entry.lineKey !== "string" ||
          typeof entry.merchantKey !== "string" ||
          (entry.category !== null &&
            !TRANSACTION_CATEGORIES.some(
              (category) => category.id === entry.category,
            )) ||
          (entry.exclusionReason !== null &&
            ![
              "declined",
              "never_allowable",
              "personal",
              "place_unknown",
              "cash_withdrawal",
              "claimed_elsewhere",
            ].includes(entry.exclusionReason)) ||
          !Number.isInteger(entry.workUsePercent) ||
          entry.workUsePercent < 0 ||
          entry.workUsePercent > 100 ||
          (entry.decidedBy !== "bulk" && entry.decidedBy !== "line")
        ) {
          console.error("[dispositions] invalid stored decision");
          return null;
        }
        revision = row.seq;
        dispositions.set(entry.lineKey, {
          lineKey: entry.lineKey,
          merchantKey: entry.merchantKey,
          category: entry.category as ExpenseCategoryId | null,
          workUsePercent: entry.workUsePercent,
          exclusionReason: entry.exclusionReason as ExclusionReason | null,
          decidedBy: entry.decidedBy,
          decidedAt: row.submittedAt,
        });
      }
    }
    return { dispositions, revision };
  }

  async saveDispositions(
    inputs: readonly SaveDispositionInput[],
  ): Promise<boolean> {
    if (inputs.length === 0) return true;
    const first = inputs[0];
    if (
      inputs.some(
        (input) =>
          input.leadId !== first.leadId ||
          input.profileId !== first.profileId ||
          input.batchId !== first.batchId ||
          input.returnRevisionId !== first.returnRevisionId,
      ) ||
      new Set(inputs.map((input) => input.lineKey)).size !== inputs.length
    )
      return false;
    return appendSubmission(this.client, {
      leadId: first.leadId,
      profileId: first.profileId,
      taxYear: null,
      source: "transaction",
      ...(first.returnRevisionId
        ? { returnRevisionId: first.returnRevisionId }
        : {}),
      entries: inputs.map((input) => ({
        type: "disposition",
        lineKey: input.lineKey,
        batchId: input.batchId,
        merchantKey: input.merchantKey,
        category: input.category,
        workUsePercent: input.workUsePercent,
        exclusionReason: input.exclusionReason,
        decidedBy: input.decidedBy,
        ruleVersion: input.ruleVersion,
      })),
    });
  }
}
