import "server-only";
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import { logAdminAction } from "@/lib/admin/audit";
import { fetchById } from "@/lib/admin/data";
import type { Profile } from "@/lib/admin/session";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { readEnv } from "@/lib/env";
import { declaredEstimateFrom } from "@/lib/estimate/declared-estimate";
import { loadDeclaredMonthlyPay } from "@/lib/estimate/store";
import { formatGBP } from "@/lib/format";

/** Prepare a manual reminder from current case data. */
export async function prepareEstimateReminder(
  leadId: string,
  actor: Profile | null,
): Promise<
  | { kind: "ready"; variables: Record<"1" | "2" | "3", string> }
  | { kind: "unavailable"; reason: string }
> {
  const lead = await fetchById("leads", leadId, "id, name, consent_method");
  if (lead?.consent_method !== "web_form") {
    return { kind: "unavailable", reason: "not_calculator_signup" };
  }
  const artifacts = await loadCaseArtefacts(leadId);
  if (!artifacts)
    return { kind: "unavailable", reason: "documents_unavailable" };
  if (artifacts.cisDocumentsReceived || artifacts.statementBatchCount > 0) {
    return { kind: "unavailable", reason: "documents_uploaded" };
  }

  const monthlyPay = await loadDeclaredMonthlyPay(leadId);
  if (monthlyPay === null)
    return { kind: "unavailable", reason: "estimate_unavailable" };
  const outcome = declaredEstimateFrom(String(monthlyPay));
  if (outcome.kind !== "estimate" || outcome.estimate.noRefundDue) {
    return { kind: "unavailable", reason: "estimate_unavailable" };
  }
  const firstName =
    typeof lead.name === "string" ? lead.name.trim().split(/\s+/)[0] : "";
  if (!firstName) return { kind: "unavailable", reason: "name_unavailable" };
  const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
  if (!base) return { kind: "unavailable", reason: "link_unavailable" };

  const store = getCisDocumentStore();
  const existing = await store.findActiveTokenForLead(leadId);
  let link = existing ? `${base}/upload/${existing}` : null;
  if (!link) {
    const minted = await store.createUploadLink(leadId);
    if (!minted.ok || !minted.link)
      return { kind: "unavailable", reason: "link_unavailable" };
    link = minted.link;
  }
  // Audit every disclosure, including reuse after a prior mint's audit failed.
  // Otherwise a retry would reveal exactly the credential the first call withheld.
  const recorded = await logAdminAction({
    action: "upload_link_generated",
    actor,
    subjectType: "lead",
    subjectId: leadId,
    leadId,
    metadata: {
      ttlHours: UPLOAD_TOKEN_TTL_HOURS,
      via: "estimate_reminder",
      reused: Boolean(existing),
    },
  });
  if (!recorded) return { kind: "unavailable", reason: "audit_unavailable" };
  return {
    kind: "ready",
    variables: {
      "1": firstName,
      "2": `${formatGBP(outcome.estimate.low)} - ${formatGBP(outcome.estimate.high)}`,
      "3": link,
    },
  };
}
