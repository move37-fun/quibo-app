import type { BankStatementStore } from "@/lib/bank-statements/store";

type StatementPresenceStore = Pick<
  BankStatementStore,
  "listBatchIdsForLead" | "getBatch"
>;

/**
 * Whether stored statement metadata proves that this case has at least one bank file.
 * A generic batch count is insufficient because the same table also holds card-only
 * batches. Files written before `sourceType` existed are bank files by contract.
 */
export async function hasPersistedBankStatements(
  store: StatementPresenceStore,
  leadId: string,
): Promise<boolean> {
  const ids = await store.listBatchIdsForLead(leadId);
  if (!ids) return false;

  const batches = await Promise.all(ids.map((id) => store.getBatch(id)));
  return batches.some((batch) =>
    batch?.files.some((file) => (file.sourceType ?? "bank") === "bank"),
  );
}
