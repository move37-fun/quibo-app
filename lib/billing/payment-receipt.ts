import "server-only";
import { logAdminAction } from "@/lib/admin/audit";
import { sendAuditMetadata } from "@/lib/admin/audit-fields";
import { normalizeE164 } from "@/lib/admin/phone";
import { readEnv } from "@/lib/env";
import { bindAuthorizationForCharge } from "@/lib/return-revisions/purchase";
import { getServiceSupabase } from "@/lib/supabase/server";
import { whatsAppOptInFor } from "@/lib/whatsapp/opt-in-lookup";
import { whatsappProvider } from "@/lib/whatsapp/provider";
import {
  type SendResult,
  senderE164,
  sendWhatsAppTemplate,
} from "@/lib/whatsapp/send";
import {
  type PaymentReceiptStore,
  receiptTokenHash,
  SupabasePaymentReceiptStore,
} from "./payment-receipt-store";
import { getPaymentStore, type PaymentStore } from "./store";

export interface ReceiptDependencies {
  payments: PaymentStore;
  receipts: Pick<PaymentReceiptStore, "claim" | "finish">;
  base?: string;
  template?: string;
  contact(leadId: string): Promise<{
    name: string;
    mobile: string;
    whatsappOptIn: boolean | null;
  } | null>;
  allowed(leadId: string, mobile: string): Promise<boolean>;
  bindPurchase(paymentId: string, leadId: string): Promise<boolean>;
  send: typeof sendWhatsAppTemplate;
  record(input: {
    leadId: string;
    to: string;
    sent: SendResult;
  }): Promise<void>;
}

/** The webhook is authoritative; reservation makes replays and concurrent events send at most once. */
export async function sendPaymentReceipt(
  paymentId: string,
  intentId: string,
  deps: ReceiptDependencies | null = defaultDependencies(),
): Promise<"done" | "retry"> {
  if (!deps) return receiptTemplate() ? "retry" : "done";
  let claimed = false;
  try {
    if (!deps.template || !deps.base) return "done";
    const base = new URL(deps.base);
    if (base.protocol !== "https:" || base.username || base.password)
      return "done";
    const payment = await deps.payments.get(paymentId);
    if (!payment) return "retry";
    if (
      payment.status !== "succeeded" ||
      payment.stripePaymentIntentId !== intentId ||
      !payment.leadId ||
      payment.currency !== "gbp" ||
      !payment.amountPence ||
      payment.amountPence <= 0
    )
      return "done";
    const contact = await deps.contact(payment.leadId);
    // Only explicit consent opens unattended WhatsApp; legacy NULL stays untouched.
    if (contact?.whatsappOptIn !== true) return "done";
    const mobile = normalizeE164(contact.mobile);
    if (!mobile || !(await deps.allowed(payment.leadId, mobile))) return "done";
    // Freeze the paid authorization even while customer revisions are disabled.
    if (!(await deps.bindPurchase(payment.id, payment.leadId))) return "retry";
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const reservation = await deps.receipts.claim(
      payment.id,
      await receiptTokenHash(token),
    );
    if (reservation === "unavailable") return "retry";
    if (reservation === "exists") return "done";
    claimed = true;
    let sent: SendResult;
    try {
      sent = await deps.send(mobile, deps.template, {
        "1": contact.name.trim().split(/\s+/)[0] || "there",
        "2": new Intl.NumberFormat("en-GB", {
          style: "currency",
          currency: "GBP",
        }).format(payment.amountPence / 100),
        "3": new URL(`/api/paid-return/${token}`, base).href,
      });
    } catch {
      sent = { ok: false };
    }
    // Preflight failures are safe to retry; a POST timeout may already have delivered.
    if (!sent.ok && sent.submission === "not_submitted") {
      await deps.receipts.finish(payment.id, "retryable", undefined);
      return "retry";
    }
    await deps.receipts.finish(
      payment.id,
      sent.ok ? "accepted" : "uncertain",
      sent.sid,
    );
    if (sent.ok)
      await deps.record({ leadId: payment.leadId, to: mobile, sent });
    else
      console.error("[billing] receipt needs delivery review", { paymentId });
    return "done";
  } catch {
    // Provider errors may echo credentials and phone numbers; log our payment ID only.
    console.error("[billing] payment receipt unavailable", {
      paymentId,
      claimed,
    });
    return claimed ? "done" : "retry";
  }
}

/** Require a guide-specific template; old receipt templates promise a table or PDF. */
function receiptTemplate(): string | undefined {
  const provider = whatsappProvider();
  if (provider === "disabled") return undefined;
  return readEnv(
    provider === "meta"
      ? "META_WHATSAPP_PAYMENT_GUIDE_TEMPLATE"
      : "WHATSAPP_PAYMENT_GUIDE_TEMPLATE_SID",
  );
}

function defaultDependencies(): ReceiptDependencies | null {
  const db = getServiceSupabase();
  if (!db) return null;
  return {
    payments: getPaymentStore(),
    receipts: new SupabasePaymentReceiptStore(db),
    base: readEnv("BASE_URL"),
    template: receiptTemplate(),
    contact: async (leadId) => {
      const { data, error } = await db
        .from("leads")
        .select("name,mobile,whatsapp_opt_in")
        .eq("id", leadId)
        .maybeSingle();
      if (error) throw new Error("Receipt contact unavailable.");
      return data
        ? {
            name: data.name ?? "",
            mobile: data.mobile ?? "",
            whatsappOptIn: data.whatsapp_opt_in,
          }
        : null;
    },
    allowed: async (leadId, mobile) => {
      const result = await whatsAppOptInFor(db, leadId, mobile);
      if (result.lookupFailed) throw new Error("Receipt consent unavailable.");
      return result.state === true;
    },
    send: sendWhatsAppTemplate,
    bindPurchase: async (paymentId, leadId) =>
      !("kind" in (await bindAuthorizationForCharge(paymentId, leadId))),
    record: async ({ leadId, to, sent }) => {
      const { data, error } = await db
        .from("whatsapp_messages")
        .insert({
          ...(sent.trackingMessageId ? { id: sent.trackingMessageId } : {}),
          lead_id: leadId,
          direction: "outbound",
          channel: "whatsapp",
          from_number: senderE164(),
          to_number: to,
          body: sent.body ?? null,
          twilio_sid: sent.sid ?? null,
          status: sent.status ?? "queued",
          sent_at: new Date().toISOString(),
        })
        .select("id")
        .single();
      // Even if the inbox insert fails, preserve content-free evidence of the accepted send.
      const audited = await logAdminAction({
        action: "message_sent",
        actor: null,
        systemActor: true,
        subjectType: "message",
        subjectId: data?.id ?? sent.trackingMessageId ?? sent.sid ?? null,
        leadId,
        metadata: {
          ...sendAuditMetadata({
            channel: "whatsapp",
            to,
            body: sent.body ?? "",
            persisted: !error,
            twilioSid: sent.sid ?? null,
          }),
          via: "payment_receipt_automation",
        },
      });
      if (error || !audited) throw new Error("Receipt evidence write failed.");
    },
  };
}
