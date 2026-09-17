/** Text a subbie when every statement-backed proposal in their case is ready. */

import "server-only";
import { normalizeE164 } from "@/lib/admin/phone";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { readEnv } from "@/lib/env";
import { getLeadStore } from "@/lib/leads/store";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { sendSmsMessage } from "@/lib/whatsapp/send";

const PARSE_READY_THROTTLE_MS = 10 * 60 * 1000;

function body(link: string): string {
  return `Quibo here. Your statement review is ready. Check what we found here: ${link}`;
}

/**
 * Best-effort and idempotent. False means no message was available or delivered;
 * it never changes whether the pipeline itself succeeded.
 */
export async function sendParseReadyText(leadId: string): Promise<boolean> {
  const proposals = await loadCaseProposals(leadId);
  if (proposals.kind !== "ready" && proposals.kind !== "none") return false;

  const leads = getLeadStore();
  const mobile = normalizeE164(await leads.mobileFor(leadId));
  if (!mobile) return false;

  const lastSentAt = await leads.lastParseReadySentAt(leadId);
  if (
    lastSentAt &&
    Date.now() - Date.parse(lastSentAt) < PARSE_READY_THROTTLE_MS
  ) {
    return true;
  }

  const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
  if (!base) {
    console.error("[parse-ready] text not sent: BASE_URL unset", {
      lead: leadId,
    });
    return false;
  }

  const token = await getCisDocumentStore().findActiveTokenForLead(leadId);
  if (!token) {
    console.error("[parse-ready] text not sent: no active token", {
      lead: leadId,
    });
    return false;
  }

  const link = `${base}/upload/${encodeURIComponent(token)}`;
  const sent = await sendSmsMessage(mobile, body(link));
  if (!sent.ok) {
    // Twilio's error can quote the destination, so log the lead id only.
    console.error("[parse-ready] text send failed", { lead: leadId });
    return false;
  }

  await leads.recordParseReadySent(leadId);
  return true;
}
