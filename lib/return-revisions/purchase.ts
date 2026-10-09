import "server-only";
import { getPaymentStore, type PaymentStore } from "@/lib/billing/store";
import { preparedArtifactDigest } from "@/lib/filing/prepared-artifact-digest";
import {
  type AuthorizationRecord,
  type AuthorizationStore,
  getAuthorizationStore,
} from "@/lib/recompute/authorization-store";
import { getServiceSupabase } from "@/lib/supabase/server";
import { getRevisionStore, type RevisionStore } from "./store";
import type { PaidReturnPurchase, RevisionFailure } from "./types";

export interface PurchaseDependencies {
  payments: PaymentStore;
  authorizations: AuthorizationStore;
  revisions: RevisionStore;
  persist(
    input: Omit<PaidReturnPurchase, "id">,
  ): Promise<PaidReturnPurchase | "unavailable">;
}

/** Retry a pending/declined initial payment against its bound original only. */
export async function bindAuthorizationForCharge(
  paymentId: string,
  leadId: string,
  deps: Pick<PurchaseDependencies, "payments" | "authorizations"> = {
    payments: getPaymentStore(),
    authorizations: getAuthorizationStore(),
  },
): Promise<AuthorizationRecord | RevisionFailure> {
  const failure: RevisionFailure = {
    kind: "error",
    code: "purchase_unavailable",
  };
  const payment = await deps.payments.get(paymentId);
  if (!payment || payment.leadId !== leadId) return failure;
  const id = await deps.payments.authorizationForPayment(paymentId, leadId);
  if (id === "unavailable") return { kind: "error", code: "unavailable" };
  if (id) {
    const record = await deps.authorizations.recordById(id, leadId);
    return record && record !== "unavailable" ? record : failure;
  }
  const records = await deps.authorizations.recordsForLead(leadId);
  if (records === "unavailable") return { kind: "error", code: "unavailable" };
  const original = records[0];
  if (!original) return failure;
  const digest = await preparedArtifactDigest(original.figures);
  for (const record of records) {
    if (
      record.artifactId !== original.artifactId ||
      (await preparedArtifactDigest(record.figures)) !== digest
    )
      return failure;
  }
  return (await deps.payments.bindPaymentAuthorization(
    paymentId,
    original.id,
    leadId,
  ))
    ? original
    : { kind: "error", code: "unavailable" };
}
/** Resolve only a proven successful payment's original, never current answers. */
export async function resolvePaidPurchase(
  leadId: string,
  taxYear: string,
  deps: PurchaseDependencies = defaultDependencies(),
): Promise<PaidReturnPurchase | RevisionFailure> {
  const failure: RevisionFailure = {
    kind: "error",
    code: "purchase_unavailable",
  };
  try {
    const payment = await deps.payments.successfulPaymentForLead(leadId);
    if (
      !payment ||
      payment.leadId !== leadId ||
      payment.status !== "succeeded" ||
      payment.currency !== "gbp" ||
      !payment.amountPence ||
      payment.amountPence <= 0
    )
      return failure;
    const purchase = await deps.revisions.purchaseForCase(leadId, taxYear);
    if (purchase === "unavailable")
      return { kind: "error", code: "unavailable" };
    const binding = await deps.payments.authorizationForPayment(
      payment.id,
      leadId,
    );
    if (binding === "unavailable")
      return { kind: "error", code: "unavailable" };
    if (purchase) {
      if (
        purchase.paymentId !== payment.id ||
        purchase.originalAuthorizationId !== binding
      )
        return failure;
      const original = await deps.authorizations.recordById(
        purchase.originalAuthorizationId,
        leadId,
      );
      return original &&
        original !== "unavailable" &&
        original.figures.taxYear === taxYear
        ? purchase
        : failure;
    }
    let original = binding
      ? await deps.authorizations.recordById(binding, leadId)
      : null;
    if (binding && (!original || original === "unavailable")) return failure;
    if (!binding) {
      const records = await deps.authorizations.recordsForLead(leadId);
      if (records === "unavailable")
        return { kind: "error", code: "unavailable" };
      const candidates = records.filter((r) => r.figures.taxYear === taxYear);
      original = candidates[0] ?? null;
      if (!original) return failure;
      const digest = await preparedArtifactDigest(original.figures);
      for (const candidate of candidates) {
        if (
          candidate.artifactId !== original.artifactId ||
          (await preparedArtifactDigest(candidate.figures)) !== digest
        )
          return failure;
      }
    }
    if (
      !original ||
      original === "unavailable" ||
      original.figures.taxYear !== taxYear
    )
      return failure;
    if (
      !binding &&
      !(await deps.payments.bindPaymentAuthorization(
        payment.id,
        original.id,
        leadId,
      ))
    )
      return { kind: "error", code: "unavailable" };
    const persisted = await deps.persist({
      leadId,
      taxYear,
      paymentId: payment.id,
      originalAuthorizationId: original.id,
    });
    return persisted === "unavailable"
      ? { kind: "error", code: "unavailable" }
      : persisted;
  } catch {
    console.error("[return-revisions] purchase resolution unavailable");
    return { kind: "error", code: "unavailable" };
  }
}

function defaultDependencies(): PurchaseDependencies {
  const revisions = getRevisionStore();
  return {
    payments: getPaymentStore(),
    authorizations: getAuthorizationStore(),
    revisions,
    persist: async (input) => {
      const db = getServiceSupabase();
      if (!db) return "unavailable";
      // Duplicate completions race safely against unique case/year and payment IDs.
      const { error } = await db.from("paid_return_purchases").upsert(
        {
          lead_id: input.leadId,
          tax_year: input.taxYear,
          payment_id: input.paymentId,
          original_authorization_id: input.originalAuthorizationId,
        },
        { onConflict: "lead_id,tax_year", ignoreDuplicates: true },
      );
      if (error) return "unavailable";
      const saved = await revisions.purchaseForCase(
        input.leadId,
        input.taxYear,
      );
      return saved &&
        saved !== "unavailable" &&
        saved.paymentId === input.paymentId &&
        saved.originalAuthorizationId === input.originalAuthorizationId
        ? saved
        : "unavailable";
    },
  };
}
