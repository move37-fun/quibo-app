import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { getServiceSupabase } from "@/lib/supabase/server";
import {
  getPaymentStore,
  type PaymentRecord,
  type PaymentStore,
} from "./store";

export interface PaymentReceiptStore {
  claim(
    paymentId: string,
    tokenHash: string,
  ): Promise<"claimed" | "exists" | "unavailable">;
  finish(
    paymentId: string,
    status: "accepted" | "uncertain" | "retryable",
    providerId?: string,
  ): Promise<void>;
  paymentForToken(tokenHash: string): Promise<string | null>;
}

/** Only hashes persist here. The raw download credential leaves through the receipt alone. */
export async function receiptTokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** A unique payment key arbitrates concurrent webhook deliveries before contacting WhatsApp. */
export class SupabasePaymentReceiptStore implements PaymentReceiptStore {
  constructor(private readonly db: SupabaseClient) {}
  async claim(paymentId: string, tokenHash: string) {
    const { data, error } = await this.db
      .from("payment_receipts")
      .upsert(
        { payment_id: paymentId, token_hash: tokenHash },
        { onConflict: "payment_id", ignoreDuplicates: true },
      )
      .select("payment_id");
    if (error) return "unavailable" as const;
    if (data?.length) return "claimed" as const;
    // Only an explicitly unsubmitted attempt may be atomically reclaimed.
    const retry = await this.db
      .from("payment_receipts")
      .update({
        token_hash: tokenHash,
        delivery_status: "claimed",
        updated_at: new Date().toISOString(),
      })
      .eq("payment_id", paymentId)
      .eq("delivery_status", "retryable")
      .is("revoked_at", null)
      .select("payment_id");
    if (retry.error) return "unavailable" as const;
    return retry.data?.length ? ("claimed" as const) : ("exists" as const);
  }
  async finish(
    paymentId: string,
    status: "accepted" | "uncertain" | "retryable",
    providerId?: string,
  ) {
    const { error } = await this.db
      .from("payment_receipts")
      .update({
        delivery_status: status,
        provider_message_id: providerId ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("payment_id", paymentId);
    if (error) throw new Error("Could not record receipt outcome.");
  }
  async paymentForToken(tokenHash: string) {
    const { data, error } = await this.db
      .from("payment_receipts")
      .select("payment_id")
      .eq("token_hash", tokenHash)
      .is("revoked_at", null)
      .maybeSingle();
    if (error) throw new Error("Could not verify download link.");
    return data?.payment_id ? String(data.payment_id) : null;
  }
}

/** Recheck the entitlement on EVERY download; a receipt is never permission to charge or edit. */
export async function receiptPaymentForToken(
  token: unknown,
  receipts: Pick<PaymentReceiptStore, "paymentForToken">,
  payments: PaymentStore = getPaymentStore(),
): Promise<PaymentRecord | null> {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
  const paymentId = await receipts.paymentForToken(
    await receiptTokenHash(token),
  );
  if (!paymentId) return null;
  const payment = await payments.get(paymentId);
  if (
    payment?.status !== "succeeded" ||
    payment.currency !== "gbp" ||
    !payment.amountPence ||
    payment.amountPence <= 0
  )
    return null;
  return payment.leadId ? payment : null;
}

/** A receipt always resolves its exact immutable purchase, independent of revision flags. */
export async function resolvePaymentReceiptPurchase(token: unknown) {
  const db = getServiceSupabase();
  if (!db) throw new Error("Download verification unavailable.");
  const payments = getPaymentStore();
  const payment = await receiptPaymentForToken(
    token,
    new SupabasePaymentReceiptStore(db),
    payments,
  );
  if (!payment?.leadId) return null;
  const id = await payments.authorizationForPayment(payment.id, payment.leadId);
  if (!id || id === "unavailable")
    throw new Error("Purchased return binding unavailable.");
  const original = await getAuthorizationStore().recordById(id, payment.leadId);
  if (!original || original === "unavailable")
    throw new Error("Purchased return unavailable.");
  return { leadId: payment.leadId, original };
}
