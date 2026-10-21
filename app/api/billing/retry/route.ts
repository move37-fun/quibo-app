import { NextResponse } from "next/server";
import { POST as prepareReturn } from "@/app/api/prepared-return/route";
import { isBillingEligible, QUIBO_FEE_AMOUNT } from "@/config/billing";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { RETURN_REVISIONS_ENABLED } from "@/config/return-revisions";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { chargeFilingFee } from "@/lib/billing/charge";
import { confirmedMandateForLead } from "@/lib/billing/confirmed-mandate";
import { getPaymentStore } from "@/lib/billing/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getDeclarationStore } from "@/lib/declarations/store";
import { isTradingLoss, preparePaidReturn } from "@/lib/filing/paid-return";
import { preparedArtifactDigest } from "@/lib/filing/prepared-artifact-digest";
import { getPreparedArtifactStore } from "@/lib/filing/prepared-artifact-store";
import { getLeadStore } from "@/lib/leads/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import {
  bindAuthorizationForCharge,
  resolvePaidPurchase,
} from "@/lib/return-revisions/purchase";
import { parseCaseOwnership } from "@/lib/upload/case-ownership";

export const dynamic = "force-dynamic";

/** Charge a replacement saved card without creating another authorization. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
    ownership?: unknown;
    paymentId?: unknown;
  } | null;
  const ownership = parseCaseOwnership(body?.ownership);
  let leadId: string | null = null;
  if (ownership?.kind === "session") {
    if (!CUSTOMER_DASHBOARD_ENABLED || !PAPER_POST_FLOW_ENABLED) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    const gate = await requireCustomerApiSession();
    if (gate.status === "mfa-required") return gate.response;
    const email = gate.status === "ok" ? gate.profile.email : null;
    if (!email)
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    const cases = await findAdoptableCases(email);
    leadId = cases.some((entry) => entry.leadId === ownership.leadId)
      ? ownership.leadId
      : null;
  } else {
    if (!TOKEN_JOURNEY_STEPPED) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    const token =
      ownership?.kind === "token"
        ? ownership.token
        : typeof body?.token === "string"
          ? body.token
          : "";
    leadId = token
      ? await getCisDocumentStore().findLeadForUnexpiredToken(token)
      : null;
  }
  if (!leadId)
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  // Saved cards also require consent; a retry cannot bypass the Form gate.
  if (!(await getDeclarationStore().hasCurrentForLead(leadId))) {
    return NextResponse.json(
      { error: "declaration_required" },
      { status: 409 },
    );
  }
  if (
    (await getAuthorizationStore().authorizationStatus(leadId)) !== "present"
  ) {
    return NextResponse.json(
      { error: "authorization_required" },
      { status: 409 },
    );
  }
  const cohort = await getLeadStore().cohortFor(leadId);
  if (!isBillingEligible(cohort)) {
    return NextResponse.json({ error: "not_chargeable" }, { status: 409 });
  }
  const store = getPaymentStore();
  if (await store.successfulPaymentForLead(leadId)) {
    return NextResponse.json({ error: "already_paid" }, { status: 409 });
  }
  const pending = await store.pendingPaymentForLead(leadId);
  if (pending?.stripePaymentIntentId) {
    return NextResponse.json({ error: "payment_pending" }, { status: 409 });
  }
  // An existing charge reservation always takes priority over replacement cards.
  const payment =
    pending ??
    (await confirmedMandateForLead(
      leadId,
      typeof body?.paymentId === "string" ? body.paymentId : undefined,
    ));
  if (!payment || (!pending && payment.status !== "mandate_saved")) {
    return NextResponse.json({ error: "new_card_required" }, { status: 409 });
  }
  if (!pending && payment.amountPence !== QUIBO_FEE_AMOUNT) {
    return NextResponse.json({ error: "new_card_required" }, { status: 409 });
  }
  const bound = RETURN_REVISIONS_ENABLED
    ? await bindAuthorizationForCharge(payment.id, leadId)
    : null;
  if (bound && "kind" in bound) {
    return NextResponse.json(
      { error: "purchase_unavailable" },
      { status: 503 },
    );
  }
  const authorized = bound
    ? bound.figures
    : await getAuthorizationStore().latestForLead(leadId);
  const digest = authorized ? await preparedArtifactDigest(authorized) : null;
  if (!authorized || !digest) {
    return NextResponse.json({ error: "pdf_unavailable" }, { status: 409 });
  }
  if (isTradingLoss(authorized)) {
    // A loss purchase has a verified online handover and deliberately no PDF.
    // Retry the same frozen authorization, never today's editable answers.
    try {
      preparePaidReturn(authorized, { retained: true, delivery: "online" });
    } catch {
      return NextResponse.json({ error: "guide_unavailable" }, { status: 409 });
    }
    const charge = await chargeFilingFee({ paymentId: payment.id });
    if (RETURN_REVISIONS_ENABLED && charge.status === "succeeded")
      await resolvePaidPurchase(leadId, authorized.taxYear);
    return NextResponse.json({ ok: true, charge: charge.status });
  }
  const artifactId = bound
    ? bound.artifactId
    : await getAuthorizationStore().latestPreparedArtifactId(leadId);
  if (artifactId === "unavailable") {
    return NextResponse.json({ error: "pdf_unavailable" }, { status: 503 });
  }
  const artifactStore = getPreparedArtifactStore();
  let ready =
    (artifactId
      ? await artifactStore.readyById(artifactId, leadId, digest)
      : null) ??
    (await artifactStore.latestReady(leadId, digest, artifactId ?? undefined));
  if (!ready) {
    // Recover from the frozen authorization, never from a changed live case or PII draft.
    const proof = ownership ?? {
      kind: "token",
      token: typeof body?.token === "string" ? body.token : "",
    };
    const response = await prepareReturn(
      new Request(
        new URL("/api/prepared-return?format=preflight", request.url),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ownership: proof }),
        },
      ),
    );
    const recovered = (await response.json().catch(() => null)) as {
      artifactId?: string;
      figureDigest?: string;
    } | null;
    if (
      response.ok &&
      recovered?.artifactId &&
      recovered.figureDigest === digest
    ) {
      ready = await artifactStore.readyById(
        recovered.artifactId,
        leadId,
        digest,
      );
    }
    if (!ready)
      return NextResponse.json({ error: "pdf_unavailable" }, { status: 409 });
  }
  const charge = await chargeFilingFee({ paymentId: payment.id });
  if (RETURN_REVISIONS_ENABLED && charge.status === "succeeded")
    await resolvePaidPurchase(leadId, authorized.taxYear);
  return NextResponse.json(
    { ok: true, charge: charge.status },
    { status: 200 },
  );
}
