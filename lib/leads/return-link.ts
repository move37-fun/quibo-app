/** Send an existing case's private link to its stored mobile through WhatsApp. */
import "server-only";
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import { logAdminAction } from "@/lib/admin/audit";
import { normalizeE164 } from "@/lib/admin/phone";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { readEnv } from "@/lib/env";
import { estimateLinkFor } from "@/lib/estimate/link";
import { getLeadStore } from "@/lib/leads/store";
import { sendIntakeLink } from "@/lib/whatsapp/intake-send";

// Independent of email sign-in throttling: one channel must not suppress the other.
const RETURN_LINK_THROTTLE_MS = 10 * 60 * 1000;

export interface SendReturnLinkInput {
  leadId: string;
  /** Always the EXISTING lead's stored number, never the number in the request. */
  mobile: string | null;
  declaredMonthlyPay: number | null;
}

export interface SendReturnLinkResult {
  /** Provider acceptance or a send within the throttle window, not handset delivery. */
  sent: boolean;
  status: "sent" | "recent" | "failed";
  maskedMobile: string | null;
}

/** Preserve the three-digit authorisation-code mask; returning cases request four. */
export function maskMobile(
  mobile: string | null,
  digitsToShow: 3 | 4 = 3,
): string | null {
  const digits = mobile?.replace(/\D/g, "") ?? "";
  return digits.length >= digitsToShow
    ? `•••${digits.slice(-digitsToShow)}`
    : null;
}

/** Reuse or mint on the same lead, send, then stamp only after provider acceptance. */
export async function sendReturnLink({
  leadId,
  mobile,
  declaredMonthlyPay,
}: SendReturnLinkInput): Promise<SendReturnLinkResult> {
  const dialable = normalizeE164(mobile);
  const maskedMobile = dialable ? maskMobile(dialable, 4) : null;
  const failed = { sent: false, status: "failed" as const, maskedMobile };
  if (!dialable) return failed;

  const lastSentAt = await getLeadStore().lastReturnLinkSentAt(leadId);
  if (
    lastSentAt &&
    Date.now() - Date.parse(lastSentAt) < RETURN_LINK_THROTTLE_MS
  ) {
    return { sent: true, status: "recent", maskedMobile };
  }

  const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
  if (!base) {
    console.error("[leads] return link not sent: BASE_URL unset", {
      lead: leadId,
    });
    return failed;
  }
  const store = getCisDocumentStore();
  const existing = await store.findActiveTokenForLead(leadId);
  const minted = existing ? null : await store.createUploadLink(leadId);
  const token = existing ?? minted?.token;
  if (!token) {
    console.error("[leads] return link not sent: no usable token", {
      lead: leadId,
    });
    return failed;
  }
  const link =
    typeof declaredMonthlyPay === "number"
      ? estimateLinkFor(token)
      : `${base}/upload/${token}`;
  if (!link) return failed;

  // Share STOP suppression, provider selection, inbox persistence and message audit.
  // The current capture form's required consent explicitly names WhatsApp. A new
  // submission never reverses a stored STOP, which the shared sender still enforces.
  const result = await sendIntakeLink({
    leadId,
    mobile: dialable,
    name: "",
    declaredMonthlyPay: "",
    link,
    whatsappNamedInConsent: true,
    source: "returning",
  });
  if (!result.messageSent) {
    // Never log provider errors, numbers or private links: they contain PII/credentials.
    console.error("[leads] return link send failed", { lead: leadId });
    return failed;
  }

  // A reused credential generates no new audit event. Message history is recorded
  // by the shared sender; this event records only a newly generated credential.
  if (minted) {
    const recorded = await logAdminAction({
      action: "upload_link_generated",
      actor: null,
      systemActor: true,
      subjectType: "lead",
      subjectId: leadId,
      leadId,
      metadata: {
        ttlHours: UPLOAD_TOKEN_TTL_HOURS,
        via: "return_link_automation",
      },
    });
    if (!recorded)
      console.error("[leads] return link mint audit failed", { lead: leadId });
  }
  await getLeadStore().recordReturnLinkSent(leadId);
  return { sent: true, status: "sent", maskedMobile };
}
