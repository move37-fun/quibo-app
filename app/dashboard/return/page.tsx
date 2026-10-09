import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { paidRevisionBody } from "@/components/return-revisions/PaidRevisionBody";
import { Card } from "@/components/ui/card";
import { ReturnCloseBody } from "@/components/upload/ReturnCloseBody";
import { isBillingEligible, QUIBO_FEE_AMOUNT } from "@/config/billing";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { RETURN_REVISIONS_ENABLED } from "@/config/return-revisions";
import { requireCustomerSession } from "@/lib/auth/customer-session";
import { resolveCohortForLead } from "@/lib/billing/cohort";
import { returnEntitlement } from "@/lib/billing/return-entitlement";
import { getPaymentStore } from "@/lib/billing/store";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import { formCalculationExplanation } from "@/lib/filing/form-calculation-explanation";
import {
  authorizedCalculationRows,
  authorizedRefundPence,
} from "@/lib/filing/paid-return";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { loadCaseFigure } from "@/lib/recompute/load-case-figure";
import { resolveRevisionOwnership } from "@/lib/return-revisions/ownership";

export const dynamic = "force-dynamic";

function Notice({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="rounded-3xl p-8 text-center">
      <h2 className="text-xl font-bold">{title}</h2>
      <div className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
        {children}
      </div>
    </Card>
  );
}

export default async function PreparedReturnPage({
  searchParams,
}: {
  searchParams: Promise<{ case?: string; revision?: string }>;
}) {
  if (
    !CUSTOMER_DASHBOARD_ENABLED ||
    !PAPER_POST_FLOW_ENABLED ||
    !EXPENSE_TAXONOMY_SIGNED_OFF
  ) {
    notFound();
  }

  const profile = await requireCustomerSession();
  const cases = profile.email ? await findAdoptableCases(profile.email) : [];
  const { case: selectedCaseId, revision: revisionSelector } =
    await searchParams;
  const selected = cases.find((entry) => entry.leadId === selectedCaseId);
  if (!selected) redirect("/dashboard");

  const leadId = selected.leadId;
  const questionsHref = `/dashboard/questions?case=${encodeURIComponent(leadId)}`;
  const authorization = await getAuthorizationStore().latestForLead(leadId);
  const [load, artifacts] = await Promise.all([
    authorization
      ? null
      : loadCaseFigure({
          kind: "profile",
          leadId,
          profileId: profile.id,
          taxYear: selected.taxYear,
          taxRegion: selected.taxRegion,
        }),
    loadCaseArtefacts(leadId),
  ]);

  if (
    load?.kind === "figure" &&
    (load.figure.kind === "outstanding" || load.figure.kind === "missing_input")
  ) {
    redirect(questionsHref);
  }

  await recordStationVisit(leadId, "form");
  const stations = artifacts
    ? journeyStationsFrom(
        { kind: "known", artifacts },
        furthestPosition("form", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          stepped: true,
          here: "form",
          nav: { kind: "session", leadId, here: "form" },
        },
      )
    : null;

  let body: React.ReactNode;
  const revisionOwner =
    RETURN_REVISIONS_ENABLED &&
    authorization &&
    (await returnEntitlement(leadId)).kind === "ready"
      ? await resolveRevisionOwnership({ kind: "session", leadId }, "archive")
      : null;
  if (revisionSelector && !revisionOwner) notFound();
  if (revisionOwner) {
    body = await paidRevisionBody(
      revisionOwner,
      `/dashboard/return?case=${encodeURIComponent(leadId)}`,
      questionsHref,
      revisionSelector,
    );
  } else if (authorization) {
    const cohort = await resolveCohortForLead(leadId);
    const mandate = await getPaymentStore().latestMandateForLead(leadId);
    const pending = await getPaymentStore().pendingPaymentForLead(leadId);
    body = (
      <ReturnCloseBody
        ownership={{ kind: "session", leadId }}
        reviewHref={questionsHref}
        refundPence={authorizedRefundPence(authorization)}
        calculationRows={authorizedCalculationRows(authorization)}
        needsCard={
          !pending &&
          (!mandate ||
            mandate.amountPence !== QUIBO_FEE_AMOUNT ||
            (mandate.status !== "mandate_saved" &&
              mandate.status !== "charge_pending"))
        }
        feePence={QUIBO_FEE_AMOUNT}
        billingAvailable={isBillingEligible(cohort)}
        alreadyAuthorized
        initialPaymentState={(await returnEntitlement(leadId)).kind}
      />
    );
  } else if (!load || load.kind === "unreadable") {
    body = (
      <Notice title="We can’t show your return yet">
        <p>Please reload this page in a few minutes. Your answers are saved.</p>
      </Notice>
    );
  } else if (load.kind === "awaiting_processing") {
    body = (
      <Notice title="Some documents still need processing">
        <p>Check your document statuses before continuing.</p>
        <Link
          className="mt-4 inline-block underline"
          href={`/dashboard/documents?case=${encodeURIComponent(leadId)}`}
        >
          Review documents
        </Link>
      </Notice>
    );
  } else if (load.figure.kind !== "ready") {
    body = (
      <Notice title="We can’t finish this one automatically">
        <p>
          This case is outside the 2025/26 returns this service can prepare. You
          will not be charged.
        </p>
        <a
          className="mt-4 inline-block underline"
          href="https://www.gov.uk/self-assessment-tax-returns"
        >
          See HMRC filing guidance
        </a>
      </Notice>
    );
  } else {
    const figure = load.figure;
    const cohort = await resolveCohortForLead(leadId);
    const mandate = await getPaymentStore().latestMandateForLead(leadId);
    const pending = await getPaymentStore().pendingPaymentForLead(leadId);
    const initialPaymentState = authorization
      ? (await returnEntitlement(leadId)).kind
      : "card_required";

    body = (
      <ReturnCloseBody
        ownership={{ kind: "session", leadId }}
        reviewHref={questionsHref}
        result={figure.result}
        applied={figure.applied}
        flags={figure.flags}
        ledgerRows={load.ledgerRows}
        calculationRows={formCalculationExplanation(
          figure.result,
          figure.region,
          load.taxYear,
          load.scopedAnswers,
          figure.applied,
        )}
        needsCard={
          !pending &&
          isBillingEligible(cohort) &&
          mandate?.status !== "charge_pending" &&
          (!mandate ||
            mandate.amountPence !== QUIBO_FEE_AMOUNT ||
            mandate.status !== "mandate_saved")
        }
        feePence={QUIBO_FEE_AMOUNT}
        billingAvailable={isBillingEligible(cohort)}
        initialPaymentState={initialPaymentState}
        alreadyAuthorized={authorization !== null}
      />
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 p-6">
      {stations && <JourneyRail stations={stations} />}
      {body}
    </main>
  );
}
