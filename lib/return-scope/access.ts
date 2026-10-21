import "server-only";
import { resolvePaymentReceiptPurchase } from "@/lib/billing/payment-receipt-store";
import { getPaymentStore } from "@/lib/billing/store";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { resolveCaseRequest } from "@/lib/upload/resolve-case-request";
import type { ScopeAnswerContext } from "./store";
import type { ReturnScopeProof } from "./types";

/** Narrow receipt permission: record/read this purchase's scope evidence only. */
export async function resolveScopeAccess(
  proof: ReturnScopeProof,
): Promise<ScopeAnswerContext | Response | null> {
  if (proof.kind === "receipt") {
    const purchase = await resolvePaymentReceiptPurchase(proof.token);
    return purchase
      ? {
          leadId: purchase.leadId,
          authorizationId: purchase.original.id,
          taxYear: purchase.original.figures.taxYear,
          profileId: null,
          actorKind: "receipt",
        }
      : null;
  }
  const owner = await resolveCaseRequest({ ownership: proof });
  if (owner instanceof Response || !owner) return owner;
  const payments = getPaymentStore();
  const payment = await payments.successfulPaymentForLead(owner.leadId);
  if (
    !payment ||
    payment.leadId !== owner.leadId ||
    payment.status !== "succeeded" ||
    payment.currency !== "gbp" ||
    !payment.amountPence ||
    payment.amountPence <= 0
  )
    return null;
  const authorizationId = await payments.authorizationForPayment(
    payment.id,
    owner.leadId,
  );
  if (!authorizationId || authorizationId === "unavailable")
    throw new Error("Purchase unavailable");
  const original = await getAuthorizationStore().recordById(
    authorizationId,
    owner.leadId,
  );
  if (!original || original === "unavailable")
    throw new Error("Purchase unavailable");
  return {
    leadId: owner.leadId,
    authorizationId: original.id,
    taxYear: original.figures.taxYear,
    profileId: owner.profileId,
    actorKind: proof.kind,
  };
}
