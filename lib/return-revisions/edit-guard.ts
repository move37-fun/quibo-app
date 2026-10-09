import "server-only";
import { RETURN_REVISIONS_ENABLED } from "@/config/return-revisions";
import { getPaymentStore, type PaymentStore } from "@/lib/billing/store";
import { getLeadStore } from "@/lib/leads/store";
import { resolvePaidPurchase } from "./purchase";
import { getRevisionStore, type RevisionStore } from "./store";
import type { PaidReturnPurchase, RevisionFailure } from "./types";
export interface EditOwner {
  leadId: string;
  taxYear?: string | null;
}
export interface EditDependencies {
  enabled: boolean;
  payments: Pick<PaymentStore, "successfulPaymentForLead">;
  store: RevisionStore;
  purchase(
    leadId: string,
    taxYear: string,
  ): Promise<PaidReturnPurchase | RevisionFailure>;
}
export type RevisionEditResult =
  | { kind: "unpaid" }
  | { kind: "draft"; draftId: string }
  | RevisionFailure;
/** Called after ownership and before any answer, disposition or vehicle mutation. */
export async function authorizeRevisionEdit(
  owner: EditOwner,
  revisionId?: string,
  deps: EditDependencies = {
    enabled: RETURN_REVISIONS_ENABLED,
    payments: getPaymentStore(),
    store: getRevisionStore(),
    purchase: resolvePaidPurchase,
  },
): Promise<RevisionEditResult> {
  if (!deps.enabled)
    return revisionId
      ? { kind: "error", code: "revision_required" }
      : { kind: "unpaid" };
  try {
    const paid = await deps.payments.successfulPaymentForLead(owner.leadId);
    if (!paid)
      return revisionId
        ? { kind: "error", code: "revision_required" }
        : { kind: "unpaid" };
    if (!revisionId) return { kind: "error", code: "revision_required" };
    const taxYear =
      owner.taxYear ?? (await getLeadStore().taxYearFor(owner.leadId));
    if (!taxYear) return { kind: "error", code: "purchase_unavailable" };
    const purchase = await deps.purchase(owner.leadId, taxYear);
    if ("kind" in purchase) return purchase;
    const revision = await deps.store.getRevision(revisionId, owner.leadId);
    if (revision === "unavailable")
      return { kind: "error", code: "unavailable" };
    if (!revision || revision.purchaseId !== purchase.id)
      return { kind: "error", code: "not_found" };
    if (revision.status !== "draft")
      return { kind: "error", code: "revision_required" };
    return { kind: "draft", draftId: revision.id };
  } catch {
    return { kind: "error", code: "unavailable" };
  }
}
