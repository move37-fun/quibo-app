import { NextResponse } from "next/server";
import { isBillingEligible } from "@/config/billing";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { chargeFilingFee } from "@/lib/billing/charge";
import { getPaymentStore } from "@/lib/billing/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { preparedArtifactDigest } from "@/lib/filing/prepared-artifact-digest";
import { getPreparedArtifactStore } from "@/lib/filing/prepared-artifact-store";
import { getLeadStore } from "@/lib/leads/store";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";

export const dynamic = "force-dynamic";

/** Charge a replacement saved card without creating another authorization. */
export async function POST(request: Request) {
  if (!TOKEN_JOURNEY_STEPPED) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
  } | null;
  const token = typeof body?.token === "string" ? body.token : "";
  const leadId = token
    ? await getCisDocumentStore().findLeadForUnexpiredToken(token)
    : null;
  if (!leadId)
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (
    (await getAuthorizationStore().authorizationStatus(leadId)) !== "present"
  ) {
    return NextResponse.json(
      { error: "authorization_required" },
      { status: 409 },
    );
  }
  const authorized = await getAuthorizationStore().latestForLead(leadId);
  const artifactId = authorized
    ? await getAuthorizationStore().latestPreparedArtifactId(leadId)
    : null;
  if (artifactId === "unavailable") {
    return NextResponse.json({ error: "pdf_unavailable" }, { status: 503 });
  }
  const digest = authorized ? await preparedArtifactDigest(authorized) : null;
  const artifactStore = getPreparedArtifactStore();
  if (
    !authorized ||
    !digest ||
    !(
      (artifactId
        ? await artifactStore.readyById(artifactId, leadId, digest)
        : null) ??
      (await artifactStore.latestReady(leadId, digest, artifactId ?? undefined))
    )
  ) {
    return NextResponse.json({ error: "pdf_unavailable" }, { status: 409 });
  }
  const cohort = await getLeadStore().cohortFor(leadId);
  if (!isBillingEligible(cohort)) {
    return NextResponse.json({ error: "not_chargeable" }, { status: 409 });
  }
  const store = getPaymentStore();
  if (await store.successfulPaymentForLead(leadId)) {
    return NextResponse.json({ error: "already_paid" }, { status: 409 });
  }
  const payment = await store.latestMandateForLead(leadId);
  if (payment?.status !== "mandate_saved") {
    return NextResponse.json({ error: "new_card_required" }, { status: 409 });
  }
  const charge = await chargeFilingFee({ paymentId: payment.id });
  return NextResponse.json(
    { ok: true, charge: charge.status },
    { status: 200 },
  );
}
