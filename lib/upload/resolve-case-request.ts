import "server-only";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { parseCaseOwnership } from "./case-ownership";

/** Recheck the caller's proof before any shared document read or action. */
export async function resolveCaseRequest(body: Record<string, unknown> | null) {
  const proof =
    body?.ownership !== undefined
      ? parseCaseOwnership(body.ownership)
      : typeof body?.token === "string" && body.token.trim()
        ? { kind: "token" as const, token: body.token.trim() }
        : null;
  if (!proof) return null;
  if (proof.kind === "token") {
    const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(
      proof.token,
    );
    return leadId
      ? { leadId, referenceScope: proof.token, profileId: null }
      : null;
  }
  if (!CUSTOMER_DASHBOARD_ENABLED) return null;
  const gate = await requireCustomerApiSession();
  if (gate.status === "mfa-required") return gate.response;
  if (gate.status !== "ok" || !gate.profile.email) return null;
  const cases = await findAdoptableCases(gate.profile.email);
  const selected = cases.find((entry) => entry.leadId === proof.leadId);
  return selected
    ? {
        leadId: selected.leadId,
        referenceScope: selected.leadId,
        profileId: gate.profile.id,
      }
    : null;
}
