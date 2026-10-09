import "server-only";
import { RETURN_REVISIONS_ENABLED } from "@/config/return-revisions";
import type { PaymentStore } from "@/lib/billing/store";
import { getPaymentStore } from "@/lib/billing/store";
import type {
  AuthorizationRecord,
  AuthorizationStore,
} from "@/lib/recompute/authorization-store";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
export interface OriginalDependencies {
  payments: PaymentStore;
  authorizations: AuthorizationStore;
  enabled: boolean;
}
export async function readOriginalPaidReturn(
  leadId: string,
  deps: OriginalDependencies = {
    payments: getPaymentStore(),
    authorizations: getAuthorizationStore(),
    enabled: RETURN_REVISIONS_ENABLED,
  },
): Promise<AuthorizationRecord | null | "unavailable"> {
  if (!deps.enabled) return null;
  try {
    const payment = await deps.payments.successfulPaymentForLead(leadId);
    if (!payment) return null;
    const id = await deps.payments.authorizationForPayment(payment.id, leadId);
    // A missing column on an older deployment must retain the original reader.
    if (id === null || id === "unavailable") return null;
    return (await deps.authorizations.recordById(id, leadId)) ?? "unavailable";
  } catch {
    return "unavailable";
  }
}
