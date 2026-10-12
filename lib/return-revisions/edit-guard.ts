import "server-only";
import { getPaymentStore, type PaymentStore } from "@/lib/billing/store";
import type { RevisionFailure } from "./types";
export interface EditOwner {
  leadId: string;
  taxYear?: string | null;
}
export interface EditDependencies {
  payments: Pick<PaymentStore, "successfulPaymentForLead">;
}
export type RevisionEditResult =
  | { kind: "unpaid" }
  | { kind: "draft"; draftId: string }
  | RevisionFailure;
/** Paid forms can only be changed through support, including existing draft selectors. */
export async function authorizeRevisionEdit(
  owner: EditOwner,
  revisionId?: string,
  deps: EditDependencies = {
    payments: getPaymentStore(),
  },
): Promise<RevisionEditResult> {
  try {
    const paid = await deps.payments.successfulPaymentForLead(owner.leadId);
    if (!paid)
      return revisionId
        ? { kind: "error", code: "revision_required" }
        : { kind: "unpaid" };
    return { kind: "error", code: "contact_support" };
  } catch {
    return { kind: "error", code: "unavailable" };
  }
}
